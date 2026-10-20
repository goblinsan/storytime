import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The Contesora server, run by Desk (docs/desk-first-version-plan.md, 2.1):
 * the staged server (desk/scripts/stage-server.mjs) in a child process on
 * 127.0.0.1, in the desk profile, with a token made for this launch. The port
 * is the one asked for (Desk asks for the one it had last time, so the app's
 * own address, and what the app keeps for that address, stays the same from
 * one launch to the next), or one the system picks. Desk's window proves the token once; the server
 * answers nothing and nobody else (server/deskGuard.js).
 *
 * The child gets a clean environment: nothing Contesora-shaped is inherited
 * from wherever Desk was started, so a developer's shell pointing at another
 * database can never leak into it.
 */
const INHERITED = /^(CONTESORA_|STORYTIME_|DATABASE_URL$|PG[A-Z]*$)/;

/** Where Desk keeps a universe on this computer, and its pictures. */
export function localStorage(userData) {
  const database = path.join(userData, 'universe');
  const pictures = path.join(userData, 'pictures');
  mkdirSync(pictures, { recursive: true });
  // The media store writes only to a folder that says it is the store
  // (server/mediaStore.js); this one is, because Desk made it for that.
  const marker = path.join(pictures, '.contesora-volume');
  if (!existsSync(marker)) writeFileSync(marker, 'Contesora Desk keeps pictures here.\n');
  return { database, pictures };
}

/**
 * Starts the server; resolves with { origin, token, enterUrl, stop } once it
 * listens, or rejects with what it said when it would not start.
 */
export function startServer({
  root, databaseDir, databaseUrl, picturesDir, logFile, port = 0, extraEnv = {}, startTimeoutMs = 60_000, onMessage = null,
}) {
  const token = randomBytes(32).toString('base64url');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.test(key)));
  Object.assign(env, {
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    CONTESORA_PROFILE: 'desk',
    PORT: String(port),
    CONTESORA_DESK_TOKEN: token,
    ...(databaseUrl ? { CONTESORA_DATABASE_URL: databaseUrl } : { CONTESORA_DATABASE_DIR: databaseDir }),
    ...(picturesDir ? { CONTESORA_MEDIA_DIR: picturesDir } : {}),
    ...extraEnv,
  });
  mkdirSync(path.dirname(logFile), { recursive: true });
  const logStream = createWriteStream(logFile, { flags: 'a' });
  logStream.on('error', () => {});
  // The server can still be talking after Desk has closed the log on quit.
  const log = { write: (text) => { if (!logStream.writableEnded) logStream.write(text); }, end: () => logStream.end() };
  log.write(`\n--- ${new Date().toISOString()} starting the server\n`);

  // With a channel back to Desk, for what only Desk can do (a PDF from its own Chromium: server/pdf.js).
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  if (onMessage) {
    child.on('message', (message) => {
      onMessage(message, (reply) => { if (child.connected) child.send(reply); });
    });
  }
  let said = '';
  let stopping = false;
  const listeners = new Set();

  const started = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`The Contesora server did not start within ${Math.round(startTimeoutMs / 1000)} seconds.`));
    }, startTimeoutMs);
    const hear = (chunk) => {
      const text = String(chunk);
      log.write(text);
      said = (said + text).slice(-8_000);
      const listening = said.match(/running on http:\/\/127\.0\.0\.1:(\d+)/);
      if (listening) {
        clearTimeout(timer);
        const origin = `http://127.0.0.1:${listening[1]}`;
        resolve({
          origin,
          token,
          enterUrl: `${origin}/desk/enter?token=${encodeURIComponent(token)}`,
          onExit: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
          stop,
        });
      }
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      log.write(`--- the server stopped (${signal ?? `code ${code}`})\n`);
      // What it said last is why, when it refused to start (a newer database, say).
      const why = said.trim().split('\n').filter((line) => !/^\s*at /.test(line)).slice(-3).join(' ');
      const error = new Error(why || `The Contesora server stopped (${signal ?? `code ${code}`}).`);
      // The port asked for was taken: said early in a crash, so not in its last lines.
      if (/EADDRINUSE/.test(said)) error.code = 'EADDRINUSE';
      reject(error);
      if (!stopping) for (const fn of listeners) fn({ code, signal, why });
    });
  });

  /** Stops it; resolves once the process has gone (its database closed), so nothing else opens that database first. */
  function stop() {
    stopping = true;
    const gone = child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve()
      : new Promise((resolve) => child.once('exit', () => resolve()));
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 5_000).unref();
    }
    log.end();
    return gone;
  }

  return started;
}

/**
 * Runs one of the staged server's own commands (server/database.js,
 * server/pictures.js) with Desk's Node, in the same clean environment the
 * server gets plus `env`; resolves with { code, result } from its one line of
 * JSON. The settings passed in are the author's; the command never prints them.
 */
export function runServerCommand({ root, script, args = [], env = {}, timeoutMs = 120_000 }) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.test(key)));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, script), ...args], {
      cwd: root, env: { ...clean, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = out.trim().split('\n').at(-1);
      let result;
      try {
        result = JSON.parse(line);
      } catch {
        result = { error: (err.trim().split('\n').at(-1) || `the check stopped with code ${code}`) };
      }
      resolve({ code, result });
    });
  });
}
