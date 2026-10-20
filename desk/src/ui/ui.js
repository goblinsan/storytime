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

/** Focus back on the control with this key, or else on another in its row (its key up to the last colon). */
function refocus(key) {
  if (!key) return;
  const row = key.slice(0, key.lastIndexOf(':') + 1);
  (document.querySelector(`[data-focus-key="${CSS.escape(key)}"]:not(:disabled)`)
    ?? document.querySelector(`[data-focus-key^="${CSS.escape(row)}"]:not(:disabled)`))?.focus();
}

async function act(work) {
  if (busy) return;
  // The control pressed is disabled while the work runs, which takes focus from it; it gets it back after.
  const focusKey = document.activeElement?.dataset?.focusKey ?? null;
  busy = true;
  render();
  try {
    const result = await work();
    if (result && result.ok === false) showNotice(result.error);
  } finally {
    busy = false;
    render();
    refocus(focusKey);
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
  const st = s.storage;
  if (st.awayBusy) return ['busy', st.awayBusy === 'taking' ? 'Taking a copy of every universe…' : 'Bringing the copy back…'];
  if (!st.chosen && !st.running) return ['idle', 'Choose where your universe lives, below.'];
  if (st.ask) return ['busy', 'Your Postgres is waiting for your word, below.'];
  if (s.error && !st.running) return ['bad', s.error];
  if (!st.running) return ['busy', 'Starting Contesora…'];
  if (s.current) return ['busy', `Answering ${s.current.label}${s.current.universe ? ` in ${s.current.universe}` : ''}.`];
  if (st.away) {
    const n = st.away.held.length;
    return ['good', `Contesora is running on a copy on this Mac.${n ? ` ${n === 1 ? 'A universe waits' : `${n} universes wait`} for you, below.` : ''}`];
  }
  return ['good', st.database === 'postgres' ? 'Contesora is running on your Postgres.' : 'Contesora is running on this Mac.'];
}

// ── Where the universe lives ──

let editing = false;
let formFilled = false;
const choice = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;
const s3Fields = () => ({
  endpoint: $('s3-endpoint').value, region: $('s3-region').value, bucket: $('s3-bucket').value,
  accessKeyId: $('s3-key').value, secret: $('s3-secret').value,
});
const said = (id, answer, ok) => {
  const node = $(id);
  node.textContent = answer;
  node.dataset.tone = ok === undefined ? '' : ok ? 'good' : 'bad';
};

/** Fills the form from what is saved, once each time it is opened; after that it keeps what the author types. */
function fillForm(st) {
  if (formFilled) return;
  formFilled = true;
  document.querySelector(`input[name="database"][value="${st.database}"]`).checked = true;
  document.querySelector(`input[name="pictures"][value="${st.pictures}"]`).checked = true;
  $('postgres-url').value = '';
  $('postgres-url').placeholder = st.postgres
    ? `Kept: ${st.postgres.user}@${st.postgres.host}/${st.postgres.database} (leave empty to keep it)`
    : 'postgresql://user:password@host:5432/database';
  $('s3-endpoint').value = st.s3?.endpoint ?? '';
  $('s3-region').value = st.s3?.region && st.s3.region !== 'auto' ? st.s3.region : '';
  $('s3-bucket').value = st.s3?.bucket ?? '';
  $('s3-key').value = st.s3?.accessKeyId ?? '';
  $('s3-secret').value = '';
  $('s3-secret').placeholder = st.s3 ? 'Kept (leave empty to keep it)' : '';
  for (const id of ['postgres-result', 's3-result', 'save-result']) said(id, '');
}

function renderStorage(s) {
  const st = s.storage;
  const showForm = !st.chosen || editing;
  // Choosing something else while Desk is asking puts the form in front of the question.
  $('storage-form').hidden = !showForm;
  $('storage-summary').hidden = showForm || Boolean(st.ask);
  $('cancel-storage').hidden = !st.chosen;
  $('storage-title').replaceChildren(...(st.chosen ? [] : [el('span', { class: 'step' }, '1')]), 'Where your universe lives');
  if (showForm) fillForm(st); else formFilled = false;
  $('postgres-detail').hidden = choice('database') !== 'postgres';
  $('s3-detail').hidden = choice('pictures') !== 's3';
  $('pictures-folder').textContent = st.folders.pictures;
  const postgres = st.postgres ? `${st.postgres.user}@${st.postgres.host}/${st.postgres.database}` : 'your Postgres';
  $('summary-database').textContent = st.away ? `A copy on this Mac, of your Postgres: ${postgres}`
    : st.database === 'postgres' && st.postgres ? `In your Postgres: ${postgres}`
      : `On this Mac, in ${st.folders.database}`;
  // Where it lives is not changed while a copy is away from it.
  $('change-storage').hidden = Boolean(st.away || st.awayBusy);
  renderAway(st);
  $('summary-pictures').textContent = st.pictures === 's3' && st.s3
    ? `In object storage: ${st.s3.bucket} at ${st.s3.endpoint}`
    : `On this Mac, in ${st.folders.pictures}`;
  $('open-app').disabled = !st.running;
  $('database-ask').hidden = !st.ask || editing;
  $('ask-database').textContent = $('summary-database').textContent;
  if (st.ask) {
    $('ask-text').textContent = st.ask.state === 'empty'
      ? 'This Postgres has no Contesora database yet. Set one up in it?'
      : `This Postgres is behind this version of Contesora by ${st.ask.pending} update${st.ask.pending === 1 ? '' : 's'}. Update it?`;
    $('ask-yes').textContent = st.ask.state === 'empty' ? 'Set it up' : 'Update it';
  }
  for (const id of ['save-storage', 'test-postgres', 'test-s3', 'ask-yes']) $(id).disabled = busy;
}

// ── Away: a copy of every universe, to work on where the Postgres cannot be reached ──

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a universe waiting for the author is waiting about. */
function heldNote(u) {
  if (u.held === 'deleted here') return 'You deleted it here. It is still at home.';
  if (u.held === 'deleted at home') return 'It was deleted at home, and you changed it here.';
  if (u.held === 'failed') return `It could not be written home: ${u.error}`;
  const things = u.conflicts.map((c) => `${c.name ?? `A ${c.kind}`} (${c.kind}): ${c.how === 'changed in both places' && c.fields.length ? `${c.fields.join(', ')} changed in both places` : c.how}.`);
  return [
    ...things,
    u.more ? `And ${count(u.more, 'more thing')}.` : '',
    u.waiting ? `${count(u.waiting, 'other change')} here ${u.waiting === 1 ? 'waits' : 'wait'} with it.` : '',
  ].filter(Boolean).join(' ');
}

/**
 * The two ways to settle a universe waiting for the author, as [label, question, choices]: where both places changed
 * the same thing, theirs or the one at home (everything else still merges); one deleted in one place, deleted in the
 * other or put back; one that could not be brought back at all, whole.
 */
function heldChoices(u) {
  const t = u.title;
  if (u.held === 'deleted here') {
    return [
      ['Delete it at home too', `Delete ${t} at home too? Desk keeps what it deletes in a file.`, { mine: [u.id] }],
      ['Keep it', `Keep ${t}? It comes back into your copy as it is at home.`, { homes: [u.id] }],
    ];
  }
  if (u.held === 'deleted at home') {
    return [
      ['Put it back at home', `Put ${t} back at home, as it is in your copy?`, { mine: [u.id] }],
      ['Delete it here too', `Delete ${t} from your copy too? Desk keeps what it deletes in a file.`, { homes: [u.id] }],
    ];
  }
  if (u.held === 'failed') {
    return [
      ['Use mine', `Make ${t} at home the same as your copy? What changed there while you were away is replaced. Desk keeps what it replaces in a file.`, { wholeMine: [u.id] }],
      ['Use the one at home', `Make your copy of ${t} the same as the one at home? What you changed in it here is replaced. Desk keeps what it replaces in a file.`, { wholeHome: [u.id] }],
    ];
  }
  return [
    ['Use mine', `Where both places changed the same thing in ${t}, use what you did here? Everything else you changed still goes home, and what changed only at home stays. Desk keeps what it replaces in a file.`, { mine: [u.id] }],
    ['Use the one at home', `Where both places changed the same thing in ${t}, keep what is at home? Everything else you changed still goes home. Desk keeps what it replaces in a file.`, { homes: [u.id] }],
  ];
}

function heldRow(u, off) {
  const [[mineLabel, mineAsk, mineChoice], [homeLabel, homeAsk, homeChoice]] = heldChoices(u);
  const choose = (choices, question) => () => { if (window.confirm(question)) act(() => window.desk.bringBack(choices)); };
  return el('li', { class: 'row' },
    el('span', { class: 'row-name serif' }, u.title),
    el('span', { class: 'row-actions' },
      el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: `held:${u.id}:mine` }, onclick: choose(mineChoice, mineAsk) }, mineLabel),
      el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: `held:${u.id}:home` }, onclick: choose(homeChoice, homeAsk) }, homeLabel)),
    el('p', { class: 'row-note' }, heldNote(u)));
}

function renderAway(st) {
  const box = $('away');
  box.hidden = !(st.away || (st.database === 'postgres' && st.chosen && (st.running || st.awayBusy)));
  if (box.hidden) return;
  const off = busy || Boolean(st.awayBusy);
  const said = st.awaySaid ? el('span', { class: 'check-result', role: 'status', dataset: { tone: st.awaySaid.tone } }, st.awaySaid.text) : null;
  if (!st.away) {
    box.replaceChildren(
      el('h3', { class: 'away-title' }, 'Going away?'),
      el('p', { class: 'hint' }, 'Take a copy of every universe to work on here, where your Postgres cannot be reached. When you are back, bring it back: what you changed goes home, and what changed at home meanwhile is kept.'),
      el('p', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: 'away:take' }, onclick: () => act(() => window.desk.takeAway()) },
          st.awayBusy === 'taking' ? 'Taking a copy…' : 'Take a copy with me'),
        said));
    return;
  }
  const held = st.away.held;
  box.replaceChildren(
    el('h3', { class: 'away-title' }, 'Working on a copy'),
    el('p', { class: 'hint' }, `A copy of ${count(st.away.universes, 'universe')}, taken ${day(st.away.takenAt)}. What you change stays on this Mac until you bring it back. When your Postgres can be reached, bring it back: your changes go home, and anything changed both here and at home waits for you to choose.`),
    el('p', { class: 'actions' },
      // A Postgres behind this version is updated first, with the author's word; bringing back alone would stop again.
      st.awaySaid?.state === 'behind'
        ? el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: 'away:bring' }, onclick: () => act(() => window.desk.updateThenBring()) },
          st.awayBusy === 'bringing' ? 'Bringing it back…' : 'Update it, and bring it back')
        : el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: 'away:bring' }, onclick: () => act(() => window.desk.bringBack({})) },
          st.awayBusy === 'bringing' ? 'Bringing it back…' : held.length ? 'Bring it back again' : 'Bring it back'),
      said),
    ...(held.length ? [
      el('ul', { class: 'rows held' }, ...held.map((u) => heldRow(u, off))),
      el('p', { class: 'hint' }, 'Whatever a choice replaces, Desk keeps in a file. ',
        st.keptExists ? el('button', { type: 'button', class: 'link', dataset: { focusKey: 'away:kept' }, onclick: () => act(() => window.desk.showKept()) }, 'Show the file') : null),
    ] : []));
}

// ── Your agent: which one, and how much it may do ──

let settingUp = null;
let picked = {};
let agentSaid = {};

function agentChip(a) {
  const level = a.levels.find((l) => l.level === a.reach)?.label;
  if (a.state === 'ready') return a.answering ? ['good', `Answering · ${level}`] : ['muted', `Set up · ${level}`];
  if (a.state === 'not-set-up') return ['muted', 'Not set up'];
  if (a.state === 'needs-full') return ['warn', 'Needs full tools'];
  return ['muted', 'Not installed'];
}

function reachPanel(a, s) {
  const checking = s.checking === a.name;
  const choice = picked[a.name] ?? null;
  return el('div', { class: 'detail reach' },
    el('p', { class: 'field-label' }, `How much may ${a.label} do?`),
    ...a.levels.map((l) => el('label', { class: `option${l.offered ? '' : ' option-off'}` },
      el('input', {
        type: 'radio', name: `reach-${a.name}`, value: l.level, checked: choice === l.level, disabled: !l.offered || checking,
        onchange: () => { picked[a.name] = l.level; render(); },
      }),
      el('span', {},
        el('span', { class: 'option-name' }, l.label),
        el('span', { class: 'option-note' }, l.offered ? l.note : `${l.note} You add this one yourself; this version of Desk does not have it yet.`)))),
    el('p', { class: 'actions' },
      el('button', {
        type: 'button', class: 'primary', disabled: !choice || busy || Boolean(s.checking),
        onclick: () => act(async () => {
          agentSaid[a.name] = null;
          const answer = await window.desk.setupAgent(a.name, choice);
          if (!answer.ok) { agentSaid[a.name] = answer.error; return; }
          settingUp = null;
        }),
      }, checking ? 'Checking it answers…' : 'Check and use'),
      el('button', { type: 'button', class: 'link', disabled: checking, onclick: () => { settingUp = null; render(); } }, 'Cancel'),
      agentSaid[a.name] ? el('span', { class: 'check-result', dataset: { tone: 'bad' } }, agentSaid[a.name]) : null));
}

function agentRow(a, s) {
  const [tone, word] = agentChip(a);
  const open = () => { settingUp = a.name; picked[a.name] = a.reach ?? null; agentSaid[a.name] = null; render(); };
  const actions = [];
  const key = (what) => ({ focusKey: `agent:${a.name}:${what}` });
  if (a.state === 'not-set-up') actions.push(el('button', { type: 'button', class: 'secondary', disabled: busy, dataset: key('setup'), onclick: open }, 'Set up'));
  if (a.state === 'ready' && !a.answering) actions.push(el('button', { type: 'button', class: 'secondary', disabled: busy, dataset: key('use'), onclick: () => act(() => window.desk.use(a.name)) }, 'Use this'));
  if (a.state === 'ready') actions.push(el('button', { type: 'button', class: 'link', disabled: busy, dataset: key('change'), onclick: open }, 'Change'));
  if (a.answering) actions.push(el('button', { type: 'button', class: 'link', disabled: busy, dataset: key('stop'), onclick: () => act(() => window.desk.agentOff()) }, 'Stop'));
  const note = a.state === 'missing' ? 'Install it and sign in to it once, and it appears here.'
    : a.state === 'needs-full' ? a.why
      : null;
  return el('li', { class: 'row' },
    el('span', { class: 'row-name' }, a.label, el('span', { class: 'chip', dataset: { tone } }, word)),
    el('span', { class: 'row-actions' }, ...actions),
    note ? el('p', { class: 'row-note' }, note) : null,
    settingUp === a.name ? reachPanel(a, s) : null);
}

// ── Pictures made by: ChatGPT, through Codex, whatever agent answers ──

let drawingChecked = 0;

function drawingRow(d) {
  const codex = d.codex;
  const using = d.by === 'codex';
  const signedOut = codex.signIn === 'signed-out' || codex.signIn === 'api-key';
  const [tone, word] = !codex.found ? ['muted', using ? 'In use, not installed' : 'Not installed']
    : codex.signIn === 'signed-out' ? ['warn', using ? 'In use, not signed in' : 'Not signed in']
      : codex.signIn === 'api-key' ? ['warn', 'Signed in with an API key']
        : using ? ['good', 'In use'] : ['muted', 'Ready'];
  const actions = [];
  if (codex.found && !signedOut && !using) actions.push(el('button', { type: 'button', class: 'secondary', disabled: busy, dataset: { focusKey: 'drawing:use' }, onclick: () => act(() => window.desk.picturesBy('codex')) }, 'Use this'));
  if (using) actions.push(el('button', { type: 'button', class: 'link', disabled: busy, dataset: { focusKey: 'drawing:stop' }, onclick: () => act(() => window.desk.picturesBy(null)) }, 'Stop using it'));
  if (signedOut || !codex.found) {
    actions.push(el('button', {
      type: 'button', class: 'secondary', disabled: busy, dataset: { focusKey: 'drawing:check' },
      onclick: () => act(async () => { await window.desk.checkCodex(); drawingChecked = Date.now(); }),
    }, 'Check again'));
  }
  // What Check again found goes in the note, so the button does not move.
  const justChecked = drawingChecked && Date.now() - drawingChecked < 8_000 && (signedOut || !codex.found) ? 'Checked just now. ' : '';
  const note = !codex.found ? [`${justChecked}Install Codex and sign in with ChatGPT to draw with it, then press Check again.`]
    : signedOut ? [`${justChecked}Codex needs to be signed in with ChatGPT: in Terminal, run `, el('code', {}, 'codex login'), ', then press Check again.']
      : ['Draws with your ChatGPT plan, whatever agent answers; Codex uses its image tool and nothing else. It also gives pictures depth in Inspiration, even when it is not chosen here.'];
  return el('li', { class: 'row' },
    el('span', { class: 'row-name' }, 'ChatGPT, through Codex', el('span', { class: 'chip', dataset: { tone } }, word)),
    el('span', { class: 'row-actions' }, ...actions),
    el('p', { class: 'row-note' }, ...note));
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
  // A row's buttons are made again on every render: the one that had focus gets it back, by its key (pressing one
  // used to drop focus to the top of the window).
  const focusKey = document.activeElement?.dataset?.focusKey ?? null;
  const [tone, text] = status(s);
  $('status-dot').dataset.tone = tone;
  $('status-text').textContent = text;

  const notice = localNotice || s.attention || s.error;
  $('notice').hidden = !notice;
  $('notice-text').textContent = notice ?? '';

  renderStorage(s);
  $('back-to-app').hidden = !s.storage.running;

  const ready = s.agents.some((a) => a.state === 'ready');
  // Pairing with contesora.com is for universes kept in Contesora cloud, which
  // come after the first version (docs/desk-first-version-plan.md).
  $('connect').hidden = true;
  $('connect-idle').hidden = Boolean(s.pairing);
  $('connect-pairing').hidden = !s.pairing;
  $('pair').disabled = busy;
  if (s.pairing) $('code').textContent = s.pairing.userCode;

  $('agents').hidden = false;
  // Numbered only while setting up, where the order is real: connect, then approve.
  $('agents-title').replaceChildren(...(ready || s.storage.chosen ? [] : [el('span', { class: 'step' }, '2')]), 'Your agent');
  $('agent-list').replaceChildren(...s.agents.map((a) => agentRow(a, s)));

  $('drawing').hidden = !s.drawing;
  if (s.drawing) $('drawing-list').replaceChildren(drawingRow(s.drawing));

  $('universes').hidden = !s.connected;
  $('universe-list').replaceChildren(...(s.universes.length
    ? s.universes.map(universeRow)
    : [el('li', {}, el('p', { class: 'empty' }, 'No universes yet. Make one on Contesora and it appears here.'))]));

  $('recent').hidden = !s.connected || !s.activity.length;
  $('activity-list').replaceChildren(...s.activity.map(activityRow));

  refocus(focusKey);

  $('settings').hidden = !s.connected;
  $('paused').checked = s.paused;
  $('login').checked = s.openAtLogin;
  $('email').textContent = s.email ?? '';
  $('device').textContent = s.deviceName;
}

for (const input of document.querySelectorAll('input[name="database"], input[name="pictures"]')) {
  input.addEventListener('change', () => render());
}
$('test-postgres').addEventListener('click', () => act(async () => {
  said('postgres-result', 'Testing…');
  const answer = await window.desk.testDatabase($('postgres-url').value);
  const v = answer.ok ? answer.value : { ok: false, error: answer.error };
  said('postgres-result', v.ok
    ? ({ current: 'It works, and holds a Contesora database.', empty: 'It works. It has no Contesora database yet; Desk will ask before setting one up.', behind: `It works. Its Contesora database is ${v.pending} update${v.pending === 1 ? '' : 's'} behind; Desk will ask before updating it.` }[v.state] ?? 'It works.')
    : v.error, v.ok);
}));
$('test-s3').addEventListener('click', () => act(async () => {
  said('s3-result', 'Testing…');
  const answer = await window.desk.testPictures(s3Fields());
  const v = answer.ok ? answer.value : { ok: false, error: answer.error };
  said('s3-result', v.ok ? 'It works: Desk wrote a file there and read it back.' : v.error, v.ok);
}));
$('storage-form').addEventListener('submit', (event) => {
  event.preventDefault();
  act(async () => {
    said('save-result', 'Checking and starting…');
    const answer = await window.desk.saveStorage({
      database: choice('database'), url: $('postgres-url').value, pictures: choice('pictures'), s3: s3Fields(),
    });
    if (!answer.ok) { said('save-result', answer.error, false); return; }
    said('save-result', '');
    editing = false;
  });
});
$('cancel-storage').addEventListener('click', () => { editing = false; render(); });
$('ask-other').addEventListener('click', () => { editing = true; render(); });
$('change-storage').addEventListener('click', () => { editing = true; render(); });
$('open-app').addEventListener('click', () => act(() => window.desk.openApp()));
$('back-to-app').addEventListener('click', () => act(() => window.desk.openApp()));
$('ask-yes').addEventListener('click', () => act(async () => {
  said('ask-result', 'Working…');
  const answer = await window.desk.updateDatabase();
  said('ask-result', answer.ok ? '' : answer.error, answer.ok ? undefined : false);
}));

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
