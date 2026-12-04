import { expect, mock, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject } from '../hooks/project'

const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /t/plain\n  - path: /t/other\n',
  '/t/plain/.pm/project.yaml': 'name: Plain\n',
  '/t/other/.pm/project.yaml': 'name: Other\n',
}
// The test sandbox forbids new Function: the page script is read as text.
const script = () => {
  const page = renderBoard({ projects: [buildProject({ path: '/t/plain', project: FILES['/t/plain/.pm/project.yaml'], products: [], workPackages: [] }, '2026-11-27')], refreshedAt: 0, errors: [] })
  return page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
}
const bodyOf = (code: string, start: string) => code.split(start)[1].split('\n}\n')[0]

test('each contextual button sits by what it acts on and opens its dialog', () => {
  // wf:contract: Small `act` buttons (issue #94): Log by the Daily log, + problem by Problems, + risk by Risks, Iterate by Iterations
  // wf:contract: (next to the register's title, or its name on the Empty line), + document on the Documents tab, + report in the Next
  // wf:contract: report card; each opens its dialog.
  const code = script()
  expect(code).toContain("const contextButton = (label, title, open) => el('button', { className: 'act'")
  for (const [id, label, dialog] of [['risks', '+ risk', 'riskDialog'], ['problems', '+ problem', 'problemDialog'], ['iterations', '+ iteration', 'iterateDialog'], ['log', '+ log', 'logDialog']]) {
    expect(code).toContain(`  ${id}: p => contextButton('${label}', `)
    expect(code).toContain(`() => ${dialog}(p)),`)
  }
  expect(bodyOf(code, 'function registers(p) {')).toContain('title.append(action)')
  expect(bodyOf(code, 'function registers(p) {')).toContain("r[1] + ' (' + r[4] + ')', registerAction(p, r[0])")
  expect(bodyOf(code, 'function documents(p) {')).toContain("contextButton('+ document', ")
  expect(bodyOf(code, 'function recap(p) {')).toContain("card('Next report', el('span', {}, p.nextReport.due || '—', contextButton('+ report', ")
  expect(code).not.toContain('${')
})

test('a dialog the helper writes talks with Claude on Preview; the others, or no helper, open Claude with the skill', () => {
  // wf:contract: Issue #104 (replaces #95's Draft with Claude): + issue, + risk, + problem and + log carry talk { target, read }; with
  // wf:contract: canWrite(p) (helper running, .pm/ not read from git) their only action is Preview, which opens the conversation. Without
  // wf:contract: it, and on + document, + report and + iteration, formDialog adds an `Open in Claude` link built with skillLink(p, <skill>,
  // wf:contract: <args from the fields>), and Preview only where the dialog has a helper request.
  const code = script()
  expect(code).toContain('const canWrite = p => Boolean(server) && !p.pmRef')
  expect(bodyOf(code, 'function claudeLink(p, skill, args) {')).toContain("textContent: 'Open in Claude'")
  expect(bodyOf(code, 'function claudeLink(p, skill, args) {')).toContain('a.href = skillLink(p, skill, args())')
  const form = bodyOf(code, 'function formDialog(')
  expect(form).toContain('if (talk && canWrite(p)) {')
  expect(form).toContain('const start = () => talkDialog(p, title, talk)')
  expect(form).toContain("openDialog(title, ...body, buttons(closeButton('Cancel'), el('button', { className: 'primary', textContent: 'Preview',")
  expect(form).toContain('const writes = Boolean(request) && canWrite(p)')
  expect(form).toContain("claudeLink(p, skill, args), writes ? el('button', { className: 'primary', textContent: 'Preview'")
  expect(code).not.toContain('Draft with Claude')
  expect(code).not.toContain("'/draft'")
  for (const [name, skill, target] of [['logDialog', 'pm-log', 'log'], ['problemDialog', 'pm-problem', 'problem'], ['riskDialog', 'pm-risk', 'risk'], ['issueDialog', 'pm-issue', 'issue']]) {
    const body = bodyOf(code, `function ${name}(p`)
    expect(body).toContain(`'${skill}'`)
    expect(body).toContain(`{ target: '${target}', read: () => `)
  }
  for (const [name, skill] of [['documentDialog', 'pm-document'], ['reportDialog', 'pm-report'], ['iterateDialog', 'pm-iterate']]) {
    const body = bodyOf(code, `function ${name}(p`)
    expect(body).toContain(`'${skill}'`)
    expect(body).not.toContain('target:')
    expect(body).toMatch(/, null, \w+\)$/)
  }
  // The + issue dialog no longer links pm-issue in its text: Open in Claude does.
  expect(code).not.toContain('draft it with pm-issue')
  // The dialog fields the user agreed on; + log opens on update log, which hides the entry's fields.
  expect(code).toContain("const LOG_ENTRY_KINDS = ['decision', 'action', 'problem', 'event', 'note']")
  expect(bodyOf(code, 'function logDialog(p')).toContain("el('select', {}, el('option', { value: 'update', textContent: 'update log' }), ...choices(LOG_ENTRY_KINDS))")
  expect(bodyOf(code, 'function logDialog(p')).toContain('textRow.hidden = isUpdate()')
  expect(code).toContain("const DOCUMENT_TYPES = ['Exception Report', 'Checkpoint Report', 'End Stage Report', 'End Project Report', 'Lessons Report', 'Free document']")
  for (const field of ["formRow('Cause', cause)", "formRow('Probability', probability)", "formRow('Impact', impact)", "formRow('Owner', owner)", "formRow('Response', response)", "formRow('Actions', actions)"]) {
    expect(bodyOf(code, 'function riskDialog(p')).toContain(field)
  }
  expect(bodyOf(code, 'function iterateDialog(p')).toContain("formRow('Work packages', wps)")
})

test('the conversation relays Claude, asks with buttons and writes a proposal only on Yes, through the desk', () => {
  // wf:contract: talkDialog starts a session on /session with { project, target, fields }, long-polls its events and renders them;
  // wf:contract: a proposal card writes on `Yes, write it` by posting its request to /action or /timesheet, then sends the verdict;
  // wf:contract: No sends the verdict with the reason typed. Closing or replacing the dialog closes the session.
  const code = script()
  const talk = bodyOf(code, 'async function talkDialog(p, title, talk) {')
  expect(talk).toContain("talkPost({ op: 'start', project: p.path, target: talk.target, fields: talk.read() })")
  expect(talk).toContain("talkPost({ op: 'poll', id, after })")
  expect(talk).toContain("talkPost({ op: 'say', id, text })")
  expect(talk).toContain("if (e.signIn) add(tokenForm(() => talkDialog(p, title, talk)))")
  expect(bodyOf(code, 'function questionCard(id, e) {')).toContain("talkPost({ op: 'answer', id, question: e.id, answers })")
  const card = bodyOf(code, 'function proposalCard(id, e) {')
  expect(card).toContain("textContent: 'Yes, write it'")
  expect(card).toContain("post(e.request, e.route === 'timesheet' ? '/timesheet' : '/action')")
  expect(card).toContain("talkPost({ op: 'verdict', id, proposal: e.id, ok, note: text })")
  expect(card).toContain("settle(false, note.value.trim())")
  // wf:contract: a proposal numbered after an open one of its register (queued) cannot be written until that one has its answer.
  expect(card).toContain("if (e.queued) Object.assign(yes, { disabled: true, title: 'Answer the proposal above first: this one is numbered after it' })")
  expect(code).toContain("const endTalk = () => { const id = talking; talking = null; return id ? post({ op: 'close', id }, '/session').catch(() => {}) : Promise.resolve() }")
  expect(bodyOf(code, 'function closeDialog() {')).toContain('endTalk()')
  expect(bodyOf(code, 'function openDialog(title, ...content) {')).toContain('endTalk()')
})

test('an open dialog holds the reload a new version of the desk asks for, until it closes', () => {
  // wf:contract: a desk written by another version of p2kit (another session) never reloads the page under an open dialog:
  // wf:contract: the reload waits for the dialog to close, and the conversation is closed before the page goes.
  const code = script()
  const redraw = bodyOf(code, 'async function redrawFresh(orReload) {')
  expect(redraw).toContain('if (dialogOpen) reloadOnClose = true')
  expect(redraw).toContain('else location.reload()')
  const close = bodyOf(code, 'function closeDialog() {')
  expect(close).toContain('const ending = endTalk()')
  expect(close).toContain('if (reloadOnClose) return void ending.then(() => location.reload())')
})

test('an empty Problems register points at /pm-problem, in the page and the pane', async ($, on) => {
  expect(script()).toContain("p => p.issues.filter(i => isOpen(i.status)).length + ' open', '/pm-problem',")
  mock.store(on)
  await mock.clock(on).set(Date.parse('2026-11-27T12:00:00Z'))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', () => ({ value: '/h' }))
  on('fs.exists', (_, e) => ({ value: e.path in FILES }))
  on('fs.read', (_, e) => ({ value: FILES[e.path] ?? '' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.command.run({ command: 'pm-desk', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 140 } })
  const ui = await $.ui.mount({
    plugin: 'p2kit', component: 'Pane', requestId: 'p2kit-desk', surface: 'desktop',
    props: { title: 'Project desk', isFocused: false, bodyColumns: 140, placement: 'dock', scroll: { offset: 0, bodyRows: 120 }, view: {} },
  })
  await ui.press({ key: 'open:/t/plain' })
  await ui.select({ key: 'tab:more', value: 'registers' })
  expect(await ui.find({ type: 'Text', text: /^Empty: .*Problems \(\/pm-problem\)/ })).toBeTruthy()
  await ui.unmount()
})
