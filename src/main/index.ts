// main.js entry: registers the Godot agent tools and the handlers the panel and
// run tabs call. Never imports electron.
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { MainVideApi } from '../vide'
import * as g from './godot'

// Asks the OS for an unused localhost port for the live bridge to listen on.
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number }
      srv.close(() => resolve(port))
    })
  })
}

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
  const runs = new Map<string, { proc: Handle; windowId: number; port: number }>()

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
    const port = await freePort()
    const args = g.liveRunArgs(projectDir, join(__dirname, 'live_bridge.gd'), port, scene)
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
    runs.set(streamId, { proc, windowId, port })
    vide.app.emit('run:live', { streamId, port }, { windowId })
  })

  handle('stopRun', ({ streamId }: { streamId: string }) => stopRun(streamId))
  // The run tab's live view may mount after run:live was emitted, so it can also ask.
  handle('livePort', ({ streamId }: { streamId: string }) => runs.get(streamId)?.port ?? null)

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
