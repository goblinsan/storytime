# Where kept pictures live

Generated portraits arrive as previews on the ComfyUI that drew them. Accepting
one copies the bytes onto the storage volume; nothing project-related is ever
written to the disk of the machine hosting the app. This is what that takes.

## What the app does

Kept media is written to the media store (`CONTESORA_MEDIA_ORIGIN`) or, on a
workstation, a directory (`CONTESORA_MEDIA_DIR`), and read back at
`/media-files/`. Files are named after their own content hash, so a URL is
always the same bytes and keeping the same picture twice is one file.

Neither has a default, on purpose. A write path that falls back somewhere
convenient would put project images inside a checkout on the app host, and it
would do it without saying so. With nothing configured, accepting a preview
still works: the asset keeps the URL it came with, and the response says the
copy did not happen.

## How it is deployed: the media store

The deployed app mounts nothing. It keeps pictures through **contesora-media-store**
(`homeops/contesora-media-store`), a small authenticated HTTP service that runs
beside the volume on the storage node:

- `CONTESORA_MEDIA_ORIGIN` is the store's address and `CONTESORA_MEDIA_KEY` its
  key. When the origin is set it wins over `CONTESORA_MEDIA_DIR`.
- Keeping a picture posts the bytes to the store, which names them by the same
  content hash, writes them whole, and answers the name. Reading
  `/media-files/<name>` streams them back from the store; nothing lands on the
  app host's disk.
- The store refuses writes (and reads) when its volume carries no
  `.contesora-volume`, so an unmounted disk is a refusal, not a silent write to
  the node's own disk. Contesora reports that as `stored: false`, and an upload
  as a 503.
- Storage that cannot be reached reads as a 502, never a 404: a record should
  not look as though it lost its portrait because a node rebooted.

The key lives in a file on the storage node and in the app's env file on the
deploy host, and nowhere in either repo. The store's README says how to rotate it.

Mounting the volume on the deploy host was tried first and was a mistake: a
network mount that is down at boot makes the deploy host hang or fall back to
its own disk, and the deploy host must never hold project media.

## Development: a directory

`CONTESORA_MEDIA_DIR` is a directory written directly, for a workstation. It
has **no default**. It may be a mount of the volume's share, and the same
marker rule applies: without `.contesora-volume` in it, nothing is written. A
workstation can equally set the origin and key and use the store.

## Pictures cataloged before this existed

`scripts/adopt-media.mjs <projectId>` finds assets still pointing at a render
machine and says what it would move; `--apply` moves them. The bytes are copied
before the row is rewritten, so a failure leaves the old URL in place: still
fragile, but still a picture. Anything already on `/media-files` or
`/reference` is left alone. That means a file placed by hand in `import/`
is served by the workstation only: the deploy host's `import/` holds nothing
but the README, so on the deployed site such a picture is a broken link. A
reference picture that should show everywhere goes in through the app's
upload (or the GPT's `savePicture`), which keeps it in the media store like
any other picture. Lord Malakor Vane's two hand-placed references were moved
into the store this way on 2026-09-19, keeping their records.

## Checking it worked

Accept a preview and look at what `POST /api/media` answered:

- `stored: true` and a `/media-files/…` URL means the bytes were copied.
- `stored: false` means no storage is configured and the asset still points at
  the machine that drew it.
- `502` means the copy was attempted and failed. Nothing is cataloged in that
  case, and the previews stay on screen to choose from again.

## Not backed up yet

The volume is a single drive. Until an off-site copy exists, a drive failure
loses every kept picture; an S3 backup is owed and tracked on the dashboard.
