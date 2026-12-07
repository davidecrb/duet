import * as config from './config.js';
import { createStore } from './store.js';
import { pushState, enablePush, disablePush, refreshPush } from './push.js';
import {
  toKey, fromKey, startOfMonth, addMonths, monthGrid, formatDay, formatMonth,
  dayHeading, relativeTime, timeLabel, eventsOn, upcoming,
  shiftKey, daysBetween, repeatShort, WEEKDAYS, WORK_WEEK,
} from './dates.js';

const COLORS = [
  ['#2B59C3', 'Blu'],
  ['#BC4E0B', 'Arancio'],
  ['#1F7A4D', 'Verde'],
  ['#9B2C7A', 'Prugna'],
  ['#800020', 'Burgundy'],
];

const root = document.getElementById('app');
let store;
let data = null; // { me, partner, inviteCode, events, notes }
let els = {};
let tab = location.hash === '#agenda' ? 'agenda' : 'home';
let selected = toKey(new Date());
let cursor = startOfMonth(new Date());
let filter = 'all';
let unsubscribe = null;
let refreshTimer = null;
let loadNumber = 0;

/* ---------- strumenti ---------- */

// Crea elementi DOM. Il testo degli utenti non viene mai interpretato come HTML.
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [p, v] of Object.entries(value)) el.style.setProperty(p, v);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

function toast(message) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status' }, message);
  // Dentro la scheda aperta, altrimenti resterebbe nascosto dietro.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(el);
  setTimeout(() => el.remove(), 4000);
}

async function busy(button, task, onError = (e) => toast(e.message)) {
  button.disabled = true;
  try {
    await task();
  } catch (error) {
    onError(error);
  } finally {
    button.disabled = false;
  }
}

const field = (label, control) => h('label', { class: 'field' }, h('span', null, label), control);

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Codice copiato');
  } catch {
    toast(`Il codice è ${text}`);
  }
}

// Finestra di conferma: vale "sì" solo se si preme il tasto di conferma.
function ask({ title, text, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const cancel = h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => dialog.close() }, 'Annulla');
    const ok = h('button', {
      class: danger ? 'btn btn-solid-danger' : 'btn', type: 'button',
      onclick: () => { answer = true; dialog.close(); },
    }, confirmLabel);
    const dialog = h('dialog', {
      class: 'confirm', 'aria-labelledby': 'confirm-title',
      onclose: () => { dialog.remove(); resolve(answer); },
    }, h('h2', { id: 'confirm-title' }, title), h('p', null, text), h('div', { class: 'actions' }, cancel, ok));
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

// Finestra con più scelte: restituisce il valore scelto, oppure null se si annulla.
function choose({ title, text, options }) {
  return new Promise((resolve) => {
    let answer = null;
    const dialog = h('dialog', {
      class: 'confirm', 'aria-labelledby': 'choose-title',
      onclose: () => { dialog.remove(); resolve(answer); },
    },
    h('h2', { id: 'choose-title' }, title),
    h('p', null, text),
    h('div', { class: 'choices' },
      options.map((o) => h('button', {
        class: o.danger ? 'btn btn-solid-danger' : 'btn btn-quiet', type: 'button',
        onclick: () => { answer = o.value; dialog.close(); },
      }, o.label)),
      h('button', { class: 'link', type: 'button', onclick: () => dialog.close() }, 'Annulla')));
    document.body.append(dialog);
    dialog.showModal();
  });
}

const confirmSignOut = () => ask({
  title: 'Uscire da questo account?',
  text: 'Esci solo su questo telefono. I tuoi dati restano salvati: per rientrare ti serviranno email e password.',
  confirmLabel: 'Sì, esci',
});

const confirmLeave = () => ask({
  title: "Abbandonare l'agenda?",
  text: data.partner
    ? `I tuoi impegni "Solo mio" e le tue frasi saranno cancellati per sempre. Quelli "Di entrambi" restano nell'agenda di ${data.partner.name}. Per rientrare ti servirà un nuovo codice.`
    : "Sei l'unica persona in questa agenda: tutti gli impegni e le frasi saranno cancellati per sempre.",
  confirmLabel: 'Sì, abbandona',
  danger: true,
});

/* ---------- notifiche e uscita ---------- */

const pushKey = () => (store.mode === 'cloud' ? config.VAPID_PUBLIC_KEY ?? '' : '');

// Uscendo, questo telefono smette di ricevere le notifiche dell'account.
async function forgetPush() {
  if (store.mode !== 'cloud') return;
  try {
    await disablePush(store);
  } catch {
    // senza rete: l'iscrizione vecchia scade da sola
  }
}

async function signOut() {
  await forgetPush();
  await store.signOut();
}

async function leaveSpace() {
  await forgetPush();
  await store.leaveSpace();
}

/* ---------- avvio e accesso ---------- */

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    store ??= await createStore(config);
    await route();
  } catch (error) {
    showProblem(error);
  }
}

function showProblem(error) {
  root.replaceChildren(h('main', { class: 'gate' },
    h('h1', null, 'Duetto non si apre'),
    h('p', null, error.message),
    h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Riprova')));
}

async function route() {
  const status = await store.status();
  if (status === 'signed-out') showLogin();
  else if (status === 'needs-space') showPairing();
  else await startApp();
}

function showLogin() {
  stopApp();
  let creating = false;
  const email = h('input', { type: 'email', required: true, autocomplete: 'username' });
  const password = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'current-password' });
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Accedi');
  const error = h('p', { class: 'form-error', role: 'alert' });
  const toggle = h('button', { class: 'link', type: 'button' }, 'Non hai un account? Crealo');
  toggle.addEventListener('click', () => {
    creating = !creating;
    submit.textContent = creating ? 'Crea account' : 'Accedi';
    toggle.textContent = creating ? 'Ho già un account' : 'Non hai un account? Crealo';
    password.autocomplete = creating ? 'new-password' : 'current-password';
    error.textContent = '';
  });
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      error.textContent = '';
      busy(submit, async () => {
        await store[creating ? 'signUp' : 'signIn'](email.value.trim(), password.value);
        await route();
      }, (err) => { error.textContent = err.message; });
    },
  }, field('Email', email), field('Password (almeno 8 caratteri)', password), error, submit);

  root.replaceChildren(h('main', { class: 'gate' },
    h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72 }),
    h('h1', null, 'Duetto'),
    h('p', null, 'La vostra agenda, su due telefoni.'),
    form, toggle));
}

function showPairing() {
  stopApp();
  const name = h('input', { type: 'text', maxlength: 30, required: true, autocomplete: 'given-name' });
  const code = h('input', { type: 'text', maxlength: 8, autocapitalize: 'characters', autocomplete: 'off', class: 'code-input' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const create = h('button', { class: 'btn', type: 'button' }, 'Crea la nostra agenda');
  const join = h('button', { class: 'btn btn-quiet', type: 'button' }, 'Entra con il codice');

  const run = (button, needsCode, task) => button.addEventListener('click', () => {
    error.textContent = '';
    if (!name.value.trim()) { error.textContent = 'Scrivi il tuo nome.'; name.focus(); return; }
    if (needsCode && !code.value.trim()) { error.textContent = 'Scrivi il codice ricevuto.'; code.focus(); return; }
    busy(button, async () => { await task(); await route(); }, (err) => { error.textContent = err.message; });
  });
  run(create, false, () => store.createSpace(name.value.trim()));
  run(join, true, () => store.joinSpace(code.value.trim(), name.value.trim()));

  root.replaceChildren(h('main', { class: 'gate' },
    h('h1', null, 'Come ti chiami?'),
    field('Il tuo nome', name),
    error,
    h('p', null, 'Se sei la prima persona a entrare:'),
    create,
    h('p', null, "Se l'altra persona ha già creato l'agenda:"),
    field('Codice di invito', code),
    join,
    h('button', {
      class: 'link', type: 'button',
      onclick: async (e) => {
        const button = e.currentTarget;
        if (!(await confirmSignOut())) return;
        busy(button, async () => { await signOut(); showLogin(); }, (err) => { error.textContent = err.message; });
      },
    }, 'Esci da questo account')));
}

/* ---------- app ---------- */

async function startApp() {
  data = await store.load();
  buildShell();
  render();
  unsubscribe?.();
  unsubscribe = store.subscribe(scheduleRefresh);
  refreshPush(store, pushKey()).catch(() => {});
}

function stopApp() {
  unsubscribe?.();
  unsubscribe = null;
  clearTimeout(refreshTimer);
  loadNumber += 1;
  data = null;
}

async function refresh() {
  if (!data) return;
  const mine = ++loadNumber;
  const next = await store.load();
  if (mine !== loadNumber) return; // è già partito un aggiornamento più recente
  if (!next.me) return route();
  if (data.partner && !next.partner) toast(`${data.partner.name} ha abbandonato l'agenda`);
  data = next;
  render();
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh().catch((e) => toast(e.message)), 200);
}

// Il telefono sospende le app in background: al ritorno si ricarica.
document.addEventListener('visibilitychange', () => { if (!document.hidden && data) scheduleRefresh(); });
window.addEventListener('online', () => { if (data) scheduleRefresh(); });

function buildShell() {
  els = {};

  const home = h('main', { class: 'view', id: 'view-home' },
    h('header', { class: 'topbar' },
      els.today = h('h1', null),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Impostazioni', onclick: openSettings },
        icon('M4 7h10M18 7h2M4 17h4M12 17h8M16 4.500v5M10 14.500v5'))),
    els.banner = h('div'),
    els.hero = h('div', { class: 'featured' }),
    buildComposer(),
    els.upcoming = h('section'),
    els.history = h('section'));

  const agenda = h('main', { class: 'view', id: 'view-agenda' },
    h('header', { class: 'topbar' },
      els.month = h('h1', { 'aria-live': 'polite' }),
      h('div', { class: 'month-nav' },
        h('button', { class: 'text-btn', type: 'button', onclick: goToday }, 'Oggi'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mese precedente', onclick: () => moveMonth(-1) }, icon('M15 5l-7 7 7 7')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mese successivo', onclick: () => moveMonth(1) }, icon('M9 5l7 7-7 7')))),
    els.filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Mostra gli impegni di' }),
    els.grid = h('div', { class: 'grid' }),
    els.day = h('section'),
    h('button', { class: 'btn fab', type: 'button', onclick: () => openEditor(null, selected) }, 'Nuovo impegno'));

  const tabButton = (key, label, path) => h('button', { type: 'button', 'data-tab': key, onclick: () => setTab(key) }, icon(path), label);
  els.nav = h('nav', { class: 'tabs', 'aria-label': 'Sezioni' },
    tabButton('home', 'Home', 'M3 11l9-7 9 7M6 10v10h12V10'),
    tabButton('agenda', 'Agenda', 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5'));

  root.replaceChildren(home, agenda, els.nav, buildEditor(), buildSettings());
  setTab(tab);
}

function setTab(next) {
  tab = next;
  history.replaceState(null, '', next === 'agenda' ? '#agenda' : '#home');
  for (const name of ['home', 'agenda']) document.getElementById(`view-${name}`).hidden = name !== tab;
  for (const button of els.nav.children) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}

function render() {
  document.documentElement.style.setProperty('--me', data.me.color);
  renderHome();
  renderAgenda();
}

// Colore personale per lineette e pallini: schiarito nel tema scuro (vedi --lift).
const mark = (color) => `color-mix(in srgb, white var(--lift), ${color})`;

const personOf = (id) => (id === data.me.id ? data.me : data.partner);
const nameOf = (person) => (person?.id === data.me.id ? 'Tu' : person?.name ?? '');

function inkFor(ev) {
  if (!ev.together) {
    const color = personOf(ev.owner_id)?.color;
    return color ? mark(color) : 'var(--muted)';
  }
  const other = data.partner?.color ?? data.me.color;
  return `linear-gradient(${mark(data.me.color)}, ${mark(other)})`;
}

function whoLabel(ev) {
  if (ev.together) return data.partner ? `Tu e ${data.partner.name}` : 'Di entrambi';
  return nameOf(personOf(ev.owner_id));
}

function eventRow(ev, day) {
  const time = timeLabel(ev, day);
  return h('li', null, h('button', { class: 'event', type: 'button', onclick: () => openEditor(ev) },
    h('span', { class: 'ink', style: { background: inkFor(ev) } }),
    h('span', { class: 'when' }, h('span', null, time.main), time.sub && h('small', null, time.sub)),
    h('span', { class: 'what' }, h('span', null, ev.title),
      h('small', null, [whoLabel(ev), repeatShort(ev.series ?? ev)].filter(Boolean).join(' · ')))));
}

/* ---------- home ---------- */

function buildComposer() {
  els.noteInput = h('textarea', { rows: 2, maxlength: 280, 'aria-label': 'La tua frase' });
  const send = h('button', { class: 'btn', type: 'submit' }, 'Invia');
  return h('form', {
    class: 'composer',
    onsubmit: (e) => {
      e.preventDefault();
      const body = els.noteInput.value.trim();
      if (!body) { els.noteInput.focus(); return; }
      busy(send, async () => {
        await store.addNote(body);
        els.noteInput.value = '';
        toast('Frase inviata');
        await refresh();
      });
    },
  }, els.noteInput, send);
}

function renderHome() {
  const { me, partner, notes, events, inviteCode } = data;
  els.today.textContent = formatDay(new Date());

  els.banner.replaceChildren();
  if (store.mode === 'demo') {
    els.banner.append(h('p', { class: 'banner' }, 'Modalità prova: dati di esempio, salvati solo su questo telefono.'));
  }
  if (!partner) {
    els.banner.append(h('div', { class: 'invite' },
      h('p', null, "Manca l'altra persona. Dalle questo codice:"),
      h('strong', null, inviteCode),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => copy(inviteCode) }, 'Copia il codice')));
  }

  // In evidenza: l'ultima frase di ciascuno, la più recente in alto.
  const featured = [partner, me]
    .map((person) => person && notes.find((n) => n.author_id === person.id))
    .filter(Boolean)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  els.hero.replaceChildren(...featured.map((note) => {
    const mine = note.author_id === me.id;
    const author = personOf(note.author_id);
    const classes = ['hero', mine && 'hero-mine', note.body.length > 90 && 'hero-long'];
    return h('figure', { class: classes.filter(Boolean).join(' '), style: { '--c': author.color } },
      h('blockquote', null, note.body),
      h('figcaption', null, `${nameOf(author)}, ${relativeTime(note.created_at)}`, mine && deleteNoteButton(note)));
  }));
  if (partner && !featured.some((n) => n.author_id === partner.id)) {
    els.hero.append(h('p', { class: 'empty' }, `${partner.name} non ti ha ancora scritto.${featured.length ? '' : ' Comincia tu.'}`));
  }

  els.noteInput.placeholder = partner ? `Scrivi qualcosa a ${partner.name}` : 'Scrivi una frase';

  const next = upcoming(events);
  const groups = [];
  for (const item of next) {
    if (groups.at(-1)?.day !== item.day) groups.push({ day: item.day, events: [] });
    groups.at(-1).events.push(item.event);
  }
  els.upcoming.replaceChildren(
    h('h2', null, 'Prossimi impegni'),
    ...(groups.length
      ? groups.map((g) => h('div', null,
        h('h3', null, dayHeading(g.day)),
        h('ul', { class: 'events' }, g.events.map((ev) => eventRow(ev, g.day)))))
      : [h('p', { class: 'empty' }, "Nessun impegno in arrivo. Aggiungine uno dall'Agenda.")]));

  const older = notes.filter((n) => !featured.includes(n));
  els.history.replaceChildren();
  if (!older.length) return;
  els.history.append(
    h('h2', null, 'Frasi precedenti'),
    h('ul', { class: 'notes' }, older.slice(0, 40).map((note) => {
      const mine = note.author_id === me.id;
      const author = personOf(note.author_id);
      return h('li', { class: mine ? 'note note-mine' : 'note', style: { '--c': author?.color ?? 'var(--muted)' } },
        h('p', null, note.body),
        h('small', null, `${nameOf(author)}, ${relativeTime(note.created_at)}`),
        mine && deleteNoteButton(note));
    })));
}

function deleteNoteButton(note) {
  return h('button', {
    class: 'link', type: 'button',
    onclick: (e) => {
      if (!confirm('Eliminare questa frase?')) return;
      busy(e.currentTarget, async () => { await store.deleteNote(note.id); await refresh(); });
    },
  }, 'Elimina');
}

/* ---------- agenda ---------- */

function moveMonth(step) {
  cursor = addMonths(cursor, step);
  const today = new Date();
  const sameMonth = cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth();
  selected = toKey(sameMonth ? today : cursor);
  renderAgenda();
}

function goToday() {
  selected = toKey(new Date());
  cursor = startOfMonth(new Date());
  renderAgenda();
}

const belongsTo = (ev, person) => Boolean(person) && (ev.together || ev.owner_id === person.id);

function visibleEvents() {
  if (filter === 'all') return data.events;
  const person = filter === 'me' ? data.me : data.partner;
  return data.events.filter((ev) => belongsTo(ev, person));
}

function renderAgenda() {
  const { me, partner } = data;
  if (!partner && filter === 'partner') filter = 'all';
  els.month.textContent = formatMonth(cursor);

  const options = [['all', 'Tutti', null], ['me', 'Tu', me]];
  if (partner) options.push(['partner', partner.name, partner]);
  els.filters.replaceChildren(...options.map(([key, label, person]) => h('button', {
    class: 'chip', type: 'button', 'aria-pressed': String(filter === key),
    onclick: () => { filter = key; renderAgenda(); },
  }, person && h('span', { class: 'dot', style: { background: mark(person.color) } }), label)));

  const events = visibleEvents();
  const today = toKey(new Date());
  const hadFocus = els.grid.contains(document.activeElement);

  // Sotto ogni giorno: un pallino per chi ha impegni solo suoi,
  // una lineetta sfumata da un colore all'altro per gli impegni di entrambi.
  const both = `linear-gradient(90deg, ${mark(me.color)}, ${mark(partner?.color ?? me.color)})`;
  const cells = monthGrid(cursor).map((date) => {
    const key = toKey(date);
    const list = eventsOn(events, key);
    const own = (person) => person && list.some((ev) => !ev.together && ev.owner_id === person.id);
    const lanes = h('span', { class: 'marks', 'aria-hidden': 'true' },
      own(me) && h('span', { class: 'mark-dot', style: { background: mark(me.color) } }),
      own(partner) && h('span', { class: 'mark-dot', style: { background: mark(partner.color) } }),
      list.some((ev) => ev.together) && h('span', { class: 'mark-both', style: { background: both } }));
    const classes = ['day', date.getMonth() !== cursor.getMonth() && 'out', key === today && 'is-today'];
    return h('button', {
      type: 'button',
      class: classes.filter(Boolean).join(' '),
      'aria-pressed': String(key === selected),
      'aria-label': `${formatDay(date)}, ${list.length === 1 ? '1 impegno' : `${list.length} impegni`}`,
      onclick: () => {
        selected = key;
        cursor = startOfMonth(date);
        renderAgenda();
      },
    }, h('span', { class: 'num' }, String(date.getDate())), lanes);
  });

  els.grid.replaceChildren(
    ...['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'].map((d) => h('span', { class: 'weekday', 'aria-hidden': 'true' }, d)),
    ...cells);
  if (hadFocus) els.grid.querySelector('[aria-pressed="true"]')?.focus();

  const list = eventsOn(events, selected);
  const emptyText = filter === 'all' && partner ? 'Giornata libera per tutti e due.' : 'Nessun impegno.';
  els.day.replaceChildren(
    h('h2', null, formatDay(fromKey(selected))),
    list.length
      ? h('ul', { class: 'events' }, list.map((ev) => eventRow(ev, selected)))
      : h('p', { class: 'empty' }, emptyText));
}

/* ---------- scheda impegno ---------- */

function buildEditor() {
  const f = {};
  const radio = (value, label) => {
    const input = h('input', { type: 'radio', name: 'who', value });
    f[value] = input;
    return h('label', null, input, h('span', null, label));
  };

  f.fields = h('fieldset', { class: 'plain' },
    field('Titolo', f.title = h('input', { type: 'text', maxlength: 100, autocomplete: 'off' })),
    h('fieldset', { class: 'segmented' }, h('legend', null, 'Di chi è'), radio('mine', 'Solo mio'), radio('both', 'Di entrambi')),
    h('label', { class: 'check' }, f.allDay = h('input', { type: 'checkbox' }), 'Tutto il giorno'),
    h('div', { class: 'pair' },
      field('Inizia il', f.startDate = h('input', { type: 'date' })),
      field('alle', f.startTime = h('input', { type: 'time' }))),
    h('div', { class: 'pair' },
      field('Finisce il', f.endDate = h('input', { type: 'date' })),
      field('alle', f.endTime = h('input', { type: 'time' }))),
    field('Si ripete', f.repeat = h('select', null, REPEAT_CHOICES.map(([value, label]) => h('option', { value }, label)))),
    f.repeatHint = h('small', { class: 'repeat-hint' }),
    f.days = h('fieldset', { class: 'segmented weekdays' }, h('legend', null, 'Nei giorni'),
      WEEKDAYS.map(([n, letter, name]) => h('label', null,
        h('input', { type: 'checkbox', value: n, 'aria-label': name }), h('span', { 'aria-hidden': 'true' }, letter)))),
    f.untilField = field('Fino al (lascia vuoto per sempre)', f.until = h('input', { type: 'date' })),
    field('Note', f.notes = h('textarea', { rows: 3, maxlength: 1000 })));

  f.dayInputs = [...f.days.querySelectorAll('input')];
  f.repeat.addEventListener('change', () => {
    // "Giorni a scelta": parte dal giorno della settimana dell'inizio.
    if (f.repeat.value === 'custom' && !f.dayInputs.some((i) => i.checked)) {
      const weekday = ((fromKey(f.startDate.value || selected).getDay() + 6) % 7) + 1;
      f.dayInputs[weekday - 1].checked = true;
    }
    updateRepeat(f);
  });

  f.allDay.addEventListener('change', () => f.form.classList.toggle('all-day', f.allDay.checked));
  f.startDate.addEventListener('change', () => {
    if (!f.endDate.value || f.endDate.value < f.startDate.value) f.endDate.value = f.startDate.value;
    updateRepeat(f);
  });

  f.heading = h('h2', null);
  f.error = h('p', { class: 'form-error', role: 'alert' });
  f.remove = h('button', { class: 'btn btn-danger', type: 'button' }, 'Elimina');
  f.save = h('button', { class: 'btn', type: 'submit' }, 'Salva');
  f.close = h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => f.dialog.close() }, 'Annulla');

  const fail = (err) => { f.error.textContent = err.message; };

  f.remove.addEventListener('click', async () => {
    const series = f.series;
    let task = () => store.deleteEvent(f.id);
    if (!series) {
      if (!confirm('Eliminare questo impegno?')) return;
    } else {
      const skips = series.skip_dates ?? [];
      const scope = await choose({
        title: 'Eliminare un impegno che si ripete',
        text: 'Quali ripetizioni vuoi eliminare?',
        options: [
          { value: 'this', label: 'Solo questo giorno' },
          f.occ !== series.start_date && { value: 'future', label: 'Da questo giorno in poi' },
          { value: 'all', label: 'Tutte le ripetizioni', danger: true },
        ].filter(Boolean),
      });
      if (!scope) return;
      if (scope === 'this') task = () => store.saveEvent(series.id, { skip_dates: [...skips, f.occ] });
      if (scope === 'future') {
        task = () => store.saveEvent(series.id, { repeat_until: shiftKey(f.occ, -1), skip_dates: skips.filter((d) => d < f.occ) });
      }
    }
    busy(f.remove, async () => {
      await task();
      f.dialog.close();
      toast('Impegno eliminato');
      await refresh();
    }, fail);
  });

  f.form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      f.error.textContent = '';
      const allDay = f.allDay.checked;
      const event = {
        title: f.title.value.trim(),
        together: f.both.checked,
        start_date: f.startDate.value,
        end_date: f.endDate.value || f.startDate.value,
        start_time: allDay ? null : f.startTime.value || null,
        end_time: allDay ? null : f.endTime.value || null,
        notes: f.notes.value.trim() || null,
        ...repeatFields(f),
      };
      let problem = '';
      if (!event.title) problem = "Scrivi un titolo per l'impegno.";
      else if (!event.start_date) problem = 'Scegli il giorno di inizio.';
      else if (!allDay && !event.start_time) problem = 'Indica l\'ora di inizio o scegli "Tutto il giorno".';
      else if (event.end_date < event.start_date
        || (event.end_date === event.start_date && event.end_time && event.end_time < event.start_time)) {
        problem = "La fine viene prima dell'inizio.";
      } else if (f.repeat.value === 'custom' && !event.repeat_days.length) {
        problem = 'Scegli almeno un giorno della settimana.';
      } else if (event.repeat_until && event.repeat_until < event.start_date) {
        problem = "La ripetizione finisce prima dell'inizio.";
      }
      if (problem) { f.error.textContent = problem; return; }

      // Impegno che si ripete: quali ripetizioni cambiare?
      let scope = 'single';
      if (f.series) {
        const options = [
          sameRepeat(f.series, event) && { value: 'this', label: 'Solo questo giorno' },
          f.occ !== f.series.start_date && { value: 'future', label: 'Da questo giorno in poi' },
          { value: 'all', label: 'Tutte le ripetizioni' },
        ].filter(Boolean);
        scope = options.length === 1 ? 'all' : await choose({
          title: 'Modificare un impegno che si ripete',
          text: 'Quali ripetizioni vuoi cambiare?',
          options,
        });
        if (!scope) return;
      }

      busy(f.save, async () => {
        await saveWithScope(f, scope, event);
        f.dialog.close();
        selected = event.start_date;
        cursor = startOfMonth(fromKey(selected));
        toast('Impegno salvato');
        await refresh();
      }, fail);
    },
  }, f.heading, f.fields, f.error, h('div', { class: 'actions' }, f.remove, f.close, f.save));

  f.dialog = h('dialog', { class: 'sheet' }, f.form);
  els.editor = f;
  return f.dialog;
}

function openEditor(ev, day = selected) {
  const f = els.editor;
  const mine = !ev || ev.owner_id === data.me.id;
  const editable = mine || ev.together;
  const hour = Math.min(new Date().getHours() + 1, 22);
  const clock = (h24) => `${String(h24).padStart(2, '0')}:00`;

  f.series = ev?.series ?? null;  // impegno ricorrente aperto da una sua ripetizione
  f.occ = ev?.occurrence ?? null;
  f.id = f.series?.id ?? ev?.id ?? null;
  const saved = f.series ?? ev;
  f.heading.textContent = !ev ? 'Nuovo impegno' : editable ? 'Modifica impegno' : `Impegno di ${data.partner?.name ?? ''}`;
  f.title.value = ev?.title ?? '';
  f.mine.checked = !ev?.together;
  f.both.checked = Boolean(ev?.together);
  // Un impegno comune creato dall'altra persona non può diventare "solo mio".
  f.mine.disabled = Boolean(ev) && !mine;
  f.allDay.checked = Boolean(ev) && !ev.start_time;
  f.startDate.value = ev?.start_date ?? day;
  f.endDate.value = ev?.end_date ?? day;
  f.startTime.value = ev ? ev.start_time?.slice(0, 5) ?? '' : clock(hour);
  f.endTime.value = ev ? ev.end_time?.slice(0, 5) ?? '' : clock(hour + 1);
  f.notes.value = ev?.notes ?? '';
  f.repeat.value = repeatChoiceOf(saved);
  const days = saved?.repeat === 'weekly' ? saved.repeat_days ?? [] : [];
  for (const input of f.dayInputs) input.checked = days.includes(Number(input.value));
  f.until.value = saved?.repeat_until ?? '';
  updateRepeat(f);
  f.error.textContent = '';
  f.form.classList.toggle('all-day', f.allDay.checked);
  f.fields.disabled = !editable;
  f.save.hidden = !editable;
  f.remove.hidden = !ev || !editable;
  f.close.textContent = editable ? 'Annulla' : 'Chiudi';
  f.dialog.showModal();
  f.dialog.scrollTop = 0;
}

/* ---------- ripetizioni ---------- */

const REPEAT_CHOICES = [
  ['none', 'Mai'],
  ['daily', 'Ogni giorno'],
  ['weekly', 'Ogni settimana'],
  ['weekdays', 'Dal lunedì al venerdì'],
  ['custom', 'Giorni della settimana a scelta'],
  ['monthly', 'Ogni mese'],
  ['yearly', 'Ogni anno'],
];

const dayMonth = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });

function repeatChoiceOf(ev) {
  if (!ev?.repeat) return 'none';
  if (ev.repeat !== 'weekly') return ev.repeat;
  const days = ev.repeat_days ?? [];
  if (!days.length) return 'weekly';
  return days.join() === WORK_WEEK.join() ? 'weekdays' : 'custom';
}

function repeatFields(f) {
  const choice = f.repeat.value;
  if (choice === 'none') return { repeat: null, repeat_days: [], repeat_until: null };
  const picked = f.dayInputs.filter((i) => i.checked).map((i) => Number(i.value));
  return {
    repeat: ['weekly', 'weekdays', 'custom'].includes(choice) ? 'weekly' : choice,
    repeat_days: choice === 'weekdays' ? WORK_WEEK : choice === 'custom' ? picked : [],
    repeat_until: f.until.value || null,
  };
}

const sameRepeat = (a, b) => (a.repeat ?? null) === (b.repeat ?? null)
  && (a.repeat_days ?? []).join() === (b.repeat_days ?? []).join()
  && (a.repeat_until ?? null) === (b.repeat_until ?? null);

// Mostra i campi giusti e una frase che spiega la ripetizione scelta.
function updateRepeat(f) {
  const choice = f.repeat.value;
  f.days.hidden = choice !== 'custom';
  f.untilField.hidden = choice === 'none';
  const start = f.startDate.value ? fromKey(f.startDate.value) : null;
  let hint = '';
  if (start && choice === 'weekly') hint = `Ogni ${WEEKDAYS[(start.getDay() + 6) % 7][2]}.`;
  if (start && choice === 'monthly') {
    hint = `Il giorno ${start.getDate()} di ogni mese${start.getDate() > 28 ? " (l'ultimo giorno, nei mesi più corti)" : ''}.`;
  }
  if (start && choice === 'yearly') {
    const leap = start.getMonth() === 1 && start.getDate() === 29;
    hint = `Ogni anno il ${dayMonth.format(start)}${leap ? ' (il 28 febbraio negli anni non bisestili)' : ''}.`;
  }
  f.repeatHint.textContent = hint;
  f.repeatHint.hidden = !hint;
}

// Salva secondo la scelta: un impegno normale, una sola ripetizione,
// da una ripetizione in poi, oppure tutta la serie.
async function saveWithScope(f, scope, event) {
  if (scope === 'single') return store.saveEvent(f.id, event);
  const series = f.series;
  const skips = series.skip_dates ?? [];

  if (scope === 'this') {
    // Il giorno esce dalla serie e diventa un impegno a sé.
    await store.saveEvent(null, { ...event, repeat: null, repeat_days: [], repeat_until: null, skip_dates: [] });
    return store.saveEvent(series.id, { skip_dates: [...skips, f.occ] });
  }

  if (scope === 'future') {
    // La serie vecchia finisce il giorno prima, ne comincia una nuova.
    await store.saveEvent(null, { ...event, skip_dates: event.repeat ? skips.filter((d) => d >= event.start_date) : [] });
    return store.saveEvent(series.id, { repeat_until: shiftKey(f.occ, -1), skip_dates: skips.filter((d) => d < f.occ) });
  }

  // Tutte: se hai spostato la data, si sposta tutta la serie dello stesso numero di giorni.
  // Con giorni della settimana scelti (es. lun-ven) contano invece i giorni spuntati.
  if (!event.repeat) return store.saveEvent(series.id, { ...event, skip_dates: [] });
  const shift = event.repeat_days.length ? 0 : daysBetween(f.occ, event.start_date);
  const start = shiftKey(series.start_date, shift);
  return store.saveEvent(series.id, {
    ...event,
    start_date: start,
    end_date: shiftKey(start, daysBetween(event.start_date, event.end_date)),
    skip_dates: skips.map((d) => shiftKey(d, shift)),
  });
}

/* ---------- impostazioni ---------- */

function buildSettings() {
  const s = {};
  s.name = h('input', { type: 'text', maxlength: 30, autocomplete: 'off' });
  s.swatches = COLORS.map(([value, label]) => {
    const input = h('input', { type: 'radio', name: 'color', value, 'aria-label': label });
    return { input, el: h('label', { class: 'swatch', style: { '--c': value } }, input, h('span')) };
  });
  s.themes = [['auto', 'Automatico'], ['light', 'Chiaro'], ['dark', 'Scuro']].map(([value, label]) => {
    // Anteprima immediata: diventa definitiva con "Salva".
    const input = h('input', { type: 'radio', name: 'theme', value, onchange: () => window.duettoTheme.preview(value) });
    return { input, el: h('label', null, input, h('span', null, label)) };
  });
  s.push = h('div', { class: 'notify' });
  s.code = h('div', { class: 'invite' });
  s.error = h('p', { class: 'form-error', role: 'alert' });
  const save = h('button', { class: 'btn', type: 'submit' }, 'Salva');
  s.accountError = h('p', { class: 'form-error', role: 'alert' });
  // Chiede conferma, esegue e torna alla schermata giusta.
  const accountButton = (label, className, confirmFirst, action, done) => h('button', {
    class: className, type: 'button',
    onclick: async (e) => {
      const button = e.currentTarget;
      s.accountError.textContent = '';
      if (confirmFirst && !(await confirmFirst())) return;
      busy(button, async () => {
        await action();
        s.dialog.close();
        stopApp();
        await route();
        if (done) toast(done);
      }, (err) => { s.accountError.textContent = err.message; });
    },
  }, label);

  const account = h('div', { class: 'account' },
    s.accountError,
    store.mode === 'demo'
      ? accountButton('Ripristina i dati di esempio', 'link', null, () => store.signOut())
      : [
        accountButton('Esci da questo account', 'btn btn-quiet', confirmSignOut, signOut),
        accountButton("Abbandona l'agenda", 'btn btn-outline-danger', confirmLeave, leaveSpace, "Hai abbandonato l'agenda"),
      ]);

  const form = h('form', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      const name = s.name.value.trim();
      const color = s.swatches.find((sw) => sw.input.checked)?.input.value ?? data.me.color;
      if (!name) { s.error.textContent = 'Scrivi il tuo nome.'; return; }
      if (color === data.partner?.color) { s.error.textContent = `Quel colore è già di ${data.partner.name}.`; return; }
      window.duettoTheme.save(s.themes.find((t) => t.input.checked)?.input.value ?? 'auto');
      busy(save, async () => {
        await store.updateProfile({ name, color });
        s.dialog.close();
        toast('Impostazioni salvate');
        await refresh();
      }, (err) => { s.error.textContent = err.message; });
    },
  },
  h('h2', null, 'Impostazioni'),
  field('Il tuo nome', s.name),
  h('fieldset', { class: 'swatches' }, h('legend', null, 'Il tuo colore'), s.swatches.map((sw) => sw.el)),
  h('fieldset', { class: 'segmented' }, h('legend', null, 'Tema su questo telefono'), s.themes.map((t) => t.el)),
  s.push,
  h('a', { class: 'link widget-link', href: 'widget.html' }, 'Widget per la schermata Home (iPhone)'),
  s.code,
  s.error,
  h('div', { class: 'actions' }, h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => s.dialog.close() }, 'Annulla'), save),
  account);

  // Chiudendo senza salvare si torna al tema precedente.
  s.dialog = h('dialog', { class: 'sheet', onclose: () => window.duettoTheme.reset() }, form);
  els.settings = s;
  return s.dialog;
}

function openSettings() {
  const s = els.settings;
  s.name.value = data.me.name;
  for (const { input } of s.swatches) input.checked = input.value === data.me.color;
  for (const { input } of s.themes) input.checked = input.value === window.duettoTheme.saved();
  s.error.textContent = '';
  s.accountError.textContent = '';
  renderPush();
  s.code.replaceChildren();
  if (!data.partner) {
    s.code.append(
      h('p', null, 'Codice di invito'),
      h('strong', null, data.inviteCode),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => copy(data.inviteCode) }, 'Copia il codice'));
  }
  s.dialog.showModal();
}

// Sezione "Notifiche" delle impostazioni: vale solo per questo telefono.
async function renderPush(message = '') {
  const s = els.settings;
  const who = data.partner?.name ?? "l'altra persona";
  const state = store.mode === 'demo' ? 'demo' : await pushState(pushKey());
  const texts = {
    demo: 'Nella modalità prova le notifiche non sono disponibili.',
    'not-configured': 'Le notifiche non sono ancora configurate: vedi la guida, sezione "Notifiche".',
    'apple-home': "Su iPhone le notifiche funzionano con iOS 16.4 o successivo, aprendo Duetto dall'icona sulla schermata Home.",
    unsupported: 'Questo browser non può ricevere notifiche.',
    denied: 'Hai bloccato le notifiche di Duetto. Riattivale dalle impostazioni del telefono, poi torna qui.',
    on: `Attive su questo telefono: ti avvisiamo quando ${who} scrive una frase.`,
    off: `Ricevi un avviso quando ${who} scrive una frase. Nessun'altra notifica.`,
  };
  const action = (label, className, task) => h('button', {
    class: className, type: 'button',
    onclick: (e) => busy(e.currentTarget, async () => {
      await task();
      await renderPush();
    }, (err) => renderPush(err.message)),
  }, label);

  s.push.replaceChildren(
    h('p', { class: 'notify-title' }, 'Notifiche'),
    h('p', null, texts[state]),
    state === 'off' && action('Attiva le notifiche', 'btn', () => enablePush(store, pushKey())),
    state === 'on' && action('Disattiva', 'btn btn-quiet', () => disablePush(store)),
    message && h('p', { class: 'form-error', role: 'alert' }, message));
}

boot();
