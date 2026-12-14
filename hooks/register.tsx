import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import { openFile, openSession } from './actions'
import { openApp } from './app'
import { getOpenBlockers, renderBoard } from './board'
import type { CommitNote, DailyEntry, Light, Phase, PhaseState, Project, Risk, TeamStatus, WorkPackage } from '../types'
import { EditError, placeWp, setNoteStatus, setWpStatus } from './edits'
import type { LineChange } from './edits'
import { getFlowCell } from './flow'
import { getBoardLanes } from './lanes'
import { BOARD_COLUMNS, COLUMN_COLOR, getCardFacts, getColumnSummary, getContinuousText, getForgeItems, getLaneId, getOpenColumn, getOpenLane, getProgressSvg, getRiskColor, getSegmentSvg, getShortDate, getSignals, getStageDays, getTextBar, getTiles, getUpdatedText, getWipText, SVG_COLOR } from './pane-kit'
import type { ForgeItem } from './pane-kit'
import { getItemRef } from './repos'
import { getItemProgress, getMilestonePackage } from './milestones'
import { getWorkThemes, loadProjects } from './project'
import type { Forced } from './project'
import { getCoveredRiskCount, getDaysBetween, getDueActions, getIssueGroups, getUnmanagedRisks, SOON_DAYS, UNTOUCHED_DAYS } from './attention'
import { getRiskResponseLine, getRiskState, isRiskCovered } from './risks'
import { getDeskServer, getScriptPath } from './server'
import type { DeskChange } from './server'
import { toSnapshot } from './snapshot'
import { hasDesk, TRANSFER_LABEL, transferFromPane } from './transfer'
import type { TransferOp } from './transfer'

const PANE = 'p2kit-desk'
const TITLE = 'Project desk'
// Local files only: cheap to read again.
const REFRESH_MS = 60 * 1000
// The browser board, under the home folder.
const BOARD_PATH = '.claude/p2kit/desk.html'
const SNAPSHOT_PATH = '.claude/p2kit/desk.json'
// Stamped by the desk helper after each write (server/desk_server.py mark_changed): `{ at }` in epoch ms.
const CHANGED_PATH = '.claude/p2kit/desk-changed.json'

// Change a tag when its value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const projects = atom({ plugin: 'p2kit', key: 'projects' } as const, [], { shape: 'projects-16' })
const selected = atom({ plugin: 'p2kit', key: 'selected' } as const, '', { shape: 'selected-1' })
// The chosen project's body: '' the recap, `tab:<id>`, `theme:<WP-id>`.
const view = atom({ plugin: 'p2kit', key: 'view' } as const, '', { shape: 'view-1' })
// The people the Team tab shows; none picked shows everyone.
const members = atom({ plugin: 'p2kit', key: 'members' } as const, [], { shape: 'members-1' })
// The Activity tab shows only the issues missing a readiness heading.
const notReadyOnly = atom({ plugin: 'p2kit', key: 'notReadyOnly' } as const, false, { shape: 'not-ready-only-1' })
// The project card of the list whose work themes are unfolded; '' for none.
const unfolded = atom({ plugin: 'p2kit', key: 'unfolded' } as const, '', { shape: 'unfolded-1' })
// The foldable row of the project view that is open, one at a time (`risks`, `due`, `issues`, `notes`, `lane:<id>`, `closed`); '' for none.
const folded = atom({ plugin: 'p2kit', key: 'folded' } as const, '', { shape: 'folded-1' })
// The Board's column filter or the register picked in Registers; '' for the default (the first non-empty one).
const choice = atom({ plugin: 'p2kit', key: 'choice' } as const, '', { shape: 'choice-1' })
const meta = atom(
  { plugin: 'p2kit', key: 'meta' } as const,
  { refreshedAt: 0, errors: [], isLoading: false },
  { shape: 'meta-1' },
)

const LIGHT_COLOR: Record<Light, string> = { green: 'green', amber: 'yellow', red: 'red', none: 'gray' }
const PHASE_COLOR: Record<PhaseState, string> = { done: 'green', 'in-progress': 'cyan', todo: 'gray', failed: 'red', blocked: 'yellow' }
// The glyph of a phase card, coloured by PHASE_COLOR.
const PHASE_GLYPH: Record<PhaseState, string> = { done: '✓', 'in-progress': '◐', todo: '○', failed: '✕', blocked: '◼' }
const STATUS_LABEL: Record<TeamStatus, string> = { review: 'review asked', inprogress: 'in progress', todo: 'to do', waiting: 'waiting for review', stalled: 'stalled' }
const FLOW_ROWS: [string, 'leadTime' | 'firstReview' | 'merge'][] = [['Lead time', 'leadTime'], ['Review (opened → first review)', 'firstReview'], ['Merge (opened → merged)', 'merge']]
// The longest weekly bar of the Metrics tab, in characters.
const METRICS_BAR = 20
// The Daily Log kinds, coloured as on the page; an event keeps the default colour.
const LOG_KIND_COLORS: Record<string, string | undefined> = { decision: 'cyan', action: 'yellow', problem: 'magenta', note: 'green' }
const WP_COLOR: Record<string, string> = { completed: 'green', 'in-progress': 'cyan', authorized: 'white', draft: 'gray', cancelled: 'gray', archived: 'gray' }

// The automatic refresh; a reload of the module starts a new one.
let timer: Timer | undefined

async function getBoardPath($: EngineInterface): Promise<string> {
  return `${await $.env.get('HOME')}/${BOARD_PATH}`
}

/** `<start> → <end>`; a continuous stage has no end: `since <start> · continuous`. */
const getStageSpan = ({ stage }: Project): string =>
  stage.isContinuous ? `since ${stage.start || '—'} · continuous` : `${stage.start || '—'} → ${stage.plannedEnd || '—'}`

/** `▓▓░░░ 2/5`: completed work packages of the current stage; a continuous stage, which has no end, counts them: `3 open · 12 completed`. */
function getProgressBar({ progress: { done, total }, stage }: Project): string {
  if (stage.isContinuous) return getContinuousText(done, total)
  return getTextBar(done, total)
}

/** Hours with their sign: "+4h", "0h", "-3h". */
const getSignedHours = (hours: number): string => `${hours > 0 ? '+' : ''}${hours}h`

/** "Stage <n> effort: <actual>h of <estimate>h, deviation <signed>h over <counted> work packages". */
const getStageEffortLine = ({ stage, actual, estimate, deviation, counted }: NonNullable<Project['effort']>): string =>
  `Stage ${stage} effort: ${actual}h of ${estimate}h, deviation ${getSignedHours(deviation)} over ${counted} work packages`

/** "est <e>h · act <a>h · <signed>h" for the figures a work package has; '' with none. */
const getWpEffortText = ({ estimate, actual, deviation, tracked }: WorkPackage): string =>
  [estimate === null ? '' : `est ${estimate}h`, actual === null ? '' : `act ${actual}h${tracked != null ? ' (timesheets)' : ''}`, deviation === null ? '' : getSignedHours(deviation)].filter(Boolean).join(' · ')

const HORIZON_LABEL = { now: 'Now', next: 'Next', later: 'Later' } as const
// The project view's fixed tabs, then the ones the More select (buttons off Desktop) reaches; Overview is the recap, key `tab:recap`.
const FIXED_TABS = [['board', 'Board'], ['team', 'Team'], ['wps', 'Work']] as const
const MORE_TABS = ['activity', 'documents', 'registers', 'metrics'] as const
// The width of a tile's bar and of the stage's elapsed-days bar, in CSS pixels.
const TILE_BAR = 64
const DAYS_BAR = 220

// An open Daily Log action in the Team tab, with its owner when it is no member's.
const getActionLine = (entry: DailyEntry, withOwner: boolean): string =>
  `  ${entry.id} ${entry.text}${withOwner ? ` · ${entry.owner || 'no owner'}` : ''}${entry.due ? ` · due ${entry.due}` : ''} · action`

/** Rewrites the browser board from the projects as they stand, and the JSON snapshot beside it; a failed snapshot is only logged. */
async function writeBoard($: EngineInterface): Promise<void> {
  const state = await read($, meta)
  const input = { projects: await read($, projects), refreshedAt: state.refreshedAt, errors: state.errors }
  await $.fs.write(await getBoardPath($), renderBoard(input))
  // Before the first read there is nothing to snapshot: a skill would take the empty list for an unregistered repo.
  if (!state.refreshedAt && !input.projects.length) return
  await $.fs.write(`${await $.env.get('HOME')}/${SNAPSHOT_PATH}`, toSnapshot(input))
    .catch(error => $.ui.log(`p2kit: snapshot not written: ${String(error)}`, { to: 'debug' }))
}

/** Opens the browser board, written afresh first: served by the desk helper when python3 runs it, else the read-only file. */
async function openBoard($: EngineInterface): Promise<void> {
  await writeBoard($)
  const url = await getDeskServer($, change => void reloadAfterWrite($, getChangeForce(change)))
  await openFile($, url || await getBoardPath($))
}

/** What a read takes past the forge caches after a write: the forge of the project it wrote to, nothing for a .pm/ write. */
const getChangeForce = (change: DeskChange): Forced => ({ paths: change.scope === 'forge' ? [change.path] : [] })

/**
 * Reads the projects again after a write, once any refresh under way is over: the page waits for it. A .pm/ write needs
 * no forge read (its cache is keyed by the work packages' links), a forge write only that project's.
 */
async function reloadAfterWrite($: EngineInterface, forced: Forced = false): Promise<void> {
  for (let waited = 0; (await read($, meta)).isLoading && waited < REFRESH_MS; waited += 1000) await $.clock.sleep(1000)
  await reload($, forced)
}

/** "WP-03 Title" when the file is under .pm/, else the path: what a confirmation names. */
const getPmName = (path: string): string => path.split('/.pm/')[1] ?? path

/**
 * One line of a .pm/ file changed from the pane: the dialog shows the line before and after, and the file is written only
 * if it is still as read. Nothing is committed; the desk is read again after the write.
 */
async function editFromPane($: EngineInterface, path: string, summary: string, edit: (text: string) => LineChange, note = ''): Promise<void> {
  let change: LineChange
  let text: string
  try {
    text = await $.fs.read(path)
    change = edit(text)
  } catch (error) {
    $.ui.toast(`${summary}: ${error instanceof EditError ? error.message : String(error)}`)
    return
  }
  const shown = (line: string) => (line ? `"${line.trim()}"` : 'nothing')
  const question = `${summary}: ${getPmName(path)} line ${change.line}, ${shown(change.before)} → ${shown(change.after)}.${note ? ` ${note}` : ''} Nothing is committed. Apply?`
  const answer = await $.ui.ask(question, { options: ['Apply', 'Cancel'], header: 'Desk' }).catch(() => 'Cancel')
  if (answer !== 'Apply') return
  if ((await $.fs.read(path)) !== text) {
    $.ui.toast(`${summary}: the file changed meanwhile, nothing written`)
    return
  }
  await $.fs.write(path, change.text)
  $.ui.toast(`${summary}: done`)
  await reloadAfterWrite($)
}

/** A move of .pm/ to or from the web desk (hooks/transfer.ts); the desk is read again when the checkout changed. */
async function transferPm($: EngineInterface, project: Project, op: TransferOp): Promise<void> {
  if (await transferFromPane($, await getScriptPath($, 'desk_transfer.py'), project, op)) await reloadAfterWrite($)
}

/** The pane writes no forge: a work package's milestone stays open when it is completed or archived here (issue #84). */
function getMilestoneNote(milestone: string | null | undefined, lead = ''): string {
  return milestone ? `${lead}The pane does not write the forge: milestone ${milestone} stays open; Mark completed or Archive on the browser page closes it.` : ''
}

const HORIZON_CHOICES = [['Now', 'now'], ['Next', 'next'], ['Later', 'later'], ['Off the roadmap', '']] as const

/**
 * Moves a work package last into another horizon, or off the roadmap, by the desk helper's rule (`placeWp`): the choice is the
 * confirmation; the files are read after it and written at once.
 */
async function moveFromPane($: EngineInterface, p: Project, wp: WorkPackage): Promise<void> {
  const options = HORIZON_CHOICES.filter(([, value]) => value !== wp.horizon)
  const now = wp.horizon ? HORIZON_LABEL[wp.horizon as keyof typeof HORIZON_LABEL] : 'off the roadmap'
  const answer = await $.ui.ask(`Move ${wp.id} ${wp.title} (${now}) to? It goes last there, writing horizon: and rank: in its file and renumbering the horizon when needed; nothing is committed.`,
    { options: options.map(([label]) => label), header: 'Roadmap' }).catch(() => '')
  const chosen = options.find(([label]) => label === answer)
  if (!chosen) return
  try {
    const paths = new Map<string, string>()
    for (const one of p.workPackages) if (!paths.has(one.id)) paths.set(one.id, one.path)
    const files: Record<string, string> = {}
    for (const [id, path] of paths) files[id] = await $.fs.read(path)
    const placed = placeWp(files, wp.id, chosen[1])
    for (const one of placed.files) await $.fs.write(paths.get(one.id)!, one.text)
    $.ui.toast(`${placed.summary}: done`)
    await reloadAfterWrite($)
  } catch (error) {
    $.ui.toast(`${wp.id}: ${error instanceof EditError ? error.message : String(error)}`)
  }
}

/**
 * The projects whose forge a desk write touched after `since` (epoch ms), from the helper's stamp: `{ forgeAt }` per project;
 * a stamp of before the scope names its one project, one of before the project forces everything. None when unreadable.
 */
async function getStaleForge($: EngineInterface, since: number): Promise<Forced> {
  try {
    const stamp = JSON.parse(await $.fs.read(`${await $.env.get('HOME')}/${CHANGED_PATH}`)) as { at?: unknown; project?: unknown; forgeAt?: unknown }
    if (stamp.forgeAt && typeof stamp.forgeAt === 'object') {
      return { paths: Object.entries(stamp.forgeAt as Record<string, unknown>).filter(([, at]) => typeof at === 'number' && at > since).map(([path]) => path) }
    }
    if (typeof stamp.at !== 'number' || stamp.at <= since) return false
    return typeof stamp.project === 'string' ? { paths: [stamp.project] } : true
  } catch {
    return false
  }
}

/** Both reads' worth: everything when either forces everything, else the union of their projects. */
function mergeForced(one: Forced, other: Forced): Forced {
  if (one === true || other === true) return true
  const paths = [...(one ? one.paths : []), ...(other ? other.paths : [])]
  return paths.length ? { paths: [...new Set(paths)] } : false
}

/**
 * Reads every registered project again. A desk write to a project's forge made after this session's last read — heard here
 * or stamped by another session's helper — forces that project's forge read: every other session would otherwise write
 * its cached forge state over the change. `true` forces every forge read (the Refresh button).
 */
async function reload($: EngineInterface, forced: Forced = false): Promise<{ count: number; errors: string[] }> {
  const state = await read($, meta)
  if (state.isLoading) return { count: (await read($, projects)).length, errors: [] }
  const stale = state.refreshedAt > 0 ? await getStaleForge($, state.refreshedAt) : false
  await update($, meta, now => ({ ...now, isLoading: true }))
  try {
    const found = await loadProjects($, mergeForced(forced, stale))
    await update($, projects, () => found.projects)
    const refreshedAt = await $.clock.now()
    await update($, meta, () => ({ refreshedAt, errors: found.errors, isLoading: false }))
    await writeBoard($).catch(error => $.ui.log(`p2kit: board not written: ${String(error)}`, { to: 'debug' }))
    return { count: found.projects.length, errors: found.errors }
  } catch (error) {
    await update($, meta, now => ({ ...now, errors: [String(error)], isLoading: false }))
    return { count: 0, errors: [String(error)] }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'pm-desk', description: 'Open the project desk: every registered p2kit project' })
    // A reload of the module mid-refresh would leave the flag set for good.
    await update($, meta, now => ({ ...now, isLoading: false }))
    void $.ui.open({ id: PANE, title: TITLE })
    void reload($)
    timer?.cancel()
    timer = $.clock.every(REFRESH_MS, () => void reload($))

    return next(e)
  })

  // The desktop app attaches after session.start: seat the pane there if it still waits.
  on('session.attach', async ($, e, next) => {
    const result = await next(e)
    const pane = (await $.ui.panes()).find(open => open.id === PANE)
    if (!pane?.isPlaced) {
      const opened = await $.ui.open({ id: PANE, title: TITLE })
      if (!opened.isPlaced) $.ui.log(`p2kit: pane not placed on ${e.surface}: ${opened.reason}`, { to: 'debug' })
    }

    return result
  })

  on('command.run', { command: 'pm-desk' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    const { count, errors } = await reload($, true)

    return { text: [`${count} registered projects.`, ...errors].join('\n') }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    // One switch for the Desktop kit: borders, Svg bars, Select, text sizes that carry meaning.
    const isDesktop = e.surface === 'desktop'
    const Svg = isDesktop && 'Svg' in elements ? elements.Svg : null
    const all = await read($, projects)
    const state = await read($, meta)
    const selectedPath = await read($, selected)
    const chosenView = await read($, view)
    const pickedMembers = await read($, members)
    const isNotReadyOnly = await read($, notReadyOnly)
    const chosenItem = await read($, choice)
    const chosen = all.find(project => project.path === selectedPath)
    const select = (path: string) => {
      void update($, view, () => '')
      void update($, folded, () => '')
      void update($, choice, () => '')
      void update($, members, () => [])
      void update($, notReadyOnly, () => false)
      void update($, selected, () => path)
    }
    const show = (next: string) => {
      void update($, view, () => next)
      void update($, folded, () => '')
      void update($, choice, () => '')
    }
    const openTheme = (path: string, id: string) => {
      void update($, selected, () => path)
      void update($, view, () => `theme:${id}`)
      void update($, folded, () => '')
      void update($, choice, () => '')
      void update($, members, () => [])
      void update($, notReadyOnly, () => false)
    }
    const togglePerson = (person: string) =>
      void update($, members, now => (now.includes(person) ? now.filter(one => one !== person) : [...now, person]))
    /** One commit note: kind, status, text; red while an open blocker. */
    const getNoteLine = (note: CommitNote, withSha = false) => {
      const isOpenBlocker = note.kind === 'blocker' && note.status === 'open'
      const value = note.status === 'open' ? 'closed' : 'open'
      const notes = chosen && `${chosen.path}/.pm/registers/commit-notes.yaml`
      return (
        <Box flexDirection="row" columnGap={1}>
          <Text color={isOpenBlocker ? 'red' : undefined} dimColor={note.status === 'closed'} wrap="truncate-end">
            {`  ${withSha ? `${note.sha} ` : ''}${note.kind} · ${note.status} · ${note.text}`}
          </Text>
          {notes && (
            <Button key={`note:${note.sha}:${note.text}`} plain onPress={() =>
              void editFromPane($, notes, `${value === 'closed' ? 'Close' : 'Reopen'} the note on ${note.sha.slice(0, 7)}`, text => setNoteStatus(text, note.sha, note.text, value))}>
              {value === 'closed' ? 'close' : 'reopen'}
            </Button>
          )}
        </Box>
      )
    }
    /** One coloured square per phase. */
    const getPhaseBar = (phases: Phase[]) => (
      <Box flexDirection="row">
        {phases.map(phase => <Text color={PHASE_COLOR[phase.state]}>■</Text>)}
      </Box>
    )

    const errors = state.errors.map(error => <Text color="red" wrap="truncate-end">{error}</Text>)

    if (!chosen) {
      const openCard = await read($, unfolded)
      const updated = getUpdatedText(state.refreshedAt, await $.clock.now())
      // A rounded dim card on Desktop; the terminal and mobile draw the same lines without a border. Red stays in the signals' text.
      const card = isDesktop ? { borderStyle: 'round' as const, borderDimColor: true } : {}
      // The moves of .pm/ to and from the web desk: only with a desk set up, and on a .pm/ in the working tree (not read from git).
      const isDeskSet = await hasDesk($)
      const getTransferButton = (project: Project, op: TransferOp) => (
        <Button key={`${op}:${project.path}`} plain onPress={() => void transferPm($, project, op)}>
          <Text size="footnote">{TRANSFER_LABEL[op]}</Text>
        </Button>
      )
      // A project hosted on the web desk: its name and a link to the desk, nothing else of .pm/.
      const getHostedCard = (project: Project) => (
        <Box key={project.path} flexDirection="column" {...card}>
          <Text size="heading" weight="semibold" bold={!isDesktop} wrap="truncate-end">{project.name || project.path}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{`hosted on the web desk${project.hosted?.since ? ` since ${project.hosted.since}` : ''} — .pm/ lives there`}</Text>
          <Button key={`desk:${project.path}`} plain onPress={() => void openFile($, project.hosted?.desk ?? '')}>
            <Text size="footnote" color="blue" wrap="truncate-end">{project.hosted?.desk ?? ''}</Text>
          </Button>
          {isDeskSet && !project.pmRef && getTransferButton(project, 'pull')}
        </Box>
      )
      const getStageText = ({ stage }: Project) =>
        stage.isContinuous ? 'continuous' : stage.current === null ? 'no stage' : `Stage ${stage.current}${stage.name ? ` · ${stage.name}` : ''}`
      const getStageBar = (project: Project) => {
        const { progress: { done, total }, stage } = project
        if (stage.isContinuous) return <Text size="footnote" dimColor>{getContinuousText(done, total)}</Text>
        if (!Svg) return <Text mono>{`${getTextBar(done, total)} WP`}</Text>
        return (
          <Box flexDirection="row" columnGap={1} alignItems="center">
            <Svg {...getProgressSvg(done, total)} />
            <Text size="footnote">{`${done}/${total} WP`}</Text>
          </Box>
        )
      }
      const getThemeRow = (project: Project, { id, title, delivery }: WorkPackage) => {
        const { summary, forge, phases } = delivery!
        const items = getItemProgress(forge)
        const count = summary.total ? `${summary.done}/${summary.total}` : items ? `${items.done}/${items.total}` : ''
        return (
          <Box key={`theme:${id}`} flexDirection="row" columnGap={1} alignItems="center">
            {phases.length > 0 && (Svg ? <Svg {...getSegmentSvg(phases.map(phase => phase.state))} /> : getPhaseBar(phases))}
            <Text size="footnote" dimColor>{id}</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Button key={`go:${project.path}:${id}`} plain onPress={() => openTheme(project.path, id)}>
                <Text wrap="truncate-end">{title || id}</Text>
              </Button>
            </Box>
            {forge?.isReadyToClose && <Text color="green" size="footnote">ready to close</Text>}
            {count !== '' && <Text size="footnote" dimColor>{count}</Text>}
          </Box>
        )
      }

      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between" columnGap={1}>
            <Box flexDirection="row" columnGap={1} alignItems="center">
              <Text weight="semibold" bold={!isDesktop}>{`Projects · ${all.length}`}</Text>
              {updated !== '' && <Text size="footnote" dimColor>{state.isLoading ? 'refreshing…' : updated}</Text>}
            </Box>
            <Box flexDirection="row" columnGap={1}>
              <Button key="refresh" variant="secondary" onPress={() => void reload($, true)}>🔄</Button>
              <Button key="browser" variant="secondary" onPress={() => void openBoard($)}>🌐</Button>
              <Button key="app" variant="secondary" onPress={() => void openApp($).then(line => $.ui.toast(line))}>🖥</Button>
            </Box>
          </Box>
          {errors}
          {all.length === 0 && !state.isLoading && (
            <Text dimColor>No projects registered. Run /pm-register in a project's repo.</Text>
          )}
          <Box flexDirection="column" gap={isDesktop ? 0 : 1}>
            {all.map(project => {
              if (project.hosted) return getHostedCard(project)
              const signals = getSignals(project)
              const facts = getCardFacts(project)
              const isOpen = openCard === project.path
              return (
                <Box key={project.path} flexDirection="column" {...card}>
                  <Box flexDirection="row" columnGap={1} alignItems="center">
                    <Text color={LIGHT_COLOR[project.light]}>●</Text>
                    <Box flexGrow={1} flexShrink={1} minWidth={0}>
                      <Button key={`open:${project.path}`} plain onPress={() => select(project.path)}>
                        <Text size="heading" weight="semibold" bold={!isDesktop} wrap="truncate-end">{project.name || project.path}</Text>
                      </Button>
                    </Box>
                    <Text size="footnote" dimColor>{getStageText(project)}</Text>
                    <Button key={`fold:${project.path}`} plain onPress={() => void update($, unfolded, now => (now === project.path ? '' : project.path))}>
                      {isOpen ? '▾' : '▸'}
                    </Button>
                  </Box>
                  <Box flexDirection="row" columnGap={1} alignItems="center" paddingLeft={isDesktop ? 0 : 2}>
                    {getStageBar(project)}
                    {facts !== '' && (
                      <Box flexShrink={1} minWidth={0}>
                        <Text size="footnote" dimColor wrap="truncate-end">{facts}</Text>
                      </Box>
                    )}
                  </Box>
                  <Box flexDirection="row" flexWrap="wrap" columnGap={2} paddingLeft={isDesktop ? 0 : 2}>
                    {signals.length === 0 && <Text size="footnote" color="green">✓</Text>}
                    {signals.length === 0 && <Text size="footnote" dimColor>nothing to act on</Text>}
                    {signals.map(signal => <Text size="footnote" color={signal.color} wrap="truncate-end">{signal.text}</Text>)}
                  </Box>
                  {isOpen && (
                    <Box key={`unfolded:${project.path}`} flexDirection="column" paddingLeft={2} marginTop={isDesktop ? 1 : 0}>
                      {getWorkThemes(project).map(wp => getThemeRow(project, wp))}
                      <Button key={`session:${project.path}`} plain onPress={() => void openSession($, project)}>
                        <Text size="footnote">Open session</Text>
                      </Button>
                      {isDeskSet && !project.pmRef && (
                        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
                          {getTransferButton(project, 'mirror')}
                          {getTransferButton(project, 'push')}
                        </Box>
                      )}
                    </Box>
                  )}
                </Box>
              )
            })}
          </Box>
        </Box>
      )
    }

    const p = chosen
    const themes = getWorkThemes(p)
    const openRisks = p.risks.filter(risk => risk.status === 'open').sort((a, b) => b.score - a.score)
    const openActions = p.actions.filter(one => one.status === 'open')
    // A project held by older code has no dailyLog: read as empty.
    const log = p.dailyLog ?? []
    const logDays = [...new Set(log.map(one => one.date))].sort().reverse()
    const openLogCount = log.filter(one => one.status === 'open').length
    const openIssues = p.issues.filter(issue => issue.status === 'open')
    // Problems list every entry, the open ones first; a closed one is dimmed.
    const allIssues = [...openIssues, ...p.issues.filter(issue => issue.status !== 'open')]
    const themeId = chosenView.startsWith('theme:') ? chosenView.slice('theme:'.length) : ''
    const theme = p.workPackages.find(wp => wp.id === themeId && wp.delivery)

    const notReady = new Set(p.forgeIssues.filter(issue => issue.missing.length > 0).map(issue => getItemRef(issue)))
    const notReadySuffix = (item: { repo?: string; number: number }) => (notReady.has(getItemRef(item)) ? ' · notready' : '')

    const placed = (['now', 'next', 'later'] as const).flatMap(horizon => p.roadmap[horizon].flatMap(id => {
      const wp = p.workPackages.find(one => one.id === id)
      return wp ? [{ label: HORIZON_LABEL[horizon], wp }] : []
    }))
    const lanes = getBoardLanes(p)
    const tabs: { id: string; label: string; render: () => unknown }[] = [
      {
        // Board: one card per lane, one open at a time (the first work-package lane with open items by default): its bar, a column
        // filter and one row per item of the column; a folded lane counts its columns. Unplanned is a signal: an amber count badge.
        id: 'board', label: 'Board',
        render: () => {
          const openLane = getOpenLane(lanes, openRow)
          const toggleLane = (id: string) => {
            void update($, folded, now => (getOpenLane(lanes, now) === id ? 'lane:' : `lane:${id}`))
            void update($, choice, () => '')
          }
          return lanes.map(lane => {
            const id = getLaneId(lane)
            const isOpen = id === openLane
            const count = lane.cards.length
            if (!lane.wp && !count) {
              return (
                <Box key="lane:unplanned" flexDirection="row" columnGap={1} alignItems="center" {...card}>
                  <Text color="green">✓</Text>
                  <Text dimColor>Unplanned</Text>
                  <Text size="footnote" dimColor>nothing outside a work package</Text>
                </Box>
              )
            }
            const facts = [lane.status || 'no status', lane.progress ? `${lane.progress.closed}/${lane.progress.total}` : '', lane.reopened ? `reopened: ${lane.reopened} open` : '']
              .filter(Boolean).join(' · ')
            const column = getOpenColumn(lane.cards, chosenItem)
            const unassigned = lane.cards.filter(one => !one.assignees.length).length
            return (
              <Box key={`lane:${id}`} flexDirection="column" {...card}>
                <Box flexDirection="row" columnGap={1} alignItems="center">
                  <Button key={`fold:lane:${id}`} plain onPress={() => toggleLane(id)}>{isOpen ? '▾' : '▸'}</Button>
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text weight="semibold" bold={!isDesktop} color={lane.reopened ? 'warning' : undefined} wrap="truncate-end">{lane.wp ? `${lane.wp} ${lane.title}` : 'Unplanned'}</Text>
                  </Box>
                  {lane.wp
                    ? <Text size="footnote" color={lane.reopened ? 'warning' : undefined} dimColor={!lane.reopened}>{facts}</Text>
                    : getBadge(`${count} open`, 'yellow')}
                </Box>
                {(!lane.wp || !isOpen) && (
                  <Box paddingLeft={2}>
                    <Text size="footnote" dimColor wrap="truncate-end">{lane.wp ? getColumnSummary(lane.cards) : `in no work package · ${unassigned} unassigned`}</Text>
                  </Box>
                )}
                {isOpen && (
                  <Box flexDirection="column" paddingLeft={2}>
                    {lane.progress && getBar(lane.progress.closed, lane.progress.total, 'items', { width: TILE_BAR * 2, alt: `${lane.progress.closed} of ${lane.progress.total} items closed` })}
                    {count === 0 ? <Text size="footnote" dimColor>No open item.</Text> : (
                      <Box flexDirection="column">
                        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
                          {BOARD_COLUMNS.map(([one, label]) => (
                            <Button key={`column:${one}`} variant={one === column ? 'primary' : 'secondary'} onPress={() => void update($, choice, () => one)}>
                              {`${label} ${lane.cards.filter(item => item.column === one).length}`}
                            </Button>
                          ))}
                        </Box>
                        {lane.cards.filter(item => item.column === column).map(item => (
                          <Box key={`card:${getItemRef(item, item.kind)}`} flexDirection="row" columnGap={1} alignItems="center">
                            <Text color={COLUMN_COLOR[item.column]}>●</Text>
                            <Text size="footnote" dimColor>{getItemRef(item, item.kind)}</Text>
                            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{item.title}</Text></Box>
                            <Text size="footnote" dimColor>{item.assignees.length ? item.assignees.map(login => `@${login}`).join(' ') : 'unassigned'}</Text>
                          </Box>
                        ))}
                      </Box>
                    )}
                  </Box>
                )}
              </Box>
            )
          })
        },
      },
      {
        // Activity: the open milestones with their work package, the open pull requests, the open issues grouped by milestone.
        id: 'activity', label: 'Activity',
        render: () => {
          const shown = isNotReadyOnly ? p.forgeIssues.filter(issue => notReady.has(getItemRef(issue))) : p.forgeIssues
          // Open issues of a milestone that is not open (closed, or past the one-page read): one group per title, after the open ones.
          const openTitles = new Set(p.milestones.map(m => m.title))
          const others = [...new Set(shown.map(issue => issue.milestone).filter(title => title && !openTitles.has(title)))]
          const today = new Date(state.refreshedAt).toISOString().slice(0, 10)
          const groups: [string, string][] = [
            ...p.milestones.map(m => [m.title, m.title] as [string, string]),
            ...others.map(title => [title, `${title} · closed`] as [string, string]),
            ['', 'No milestone'],
          ]
          const issueGroups = groups
            .map(([milestone, head]) => [head, shown.filter(issue => issue.milestone === milestone)] as const)
            .filter(([, list]) => list.length > 0)
          return [
            <Text bold>Milestones</Text>,
            ...(p.milestones.length === 0 ? [<Text dimColor>No open milestone.</Text>] : p.milestones.map(m => {
              const wp = getMilestonePackage(p.workPackages, m.title)
              return (
                <Box key={`milestone:${m.title}`} flexDirection="column">
                  <Text wrap="truncate-end">{`${m.title} · ${m.closed}/${m.open + m.closed}${m.due ? ` · due ${m.due}` : ''} · stalled ${m.stalled} · in review ${m.inReview}${m.due && m.due < today && m.open > 0 ? ' · overdue' : ''}`}</Text>
                  {wp
                    ? <Box flexDirection="row"><Text>{'  '}</Text><Button key={`milestone-wp:${m.title}`} plain onPress={() => show(`theme:${wp.id}`)}>{`${wp.id} ${wp.title}`}</Button></Box>
                    : <Text dimColor>{'  no work package'}</Text>}
                </Box>
              )
            })),
            <Text bold>Pull requests</Text>,
            ...(p.forgePulls.length === 0 ? [<Text dimColor>No open pull request.</Text>] : p.forgePulls.map(pull => (
              <Text wrap="truncate-end">{`  ${getItemRef(pull, 'pr')} ${pull.title}${pull.draft ? ' · draft' : pull.inReview ? ' · in review' : ''}`}</Text>
            ))),
            <Box flexDirection="row" columnGap={1}>
              <Text bold>Issues</Text>
              <Button key="filter:notready" variant={isNotReadyOnly ? 'primary' : 'secondary'} onPress={() => void update($, notReadyOnly, now => !now)}>Not ready only</Button>
            </Box>,
            ...(issueGroups.length === 0 ? [<Text dimColor>No open issue.</Text>] : issueGroups.map(([head, list]) => (
              <Box key={`issues:${head}`} flexDirection="column">
                <Text bold wrap="truncate-end">{head}</Text>
                {list.map(issue => <Text wrap="truncate-end">{`  ${getItemRef(issue)} ${issue.title}${notReadySuffix(issue)}`}</Text>)}
              </Box>
            ))),
          ]
        },
      },
      {
        id: 'team', label: 'Team',
        render: () => [
          <Text wrap="wrap">{`Roles: ${p.roles.map(role => `${role.label} · ${role.people.join(', ') || '—'}`).join(' | ') || 'none set'}`}</Text>,
          <Box flexDirection="row" columnGap={1} flexWrap="wrap">
            {p.team.map(member => (
              <Button key={`member:${member.person}`} variant={pickedMembers.includes(member.person) ? 'primary' : 'secondary'} onPress={() => togglePerson(member.person)}>
                {member.person}
              </Button>
            ))}
          </Box>,
          ...(pickedMembers.length ? p.team.filter(member => pickedMembers.includes(member.person)) : p.team).map(member => (
            <Box key={`person:${member.person}`} flexDirection="column">
              {member.login
                ? <Text color={member.isOverLimit ? 'red' : undefined} bold wrap="truncate-end">{`${member.person} · @${member.login} · ${member.roles.join(', ')} · WIP ${member.wip}/${member.wipLimit}`}</Text>
                : <Text dimColor wrap="truncate-end">{`${member.person} · no forge login`}</Text>}
              {member.items.map(item => (
                <Text wrap="truncate-end">{`  ${getItemRef(item, item.kind)} ${item.title} · ${STATUS_LABEL[item.status]}${item.kind === 'issue' ? notReadySuffix(item) : ''}`}</Text>
              ))}
              {member.login && member.items.length === 0 && <Text dimColor>{'  No open item.'}</Text>}
              {(member.actions ?? []).map(entry => <Text color={entry.isOverdue ? 'red' : undefined} wrap="truncate-end">{getActionLine(entry, false)}</Text>)}
            </Box>
          )),
          // The open Daily Log actions no person of the roles owns; a project held by older code has none.
          ...(!pickedMembers.length && (p.strayActions ?? []).length ? [
            <Text dimColor wrap="truncate-end">No team member · open Daily Log actions owned by nobody, or by someone not in the roles</Text>,
            ...p.strayActions.map(entry => <Text color={entry.isOverdue ? 'red' : undefined} wrap="truncate-end">{getActionLine(entry, true)}</Text>),
          ] : []),
        ],
      },
      {
        // Work packages by roadmap horizon: Now, Next, Later, then every other one as Not placed (open with no horizon, or closed).
        id: 'wps', label: 'Work packages',
        render: () => {
          const placedIds = new Set(placed.map(one => one.wp.id))
          const groups: [string, WorkPackage[]][] = [
            ...(['now', 'next', 'later'] as const).map(horizon => [HORIZON_LABEL[horizon], placed.filter(one => one.label === HORIZON_LABEL[horizon]).map(one => one.wp)] as [string, WorkPackage[]]),
            ['Not placed', p.workPackages.filter(wp => !placedIds.has(wp.id))],
          ]
          return [
            <Text mono>{getProgressBar(p)}</Text>,
            ...(p.effort ? [<Text wrap="truncate-end">{getStageEffortLine(p.effort)}</Text>] : []),
            ...(p.workPackages.length === 0 ? [<Text dimColor>None yet.</Text>] : groups.filter(([, list]) => list.length).flatMap(([label, list]) => [
              <Text bold>{`${label} · ${list.length}`}</Text>,
              ...list.map(wp => (
                <Box key={`wp:${wp.path}`} flexDirection="row" columnGap={1}>
                  <Text color={WP_COLOR[wp.status] ?? 'white'} mono>{wp.status.padEnd(11)}</Text>
                  <Button plain onPress={() => void openFile($, wp.path)}>{`${wp.id} ${wp.title}`}</Button>
                  <Text dimColor>{[wp.stage === null ? '' : `stage ${wp.stage}`, wp.due && `due ${wp.due}`].filter(Boolean).join(' · ')}</Text>
                  {wp.delivery && !themes.some(one => one.id === wp.id) && (
                    <Button key={`theme:${wp.id}`} plain onPress={() => show(`theme:${wp.id}`)}>work theme</Button>
                  )}
                  {getWpEffortText(wp) && <Text dimColor>{getWpEffortText(wp)}</Text>}
                  {!['completed', 'archived', 'cancelled'].includes(wp.status) && (
                    <Button key={`move:${wp.id}`} plain onPress={() => void moveFromPane($, p, wp)}>{placedIds.has(wp.id) ? 'move' : `place ${wp.id}`}</Button>
                  )}
                </Box>
              )),
            ])),
          ]
        },
      },
      {
        id: 'documents', label: 'Documents',
        render: () => p.documents.length === 0 ? <Text dimColor>None yet.</Text> : p.documents.map(doc => (
          <Button key={`doc:${doc.path}`} plain onPress={() => void openFile($, doc.path)}>
            {doc.folder ? `${doc.folder} · ${doc.title}` : `${doc.title} · ${doc.status}${doc.version ? ` v${doc.version}` : ''}`}
          </Button>
        )),
      },
      {
        // Registers: one PRINCE2 register at a time, picked among the non-empty ones (a Select on Desktop, buttons elsewhere), the first
        // by default; the empty ones share a line naming the skill that starts each. The PRINCE2 issue register is called Problems here,
        // next to the forge's issues.
        id: 'registers', label: 'Registers',
        render: () => {
          const registers = [
            // Each open risk as a card: score badge, id, title and its coverage, then its response and Claude's verdict in footnote, red
            // only for a high risk not covered; the closed ones folded in one row.
            { id: 'risks', label: 'Risks', size: p.risks.length, sub: `${openRisks.length} open`, skill: '/pm-risk', render: () => {
          const closed = p.risks.filter(risk => risk.status !== 'open')
          const getRiskCard = (risk: Risk) => {
            const color = getRiskColor(risk)
            const isOpen = risk.status === 'open'
            const coverage = !isOpen ? risk.status : isRiskCovered(risk) ? 'covered' : color === 'red' ? 'uncovered' : risk.responseActions ? risk.response || 'response' : 'no response'
            return (
              <Box key={`risk:${risk.id}`} flexDirection="column" {...(isOpen ? card : {})}>
                <Box flexDirection="row" columnGap={1} alignItems="center">
                  {isDesktop
                    ? <Text size="footnote" weight="bold" color="white" backgroundColor={color}>{` ${risk.score} `}</Text>
                    : <Text color={color}>{`[${risk.score}]`}</Text>}
                  <Text size="footnote" dimColor>{risk.id}</Text>
                  <Box flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor={!isOpen} wrap="truncate-end">{risk.title}</Text></Box>
                  <Text size="footnote" color={coverage === 'covered' ? 'green' : coverage === 'uncovered' ? 'red' : undefined} dimColor={coverage !== 'covered' && coverage !== 'uncovered'}>
                    {coverage}
                  </Text>
                </Box>
                {isOpen && (risk.responseActions || color === 'red') && (
                  <Box paddingLeft={2}>
                    <Text size="footnote" color={color === 'red' ? 'red' : undefined} dimColor={color !== 'red'} wrap="truncate-end">{getRiskResponseLine(risk)}</Text>
                  </Box>
                )}
              </Box>
            )
          }
          return [
            ...(openRisks.length === 0 ? [<Text dimColor>No open risk.</Text>] : openRisks.map(getRiskCard)),
            ...(closed.length ? [(
              <Box key="row:closed" flexDirection="column" {...card}>
                <Box flexDirection="row" columnGap={1} alignItems="center">
                  <Button key="fold:closed" plain onPress={() => toggle('closed')}>{openRow === 'closed' ? '▾' : '▸'}</Button>
                  <Text size="footnote" dimColor>{`${closed.length} closed`}</Text>
                </Box>
                {openRow === 'closed' && <Box flexDirection="column" paddingLeft={2}>{closed.map(getRiskCard)}</Box>}
              </Box>
            )] : []),
          ]
        } },
            { id: 'approvals', label: 'Approvals', size: p.approvals.length, sub: String(p.approvals.length), skill: '/pm-start-up', render: () => p.approvals.length === 0 ? <Text dimColor>None recorded.</Text>
          : p.approvals.map(one => <Text wrap="truncate-end">{`${one.date} ${one.decision} — ${one.by}`}</Text>) },
            { id: 'problems', label: 'Problems', size: p.issues.length, sub: `${openIssues.length} open`, skill: '/pm-problem', render: () => allIssues.length === 0 ? <Text dimColor>None.</Text>
          : allIssues.map(issue => (
            <Text dimColor={issue.status !== 'open'} wrap="truncate-end">
              {`${issue.id} ${issue.priority} · ${issue.title}${issue.status === 'open' ? '' : ` · ${issue.status}`}`}
            </Text>
          )) },
            { id: 'lessons', label: 'Lessons', size: p.actions.length + p.lessons.length + (p.lastRetro ? 1 : 0), sub: `${openActions.length} open actions`, skill: '/pm-retro', render: () => [
          <Text dimColor={!p.lastRetro}>{p.lastRetro ? `Last retrospective ${p.lastRetro}` : 'No retrospective yet.'}</Text>,
          ...openActions.concat(p.actions.filter(one => one.status !== 'open')).map(one => (
            <Text dimColor={one.status !== 'open'} wrap="truncate-end">
              {[one.id, one.text, one.issue === null ? '' : `#${one.issue}`, one.status].filter(Boolean).join(' · ')}
            </Text>
          )),
          ...p.lessons.slice().reverse().sort((a, b) => b.date.localeCompare(a.date)).map(one => (
            <Text wrap="truncate-end">
              {[one.date, one.iteration === null ? '' : `iteration ${one.iteration}`, one.kind, one.text].filter(Boolean).join(' · ')}
            </Text>
          )),
        ] },
            { id: 'iterations', label: 'Iterations', size: p.iterations.length, sub: String(p.iterations.length), skill: '/pm-iterate', render: () => p.iterations.length === 0 ? <Text dimColor>No iteration.</Text> : p.iterations.slice().reverse().map(one => {
          const wps = p.iteration?.number === one.number ? `${p.iteration.done}/${p.iteration.planned}` : String(one.delivered.length)
          return (
            <Text dimColor={one.status !== 'open'} wrap="truncate-end">
              {[`#${one.number}`, one.goal, `${one.start || '—'} → ${one.end || '—'}`, `WPs ${wps}`, one.status, one.result].filter(Boolean).join(' · ')}
            </Text>
          )
        }) },
            // The Daily Log closes the tab, a block per day, newest first, its entries newest first too (file order reversed).
            { id: 'log', label: 'Daily log', size: log.length, sub: `${openLogCount} open actions`, skill: '/pm-log', render: () => logDays.flatMap(day => [
          <Text bold>{day}</Text>,
          ...log.filter(one => one.date === day).reverse().map(one => (
            <Text color={one.isOverdue ? 'red' : LOG_KIND_COLORS[one.kind]} dimColor={one.status === 'done'} wrap="truncate-end">
              {[one.id, one.kind, one.text, one.ref, one.register ? `→ ${one.register}` : '', one.issue === null ? '' : `#${one.issue}`, one.owner,
                one.due ? `due ${one.due}` : '', one.status].filter(Boolean).join(' · ')}
            </Text>
          )),
        ]) },
          ]
          const empty = registers.filter(one => !one.size)
          const filled = registers.filter(one => one.size)
          const picked = filled.find(one => one.id === chosenItem) ?? filled[0]
          const pickRegister = (id: string) => void update($, choice, () => id)
          return [
            ...(picked ? [
              isDesktop && 'Select' in elements
                ? (
                  <elements.Select
                    key="register"
                    label="Register"
                    options={filled.map(one => ({ value: one.id, label: `${one.label} · ${one.sub}` }))}
                    value={picked.id}
                    onSelect={pickRegister}
                  />
                )
                : (
                  <Box flexDirection="row" columnGap={1} flexWrap="wrap">
                    {filled.map(one => (
                      <Button key={`register:${one.id}`} variant={one === picked ? 'primary' : 'secondary'} onPress={() => pickRegister(one.id)}>{`${one.label} · ${one.sub}`}</Button>
                    ))}
                  </Box>
                ),
              <Box flexDirection="column">{[picked.render()].flat()}</Box>,
            ] : []),
            ...(empty.length ? [<Text size="footnote" dimColor wrap="wrap">{`Empty: ${empty.map(one => `${one.label} (${one.skill})`).join(' · ')}`}</Text>] : []),
          ]
        },
      },
      {
        // Metrics: lead, review and merge time over 30 and 90 days, then one line per week of the 90 days.
        id: 'metrics', label: 'Metrics',
        render: () => {
          if (!p.flow) return <Text dimColor>No forge data.</Text>
          const [w30, w90] = p.flow.windows
          const top = Math.max(1, ...w90.throughput.map(week => week.issues + week.pulls))
          const width = Math.min(top, METRICS_BAR)
          return [
            <Text dimColor>Days: median · p90 (count), 30 days | 90 days</Text>,
            ...FLOW_ROWS.map(([label, key]) => <Text wrap="truncate-end">{`${label}: ${getFlowCell(w30[key])} | ${getFlowCell(w90[key])}`}</Text>),
            <Text bold>Weekly throughput, 90 days</Text>,
            ...w90.throughput.map(week => (
              <Text mono wrap="truncate-end">{`${week.week} ${'▇'.repeat(Math.round((week.issues + week.pulls) * width / top)).padEnd(width)} ${week.issues} issues · ${week.pulls} PRs`}</Text>
            )),
          ]
        },
      },
    ]
    const tab = chosenView.startsWith('tab:') ? tabs.find(one => `tab:${one.id}` === chosenView) : undefined

    const today = new Date(state.refreshedAt).toISOString().slice(0, 10)
    const openRow = await read($, folded)
    // A rounded dim card on Desktop, as in the list; the other surfaces draw the same lines without a border.
    const card = isDesktop ? { borderStyle: 'round' as const, borderDimColor: true } : {}
    const toggle = (id: string) => void update($, folded, now => (now === id ? '' : id))

    /**
     * Needs attention in three areas, as on the page: unmanaged risks (covered ones only counted), due activities (late in red, then the
     * next days, then the open retro actions), issues to manage (blockers, WIP over the limit, one count line per issue group). Each
     * area counts its lines; a clean one says so in a dim footnote.
     */
    const getAttentionAreas = () => {
      const risks = getUnmanagedRisks(p.risks)
      const covered = getCoveredRiskCount(p.risks)
      const due = getDueActions(log, today)
      const groups = getIssueGroups(p.forgeIssues, today)
      const red = (text: string) => ({ text, color: 'red' })
      const plain = (text: string) => ({ text, color: undefined })
      const coveredText = covered ? `${covered} covered ${covered === 1 ? 'risk waits' : 'risks wait'} for your closure` : ''
      return [
        {
          id: 'risks', label: 'Unmanaged risks', clean: coveredText || 'No high open risk without an adequate response.',
          lines: risks.map(risk => red(`${risk.id} [${risk.score}] ${risk.title} · ${getRiskState(risk)}`)),
          extra: coveredText,
        },
        {
          id: 'due', label: 'Due activities', clean: `Nothing late or due in the next ${SOON_DAYS} days.`, extra: '',
          lines: [
            ...(p.nextReport.isOverdue ? [red(`highlight report overdue (${p.nextReport.due})`)] : []),
            ...(p.iteration?.isOverdue ? [red(`Iteration ${p.iteration.number} past its end (${p.iteration.end})`)] : []),
            ...due.overdue.map(one => red(`${one.id} ${one.text}${one.owner ? ` · ${one.owner}` : ''} · due ${one.due} · ${getDaysBetween(one.due, today)} d late`)),
            ...due.soon.map(one => plain(`${one.id} ${one.text}${one.owner ? ` · ${one.owner}` : ''} · due ${one.due}`)),
            ...openActions.map(one => plain(`${one.id} ${one.text}${one.issue === null ? '' : ` #${one.issue}`}`)),
          ],
        },
        {
          id: 'issues', label: 'Issues to manage', clean: 'No blocker, no WIP over the limit, no issue to triage.', extra: '',
          lines: [
            ...getOpenBlockers(p).map(({ wp, sha, text }) => red(`${wp} ${sha} ${text}`)),
            ...p.team.filter(member => member.isOverLimit).map(member => red(getWipText(member))),
            ...(groups.notReady.length ? [plain(`${groups.notReady.length} in progress, not ready`)] : []),
            ...(groups.toTriage.length ? [plain(`${groups.toTriage.length} to triage: no assignee, no milestone`)] : []),
            ...(groups.untouched.length ? [plain(`${groups.untouched.length} untouched for ${UNTOUCHED_DAYS}+ days`)] : []),
          ],
        },
      ]
    }

    /** A count badge: a coloured background on Desktop, the coloured number elsewhere. */
    const getBadge = (count: number | string, color?: string) => isDesktop
      ? <Text size="footnote" weight="semibold" color={color ? 'white' : undefined} backgroundColor={color ?? 'gray'}>{` ${count} `}</Text>
      : <Text color={color}>{String(count)}</Text>

    /** One foldable row: dot, label, badge, ▸/▾; unfolded, its lines below. A row with nothing to show is a dim ✓ with its footnote. */
    const getFoldRow = (id: string, label: string, count: number, color: string | undefined, body: () => unknown, clean = '') => {
      if (!count) {
        return (
          <Box key={`row:${id}`} flexDirection="row" columnGap={1} alignItems="center" {...card}>
            <Text color="green">✓</Text>
            <Text dimColor>{label}</Text>
            {clean !== '' && <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{clean}</Text></Box>}
          </Box>
        )
      }
      const isOpen = openRow === id
      return (
        <Box key={`row:${id}`} flexDirection="column" {...card}>
          <Box flexDirection="row" columnGap={1} alignItems="center">
            {color !== undefined && <Text color={color}>●</Text>}
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{label}</Text></Box>
            {getBadge(count, color)}
            <Button key={`fold:${id}`} plain onPress={() => toggle(id)}>{isOpen ? '▾' : '▸'}</Button>
          </Box>
          {isOpen && <Box flexDirection="column" paddingLeft={2}>{body()}</Box>}
        </Box>
      )
    }

    /** A thin bar on Desktop, `▓░` text elsewhere. */
    const getBar = (done: number, total: number, noun: string, options: { width?: number; color?: string; alt?: string } = {}) =>
      Svg ? <Svg {...getProgressSvg(done, total, noun, { height: 4, ...options })} /> : <Text mono>{getTextBar(done, total)}</Text>

    const stageDays = getStageDays(p, today)
    const stageTitle = p.stage.current === null ? 'No stage' : `Stage ${p.stage.current}${p.stage.name ? ` · ${p.stage.name}` : ''}`
    const daysText = stageDays ? `day ${stageDays.day} of ${stageDays.total}` : ''
    const hero = (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1} alignItems="center">
          <Text color={LIGHT_COLOR[p.light]}>●</Text>
          <Text size="title" weight="semibold" bold={!isDesktop}>{p.name || p.path}</Text>
          <Box flexShrink={1} minWidth={0}>
            <Text size="footnote" dimColor wrap="truncate-end">{[p.code, p.profile, p.status].filter(Boolean).join(' · ')}</Text>
          </Box>
        </Box>
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text size="footnote" weight="semibold" bold={!isDesktop}>{stageTitle}</Text>
          <Text size="footnote" dimColor>{[getStageSpan(p), Svg ? '' : daysText].filter(Boolean).join(' · ')}</Text>
        </Box>
        {Svg && stageDays && (
          <Box flexDirection="row" columnGap={1} alignItems="center">
            <Svg {...getProgressSvg(stageDays.day, stageDays.total, 'days', { width: DAYS_BAR, height: 4, color: SVG_COLOR.progress, alt: `${daysText} of the stage` })} />
            <Text size="caption" dimColor>{daysText}</Text>
          </Box>
        )}
        {p.iteration && (
          <Text size="footnote" color={p.iteration.isOverdue ? 'red' : undefined} dimColor={!p.iteration.isOverdue} wrap="truncate-end">
            {`Iteration ${p.iteration.number} · ${p.iteration.done}/${p.iteration.planned} WPs · ends ${p.iteration.end || '—'} · ${p.iteration.goal}`}
          </Text>
        )}
        {p.errors.map(error => <Text color="red" wrap="truncate-end">{error}</Text>)}
      </Box>
    )

    // Four tiles in a row: bordered boxes on Desktop, a wrapping line of labelled figures elsewhere. Red is the value's, never the border's.
    const tiles = (
      <Box flexDirection="row" columnGap={isDesktop ? 1 : 3} flexWrap={isDesktop ? undefined : 'wrap'}>
        {getTiles(p).map(tile => isDesktop ? (
          <Box key={`tile:${tile.id}`} flexDirection="column" width="25%" flexShrink={1} minWidth={0} {...card}>
            <Text size="caption" dimColor>{tile.label}</Text>
            <Text size="heading" weight="semibold" color={tile.isRed ? 'red' : undefined} wrap="truncate-end">{tile.value}</Text>
            {tile.bar && getBar(tile.bar.done, tile.bar.total, tile.bar.noun, { width: TILE_BAR, color: tile.isRed ? SVG_COLOR.failed : undefined })}
            {tile.caption !== '' && <Text size="caption" color={tile.isRed ? 'red' : undefined} dimColor={!tile.isRed}>{tile.caption}</Text>}
          </Box>
        ) : (
          <Box key={`tile:${tile.id}`} flexDirection="row" columnGap={1}>
            <Text dimColor>{tile.label}</Text>
            {tile.bar && <Text mono>{getTextBar(tile.bar.done, tile.bar.total).split(' ')[0]}</Text>}
            <Text color={tile.isRed ? 'red' : undefined}>{[tile.value, tile.caption].filter(Boolean).join(' ')}</Text>
          </Box>
        ))}
      </Box>
    )

    // Overview, Board, Team, Work, then the rest: a More select on Desktop, buttons elsewhere. No counts in the labels.
    const moreTabs = MORE_TABS.flatMap(id => tabs.filter(one => one.id === id))
    const isOverview = !tab && !theme
    const tabButton = (id: string, label: string, isOn: boolean) => (
      <Button key={`tab:${id}`} variant={isOn ? 'primary' : 'secondary'} onPress={() => show(id === 'recap' ? '' : `tab:${id}`)}>{label}</Button>
    )
    const nav = (
      <Box flexDirection="row" columnGap={1} flexWrap={isDesktop ? undefined : 'wrap'} alignItems="center">
        {tabButton('recap', 'Overview', isOverview)}
        {FIXED_TABS.map(([id, label]) => tabButton(id, label, tab?.id === id))}
        {isDesktop && 'Select' in elements
          ? (
            <elements.Select
              key="tab:more"
              label="More"
              options={moreTabs.map(one => ({ value: one.id, label: one.label }))}
              value={moreTabs.some(one => one === tab) ? tab!.id : undefined}
              onSelect={(value: string) => show(`tab:${value}`)}
            />
          )
          : moreTabs.map(one => tabButton(one.id, one.label, tab === one))}
      </Box>
    )

    const getTolerance = (t: Project['tolerances'][number]) =>
      t.limit != null ? `${t.area} ${t.used}/${t.limit}${t.unit === 'hours' ? 'h' : ` ${t.unit}`}` : t.area
    const areas = getAttentionAreas()
    const overview = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text weight="semibold" bold>Needs attention</Text>
          <Box flexDirection="column" gap={isDesktop ? 0 : undefined}>
            {areas.map(area => getFoldRow(area.id, area.label, area.lines.length, area.lines.some(line => line.color === 'red') ? 'red' : 'yellow', () => [
              ...area.lines.map(line => <Text size="footnote" color={line.color} wrap="truncate-end">{line.text}</Text>),
              ...(area.extra ? [<Text size="footnote" dimColor>{area.extra}</Text>] : []),
            ], area.clean))}
          </Box>
        </Box>
        <Box flexDirection="column">
          <Text weight="semibold" bold>{`Work themes · ${themes.length}`}</Text>
          {themes.length === 0 && (
            <Text dimColor wrap="truncate-end">No work package linked: run /pm-link in the project's repo to see phases, commits and pull requests.</Text>
          )}
          {themes.map(({ id, title, delivery }) => {
            const { summary, forge, phases } = delivery!
            const items = getItemProgress(forge)
            const count = summary.total ? `${summary.done}/${summary.total}` : items ? `${items.done}/${items.total}` : ''
            return (
              <Box key={`wt:${id}`} flexDirection="row" columnGap={1} alignItems="center" {...card}>
                {phases.length > 0 && (Svg ? <Svg {...getSegmentSvg(phases.map(phase => phase.state))} /> : getPhaseBar(phases))}
                <Text size="footnote" dimColor>{id}</Text>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Button key={`theme:${id}`} plain onPress={() => show(`theme:${id}`)}><Text wrap="truncate-end">{title || id}</Text></Button>
                </Box>
                {forge?.isReadyToClose && <Text color="green" size="footnote">ready to close</Text>}
                {count !== '' && <Text size="footnote" dimColor>{count}</Text>}
                <Text dimColor>›</Text>
              </Box>
            )
          })}
        </Box>
        {p.unthemedNotes.length > 0 && getFoldRow('notes', 'Notes without a work theme', p.unthemedNotes.length, undefined, () => p.unthemedNotes.map(note => getNoteLine(note, true)))}
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text size="footnote" dimColor>Tolerances</Text>
          {p.tolerances.length === 0 && <Text size="footnote" dimColor>none set</Text>}
          {p.tolerances.map(t => <Text size="footnote" color={LIGHT_COLOR[t.light]}>{`● ${getTolerance(t)}`}</Text>)}
        </Box>
      </Box>
    )

    /**
     * The work theme: head (id, title, a chip line, the status actions and Open file), the phases as a timeline with only the current
     * one's outcome, the forge items with the open ones listed and the closed folded, then the commits and notes folded in one row.
     */
    const getThemePanel = ({ id, title, status, delivery, path }: WorkPackage) => {
      const one = delivery!
      const milestone = one.forge?.milestone
      const chips = [
        one.issue === null ? '' : `#${one.issue}${one.forge?.issue ? ` · ${one.forge.issue.state}` : ''}`,
        milestone ? [`${milestone.title} ${milestone.closed}/${milestone.open + milestone.closed}`, milestone.due && `due ${getShortDate(milestone.due)}`].filter(Boolean).join(' · ')
          : one.milestone && `milestone ${one.milestone}`,
        one.items?.length ? `items ${one.items.join(' ')}` : '',
      ].filter(Boolean)
      const done = one.phases.filter(phase => phase.state === 'done').length
      const current = /^Phase (\d+):/.exec(one.summary.current)?.[1]
      const forge = getForgeItems(one.forge)
      const total = forge ? forge.open.length + forge.closed.length : 0
      const commitCount = one.commits.length
      const blockers = [...one.commits.flatMap(commit => commit.notes), ...one.unlinkedNotes].filter(note => note.kind === 'blocker' && note.status === 'open').length
      const getItemLine = (item: ForgeItem, isClosed = false) => (
        <Box flexDirection="row" columnGap={1} alignItems="center" {...(isClosed ? {} : card)}>
          <Text color={item.state === 'open' ? (item.kind === 'pr' ? 'cyan' : 'yellow') : item.state === 'merged' ? 'green' : 'gray'}>●</Text>
          <Text size="footnote" dimColor>{getItemRef(item, item.kind)}</Text>
          <Box flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor={isClosed} wrap="truncate-end">{item.title}</Text></Box>
          <Text size="footnote" dimColor>{item.state}</Text>
        </Box>
      )
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            {p.errors.map(error => <Text color="red" wrap="truncate-end">{error}</Text>)}
            <Box flexDirection="row" columnGap={1} alignItems="center">
              <Text size="footnote" dimColor mono>{id}</Text>
              <Box flexShrink={1} minWidth={0}><Text size="heading" weight="semibold" bold={!isDesktop} wrap="truncate-end">{title || id}</Text></Box>
            </Box>
            <Box flexDirection="row" columnGap={2} flexWrap="wrap">
              <Text size="footnote" color={WP_COLOR[status] ?? 'white'}>{`● ${status}`}</Text>
              {chips.map(chip => <Text size="footnote" dimColor>{chip}</Text>)}
              {(one.ref || one.branch) !== '' && <Text size="footnote" dimColor mono>{one.ref || one.branch}</Text>}
              {one.base !== '' && <Text size="footnote" dimColor>{`over ${one.base}`}</Text>}
            </Box>
            <Box flexDirection="row" columnGap={1} alignItems="center" marginTop={isDesktop ? 1 : 0}>
              {status === 'completed' && (
                <Button key={`archive:${id}`} variant="secondary" onPress={() => void editFromPane($, path, `Archive ${id}`, text => setWpStatus(text, id, 'archived'), getMilestoneNote(one.milestone))}>Archive</Button>
              )}
              {(status === 'in-progress' || status === 'authorized') && (
                <Button key={`complete:${id}`} variant="secondary" onPress={() =>
                  void editFromPane($, path, `Mark ${id} completed`, text => setWpStatus(text, id, 'completed'),
                    `A decision of the Project Board: apply only if the Board has taken it.${getMilestoneNote(one.milestone, ' ')}`)}>
                  Mark completed
                </Button>
              )}
              {(status === 'in-progress' || status === 'authorized') && <Text size="footnote" dimColor>Board decision</Text>}
              <Box flexGrow={1} />
              <Button key={`file:${id}`} variant="secondary" onPress={() => void openFile($, path)}>Open file</Button>
            </Box>
          </Box>
          <Box flexDirection="column">
            <Box flexDirection="row" columnGap={1} alignItems="center">
              <Text weight="semibold" bold>Phases</Text>
              {one.phases.length > 0 && <Text size="footnote" dimColor>{`${done} of ${one.phases.length} done`}</Text>}
              {!Svg && one.phases.length > 0 && getPhaseBar(one.phases)}
            </Box>
            {Svg && one.phases.length > 0 && <Svg {...getSegmentSvg(one.phases.map(phase => phase.state))} />}
            {one.phases.length === 0 && <Text size="footnote" dimColor>{one.ref ? 'No phased plan on the branch.' : one.branch ? 'Branch not read.' : 'No branch linked.'}</Text>}
            {one.objective && <Text size="footnote" dimColor wrap="wrap">{one.objective}</Text>}
            {one.phases.map(phase => {
              const isLoud = phase.state === 'in-progress' || phase.state === 'failed' || phase.state === 'blocked'
              const isCurrent = String(phase.number) === current
              return (
                <Box key={`phase:${phase.number}`} flexDirection="column" {...card}>
                  <Box flexDirection="row" columnGap={1} alignItems="center">
                    <Text color={PHASE_COLOR[phase.state]} dimColor={phase.state === 'todo'}>{PHASE_GLYPH[phase.state]}</Text>
                    <Box flexGrow={1} flexShrink={1} minWidth={0}>
                      <Text weight={isCurrent ? 'semibold' : undefined} dimColor={!isLoud} wrap="truncate-end">{`${phase.number} · ${phase.title}`}</Text>
                    </Box>
                    {isLoud && <Text size="footnote" color={PHASE_COLOR[phase.state]}>{phase.state}</Text>}
                  </Box>
                  {isCurrent && phase.outcome && <Box paddingLeft={2}><Text size="footnote" dimColor wrap="wrap">{phase.outcome}</Text></Box>}
                </Box>
              )
            })}
          </Box>
          {forge && total > 0 && (
            <Box flexDirection="column">
              <Box flexDirection="row" columnGap={1} alignItems="center">
                <Text weight="semibold" bold>Forge</Text>
                <Text size="footnote" dimColor>{`${forge.closed.length} of ${total} closed`}</Text>
                {one.forge?.isReadyToClose && <Text size="footnote" color="green">ready to close</Text>}
              </Box>
              {getBar(forge.closed.length, total, 'forge items', { width: TILE_BAR * 2, alt: `${forge.closed.length} of ${total} forge items closed` })}
              {forge.open.map(item => getItemLine(item))}
              {forge.closed.length > 0 && (
                <Box key="row:closed" flexDirection="column" {...card}>
                  <Box flexDirection="row" columnGap={1} alignItems="center">
                    <Button key="fold:closed" plain onPress={() => toggle('closed')}>{openRow === 'closed' ? '▾' : '▸'}</Button>
                    <Text size="footnote" dimColor>{`${forge.closed.length} closed`}</Text>
                  </Box>
                  {openRow === 'closed' && <Box flexDirection="column" paddingLeft={2}>{forge.closed.map(item => getItemLine(item, true))}</Box>}
                </Box>
              )}
            </Box>
          )}
          {(commitCount > 0 || one.unlinkedNotes.length > 0) ? (() => {
            const isOpen = openRow === 'commits'
            return (
              <Box key="row:commits" flexDirection="column" {...card}>
                <Box flexDirection="row" columnGap={1} alignItems="center">
                  <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">Commits and notes</Text></Box>
                  <Text size="footnote" dimColor>{`${commitCount} ${commitCount === 1 ? 'commit' : 'commits'}`}</Text>
                  {blockers > 0 && (isDesktop
                    ? <Text size="footnote" weight="semibold" color="white" backgroundColor="red">{` ${blockers} ${blockers === 1 ? 'blocker' : 'blockers'} `}</Text>
                    : <Text color="red">{`${blockers} ${blockers === 1 ? 'blocker' : 'blockers'}`}</Text>)}
                  <Button key="fold:commits" plain onPress={() => toggle('commits')}>{isOpen ? '▾' : '▸'}</Button>
                </Box>
                {isOpen && (
                  <Box flexDirection="column" paddingLeft={2}>
                    {one.commits.map(commit => (
                      <Box key={`commit:${commit.sha}`} flexDirection="column">
                        <Text mono wrap="truncate-end">{`${commit.short} ${commit.subject}`}</Text>
                        {commit.notes.map(note => getNoteLine(note))}
                      </Box>
                    ))}
                    {one.unlinkedNotes.length > 0 && (
                      <Text size="footnote" dimColor>{one.ref ? 'Notes on commits not on the branch' : 'Branch not read'}</Text>
                    )}
                    {one.unlinkedNotes.map(note => getNoteLine(note, true))}
                  </Box>
                )}
              </Box>
            )
          })() : <Text size="footnote" dimColor>No commit on the branch.</Text>}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between" columnGap={1}>
          <Box flexDirection="row" columnGap={1} alignItems="center" flexShrink={1} minWidth={0}>
            <Button key="back" plain onPress={() => select('')}><Text size="footnote" dimColor>Projects</Text></Button>
            <Text size="footnote" dimColor>›</Text>
            {theme
              ? <Button key="tab:recap" plain onPress={() => show('')}><Text size="footnote" dimColor wrap="truncate-end">{p.name || p.path}</Text></Button>
              : <Text size="footnote" weight="semibold" wrap="truncate-end">{p.name || p.path}</Text>}
            {theme && <Text size="footnote" dimColor>›</Text>}
            {theme && <Text size="footnote" weight="semibold">{theme.id}</Text>}
          </Box>
          <Box flexDirection="row" columnGap={1}>
            <Button key="session" variant="secondary" onPress={() => void openSession($, p)}>💬</Button>
            <Button key="refresh" variant="secondary" onPress={() => void reload($, true)}>{state.isLoading ? '…' : '🔄'}</Button>
            <Button key="browser" variant="secondary" onPress={() => void openBoard($)}>🌐</Button>
          </Box>
        </Box>
        {theme ? getThemePanel(theme) : [hero, tiles, nav, tab ? <Box flexDirection="column">{tab.render()}</Box> : overview]}
      </Box>
    )
  })
}
