import type { SessionPromptCache } from 'claude-code'

import type { Phase, Question, Till } from '../types'

// US dollars per million input tokens at list price, from https://platform.claude.com/docs/en/about-claude/pricing (December 2026).
const INPUT: Record<string, number> = {
  'fable-5-2': 8, 'fable-5-1': 10, 'fable-5': 10, 'mythos-5-2': 8, 'mythos-5-1': 10, 'mythos-5': 10,
  'opus-5-6': 4, 'opus-5-5': 4, 'opus-5': 5, 'opus-4-8': 5, 'opus-4-7': 5, 'opus-4-6': 5, 'opus-4-5': 5, 'opus-4-1': 15, 'opus-4': 15,
  'sonnet-5-6': 2, 'sonnet-5-5': 2, 'sonnet-5': 2, 'sonnet-4-6': 3, 'sonnet-4-5': 3, 'sonnet-4': 3, 'haiku-5-5': 0.1, 'haiku-4-5': 1,
}
// What writing into the cache costs of the input price, by how long the cache lives.
const WRITE = { '5m': 1.25, '1h': 2 } as const

/** `claude-opus-5-6[1m]` and `claude-sonnet-4-5-20250929` as `opus-5-6` and `sonnet-4-5`. */
export function familyOf(model: string): string {
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d)(?:-(\d)(?!\d))?/.exec(model.toLowerCase())
  return m ? [m[1], m[2], m[3]].filter(Boolean).join('-') : ''
}

/** About what it costs to write that many tokens into the cache anew; null for a model without a known price. */
export function rewriteUsd(model: string, tokens: number, ttl: '5m' | '1h'): number | null {
  const family = familyOf(model)
  const input = Object.hasOwn(INPUT, family) ? INPUT[family] : undefined
  if (input === undefined) return null
  // Haiku 5.5 is the one model that costs more for a long prompt.
  const price = family === 'haiku-5-5' && tokens > 100_000 ? 0.5 : input
  return (price * WRITE[ttl] * tokens) / 1_000_000
}

/** What was known of a conversation when its last answer came, kept so that a resumed one can be judged. */
export type Memo = { at: number; expiresAt: number; tokens: number; ttl: '5m' | '1h'; model: string }

export type Reading = { cache: SessionPromptCache | undefined; memo: Memo | undefined; model: string; now: number }
export type State = { isCold: boolean; why: 'zeit' | 'modell'; tokens: number; ttl: '5m' | '1h'; expiresAt: number }

/**
 * How the cache stands, or undefined where nothing reliable says so: a new chat, or one just compacted,
 * whose new size Claude Code tells only with the next answer. Not knowing never leads to a question.
 */
export function stateOf({ cache, memo, model, now }: Reading): State | undefined {
  const switched = Boolean(memo && memo.model && model && familyOf(memo.model) !== familyOf(model))
  if (cache) {
    if (cache.recacheTokens === undefined) return undefined
    const expiresAt = cache.expiresAt ?? 0
    // The cache belongs to a model, so a warm one of another model does not help.
    const isWarm = cache.isWarm && expiresAt > now && !switched
    return { isCold: !isWarm, why: switched && cache.isWarm && expiresAt > now ? 'modell' : 'zeit', tokens: cache.recacheTokens, ttl: cache.ttl, expiresAt }
  }
  if (!memo) return undefined
  const isWarm = memo.expiresAt > now && !switched
  return { isCold: !isWarm, why: switched && memo.expiresAt > now ? 'modell' : 'zeit', tokens: memo.tokens, ttl: memo.ttl, expiresAt: memo.expiresAt }
}

export function phaseOf(s: State, now: number): Phase {
  if (s.isCold) return 'kalt'
  return s.expiresAt - now <= (s.ttl === '1h' ? 10 : 1.5) * 60_000 ? 'bald' : 'warm'
}

export function tillOf(s: State | undefined, model: string, threshold: number, now: number): Till | null {
  if (!s || s.tokens < threshold) return null
  return { phase: phaseOf(s, now), left: s.isCold ? 0 : Math.max(1, Math.ceil((s.expiresAt - now) / 60_000)), tokens: s.tokens, usd: rewriteUsd(model, s.tokens, s.ttl) }
}

/** The senders a person stands behind. Everything else could not answer, so it is never asked. */
const PERSONS = new Set(['composer', 'bridge', 'sdk', 'unclassified'])

export type Prompt = { text: string; origin: { kind: string }; command?: unknown; isMeta?: boolean; turnId?: string; attachments?: readonly unknown[] }

/** Whether a prompt may be held for a question at all. */
export function isAskable(p: Prompt, hasSurface: boolean): boolean {
  if (!hasSurface || p.command || p.isMeta || p.turnId !== undefined) return false
  if (!PERSONS.has(p.origin.kind)) return false
  return p.text.trim() !== '' && !/^\s*[/!]/.test(p.text)
}

export function questionOf(p: Prompt, s: State, model: string, id: number): Question {
  const hasFiles = Boolean(p.attachments?.length)
  return {
    id, tokens: s.tokens, usd: rewriteUsd(model, s.tokens, s.ttl), why: s.why, hasFiles, isTest: false,
    // After compacting, the text is sent again by the mod, and then neither pictures nor @files come along.
    canCompact: !hasFiles && !/(^|\s)@\S/.test(p.text),
  }
}

export const tokensText = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} Mio.` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
export const usdText = (usd: number) => (usd < 0.01 ? 'unter 0.01 $' : `rund ${usd.toFixed(2)} $`)

export const LABELS = { send: 'Trotzdem senden', back: 'Zurück ins Eingabefeld', drop: 'Nicht senden', compact: 'Erst verkleinern, dann senden', close: 'Schliessen' } as const

/** The two lines of the question. */
export function questionText(q: Question): { title: string; detail: string } {
  const price = q.usd === null ? '' : `, ${usdText(q.usd)}`
  return {
    title: q.why === 'modell' ? 'Neues Modell, kalte Kasse.' : 'Der Chat ist abgekühlt.',
    detail: `Claude muss ${tokensText(q.tokens)} Tokens neu einlesen${price}.${q.hasFiles ? ' Beim Abbrechen musst du Bilder und Dateien neu anhängen.' : ''}`,
  }
}

export function tillText(t: Till): string {
  const size = `${tokensText(t.tokens)} Tokens`
  if (t.phase === 'kalt') return `Cache kalt · nächste Nachricht liest ${size} neu ein${t.usd === null ? '' : `, ${usdText(t.usd)}`}`
  return `${t.phase === 'bald' ? 'Cache nur noch' : 'Cache noch'} ${t.left} Min. warm · ${size}`
}

/** The kept memos with one more, the latest thirty of them. */
export function remember(all: unknown, id: string, memo: Memo): Record<string, Memo> {
  const known = typeof all === 'object' && all !== null && !Array.isArray(all) ? (all as Record<string, Memo>) : {}
  return Object.fromEntries(Object.entries({ ...known, [id]: memo }).filter(([, m]) => typeof m?.at === 'number').sort(([, a], [, b]) => b.at - a.at).slice(0, 30))
}

/** What the box should hold so that a held text comes back and nothing typed since is lost; undefined when it is there already. */
export function boxWith(box: string, text: string): string | undefined {
  if (box.includes(text)) return undefined
  return box.trim() ? `${text}\n${box}` : text
}
