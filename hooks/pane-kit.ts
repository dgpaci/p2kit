// The pane's drawing kit: pure helpers, no JSX. The Desktop pane draws bars as `Svg`;
// every other surface draws the same structure as text lines (`getTextBar`).
import type { BoardLane, LaneCard, LaneColumn } from './lanes'
import { HIGH_RISK, isRiskCovered } from './risks'
import type { MilestoneItem, PhaseState, Project, Risk, TeamMember, WpForge } from '../types'

// Svg is drawn as an image, outside the app's theme: mid tones that read on a light and a dark pane.
export const SVG_COLOR = { track: '#8a877f', done: '#3f9a5c', progress: '#3a93b8', failed: '#d9534a', blocked: '#c9922a' } as const
const TRACK_OPACITY = 0.35
const PHASE_FILL: Record<PhaseState, string> = {
  done: SVG_COLOR.done,
  'in-progress': SVG_COLOR.progress,
  failed: SVG_COLOR.failed,
  blocked: SVG_COLOR.blocked,
  todo: SVG_COLOR.track,
}
// The width and height of a progress bar, in CSS pixels.
export const BAR_WIDTH = 120
export const BAR_HEIGHT = 6
// One phase square of a segment bar, and the gap between two.
const SEGMENT = 9
const SEGMENT_GAP = 2

export type SvgImage = { source: string; alt: string; width: number; height: number }
// One signal of a project card: something that needs action, red or amber.
export type Signal = { text: string; color: 'red' | 'yellow' }

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

/** `3 open · 12 completed`: the work packages of a continuous stage, which has no end. */
export const getContinuousText = (done: number, total: number): string => `${total - done} open · ${done} completed`

/** `WIP <person> <wip>/<limit>`: a person over the work-in-progress limit. */
export const getWipText = (member: TeamMember): string => `WIP ${member.person} ${member.wip}/${member.wipLimit}`

/** `▓▓░░░░░░░░ 2/10`: ten cells filled in proportion; an empty total is all track. */
export function getTextBar(done: number, total: number): string {
  const width = 10
  const filled = total ? Math.round((width * done) / total) : 0
  return `${'▓'.repeat(filled)}${'░'.repeat(width - filled)} ${done}/${total}`
}

// How a bar may differ from the stage bar of the list: its size, its fill colour, its alt.
export type BarOptions = { width?: number; height?: number; color?: string; alt?: string }

/** A rounded progress bar of `done` over `total`; an empty total draws the track alone. */
export function getProgressSvg(done: number, total: number, noun = 'work packages', options: BarOptions = {}): SvgImage {
  const { width = BAR_WIDTH, height = BAR_HEIGHT, color = SVG_COLOR.done } = options
  const ratio = total ? Math.min(1, Math.max(0, done / total)) : 0
  const filled = Math.round(width * ratio)
  const radius = height / 2
  const fill = filled > 0
    ? `<rect width="${filled}" height="${height}" rx="${radius}" fill="${color}"/>`
    : ''
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
      + `<rect width="${width}" height="${height}" rx="${radius}" fill="${SVG_COLOR.track}" fill-opacity="${TRACK_OPACITY}"/>${fill}</svg>`,
    alt: options.alt ?? (total ? `${done} of ${total} ${noun} completed` : `no ${noun}`),
    width,
    height,
  }
}

/** One square per phase, coloured by its state; no phases draws nothing (width 0). */
export function getSegmentSvg(states: PhaseState[]): SvgImage {
  const width = states.length ? states.length * (SEGMENT + SEGMENT_GAP) - SEGMENT_GAP : 0
  const squares = states.map((state, index) => {
    const opacity = state === 'todo' ? ` fill-opacity="${TRACK_OPACITY}"` : ''
    return `<rect x="${index * (SEGMENT + SEGMENT_GAP)}" width="${SEGMENT}" height="${SEGMENT}" rx="2" fill="${PHASE_FILL[state]}"${opacity}/>`
  }).join('')
  const done = states.filter(state => state === 'done').length
  const counts = (['in-progress', 'failed', 'blocked'] as const)
    .map(state => [state, states.filter(one => one === state).length] as const)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${count} ${state}`)
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${SEGMENT}" viewBox="0 0 ${width} ${SEGMENT}">${squares}</svg>`,
    alt: states.length ? [`${done} of ${states.length} phases done`, ...counts].join(', ') : 'no phases',
    width,
    height: SEGMENT,
  }
}

/** Whether the project's effort tolerance is red. */
export const isEffortRed = ({ tolerances }: Project): boolean => tolerances.some(t => t.area === 'effort' && t.light === 'red')

/** `· obj 3/7 · it. 5 → 2026-12-12 · effort 41/48h · time 52h`: the dimmed facts after the stage bar; '' with none. A fact that needs action is a signal instead. */
export function getCardFacts(project: Project): string {
  const live = (project.objectives ?? []).filter(one => !one.isDropped)
  const { iteration, effort, time } = project
  const facts = [
    live.length ? `obj ${live.filter(one => one.isMet).length}/${live.length}` : '',
    iteration && !iteration.isOverdue ? `it. ${iteration.number} → ${iteration.end || '—'}` : '',
    effort && !isEffortRed(project) ? `effort ${effort.actual}/${effort.estimate}h` : '',
    time ? `time ${time.hours}h` : '',
  ].filter(Boolean)
  return facts.length ? `· ${facts.join(' · ')}` : ''
}

/** What on a project needs action, red first then amber; [] when nothing does. */
export function getSignals(project: Project): Signal[] {
  const { iteration, effort } = project
  const red: string[] = [
    project.openBlockers > 0 ? plural(project.openBlockers, 'blocker') : '',
    project.nextReport?.isOverdue ? 'report overdue' : '',
    project.highRisks > 0 ? plural(project.highRisks, 'high risk') : '',
    ...(project.team ?? []).filter(member => member.isOverLimit).map(getWipText),
    iteration?.isOverdue ? `iteration ${iteration.number} overdue` : '',
    effort && isEffortRed(project) ? `effort ${effort.actual}/${effort.estimate}h ${effort.deviation > 0 ? '+' : ''}${effort.deviation}h` : '',
    project.errors.length > 0 ? `⚠ ${project.errors[0]}` : '',
  ]
  const amber = [project.notReady > 0 ? `${project.notReady} not ready` : '']
  return [
    ...red.filter(Boolean).map(text => ({ text, color: 'red' as const })),
    ...amber.filter(Boolean).map(text => ({ text, color: 'yellow' as const })),
  ]
}

/** `updated just now`, `updated 4 min ago`, `updated 2 h ago`; '' before the first read. */
export function getUpdatedText(refreshedAt: number, now: number): string {
  if (!refreshedAt) return ''
  const minutes = Math.max(0, Math.floor((now - refreshedAt) / 60000))
  if (minutes < 1) return 'updated just now'
  return minutes < 60 ? `updated ${minutes} min ago` : `updated ${Math.floor(minutes / 60)} h ago`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `16 Dec` from `2026-12-16`; anything else as given, '' as `—`. */
export function getShortDate(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return date || '—'
  return `${Number(match[2])} ${MONTHS[Number(match[1]) - 1] ?? match[1]}`
}

const toDay = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86400000

/** `{ day: 3, total: 30 }`: the stage's day today, counted from 1 and capped at its length; null for a continuous stage, missing dates or a stage not started yet. */
export function getStageDays({ stage }: Project, today: string): { day: number; total: number } | null {
  if (stage.isContinuous || !stage.start || !stage.plannedEnd) return null
  const total = toDay(stage.plannedEnd) - toDay(stage.start) + 1
  if (!(total > 0)) return null
  const day = toDay(today) - toDay(stage.start) + 1
  return day < 1 ? null : { day: Math.min(total, day), total }
}

// One tile of the project view: label, value, an optional bar and caption; red when it needs action.
export type Tile = { id: string; label: string; value: string; bar: { done: number; total: number; noun: string } | null; caption: string; isRed: boolean }

/** The four tiles of the project view: work packages, objectives, effort, report; a missing figure reads `—`. */
export function getTiles(project: Project): Tile[] {
  const { progress: { done, total }, stage, effort, nextReport } = project
  const live = (project.objectives ?? []).filter(one => !one.isDropped)
  const met = live.filter(one => one.isMet).length
  const report = nextReport ?? { due: '', isOverdue: false }
  return [
    stage.isContinuous
      ? { id: 'wps', label: 'WORK PKGS', value: `${total - done} open`, bar: null, caption: `${done} completed`, isRed: false }
      : { id: 'wps', label: 'WORK PKGS', value: total ? `${done}/${total}` : '—', bar: total ? { done, total, noun: 'work packages' } : null, caption: '', isRed: false },
    { id: 'objectives', label: 'OBJECTIVES', value: live.length ? `${met}/${live.length}` : '—', bar: live.length ? { done: met, total: live.length, noun: 'objectives' } : null, caption: '', isRed: false },
    effort
      ? { id: 'effort', label: 'EFFORT', value: `${effort.actual}/${effort.estimate}h`, bar: { done: effort.actual, total: effort.estimate, noun: 'estimated hours' }, caption: '', isRed: isEffortRed(project) }
      : { id: 'effort', label: 'EFFORT', value: '—', bar: null, caption: '', isRed: false },
    { id: 'report', label: 'REPORT', value: getShortDate(report.due), bar: null, caption: report.isOverdue ? 'overdue' : report.due ? 'next highlight' : '', isRed: report.isOverdue },
  ]
}

// One forge item of a work theme: an issue or a pull request of its milestone, its linked issue or its branch.
export type ForgeItem = Pick<MilestoneItem, 'kind' | 'repo' | 'number' | 'title'> & { state: string }

/** The theme's forge items without duplicates, the open ones pull requests first, the closed and merged ones apart; null without a forge read. */
export function getForgeItems(forge: WpForge | null): { open: ForgeItem[]; closed: ForgeItem[] } | null {
  if (!forge) return null
  const all: ForgeItem[] = [
    ...(forge.milestoneItems ?? []),
    ...(forge.issue ? [{ kind: 'issue' as const, ...forge.issue }] : []),
    ...forge.pulls.map(({ number, title, state }) => ({ kind: 'pr' as const, number, title, state })),
  ]
  const seen = new Set<string>()
  const items = all.filter(item => {
    const key = `${item.kind}:${item.repo ?? ''}#${item.number}`
    return seen.has(key) ? false : (seen.add(key), true)
  })
  const open = items.filter(item => item.state === 'open')
  return {
    open: [...open.filter(item => item.kind === 'pr'), ...open.filter(item => item.kind === 'issue')],
    closed: items.filter(item => item.state !== 'open'),
  }
}

// The open columns of a Board lane, in order, with the label of their filter button; the dot of an item takes its column's colour.
export const BOARD_COLUMNS: [LaneColumn, string][] = [['todo', 'To do'], ['inprogress', 'In progress'], ['review', 'Review']]
export const COLUMN_COLOR: Record<LaneColumn, string> = { todo: 'gray', inprogress: 'cyan', review: 'magenta' }

/** The id a Board lane folds by: its work package, `unplanned` for the lane of no work package. */
export const getLaneId = (lane: BoardLane): string => lane.wp || 'unplanned'

/** The lane open on the Board: the one `folded` names (`lane:<id>`, `lane:` for none), else the first work-package lane with open items. */
export function getOpenLane(lanes: BoardLane[], folded: string): string {
  if (folded.startsWith('lane:')) return folded.slice('lane:'.length)
  return lanes.find(lane => lane.wp && lane.cards.length)?.wp ?? ''
}

/** The column an open lane shows: the chosen one, else its first column with items, else To do. */
export function getOpenColumn(cards: LaneCard[], chosen: string): LaneColumn {
  const known = BOARD_COLUMNS.find(([column]) => column === chosen)?.[0]
  return known ?? BOARD_COLUMNS.find(([column]) => cards.some(card => card.column === column))?.[0] ?? 'todo'
}

/** A folded lane's counts: `to do 3 · in progress 1 · review 1`, the empty columns left out; `no open item` with none. */
export function getColumnSummary(cards: LaneCard[]): string {
  const counts = BOARD_COLUMNS.flatMap(([column, label]) => {
    const count = cards.filter(card => card.column === column).length
    return count ? [`${label.toLowerCase()} ${count}`] : []
  })
  return counts.join(' · ') || 'no open item'
}

/** The colour of a risk's score badge: red for an open high risk not covered, amber from 3, green below; a closed risk is gray. */
export function getRiskColor(risk: Risk): 'red' | 'yellow' | 'green' | 'gray' {
  if (risk.status !== 'open') return 'gray'
  if (risk.score >= HIGH_RISK && !isRiskCovered(risk)) return 'red'
  return risk.score >= 3 ? 'yellow' : 'green'
}
