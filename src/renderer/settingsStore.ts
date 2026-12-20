import { create } from 'zustand'
import { getVide } from './vide'

// Stored by vIDE as `vide:godot:<key>`.
const GODOT_BIN_KEY = 'godotBin'

interface GodotSettingsStore {
  // Empty means "godot on PATH, then the macOS app bundle".
  godotBin: string
  setGodotBin: (value: string) => void
}

export const useGodotSettingsStore = create<GodotSettingsStore>((set) => ({
  godotBin: '',
  setGodotBin: (value) => {
    getVide().settings.set(GODOT_BIN_KEY, value.trim() || null)
    set({ godotBin: value })
  },
}))

// Loads the persisted value and keeps the store in step with later writes
// (another window's change, a settings sync). Returns the unsubscribe.
export function initGodotSettings(): () => void {
  const s = getVide().settings
  const apply = () => useGodotSettingsStore.setState({ godotBin: s.get(GODOT_BIN_KEY) ?? '' })
  apply()
  return s.subscribe(GODOT_BIN_KEY, apply)
}
