/**
 * The window's only way to the main process: named requests, answered with
 * { ok, value } or { ok: false, error }. Nothing else of Electron or Node is
 * reachable from the page.
 */
const { contextBridge, ipcRenderer } = require('electron');

const ask = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('desk', {
  view: () => ask('desk:view'),
  pair: () => ask('desk:pair'),
  openApproval: () => ask('desk:open-approval'),
  openSite: (where) => ask('desk:open-site', where),
  setupAgent: (name, reach) => ask('desk:setup-agent', name, reach),
  agentOff: () => ask('desk:agent-off'),
  use: (name) => ask('desk:use', name),
  picturesBy: (by) => ask('desk:pictures-by', by),
  checkCodex: () => ask('desk:check-codex'),
  universe: (id, answer) => ask('desk:universe', id, answer),
  pause: (paused) => ask('desk:pause', paused),
  login: (open) => ask('desk:login', open),
  rename: (name) => ask('desk:rename', name),
  disconnect: () => ask('desk:disconnect'),
  dismiss: () => ask('desk:dismiss'),
  testDatabase: (url) => ask('desk:test-database', url),
  testPictures: (s3) => ask('desk:test-pictures', s3),
  saveStorage: (choice) => ask('desk:save-storage', choice),
  updateDatabase: () => ask('desk:update-database'),
  takeAway: () => ask('desk:take-away'),
  bringBack: (choices) => ask('desk:bring-back', choices),
  updateThenBring: (choices) => ask('desk:update-then-bring', choices),
  showKept: () => ask('desk:show-kept'),
  awayConnection: (url, choices) => ask('desk:away-connection', url, choices),
  leaveMissingCopy: () => ask('desk:away-leave-missing'),
  confirm: (asked) => ask('desk:confirm', asked),
  openApp: () => ask('desk:open-app'),
  onState: (fn) => {
    const listener = (_event, state) => fn(state);
    ipcRenderer.on('desk:state', listener);
    return () => ipcRenderer.removeListener('desk:state', listener);
  },
});
