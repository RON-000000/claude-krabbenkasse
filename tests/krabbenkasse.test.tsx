import { expect, mock, test } from 'claude-code/testing'

import { madeWay } from '../hooks/order'
import { boxWith, familyOf, isAskable, outdated, phaseOf, questionOf, questionText, rewriteUsd, stateOf, tillOf, tillText } from '../hooks/till'
import type { Memo } from '../hooks/till'

const NOW = 1_000_000_000
const MIN = 60_000
const memo = (more: Partial<Memo> = {}): Memo => ({ at: 1, expiresAt: NOW - MIN, tokens: 200_000, ttl: '1h', model: 'claude-opus-5-6', ...more })
const cache = (more = {}) => ({ isWarm: false, expiresAt: NOW - MIN, ttl: '1h' as const, recacheTokens: 113_801, ...more })
const base = { cache: undefined, memo: undefined, model: 'claude-opus-5-6', now: NOW }

test('models and prices', () => {
  expect(familyOf('claude-opus-5-6[1m]')).toBe('opus-5-6')
  expect(familyOf('claude-sonnet-4-5-20250929')).toBe('sonnet-4-5')
  expect(familyOf('claude-opus-4-20250514')).toBe('opus-4')
  expect(familyOf('gpt-9')).toBe('')
  expect(rewriteUsd('claude-opus-5-6', 1_000_000, '1h')).toBe(8)
  expect(rewriteUsd('claude-opus-5-6', 1_000_000, '5m')).toBe(5)
  expect(rewriteUsd('claude-haiku-5-5', 100_000, '1h')).toBe(0.02)
  expect(rewriteUsd('claude-haiku-5-5', 200_000, '1h')).toBe(0.2)
  expect(rewriteUsd('claude-opus-9', 1000, '1h')).toBe(null)
  expect(rewriteUsd('constructor', 1000, '1h')).toBe(null)
})

test('cold, warm and unknown', () => {
  expect(stateOf(base)).toBe(undefined)
  expect(stateOf({ ...base, cache: cache() })?.isCold).toBe(true)
  expect(stateOf({ ...base, cache: cache({ isWarm: true, expiresAt: NOW + MIN }) })?.isCold).toBe(false)
  // Claude Code's word can be a moment old: the clock decides.
  expect(stateOf({ ...base, cache: cache({ isWarm: true }) })?.isCold).toBe(true)
  expect(stateOf({ ...base, cache: cache({ recacheTokens: undefined }) })).toBe(undefined)
  expect(stateOf({ ...base, memo: memo() })).toMatchObject({ isCold: true, tokens: 200_000, why: 'zeit' })
  expect(stateOf({ ...base, memo: memo({ expiresAt: NOW + MIN }) })?.isCold).toBe(false)
  expect(stateOf({ ...base, model: 'claude-sonnet-5-6', cache: cache({ isWarm: true, expiresAt: NOW + MIN }), memo: memo() })).toMatchObject({ isCold: true, why: 'modell' })
})

test('the till follows the clock and leaves small chats alone', () => {
  const warm = stateOf({ ...base, cache: cache({ isWarm: true, expiresAt: NOW + 42 * MIN }) })!
  expect(phaseOf(warm, NOW)).toBe('warm')
  expect(phaseOf(warm, NOW + 33 * MIN)).toBe('bald')
  expect(tillText(tillOf(warm, 'claude-opus-5-6', 50_000, NOW)!)).toBe('Cache noch 42 Min. warm · 114k Tokens')
  expect(tillOf(warm, 'claude-opus-5-6', 200_000, NOW)).toBe(null)
  expect(tillOf(undefined, '', 1, NOW)).toBe(null)
  const cold = stateOf({ ...base, cache: cache() })!
  expect(tillText(tillOf(cold, 'claude-opus-5-6', 50_000, NOW)!)).toBe('Cache kalt · nächste Nachricht liest 114k Tokens neu ein, rund 0.91 $')
  expect(tillText(tillOf(cold, 'neu', 50_000, NOW)!)).toBe('Cache kalt · nächste Nachricht liest 114k Tokens neu ein')
})

test('only a person at a screen is asked, and never over a command or a running turn', () => {
  const p = { text: 'Weiter', origin: { kind: 'composer' } }
  expect(isAskable(p, true)).toBe(true)
  expect(isAskable({ ...p, origin: { kind: 'sdk' } }, true)).toBe(true)
  expect(isAskable(p, false)).toBe(false)
  for (const kind of ['plugin', 'task-notification', 'scheduled-trigger', 'peer', 'channel', 'etwas-neues']) expect(isAskable({ ...p, origin: { kind } }, true)).toBe(false)
  expect(isAskable({ ...p, command: { name: 'x', args: '' } }, true)).toBe(false)
  expect(isAskable({ ...p, text: '/compact' }, true)).toBe(false)
  expect(isAskable({ ...p, text: '! ls' }, true)).toBe(false)
  expect(isAskable({ ...p, turnId: 't' }, true)).toBe(false)
  expect(isAskable({ ...p, isMeta: true }, true)).toBe(false)
})

test('compacting is offered only where the text can be sent again as it is', () => {
  const s = stateOf({ ...base, cache: cache() })!
  const q = (text: string, more = {}) => questionOf({ text, origin: { kind: 'composer' }, ...more }, s, base.model, 1)
  expect(q('Weiter').canCompact).toBe(true)
  expect(q('mail an a@b.ch').canCompact).toBe(true)
  expect(q('Lies @src/a.ts').canCompact).toBe(false)
  expect(q('Schau', { attachments: [{}] })).toMatchObject({ canCompact: false, hasFiles: true })
  expect(questionText(q('Weiter')).detail).toBe('Claude muss 114k Tokens neu einlesen, rund 0.91 $.')
})

test('a text comes back without swallowing what was typed since', () => {
  expect(boxWith('', 'alt')).toBe('alt')
  expect(boxWith('neu', 'alt')).toBe('alt\nneu')
  expect(boxWith('alt', 'alt')).toBe(undefined)
})

test('conversations go by age, and past five hundred the oldest go', () => {
  const day = 24 * 60 * MIN
  const many = Array.from({ length: 503 }, (_, i): [string, unknown] => [`memo:s${i}`, memo({ at: 40 * day - i })])
  expect(outdated(many, 40 * day)).toEqual(['memo:s500', 'memo:s501', 'memo:s502'])
  expect(outdated([['memo:alt', memo({ at: 9 * day })], ['memo:neu', memo({ at: 11 * day })], ['memo:kaputt', 'x'], ['memo:leer', null]], 40 * day).sort()).toEqual(['memo:alt', 'memo:kaputt', 'memo:leer'])
})

// Stands in for the engine: a chat gone cold, a desktop, and a sleep during which `person` acts.
function host(on: any, opts: { isWarm?: boolean; surfaces?: string[]; onSleep?: (n: number) => Promise<void>; dialog?: string; store?: Record<string, unknown>; hasNoCache?: boolean; now?: number } = {}) {
  const log = { sent: [] as string[], box: '', compacted: 0, asked: 0, skip: '', store: new Map(Object.entries(opts.store ?? {})), rows: [] as { plugin: string; tree: unknown }[] }
  let sleeps = 0
  const clock = mock.clock(on, { now: opts.now ?? NOW })
  on('store.get', (_: unknown, e: { key: string }) => ({ value: log.store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    log.store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: unknown, e: { key: string }) => {
    log.store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...log.store.keys()] }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1e6, tokens: 113_801 }, rateLimits: [], promptCache: opts.hasNoCache ? undefined : cache(opts.isWarm ? { isWarm: true, expiresAt: NOW + 30 * MIN } : {}) } }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.compact', () => {
    log.compacted += 1
    return log.skip ? { skip: log.skip } : { messages: [{ role: 'user', text: 'Zusammenfassung', toolUses: [] }] }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }) as never)
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.log', () => ({ value: undefined }))
  on('prompt.read', () => ({ value: { text: log.box, cursor: 0 } }))
  on('prompt.fill', (_: unknown, e: { text: string }) => {
    log.box = e.text
    return { isFilled: true, cursor: 0, text: e.text }
  })
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    log.sent.push(e.text)
    return { text: e.text }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, () => {
    log.asked += 1
    if (!opts.dialog) throw new Error('dismissed')
    return { result: { answers: {} } }
  })
  on('process.run', async (_: unknown, e: { argv: string[] }) => {
    sleeps += 1
    await opts.onSleep?.(sleeps)
    await clock.advance(1000)
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('ui.render', { component: 'AbovePromptList' }, (_: unknown, e: any, next: any) => {
    log.rows = e.props.rows
    return next(e)
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return { log, clock }
}
const ROW = { plugin: 'krabbenkasse', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, bodyColumns: 90 } }
const press = async ($: any, key: string, surface = 'desktop') => {
  const ui = await $.ui.mount({ ...ROW, surface })
  await ui.press({ key })
  await ui.unmount()
}

const answered = ($: any) => $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', isAborted: false })
const typed = (text: string, more = {}) => ({ text, wait: false, origin: { kind: 'composer' }, ...more }) as never
const first = (act: () => Promise<void>) => ({ onSleep: async (n: number) => void (n === 1 && (await act())) })

test('a yes sends the very prompt, and the next one is asked anew', async ($, on) => {
  let asked = 0
  const h = host(on, { onSleep: async () => { asked += 1; await press($, 'senden') } })
  expect(((await $.prompt.submit(typed('Weiter', { attachments: [{ type: 'image', id: 'a' }] }))) as { drop?: string }).drop).toBe(undefined)
  expect(h.log.sent).toEqual(['Weiter'])
  expect(asked).toBe(1)
  await $.prompt.submit(typed('Und noch etwas'))
  expect(asked).toBe(2)
  expect(h.log.sent.length).toBe(2)
})

test('a no puts the text back, beside what was typed since', async ($, on) => {
  const h = host(on, first(() => press($, 'zurueck')))
  h.log.box = 'Neuer Gedanke'
  expect(((await $.prompt.submit(typed('Weiter'))) as { drop?: string }).drop).toContain('wieder im Eingabefeld')
  await h.clock.advance(400)
  expect(h.log.sent).toEqual([])
  expect(h.log.box).toBe('Weiter\nNeuer Gedanke')
})

test('compacting comes first, then the text goes out once', async ($, on) => {
  const h = host(on, first(() => press($, 'verkleinern')))
  expect(((await $.prompt.submit(typed('Weiter'))) as { drop?: string }).drop).toContain('zuerst verkleinert')
  await h.clock.advance(400)
  await h.clock.advance(400)
  expect(h.log.compacted).toBe(1)
  expect(h.log.sent).toEqual(['Weiter'])
})

test('a failed compaction brings the text back and sends nothing', async ($, on) => {
  const h = host(on, first(() => press($, 'verkleinern')))
  h.log.skip = 'kein Platz'
  await $.prompt.submit(typed('Weiter'))
  await h.clock.advance(400)
  await h.clock.advance(400)
  expect(h.log.sent).toEqual([])
  expect(h.log.box).toBe('Weiter')
})

test('warm chats, automations and runs without a screen are never held', async ($, on) => {
  let slept = 0
  const h = host(on, { isWarm: true, onSleep: async () => void (slept += 1) })
  await $.prompt.submit(typed('Weiter'))
  await $.prompt.submit({ ...(typed('Termin') as object), origin: { kind: 'scheduled-trigger' } } as never)
  expect(h.log.sent).toEqual(['Weiter', 'Termin'])
  expect(slept).toBe(0)
})

test('without a screen a cold chat goes through', async ($, on) => {
  const h = host(on, { surfaces: [] })
  await $.prompt.submit(typed('Weiter'))
  expect(h.log.sent).toEqual(['Weiter'])
})

test('where the row is never drawn the dialog of the app asks, and closing it sends nothing', async ($, on) => {
  const h = host(on)
  expect(((await $.prompt.submit(typed('Weiter'))) as { drop?: string }).drop).toContain('Nicht gesendet')
  expect(h.log.asked).toBe(1)
  await h.clock.advance(400)
  expect(h.log.box).toBe('Weiter')
})

test('with pictures nothing offers to compact', async ($, on) => {
  let has: boolean[] = []
  host(on, first(async () => {
    const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
    has = [(await ui.find({ key: 'verkleinern' } as never)) === undefined, (await ui.find({ type: 'Button', text: /Nicht senden/ })) !== undefined]
    await ui.press({ key: 'zurueck' })
    await ui.unmount()
  }))
  expect(((await $.prompt.submit(typed('Schau', { attachments: [{ type: 'image', id: 'a' }] }))) as { drop?: string }).drop).toContain('neu anhängen')
  expect(has).toEqual([true, true])
})

test('/kasse test shows the question and sends nothing', async ($, on) => {
  const h = host(on)
  const said = String(((await $.command.run({ command: 'kasse', args: 'test' } as never)) as { text?: string }).text)
  expect(said).toContain('Zur Probe')
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...ROW, surface } as never)
    expect((await ui.find({ type: 'Text', text: /Der Chat ist abgekühlt/ })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Text', text: /114k Tokens neu einlesen, rund 0\.91 \$/ })) !== undefined).toBe(true)
    if (surface === 'desktop') expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('Eine Krabbe an der Kasse')
    await ui.unmount()
  }
  await press($, 'schliessen')
  const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
  expect((await ui.find({ type: 'Text', text: /abgekühlt/ })) === undefined).toBe(true)
  await ui.unmount()
  expect(h.log.sent).toEqual([])
})

test('/kasse tells how the cache stands', async ($, on) => {
  host(on, { isWarm: true })
  const said = String(((await $.command.run({ command: 'kasse', args: '' } as never)) as { text?: string }).text)
  expect(said).toContain('noch 30 Min. warm')
  expect(said).toContain('nur ein Vergleichswert')
})

const resumed = async ($: any, on: any, store: Record<string, unknown>) => {
  const h = host(on, { store, hasNoCache: true })
  await $.prompt.submit(typed('Weiter'))
  return h.log
}
test('a resumed chat without cache data is asked about, by the note under its own key', async ($, on) => {
  expect(await resumed($, on, { 'memo:s1': memo() })).toMatchObject({ asked: 1, sent: [] })
})

test('a note in the list of older versions still counts', async ($, on) => {
  expect(await resumed($, on, { memos: { s1: memo() } })).toMatchObject({ asked: 1, sent: [] })
})

test('a broken note does not hide the one in the old list', async ($, on) => {
  expect(await resumed($, on, { 'memo:s1': 'kaputt', memos: { s1: memo() } })).toMatchObject({ asked: 1, sent: [] })
})

test('the newer of the two notes counts', async ($, on) => {
  const h = host(on, { store: { 'memo:s1': memo({ at: 5, tokens: 8000 }), memos: { s1: memo() } }, hasNoCache: true })
  await $.prompt.submit(typed('Weiter'))
  expect(h.log.sent).toEqual(['Weiter'])
})

test('an answer is noted under the key of its chat and touches no other', async ($, on) => {
  const others = { 'memo:s2': memo({ at: 7 }), memos: { s3: memo() } }
  const h = host(on, { isWarm: true, store: others })
  await answered($)
  await h.clock.settle()
  expect([...h.log.store.keys()].sort()).toEqual(['memo:s1', 'memo:s2', 'memos'])
  expect(h.log.store.get('memo:s1')).toMatchObject({ tokens: 113_801, at: NOW })
  expect(h.log.store.get('memo:s2')).toEqual(others['memo:s2'])
  expect(h.log.store.get('memos')).toEqual(others.memos)
})

test('a new session clears old notes, once a day, and keeps the old list while it is fresh', async ($, on) => {
  const now = 100 * 24 * 60 * MIN
  const h = host(on, { now, store: { 'memo:alt': memo(), 'memo:neu': memo({ at: now - MIN }), memos: { s7: memo({ at: now - MIN }) }, anderes: 1 }, hasNoCache: true })
  const start = async () => { await $.session.start({ source: 'startup', cwd: '/projekt' } as never); await h.clock.settle() }
  await start()
  expect([...h.log.store.keys()].sort()).toEqual(['anderes', 'memo:neu', 'memos', 'pruned'])
  h.log.store.set('memo:alt', memo())
  await start()
  expect([...h.log.store.keys()].sort()).toContain('memo:alt')
  await h.clock.advance(31 * 24 * 60 * MIN)
  await start()
  expect([...h.log.store.keys()].sort()).toEqual(['anderes', 'pruned'])
})

test('a chat resumed after more than thirty days keeps its own note and is asked about', async ($, on) => {
  const now = 100 * 24 * 60 * MIN
  const h = host(on, { now, store: { 'memo:s1': memo(), 'memo:alt': memo() }, hasNoCache: true })
  await $.session.start({ source: 'resume', cwd: '/projekt' } as never)
  await h.clock.settle()
  expect([...h.log.store.keys()].sort()).toEqual(['memo:s1', 'pruned'])
  await $.prompt.submit(typed('Weiter'))
  expect(h.log).toMatchObject({ asked: 1, sent: [] })
})

test('the question is told as loud by its real tree and stays; the quiet row makes way', async ($, on) => {
  const world = host(on, { isWarm: true })
  for (const surface of ['desktop', 'terminal'] as const) {
    const treeOf = async () => {
      // The kit stacks the band as the app does, so this is the row as other mods are handed it.
      world.log.rows = []
      await (await $.ui.mount({ ...ROW, surface } as never)).unmount()
      return world.log.rows.find(row => row.plugin === 'krabbenkasse')?.tree
    }
    const other = (plugin: string) => ({ plugin, tree: { type: 'Text', props: {}, children: [plugin] } })
    const band = async (...plugins: string[]) => {
      const rows = [{ plugin: 'krabbenkasse', tree: await treeOf() }, ...plugins.map(other)]
      const ui = await $.ui.mount({ plugin: 'krabbenkasse', surface, component: 'AbovePromptList', props: { rows, hasSurvey: false, isWorking: false, bodyColumns: 90 } } as never)
      await ui.unmount()
      return { kept: world.log.rows.map(row => row.plugin), tree: rows[0]?.tree }
    }
    await answered($)
    await world.clock.settle()
    const quiet = await band('logbuch')
    expect(JSON.stringify(quiet.tree)).toContain('noch 30 Min. warm')
    expect(quiet.kept).toEqual(['logbuch'])
    expect(madeWay([{ plugin: 'krabbenkasse', tree: quiet.tree }, other('eselsohr')] as never, 'eselsohr').length).toBe(2)
    expect((await band('fremd')).kept).toEqual(['krabbenkasse', 'fremd'])
    expect((await band()).kept).toEqual(['krabbenkasse'])
    await $.command.run({ command: 'kasse', args: 'test' } as never)
    const loud = await band('logbuch', 'rettungsring')
    expect(loud.kept).toEqual(['krabbenkasse', 'logbuch', 'rettungsring'])
    // The other mods see it as loud too and step back.
    expect(madeWay([{ plugin: 'krabbenkasse', tree: loud.tree }, other('leuchtturm')] as never, 'leuchtturm').map(r => r.plugin)).toEqual(['krabbenkasse'])
    await press($, 'schliessen', surface)
  }
})
