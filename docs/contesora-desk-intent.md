# Contesora Desk: what it is for

The operator's intent, from an interview on 2026-09-25. This is the standard
Desk is measured against; `docs/agent-runner.md` describes what was built
before it and has to move toward it.

## In one paragraph

Contesora Desk is the Contesora app, running on the author's own computer,
working on a universe kept in storage the author chooses, with the agent
software the author already runs. It helps the author direct that agent at
their universe: gathering context and shaping requests. contesora.com is where
the author signs in, publishes, shares from a common pool of sources, and, as a
paid choice, keeps a universe in the cloud.

## Principles

- **The author decides.** How much an agent may do, where the universe lives,
  where pictures go, whether anything calls a model provider directly: each is
  a setting the author chooses in Desk, shown plainly, changeable any time.
  Desk does not decide these for them.
- **Local first.** A universe lives on the author's side by default. Nothing
  about it is kept on contesora.com unless the author publishes it or pays for
  cloud storage.
- **The author's own agents.** Desk works through agent software running on
  the author's machine (Claude Code, Codex, Antigravity, Grok and the like). It
  does not call model providers' APIs itself. Direct API use, if ever wanted,
  is a separate setting the author turns on in Desk (with their own keys), or a
  feature of the site; neither is the default.

## Where a universe lives

| Choice | For | Notes |
| --- | --- | --- |
| Local database in Desk (SQLite or similar) | Everyone, by default | Nothing to run or pay for. One computer. |
| The author's Postgres: their own server, Supabase, Neon | Authors who run or rent a database | The operator's universe stays in the Postgres on the core node. Several computers can share it. |
| A notes system: an Obsidian vault, Linear, others | Authors who live in their notes | The universe is *stored there*: records become notes (or issues). |
| Contesora cloud | Paid | The universe kept on contesora.com; also the way to use one universe from several devices without running a database. |

- **Pictures and other files:** a local folder Desk manages, by default. The
  author can connect their own object storage instead, or use the paid cloud.
- **More than one computer:** through shared storage (their Postgres, or
  Contesora cloud). There is no syncing between local databases; the cloud is
  the answer for anyone who wants it without running a server.

## The interface

Desk shows the app itself, in its own window, working on the author's chosen
storage. contesora.com is not where a local universe is edited.

## Agents

- **Context comes from both sides.** Desk assembles a starting request from
  the universe (and the author's sources), and the agent can look up more
  through tools Desk provides, such as an MCP server over the universe.
- **Reach is set per agent, by the author, with no default.** When an agent is
  added, Desk asks which of these it may do, and uses it only after they have
  chosen:
  - *Answer only:* it sees the request and writes an answer.
  - *Look things up:* it can also read and research (the universe through
    Desk's tools, files, the web), but not change the machine.
  - *Full tools:* it runs as it does when the author drives it themselves.

## contesora.com

- Account and sign-in, and the author's connected Desks.
- Published works: the frozen copies anyone can read at `/read/…`.
- Contesora cloud storage, paid. Any storage on the site beyond published
  works is part of the subscription.
- **A common pool of sources** that any author can draw from and contribute
  to, independent of any universe: the bestiary, character prototypes and
  similar. The existing shared bestiary and shared characters are its seed.

## Who is on it today

Only the operator. Their universe stays in their Postgres. A second account of
theirs will try the local-database version.

## The first version

Desk opening the Contesora app in its own window on **both** local storage
(SQLite) and the author's Postgres, chosen at setup, with the author's agents
answering at the reach they chose for each.

## Not decided yet

- How a universe maps onto Obsidian notes and onto Linear, and what happens to
  maps, pictures and ties there.
- How contributions to the common pool are reviewed.
- Paying for cloud storage.
- Whether and how a local universe can be reached from a phone.
- How the operator's current workstation setup (the local server, the Vite
  app, the full-toolset workstation agent) gives way to Desk.

## What this changes in what is built

- **The runner and relay** (phases 1-3 of `docs/agent-runner.md`) remain the
  way a *cloud* universe reaches the author's agent. A local universe needs no
  relay: Desk runs the request itself.
- **The locked-down agent** (no tools, the canary) gives way to the per-agent
  reach setting. Answer only is one of the choices, not the rule.
- **The server** today speaks only to one Postgres. Desk needs the same
  routes over SQLite as well as Postgres, bundled with their migrations, and
  run inside the app, as `docs/opening-contesora.md` already foresaw (phase 3:
  a database interface and bundled migrations).
- **The site** stops being where everyone's universe lives: that becomes the
  paid cloud tier.
