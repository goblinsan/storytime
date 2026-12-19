# A better look for Contesora: a brief for Codex

## The job

The operator cannot stand the way Contesora looks and wants to iterate on a
better look now. Find it with him by showing, not by asking: put clearly
different looks into the real app, on his own universe, let him flip between
them, and narrow on what he says. This is about the look only. What things do,
where they are and what they say stay as they are.

## What he has said

- 2026-12-19: "pretty much hating the style of the site", and "i can't stand
  to keep looking at this style, and want it to iterate on a better look now."
- He has not said what he hates about it. Do not guess, and do not take this
  brief as the answer: find out in the first round, by contrast.
- Things he has said that bear on a look:
  - "I enjoy the visuals and being able to see the characters. I like to see
    the imagery of the world and universe and that helps drive my curiosity
    and imagination - this extends to looking at maps."
  - A picture is shown whole, at its own shape, and the page is designed
    around it. Cropping a picture to fit a frame was rejected in strong terms.
  - "I'm not a big fan of the text links in the top right." He wanted buttons.
  - On another of his projects the complaints were cards that say nothing and
    walls of form fields, and a restyle of the old screens was not accepted as
    a rework.
- He is the only user today. He works in Contesora Desk, whose window opens at
  1320 by 880, and in a browser pane about 980 wide. Judge every look at both.
- Static pictures of a design get no reaction from him. Something he can use
  does.

## What the look is today

`PRODUCT.md` and `DESIGN.md` describe it: "warm literary paper", Lora serif
headings over a system sans, a burnt terracotta accent, a dark "obsidian"
appearance for night. Read them as the record of the look he dislikes, not as
a constraint. When he chooses a look, rewrite both to describe it.

## Where the look lives

- `src/editorial/themes.ts`: the theme presets (colors and font stacks) and
  how a dark appearance is derived from one (`forAppearance`,
  `themeVariables`, `themeStyle`).
- `src/editorial/styles/tokens.css`: every `--editorial-*` token: color, the
  type scale, the spacing scale, radii, control sizes.
- `src/editorial/styles/universe-view.css`: the new view (classes `uv-*`).
  `workspace.css`: the older pages. `reader.css`: the reader.
- `index.html`: the web fonts, loaded from Google Fonts.
- A universe picks a theme (its Settings page). Light or dark follows the
  system unless `editorial.appearance` in localStorage says otherwise.

## Where to look first

The new view, which is becoming the home of the app:
`/universes/<id>/view` (the universe as a whole), then a character, a place
with a map, a story and a chapter. After that the reader. The older pages
(`/universes/<id>/characters` and the rest) are on their way out: leave them
for last.

## Rules that hold

- The look only. No change to behavior, routes, navigation, the structure of
  components, or wording. Claude is changing navigation at the same time, in
  `src/editorial/components/UniverseTree.tsx`,
  `src/editorial/pages/UniverseView.tsx`, and the `.uv-bar`, `.uv-nav`,
  `.uv-row` and `.uv-home` rules in `universe-view.css`: stay out of those, or
  expect to rebase over them.
- Work in a worktree and branch of your own
  (`git worktree add ../storytime-look -b look`), commit there, and do not
  push to `main`. The operator decides what lands.
- The design rule tests must pass:
  `npm run test:pglite -- server/__tests__/editorial`. They hold the app to
  one button vocabulary, spacing and radii from the scale, type sizes from the
  scale, contrast in every theme and both appearances, and more. Each test
  file's header says what it protects and why; read the header before working
  around a failure. Also `npm run typecheck` and `npm run lint`.
- Never run `npm test`. It uses a Postgres test database that holds a
  hand-made copy of his universe, and empties it. `npm run test:pglite` is the
  safe one.
- Never print or copy what is in `.env` or `.env.test`.
- Text meets WCAG AA contrast in both appearances. Reduced motion is honored.
- Words in the interface are American English, with no em dashes.

## Running it

- The API on the test copy of his universe, the agent off, pictures read from
  storage: from the main checkout, `node scripts/dev-test-copy.mjs` (port
  3001). It may already be running; look before starting a second.
- The client, from your worktree: `npm ci`, then `npm run dev:client`. Vite
  proxies `/api` to port 3001 and takes the next free port when 5173 is busy.
- His universe there: `/universes/de11bcbe-9c8f-4378-a299-c8be3d07c0af/view`.
- Do not drive his screen: no GUI automation and no captures of the desktop
  while he is working. Check your own work headless (`playwright-core` is
  installed) at 1320 by 880 and 980 by 890, light and dark, and read computed
  values instead of trusting a capture.

## Working with him

1. First round: three looks that differ in kind, not in shade. For example in
   how much the pictures lead, how dense it is, serif or sans, dark first or
   light first. Each complete enough to judge in the new view: color, type,
   density, both appearances.
2. Make them switchable in the running app, by a temporary control or a
   `?look=` on the address, so he flips between them on his own material. Tell
   him how in one line.
3. Take his reaction in his own words. Drop what he rejects and iterate on
   what is left, in small rounds.
4. When he picks one: make it the default, carry it to the reader and to
   whatever older pages remain, rewrite `PRODUCT.md` and `DESIGN.md` to
   describe it, and take out the switch and the looks not chosen.

## Done when

He says this is the look; the rule tests, typecheck and lint pass; both
appearances hold at both window sizes; it is committed on the branch; and he
has said to land it.
