/**
 * The project behind a folder: a worktree under .claude/worktrees belongs to the repository it
 * was cut from. The same file in every mod of the family that keeps something per project.
 */
const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?=[\\/]|$).*$/

export const isWorktree = (root: string): boolean => WORKTREE.test(root)
export const projectRoot = (root: string): string => root.replace(WORKTREE, '') || root
