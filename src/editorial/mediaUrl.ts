/**
 * The address a stored picture is fetched from in the browser.
 *
 * Contesora records pictures it serves itself as root paths --
 * `/media-files/<hash>.png`, `/reference/...` -- because that is what they are
 * on the server. The deployed app is not at the root of its host, though: it is
 * served under a prefix (the build's base, `/storytime/`), and a root path from
 * there asks the host for a file that belongs to nothing. Every picture kept
 * through the store rendered as a broken image on the deployed site while
 * working on a workstation, where the base is `/`.
 *
 * So a root path gets the base in front. Absolute URLs (a render machine's
 * preview), protocol-relative ones and data URLs are left as they are, and so
 * is a path that already carries the base.
 */
export function mediaUrl(url: string | null | undefined, base: string = import.meta.env.BASE_URL): string {
  if (!url) return '';
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  const prefix = base.replace(/\/+$/, '');
  if (!prefix || url === prefix || url.startsWith(`${prefix}/`)) return url;
  return `${prefix}${url}`;
}
