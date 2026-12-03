# Duetto: agenda condivisa per due

Un'app web installabile (PWA) per Android e iPhone. Ognuno la usa sul proprio telefono e vede in tempo reale gli impegni di entrambi.

## Cosa fa (versione 1)

**Home**
- La tua frase per l'altra persona, e la sua in grande in cima alla pagina.
- Le frasi precedenti (puoi eliminare le tue).
- I prossimi impegni di tutti e due.

**Agenda**
- Calendario mensile: in ogni giorno la lineetta sopra sei tu, quella sotto è l'altra persona.
- Filtri Tutti / Tu / Nome.
- Impegni con orario, a giornata intera o su più giorni, con note.
- "Solo mio": lo modifica solo chi lo ha creato. "Di entrambi": lo modificate tutti e due.

**Impostazioni**
- Nome e colore personale: Blu, Arancio, Verde, Prugna, Burgundy.
- Tema Automatico (segue il telefono), Chiaro o Scuro. La scelta vale solo per il telefono su cui la fai.
- **Esci da questo account** (con conferma): i dati restano salvati.
- **Abbandona l'agenda** (con conferma, non si può annullare): vedi sotto.

### Cosa succede se abbandoni l'agenda

- I tuoi impegni "Solo mio" e le tue frasi vengono cancellati.
- Gli impegni "Di entrambi" restano alla persona che rimane.
- Il codice di invito cambia. Chi entra con il nuovo codice vede gli impegni, ma non le frasi scritte prima dell'abbandono.
- Il tuo account resta: puoi creare un'altra agenda o entrare in una con un codice.
- Se eri l'unica persona, l'agenda viene cancellata del tutto.
- Per far entrare una persona **senza account** devi riattivare per un momento **Allow new users to sign up** in Supabase.

## Com'è fatta

| Parte | Strumento |
|---|---|
| App | HTML, CSS e JavaScript, senza compilazione |
| Database, accesso, tempo reale | [Supabase](https://supabase.com) (open source, anche installabile su un proprio server) |
| Pubblicazione | GitHub Pages (servizio gratuito; i file funzionano su qualsiasi hosting statico con HTTPS) |

---

## Installazione

Si fa una volta sola, da computer, in circa 30 minuti.

### 0. (Facoltativo) Prima prova l'app

Finché `config.js` è vuoto, l'app parte in **modalità prova** con dati di esempio. Puoi quindi fare subito il passo 2, saltando la modifica di `config.js`, e guardarla sul telefono.

Sul computer, in alternativa, apri un terminale nella cartella, esegui `python3 -m http.server` e visita `http://localhost:8000`. Aprire `index.html` con un doppio clic non funziona.

### 1. Crea il database (Supabase)

1. Registrati su [supabase.com](https://supabase.com) e crea un **New project**. Scegli una regione europea e conserva la password del database. Lascia attiva la **Data API**.
2. Apri **SQL Editor**, incolla tutto il contenuto di `supabase/schema.sql` e premi **Run**. Deve terminare senza errori.
3. Vai in **Authentication → Sign In / Providers**, apri **Email**, disattiva **Confirm email** e salva. Fallo *prima* di creare gli account: il servizio email incluso in Supabase non spedisce a indirizzi esterni al tuo team.
4. Copia due valori:
   - **Project URL** (`https://xxxx.supabase.co`)
   - **Publishable key** (`sb_publishable_...`)

   Li trovi con il pulsante **Connect** in alto, oppure nelle impostazioni del progetto, alla voce **API Keys**.

> Non usare mai la chiave **secret** o **service_role** nell'app.

### 2. Metti l'app online (GitHub Pages)

1. Crea un account su [github.com](https://github.com), poi **New repository** → nome `duetto` → **Public**.
2. Nella pagina del repository vuoto scegli **uploading an existing file**. Trascina **il contenuto** della cartella `duetto` (non la cartella stessa), comprese `fonts`, `icons` e `supabase`. Premi **Commit changes**.
3. Apri `config.js` su GitHub, premi la matita, incolla i due valori tra gli apici e salva:
   ```js
   export const SUPABASE_URL = 'https://xxxx.supabase.co';
   export const SUPABASE_KEY = 'sb_publishable_...';
   ```
4. Vai in **Settings → Pages**. In **Source** scegli **Deploy from a branch**, ramo **main**, cartella **/ (root)**, poi **Save**.
5. Dopo un paio di minuti l'app è su `https://TUONOME.github.io/duetto/`. Manda il link all'altra persona.

### 3. Installa su Android

1. Apri il link in **Chrome**.
2. Menu **⋮** → **Aggiungi a schermata Home** → **Installa**. (A volte Chrome lo propone da solo.)
3. Apri Duetto dalla nuova icona.

### 4. Installa su iPhone

1. Apri il link in **Safari**.
2. Tocca il pulsante del menu accanto all'indirizzo, poi **Condividi** (in alcune disposizioni di Safari c'è direttamente l'icona Condividi).
3. Scorri e tocca **Aggiungi alla schermata Home**. Se non la vedi, cerca tra le altre opzioni o in **Modifica azioni**.
4. Lascia attivo **Apri come app web** e tocca **Aggiungi**.
5. Apri Duetto dalla nuova icona.

Le voci dei menu possono cambiare leggermente tra versioni di Android e iOS. Non serve alcun App Store né un account sviluppatore.

### 5. Collegate i due telefoni

Fatelo **dall'app installata**: su iPhone l'accesso fatto in Safari non passa all'app.

1. Prima persona: **Non hai un account? Crealo** → email e password → nome → **Crea la nostra agenda**. Compare un codice di 8 caratteri.
2. Seconda persona: crea il proprio account → nome → inserisce il codice → **Entra con il codice**.
3. Quando siete entrati tutti e due, in Supabase vai in **Authentication → Sign In / Providers** e disattiva **Allow new users to sign up**. Così nessun altro può registrarsi.

---

## Aggiornare da una versione precedente

1. Se avevi già eseguito `schema.sql` prima dell'arrivo di "Abbandona l'agenda": in Supabase, **SQL Editor**, esegui una volta `supabase/aggiornamento-abbandona.sql`. Non cancella dati. Se risponde che la colonna `board_since` esiste già, l'avevi già eseguito.
2. Su GitHub carica i file nuovi, **senza sovrascrivere il tuo `config.js`**.
3. Chiudi e riapri l'app su entrambi i telefoni.

---

## Privacy e sicurezza

- Il repository è pubblico: tutti possono leggere il **codice**, non i vostri **dati**. URL e chiave publishable sono pensati per stare in chiaro.
- Le regole in `schema.sql` permettono a ciascuno di leggere solo la propria agenda, con al massimo due persone.
- I dati **non** sono cifrati end-to-end: chi amministra il progetto Supabase (tu) può leggere tutto dal pannello. È giusto che l'altra persona lo sappia.

## Costi e manutenzione

- Per due persone bastano i piani gratuiti.
- Supabase **mette in pausa i progetti gratuiti poco usati per una settimana**. Arriva un'email di avviso e il progetto si riattiva dal pannello (entro un anno).
- Per aggiornare l'app, sostituisci i file su GitHub **senza sovrascrivere il tuo `config.js`**, poi chiudi e riapri l'app.

## Problemi comuni

| Cosa vedi | Cosa fare |
|---|---|
| "Serve la conferma via email" o "Email non confermata" | Disattiva **Confirm email** (passo 1.3), elimina l'utente in **Authentication → Users** e registralo di nuovo. |
| Errori che citano `profiles`, "schema cache" o "permission denied" | Lo script `schema.sql` non è stato eseguito per intero. |
| "Connessione assente" con internet funzionante | Controlla URL e chiave in `config.js` e che il progetto Supabase non sia in pausa. |
| Compare ancora la modalità prova | `config.js` è vuoto, oppure GitHub non ha ancora pubblicato la modifica: attendi qualche minuto. |
| Password dimenticata | Nella versione 1 non c'è il recupero. In SQL Editor: `update auth.users set encrypted_password = extensions.crypt('NuovaPassword', extensions.gen_salt('bf')) where email = 'tua@email.it';` Non eliminare l'utente: perderesti i suoi impegni e frasi. |

## Limiti della versione 1

- Nessuna **notifica push**: le frasi nuove si vedono aprendo l'app.
- Nessun impegno **ricorrente**.
- Senza rete si apre l'interfaccia, ma i dati non si caricano.
- Gli orari sono quelli "da orologio", senza gestione dei fusi.
- Nessuna importazione da Google Calendar o Apple Calendar.

## File

| File | Contenuto |
|---|---|
| `index.html`, `styles.css` | Pagina e aspetto |
| `app.js` | Schermate Home e Agenda |
| `store.js` | Dati: Supabase oppure modalità prova |
| `dates.js` | Calcoli sulle date |
| `theme.js` | Tema chiaro e scuro |
| `config.js` | I tuoi valori Supabase |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installazione sul telefono |
| `supabase/schema.sql` | Database e regole di accesso (installazione nuova) |
| `supabase/aggiornamento-abbandona.sql` | Solo per aggiornare un database già creato |

## Licenze

Codice dell'app: MIT (`LICENSE`). Carattere DM Sans: SIL Open Font License (`fonts/OFL.txt`). Alla prima apertura in modalità cloud l'app scarica la libreria `supabase-js` dal CDN jsDelivr.
