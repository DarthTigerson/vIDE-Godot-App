export interface ProjectInfo {
  projectDir: string | null
  name: string | null
  version: string | null
  error: string | null
}

export interface RunTabParams {
  projectDir: string
  name: string
  scene: string | null
  [k: string]: string | null
}
