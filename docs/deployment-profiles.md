# Deployment profiles

Contesora runs in three places that share one codebase: the operator's own
instance and the site other people use (which also share one database and one
deploy branch), and Contesora Desk on an author's computer. A change meant for
one could reach another by accident, so the process says which one it is:

```
CONTESORA_PROFILE=operator   # the default when nothing is set
CONTESORA_PROFILE=public
CONTESORA_PROFILE=desk
```

## operator

Today's server, exactly: every route under `/api` and its `/storytime/api`
alias, the built client under both bases, no login, the request sweep, the
full-toolset agent, and migrations applied on start. The workstation, the dev
server and the gateway preview deployment all run this profile.

## public

What other people use, at the root of its own hostname:

- only the routes that are theirs to have. The import scanner, the composer and
  image sources are left out entirely (`OPERATOR_ONLY` in `server/app.js`), and
  there is no `/storytime` alias;
- no agent: `agentEnabled`, `surveyEnabled` and `directionEnabled` are false
  whatever `CONTESORA_CANON_AGENT` says, and the request sweep does not start;
- no schema changes: the server checks that every migration file has been
  applied and refuses to start otherwise. Migrating the shared database is the
  operator deployment's job;
- the print view is rendered from the root, not from `/storytime`.

## desk

The author's own instance inside Contesora Desk (`docs/desk-first-version-plan.md`):

- the operator's routes at the root, with no `/storytime` alias; reference art
  only when `CONTESORA_REFERENCE_ORIGIN` or `CONTESORA_REFERENCE_DIR` is set;
- it answers Desk and nothing else (`server/deskGuard.js`). Desk sets
  `CONTESORA_DESK_TOKEN` for each launch; its window proves it once at
  `/desk/enter?token=` for an HttpOnly, SameSite=Strict cookie, and Desk's own
  tools send it as a bearer token. Only `127.0.0.1`, `localhost` and `[::1]`
  are answered, a cookie counts only from this server's own origin
  (`Sec-Fetch-Site`, `Origin`), and there is no CORS. It listens on
  127.0.0.1 only, and will not start without a token;
- no agent until the author chooses one: Desk sets
  `CONTESORA_CANON_AGENT_COMMAND`, and until it does the agents are off and the
  request sweep does not run;
- its database is either PGlite in a folder (`CONTESORA_DATABASE_DIR`), set up
  and migrated on start, or the author's own Postgres, which it never changes
  unasked (`server/deskDatabase.js`). Desk asks first with
  `node server/database.js status` (`empty`, `current`, `behind`, `ahead`, or
  `unreachable`), and when the author says so runs
  `node server/database.js migrate`; until then the server refuses a Postgres
  that is empty or behind. A database a newer Contesora made (`ahead`) is
  refused whoever owns it, and the command never touches it.

Every migrator, the operator's deploy included, takes one advisory lock and
checks again under it, so Desk and a deploy updating the same database never
race.

## Who is asking, on the public site

The public site sits behind Cloudflare Access. People sign in there, against an
invite list the operator keeps in Zero Trust, and Cloudflare forwards a signed
token naming the address they signed in with. `server/access.js` verifies that
token against the team's published keys and the application's audience tag:

```
CONTESORA_ACCESS_TEAM_DOMAIN=<team>.cloudflareaccess.com
CONTESORA_ACCESS_AUD=<the application's audience tag>
CONTESORA_OPERATOR_EMAIL=<the operator's own address, optional>
```

The public profile refuses to start without the first two. A request with no
verifiable token is answered 401, except the health check the deploy runs from
localhost. The address on the token is the account (`accounts`, migration 047),
made on first sight. Naming the operator's address makes signing in with it land
on the operator's universes rather than on an empty account.

## What an account may touch

Membership (`universe_members`: owner or member) decides. On the public site
`server/scope.js` runs in front of every router: it reads the request's path
parameters before the router does, finds the universe of every record they name
(and of any `projectId` in the query or body), and refuses the request as
"no such record" unless the account belongs to every one of them. A request that
names no universe at all is refused too, apart from the few routes that are about
the account (the universe list, making a universe, reading shared records). Shared
characters and creatures are read-only for everyone there.

`server/__tests__/crossAccount.test.js` is the matrix: a universe holding a record
of every kind, then every route in the public inventory called as a stranger (never
a record, never a crash), with no sign-in (always 401), and as the owner and a
member (never refused for who they are).

The operator's instance mounts none of this. It has no account on any request, and
`adoptUnownedUniverses` on its start makes the operator the owner of anything
created there, so the operator's universes are the operator's on the public site
too.

## The inventory test

`npm run routes:inventory` writes `docs/route-inventory/<profile>.json`: every
path the running app answers, read from its router stack. `server/__tests__/profile.test.js`
holds each profile to its file, so a route cannot be lost from the operator's
instance, or gained by the public one, without the diff saying so. Change what a
profile mounts, regenerate, commit both.

## Before anyone else signs in

Four safeguards the plan requires before the first invited account, all on the
public profile only:

- **Links are fetched safely.** Keeping a picture from a link (`keepImage`, used by
  the media library and both map routes) goes through `server/safeFetch.js`: https
  on port 443 only, no credentials in the address, every resolved address public
  (checked by the resolver the socket itself uses, so a name cannot answer one
  address to the check and another to the connection), redirects followed by hand
  and checked again, a 32 MB cap and a 30 second limit. The operator's instance
  keeps pictures from its own image generators with a plain fetch.
- **Pictures are private.** `/media-files/<name>` is served only when a
  `media_assets` row for that address sits in a universe the account belongs to
  (`membersOnlyPictures` in `server/scope.js`), with `Cache-Control: private`.
  Reference art (`/reference`) is not mounted.
- **The privacy notice comes first.** `server/privacy.js` holds the notice and its
  version. Until an account has accepted the current version (`consents`,
  migration 048) every data request answers 403 with `consentRequired`, and the
  client shows the notice in place of every page. The operator is not asked.
  Change the words, change the version, and everyone is asked again.
- **Export and delete.** `GET /api/stories/:id/export` downloads a universe as one
  zip (`server/universeExport.js`: every row that belongs to it, and its kept
  pictures; image sources and membership left out). It exists on both profiles.
  `DELETE /api/account`, with the address typed as confirmation, deletes the
  universes the account owns, its memberships, its consents and the account; the
  operator's account cannot be deleted there. The Account page (`/account`) offers
  both and shows the notice again.

## Signing in to the site itself

`CONTESORA_AUTH=site` replaces Cloudflare Access with the site's own sign-in
(`server/siteAuth.js`, migration 049); unset or `access` keeps Access.

```
CONTESORA_AUTH=site
CONTESORA_SITE_ORIGIN=https://contesora.com
CONTESORA_SIGNUP=invite                 # or open
CONTESORA_GOOGLE_CLIENT_ID=...          # Google sign-in, optional
CONTESORA_GOOGLE_CLIENT_SECRET=...
CONTESORA_RESEND_API_KEY=...            # emailed links, optional
CONTESORA_EMAIL_FROM=Contesora <signin@contesora.com>
```

At least one way in is required, and the server refuses to start without one.
Sessions are random ids in `__Host-` cookies (Secure, HttpOnly, SameSite=Lax), stored
hashed, for thirty days. Google sign-in uses state, nonce and PKCE, and verifies the
ID token against Google's keys and this client. Emailed links are single use, last
fifteen minutes, and are finished with a button. Asking for a link answers the same
whether or not the address may sign in, and is rate limited. Every request that
changes something must carry the site's own Origin. `www.` redirects to the one
address. While sign-up is by invitation, an address may sign in if it is invited
(the operator's Account page), already has an account, or is `CONTESORA_OPERATOR_EMAIL`.
Anyone may load the app and the sign-in screen. Data needs a session.

## Published works

Publishing a story (the Publish control on a whole story's work page, owner only on
the public site) makes a frozen copy of it in `editions` (migration 051,
`server/editions.js`): its parts in reading order, their words, their pages as
designed without the author's notes, and the pictures those pages use. Anyone reads
it at `/read/<slug>`, signed in or not, and published works are listed on the front
page. Later edits stay private until "Publish the changes" replaces the copy under
the same address; "Unpublish" makes the address answer 410 and keeps it reserved.
Kept pictures stay private: a copy's picture addresses are rewritten to
`/editions/<id>/pictures/<name>`, which serves only the names the copy uses (by a
signed R2 link for an `<img>`). The reader (`PublicReader.tsx`) draws the copy with
the editor's own parts: `BookView` for a picture book, the reader's prose and plates
for any work.

