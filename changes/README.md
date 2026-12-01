# Notes files

A pull request that changes shipped code (`plugin/`, `src/`, `apps/` except
`apps/web`, `models/`) adds one file here and leaves the version alone.
`npm run versions:check` fails without it.

Name the file after the change, such as `changes/explorer-command.md`. Its
content is the entry for `CHANGELOG.md`: a `### Heading` and the text under it.

```markdown
### An explorer command

`vine explore` opens the graph in the browser. It needs no model key.
```

A note asks for a patch release. For a larger one, start the file with the
bump it needs, `minor` or `major`:

```markdown
---
bump: minor
---
### An explorer command

`vine explore` opens the graph in the browser. It needs no model key.
```

When notes reach `main`, the *version* workflow bumps the version by the
largest bump any note asks for. The bump moves the notes into `CHANGELOG.md`
under the new version, in file-name order, and deletes them from here. That
commit starts the release. To make the bump by hand, run
`npm run release:bump` in a pull request.

This README is not a note and is never gathered.
