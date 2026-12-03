// Duetto: invio delle notifiche push (Supabase Edge Function "duetto-notifiche").
//
// La chiama il database (supabase/notifiche.sql) ogni volta che qualcuno scrive
// una frase. Riceve il nome di chi ha scritto, la frase e i telefoni dell'altra
// persona, e manda la notifica a ciascun telefono con il protocollo Web Push.
// Nessuna libreria esterna: solo le funzioni crittografiche standard (WebCrypto).
//
// Segreti richiesti (Edge Functions > Secrets):
//   DUETTO_SEGRETO     lo stesso valore salvato nel database
//   VAPID_PUBLIC_KEY   chiave pubblica (la stessa di config.js)
//   VAPID_PRIVATE_KEY  chiave privata (non va MAI nel codice dell'app)
//   VAPID_SUBJECT      mailto:la-tua@email.it

type Subscription = { endpoint: string; p256dh: string; auth: string };

const enc = new TextEncoder();
// Per TypeScript: i byte vanno bene come input di WebCrypto e fetch.
const bytes = (u: Uint8Array) => u as BufferSource;

function b64urlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', bytes(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: bytes(salt), info: bytes(info) }, key, length * 8);
  return new Uint8Array(bits);
}

// Cifratura del contenuto (RFC 8291, "aes128gcm"): solo il telefono può leggerlo.
export async function encrypt(payload: Uint8Array, sub: Subscription): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('chiavi del telefono non valide');

  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const peer = await crypto.subtle.importKey('raw', bytes(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', bytes(cek), 'AES-GCM', false, ['encrypt']);
  const plain = concat(payload, new Uint8Array([2])); // 2 = ultimo (e unico) blocco
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bytes(nonce) }, key, bytes(plain)));

  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

// Firma VAPID (RFC 8292): dice al servizio push che la notifica arriva da Duetto.
export async function vapidHeader(endpoint: string, publicKey: string, privateKey: string, subject: string) {
  const pub = b64urlDecode(publicKey);
  if (pub.length !== 65) throw new Error('VAPID_PUBLIC_KEY non valida');
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: privateKey,
    x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);

  const part = (obj: unknown) => b64urlEncode(enc.encode(JSON.stringify(obj)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(enc.encode(unsigned))));
  return `vapid t=${unsigned}.${b64urlEncode(signature)}, k=${publicKey}`;
}

async function send(sub: Subscription, payload: Uint8Array, vapid: { pub: string; priv: string; subject: string }) {
  const response = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapid.pub, vapid.priv, vapid.subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(24 * 3600), // se il telefono è spento, la notifica aspetta fino a un giorno
      Urgency: 'high',
    },
    body: bytes(await encrypt(payload, sub)),
  });
  await response.body?.cancel();
  return response.status;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const validSub = (s: Subscription) =>
  s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') && s.endpoint.length <= 1000
  && typeof s.p256dh === 'string' && typeof s.auth === 'string';

export async function handle(request: Request): Promise<Response> {
  const secret = Deno.env.get('DUETTO_SEGRETO');
  const vapid = {
    pub: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    priv: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
    subject: Deno.env.get('VAPID_SUBJECT') ?? '',
  };
  if (!secret || !vapid.pub || !vapid.priv || !vapid.subject) {
    return json({ error: 'Mancano dei segreti: DUETTO_SEGRETO, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT' }, 500);
  }
  if (request.method !== 'POST' || request.headers.get('x-duetto-segreto') !== secret) {
    return json({ error: 'Non autorizzato' }, 401);
  }

  let input: { title?: unknown; body?: unknown; subscriptions?: unknown };
  try {
    input = await request.json();
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }
  const subs = Array.isArray(input.subscriptions) ? input.subscriptions.filter(validSub).slice(0, 10) : [];
  const payload = enc.encode(JSON.stringify({
    title: String(input.title ?? 'Duetto').slice(0, 60),
    body: String(input.body ?? '').slice(0, 300),
  }));

  const results = await Promise.allSettled(subs.map((s) => send(s, payload, vapid)));
  const report = results.map((r, i) => ({
    endpoint: new URL(subs[i].endpoint).host,
    status: r.status === 'fulfilled' ? r.value : String(r.reason),
  }));
  console.log('Duetto: notifiche inviate', JSON.stringify(report));
  return json({ sent: report });
}

Deno.serve(handle);
