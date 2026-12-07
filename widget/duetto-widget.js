// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: calendar-alt;

// Duetto: widget per la schermata Home di iPhone (app gratuita Scriptable).
// Mostra i prossimi impegni di tutti e due, con il colore di chi li ha creati.
// La prima volta aprilo dentro Scriptable: chiede email e password di Duetto.
// La password NON viene salvata: resta solo il "gettone" di accesso, nel Portachiavi.

const SUPABASE_URL = '__SUPABASE_URL__';
const SUPABASE_KEY = '__SUPABASE_KEY__';
const APP_URL = '__APP_URL__';

const TOKEN_KEY = 'duetto.refresh_token';
const CACHE_FILE = 'duetto-widget.json';

/* ---------- accesso a Supabase ---------- */

async function call(path, { method = 'GET', body, token } = {}) {
  const req = new Request(`${SUPABASE_URL}${path}`);
  req.method = method;
  // Le intestazioni vanno assegnate tutte insieme: Scriptable ne fa una copia,
  // quindi aggiungerne una dopo (req.headers.X = ...) non ha effetto.
  const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  req.headers = headers;
  if (body) req.body = JSON.stringify(body);
  req.timeoutInterval = 15;
  const data = await req.loadJSON();
  const status = req.response.statusCode;
  if (status >= 400) {
    const err = new Error(data?.msg || data?.message || data?.error_description || `Errore ${status}`);
    err.status = status;
    throw err;
  }
  return data;
}

function saveSession(session) {
  Keychain.set(TOKEN_KEY, session.refresh_token);
  return session;
}

async function signIn() {
  const alert = new Alert();
  alert.title = 'Accedi a Duetto';
  alert.message = 'Le stesse credenziali dell\'app. La password non viene salvata.';
  alert.addTextField('Email');
  alert.addSecureTextField('Password');
  alert.addAction('Accedi');
  alert.addCancelAction('Annulla');
  if ((await alert.presentAlert()) === -1) return null;
  const email = alert.textFieldValue(0).trim();
  const password = alert.textFieldValue(1);
  return saveSession(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
}

// Il gettone si rinnova a ogni aggiornamento del widget.
async function session() {
  if (!Keychain.contains(TOKEN_KEY)) return null;
  try {
    return saveSession(await call('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: { refresh_token: Keychain.get(TOKEN_KEY) },
    }));
  } catch (err) {
    // Gettone scaduto o revocato (es. "Esci da questo account" su tutti i dispositivi).
    if (err.status === 400 && /refresh token/i.test(err.message)) Keychain.remove(TOKEN_KEY);
    throw err;
  }
}

async function loadData(auth) {
  const token = auth.access_token;
  const today = toKey(new Date());
  const [profiles, events] = await Promise.all([
    call('/rest/v1/profiles?select=id,display_name,color', { token }),
    call(`/rest/v1/events?select=id,owner_id,title,start_date,end_date,start_time,end_time,together,repeat,repeat_days,repeat_until,skip_dates&or=(end_date.gte.${today},repeat.not.is.null)`, { token }),
  ]);
  const me = profiles.find((p) => p.id === auth.user.id);
  if (!me) throw new Error('Non fai ancora parte di un\'agenda: apri Duetto.');
  return { me, partner: profiles.find((p) => p.id !== me.id) ?? null, events, at: new Date().toISOString() };
}

/* ---------- date e ripetizioni (come dates.js dell'app) ---------- */

const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const shiftKey = (key, n) => { const d = fromKey(key); d.setDate(d.getDate() + n); return toKey(d); };
const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);
const hhmm = (t) => (t ? t.slice(0, 5) : '');
const weekdayOf = (d) => ((d.getDay() + 6) % 7) + 1;
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
const sameDayOfMonth = (d, s) => d.getDate() === s.getDate()
  || (s.getDate() > lastDay(d.getFullYear(), d.getMonth()) && d.getDate() === lastDay(d.getFullYear(), d.getMonth()));
const repeatDays = (ev) => (ev.repeat_days?.length ? ev.repeat_days : [weekdayOf(fromKey(ev.start_date))]);

function startsOn(ev, key) {
  if (!ev.repeat) return key === ev.start_date;
  if (key < ev.start_date || (ev.repeat_until && key > ev.repeat_until)) return false;
  if (ev.skip_dates?.includes(key)) return false;
  const d = fromKey(key);
  const s = fromKey(ev.start_date);
  if (ev.repeat === 'daily') return true;
  if (ev.repeat === 'weekly') return repeatDays(ev).includes(weekdayOf(d));
  if (ev.repeat === 'monthly') return sameDayOfMonth(d, s);
  if (ev.repeat === 'yearly') return d.getMonth() === s.getMonth() && sameDayOfMonth(d, s);
  return false;
}

function upcoming(events, limit) {
  const now = new Date();
  const today = toKey(now);
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const live = (ev) => ev.end_date > today || (ev.end_date === today && !(ev.end_time && hhmm(ev.end_time) <= clock));
  const next = (ev) => {
    if (!ev.repeat) return live(ev) ? ev : null;
    const length = daysBetween(ev.start_date, ev.end_date);
    let key = shiftKey(today, -length);
    if (key < ev.start_date) key = ev.start_date;
    for (let i = 0; i < 800; i += 1, key = shiftKey(key, 1)) {
      if (ev.repeat_until && key > ev.repeat_until) return null;
      if (startsOn(ev, key)) {
        const occ = { ...ev, start_date: key, end_date: shiftKey(key, length) };
        if (live(occ)) return occ;
      }
    }
    return null;
  };
  const sortTime = (ev, day) => (ev.start_date === day ? hhmm(ev.start_time) : '');
  return events.map(next).filter(Boolean)
    .map((event) => ({ day: event.start_date > today ? event.start_date : today, event }))
    .sort((a, b) => a.day.localeCompare(b.day) || sortTime(a.event, a.day).localeCompare(sortTime(b.event, b.day)))
    .slice(0, limit);
}

const dayFormat = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
function dayLabel(key) {
  const today = toKey(new Date());
  if (key === today) return 'Oggi';
  if (key === shiftKey(today, 1)) return 'Domani';
  return dayFormat.format(fromKey(key)).replace('.', '');
}

function timeLabel(ev, day) {
  if (!ev.start_time) return 'Tutto il giorno';
  if (ev.start_date !== day) return 'In corso';
  return hhmm(ev.start_time);
}

/* ---------- aspetto ---------- */

const ink = Color.dynamic(new Color('#1b2030'), new Color('#eceef6'));
const muted = Color.dynamic(new Color('#697086'), new Color('#9aa1ba'));

// Come nell'app: sul fondo scuro i colori personali vengono schiariti.
function personColor(hex) {
  const lift = (c) => {
    const n = parseInt(c.slice(1), 16);
    const mix = (v) => Math.round(v + (255 - v) * 0.32);
    return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  return Color.dynamic(new Color(hex), new Color(lift(hex)));
}

function background(widget) {
  const g = new LinearGradient();
  g.colors = [Color.dynamic(new Color('#ffffff'), new Color('#1c2033')), Color.dynamic(new Color('#f1f3f9'), new Color('#121526'))];
  g.locations = [0, 1];
  widget.backgroundGradient = g;
}

function marker(stack, data, ev) {
  const bar = stack.addStack();
  bar.size = new Size(4, 30);
  bar.cornerRadius = 2;
  const owner = ev.owner_id === data.me.id ? data.me : data.partner ?? data.me;
  if (ev.together && data.partner) {
    const g = new LinearGradient();
    g.colors = [personColor(data.me.color), personColor(data.partner.color)];
    g.locations = [0, 1];
    bar.backgroundGradient = g;
  } else {
    bar.backgroundColor = personColor(owner.color);
  }
}

function header(widget, title) {
  const row = widget.addStack();
  row.centerAlignContent();
  const name = row.addText(title);
  name.font = Font.semiboldSystemFont(13);
  name.textColor = muted;
  row.addSpacer();
  return row;
}

function build(data, { stale = false } = {}) {
  const family = config.widgetFamily ?? 'medium';
  const limit = family === 'large' ? 7 : family === 'small' ? 2 : 3;
  const widget = new ListWidget();
  background(widget);
  widget.setPadding(14, 16, 12, 16);
  widget.url = APP_URL;
  widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  const top = header(widget, 'Prossimi impegni');
  if (stale) {
    const s = top.addText('non aggiornato');
    s.font = Font.systemFont(11);
    s.textColor = muted;
  }
  widget.addSpacer(8);

  const items = upcoming(data.events, limit);
  if (!items.length) {
    const empty = widget.addText('Nessun impegno in arrivo.');
    empty.font = Font.systemFont(14);
    empty.textColor = muted;
  }
  items.forEach(({ day, event }, i) => {
    if (i) widget.addSpacer(6);
    const row = widget.addStack();
    row.centerAlignContent();
    marker(row, data, event);
    row.addSpacer(10);
    const col = row.addStack();
    col.layoutVertically();
    const title = col.addText(event.title);
    title.font = Font.semiboldSystemFont(family === 'small' ? 13 : 15);
    title.textColor = ink;
    title.lineLimit = 1;
    const when = col.addText(`${dayLabel(day)} · ${timeLabel(event, day)}`);
    when.font = Font.systemFont(12);
    when.textColor = muted;
    when.lineLimit = 1;
    row.addSpacer();
  });
  widget.addSpacer();
  return widget;
}

function message(text) {
  const widget = new ListWidget();
  background(widget);
  widget.setPadding(14, 16, 14, 16);
  widget.url = APP_URL;
  header(widget, 'Duetto');
  widget.addSpacer(6);
  const t = widget.addText(text);
  t.font = Font.systemFont(14);
  t.textColor = ink;
  widget.addSpacer();
  return widget;
}

/* ---------- avvio ---------- */

const files = FileManager.local();
const cachePath = files.joinPath(files.documentsDirectory(), CACHE_FILE);

async function main() {
  if (SUPABASE_URL.startsWith('__')) return message('Script incompleto: copialo di nuovo dalla pagina Widget di Duetto.');

  let auth = null;
  try {
    auth = await session();
    if (!auth && !config.runsInWidget) auth = await signIn();
    if (!auth) return message('Apri questo script in Scriptable per accedere.');
    const data = await loadData(auth);
    files.writeString(cachePath, JSON.stringify(data));
    return build(data);
  } catch (err) {
    // Senza rete: mostra l'ultima versione salvata.
    if (auth !== null || Keychain.contains(TOKEN_KEY)) {
      if (files.fileExists(cachePath)) return build(JSON.parse(files.readString(cachePath)), { stale: true });
    }
    if (!config.runsInWidget) {
      const a = new Alert();
      a.title = 'Duetto';
      a.message = err.message;
      a.addAction('OK');
      await a.presentAlert();
    }
    return message(Keychain.contains(TOKEN_KEY) ? 'Impossibile aggiornare.' : 'Accesso scaduto: apri lo script in Scriptable.');
  }
}

const widget = await main();
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
