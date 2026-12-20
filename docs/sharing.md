# Sharing: who may read, edit and share what

Status: design, from the operator's decisions of 2026-12-20. Nothing here is
built yet. The model is `server/authz/model.fga`, with tests from his own
examples in `server/authz/model.fga.yaml`. Steps end at tests, not dates.

This is for contesora.com (the public profile). The operator's own instance and
Desk have no sign-in and are unchanged by it.

## What the operator decided

In his words:

- "maybe i just want to share a single story - not the universe. maybe i just
  want to share an a graphic, arc, maybe i just want to share location or
  character."
- "you should be able to give "read only" or "edit" at the different levels.
  if i give "edit" to someone at the universe level they can do anything. If
  they have Read at the universe level I can upgrade them to Edit at an
  individual lower level - maybe they can edit a campaign."
- "Any nesting in the data works the same way - parent rights apply to
  children. similar to how linux manages permissions."
- "What is shared is everything that is in the scope of that level, so a
  graphic novel comes with the images as well."
- "only owner or Admin (Admin, Edit, Read) can share."
- "Editors have ability to make direct edits and additions, however they
  should also be able to make suggestions and add reviewers."
- On a story that needs characters it does not own: "Seems like this may be a
  case for ReBAC".
- "i see places as containers (parent children relationships)".
- Suggestions: "i see it working like a PR, default is no formal approval
  required and the person that made the suggestion can apply it at any time,
  but the owner or admin can set a minimum number of approvals needed for
  merge."
- The engine: "i'm open to running another engine. i'm sure my "core-node" has
  the overhead available to run it there".
- Open, and with the story-structure work rather than here: "We may need to
  rescope the Arc to a specific Work in a story (a novel may have a different
  story structure than a show, even though they are telling the same story)".

## The model

Relationship-based access control (ReBAC), in the style of Google's Zanzibar.

| Right | May |
|---|---|
| Owner | everything, on the whole universe |
| Admin | everything below, and share: give, change and take away rights |
| Edit | change and add directly; make suggestions and name reviewers |
| Read | see |

Each right includes the ones below it. A right is given to one person on one
thing: the universe, a story, a chapter, a telling, a plan, a place, an event,
a character, a society, a creature, a technology, or a picture.

**Inside.** A right on something covers everything inside it:

- universe > story > chapters and tellings > their pages, panels and pictures;
- universe > place > the places inside it, to any depth, and their maps;
- universe > event > the events inside it;
- a record > the pictures of it.

**Uses.** A work that uses a record gives read on that record, and only read:
the characters, places, societies and events in
`derivative_works.source_canon_references`, and the plan in `arc_id`. Because a
place's children inherit its readers, a place a story uses is read with
everything inside it, and not the place that holds it.

**The higher right wins.** Read on the universe and edit on one campaign means
edit on the campaign and everything inside it, read everywhere else.

Pages, panels, drafts and acts are not shared on their own; the server checks
them as the work, plan or record they belong to.

## Suggestions, like pull requests

- Someone with edit may suggest a change or an addition instead of making it,
  and name reviewers from the people who can read what it changes.
- By default no approval is needed: the suggestion can be applied at any time.
- The owner or an admin can set a minimum number of approvals on any level. It
  applies to everything inside that level, and the nearest setting wins.
- A suggestion is applied by someone who could have made the change directly:
  its author when they hold edit where it lands, or anyone else who does. A
  campaign editor who suggests a new character for the universe waits for
  someone with edit on the universe.
- It builds on what exists: Collaborate's proposed records
  (`generated_drafts`, accepted or rejected), which gain an author, reviewers,
  approvals and a target.

## The engine

OpenFGA, on core-node, as a gateway workload.

- Its store is its own database on core-node's Postgres. Contesora reaches it
  over the local network with a pre-shared key; nothing public reaches it.
- **Postgres stays the source of truth.** Rights are kept in a Contesora table
  (who, what, which right, who gave it, when) as well as in OpenFGA, and every
  relationship comes from data Contesora already holds. OpenFGA is an index
  that can be rebuilt from Contesora's database at any time, so its own
  database needs no backup of its own.
- **Keeping it current.** Rights are written to both when they are given.
  Structure (what is inside what, what uses what) changes whenever a record
  does, from any route or agent, so database triggers on those tables write an
  outbox in the same transaction, and a small worker sends the outbox to
  OpenFGA. A nightly pass compares the two and repairs any drift.
- **When it is down,** contesora.com refuses rather than guesses: pages say
  sharing cannot be checked. The operator's instance and Desk do not use it.
- The image is pinned to a release, and the model is versioned with the code.

## Steps

1. **The new view on contesora.com.** Mount `universe-view` on the public
   profile behind `server/scope.js`, with today's rule (members of a universe).
   *Test:* the cross-account matrix (`crossAccount.test.js`) covers every
   universe-view route; a non-member gets nothing.
2. **The engine.** OpenFGA on core-node with this model. *Test:*
   `fga model test` passes on `model.fga.yaml`.
3. **Keeping it current.** The rights table, the triggers, the outbox worker,
   a backfill, and the nightly comparison. A migration, so a Desk build ships
   with it (an installed Desk is locked out by a newer schema). *Test:* on the
   test copy of Void Requiem, the relationships in OpenFGA match the database
   exactly, and a record moved or a reference added shows up within seconds.
4. **Checks.** `scope.js` asks the engine instead of reading membership; lists
   (the tree, Characters, a story's chapters) show only what a person can
   read; edit buttons only where they can edit. *Test:* the people in
   `model.fga.yaml` (a reader with one campaign to edit, a friend with one
   story, an admin, an editor) see and can change exactly what the model tests
   say, over HTTP on the test copy.
5. **Share.** A Share button at any level in the new view, for the owner and
   admins: a person by email, Read, Edit or Admin, and who has access there now
   (given here, or coming from a level above), with a way to take it away.
   Inviting someone without an account invites them to the site as well.
   *Test:* sharing The Harrowed Veil to read with a second test account shows
   that account the story, its tellings and pictures, and the characters and
   places it uses, and nothing else.
6. **Suggestions.** Suggest instead of change, reviewers, approvals, the
   approval rule per level, apply. *Test:* with a rule of one approval, the
   author cannot apply until a reviewer approves; with none, at once.

The hosted model through Bedrock, for the operator and his father with a
monthly token ceiling, follows these steps (StoryTime task 1291).

## Still open

- Whether a plan belongs to one telling (with the story-structure work). Until
  then a plan is universe-level, and a work that follows it gives read on it.
- Whether a reader can suggest, or only an editor (the model says editor).
