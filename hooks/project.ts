import type { EngineInterface } from 'claude-code'

import type { Approval, CommitNote, DailyEntry, TimeEntry, Issue, Iteration, Lesson, Light, Product, Project, RetroAction, Retrospective, Risk, RoleLine, Tolerance, WorkPackage, WpDelivery, WpForge } from '../types'
import { FLOW_WINDOWS, getFirstReviewAt, toFlow } from './flow'
import { detectForge, getForgeJson, isReadyToClose, toMilestone, toPulls } from './forge'
import type { RestMilestone } from './forge'
import { mergeMilestones, sortItems, toForgeIssues, toForgePulls, toMilestoneItems, toMilestoneProgress } from './milestones'
import type { RestMilestoneItem } from './milestones'
import { isNoteOf, LOG_FORMAT, parseCommits } from './notes'
import { findPlanPath, getPhaseSummary, parseObjective, parsePhaseOutcomes, parsePhases } from './stage'
import { getObjectives } from './objectives'
import { readReadiness } from './readiness'
import { getItemRef, parseItemRef, readItemRefs, readRepos, toRepoTarget } from './repos'
import type { RepoTarget } from './repos'
import { HIGH_RISK, isRiskCovered } from './risks'
import { getClosedRefs, hasCommitRef, hasLabel, isPlainIssue, logins, readTeam, toTeamItems, withActions, withItems } from './team'
import type { RestIssue, RestPull, TimelineEvent } from './team'
import { isDoc, parseFrontmatter, parseYaml } from './yaml'
import type { Doc, Value } from './yaml'

// The project registry, under the home folder.
export const REGISTRY_PATH = '.config/p2kit/projects.yaml'

const ROLE_LABEL: Record<string, string> = {
  executive: 'Executive',
  senior_user: 'Senior User',
  senior_supplier: 'Senior Supplier',
  project_manager: 'Project Manager',
  team_manager: 'Team Manager',
  assurance: 'Project Assurance',
  support: 'Project Support',
}

const LEVEL: Record<string, number> = { low: 1, medium: 2, high: 3 }
const DAY_MS = 24 * 60 * 60 * 1000
// git and the forge are cut off past this; a hung call would stall every later refresh.
const CALL_TIMEOUT_MS = 30 * 1000
// The forge state of a work package is read again only past this age, unless the refresh is forced.
const FORGE_TTL_MS = 5 * 60 * 1000
// Forgejo has no head filter: its pull requests are paged, most recently updated first, up to this many pages.
const FORGEJO_PULL_PAGES = 5
const FORGEJO_PAGE = 50
// The open issues and pull requests of a repo are paged up to this many pages each.
const TEAM_PAGES = 5
const GITHUB_PAGE = 100
// The closed issues and pull requests of a repo are read again only past this age, unless the refresh is forced; up to this many pages each.
const FLOW_TTL_MS = 60 * 60 * 1000
const FLOW_PAGES = 10
// The items of a work package's milestone are paged up to this many pages.
const MILESTONE_PAGES = 5
// The reviews of at most this many merged pulls are read per read of the closed lists, this many at a time.
const REVIEWS_PER_READ = 100
const REVIEW_BATCH = 10
// Timelines read per refresh of a repo, the most recently updated assigned issues first.
const TIMELINES_PER_READ = 50

// The raw text of a project's .pm/ files, as the loader found them; paths are absolute.
export type ProjectFiles = {
  path: string
  // The git ref the .pm/ files were read from, when the working tree has no .pm/; absent = the working tree.
  pmRef?: string
  project?: string
  products: { path: string; text: string }[]
  workPackages: { path: string; text: string }[]
  risks?: string
  issues?: string
  // The plan read from each linked work package's branch; `path` and `text` are '' when the branch has none.
  wpPlans?: { wp: string; ref: string; path: string; text: string }[]
  // `git log` of each linked work package's branch over its base, in LOG_FORMAT.
  wpLogs?: { wp: string; text: string }[]
  commitNotes?: string
  iterations?: string
  lessons?: string
  dailyLog?: string
  // The timesheets, `.pm/timesheets/<login>/<yyyy-mm>.yaml`, one per person and month.
  timesheets?: { login: string; path: string; text: string }[]
  gitErrors?: string[]
  // The files of the project.yaml `documents:` folders, with their title; `folder` is relative to the project.
  sharedDocs?: { folder: string; path: string; title: string }[]
  docErrors?: string[]
}

type WpLink = Pick<WpDelivery, 'issue' | 'milestone' | 'branch' | 'base'> & { items: string[] }
// What the loader and buildProject both read from a work package's frontmatter.
type WpFront = Omit<WorkPackage, 'delivery'> & { link: WpLink | null }

const CONTINUOUS_ERROR = 'stage.continuous: expected true or false'
const STAGES_ERROR = '.pm/project.yaml: stages: is no longer read — link the work packages with /pm-link (docs/pm-schema.md)'

const text = (value: Value | undefined): string => (value === null || value === undefined ? '' : String(value))
const num = (value: Value | undefined): number | null => (typeof value === 'number' ? value : null)
const list = (value: Value | undefined): Value[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])
const docs = (value: Value | undefined): Doc[] => list(value).filter(isDoc)
const basename = (path: string): string => path.split('/').filter(Boolean).pop() ?? path

/** The light of one tolerance: green under 75 % of the limit, amber under 100 %, red at or over it. */
export function getLight(limit: number, used: number): Light {
  if (limit <= 0) return used > 0 ? 'red' : 'green'
  const ratio = used / limit
  return ratio >= 1 ? 'red' : ratio >= 0.75 ? 'amber' : 'green'
}

const LIGHT_RANK: Record<Light, number> = { none: 0, green: 1, amber: 2, red: 3 }

/** The worst of the lights; `none` when there is none. */
export const getWorstLight = (lights: Light[]): Light =>
  lights.reduce<Light>((worst, one) => (LIGHT_RANK[one] > LIGHT_RANK[worst] ? one : worst), 'none')

/** The tolerances of project.yaml; the `effort` area takes the stage overrun as `used` when the work packages carry the figures. */
function getTolerances(value: Value | undefined, effort: Project['effort']): Tolerance[] {
  if (!isDoc(value)) return []
  return Object.entries(value).flatMap(([area, entry]) => {
    if (!isDoc(entry)) return []
    const limit = num(entry.limit)
    const isComputed = area === 'effort' && effort !== null
    const used = isComputed ? Math.max(0, effort.deviation) : num(entry.used) ?? 0
    if (limit === null) return []
    return [{ area, limit, used, unit: text(entry.unit), light: getLight(limit, used), isComputed }]
  })
}

function getRoles(value: Value | undefined): RoleLine[] {
  if (!isDoc(value)) return []
  return Object.entries(value).map(([role, people]) => ({
    role,
    label: ROLE_LABEL[role] ?? role,
    people: list(people).map(text).filter(Boolean),
  }))
}

const getScore = (probability: string, impact: string): number => (LEVEL[probability] ?? 0) * (LEVEL[impact] ?? 0)

/** Adds `days` to an ISO date; '' when the date does not parse. */
export function addDays(date: string, days: number): string {
  const time = Date.parse(date)
  return Number.isNaN(time) ? '' : new Date(time + days * DAY_MS).toISOString().slice(0, 10)
}

/** Hours rounded to two decimals, so sums of decimal figures print clean (2.2 + 1.1 = 3.3). */
const getRoundedHours = (hours: number): number => Math.round(hours * 100) / 100

/** Actual − estimate when completed or archived, the overrun only while open; null when cancelled or a figure is missing. */
function getDeviation(status: string, estimate: number | null, actual: number | null): number | null {
  if (estimate === null || actual === null || status === 'cancelled') return null
  const deviation = getRoundedHours(actual - estimate)
  return isDone({ status }) ? deviation : Math.max(0, deviation)
}

/** A work package file's frontmatter; `link` is null unless it names an issue, a milestone, a branch or items. Throws on bad YAML; a bad figure goes to `errors`. */
function readWpFront(file: { path: string; text: string }, errors: string[] = []): WpFront {
  const { data: front } = parseFrontmatter(file.text)
  const id = text(front.id) || basename(file.path).replace(/\.md$/, '')
  const link = { issue: num(front.issue), milestone: text(front.milestone), branch: text(front.branch), base: text(front.base), items: readItemRefs(id, front.items, errors) }
  const status = text(front.status) || 'draft'
  const hours = (key: 'estimate' | 'actual'): number | null => {
    if (front[key] !== undefined && front[key] !== null && typeof front[key] !== 'number') errors.push(`${id}: ${key} is not a number`)
    return num(front[key])
  }
  const estimate = hours('estimate')
  const actual = hours('actual')
  const horizon = text(front.horizon)
  if (horizon && !HORIZONS.includes(horizon)) errors.push(`${id}: horizon ${horizon} is not now, next or later`)
  if (front.rank !== undefined && front.rank !== null && typeof front.rank !== 'number') errors.push(`${id}: rank is not a number`)
  return {
    path: file.path,
    id,
    title: text(front.title),
    stage: num(front.stage),
    status,
    teamManager: text(front.team_manager),
    due: text(front.due),
    estimate,
    actual,
    deviation: getDeviation(status, estimate, actual),
    horizon: HORIZONS.includes(horizon) ? horizon : '',
    rank: num(front.rank),
    objectives: list(front.objectives).map(text).filter(Boolean),
    link: link.issue !== null || link.milestone || link.branch || link.items.length ? link : null,
  }
}

const HORIZONS = ['now', 'next', 'later']

/** The open work packages per horizon, by rank (none last) then id; the open ones with no horizon are unplaced, by id. A duplicate id counts once. */
function getRoadmap(workPackages: WorkPackage[]): Project['roadmap'] {
  const open = workPackages.filter(isOpen)
  const byRank = (a: WorkPackage, b: WorkPackage) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id.localeCompare(b.id)
  const ids = (horizon: string) => [...new Set(open.filter(wp => wp.horizon === horizon).sort(byRank).map(wp => wp.id))]
  return { now: ids('now'), next: ids('next'), later: ids('later'), unplaced: ids('') }
}

/** The effort sums over the work packages of the current stage, not cancelled, carrying both figures; null when there is none. */
function getStageEffort(current: number | null, workPackages: WorkPackage[]): Project['effort'] {
  const counted = workPackages.filter(wp => wp.stage === current && wp.status !== 'cancelled' && wp.estimate !== null && wp.actual !== null)
  if (current === null || counted.length === 0) return null
  const sum = (pick: (wp: WorkPackage) => number) => getRoundedHours(counted.reduce((total, wp) => total + pick(wp), 0))
  return { stage: current, estimate: sum(wp => wp.estimate!), actual: sum(wp => wp.actual!), deviation: sum(wp => wp.deviation!), counted: counted.length }
}

/** Delivered: `completed`, or `archived` once the Board has seen it. */
export const isDone = (wp: { status: string }): boolean => wp.status === 'completed' || wp.status === 'archived'

export const isOpen = (wp: { status: string }): boolean => !isDone(wp) && wp.status !== 'cancelled'

/** Still a work theme of the desk: open, or completed and not yet archived. */
export const isShown = (wp: { status: string }): boolean => wp.status !== 'archived' && wp.status !== 'cancelled'

/** Reads one register file: the list under `key`, or the error that stopped it. */
function readRegister(name: string, raw: string | undefined, key: string, errors: string[]): Doc[] {
  if (raw === undefined) return []
  try {
    const parsed = parseYaml(raw)
    return isDoc(parsed) ? docs(parsed[key]) : []
  } catch (error) {
    errors.push(`${name}: ${String(error)}`)
    return []
  }
}

/** Claude's verdict on a risk's response: 'adequate' or 'not-adequate' (also read from `not adequate`); anything else goes to `errors`. */
function readVerdict(risk: Doc, errors: string[]): '' | 'adequate' | 'not-adequate' {
  const verdict = text(risk.verdict).trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (verdict === '' || verdict === 'adequate' || verdict === 'not-adequate') return verdict
  errors.push(`risks.yaml: ${text(risk.id)} verdict '${text(risk.verdict)}' is neither adequate nor not-adequate`)
  return ''
}

/** The iterations register, ascending number; an open entry or a work package unknown goes to `errors`. */
function readIterations(raw: string | undefined, workPackages: WorkPackage[], errors: string[]): Iteration[] {
  const iterations: Iteration[] = readRegister('iterations.yaml', raw, 'iterations', errors).map(one => ({
    number: num(one.number) ?? 0, goal: text(one.goal), start: text(one.start), end: text(one.end), stage: num(one.stage),
    status: text(one.status) || 'open', workPackages: list(one.work_packages).map(text), delivered: list(one.delivered).map(text),
    result: text(one.result),
  }))
  iterations.sort((a, b) => a.number - b.number)
  const open = iterations.filter(one => one.status === 'open')
  if (open.length > 1) errors.push(`iterations: more than one open (${open.map(one => one.number).join(', ')})`)
  for (const one of iterations) {
    for (const id of one.workPackages) if (!workPackages.some(wp => wp.id === id)) errors.push(`iterations: ${one.number}: unknown work package ${id}`)
  }
  return iterations
}

/** The Lessons Log, parsed once: a broken file is one error and three empty lists. */
function readLessons(raw: string | undefined, errors: string[]): Pick<Project, 'retrospectives' | 'lessons' | 'actions' | 'lastRetro'> {
  let data: Doc = {}
  try {
    const parsed = raw === undefined ? {} : parseYaml(raw)
    if (isDoc(parsed)) data = parsed
  } catch (error) {
    errors.push(`lessons.yaml: ${String(error)}`)
  }
  const retrospectives: Retrospective[] = docs(data.retrospectives).map(one => ({ date: text(one.date), iteration: num(one.iteration), stage: num(one.stage) }))
  const lessons: Lesson[] = docs(data.lessons).map(one => ({ id: text(one.id), date: text(one.date), iteration: num(one.iteration), kind: text(one.kind), text: text(one.text) }))
  const actions: RetroAction[] = docs(data.actions).map(one => ({
    id: text(one.id), date: text(one.date), text: text(one.text), issue: num(one.issue), status: text(one.status) || 'open',
  }))
  const lastRetro = retrospectives.map(one => one.date).reduce((last, date) => (date > last ? date : last), '')
  return { retrospectives, lessons, actions, lastRetro }
}

/** The Daily Log in file order, its latest date; an open action past its `due` is overdue on `today`. */
function readDailyLog(raw: string | undefined, today: string, errors: string[]): Pick<Project, 'dailyLog' | 'lastLog'> {
  const dailyLog: DailyEntry[] = readRegister('daily-log.yaml', raw, 'entries', errors).map(one => {
    const kind = text(one.kind)
    const status = kind === 'action' ? text(one.status) || 'open' : ''
    const due = text(one.due)
    return {
      id: text(one.id), date: text(one.date), kind, source: text(one.source), text: text(one.text), owner: text(one.owner), due, status,
      issue: num(one.issue), register: text(one.register), ref: text(one.ref), isOverdue: status === 'open' && Boolean(due) && due < today,
    }
  })
  return { dailyLog, lastLog: dailyLog.map(one => one.date).reduce((last, date) => (date > last ? date : last), '') }
}

/** The lines of every timesheet; a line whose `minutes` is not a positive number goes to `errors` and is left out. */
function readTimesheets(files: ProjectFiles['timesheets'], errors: string[]): TimeEntry[] {
  return (files ?? []).flatMap(file => {
    const name = `timesheets/${file.login}/${basename(file.path)}`
    return readRegister(name, file.text, 'entries', errors).flatMap(one => {
      const minutes = num(one.minutes)
      if (minutes === null || minutes <= 0) {
        errors.push(`${name}: ${text(one.date)} ${text(one.ref)} minutes is not a positive number`)
        return []
      }
      return [{ login: file.login, date: text(one.date), ref: text(one.ref), wp: text(one.wp), kind: text(one.kind) || 'dev', minutes }]
    })
  })
}

/** The timesheets' hours in total, per kind and the people who filed them; null when there is none. */
function getTime(entries: TimeEntry[]): Project['time'] {
  if (!entries.length) return null
  const byKind: Record<string, number> = {}
  for (const one of entries) byKind[one.kind] = (byKind[one.kind] ?? 0) + one.minutes
  const hours = (minutes: number) => getRoundedHours(minutes / 60)
  return {
    hours: hours(entries.reduce((total, one) => total + one.minutes, 0)),
    byKind: Object.fromEntries(Object.entries(byKind).map(([kind, minutes]) => [kind, hours(minutes)])),
    people: [...new Set(entries.map(one => one.login))].sort(),
  }
}

/** The open iteration with the highest number, with its progress; null when none is open. */
function getCurrentIteration(iterations: Iteration[], workPackages: WorkPackage[], today: string): Project['iteration'] {
  const current = iterations.filter(one => one.status === 'open').pop()
  if (!current) return null
  const own = workPackages.filter(wp => current.workPackages.includes(wp.id) && wp.status !== 'cancelled')
  return {
    ...current, done: own.filter(isDone).length, planned: own.length,
    isOverdue: Boolean(current.end) && current.end < today,
  }
}

/** The web desk of a hosted project, from the `hosted:` map of project.yaml; null when it has no `desk`. */
export function getHosted(raw: unknown): Project['hosted'] {
  if (!isDoc(raw) || !text(raw.desk)) return null
  return { desk: text(raw.desk), code: text(raw.code), since: text(raw.since) }
}

/** The desk's view of a project from the text of its files; `today` is an ISO date. */
export function buildProject(files: ProjectFiles, today: string): Project {
  const errors: string[] = []
  let data: Doc = {}
  if (files.project === undefined) errors.push('.pm/project.yaml not found — in the working tree, nor on pm_branch or origin/HEAD (docs/pm-schema.md → The project registry)')
  else {
    try {
      const parsed = parseYaml(files.project)
      if (isDoc(parsed)) data = parsed
      else errors.push('.pm/project.yaml: not a map')
    } catch (error) {
      errors.push(`.pm/project.yaml: ${String(error)}`)
    }
  }

  const stageDoc = isDoc(data.stage) ? data.stage : {}
  const stage = {
    current: num(stageDoc.current),
    name: text(stageDoc.name),
    start: text(stageDoc.start),
    plannedEnd: text(stageDoc.planned_end),
    isContinuous: stageDoc.continuous === true,
  }
  if (stageDoc.continuous !== undefined && typeof stageDoc.continuous !== 'boolean') errors.push(CONTINUOUS_ERROR)

  const documents: Product[] = []
  for (const file of files.products) {
    try {
      const { data: front } = parseFrontmatter(file.text)
      documents.push({
        path: file.path,
        title: text(front.title) || basename(file.path),
        product: text(front.product),
        status: text(front.status) || 'draft',
        version: text(front.version),
        folder: '',
      })
    } catch (error) {
      errors.push(`${basename(file.path)}: ${String(error)}`)
    }
  }

  for (const doc of files.sharedDocs ?? []) documents.push({ path: doc.path, title: doc.title, product: 'shared', status: '', version: '', folder: doc.folder })
  errors.push(...(files.docErrors ?? []))

  if (data.stages !== undefined) errors.push(STAGES_ERROR)

  const fronts: WpFront[] = []
  for (const file of files.workPackages) {
    try {
      const front = readWpFront(file, errors)
      const twin = fronts.find(one => one.id === front.id)
      if (twin) errors.push(`duplicate work package id ${front.id} (${basename(twin.path)}, ${basename(front.path)})`)
      fronts.push(front)
    } catch (error) {
      errors.push(`${basename(file.path)}: ${String(error)}`)
    }
  }

  // A work package's timesheet hours replace its hand-typed actual, and its deviation follows.
  const timeEntries = readTimesheets(files.timesheets, errors)
  for (const front of fronts) {
    const minutes = timeEntries.filter(one => one.wp === front.id).reduce((total, one) => total + one.minutes, 0)
    front.tracked = minutes ? getRoundedHours(minutes / 60) : null
    if (front.tracked !== null) {
      front.actual = front.tracked
      front.deviation = getDeviation(front.status, front.estimate, front.actual)
    }
  }

  const risks: Risk[] = readRegister('risks.yaml', files.risks, 'risks', errors).map(risk => {
    const probability = text(risk.probability)
    const impact = text(risk.impact)
    return {
      id: text(risk.id), title: text(risk.title), probability, impact,
      status: text(risk.status) || 'open', owner: text(risk.owner), score: getScore(probability, impact),
      response: text(risk.response), responseActions: text(risk.response_actions), verdict: readVerdict(risk, errors), verdictReason: text(risk.verdict_reason),
    }
  })
  const issues: Issue[] = readRegister('issues.yaml', files.issues, 'issues', errors).map(issue => ({
    id: text(issue.id), title: text(issue.title), type: text(issue.type),
    priority: text(issue.priority), status: text(issue.status) || 'open',
  }))
  const approvals: Approval[] = docs(data.approvals).map(one => ({
    decision: text(one.decision), by: text(one.by), date: text(one.date), note: text(one.note),
  }))

  const notes: CommitNote[] = readRegister('commit-notes.yaml', files.commitNotes, 'notes', errors).map(note => ({
    sha: text(note.sha), wp: text(note.wp), kind: text(note.kind),
    status: text(note.status) || 'open', text: text(note.text), date: text(note.date),
  }))

  const workPackages: WorkPackage[] = fronts.map(({ link, ...wp }) => {
    if (!link) return { ...wp, delivery: null }
    const plan = files.wpPlans?.find(one => one.wp === wp.id)
    const log = files.wpLogs?.find(one => one.wp === wp.id)
    const ofWp = notes.filter(note => note.wp === wp.id)
    const commits = parseCommits(log?.text ?? '').map(commit => ({ ...commit, notes: ofWp.filter(note => isNoteOf(note, commit)) }))
    const phases = parsePhases(plan?.text ?? '')
    const outcomes = parsePhaseOutcomes(plan?.text ?? '')
    const { done, total, current, failed } = getPhaseSummary(phases)
    const delivery: WpDelivery = {
      ...link, ref: plan?.ref ?? '', planPath: plan?.path ?? '', objective: parseObjective(plan?.text ?? ''),
      phases: phases.map(phase => ({ ...phase, outcome: outcomes[phase.number] ?? '' })),
      summary: { done, total, current: current ? `Phase ${current.number}: ${current.title}` : '', failed },
      commits, unlinkedNotes: ofWp.filter(note => !commits.some(commit => isNoteOf(note, commit))), forge: null,
    }
    return { ...wp, delivery }
  })
  workPackages.sort((a, b) => a.id.localeCompare(b.id))
  errors.push(...(files.gitErrors ?? []))

  const iterations = readIterations(files.iterations, workPackages, errors)
  const inStage = workPackages.filter(wp => wp.stage === stage.current && wp.status !== 'cancelled')
  const effort = getStageEffort(stage.current, workPackages)
  const tolerances = getTolerances(data.tolerances, effort)
  const reporting = isDoc(data.reporting) ? data.reporting : {}
  const every = num(reporting.highlight_every_days)
  const since = text(reporting.last_highlight) || stage.start
  const due = every && since ? addDays(since, every) : ''

  const roles = getRoles(data.roles)
  const log = readDailyLog(files.dailyLog, today, errors)
  const { team, strayActions } = withActions(readTeam(roles, data.team, errors), log.dailyLog)
  const readiness = readReadiness(data.readiness, errors)

  return {
    path: files.path,
    pmRef: files.pmRef ?? '',
    hosted: getHosted(data.hosted),
    name: text(data.name) || basename(files.path),
    code: text(data.code),
    profile: text(data.profile) || 'light',
    status: text(data.status),
    stage,
    roles,
    team,
    strayActions,
    repos: readRepos(data.repos, errors),
    milestones: [],
    forgeIssues: [],
    forgePulls: [],
    flow: null,
    readiness,
    notReady: 0,
    tolerances,
    light: getWorstLight(tolerances.map(one => one.light)),
    progress: { done: inStage.filter(isDone).length, total: inStage.length },
    effort,
    time: getTime(timeEntries),
    highRisks: risks.filter(risk => risk.status === 'open' && risk.score >= HIGH_RISK && !isRiskCovered(risk)).length,
    openIssues: issues.filter(issue => issue.status === 'open').length,
    nextReport: { due, isOverdue: Boolean(due) && due < today },
    documents,
    workPackages,
    risks,
    issues,
    approvals,
    iterations,
    iteration: getCurrentIteration(iterations, workPackages, today),
    ...readLessons(files.lessons, errors),
    ...log,
    roadmap: getRoadmap(workPackages),
    objectives: getObjectives(files.products.find(file => file.path === `${files.path}/.pm/brief.md`)?.text, workPackages, errors),
    openBlockers: notes.filter(note => note.kind === 'blocker' && note.status === 'open').length,
    unthemedNotes: notes.filter(note => !workPackages.some(pkg => pkg.delivery && pkg.id === note.wp)),
    errors,
  }
}

/** The projects the registry names: their folder (`~` is the home folder) and the optional `pm_branch` to read .pm/ from. */
export function parseRegistryEntries(raw: string, home: string): { path: string; pmBranch: string }[] {
  const parsed = parseYaml(raw)
  if (!isDoc(parsed)) return []
  return docs(parsed.projects)
    .map(entry => ({ path: text(entry.path).replace(/^~(?=\/|$)/, home), pmBranch: text(entry.pm_branch) }))
    .filter(entry => entry.path)
}

/** The project folders the registry names; `~` is the home folder. */
export function parseRegistry(raw: string, home: string): string[] {
  return parseRegistryEntries(raw, home).map(entry => entry.path)
}

type TreeEntry = { name: string; kind: 'file' | 'dir' }
// Where .pm/ is read from: the working tree (null), or a git ref with the repo-relative paths `git ls-tree` gave under .pm/.
type PmSource = { root: string; ref: string; files: string[] } | null

/** The direct children of `folder` among the file paths of a git tree, folders once each. */
export function getTreeEntries(files: string[], folder: string): TreeEntry[] {
  const prefix = folder ? `${folder.replace(/\/+$/, '')}/` : ''
  const found = new Map<string, TreeEntry['kind']>()
  for (const file of files) {
    if (!file.startsWith(prefix)) continue
    const [name, ...rest] = file.slice(prefix.length).split('/')
    if (name && !found.has(name)) found.set(name, rest.length ? 'dir' : 'file')
  }
  return [...found].map(([name, kind]) => ({ name, kind }))
}

/**
 * Where a project's .pm/ is read from: the working tree when it has .pm/; otherwise the registry's `pm_branch`, else the
 * branch of `origin/HEAD`, when that ref holds .pm/. Read-only: the desk's actions write the working tree.
 */
async function getPmSource($: EngineInterface, path: string, pmBranch: string): Promise<PmSource> {
  if (await $.fs.exists(`${path}/.pm`)) return null
  let ref = pmBranch ? await resolveRef($, path, pmBranch) : ''
  if (!pmBranch) {
    const head = await git($, path, ['rev-parse', '--abbrev-ref', 'origin/HEAD'])
    if (head.ok && head.stdout.trim() && head.stdout.trim() !== 'origin/HEAD') ref = head.stdout.trim()
  }
  if (!ref) return null
  const tree = await git($, path, ['ls-tree', '-r', '--name-only', ref, '--', '.pm'])
  const files = tree.ok ? tree.stdout.split('\n').filter(Boolean) : []
  return files.length ? { root: path, ref, files } : null
}

function relative(source: NonNullable<PmSource>, path: string): string {
  return path.slice(source.root.length + 1)
}

async function sourceExists($: EngineInterface, source: PmSource, path: string): Promise<boolean> {
  if (!source) return await $.fs.exists(path)
  const rel = relative(source, path)
  return source.files.some(file => file === rel || file.startsWith(`${rel}/`))
}

async function sourceRead($: EngineInterface, source: PmSource, path: string): Promise<string> {
  if (!source) return await $.fs.read(path)
  return (await git($, source.root, ['show', `${source.ref}:${relative(source, path)}`])).stdout
}

async function sourceList($: EngineInterface, source: PmSource, folder: string): Promise<TreeEntry[]> {
  if (!source) return (await $.fs.list(folder)) as TreeEntry[]
  return getTreeEntries(source.files, relative(source, folder))
}

async function readIfExists($: EngineInterface, source: PmSource, path: string): Promise<string | undefined> {
  return (await sourceExists($, source, path)) ? await sourceRead($, source, path) : undefined
}

/** The Markdown files of a folder, absolute paths, sorted; none when it is missing. */
async function listMarkdown($: EngineInterface, source: PmSource, folder: string): Promise<{ path: string; text: string }[]> {
  if (!(await sourceExists($, source, folder))) return []
  const entries = (await sourceList($, source, folder)).filter(entry => entry.kind === 'file' && entry.name.endsWith('.md'))
  entries.sort((a, b) => a.name.localeCompare(b.name))
  const texts: { path: string; text: string }[] = []
  for (const entry of entries) texts.push({ path: `${folder}/${entry.name}`, text: await sourceRead($, source, `${folder}/${entry.name}`) })
  return texts
}

async function git($: EngineInterface, path: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  const { exitCode, stdout } = await $.process.run(['git', '-C', path, ...args], { timeoutMs: CALL_TIMEOUT_MS })
  return { ok: exitCode === 0, stdout }
}

/** The first of `branch`, `origin/<branch>` that resolves locally; '' when neither does. */
async function resolveRef($: EngineInterface, path: string, branch: string): Promise<string> {
  for (const candidate of [branch, `origin/${branch}`]) {
    if ((await git($, path, ['rev-parse', '--verify', '--quiet', candidate])).ok) return candidate
  }
  return ''
}

/** Reads, from git only, the phased plan and the commits over its base on the branch of each open linked work package. Never fetches. */
async function readWpPlans($: EngineInterface, path: string, files: ProjectFiles['workPackages']): Promise<Pick<ProjectFiles, 'wpPlans' | 'wpLogs' | 'gitErrors'>> {
  const wpPlans: NonNullable<ProjectFiles['wpPlans']> = []
  const wpLogs: NonNullable<ProjectFiles['wpLogs']> = []
  const gitErrors: string[] = []
  for (const file of files) {
    let wp: WpFront
    try {
      wp = readWpFront(file)
    } catch {
      continue // buildProject reports the parse error.
    }
    const link = wp.link
    if (!link?.branch || !isShown(wp)) continue
    const ref = await resolveRef($, path, link.branch)
    if (!ref) {
      // A completed work package's branch is often deleted after the merge: not an error.
      if (isOpen(wp)) gitErrors.push(`${wp.id}: branch ${link.branch} not found`)
      continue
    }
    const tree = await git($, path, ['ls-tree', '-r', '--name-only', ref, '--', '.phased'])
    const planPath = tree.ok ? findPlanPath(tree.stdout.split('\n').filter(Boolean), link.issue) : undefined
    const plan = planPath ? await git($, path, ['show', `${ref}:${planPath}`]) : undefined
    wpPlans.push(planPath && plan?.ok ? { wp: wp.id, ref, path: planPath, text: plan.stdout } : { wp: wp.id, ref, path: '', text: '' })

    let base = ''
    if (link.base) base = await resolveRef($, path, link.base)
    else {
      const head = await git($, path, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
      if (head.ok) base = head.stdout.trim()
    }
    if (!base) {
      gitErrors.push(`${wp.id}: base ${link.base || 'origin/HEAD'} not found`)
      continue
    }
    const log = await git($, path, ['log', '--date=short', `--format=${LOG_FORMAT}`, `${base}..${ref}`])
    if (log.ok) wpLogs.push({ wp: wp.id, text: log.stdout })
    else gitErrors.push(`${wp.id}: git log ${base}..${ref} failed`)
  }
  return { wpPlans, wpLogs, gitErrors }
}

// The files of a shared documents folder the desk lists; images and the rest stay out.
const SHARED_DOC = /\.(html?|md|pdf)$/i
const SHARED_DEPTH = 3
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', egrave: 'è', eacute: 'é', agrave: 'à', ograve: 'ò', ugrave: 'ù', igrave: 'ì', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»' }

/** The title a shared document shows: an HTML `<title>`, a Markdown `title:` or first `# ` heading, else the file name. */
export function getDocumentTitle(name: string, text: string): string {
  const html = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1]
  const markdown = /^title:\s*['"]?(.+?)['"]?\s*$/m.exec(text)?.[1] ?? /^# (.+)$/m.exec(text)?.[1]
  const found = (name.toLowerCase().endsWith('.md') ? markdown : html)?.trim()
  if (!found) return name.replace(/\.[^.]+$/, '')
  return found.replace(/&(#\d+|[a-z]+);/gi, (entity, code: string) =>
    code.startsWith('#') ? String.fromCodePoint(Number(code.slice(1))) : ENTITIES[code.toLowerCase()] ?? entity)
}

/** The documents of the project.yaml `documents:` folders, subfolders included, sorted by folder then name. */
async function readSharedDocs($: EngineInterface, path: string, project: string | undefined): Promise<Pick<ProjectFiles, 'sharedDocs' | 'docErrors'>> {
  let folders: Value | undefined
  try {
    const data = project ? parseYaml(project) : undefined
    folders = isDoc(data) ? data.documents : undefined
  } catch {
    return {} // buildProject reports the parse error.
  }
  if (folders === undefined) return {}
  if (!Array.isArray(folders)) return { docErrors: ['.pm/project.yaml: documents: must be a list of folders'] }
  const sharedDocs: NonNullable<ProjectFiles['sharedDocs']> = []
  const docErrors: string[] = []
  const walk = async (folder: string, depth: number): Promise<void> => {
    const entries = await $.fs.list(`${path}/${folder}`)
    entries.sort((a, b) => a.name.localeCompare(b.name))
    // The files of a folder come before its subfolders, so each folder's group is whole.
    for (const entry of entries.filter(one => one.kind === 'file' && SHARED_DOC.test(one.name))) {
      const text = entry.name.toLowerCase().endsWith('.pdf') ? '' : await $.fs.read(`${path}/${folder}/${entry.name}`)
      sharedDocs.push({ folder, path: `${path}/${folder}/${entry.name}`, title: getDocumentTitle(entry.name, text) })
    }
    if (depth < SHARED_DEPTH) for (const entry of entries.filter(one => one.kind === 'dir')) await walk(`${folder}/${entry.name}`, depth + 1)
  }
  for (const one of folders) {
    const folder = String(one).replace(/^\/+|\/+$/g, '')
    if (!(await $.fs.exists(`${path}/${folder}`))) docErrors.push(`documents: folder ${folder} not found`)
    else await walk(folder, 1)
  }
  return { sharedDocs, docErrors }
}

/** Whether the text of a project.yaml carries the `hosted:` marker; an unreadable file is not hosted. */
function isHostedText(raw: string): boolean {
  try {
    const parsed = parseYaml(raw)
    return isDoc(parsed) && getHosted(parsed.hosted) !== null
  } catch {
    return false
  }
}

/** Reads the .pm/ folder of the project at `path`, from a git ref when the working tree has none (getPmSource). */
export async function readProjectFiles($: EngineInterface, path: string, pmBranch = ''): Promise<ProjectFiles> {
  const pm = `${path}/.pm`
  const source = await getPmSource($, path, pmBranch)
  const project = await readIfExists($, source, `${pm}/project.yaml`)
  // A project hosted on the web desk keeps only project.yaml here: nothing else of .pm/ is read.
  if (project !== undefined && isHostedText(project)) return { path, ...(source ? { pmRef: source.ref } : {}), project, products: [], workPackages: [] }
  const products = await listMarkdown($, source, pm)
  if (await sourceExists($, source, `${pm}/stages`)) {
    const stages = (await sourceList($, source, `${pm}/stages`)).filter(entry => entry.kind === 'dir')
    stages.sort((a, b) => Number(a.name) - Number(b.name) || a.name.localeCompare(b.name))
    for (const stage of stages) products.push(...(await listMarkdown($, source, `${pm}/stages/${stage.name}`)))
  }
  products.push(...(await listMarkdown($, source, `${pm}/reports`)))
  products.push(...(await listMarkdown($, source, `${pm}/digests`)))
  products.push(...(await listMarkdown($, source, `${pm}/reviews`)))
  products.push(...(await listMarkdown($, source, `${pm}/presentations`)))
  const workPackages = await listMarkdown($, source, `${pm}/work-packages`)

  return {
    path,
    ...(source ? { pmRef: source.ref } : {}),
    project,
    ...(await readSharedDocs($, path, project)),
    ...(await readWpPlans($, path, workPackages)),
    products,
    workPackages,
    risks: await readIfExists($, source, `${pm}/registers/risks.yaml`),
    issues: await readIfExists($, source, `${pm}/registers/issues.yaml`),
    commitNotes: await readIfExists($, source, `${pm}/registers/commit-notes.yaml`),
    iterations: await readIfExists($, source, `${pm}/registers/iterations.yaml`),
    lessons: await readIfExists($, source, `${pm}/registers/lessons.yaml`),
    dailyLog: await readIfExists($, source, `${pm}/registers/daily-log.yaml`),
    timesheets: await readTimesheetFiles($, source, `${pm}/timesheets`),
  }
}

/** Every `<login>/<yyyy-mm>.yaml` under the timesheets folder, by login then month; none when it is missing. */
async function readTimesheetFiles($: EngineInterface, source: PmSource, folder: string): Promise<NonNullable<ProjectFiles['timesheets']>> {
  if (!(await sourceExists($, source, folder))) return []
  const people = (await sourceList($, source, folder)).filter(entry => entry.kind === 'dir').map(entry => entry.name).sort()
  const files: NonNullable<ProjectFiles['timesheets']> = []
  for (const login of people) {
    const months = (await sourceList($, source, `${folder}/${login}`)).filter(entry => entry.kind === 'file' && entry.name.endsWith('.yaml'))
    months.sort((a, b) => a.name.localeCompare(b.name))
    for (const month of months) files.push({ login, path: `${folder}/${login}/${month.name}`, text: await sourceRead($, source, `${folder}/${login}/${month.name}`) })
  }
  return files
}

type PullList = Parameters<typeof toPulls>[0]
// The Forgejo pull list of one project read, with the reason it stopped short, if it did.
type SharedPulls = { list: PullList; failure?: string }

/**
 * Reads, GET only, the issue or milestone of a work package, each item of its `items:` in its own repo of `targets`, and the pull
 * requests of its branch; failures go to `errors`. The issue, milestone and branch are read on `target`.
 */
async function readWpForge(
  $: EngineInterface, target: RepoTarget, id: string, link: WpDelivery, errors: string[], shared: { pulls?: Promise<SharedPulls> }, targets: RepoTarget[] = [target],
): Promise<WpForge> {
  const page = target.forge === 'github' ? 'per_page=100' : `limit=${FORGEJO_PAGE}`
  const get = async <T>(what: string, path: string): Promise<T | undefined> => {
    try {
      return (await getForgeJson($, target, `repos/${target.repo}/${path}`)) as T
    } catch (error) {
      errors.push(`${id}: ${target.forge} ${what}: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }
  const forge: WpForge = { pulls: [], isReadyToClose: false }
  if (link.issue !== null) {
    const issue = await get<{ number: number; title: string; state: string }>('issue', `issues/${link.issue}`)
    if (issue) forge.issue = { number: issue.number, title: issue.title, state: issue.state }
  }
  if (link.milestone) {
    const list = await get<Parameters<typeof toMilestone>[0]>('milestones', `milestones?state=all&${page}`)
    if (list) forge.milestone = toMilestone(list, link.milestone)
    const found = list?.find(one => one.title === link.milestone)
    const ref = target.forge === 'github' ? found?.number : found?.id
    if (ref !== undefined) {
      // Every issue and pull request of the milestone, any state: the issues list carries both on either forge.
      const query = target.forge === 'github' ? `issues?milestone=${ref}&state=all&per_page=100` : `issues?state=all&milestones=${ref}&limit=${FORGEJO_PAGE}`
      const size = target.forge === 'github' ? 100 : FORGEJO_PAGE
      const items: RestMilestoneItem[] = []
      for (let n = 1; n <= MILESTONE_PAGES; n++) {
        const batch = await get<RestMilestoneItem[]>('milestone items', `${query}&page=${n}`)
        if (!batch) break
        items.push(...batch)
        if (batch.length < size) break
      }
      forge.milestoneItems = tagged(target, toMilestoneItems(items))
    }
  }
  if (link.items?.length) {
    const read = await Promise.all(link.items.map(async ref => {
      const { repo, number } = parseItemRef(ref)
      const owner = targets.find(one => one.name === repo)
      if (!owner) {
        errors.push(`${id}: items: ${ref}: ${repo ? `${repo} is not a repo of repos:` : 'name its repo, as repo#12'}`)
        return []
      }
      try {
        return tagged(owner, toMilestoneItems([(await getForgeJson($, owner, `repos/${owner.repo}/issues/${number}`)) as RestMilestoneItem]))
      } catch (error) {
        errors.push(`${id}: ${ref}: ${owner.forge} item: ${reason(error)}`)
        return []
      }
    }))
    const known = new Set((forge.milestoneItems ?? []).map(item => getItemRef(item)))
    forge.milestoneItems = sortItems([...(forge.milestoneItems ?? []), ...read.flat().filter(item => !known.has(getItemRef(item)))])
  }
  if (link.branch && target.forge === 'github') {
    const owner = target.repo.split('/')[0]
    const list = await get<Parameters<typeof toPulls>[0]>('pulls', `pulls?state=all&head=${owner}:${encodeURIComponent(link.branch)}&${page}`)
    if (list) forge.pulls = toPulls(list, link.branch)
  } else if (link.branch) {
    // Forgejo has no head filter: the repo's pull list is paged once per read of the project and shared by its work packages.
    shared.pulls ??= (async () => {
      const list: PullList = []
      try {
        for (let n = 1; n <= FORGEJO_PULL_PAGES; n++) {
          const batch = (await getForgeJson($, target, `repos/${target.repo}/pulls?state=all&sort=recentupdate&limit=${FORGEJO_PAGE}&page=${n}`)) as PullList
          list.push(...batch)
          if (batch.length < FORGEJO_PAGE) break
        }
        return { list }
      } catch (error) {
        return { list, failure: error instanceof Error ? error.message : String(error) }
      }
    })()
    const { list, failure } = await shared.pulls
    // Every work package reading the shared list reports its failure, not only the first.
    if (failure) errors.push(`${id}: forgejo pulls: ${failure}`)
    forge.pulls = toPulls(list, link.branch)
  }
  forge.isReadyToClose = isReadyToClose(forge.pulls)
  return forge
}

// The last forge read per project work package link, so the 60 s refresh does not hit the forge every time.
const forgeCache = new Map<string, { at: number; forge: WpForge; errors: string[] }>()

/** The linked work packages of the current stage, open or completed but not archived: the ones the forge is read for. */
export const getWorkThemes = (project: Project): WorkPackage[] =>
  project.workPackages.filter(pkg => pkg.delivery && pkg.stage !== null && pkg.stage === project.stage.current && isShown(pkg))

// The forges of a project, asked of git at most once per project read, and only when called: the repos of project.yaml `repos:`
// when it lists any, else its origin (`label` and `name` ''); [] when the origin is not a forge.
type Targets = () => Promise<RepoTarget[]>

function getTargets($: EngineInterface, project: Project, path: string): Targets {
  let targets: Promise<RepoTarget[]> | undefined
  const repos = project.repos ?? []
  return () => (targets ??= repos.length
    ? Promise.resolve(repos.map(toRepoTarget))
    : git($, path, ['remote', 'get-url', 'origin']).then(origin => {
        const target = origin.ok ? detectForge(origin.stdout.trim()) : undefined
        return target ? [{ ...target, label: '', name: '' }] : []
      }))
}

// An error line of a read: on a cross-repo project, prefixed with the repo it is about.
const scoped = (target: RepoTarget, line: string): string => (target.name ? `${target.name}: ${line}` : line)
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error))
// The items of a read, each carrying the repo it came from on a cross-repo project.
const tagged = <T extends { repo?: string }>(target: RepoTarget, list: T[]): T[] => (target.name ? list.map(item => ({ ...item, repo: target.name })) : list)
// The issues of the project's label as the forge filters them; '' on a project that reads its origin.
const labelQuery = (target: RepoTarget): string => (target.label ? `&labels=${encodeURIComponent(target.label)}` : '')
/** The pulls of the project in a repo of `repos:`: those carrying its label, and those closing one of its issues; all on its origin. */
function getProjectPulls(target: RepoTarget, pulls: RestPull[], issues: RestIssue[]): RestPull[] {
  if (!target.label) return pulls
  const own = new Set(issues.filter(isPlainIssue).map(issue => issue.number))
  return pulls.filter(pull => hasLabel(pull, target.label) || getClosedRefs(pull.body).some(number => own.has(number)))
}

/** The project with the forge state of its open linked work packages of the current stage attached; with none, nothing is read. */
async function addForgeState($: EngineInterface, project: Project, isForced: boolean, targets: Targets): Promise<Project> {
  const themes = getWorkThemes(project)
  if (themes.length === 0) return project
  // A work package of a cross-repo project is read on the first repo of `repos:`.
  const [target] = await targets()
  if (!target) return project
  const now = await $.clock.now()
  const allErrors: string[] = []
  const forges = new Map<string, WpForge>()
  const shared: { pulls?: Promise<SharedPulls> } = {}
  for (const { id, delivery } of themes) {
    const key = [project.path, id, delivery.issue, delivery.milestone, delivery.branch, (delivery.items ?? []).join(' '), target.host, target.repo].join('|')
    const cached = forgeCache.get(key)
    let { forge, errors } = cached && !isForced && now - cached.at < FORGE_TTL_MS ? cached : { forge: undefined, errors: [] as string[] }
    if (!forge) {
      forge = await readWpForge($, target, id, delivery!, errors, shared, await targets())
      forgeCache.set(key, { at: now, forge, errors })
    }
    forges.set(id, forge)
    allErrors.push(...errors)
  }
  const workPackages = project.workPackages.map(pkg => (pkg.delivery && forges.has(pkg.id) ? { ...pkg, delivery: { ...pkg.delivery, forge: forges.get(pkg.id)! } } : pkg))
  return { ...project, workPackages, errors: [...project.errors, ...allErrors] }
}

/** Reads, GET only, every page of an open list of the repo, up to TEAM_PAGES; failures go to `errors` and leave the list empty. */
async function readOpenList<T>($: EngineInterface, target: RepoTarget, what: 'issues' | 'pulls', errors: string[]): Promise<T[]> {
  const size = target.forge === 'github' ? GITHUB_PAGE : FORGEJO_PAGE
  const query = (target.forge === 'github' ? `per_page=${size}` : `${what === 'issues' ? 'type=issues&' : ''}limit=${size}`) + (what === 'issues' ? labelQuery(target) : '')
  const list: T[] = []
  try {
    for (let n = 1; n <= TEAM_PAGES; n++) {
      const batch = (await getForgeJson($, target, `repos/${target.repo}/${what}?state=open&${query}&page=${n}`)) as T[]
      list.push(...batch)
      if (batch.length < size) break
    }
    return list
  } catch (error) {
    errors.push(scoped(target, `team: ${target.forge} ${what}: ${reason(error)}`))
    return []
  }
}

// The last read of each repo of each project: open issues, pull requests and milestones, shared by the team and the milestones.
const repoCache = new Map<string, RepoRead>()
type RepoRead = { at: number; issues: RestIssue[]; pulls: RestPull[]; milestones: RestMilestone[]; errors: string[] }

/** Reads, GET only, the open milestones of the repo, one page; a failure goes to `errors` and leaves the list empty. */
async function readMilestones($: EngineInterface, target: RepoTarget, errors: string[]): Promise<RestMilestone[]> {
  const query = target.forge === 'github' ? `per_page=${GITHUB_PAGE}` : `limit=${FORGEJO_PAGE}`
  try {
    return (await getForgeJson($, target, `repos/${target.repo}/milestones?state=open&${query}`)) as RestMilestone[]
  } catch (error) {
    errors.push(scoped(target, `milestones: ${target.forge} milestones: ${reason(error)}`))
    return []
  }
}

// Per `<repo>#<issue>`, a commit referencing it was seen: kept for the module's life, a commit does not go away.
const startedIssues = new Set<string>()

/**
 * The open issues, each assigned one with no pull request closing it marked `has_commits` once its timeline shows a commit
 * referencing it. A timeline is read until it shows one, at most TIMELINES_PER_READ per read; a failure goes to `errors`.
 */
async function markStarted($: EngineInterface, target: RepoTarget, issues: RestIssue[], pulls: RestPull[], errors: string[]): Promise<RestIssue[]> {
  const closed = new Set(pulls.flatMap(pull => getClosedRefs(pull.body)))
  const key = (issue: RestIssue) => `${target.repo}#${issue.number}`
  const unknown = issues
    .filter(issue => isPlainIssue(issue) && logins(issue.assignees).length > 0 && !closed.has(issue.number) && !startedIssues.has(key(issue)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, TIMELINES_PER_READ)
  let failed = ''
  for (let n = 0; n < unknown.length; n += REVIEW_BATCH) {
    await Promise.all(unknown.slice(n, n + REVIEW_BATCH).map(async issue => {
      const page = target.forge === 'github' ? `per_page=${GITHUB_PAGE}` : 'limit=100'
      try {
        const events = await getForgeJson($, target, `repos/${target.repo}/issues/${issue.number}/timeline?${page}`)
        if (hasCommitRef(events as TimelineEvent[] | null)) startedIssues.add(key(issue))
      } catch (error) {
        failed ||= reason(error)
      }
    }))
  }
  if (failed) errors.push(scoped(target, `team: ${target.forge} timeline: ${failed}`))
  return issues.map(issue => (startedIssues.has(key(issue)) ? { ...issue, has_commits: true } : issue))
}

/**
 * One repo's open issues, pull requests and milestones, read again past FORGE_TTL_MS or when forced. On a repo of `repos:` only
 * the project's items are kept (getProjectPulls), and only the milestones holding one or named by a work package.
 */
async function readRepo($: EngineInterface, project: Project, target: RepoTarget, isForced: boolean, now: number): Promise<RepoRead> {
  const key = [project.path, target.host, target.repo, target.label].join('|')
  const cached = repoCache.get(key)
  if (cached && !isForced && now - cached.at < FORGE_TTL_MS) return cached
  const errors: string[] = []
  const [listed, allPulls, allMilestones] = await Promise.all([
    readOpenList<RestIssue>($, target, 'issues', errors),
    readOpenList<RestPull>($, target, 'pulls', errors),
    readMilestones($, target, errors),
  ])
  const pulls = getProjectPulls(target, allPulls, listed)
  const issues = await markStarted($, target, listed, pulls, errors)
  const held = new Set([...issues, ...pulls].map(item => item.milestone?.title ?? '').filter(Boolean))
  const named = new Set(project.workPackages.map(wp => wp.delivery?.milestone ?? '').filter(Boolean))
  const milestones = target.label ? allMilestones.filter(one => held.has(one.title) || named.has(one.title)) : allMilestones
  const read = { at: now, issues: tagged(target, issues), pulls: tagged(target, pulls), milestones, errors }
  repoCache.set(key, read)
  return read
}

/** The project with its team items, milestones, open issues and open pull requests, from one read of each of its repos; a project whose origin is not a forge reads nothing. */
async function addRepoState($: EngineInterface, project: Project, isForced: boolean, targets: Targets): Promise<Project> {
  const list = await targets()
  if (!list.length) return project
  const now = await $.clock.now()
  const reads = await Promise.all(list.map(target => readRepo($, project, target, isForced, now)))
  const issues = reads.flatMap(read => read.issues)
  const pulls = reads.flatMap(read => read.pulls)
  const milestones = mergeMilestones(reads.flatMap(read => read.milestones))
  const team = project.team.map(member => (member.login ? withItems(member, toTeamItems(member.login, issues, pulls, now)) : member))
  const forgeIssues = toForgeIssues(issues, project.readiness, pulls)
  return {
    ...project,
    team,
    milestones: toMilestoneProgress(milestones, issues, pulls, now),
    forgeIssues,
    forgePulls: toForgePulls(pulls),
    notReady: forgeIssues.filter(issue => issue.missing.length > 0).length,
    errors: [...project.errors, ...reads.flatMap(read => read.errors)],
  }
}

// The last read of each repo's closed issues and pull requests; first reviews per `<repo>#<pull>`, kept for the module's life.
const flowCache = new Map<string, { at: number; issues: RestIssue[]; pulls: RestPull[]; errors: string[] }>()
const firstReviewCache = new Map<string, string | null>()

/** Reads, GET only, the closed issues and pulls of the last 90 days and the first reviews of the merged pulls not yet known. */
async function readFlow($: EngineInterface, target: RepoTarget, now: number): Promise<{ issues: RestIssue[]; pulls: RestPull[]; errors: string[] }> {
  const errors: string[] = []
  const fail = (what: string, error: unknown) => {
    const line = scoped(target, `flow: ${target.forge} ${what}: ${reason(error)}`)
    if (!errors.includes(line)) errors.push(line)
  }
  const from = now - FLOW_WINDOWS[FLOW_WINDOWS.length - 1] * DAY_MS
  const size = target.forge === 'github' ? GITHUB_PAGE : FORGEJO_PAGE
  const since = new Date(from).toISOString()
  const query = target.forge === 'github'
    ? { issues: `issues?state=closed&since=${since}&per_page=${size}${labelQuery(target)}`, pulls: `pulls?state=closed&sort=updated&direction=desc&per_page=${size}` }
    : { issues: `issues?state=closed&type=issues&since=${since}&limit=${size}${labelQuery(target)}`, pulls: `pulls?state=closed&sort=recentupdate&limit=${size}` }
  const readPages = async <T extends { updated_at: string }>(what: 'issues' | 'pulls'): Promise<T[]> => {
    const list: T[] = []
    try {
      for (let n = 1; n <= FLOW_PAGES; n++) {
        const batch = (await getForgeJson($, target, `repos/${target.repo}/${query[what]}&page=${n}`)) as T[]
        list.push(...batch)
        if (batch.length < size) break
        if (what === 'pulls' && Date.parse(batch[batch.length - 1].updated_at) < from) break
      }
    } catch (error) {
      fail(what, error)
    }
    return list
  }
  const [issues, allPulls] = await Promise.all([readPages<RestIssue>('issues'), readPages<RestPull>('pulls')])
  const pulls = getProjectPulls(target, allPulls, issues)
  const unknown = pulls
    .filter(pull => pull.merged_at && Date.parse(pull.merged_at) > from && !firstReviewCache.has(`${target.repo}#${pull.number}`))
    .sort((a, b) => b.merged_at!.localeCompare(a.merged_at!))
    .slice(0, REVIEWS_PER_READ)
  for (let n = 0; n < unknown.length; n += REVIEW_BATCH) {
    await Promise.all(unknown.slice(n, n + REVIEW_BATCH).map(async pull => {
      try {
        const reviews = await getForgeJson($, target, `repos/${target.repo}/pulls/${pull.number}/reviews${target.forge === 'github' ? `?per_page=${GITHUB_PAGE}` : ''}`)
        firstReviewCache.set(`${target.repo}#${pull.number}`, getFirstReviewAt(reviews as Parameters<typeof getFirstReviewAt>[0], pull.user?.login ?? ''))
      } catch (error) {
        fail('reviews', error)
      }
    }))
  }
  return { issues: tagged(target, issues), pulls: tagged(target, pulls), errors }
}

/** The project with the flow of its last 90 days over its repos; a project whose origin is not a forge reads nothing and keeps flow null. */
async function addFlow($: EngineInterface, project: Project, isForced: boolean, targets: Targets): Promise<Project> {
  const list = await targets()
  if (!list.length) return project
  const now = await $.clock.now()
  const reads = await Promise.all(list.map(async target => {
    const key = [project.path, target.host, target.repo, target.label].join('|')
    let read = flowCache.get(key)
    if (!read || isForced || now - read.at >= FLOW_TTL_MS) {
      read = { at: now, ...(await readFlow($, target, now)) }
      flowCache.set(key, read)
    }
    // Numbers repeat across the repos of a cross-repo project: there a first review is keyed by the pull's url.
    const firstReviews: Record<string, string> = {}
    for (const pull of read.pulls) {
      const at = firstReviewCache.get(`${target.repo}#${pull.number}`)
      if (at) firstReviews[target.name ? pull.html_url : pull.number] = at
    }
    return { ...read, firstReviews }
  }))
  const firstReviews = Object.assign({}, ...reads.map(read => read.firstReviews))
  const flow = toFlow(reads.flatMap(read => read.issues), reads.flatMap(read => read.pulls), firstReviews, now)
  return { ...project, flow, errors: [...project.errors, ...reads.flatMap(read => read.errors)] }
}

/**
 * What a read takes past the forge caches: `true` everything (the Refresh button), `{ paths }` the forge state and the open
 * items of those projects only, never the flow (after a desk write to their forge), `false` nothing.
 */
export type Forced = boolean | { paths: string[] }

/** Every registered project, read afresh; registry problems come back as errors. */
export async function loadProjects($: EngineInterface, forced: Forced = false): Promise<{ projects: Project[]; errors: string[] }> {
  const home = (await $.env.get('HOME')) ?? ''
  const registry = `${home}/${REGISTRY_PATH}`
  if (!(await $.fs.exists(registry))) return { projects: [], errors: [] }
  let entries: { path: string; pmBranch: string }[]
  try {
    entries = parseRegistryEntries(await $.fs.read(registry), home)
  } catch (error) {
    return { projects: [], errors: [`~/${REGISTRY_PATH}: ${String(error)}`] }
  }
  const today = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const projects = await Promise.all(
    entries.map(async ({ path, pmBranch }) => {
      try {
        const built = buildProject(await readProjectFiles($, path, pmBranch), today)
        if (built.hosted) return built
        const targets = getTargets($, built, path)
        const isForced = forced === true || (typeof forced === 'object' && forced.paths.includes(path))
        const project = await addForgeState($, built, isForced, targets)
        // The open and the closed items are read side by side; the flow's own errors follow the repo's.
        const [repo, flowed] = await Promise.all([addRepoState($, project, isForced, targets), addFlow($, project, forced === true, targets)])
        return { ...repo, flow: flowed.flow, errors: [...repo.errors, ...flowed.errors.slice(project.errors.length)] }
      } catch (error) {
        const empty = buildProject({ path, products: [], workPackages: [] }, today)
        return { ...empty, errors: [`cannot read ${path}: ${String(error)}`] }
      }
    }),
  )
  return { projects, errors: [] }
}
