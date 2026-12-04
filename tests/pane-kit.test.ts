import { expect, test } from 'claude-code/testing'

import { getCardFacts, getColumnSummary, getForgeItems, getOpenColumn, getOpenLane, getRiskColor, getProgressSvg, getSegmentSvg, getShortDate, getSignals, getStageDays, getTextBar, getTiles, getUpdatedText, SVG_COLOR } from '../hooks/pane-kit'
import type { BoardLane, LaneCard } from '../hooks/lanes'
import type { Project, Risk } from '../types'

// The fields the card reads; the rest of a Project is not looked at.
const project = (fields: Record<string, unknown>): Project => ({
  objectives: [], iteration: null, effort: null, time: null, tolerances: [], team: [],
  openBlockers: 0, highRisks: 0, notReady: 0, errors: [], nextReport: { due: '', isOverdue: false },
  ...fields,
} as unknown as Project)

test('the progress bar fills in proportion and names the figure; an empty total draws the track alone', () => {
  const bar = getProgressSvg(6, 9)
  expect(bar.alt).toBe('6 of 9 work packages completed')
  expect(bar.source).toStartWith('<svg ')
  expect(bar.source).toContain(`width="80" height="6" rx="3" fill="${SVG_COLOR.done}"`)

  const empty = getProgressSvg(0, 0)
  expect(empty.alt).toBe('no work packages')
  expect(empty.source).not.toContain(SVG_COLOR.done)
  expect(empty.source).toContain(SVG_COLOR.track)
})

test('the segment bar draws one square per phase coloured by state; no phases draws nothing', () => {
  const bar = getSegmentSvg(['done', 'done', 'in-progress', 'failed', 'todo'])
  expect(bar.alt).toBe('2 of 5 phases done, 1 in-progress, 1 failed')
  expect(bar.source.match(/<rect /g)).toHaveLength(5)
  expect(bar.source).toContain(SVG_COLOR.progress)
  expect(bar.source).toContain(SVG_COLOR.failed)
  expect(bar.width).toBe(5 * 11 - 2)

  const none = getSegmentSvg([])
  expect(none.alt).toBe('no phases')
  expect(none.width).toBe(0)
  expect(none.source).not.toContain('<rect')
})

test('the text bar has ten cells and the figure; an empty total is all track', () => {
  expect(getTextBar(6, 9)).toBe('▓▓▓▓▓▓▓░░░ 6/9')
  expect(getTextBar(0, 0)).toBe('░░░░░░░░░░ 0/0')
})

test('the card facts are dimmed figures; an overdue iteration or a red effort moves to the signals', () => {
  const calm = project({
    objectives: [{ isMet: true, isDropped: false }, { isMet: false, isDropped: false }, { isMet: true, isDropped: true }],
    iteration: { number: 5, end: '2026-12-12', isOverdue: false },
    effort: { actual: 41, estimate: 48, deviation: -7 },
    time: { hours: 52 },
  })
  expect(getCardFacts(calm)).toBe('· obj 1/2 · it. 5 → 2026-12-12 · effort 41/48h · time 52h')
  expect(getSignals(calm)).toEqual([])
  expect(getCardFacts(project({}))).toBe('')

  const late = project({
    iteration: { number: 5, end: '2026-11-21', isOverdue: true },
    effort: { actual: 14, estimate: 10, deviation: 4 },
    tolerances: [{ area: 'effort', light: 'red' }],
  })
  expect(getCardFacts(late)).toBe('')
  expect(getSignals(late)).toEqual([
    { text: 'iteration 5 overdue', color: 'red' },
    { text: 'effort 14/10h +4h', color: 'red' },
  ])
})

test('the signals: red for what needs action, then amber; counts read in the singular or plural', () => {
  const busy = project({
    openBlockers: 2, highRisks: 1, notReady: 3, errors: ['WP-03: branch not found'],
    nextReport: { due: '2026-11-01', isOverdue: true },
    team: [{ person: 'Ana', wip: 4, wipLimit: 3, isOverLimit: true }, { person: 'Bo', wip: 1, wipLimit: 3, isOverLimit: false }],
  })
  expect(getSignals(busy).map(signal => `${signal.color}:${signal.text}`)).toEqual([
    'red:2 blockers', 'red:report overdue', 'red:1 high risk', 'red:WIP Ana 4/3', 'red:⚠ WP-03: branch not found', 'yellow:3 not ready',
  ])
  expect(getSignals(project({ openBlockers: 1 }))[0].text).toBe('1 blocker')
})

test('the updated text: nothing before the first read, then minutes, then hours', () => {
  expect(getUpdatedText(0, 1000)).toBe('')
  expect(getUpdatedText(1000, 1000 + 30 * 1000)).toBe('updated just now')
  expect(getUpdatedText(1000, 1000 + 4 * 60000)).toBe('updated 4 min ago')
  expect(getUpdatedText(1000, 1000 + 125 * 60000)).toBe('updated 2 h ago')
})

test('the stage days count from the start, capped at the stage length; a continuous stage or a missing date has none', () => {
  const stage = { current: 3, name: 'Desk', start: '2026-12-02', plannedEnd: '2026-12-31', isContinuous: false }
  expect(getStageDays(project({ stage }), '2026-12-04')).toEqual({ day: 3, total: 30 })
  expect(getStageDays(project({ stage }), '2027-02-01')).toEqual({ day: 30, total: 30 })
  expect(getStageDays(project({ stage }), '2026-11-01')).toBe(null)
  expect(getStageDays(project({ stage: { ...stage, isContinuous: true, plannedEnd: '' } }), '2026-12-04')).toBe(null)
  expect(getStageDays(project({ stage: { ...stage, start: '' } }), '2026-12-04')).toBe(null)
})

test('the tiles read work packages, objectives, effort and report; a missing figure is a dash, red only where action is needed', () => {
  const stage = { current: 2, name: '', start: '', plannedEnd: '', isContinuous: false }
  const tiles = getTiles(project({
    stage, progress: { done: 1, total: 2 },
    objectives: [{ isMet: true, isDropped: false }, { isMet: false, isDropped: false }, { isMet: false, isDropped: true }],
    effort: { stage: 2, estimate: 10, actual: 14, deviation: 4, counted: 1 },
    tolerances: [{ area: 'effort', light: 'red' }],
    nextReport: { due: '2026-11-28', isOverdue: true },
  }))
  expect(tiles.map(tile => [tile.id, tile.value, tile.caption, tile.isRed])).toEqual([
    ['wps', '1/2', '', false], ['objectives', '1/2', '', false], ['effort', '14/10h', '', true], ['report', '28 Nov', 'overdue', true],
  ])
  expect(tiles[0].bar).toEqual({ done: 1, total: 2, noun: 'work packages' })

  const empty = getTiles(project({ stage: { ...stage, isContinuous: true }, progress: { done: 3, total: 5 } }))
  expect(empty.map(tile => [tile.value, tile.caption, tile.bar])).toEqual([['2 open', '3 completed', null], ['—', '', null], ['—', '', null], ['—', '', null]])
  expect(getShortDate('2026-12-16')).toBe('16 Dec')
  expect(getShortDate('')).toBe('—')
})

test('a bar takes its size, colour and alt from the options', () => {
  const bar = getProgressSvg(3, 30, 'days', { width: 60, height: 4, color: SVG_COLOR.progress, alt: 'day 3 of 30 of the stage' })
  expect(bar).toMatchObject({ width: 60, height: 4, alt: 'day 3 of 30 of the stage' })
  expect(bar.source).toContain(`width="6" height="4" rx="2" fill="${SVG_COLOR.progress}"`)
})

test('the forge items of a theme: no duplicates, the open ones pull requests first, the closed and merged ones apart', () => {
  expect(getForgeItems(null)).toBeNull()
  const items = getForgeItems({
    issue: { number: 498, title: 'Certificate', state: 'open' },
    milestoneItems: [
      { kind: 'issue', number: 498, title: 'Certificate', url: '', state: 'open' },
      { kind: 'pr', number: 512, title: 'Header', url: '', state: 'merged' },
      { kind: 'issue', number: 503, title: 'Numbering', url: '', state: 'closed' },
    ],
    pulls: [{ number: 512, title: 'Header', state: 'merged', url: '' }, { number: 515, title: 'Signature', state: 'open', url: '' }],
    isReadyToClose: false,
  })!
  expect(items.open.map(item => `${item.kind}#${item.number}`)).toEqual(['pr#515', 'issue#498'])
  expect(items.closed.map(item => `${item.kind}#${item.number}`)).toEqual(['pr#512', 'issue#503'])
})

const laneCard = (column: LaneCard['column']): LaneCard => ({ kind: 'issue', number: 1, title: '', url: '', assignees: [], column, milestone: '' })
const lane = (wp: string, cards: LaneCard[]): BoardLane => ({ wp, title: '', status: '', milestone: '', progress: null, reopened: 0, cards })

test('the Board opens the lane folded names, else the first work-package lane with open items; its column the chosen or first non-empty', () => {
  const lanes = [lane('WP-01', []), lane('WP-02', [laneCard('review')]), lane('', [laneCard('todo')])]
  expect(getOpenLane(lanes, '')).toBe('WP-02')
  expect(getOpenLane(lanes, 'lane:unplanned')).toBe('unplanned')
  expect(getOpenLane(lanes, 'lane:')).toBe('')
  expect(getOpenLane([lane('', [laneCard('todo')])], '')).toBe('')
  expect(getOpenColumn([laneCard('review')], '')).toBe('review')
  expect(getOpenColumn([laneCard('review')], 'todo')).toBe('todo')
  expect(getOpenColumn([], 'risks')).toBe('todo')
  expect(getColumnSummary([laneCard('todo'), laneCard('todo'), laneCard('review')])).toBe('to do 2 · review 1')
  expect(getColumnSummary([])).toBe('no open item')
})

test('a risk badge is red for an open high risk not covered, amber from 3, green below, gray once closed', () => {
  const risk = (fields: Partial<Risk>): Risk => ({ id: 'R-1', title: '', score: 9, status: 'open', ...fields } as Risk)
  expect(getRiskColor(risk({}))).toBe('red')
  expect(getRiskColor(risk({ score: 6, responseActions: 'watch', verdict: 'adequate' }))).toBe('yellow')
  expect(getRiskColor(risk({ score: 3 }))).toBe('yellow')
  expect(getRiskColor(risk({ score: 2 }))).toBe('green')
  expect(getRiskColor(risk({ status: 'closed' }))).toBe('gray')
})
