// Notifiche push su questo telefono: arrivano solo quando l'altra persona scrive una frase.
// L'invio parte dal database (supabase/notifiche.sql), non da qui.

const b64ToBytes = (text) => {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function registration() {
  return navigator.serviceWorker.getRegistration();
}

async function currentSubscription() {
  return (await registration())?.pushManager.getSubscription() ?? null;
}

// Stato su questo telefono: 'off' | 'on' | 'denied' | 'unsupported' | 'apple-home' | 'not-configured'
export async function pushState(publicKey) {
  if (!publicKey) return 'not-configured';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isApple() ? 'apple-home' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  return (await currentSubscription()) ? 'on' : 'off';
}

const sameKey = (sub, key) => {
  const current = sub.options?.applicationServerKey;
  if (!current) return true;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((v, i) => v === key[i]);
};

export async function enablePush(store, publicKey) {
  // Va chiesto subito, dentro il tocco sul pulsante (iPhone lo richiede).
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifiche bloccate: riattivale dalle impostazioni del telefono.'
      : 'Notifiche non attivate.');
  }
  const reg = await navigator.serviceWorker.ready;
  const key = b64ToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe(); // la chiave è cambiata: serve una nuova iscrizione
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await store.savePushSubscription(sub.toJSON());
}

export async function disablePush(store) {
  const sub = await currentSubscription();
  if (!sub) return;
  try {
    await store.deletePushSubscription(sub.endpoint);
  } finally {
    await sub.unsubscribe();
  }
}

// All'apertura: se le notifiche sono attive, ricorda al database questo telefono
// (l'indirizzo può cambiare nel tempo). Non chiede mai permessi.
export async function refreshPush(store, publicKey) {
  if ((await pushState(publicKey)) !== 'on') return;
  const sub = await currentSubscription();
  if (sub && sameKey(sub, b64ToBytes(publicKey))) await store.savePushSubscription(sub.toJSON());
}
