// Pure Godot CLI logic: finding the binary and the project, running checks,
// headless runs and movie-writer screenshots, and turning Godot's stderr into
// diagnostics an agent can act on. Every call goes through an injected exec.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { MainVideApi } from '../vide'

export type Exec = MainVideApi['process']['exec']

export const DEFAULT_BIN = 'godot'
// Where the official macOS build (and `brew install --cask godot`) puts the binary.
export const MAC_APP_BIN = '/Applications/Godot.app/Contents/MacOS/Godot'

export interface Diagnostic {
  severity: 'error' | 'warning'
  message: string
  file?: string
  line?: number
  count: number
}

const ANSI = /\x1b\[[0-9;]*m/g
const HEAD = /^(SCRIPT ERROR|USER ERROR|ERROR|SCRIPT WARNING|USER WARNING|WARNING): (.*)$/
const AT = /^\s+at: (.*)$/
const RES_LOC = /(res:\/\/[^\s:()]+):(\d+)/
const SKIP_DIRS = new Set(['node_modules', 'addons'])

// Godot prints each problem as a "KIND: message" line followed by an indented
// "at: ..." line. Repeats (an error every frame) collapse into one with a count.
export function parseDiagnostics(output: string): Diagnostic[] {
  const lines = output.replace(ANSI, '').split(/\r?\n/)
  const out: Diagnostic[] = []
  const seen = new Map<string, Diagnostic>()
  for (let i = 0; i < lines.length; i++) {
    const m = HEAD.exec(lines[i])
    if (!m) continue
    const d: Diagnostic = { severity: m[1].endsWith('ERROR') ? 'error' : 'warning', message: m[2].trim(), count: 1 }
    const at = AT.exec(lines[i + 1] ?? '')
    if (at) {
      i++
      const loc = RES_LOC.exec(at[1])
      if (loc) { d.file = loc[1]; d.line = Number(loc[2]) }
    }
    const key = `${d.severity}|${d.file}|${d.line}|${d.message}`
    const prev = seen.get(key)
    if (prev) prev.count++
    else { seen.set(key, d); out.push(d) }
  }
  return out
}

const MAX_DIAGNOSTICS = 50

export function formatDiagnostics(ds: Diagnostic[]): string {
  if (ds.length === 0) return 'No errors or warnings.'
  const errors = ds.filter((d) => d.severity === 'error').length
  const sorted = [...ds.filter((d) => d.severity === 'error'), ...ds.filter((d) => d.severity === 'warning')]
  const lines = sorted.slice(0, MAX_DIAGNOSTICS).map((d) => {
    const loc = d.file ? `${d.file}${d.line ? `:${d.line}` : ''} ` : ''
    return `${d.severity.toUpperCase()} ${loc}${d.message}${d.count > 1 ? ` (x${d.count})` : ''}`
  })
  if (sorted.length > MAX_DIAGNOSTICS) lines.push(`... ${sorted.length - MAX_DIAGNOSTICS} more`)
  return `${errors} error(s), ${ds.length - errors} warning(s):\n${lines.join('\n')}`
}

// Program output minus the engine banner and Godot's own diagnostics, last lines only.
export function outputTail(stdout: string, maxLines = 40): string {
  const lines = stdout.replace(ANSI, '').split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('Godot Engine v') && !HEAD.test(l) && !AT.test(l))
  const tail = lines.slice(-maxLines)
  return (lines.length > maxLines ? `... ${lines.length - maxLines} earlier lines\n` : '') + tail.join('\n')
}

// Tries the configured binary, then (for the default on macOS) the app bundle,
// since a GUI-launched vIDE may not see Homebrew's PATH.
export async function findGodot(exec: Exec, configured: string, platform: string = process.platform): Promise<{ bin: string; version: string }> {
  const candidates = [configured]
  if (configured === DEFAULT_BIN && platform === 'darwin') candidates.push(MAC_APP_BIN)
  for (const bin of candidates) {
    const r = await exec(bin, ['--version'], { timeoutMs: 10000 })
    if (r.code === 0) return { bin, version: r.stdout.trim().split('\n').pop() ?? '' }
  }
  throw new Error(`Godot not found (tried ${candidates.join(', ')}). Install it with \`brew install --cask godot\` or set its path in Settings › Godot.`)
}

// The folder itself if it holds project.godot, else the first direct subfolder that does.
export function findProjectDir(root: string): string | null {
  if (existsSync(join(root, 'project.godot'))) return root
  let entries: string[]
  try { entries = readdirSync(root).sort() } catch { return null }
  for (const name of entries) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
    const dir = join(root, name)
    if (existsSync(join(dir, 'project.godot'))) return dir
  }
  return null
}

export function resolveProject(projectPath: unknown, windowRoot: string | undefined): string {
  if (typeof projectPath === 'string' && projectPath.trim()) {
    let dir = resolve(projectPath.trim())
    if (basename(dir) === 'project.godot') dir = dirname(dir)
    if (!existsSync(join(dir, 'project.godot'))) throw new Error(`No project.godot in ${dir}.`)
    return dir
  }
  if (!windowRoot) throw new Error('No project is open in vIDE. Pass project_path.')
  const dir = findProjectDir(windowRoot)
  if (!dir) throw new Error(`No project.godot in ${windowRoot} or its direct subfolders. Pass project_path.`)
  return dir
}

export function readProjectName(projectDir: string): string {
  try {
    const m = /^config\/name="(.*)"$/m.exec(readFileSync(join(projectDir, 'project.godot'), 'utf8'))
    if (m) return m[1]
  } catch { /* fall through to the folder name */ }
  return basename(projectDir)
}

// A run tab launches the game through the live bridge (live_bridge.gd, shipped
// next to main.js), which loads the scene and streams frames on `port`.
export function liveRunArgs(projectDir: string, bridgePath: string, port: number, scene?: string | null): string[] {
  return [
    '--path', projectDir, '-s', bridgePath, '--',
    `--vide-live-port=${port}`,
    ...(scene ? [`--vide-live-scene=${toResPath(scene, projectDir)}`] : []),
  ]
}

// Accepts res://x.tscn, a project-relative path or an absolute path inside the project.
export function toResPath(scene: string, projectDir: string): string {
  const s = scene.trim()
  let res: string
  if (s.startsWith('res://')) res = s
  else {
    const rel = isAbsolute(s) ? relative(projectDir, s) : s.replace(/^\.\//, '')
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`Scene ${scene} is outside the project.`)
    res = `res://${rel.split(sep).join('/')}`
  }
  if (!/\.(tscn|scn)$/.test(res)) throw new Error(`Scene must be a .tscn or .scn file, got ${scene}.`)
  return res
}

export function findScripts(projectDir: string, dir = projectDir): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...findScripts(projectDir, p))
    else if (name.endsWith('.gd')) out.push(`res://${relative(projectDir, p).split(sep).join('/')}`)
  }
  return out
}

const clampInt = (v: unknown, def: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const CHECK_CONCURRENCY = 4

export async function checkProject(exec: Exec, bin: string, projectDir: string, windowId?: number): Promise<string> {
  const imp = await exec(bin, ['--headless', '--path', projectDir, '--import'], { timeoutMs: 30000, windowId })
  const scripts = findScripts(projectDir)
  // --check-only exits 0 even on a parse error, so only the output counts.
  const checks = await mapLimit(scripts, CHECK_CONCURRENCY, (script) =>
    exec(bin, ['--headless', '--path', projectDir, '--check-only', '--script', script], { timeoutMs: 15000, windowId }))
  const output = [imp, ...checks].map((r) => `${r.stdout}\n${r.stderr}`).join('\n')
  const timedOut = [imp, ...checks].filter((r) => r.timedOut).length
  return [
    `Checked ${scripts.length} script(s) in ${projectDir}.`,
    timedOut ? `${timedOut} Godot run(s) timed out.` : '',
    formatDiagnostics(parseDiagnostics(output)),
  ].filter(Boolean).join('\n')
}

export async function runProject(
  exec: Exec, bin: string, projectDir: string,
  opts: { scene?: unknown; frames?: unknown }, windowId?: number,
): Promise<string> {
  const scene = typeof opts.scene === 'string' && opts.scene.trim() ? toResPath(opts.scene, projectDir) : null
  const frames = clampInt(opts.frames, 120, 1, 3600)
  const args = ['--headless', '--path', projectDir, ...(scene ? [scene] : []), '--quit-after', String(frames)]
  const r = await exec(bin, args, { timeoutMs: 50000, windowId })
  const tail = outputTail(r.stdout)
  return [
    `Ran ${scene ?? 'the main scene'} headless for ${frames} frame(s): ${r.timedOut ? 'timed out after 50s' : `exit code ${r.code}`}.`,
    formatDiagnostics(parseDiagnostics(`${r.stdout}\n${r.stderr}`)),
    tail ? `Output:\n${tail}` : '',
  ].filter(Boolean).join('\n\n')
}

export async function takeScreenshot(
  exec: Exec, bin: string, projectDir: string,
  opts: { scene?: unknown; frames?: unknown; width?: unknown; height?: unknown },
  windowId?: number, tmpRoot: string = tmpdir(),
): Promise<string> {
  const scene = typeof opts.scene === 'string' && opts.scene.trim() ? toResPath(opts.scene, projectDir) : null
  const frames = clampInt(opts.frames, 30, 1, 120)
  const width = clampInt(opts.width, 1280, 64, 3840)
  const height = clampInt(opts.height, 720, 64, 2160)
  const outDir = mkdtempSync(join(tmpRoot, 'vide-godot-'))
  const args = [
    '--path', projectDir, ...(scene ? [scene] : []),
    '--write-movie', join(outDir, 'frame.png'), '--fixed-fps', '30',
    '--quit-after', String(frames), '--resolution', `${width}x${height}`,
  ]
  const r = await exec(bin, args, { timeoutMs: 55000, windowId })
  const diagnostics = formatDiagnostics(parseDiagnostics(`${r.stdout}\n${r.stderr}`))
  // The movie writer saves every frame (frame00000000.png, ...) plus a .wav: keep only the last frame.
  const pngs = readdirSync(outDir).filter((f) => f.endsWith('.png')).sort()
  const last = pngs.pop()
  for (const f of readdirSync(outDir)) if (f !== last) rmSync(join(outDir, f), { force: true })
  if (!last) {
    rmSync(outDir, { recursive: true, force: true })
    throw new Error(`Godot rendered no frames${r.timedOut ? ' (timed out after 55s)' : ` (exit code ${r.code})`}.\n${diagnostics}`)
  }
  return [
    `Screenshot of ${scene ?? 'the main scene'} after ${pngs.length + 1} frame(s) at ${width}x${height}: ${join(outDir, last)}`,
    'Read that PNG to view it.',
    diagnostics,
  ].join('\n')
}
