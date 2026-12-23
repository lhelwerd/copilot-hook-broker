# copilot-hook-broker

A per-session broker that keeps language servers (LSP) and MCP servers 
running for [GitHub Copilot CLI hooks](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-hooks). 
Hook commands are short-lived processes, so the broker holds the servers 
open between tool calls and lets hooks query them over a Unix socket.

The included hooks report language server diagnostics for a file right after 
the agent edits or creates it, so the agent sees errors without running a 
separate linter.

## Install

Run `npm install`, then copy `hooks.json` to `~/.copilot/hooks/` with 
`$COPILOT_HOOK_DIR` replaced by the path of this repository.

## How it works

- `hooks/post-tool-use.js` starts the broker for the session if needed, then 
  asks it for diagnostics of the edited file and returns them as additional 
  context for the agent.
- `hooks/session-end.js` stops the broker. The broker also stops itself after 
  30 minutes without requests.
- The broker reads the language servers from the Copilot CLI's 
  `~/.copilot/lsp-config.json` and project `.github/lsp.json` files, and MCP 
  servers from the CLI's MCP configuration files.
- `~/.copilot/extra-lsp-config.json` adds fields the CLI doesn't know, such as 
  `rootMarkers` and `settings`, or servers left out of the CLI's file. It 
  follows `schemas/extra-lsp-config.schema.json`.
- Each server runs from the nearest directory above the file that holds one 
  of its root markers (`.git` by default), so it picks up that project's own 
  configuration.
- Files in temporary directories, the CLI's session state and `.idea` 
  directories are skipped.
- A recheck closes and reopens the file in its server, since some servers 
  (such as typescript-language-server) publish nothing when a file's 
  diagnostics don't change.
- The servers' stderr and log messages go to 
  `$XDG_STATE_HOME/copilot-hook-broker/<session id>.log` 
  (`~/.local/state/copilot-hook-broker/` by default). The broker removes its 
  log when it shuts down.

## License

The Copilot hook broker is licensed under the [MIT License](LICENSE).

Disclaimer: Some of the code was written using AI, see [AGENTS.md](AGENTS.md) 
for details.
