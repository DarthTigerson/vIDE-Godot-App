import { getVide } from './vide'
import type { ProjectInfo, RunTabParams } from './types'

export const loadInfo = () => getVide().app.call<ProjectInfo>('info')

export function runGame(info: ProjectInfo, scene: string | null = null): void {
  if (!info.projectDir) return
  const params: RunTabParams = { projectDir: info.projectDir, name: info.name ?? 'Godot', scene }
  getVide().ui.openTab('run', params)
}

export function openEditor(info: ProjectInfo): void {
  if (info.projectDir) void getVide().app.call('openEditor', { projectDir: info.projectDir })
}

// Why an action can't run yet, for palette commands' disabledReason.
export function unavailableReason(info: ProjectInfo | null): string | undefined {
  if (!info) return 'Loading…'
  if (info.error) return info.error
  if (!info.projectDir) return 'No project.godot in the open folder'
  return undefined
}
