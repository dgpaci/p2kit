// The checkout of a project hosted on the web desk: .pm/ holds only project.yaml, carrying the `hosted:` marker.
// Same text as tests/fixtures/hosted/.pm/project.yaml (a test cannot read a file: no fs in the test `$`).
export default `schema: 1
name: Customer portal
code: PORTAL
profile: light
status: delivery
stage: { current: 2, name: Build, start: 2026-10-01 }
hosted: {desk: https://desk.example.com/p/PORTAL, code: PORTAL, since: 2026-12-10}
`
