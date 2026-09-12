# Graphic novel page design

Open a graphic novel chapter's board and choose **Design**. The page rail selects
one page at a time; **Script & collaboration** retains page proposals and the full
panel writing workflow.

- Choose Classic, Widescreen, Establishing, or Big finish. An empty page receives
  the preset's panel count; an existing page keeps all its panels and words.
- Select a frame to open its inspector. Drag it to move it; drag its lower-right
  corner to resize. Arrow keys move the focused frame (Shift takes larger steps).
  The resize handle also accepts arrow keys. Percentage fields allow precise edits.
- Adjust format, paper, gutters, margins, borders, and lettering visibility under
  Page design. The panel inspector also adjusts the crop of kept artwork.
- Use Undo/Redo for composition changes, Preview for a page without editing guides,
  and Save layout to persist the composition. Unsaved layouts trigger a warning
  before switching pages or leaving. Panel words use their own Keep the changes action.
- Adding panels reflows the composition to make space for every panel. Reset frame
  positions restores the current preset. Panel content and drawing proposals remain
  independent of layout history.

Migration `044_page_design.sql` adds `work_pages.design` as JSONB with an empty-object
default. Existing pages render with a default composition. The existing page PATCH
route validates saved settings and panel geometry; no generated script rewrite is
needed. Frames use panel IDs, so revising a panel retains its geometry. The API's
normal startup applies the migration.

Lettering places captions, balloons, and sound effects automatically inside each
frame. Drag any of them to place it by hand; it leaves the automatic column and
keeps the position, held inside its panel. A placed box also moves with the arrow
keys once it has the focus (Shift for larger steps), and **Return the words to
their default places** in the panel inspector puts them all back. Drag the corner
handle of a box to set how wide the words run; height follows the words, and the
box is held inside its panel. Placements are part of the saved layout and are
stored per panel, keyed by the piece: rewriting a line of dialogue keeps where it
sits. This editor does not yet provide balloon tails or print/PDF export.

**Artwork scale** in the panel inspector draws a panel's picture from 50% to
400%. The art is scaled around the point the position sliders choose, so
enlarging pushes into the part of the picture you selected rather than into the
middle. Below 100% the paper shows around the art.

## Artwork and ComfyUI prompts

**Draw it · edit prompt** opens the complete positive and negative prompts before
queuing a drawing. The initial prompt includes the script, framing, and inherited
work style. Both prompts are sent exactly as edited, including an empty negative
prompt. Width, height, steps, guidance, and seed can also be changed. The dialog
names the configured source, checkpoint, sampler, scheduler, and candidate count.

**Edit prompt & redraw** starts with the actual prompt and seed used for that
candidate. A revision is a new request; earlier candidates remain available.
This is text-to-image generation, not image-to-image editing. Failed requests keep
their submitted settings and expose a retry action. Existing older proposals that
only recorded a positive prompt use current defaults for missing settings.

Drop one PNG, JPEG, WebP, or GIF (up to 32 MB) onto a panel or its artwork area,
select a panel and paste an image, or choose **Upload image**. Text pasted into
script or prompt inputs remains text. **Copy image** copies the current artwork
as PNG for use in another panel or application (requires clipboard support on a
secure connection). Imports use the configured media volume and are linked to the
panel and chapter. They become the displayed artwork; previous images stay in the
media library. Upload failures leave existing artwork intact.

## Illustrated works

An illustrated novel and a children's picture book are prose, not comics: the
chapter is read as a column of text, and every so often it stops for a **plate**
that takes a whole page. The same studio composes them — **Compose the
illustrations** on the work — and calls them plates rather than pages.

A plate is placed by counting passages. **Where it falls** in the plate
inspector takes the number of prose passages before it: 0 opens the chapter,
6 falls between the sixth passage and the seventh. A plate with no placement is
read at the end of the chapter until it has one. The reader splits the prose the
same way the studio counts it (`server/workPages.js` `proseParagraphs` and
`src/editorial/readerText.ts` `toParagraphs`, held together by a test), so a
plate lands exactly where it was put.

**Where do the pictures go?** asks the agent to read the whole chapter and
propose plates: which passage each one follows and what it shows. Accepting
creates a plate per proposal, with its illustrations, which are then composed
and drawn exactly like panels. Migration `045_page_anchor.sql` adds
`work_pages.after_paragraph`; a page of a graphic novel leaves it null.
