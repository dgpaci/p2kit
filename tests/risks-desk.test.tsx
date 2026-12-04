import { expect, mock, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import { buildProject } from '../hooks/project'

const NOW = Date.parse('2026-11-23T12:00:00Z')
const RISKS = `risks:
  - { id: R-001, title: Branch staff keep the old procedure, probability: medium, impact: high, status: open, response: reduce, response_actions: "advance circular, inline manuals", verdict: adequate, verdict_reason: "cuts the cause" }
  - { id: R-002, title: Provider late, probability: high, impact: high, status: open, response: accept, response_actions: "we wait", verdict: not-adequate, verdict_reason: "nobody watches the date" }
  - { id: R-003, title: Email pricing, probability: low, impact: medium, status: open }
  - { id: R-004, title: Old server, probability: high, impact: high, status: closed, response: avoid, response_actions: "moved", verdict: adequate }
`
const FILES: Record<string, string> = {
  '/h/.config/p2kit/projects.yaml': 'projects:\n  - path: /t/portal\n',
  '/t/portal/.pm/project.yaml': 'name: Portal\nstage: { current: 2, name: Build, start: 2026-10-01 }\n',
  '/t/portal/.pm/registers/risks.yaml': RISKS,
}
const PANE = {
  plugin: 'p2kit',
  component: 'Pane',
  requestId: 'p2kit-desk',
  surface: 'desktop',
  props: { title: 'Project desk', isFocused: false, bodyColumns: 160, placement: 'dock', scroll: { offset: 0, bodyRows: 120 }, view: {} },
} as const
const RUN = { command: 'pm-desk', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as const

test('the desk shows each risk with its response and verdict, and only the uncovered ones in Needs attention', async ($, on) => {
  // Needs attention, page and pane (issue #115): Unmanaged risks lists every high open risk (score 6 or more) without an adequate response,
  // red, by score, "<id> [<score>] <title> · <state>"; the state is "no response", "response not assessed" or "response not adequate: <reason>".
  // A covered risk is only counted: "<n> covered risk(s) wait(s) for your closure".
  // The Risks section of the Registers tab: columns Risk, P × I, Response, Verdict, Status on the page. In the pane (issue #122) each open
  // risk is a score badge (red: 6 or more and not covered; amber from 3; green below), id, title and `covered` / `uncovered` / the response
  // type or `no response`, then its response line, red only for that red risk; the closed ones are folded behind `<n> closed`.
  // The register's skill is /pm-risk. A closed risk never shows in Needs attention.
  const project = buildProject({ path: '/t/portal', project: FILES['/t/portal/.pm/project.yaml'], products: [], workPackages: [], risks: RISKS }, '2026-11-23')
  const page = renderBoard({ projects: [project], refreshedAt: NOW, errors: [] })
  const data = JSON.parse(page.slice(page.indexOf('<script type="application/json" id="data">') + 42, page.indexOf('</script>')))
  expect(data.projects[0].risks[1]).toMatchObject({ responseActions: 'we wait', verdict: 'not-adequate', verdictReason: 'nobody watches the date' })
  const script = page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
  expect(script).toContain("const isCovered = r => !!r.responseActions && r.verdict === 'adequate'")
  expect(script).toContain("p.risks.filter(r => isOpen(r.status) && r.score >= 6 && !isCovered(r)).sort((a, b) => b.score - a.score)")
  expect(script).toContain("const covered = p.risks.filter(r => isOpen(r.status) && isCovered(r)).length")
  expect(script).toContain("attentionRow([el('span', { className: 'err', textContent: r.id + ' [' + r.score + '] ' + r.title })], riskState(r))")
  for (const label of ["'no response'", "'response adequate: confirm the closure'", "'response not adequate'", "'response not assessed'", "'✔ adequate'", "'✘ not adequate'"]) {
    expect(script).toContain(label)
  }
  expect(script).toContain("tableOf(['', 'Risk', 'P × I', 'Response', 'Verdict', 'Status'], openFirst(p.risks).map(riskRow))")
  expect(script).toContain("' open', '/pm-risk',")
  expect(script).not.toContain('${')

  // The pane, from a real read.
  mock.store(on)
  const clock = mock.clock(on)
  await clock.set(NOW)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', () => ({ value: '/h' }))
  on('fs.exists', (_, e) => ({ value: e.path in FILES }))
  on('fs.read', (_, e) => ({ value: FILES[e.path] ?? '' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.command.run(RUN)

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'open:/t/portal' })
  await ui.press({ key: 'fold:risks' })
  expect((await ui.find({ type: 'Text', text: 'R-002 [9] Provider late · response not adequate: nobody watches the date' }))?.props.color).toBe('red')
  // A low risk stays out of Needs attention, and the register shows it green, without a response.
  expect(await ui.find({ type: 'Text', text: /^R-003 \[2\] Email pricing · / })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^R-001 \[6\] Branch staff keep the old procedure · / })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: '1 covered risk waits for your closure' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^R-004 \[9\] Old server · / })).toBeFalsy()

  await ui.select({ key: 'tab:more', value: 'registers' })
  expect((await ui.find({ type: 'Select', key: 'register' }))?.props.value).toBe('risks')
  expect((await ui.find({ type: 'Text', text: /^ 9 $/ }))?.props.backgroundColor).toBe('red')
  expect((await ui.find({ type: 'Text', text: 'uncovered' }))?.props.color).toBe('red')
  expect((await ui.find({ type: 'Text', text: 'accept · we wait · ✘ not adequate · nobody watches the date' }))?.props.color).toBe('red')
  expect((await ui.find({ type: 'Text', text: /^ 6 $/ }))?.props.backgroundColor).toBe('yellow')
  expect((await ui.find({ type: 'Text', text: /^covered$/ }))?.props.color).toBe('green')
  expect((await ui.find({ type: 'Text', text: 'reduce · advance circular, inline manuals · ✔ adequate · cuts the cause' }))?.props.color).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^ 2 $/ }))?.props.backgroundColor).toBe('green')
  expect((await ui.find({ type: 'Text', text: /^no response$/ }))?.props.color).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Old server$/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: '1 closed' })).toBeTruthy()
  await ui.press({ key: 'fold:closed' })
  expect(await ui.find({ type: 'Text', text: /^Old server$/ })).toBeTruthy()
  await ui.unmount()
})
