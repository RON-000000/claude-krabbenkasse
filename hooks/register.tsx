import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Question, Tally } from '../types'
import { runCounter } from './counter'
import { figure, shellOf } from './figure'
import { ASKING, CASHIER, POSE_OF } from './look'
import { LOUD, madeWay } from './order'
import { drawPane } from './pane'
import { favoriteOf, readFavorite } from './shared'
import { boxWith, isAskable, isListOutdated, LABELS, latestMemo, outdated, questionOf, questionText, rewriteUsd, stateOf, tillOf, tillText, tokensText, usdText } from './till'
import type { Memo, State } from './till'
import { countText, plainText, tallyWith } from './tokens'
import type { Details } from './tokens'

const till = atom({ plugin: 'krabbenkasse', key: 'till' } as const, null, { shape: 'till-1' })
const question = atom({ plugin: 'krabbenkasse', key: 'question' } as const, null, { shape: 'question-1' })
const shared = atom({ plugin: 'krabbenkasse', key: 'favorite' } as const, '')
const tally = atom({ plugin: 'krabbenkasse', key: 'tally' } as const, null, { shape: 'tally-1' })
const view = atom({ plugin: 'krabbenkasse', key: 'view' } as const, { isWide: false, drawn: 0 }, { shape: 'view-1' })

type Answer = 'send' | 'back' | 'compact'
/** One key per chat, so that sessions side by side never write over each other's. */
const MEMO = 'memo:'
/** The one list of all chats that versions before 0.2 wrote; only read now. */
const OLD_LIST = 'memos'
const PRUNED = 'pruned'
const DAY_MS = 24 * 60 * 60_000
const WAIT_MS = 10 * 60_000
/** How long the row has to show up before the app's own dialog asks instead. */
const DRAW_MS = 3000
const PANE = 'kasse'
/** Between two pieces of a long count, and before asking again while another session counts. */
const PIECE_MS = 1000
const BUSY_MS = 4000
/** After an answer, until Claude Code has written it down. */
const WRITTEN_MS = 1500

let threshold = 50_000
let ticker: { cancel: () => void } | undefined
let count = 0
/** The question a surface has drawn, so an unseen one is noticed. */
let drawn = 0
let counts = true
/** The count under way, and what was asked for meanwhile. */
let counting: Promise<void> | undefined
let wanted: { isAll: boolean } | undefined
let isPaneOpen = false
/** Titles and folder names, in memory alone: neither the state nor the store ever holds them. */
let details: Details | undefined
let held: { id: number; answer: (a: Answer) => void } | undefined

async function modelOf($: EngineInterface): Promise<string> {
  return String((await $.session.model().catch(() => '')) ?? '')
}

async function look($: EngineInterface): Promise<{ state: State | undefined; model: string; now: number }> {
  const [usage, model, id, now] = await Promise.all([$.session.usage(), modelOf($), $.session.id(), $.clock.now()])
  const [own, list] = await Promise.all([$.store.get(MEMO + id).catch(() => undefined), $.store.get(OLD_LIST).catch(() => undefined)])
  return { state: stateOf({ cache: usage.promptCache, memo: latestMemo(own, list, id), model, now }), model, now }
}

/** Notes how the conversation stands after an answer, for the day it is resumed. */
async function note($: EngineInterface): Promise<void> {
  const [usage, model, id, now] = await Promise.all([$.session.usage(), modelOf($), $.session.id(), $.clock.now()])
  const cache = usage.promptCache
  if (!cache?.expiresAt || cache.recacheTokens === undefined) return
  const memo: Memo = { at: now, expiresAt: cache.expiresAt, tokens: cache.recacheTokens, ttl: cache.ttl, model }
  await $.store.set(MEMO + id, memo)
}

/** Clears out old memos, once a day for all sessions together; never that of the chat just opened, which it is kept for. */
async function prune($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (now - Number((await $.store.get(PRUNED)) ?? -Infinity) < DAY_MS) return
  await $.store.set(PRUNED, now)
  const own = MEMO + (await $.session.id())
  const entries: [string, unknown][] = []
  for (const key of await $.store.keys()) if (key.startsWith(MEMO) && key !== own) entries.push([key, await $.store.get(key)])
  for (const key of outdated(entries, now)) await $.store.delete(key)
  const list = await $.store.get(OLD_LIST)
  if (list !== undefined && isListOutdated(list, now)) await $.store.delete(OLD_LIST)
}

async function refresh($: EngineInterface): Promise<void> {
  const { state, model, now } = await look($)
  const next = tillOf(state, model, threshold, now)
  if (JSON.stringify(next) !== JSON.stringify(await read($, till))) await update($, till, () => next)
  // Nothing changes by itself once the cache is cold or the chat is small.
  if (!next || next.phase === 'kalt') {
    ticker?.cancel()
    ticker = undefined
  } else ticker ??= $.clock.every(15_000, () => void refresh($).catch(() => undefined))
}

async function show($: EngineInterface, next: Tally): Promise<void> {
  if (JSON.stringify(next) !== JSON.stringify(await read($, tally))) await update($, tally, () => next)
}

/** Counts in the background, piece by piece, one count at a time; a wish that comes meanwhile is met afterwards. */
function countTokens($: EngineInterface, isAll = false): Promise<void> {
  if (!counts) return Promise.resolve()
  wanted = { isAll: isAll || Boolean(wanted?.isAll) }
  counting ??= (async () => {
    try {
      while (wanted) {
        const wish = wanted
        wanted = undefined
        await countThrough($, wish.isAll)
      }
    } catch {
      // The next answer brings the next try.
    } finally {
      counting = undefined
    }
  })()
  return counting
}

async function countThrough($: EngineInterface, isAll: boolean): Promise<void> {
  // Nobody sees the numbers of a run without a screen.
  if ((await $.session.surfaces().catch(() => [])).length === 0) return
  let waits = 0
  while (true) {
    const said = await runCounter($, { isAll, hasDetails: isPaneOpen })
    if (said === undefined) return
    if (typeof said === 'string') {
      // Numbers that stood already are better than none.
      if ((await read($, tally))?.phase !== 'bereit') await show($, tallyWith(said))
      return
    }
    const before = await read($, tally)
    // While another session counts for the first time, its progress is not known here.
    if (!(said.isBusy && said.left > 0 && before)) await show($, said.tally)
    if (said.details) {
      details = said.details
      await update($, view, v => ({ ...v, drawn: v.drawn + 1 }))
    }
    if (said.isBusy) {
      if (said.left === 0 && (waits += 1) > 5) return
      await $.clock.sleep(BUSY_MS)
    } else if (said.left > 0) await $.clock.sleep(PIECE_MS)
    else return
  }
}

/** Opens the pane; false where no surface draws one. */
async function openPane($: EngineInterface): Promise<boolean> {
  const opened = await $.ui.open({ id: PANE, title: 'Krabbenkasse' }).catch(() => undefined)
  isPaneOpen = opened?.isPlaced === true
  if (isPaneOpen) void countTokens($, true)
  return isPaneOpen
}

/** What the command and the pane say about the cache. */
function cacheText(state: State | undefined, model: string, now: number, asks: boolean): string {
  if (!state) return 'Noch keine Angaben zum Cache. Sie kommen mit der nächsten Antwort.'
  const usd = rewriteUsd(model, state.tokens, state.ttl)
  const cost = `Neu einlesen: ${tokensText(state.tokens)} Tokens${usd === null ? '' : `, ${usdText(usd)} zum Listenpreis`}.`
  return `${state.isCold ? 'Der Cache ist kalt.' : `Der Cache ist noch ${Math.max(1, Math.ceil((state.expiresAt - now) / 60_000))} Min. warm.`} ${cost} Nachgefragt wird ${asks ? `ab ${tokensText(threshold)} Tokens` : 'nicht'}.${usd === null ? '' : ' Im Abo ist der Betrag nur ein Vergleichswert.'}`
}

/** Puts a held text back into the box, beside whatever was typed since; in the transcript where there is no box. */
async function giveBack($: EngineInterface, text: string): Promise<void> {
  const box = await $.prompt.read().catch(() => ({ text: '', cursor: 0 }))
  const next = boxWith(box.text, text)
  if (next === undefined) return
  const done = await $.prompt.fill({ text: next, mode: 'replace' }).catch(() => undefined)
  if (!done?.isFilled) $.ui.log(`Krabbenkasse: Dein Text wurde nicht gesendet. Hier ist er:\n${text}`)
}

/** Compacts, then sends the text as the person's own; anything that goes wrong brings the text back. */
async function compactThenSend($: EngineInterface, text: string): Promise<void> {
  $.ui.toast('Der Chat wird verkleinert, danach geht deine Nachricht raus.')
  try {
    const done = await $.session.compact({})
    if (done.skip !== undefined) throw new Error(done.skip)
  } catch (error) {
    await giveBack($, text)
    $.ui.toast(`Verkleinern hat nicht geklappt, dein Text ist zurück. ${String(error instanceof Error ? error.message : error).slice(0, 120)}`)
    return
  }
  const send = { text, asUser: true } as const
  try {
    await $.prompt.submit({ ...send, consent: LABELS.compact }).catch(() => $.prompt.submit(send))
  } catch {
    await giveBack($, text)
  }
}

/** The app's own dialog, for where no row is drawn. A dialog closed without an answer sends nothing. */
async function askPlainly($: EngineInterface, q: Question): Promise<Answer> {
  const { title, detail } = questionText(q)
  const back = q.hasFiles ? LABELS.drop : LABELS.back
  const said = await $.ui.ask(`${title} ${detail} Trotzdem senden?`, { header: 'Kasse', options: [LABELS.send, back, ...(q.canCompact ? [LABELS.compact] : [])] }).catch(() => back)
  return said === LABELS.send ? 'send' : said === LABELS.compact ? 'compact' : 'back'
}

/**
 * Asks in the row above the prompt and waits. The wait sits inside a call of the engine's (a sleeping process),
 * since a hook's own time is short, and the press ends it at once.
 */
async function ask($: EngineInterface, q: Question, signal: AbortSignal): Promise<Answer> {
  let answered: Answer | undefined
  const pressed = new Promise<Answer>(resolve => {
    held = { id: q.id, answer: a => { answered = a; resolve(a) } }
  })
  signal.addEventListener('abort', () => held?.id === q.id && held.answer('back'), { once: true })
  await update($, question, () => q)
  const start = await $.clock.now()
  try {
    while (answered === undefined && !signal.aborted) {
      const isNew = drawn !== q.id
      const slept = $.process.run(['sleep', isNew ? '1' : '20'], { timeoutMs: 25_000 }).then(() => 'slept' as const, () => 'failed' as const)
      const first = await Promise.race([pressed, slept])
      if (answered !== undefined) break
      const waited = (await $.clock.now()) - start
      if (first === 'failed' || (drawn !== q.id && waited >= DRAW_MS)) {
        await update($, question, () => null)
        return await askPlainly($, q)
      }
      if (waited > WAIT_MS) return 'back'
    }
    return answered ?? 'back'
  } finally {
    if (held?.id === q.id) held = undefined
    await update($, question, now => (now?.id === q.id ? null : now)).catch(() => undefined)
  }
}

async function answer($: EngineInterface, q: Question, a: Answer): Promise<void> {
  if (held?.id === q.id) held.answer(a)
  // A row left over, such as the test's or one from before a reload, just goes.
  else await update($, question, () => null)
}

export const register: Register = (on, options) => {
  threshold = Math.max(1000, Number(options.schwelle ?? 50_000) || 50_000)
  const asks = options.nachfragen !== 'aus'
  const shows = options.anzeige !== 'aus'
  const moves = options.bewegung !== 'aus'
  counts = options.tokenzaehler !== 'aus'

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'kasse', description: 'Zeigt, wie viele Tokens Chat und Projekt gebraucht haben und wie warm der Cache ist. /kasse test zeigt die Nachfrage zur Probe' })
    await update($, question, () => null)
    void readFavorite($).then(code => update($, shared, () => code)).catch(() => undefined)
    void refresh($).then(() => prune($)).catch(() => undefined)
    void countTokens($, true)
    return next(e)
  })
  // The app may attach its window only after the start, and nothing is counted without one.
  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    if (!(await read($, tally))) void countTokens($, true)
    return attached
  })
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) void readFavorite($).then(code => update($, shared, () => code)).catch(() => undefined)
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      void note($).then(() => refresh($)).catch(() => undefined)
      if (counts) $.clock.after(WRITTEN_MS, () => void countTokens($))
    }
    return next(e)
  })
  on('session.measure', { changed: 'promptCache' }, async ($, e, next) => {
    void refresh($).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'kasse' }, async ($, e) => {
    const { state, model, now } = await look($)
    if ((e.args ?? '').trim().toLowerCase() === 'test') {
      const tokens = Math.max(state?.tokens ?? 0, threshold)
      count += 1
      await update($, question, () => ({ id: count, tokens, usd: rewriteUsd(model, tokens, state?.ttl ?? '1h'), why: 'zeit' as const, hasFiles: false, canCompact: false, isTest: true }))
      return { text: 'Zur Probe: So fragt die Krabbe. Es wird nichts gesendet.' }
    }
    if (await openPane($)) return { text: 'Die Krabbenkasse ist offen.' }
    // No pane here: the same in words. Without a screen nothing was counted yet, so one piece is counted now.
    if (counts && !(await read($, tally))) {
      const said = await runCounter($, { isAll: false, hasDetails: false })
      if (said) await show($, typeof said === 'string' ? tallyWith(said) : said.tally)
    }
    const known = await read($, tally)
    return { text: [cacheText(state, model, now, asks), counts && known ? plainText(known) : ''].filter(Boolean).join('\n\n') }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    isPaneOpen = false
    details = undefined
    return closed
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [t, v, code, now] = await Promise.all([read($, tally), read($, view), read($, shared), look($)])
    // A pane that outlived a reload has lost its titles.
    if (counts && !details && !isPaneOpen) {
      isPaneOpen = true
      void countTokens($, true)
    }
    return drawPane($.ui.resolve(e), {
      isTerminal: e.surface === 'terminal',
      outfit: favoriteOf(options.lieblingskrabbe, code)?.outfit ?? CASHIER,
      moves,
      cache: cacheText(now.state, now.model, now.now, asks),
      counts,
      tally: t,
      details,
      session: await $.session.id(),
      isWide: v.isWide,
      onWide: () => update($, view, w => ({ ...w, isWide: !w.isWide })),
    })
  })

  // The question comes before the prompt goes down, so a yes sends the very prompt, pictures and all, and no other.
  on('prompt.submit', async ($, e, next) => {
    if (!asks) return next(e)
    const hasSurface = (await $.session.surfaces().catch(() => [])).length > 0
    if (!isAskable(e, hasSurface)) return next(e)
    const { state, model } = await look($)
    if (!state?.isCold || state.tokens < threshold) return next(e)
    if (held) {
      // One question at a time. A text waits in the box; what a box cannot hold goes through.
      if (e.attachments?.length) return next(e)
      $.clock.after(300, () => void giveBack($, e.text))
      return { drop: 'Krabbenkasse: Beantworte zuerst die offene Frage. Dein Text steht wieder im Eingabefeld.' }
    }
    count += 1
    const said = await ask($, questionOf(e, state, model, count), next.signal)
    if (said === 'send') return next(e)
    if (said === 'compact') {
      $.clock.after(300, () => void compactThenSend($, e.text))
      return { drop: 'Krabbenkasse: Der Chat wird zuerst verkleinert, dann geht deine Nachricht raus.' }
    }
    $.clock.after(300, () => void giveBack($, e.text))
    return { drop: `Krabbenkasse: Nicht gesendet. Dein Text steht wieder im Eingabefeld.${e.attachments?.length ? ' Bilder und Dateien bitte neu anhängen.' : ''}` }
  }).catch(($, e, next) => next(e))

  // The quiet row makes way for more important ones of the family; the question never does.
  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) => next({ ...e, props: { ...e.props, rows: madeWay(e.props.rows, 'krabbenkasse') } }))
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const [q, t, code, counted] = await Promise.all([read($, question), read($, till), read($, shared), read($, tally)])
    const outfit = favoriteOf(options.lieblingskrabbe, code)?.outfit ?? CASHIER
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    if (q) {
      drawn = q.id
      const { title, detail } = questionText(q)
      return (
        <Box key={LOUD} flexDirection="column">
          <Box flexDirection="row" alignItems="center" gap={1}>
            {'Svg' in elements ? <elements.Svg source={figure(ASKING, outfit, moves)} alt="Eine Krabbe an der Kasse" width={90} height={72} isInteractive /> : <Text color={shellOf(outfit.tone).base}>▟█▙</Text>}
            <Box flexDirection="column" gap={1}>
              <Box flexDirection="column">
                <Text bold>{title}</Text>
                <Text>{detail}</Text>
              </Box>
              {q.isTest ? (
                <Button key="schliessen" onPress={() => answer($, q, 'back')}>{LABELS.close}</Button>
              ) : (
                <Box flexDirection="row" flexWrap="wrap" gap={1}>
                  <Button key="senden" hotkey="1" variant="primary" onPress={() => answer($, q, 'send')}>{LABELS.send}</Button>
                  <Button key="zurueck" hotkey="2" onPress={() => answer($, q, 'back')}>{q.hasFiles ? LABELS.drop : LABELS.back}</Button>
                  {q.canCompact && <Button key="verkleinern" hotkey="3" onPress={() => answer($, q, 'compact')}>{LABELS.compact}</Button>}
                </Box>
              )}
              {q.canCompact && <Text dimColor>Verkleinern liest den Chat einmal ganz, danach ist jede Nachricht günstiger.</Text>}
            </Box>
          </Box>
          {await next(e)}
        </Box>
      )
    }
    // While Claude works the cache is in use and needs no word.
    const tokens = counts ? countText(counted) : ''
    if (!shows || (!t && !tokens) || e.props.isWorking) return next(e)
    const phase = t?.phase
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2}>
          <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1}>
            {'Svg' in elements ? <elements.Svg source={figure(phase ? POSE_OF[phase] : ASKING, outfit, moves)} alt={phase === 'kalt' ? 'Die Krabbe ist eingefroren' : phase === 'bald' ? 'Die Krabbe döst' : phase === 'warm' ? 'Die Krabbe trinkt Kaffee' : 'Eine Krabbe an der Kasse'} width={45} height={36} isInteractive /> : <Text color={shellOf(outfit.tone).base}>▟█▙</Text>}
            {t && <Text dimColor wrap="truncate">{tillText(t)}</Text>}
            {!t && <Text dimColor wrap="truncate">{tokens}</Text>}
          </Box>
          {t && tokens !== '' && <Text dimColor wrap="truncate">{tokens}</Text>}
          <Button key="kasse" onPress={async () => { if (!(await openPane($))) $.ui.toast('Hier lässt sich kein Fenster öffnen. Tippe /kasse.') }}>Kasse</Button>
        </Box>
        {await next(e)}
      </Box>
    )
  })
}
