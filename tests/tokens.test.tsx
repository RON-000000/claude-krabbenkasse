import { expect, mock, test } from 'claude-code/testing'

import { rewriteUsd, tokensText } from '../hooks/till'
import { cacheHint, countText, kindsOf, moneyText, plainText, reportOf, tallyWith, totalOf, valueOf, valueText } from '../hooks/tokens'
import type { Row, Tally } from '../types'

const MIO = 1_000_000
const row = (model: string, ...n: [number, number, number, number, number]): Row => [model, ...n]
const PROJECT = [row('claude-opus-5-6', 400_000, 0, MIO, 46 * MIO, 600_000)]
const answerOf = (more: Record<string, unknown> = {}) => ({
  v: 1, busy: false, left: 0, ownLeft: 0, percent: 100, since: 1_766_000_000,
  chat: { main: [row('claude-opus-5-6', 0, 0, 0, 800_000, 0)], sub: [row('claude-haiku-5-5', 0, 0, 0, 400_000, 0)] },
  project: { rows: PROJECT, today: 3 * MIO, week: 20 * MIO, first: 1_765_000_000 },
  ...more,
})
const DETAILS = {
  chatCount: 12, chats: [{ id: 's9', rows: PROJECT, last: 1_766_000_000, title: 'Rezept für Zwetschgenkuchen' }, { id: 's1', rows: [row('claude-opus-5-6', 0, 0, 0, 800_000, 0)], last: 1_766_000_000, title: '' }],
  projectCount: 2, projects: [{ id: 'a', rows: PROJECT, name: 'apfel', isOwn: true }, { id: 'b', rows: [row('neues-modell', 5000, 0, 0, 0, 0)], name: '', isOwn: false }],
}

test('numbers read short, in German', () => {
  expect([0, 999, 850_000, 999_499, 999_999, 1_200_000, 48 * MIO, 999_990_000, 12_345_678_901].map(tokensText)).toEqual(['0', '999', '850k', '999k', '1 Mio.', '1.2 Mio.', '48 Mio.', '1 Mrd.', '12.3 Mrd.'])
  expect([0.001, 4.2, 62.4, 14_200, 1_234_567].map(moneyText)).toEqual(['unter 0.01 $', '4.20 $', '62 $', '14\u00a0200 $', '1\u00a0234\u00a0567 $'])
})

test('the value follows the price list, kind by kind and model by model', () => {
  const usd = (key: string, ...n: [number, number, number, number, number]) => Number(valueOf([row(key, ...n)]).usd.toFixed(6))
  expect(usd('claude-opus-5-6', MIO, 0, 0, 0, 0)).toBe(4)
  expect(usd('claude-opus-5-6', 0, MIO, 0, 0, 0)).toBe(5)
  expect(usd('claude-opus-5-6', 0, 0, MIO, 0, 0)).toBe(8)
  expect(usd('claude-opus-5-6', 0, 0, 0, MIO, 0)).toBe(0.2)
  expect(usd('claude-opus-5-6', 0, 0, 0, 0, MIO)).toBe(20)
  expect(usd('claude-opus-5-6~f', 0, 0, 0, 0, MIO)).toBe(40)
  expect(usd('claude-fable-5-2~a', 0, 0, 0, MIO, 0)).toBe(0.2)
  expect(usd('claude-fable-5', 0, 0, 0, MIO, 0)).toBe(1)
  expect(usd('claude-sonnet-4-5-20250929', 0, 0, 0, MIO, MIO)).toBe(15.3)
  expect(usd('claude-haiku-5-5', 0, 0, 0, MIO, MIO)).toBe(0.51)
  expect(usd('claude-haiku-5-5~l', 0, 0, 0, MIO, MIO)).toBe(2.55)
  // One table for both: the question's price and the counter's.
  expect(rewriteUsd('claude-opus-5-6', MIO, '1h')).toBe(8)
  const mixed = valueOf([row('neues-modell', 5000, 0, 0, 0, 0), row('claude-opus-5-6', MIO, 0, 0, 0, 0)])
  expect(mixed).toMatchObject({ usd: 4, unpriced: 5000 })
  expect(valueText(mixed)).toBe('Zum Listenpreis rund 4.00 $, im Abo nur ein Vergleichswert. Ohne 5k Tokens von Modellen, deren Preis die Krabbe nicht kennt.')
  expect(valueText(valueOf([row('neues-modell', 5000, 0, 0, 0, 0)]))).toBe('Ohne 5k Tokens von Modellen, deren Preis die Krabbe nicht kennt.')
})

test('the counter’s answer is read, and anything else declined', () => {
  const t = reportOf(JSON.stringify(answerOf()))!.tally
  expect(kindsOf(t.project)).toEqual({ input: 400_000, write: MIO, read: 46 * MIO, output: 600_000 })
  expect(totalOf(t.project)).toBe(48 * MIO)
  expect(countText(t)).toBe('Chat 1.2 Mio. · Projekt 48 Mio. Tokens')
  expect(cacheHint(t.project)).toContain('95 % davon hat Claude nur aus dem Cache gelesen')
  expect(cacheHint([row('claude-opus-5-6', 10, 0, 0, 1, 0)])).toBe('')
  expect(plainText(t)).toContain('davon 400k von Unteragenten')
  for (const bad of ['', 'x', 'null', '{}', '{"v":2}']) expect(reportOf(bad)).toBe(undefined)
  expect(reportOf('{"v":1,"project":{"rows":[["a",1],["b",1,2,3,4,null]]}}')!.tally.project).toEqual([])
})

test('while it counts and where it cannot, the words say so', () => {
  expect(countText(null)).toBe('')
  expect(countText({ ...tallyWith('zaehlt'), percent: 34 })).toBe('Tokens: wird gezählt … 34 %')
  expect(countText(tallyWith('fehlt'))).toBe('')
  expect(plainText(tallyWith('fehlt'))).toContain('Perl')
  expect(countText({ ...tallyWith('bereit'), project: PROJECT } as Tally)).toBe('Projekt 48 Mio. Tokens')
})

type Answer = Record<string, unknown> | 'kein Perl' | 'Fehler'
// Stands in for the engine and for the counter: each run of perl takes the next answer, the last one stays.
function host(on: any, answers: Answer[], opts: { hasPane?: boolean; surfaces?: string[]; tokens?: number } = {}) {
  const log = { runs: [] as string[][], states: [] as unknown[], stored: [] as unknown[], opened: [] as unknown[], toasts: [] as string[] }
  const clock = mock.clock(on, { now: 1_000_000_000 })
  mock.env(on, { HOME: '/heim' })
  on('fs.exists', () => ({ value: false }))
  on('store.get', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('store.set', (_: unknown, e: any) => { log.stored.push(e.value); return { value: undefined } })
  on('state.set', (_: unknown, e: any, next: any) => { log.states.push(e.value); return next(e) })
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1e6, tokens: 1 }, rateLimits: [], promptCache: { isWarm: true, expiresAt: 1_000_000_000 + 30 * 60_000, ttl: '1h', recacheTokens: opts.tokens ?? 8000 } } }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/arbeit/apfel' }))
  on('session.info', () => ({ value: { transcriptPath: '/heim/.claude/projects/-arbeit-apfel/s1.jsonl' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.toast', (_: unknown, e: any) => { log.toasts.push(String(e.text ?? e.message ?? e)); return { value: undefined } })
  on('ui.open', (_: unknown, e: any) => { log.opened.push([e.id, e.title]); return { value: opts.hasPane === false ? { isPlaced: false, reason: 'no-surface' } : { isPlaced: true } } })
  on('ui.close', () => ({ value: undefined }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    if (e.argv[0] !== 'perl') return { value: { exitCode: 0, stdout: '', stderr: '' } }
    log.runs.push(e.argv)
    const now = answers.length > 1 && e.argv[1] !== '-e' ? answers.shift()! : answers[0]!
    if (now === 'kein Perl') throw new Error('ENOENT')
    if (now === 'Fehler') return { value: { exitCode: 2, stdout: '', stderr: 'x' } }
    return { value: { exitCode: 0, stdout: JSON.stringify({ ...now, ...(e.argv.includes('--details') ? DETAILS : {}) }), stderr: '' } }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return { log, clock }
}
const start = async ($: any, h: ReturnType<typeof host>) => { await $.session.start({ source: 'startup', cwd: '/arbeit/apfel' } as never); await h.clock.settle() }
const ROW = { plugin: 'krabbenkasse', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, bodyColumns: 90 } }
const PANE = { plugin: 'krabbenkasse', component: 'Pane', requestId: 'kasse', props: { title: 'Krabbenkasse', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } }
const has = async (ui: any, text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

test('a small chat shows its tokens beside nothing else, and the button opens the pane', async ($, on) => {
  const h = host(on, [answerOf()])
  await start($, h)
  expect(h.log.runs[0]).toEqual(['perl', expect.stringContaining('/hooks/count.pl'), '--projects', '/heim/.claude/projects', '--ledger', '/heim/.claude/krabben/kasse', '--transcript', '/heim/.claude/projects/-arbeit-apfel/s1.jsonl', '--cwd', '/arbeit/apfel', '--budget', '5', '--all'])
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...ROW, surface } as never)
    expect(await has(ui, /^Chat 1\.2 Mio\. · Projekt 48 Mio\. Tokens$/)).toBe(true)
    expect(await has(ui, /Cache/)).toBe(false)
    await ui.press({ key: 'kasse' })
    await ui.unmount()
  }
  expect(h.log.opened).toEqual([['kasse', 'Krabbenkasse'], ['kasse', 'Krabbenkasse']])
  const working = await $.ui.mount({ ...ROW, props: { ...ROW.props, isWorking: true }, surface: 'desktop' } as never)
  expect(await has(working, /Tokens/)).toBe(false)
  await working.unmount()
})

test('in a big chat the cache and the tokens share one row', async ($, on) => {
  const h = host(on, [answerOf()], { tokens: 114_000 })
  await start($, h)
  const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
  expect(await has(ui, /Cache noch 30 Min\. warm/)).toBe(true)
  expect(await has(ui, /Projekt 48 Mio\. Tokens/)).toBe(true)
  await ui.unmount()
})

test('the first count goes on piece by piece and tells how far it is', async ($, on) => {
  const h = host(on, [answerOf({ left: 9, ownLeft: 5, percent: 12 }), answerOf({ busy: true, left: 1, ownLeft: 1, percent: 0 }), answerOf({ left: 4, percent: 60 }), answerOf()])
  await start($, h)
  const text = async () => { const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never); const t = [await has(ui, /wird gezählt … 12 %/), await has(ui, /Projekt 48 Mio\./)]; await ui.unmount(); return t }
  expect(await text()).toEqual([true, false])
  await h.clock.advance(1000)
  // Another session is at it: what is known here stays.
  expect(await text()).toEqual([true, false])
  await h.clock.advance(4000)
  // This project is through, the others follow.
  expect(await text()).toEqual([false, true])
  await h.clock.advance(1000)
  await h.clock.advance(60_000)
  expect(h.log.runs.length).toBe(4)
})

test('an app that attaches after the start gets its numbers then', async ($, on) => {
  const surfaces: string[] = []
  const h = host(on, [answerOf()], { surfaces })
  on('session.attach', (_: unknown, e: any) => ({ clientId: e.clientId }))
  await start($, h)
  expect(h.log.runs).toEqual([])
  surfaces.push('desktop')
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' } as never)
  await h.clock.settle()
  expect(h.log.runs.length).toBe(1)
  const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
  expect(await has(ui, /Projekt 48 Mio\./)).toBe(true)
  await ui.unmount()
})

test('after an answer only what is new gets counted, once Claude Code has written it', async ($, on) => {
  const h = host(on, [answerOf()])
  await start($, h)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', isAborted: false } as never)
  await h.clock.settle()
  expect(h.log.runs.length).toBe(1)
  await h.clock.advance(1500)
  expect(h.log.runs.length).toBe(2)
  expect(h.log.runs[1]).not.toContain('--all')
})

test('the pane tells chat, project, biggest chats and all projects, on every surface', async ($, on) => {
  const h = host(on, [answerOf()])
  await start($, h)
  expect(((await $.command.run({ command: 'kasse', args: '' } as never)) as { text?: string }).text).toBe('Die Krabbenkasse ist offen.')
  await h.clock.settle()
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    for (const text of [/noch 30 Min\. warm/, /^1\.2 Mio\. Tokens$/, /Davon 400k von Unteragenten/, /^48 Mio\. Tokens$/, /Heute 3 Mio\. · letzte 7 Tage 20 Mio\. · seit /, /Aus dem Cache gelesen/, /nur ein Vergleichswert/, /95 % davon hat Claude nur aus dem Cache gelesen/, /Die 2 grössten von 12 Chats/, /Zwetschgenkuchen/, /Chat vom \d+\. Dezember 2025 · dieser/]) expect([String(text), await has(ui, text)]).toEqual([String(text), true])
    expect(await has(ui, /apfel/)).toBe(false)
    await ui.press({ key: 'projekte' })
    expect(await has(ui, /apfel · dieses/)).toBe(true)
    expect(await has(ui, /Projekt ohne gespeicherte Chats/)).toBe(true)
    await ui.press({ key: 'projekte' })
    await ui.unmount()
  }
  // Titles and folder names are drawn, never kept.
  expect(h.log.states.length > 0).toBe(true)
  for (const word of ['Zwetschgen', 'apfel']) expect(JSON.stringify([h.log.states, h.log.stored])).not.toContain(word)
})

test('where no pane is drawn, /kasse says it in words', async ($, on) => {
  const h = host(on, [answerOf()], { hasPane: false, surfaces: [] })
  await start($, h)
  expect(h.log.runs).toEqual([])
  const said = String(((await $.command.run({ command: 'kasse', args: '' } as never)) as { text?: string }).text)
  expect(said).toContain('noch 30 Min. warm')
  expect(said).toContain('Dieses Projekt: 48 Mio. Tokens.')
})

test('without Perl there is a plain word in the pane and no row, and numbers that stood stay', async ($, on) => {
  const h = host(on, ['kein Perl'])
  await start($, h)
  const line = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
  expect(await has(line, /Token/)).toBe(false)
  await line.unmount()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect(await has(ui, /das Programm Perl/)).toBe(true)
  await ui.unmount()
})

test('a count that fails once does not take the numbers away', async ($, on) => {
  const h = host(on, [answerOf(), 'Fehler'])
  await start($, h)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', isAborted: false } as never)
  await h.clock.advance(1500)
  expect(h.log.runs.length).toBe(2)
  const ui = await $.ui.mount({ ...ROW, surface: 'desktop' } as never)
  expect(await has(ui, /Projekt 48 Mio\./)).toBe(true)
  await ui.unmount()
})

test('switched off, nothing is counted and nothing run', { options: { tokenzaehler: 'aus' } } as never, (async ($: any, on: any) => {
  const h = host(on, [answerOf()])
  await start($, h)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', isAborted: false } as never)
  await h.clock.advance(5000)
  await $.command.run({ command: 'kasse', args: '' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect(await has(ui, /Token-Zähler ist ausgeschaltet/)).toBe(true)
  await ui.unmount()
  expect(h.log.runs).toEqual([])
}) as never)
