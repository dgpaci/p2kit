# Projects hosted on the web desk — the rule every skill follows

Before writing anything, a skill reads `.pm/project.yaml`. When it carries a `hosted:` map with a
`desk` URL (docs/pm-schema.md → *Hosted on the web desk*), the project's management data lives on
the web desk, not in this checkout:

- write nothing under `.pm/`, create no file there, and do not touch the forge on the skill's behalf;
- tell the user, in one or two lines, that the project is hosted on the web desk since `since`, and
  that the change is made there: the `desk` URL, or the `p2kit-desk` MCP tools when the session
  has them;
- do not read the desk's data to do the work here, and do not remove the marker: the project is
  brought back with **Bring back to .pm/** on its card in the project desk (docs/pm-schema.md →
  *Moving .pm/ to and from the web desk*), never by a skill.
