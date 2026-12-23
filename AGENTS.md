# Using agentic and generative AI in copilot-hook-broker

## Contributions

This is an open-source project. Contributions must be licensed properly:

- Code contributions must be licensed under the MIT License.
- If agentic AI uses output based on pre-existing content, avoid inclusion of 
  code and documentation that is not compatible with this license.

## Code locations

- `src` contains the broker daemon (`broker.js`), its socket client 
  (`client.js`), configuration loading (`config.js`) and the LSP and MCP 
  server wrappers.
- `hooks` contains the Copilot CLI hook entrypoints; `hooks.json` registers 
  them.
- `schemas` contains JSON schemas for configuration files the broker reads.
- `tests` contains test files (named `*.test.mjs`) for modules from `src`.
- `.idea` is ignored and holds local planning notes.

## Testing

- Use `npm test` to run the tests from the `tests` directory.
- Use `npm run coverage` for TAP output and JUnit XML and coverage LCOV files.
- The hooks skip files in temporary directories (the CLI's `TMPDIR` and 
  `/tmp`), `~/.copilot/session-state` and `.idea` directories. To try out 
  the hooks by hand on such files, set `COPILOT_HOOK_BROKER_EXCLUDE` to a 
  colon-separated list of directories that replaces all these exclusions 
  (empty to exclude none).
- Tests that need a language server use the real `yaml-language-server` 
  devDependency, not a fake server.

## Code style

- Use ES modules and Node.js built-ins before adding dependencies.
- Keep hooks quick to exit when a file needs no diagnostics, since they run 
  after every matching tool call.

## Commits and releases

- Use [Conventional Commits](https://www.conventionalcommits.org/) messages: 
  `fix:` (patch release), `feat:` (minor), and `feat!:` or a `BREAKING CHANGE:` 
  footer (major). Use `chore(docs):`, `chore(test):` and similar scoped `chore:` 
  types for changes that must not trigger a release.
- Releases are computed from these messages by CI, so keep each commit to one 
  logical change with an accurate commit type and description.
- A release publishes `schemas/*.json` to GitHub Pages for validating JSON 
  configuration files, so use `feat:` for schema changes.
- Work on a feature branch and open a pull request; commits are squash 
  merged into `main`.
