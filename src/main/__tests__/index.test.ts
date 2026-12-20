import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activate, deactivate } from '../index'
import type { AgentToolHandler, MainVideApi } from '../../vide'

type Handlers = { onStdout?(c: string): void; onStderr?(c: string): void; onExit?(code: number | null): void }
type ExecResult = { code: number; stdout: string; stderr: string; timedOut?: boolean; errorCode?: string }

function makeFake() {
  const handlers = new Map<string, (p: any, ctx: { windowId: number }) => any>()
  const tools = new Map<string, AgentToolHandler>()
  const emits: { event: string; payload: unknown; opts?: { windowId?: number } }[] = []
  const spawns: { bin: string; args: string[]; h: Handlers; opts?: { windowId?: number }; kill: ReturnType<typeof vi.fn> }[] = []
  let closeCb: (id: number) => void = () => {}
  const exec = vi.fn(async (_b: string, _a: string[]): Promise<ExecResult> => ({ code: 0, stdout: '4.8.stable\n', stderr: '' }))
  const vide = {
    apiVersion: 1,
    appId: 'godot',
    agentTools: { handle: (name, fn) => { tools.set(name, fn); return () => tools.delete(name) } },
    app: {
      handle: (m, fn) => { handlers.set(m, fn); return () => handlers.delete(m) },
      emit: (event, payload, opts) => { emits.push({ event, payload, opts }) },
    },
    process: {
      exec,
      spawn: (bin, args, h, opts) => {
        const kill = vi.fn()
        spawns.push({ bin, args, h, opts, kill })
        return { kill }
      },
    },
    windows: { onClose: (cb) => { closeCb = cb; return () => {} } },
  } as MainVideApi
  return { vide, handlers, tools, emits, spawns, exec, close: (id: number) => closeCb(id) }
}

describe('main activate', () => {
  let f: ReturnType<typeof makeFake>
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'godot-index-'))
    writeFileSync(join(root, 'project.godot'), 'config/name="Alteran"\n')
    f = makeFake()
    activate(f.vide)
  })
  afterEach(() => { deactivate(); rmSync(root, { recursive: true, force: true }) })
  const call = (m: string, p: unknown, windowId = 1) => f.handlers.get(m)!(p, { windowId })

  it('registers every handler and tool', () => {
    for (const m of ['configure', 'info', 'openEditor', 'run', 'stopRun', 'livePort']) expect(f.handlers.has(m), m).toBe(true)
    expect([...f.tools.keys()]).toEqual(['godot_check', 'godot_run', 'godot_screenshot'])
  })

  it('tools use the calling window\'s project and the configured binary', async () => {
    call('configure', { projectRoot: root, godotBin: '/opt/godot' }, 3)
    const text = await f.tools.get('godot_run')!({}, { windowId: 3 })
    expect(f.exec.mock.calls.at(-1)![0]).toBe('/opt/godot')
    expect(f.exec.mock.calls.at(-1)![1]).toContain(root)
    expect(text).toContain('Ran the main scene headless')
    await expect(f.tools.get('godot_run')!({}, { windowId: 4 })).rejects.toThrow(/Pass project_path/)
  })

  it('info reports the project and Godot version', async () => {
    call('configure', { projectRoot: root }, 1)
    expect(await call('info', undefined)).toEqual({ projectDir: root, name: 'Alteran', version: '4.8.stable', error: null })
  })

  it('run streams output to the requesting window and stopRun kills it', async () => {
    await call('run', { streamId: 's1', projectDir: root, scene: null }, 7)
    const s = f.spawns[0]
    expect(s.args).toEqual(['--path', root, '-s', expect.stringMatching(/live_bridge\.gd$/), '--', expect.stringMatching(/^--vide-live-port=\d+$/)])
    expect(s.opts).toEqual({ windowId: 7 })
    s.h.onStdout!('hi')
    expect(f.emits).toContainEqual({ event: 'run:data', payload: { streamId: 's1', data: 'hi' }, opts: { windowId: 7 } })
    const port = Number(s.args.at(-1)!.split('=')[1])
    expect(f.emits).toContainEqual({ event: 'run:live', payload: { streamId: 's1', port }, opts: { windowId: 7 } })
    expect(await call('livePort', { streamId: 's1' }, 7)).toBe(port)
    call('stopRun', { streamId: 's1' })
    expect(s.kill).toHaveBeenCalled()
    expect(await call('livePort', { streamId: 's1' }, 7)).toBeNull()
  })

  it('closing a window kills its runs', async () => {
    await call('run', { streamId: 's1', projectDir: root }, 7)
    f.close(7)
    expect(f.spawns[0].kill).toHaveBeenCalled()
  })

  it('run reports a missing Godot instead of spawning', async () => {
    f.exec.mockResolvedValue({ code: -1, stdout: '', stderr: '', errorCode: 'ENOENT' })
    call('configure', { godotBin: '/nope' })
    await call('run', { streamId: 's2', projectDir: root }, 2)
    expect(f.spawns).toHaveLength(0)
    expect(f.emits.at(-1)).toEqual({ event: 'run:exit', payload: { streamId: 's2', code: 1 }, opts: { windowId: 2 } })
  })
})
