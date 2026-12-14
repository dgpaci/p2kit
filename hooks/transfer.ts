import type { EngineInterface } from 'claude-code'

import type { Project } from '../types'

// The web desks and the user's gak_ key for each (server/desk_transfer.py reads them): the pane only checks the file is there.
export const DESKS_PATH = '.config/p2kit/desks.json'
// An import or an export of a large .pm/ over a slow link; the desk itself answers in seconds.
const TRANSFER_MS = 3 * 60 * 1000

/** A move of .pm/: `mirror` refreshes the desk's read-only copy, `push` moves the project there, `pull` brings it back. */
export type TransferOp = 'mirror' | 'push' | 'pull'

/** What server/desk_transfer.py prints: the desk's answer on success, else the error and whether a replace would pass. */
export type TransferAnswer = {
  error?: string
  needsReplace?: boolean
  project?: string
  desk?: string
  removed?: number
  written?: number
}

export const TRANSFER_LABEL: Record<TransferOp, string> = {
  mirror: 'Refresh desk from repo',
  push: 'Move to desk',
  pull: 'Bring back to .pm/',
}

/** Whether a web desk is set up: without one the card offers no move. */
export async function hasDesk($: EngineInterface): Promise<boolean> {
  return $.fs.exists(`${await $.env.get('HOME')}/${DESKS_PATH}`).catch(() => false)
}

/** The confirmation of a move that changes the checkout; mirror changes nothing here and asks none. */
export function getTransferQuestion(op: TransferOp, project: Project): string {
  const name = project.code || project.name || project.path
  if (op === 'push') {
    return `Move ${name} to the web desk? .pm/ is sent there and the desk becomes its source: here every .pm/ file but project.yaml (and dot files) is deleted and project.yaml gets the hosted: marker. Git still has the files. Nothing is committed.`
  }
  return `Bring ${name} back from ${project.hosted?.desk ?? 'the web desk'}? The desk's .pm/ is written here, project.yaml included, and the hosted: marker goes; the desk keeps the project read-only. Nothing is committed.`
}

/** The toast of a move: what happened, or the desk's own error. */
export function getTransferText(op: TransferOp, answer: TransferAnswer): string {
  if (answer.error) return `${TRANSFER_LABEL[op]}: ${answer.error}`
  const code = answer.project ?? ''
  if (op === 'mirror') return `${code} refreshed on ${answer.desk}: read-only there, .pm/ stays the source`
  if (op === 'push') return `${code} moved to ${answer.desk}: ${answer.removed ?? 0} files left .pm/, project.yaml carries the marker. Nothing is committed.`
  return `${code} back in .pm/: ${answer.written ?? 0} files written, the marker is gone. Nothing is committed.`
}

/** Runs server/desk_transfer.py; its one JSON line, or the error of a run that printed none (python3 missing). */
export async function runTransfer($: EngineInterface, script: string, op: TransferOp, path: string, replace = false): Promise<TransferAnswer> {
  const home = await $.env.get('HOME')
  const argv = ['python3', script, op, path, '--home', home ?? '', ...(replace ? ['--replace'] : [])]
  try {
    const { exitCode, stdout, stderr } = await $.process.run(argv, { timeoutMs: TRANSFER_MS })
    const line = stdout.trim().split('\n').pop() ?? ''
    try {
      return JSON.parse(line) as TransferAnswer
    } catch {
      return { error: stderr.trim().split('\n').pop() || `desk_transfer.py ended with ${exitCode}` }
    }
  } catch (error) {
    return { error: `python3 did not run: ${String(error)}` }
  }
}

/**
 * A move from the pane: push and pull are confirmed first; a push the desk refuses because it holds the project already asks
 * again to replace it. Returns whether the checkout changed, so the desk is read again.
 */
export async function transferFromPane($: EngineInterface, script: string, project: Project, op: TransferOp): Promise<boolean> {
  const ask = (question: string, yes: string) =>
    $.ui.ask(question, { options: [yes, 'Cancel'], header: 'Web desk' }).then(answer => answer === yes, () => false)
  if (op !== 'mirror' && !(await ask(getTransferQuestion(op, project), op === 'push' ? 'Move' : 'Bring back'))) return false
  let answer = await runTransfer($, script, op, project.path)
  if (op === 'push' && answer.needsReplace) {
    const question = `The web desk holds ${project.code || project.name} already (a mirror or an earlier move). Replace it with this .pm/ and move it there?`
    if (!(await ask(question, 'Replace'))) return false
    answer = await runTransfer($, script, op, project.path, true)
  }
  $.ui.toast(getTransferText(op, answer))
  return op !== 'mirror' && !answer.error
}
