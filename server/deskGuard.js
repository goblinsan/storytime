import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';

/**
 * The desk profile's front door. Contesora Desk runs this server on the
 * author's computer, and it answers Desk and nothing else: not another
 * program on the machine, not a web page in a browser.
 *
 * Desk makes a token for each launch (CONTESORA_DESK_TOKEN) and proves it:
 * - its window opens `/desk/enter?token=...` once; that sets a cookie only
 *   this server's own pages send (HttpOnly, SameSite=Strict) and goes to `/`;
 * - its own tools (the agent's lookup server, Desk itself) send
 *   `Authorization: Bearer <token>`.
 *
 * Besides the token:
 * - only this computer's own names are answered, so a web page that points a
 *   domain it controls at 127.0.0.1 is refused by name;
 * - a cookie is honored only from this server's own origin: another page on
 *   127.0.0.1 (a different port counts as the same *site* to a browser) gets
 *   nothing, because its requests say so in Sec-Fetch-Site and Origin.
 *
 * With no token configured, every request is refused.
 */
export const DESK_COOKIE = 'contesora_desk';
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const digest = (value) => createHash('sha256').update(String(value)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

function cookieOf(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
  }
  return null;
}

/** True when the browser says the request came from this server's own pages (or was typed or opened directly). */
function fromOwnPages(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    try {
      if (new URL(origin).host !== req.headers.host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function deskGuard({ token = env('DESK_TOKEN') } = {}) {
  return (req, res, next) => {
    if (!token || String(token).length < 32) {
      return res.status(503).json({ error: 'This Contesora Desk server has no launch token, so it answers nothing.' });
    }
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    if (!LOCAL_NAMES.has(host)) {
      return res.status(403).json({ error: 'Contesora Desk answers only on this computer.' });
    }
    if (req.method === 'GET' && req.path === '/desk/enter') {
      if (!same(req.query.token ?? '', token)) return res.status(401).json({ error: 'That is not this launch of Contesora Desk.' });
      res.setHeader('Set-Cookie', `${DESK_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`);
      return res.redirect(302, '/');
    }
    const bearer = String(req.headers.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (bearer) {
      return same(bearer, token) ? next() : res.status(401).json({ error: 'That is not this launch of Contesora Desk.' });
    }
    const cookie = cookieOf(req, DESK_COOKIE);
    if (cookie && same(cookie, token) && fromOwnPages(req)) return next();
    return res.status(401).json({ error: 'This is Contesora Desk\'s own server; it answers only Desk.' });
  };
}
