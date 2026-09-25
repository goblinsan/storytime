/* The Desk window: renders what the main process says, and asks it for
   changes through window.desk (src/preload.cjs). Text only ever goes in as
   text, never as markup. */
const $ = (id) => document.getElementById(id);

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
};

let state = null;
let busy = false;

async function act(work) {
  if (busy) return;
  busy = true;
  render();
  try {
    const result = await work();
    if (result && result.ok === false) showNotice(result.error);
  } finally {
    busy = false;
    render();
  }
}

let localNotice = null;
function showNotice(text) {
  localNotice = text;
  render();
}

const when = (iso) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

function status(s) {
  if (s.pairing) return ['busy', 'Waiting for you to approve the code on Contesora.'];
  if (!s.connected) return s.connection === 'revoked'
    ? ['bad', 'This Mac was disconnected on the site. Connect it again.']
    : ['idle', 'Not connected yet.'];
  const agent = s.agents.find((a) => a.name === s.agent);
  if (!agent || agent.state !== 'ready') return ['bad', agent?.state === 'changed'
    ? `${agent.label} changed since you approved it. Approve it again below.`
    : 'Choose and approve an agent below, and Desk starts answering.'];
  if (s.paused) return ['idle', 'Paused. Requests wait until you resume.'];
  if (s.checking) return ['busy', 'Checking the agent cannot reach your files…'];
  if (s.current) return ['busy', `Answering ${s.current.label}${s.current.universe ? ` in ${s.current.universe}` : ''}.`];
  if (s.offline) return ['bad', 'Cannot reach Contesora. Trying again.'];
  return ['good', `Ready. ${agent.label} answers your requests.`];
}

const AGENT_CHIP = {
  ready: ['good', 'Approved'],
  unapproved: ['muted', 'Not approved'],
  changed: ['warn', 'Changed'],
  missing: ['muted', 'Not installed'],
  unavailable: ['muted', 'Not available'],
};

function agentRow(a, s) {
  const [tone, word] = AGENT_CHIP[a.state];
  const checking = s.checking === a.name;
  let action = null;
  if (a.state === 'unapproved' || a.state === 'changed') {
    action = el('button', {
      type: 'button', class: a.state === 'changed' ? 'primary' : 'secondary', disabled: busy || Boolean(s.checking),
      onclick: () => act(() => window.desk.approve(a.name)),
    }, checking ? 'Checking…' : a.state === 'changed' ? 'Approve again' : 'Check and approve');
  } else if (a.state === 'ready' && s.agent !== a.name) {
    action = el('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => act(() => window.desk.use(a.name)) }, 'Use this');
  } else if (a.state === 'ready') {
    action = el('span', { class: 'row-meta' }, 'Answering');
  }
  const note = a.state === 'unavailable' ? a.reason
    : a.state === 'missing' ? 'Install it, sign in to it once, and it appears here.'
      : a.state === 'changed' ? 'It was updated or replaced since you approved it, so Desk checks it again before using it.'
        : checking ? 'Asking it to read a test file it should not be able to reach. This takes a few seconds.'
          : null;
  return el('li', { class: 'row' },
    el('span', { class: 'row-name' }, a.label, el('span', { class: 'chip', dataset: { tone } }, word)),
    action ?? el('span'),
    note && el('p', { class: 'row-note' }, note));
}

function universeRow(u) {
  const id = `u-${u.id}`;
  return el('li', { class: 'row' },
    el('label', { for: id },
      el('span', { class: 'row-name serif' }, u.title),
      el('span', { class: 'row-meta' }, u.role === 'owner' ? '  Yours' : '  Shared with you')),
    el('input', {
      id, type: 'checkbox', class: 'switch', checked: u.answer, role: 'switch', 'aria-checked': String(u.answer),
      onchange: (event) => act(() => window.desk.universe(u.id, event.target.checked)),
    }));
}

const OUTCOME = { answered: 'Answered', failed: 'Failed', declined: 'Turned down' };

function activityRow(a) {
  return el('li', { class: 'row' },
    el('span', { class: 'outcome', dataset: { type: a.type } }, OUTCOME[a.type] ?? a.type),
    el('span', {}, el('span', { class: 'row-name' }, a.label), a.universe ? el('span', { class: 'row-meta' }, ` · ${a.universe}`) : null),
    el('span', { class: 'row-meta' }, when(a.at)),
    a.reason && a.type !== 'answered' ? el('p', { class: 'row-note' }, a.reason) : null);
}

function render() {
  const s = state;
  if (!s) return;
  const [tone, text] = status(s);
  $('status-dot').dataset.tone = tone;
  $('status-text').textContent = text;

  const notice = localNotice || s.attention || s.error;
  $('notice').hidden = !notice;
  $('notice-text').textContent = notice ?? '';

  const ready = s.agents.some((a) => a.state === 'ready');
  $('connect').hidden = s.connected;
  $('connect-idle').hidden = Boolean(s.pairing);
  $('connect-pairing').hidden = !s.pairing;
  $('pair').disabled = busy;
  if (s.pairing) $('code').textContent = s.pairing.userCode;

  $('agents').hidden = false;
  // Numbered only while setting up, where the order is real: connect, then approve.
  $('agents-title').replaceChildren(...(ready || s.connected ? [] : [el('span', { class: 'step' }, '2')]), 'Your agent');
  $('agent-list').replaceChildren(...s.agents.map((a) => agentRow(a, s)));

  $('universes').hidden = !s.connected;
  $('universe-list').replaceChildren(...(s.universes.length
    ? s.universes.map(universeRow)
    : [el('li', {}, el('p', { class: 'empty' }, 'No universes yet. Make one on Contesora and it appears here.'))]));

  $('recent').hidden = !s.connected || !s.activity.length;
  $('activity-list').replaceChildren(...s.activity.map(activityRow));

  $('settings').hidden = !s.connected;
  $('paused').checked = s.paused;
  $('login').checked = s.openAtLogin;
  $('email').textContent = s.email ?? '';
  $('device').textContent = s.deviceName;
}

$('pair').addEventListener('click', () => act(() => window.desk.pair()));
$('open-approval').addEventListener('click', () => act(() => window.desk.openApproval()));
$('open-account').addEventListener('click', () => act(() => window.desk.openSite('account')));
$('paused').addEventListener('change', (event) => act(() => window.desk.pause(event.target.checked)));
$('login').addEventListener('change', (event) => act(() => window.desk.login(event.target.checked)));
$('notice-dismiss').addEventListener('click', () => { localNotice = null; act(() => window.desk.dismiss()); });
$('disconnect').addEventListener('click', () => {
  if (window.confirm('Disconnect this Mac? It stops answering, and the site forgets it.')) act(() => window.desk.disconnect());
});

window.desk.onState((next) => { state = next; render(); });
window.desk.view().then((answer) => { if (answer.ok) { state = answer.value; render(); } });
