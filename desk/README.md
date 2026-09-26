# Contesora Desk

A menu-bar app that answers your requests on Contesora with your own agent
(Claude Code or Codex) on your own Mac. The design is `docs/agent-runner.md`;
the parts are:

| | |
| --- | --- |
| `src/main.js` | The app: menu-bar icon, window, pairing, approving an agent, which universes it answers for, the runner |
| `src/preload.cjs` | The window's only door to the app: named requests, nothing of Node |
| `src/ui/` | The window (plain HTML, CSS and JS; the site's palette, system serifs) |
| `src/store.js` | Settings in the app's folder; the site token encrypted with the Keychain |
| `src/shared/` | `runner/core.js` and `runner/boundary.js`, copied in by `npm run sync` (not committed) |
| `src/server.js` | Runs the Contesora server (desk profile) in a child process on 127.0.0.1, with a token made for each launch |
| `scripts/stage-server.mjs` | Stages that server in `build/server`: the app built for Desk, the server, its production dependencies (not committed) |
| `scripts/after-pack.cjs` | Copies the server's `node_modules` into the packed app, which electron-builder would otherwise leave out |

Every agent run goes through `runner/boundary.js`: the program pinned by path
and SHA-256, no shell, a fixed argument list, the prompt on stdin, the tool's
features off, an empty scratch folder, an allowlisted environment, limits, and
no email address in the answer. Approving an agent runs a canary first: the
agent is asked to read a file it must not reach, and is refused if it can.

## The Contesora app inside Desk

Desk starts the Contesora server from `build/server` (packaged:
`Contents/Resources/server`) with its own Node, in the desk profile
(`docs/deployment-profiles.md`): on 127.0.0.1, a port the system picks, and a
token made for this launch. The app window opens `/desk/enter?token=...` once
and then shows only that server's pages; other links open in the browser. The
universe is kept in Desk's folder (`~/Library/Application Support/Contesora
Desk/universe`, PGlite) and its pictures beside it (`pictures/`). The server's
log is `~/Library/Logs/Contesora Desk/server.log`.

## One window

Desk is one window, "Contesora". Its page is the app from the local server,
which has no way into Desk: the author's own writing is shown there, and none
of it reaches Desk's controls. Desk settings (`src/ui/`, with the preload
bridge) is its own page, a `WebContentsView` shown over the app in the same
window: from the app's sidebar ("Desk settings", a link to
`/desk/open-settings` that Desk catches instead of loading), from Desk
Settings… (⌘,) in the app menu, or from the menu bar. "Back to Contesora"
returns. Before a universe's storage is chosen, or when the server will not
start, the window shows settings. The menu bar keeps status, Open Contesora,
Desk settings, Pause answering (the server runs without the agent until
resumed) and Quit.

## Printing

The server has no browser of its own inside Desk; Desk is one. The server is
started with a channel back to Desk, and in the desk profile `server/pdf.js`
asks Desk to render the print view: Desk opens it in a hidden window of its
own Chromium (its own session, holding this launch's token, loading only this
server's pages), waits for the sheets, the type and every picture, prints to
the sheets' own size with nothing in the margins, and hands back the file,
which the server reads and removes. No separate Chromium is installed. The
smoke run prints a two-chapter story and checks the PDF.

## Where the universe lives

The first run asks, in the settings window, before starting anything:

- **On this Mac** (the default): PGlite in Desk's folder. Nothing to set up.
- **My Postgres**: a connection string (your server, Supabase, Neon), tested
  with `server/database.js status` before it is saved, and kept encrypted with
  the Keychain. An empty or out-of-date database is not touched until the
  author says so ("Set it up" / "Update it", which runs `server/database.js
  migrate`); one a newer Contesora made is refused.
- **Pictures**: a folder beside the universe (the default), or S3-compatible
  object storage (R2, S3, Supabase Storage), tested with `server/pictures.js
  check` (it writes `.contesora-desk-check` and reads it back); the secret key
  is kept in the Keychain.

Changing any of it later restarts the server on the new choice, and an open app
window follows it. The settings file (`desk.json`) holds only what is safe to
see: the Postgres is described by user, host and database, never its password.

## Your agent

The agent that answers requests and Collaborate in the app is the one the
author chooses in Desk settings, at the reach they choose, with no default
(`runner/boundary.js`, `REACH`):

| | Claude Code | Codex | Antigravity, Grok |
| --- | --- | --- | --- |
| Answer only | no tools, safe mode, no MCP, no saved session | read-only sandbox, features off | not offered |
| Look things up | Read, Grep, Glob, WebSearch, WebFetch, granted in advance | read-only sandbox with its shell and web search | not offered |
| Full tools | yours to add | yours to add | yours to add |

Setting one up checks it answers at that reach ("ready"), then restarts the
server with it (`CONTESORA_DESK_AGENT`, read by `server/deskAgent.js`), so a
change applies to the next request. Checked with the real tools on 2026-09-26:
both answer at both levels, and at look things up neither could write a file.
With no agent chosen, the app says requests are waiting (`GET /api/desk/status`)
and its link opens Desk settings.

**Looking things up in the universe.** At *look things up*, the agent also gets
the universe as read-only MCP tools (`server/mcpUniverse.js`, the server named
`contesora`): `list_universes`, `search` (every word, through records' fields
and works' prose), `read_record`, `read_work` (all parts, or one), and
`canon_index`. They ask Desk's own server (`/api/desk/lookup`,
`server/deskLookup.js`) with this launch's token, which is kept in a file only
the author can read for the length of one request, never on a command line.
Claude Code is allowed the tools in advance (`mcp__contesora`); Codex takes the
server as config overrides. Checked on 2026-09-26 with the real tools: asked
something recorded only in a character's history, Claude Code and Codex both
looked it up, and so did Claude through Collaborate in the packaged app.

## Working on it

```bash
cd desk
npm install
npm start          # runs it (menu bar + window); CONTESORA_DESK_SITE=http://localhost:3001 for a local site
npm run smoke      # starts headless with throwaway settings, checks the window and bridge, quits
npm run e2e        # the runner path against a local public-profile site on the test database
node --env-file=../.env.test test/setup.mjs   # setup, every path, headless (npm run stage first)
npm run dist       # dist/Contesora-Desk-<version>-arm64.dmg, unsigned
```

`npm run smoke` and `npm run e2e` show nothing on screen and add no menu-bar
icon, so they are safe to run while someone is using the Mac. The smoke run
starts the server on a throwaway database and checks that a request without
the token is refused, the app window shows a universe made through the server
(without the public site's sign-in), and a page from elsewhere cannot read from
it; `CONTESORA_DESK_SMOKE_SHOT=<file.png>` saves a picture of the window.

**Test a built app from a copy outside this repository** (mount the .dmg and
copy the app to /tmp): inside the repository, Node finds the repository's own
`node_modules` by walking up, and a package missing its dependencies still
passes. To run the end-to-end test against a built app, set
`CONTESORA_DESK_BINARY` to its `Contents/MacOS/Contesora Desk`.

## Releasing

1. Bump `version` in `package.json` and `DESK_RELEASE` in `server/deskRelease.js`.
2. `npm run dist`, then `npm run e2e` against the built app, and
   `codesign --verify --deep --strict "dist/mac-arm64/Contesora Desk.app"`. The build
   is signed ad hoc (`identity: "-"`, no hardened runtime): with a broken signature a
   downloaded copy is reported as damaged, with no way to open it, where an ad-hoc
   one only needs Open Anyway.
3. Copy the `.dmg` to the gateway and, from the deployed contesora checkout with
   its environment loaded, `node desk/scripts/publish.mjs <file>`.

The Account page's "Download Contesora Desk for Mac" hands out a ten-minute
signed link to that file.

It is not signed or notarized yet, so macOS refuses it the first time: System
Settings, Privacy & Security, Open Anyway. Signing with 47 Sunset Studios LLC's
Developer ID comes once the Apple account is an organization (phase 5).

Antigravity is listed but unavailable: it has no answer-only mode. Its agent
works with its tools inside the Antigravity app and takes a request as a
command-line argument, which the boundary does not allow.
