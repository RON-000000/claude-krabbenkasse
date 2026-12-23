import type { Kinds, Row, Tally } from '../types'
import { inputPriceOf, tokensText } from './till'

/** What the counter prints for the pane beside the numbers: titles and folder names, which are never stored. */
export type ChatLine = { id: string; rows: Row[]; last: number; title: string }
export type ProjectLine = { id: string; rows: Row[]; name: string; isOwn: boolean }
export type Details = { chats: ChatLine[]; chatCount: number; projects: ProjectLine[]; projectCount: number }
export type Report = { tally: Tally; details: Details | undefined; isBusy: boolean; left: number }

const isRow = (r: unknown): r is Row => Array.isArray(r) && r.length === 6 && typeof r[0] === 'string' && r.slice(1).every(n => typeof n === 'number' && Number.isFinite(n))
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : [])
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : [])
const numberOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const lineOf = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim()

/** The counter's one line of JSON, or undefined for anything else. */
export function reportOf(stdout: string): Report | undefined {
  let raw: Record<string, any>
  try {
    raw = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (raw?.v !== 1) return undefined
  const [left, ownLeft] = [numberOf(raw.left), numberOf(raw.ownLeft)]
  return {
    isBusy: raw.busy === true,
    left,
    tally: {
      phase: ownLeft > 0 ? 'zaehlt' : 'bereit',
      percent: numberOf(raw.percent),
      hasRest: left > 0,
      since: numberOf(raw.since),
      main: rowsOf(raw.chat?.main),
      sub: rowsOf(raw.chat?.sub),
      project: rowsOf(raw.project?.rows),
      today: numberOf(raw.project?.today),
      week: numberOf(raw.project?.week),
      first: numberOf(raw.project?.first),
    },
    details: raw.chats && {
      chatCount: numberOf(raw.chatCount),
      chats: listOf(raw.chats).map(c => ({ id: String(c.id), rows: rowsOf(c.rows), last: numberOf(c.last), title: lineOf(c.title) })),
      projectCount: numberOf(raw.projectCount),
      projects: listOf(raw.projects).map(p => ({ id: String(p.id), rows: rowsOf(p.rows), name: lineOf(p.name), isOwn: p.isOwn === true })),
    },
  }
}

/** Without any number yet: what the row and the pane say meanwhile, or why there will be none. */
export const tallyWith = (phase: Tally['phase']): Tally => ({ phase, percent: 0, hasRest: phase === 'zaehlt', since: 0, main: [], sub: [], project: [], today: 0, week: 0, first: 0 })

export function kindsOf(rows: readonly Row[]): Kinds {
  const k = { input: 0, write: 0, read: 0, output: 0 }
  for (const [, input, w5, w1, read, output] of rows) {
    k.input += input
    k.write += w5 + w1
    k.read += read
    k.output += output
  }
  return k
}
export const totalOf = (rows: readonly Row[]): number => rows.reduce((n, r) => n + r[1] + r[2] + r[3] + r[4] + r[5], 0)

// What reading from the cache costs of the input price: a tenth, but less for these.
// From the same page as the prices in till.ts.
const READ: Record<string, number> = {
  'fable-5-2': 0.025, 'mythos-5-2': 0.025, 'fable-5-1': 0.025, 'mythos-5-1': 0.025,
  'opus-5-6': 0.05, 'opus-5-5': 0.05, 'sonnet-5-6': 0.05, 'sonnet-5-5': 0.05,
}
// On that page the output of every model costs five times its input, and the fast mode twice.
const OUTPUT = 5
const FAST = 2

/** The value at list price by kind; tokens of models without a known price are left out and told apart. */
export type Value = { usd: number; kinds: Kinds; unpriced: number }
export function valueOf(rows: readonly Row[]): Value {
  const v: Value = { usd: 0, kinds: { input: 0, write: 0, read: 0, output: 0 }, unpriced: 0 }
  for (const row of rows) {
    const [key, input, w5, w1, read, output] = row
    const [model = '', ...flags] = key.split('~')
    const found = inputPriceOf(model, flags.includes('l'))
    if (!found) {
      v.unpriced += totalOf([row])
      continue
    }
    const each = (found.usd * (flags.includes('f') ? FAST : 1)) / 1_000_000
    v.kinds.input += input * each
    v.kinds.write += (w5 * 1.25 + w1 * 2) * each
    v.kinds.read += read * (READ[found.family] ?? 0.1) * each
    v.kinds.output += output * OUTPUT * each
  }
  v.usd = v.kinds.input + v.kinds.write + v.kinds.read + v.kinds.output
  return v
}

/** `14 200 $`, `62 $`, `4.20 $`; the sums are rough, so big ones carry no cents. */
export function moneyText(usd: number): string {
  if (usd < 0.01) return 'unter 0.01 $'
  if (usd < 20) return `${usd.toFixed(2)} $`
  return `${String(Math.round(usd)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')} $`
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
export function dateText(seconds: number): string {
  const d = new Date(seconds * 1000)
  return `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** The words beside the cache in the quiet row; '' as long as there is nothing to tell. */
export function countText(t: Tally | null): string {
  if (!t || t.phase === 'fehlt' || t.phase === 'fehler') return ''
  if (t.phase === 'zaehlt') return `Tokens: wird gezählt …${t.percent ? ` ${t.percent} %` : ''}`
  const [chat, project] = [totalOf([...t.main, ...t.sub]), totalOf(t.project)]
  if (!project) return ''
  return `${chat ? `Chat ${tokensText(chat)} · ` : ''}Projekt ${tokensText(project)} Tokens`
}

/** Why no numbers stand there, or that they are on their way; '' where they do. */
export function troubleText(t: Tally | null): string {
  if (!t || t.phase === 'zaehlt') return `Tokens: wird gezählt …${t?.percent ? ` ${t.percent} %` : ''} Beim ersten Mal dauert das bis zu ein paar Minuten, du kannst normal weiterarbeiten.`
  if (t.phase === 'fehlt') return 'Zum Zählen der Tokens braucht die Krabbe das Programm Perl. Auf diesem Gerät findet sie es nicht.'
  if (t.phase === 'fehler') return 'Das Zählen der Tokens hat nicht geklappt. Nach der nächsten Antwort versucht es die Krabbe wieder.'
  return totalOf(t.project) ? '' : 'In diesem Projekt sind noch keine Tokens gezählt. Sie kommen mit der nächsten Antwort.'
}

export const KINDS: readonly { key: keyof Kinds; label: string }[] = [
  { key: 'input', label: 'Neu gelesen' },
  { key: 'write', label: 'In den Cache geschrieben' },
  { key: 'read', label: 'Aus dem Cache gelesen' },
  { key: 'output', label: 'Geschrieben' },
]

/** Why the big number does not mislead. */
export function cacheHint(rows: readonly Row[]): string {
  const total = totalOf(rows)
  const share = total ? Math.floor((100 * kindsOf(rows).read) / total) : 0
  return share < 50 ? '' : `${share} % davon hat Claude nur aus dem Cache gelesen. Das kostet je nach Modell ein Zehntel bis ein Vierzigstel von neu gelesenen Tokens.`
}

/** The value in one sentence, with what it leaves out. */
export function valueText(v: Value): string {
  const rest = v.unpriced ? ` Ohne ${tokensText(v.unpriced)} Tokens von Modellen, deren Preis die Krabbe nicht kennt.` : ''
  if (v.usd === 0) return rest.trim()
  return `Zum Listenpreis ${v.usd < 0.01 ? '' : 'rund '}${moneyText(v.usd)}, im Abo nur ein Vergleichswert.${rest}`
}

export function sinceText(t: Tally): string {
  return t.first ? `Heute ${tokensText(t.today)} · letzte 7 Tage ${tokensText(t.week)} · seit ${dateText(t.first)}` : ''
}

/** Everything in words, for where no pane is drawn. */
export function plainText(t: Tally | null): string {
  const trouble = troubleText(t)
  if (trouble || !t) return trouble
  const chat = [...t.main, ...t.sub]
  const kinds = kindsOf(t.project)
  return [
    `Dieser Chat: ${tokensText(totalOf(chat))} Tokens${t.sub.length ? `, davon ${tokensText(totalOf(t.sub))} von Unteragenten` : ''}. ${valueText(valueOf(chat))}`.trim(),
    `Dieses Projekt: ${tokensText(totalOf(t.project))} Tokens. ${sinceText(t)}. ${valueText(valueOf(t.project))}`,
    KINDS.map(k => `${k.label}: ${tokensText(kinds[k.key])}`).join(' · '),
    cacheHint(t.project),
  ].filter(Boolean).join('\n')
}
