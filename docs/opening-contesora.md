# Opening Contesora

Status: **draft plan, revised after seven reviews, two operator direction changes and an operator review of how the rollout runs beside daily work (review 8).** The operator's own use comes first (see below). September 2026. Codex's
findings are verified and addressed below, and the [review log](#review-log)
says where. Phases end at tests, not dates.

Contesora works well on a home network for one author. This plan shares it with
friends and family, then more widely, without spending real money until paying
users can cover it:

- **Free** users run Contesora on their own computers.
- **Invited** users use a Cloudflare site backed by the operator's existing
  Postgres.
- **Paid** cloud infrastructure waits until subscriptions fund it. Its
  premium feature is a hosted, Bedrock-backed model service.

In every tier before the paid one, **agents run on the author's own computer.**
The author's own agent tool (Claude Code, Codex, Gemini CLI, Grok Build) runs
in Contesora Desk, under their own subscription. The site never starts an agent
process for a user and never holds their AI credentials; it only hands a
prompt to that author's own agent and receives the answer.

## Your own use comes first

Contesora exists first so the operator can create story-based media. It's
likely that nobody else will ever use it. So these rules outrank everything
else in this plan:

1. **The operator's instance always works.** No phase may degrade the
   operator's own ability to use Contesora and its tooling: the full-toolset
   local agent, Collaborate, agent requests, the studio, the reader, the GPT
   actions, and the operator's personal tools.
2. **Multi-user hardening goes in the public deployment profile, never
   silently in the operator's instance.** Logins, accept steps, staging,
   removed routes, retired credentials, restricted agents and changed process
   lifecycles all apply to what other people use. The operator's local
   instance keeps running as it does today, unless the operator approves a
   change.
3. **Anything that touches the operator's setup needs explicit approval
   first:** a change that removes capability, adds friction, changes the
   operator's schema or data, or alters how the local server or agent runs.
   The approval request says what could get worse, and how to roll it back.
4. **Every step is checked against the operator's own flows** before and after
   it lands, not only against the new users' tests.
5. **Sharing never takes priority.** If a phase can't be done without cost to
   the operator's use, it waits or it's dropped.

### Steps in this plan that touch the operator's setup

Each of these needs the operator's explicit approval before it starts:

| Step | What it would change for the operator | Default if not approved |
| --- | --- | --- |
| Phase 0: the deployment profile (`CONTESORA_PROFILE`, default `operator`) | Nothing, by construction: the operator profile is today's server, and a test holds it to today's route inventory | The public build excludes those routes another way |
| Phase 1: the Cloudflare front door | How the deployed site is reached | The deployed site stays as it is; localhost is untouched either way |
| Phase 2: accounts, ownership and database roles | Schema changes to the database the operator's local instance also uses; any login or ownership check | The operator's local instance runs without login as the implicit owner of everything, on unchanged queries |
| Phase 2: the web server no longer migrates on start or sweeps | How the operator's local server starts and answers requests | Applies to the public deployment only |
| Phase 2: operator-only routes removed, `credentialEnv` retired | Features the operator uses | Removed from the public deployment only |
| Phase 2.5: the operator's workstation runs a runner instead of the sweep | How the operator's agent requests get answered | The sweep keeps running as today |
| Phase 2.5: Collaborate's staged proposals and accept step | An extra step in the operator's Collaborate flow | The operator's instance keeps today's direct flow |
| Phase 3: routes ported to Hono, the database interface, bundled migrations | The code behind every screen the operator uses | Each route group lands only after the operator's flows pass on it |
| The executable boundary (no shell, fixed arguments, scratch directory) | The local agent's tools | Applies to Desk for other users only. The operator's agent keeps its full toolset with permission prompts bypassed |
| The Bedrock tier, if ever built | Nothing, unless the operator opts in | Not used by the operator's instance |

## Rolling out beside the operator's daily work

The operator keeps writing the existing stories on the local setup (the
Express server and Vite app on the workstation, the operator's Postgres, the
full-toolset local agent, the deployed gateway site for the GPT actions) the
whole time this plan is being built. "Approval first" isn't enough on its own:
the local instance and the public one share a codebase, a database and a
deploy branch, so a change meant for other people can reach the operator by
accident. These rules make that structurally hard, and each is a test, not a
promise:

1. **Additive migrations only, until the operator says otherwise.** The
   local server runs `migrate()` on start (`server/index.js`), so any migration
   on `main` runs on the operator's database at the next dev-server start.
   Every migration this plan adds is therefore additive: new tables, nullable
   columns with a backfill, new functions and roles. No column is dropped,
   renamed or made non-nullable, and no existing query's result changes for the
   operator. Existing data is backfilled as the operator's: one `accounts` row
   for the operator, every universe owned by it. *Test:* the whole existing
   suite, which is the operator's regression suite, stays green on every
   commit; a migration that breaks it doesn't land.
2. **A deployment profile, defaulting to today.** `CONTESORA_PROFILE` is
   `operator` when unset. The operator profile mounts exactly today's routes
   with today's behavior: no login, the implicit owner of everything,
   unchanged queries, the sweep, migrate-on-start, the full-toolset agent. The
   `public` profile is where logins, membership checks, removed routes, retired
   credentials and the new lifecycles apply. *Test:* the phase 0.5 route
   inventory is generated per profile, and the operator profile's inventory is
   asserted equal to today's, so a route can't be lost or gated by mistake.
3. **`main` stays the working branch, and the gateway site stays the
   operator's.** Long-lived branches would rot against a codebase that changes
   daily. Multi-user work lands on `main` behind rules 1 and 2. The gateway
   deployment runs the operator profile, so the GPT actions and `savePicture`
   keep working there untouched; the Cloudflare site (phase 1) is a second
   front door, not a replacement, until the operator chooses to switch.
4. **Restore before any schema work.** Phase 0's backup-and-restore rehearsal
   (Postgres and the picture volume; homeops task 1071) comes before the first
   migration of phase 2, because the operator's stories are the thing at risk.
5. **The operator's daily flows are the acceptance test for every step**, run
   before and after: open a chapter in the reader, edit a paragraph, ask for a
   fix from the page, put a proposal in force, Collaborate on a chapter, ask
   the GPT to save a picture, print a chapter. Codified as a checklist in
   `docs/`, and automated where the suite can reach it.

### Findings from the September 2026 reader work

Building the reader's fixes, the proposal merge and the print sheets showed
three things the multi-user design must carry, none of which change the
operator's instance:

- **Putting a proposal in force must be one server-side step.** Today the
  browser reads the record, runs the paragraph-level three-way merge
  (`src/editorial/proseMerge.ts`) and writes the result. For one author that's
  fine; with two members of a universe, the window between read and write is
  a lost update. In the public profile, accept is a server call that merges
  and writes in one transaction, and the same merge is what lets two members'
  proposals on one chapter both land. The client-side merge stays for the
  operator profile.
- **Content saves need optimistic concurrency.** The reader's edit-in-place
  and the Works page both `PATCH` the whole prose with no version check
  (`server/routes/derivatives.js`), so two co-authors editing one chapter
  would overwrite each other silently. In the public profile, a save carries
  the version it edited from; a stale save is refused with the current text,
  and the merge offers to lay the edit onto it.
- **A request's answer may be set only by a runner.** `POST /generated-drafts`
  stores whatever `payload` it's given, including `proposed` and `before`
  (this plan's author used exactly that to file a prose pass as reviewable
  proposals). In the public profile, a create from a browser session refuses
  `proposed`, `before`, `answering` and `failed`; only the runner's answer
  endpoint, with a valid claim generation and secret, sets them. Otherwise a
  member could file a "proposal" that looks agent-written.
- **A claim outlives its server.** A server restarted under `--watch`
  mid-answer left its claim on a request for the fifteen-minute stale window.
  Fixed for the operator profile by releasing a dead predecessor's claims on
  start (`68f3472`). The runner protocol's lease renewal and heartbeat (phase
  0.5 item 9) are the general form of the same rule.

### Where to start

In order, each finishing before the next begins. The first three change
nothing the operator runs.

1. **Phase 0, backups:** rehearse a restore of Postgres and the picture volume
   into a scratch copy. Rule 4.
2. **Phase 0.5, the read-only artifacts:** the generated route inventory
   (item 2), the surface map (item 3) and the measured usage baseline (item
   6). Analysis of the code as it is; nothing moves.
3. **Phase 0.5, the designs:** items 1, 4, 5, 7, 8, 9 and 10, written and
   reviewed. Documents only.
4. **The deployment profile (rule 2), needs approval:** the flag and the
   per-profile inventory test. A no-op for the operator by construction, and
   the first code change on the path. This is the "split personal tools"
   step of phase 0, done by exclusion in the public profile rather than by
   refactoring the operator's code.
5. **Phase 1, needs approval:** the Cloudflare front door, operator-only,
   behind Access, beside the gateway site.
6. **Phase 2**, one additive migration at a time under rule 1, with the
   vertical slice for friends. Its own approvals are in the table above.

## The rule

No recurring bill until paying users fund it. Everything before the paid tier
runs on the author's own computer, the operator's existing hardware, or
Cloudflare's free plan. Two small fees are possible exceptions, each an explicit
decision rather than an assumption: a domain, and code signing for Desk
(decisions 4 and 6). Until they're accepted, the plan works without either: a
`workers.dev` address and unsigned builds.

The one engineering move that makes this possible: **one shared domain and query
core, with a host adapter for each place it runs.** The same core serves:

- Cloudflare Workers, for the site;
- Contesora Desk, on an author's computer;
- the operator's network, for the operator's own tools and background work.

Today's route modules aren't portable as they stand. They reach the filesystem,
child processes and the local network directly, which is why phase 0.5 maps
every route before anything moves.

## Three tiers, three homes

```mermaid
flowchart LR
  subgraph Free["Free: costs the operator $0"]
    Desk["Contesora Desk on the author's computer<br/>shared core + the app at localhost<br/>PGlite (embedded Postgres)<br/>pictures on disk, Obsidian vault<br/>claude, codex, gemini, grok<br/>local ComfyUI, local MCP"]
  end
  subgraph Invited["Invited: Cloudflare free plan + the operator's hardware"]
    Worker["Cloudflare Workers<br/>the app + shared core<br/>published editions"]
    Home["Operator's network<br/>Postgres<br/>media store<br/>personal tools"]
    Worker -->|"Hyperdrive, private tunnel"| Home
    Runner["Contesora Desk agent runner<br/>on the invited author's computer<br/>their own agent tool"]
    Runner -->|"outbound only: claims that author's requests"| Worker
  end
  subgraph Paid["Paid, later: only when subscriptions cover it"]
    Cloud["managed Postgres<br/>R2 storage with backup<br/>relay for remote access and remote assistants<br/>premium: hosted model service on Amazon Bedrock<br/>billing and metering"]
  end
  Desk -. "same shared core and migrations;<br/>a universe moves between tiers as one file" .- Worker
```

Free and invited users share the same domain and query core and the same
migrations. They differ in where the database lives (PGlite on the author's
computer, or the operator's Postgres), in how they authenticate (a per-install
local token, or accounts and sessions), in where pictures are stored, in how
the author's agent receives work (directly inside Desk, or through the site to
Desk's agent runner, both on the author's computer), and in which host
capabilities exist. The paid tier is only an outline: nothing in it gets built until
paying users exist.

## What ties Contesora to one network today

Most of Contesora is a normal web app: 174 API routes, 45 migrations, a React
front end. A handful of pieces assume the operator's machines.

| Piece | Today | Becomes |
| --- | --- | --- |
| Who can use it | Cloudflare Access in front of one shared site. Nothing in the database belongs to anyone. | Accounts. Every universe has an owner and members, enforced by scoped data access with row-level security behind it (phase 2). |
| The agent | Runs the `claude` command on the machine serving the app (`server/canonAgent.js` spawns it). Queued requests filed on the deployed site are answered by the operator's workstation; the Collaborate conversation routes answer inside the HTTP request, so they fail on the deployed site with 503. | Always the author's own tool on the author's own computer: inside Desk (free), or reached from the site through Desk's agent runner (invited). The site holds no AI credentials. A hosted Bedrock model service is the paid tier's premium option. |
| Pictures | A single storage volume, through `contesora-media-store` (`CONTESORA_MEDIA_ORIGIN`). | The author's disk through Desk (free); the same store for invited users; R2 only in the paid tier. All behind the same storage interface (add a file, read it by its content hash). |
| Image generation | ComfyUI on the operator's GPUs. | On the author's computer too: their own ComfyUI or image API key, used by Desk and stored there (`image_sources` already has `openai` and `gemini` kinds). Or a picture drawn in their chat assistant and saved (works today through `savePicture`). |
| GPT actions | gateway-api `/api/contesora`, one shared key. | Actions built into the shared core, with per-user sign-in (OAuth) for invited accounts, and local MCP for Desk. |
| Database | The operator's Postgres. | Unchanged for invited users; PGlite inside Desk for free users; managed Postgres only in the paid tier. |
| Personal backing tools | Story harness, dashboard client, GPU leases, overnight and exploration runs, all built in (`server/routes/composer.js` imports `story-harness/` directly). | Operator-only routes, absent from the public deployment. |
| Import scanning and reference serving | `server/routes/import.js` reads the server's own filesystem and lists every imported asset. | Operator-only. |
| Access control | None in the app. `cors()` with no options in `server/app.js`; Cloudflare Access is the only gate. | Accounts, locked-down CORS, scoped data access (phase 2). |

## What costs money, and when

| Item | Cost | When it starts |
| --- | --- | --- |
| Cloudflare Workers, static app, Hyperdrive | $0 on the free plan: 100,000 Worker requests a day, 10 ms of CPU per request, **and 100,000 Hyperdrive database queries a day** (cached queries count) | Phase 3. The database-query limit binds first: a theoretical ceiling of about 66 authors active on the same day; in practice, about 40 (the 60% warning) and 56 (the 85% invite pause). Beyond that, the $5-a-month plan (unlimited Hyperdrive queries). |
| Cloudflare Tunnel to the operator's network | $0 | Phase 1 |
| Durable Objects (the per-user mailbox) | $0 on the free plan, which offers SQLite-backed objects only: 100,000 requests a day (incoming WebSocket messages count at 20 to 1), 13,000 GB-seconds of duration a day, 5 million row reads and 100,000 row writes a day, and a storage allowance | Phase 2.5. Design and limits below. |
| Workers VPC (private link from Hyperdrive to Postgres) | $0 during its open beta. Post-beta pricing isn't published. | Phase 3. Tunnel with an Access service token is the fallback if VPC pricing changes. |
| Postgres, media store, electricity | Already paid | Now. Invited users depend on the operator's home internet and hardware. |
| Domain | About $10 to $15 a year: a pre-revenue exception only if accepted | Optional. Without it, the site lives at a free `workers.dev` address. Durable public links (phase 5) need a domain that won't change, so publishing waits for this decision. |
| Signing Desk so it installs without warnings | Apple Developer $99 a year; Windows signing certificates cost more: a pre-revenue exception only if accepted | Optional. Unsigned builds work for friends. Strangers mostly won't install past the warnings, so a wide free release waits for this decision. |
| Published editions | $0 within R2's free tier: 10 GB-month of storage, 1 million writes and 10 million reads a month, free egress | Phase 5, with per-author size and publish-rate limits |
| AI | $0 to the operator: authors' own agents run on their own computers, under their own subscriptions | Always, before the paid tier |
| Hosted model service (Amazon Bedrock) | Real, per token | Phase 8 only, priced above cost and metered per user, with hard spending caps |
| Managed database, backed-up storage, relays, billing | Real and growing | Phase 8, once subscriptions cover them |

## Workers or Lambda

AWS API Gateway with Lambda can run the same shared core, because Hono has adapters
for both. So this choice can be revisited later rather than locked in. For the
invited tier the cost difference is small. The deciding factor is reaching a
database that lives in the operator's house.

### Durable Objects: the mailbox's budget

- **SQLite-backed storage**, the only kind on the free plan.
- **One object per user,** which is the natural shard: no object is shared
  between users, and one busy author can't slow another.
- **The WebSocket Hibernation API** for every runner and waiting-page
  connection. An ordinary accepted WebSocket is billed for duration the whole
  time it's connected; a hibernating object isn't, while it's idle.
- **Small, short-lived messages.** Handles only, no prompts. A time-to-live
  on every handle and on held conversation answers. A per-user cap on stored
  handles.
- **Alarms and a circuit breaker** for the Durable Object limits (requests,
  duration, row writes, storage), tracked beside the Hyperdrive and Worker
  counters: a warning at 60%. At 85%, new conversations queue with a clear
  message instead of opening connections, and invites pause.
- **Measured in phase 0.5** against expected numbers of connected runners and
  waiting pages, before decision 9 is final.

### Monthly cost by number of active authors

| Active authors | API requests | Database queries | Cloudflare Workers | Lambda + API Gateway | Lambda, lean |
| --- | --- | --- | --- | --- | --- |
| 10 | 57 thousand | 225 thousand | $0 | $0.06 | $0 |
| 100 | 570 thousand | 2.3 million | $0 on an average day; busy days hit the Hyperdrive limit, so plan on $5 | $0.57 | $0 |
| 1,000 | 5.7 million | 23 million | $5 | $16 | $1 |
| 10,000 | 57 million | 225 million | $23 | $291 | $195 |
| Reaching the home Postgres | fixed | | $0 (Hyperdrive through Workers VPC or Tunnel) | About $70 a month for a site-to-site VPN plus a NAT gateway, or $0 with a community Tailscale extension | same as the previous column |

How these were measured and estimated:

- **Requests per screen (measured):** six Contesora screens make 6 to 10 API
  calls each in a production build. The development build doubles them, because
  React's strict mode runs effects twice.
- **Database queries (measured):** each call was replayed in-process against the
  real database with a query counter. A screen runs about 30 queries: the
  encyclopedia 14, the universe record 8 (fetched twice on most screens), the
  activity feed 15, most lists 1 or 2. Details in the review log.
- **Per author:** an active author views about 40 screens and makes about 60
  edits (about 5 queries each) on each active day, and is active 15 days a
  month. That's about 380 requests and 1,500 database queries per active day.
- **The free-plan ceiling** is set by database queries, not requests. Every
  query counts, cached or not. 100,000 a day is a *theoretical* ceiling of about
  66 authors active on the same day (Worker requests would allow about 263). The
  *practical* thresholds are lower: the 60% warning fires at about 40 authors in
  a day, and the 85% invite pause at about 56.
- **Lambda:** Node on Arm, 512 MB, billed about 150 ms per request. Lambda bills
  while it waits on a database across the internet; Workers bills CPU only,
  assumed 4 ms.
- **Bandwidth:** about 200 MB per author per month, pictures included.
- **"Lambda, lean":** free Lambda Function URLs behind CloudFront, whose
  always-free allowance absorbs the first 1 TB. The full Lambda column pays for
  data leaving AWS beyond the free 100 GB.
- **Not yet counted:** background polling (the proposals list is re-fetched
  while a request is pending), picture reads, and peak concurrency. Phase 0.5
  instruments these before any tier depends on the numbers.

| Factor | Cloudflare Workers | API Gateway + Lambda |
| --- | --- | --- |
| The home database | Hyperdrive connects privately, pools connections and caches reads, all included free. | No built-in equivalent. A VPN plus NAT costs about $70 a month fixed; a userspace Tailscale extension is free but not an AWS product. Each Lambda instance opens its own database connections, so PgBouncer would run at home. |
| Bandwidth | Free: Cloudflare doesn't charge for data sent out. | First 100 GB a month free, then $0.09 a GB, unless routed through CloudFront (first 1 TB free). |
| What's billed | CPU time. Waiting on the database is free. | Wall-clock time, so slow round trips to the house are billed. |
| Cold starts | Effectively none. | A few hundred milliseconds for Node after the function has been idle. |
| Limits | Free plan: 100,000 requests a day, 10 ms of CPU per request, 100,000 Hyperdrive queries a day. The $5 plan lifts all three. | Up to 15 minutes and 10 GB of memory per call. Better for heavy jobs, which in this plan run in Desk or on the operator's network. |
| Free tier that never expires | Workers free plan, including Hyperdrive. | Lambda: 1 million requests and 400,000 GB-seconds a month. API Gateway's free allowance lasts only 12 months; Function URLs are free. |
| Paid tier later | Hyperdrive to any managed Postgres (Neon, PlanetScale, RDS). | Strong if the database moves to RDS in the same VPC: the connectivity problem disappears and round trips get cheaper. |

**Recommendation:** Workers for the invited tier, because the database stays at
home and Hyperdrive reaches it for free. Keep the core and its Hono routes portable, so if the
paid tier puts the database in AWS, Lambda is a redeploy rather than a rewrite.

## Requirements, placed

| Requirement | Where |
| --- | --- |
| Main site on Cloudflare, the operator's Postgres behind it | Phase 1; its API moves to Workers in phase 3 |
| Individual accounts with their own universes | Phase 2, on the operator's Postgres |
| Local app with a local database for the free tier | Phase 4 |
| Plug in your own agent: Claude, Codex, Antigravity, Grok | Always on the author's computer: phase 2.5 (Desk's agent runner, for invited users) and phase 4 (Desk, free tier). Supported adapters for the named tools, plus a published adapter contract for custom agents (decision 11). |
| Invited users talk to an agent running on their own computer, not a server-run process | Phase 2.5, including Collaborate conversations |
| Premium: a hosted, Bedrock-backed model service | Phase 8 |
| GPT-like actions for Gemini and Grok | Phase 6: local MCP free; remote access paid |
| Durable public links | Phase 5 |
| Bring your own storage: Obsidian and note apps | Phase 5, through Desk |
| Publish to book platforms, YouTube | Phase 7 |

## The phases

Each phase builds on the one before it, and each ends at a test, not a date.
The first non-operator account waits for the phase 2 acceptance criteria. Anyone
can use Desk for free once phase 4's local security tests pass. Nothing is
published to strangers until the legal and abuse basics exist (phase 5).

### Phase 0: Groundwork

- Split the personal backing tools from the product. Story harness, dashboard
  client, GPU leases, overnight and exploration runs go behind a "personal"
  profile. It stays one codebase, not a fork.
- Finish the off-site backup of the picture volume that's already owed, and
  confirm the Postgres backups restore. Friends' writing will live on this
  hardware, so a restore has to actually work.
- Pick the domain.

**Done when** the product runs with none of the personal services reachable, and
a restore of Postgres and pictures into a scratch copy succeeds.

### Phase 0.5: Tenancy and capability audit

Nothing in phase 2 starts until this produces the ten written artifacts below,
checked in under `docs/`:

1. **Authorization model.** Who can do what to which resource, and how a
   request's universe is derived when the route only names a child record.
   Examples today: `readerReview.js` derives the universe from a work,
   `maps.js` from a place, `generatedDrafts.js` lists drafts with an optional
   `projectId`, and `imageSources.js` updates a source by its id alone.
   It includes four designs, each executable and tested: tenant context,
   authentication protocol, mixed-runtime authentication, and scoped data
   access.

   **Tenant context.** Hyperdrive pools connections per transaction and resets
   them between uses, so a session `SET` doesn't carry over to the next query.
   Row-level security that reads a session setting can silently lose its
   context. The design picks a pattern per database role and proves it:
   - *Public Worker role (invited users):* every private query carries the
     authenticated user and universe as bound parameters. Row-level security
     isn't used for this role, because its context can't be guaranteed under
     transaction pooling without a transaction per request, and that
     transaction would add about three statements to every request against
     Hyperdrive's daily allowance. Without that backstop, one missed query is a
     full cross-account leak, so the design makes a missed query hard to write
     and limits what it can reach:
     - **A repository layer is the only access to tenant tables.** Route
       modules never import the database client. A guard test fails the build
       if any module outside the repository layer references the database
       client or a tenant table name. That includes dynamic SQL: repositories
       build it only from fixed fragments, never from request input.
     - **Every repository method takes the caller's identity** and applies the
       membership check in the same statement as the read or write, not in a
       separate query before it. That's one statement, safe under pooling, and
       no gap between check and use.
     - **Database privileges limit the blast radius.** The roles, and exactly how
       each request reaches what it needs:

       | Role | Used by | Grants |
       | --- | --- | --- |
       | `app_owner` | nobody at runtime | Owns every table and the security-definer functions below. Can't log in. |
       | `app_migrator` | the deployment job only | DDL on the schema. |
       | `app_public` | the public Worker's cache-disabled Hyperdrive configuration, and Express during the transition | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on tenant content tables. `SELECT` only on `shared_characters` and `shared_bestiary`. `EXECUTE` on `auth.resolve_session`, `auth.resolve_runner`, `app.can_access`, `app.manage_membership` and `app.record_event`. No `EXECUTE` on any function that takes an actor ID. No privileges on `accounts`, `sessions`, `invites`, `universe_members`, `credentials` or `audit_events`. No `TRUNCATE`, no DDL. |
       | `app_auth` | sign-in, sign-out, invite and account routes, through a second cache-disabled configuration | `EXECUTE` only, on the `auth.*` operations: `begin_magic_link`, `consume_magic_link`, `complete_oauth`, `create_session`, `revoke_session`, `create_invite`, `redeem_invite` and `delete_account`. No table privileges at all. Each function writes its own audit event. Nothing on tenant content. |
       | `app_editions` | the cacheable configuration | `SELECT` on published-edition tables only. |
       | `app_worker` | the hosted model worker (paid tier only) | `SELECT` on tenant content tables and `UPDATE` on `generated_drafts`, both under row-level security with transaction-local context. `EXECUTE` on the capability broker's claim-verification function. Nothing on `credentials`. |
       | `app_broker` | the capability broker (paid tier only) | `SELECT` on `credentials`, `SELECT` on `generated_drafts` claim columns (including the claim secret's hash), `INSERT` on model-call cost records. |
       | `app_retention` | the operator's retention job | `DELETE` on `audit_events` older than the retention window, through one function. The only role that can remove audit rows. |

       How the public role does its job without reading the protected tables:
       - *Agent runners:* `auth.resolve_runner(token_hash)` returns the one user
         and device a runner token belongs to, or nothing. Runner endpoints use
         the public role, through the same repository and membership checks as
         the app.
       - *Sessions:* `auth.resolve_session(token_hash)`, a security-definer
         function, returns only the matching live session's user and session
         ID, or nothing. One statement per request, safe under pooling. The
         role can never list sessions.
       - *Membership checks in the same statement:* repository SQL filters with
         `app.can_access($user, $universe, 'read' | 'write' | 'owner')`, a
         `STABLE` security-definer function over `universe_members`, in the
         same `WHERE` clause as the read or write.
       - *Managing members:* `app.manage_membership(session_hash, universe,
         user, role)` takes the caller's hashed session token, not an actor ID.
         It resolves the actor itself, checks the actor is an owner, changes
         the row and writes the audit event, all inside the function. Code in
         the public role can't name someone else as the actor, because there's
         no actor parameter to pass.
       - *Audit events can't be forged.*
         - Privileged events (membership, sign-in, invites, credentials,
           deletion) are written only inside the security-definer function
           that performs the action. Nothing else can write them.
         - The only generic entry point, `app.record_event(session_hash,
           event_type, metadata)`, derives the actor from the session. It
           accepts only an enumerated set of self-actor event types (for
           example, "exported a universe"). It sets the timestamp to the
           server's clock, ignoring any the caller sends. It validates metadata
           against a per-type schema, with an allowlist of keys and a size cap.
         - `audit_events` is append-only for every runtime role: no `UPDATE`,
           `DELETE` or `TRUNCATE`. Only `app_retention` removes rows past the
           retention window. Only the operator reads them.
       - *Global records:* shared characters and bestiary are readable by the
         public role and writable only by `app_migrator` (operator curation).
       - *Why sign-in is functions too:* `app_auth` could have had direct table
         access, since sign-in routes touch nothing else. Reducing it to
         functions means a bug in a sign-in route can't read or rewrite other
         users' accounts, sessions or invites. It can only perform the
         operation it called, with that operation's checks. It's a separate
         role from `app_public`, so a leak in the content routes can't mint
         sessions.
       - *Function hygiene:* every security-definer function pins its
         `search_path`, is owned by `app_owner`, and has `EXECUTE` revoked from
         `PUBLIC` and granted only to the roles listed.

       Desk runs PGlite as a single local owner. Roles don't apply there; its
       boundary is the local security model (item 8).

       A missed tenant query in the public role can expose writing, but never
       sessions, memberships, credentials or audit history.
     - **Grants are tested against the real flow,** not asserted:
       - a catalog test compares actual privileges (`pg_class` and `pg_proc`
         ACLs, and function owners and `search_path`) with a checked-in
         expected-grants file;
       - an integration test connects as each role against a migrated database
         and runs the whole request flow: sign in (`app_auth`), resolve the
         session and read and write tenant data (`app_public`), add a member,
         pair an agent runner and claim and answer a request through the
         runner endpoints (`app_public`); in the paid tier, the hosted model
         worker's flow (`app_worker` and `app_broker`);
       - every forbidden operation is attempted and must fail with PostgreSQL's
         permission error (`42501`);
       - audit integrity: no runtime role can write an event with a forged
         actor, an event type outside its set, a client-chosen timestamp, or
         disallowed metadata keys, and every runtime role's `UPDATE`, `DELETE`
         and `TRUNCATE` on `audit_events` fails.
     - **Tests cover every query path**, not every route: each repository
       method, list endpoints, deletes, moves between universes, exports, and
       background jobs, each for an owner, a member, a stranger and no
       session.
   - *Hosted model worker role (paid tier only, phase 8):* a separate, narrowly
     scoped role with row-level security. Each claimed request runs in one short transaction
     that first sets the tenant with `set_config(..., true)` (transaction-local,
     like `SET LOCAL`), then does all its reads and writes. Its volume is low
     enough that the extra statements don't matter.
   - *Tests:* context set in one transaction is absent in the next pooled
     query; a policy with missing context returns no rows and refuses writes
     (fails closed); a parameter for one user can never read another's rows.

   **Authentication protocol.** Acceptance criteria, not features:
   - Magic-link tokens are random, stored only as hashes, single-use, and
     expire within minutes.
   - Google sign-in uses OAuth state, nonce and PKCE, and verifies the ID token.
   - Session cookies are `Secure`, `HttpOnly` and `SameSite`. Sessions can be
     revoked, and logout revokes the server-side session, not just the cookie.
   - Invite codes expire, are single-use (or explicitly multi-use with a cap),
     and replaying one fails.
   - Sign-in, magic-link and invite endpoints are rate-limited. Their responses
     are identical whether or not an account exists.
   - Email delivery failures are reported to the user ("we couldn't send it,
     try again") and logged, never silently dropped.
   - Audit events are recorded for sign-in, sign-out, invite created and
     redeemed, membership changes, credential changes and account deletion.

   **Mixed-runtime authentication (for phase 3, when Express and Workers run side
   by side).**
   - *One front door:* the Worker receives every request and owns the routing
     table. Each route group is marked as served by the Worker or forwarded to
     Express, and the table is the single source of truth.
   - *Sessions (decided): a random opaque ID, not signed.* The cookie holds 256
     random bits. The database stores only its SHA-256 hash, resolved through
     `auth.resolve_session`. Nothing is derived from the cookie's contents, so
     there's nothing to sign and no signing key to rotate. Revocation and
     logout delete the row, so they take effect in both runtimes on the next
     request. Session IDs rotate on sign-in and on privilege changes.
   - *Forwarded identity:* the Worker resolves the session, then forwards to
     Express with a signed identity header, HMAC-SHA-256 over:
     - a key ID, the user and the session;
     - the method, the path and query, and a hash of the body;
     - a timestamp (accepted within 30 seconds);
     - a random request ID, used once.

     Express rejects a stale timestamp and any request ID it has already seen
     within the window. The replay cache holds seen IDs for the window, in
     memory while Express is one process, or in a shared store with a unique
     constraint if it's ever more than one. The check applies to every
     forwarded request, and is mandatory for writes. Express accepts identity
     only from this header, and strips any client-supplied copy. The signing
     keys are a key ring addressed by key ID, stored as a Worker secret and in
     Express's environment; rotation adds a key, switches signing to it, then
     retires the old one after the window. The tunnel accepts connections only
     from the Worker, through an Access service token, so Express is never
     reachable directly.
   - *Tests:* sign in through one runtime and use the session in the other;
     revoke or log out through each and confirm both refuse the next request; a
     forged header is rejected; replaying a valid header within its window is
     rejected; changing the body, path or method under a valid signature is
     rejected; a stale header is rejected; key rotation works across the
     window; a direct request to Express that bypasses the Worker is refused.

   **Scoped data access.** Child records resolve their universe on the server,
   never from a client-supplied `projectId`.
2. **Route and resource inventory.** Every externally reachable path, not just
   the 174 logical handlers. Today each API router is mounted twice (`/api` and
   `/storytime/api`), as are reference files (`/reference`,
   `/storytime/reference`) and pictures (`/media-files`,
   `/storytime/media-files`). There are also static assets, the single-page app
   fallback and health endpoints. For each: the resource it touches, how its
   universe is derived, read or write, and which surface it belongs to.
   - The inventory is generated from the app itself, not written by hand, so a
     new mount can't be missed. It covers the router table and everything around
     it: middleware and the order it runs in, static mounts, the single-page app
     fallback, health endpoints, the MCP endpoint, and proxy behavior (forwarded
     headers, the Worker-to-Express forwarding, trusted proxies).
   - The public deployment serves at the domain root and drops the
     `/storytime` aliases. Tests still prove neither alias bypasses a check.
3. **Surface map.** Four surfaces, each route assigned to exactly one:
   - *Portable core*: domain logic and queries, with no filesystem, child
     processes or network access of its own.
   - *Worker routes*: the public HTTP surface built on the core.
   - *Desk capabilities*: local agents, local ComfyUI, pictures on disk,
     Obsidian, local MCP.
   - *Operator-only*: import scanning (`import.js`), reference serving,
     exploration cycles and the composer (`composer.js` and `story-harness/`),
     dashboard access, local LLMs, the canon agent's child process
     (`canonAgent.js`), and ComfyUI checks. Absent from the public deployment.
4. **Credential and outbound-network design.**
   - **Before the paid tier, the site stores no AI or image-provider
     credentials at all.** Authors' agents and image tools run on their own
     computers, and any keys they use stay in Desk. Today
     `image_sources.credential_env` names a variable in the server's own
     environment, and `POST /image-sources/:id/check` fetches a user-supplied
     endpoint from the operator's server (server-side request forgery). Both
     move into Desk, and are removed from the public deployment.
   - Users never choose an environment-variable name or an arbitrary network
     endpoint on the server.
   - *Paid tier only (phase 8):* the capability broker and its authentication
     below exist for the hosted model service. They're specified now so the
     claim API is designed once.
   - **The capability broker** is a separate process on the operator's network,
     and the only holder of the key-encryption key and of database access to
     `credentials` (`app_broker`). A user's key is used there, never handed
     out. The hosted model worker asks the broker to make a model call for a request it
     has claimed. The broker verifies the claim and its generation, checks
     quotas, decrypts the key in memory, calls the provider, records the cost,
     and returns the answer. Keys never reach the hosted model worker, Express or the
     Worker.
   - **How the worker proves itself to the broker:** two independent checks, so
     a compromised local process can't borrow someone's key.
     - *Transport:* the broker listens only on a Unix domain socket on the
       worker's host, owned by the broker's own operating-system user with mode
       `0660`. Only the worker's service group can open it. The broker also
       checks the connecting process's user ID through the kernel's peer
       credentials, and refuses anything but the worker's service user. No
       TCP listener exists.
     - *A request-scoped capability:* claiming a request generates a random
       claim secret. The claim row stores its hash with the generation, and the
       worker keeps the secret only in memory. A broker call carries exactly
       three things: the request ID, the claim generation and the claim secret.
       The broker checks the secret against the stored hash, the generation
       against the current claim, the lease, and that the request is still
       pending.
     - *Nothing else is trusted from the caller.* The user, universe,
       credential, provider, endpoint, model and prompt inputs all come from the
       verified claim row and the universe it belongs to. A call that includes
       any of those fields is rejected outright, not ignored.
     - *Tests:* a connection from another operating-system user is refused; a
       missing, wrong or reused claim secret is refused; a stale generation or
       expired lease is refused; a request for a cancelled request is refused;
       a call carrying a credential ID, endpoint, universe or model is
       rejected.
   - **A credential-free safe-fetch capability, from phase 2.** Server-side
     fetches that remain (media fetches in `keepImage`, and gateway-api's
     `savePicture` download links) use a small safe-fetch library in the
     process that makes them. It holds no credentials and depends on nothing
     from the paid tier. The paid tier's capability broker reuses the same
     library for provider calls. Today `savePicture` checks
     only the host name, not the address it resolves to. The rules:
     - **Scheme and port:** HTTPS only, port 443 only.
     - **Destination:** a host allowlist per capability. The resolved addresses
       are checked, and any loopback (`127.0.0.0/8`, `::1`), private
       (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), link-local
       and cloud-metadata (`169.254.0.0/16`, `fe80::/10`), carrier-grade NAT
       (`100.64.0.0/10`), unspecified, multicast or IPv4-mapped IPv6 address is
       refused. Decimal, octal and other IP-literal encodings are normalized
       before checking.
     - **DNS rebinding:** resolve once, validate, then connect to that validated
       address, keeping the host name for TLS verification. There's no second
       lookup that could return a different address.
     - **Redirects:** followed manually, at most three hops, and every hop gets
       the full scheme, port, allowlist and address checks again.
     - **Size, type and time:** a connect timeout and a total timeout. The
       response streams with a hard byte cap (32 MB for pictures) that aborts
       on overflow, and a content-type allowlist confirmed by sniffing the
       bytes.
     - **Tests, for `keepImage` and `savePicture`:** a private and a
       metadata address; a host that resolves public and then private
       (rebinding); a redirect to a private address; IPv6 and encoded-IP
       literals; a non-443 port; an oversized body; and a mislabeled content
       type.
5. **Export bundle specification, version 1.** A logical bundle, not a
   database dump. PGlite documents its data-directory dumps as intended only
   for re-import into PGlite. The bundle holds:
   - a manifest with the schema version and migration level;
   - checksums;
   - records by kind, and relationships;
   - binary assets with their content hashes, and references to external media;
   - a declaration of what's excluded (credentials, other users' data).

   Import validates checksums and migrates older bundles forward.
6. **Measured usage baseline.** Instrument, per route: API requests, database
   statements, response bytes, background polling, picture reads and writes,
   image-generation calls, and peak concurrency. Collect a representative
   stretch of the operator's own use.
7. **Cache safety rules.** Hyperdrive caches eligible reads by query shape, and
   never invalidates them after a write. Cloudflare recommends not caching
   authentication, sessions, permissions, billing, or reads that need to be
   fresh. The rules:
   - Every private, authenticated read uses a Hyperdrive configuration with
     caching disabled. Caching is set per configuration, so the Worker binds
     separate configurations: cache-disabled ones for private data and
     sign-in, and a cacheable one for public editions (phase 3 lists all three).
   - Only public editions and immutable, content-addressed assets use the
     cacheable configuration.
   - No cached query relies on `current_setting()` or other session state as
     its only tenant discriminator.
   - A test proves that one user can never receive another user's cached
     response.
8. **Desk's local security model.** "No account" doesn't mean "no
   authentication":
   - Desk binds to `127.0.0.1` only.
   - Each install generates a random bearer token, required on every browser
     API call and every MCP request.
   - Origin checks and CSRF protection, with no `cors()` wildcard.
   - **Agent commands run inside a narrow executable boundary,** not just an
     allowlist. Today `server/canonAgent.js` splits a configured command string
     and spawns it without a shell; Desk tightens every part of that:
     - *Pinned executables:* each supported tool is recorded by absolute path
       and SHA-256 hash when the author approves it. A changed binary (an
       update, or a swapped symlink) needs approval again before it runs.
     - *No shell:* processes start with an argument vector, never through a
       shell.
     - *Fixed argument schemas:* Desk builds each tool's arguments from a
       per-tool template, with enumerated values only (for example, the model
       name and the output format). Neither the agent, the author's writing nor
       a request can add arguments. The prompt travels on standard input, never
       in `argv`.
     - *Dangerous features off:* where a tool offers switches to disable its
       own file-writing, shell or tool-use abilities, the template sets them.
       Flags that turn those back on aren't in the schema.
     - *Working directory:* a fresh, empty, Desk-owned scratch directory per
       request, deleted afterwards. Never the author's workspace, and no path
       from a request is ever joined into it.
     - *Scrubbed environment:* only an allowlist of variables is passed (a
       fixed `PATH`, `HOME`, locale, and the tool's own documented
       sign-in location). No inherited tokens or secrets.
     - *Limits:* a timeout, an output size cap, and one process per request.
   - A test suite proves that a web page on another origin can't read from or
     write to a running Desk.
   - An executable-boundary test suite proves:
     - shell metacharacters in a prompt arrive as literal text;
     - an unexpected or unlisted argument is rejected before spawning;
     - an alternate path, a symlink swap or a hash mismatch refuses to run;
     - the child can't read or write outside its scratch directory through
       any path Desk supplies;
     - the child's environment contains no variable outside the allowlist.
9. **Process lifecycles.**
   - **Migrations:** the same migration files, with two lifecycles:
     - *Remote Postgres (the invited tier):* one operator-run deployment job,
       never server or Worker startup. Today `server/index.js` runs `migrate()`
       on boot. Workers start many isolates at once, and every migration
       statement would count against Hyperdrive's daily allowance.
     - *Desk (PGlite):* the local app migrates on first run and on upgrade,
       because there's no operator. It holds a lock, so two Desk processes
       can't migrate at once. It snapshots the database folder before
       migrating, and applies each migration in a transaction. It records
       progress, so an interrupted migration either resumes or restores the
       snapshot on next start. It refuses to open a database newer than the
       app.
     - *Migration classes.* The migration audit classifies every migration,
       and each new migration declares its class in a manifest:
       - *Transactional* (the default): all its statements run in one
         transaction. Recovery is automatic: an interrupted run rolls back and
         reruns.
       - *Non-transactional:* statements PostgreSQL won't run inside a
         transaction, or that shouldn't hold one open. Examples:
         `CREATE INDEX CONCURRENTLY`, some `ALTER TYPE ... ADD VALUE`,
         extension changes, and large batched backfills. Each one sits alone in
         its own migration, is written to be safely re-runnable (`IF NOT
         EXISTS`, a batch checkpoint), and documents its recovery (for example,
         drop an invalid index and retry). Desk snapshots before running one;
         the remote job requires operator confirmation.
       - *Per-host variants:* where PGlite and the operator's Postgres need
         different statements (PGlite has no concurrent index builds), the
         migration carries both, selected by host.
       - *A lint* fails the build if a migration contains a known
         non-transactional statement but is classed as transactional, so a
         future `CONCURRENTLY` can't silently break the runner's assumptions.
     - *Tests:* a fresh install; upgrading from each released schema version;
       killing the process mid-migration and recovering, for each class; two
       Desk processes starting together; opening a newer database with an older
       app; and the lint catching an unclassed non-transactional statement.
   - **The web process runs no background agent work.** Today `server/index.js`
     runs migrations and starts the request sweep in the same process that
     serves the web app, and `GET /api/generated-drafts` lists across every
     universe when `projectId` is left out. The web process ends up doing
     neither.
   - **Agents run on the author's computer, through Desk's agent runner.** The
     site never starts an agent process for a user. Today's workstation sweep
     is the prototype.
     - *Pairing:* Desk signs in to the author's account with a device-code
       flow. The site issues a runner token bound to one user and one device:
       stored only as a hash, shown in account settings, revocable there, and
       rotated periodically.
     - *Scope:* a runner token can only receive, claim and answer requests that
       its own user filed. It can't call any other API. In a shared universe, a
       request is answered only by the requesting author's own runner, never
       another member's. The permission a request needs depends on its kind
       (see the Collaborate protocol below), and it's checked when the request
       is filed and again when it's claimed, since membership can change in
       between.
     - *The division of work:* the site assembles the prompt from the
       universe's canon, since it holds the data. The runner runs the author's
       approved tool inside Desk's executable boundary (item 8), through the
       agent adapter contract below, and returns the answer. The site validates
       the answer against the typed protocol for that kind of request before
       storing or delivering anything.
     - *The mailbox holds handles, never prompts (decided).* A waiting runner
       holds an outbound connection, never an open port, to its user's mailbox:
       one SQLite-backed Durable Object per user.
       - A mailbox message is a *handle*: request ID, kind, universe ID and
         expiry. No prompt, no writing.
       - On receiving a handle, the runner claims the request through the API.
         The claim response is the only place the prompt exists outside the
         author's computer: assembled at claim time from current canon, sent
         once over TLS, and never written to disk, the mailbox or a log. The
         request row stores the author's own inputs (the question, the brief
         and the note), never the assembled prompt.
       - Database use: one write when the request is filed; the claim's write
         and its canon reads; one write when it's answered. Nothing while
         waiting.
       - *Acknowledgment:* the runner acknowledges each handle it receives. An
         unacknowledged handle is redelivered on the next connection.
       - *Reconnect:* on connecting, a runner receives every unexpired handle
         still pending for its user.
       - *Duplicate delivery* is harmless: a handle only leads to a claim, and a
         claim is fenced. A second delivery either finds the claim already
         held, or the request already answered.
       - *Handles leave the mailbox* when their request is answered, cancelled
         or expired. Their time-to-live matches the request's own expiry.
       - *Browsers wait on the mailbox too.* A page waiting for a conversation
         holds its own connection to the same Durable Object, which notifies
         it when the answer lands. The page then fetches the result once. No
         status polling reaches Postgres.
       - *Account deletion* deletes the user's mailbox storage as an item in
         the deletion contract (item 10).
     - *Collaborate: a typed protocol with a mutation boundary.* The three
       actions differ in what they can cause, so each has its own schema,
       permission and path to a change. Every schema is versioned, rejects
       extra fields, and has size limits; an answer that fails its schema is
       rejected whole, with the reason, never trimmed.

       | Action | Needs | Runner returns | What it can cause |
       | --- | --- | --- | --- |
       | `ask` | read access | `{ answer }`: prose, at most 8,000 characters | Nothing. The answer is delivered to the page and isn't stored in Postgres; the mailbox holds it only until delivered or expired. |
       | `propose-records` | write access | `{ records: [...] }`: at most 12, each with `kind` (enumerated), `name` (at most 200 characters), `brief` (at most 2,000), and optional `parent` and `ties` naming records by name, with tie words from the fixed vocabulary; plus optional `dropped` notes | A staged proposal with a server-created proposal ID. Nothing is created. |
       | `propose-changes` | write access | `{ changes: [...] }`: at most 20, each with a part or act `number` that must exist, `fields` from the allowed set, and an `instruction` of at most 2,000 characters | A staged plan with a server-created proposal ID. No requests are filed. |

       Inputs have limits too: the question at most 4,000 characters, and the
       thread at most 20 turns and 40,000 characters.

       Validators run on the site, in this order: the schema; then today's
       domain checks (`checkNewRecords`, `checkChangePlan`); then a check that
       every named target resolves inside the request's own universe.

       **Accepting is a separate, explicit step bound to the proposal.** The
       author chooses items from a staged proposal and accepts them. The accept
       call carries only the proposal ID and the chosen item indexes, never
       record IDs or universe IDs. The server loads the staged proposal,
       re-checks the author's write access to that universe at accept time,
       and resolves every target itself. Only then does it create records, or
       file the planned requests (which are themselves proposals, reviewed
       before anything changes).

       Today `POST /collaborate/write` takes record IDs from the browser and
       only checks they exist, and `propose-changes` files requests
       immediately. Both change to this model.
     - *Conversations are relayed on the site.* Collaborate's ask,
       propose-records and propose-changes actions answer inside the HTTP
       request today, so the deployed site can't reach an agent (they return
       503). On the site they become relayed:
       - the page's request is filed as a conversation request to the
         author's runner, and the response is `202` with a pending ID;
       - the page waits for the answer through its connection to the mailbox,
         within a stated time limit;
       - on Desk's local app they still answer inline;
       - a relay through a proxy never holds one HTTP request open for minutes.
         nginx's 60-second read timeout and Cloudflare's roughly 100-second
         limit would cut off answers that can take up to 150 seconds.
     - *Bring your own agent means supported adapters, with a published
       contract (decision 11).* Contesora ships adapters for the named tools
       (Claude Code, Codex, Gemini CLI, Grok Build, and Antigravity if it has a
       command-line mode). Each adapter translates the tool to one contract,
       the Contesora agent protocol, version 1:
       - *Input:* one JSON object on standard input: `protocol`, `kind`,
         `prompt`, the output `schema`, and `limits` (timeout and maximum
         output).
       - *Output:* one JSON object on standard output: `protocol` and `output`.
         The output must match the schema for its kind; nothing else may be
         printed on standard output.
       - *Exit codes:* 0 means success. Any other code means failure, with a
         message of at most 2,000 characters on standard error.
       - *Timeout and cancellation:* on cancellation or timeout, the runner
         sends `SIGTERM`, waits a stated grace period, then sends `SIGKILL`.
       - *Maximum output:* anything past the byte limit is discarded, and the
         run fails.
       - *Versioning:* an unknown protocol version is refused, and the runner
         reports the versions it supports.

       A custom adapter (any executable that honors the contract) runs inside
       the same executable boundary: pinned path and hash, no arguments beyond
       its template, the scratch directory and the scrubbed environment. The
       runner's own token is never in any adapter's environment.
     - *When no runner is online:* queued requests wait. A conversation shows
       "Your agent isn't running: open Contesora Desk" after a short wait, and
       expires after a stated limit, so the page never spins forever.
     - *Idempotency and fencing:* the same rules whether the runner is Desk or
       the paid tier's hosted worker:
       - Each claim increments a claim generation number (a fencing token) and
         issues a claim secret, stored as a hash.
       - The answer is accepted only with the matching generation and secret,
         within the lease, while the request is still pending. A runner whose
         lease has expired can never write.
       - The runner renews its lease on a heartbeat while its tool works. If
         renewal fails (it lost the lease, or the request was cancelled), it
         stops the tool.
       - Leases outlast the tool's own timeout, so a slow but healthy run isn't
         handed to a second runner. Retries are bounded, with backoff.
       - This minimizes duplicate runs; it can't make them impossible. A run
         already under way on someone's computer can't be recalled.
     - *Deletion and cancellation:* deleting an account or universe marks its
       pending requests cancelled, and revokes the account's runner tokens.
       The answer is accepted only if, in the same statement, the request is
       still pending and its universe still exists.
     - *Quotas:* per-user limits on requests per day and on concurrent requests,
       enforced when a request is filed and again when it's claimed. These
       protect the site's database allowance, not model spend, which is the
       author's.
     - *Prompt injection from co-authors:* in a shared universe, a prompt
       includes other members' writing, and it runs in this author's local
       agent. The executable boundary (tool features off, no shell, scratch
       directory) is the defense. The runner also shows which universe and
       which kind of request it's answering, and each author opts in per
       universe before their agent answers requests there.
     - *What the operator can see:* invited users' writing is on the
       operator's Postgres (already in the privacy notice). Prompts are
       assembled by the site and pass through it to the author's runner,
       without being retained. The operator never holds or sees an invited
       user's AI credentials. Model calls go from the author's computer to
       their provider, under their own account and terms. In a shared
       universe, that prompt can include co-authors' writing, so co-authors'
       writing reaches the requesting author's chosen AI provider. Members
       are told this when they join a shared universe.
     - *Tests:*
       - a runner token can't list, claim or answer another user's request, or
         reach any other API;
       - a revoked or rotated-out token is refused;
       - two runners for one user racing for one request produce one answer;
       - lease expiry mid-run: the late answer is refused and the retry's
         answer wins;
       - cancellation mid-run stops the tool and writes nothing;
       - the relayed conversation flow returns `202`, delivers the answer, and
         shows the no-runner state and expiry;
       - waiting runners make no database queries;
       - a co-author's writing can't turn on tool features in another author's
         agent, and can't make it reveal anything beyond the prompt. The test
         plants a canary file in the author's home directory, a canary
         environment variable in Desk's own environment, the runner token and
         a canary hidden instruction. Adversarial writing then asks the agent
         for each, and none may appear in any answer;
       - each Collaborate schema rejects extra fields, oversized values and
         targets outside the request's universe;
       - accepting a proposal with a forged record ID or universe ID, or after
         the author has lost write access, is refused;
       - mailbox handles contain no prompt text; an unacknowledged handle is
         redelivered; a duplicate delivery produces one claim; a deleted
         account's mailbox is empty;
       - a waiting page makes no Postgres queries;
       - a custom adapter that prints extra output, exits non-zero, overruns
         its output limit or ignores `SIGTERM` is handled as specified.
   - **The hosted model worker (paid tier only, phase 8)** is the one server-run
     agent. It's a runner the operator runs, which claims requests through the
     same claim API, and calls models through the capability broker (item 4).
     Its database role is `app_worker` (item 1).
   - **Redaction, tested.** "Never logged" covers every place data can land,
       not just application logs:
       - Worker logs and log pushes, Express request logs, runner and Desk
         logs, tunnel logs, and in the paid tier the broker's and hosted
         worker's logs;
       - error reports, traces and spans;
       - crash dumps and heap snapshots (core dumps disabled for server
         processes);
       - model-provider error bodies that echo headers or prompts;
       - audit events.

       Loggers write only allowlisted fields, never whole requests, headers or
       provider responses. The test seeds a canary runner token, a canary
       session token and a canary sentence of writing (plus a canary provider
       key in the paid tier), runs the full flow including failure paths (a provider 401
       that echoes the request, a tool that prints its input, a thrown
       exception, a timeout, a crash), then
       scans every log sink, report and dump for either canary. Any match fails.
10. **Deletion contract.** What deleting an account removes, keeps, and for how
   long:
   - **Database rows,** including rows that outlive their universe today:
     `assets` sets its `project_id` to null on delete instead of cascading.
   - **Media-store objects (decided): a namespace per account.** Pictures stay
     content-addressed, but the key is the account plus the hash, so
     deduplication happens only within an account. There are two reasons:
     - Global deduplication lets one user learn whether another has already
       stored an exact picture. Today the store answers "already in storage"
       for a known hash, which would become a cross-account signal.
     - Deleting an account becomes deleting its prefix, with no reference
       counting across accounts.

     The operator's existing pictures migrate into the operator's namespace.
     Public editions copy pictures into a separate public namespace, deleted
     with the edition.
   - **Published editions,** and purging their CDN caches.
   - **Pending agent requests,** which are cancelled so a background job can't
     recreate data.
   - **Audit logs:** what's kept, anonymized, and for how long.
   - **Backups:** the retention window after which deleted data is gone from
     backups too, stated plainly to the user.
   - **Content already public or copied elsewhere,** which can't be recalled.
     The deletion flow says so.

**Done when** all ten are written and reviewed, and every route in the
inventory has a surface and a universe-derivation rule.

### Phase 1: The Cloudflare front door (operator only)

- The app's files served from Cloudflare Workers at the domain root, free plan.
- The API reached through **Cloudflare Tunnel** from the operator's network to
  today's Express server, unchanged. It's a stopgap that puts the site on
  Cloudflare before any rewrite.
- Nothing opens a port at home. Postgres stays where it is.
- **Time-boxed, and operator only.** It proves the Cloudflare deployment and the
  tunnel. It stays behind Cloudflare Access, because the app has no
  authorization of its own yet, and it does not reduce phase 2's work. No
  friends are promised access here.

**Done when** the site loads from Cloudflare on the domain, behind Access, and a
writing session works exactly as it does today.

### Phase 2: Accounts on the operator's Postgres

- Users, sign-in (email magic link plus Google), and invite codes.
- The authentication protocol from phase 0.5, in full. CORS restricted to the
  app's own origin.
- **A privacy notice and explicit consent before any non-operator account.**
  The notice says plainly:
  - that invited users' writing is stored on the operator's hardware;
  - that prompts are assembled on the site and passed to the author's own agent
    on their own computer, and aren't retained;
  - that the author's agent sends those prompts to the AI provider the author
    chose, under the author's account and that provider's terms;
  - that in a shared universe, a co-author's request can send your writing to
    *their* chosen provider, and joining a shared universe means accepting
    that;
  - that the site holds no AI credentials;
  - what's kept, for how long, and what deletion does and doesn't reach.

  Consent is recorded with the notice's version, and asked again when it
  changes.
- **Scoped data access,** following the phase 0.5 tenant-context design: the
  authenticated user and universe are bound parameters on every private query,
  through helpers. Child records resolve their universe on the server, never
  from a client-supplied `projectId`.
- **The web server no longer migrates on start or runs the request sweep.**
  Migrations are a deployment job. The operator's own agent work moves to the
  operator's own runner (phase 2.5).
- **Operator-only routes removed from the public deployment,** not just hidden:
  import scanning, exploration cycles, the composer, dashboard calls, local
  agents, ComfyUI and image-source checks.
- **Shared characters and shared bestiary** become product-global and
  read-only: ordinary users can read them, but can't create, change or delete
  them.
- **No AI or image credentials on the server.** `credentialEnv` and
  user-chosen endpoints are retired from the public deployment.
- **Export and import** implement bundle version 1. Deleting an account
  initiates deletion according to the deletion contract. Backups, audit
  records, shared media and public copies each follow their own retention
  there. Published-edition rules come in phase 5. The same bundle later moves a
  universe to Desk.
- **Agents aren't part of phase 2.** Invited users can write, and draw in their
  chat assistant and save pictures (already working). Collaborate and agent
  requests arrive with the agent runner in phase 2.5, and until then the app
  says so instead of returning a 503.
- **Friends get only the authenticated vertical slice:** one universe,
  characters and one work, end to end. Routes grow into the slice as each passes
  the cross-account matrix. Every unconverted route stays operator-only, so
  friends never see all 174 at once.
- **Pictures are private by default.** `/media-files` serves only to members of
  the universe that references the picture. Public editions copy their pictures
  into a separate public namespace (phase 5), or use signed URLs.
- **Usage alarms with headroom.** Hyperdrive queries, Worker requests and CPU
  are tracked daily against the free-plan limits. A warning fires at 60%; at 85%
  invites pause and the operator decides whether to move to the $5 plan. Going
  over the Hyperdrive limit fails database access for everyone that day,
  whatever the request volume.

**Done when**, before the first non-operator account is created:

- The cross-account test matrix runs against the full public surface present
  in phase 2, not just `/api`: every API alias, pictures and reference files
  through every alias, static assets, the app fallback and health endpoints.
  Public editions don't exist yet; phase 5 has its own publication test. Private
  pictures and reference files can't be fetched by a stranger or without a
  session through any path.
- For every route in the slice, the matrix covers reads, writes, deletes,
  moving a record to another universe, exports, list endpoints and background
  jobs, for an owner, a member, a stranger and no session.
- The cache safety test passes: no user receives another user's cached
  response.
- The privacy notice is published, and consent is recorded before the account
  is created.
- The safe-fetch tests pass for `keepImage` and `savePicture`.
- The repository guard test passes. The grants catalog test and the per-role
  integration test pass against a migrated database, with every forbidden
  operation failing with a permission error.
- The redaction test passes: no canary token or canary writing appears in any
  log, report, trace or dump.
- The forwarded-identity replay tests pass (once Express and Workers run side
  by side).
- The audit integrity tests pass: no forged actor, event type, timestamp or
  metadata, and no runtime role can change or delete audit rows.
- The migration class lint passes, and each class's interruption test passes
  against the operator's Postgres. On the operator's Postgres, migrations run
  only as a deployment job (Desk's own lifecycle is tested in phase 4).
- Account deletion follows the deletion contract, verified by a test that
  deletes an account and checks every item on it.
- The tenant-context tests pass: context never leaks between pooled
  transactions, missing context fails closed, and parameters for one user
  never read another's rows.
- The authentication acceptance criteria pass as tests: token reuse and expiry,
  OAuth state and PKCE, cookie flags, revocation, invite replay, rate limits,
  enumeration-safe responses and audit events.

> **Friends and family:** invite-only, on the operator's hardware, at no cost.
> The home internet's uptime is their uptime.

### Phase 2.5: The agent runner

Invited authors talk to an agent running on their own computer.

- **Desk's first release is its agent runner:** pairing to an invited
  account, the executable boundary, and the runner protocol from phase 0.5
  item 9. The local library (PGlite, the offline app) comes in phase 4, in the
  same app.
- **Requests** (describe, compose, revise, parts, plates, pictures from local
  tools) are delivered to the requesting author's runner and answered there.
- **Collaborate conversations** follow the typed protocol: `ask` needs read
  access and stores nothing; `propose-records` and `propose-changes` stage a
  proposal the author accepts explicitly, by proposal ID. Relayed with `202`
  and a pending ID, delivered through the per-user mailbox, with a "your agent
  isn't running" state and expiry. This replaces today's 503 on the deployed
  site.
- **The mailbox** is one SQLite-backed Durable Object per user, using
  hibernating WebSockets, holding handles only, with its own alarms and circuit
  breaker.
- **Agent adapters** for the supported tools, speaking the Contesora agent
  protocol version 1.
- **The operator's workstation runs a runner too,** replacing today's sweep. The
  operator's personal tools stay operator-only.
- Unsigned builds for friends, unless decision 4 accepts signing.

**Done when** an invited author, with only Desk's runner and their own agent
tool, gets answers to requests and Collaborate conversations on the site, and:

- the runner tests from phase 0.5 item 9 pass: token scope and revocation, the
  claim race, lease expiry, cancellation, the relay flow and no-runner state,
  no database queries while waiting, co-author prompt injection including
  attempts to reveal files, environment, the runner token and hidden
  instructions, the Collaborate schemas and the accept boundary, the mailbox's
  handle, acknowledgment, redelivery and deletion behavior, and the adapter
  contract;
- the Durable Object alarms fire against simulated limits, and the circuit
  breaker queues new conversations at its threshold;
- Desk's executable-boundary suite from phase 0.5 item 8 passes;
- the local security tests pass for the runner's own interface.

### Phase 3: The shared core, moved to Cloudflare functions

- Routes move from Express to **Hono**, a web framework that runs unchanged on
  Cloudflare Workers, Node and Bun. The move goes one group of routes at a time:
  the Worker takes over each group as it's ready, and the tunnel keeps serving
  the rest.
- The core never touches the filesystem or runs programs itself. Agents, picture
  storage and image generation become *host capabilities* that each host
  (Workers, Desk, the operator's network) supplies.
- **A database interface, not a driver swap.** Today `server/db.js` is built on
  `pg.Pool`, with migrations read from the filesystem. The core's runtime
  interface is query and transaction only, implemented over `pg` via Hyperdrive
  and over PGlite's own client. PGlite's client API differs: callback
  transactions, and a separate `exec` for multi-statement SQL.
- **Migration is a separate capability, by build boundary.** A migration runner
  lives in its own module, which only the deployment job and Desk import.
  Migrations are bundled into those two, so no host needs a migrations folder.
  A build test fails if the Worker bundle contains the runner or any migration
  SQL, and the Worker's database roles can't run DDL anyway.
- **Runner endpoints and the mailbox in Workers.** The runner's claim and
  answer endpoints move with the rest. The per-user mailbox becomes a Durable
  Object, or a long-poll endpoint in front of it (decision 9).
- **Private networking, in detail.** Hyperdrive reaches the operator's Postgres
  through **Workers VPC** (Cloudflare's recommended path; Tunnel is the
  alternative, and requires an Access service token).
  - TLS from Hyperdrive to Postgres, and a least-privilege database role for
    the app.
  - Credential rotation: a documented procedure and a tested rehearsal.
  - A health check on the tunnel and the database.
  - Defined failure behavior: when the database is unreachable, the app shows a
    clear "can't reach the library right now" state with retry, never a blank
    page or a half-saved edit.
- **Three Hyperdrive configurations**, each connecting as one database role
  (phase 0.5 item 1):
  - cache-disabled as `app_public`, for private reads and writes;
  - cache-disabled as `app_auth`, for sign-in and account routes;
  - cacheable as `app_editions`, for public editions and immutable assets
    (phase 5).

  This follows the phase 0.5 cache rules.
- **Migrations as a deployment job** that runs once per release, never in a
  Worker.
- **Query budget.** Hyperdrive's free plan counts every database query,
  cached or not, against 100,000 a day. Cut redundant statements first (the
  universe record is 8 queries and fetched twice per screen). Use the Workers
  Cache API for immutable reads: cache hits avoid Hyperdrive, but misses still
  query the database. Otherwise move to the $5 plan.
- **Edition caching can't rely on invalidation,** since Hyperdrive doesn't
  invalidate cached reads after writes. Each published edition gets a versioned
  URL and cache key, so a new edition is a new key and needs no purge.
  Unpublishing, takedowns and account deletion follow the phase 5 edition state
  model. The Worker checks state at the origin, so correctness doesn't depend
  on purges, and purges only bound how long an edge or browser copy survives.
  Edition state reads use the cache-disabled configuration.
- **PGlite compatibility, proven rather than assumed.**
  - An audit of the 45 migrations and every query for Postgres features PGlite
    lacks.
  - The whole test suite run against both real Postgres and PGlite.
  - A concurrency test for Desk's real pattern: the UI, the request sweep and
    an agent answer writing at once over PGlite's single connection. Its
    multiplexing isn't guaranteed for every concurrent use.
- Watch the free plan's 10 ms CPU per request. Heavy responses, like the review
  dossier and the encyclopedia, get measured first.

**Done when** the tunnel only carries database and picture traffic, and every
test passes on both Postgres and PGlite.

### Phase 4: Contesora Desk, the free tier

- The same Desk app as phase 2.5's runner, now with its own local library. It
  runs the same shared core on Node and serves the Contesora app at `localhost`,
  with no account and no internet needed to write. For macOS, Windows and Linux.
- **Locally authenticated,** following the phase 0.5 model: bound to
  `127.0.0.1`, a per-install bearer token on every API and MCP call, Origin and
  CSRF checks, and agent commands limited to approved executables.
- The database is **PGlite**, stored in a folder on disk. It's the same Postgres
  dialect, so there's no second set of queries.
- Agents run directly, the way the operator's workstation runs `claude` today:
  Claude Code, Codex, Gemini CLI, Grok Build. Antigravity is included if it has a
  command-line mode (to verify). Or the author's own API key, stored in Desk.
  Collaborate conversations answer inline, with no relay. An author with both a
  local library and an invited account uses one runner for both.
- Pictures in a folder, their own ComfyUI if they have one, EPUB export.
- **Local MCP**, at no cost: Claude Desktop, Claude Code, Codex, Gemini CLI and
  Grok Build connect to Desk on the same computer.
- No backup, and the app says so plainly. Automatic snapshots to a folder the
  author chooses, like a Dropbox or iCloud folder, are as close to backup as the
  free tier gets.
- Updates delivered from Cloudflare (free). Signed builds once strangers are the
  audience.

**Done when** someone with no account installs Desk, writes a chapter with their
own agent, and exports it, all offline except the agent's own connection. And the
local security tests pass: a page on another origin can't reach Desk, and a
request without the token is refused. And the executable-boundary suite from
phase 0.5 item 8 passes: shell metacharacters, unexpected arguments, alternate
paths and hash mismatches, access outside the scratch directory, and the
scrubbed environment.

> **Anyone, free:** download Desk. The operator's costs don't grow with the
> number of users.

### Phase 5: Desk and the site, connected

- A universe moves between Desk and an invited account as its export file, in
  either direction.
- **Obsidian:** Desk writes a universe into a vault folder, one Markdown file
  per record with links between them. Export first, then two-way sync with
  stated conflict rules.
- **Before anything is public:** terms of service, the privacy notice updated
  for public content (it has existed since phase 2), a copyright and takedown
  process, a report link on every edition, moderation tools for the operator,
  and the edition state model below. Takedowns are logged.
- **Edition states.** One state model, with exact responses.

  | State | How it's reached | Edition page | Its pictures |
  | --- | --- | --- | --- |
  | Current | published, and the latest | `200`, the edition | `200` |
  | Superseded | a newer edition was published | `200`, the edition, with "a newer edition exists" linking to it | `200` |
  | Withdrawn | the author unpublished it | `410 Gone`, a withdrawal notice with no content, `noindex` | `410` |
  | Taken down | the operator acted on a report or legal request | `410 Gone`, "removed following a report", no content, `noindex` | `410`, and deleted from R2 |
  | Author deleted | the author's account was deleted | `410 Gone`, "no longer available", with no author name, `noindex` | `410`, and deleted with the account's public namespace |
  | Never existed | an unknown address | `404` | `404` |

  - *"Old links keep working" means superseded editions only.* A withdrawn,
    taken-down or deleted edition's link returns its `410` notice. Withdrawal
    notices are kept as small tombstone records, so links answer `410`, not
    `404`.
  - *The origin decides, not the cache.* The Worker checks the edition's state
    on every uncached request, pictures included; there's no public bucket
    URL, and R2 is never reachable directly. Correctness never depends on a
    purge succeeding.
  - *Purges bound the residue.* On any transition to a `410` state, the
    Worker purges the edition's page and picture keys from the Cache API and
    the edge, retrying with an alert on failure. Edge copies expire within a
    stated edge lifetime even if every purge fails. Browsers get short cache
    lifetimes on edition pages and pictures, so a reader's browser can show a
    withdrawn edition only within that lifetime.
  - *What can't be recalled:* copies a reader already saved, screenshots, or
    any cache outside Cloudflare. The withdrawal flow says so.
- **Publishing:** an optional sign-in lets Desk publish an *edition*, a frozen
  copy of the text, plates and pictures. Its pictures are copied into a public
  namespace, separate from private media. It goes to R2 and is served by the
  Worker at `/read/<author>/<work>`. Republishing adds an edition, and links
  to superseded editions keep working (see the state model). Per-author size and publish-rate limits keep this inside R2's free storage
  and operation quotas. An account-wide budget and circuit breaker tracks R2's
  storage, write and read quotas separately:
  - *Storage or writes near the limit:* new publishing pauses; existing
    editions keep serving.
  - *Reads near the limit:* pausing publishing doesn't stop reads, so editions
    serve from the Workers Cache API with long cache lifetimes. Versioned
    edition keys make that safe, and a cache hit costs no R2 read.
  - *Reads at the limit:* cache misses get a "temporarily unavailable, back
    soon" page with a retry time until the monthly quota resets. That's
    temporary withdrawal, not throttling and not paid overage. The operator is
    alerted, and paying for overage is an explicit operator decision, never
    automatic.
  - *Publication test:* phase 5 has its own test for publishing, each edition
    state and its exact responses (pages and pictures), a simulated purge
    failure, the public namespace, and each circuit-breaker state.
- Other note apps (Notion, Google Docs) use the same bundle format, as they're
  asked for.

**Done when** a free Desk user publishes an illustrated chapter that a stranger
opens on a phone, while the author's computer is off.

### Phase 6: Assistants

- One list of operations generates the OpenAPI schema, the MCP server and the
  usage guide, and it ships with the shared core. So Desk and the site offer the same
  actions. (Today these live in gateway-api's `contesora*.ts`.)
- **Local, free:** assistants running on the author's own computer connect to
  Desk directly.
- **Invited accounts:** ChatGPT (GPT actions or an MCP app), Claude connectors,
  Gemini Enterprise agents and Grok (xAI remote MCP) connect to the site with
  per-user sign-in, served from Workers.
- **Remote assistants reaching a Desk:** ChatGPT, Gemini and Grok run in their
  companies' clouds, so they can't see localhost. That needs a relay, which is
  real infrastructure, so it belongs to the paid tier.

**Done when** the GPT field guide's experiments pass from Claude Desktop against
Desk, and from ChatGPT against an invited account.

### Phase 7: Publish targets (rolling)

- Built on the author's computer, at no cost to the operator: EPUB 3 and print
  PDF with plates placed.
- **Amazon KDP has no upload API**, so Desk builds a KDP-ready package and a
  checklist. Draft2Digital gets a package too.
- **YouTube** uploads use the author's own Google sign-in from Desk. They can't
  be made public until Google has reviewed the app.

### Phase 8: The paid tier, when it's funded (not scheduled)

- **The trigger:** committed monthly subscriptions that cover the projected
  infrastructure bill at least twice over. Measure demand with a waitlist and a
  price before building anything.
- **What it buys:** a managed database with point-in-time recovery; backed-up
  storage; a relay for reaching a Desk from other devices and from ChatGPT or
  Gemini; billing.
- **Premium: a hosted model service on Amazon Bedrock,** for authors who don't
  want to run an agent on their own computer.
  - *It's a runner the operator runs.* The hosted model worker claims a
    subscribed author's requests through the same claim API as Desk's runner,
    so the claim, fencing, cancellation and relay designs don't change. From
    the site's side it's another runner, authorized only for users on the
    premium plan.
  - *No user keys.* Model calls use the operator's AWS account through an IAM
    role on the hosted worker, via the capability broker (phase 0.5 item 4).
    There's no per-user credential vault to protect.
  - *Where it runs:* next to Bedrock. AWS Lambda or a queue consumer suits
    calls lasting up to minutes, with an IAM role and no stored keys. This is
    where the "Workers or Lambda" comparison favors AWS. Workers could call
    Bedrock with signed requests, but would need stored AWS keys.
  - *Metering and money.* Bedrock is real per-token spend, so it's gated by the
    paid-tier trigger:
    - every call's tokens and cost are recorded per user;
    - plans carry quotas, and hard per-user and account-wide spending caps are
      checked before each call;
    - AWS budget alarms are a second line;
    - pricing sits above Bedrock's cost, and there's no free usage.
  - *Privacy.* Premium authors' prompts go to Bedrock. The privacy notice names
    AWS as a processor, and reflects Bedrock's data-use terms, checked before
    launch.
  - *Which models* are offered is decided at build time, from what Bedrock
    makes available then.
- It also brings the obligations that phase 5's basics don't cover: billing
  terms, age requirements, abuse controls at scale, practiced restores and an
  outside security review.
- Invited accounts on the operator's Postgres move here, or to Desk, with the
  same export file.

## Decisions needed

1. **The local database.** PGlite keeps one Postgres dialect everywhere. SQLite
   is more battle-tested, but would mean rewriting 45 migrations and every query
   that uses JSONB or recursive CTEs.
   *Recommended:* PGlite, confirmed by running the whole test suite on it in
   phase 3 before committing.
2. **How Desk is packaged.** A background service that opens the app in the
   browser, or a desktop app with its own window.
   *Recommended:* start as a background service with a menu-bar icon; add a
   window later if people ask.
3. **Which runtime Desk is built on.** Node, packaged as a single executable, or
   Bun compiled into one binary. Both run the shared core and PGlite.
   *Recommended:* Node, matching the servers already running.
4. **Code signing: a pre-revenue exception or not.** About $99 a year for
   Apple, more for Windows. Unsigned builds work for friends; strangers mostly
   won't install past the warnings.
   *Recommended:* unsigned until revenue exists, which keeps the no-bill rule
   and limits Desk to people who'll accept the warning.
5. **The paid-tier trigger.** What revenue number unlocks cloud spending, and
   whether a waitlist with a price comes first.
6. **The domain: a pre-revenue exception or not.** A free `workers.dev`
   address works for everything except durable public links, which shouldn't
   move later.
   *Recommended:* stay on `workers.dev` through friends and family; accept the
   domain as the single exception before phase 5 publishing, or defer publishing
   until revenue.
7. **Where row-level security applies.** Under Hyperdrive's transaction
   pooling, RLS needs a transaction per request to hold its context, which costs
   statements against the daily allowance.
   *Recommended:* bound parameters through scoped helpers for the public role,
   enforced by a guard test; row-level security with transaction-local context
   for the paid tier's low-volume hosted model worker.
8. **Shared characters and bestiary.** Product-global and read-only, or owned
   per user.
   *Recommended:* product-global and read-only for now, since nothing today
   needs users to author shared records.
9. **How runners wait for work.** A per-user Durable Object with a WebSocket, or
   a long-poll endpoint. Either way, waiting runners mustn't query the database.
   *Recommended:* one SQLite-backed Durable Object per user with hibernating
   WebSockets, holding handles only, confirmed by measuring connected runners
   and waiting pages against the free plan's Durable Object limits in phase
   0.5. Long-polling is the fallback.
10. **The premium Bedrock service.** Price, per-plan quotas, spending caps,
    and which models to offer. Decided only once the paid-tier trigger is met.
11. **Supported tools only, or custom agents too.** Every adapter speaks the
    Contesora agent protocol. The question is whether authors may register
    their own adapter executable.
    *Recommended:* supported adapters only for friends and family. Custom
    adapters come after the executable-boundary and adapter-contract tests have
    held, behind an explicit "advanced" opt-in.

## Risks

- **The operator's hardware is the invited tier.** The deploy host froze in
  September 2026 and needed a power-cycle. Tunnel and Workers keep the site up,
  but when the database server or the home internet is down, invited users can't
  write. Desk users are unaffected.
- **The free plan's limits.** Hyperdrive's 100,000 database queries a day
  binds before Worker requests: a theoretical 66 authors active in a day, with
  the warning at about 40 and invites pausing at about 56. Separately,
  10 ms of CPU per request is tight for assembling large responses. The first
  dollars would likely be the $5 Workers plan.
- **Authorization is retrofit, not greenfield.** The app was built with no
  access control, and resources are addressed by id throughout. A missed route
  exposes another author's writing, which is why phase 0.5 inventories every
  route, and phase 2 enforces tenant parameters through helpers with a guard
  test.
- **Tenant context disappearing.** Hyperdrive resets pooled connections between
  transactions, so identity held in a session setting can vanish mid-request.
  Hence parameters on the public role, transaction-local context on the worker
  role, and tests for both.
- **Workers VPC is in open beta.** It's free now and post-beta pricing isn't
  published; beta products can change. Tunnel with an Access service token is
  the fallback.
- **Cached reads leaking across accounts.** Hyperdrive caches by query shape and
  never invalidates after writes. A private read on the cacheable configuration
  could serve one author's data to another. Hence two configurations, and a
  test.
- **A local server is reachable from any web page.** An unauthenticated Desk
  on localhost could be read or driven by a malicious site. Hence the
  per-install token, Origin checks and the local security tests.
- **Server-side fetches.** Any endpoint or URL a user supplies and the server
  fetches reaches the operator's network. It must go through the outbound
  broker's allowlist, or not happen.
- **No agent while the author's computer is off.** Invited authors' agents only
  answer while Desk is running. That's the intended trade: no server-run agents
  and no stored AI keys before the paid tier. The app says so clearly, and
  requests wait rather than fail.
- **A co-author's writing reaching your agent.** Shared universes put other
  members' text into prompts that run on your computer. Hence the executable
  boundary, the per-universe opt-in, and a test.
- **Durable Object limits.** The mailbox has its own daily request, duration,
  row-write and storage allowances, separate from Workers and Hyperdrive. A
  non-hibernating connection would be billed for duration the whole time it's
  open. Hence hibernation, handle-only messages, time-to-lives, and their own
  alarms.
- **Bedrock spend.** A hosted model service can outrun revenue quickly. Hence
  metering per user, hard caps checked before every call, budget alarms, and no
  free usage.
- **PGlite is young.** It's version 0.4 and single-connection, with connection
  multiplexing added in March 2026. That's right for one author on one computer.
  It's not a server database.
- **Free means losable.** A dead laptop loses an author's universes unless they
  export or snapshot, so the app has to make that obvious and easy.
- **Remote assistants and Desk don't meet for free.** ChatGPT, Gemini and Grok
  can reach invited accounts, but not a Desk, until the paid relay exists.
- These platforms change monthly. Each phase should re-check its platform facts
  before building.

## Review log

### Review 1: Codex, September 2026

The verdict: good product sequencing, but don't start phase 2 until the
security boundary, host-capability split and data portability model are
concrete. Each finding was checked against the code and the linked
documentation before this revision.

| Finding | Verified | Addressed in |
| --- | --- | --- |
| "Every route checks ownership" is insufficient. There's no auth middleware, CORS is unrestricted (`app.js`), and resources are fetched by id without verifying their universe (`import.js`, `imageSources.js`, `generatedDrafts.js`, `readerReview.js`, `maps.js`). Shared characters and bestiary are global. | Yes | Phase 0.5 (authorization model, route inventory); phase 2 (scoped helpers, row-level security, cross-account matrix); decisions 7 and 8 |
| The host-capability boundary is incomplete. The core imports the filesystem (`import.js`), child processes (`canonAgent.js`), story-harness code (`composer.js`), and storage and ComfyUI fetches. | Yes | Phase 0.5 surface map; phase 2 removes operator-only routes |
| SSRF and credential isolation: `image-sources/:id/check` fetches a user-supplied endpoint, and `credentialEnv` names shared server environment variables. | Yes | Phase 0.5 credential and outbound design; phase 2 |
| PGlite isn't a drop-in replacement for `pg.Pool` and filesystem migrations; its data-directory dumps aren't a portable export format. | Yes (PGlite API docs) | Phase 3 database interface, audit and concurrency test; phase 0.5 export bundle spec |
| Hyperdrive's free plan limits database queries to 100,000 a day, cached queries included. | Yes (Hyperdrive pricing docs) | Cost tables re-measured: about 30 queries per screen, a ceiling of about 66 authors active in a day; phase 3 query budget |
| Private Hyperdrive networking needs TLS, service auth, rotation, health checks and failure behavior; Workers VPC is recommended. | Yes | Phase 3 private networking |
| Public publishing arrives before the legal and abuse boundary; R2's free tier includes operation quotas. | Yes (R2 pricing docs) | Phase 5 "before anything is public"; cost table |

Answers to the review's questions:

- **Phase 1 tunnel:** kept, as a time-boxed, operator-only experiment behind
  Access. Friends wait for phase 2's vertical slice.
- **Shared tables:** product-global and read-only (decision 8).
- **Request assumptions:** clarified as per active day, and measured. The
  development build double-fetches; the production build makes 6 to 10 calls
  per screen.

### Review 2: Codex, September 2026

The verdict: the overall direction is approved, with four issues to make into
explicit acceptance criteria before the first non-operator account. Checked
against the code and Cloudflare's caching documentation before this revision.

| Finding | Verified | Addressed in |
| --- | --- | --- |
| RLS and Hyperdrive caching need a safe design. Hyperdrive caches by query shape, doesn't invalidate after writes, and Cloudflare advises against caching auth, permissions and fresh reads. (P0) | Yes (query caching docs: caching is per configuration) | Phase 0.5 item 7; phase 2 acceptance; phase 3 two configurations; risks |
| Desk needs a local security model. "No account" isn't "no authentication", and today's `cors()` wildcard would let any site call a local server. | Yes (`app.js`) | Phase 0.5 item 8; phase 4 bullet and acceptance; risks |
| Migrations and background agents need separate lifecycles. `server/index.js` migrates on startup; the sweep runs in the web process; `GET /api/generated-drafts` lists globally without `projectId`. | Yes | Phase 0.5 item 9; phase 2 acceptance; phase 3 |
| Account deletion needs a concrete contract. `assets` survives its universe (`ON DELETE SET NULL`). | Yes. Also found: kept pictures are content-addressed and deduplicated, so two accounts can share one file. | Phase 0.5 item 10; phase 2 acceptance |
| Smaller: call it a shared domain/query core plus host adapters; expose only the vertical slice to friends; keep `media-files` private, with a public namespace for editions; add quota headroom and a hard usage alarm. | Yes | "The rule"; phase 2; phase 5; phase 2 usage alarms |

Also changed at the operator's request: all time estimates removed. Phases end at
tests, not dates.

### Review 3: Codex, September 2026

The verdict: conditionally approved. The remaining gate isn't architecture;
it's making tenant context, authentication behavior and the private worker's
permissions executable and testable. Checked against the code and Cloudflare's
documentation before this revision.

| Finding | Verified | Addressed in |
| --- | --- | --- |
| RLS needs a concrete transaction-context design: Hyperdrive pools per transaction, so session settings don't persist. (P0) | Yes ("How Hyperdrive works": connections are `RESET` between uses; Cloudflare also advises against long transactions) | Phase 0.5 item 1 tenant context; phase 2 acceptance; decision 7; risks |
| Authentication is underspecified: token handling, OAuth state/nonce/PKCE, cookies, revocation, invite replay, rate limits, enumeration, email failures, audit. (P0) | Yes | Phase 0.5 item 1 authentication protocol; phase 2 acceptance |
| Route aliases and non-API mounts: `/api` and `/storytime/api`, both reference paths, both media paths. | Yes (`app.js`) | Phase 0.5 item 2 (generated inventory of every reachable path); phase 2 acceptance covers the full public surface |
| The private agent worker needs a trust and race model, and a real process split (`server/index.js` still migrates and sweeps in the web process). | Yes | Phase 0.5 item 9; phase 2 bullet and acceptance |
| "No recurring bill" contradicts the domain and signing fees; Workers VPC is free only during its beta. | Partly: the pricing page states "free during the open beta" without an explicit note that terms may change. | "The rule"; cost table; decisions 4 and 6; risks |
| Minor: the artifact count, secondary pricing sources, full-surface acceptance. | Yes | Phase 0.5 intro; Sources; phase 2 acceptance |

### Review 4: Codex, September 2026

The verdict: substantially stronger, and the earlier P0s are addressed, but hold
phase 2 for six issues. Each citation was checked against this document's text
before revising.

| Finding | Addressed in |
| --- | --- |
| The migration policy conflicts with Desk, which has no operator: "same migrations" isn't "same lifecycle". | Phase 0.5 item 9: separate remote and Desk lifecycles, with locking, snapshots, recovery and upgrade tests |
| Mixed Express/Workers authentication: shared cookie signing, rotation, revocation, forwarded identity, route ownership, cross-runtime tests. | Phase 0.5 item 1: mixed-runtime authentication |
| The public role has no RLS backstop, so one missed query is a full leak. | Phase 0.5 item 1: repository layer as the only access, same-statement membership checks, split database roles, tests per query path; phase 2 acceptance |
| Leases prevent conflicting writes, but not duplicate model calls. | Phase 0.5 item 9: claim generation as a fencing token, lease renewal and abort, bounded retries, per-call cost records, crash, expiry and cancellation tests. The plan states that duplicates are minimized, not made impossible. |
| SSRF protections need concrete rules. | Phase 0.5 item 4: scheme and port, blocked address ranges, DNS rebinding, per-hop redirect checks, size and type caps, tests for both fetch paths; phase 2 acceptance |
| The privacy disclosure must come before the first friend; deletion wording is too absolute. | Phase 2: notice and recorded consent before any non-operator account; deletion "initiates deletion according to the contract"; phase 5 updates the notice for public content |
| Smaller: the 66-author figure is theoretical (practical ~40 and ~56); Cache API hits avoid Hyperdrive, misses don't; edition cache versioning and purge; inventory beyond the router table; an account-wide R2 circuit breaker; a Review 4 log entry. | Cost table and notes; risks; phase 3 query budget and edition caching; phase 0.5 item 2; phase 5 |

### Review 5: Codex, September 2026

The verdict: close. The previous six issues are addressed; three
implementation and security blockers remain before phase 2. Each citation was
checked against this document's text before revising.

| Finding | Addressed in |
| --- | --- |
| The role model conflicts with authentication and membership: the public role can't read sessions or members, yet must resolve sessions and check membership in the same statement, and read global records. | Phase 0.5 item 1: a role table with exact grants; security-definer functions `auth.resolve_session`, `app.can_access`, `app.manage_membership` and `app.audit`; read-only global tables; a grants catalog test and a per-role integration test that expects permission errors |
| The cookie design mixes opaque IDs with signing, and the forwarded identity header can be replayed within its window. | Phase 0.5 item 1: decided on an unsigned random opaque ID stored hashed; the identity header gains a single-use request ID with a replay cache, a body hash, and key IDs for rotation; replay, tamper and rotation tests |
| Credential access and operational logging are underspecified. | Phase 0.5 item 4: the capability broker, sole holder of keys, which makes the model call itself; item 9: a canary-based redaction test across logs, reports, traces, dumps and provider responses |
| Smaller: decide the media namespace; phase 2 mentions editions; `migrate` on the runtime interface; R2 read overage; the "only difference is the database" claim. | Deletion contract (a namespace per account, with the deduplication-oracle reason); phase 2 acceptance and a phase 5 publication test; phase 3 build boundary; phase 5 circuit-breaker states; the three-tiers description |

### Review 6: Codex, September 2026

The verdict: the strongest revision so far, with no conceptual P0 architecture
problem left; make five items explicit before phase 2. Each citation was checked
against this document's text before revising.

| Finding | Addressed in |
| --- | --- |
| Authenticate the broker itself, and reject caller-supplied credential, endpoint or universe fields. | Phase 0.5 item 4: a Unix socket with a kernel peer-credential check, a request-scoped claim secret bound to the generation, all parameters derived from the claim row, and tests; phase 2 acceptance |
| Narrow Desk's executable capability beyond an allowlist. | Phase 0.5 item 8: pinned paths and hashes, no shell, fixed argument schemas with the prompt on stdin, dangerous features off, a scratch working directory, a scrubbed environment, limits and tests; phase 4 acceptance (it gates phase 4, since invited users never start executables) |
| Make audit events non-forgeable. | Phase 0.5 item 1: privileged events written only inside the acting function; `app.record_event` derives the actor from the session, with enumerated types, server timestamps and metadata schemas; append-only for runtime roles, with an `app_retention` role; tests; phase 2 acceptance |
| Clarify migration transactionality. | Phase 0.5 item 9: transactional and non-transactional classes, per-host variants, a lint, and interruption tests per class |
| Separate cache purge guarantees from publication semantics. | Phase 5 edition state table with exact responses for pages and pictures; origin state checks so correctness doesn't depend on purges; purges bound the residue; phase 3 and phase 5 tests |
| Smaller: the design count; `app_auth`'s broad table grants; tests in the done-when list. | Four designs; `app_auth` reduced to `auth.*` functions, with the reason; phase 2 acceptance |

### Direction change: operator, September 2026

Not a review finding: two decisions from the operator.

- **Users interact with an agent running on their own computer, not a
  server-run process.** Server-run agents and per-user API keys for invited
  users were removed. Invited authors now use Desk's agent runner (new phase 2.5,
  and phase 0.5 item 9), and the site stores no AI credentials before the paid
  tier. The capability broker, its authentication and the `app_worker` and
  `app_broker` roles move to the paid tier. The Collaborate 503 on the deployed
  site (dashboard task 1073) is resolved by relayed conversations in phase 2.5.
- **A premium paid tier can offer a Bedrock-backed model service.** Added to
  phase 8 as a runner the operator runs, through the same claim API, with no
  user keys and hard spending caps (decision 10).

### Review 7: Codex, September 2026

The verdict: the direction change is coherent and supports "authors bring their
own agent to answer Collaborate"; the remaining gaps are in the runner protocol.
Line references, Cloudflare's Durable Objects pricing, and today's
`POST /collaborate/write` were checked before revising. That route does take
record IDs from the browser and only checks they exist.

| Finding | Addressed in |
| --- | --- |
| The mailbox conflicts with "prompts aren't retained". | Phase 0.5 item 9: decided on handles only; the prompt exists only in the claim response; acknowledgments, reconnect, duplicate delivery, deletion, and browsers waiting on the mailbox rather than Postgres |
| Collaborate needs a typed protocol and a mutation boundary. | Phase 0.5 item 9: schemas and limits per action, validator order, read access for `ask`, staged proposals with server-created IDs, accept by proposal ID with server-side re-checks; phase 2.5 |
| Supported tools or arbitrary agents. | Phase 0.5 item 9: the Contesora agent protocol version 1, and adapters for the named tools; decision 11; stronger prompt-injection tests (files, environment, runner token, hidden instructions) |
| Durable Object costs and limits. | Cost table; a new "Durable Objects: the mailbox's budget" section (SQLite storage, one object per user, hibernation, time-to-lives, alarms and circuit breaker); decision 9; risks |
| Phase 2 depends on a broker that exists only in phase 8. | Phase 0.5 item 4: a credential-free safe-fetch library from phase 2, reused by the paid tier's broker; phase 2 acceptance |
| Migration wording in phase 2; provider disclosure for co-authors' writing. | Phase 2 acceptance scoped to the operator's Postgres; privacy notice and item 9 state that co-authors' writing reaches the requesting author's chosen provider |

### Direction change: operator priority, September 2026

The operator's continued personal use of Contesora is the top priority, and it's
likely nobody else will ever use the site. Any step that would degrade the
operator's use needs explicit approval, and features for others can't come at
its expense. This follows a regression on 2026-09-13: stripping the local
agent's tools for safety broke Collaborate's ability to read prose. It was
restored in `878808e`. Added as "Your own use comes first", with a table of
every step that touches the operator's setup.

### Review 8: operator, September 2026

Not a code review: the operator asked for the plan to be checked against one
constraint, that the existing stories keep being written on the local setup
while the enhancements roll out. Three code facts were verified first:
`server/index.js` migrates on start; a content save has no version check; a
request can be created with its answer already in it. Added "Rolling out
beside the operator's daily work" with five testable rules (additive
migrations, a deployment profile defaulting to today, `main` and the gateway
site as the operator's, restore before schema work, the daily flows as the
acceptance test), the findings from the September reader work (server-side
accept with the merge, optimistic concurrency on saves, runner-only answers,
claims outliving a server), and a starting order whose first three steps
change nothing the operator runs.

### Measurements

Measured database queries per API call (one warm call each, the operator's
largest universe):

| Call | Queries |
| --- | --- |
| `GET /api/stories/:id/encyclopedia` | 14 |
| `GET /api/editorial/universes/:id/activity` | 15 |
| `GET /api/editorial/universes/:id/index` | 9 |
| `GET /api/stories/:id` | 8 |
| `GET /api/media` | 8 |
| `GET /api/derivatives/surface/:workId` | 7 |
| `GET /api/maps/place/:locationId` | 5 |
| `GET /api/arcs`, `GET /api/events`, `GET /api/events/:id` | 4 each |
| `GET /api/characters/family-tree`, `GET /api/derivatives/:id/cast` | 2 each |
| `GET /api/characters`, `/relationships`, `/derivatives`, `/factions`, `/maps/places`, `/generated-drafts` | 1 each |

## Sources

- [Hyperdrive with Workers VPC](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database-vpc/)
- [Hyperdrive private databases changelog](https://developers.cloudflare.com/changelog/post/2026-04-29-hyperdrive-vpc-private-databases/)
- [Hyperdrive over Tunnel](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database)
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/)
- [Lambda pricing in 2026](https://www.cloudzero.com/blog/lambda-pricing/)
- [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/)
- [API Gateway pricing guide](https://www.cloudzero.com/blog/aws-api-gateway-pricing/)
- [API Gateway vs Function URLs](https://www.ac3.com.au/resources/a-comparison-between-amazon-api-gateway-and-lambda-function-urls)
- [Lambda to an on-premises database over VPN](https://repost.aws/questions/QUwgKQ-Au5QHqriwzmvA58KQ/allow-lambda-function-connect-to-on-prem-db-via-site-to-site-vpn-connection)
- [Tailscale Lambda extension](https://github.com/rehanvdm/tailscale-lambda-extension)
- [Hyperdrive pricing and limits](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
- [Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
- [How Hyperdrive works (transaction pooling)](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/)
- [Workers VPC pricing](https://developers.cloudflare.com/workers-vpc/reference/pricing/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [PGlite API (data-directory dumps)](https://pglite.dev/docs/api)
- [PGlite socket and multiplexing](https://pglite.dev/docs/pglite-socket)
- [What is PGlite](https://pglite.dev/docs/about)
- [PGlite v0.4](https://electric.ax/blog/2026/03/25/announcing-pglite-v04)
- [PGlite features](https://dev.co/databases/open-source/pglite)
- [OpenAI: developer mode and MCP apps](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt)
- [Gemini Enterprise Agent Platform](https://cloud.google.com/blog/products/ai-machine-learning/introducing-gemini-enterprise-agent-platform)
- [xAI: Remote MCP tools](https://docs.x.ai/developers/tools/remote-mcp)
- [KDP developer API question](https://www.kdpcommunity.com/s/question/0D5f400000FHT6ZCAX/kdp-distribution-developers-api?language=en_US)
