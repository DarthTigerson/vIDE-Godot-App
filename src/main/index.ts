// main.js entry: registers the Godot agent tools and the handlers the panel and
// run tabs call. Never imports electron.
import type { MainVideApi } from '../vide'
import * as g from './godot'

type Handle = { kill(): void }
type ToolFn = (args: Record<string, unknown>, windowId?: number) => Promise<string>

export function activate(vide: MainVideApi): void {
  const exec: g.Exec = (bin, args, opts) => vide.process.exec(bin, args, opts)
  const handle = (method: string, fn: (payload: any, ctx: { windowId: number }) => unknown) => vide.app.handle(method, fn)

  // Pushed by each window's renderer: agent tools run without one, so main
  // keeps the binary setting and every window's project root itself.
  let configuredBin = g.DEFAULT_BIN
  const projects = new Map<number, string>()

  // findGodot runs `godot --version`, so the answer is cached per setting.
  let found: { configured: string; result: Promise<{ bin: string; version: string }> } | null = null
  const godot = () => {
    if (found?.configured !== configuredBin) {
      const result = g.findGodot(exec, configuredBin)
      found = { configured: configuredBin, result }
      // A failed lookup is retried next time (Godot may get installed meanwhile).
      result.catch(() => { if (found?.result === result) found = null })
    }
    return found.result
  }

  handle('configure', (payload: { godotBin?: string | null; projectRoot?: string | null }, ctx) => {
    if (payload && 'godotBin' in payload) configuredBin = payload.godotBin?.trim() || g.DEFAULT_BIN
    if (payload && 'projectRoot' in payload) {
      if (payload.projectRoot) projects.set(ctx.windowId, payload.projectRoot)
      else projects.delete(ctx.windowId)
    }
    return true
  })

  const tool = (name: string, fn: ToolFn) => {
    vide.agentTools.handle(name, (args, ctx) => fn(args ?? {}, ctx?.windowId))
  }
  const projectFor = (args: Record<string, unknown>, windowId?: number) =>
    g.resolveProject(args.project_path, windowId === undefined ? undefined : projects.get(windowId))

  tool('godot_check', async (a, w) => g.checkProject(exec, (await godot()).bin, projectFor(a, w), w))
  tool('godot_run', async (a, w) => g.runProject(exec, (await godot()).bin, projectFor(a, w), a, w))
  tool('godot_screenshot', async (a, w) => g.takeScreenshot(exec, (await godot()).bin, projectFor(a, w), a, w))

  // ---- panel ----
  handle('info', async (_payload, ctx) => {
    const root = projects.get(ctx.windowId)
    const projectDir = root ? g.findProjectDir(root) : null
    let version: string | null = null
    let error: string | null = null
    try { version = (await godot()).version } catch (e) { error = (e as Error).message }
    return { projectDir, name: projectDir ? g.readProjectName(projectDir) : null, version, error }
  })

  handle('openEditor', async ({ projectDir }: { projectDir: string }) => {
    // Not tied to a window: the editor outlives the vIDE window that opened it.
    vide.process.spawn((await godot()).bin, ['--editor', '--path', projectDir], {})
    return true
  })

  // ---- runs: one game process per streamId, output streamed to the requesting window ----
  const runs = new Map<string, { proc: Handle; windowId: number }>()

  function stopRun(streamId: string): void {
    const entry = runs.get(streamId)
    if (!entry) return
    entry.proc.kill()
    runs.delete(streamId)
  }

  handle('run', async ({ streamId, projectDir, scene }: { streamId: string; projectDir: string; scene?: string | null }, ctx) => {
    stopRun(streamId)
    const windowId = ctx.windowId
    const send = (data: string) => vide.app.emit('run:data', { streamId, data }, { windowId })
    let bin: string
    try {
      bin = (await godot()).bin
    } catch (e) {
      send(`${(e as Error).message}\r\n`)
      vide.app.emit('run:exit', { streamId, code: 1 }, { windowId })
      return
    }
    const args = ['--path', projectDir, ...(scene ? [g.toResPath(scene, projectDir)] : [])]
    const proc = vide.process.spawn(
      bin,
      args,
      {
        onStdout: send,
        onStderr: send,
        onExit: (code) => {
          // A newer run with the same id may have replaced this one.
          if (runs.get(streamId)?.proc === proc) runs.delete(streamId)
          vide.app.emit('run:exit', { streamId, code: code ?? 1 }, { windowId })
        },
      },
      { windowId },
    )
    runs.set(streamId, { proc, windowId })
  })

  handle('stopRun', ({ streamId }: { streamId: string }) => stopRun(streamId))

  vide.windows.onClose((windowId) => {
    projects.delete(windowId)
    for (const [streamId, entry] of [...runs]) {
      if (entry.windowId === windowId) stopRun(streamId)
    }
  })

  disposeAll = () => {
    for (const id of [...runs.keys()]) stopRun(id)
  }
}

let disposeAll: () => void = () => {}

export function deactivate(): void {
  disposeAll()
}
