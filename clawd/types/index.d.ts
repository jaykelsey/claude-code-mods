/** The scene Clawd shows in the band. */
export type Scene =
  | 'idle'
  | 'relax'
  | 'sleep'
  | 'done'
  | 'oops'
  | 'working'
  | 'backpack'
  | 'read'
  | 'terminal'
  | 'write'
  | 'web'
  | 'waiting'
  | 'delegate'
  | 'cheer'
  | 'facepalm'
  | 'commit'

declare module 'claude-code' {
  interface PluginState {
    clawd: { scene: Scene }
  }
}
