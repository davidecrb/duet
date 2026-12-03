// Accesso ai dati. Due versioni con la stessa interfaccia:
// - cloud: Supabase (database + accesso + tempo reale)
// - prova: dati finti salvati sul telefono

import { toKey, addDays } from './dates.js';

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export async function createStore({ SUPABASE_URL, SUPABASE_KEY }) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return demoStore();
  let library;
  try {
    library = await import(SUPABASE_JS);
  } catch {
    throw new Error('Connessione assente. Controlla la rete e riprova.');
  }
  return cloudStore(library.createClient(SUPABASE_URL, SUPABASE_KEY));
}

const ERRORS = {
  'Invalid login credentials': 'Email o password non corretti.',
  'User already registered': 'Questa email ha già un account: premi "Ho già un account".',
  'Signups not allowed for this instance': 'Le nuove registrazioni sono disattivate.',
  'Email not confirmed': 'Email non confermata: vedi "Problemi comuni" nella guida.',
};

function friendly(error) {
  const message = error?.message ?? String(error);
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return new Error('Connessione assente. Controlla la rete e riprova.');
  }
  return new Error(ERRORS[message] ?? message);
}

function unwrap({ data, error }) {
  if (error) throw friendly(error);
  return data;
}

function cloudStore(sb) {
  let userId = null;

  // Supabase restituisce al massimo 1000 righe per richiesta.
  async function allEvents() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(await sb
        .from('events')
        .select('id, owner_id, title, start_date, end_date, start_time, end_time, together, notes, repeat, repeat_days, repeat_until, skip_dates')
        .order('start_date')
        .order('id')
        .range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  return {
    mode: 'cloud',

    async status() {
      const { session } = unwrap(await sb.auth.getSession());
      if (!session) return 'signed-out';
      userId = session.user.id;
      const profile = unwrap(await sb.from('profiles').select('id').eq('id', userId).maybeSingle());
      return profile ? 'ready' : 'needs-space';
    },

    async signIn(email, password) {
      unwrap(await sb.auth.signInWithPassword({ email, password }));
    },

    async signUp(email, password) {
      const data = unwrap(await sb.auth.signUp({ email, password }));
      if (!data.session) {
        throw new Error('Serve la conferma via email. Vedi "Problemi comuni" nella guida.');
      }
    },

    async signOut() {
      unwrap(await sb.auth.signOut({ scope: 'local' }));
    },

    async leaveSpace() {
      unwrap(await sb.rpc('leave_space'));
    },

    async createSpace(name) {
      unwrap(await sb.rpc('create_space', { p_name: name }));
    },

    async joinSpace(code, name) {
      unwrap(await sb.rpc('join_space', { p_code: code, p_name: name }));
    },

    async load() {
      const [profiles, space, events, notes] = await Promise.all([
        sb.from('profiles').select('id, display_name, color').then(unwrap),
        sb.from('spaces').select('invite_code').maybeSingle().then(unwrap),
        allEvents(),
        sb.from('messages')
          .select('id, author_id, body, created_at')
          .order('created_at', { ascending: false })
          .limit(100)
          .then(unwrap),
      ]);
      const people = profiles.map((p) => ({ id: p.id, name: p.display_name, color: p.color }));
      return {
        me: people.find((p) => p.id === userId),
        partner: people.find((p) => p.id !== userId) ?? null,
        inviteCode: space?.invite_code ?? null, // null se hai abbandonato da un altro dispositivo
        events,
        notes,
      };
    },

    async saveEvent(id, fields) {
      if (!id) {
        unwrap(await sb.from('events').insert(fields));
        return;
      }
      const changed = unwrap(await sb.from('events').update(fields).eq('id', id).select('id'));
      if (!changed.length) throw new Error('Questo impegno non esiste più o non puoi modificarlo.');
    },

    async deleteEvent(id) {
      unwrap(await sb.from('events').delete().eq('id', id));
    },

    async addNote(body) {
      unwrap(await sb.from('messages').insert({ body }));
    },

    async deleteNote(id) {
      unwrap(await sb.from('messages').delete().eq('id', id));
    },

    async updateProfile({ name, color }) {
      unwrap(await sb.from('profiles').update({ display_name: name, color }).eq('id', userId));
    },

    async savePushSubscription({ endpoint, keys }) {
      const result = await sb.rpc('save_push_subscription', {
        p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
      });
      if (result.error && /save_push_subscription/.test(result.error.message)) {
        throw new Error('Notifiche non ancora pronte nel database: esegui supabase/notifiche.sql (vedi guida).');
      }
      unwrap(result);
    },

    async deletePushSubscription(endpoint) {
      unwrap(await sb.rpc('delete_push_subscription', { p_endpoint: endpoint }));
    },

    // Chiama onChange quando l'altra persona (o tu da un altro dispositivo) cambia qualcosa.
    subscribe(onChange) {
      const channel = sb.channel('duetto');
      for (const table of ['events', 'messages', 'profiles']) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table }, onChange);
      }
      channel.subscribe((state) => state === 'SUBSCRIBED' && onChange());
      return () => sb.removeChannel(channel);
    },
  };
}

function demoStore() {
  const KEY = 'duetto-prova-2';

  function seed() {
    const now = new Date();
    const day = (n) => toKey(addDays(now, n));
    const event = (id, owner_id, title, from, start_time, end_time, extra = {}) => ({
      id, owner_id, title, start_date: day(from), end_date: day(from),
      start_time, end_time, together: false, notes: null,
      repeat: null, repeat_days: [], repeat_until: null, skip_dates: [], ...extra,
    });
    return {
      me: { id: 'me', name: 'Sam', color: '#2B59C3' },
      partner: { id: 'alex', name: 'Alex', color: '#BC4E0B' },
      inviteCode: 'PROVA123',
      events: [
        event('1', 'me', 'Palestra', 0, '18:00', '19:00'),
        event('2', 'alex', 'Riunione di lavoro', 0, '15:00', '17:30'),
        event('3', 'me', 'Cena dai tuoi', 0, '20:30', null, { together: true }),
        event('4', 'alex', 'Dentista', 1, '09:15', '10:00'),
        event('5', 'me', 'Weekend al lago', 4, null, null, { together: true, end_date: day(5) }),
        event('6', 'me', 'Revisione auto', 8, '08:30', '09:30'),
        event('7', 'alex', 'Corso di ceramica', -3, '19:00', '21:00'),
        event('8', 'alex', 'Corso di ceramica', 11, '19:00', '21:00'),
        event('9', 'alex', 'Lavoro', -30, '09:00', '18:00', { repeat: 'weekly', repeat_days: [1, 2, 3, 4, 5] }),
        event('10', 'me', 'Compleanno di Alex', 6, null, null, { together: true, repeat: 'yearly' }),
      ],
      notes: [
        { id: 'a', author_id: 'alex', body: 'Stasera cucino io. Porta solo il pane!', created_at: new Date(now - 25 * 60000).toISOString() },
        { id: 'b', author_id: 'me', body: 'In bocca al lupo per la riunione', created_at: new Date(now - 3 * 3600000).toISOString() },
        { id: 'c', author_id: 'alex', body: 'Ricordati le chiavi di riserva', created_at: new Date(now - 26 * 3600000).toISOString() },
      ],
    };
  }

  let state;
  try {
    state = JSON.parse(localStorage.getItem(KEY));
  } catch {
    state = null;
  }
  state ??= seed();

  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // memoria non disponibile: i dati restano fino alla chiusura
    }
  };
  const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return {
    mode: 'demo',
    async status() { return 'ready'; },
    async load() { return structuredClone(state); },
    async saveEvent(id, fields) {
      if (id) Object.assign(state.events.find((e) => e.id === id), fields);
      else state.events.push({ id: newId(), owner_id: state.me.id, ...fields });
      save();
    },
    async deleteEvent(id) {
      state.events = state.events.filter((e) => e.id !== id);
      save();
    },
    async addNote(body) {
      state.notes.unshift({ id: newId(), author_id: state.me.id, body, created_at: new Date().toISOString() });
      save();
    },
    async deleteNote(id) {
      state.notes = state.notes.filter((n) => n.id !== id);
      save();
    },
    async updateProfile({ name, color }) {
      Object.assign(state.me, { name, color });
      save();
    },
    async signOut() {
      state = seed();
      save();
    },
    subscribe() { return () => {}; },
  };
}
