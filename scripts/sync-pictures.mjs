#!/usr/bin/env node
// Copies every kept picture to whichever of R2 and the storage node lacks it
// (server/pictureSync.js), and says what it did. Run on a machine with both
// configured: npm run pictures:sync
const { syncPictures } = await import('../server/pictureSync.js');
const db = (await import('../server/db.js')).default;
const result = await syncPictures({ log: console.log });
console.log(JSON.stringify(result, null, 2));
await db.close();
process.exit(result.missing?.length || result.failed?.length ? 1 : 0);
