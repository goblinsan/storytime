import {
  BrowserWindow, Menu, Notification, Tray, WebContentsView, app, dialog, ipcMain, nativeImage, session, shell,
} from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import { localStorage, runServerCommand, startServer } from './server.js';
import { createRunner, pair } from './shared/core.js';
import {
  REACH, TOOLS, check, codexSignIn, discover, levelsOf, runTool,
} from './shared/boundary.js';

/**
 * Contesora Desk: a menu-bar app that answers the author's requests on
 * Contesora with their own agent (docs/agent-runner.md, phase 3).
 *
 * The main process holds everything that matters -- the token, the runner,
 * the chosen agent -- and the window only asks for things through the
 * preload bridge. Every agent run goes through the executable boundary.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

let tray = null;
// The one window (the app, from the local server) and Desk settings, shown over it in the same window.
let mainWin = null;
let settingsView = null;
let settingsShown = false;
let runner = null;
let pairing = null;
let quitting = false;
// The Contesora server Desk runs (src/server.js), and the window showing the app from it.
let local = null;
let localError = null;
let appLoadedFor = null;
// A Postgres of the author's that needs setting up or updating, waiting for their word.
let databaseAsk = null;
const live = { connection: 'none', offline: null, current: null, attention: null, checking: null, error: null };
const lastNotice = new Map();

/**
 * `CONTESORA_DESK_SMOKE=1`: starts with a throwaway settings folder, no menu-bar
 * icon and no window shown, loads the window page through the real bridge,
 * prints what it rendered, and quits. For checking a build without taking
 * over the screen of whoever is using the Mac.
 */
const SMOKE = process.env.CONTESORA_DESK_SMOKE === '1';
const toolPaths = () => (SMOKE && process.env.CONTESORA_DESK_TOOL_PATHS
  ? process.env.CONTESORA_DESK_TOOL_PATHS.split(':') : undefined);
if (SMOKE) {
  app.setPath('userData', process.env.CONTESORA_DESK_SMOKE_HOME || path.join(os.tmpdir(), `contesora-desk-smoke-${process.pid}`));
  // And its own logs, so a test run never writes into the author's server.log.
  app.setAppLogsPath(path.join(process.env.CONTESORA_DESK_SMOKE_HOME || path.join(os.tmpdir(), `contesora-desk-smoke-${process.pid}`), 'logs'));
  // Chromium keeps its own key in the same Keychain item; a smoke run must not touch the real Keychain at all.
  app.commandLine.appendSwitch('use-mock-keychain');
}

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => (local ? showApp() : showSettings()));
// Opening Desk again while it runs (from Applications, Spotlight or the Dock) does not start a second one on macOS:
// the one running is told to reopen. With its window closed (only hidden) that was ignored, and Desk could not be
// opened at all short of quitting it (2026-10-20).
app.on('activate', () => {
  if (SMOKE || !mainWin) return;
  if (local) showApp(); else showSettings();
});


// ── The author's agent, at the reach they chose (docs/contesora-desk-intent.md) ──
//
// store.agents: { [name]: { reach, checkedAt } }; store.agent: the one that answers.
// Nothing is chosen until the author chooses: there is no default agent or reach.

async function agentStates() {
  const { agents = {}, agent: chosen } = store.get();
  const list = [];
  for (const [name, tool] of Object.entries(TOOLS)) {
    const found = await discover(name, { paths: toolPaths() });
    const offered = levelsOf(name);
    const mine = agents[name] && offered.includes(agents[name].reach) ? agents[name] : null;
    const state = !found ? 'missing' : !offered.length ? 'needs-full' : mine ? 'ready' : 'not-set-up';
    list.push({
      name,
      label: tool.label,
      state,
      found,
      reach: mine?.reach ?? null,
      answering: state === 'ready' && chosen === name,
      levels: Object.entries(REACH).map(([level, about]) => ({ level, ...about, offered: offered.includes(level) })),
      why: tool.why ?? null,
      install: tool.install,
    });
  }
  return list;
}

/** The agent that answers, found where it is now, or why there is none. */
async function chosenAgent() {
  const { agent, agents = {} } = store.get();
  const tool = TOOLS[agent];
  const mine = agents[agent];
  if (!tool || !mine || !levelsOf(agent).includes(mine.reach)) return { ok: false, why: 'No agent is chosen in Contesora Desk yet.' };
  const found = await discover(agent, { paths: toolPaths() });
  if (!found) return { ok: false, why: `${tool.label} is not installed on this Mac any more.` };
  return { ok: true, name: agent, label: tool.label, path: found, reach: mine.reach };
}

/** Sets an agent up at the reach the author chose, once it answers at that reach, and makes it the one that answers. */
async function setUpAgent(name, reach) {
  const tool = TOOLS[name];
  if (!tool) throw new Error('Contesora Desk does not know that agent.');
  if (!levelsOf(name).includes(reach)) throw new Error(`${tool.label} cannot be given "${REACH[reach]?.label ?? reach}" in this version of Desk.`);
  const found = await discover(name, { paths: toolPaths() });
  if (!found) throw new Error(`${tool.label} is not installed on this Mac.`);
  live.checking = name;
  live.error = null;
  await push();
  try {
    const verdict = await check(name, { path: found }, { reach });
    if (!verdict.ok) throw new Error(`${tool.label} did not answer: ${verdict.reason}`);
    await store.update({
      agent: name,
      agents: { ...(store.get().agents ?? {}), [name]: { reach, checkedAt: new Date().toISOString() } },
    });
    live.attention = null;
    await agentChanged();
    return { ok: true };
  } finally {
    live.checking = null;
    await push();
  }
}

/** The server takes its agent when it starts, so a change starts it again; the runner follows too. */
async function agentChanged() {
  await restartLocal();
  await restart();
}

// ── Universes: which this computer answers for ──

function mergeUniverses(list = []) {
  const known = store.get().universes;
  const next = {};
  for (const u of list) {
    // A universe of your own is answered unless you say otherwise; somebody
    // else's only when you turn it on.
    next[u.id] = { title: u.title || 'Untitled universe', role: u.role, answer: known[u.id]?.answer ?? u.role === 'owner' };
  }
  return store.update({ universes: next });
}

async function refreshUniverses() {
  if (!runner) return;
  try {
    const hello = await runner.hello([TOOLS[store.get().agent]?.label ?? store.get().agent]);
    await store.update({ email: hello.email });
    await mergeUniverses(hello.universes);
    live.connection = 'connected';
    live.offline = null;
  } catch (error) {
    if (error.status === 401) await revoked();
    else live.offline = error.message;
  }
  await push();
}

// ── The runner ──

async function accepts(handle) {
  const agent = await chosenAgent();
  if (!agent.ok) {
    // The window's status line already says what is wrong with the agent; this reaches the author away from it.
    notify('attention', agent.why);
    return agent.why;
  }
  if (!handle.universeId) return true;
  let universe = store.get().universes[handle.universeId];
  if (!universe) {
    await refreshUniverses();
    universe = store.get().universes[handle.universeId];
  }
  if (!universe) return 'this computer does not know that universe';
  if (!universe.answer) {
    return `${store.get().deviceName} is not answering for ${universe.title}. Turn it on in Contesora Desk.`;
  }
  return true;
}

async function onEvent(event) {
  const title = event.handle ? store.get().universes[event.handle.universeId]?.title ?? event.handle.universeTitle ?? null : null;
  const what = event.handle?.label || event.handle?.kind || 'a request';
  if (event.type === 'connected') { live.connection = 'connected'; live.offline = null; }
  if (event.type === 'offline') live.offline = event.reason;
  if (event.type === 'answering') live.current = { label: what, universe: title };
  if (['answered', 'failed', 'declined'].includes(event.type)) {
    live.current = null;
    await store.remember({ type: event.type, label: what, universe: title, reason: event.reason ?? null });
    if (event.type === 'failed') notify('failed', `Could not answer ${what}: ${event.reason}`);
  }
  await push();
}

async function start() {
  const token = store.readToken();
  if (!token || store.get().paused) return;
  runner = createRunner({
    site: store.get().site,
    token,
    accepts,
    onEvent,
    agent: async (job) => {
      const agent = await chosenAgent();
      if (!agent.ok) throw new Error(agent.why);
      return runTool(agent.name, { path: agent.path }, job.prompt, { reach: agent.reach });
    },
    log: (line) => console.log(`[runner] ${line}`),
  });
  const mine = runner;
  await refreshUniverses();
  mine.start().catch(async (error) => {
    if (error.status === 401) await revoked();
  });
}

function stop() {
  runner?.stop();
  runner = null;
  live.current = null;
}

async function restart() {
  stop();
  await start();
  await push();
}

async function revoked() {
  stop();
  await store.update({ token: null });
  live.connection = 'revoked';
  notify('revoked', 'This Mac was disconnected from Contesora. Connect it again in Contesora Desk.');
  await push();
}

// ── Pairing ──

async function startPairing() {
  if (pairing) return { userCode: pairing.userCode };
  live.error = null;
  const started = await pair({ site: store.get().site, name: store.get().deviceName });
  pairing = started;
  live.connection = 'pairing';
  started.collected.then(async (paired) => {
    await store.saveToken(paired.token);
    await store.update({ email: paired.email });
    pairing = null;
    live.connection = 'connected';
    await restart();
    showSettings();
  }).catch(async (error) => {
    pairing = null;
    live.connection = store.readToken() ? 'connected' : 'none';
    live.error = error.message;
    await push();
  });
  await push();
  return { userCode: started.userCode };
}

// ── What the window sees (never the token) ──

async function view() {
  const s = store.get();
  const agents = await agentStates();
  return {
    site: s.site,
    email: s.email,
    deviceName: s.deviceName,
    connected: Boolean(s.token),
    connection: s.token ? live.connection : (live.connection === 'revoked' ? 'revoked' : pairing ? 'pairing' : 'none'),
    pairing: pairing ? { userCode: pairing.userCode } : null,
    paused: s.paused,
    offline: live.offline,
    current: live.current,
    attention: live.attention,
    checking: live.checking,
    error: live.error || (localError ? `Contesora could not start: ${localError}` : null),
    agent: s.agent,
    agents,
    drawing: { codex: await codexState().then(({ found, signIn }) => ({ found, signIn })), by: s.picturesBy ?? null },
    universes: Object.entries(s.universes).map(([id, u]) => ({ id, ...u })).sort((a, b) => a.title.localeCompare(b.title)),
    activity: s.activity.slice(0, 12),
    openAtLogin: app.getLoginItemSettings().openAtLogin,
    storage: (() => {
      const kept = s.storage ?? null;
      const folders = localStorage(app.getPath('userData'));
      return {
        chosen: Boolean(kept),
        database: kept?.database ?? 'local',
        postgres: kept?.postgres ?? null,
        pictures: kept?.pictures ?? 'folder',
        s3: kept?.s3 ?? null,
        folders,
        running: Boolean(local),
        ask: databaseAsk,
        away: s.away ? { takenAt: s.away.takenAt, universes: s.away.universes.length, held: s.away.held ?? [] } : null,
        awayBusy,
        awaySaid,
        keptExists: existsSync(awayPaths().keptWords) || existsSync(awayPaths().kept),
      };
    })(),
  };
}

async function push() {
  refreshTray();
  if (settingsView && !settingsView.webContents.isDestroyed()) settingsView.webContents.send('desk:state', await view());
}

function statusLine() {
  const s = store.get();
  if (awayBusy) return awayBusy === 'taking' ? 'Taking a copy of every universe…' : 'Bringing the copy back…';
  if (!s.storage && !local) return 'Choose where your universe lives';
  if (databaseAsk) return 'Your Postgres is waiting for your word';
  if (localError) return 'Contesora could not start: see Desk settings';
  if (s.away && !local && !copyThere()) return 'The copy is gone: see Desk settings';
  if (!local) return 'Starting Contesora…';
  if (s.away) {
    const n = (s.away.held ?? []).filter((u) => !(u.held === 'failed' && u.why === 'connection')).length;
    return n ? `On a copy: ${n === 1 ? 'a universe waits' : `${n} universes wait`} for your choice` : 'Working on a copy on this Mac';
  }
  if (pairing) return 'Waiting for you to approve the code';
  if (!s.token) return live.connection === 'revoked' ? 'Disconnected on the site' : 'Not connected';
  if (s.paused) return 'Paused: your agent is not answering';
  if (live.attention) return 'Needs your attention';
  if (live.current) return `Answering: ${live.current.label}`;
  if (live.offline) return 'Cannot reach Contesora; trying again';
  return `Ready, with ${TOOLS[s.agent]?.label ?? 'your agent'}`;
}

function refreshTray() {
  if (!tray) return;
  const s = store.get();
  tray.setToolTip(`Contesora Desk: ${statusLine()}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: statusLine(), enabled: false },
    { type: 'separator' },
    { label: 'Open Contesora', enabled: Boolean(local), click: () => showApp() },
    { label: 'Desk settings…', click: () => showSettings() },
    ...(s.agent || s.token ? [{ label: s.paused ? 'Resume answering' : 'Pause answering', click: () => setPaused(!s.paused) }] : []),
    { label: 'Open contesora.com', click: () => shell.openExternal(s.site) },
    { type: 'separator' },
    { label: 'Quit Contesora Desk', click: () => { quitting = true; stop(); app.quit(); } },
  ]));
}

/** Paused, the agent answers nothing: the server runs without it, and the runner stops. */
async function setPaused(paused) {
  await store.update({ paused });
  if (paused) stop(); else await start();
  await restartLocal();
  await push();
}

function notify(kind, body) {
  const now = Date.now();
  if (now - (lastNotice.get(kind) ?? 0) < 10 * 60_000) return;
  lastNotice.set(kind, now);
  if (Notification.isSupported()) new Notification({ title: 'Contesora Desk', body }).show();
}

// ── The Contesora server ──

const serverRoot = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'server')
  : path.join(here, '..', 'build', 'server'));

// ── Where the universe lives (plan step 2.2) ──
//
// store.storage: { database: 'local' | 'postgres', postgres: { host, database, user },
//                  pictures: 'folder' | 's3', s3: { endpoint, region, bucket, accessKeyId } }
// The Postgres connection string and the object store's secret key are kept
// encrypted with the Keychain (store.saveSecret), never in the settings file.

/** A Postgres connection string, described without its password. */
function describePostgres(url) {
  try {
    const u = new URL(url);
    if (!/^postgres(ql)?:$/.test(u.protocol)) return null;
    return { host: u.hostname + (u.port ? `:${u.port}` : ''), database: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres', user: decodeURIComponent(u.username) };
  } catch {
    return null;
  }
}

const s3Env = (s3, secret) => ({
  CONTESORA_R2_ENDPOINT: s3.endpoint,
  CONTESORA_R2_REGION: s3.region || 'auto',
  CONTESORA_R2_BUCKET: s3.bucket,
  CONTESORA_R2_ACCESS_KEY_ID: s3.accessKeyId,
  CONTESORA_R2_SECRET_ACCESS_KEY: secret ?? '',
});

/** What the server is started with, from the author's choice. */
function serverSettings() {
  const { storage } = store.get();
  const folders = localStorage(app.getPath('userData'));
  const smokeUrl = SMOKE ? process.env.CONTESORA_DESK_DATABASE_URL : null;
  const database = smokeUrl ? { databaseUrl: smokeUrl }
    : store.get().away ? { databaseDir: awayPaths().copy }
      : storage?.database === 'postgres' ? { databaseUrl: store.readSecret('postgres-url') }
        : { databaseDir: folders.database };
  const pictures = storage?.pictures === 's3'
    ? { picturesDir: null, extraEnv: s3Env(storage.s3, store.readSecret('s3-secret')) }
    : { picturesDir: folders.pictures, extraEnv: {} };
  return { ...database, ...pictures };
}

// ── Pictures: Codex draws with the author's ChatGPT, whatever agent answers ──
//
// "why can't i just use Codex as what serves pictures? why do i have to select it as the
// agent as well?" (2026-10-19). store.picturesBy: null or 'codex'.

let codexSeen = { at: 0, path: null, signIn: null };

/**
 * Codex on this Mac and how it is signed in, asked of Codex at most once a minute (or now, when `fresh`). What is
 * found goes to the server through the file it reads each time (writePicturesChoice), so the server knows of a
 * Codex installed, or signed in, after it started.
 */
async function codexState(fresh = false) {
  const found = await discover('codex', { paths: toolPaths() });
  if (!found) codexSeen = { at: Date.now(), path: null, signIn: null };
  else if (fresh || codexSeen.path !== found || Date.now() - codexSeen.at > 60_000) {
    codexSeen = { at: Date.now(), path: found, signIn: await codexSignIn({ path: found }) };
  }
  await writePicturesChoice();
  return found ? { found: true, path: found, signIn: codexSeen.signIn } : { found: false, path: null, signIn: null };
}

/**
 * The picture service chosen, in a file the server reads each time it draws (server/pictureServices.js), so
 * choosing one does not restart Contesora on this Mac (a restart cut off a picture being given depth).
 */
const picturesFile = () => path.join(app.getPath('userData'), 'desk-pictures.json');
let picturesWritten = null;
async function writePicturesChoice() {
  const chosen = store.get().picturesBy === 'codex' ? { kind: 'codex', label: 'ChatGPT, through Codex' } : {};
  const codex = codexSeen.path ? { path: codexSeen.path, signIn: codexSeen.signIn, checkedAt: codexSeen.at } : null;
  const text = JSON.stringify({ ...chosen, codex });
  if (text === picturesWritten) return;
  const { writeFile } = await import('node:fs/promises');
  await writeFile(picturesFile(), text, { mode: 0o600 });
  picturesWritten = text;
}

/** Where the server reads the picture service chosen, and the Codex it draws with (server/codexDraw.js). */
async function drawingEnv() {
  await codexState();
  return { CONTESORA_DESK_PICTURES_FILE: picturesFile() };
}

/** The agent the server runs (server/deskAgent.js), when one is chosen. */
async function agentEnv() {
  if (store.get().paused) return {};
  const agent = await chosenAgent();
  if (!agent.ok) return {};
  return { CONTESORA_DESK_AGENT: JSON.stringify({ name: agent.name, path: agent.path, reach: agent.reach, model: null }) };
}

const databaseCommand = (command, databaseUrl) => runServerCommand({
  root: serverRoot(), script: 'server/database.js', args: [command], env: { CONTESORA_DATABASE_URL: databaseUrl },
});

async function startLocal() {
  databaseAsk = null;
  // Smoke runs skip setup unless they are testing it.
  if (!store.get().storage && !(SMOKE && !process.env.CONTESORA_DESK_SMOKE_SETUP)) {
    localError = null;
    refreshTray();
    return null;
  }
  const settings = serverSettings();
  if (store.get().away && !copyThere()) {
    // Said once, in Desk settings, with the way on (never as an error and a notice both).
    localError = null;
    awaySaid = { tone: 'warn', state: 'nocopy', text: 'The copy is no longer on this Mac, so nothing on it can go home. Your Postgres has not been changed.' };
    refreshTray();
    return null;
  }
  // The author's own Postgres is looked at first, and changed only with their word.
  if (settings.databaseUrl) {
    const { result } = await databaseCommand('status', settings.databaseUrl);
    if (result.state === 'empty' || result.state === 'behind') {
      databaseAsk = { state: result.state, pending: result.pending?.length ?? 0 };
      localError = null;
      refreshTray();
      return null;
    }
    if (result.state !== 'current') {
      localError = result.state === 'ahead'
        ? 'Your Postgres was set up by a newer Contesora. Update Contesora Desk to open it.'
        : `Your Postgres cannot be reached: ${result.error ?? result.state}`;
      refreshTray();
      return null;
    }
  }
  try {
    const start = async (port) => startServer({
      root: serverRoot(),
      ...settings,
      port,
      extraEnv: { ...settings.extraEnv, ...(await agentEnv()), ...(await drawingEnv()) },
      logFile: path.join(app.getPath('logs'), 'server.log'),
      onMessage: serverAsks,
    });
    // The address it had last time, so what the app keeps for its address (the
    // new view's conversation, where the author left off, how the window was
    // laid out) is still there; another, only when something else has that port.
    const last = Number(store.get().port) || 0;
    const taken = (error) => error.code === 'EADDRINUSE';
    local = await start(last)
      .catch(async (error) => {
        if (!last || !taken(error)) throw error;
        // A server Desk has just stopped can hold the port for a moment.
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        return start(last);
      })
      .catch((error) => (last && taken(error) ? start(0) : Promise.reject(error)));
    const port = Number(new URL(local.origin).port);
    if (port !== last) await store.update({ port });
    localError = null;
    local.onExit(({ why }) => {
      local = null;
      localError = why || 'The Contesora server stopped.';
      notify('server', `Contesora stopped: ${localError}`);
      refreshTray();
    });
  } catch (error) {
    local = null;
    localError = error.message;
  }
  refreshTray();
  return local;
}

/** What the server asks Desk for over its channel: today, a PDF of a print view. */
function serverAsks(message, reply) {
  if (message?.type !== 'pdf:render') return;
  renderPdfInDesk(message.url, { timeoutMs: message.timeoutMs })
    .then((file) => reply({ type: 'pdf:done', id: message.id, file }))
    .catch((error) => reply({ type: 'pdf:done', id: message.id, error: error.message }));
}

/**
 * A print view as a PDF, from Desk's own Chromium: a hidden window in a
 * session of its own, holding this launch's token, that loads only this
 * server's pages; it waits for the sheets, the type and every picture, then
 * prints to the sheets' own page size with nothing in the margins. The file
 * is written where only the author can read it; the server reads and removes it.
 */
async function renderPdfInDesk(url, { timeoutMs = 120_000 } = {}) {
  if (!local || !ownPage(url)) throw new Error('Desk prints only its own server\'s pages.');
  const printer = new BrowserWindow({
    show: false,
    width: 1400,
    height: 1000,
    webPreferences: { partition: 'desk-print', contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  printer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  printer.webContents.on('will-navigate', (event, target) => { if (!ownPage(target)) event.preventDefault(); });
  try {
    await printer.webContents.session.cookies.set({
      url: local.origin, name: 'contesora_desk', value: local.token, httpOnly: true, sameSite: 'strict',
    });
    await printer.loadURL(url);
    const until = Date.now() + timeoutMs;
    for (;;) {
      const ready = await printer.webContents.executeJavaScript(`Boolean(document.querySelector('.editorial-print__sheets .editorial-print__sheet'))
        && document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete)`);
      if (ready) break;
      if (Date.now() > until) throw new Error('the print view did not finish setting its sheets');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const bytes = await printer.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'contesora-pdf-'));
    const file = path.join(dir, 'print.pdf');
    await writeFile(file, bytes, { mode: 0o600 });
    return file;
  } finally {
    printer.destroy();
  }
}

async function restartLocal() {
  // The server before is gone, its database closed, before another opens it.
  await local?.stop();
  local = null;
  appLoadedFor = null;
  const started = await startLocal();
  await push();
  // A window already open follows the server to its new database.
  if (started && mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !settingsShown) showApp();
  return started;
}

/** Tests a Postgres connection string, unsaved: where its schema stands. */
async function testDatabase(url) {
  if (!describePostgres(url)) return { ok: false, error: 'That is not a Postgres connection string (it starts postgres:// or postgresql://).' };
  const { result } = await databaseCommand('status', url);
  if (result.state === 'unreachable' || result.state === 'failed') return { ok: false, error: `Could not open it: ${result.error}` };
  if (result.state === 'ahead') return { ok: false, error: 'It was set up by a newer Contesora. Update Contesora Desk to use it.' };
  return { ok: true, state: result.state, pending: result.pending?.length ?? 0 };
}

/** Tests object storage settings, unsaved, by writing and reading back a small file. */
async function testPictures(s3, secret) {
  const { result } = await runServerCommand({ root: serverRoot(), script: 'server/pictures.js', args: ['check'], env: s3Env(s3, secret) });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/** Saves where the universe lives, after testing it, and starts the server on it. */
async function saveStorage(choice) {
  const { storage: before } = store.get();
  const next = { database: choice.database === 'postgres' ? 'postgres' : 'local', pictures: choice.pictures === 's3' ? 's3' : 'folder' };
  let url = null;
  if (next.database === 'postgres') {
    url = choice.url?.trim() || (before?.database === 'postgres' ? store.readSecret('postgres-url') : null);
    const tested = await testDatabase(url ?? '');
    if (!tested.ok) throw new Error(tested.error);
    next.postgres = describePostgres(url);
  }
  let secret = null;
  if (next.pictures === 's3') {
    const s3 = choice.s3 ?? {};
    for (const field of ['endpoint', 'bucket', 'accessKeyId']) {
      if (!String(s3[field] ?? '').trim()) throw new Error('Pictures in object storage need an endpoint, a bucket and an access key.');
    }
    next.s3 = { endpoint: s3.endpoint.trim().replace(/\/+$/, ''), region: String(s3.region ?? '').trim() || 'auto', bucket: s3.bucket.trim(), accessKeyId: s3.accessKeyId.trim() };
    secret = String(s3.secret ?? '').trim() || (before?.pictures === 's3' ? store.readSecret('s3-secret') : null);
    if (!secret) throw new Error('Pictures in object storage need the secret key too.');
    const tested = await testPictures(next.s3, secret);
    if (!tested.ok) throw new Error(tested.error);
  }
  await store.saveSecret('postgres-url', url);
  await store.saveSecret('s3-secret', secret);
  await store.update({ storage: next });
  await restartLocal();
  return { started: Boolean(local), ask: databaseAsk };
}

/** The author said yes: set up or update their Postgres, then start on it. */
async function updateDatabase() {
  const url = store.readSecret('postgres-url');
  if (!url) throw new Error('No Postgres is chosen.');
  const { result } = await databaseCommand('migrate', url);
  if (result.state !== 'current') throw new Error(result.error ?? `The update did not finish (${result.state}).`);
  await restartLocal();
  return { started: Boolean(local) };
}

// ── Away: every universe copied onto this Mac, to work on where the Postgres cannot be reached ──
//
// "I'm about to head to vacation, and may like to continue working on this. how can we setup a local storage option
// that can resync with my postgres when I'm back" (2026-10-20). server/awayCopy.js copies and brings back;
// store.away is { takenAt, universes: [{ id, title }], held: [...] } while Contesora runs on the copy. Pictures stay
// where they are.

const awayDir = () => path.join(app.getPath('userData'), 'away');
const awayPaths = () => ({
  copy: path.join(awayDir(), 'copy'),
  base: path.join(awayDir(), 'base.json'),
  // Every row a choice writes over, in either place, a line each, and the same in words; never removed by Desk.
  kept: path.join(awayDir(), 'written-over.jsonl'),
  keptWords: path.join(awayDir(), 'written-over.txt'),
});
// 'taking' | 'bringing' while that runs; what the last one said, for Desk settings.
let awayBusy = null;
let awaySaid = null;

const awayCommand = (args, url = store.readSecret('postgres-url')) => runServerCommand({
  root: serverRoot(),
  script: 'server/away.js',
  args,
  timeoutMs: 20 * 60_000,
  env: {
    CONTESORA_AWAY_HOME_URL: url ?? '',
    CONTESORA_AWAY_DIR: awayPaths().copy,
    CONTESORA_AWAY_BASE: awayPaths().base,
    CONTESORA_AWAY_KEPT: awayPaths().kept,
  },
});

/** What bringing back said when it did not finish, for the author: { tone, text, state }. */
function awayWords(result) {
  const said = (tone, text) => ({ tone, text, state: result.state });
  // Expected while away: news, not an error.
  if (result.state === 'unreachable') return said('quiet', 'Your Postgres cannot be reached from here, so nothing was changed, here or at home. Keep working on the copy, and bring it back when it can be.');
  if (result.state === 'signin') return said('warn', 'Your Postgres turned down the password Desk has, so nothing was changed. If it changed, enter the connection string again below.');
  if (result.state === 'missing') return said('warn', 'Your Postgres no longer has the database this copy came from, so nothing was changed. If it moved, enter its connection string below.');
  if (result.state === 'ssl') return said('warn', 'Your Postgres would not make a secure connection with Desk, so nothing was changed. Check how it takes connections, or enter the connection string again below.');
  if (result.state === 'nocopy') return said('warn', result.error);
  if (result.state === 'behind') return said('warn', result.error);
  if (['ahead', 'empty', 'occupied', 'unfaithful', 'format'].includes(result.state)) return said('bad', result.error);
  return said('bad', `It did not finish: ${result.error ?? 'Desk could not tell why'}.`);
}

/** What taking a copy said when it did not finish: no copy was taken, so nothing here may speak of one. */
function takeWords(result) {
  const said = (tone, text) => ({ tone, text, state: null });
  if (result.state === 'unreachable') return said('warn', 'Your Postgres cannot be reached from here, so no copy was taken. Take one before you go, while it can be reached.');
  if (result.state === 'signin') return said('warn', 'Your Postgres turned down the password Desk has, so no copy was taken. If it changed, enter it again under Change.');
  if (result.state === 'missing') return said('warn', 'Your Postgres no longer has its Contesora database, so no copy was taken. If it moved, choose it again under Change.');
  if (result.state === 'ssl') return said('warn', 'Your Postgres would not make a secure connection with Desk, so no copy was taken.');
  if (['ahead', 'behind', 'empty', 'occupied', 'unfaithful'].includes(result.state)) return said('bad', `${result.error} No copy was taken.`);
  return said('bad', `No copy was taken: ${result.error ?? 'Desk could not tell why'}.`);
}

/** Whether the copy Desk took is still in its folder. */
const copyThere = () => existsSync(path.join(awayPaths().copy, 'PG_VERSION'));

/** Stops Contesora on this Mac while `work` copies or brings back, then starts it again on whatever is chosen after. */
async function whileStopped(busy, work) {
  if (awayBusy) throw new Error('Desk is already doing that.');
  awayBusy = busy;
  awaySaid = null;
  const stopping = local?.stop();
  local = null;
  appLoadedFor = null;
  await push();
  try {
    // Nothing opens the copy while the server that had it open is still closing it.
    await stopping;
    return await work();
  } finally {
    awayBusy = null;
    await restartLocal();
  }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Copies every universe from the author's Postgres onto this Mac, and runs Contesora on the copy. */
async function takeAway() {
  const s = store.get();
  if (s.away) throw new Error('A copy is already on this Mac. Bring it back first.');
  if (s.storage?.database !== 'postgres' || !store.readSecret('postgres-url')) throw new Error('A copy is taken from your Postgres, and Contesora is not on one.');
  return whileStopped('taking', async () => {
    const { copy, base } = awayPaths();
    await mkdir(awayDir(), { recursive: true });
    // The copy before this one was brought back (store.away was clear); it is kept one more time, aside.
    await rm(path.join(awayDir(), 'previous-copy'), { recursive: true, force: true });
    if (existsSync(copy)) await rename(copy, path.join(awayDir(), 'previous-copy'));
    await rm(base, { force: true });
    const { result } = await awayCommand(['take']);
    if (!result.ok) {
      await rm(copy, { recursive: true, force: true });
      awaySaid = takeWords(result);
      return { ok: true };
    }
    await store.update({ away: { takenAt: result.takenAt, universes: result.universes.map(({ id, title }) => ({ id, title })), held: [] } });
    awaySaid = { tone: 'good', text: `Copied ${plural(result.universes.length, 'universe')}. Contesora is running on the copy.` };
    return { ok: true };
  });
}

/**
 * Brings the copy back. `mine` and `homes` are universes the author has settled: theirs or home's wherever both
 * changed the same thing; `wholeMine` and `wholeHome` settle one that could not be brought back at all, whole
 * (server/awayCopy.js). With nothing left waiting, Contesora is on the Postgres again.
 */
async function bringAway({ mine = [], homes = [], wholeMine = [], wholeHome = [] } = {}) {
  const s = store.get();
  if (!s.away) throw new Error('There is no copy to bring back.');
  // Said in the page, with what to do about it there (Change is not offered while a copy is away).
  if (!copyThere()) {
    awaySaid = { tone: 'warn', state: 'nocopy', text: 'The copy is no longer on this Mac, so nothing on it can go home. Your Postgres has not been changed.' };
    await push();
    return { ok: true };
  }
  if (!store.readSecret('postgres-url')) {
    awaySaid = { tone: 'warn', state: 'missing', text: 'Desk no longer has your Postgres connection string, so nothing was changed. Enter it again below.' };
    await push();
    return { ok: true };
  }
  const choices = mine.length + homes.length + wholeMine.length + wholeHome.length;
  return whileStopped('bringing', async () => {
    const { result } = await awayCommand([
      'bring',
      ...mine.flatMap((id) => ['--mine', id]), ...homes.flatMap((id) => ['--home', id]),
      ...wholeMine.flatMap((id) => ['--whole-mine', id]), ...wholeHome.flatMap((id) => ['--whole-home', id]),
    ]);
    if (!result.ok) {
      awaySaid = awayWords(result);
      // The author can act on these in the page (a field, or an update), so the page says them, not a notice.
      return ['quiet', 'warn'].includes(awaySaid.tone) ? { ok: true } : { ok: false, error: awaySaid.text };
    }
    const waiting = result.universes.filter((u) => u.state === 'held' || u.state === 'failed').map((u) => ({
      id: u.id, title: u.title, held: u.held ?? 'failed', why: u.why ?? null, print: u.print ?? null, stale: Boolean(u.stale),
      conflicts: u.conflicts ?? [], more: u.more ?? 0, waiting: u.waiting ?? 0, error: u.error ?? null,
      broke: u.broke ?? null, changedHere: u.changedHere ?? null, changedAtHome: u.changedAtHome ?? null,
    }));
    const brought = result.universes.filter((u) => u.state === 'brought').length;
    const how = choices ? 'with your choices' : 'with changes';
    const kept = result.kept ?? 0;
    if (waiting.length) {
      await store.update({ away: { ...s.away, held: waiting } });
      awaySaid = brought
        ? { tone: 'good', text: `Brought back ${plural(brought, 'universe')} ${how}.`, kept }
        : { tone: 'quiet', text: `Nothing new went home. ${plural(waiting.length, 'universe')} ${waiting.length === 1 ? 'has' : 'have'} not gone home yet.`, kept };
    } else {
      await store.update({ away: null });
      awaySaid = {
        tone: 'good',
        text: brought ? `Brought back ${plural(brought, 'universe')} ${how}. Contesora is on your Postgres again.` : 'Brought back; nothing had changed. Contesora is on your Postgres again.',
        kept,
      };
    }
    return { ok: true };
  });
}

/**
 * The connection string entered again while away (a password changed at home): kept only when it reaches the database
 * the copy came from, holding its universes; then the copy is brought back with it.
 */
async function newAwayConnection(entered, choices = {}) {
  if (!store.get().away) throw new Error('There is no copy to bring back.');
  const url = String(entered ?? '').trim();
  const described = describePostgres(url);
  if (!described) return { ok: false, error: 'That is not a Postgres connection string (it starts postgres:// or postgresql://).' };
  const { result } = await awayCommand(['check'], url);
  if (!result.ok) return { ok: false, error: awayWords(result).text };
  if (!result.found) return { ok: false, error: 'That Postgres does not hold the universes this copy came from, so Desk did not keep it.' };
  await store.saveSecret('postgres-url', url);
  await store.update({ storage: { ...store.get().storage, postgres: described } });
  return bringAway(choices);
}

/** With the copy gone from its folder, the only way on: back to the Postgres, which was never changed. */
async function leaveMissingCopy() {
  if (!store.get().away) return { ok: true };
  if (copyThere()) throw new Error('The copy is still on this Mac: bring it back instead.');
  await store.update({ away: null });
  awaySaid = { tone: 'good', text: 'Contesora is on your Postgres again. It was never changed.' };
  await restartLocal();
  return { ok: true };
}

/** The author said yes: update their Postgres, then bring the copy back, with whatever they chose. */
async function updateThenBring(choices = {}) {
  const url = store.readSecret('postgres-url');
  if (!url) throw new Error('No Postgres is chosen.');
  const { result } = await databaseCommand('migrate', url);
  if (result.state !== 'current') throw new Error(result.error ?? `The update did not finish (${result.state}).`);
  return bringAway(choices);
}

const ownPage = (url) => {
  try {
    return Boolean(local) && new URL(url).origin === local.origin;
  } catch {
    return false;
  }
};

// ── The one window ──

/**
 * One window, "Contesora". Its page is the app, from the local server, with no
 * way into Desk: the author's own writing is shown there, and none of it
 * reaches Desk's controls. Desk settings is its own page (ui/index.html, with
 * the preload bridge), shown over the app in the same window when asked for.
 */
function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Contesora',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // The app shows the local server's pages and nothing else; anything else a
  // page links to opens in the author's browser.
  const outside = (url) => { if (/^https?:\/\//.test(url) && !ownPage(url)) void shell.openExternal(url); };
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (ownPage(url)) return { action: 'allow' };
    outside(url);
    return { action: 'deny' };
  });
  mainWin.webContents.on('will-navigate', (event, url) => {
    // The app's "Desk settings" and "Choose an agent" links: Desk's settings, not a page.
    if (ownPage(url) && new URL(url).pathname === '/desk/open-settings') {
      event.preventDefault();
      showSettings();
      return;
    }
    if (ownPage(url)) return;
    event.preventDefault();
    outside(url);
  });
  mainWin.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWin.hide();
    app.dock?.hide();
  });

  settingsView = new WebContentsView({
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsView.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsView.webContents.on('did-finish-load', () => { void push(); });
  void settingsView.webContents.loadFile(path.join(here, 'ui', 'index.html'));
  mainWin.contentView.addChildView(settingsView);
  const fit = () => {
    const [width, height] = mainWin.getContentSize();
    settingsView.setBounds({ x: 0, y: 0, width, height });
  };
  mainWin.on('resize', fit);
  fit();
  settingsView.setVisible(false);
}

function showMainWindow(show) {
  if (!mainWin || mainWin.isDestroyed()) createMainWindow();
  if (show) {
    app.dock?.show();
    mainWin.show();
    mainWin.focus();
  }
}

/** Shows the app, logged in to this launch of the server; with no server running, Desk settings says why. */
function showApp({ show = true } = {}) {
  if (!local) {
    showSettings({ show });
    return null;
  }
  showMainWindow(show);
  // A new launch of the server has a new token: the window proves it again.
  if (appLoadedFor !== local.token) {
    appLoadedFor = local.token;
    void mainWin.webContents.loadURL(local.enterUrl);
  }
  settingsShown = false;
  settingsView.setVisible(false);
  mainWin.setTitle('Contesora');
  if (show) mainWin.webContents.focus();
  return mainWin;
}

/** Shows Desk settings over the app, in the same window. */
function showSettings({ show = true } = {}) {
  showMainWindow(show);
  settingsShown = true;
  settingsView.setVisible(true);
  mainWin.setTitle('Contesora: Desk settings');
  if (show) settingsView.webContents.focus();
  void push();
  void refreshUniverses();
}

function setAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Desk Settings…', accelerator: 'CommandOrControl+,', click: () => showSettings() },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: 'Quit Contesora Desk', accelerator: 'CommandOrControl+Q', click: () => { quitting = true; app.quit(); } },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Contesora', accelerator: 'CommandOrControl+1', click: () => showApp() },
        { label: 'Desk Settings', accelerator: 'CommandOrControl+2', click: () => showSettings() },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CommandOrControl+R', click: () => { if (!settingsShown && local) mainWin?.webContents.reload(); } },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]));
}

function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  handle('desk:view', () => view());
  handle('desk:pair', () => startPairing());
  handle('desk:open-approval', () => {
    if (!pairing) throw new Error('No code is waiting to be approved.');
    return shell.openExternal(pairing.verifyUrl);
  });
  handle('desk:open-site', (where) => {
    const site = store.get().site;
    return shell.openExternal(where === 'account' ? `${site}/account#your-agent` : site);
  });
  handle('desk:setup-agent', (name, reach) => setUpAgent(String(name), String(reach)));
  handle('desk:use', async (name) => {
    const mine = store.get().agents?.[name];
    if (!TOOLS[name] || !mine) throw new Error('Set that agent up first.');
    await store.update({ agent: name });
    live.attention = null;
    await agentChanged();
  });
  handle('desk:agent-off', async () => {
    await store.update({ agent: null });
    await agentChanged();
  });
  handle('desk:pictures-by', async (by) => {
    if (by !== null && by !== 'codex') throw new Error('Desk does not know that picture service.');
    if (by === 'codex') {
      const codex = await codexState(true);
      if (!codex.found) throw new Error('Codex is not on this Mac. Install it and sign in with ChatGPT.');
      if (codex.signIn === 'signed-out' || codex.signIn === 'api-key') throw new Error('Codex is not signed in with ChatGPT. Run "codex login" in a terminal and sign in with ChatGPT.');
    }
    await store.update({ picturesBy: by });
    await writePicturesChoice();
    await push();
  });
  handle('desk:check-codex', async () => {
    await codexState(true);
    await push();
  });
  handle('desk:universe', async (id, answer) => {
    const universes = store.get().universes;
    if (!universes[id]) throw new Error('No such universe.');
    await store.update({ universes: { ...universes, [id]: { ...universes[id], answer: Boolean(answer) } } });
    await push();
  });
  handle('desk:pause', (paused) => setPaused(Boolean(paused)));
  handle('desk:login', async (open) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(open) });
    await push();
  });
  handle('desk:rename', async (name) => {
    const clean = String(name ?? '').trim().slice(0, 80);
    if (!clean) throw new Error('Give this Mac a name.');
    await store.update({ deviceName: clean });
    await push();
  });
  handle('desk:disconnect', async () => {
    const leaving = runner;
    if (leaving) await leaving.bye().catch(() => {});
    stop();
    await store.update({ token: null, email: null, universes: {} });
    live.connection = 'none';
    await push();
  });
  handle('desk:dismiss', async () => { live.attention = null; live.error = null; await push(); });
  handle('desk:test-database', (url) => testDatabase(String(url ?? '')));
  handle('desk:test-pictures', (s3) => testPictures(s3 ?? {}, String(s3?.secret ?? '') || (store.get().storage?.pictures === 's3' ? store.readSecret('s3-secret') : '')));
  handle('desk:save-storage', (choice) => saveStorage(choice ?? {}));
  handle('desk:update-database', () => updateDatabase());
  handle('desk:take-away', () => takeAway());
  handle('desk:bring-back', (choices) => {
    const ids = (key) => (Array.isArray(choices?.[key]) ? choices[key].map(String) : []);
    return bringAway({ mine: ids('mine'), homes: ids('homes'), wholeMine: ids('wholeMine'), wholeHome: ids('wholeHome') });
  });
  handle('desk:update-then-bring', (choices) => {
    const ids = (key) => (Array.isArray(choices?.[key]) ? choices[key].map(String) : []);
    return updateThenBring({ mine: ids('mine'), homes: ids('homes'), wholeMine: ids('wholeMine'), wholeHome: ids('wholeHome') });
  });
  handle('desk:away-connection', (url, choices) => {
    const ids = (key) => (Array.isArray(choices?.[key]) ? choices[key].map(String) : []);
    return newAwayConnection(url, { mine: ids('mine'), homes: ids('homes'), wholeMine: ids('wholeMine'), wholeHome: ids('wholeHome') });
  });
  handle('desk:away-leave-missing', () => leaveMissingCopy());
  handle('desk:show-kept', () => {
    const { kept, keptWords } = awayPaths();
    if (existsSync(keptWords)) shell.showItemInFolder(keptWords);
    else if (existsSync(kept)) shell.showItemInFolder(kept);
  });
  // A question before something is replaced, in the system's own dialog: the button says what it does, and Return
  // (or Escape) is Cancel.
  handle('desk:confirm', async (asked) => {
    const yes = String(asked?.yes ?? 'OK');
    const { response } = await dialog.showMessageBox(mainWin, {
      type: 'question', buttons: [yes, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: String(asked?.message ?? ''), detail: String(asked?.detail ?? ''),
    });
    return response === 0;
  });
  handle('desk:open-app', () => { showApp(); });
}

app.whenReady().then(async () => {
  app.dock?.hide();
  // Nothing the app shows needs the camera, microphone, location or the like.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  await store.load();
  if (!store.get().deviceName) {
    await store.update({ deviceName: `Contesora Desk on ${os.hostname().replace(/\.local$/, '')}` });
  }
  registerIpc();
  createMainWindow();
  if (SMOKE) return smoke();
  setAppMenu();
  const icon = nativeImage.createFromPath(path.join(here, '..', 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  refreshTray();
  // Something to look at at once: Desk settings, saying Contesora is starting, until it has started. Starting reads
  // the saved connection from the Keychain, and after an update macOS asks first; with nothing on screen, Desk
  // looked as if it had not opened while that question waited (2026-10-20).
  showSettings();
  // Painted before anything that can wait on macOS: the page loaded, and a moment to draw it.
  const contents = settingsView.webContents;
  await Promise.race([
    new Promise((resolve) => (contents.isLoading() ? contents.once('did-finish-load', resolve) : resolve())),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await startLocal();
  await start();
  refreshTray();
  // First run, a database waiting for the author's word, or one that would not
  // start: Desk settings says what is needed. Otherwise, the app.
  if (local) showApp();
  else showSettings();
});

/**
 * With CONTESORA_DESK_SMOKE_TOKEN as well: the whole path, against the site
 * in CONTESORA_DESK_SITE. Seeds the token, sets up the agent (checked at
 * CONTESORA_DESK_SMOKE_REACH, answer only by default), answers until CONTESORA_DESK_SMOKE_ANSWERS jobs are done,
 * prints what happened and quits. desk/test/e2e.mjs drives it.
 */
async function smokeEndToEnd() {
  await store.saveToken(process.env.CONTESORA_DESK_SMOKE_TOKEN);
  const name = Object.keys(TOOLS).find((n) => n === (process.env.CONTESORA_DESK_SMOKE_AGENT || 'claude'));
  try {
    await setUpAgent(name, process.env.CONTESORA_DESK_SMOKE_REACH || 'answer');
  } catch (error) {
    console.log(JSON.stringify({ failures: [`setting up ${name} failed: ${error.message}`] }));
    return app.exit(1);
  }
  const want = Number(process.env.CONTESORA_DESK_SMOKE_ANSWERS || 1);
  const until = Date.now() + 60_000;
  while (store.get().activity.filter((a) => a.type === 'answered').length < want && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const s = store.get();
  const answered = s.activity.filter((a) => a.type === 'answered').length;
  console.log(JSON.stringify({
    email: s.email, universes: s.universes, activity: s.activity, agents: Object.keys(s.agents ?? {}),
    failures: answered < want ? [`answered ${answered} of ${want}`] : [],
  }, null, 2));
  quitting = true;
  stop();
  app.exit(answered < want ? 1 : 0);
}

/**
 * CONTESORA_DESK_SMOKE_SETUP: setup, as the settings window drives it (plan
 * step 2.2). `local` and `postgres` start from nothing and save that choice
 * (with CONTESORA_DESK_SMOKE_SETUP_URL for the Postgres, and the
 * CONTESORA_DESK_SMOKE_S3_* settings for pictures in object storage); `keep`
 * starts on whatever an earlier run chose in the same CONTESORA_DESK_SMOKE_HOME;
 * `away` starts on the Postgres, takes a copy, makes a character on it, and
 * brings it back. Makes or finds CONTESORA_DESK_SMOKE_TITLE, prints what
 * happened, quits.
 */
async function smokeSetup(mode) {
  const report = { mode };
  const failures = [];
  const api = (p, init = {}) => fetch(`${local.origin}${p}`, { ...init, headers: { authorization: `Bearer ${local.token}`, 'content-type': 'application/json' } });
  try {
    const first = await startLocal();
    report.before = { started: Boolean(first), status: statusLine(), ask: databaseAsk };
    if (mode !== 'keep') {
      if (first) failures.push('the server started before anything was chosen');
      const s3 = process.env.CONTESORA_DESK_SMOKE_S3_ENDPOINT ? {
        endpoint: process.env.CONTESORA_DESK_SMOKE_S3_ENDPOINT, region: process.env.CONTESORA_DESK_SMOKE_S3_REGION,
        bucket: process.env.CONTESORA_DESK_SMOKE_S3_BUCKET, accessKeyId: process.env.CONTESORA_DESK_SMOKE_S3_KEY,
        secret: process.env.CONTESORA_DESK_SMOKE_S3_SECRET,
      } : null;
      if (mode === 'postgres' || mode === 'away') report.tested = await testDatabase(process.env.CONTESORA_DESK_SMOKE_SETUP_URL ?? '');
      report.saved = await saveStorage({
        database: mode === 'away' ? 'postgres' : mode, url: process.env.CONTESORA_DESK_SMOKE_SETUP_URL, pictures: s3 ? 's3' : 'folder', s3,
      });
      if (report.saved.ask) report.updated = await updateDatabase();
    }
    if (!local) {
      failures.push(`the server is not running: ${localError ?? JSON.stringify(databaseAsk)}`);
    } else {
      const title = process.env.CONTESORA_DESK_SMOKE_TITLE;
      let stories = await (await api('/api/stories')).json();
      if (mode !== 'keep' && !stories.some((u) => u.title === title)) {
        const made = await api('/api/stories', { method: 'POST', body: JSON.stringify({ title, type: 'universe' }) });
        report.made = made.status;
        stories = await (await api('/api/stories')).json();
      }
      report.found = stories.some((u) => u.title === title);
      if (mode === 'away') {
        report.taken = await takeAway();
        const onCopy = (await (await api('/api/stories')).json()).find((u) => u.title === title);
        if (onCopy) await api('/api/characters', { method: 'POST', body: JSON.stringify({ projectId: onCopy.id, name: 'Made on vacation' }) });
        report.whileAway = { database: serverSettings().databaseUrl ? 'postgres' : 'folder', found: Boolean(onCopy), status: statusLine(), storage: (await view()).storage };
        report.brought = await bringAway();
        report.broughtSaid = awaySaid;
      }
      // CONTESORA_DESK_SMOKE_AGENT_SETUP=name:reach sets up an agent (found through
      // CONTESORA_DESK_TOOL_PATHS in smoke runs) and has it answer a request and a question.
      if (process.env.CONTESORA_DESK_SMOKE_AGENT_SETUP) {
        const [name, reach] = process.env.CONTESORA_DESK_SMOKE_AGENT_SETUP.split(':');
        report.statusBefore = await (await api('/api/desk/status')).json();
        await setUpAgent(name, reach);
        const universe = stories.find((u) => u.title === title)?.id ?? (await (await api('/api/stories')).json()).find((u) => u.title === title)?.id;
        const character = (await (await api('/api/characters', { method: 'POST', body: JSON.stringify({ projectId: universe, name: 'Wren Saltmarsh' }) })).json()).id;
        const filed = await (await api('/api/generated-drafts', { method: 'POST', body: JSON.stringify({ projectId: universe, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation'] } }) })).json();
        let read = null;
        for (let i = 0; i < 80 && !read?.payload?.proposed; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          read = await (await api(`/api/generated-drafts/${filed.id}`)).json();
        }
        report.answered = read?.payload?.proposed ?? null;
        report.asked = await (await api('/api/collaborate/ask', { method: 'POST', body: JSON.stringify({ kind: 'character', id: character, question: 'What drives her?' }) })).json();
        report.statusAfter = await (await api('/api/desk/status')).json();
        report.agents = (await view()).agents.map((a) => `${a.name}:${a.state}${a.answering ? ':answering' : ''}`);
      }
      report.storage = (await view()).storage;
      report.env = { database: serverSettings().databaseUrl ? 'postgres' : 'folder', pictures: serverSettings().picturesDir ? 'folder' : 's3' };
    }
  } catch (error) {
    failures.push(error.message);
  }
  console.log(JSON.stringify({ ...report, failures }, null, 2));
  quitting = true;
  local?.stop();
  app.exit(failures.length ? 1 : 0);
}

async function smoke() {
  if (process.env.CONTESORA_DESK_SMOKE_TOKEN) return smokeEndToEnd();
  if (process.env.CONTESORA_DESK_SMOKE_SETUP) return smokeSetup(process.env.CONTESORA_DESK_SMOKE_SETUP);
  const failures = [];
  const finish = (report) => {
    console.log(JSON.stringify({ ...report, failures }, null, 2));
    quitting = true;
    local?.stop();
    app.exit(failures.length ? 1 : 0);
  };

  // The settings window, as before.
  await new Promise((resolve) => settingsView.webContents.once('did-finish-load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 500));
  const page = await settingsView.webContents.executeJavaScript(`({
    bridge: typeof window.desk?.view === 'function',
    node: typeof require !== 'undefined' || typeof process !== 'undefined',
    agents: [...document.querySelectorAll('#agent-list .row-name')].map((n) => n.textContent),
    drawing: [...document.querySelectorAll('#drawing-list .row-name')].map((n) => n.textContent),
  })`);
  if (!page.bridge) failures.push('the preload bridge is missing');
  if (!app.listenerCount('activate')) failures.push('opening Desk again while it runs would do nothing (no activate handler)');
  if (!page.drawing.length) failures.push('Pictures made by is missing from the settings');
  if (page.node) failures.push('the page can reach Node');

  // The server, on a database inside Desk (a throwaway folder in smoke runs).
  if (!(await startLocal())) {
    failures.push(`the server did not start: ${localError}`);
    return finish({ page });
  }
  const api = (p, init = {}) => fetch(`${local.origin}${p}`, init);
  const withToken = { authorization: `Bearer ${local.token}`, 'content-type': 'application/json' };
  const refused = (await api('/api/stories')).status;
  if (refused !== 401) failures.push(`a request without the token got ${refused}`);
  const title = `Smoke Universe ${process.pid}`;
  const made = await api('/api/stories', { method: 'POST', headers: withToken, body: JSON.stringify({ title, type: 'universe' }) });
  if (made.status !== 201) failures.push(`making a universe got ${made.status}`);

  // The app window, shown from the server, listing it.
  const view = showApp({ show: false });
  await new Promise((resolve) => view.webContents.once('did-finish-load', resolve));
  let shows = false;
  for (let i = 0; i < 40 && !shows; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    shows = await view.webContents.executeJavaScript(`document.body.innerText.includes(${JSON.stringify(title)})`);
  }
  if (!shows) failures.push('the app window does not show the universe');
  const appPage = await view.webContents.executeJavaScript(`({
    url: location.pathname,
    node: typeof require !== 'undefined' || typeof process !== 'undefined',
    signIn: /Sign in to Contesora|Before you start/.test(document.body.innerText),
  })`);
  if (process.env.CONTESORA_DESK_SMOKE_SHOT) {
    // A picture of the window as it rendered, for a person to look at (it is never shown on screen).
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.CONTESORA_DESK_SMOKE_SHOT, (await view.webContents.capturePage()).toPNG());
  }
  if (appPage.node) failures.push('the app window can reach Node');

  // One window: the app's "Desk settings" link brings settings over the app,
  // in the same window, without the app leaving its page; Back returns to it.
  const windows = BrowserWindow.getAllWindows().length;
  if (windows !== 1) failures.push(`Desk has ${windows} windows, not one`);
  const before = view.webContents.getURL();
  await view.webContents.executeJavaScript(`document.querySelector('a[href="/desk/open-settings"]')?.click(); true`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (process.env.CONTESORA_DESK_SMOKE_SHOT) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.CONTESORA_DESK_SMOKE_SHOT.replace(/\.png$/, '-settings.png'), (await settingsView.webContents.capturePage()).toPNG());
    // And further down, where Pictures made by is.
    await settingsView.webContents.executeJavaScript(`document.getElementById('drawing')?.scrollIntoView({ block: 'center' }); true`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await writeFile(process.env.CONTESORA_DESK_SMOKE_SHOT.replace(/\.png$/, '-pictures.png'), (await settingsView.webContents.capturePage()).toPNG());
  }
  const oneWindow = {
    windows,
    sidebarLink: await view.webContents.executeJavaScript(`Boolean(document.querySelector('a[href="/desk/open-settings"]'))`),
    settingsShown,
    appStayed: view.webContents.getURL() === before,
    backShown: await settingsView.webContents.executeJavaScript(`!document.getElementById('back-to-app').hidden`),
  };
  await settingsView.webContents.executeJavaScript(`document.getElementById('back-to-app').click(); true`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  oneWindow.backToApp = !settingsShown;
  if (!oneWindow.sidebarLink) failures.push('the app has no Desk settings link');
  if (!oneWindow.settingsShown || !oneWindow.appStayed) failures.push('the Desk settings link did not bring settings over the app');
  if (!oneWindow.backShown || !oneWindow.backToApp) failures.push('Back to Contesora did not return to the app');
  if (appPage.signIn) failures.push('the app shows the public site\'s sign-in or notice');

  // A page from anywhere else, in the same browser (so holding Desk's cookie), cannot read from the server.
  const stranger = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  await stranger.loadURL('data:text/html,<p>elsewhere</p>');
  const stolen = await stranger.webContents.executeJavaScript(`
    fetch(${JSON.stringify(`${local.origin}/api/stories`)}, { credentials: 'include' })
      .then((r) => r.text().then((t) => 'read ' + r.status + ' ' + t.slice(0, 40)))
      .catch(() => 'blocked')`);
  stranger.destroy();
  if (stolen !== 'blocked') failures.push(`a page from elsewhere could read: ${stolen}`);

  // Printing: a story with prose, as a PDF from Desk's own Chromium (plan step 2.4).
  const universeId = (await (await api('/api/stories', { headers: withToken })).json()).find((u) => u.title === title)?.id;
  const story = await (await api('/api/derivatives', { method: 'POST', headers: withToken, body: JSON.stringify({ projectId: universeId, type: 'story', title: 'The Survey' }) })).json();
  const chapter = await (await api(`/api/derivatives/surface/${story.id}/parts`, { method: 'POST', headers: withToken, body: JSON.stringify({ title: 'Low Tide' }) })).json();
  await api(`/api/derivatives/surface/${chapter.id}`, { method: 'PATCH', headers: withToken, body: JSON.stringify({ content: 'Wren counted her steps across the flats until the tide came back.\n\nThe lighthouse at Gull\'s Reach turned all night.' }) });
  const offered = await (await api('/api/derivatives/pdf', { headers: withToken })).json();
  const started = Date.now();
  const pdf = await api(`/api/derivatives/surface/${chapter.id}/pdf?scope=story`, { headers: withToken });
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const printing = {
    offered: offered.available,
    status: pdf.status,
    type: pdf.headers.get('content-type'),
    isPdf: bytes.subarray(0, 5).toString() === '%PDF-',
    pages: (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length,
    kb: Math.round(bytes.length / 1024),
    ms: Date.now() - started,
  };
  if (process.env.CONTESORA_DESK_SMOKE_SHOT && printing.isPdf) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.CONTESORA_DESK_SMOKE_SHOT.replace(/\.png$/, '-print.pdf'), bytes);
  }
  if (!printing.offered) failures.push('the app is told PDFs are not available');
  if (printing.status !== 200 || !printing.isPdf || printing.pages < 1) failures.push(`the story did not print to a PDF (${printing.status} ${printing.type})`);

  finish({ page, server: { refused, made: made.status, shows, appPage, stranger: stolen }, oneWindow, printing });
}

app.on('before-quit', () => { quitting = true; stop(); local?.stop(); });
app.on('window-all-closed', () => { /* stays in the menu bar */ });
