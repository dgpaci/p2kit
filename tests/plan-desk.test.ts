import { expect, test } from 'claude-code/testing'

import { renderBoard } from '../hooks/board'
import type { Project } from '../types'

const PROJECT: Project = {
  path: '/p', name: 'Portal', code: 'PORTAL', profile: 'standard', status: 'delivery',
  stage: { current: 2, name: 'Build', start: '2026-10-01', plannedEnd: '' },
  roles: [], team: [], milestones: [], forgeIssues: [], forgePulls: [], flow: null, tolerances: [], light: 'green', progress: { done: 0, total: 0 }, highRisks: 0, openIssues: 0,
  nextReport: { due: '', isOverdue: false },
  documents: [], workPackages: [], risks: [], issues: [], approvals: [], openBlockers: 0, unthemedNotes: [], errors: [],
}

// The test sandbox forbids new Function: the page script is read as text.
const script = () => {
  const page = renderBoard({ projects: [PROJECT], refreshedAt: 0, errors: [] })
  return page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>'))
}

test('a work theme links its body, the plan, as a document', () => {
  const body = script().split('function themePanel(p, w) {')[1].split('\nfunction ')[0]
  expect(body).toContain("docLink(w.path, 'Plan'), statusAction(p, w)")
})

test('a work package without a theme opens its body as a document from the Work packages tab', () => {
  expect(script()).toContain("w.delivery ? link(w.id, p.path + '/theme/' + w.id) : docLink(w.path, w.id)")
})
