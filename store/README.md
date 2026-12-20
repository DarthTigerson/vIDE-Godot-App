# Godot for vIDE

Run Godot 4 projects from the sidebar, and give AI agents tools to check, run and see your game.

## What it does

- Run the game from the sidebar or the Action Palette, with its output in an editor tab
- Open the project in the Godot editor
- Agent tools:
  - `godot_check` parses every script and reports errors with file and line
  - `godot_run` runs a scene headless for some frames and reports runtime errors
  - `godot_screenshot` renders a scene and saves the last frame as a PNG the agent can look at

## Needs

Godot 4 (`brew install --cask godot` on macOS), on your PATH or in `/Applications`.

## Settings

Settings › Godot sets which Godot binary to run.
