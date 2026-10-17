# Story shaping: the plan

Built from the operator's decisions in `docs/story-shaping-intent.md` and what
the rehearsal sessions showed (`docs/story-shaping-sessions.md`). Each step
ends with something the operator tries in Desk on Void Requiem before the
next one starts, and with its tests passing. Today's pages stay as they are
until the new view can do what they do. The Shape trial is replaced by step 1.

## 1. The frame

The universe's new view: the left navigation, whatever is chosen in view, and
one continuous conversation beneath it.

- **Left navigation:** the universe as a tree. Stories first (each with its
  chapters), then every part of the universe with its count: characters,
  places (nested inside places), maps, timeline, societies, creatures,
  technologies, pictures. Groups open in place. Labeled, not icons alone.
- **In view:** whatever is chosen, shown for what it is: a character (portraits,
  what is written, ties, the stories it is in, its events), a place (pictures,
  description, places inside, stories, events there), an event, a society, a
  creature, a technology, a picture or map (large and whole), a story (premise,
  decisions, open questions, chapters), a chapter (its prose, and where it sits
  in its story).
- **One conversation** that follows what is in view. The author asks in plain
  words; the collaborator is given what is in view, and sees it when it is a
  picture (Codex with `-i`; Claude Code with an image in structured input).
  Answers separate what is written, with sources that put the record in view
  when chosen, from what is new, labeled. Each exchange notes what it was
  about. Kept in Desk for now (one conversation per universe), not in the
  shared database.
- **Server:** `GET /api/universe-view/:id/tree`, `GET /api/universe-view/:id/item/:kind/:itemId`,
  `POST /api/universe-view/:id/converse`. Operator and Desk profiles only.
- **Done when:** in Desk on Void Requiem, the operator browses the tree, opens
  Oakhaven Prime's picture and asks about the sky, and the answer is grounded
  in the records and shows the picture was seen.

## 2. Options and keeping

- Answers can carry options: short lines labeled new. Words always work (pick,
  change, merge, keep); buttons are shortcuts. A change or merge is shown back
  with the author's change marked, and only what is missing is asked.
- Keeping: one tap for a single change; a list when several would change, each
  with where it lands, to untick or keep in one tap. A note links to what was
  kept, with undo. Options not chosen stay in the conversation.
- Open questions kept for each story (today in `metadata.shape.openQuestions`),
  shown with the story and brought back by the collaborator when they matter.
- **Done when:** the operator chooses, changes and merges options and keeps the
  results (a new character with its ties, a story's premise) without leaving
  the conversation.

## 3. A story zoomed out

- Choosing a story shows its movement: threads (each character's line), their
  turning points, where threads meet, chapters placed where they happen, and
  spans not shaped yet.
- Layers switched on as needed: character arcs (inner change along a thread),
  the story arc (its question, the rise and fall of tension), themes (bands
  where each is in play). Undecided items show as suggestions until kept.
- Kept from the conversation; built from the author's decisions.
- **Done when:** The Lamp-Counter and The Harrowed Veil each show their movement,
  and keeping a turning point or a theme in the conversation updates it.

## 4. Chapters and pictures as versions

- Reading and writing a chapter in view; drafts as versions beside the current
  text; nothing overwritten; an opening is an opening.
- Pictures drawn through the author's own agent (Codex with the ChatGPT plan
  first), kept as versions beside the current picture. (This is Desk pictures
  step 3, moved here.)
- **Done when:** the operator compares versions of a chapter opening and of a
  picture, and keeps one of each.

## 5. From exploring into new stories, with continuity

- "Start a story from here" from anything in view, carrying what it started
  from and sharing the universe's canon; the story being worked on waits
  untouched.
- Before writing, the collaborator checks every record and every telling for the
  people and places involved, including names mentioned in text and duplicate
  records, and raises conflicts as open questions (Taruc is the example).
- **Done when:** the operator starts a story from a character and the
  collaborator raises a real continuity conflict before writing.

## Data

Steps 1 and 2 add no tables: stories keep their shape in
`derivative_works.metadata.shape`, as the trial did. A step that needs new
records (versions, likely) adds a migration, and ships with a Desk release in
the same deploy, because a newer database stops an older Desk.
