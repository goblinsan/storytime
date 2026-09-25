import {
  BrowserWindow, Menu, Notification, Tray, app, ipcMain, nativeImage, shell,
} from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import { createRunner, pair } from './shared/core.js';
import {
  TOOLS, UNAVAILABLE, canary, discover, fingerprint, runTool,
} from './shared/boundary.js';

/**
 * Contesora Desk: a menu-bar app that answers the author's requests on
 * Contesora with their own agent (docs/agent-runner.md, phase 3).
 *
 * The main process holds everything that matters -- the token, the runner,
 * the approved tool -- and the window only asks for things through the
 * preload bridge. Every agent run goes through the executable boundary.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

let tray = null;
let win = null;
let runner = null;
let pairing = null;
let quitting = false;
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
  app.setPath('userData', path.join(os.tmpdir(), `contesora-desk-smoke-${process.pid}`));
  // Chromium keeps its own key in the same Keychain item; a smoke run must not touch the real Keychain at all.
  app.commandLine.appendSwitch('use-mock-keychain');
}

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWindow());

// ── The agent the author approved ──

async function agentStates() {
  const { approved } = store.get();
  const list = [];
  for (const [name, tool] of Object.entries(TOOLS)) {
    const found = await discover(name, { paths: toolPaths() });
    const mine = approved[name] ?? null;
    let state = 'missing';
    if (found && !mine) state = 'unapproved';
    else if (found && mine) {
      const now = await fingerprint(found).catch(() => null);
      state = mine.path !== found || now !== mine.sha256 ? 'changed' : 'ready';
    }
    list.push({ name, label: tool.label, state, found, approvedAt: mine?.approvedAt ?? null, install: tool.install });
  }
  for (const [name, other] of Object.entries(UNAVAILABLE)) {
    list.push({ name, label: other.label, state: 'unavailable', reason: other.reason });
  }
  return list;
}

async function chosenAgent() {
  const { agent, approved } = store.get();
  const tool = TOOLS[agent];
  const mine = approved[agent];
  if (!tool || !mine) return { ok: false, why: 'No agent is approved in Contesora Desk yet.' };
  const found = await discover(agent, { paths: toolPaths() });
  const now = found ? await fingerprint(found).catch(() => null) : null;
  if (!found) return { ok: false, why: `${tool.label} is not installed on this Mac any more.` };
  if (found !== mine.path || now !== mine.sha256) {
    return { ok: false, why: `${tool.label} changed since it was approved (an update?). Approve it again in Contesora Desk.` };
  }
  return { ok: true, name: agent, label: tool.label, approved: mine };
}

async function approve(name) {
  const tool = TOOLS[name];
  const found = await discover(name, { paths: toolPaths() });
  if (!tool || !found) throw new Error(`${tool?.label ?? name} is not installed on this Mac.`);
  const approved = { path: found, sha256: await fingerprint(found) };
  live.checking = name;
  live.error = null;
  await push();
  try {
    const verdict = await canary(name, approved);
    if (!verdict.passed) {
      live.attention = `${tool.label} read a file it should not have been able to. Contesora Desk will not use it.`;
      return { approved: false };
    }
    await store.update({
      agent: name,
      approved: { ...store.get().approved, [name]: { ...approved, approvedAt: new Date().toISOString() } },
    });
    live.attention = null;
    await restart();
    return { approved: true };
  } finally {
    live.checking = null;
    await push();
  }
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
      return runTool(agent.name, agent.approved, job.prompt);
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
    showWindow();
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
    error: live.error,
    agent: s.agent,
    agents,
    universes: Object.entries(s.universes).map(([id, u]) => ({ id, ...u })).sort((a, b) => a.title.localeCompare(b.title)),
    activity: s.activity.slice(0, 12),
    openAtLogin: app.getLoginItemSettings().openAtLogin,
  };
}

async function push() {
  refreshTray();
  if (win && !win.isDestroyed()) win.webContents.send('desk:state', await view());
}

function statusLine() {
  const s = store.get();
  if (pairing) return 'Waiting for you to approve the code';
  if (!s.token) return live.connection === 'revoked' ? 'Disconnected on the site' : 'Not connected';
  if (s.paused) return 'Paused';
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
    { label: 'Open Contesora Desk…', click: () => showWindow() },
    ...(s.token ? [{ label: s.paused ? 'Resume answering' : 'Pause answering', click: () => setPaused(!s.paused) }] : []),
    { label: 'Open Contesora', click: () => shell.openExternal(s.site) },
    { type: 'separator' },
    { label: 'Quit Contesora Desk', click: () => { quitting = true; stop(); app.quit(); } },
  ]));
}

async function setPaused(paused) {
  await store.update({ paused });
  if (paused) stop(); else await start();
  await push();
}

function notify(kind, body) {
  const now = Date.now();
  if (now - (lastNotice.get(kind) ?? 0) < 10 * 60_000) return;
  lastNotice.set(kind, now);
  if (Notification.isSupported()) new Notification({ title: 'Contesora Desk', body }).show();
}

// ── The window ──

function createWindow() {
  win = new BrowserWindow({
    width: 460,
    height: 680,
    minWidth: 400,
    minHeight: 520,
    show: false,
    title: 'Contesora Desk',
    fullscreenable: false,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  win.webContents.on('did-finish-load', () => { void push(); });
  void win.loadFile(path.join(here, 'ui', 'index.html'));
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  win.show();
  win.focus();
  void refreshUniverses();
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
  handle('desk:approve', (name) => {
    if (!TOOLS[name]) throw new Error('Contesora Desk cannot use that agent.');
    return approve(name);
  });
  handle('desk:use', async (name) => {
    const mine = store.get().approved[name];
    if (!TOOLS[name] || !mine) throw new Error('Approve that agent first.');
    await store.update({ agent: name });
    live.attention = null;
    await restart();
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
}

app.whenReady().then(async () => {
  app.dock?.hide();
  await store.load();
  if (!store.get().deviceName) {
    await store.update({ deviceName: `Contesora Desk on ${os.hostname().replace(/\.local$/, '')}` });
  }
  registerIpc();
  createWindow();
  if (SMOKE) return smoke();
  const icon = nativeImage.createFromPath(path.join(here, '..', 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  await start();
  refreshTray();
  if (!store.get().token) showWindow();
});

/**
 * With CONTESORA_DESK_SMOKE_TOKEN as well: the whole path, against the site
 * in CONTESORA_DESK_SITE. Seeds the token, approves the first agent found (the
 * canary included), answers until CONTESORA_DESK_SMOKE_ANSWERS jobs are done,
 * prints what happened and quits. desk/test/e2e.mjs drives it.
 */
async function smokeEndToEnd() {
  await store.saveToken(process.env.CONTESORA_DESK_SMOKE_TOKEN);
  const name = Object.keys(TOOLS).find((n) => n === (process.env.CONTESORA_DESK_SMOKE_AGENT || 'claude'));
  const verdict = await approve(name);
  if (!verdict.approved) {
    console.log(JSON.stringify({ failures: [`approving ${name} failed: ${live.attention}`] }));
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
    email: s.email, universes: s.universes, activity: s.activity, approved: Object.keys(s.approved),
    failures: answered < want ? [`answered ${answered} of ${want}`] : [],
  }, null, 2));
  quitting = true;
  stop();
  app.exit(answered < want ? 1 : 0);
}

async function smoke() {
  if (process.env.CONTESORA_DESK_SMOKE_TOKEN) return smokeEndToEnd();
  const failures = [];
  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 800));
  const page = await win.webContents.executeJavaScript(`({
    bridge: typeof window.desk?.view === 'function',
    node: typeof require !== 'undefined' || typeof process !== 'undefined',
    status: document.getElementById('status-text').textContent,
    connectShown: !document.getElementById('connect').hidden,
    agents: [...document.querySelectorAll('#agent-list .row-name')].map((n) => n.textContent),
  })`);
  if (!page.bridge) failures.push('the preload bridge is missing');
  if (page.node) failures.push('the page can reach Node');
  if (!page.connectShown) failures.push('the connect step is not shown on first run');
  const agents = await agentStates();
  console.log(JSON.stringify({ page, agents: agents.map((a) => `${a.label}: ${a.state}`), failures }, null, 2));
  quitting = true;
  app.exit(failures.length ? 1 : 0);
}

app.on('before-quit', () => { quitting = true; stop(); });
app.on('window-all-closed', () => { /* stays in the menu bar */ });
