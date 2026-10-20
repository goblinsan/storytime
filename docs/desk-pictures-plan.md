# Pictures from Desk

The author chooses where pictures come from, once, in Desk settings, and every
universe draws with it. Decided with the operator on 2026-09-26; on 2026-10-19
the operator made Desk's choice win over a universe's own image source too
("yes, Desk's choice apply for image generation service to every universe"),
so a universe's own source draws only when nothing is chosen in Desk.

## What the author can choose

| Service | How it is paid for | Where its key lives |
| --- | --- | --- |
| ComfyUI, at any address: the operator's network, or this Mac | Nothing | No key |
| ChatGPT, through Codex, whatever agent answers | The author's ChatGPT plan | Codex's own sign-in |
| OpenAI (GPT Image) | API credits | Keychain |
| Google (Gemini image, Imagen) | API credits | Keychain |
| xAI (Grok image) | API credits | Keychain |
| FLUX (Black Forest Labs) | API credits | Keychain |

- **One picture per ask** on a paid service, adjustable per service (1 to 4).
  ComfyUI keeps its own batch (2 today).
- **A monthly cap per paid service.** Desk estimates each picture's cost from
  a price table, counts it, and refuses a picture that would cross the cap,
  saying which cap and how to change it. Settings show this month's spend.
  The count is Desk's estimate; the provider's bill is the truth.
- **Collaborate answers with pictures.** A picture the agent makes in a
  Collaborate session (Codex draws on its own) comes back in the answer, and
  can be kept. Any agent that can look things up also gets a `draw_picture`
  tool that draws with the Desk's chosen service, under the same cap.

## How it fits together

- **One way to draw** (`server/pictureServices.js`). Every drawing request
  (character, place, map, event, group, creature, technology, panel) asks it
  for pictures: `findPictureSource(projectId, sourceId)`, then
  `drawPictures(source, { positive, negative, width, height, seed })`. It
  hands back picture URLs the app already knows how to show.
- **Where the source comes from.** The Desk's choice, for every universe,
  which Desk hands its server in a file it names
  (`CONTESORA_DESK_PICTURES_FILE`, rewritten when the choice changes; or
  `CONTESORA_DESK_PICTURES` outright), else the universe's default image
  source (a row in `image_sources`). The Desk's choice is never written to the shared
  database: it belongs to this Mac, and the site and the workstation cannot
  use a key that is in this Mac's Keychain.
- **Keys** stay out of the database, as today: a universe's source names an
  environment variable; Desk puts the Keychain value in its server's
  environment as `CONTESORA_PICTURES_KEY` for the Desk's own choice.
- **Pictures from a hosted service** arrive as bytes, not as a link, so they
  are kept straight away (`keepBytes`: R2 or the Desk's pictures folder) and
  proposed as kept pictures. Keeping a proposed picture that is already kept
  does not copy it again.
- **The count** lives in Desk (its settings file), not in the database: the
  server asks Desk over its IPC channel before a paid picture and reports
  what it spent after.
- **Codex as a picture service** (`server/codexDraw.js`): the server runs
  Codex at its drawing reach (its image tool and nothing else) with its output
  as JSON, reads the run's thread id, and takes the pictures Codex saved under
  `$CODEX_HOME/generated_images/<thread id>/`. Nothing else in that folder is
  touched, so the author's own Codex sessions are never picked up.
- **Codex draws whatever agent answers (2026-10-19).** "For people that have
  multiple services (like me) why can't i just use Codex as what serves
  pictures? why do i have to select it as the agent as well?" Desk hands its
  server the Codex it found (`CONTESORA_DESK_CODEX`) whether or not it is the
  agent, and checks the sign-in with `codex login status`, which asks no
  model. Giving a picture depth in Inspiration uses it whenever it is signed
  in with ChatGPT; drawing a universe's pictures uses it when ChatGPT is
  chosen under "Pictures made by".

## Steps

Each ends when its tests pass.

1. **One way to draw.** `server/pictureServices.js` with ComfyUI moved into
   it; the nine drawing handlers and the panel prompt preview use it; hosted
   pictures kept as bytes; the Desk's choice read from the environment.
   Tests: every handler draws through a stand-in ComfyUI as before; a
   universe with no source draws with the Desk's choice; one with a source
   ignores it; a kept picture is not copied twice.
2. **The hosted services.** OpenAI, Google, xAI and FLUX, each from its
   current API documentation, against stand-in servers in the tests: the
   request each one is sent (size, count, the negative folded into the
   words), and the bytes read back. `Check` proves a key with a request
   that draws nothing.
3. **Codex draws (done 2026-10-19).** ChatGPT, through Codex, as a picture
   service whatever agent answers, taking only its own run's pictures.
4. **Desk settings.** "Pictures made by": the service, its key, model,
   pictures per ask, monthly cap and this month's spend; Test. The count
   and the cap over IPC. (Started 2026-10-19 with ChatGPT, through Codex,
   which needs no key, cap or count.)
5. **Collaborate with pictures.** Pictures the agent made come back in the
   answer with a way to keep them; `draw_picture` for agents that look
   things up.
6. **Release** Desk 0.3.0, tested from a copy out of the disk image, with a
   real picture from each service the operator has a key for.

## Later

- ComfyUI through the gpu-lease-service, so Desk's pictures take their turn
  on a shared card instead of calling ComfyUI directly.
- Other local services (Draw Things, Automatic1111 and Forge) if the operator
  wants them.
- Pictures on the public site through the author's own Desk.
