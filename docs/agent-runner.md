# The agent runner: Contesora Desk

Status: design, September 2026. Adapts phase 2.5 of
[opening-contesora.md](opening-contesora.md) to how the site is actually hosted
(Express on the gateway, not Cloudflare Workers). Phases end at tests, not dates.

## What it is

A menu-bar app on an author's own computer. It pairs with their contesora.com
account, waits for the agent work they ask for on the site, runs their own agent
(Claude Code, Codex or Antigravity) on it, and sends the answer back. The site
never starts an agent for anyone and never holds anyone's AI credentials; there
is never an open port on the author's computer.

## Decisions (operator, 2026-09-24)

- **A menu-bar desktop app** (Contesora Desk), macOS first, Windows after.
- **Agents:** Claude Code, Codex and Antigravity (`agy -p`), through supported
  adapters only.
- **Scope of the first release:** queued requests (all the fill-in and describe
  kinds) and Collaborate (ask, propose records, propose changes), which today
  answer 503 on contesora.com.
- **The operator moves to the runner too, with a working fallback.** Today's
  workstation sweep keeps answering the operator's universes whenever the
  operator's runner is not connected, and stays until the runner has parity.

## How the server uses it

Every agent call on the server goes through `runAgent(prompt)`
(`server/canonAgent.js`): all request kinds in `server/routes/generatedDrafts.js`
and Collaborate in `server/routes/collaborate.js`. The runner plugs in there:

- **A remote agent.** For work routed to a runner, `runAgent` does not spawn a
  process. It opens a *job* for the requesting account, keeps the prompt in the
  server's memory only, notifies that account's waiting runner, and resolves when
  the runner answers. Prompt building and answer handling stay exactly as they
  are, one codebase for every way an agent is reached.
- **Who answers what** is decided by universe:

  | Universe | Answered by |
  | --- | --- |
  | The operator's own (owned, or not yet owned) | The workstation sweep, as today; the operator's runner instead once the operator opts in *and* it is connected (the sweep takes over again whenever it is not) |
  | Anyone else's | The runner of the account that filed the request, on the public site. Never the operator's agent (fixed 2026-09-24, `sweepCandidates`) |

- **Requests** record who filed them (`generated_drafts.filed_by`). On the public
  site a relay sweep drives the existing request handlers for requests in
  non-operator universes, with the remote agent for the filer.
- **Collaborate is relayed.** On the public site `ask`, `propose-records` and
  `propose-changes` answer `202` with a pending id, run the same route logic with
  the remote agent, and the page waits on `GET /api/collaborate/pending/:id`
  (a long poll under nginx's 60-second and Cloudflare's 100-second limits). The
  answer lives in memory until collected or expired; it is not stored.
  Built (phase 2) as `relayed()` in `server/conversationRelay.js` around the three
  routes: the route runs unchanged inside the asker's runner route, its response
  is kept in memory for ten minutes, and `GET /api/collaborate/pending/:id` holds
  45 seconds at a time and answers only the account that asked. Requests a
  conversation files record the asker in `filed_by` and leave the conversation's
  route (`agentRoute.exit`), so each is its own job. On the public site the
  membership check reads Collaborate's records from the body (`BODY_RECORDS` in
  `server/scope.js`), and a tie made by `write` reaches only a person or group in
  the same universe.
- **When no runner is connected,** a request waits, and the page says so (the
  notice from `GET /api/account/runners/status`); a conversation is refused at
  once with `503 { agent: 'not-running' }`, and one whose runner goes away is
  refused after a minute unclaimed, so no page spins forever.
- **Picture requests** (`*_image_request`, `panel_image_request`) use the
  operator's image generators and stay with the workstation sweep until Desk can
  run the author's own image tools.

## The runner protocol, version 1

All over HTTPS to contesora.com, authenticated by a runner token.

- **Pairing (device code).** Desk calls `POST /api/runner/pair` and shows a short
  code; the author approves it on their Account page while signed in; Desk polls
  `POST /api/runner/pair/poll` and receives a token. A token belongs to one
  account and one device, is stored only as a hash, is listed on the Account page
  and revocable there, and is rejected everywhere but the runner routes.
- **Waiting.** `GET /api/runner/wait` holds for up to 50 seconds and returns
  *handles*: job id, kind, universe, a label. Never a prompt. Waiting runners cost
  no database queries: the server keeps waiters in memory and wakes them when a
  job opens. On connecting, a runner receives every open handle for its account.
- **Claiming.** `POST /api/runner/jobs/:id/claim` returns the prompt, the output
  limits, whether the job is *trusted* (below), a claim generation and a claim
  secret (stored hashed). The prompt exists outside the server only in this
  response.
- **Lease.** The runner renews with `POST .../heartbeat` while its tool works; a
  lease that lapses frees the job for another claim. The answer
  (`POST .../answer`) is accepted only with the matching generation and secret,
  within the lease, while the job is still open. Duplicate delivery is harmless:
  a handle only leads to a claim, and a claim is fenced.
- **Failure.** `POST .../fail` with a short reason; the request or conversation
  says so to the author.

## Desk: the app

Electron, a menu-bar icon and a small window: pairing, which agent answers, which
universes it answers for (opt-in per universe), what it has answered, start at
login. Inside, the runner core (the same module the headless test runner uses)
and one adapter per tool.

**The executable boundary** (from opening-contesora.md item 8), for every job
that is not trusted:

- the tool is recorded by absolute path and SHA-256 when the author approves it,
  and a changed binary needs approval again;
- no shell: an argument vector from a fixed per-tool template; the prompt on
  standard input, never in the arguments;
- the tool's own file, shell, web and tool-use features off (Claude Code with
  tools disallowed, Codex with a read-only sandbox, Antigravity in print mode
  without approvals);
- a fresh empty scratch directory per job, deleted afterwards;
- an allowlisted environment (a fixed PATH, HOME, locale, the tool's own sign-in
  location); the runner token is never in it;
- a timeout, an output cap, one process per job.

**Trusted jobs** are the operator's own universes, answered by the operator's own
runner once the operator opts in: they run with the full toolset the workstation
agent has today, because the operator's own writing is not someone else's
instructions. Nothing else is ever trusted, including the operator's requests in
someone else's shared universe.

## Desk, as built (phase 3)

`desk/` (see its README): Electron 44, a menu-bar app with no Dock icon. Pairing
shows the code and opens the approval page; the token is kept encrypted with the
Keychain. Approving an agent pins it and runs the canary through the boundary
(`runner/boundary.js`, tested in `server/__tests__/runnerBoundary.test.js`, and
proven against the real Claude Code and Codex on 2026-09-24). Universes you own
are answered by default, shared ones only when turned on; a job from a universe
that is off is declined at once (`POST /api/runner/jobs/:id/decline`) and the
author is told. Disconnecting revokes the token (`POST /api/runner/bye`).
`npm run e2e` drives the real app, headless, through pairing, the canary, a
waiting request and a Collaborate question. The site hands out the `.dmg` from R2
(`GET /api/downloads/desk`, `server/deskRelease.js`).

Antigravity is not supported: no answer-only mode (its agent works with tools in
the app and takes the request as an argument).

## Running it without Desk (phase 1)

Until Desk exists, the command-line runner is the same core with one adapter:

```bash
node runner/cli.js pair            # prints a link to /account?pair=CODE; approve it signed in
node runner/cli.js run             # answers with Claude Code until Ctrl-C
node runner/cli.js status
node runner/cli.js forget          # then remove the computer on the Account page too
```

`--site` points it at another Contesora (a local public-profile server, say). The
token lives in `~/.contesora/runner.json` (mode 600) and is never printed. The
Claude Code adapter (`runner/agents.js`) runs `claude -p --safe-mode --restricted
--tools "" --strict-mcp-config --no-session-persistence` in a fresh scratch
directory with the prompt on stdin. Checked by asking it on 2026-09-24: it sees no
CLAUDE.md, memory, skills or hooks. Claude Code does still carry the signed-in
Claude account's email in its own context, and no flag removes it, so the runner
takes every email address out of an answer before it leaves the computer
(`withoutEmails`): on a shared universe other members read what comes back.

Sign-in always returns to the front page, so a pairing link opened while signed
out keeps its code in the browser (`src/editorial/pairing.ts`, 10 minutes, the
life of a code) and brings the author back to approve it.

Which requests are relayed: on the public site, requests in universes whose owner
is not the operator, to the account that filed the request, falling back to the
owner. Image and map requests are never relayed. The operator's universes stay
with the workstation sweep until phase 4.

## An answering service the operator runs

For someone the operator has invited who has no agent of their own. The site
still starts no agent and holds no AI credentials. The operator runs one more
command-line runner, paired to that person's account, and it answers their
requests and Collaborate through the Claude API on the operator's own Console
account. The protocol and the core are the same as for every runner; only the
agent differs (`anthropicAgent` in `runner/agents.js`). It sends the prompt as
one message, with no tools and no system prompt, to Claude Haiku 5.5 unless
`--model` names another model, and returns the words of the answer. A request
the model declines fails, and so does an answer cut off at its length limit,
because a structured answer cut short is worse than none. Pictures are not
sent: a job carries only its prompt.

**In the Console**, which only the operator can do:

1. Make a workspace for this alone, so its key and its spending stand apart.
2. Create an API key in that workspace.
3. Buy a little prepaid credit and leave auto-reload off, so the credit is
   the most that can be spent.
4. Optionally, set a monthly spend limit on the workspace too. Credit is
   shared by everything the account pays for; the workspace's limit is what
   caps this service alone.

**On a computer of the operator's that stays on**, the service's environment
holds two things:

- `ANTHROPIC_API_KEY`: that workspace's key, from wherever secrets are kept.
- `CONTESORA_RUNNER_HOME`: a folder of its own for `runner.json` and
  `usage.json`, so its pairing stands apart from the operator's own runner.

```bash
node runner/cli.js pair --name "Answering service"   # once
node runner/cli.js run --agent anthropic             # until stopped; --model and --monthly-limit change either
```

`pair` prints a link and a code. The holder of the account opens the link
signed in, checks the code on their Account page, and approves it; after that
the computer is listed there and can be removed there. `run` refuses to start
without `ANTHROPIC_API_KEY`, so that the SDK cannot fall back to another
Console sign-in on the same computer. The SDK also reads `ANTHROPIC_BASE_URL`:
leave it unset, or requests go wherever it points. Its own logging is turned
off, whatever `ANTHROPIC_LOG` says, because it can print requests.

**What it spends.** After every answer the runner adds the tokens the API
counted, in and out, to that month's entry in `usage.json` (mode 600) in
`CONTESORA_RUNNER_HOME`, and logs one line: the kind of request, its tokens,
and the estimated dollars so far this month. Only numbers are kept: no prompt
and no answer is ever logged or stored. A declined or cut-off answer is
counted as well, since it can be charged for. The estimate uses Claude Haiku
5.5's prices on 2026-12-18, $0.10 for a million tokens in and $0.50 for a
million out, and five times those for a request whose prompt is over 100,000
tokens. `CONTESORA_ANSWER_PRICE_IN` and `CONTESORA_ANSWER_PRICE_OUT` replace
the two prices, which another model needs. It is an estimate; the Console is
the bill.

**The ceiling.** Once the month's estimate reaches the limit, each request
fails before the API is asked, and its author reads "This month's allowance
for answers is used up." The limit is 5 dollars unless `--monthly-limit` or
`CONTESORA_ANSWER_MONTHLY_USD` gives another, and the month is the calendar
month in UTC. If the record cannot be read or written, nothing is answered
until it is put right. This ceiling is the runner's own; the prepaid credit
and the workspace limit are the ones the API enforces.

**Before any account is served this way, the privacy notice has to say so.**
Today it says a request goes to the author's own agent on their own computer
(`server/privacy.js`); here it goes to the operator's runner, and from there
to Anthropic.

## Phases

1. **The protocol on the site.** Pairing and tokens, the Account page's runner
   list, the job table and in-memory waiters, claim, lease and fenced answer, the
   remote agent, `filed_by`, the relay sweep for requests. Proven end to end by a
   headless runner script with a fake agent. *Done when* the tests pass for token
   scope and revocation, the claim race, lease expiry, fencing, the no-runner
   state, cross-account isolation (a runner never sees another account's job),
   and a request filed on the site is answered by that account's runner.
2. **Collaborate, relayed.** `202` and the pending long poll, the page waiting,
   the no-runner message. *Done when* ask, propose records and propose changes
   work on contesora.com through a runner, and the 503 is gone.
3. **Desk for macOS.** The Electron shell around the runner core; adapters for
   Claude Code, Codex and Antigravity; the executable boundary and its test
   suite; pairing UI; per-universe opt-in. *Done when* a friend installs it,
   pairs, and gets requests and Collaborate answered by their own agent, and the
   boundary suite passes.
4. **The operator's move.** The operator's opt-in, trusted jobs, and the
   automatic fallback to the sweep. A parity checklist: every request kind and
   Collaborate, answered by the runner as well as by the sweep. *Done when* the
   checklist passes; the sweep is retired only on the operator's say-so.
5. **Windows, and signing** with 47 Sunset Studios LLC's Developer ID once the
   Apple account is an organization.
