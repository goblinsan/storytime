# Taking a copy away

> "I'm about to head to vacation, and may like to continue working on this.
> how can we setup a local storage option that can resync with my postgres
> when I'm back from vacation?" Then: "yes, build the take-a-copy way." (the
> operator, 2026-10-20)

Desk settings, under **Where your universe lives**, offers **Take a copy with
me** whenever Contesora runs on the author's Postgres. It copies every universe
onto the Mac and runs Contesora on the copy until the author presses **Bring it
back**. Pictures stay where they are (object storage), so they keep working
wherever there is a connection.

## The pieces

- `server/awayCopy.js`: `takeCopy` and `bringBack`, the whole of the logic.
- `server/away.js`: the command Desk runs (`take`, `check`, `bring --mine <id>[@print] --home <id>[@print] --whole-mine <id> --whole-home <id>`), one line of JSON out.
- `desk/src/main.js`: `takeAway`, `bringAway`, `store.away`, and the server pointed at the copy while it is set.
- `desk/src/ui/ui.js`: `renderAway`, the waiting universes and their two choices.
- Desk keeps it all in `<userData>/away/`: `copy/` (PGlite), `base.json`
  (a fingerprint of every row as taken), `written-over.jsonl` and
  `written-over.txt` (every row a choice replaced, in either place; Desk never
  removes them), and
  `previous-copy/` (the copy before, once brought back, kept one more time).

## The rules

1. **Taking reads only.** One `REPEATABLE READ, READ ONLY` transaction at home.
   The copy is written into a new database and then read back: if any row does
   not fingerprint the same as at home, the copy is not used ("unfaithful").
   That check exists because Postgres hands back bytes as a `Buffer` and PGlite
   as a `Uint8Array`; treating one as the other wrote imported files home empty.
2. **The author's account comes along.** The copy's own operator account gives
   way to home's, so whatever the author makes on the copy is theirs at home.
   Accounts are never written back. Shared characters and creatures are copied
   whole; ones added here are added at home, never deleted there.
3. **Bringing back is three-way, per row, against the base.** Changed here only:
   written home. Changed at home only: kept, and copied into the copy. Changed
   in both places: one row when they changed different columns (`updated_at`
   takes the later time); a conflict when they changed the same column.
4. **A universe with a conflict waits, all of it.** Nothing is written in either
   place until the author chooses, for the things both places changed: **Use
   the one here** or **Use the one at home**. A choice settles only the
   clashing fields: everything else in those rows, and in the universe, merges
   as in rule 3, so a choice never throws away an unrelated change in either
   place. The author sees both values before choosing, and a choice names the
   clashes it was made on (`id@print`): if they changed since, the universe
   waits again rather than settling something the author did not see. A
   universe deleted here waits the same way; it is never deleted at home
   without that word. One that cannot be brought back at all (a row it needs
   is gone at home) says what broke and how much each way replaces, and is
   settled whole on the author's word: home becomes the copy, or the copy
   becomes home's. A dropped connection offers no choice: it goes home the
   next time.
8. **A copy that is not there is never brought back.** PGlite would make an
   empty database in its place and every universe would look deleted here;
   `away.js bring` refuses without the copy's `PG_VERSION`, and Desk offers
   only "Go back to my Postgres", which was never changed.
9. **What a choice replaces is kept twice:** each row whole in
   `written-over.jsonl` (to restore from), and in words with each replaced
   field's full text in `written-over.txt` (for the author).
5. **One transaction per universe, at one snapshot.** A change made at home
   while it runs stops it (serialization failure) and it is tried again,
   rather than written over. Rows that trade a unique number (pages reordered)
   are moved out of the way first; a row pointing to a row in a universe not
   brought back yet is tried again after the others.
6. **After each universe, the copy matches home and the base moves on.** So the
   author can keep working on the copy after a partial bring-back, and bringing
   back again is always safe.
7. **Home must be on this version.** A Postgres behind or ahead of Desk's
   migrations stops before anything is read; behind, Desk offers to update it
   first.

## Tests

- `server/__tests__/awayCopy.test.js`: home is a schema of its own in the test
  Postgres (so the Postgres-versus-PGlite differences are exercised), the copy
  is PGlite. Covers bytes, arrays, reordered pages, merged rows, conflicts and
  both choices, a universe made here and one deleted here, and a Postgres that
  needs updating.
- `desk/test/setup.mjs`, "Away from my Postgres": the real app takes a copy,
  makes a character on it, brings it back, and the character is in Postgres.
