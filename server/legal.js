import { Router } from 'express';
import { NOTICE } from './privacy.js';

/**
 * The privacy policy and terms of service, as plain pages anyone can read
 * without signing in (Google's sign-in setup links to both). The privacy page
 * is the same notice people accept in the app (server/privacy.js), so the two
 * cannot say different things.
 */

export const TERMS = {
  version: '2026-09-24',
  title: 'Terms of service',
  sections: [
    {
      heading: 'What Contesora is',
      paragraphs: [
        'Contesora is a place to build story worlds and the works set in them. It is run by one person, as a personal project, on their own computers. It is free, and open by invitation.',
      ],
    },
    {
      heading: 'Your account',
      paragraphs: [
        'You need an invitation to make an account, and you must be at least 13 years old. Keep your email account safe: signing in to it is how you sign in here.',
        'You can download a copy of your universes, or delete your account, at any time from your Account page.',
      ],
    },
    {
      heading: 'Your work',
      paragraphs: [
        'What you write and the pictures you add stay yours. By putting them here you let the site store them and show them to you and to the people you share a universe with, and nothing more.',
        "Only add what you have the right to use. Do not use the site for anything unlawful, to harass anybody, or to hold material that harms children. The operator may remove anything that breaks these rules, and close the account that added it.",
      ],
    },
    {
      heading: 'No guarantees',
      paragraphs: [
        'The site is offered as it is, with no promise that it will always be available, keep every change, or be free of mistakes. It runs on home equipment and a home internet connection, so it will sometimes be down. Keep your own copies of anything that matters to you.',
        'As far as the law allows, the operator is not liable for any loss that comes from using the site or from not being able to use it.',
      ],
    },
    {
      heading: 'Changes and ending',
      paragraphs: [
        'These terms may change; the site will tell you before a change applies to you. The operator may end invitations or close the site, and will give notice and time to download your work where they can.',
        'Questions go to the person who invited you.',
      ],
    },
  ],
};

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page({ title, version, sections, other }) {
  const body = sections.map((section) => `
    <h2>${escape(section.heading)}</h2>
    ${section.paragraphs.map((p) => `<p>${escape(p)}</p>`).join('\n    ')}`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · Contesora</title>
<style>
  :root { color-scheme: light dark; --ink: #2b2723; --muted: #6b645c; --ground: #faf8f4; --rule: #e4ded5; }
  @media (prefers-color-scheme: dark) { :root { --ink: #ece7df; --muted: #a9a198; --ground: #1d1b19; --rule: #3a3632; } }
  body { margin: 0; background: var(--ground); color: var(--ink); font: 17px/1.6 Georgia, 'Iowan Old Style', serif; }
  main { max-width: 38rem; margin: 0 auto; padding: 3rem 1rem 4rem; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 .25rem; }
  h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
  .meta, footer { color: var(--muted); font: 14px/1.5 system-ui, sans-serif; }
  footer { border-top: 1px solid var(--rule); margin-top: 3rem; padding-top: 1rem; }
  a { color: inherit; }
</style>
</head>
<body>
<main>
  <h1>${escape(title)}</h1>
  <p class="meta">Contesora · version ${escape(version)}</p>
  ${body}
  <footer><a href="/">Contesora</a> · <a href="${other.href}">${escape(other.label)}</a></footer>
</main>
</body>
</html>
`;
}

/**
 * The site's front page for somebody not signed in: what Contesora is, how it
 * uses Google sign-in, and the way in. Google checks that this is public and
 * says what the app does before it will show the app's name at sign-in.
 */
export function landingHtml(published = []) {
  const doors = [
    ['Story worlds', 'Characters, places, peoples, creatures and histories, kept as a canon you can search and build on.'],
    ['Works set in them', 'Novels, stories, picture books and illustrated works, written in chapters, pages and spreads.'],
    ['Pictures', 'Portraits, maps and plates kept beside the words, laid out for reading and for print.'],
    ['Reading and print', 'A reader for every work, a page-turning view for picture books, EPUB and print-ready PDF.'],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contesora</title>
<meta name="description" content="Contesora is a writing studio for building story worlds and the works set in them.">
<style>
  :root { color-scheme: light dark; --ink: #2b2723; --muted: #6b645c; --ground: #faf8f4; --rule: #e4ded5; --accent: #8a3b1e; --on-accent: #fbf7f2; }
  @media (prefers-color-scheme: dark) { :root { --ink: #ece7df; --muted: #a9a198; --ground: #1d1b19; --rule: #3a3632; --accent: #e08a5f; --on-accent: #1d1b19; } }
  body { margin: 0; background: var(--ground); color: var(--ink); font: 17px/1.6 Georgia, 'Iowan Old Style', serif; }
  main { max-width: 42rem; margin: 0 auto; padding: 4rem 1rem 4rem; }
  h1 { font-size: 2.6rem; line-height: 1.1; margin: 0 0 .75rem; letter-spacing: -.01em; }
  .lede { font-size: 1.2rem; color: var(--ink); margin: 0 0 2rem; }
  .enter { display: inline-block; background: var(--accent); color: var(--on-accent); text-decoration: none; font: 600 16px/1 system-ui, sans-serif; padding: .85rem 1.3rem; border-radius: 6px; }
  .enter:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
  .note { color: var(--muted); font: 14px/1.5 system-ui, sans-serif; margin: .75rem 0 0; }
  dl { display: grid; grid-template-columns: 1fr; gap: 1rem 2rem; margin: 3rem 0 0; padding: 2rem 0 0; border-top: 1px solid var(--rule); }
  @media (min-width: 40rem) { dl { grid-template-columns: 1fr 1fr; } }
  dt { font-weight: 700; }
  dd { margin: .2rem 0 0; color: var(--muted); }
  h2 { font-size: 1.1rem; margin: 3rem 0 .5rem; }
  p a, .works a { color: var(--accent); }
  .works { padding-left: 1.2rem; margin: 0; }
  .works li { margin: .3rem 0; }
  footer { border-top: 1px solid var(--rule); margin-top: 3rem; padding-top: 1rem; color: var(--muted); font: 14px/1.5 system-ui, sans-serif; }
  footer a { color: inherit; }
</style>
</head>
<body>
<main>
  <h1>Contesora</h1>
  <p class="lede">A writing studio for building story worlds, and the novels, stories and picture books set in them.</p>
  <a class="enter" href="/signin">Sign in</a>
  <p class="note">Contesora is a personal project, free and open by invitation.</p>
  <dl>
    ${doors.map(([title, text]) => `<div><dt>${escape(title)}</dt><dd>${escape(text)}</dd></div>`).join('\n    ')}
  </dl>
  ${published.length ? `<h2>Read</h2>
  <ul class="works">
    ${published.map((w) => `<li><a href="/read/${encodeURIComponent(w.slug)}">${escape(w.title)}</a></li>`).join('\n    ')}
  </ul>` : ''}
  <h2>Signing in with Google, GitHub or Apple</h2>
  <p>Contesora uses Google, GitHub or Apple sign-in only to know who you are. It asks for your email address and your name, uses them to sign you in and to fill in your account, and shares them with no one. Read the <a href="/privacy">privacy policy</a> for everything that is kept.</p>
  <footer><a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of service</a></footer>
</main>
</body>
</html>
`;
}

export function legalRouter() {
  const router = Router();
  router.get('/privacy', (_req, res) => {
    res.type('html').send(page({ title: 'Privacy policy', version: NOTICE.version, sections: NOTICE.sections, other: { href: '/terms', label: 'Terms of service' } }));
  });
  router.get('/terms', (_req, res) => {
    res.type('html').send(page({ ...TERMS, other: { href: '/privacy', label: 'Privacy policy' } }));
  });
  return router;
}
