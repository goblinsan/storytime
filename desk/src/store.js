import { app, safeStorage } from 'electron';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * What Desk remembers, in its own folder: the site, the agent the author
 * approved (path and SHA-256), which universes it answers for, and recent
 * activity. The runner token is kept encrypted with the macOS Keychain
 * (safeStorage) and never leaves the main process.
 */
const file = () => path.join(app.getPath('userData'), 'desk.json');

const EMPTY = {
  site: process.env.CONTESORA_DESK_SITE || 'https://contesora.com',
  deviceName: '',
  token: null,
  email: null,
  agent: 'claude',
  approved: {},
  universes: {},
  paused: false,
  activity: [],
};

let state = { ...EMPTY };

export async function load() {
  try {
    state = { ...EMPTY, ...JSON.parse(await readFile(file(), 'utf8')) };
  } catch {
    state = { ...EMPTY };
  }
  return state;
}

export const get = () => state;

export async function update(patch) {
  state = { ...state, ...patch };
  const temp = `${file()}.tmp`;
  await writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await rename(temp, file());
  return state;
}

export function canKeepSecrets() {
  return safeStorage.isEncryptionAvailable();
}

export async function saveToken(token) {
  if (!canKeepSecrets()) throw new Error('This Mac cannot encrypt the connection for Contesora Desk to keep, so it will not store it.');
  return update({ token: safeStorage.encryptString(token).toString('base64') });
}

export function readToken() {
  if (!state.token) return null;
  try {
    return safeStorage.decryptString(Buffer.from(state.token, 'base64'));
  } catch {
    return null;
  }
}

export async function remember(entry) {
  const activity = [{ at: new Date().toISOString(), ...entry }, ...state.activity].slice(0, 40);
  return update({ activity });
}
