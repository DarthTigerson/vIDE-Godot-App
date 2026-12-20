import { useGodotSettingsStore } from './settingsStore'
import { FeatureBlock, SettingRow } from './ui'

const BIN_PLACEHOLDER = 'godot or /Applications/Godot.app/Contents/MacOS/Godot'

export function GodotSettingsPage() {
  const godotBin = useGodotSettingsStore((s) => s.godotBin)
  const setGodotBin = useGodotSettingsStore((s) => s.setGodotBin)

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Godot</h1>
        <p className="mb-4 text-sm text-fg-muted">Run Godot projects and give agents tools to check, run and screenshot them.</p>

        <FeatureBlock
          title="Godot binary"
          description="Which Godot 4 executable to run. Leave empty to use godot from your PATH, then the macOS app bundle."
        >
          <SettingRow label="Path" htmlFor="godot-bin">
            <input
              id="godot-bin"
              type="text"
              spellCheck={false}
              value={godotBin}
              placeholder={BIN_PLACEHOLDER}
              onChange={(e) => setGodotBin(e.target.value)}
              className="w-96 rounded border border-border bg-bg px-2 py-1 font-mono text-xs text-fg outline-none focus:border-accent"
            />
          </SettingRow>
        </FeatureBlock>
      </div>
    </div>
  )
}
