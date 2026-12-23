export type Phase = 'warm' | 'bald' | 'kalt'
/** What the quiet row says; `left` is in minutes. */
export type Till = { phase: Phase; left: number; tokens: number; usd: number | null }
/** What the crab asks. `id` tells one question from the next. */
export type Question = {
  id: number
  tokens: number
  usd: number | null
  why: 'zeit' | 'modell'
  hasFiles: boolean
  canCompact: boolean
  isTest: boolean
}

declare module 'claude-code' {
  interface PluginState {
    krabbenkasse: { till: Shaped<Till | null>; question: Shaped<Question | null>; favorite: string }
  }
}
