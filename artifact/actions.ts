// The desk's /action route answered inside the desktop app, for the actions that write only .pm/.
// The rules are hooks/edits.ts, the pane's copy of the helper's: nothing here re-states a rule, it only finds the file,
// previews, and on a confirm whose hash still matches writes it. Forge writes, the clock and sessions are not here.
import { EditError, placeWp, setFrontmatterKey, setNoteStatus, setWpStatus, readFrontmatterKey, toScalar, addLogEntry, addProblem, addRisk } from '../hooks/edits'
import type { Backend } from './engine'

export class ActionError extends Error {}

const WP_ID = /^WP-\d{2,}$/
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/
const SHA = /^[0-9a-fA-F]{7,40}$/
const REGISTER_ADD: Record<string, string> = { 'log-add': 'daily-log.yaml', 'problem-add': 'issues.yaml', 'risk-add': 'risks.yaml' }
const PM_ONLY = ['note-status', 'wp-status', 'wp-link', 'wp-place', ...Object.keys(REGISTER_ADD)]

// Not cryptographic: it only tells a confirm that the preview, and the file text it was made on, are still the same.
function hash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677) }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}
const stable = (value: unknown): string => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v))
const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

type Write = { path: string; text: string }
type Plan = { preview: Record<string, unknown>; writes: Write[]; done: string[] }

async function planOf(backend: Backend, root: string, request: Record<string, any>): Promise<Plan> {
  const pm = `${root}/.pm`
  const rel = (path: string) => path.slice(root.length + 1)
  const { kind, target, value } = request
  const read = (path: string) => backend.readFile(path)
  const wpPath = async (wp: unknown) => {
    if (typeof wp !== 'string' || !WP_ID.test(wp)) throw new ActionError('not a work package id')
    const path = `${pm}/work-packages/${wp}.md`
    if (!(await backend.exists(path))) throw new ActionError(`${wp} not found`)
    return path
  }
  const oneFile = (path: string, text: string, next: { text: string; line: number; before: string; after: string }, summary: string): Plan => {
    const { text: newText, ...change } = next
    return { preview: { kind, project: root, summary, file: rel(path), fileHash: hash(text), changes: [change] }, writes: [{ path, text: newText }], done: ['written'] }
  }

  if (kind === 'note-status') {
    const path = `${pm}/registers/commit-notes.yaml`
    if (!(await backend.exists(path))) throw new ActionError('no commit notes')
    if (!target || typeof target !== 'object' || !SHA.test(String(target.sha ?? '')) || !String(target.text ?? '')) throw new ActionError('not a note')
    if (value !== 'open' && value !== 'closed') throw new ActionError('a note is open or closed')
    const text = await read(path)
    return oneFile(path, text, setNoteStatus(text, target.sha, target.text, value), `${value === 'closed' ? 'Close' : 'Reopen'} the note on ${String(target.sha).slice(0, 7)}`)
  }
  if (kind === 'wp-status') {
    const path = await wpPath(target)
    const text = await read(path)
    if (value !== 'completed' && value !== 'archived') throw new ActionError('a work package is set completed or archived here')
    const plan = oneFile(path, text, setWpStatus(text, target, value), `Set ${target} ${value}`)
    // The helper also closes the work package's open forge milestone (issue #84): the app does not write the forge yet.
    if (readFrontmatterKey(text, 'milestone')) plan.preview.summary += ' — its forge milestone is left as it is'
    plan.done = [`${target} ${value}`]
    return plan
  }
  if (kind === 'wp-link') {
    const path = await wpPath(target)
    const text = await read(path)
    const field = request.field
    let rendered: string
    if (field === 'issue') {
      if (!(Number.isInteger(value) && value > 0)) throw new ActionError('an issue is a number')
      rendered = String(value)
    } else if (field === 'branch') {
      if (typeof value !== 'string' || !BRANCH.test(value) || value.includes('..')) throw new ActionError('not a branch name')
      rendered = value
    } else if (field === 'milestone') {
      if (typeof value !== 'string' || !value.trim()) throw new ActionError('no milestone title')
      rendered = toScalar(value.trim())
    } else throw new ActionError('a link is an issue, a milestone or a branch')
    return oneFile(path, text, setFrontmatterKey(text, field, rendered), `Link ${target} to ${field} ${value}`)
  }
  if (kind === 'wp-place') {
    if (typeof target !== 'string' || !WP_ID.test(target)) throw new ActionError('not a work package id')
    const beside = request.beside ?? null
    if (beside !== null && (typeof beside !== 'string' || !WP_ID.test(beside))) throw new ActionError('not a work package id')
    const folder = `${pm}/work-packages`
    const found: Record<string, { path: string; text: string }> = {}
    for (const entry of (await backend.exists(folder)) ? (await backend.readdir(folder)).filter(e => !e.isDirectory && e.name.endsWith('.md')).sort((a, b) => a.name.localeCompare(b.name)) : []) {
      const path = `${folder}/${entry.name}`
      const text = await read(path)
      let id = entry.name.slice(0, -3)
      try { id = readFrontmatterKey(text, 'id') || id } catch { /* the file name stands in */ }
      found[id] ??= { path, text }
    }
    const placed = placeWp(Object.fromEntries(Object.entries(found).map(([id, f]) => [id, f.text])), target, request.horizon ?? '', beside, request.side ?? null)
    return {
      preview: {
        kind, project: root, summary: placed.summary,
        roadmapHash: hash(Object.keys(found).sort().map(id => id + found[id].text).join('')),
        files: placed.files.map(f => ({ file: rel(found[f.id].path), fileHash: hash(found[f.id].text), changes: f.changes })),
      },
      writes: placed.files.map(f => ({ path: found[f.id].path, text: f.text })),
      done: ['written'],
    }
  }
  if (kind in REGISTER_ADD) {
    const path = `${pm}/registers/${REGISTER_ADD[kind]}`
    const text = (await backend.exists(path)) ? await read(path) : null
    // The helper checks an owner against roles and team.people of project.yaml (person_of): not ported yet.
    const entry = kind === 'log-add' ? addLogEntry(text, today(), request.type, request.text, request.owner ?? '', request.due ?? '')
      : kind === 'problem-add' ? addProblem(text, today(), request.title, request.type, request.priority)
      : addRisk(text, request)
    const summary = kind === 'log-add' ? `Add ${entry.id} to the daily log` : kind === 'problem-add' ? `Add problem ${entry.id}` : `Add risk ${entry.id}`
    return { preview: { kind, project: root, summary, id: entry.id, file: rel(path), fileHash: hash(text ?? ''), changes: entry.changes }, writes: [{ path, text: entry.text }], done: [`${entry.id} written`] }
  }
  throw new ActionError(PM_ONLY.includes(kind) ? 'unknown action' : `${kind}: not in the desktop app yet — it writes the forge or needs the helper; use a session`)
}

/** Previews an action; with `confirm` equal to the preview's hash, writes it. `roots`: the registered project folders. */
export async function runAction(backend: Backend & { writeFile(path: string, text: string): Promise<void>; mkdir(path: string): Promise<void>; rename(from: string, to: string): Promise<void> }, roots: string[], request: Record<string, any>) {
  if (!request || typeof request !== 'object') throw new ActionError('not an action')
  const root = String(request.project ?? '').replace(/\/$/, '')
  if (!roots.includes(root)) throw new ActionError('not a registered project')
  if (!(await backend.exists(`${root}/.pm`))) throw new ActionError('the checkout has no .pm/: the project is read-only until it does')
  let plan: Plan
  try {
    plan = await planOf(backend, root, request)
  } catch (error) {
    if (error instanceof EditError) throw new ActionError(error.message)
    throw error
  }
  const digest = hash(stable(plan.preview))
  if (request.confirm === undefined || request.confirm === null) return { preview: plan.preview, hash: digest }
  if (request.confirm !== digest) throw new ActionError('changed since the preview: look at it again')
  for (const { path, text } of plan.writes) {
    await backend.mkdir(path.slice(0, path.lastIndexOf('/')))
    const temp = `${path}.p2kit-tmp`
    await backend.writeFile(temp, text)
    await backend.rename(temp, path)
  }
  return { applied: true, done: plan.done, summary: plan.preview.summary, scope: 'pm' }
}
