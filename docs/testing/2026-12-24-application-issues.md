# RepoPeek 0.4.10 · Problemi applicativi del 24 dicembre 2026

Verifiche sulla base `a5866d3271d6405f2bfc2ba6586975cd19b57921`, invariata nelle parti applicative. Tutte le riproduzioni impiegano dati fittizi, profili effimeri e remoti locali. Nessuna correzione al prodotto. Per ripetere usare l'[ambiente isolato](../../tests/campaign/README.md).

## 1. Alta · Il consenso al push rimane valido se cambia il percorso del remoto

**Impatto.** Se la configurazione Git cambia mentre la conferma è aperta, il commit può arrivare a una destinazione diversa da quella esaminata. La prova non implica che siano avvenuti invii errati su progetti reali.

**Riproduzione.** Due riscontri diretti con il driver e una [prova autonoma](../../tests/campaign/repro/remote-path.mjs) che fallisce sulla scrittura inattesa. Eseguire `node --import tsx --test tests/campaign/repro/remote-path.mjs` per ripetere la verifica.

Per il riscontro diretto preparare due repository bare vuoti A e B, entrambi con ramo iniziale `release`. Creare un terzo repository W con ramo `topic` e un commit sintetico. Impostare `origin` sul percorso locale A e configurare `branch.topic.remote=origin` e `branch.topic.merge=refs/heads/release`. Con il driver indicato nella guida inviare un oggetto JSON per processo. I valori tra parentesi angolari sono segnaposto per percorsi temporanei.

```json
{"method":"service","args":["<profilo>","add",["<W>"]]}
{"method":"service","args":["<profilo>","pushPlan","<W>"]}
```

Conservare il valore di `result` della seconda risposta. Cambiare soltanto il percorso del remoto di W da A a B con `git remote set-url origin <B>`. Rileggere il piano e confrontarlo con quello precedente. Chiamare `service` con gli argomenti `[profilo, "push", W, pianoPrecedente]`, usando l'oggetto originale. Verificare `git for-each-ref` e `git rev-parse refs/heads/release` nei due repository bare.

**Atteso.** Secondo il [contratto del push](../../README.md), il cambio di destinazione invalida la conferma. Nessuna scrittura su A o B prima di una nuova revisione.

**Osservato.** I piani risultano identici. Il push riesce, A rimane vuoto e il ramo `release` di B punta al commit approvato. Le nuove prove coprono invece il rifiuto quando cambia HEAD, l'annullamento, il rifiuto remoto e la riprova dopo rilettura.

**Causa e possibile soluzione.** [PushPlan e push](../../src-tauri/src/operations.rs#L199) confrontano cartella, ramo sorgente, alias del remoto, ramo di arrivo e commit. Manca l'identità delle destinazioni effettive di scrittura. Legare il consenso alle destinazioni risolte nel backend, comprese quelle multiple e `pushurl`, senza esportare URL con credenziali o registrarli nei log. Se cambiano o sono ambigue, chiedere una nuova conferma prima della scrittura. Conservare il caso come prova di regressione dopo la correzione.

## 2. Media · Il menu della sidebar può chiudersi senza aprire Rinomina

**Impatto.** L'utente può restare senza accesso al modulo dal menu del progetto. La riproduzione riguarda il renderer nei browser di prova. Restano da verificare la finestra macOS installata e le altre voci dello stesso menu.

**Riproduzione.** Con la build UI ordinaria, registrare il repository sintetico mediante «Scegli cartelle», aprire «Azioni per demo» e fare clic su «Rinomina». La [prova separata](../../tests/campaign/repro/rename.mjs) si esegue dalla radice con i seguenti comandi. L'esito atteso del test è l'apertura del modulo e il completamento dell'operazione.

```sh
BROWSER=webkit node --import tsx --test tests/campaign/repro/rename.mjs
BROWSER=chromium node --import tsx --test tests/campaign/repro/rename.mjs
```

**Atteso.** Il campo «Nome del repository» è visibile e accetta il nuovo nome. Dopo il salvataggio, il nuovo valore è nel JSON e rimane dopo la riapertura.

**Osservato.** Con il puntatore in Chromium e WebKit il menu scompare e il campo rimane assente. Anche focalizzare la voce e premere Invio ha riprodotto il problema. Un evento DOM sintetico può raggiungere il modulo. Questa attivazione separata consente di verificare salvataggio, riapertura e rimozione dalla lista, senza attestare il funzionamento del clic utente.

**Indizio e possibile soluzione.** Nel [gestore in fase di cattura](../../src/renderer/RepositorySidebar.tsx#L224) il focus torna al pulsante del menu e il pannello viene chiuso prima della gestione ordinaria del clic. La traccia su entrambi i motori mostra la voce collegata al documento in cattura e già rimossa in risalita. Provare a chiudere il pannello dopo aver eseguito l'azione della voce. Ripetere con puntatore e tastiera anche su riordino e rimozione. Il salvataggio Rust ha funzionato quando il modulo è stato raggiunto.

## Altri riscontri che richiedono cautela

- **Fetch parziale.** Con due remoti locali il primo riferimento può avanzare anche se il secondo fallisce. La prova in [operations.test.ts](../../tests/operations.test.ts) rilegge separatamente gli effetti prima della riprova. Rimane il problema di tracciabilità G3 descritto nel [registro ADR](../../ADR-GAPS.md). Nessuna conclusione su un obbligo di annullare il primo aggiornamento.
- **Smoke nativo.** Timeout a «UI iniziale» sulla revisione originale anche senza contatori. Una sonda separata ha visto il documento caricato in stato nascosto, senza ricevere le segnalazioni dei timer a 2 e 15 secondi. Una prova diretta avviata al caricamento ha completato lettura e riordino, poi è scaduta. Non è isolata la causa. Ripetere in una sessione macOS visibile, distinguendo attività della WebView e tempo delle operazioni Git. Le prove con runtime Tauri simulato e Playwright non certificano la GUI nativa.
