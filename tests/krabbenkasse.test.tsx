import { expect, mock, test } from 'claude-code/testing'

import { boxWith, familyOf, isAskable, phaseOf, questionOf, questionText, remember, rewriteUsd, stateOf, tillOf, tillText } from '../hooks/till'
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

test('thirty conversations are remembered, the oldest goes', () => {
  let all: Record<string, Memo> = {}
  for (let i = 0; i < 35; i += 1) all = remember(all, `s${i}`, memo({ at: i }))
  expect(Object.keys(all).length).toBe(30)
  expect('s0' in all).toBe(false)
  expect('s34' in all).toBe(true)
  expect(Object.keys(remember('kaputt', 'a', memo()))).toEqual(['a'])
})

// Stands in for the engine: a chat gone cold, a desktop, and a sleep during which `person` acts.
function host(on: any, opts: { isWarm?: boolean; surfaces?: string[]; onSleep?: (n: number) => Promise<void>; dialog?: string } = {}) {
  const log = { sent: [] as string[], box: '', compacted: 0, asked: 0, skip: '' }
  let sleeps = 0
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1e6, tokens: 113_801 }, rateLimits: [], promptCache: cache(opts.isWarm ? { isWarm: true, expiresAt: NOW + 30 * MIN } : {}) } }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.compact', () => {
    log.compacted += 1
    return log.skip ? { skip: log.skip } : { messages: [{ role: 'user', text: 'Zusammenfassung', toolUses: [] }] }
  })
  on('ui.toast', () => ({ value: undefined }))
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
