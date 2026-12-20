import { GodotPanel } from './GodotPanel'
import { RunPage } from './RunPage'
import { GodotSettingsPage } from './SettingsPage'
import { GodotIcon } from './icons'
import { initGodotSettings, useGodotSettingsStore } from './settingsStore'
import { loadInfo, openEditor, runGame, unavailableReason } from './actions'
import { setVide } from './vide'
import type { Json, VideRendererApi } from '../vide'
import type { ProjectInfo } from './types'

let teardown: Array<() => void> = []

export function activate(vide: VideRendererApi): void {
  setVide(vide)
  teardown.push(initGodotSettings())

  // Agent tools run in main with no renderer to ask, so main is told the
  // project root and binary up front and on every change.
  let info: ProjectInfo | null = null
  const configure = () => {
    void vide.app.call('configure', {
      projectRoot: vide.project.root(),
      godotBin: useGodotSettingsStore.getState().godotBin,
    }).then(loadInfo).then((i) => { info = i })
  }
  configure()
  teardown.push(vide.project.subscribe(configure))
  teardown.push(useGodotSettingsStore.subscribe(configure))

  teardown.push(vide.ui.registerSidebarPanel({
    title: 'Godot',
    icon: GodotIcon,
    component: GodotPanel,
    requiresProject: true,
  }).dispose)

  teardown.push(vide.ui.registerSettingsPage({ title: 'Godot', component: GodotSettingsPage }).dispose)

  teardown.push(
    vide.ui.registerTabKind('run', {
      title: (params: Json) => String((params as { name?: string } | null)?.name ?? 'Godot'),
      component: ({ params }) => {
        const p = (params ?? {}) as { projectDir?: string; name?: string; scene?: string | null }
        return <RunPage projectDir={p.projectDir ?? ''} name={p.name ?? 'Godot'} scene={p.scene ?? null} />
      },
    }).dispose,
  )

  teardown.push(vide.commands.register({
    id: 'godot.run',
    label: 'Godot: Run game',
    keywords: ['play', 'start'],
    disabledReason: () => unavailableReason(info),
    action: () => { if (info) runGame(info) },
  }).dispose)

  teardown.push(vide.commands.register({
    id: 'godot.editor',
    label: 'Godot: Open in Godot editor',
    disabledReason: () => unavailableReason(info),
    action: () => { if (info) openEditor(info) },
  }).dispose)
}

export function deactivate(): void {
  for (const off of teardown.reverse()) {
    try { off() } catch { /* best effort */ }
  }
  teardown = []
  setVide(null)
}
