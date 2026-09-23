/**
 * The privacy notice for the public site, and its version.
 *
 * Nobody but the operator uses the site until they have read this and said
 * yes; the yes is recorded with the version, and a new version asks again
 * (opening-contesora.md, phase 2). Change the words, change the version.
 * Every statement here has to be true of how the site actually runs.
 */
export const NOTICE = {
  version: '2026-09-23',
  title: 'Before you start',
  sections: [
    {
      heading: 'Who runs this',
      paragraphs: [
        'Contesora is run by one person, the one who invited you, on their own computers at home. It is invite-only and free. There is no company behind it.',
      ],
    },
    {
      heading: 'What is kept, and where',
      paragraphs: [
        'Your email address, which is how you sign in, and everything you write and every picture you upload or keep here.',
        "It is all stored on the operator's computers at home: your writing in a database, your pictures on a single drive. The person who runs those computers can read what is stored on them.",
        'Signing in is handled by Cloudflare, which sees your email address and carries every request between you and the site.',
      ],
    },
    {
      heading: 'Who can see your work',
      paragraphs: [
        'You, and the people you add to a universe. Nobody else signed in to the site can see your universes, your writing or your pictures.',
      ],
    },
    {
      heading: 'Artificial intelligence',
      paragraphs: [
        'This site does not send your writing to any AI service, and it holds no AI accounts or keys. If that changes, this notice will say how, and you will be asked again before it applies to you.',
      ],
    },
    {
      heading: 'Copies',
      paragraphs: [
        "The database is copied every night. The copies are kept on the operator's computers for seven days and in the operator's cloud backup storage.",
        'Pictures have no copy anywhere else yet. A failed drive would lose them, so keep your own copies of anything that matters to you.',
        'You can download a copy of any of your universes, with its writing and pictures, from your Account page at any time.',
      ],
    },
    {
      heading: 'Deleting your account',
      paragraphs: [
        'From your Account page. It deletes every universe you own, for everyone in it, removes you from the rest, and deletes your account.',
        "It does not reach the nightly copies until they are cleared, pictures already written to the picture drive (the site can no longer show them to anyone), or copies other people made. To stop being able to sign in at all, ask the person who invited you to take your address off the invite list.",
      ],
    },
    {
      heading: 'Changes',
      paragraphs: [
        'If anything here changes, you will see the new notice and be asked again before you carry on.',
      ],
    },
  ],
};
