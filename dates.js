// Date "di calendario": stringhe AAAA-MM-GG nell'ora locale del telefono.

const pad = (n) => String(n).padStart(2, '0');

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

// Le settimane (da lunedì) che coprono il mese: 28, 35 o 42 giorni.
export function monthGrid(month) {
  const first = startOfMonth(month);
  const lead = (first.getDay() + 6) % 7;
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((lead + length) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => addDays(first, i - lead));
}

export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const longDay = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const monthName = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
export const formatDay = (d) => capitalize(longDay.format(d));
export const formatMonth = (d) => capitalize(monthName.format(d));

export function dayHeading(key, now = new Date()) {
  if (key === toKey(now)) return 'Oggi';
  if (key === toKey(addDays(now, 1))) return 'Domani';
  return formatDay(fromKey(key));
}

export function relativeTime(iso, now = new Date()) {
  const seconds = Math.round((new Date(iso) - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat('it', { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return 'adesso';
  if (Math.abs(seconds) < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  return rtf.format(Math.round(seconds / 86400), 'day');
}

const hhmm = (t) => (t ? t.slice(0, 5) : '');

// Che orario mostrare per un impegno in un certo giorno.
export function timeLabel(ev, key) {
  if (!ev.start_time) return { main: 'Tutto il giorno', sub: '' };
  if (ev.start_date === ev.end_date) return { main: hhmm(ev.start_time), sub: hhmm(ev.end_time) };
  if (key === ev.start_date) return { main: hhmm(ev.start_time), sub: '' };
  if (key === ev.end_date && ev.end_time) return { main: `fino alle ${hhmm(ev.end_time)}`, sub: '' };
  return { main: 'Tutto il giorno', sub: '' };
}

const sortKey = (ev, key) => (ev.start_date === key ? hhmm(ev.start_time) : '');

/* ---------- impegni ricorrenti ---------- */
// Un impegno ricorrente è salvato una volta sola. "repeat" dice come si ripete:
//   daily   ogni giorno
//   weekly  ogni settimana, nei giorni repeat_days (1 = lunedì ... 7 = domenica;
//           vuoto = lo stesso giorno della settimana dell'inizio)
//   monthly ogni mese, lo stesso giorno (31 → ultimo giorno nei mesi più corti)
//   yearly  ogni anno, lo stesso giorno (29 febbraio → 28 negli anni non bisestili)
// repeat_until (facoltativo) è l'ultimo giorno in cui può cominciare una ripetizione.
// skip_dates sono i giorni tolti (o modificati a parte) dalla serie.

export const shiftKey = (key, n) => toKey(addDays(fromKey(key), n));
export const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);
const weekdayOf = (d) => ((d.getDay() + 6) % 7) + 1;
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
const sameDayOfMonth = (d, s) =>
  d.getDate() === s.getDate()
  || (s.getDate() > lastDay(d.getFullYear(), d.getMonth()) && d.getDate() === lastDay(d.getFullYear(), d.getMonth()));

export const WEEKDAYS = [[1, 'L', 'lunedì'], [2, 'M', 'martedì'], [3, 'M', 'mercoledì'], [4, 'G', 'giovedì'], [5, 'V', 'venerdì'], [6, 'S', 'sabato'], [7, 'D', 'domenica']];
export const WORK_WEEK = [1, 2, 3, 4, 5];

export const repeatDaysOf = (ev) => (ev.repeat_days?.length ? ev.repeat_days : [weekdayOf(fromKey(ev.start_date))]);

// Una ripetizione dell'impegno comincia in questo giorno?
export function startsOn(ev, key) {
  if (!ev.repeat) return key === ev.start_date;
  if (key < ev.start_date || (ev.repeat_until && key > ev.repeat_until)) return false;
  if (ev.skip_dates?.includes(key)) return false;
  const d = fromKey(key);
  const s = fromKey(ev.start_date);
  switch (ev.repeat) {
    case 'daily': return true;
    case 'weekly': return repeatDaysOf(ev).includes(weekdayOf(d));
    case 'monthly': return sameDayOfMonth(d, s);
    case 'yearly': return d.getMonth() === s.getMonth() && sameDayOfMonth(d, s);
    default: return false;
  }
}

// La ripetizione che comincia in "key": stesse informazioni, date spostate.
// "series" punta all'impegno salvato, "occurrence" al giorno della ripetizione.
function occurrence(ev, key) {
  if (!ev.repeat) return ev;
  return { ...ev, start_date: key, end_date: shiftKey(key, daysBetween(ev.start_date, ev.end_date)), occurrence: key, series: ev };
}

// L'impegno (o la sua ripetizione) che copre il giorno "key", se c'è.
function coveringOn(ev, key) {
  if (!ev.repeat) return ev.start_date <= key && ev.end_date >= key ? ev : null;
  const length = daysBetween(ev.start_date, ev.end_date);
  for (let back = 0; back <= length; back += 1) {
    const start = shiftKey(key, -back);
    if (startsOn(ev, start)) return occurrence(ev, start);
  }
  return null;
}

const shortRepeat = { daily: 'ogni giorno', monthly: 'ogni mese', yearly: 'ogni anno' };
export function repeatShort(ev) {
  if (ev.repeat !== 'weekly') return shortRepeat[ev.repeat] ?? '';
  const days = repeatDaysOf(ev);
  if (days.join() === WORK_WEEK.join()) return 'lun-ven';
  if (days.length === 1) return `ogni ${WEEKDAYS[days[0] - 1][2]}`;
  return `ogni ${days.map((n) => WEEKDAYS[n - 1][2].slice(0, 3)).join(', ')}`;
}

export const eventsOn = (events, key) =>
  events
    .map((ev) => coveringOn(ev, key))
    .filter(Boolean)
    .sort((a, b) => sortKey(a, key).localeCompare(sortKey(b, key)) || a.title.localeCompare(b.title));

// I prossimi impegni da oggi, ciascuno una volta sola: [{ day, event }].
// Per i ricorrenti conta solo la prossima ripetizione.
export function upcoming(events, now = new Date(), limit = 5) {
  const today = toKey(now);
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const live = (ev) => ev.end_date > today || (ev.end_date === today && !(ev.end_time && hhmm(ev.end_time) <= clock));

  const next = (ev) => {
    if (!ev.repeat) return live(ev) ? ev : null;
    let key = shiftKey(today, -daysBetween(ev.start_date, ev.end_date));
    if (key < ev.start_date) key = ev.start_date;
    for (let i = 0; i < 800; i += 1, key = shiftKey(key, 1)) {
      if (ev.repeat_until && key > ev.repeat_until) return null;
      if (startsOn(ev, key)) {
        const occ = occurrence(ev, key);
        if (live(occ)) return occ;
      }
    }
    return null;
  };

  return events
    .map(next)
    .filter(Boolean)
    .map((event) => ({ day: event.start_date > today ? event.start_date : today, event }))
    .sort((a, b) => a.day.localeCompare(b.day) || sortKey(a.event, a.day).localeCompare(sortKey(b.event, b.day)))
    .slice(0, limit);
}
