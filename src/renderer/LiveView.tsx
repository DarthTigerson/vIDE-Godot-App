import { useEffect, useRef, useState } from 'react'
import { getVide } from './vide'

// Shows the frames live_bridge.gd streams from a running game. The port comes
// from main (run:live, or livePort if this mounted late); the game takes a
// moment to boot, so the socket retries until it connects.
export function LiveView({ streamId, running }: { streamId: string; running: boolean }) {
  const [port, setPort] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)
  const img = useRef<HTMLImageElement>(null)

  useEffect(() => {
    setPort(null)
    const vide = getVide()
    const off = vide.app.on('run:live', (p) => {
      const e = p as { streamId: string; port: number }
      if (e.streamId === streamId) setPort(e.port)
    })
    void vide.app.call<number | null>('livePort', { streamId }).then((p) => { if (p) setPort(p) })
    return off
  }, [streamId])

  useEffect(() => {
    if (!port || !running) return
    let ws: WebSocket | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let url: string | null = null
    let closed = false
    const connect = () => {
      ws = new WebSocket(`ws://127.0.0.1:${port}`)
      ws.binaryType = 'blob'
      ws.onopen = () => setConnected(true)
      ws.onmessage = (e) => {
        const next = URL.createObjectURL(e.data as Blob)
        if (img.current) img.current.src = next
        if (url) URL.revokeObjectURL(url)
        url = next
      }
      ws.onclose = () => {
        setConnected(false)
        if (!closed) retry = setTimeout(connect, 500)
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      ws?.close()
      if (url) URL.revokeObjectURL(url)
      setConnected(false)
    }
  }, [port, running])

  return (
    <div className="relative h-full w-full rounded border border-border bg-black overflow-hidden flex items-center justify-center">
      <img ref={img} alt="" className={`max-h-full max-w-full object-contain ${connected ? '' : 'hidden'}`} />
      {!connected && (
        <span className="text-xs text-fg-subtle">{running ? 'Waiting for the game…' : 'Not running'}</span>
      )}
    </div>
  )
}
