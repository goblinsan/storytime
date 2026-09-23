# Deployment profiles

Contesora runs in two places that share one codebase, one database and one
deploy branch: the operator's own instance, and the site other people use. A
change meant for other people could reach the operator by accident, so the
process says which one it is:

```
CONTESORA_PROFILE=operator   # the default when nothing is set
CONTESORA_PROFILE=public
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

Logins, ownership and membership checks belong to this profile as they arrive
(see [opening-contesora.md](opening-contesora.md)).

## The inventory test

`npm run routes:inventory` writes `docs/route-inventory/<profile>.json`: every
path the running app answers, read from its router stack. `server/__tests__/profile.test.js`
holds each profile to its file, so a route cannot be lost from the operator's
instance, or gained by the public one, without the diff saying so. Change what a
profile mounts, regenerate, commit both.
