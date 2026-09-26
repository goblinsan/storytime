# Contesora Desk, first version: the plan

From `docs/contesora-desk-intent.md`. The first version is: **Desk shows the
Contesora app in its own window, on a universe kept either inside Desk or in
the author's own Postgres, and the author's own agents answer at the reach the
author chose for each.** Every phase ends at tests, not dates.

## Decisions this plan makes (overrule any of them)

1. **The local database is PGlite, not SQLite.** PGlite is Postgres itself,
   built to run inside an app and kept in a folder: no server to install,
   nothing to run. The server's SQL is written for Postgres (52 migrations, JSONB,
   casts, `RETURNING`, intervals); porting it to SQLite would be a second
   dialect to write and keep in step forever. Spiked on 2026-09-25: all 52
   migrations apply on PGlite 0.5.8 (Postgres 18.3), a fresh universe takes
   41 MB, and the whole test suite ran unchanged against it, 1215 of 1216
   passing. The one failure is concurrency (three readers opening a chapter
   at once), which the in-process driver below is designed to fix.
2. **One server, two drivers.** `server/db.js` keeps its six functions (`all`,
   `get`, `run`, `transaction`, `migrate`, `close`) and chooses a driver: `pg`
   for a connection string (the author's Postgres, Supabase, Neon), PGlite for
   a folder. PGlite runs in the server's own process, with its own transaction
   lock, so a transaction is never interleaved with another request's queries.
3. **Desk runs the server inside itself** and shows the app from it, on this
   computer only (127.0.0.1, a token per launch). contesora.com is not
   involved in editing a local universe.
4. **No pairing, relay or site account in the first version.** A local
   universe needs none of them: Desk answers its requests directly. Pairing,
   publishing from Desk, the commons and Contesora cloud come after.
5. **Pictures: a local folder by default, or S3-compatible storage** (R2, S3,
   Supabase Storage) in settings. The second is in the first version because
   your pictures live in R2 alone.
6. **On the author's own Postgres, Desk never migrates without asking,** and
   refuses a database whose schema is newer than Desk. Your Postgres is also the
   one contesora.com and the preview site use; their deploys migrate it, and
   Desk must not race them.
7. **Full tools needs your hand.** Claude Code's auto mode blocks me from
   writing an agent runner whose agent skips its own permission prompts. The
   reach setting is built with that level included, and its one change (the
   arguments that grant it) is made with you approving it, outside auto mode.

## Phase 1: the server on any Postgres, including one inside the app

- **1.1 The PGlite driver.** `server/db.js` chooses `pg` or PGlite
  (`CONTESORA_DATABASE_URL` or `CONTESORA_DATABASE_DIR`). *Done when* the whole
  suite passes on both, run by `npm test` and `npm run test:pglite`, including
  "adopts once when two readers arrive together".
- **1.2 The desk profile.** `CONTESORA_PROFILE=desk`: every route the author's
  own instance has; no sign-in, since the server listens only to Desk; no
  workstation sweep; the setup-dependent parts (image generation, the GPT
  actions webhook, picture sync) off unless configured. *Done when* its route
  inventory is pinned by `profile.test.js` like the other two, and the
  operator inventory is unchanged.
- **1.3 Migrations under Desk.** Inside Desk: migrate on start. On the
  author's Postgres: report what is pending and migrate only when asked;
  refuse a schema newer than Desk. *Done when* tests cover a fresh folder, a
  database behind, and a database ahead.

## Phase 2: Desk shows the app

- **2.1 The server inside Desk.** Desk starts the server in a child process
  on 127.0.0.1 and a random port, with a per-launch token that every request
  must carry; the window loads the built app from it. *Done when* the smoke
  run opens the app with no window shown and lists universes, a request without
  the token is refused, and a page from another origin cannot read from it.
- **2.2 Setup: where the universe lives.** First run asks: *On this Mac*
  (PGlite in Desk's folder, the default) or *My Postgres* (a connection string,
  tested before it is saved and kept in the Keychain; TLS for Supabase and
  Neon). Pictures: a folder (default) or S3-compatible storage. *Done when*
  end-to-end: a fresh Desk on PGlite makes a universe that survives a restart,
  and Desk on the test Postgres reads the same data as the server.
- **2.3 One window.** The Desk window becomes the app. Storage, agents and
  pictures move to a Settings page in it; the menu bar keeps status, pause and
  quit.
- **2.4 Printing and PDFs** through Electron's own Chromium instead of a
  separately installed one. *Done when* a work prints to PDF in Desk.

## Phase 3: agents at the reach the author chooses

- **3.1 Reach, per agent.** Adding an agent asks, with no default: *answer
  only*, *look things up*, or *full tools*. Each tool (Claude Code, Codex,
  Antigravity, Grok) has one argument list per level; the server's agent
  command comes from this setting in the desk profile. *Done when* tests pin
  each tool at each level, a request runs at the chosen level, and a change
  applies to the next request. (Full tools: see decision 7.)
- **3.2 Looking things up.** An MCP server Desk runs over the universe,
  read-only: search records, read a record, read chapters, the canon index.
  Offered to agents at *look things up* and *full tools*. *Done when* an agent
  answers a question whose answer is in the universe but not in the request,
  by looking it up.
- **3.3 Requests answered in place.** In the desk profile the server hands
  each request to the chosen agent directly; Collaborate answers in the same
  request, as on your workstation today. *Done when* end-to-end in Desk: a
  filed request and a Collaborate question are both answered by a stand-in
  agent.

## Phase 4: release, and the two of you

- **4.1 Desk 0.2.** Built, signed ad hoc, smoke and end-to-end runs on the
  packaged app against PGlite and Postgres, published, offered on the Account
  page.
- **4.2 Your Desk on your Postgres.** Desk pointed at the core node's
  Postgres, pictures in R2, used for a real working session. *Done when* a
  checklist passes, in Desk, on your universe: Works, Read, Studio, Print,
  Collaborate, requests answered, pictures shown. Image generation stays with
  the workstation until it becomes a Desk setting (next version).
- **4.3 Your second account on the local database.** A fresh Desk, *On this
  Mac*, making a universe from nothing and taking it through the same list.

## After the first version

- Contesora cloud storage (paid), and the relay built in
  `docs/agent-runner.md` as its path to the author's agent.
- Signing Desk in to contesora.com: publishing from a local universe, and the
  commons (seeded by the shared bestiary and characters).
- Image generation and other setup-dependent parts as Desk settings.
- Notes systems as storage (Obsidian, Linear): the mapping is not decided.
- Direct model API calls, as the author's own setting.
- Signing and notarizing with 47 Sunset Studios LLC's Developer ID; Windows.
