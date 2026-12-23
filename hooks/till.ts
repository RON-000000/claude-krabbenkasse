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

/** The input price per million tokens and the model it belongs to; Haiku 5.5 is the one model that costs more for a long prompt. */
export function inputPriceOf(model: string, isLong: boolean): { family: string; usd: number } | undefined {
  const family = familyOf(model)
  const usd = Object.hasOwn(INPUT, family) ? INPUT[family] : undefined
  if (usd === undefined) return undefined
  return { family, usd: family === 'haiku-5-5' && isLong ? 0.5 : usd }
}

/** About what it costs to write that many tokens into the cache anew; null for a model without a known price. */
export function rewriteUsd(model: string, tokens: number, ttl: '5m' | '1h'): number | null {
  const price = inputPriceOf(model, tokens > 100_000)
  return price ? (price.usd * WRITE[ttl] * tokens) / 1_000_000 : null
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

/** `850k`, `1.2 Mio.`, `48 Mio.`, `12.3 Mrd.`; rounded first, so that 999 999 reads as a million. */
export function tokensText(n: number): string {
  if (n < 1000) return String(n)
  if (n < 999_500) return `${Math.round(n / 1000)}k`
  const [size, unit] = n < 999_950_000 ? [1_000_000, 'Mio.'] : [1_000_000_000, 'Mrd.']
  return `${Number((n / size).toFixed(1))} ${unit}`
}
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

const KEEP_MS = 30 * 24 * 60 * 60_000
const KEEP_MOST = 500

/** A stored value as a memo, or undefined for anything else. */
export function memoOf(value: unknown): Memo | undefined {
  const m = value as Memo | null | undefined
  return typeof m === 'object' && typeof m?.at === 'number' && typeof m.expiresAt === 'number' && typeof m.tokens === 'number' ? m : undefined
}

/** The later of a chat's own memo and its entry in the one list that versions before 0.2 kept for all chats. */
export function latestMemo(own: unknown, list: unknown, id: string): Memo | undefined {
  const [mine, old] = [memoOf(own), memoOf((list as Record<string, unknown> | null | undefined)?.[id])]
  return mine && old ? (old.at > mine.at ? old : mine) : mine ?? old
}

/** Which keys may go: memos older than thirty days or broken, and what exceeds five hundred, oldest first to go. */
export function outdated(entries: readonly (readonly [string, unknown])[], now: number): string[] {
  const at = (value: unknown) => memoOf(value)?.at ?? -Infinity
  return [...entries].sort(([, a], [, b]) => at(b) - at(a)).filter(([, value], i) => i >= KEEP_MOST || now - at(value) > KEEP_MS).map(([key]) => key)
}

/** Whether nothing in the old list is recent enough to matter any more. */
export const isListOutdated = (list: unknown, now: number) => Object.values((list as object | null) ?? {}).every(m => now - (memoOf(m)?.at ?? -Infinity) > KEEP_MS)

/** What the box should hold so that a held text comes back and nothing typed since is lost; undefined when it is there already. */
export function boxWith(box: string, text: string): string | undefined {
  if (box.includes(text)) return undefined
  return box.trim() ? `${text}\n${box}` : text
}
