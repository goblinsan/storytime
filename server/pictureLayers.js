/**
 * A picture's depth, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"), drawn by the author's own ChatGPT through Codex: "I'm
 * curious if contesora could ask my chatgpt to create the image
 * separation it needs to be clean" (2026-10-19). Setting the subject apart on
 * its own (a mask from BiRefNet, then from macOS) left a smudge where it had
 * been, and a subject sliding off what it sat on. This asks for two pictures,
 * one after the other:
 *
 * - the outline of what is near: black and white, white over the subject and
 *   whatever it stands, sits or leans on, and anything else as close;
 * - the far scene: the picture with what the outline marks taken out and the
 *   scene behind it painted in, the outline attached so the two agree.
 *
 * The near layer is the picture's own pixels inside the outline, made in the
 * browser (src/editorial/drift.ts); the far layer is the painting.
 *
 * Codex draws them whatever agent answers (server/codexDraw.js): "why can't
 * i just use Codex as what serves pictures? why do i have to select it as the
 * agent as well?"
 */
import { cannotDraw, codexReady } from './codexDraw.js';
import { isDesk } from './profile.js';

/** The two requests, as they were proven by hand (2026-10-19, the lamp-sky over the warrens: the outline in 57s, the far scene in 45s). */
export const OUTLINE_PROMPT = 'Use your image generation tool to make a black-and-white mask of the attached picture, at exactly its size and framing: '
  + 'pure white where the near foreground is (the main subject together with anything it stands, sits or leans on, and anything else as close to the viewer), '
  + 'and pure black everywhere else (the far scene). Follow the outlines closely, thin parts included. No gray, no shading, no other content. '
  + 'Reply with only the full path of the image file you made.';
export const FAR_PROMPT = 'Use your image generation tool to edit the first attached picture. The second attached picture is a mask: '
  + 'remove from the first picture exactly what its white part marks (the near foreground), and paint in what lies behind it, '
  + 'continuing the far scene out to every edge so it is an open view with nothing near in front. '
  + 'Keep everything the black part marks exactly as it is: the same framing, the same size and shape, the same painted style and light. '
  + 'Reply with only the full path of the image file you made.';

/**
 * What the gallery offers: depth through ChatGPT whenever Codex is here and
 * signed in with ChatGPT, whatever agent answers ('chatgpt'), why not in Desk
 * or wherever Codex was looked for ('needs-chatgpt', with the reason), or
 * nothing where Codex never draws (the public site, someone's runner).
 */
export async function depthOffer() {
  const ready = await codexReady();
  const why = cannotDraw(ready);
  if (!why) return { depth: 'chatgpt', depthNote: null };
  return isDesk() || ready.here ? { depth: 'needs-chatgpt', depthNote: why } : { depth: null, depthNote: null };
}
