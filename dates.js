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

export const eventsOn = (events, key) =>
  events
    .filter((ev) => ev.start_date <= key && ev.end_date >= key)
    .sort((a, b) => sortKey(a, key).localeCompare(sortKey(b, key)) || a.title.localeCompare(b.title));

// I prossimi impegni da oggi, ciascuno una volta sola: [{ day, event }].
export function upcoming(events, now = new Date(), limit = 5) {
  const today = toKey(now);
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const finished = (ev) => ev.end_date === today && ev.end_time && hhmm(ev.end_time) <= clock;
  return events
    .filter((ev) => ev.end_date >= today && !finished(ev))
    .map((event) => ({ day: event.start_date > today ? event.start_date : today, event }))
    .sort((a, b) => a.day.localeCompare(b.day) || sortKey(a.event, a.day).localeCompare(sortKey(b.event, b.day)))
    .slice(0, limit);
}
