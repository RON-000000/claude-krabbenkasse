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

/** Model with its marks (`~l` long prompt, `~f` fast mode, `~a` advisor and the like), then new input, cache writes for 5 minutes and for 1 hour, cache reads, output. */
export type Row = [model: string, input: number, write5m: number, write1h: number, read: number, output: number]
export type Kinds = { input: number; write: number; read: number; output: number }
/** The counted tokens: numbers and model names alone, never a title or a folder. Times are in seconds. */
export type Tally = {
  phase: 'zaehlt' | 'bereit' | 'fehlt' | 'fehler'
  percent: number
  /** Whether other projects are still being counted. */
  hasRest: boolean
  since: number
  main: Row[]
  sub: Row[]
  project: Row[]
  today: number
  week: number
  first: number
}
/** How the pane stands; `drawn` grows whenever the titles in memory changed. */
export type View = { isWide: boolean; drawn: number }

declare module 'claude-code' {
  interface PluginState {
    krabbenkasse: { till: Shaped<Till | null>; question: Shaped<Question | null>; favorite: string; tally: Shaped<Tally | null>; view: Shaped<View> }
  }
}
