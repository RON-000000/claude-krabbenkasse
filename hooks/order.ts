import type { AbovePromptRow } from 'claude-code'

/**
 * Who may stand above the prompt. The same file in every mod of the family that draws a quiet
 * row there, so they agree without knowing of each other. One quiet row stands at a time, and
 * none beside a loud one. Each mod takes out its own row only; the highest always stays.
 */
export const LOUD = 'laut'
const ALWAYS_LOUD = ['krabbentresor', 'rettungsring']
const RANK = ['leuchtturm', 'eselsohr', 'stapellauf', 'karteikarten', 'logbuch', 'krabbenkasse']

type Loose = { key?: unknown; props?: { key?: unknown; children?: unknown }; children?: unknown }

/** A loud row carries the key LOUD on a box near its top. */
function isMarked(node: unknown, depth = 0): boolean {
  if (depth > 5 || typeof node !== 'object' || node === null) return false
  if (Array.isArray(node)) return node.some(n => isMarked(n, depth + 1))
  const { key, props, children } = node as Loose
  return key === LOUD || props?.key === LOUD || isMarked(children, depth + 1) || isMarked(props?.children, depth + 1)
}

const isLoud = (row: AbovePromptRow) => ALWAYS_LOUD.includes(row.plugin) || isMarked(row.tree)

/** The rows without this mod's own, where it has to make way; otherwise the rows as they came. */
export function madeWay(rows: readonly AbovePromptRow[], own: string): readonly AbovePromptRow[] {
  const mine = rows.find(r => r.plugin === own)
  if (!mine || isLoud(mine)) return rows
  const rank = RANK.indexOf(own)
  const isBeaten = rows.some(r => r.plugin !== own && (isLoud(r) || (RANK.includes(r.plugin) && RANK.indexOf(r.plugin) < rank)))
  return isBeaten ? rows.filter(r => r.plugin !== own) : rows
}
