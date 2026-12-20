import { useCallback, useEffect, useMemo, useState } from 'react'
import { LiveView } from './LiveView'
import { getVide } from './vide'

const btnClass =
  'px-2 py-1 text-xs rounded border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors'

// One game run per tab. Restart bumps the generation, which gives the terminal
// a new streamKey (so it restarts) and a new streamId (so the old run's exit
// event can't mark the new one stopped).
export function RunPage({ projectDir, name, scene }: { projectDir: string; name: string; scene: string | null }) {
  const base = useMemo(() => `godot-run-${Math.random().toString(36).slice(2)}`, [])
  const [generation, setGeneration] = useState(0)
  const [exitCode, setExitCode] = useState<number | null>(null)
  const streamId = `${base}-${generation}`

  useEffect(() => {
    setExitCode(null)
    return getVide().app.on('run:exit', (p) => {
      const e = p as { streamId: string; code: number }
      if (e.streamId === streamId) setExitCode(e.code)
    })
  }, [streamId])

  const start = useCallback((write: (chunk: string) => void) => {
    const vide = getVide()
    let running = true
    const offData = vide.app.on('run:data', (p) => {
      const e = p as { streamId: string; data: string }
      if (e.streamId === streamId) write(e.data)
    })
    const offExit = vide.app.on('run:exit', (p) => {
      const e = p as { streamId: string; code: number }
      if (e.streamId !== streamId) return
      running = false
      write(`\r\n[exited with code ${e.code}]\r\n`)
    })
    void vide.app.call('run', { streamId, projectDir, scene })
    return () => {
      offData()
      offExit()
      if (running) void vide.app.call('stopRun', { streamId })
    }
  }, [streamId, projectDir, scene])

  const running = exitCode === null
  const View = getVide().terminal.View

  return (
    <div className="h-full flex flex-col bg-panel">
      <div className="p-6 pb-4 shrink-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-semibold text-fg mb-1 flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${running ? 'bg-green-400' : 'bg-fg-subtle'}`} />
              {name}
            </h1>
            <p className="text-sm text-fg-muted">
              {scene ?? 'Main scene'} · {running ? 'Running' : `Exited with code ${exitCode}`}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {running && (
              <button type="button" className={btnClass} onClick={() => void getVide().app.call('stopRun', { streamId })}>Stop</button>
            )}
            <button type="button" className={btnClass} onClick={() => setGeneration((n) => n + 1)}>
              {running ? 'Restart' : 'Run again'}
            </button>
          </div>
        </div>
      </div>
      <div className="flex-[2] min-h-0 px-6 pb-4">
        <LiveView streamId={streamId} running={running} />
      </div>
      <div className="flex-1 min-h-0 px-6 pb-6">
        <View start={start} streamKey={streamId} zoomKey="godot-run" placeholder="Starting Godot…" />
      </div>
    </div>
  )
}
