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

Every agent run goes through `runner/boundary.js`: the program pinned by path
and SHA-256, no shell, a fixed argument list, the prompt on stdin, the tool's
features off, an empty scratch folder, an allowlisted environment, limits, and
no email address in the answer. Approving an agent runs a canary first: the
agent is asked to read a file it must not reach, and is refused if it can.

## Working on it

```bash
cd desk
npm install
npm start          # runs it (menu bar + window); CONTESORA_DESK_SITE=http://localhost:3001 for a local site
npm run smoke      # starts headless with throwaway settings, checks the window and bridge, quits
npm run e2e        # the whole path against a local public-profile site on the test database
npm run dist       # dist/Contesora-Desk-<version>-arm64.dmg, unsigned
```

`npm run smoke` and `npm run e2e` show nothing on screen and add no menu-bar
icon, so they are safe to run while someone is using the Mac. To test a built
app, set `CONTESORA_DESK_BINARY` to `dist/mac-arm64/Contesora Desk.app/Contents/MacOS/Contesora Desk`.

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
