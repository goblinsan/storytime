# Pictures from Desk

The author chooses where pictures come from, once, in Desk settings, and every
universe draws with it. A universe's own image source still wins, so Void
Requiem keeps its ComfyUI. Decided with the operator on 2026-09-26.

## What the author can choose

| Service | How it is paid for | Where its key lives |
| --- | --- | --- |
| ComfyUI, at any address: the operator's network, or this Mac | Nothing | No key |
| Your agent, when it can draw (Codex today) | The agent's own plan (ChatGPT for Codex) | The agent's own sign-in |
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
- **Where the source comes from.** The universe's default image source (a
  row in `image_sources`, as today), else the Desk's choice, which Desk hands
  its server in `CONTESORA_DESK_PICTURES` (JSON: service, model, address,
  pictures per ask). The Desk's choice is never written to the shared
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
- **Codex as a picture service**: Desk runs Codex with its output as JSON,
  reads the run's thread id, and takes the pictures Codex saved under
  `$CODEX_HOME/generated_images/<thread id>/`. Nothing else in that folder is
  touched, so the author's own Codex sessions are never picked up.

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
3. **Your agent draws.** The Desk agent as a picture service when it can
   draw (Codex), taking only its own run's pictures.
4. **Desk settings.** "Pictures made by": the service, its key, model,
   pictures per ask, monthly cap and this month's spend; Test. The count
   and the cap over IPC.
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
