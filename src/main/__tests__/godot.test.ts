import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as g from '../godot'

type ExecResult = { code: number; stdout: string; stderr: string; timedOut?: boolean; errorCode?: string }
const ok = (stdout = '', stderr = ''): ExecResult => ({ code: 0, stdout, stderr })

// Captured from `godot --headless --check-only --script` on a broken script (Godot 4.8).
const PARSE_ERROR = [
  'Godot Engine v4.8.stable.official.6b1d9928d - https://godotengine.org',
  '',
  'SCRIPT ERROR: Parse Error: Expected parameter name.',
  '          at: GDScript::reload (res://bad_probe.gd:2)',
  'ERROR: Failed to load script "res://bad_probe.gd" with error "Parse error".',
  '   at: load (modules/gdscript/gdscript_resource_format.cpp:50)',
].join('\n')

describe('parseDiagnostics', () => {
  it('reads kind, message and res:// location', () => {
    expect(g.parseDiagnostics(PARSE_ERROR)).toEqual([
      { severity: 'error', message: 'Parse Error: Expected parameter name.', file: 'res://bad_probe.gd', line: 2, count: 1 },
      { severity: 'error', message: 'Failed to load script "res://bad_probe.gd" with error "Parse error".', count: 1 },
    ])
  })

  it('collapses repeats and strips colours', () => {
    const line = '\x1b[31mWARNING: Node not found\x1b[0m\n   at: get_node (res://player.gd:9)\n'
    const ds = g.parseDiagnostics(line.repeat(3))
    expect(ds).toEqual([{ severity: 'warning', message: 'Node not found', file: 'res://player.gd', line: 9, count: 3 }])
  })
})

describe('formatDiagnostics', () => {
  it('lists errors before warnings with counts', () => {
    const text = g.formatDiagnostics([
      { severity: 'warning', message: 'w', count: 1 },
      { severity: 'error', message: 'e', file: 'res://a.gd', line: 3, count: 2 },
    ])
    expect(text).toBe('1 error(s), 1 warning(s):\nERROR res://a.gd:3 e (x2)\nWARNING w')
  })

  it('says when there is nothing', () => {
    expect(g.formatDiagnostics([])).toBe('No errors or warnings.')
  })
})

describe('outputTail', () => {
  it('drops the banner and diagnostics', () => {
    expect(g.outputTail(`${PARSE_ERROR}\nhello\nworld`)).toBe('hello\nworld')
  })
})

describe('findGodot', () => {
  it('falls back to the macOS app bundle for the default binary', async () => {
    const exec = vi.fn(async (bin: string): Promise<ExecResult> =>
      bin === 'godot' ? { code: -1, stdout: '', stderr: '', errorCode: 'ENOENT' } : ok('4.8.stable.official\n'))
    expect(await g.findGodot(exec as g.Exec, 'godot', 'darwin')).toEqual({ bin: g.MAC_APP_BIN, version: '4.8.stable.official' })
  })

  it('uses only a configured path and says how to fix a miss', async () => {
    const exec = vi.fn(async (): Promise<ExecResult> => ({ code: -1, stdout: '', stderr: '', errorCode: 'ENOENT' }))
    await expect(g.findGodot(exec as g.Exec, '/opt/godot', 'darwin')).rejects.toThrow(/tried \/opt\/godot\)/)
    expect(exec).toHaveBeenCalledTimes(1)
  })
})

describe('project files', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'godot-test-'))
    mkdirSync(join(root, 'game/player'), { recursive: true })
    mkdirSync(join(root, 'game/.godot'), { recursive: true })
    writeFileSync(join(root, 'game/project.godot'), 'config_version=5\n[application]\nconfig/name="Alteran"\n')
    writeFileSync(join(root, 'game/main.gd'), '')
    writeFileSync(join(root, 'game/player/player.gd'), '')
    writeFileSync(join(root, 'game/.godot/cache.gd'), '')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('finds the project in the root or a direct subfolder', () => {
    expect(g.findProjectDir(join(root, 'game'))).toBe(join(root, 'game'))
    expect(g.findProjectDir(root)).toBe(join(root, 'game'))
    expect(g.findProjectDir(join(root, 'game/player'))).toBeNull()
  })

  it('resolves project_path first, then the window root', () => {
    expect(g.resolveProject(join(root, 'game/project.godot'), undefined)).toBe(join(root, 'game'))
    expect(g.resolveProject(undefined, root)).toBe(join(root, 'game'))
    expect(() => g.resolveProject(root, undefined)).toThrow(/No project.godot in/)
    expect(() => g.resolveProject(undefined, undefined)).toThrow(/Pass project_path/)
  })

  it('reads the project name', () => {
    expect(g.readProjectName(join(root, 'game'))).toBe('Alteran')
  })

  it('lists scripts as res:// paths, skipping hidden folders', () => {
    expect(g.findScripts(join(root, 'game'))).toEqual(['res://main.gd', 'res://player/player.gd'])
  })

  it('turns scene paths into res:// paths', () => {
    const dir = join(root, 'game')
    expect(g.toResPath('res://a.tscn', dir)).toBe('res://a.tscn')
    expect(g.toResPath('./scenes/a.tscn', dir)).toBe('res://scenes/a.tscn')
    expect(g.toResPath(join(dir, 'scenes/a.tscn'), dir)).toBe('res://scenes/a.tscn')
    expect(() => g.toResPath('/elsewhere/a.tscn', dir)).toThrow(/outside the project/)
    expect(() => g.toResPath('a.gd', dir)).toThrow(/\.tscn/)
  })

  it('checkProject imports, checks every script and reports what Godot printed', async () => {
    const exec = vi.fn(async (_bin: string, args: string[]): Promise<ExecResult> =>
      args.includes('res://player/player.gd') ? ok('', PARSE_ERROR) : ok())
    const text = await g.checkProject(exec as g.Exec, 'godot', join(root, 'game'))
    expect(exec.mock.calls.map((c) => c[1].at(-1))).toEqual(['--import', 'res://main.gd', 'res://player/player.gd'])
    expect(text).toContain('Checked 2 script(s)')
    expect(text).toContain('ERROR res://bad_probe.gd:2 Parse Error: Expected parameter name.')
  })

  it('runProject passes the scene and frame count', async () => {
    const exec = vi.fn(async (_bin: string, _args: string[]): Promise<ExecResult> => ok('Godot Engine v4.8\nready\n'))
    const text = await g.runProject(exec as g.Exec, 'godot', join(root, 'game'), { scene: 'a.tscn', frames: 99999 })
    expect(exec.mock.calls[0][1]).toEqual(['--headless', '--path', join(root, 'game'), 'res://a.tscn', '--quit-after', '3600'])
    expect(text).toContain('exit code 0')
    expect(text).toContain('Output:\nready')
  })

  it('takeScreenshot keeps only the last frame', async () => {
    const exec = vi.fn(async (_bin: string, args: string[]): Promise<ExecResult> => {
      const out = args[args.indexOf('--write-movie') + 1].replace(/frame\.png$/, '')
      for (const f of ['frame00000000.png', 'frame00000001.png', 'frame.wav']) writeFileSync(join(out, f), '')
      return ok()
    })
    const text = await g.takeScreenshot(exec as g.Exec, 'godot', join(root, 'game'), {}, undefined, root)
    const path = /: (\/\S+\.png)$/m.exec(text)![1]
    expect(path.endsWith('frame00000001.png')).toBe(true)
    expect(readdirSync(join(path, '..'))).toEqual(['frame00000001.png'])
    expect(exec.mock.calls[0][1]).toContain('1280x720')
  })

  it('takeScreenshot throws and cleans up when nothing rendered', async () => {
    const exec = vi.fn(async (): Promise<ExecResult> => ({ code: 1, stdout: '', stderr: PARSE_ERROR }))
    await expect(g.takeScreenshot(exec as g.Exec, 'godot', join(root, 'game'), {}, undefined, root))
      .rejects.toThrow(/no frames \(exit code 1\)[\s\S]*Parse Error/)
    expect(readdirSync(root).filter((f) => f.startsWith('vide-godot-'))).toEqual([])
    expect(existsSync(join(root, 'game'))).toBe(true)
  })
})
