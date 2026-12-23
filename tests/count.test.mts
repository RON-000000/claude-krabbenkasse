// @ts-nocheck: runs in node, whose types a mod does not have.
// The real counter on throwaway folders with invented transcripts. Needs perl, and no packages:
//   node --experimental-strip-types --test tests/count.test.mts
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { projectRoot } from '../hooks/project.ts'

const COUNTER = join(dirname(fileURLToPath(import.meta.url)), '../hooks/count.pl')
const munge = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-')
type Any = Record<string, any>

function world(t: { after: (f: () => void) => void }) {
  const base = mkdtempSync(join(tmpdir(), 'kasse-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const projects = join(base, 'projects')
  const ledger = join(base, 'krabben/kasse')
  mkdirSync(projects)
  const file = (cwd: string, name: string) => {
    const path = join(projects, munge(cwd), `${name}.jsonl`)
    mkdirSync(dirname(path), { recursive: true })
    return path
  }
  const args = (cwd: string, chat: string, ...more: string[]) => [COUNTER, '--projects', projects, '--ledger', ledger, '--transcript', join(projects, munge(cwd), `${chat}.jsonl`), '--cwd', cwd, ...more]
  const run = (cwd: string, chat: string, ...more: string[]): Any => {
    const ran = spawnSync('perl', args(cwd, chat, ...more), { encoding: 'utf8' })
    assert.equal(ran.stderr, '')
    assert.equal(ran.status, 0)
    return JSON.parse(ran.stdout)
  }
  return { base, projects, ledger, file, args, run }
}

const NOW = new Date().toISOString()
let made = 0
const usage = (input: number, write = 0, read = 0, output = 0, more: Any = {}) => ({ input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write }, ...more })
const said = (id: string, sid: string, cwd: string, u: Any, more: Any = {}) => `${JSON.stringify({ parentUuid: null, cwd, sessionId: sid, message: { model: more.model ?? 'claude-opus-5-6', id, type: 'message', role: 'assistant', content: more.content ?? [{ type: 'text', text: 'Hallo "Welt" \\ {' }], usage: u }, type: more.type ?? 'assistant', uuid: `u${(made += 1)}`, timestamp: more.at ?? NOW })}\n`
const sum = (rows: any[]) => rows.reduce((n, r) => n + r[1] + r[2] + r[3] + r[4] + r[5], 0)
const A = '/arbeit/apfel'
const B = '/arbeit/birne'

test('one message on several lines counts once, with its last figures, also across two calls', t => {
  const w = world(t)
  const f = w.file(A, 's1')
  writeFileSync(f, said('msg_aaaaaaaaaaaa1', 's1', A, usage(10, 5, 100, 1)) + said('msg_aaaaaaaaaaaa1', 's1', A, usage(10, 5, 100, 7)))
  assert.deepEqual(w.run(A, 's1').chat.main, [['claude-opus-5-6', 10, 0, 5, 100, 7]])
  appendFileSync(f, said('msg_aaaaaaaaaaaa1', 's1', A, usage(10, 5, 100, 9)))
  const r = w.run(A, 's1')
  assert.deepEqual(r.chat.main, [['claude-opus-5-6', 10, 0, 5, 100, 9]])
  assert.equal(r.project.today, 124)
  assert.equal(r.project.week, 124)
})

test('what a resumed chat copied belongs to the first chat, whichever file is read first', t => {
  for (const isCopyOlder of [false, true]) {
    const w = world(t)
    const old = said('msg_bbbbbbbbbbbb1', 'alt', A, usage(100))
    writeFileSync(w.file(A, 'alt'), old)
    // The copied line still names the chat it was written in.
    writeFileSync(w.file(A, 'neu'), old + said('msg_bbbbbbbbbbbb2', 'neu', A, usage(3)))
    if (isCopyOlder) utimesSync(w.file(A, 'neu'), 1e9, 1e9)
    const r = w.run(A, 'neu', '--details')
    assert.equal(sum(r.chat.main), 3)
    assert.equal(sum(r.project.rows), 103)
    assert.deepEqual(r.chats.map((c: Any) => [c.id, sum(c.rows)]), [['alt', 100], ['neu', 3]])
  }
})

test('a usage inside a tool result, an attachment or a tool input is nobody’s', t => {
  const w = world(t)
  const nested = { message: { usage: usage(9999) }, type: 'assistant', usage: usage(9999) }
  writeFileSync(w.file(A, 's1'), [
    said('msg_cccccccccccc1', 's1', A, usage(1), { content: [{ type: 'tool_use', id: 'x', name: 'T', input: { usage: usage(5000), id: 'falsch', type: 'assistant', text: '"usage":{"input_tokens":7' } }] }),
    said('msg_cccccccccccc2', 's1', A, usage(9999), { type: 'user' }),
    `${JSON.stringify({ type: 'attachment', cwd: A, sessionId: 's1', attachment: nested })}\n`,
    `${JSON.stringify({ toolUseResult: nested, type: 'user', sessionId: 's1' })}\n`,
    said('msg_cccccccccccc3', 's1', A, usage(0), { model: '<synthetic>' }),
    'kaputt {"usage":{"type":"assistant"\n',
  ].join(''))
  assert.deepEqual(w.run(A, 's1').project.rows, [['claude-opus-5-6', 1, 0, 0, 0, 0]])
})

test('rounds inside a message: the model’s own are in the outer figures, an advisor’s and a declined attempt are not', t => {
  const w = world(t)
  const round = (type: string, model: string | undefined, u: Any) => ({ type, ...(model ? { model } : {}), ...u })
  writeFileSync(w.file(A, 's1'), [
    said('msg_dddddddddddd1', 's1', A, usage(5, 0, 0, 2, { iterations: [round('message', undefined, usage(3, 0, 0, 1)), round('advisor_message', 'claude-fable-5-2', usage(800, 0, 0, 20)), round('message', undefined, usage(2, 0, 0, 1))], speed: 'standard' })),
    said('msg_dddddddddddd2', 's1', A, usage(4, 0, 0, 1, { iterations: [round('message', 'claude-fable-5', usage(6)), round('fallback_message', 'claude-opus-5', usage(4, 0, 0, 1))] }), { model: 'claude-opus-5' }),
  ].join(''))
  assert.deepEqual(w.run(A, 's1').chat.main, [
    ['claude-fable-5-2~a', 800, 0, 0, 0, 20], ['claude-fable-5~a', 6, 0, 0, 0, 0], ['claude-opus-5', 4, 0, 0, 0, 1], ['claude-opus-5-6', 5, 0, 0, 0, 2],
  ])
})

test('long prompts of Haiku 5.5 and the fast mode are told apart, for the price', t => {
  const w = world(t)
  writeFileSync(w.file(A, 's1'), said('msg_eeeeeeeeeeee1', 's1', A, usage(1, 0, 100_000), { model: 'claude-haiku-5-5' }) + said('msg_eeeeeeeeeeee2', 's1', A, usage(1, 0, 0, 0, { speed: 'fast' })))
  assert.deepEqual(w.run(A, 's1').project.rows.map((r: any[]) => r[0]), ['claude-haiku-5-5~l', 'claude-opus-5-6~f'])
})

test('sub-agents and workflow agents belong to their chat, a journal is no transcript', t => {
  const w = world(t)
  writeFileSync(w.file(A, 's1'), said('msg_ffffffffffff1', 's1', A, usage(1)))
  writeFileSync(w.file(A, 's1/subagents/agent-a'), said('msg_ffffffffffff2', 's1', '/anderswo', usage(20)))
  writeFileSync(w.file(A, 's1/subagents/workflows/wf_1/agent-b'), said('msg_ffffffffffff3', 's1', '/anderswo', usage(300)))
  writeFileSync(w.file(A, 's1/subagents/workflows/wf_1/journal'), said('msg_ffffffffffff4', 's1', A, usage(4000)))
  const r = w.run(A, 's1')
  assert.deepEqual([sum(r.chat.main), sum(r.chat.sub), sum(r.project.rows)], [1, 320, 321])
})

test('a worktree belongs to its repository; names come from the transcripts', t => {
  const w = world(t)
  const tree = `${A}/.claude/worktrees/zweig`
  assert.equal(projectRoot(tree), A)
  writeFileSync(w.file(A, 's1'), said('msg_gggggggggggg1', 's1', A, usage(1)))
  writeFileSync(w.file(B, 's2'), said('msg_gggggggggggg2', 's2', B, usage(20)))
  w.run(A, 's1')
  // A worktree made after the first count is found without a look at everything.
  writeFileSync(w.file(tree, 's3'), said('msg_gggggggggggg3', 's3', tree, usage(300)))
  const r = w.run(tree, 's3', '--details')
  assert.equal(sum(r.project.rows), 301)
  assert.deepEqual(r.projects.map((p: Any) => [p.name, sum(p.rows), p.isOwn]), [['apfel', 301, true], ['birne', 20, false]])
})

test('nothing of a deleted transcript is lost, and nothing of a returning one counts twice', t => {
  const w = world(t)
  const f = w.file(A, 's1')
  writeFileSync(f, said('msg_hhhhhhhhhhhh1', 's1', A, usage(50), { at: '2026-01-02T03:04:05.000Z' }))
  writeFileSync(w.file(A, 's2'), said('msg_hhhhhhhhhhhh2', 's2', A, usage(1)))
  w.run(A, 's2', '--all')
  renameSync(f, join(w.base, 'weg'))
  const r = w.run(A, 's2', '--all')
  assert.equal(sum(r.project.rows), 51)
  assert.equal(r.project.first, Date.UTC(2026, 0, 2, 3, 4, 5) / 1000)
  assert.equal(r.project.today, 1)
  assert.ok(r.since >= Date.now() / 1000 - 60)
  renameSync(join(w.base, 'weg'), f)
  assert.equal(sum(w.run(A, 's2', '--all').project.rows), 51)
})

test('an unfinished last line waits; a file cut or written anew is read again without double counting', t => {
  const w = world(t)
  const f = w.file(A, 's1')
  const [one, two, three] = [1, 20, 300].map((n, i) => said(`msg_iiiiiiiiiiii${i}`, 's1', A, usage(n)))
  writeFileSync(f, one + two!.slice(0, 80))
  assert.equal(sum(w.run(A, 's1').project.rows), 1)
  writeFileSync(f, one! + two)
  assert.equal(sum(w.run(A, 's1').project.rows), 21)
  truncateSync(f, one!.length)
  assert.equal(sum(w.run(A, 's1').project.rows), 21)
  writeFileSync(f, `${JSON.stringify({ type: 'summary', cwd: A, text: 'x'.repeat(3000) })}\n${three}${two}`)
  assert.equal(sum(w.run(A, 's1').project.rows), 321)
})

test('the ledger holds no text, title or folder', t => {
  const w = world(t)
  writeFileSync(w.file(A, 's1'), said('msg_jjjjjjjjjjjj1', 's1', A, usage(1)) + `${JSON.stringify({ type: 'custom-title', customTitle: 'Geheimer "Titel" 🦀', sessionId: 's1' })}\n`)
  writeFileSync(w.file(A, 's2'), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Erste Worte\nhier' }, cwd: A })}\n` + said('msg_jjjjjjjjjjjj2', 's2', A, usage(2)))
  const r = w.run(A, 's1', '--details')
  assert.deepEqual(r.chats.map((c: Any) => c.title), ['Erste Worte\nhier', 'Geheimer "Titel" 🦀'])
  const all = readdirSync(w.ledger).map(n => readFileSync(join(w.ledger, n), 'latin1')).join('')
  for (const word of ['apfel', 'arbeit', 'Titel', 'Worte', 'Hallo']) assert.ok(!all.includes(word), word)
})

test('a broken ledger is kept aside and counted anew; what a dead call appended is cut off', t => {
  const w = world(t)
  writeFileSync(w.file(A, 's1'), said('msg_kkkkkkkkkkkk1', 's1', A, usage(7)))
  w.run(A, 's1')
  appendFileSync(join(w.ledger, 'ids.bin'), 'kkkkkkkkk2')
  appendFileSync(w.file(A, 's1'), said('msg_kkkkkkkkkkkk2', 's1', A, usage(10)))
  assert.equal(sum(w.run(A, 's1').project.rows), 17)
  truncateSync(join(w.ledger, 'kasse.tsv'), 60)
  assert.equal(sum(w.run(A, 's1').project.rows), 17)
  assert.ok(existsSync(join(w.ledger, 'kasse.tsv.alt')))
})

test('a ledger that cannot be read just now is an error, never a fresh start over it', { skip: process.getuid?.() === 0 }, t => {
  const w = world(t)
  writeFileSync(w.file(A, 's1'), said('msg_llllllllllll1', 's1', A, usage(50)))
  w.run(A, 's1')
  rmSync(w.file(A, 's1'))
  writeFileSync(w.file(A, 's2'), said('msg_llllllllllll2', 's2', A, usage(1)))
  chmodSync(join(w.ledger, 'kasse.tsv'), 0)
  assert.notEqual(spawnSync('perl', w.args(A, 's2')).status, 0)
  chmodSync(join(w.ledger, 'kasse.tsv'), 0o600)
  assert.equal(sum(w.run(A, 's2').project.rows), 51)
})

test('each call gets on, however little time the listing leaves', t => {
  const w = world(t)
  for (const n of [1, 2, 3]) writeFileSync(w.file(A, `s${n}`), said(`msg_mmmmmmmmmmmm${n}`, `s${n}`, A, usage(n)))
  const lefts = [1, 2, 3].map(() => w.run(A, 's1', '--all', '--budget', '0').left)
  assert.equal(lefts[2], 0)
  assert.equal(sum(w.run(A, 's1').project.rows), 6)
})

test('a file written anew: its last message may have grown there, and a big one is read to its end', t => {
  const w = world(t)
  const f = w.file(A, 's1')
  writeFileSync(f, `${JSON.stringify({ type: 'summary', text: 'x'.repeat(200) })}\n` + said('msg_nnnnnnnnnnnn1', 's1', A, usage(50)))
  w.run(A, 's1')
  const more = Array.from({ length: 1500 }, (_, i) => said(`msg_n${String(i).padStart(12, '0')}`, 's1', A, usage(1)))
  writeFileSync(f, said('msg_nnnnnnnnnnnn1', 's1', A, usage(50)) + said('msg_nnnnnnnnnnnn1', 's1', A, usage(90)) + more.join(''))
  let r: Any
  let pieces = 0
  do {
    r = w.run(A, 's1', '--budget', '0')
    pieces += 1
  } while (r.left > 0 && pieces < 20)
  assert.ok(pieces > 1)
  assert.equal(sum(r.project.rows), 1590)
})

test('no transcripts at all is no error', t => {
  const w = world(t)
  rmSync(w.projects, { recursive: true })
  const r = w.run(A, 's1', '--all', '--details')
  assert.deepEqual([r.left, r.project.rows, r.chats, r.projects], [0, [], [], []])
})

const big = (w: ReturnType<typeof world>) => {
  let n = 0
  for (const chat of ['g1', 'g2', 'g3']) {
    const lines: string[] = []
    for (let i = 0; i < 15_000; i += 1) lines.push(said(`msg_${chat}${String((n += 1)).padStart(12, '0')}`, chat, A, usage(1, 0, 0, 1), { content: [{ type: 'text', text: 'x'.repeat(900) }] }))
    writeFileSync(w.file(A, chat), lines.join(''))
  }
  return 2 * n
}

test('several sessions at once count nothing twice, and a killed one leaves no lock and no harm', async t => {
  const w = world(t)
  const total = big(w)
  const start = () => {
    const child = spawn('perl', w.args(A, 'g1', '--all'))
    let out = ''
    child.stdout.on('data', d => (out += d))
    return { child, end: new Promise<string>(resolve => child.on('close', () => resolve(out))) }
  }
  const victim = start()
  await new Promise(resolve => setTimeout(resolve, 250))
  victim.child.kill('SIGKILL')
  await victim.end
  const outs = (await Promise.all([start(), start(), start(), start()].map(c => c.end))).map(o => JSON.parse(o))
  assert.equal(outs.filter(o => !o.busy).length >= 1, true)
  let r = w.run(A, 'g1')
  while (r.left) r = w.run(A, 'g1')
  assert.equal(sum(r.project.rows), total)
  assert.equal(readFileSync(join(w.ledger, 'ids.bin')).length, (total / 2) * 10)
})

test('a count in pieces comes to the same sum', t => {
  const w = world(t)
  const total = big(w)
  let pieces = 0
  let r: Any
  do {
    r = w.run(A, 'g1', '--budget', '1')
    pieces += 1
  } while (r.left && pieces < 60)
  assert.equal(sum(r.project.rows), total)
  t.diagnostic(`${pieces} pieces`)
})
