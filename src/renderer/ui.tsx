/* eslint-disable @typescript-eslint/no-explicit-any */
// Thin wrappers over vIDE's shared components (vide.ui.components), resolved
// at render time because `vide` only exists after activate().
import { getVide } from './vide'

const c = () => getVide().ui.components

export function FeatureBlock(props: Record<string, any>) {
  const F = c().FeatureBlock
  return <F {...props} />
}

export function SettingRow(props: Record<string, any>) {
  const R = c().SettingRow
  return <R {...props} />
}
