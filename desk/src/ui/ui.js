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
  // A universe's row is gone once it is brought back: focus goes to bringing back the rest.
  (document.querySelector(`[data-focus-key="${CSS.escape(key)}"]:not(:disabled)`)
    ?? document.querySelector(`[data-focus-key^="${CSS.escape(row)}"]:not(:disabled)`)
    ?? (key.startsWith('held:') || key.startsWith('away:')
      ? document.querySelector('[data-focus-key="away:bring"]:not(:disabled)') ?? document.querySelector('[data-focus-key^="away:"]:not(:disabled)')
      : null))?.focus();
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
  if (st.away && st.awaySaid?.state === 'nocopy') return ['warn', 'The copy Desk took is no longer on this Mac. Your Postgres has not been changed.'];
  if (!st.chosen && !st.running) return ['idle', 'Choose where your universe lives, below.'];
  if (st.ask) return ['busy', 'Your Postgres is waiting for your word, below.'];
  if (s.error && !st.running) return ['bad', s.error];
  if (!st.running) return ['busy', 'Starting Contesora…'];
  if (s.current) return ['busy', `Answering ${s.current.label}${s.current.universe ? ` in ${s.current.universe}` : ''}.`];
  if (st.away) {
    const n = st.away.held.filter(needsChoice).length;
    const retry = st.away.held.length - n;
    if (n) return ['warn', `Contesora is running on a copy on this Mac. ${n === 1 ? 'A universe waits' : `${n} universes wait`} for your choice, below.`];
    if (retry) return ['warn', `Contesora is running on a copy on this Mac. ${retry === 1 ? 'A universe has' : `${retry} universes have`} not gone home yet, below.`];
    return ['good', 'Contesora is running on a copy on this Mac.'];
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
  $('summary-database').textContent = st.away && st.awaySaid?.state === 'nocopy' ? `In your Postgres: ${postgres} (the copy taken from it is gone)`
    : st.away ? `A copy on this Mac, of your Postgres: ${postgres}`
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
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const quoted = (value) => (value === null ? 'empty' : `“${value}”`);
const nameIn = (c) => c.name ?? `a ${c.kind}`;
/** Waiting for the author's word, as opposed to waiting only to be tried again. */
const needsChoice = (u) => !(u.held === 'failed' && u.why === 'connection');

// What the author has chosen for each universe waiting, by id, with the clashes it was chosen on: { side, print }.
let awayChoices = {};
let connectionSaid = null;
const chosenFor = (u) => (awayChoices[u.id] && awayChoices[u.id].print === u.print ? awayChoices[u.id].side : null);

/** A thing changed in both places: its name, then what each place has, a line each, the values in body type. */
function clashLines(c) {
  const head = `${capital(nameIn(c))} (${c.kind})`;
  if (c.how !== 'changed in both places' || !c.fields.length) return [el('p', {}, `${head}: ${c.how}.`)];
  return c.fields.flatMap((f) => [
    el('p', { class: 'clash-name' }, `${head}, ${f.field}`),
    el('p', { class: 'clash-value' }, 'Here: ', el('span', {}, quoted(f.here))),
    el('p', { class: 'clash-value' }, 'At home: ', el('span', {}, quoted(f.home))),
  ]);
}

/** What waits, in words, as groups of lines: each clash, or why the universe could not go home. */
function heldThings(u) {
  const stale = u.stale ? [[el('p', { class: 'away-said' }, el('span', { class: 'dot', dataset: { tone: 'warn' } }), el('span', {}, 'It changed since you chose. Look again.'))]] : [];
  if (u.held === 'deleted here') return [...stale, [el('p', {}, 'You deleted it here. It is still at home.')]];
  if (u.held === 'deleted at home') return [...stale, [el('p', {}, 'It was deleted at home, and you changed it here.')]];
  if (u.held === 'failed') {
    if (u.why === 'connection') return [[el('p', {}, 'Desk lost the connection to your Postgres partway, so nothing in it went home. It goes home the next time you bring it back.')]];
    const amounts = u.changedHere !== null && u.changedAtHome !== null
      ? ` Making home match your copy replaces ${count(u.changedAtHome, 'thing')} changed there; making your copy match home replaces ${count(u.changedHere, 'thing')} you changed here.`
      : '';
    return [[el('p', {}, `It could not go home as it is. ${u.broke ?? `Postgres said: ${u.error}`}${amounts}`)]];
  }
  return [...stale, ...u.conflicts.map(clashLines)];
}

/** The two ways to settle a universe waiting, as [label, the bring-back choice], or none when trying again is the way. */
function heldChoices(u) {
  if (!needsChoice(u)) return null;
  const named = u.print ? `${u.id}@${u.print}` : u.id;
  if (u.held === 'deleted here') return [['Delete it at home too', { mine: [named] }], ['Restore it here', { homes: [named] }]];
  if (u.held === 'deleted at home') return [['Put it back at home', { mine: [named] }], ['Delete it here too', { homes: [named] }]];
  if (u.held === 'failed') return [['Make home match my copy', { wholeMine: [u.id] }], ['Make my copy match home', { wholeHome: [u.id] }]];
  return [['Use the one here', { mine: [named] }], ['Use the one at home', { homes: [named] }]];
}

/** What a choice will do, a line each (deletions first, three at most), for the question asked before it is done. */
function consequences(u, side) {
  const t = u.title;
  if (u.held === 'deleted here') return [side === 'here' ? `${t} is deleted at home, with everything in it.` : `${t} comes back into your copy as it is at home.`];
  if (u.held === 'deleted at home') return [side === 'here' ? `${t} goes back home as it is in your copy.` : `${t} is deleted from your copy.`];
  if (u.held === 'failed') {
    return [side === 'here'
      ? `At home it becomes exactly your copy, replacing ${count(u.changedAtHome ?? 0, 'thing')} changed there.`
      : `Your copy becomes exactly the one at home, replacing ${count(u.changedHere ?? 0, 'thing')} you changed here.`];
  }
  const deletions = [];
  const changes = [];
  for (const c of u.conflicts) {
    const who = capital(nameIn(c));
    if (c.how === 'deleted here, changed at home') (side === 'here' ? deletions : changes).push(side === 'here' ? `${who} is deleted at home.` : `${who} comes back into your copy.`);
    else if (c.how === 'changed here, deleted at home') (side === 'here' ? changes : deletions).push(side === 'here' ? `${who} comes back at home.` : `${who} is deleted from your copy.`);
    else if (c.how === 'added in both places') changes.push(side === 'here' ? `${who} at home becomes the one added here.` : `${who} in your copy becomes the one added at home.`);
    else {
      for (const f of c.fields) {
        const [kept, lost, where] = side === 'here' ? [f.here, f.home, 'at home'] : [f.home, f.here, 'in your copy'];
        changes.push(`${who}: ${f.field} ${kept === null ? 'is emptied' : `becomes ${quoted(kept)}`} ${where}, replacing ${quoted(lost)}.`);
      }
    }
  }
  // Every deletion is named; changes, three at most (a native dialog does not scroll).
  const room = Math.max(1, 3 - deletions.length);
  const shown = [...deletions, ...changes.slice(0, room)];
  const more = changes.length - Math.min(changes.length, room) + (u.more ?? 0);
  if (more) shown.push(`And ${count(more, 'more change')} like these.`);
  shown.push(side === 'here' ? 'Everything else you changed goes home, and what changed only at home stays.' : 'Everything else you changed still goes home.');
  return shown;
}

function heldRow(u, off) {
  const choices = heldChoices(u);
  const groups = heldThings(u);
  const titleId = `held-title-${u.id}`;
  const noteId = `held-note-${u.id}`;
  const picked = chosenFor(u);
  const press = (side) => () => {
    awayChoices = { ...awayChoices, [u.id]: picked === side ? undefined : { side, print: u.print } };
    render();
  };
  const choiceButton = ([label], side) => el('button', {
    type: 'button', class: 'secondary choice-button', disabled: off, 'aria-pressed': String(picked === side),
    'aria-describedby': `${titleId} ${noteId}`, dataset: { focusKey: `held:${u.id}:${side}` }, onclick: press(side),
  }, label);
  // Three things in the row; any more behind Show more.
  const rest = groups.slice(3);
  return el('li', { class: 'row' },
    el('span', { class: 'row-name serif', id: titleId }, u.title),
    choices ? el('span', { class: 'row-actions' }, choiceButton(choices[0], 'here'), choiceButton(choices[1], 'home')) : el('span'),
    el('div', { class: 'row-note held-things', id: noteId },
      ...groups.slice(0, 3).map((lines) => el('div', { class: 'clash' }, ...lines)),
      rest.length ? el('details', {}, el('summary', {}, `Show ${rest.length} more`), ...rest.map((lines) => el('div', { class: 'clash' }, ...lines))) : null,
      u.held === 'conflicts' && u.waiting ? el('p', {}, `${count(u.waiting, 'other change')} you made here ${u.waiting === 1 ? 'goes' : 'go'} home whichever you choose.`) : null));
}

/**
 * Brings the copy back with every choice made, after saying what each will do (and with a connection string entered
 * again, when there is one); with none made, simply again.
 */
async function bringBackWithChoices(held, { url = null, update = false } = {}) {
  const chosen = held.filter((u) => chosenFor(u) && heldChoices(u));
  const send = (choices) => (update ? window.desk.updateThenBring(choices)
    : url !== null ? window.desk.awayConnection(url, choices)
      : window.desk.bringBack(choices));
  if (!chosen.length) return send({});
  const detail = chosen.map((u) => [u.title, ...consequences(u, chosenFor(u)).map((line) => `• ${line}`)].join('\n'));
  const asked = await window.desk.confirm({
    message: chosen.length === 1 ? `Bring it back with your choice for ${chosen[0].title}?` : `Bring it back with your choices for ${chosen.length} universes?`,
    detail: `${detail.join('\n\n')}\n\nDesk keeps whatever it replaces in a file in its folder.`,
    yes: 'Bring it back',
  });
  if (!asked.ok || !asked.value) return null;
  const choices = { mine: [], homes: [], wholeMine: [], wholeHome: [] };
  for (const u of chosen) {
    const [, pickedChoice] = heldChoices(u)[chosenFor(u) === 'here' ? 0 : 1];
    for (const [key, ids] of Object.entries(pickedChoice)) choices[key].push(...ids);
  }
  return send(choices);
}

/** A line saying how the last copy or bring-back went, read first, under the heading. */
const saidLine = (said) => (said?.text
  ? el('p', { class: 'away-said', role: 'status' }, el('span', { class: 'dot', dataset: { tone: said.tone } }), el('span', {}, said.text))
  : null);

const showKept = () => el('button', { type: 'button', class: 'link', dataset: { focusKey: 'away:kept' }, onclick: () => act(() => window.desk.showKept()) }, 'Show the file');

function renderAway(st) {
  const box = $('away');
  // Shown on a Postgres, while away, and to say how the last try went (a take that failed leaves Contesora stopped).
  box.hidden = !(st.away || st.awaySaid || (st.database === 'postgres' && st.chosen && (st.running || st.awayBusy)));
  const held = st.away?.held ?? [];
  const state = st.awaySaid?.state;
  const gone = Boolean(st.away) && state === 'nocopy';
  // Choices only for universes still waiting on the clashes they were made on.
  awayChoices = Object.fromEntries(Object.entries(awayChoices).filter(([id, c]) => c && held.some((u) => u.id === id && u.print === c.print)));
  const chosen = held.filter((u) => chosenFor(u) && heldChoices(u)).length;
  // While the away block holds the thing to do (a choice, an update, a copy gone), opening Contesora is not it.
  const awayLeads = gone || state === 'behind' || held.some(needsChoice);
  $('open-app').className = awayLeads ? 'secondary' : 'primary';
  $('open-app').hidden = gone;
  if (box.hidden) return;
  const off = busy || Boolean(st.awayBusy);
  const pictures = st.pictures === 's3' ? ' Pictures stay online, so they need a connection.' : '';
  const keptLine = (words) => (st.keptExists ? el('p', { class: 'hint' }, words, ' ', showKept()) : null);

  if (!st.away) {
    box.replaceChildren(...[
      el('h3', { class: 'away-title' }, 'Going away?'),
      saidLine(st.awaySaid),
      keptLine(st.awaySaid?.kept ? 'What your choices replaced is kept in a file in Desk’s folder.' : 'What choices replaced while you were away before is kept in a file in Desk’s folder.'),
      el('p', { class: 'hint away-lede' }, `Take a copy of every universe onto this Mac, to keep working where your Postgres cannot be reached. Taking it only reads your Postgres; Contesora pauses while it copies, then opens on the copy.${pictures}`),
      el('p', { class: 'actions' },
        // Taking needs only the Postgres, not Contesora running on it: after a take that failed, it can be tried again.
        el('button', { type: 'button', class: 'secondary', disabled: off, dataset: { focusKey: 'away:take' }, onclick: () => act(() => window.desk.takeAway()) },
          st.awayBusy === 'taking' ? 'Taking a copy…' : 'Take a copy with me')),
    ].filter(Boolean));
    return;
  }

  if (gone) {
    // Nothing on it can go home; the Postgres was never changed, so going back to it loses nothing that was there.
    box.replaceChildren(...[
      el('h3', { class: 'away-title' }, 'The copy is gone'),
      saidLine(st.awaySaid),
      el('p', { class: 'hint away-lede' }, 'If it is in a backup, put the folder back in Desk’s folder, as away/copy, and open Desk again. Otherwise, go back to your Postgres.'),
      el('p', { class: 'actions' },
        el('button', { type: 'button', class: 'primary', disabled: off, dataset: { focusKey: 'away:leave' }, onclick: () => act(() => window.desk.leaveMissingCopy()) }, 'Go back to my Postgres')),
    ].filter(Boolean));
    return;
  }

  const withChoices = chosen ? (chosen === 1 ? ' with your choice' : ` with your ${chosen} choices`) : '';
  // Once something has been said, the explanation is cut to what still matters.
  const lede = st.awaySaid?.text || held.length
    ? `A copy of ${count(st.away.universes, 'universe')}, taken ${day(st.away.takenAt)}. What you change stays on this Mac until you bring it back.`
    : `A copy of ${count(st.away.universes, 'universe')}, taken ${day(st.away.takenAt)}. What you change stays on this Mac until you bring it back. When your Postgres can be reached, bring it back: your changes go home, and a universe where both places changed the same thing waits for you to choose.${pictures}`;
  const parts = [el('h3', { class: 'away-title' }, 'Working on a copy'), saidLine(st.awaySaid), el('p', { class: 'hint away-lede' }, lede)];

  if (held.length) {
    const allChoose = held.every(needsChoice);
    parts.push(
      el('p', { class: 'held-intro' }, allChoose ? 'Waiting for your choice. Nothing in these has gone home yet.' : 'Not brought back yet. Nothing in these has gone home.'),
      el('ul', { class: 'rows held' }, ...held.map((u) => heldRow(u, off))),
      el('p', { class: 'hint' }, `${held.some(needsChoice) ? 'Choose for each, then bring it back. ' : ''}Whatever a choice replaces, Desk keeps in a file in its folder.`, st.keptExists ? ' ' : null, st.keptExists ? showKept() : null),
    );
  }

  // The one way on, after the list it acts on: with a connection string entered again, after updating the Postgres,
  // or simply; each carries the choices made, and asks before doing them.
  if (['signin', 'missing', 'ssl'].includes(state)) {
    const field = el('input', { class: 'field', id: 'away-url', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'postgresql://user:password@host:5432/database', 'aria-describedby': 'away-url-hint' });
    parts.push(el('div', { class: 'detail away-connection' },
      el('label', { class: 'field-label', for: 'away-url' }, 'Connection string'),
      field,
      el('p', { class: 'hint', id: 'away-url-hint' }, 'Desk keeps it only if it holds the universes this copy came from. It is kept in your Keychain.'),
      el('p', { class: 'actions' },
        el('button', {
          type: 'button', class: chosen ? 'primary' : 'secondary', disabled: off, dataset: { focusKey: 'away:connection' },
          onclick: () => act(async () => {
            connectionSaid = null;
            const answer = await bringBackWithChoices(held, { url: field.value });
            const v = answer?.ok ? answer.value : answer ? { ok: false, error: answer.error } : null;
            if (v && v.ok === false) connectionSaid = v.error;
          }),
        }, `Use it, and bring it back${withChoices}`),
        connectionSaid ? el('span', { class: 'check-result', role: 'status', dataset: { tone: 'bad' } }, connectionSaid) : null)));
  } else if (state === 'behind') {
    // Updating the Postgres at home is the author's word to give, as it is when Desk starts on one behind.
    parts.push(el('div', { class: 'ask away-bring' },
      el('p', { class: 'hint' }, 'Anything else that uses it, another Desk or a Contesora server, should be on this version of Contesora before you update it.'),
      el('p', { class: 'actions' },
        el('button', { type: 'button', class: 'primary', disabled: off, dataset: { focusKey: 'away:bring' }, onclick: () => act(() => bringBackWithChoices(held, { update: true })) },
          st.awayBusy === 'bringing' ? 'Bringing it back…' : `Update my Postgres, then bring it back${withChoices}`))));
  } else {
    parts.push(el('p', { class: 'actions away-bring' },
      el('button', {
        type: 'button', class: chosen ? 'primary' : 'secondary', disabled: off, dataset: { focusKey: 'away:bring' },
        onclick: () => act(() => bringBackWithChoices(held)),
      }, st.awayBusy === 'bringing' ? 'Bringing it back…' : held.length && !chosen ? 'Bring it back again' : `Bring it back${withChoices}`)));
  }
  box.replaceChildren(...parts.filter(Boolean));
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

  // A notice only for what the status line does not already say (a server that would not start said it twice).
  const notice = localNotice || s.attention || (s.error && s.error !== text ? s.error : null);
  $('notice').hidden = !notice;
  $('notice-text').textContent = notice ?? '';

  renderStorage(s);
  // Kept in place while Desk copies or brings back (taking it away moved the whole page up).
  $('back-to-app').hidden = !s.storage.running && !s.storage.awayBusy;
  $('back-to-app').disabled = !s.storage.running;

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
