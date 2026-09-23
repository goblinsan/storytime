#!/usr/bin/env node
// Writes docs/route-inventory/<profile>.json for every profile: the paths the
// running app answers, read from its router stack. A test holds the app to
// these files, so run this after changing what a profile mounts, then commit
// the result. Usage: npm run routes:inventory
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CONTESORA_DATABASE_URL ||= process.env.STORYTIME_DATABASE_URL || 'postgres://unused/route-inventory';

const { createApp } = await import('../server/app.js');
const { routeInventory } = await import('../server/routeInventory.js');
const { PROFILES } = await import('../server/profile.js');

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'route-inventory');
mkdirSync(dir, { recursive: true });
for (const profile of PROFILES) {
  const routes = routeInventory(createApp({ profile }));
  const file = path.join(dir, `${profile}.json`);
  writeFileSync(file, `${JSON.stringify({ profile, routes }, null, 2)}\n`);
  console.log(`${profile}: ${routes.length} paths -> docs/route-inventory/${profile}.json`);
}
