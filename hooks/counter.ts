import type { EngineInterface } from 'claude-code'

import { reportOf } from './tokens'
import type { Report } from './tokens'

/** How long one piece of counting may work, in seconds, and when a piece is given up as stuck. */
const PIECE_S = 5
const STUCK_MS = 60_000

const partOf = (path: string, up: number) => path.split(/[\\/]/).slice(0, -up).join('/')

/**
 * Runs the counter (count.pl) once, for a bounded time. 'fehlt' where Perl is not there, 'fehler' where it gave up,
 * undefined where it answered nothing to go by.
 */
export async function runCounter($: EngineInterface, { isAll, hasDetails }: { isAll: boolean; hasDetails: boolean }): Promise<Report | 'fehlt' | 'fehler' | undefined> {
  const [own, home, info, cwd] = await Promise.all([
    $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined),
    $.env.get('HOME').catch(() => undefined),
    $.session.info().catch(() => undefined),
    $.session.cwd().catch(() => ''),
  ])
  if (!own && !home) return undefined
  const config = own || `${home}/.claude`
  const transcript = info?.transcriptPath ?? ''
  // The chat's own file tells best where all the transcripts lie.
  const projects = /[\\/]projects[\\/][^\\/]+[\\/][^\\/]+\.jsonl$/.test(transcript) ? partOf(transcript, 2) : `${config}/projects`
  const argv = ['perl', `${$.plugin.root}/hooks/count.pl`, '--projects', projects, '--ledger', `${config}/krabben/kasse`, '--transcript', transcript, '--cwd', cwd, '--budget', String(PIECE_S)]
  if (isAll) argv.push('--all')
  if (hasDetails) argv.push('--details')
  try {
    const ran = await $.process.run(argv, { timeoutMs: STUCK_MS, env: { LC_ALL: 'C', PERL5OPT: '', PERL5LIB: '' } })
    if (ran.exitCode !== 0) return 'fehler'
    return reportOf(ran.stdout)
  } catch {
    const hasPerl = await $.process.run(['perl', '-e', '1'], { timeoutMs: 10_000 }).then(() => true, () => false)
    return hasPerl ? 'fehler' : 'fehlt'
  }
}
