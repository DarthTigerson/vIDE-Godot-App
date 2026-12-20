import { useEffect, useState } from 'react'
import { loadInfo, openEditor, runGame } from './actions'
import { getVide } from './vide'
import type { ProjectInfo } from './types'

export function GodotPanel() {
  const [info, setInfo] = useState<ProjectInfo | null>(null)

  useEffect(() => {
    let live = true
    const refresh = () => { void loadInfo().then((i) => { if (live) setInfo(i) }) }
    refresh()
    const off = getVide().project.subscribe(refresh)
    return () => { live = false; off() }
  }, [])

  const pill = getVide().ui.components.pillButtonClass

  return (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="px-3 py-2 text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-muted">Godot</div>
      <div className="px-3 flex flex-col gap-3">
        {!info ? (
          <p className="text-xs text-fg-subtle">Looking for Godot…</p>
        ) : info.error ? (
          <p className="text-xs text-fg-muted">{info.error}</p>
        ) : !info.projectDir ? (
          <p className="text-xs text-fg-muted">No project.godot in this folder or its direct subfolders.</p>
        ) : (
          <>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-medium text-fg truncate">{info.name}</span>
              <span className="text-[0.625rem] text-fg-subtle truncate" title={info.projectDir}>{info.projectDir}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={pill} onClick={() => runGame(info)}>Run game</button>
              <button type="button" className={pill} onClick={() => openEditor(info)}>Open in Godot</button>
            </div>
          </>
        )}
        {info?.version && <p className="text-[0.625rem] text-fg-subtle">Godot {info.version}</p>}
      </div>
    </div>
  )
}
