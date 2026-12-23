# RepoPeek · Lacune aperte

[Guida operativa](AGENTS.md) · [Proposte critiche](ADR-CRITICAL-TASKS.md)

La lettura è facoltativa. Per ogni voce risolta conserva la prova nella modifica e lascia qui solo l’eventuale parte aperta. Le verifiche in sospeso indicano prove da acquisire.

Su `main` i riscontri di G1 e G7 si riferiscono a `4edaaf58`. Per G3, V2 e V3 restano i riferimenti dell’audit in `b0876b4` sotto `docs/audit/adr/` (HEAD `3d86b26`, copia locale versionata in `d8c005f`). Ricontrollali prima di intervenire. Nessuna conclusione sullo stato della produzione.

MUST identifica requisiti applicabili, SHOULD raccomandazioni.

## Scostamenti da adeguare · MUST

### G1 · Alta · ADR-001 · Mancano gli E2E Playwright

Lo smoke nativo inietta JavaScript in WKWebView (`src-tauri/src/desktop.rs:407-410`) e copre commit, push e stash (`scripts/native-smoke.js:732-845`). Mancano dipendenze, configurazione e casi Playwright nell’albero Git. La regressione richiesta prima del tag resta incompleta.

**Criterio di chiusura**

Conservare lo smoke nativo. Versionare dipendenze, configurazione e comando per eseguire gli E2E Playwright dall’ingresso pubblico. Rileggere il commit e distinguere indice, file di lavoro e remoto temporaneo. Coprire anche i flussi a rischio di perdita o esposizione, inclusi ripristino stash, push e accessi del monitor. Mostrare casi eseguiti ed effetti finali sul candidato. Distinguere le parti simulate da quelle esercitate sull’app nativa.

### G3 · Alta · ADR-007 · Non si ricostruiscono gli effetti parziali di un tentativo Git

In entrambe le versioni `src-tauri/src/desktop.rs:23-31` passa il messaggio di errore. Il push restituisce solo successo o errore (HEAD `src-tauri/src/operations.rs:139-154`, locale `src-tauri/src/operations.rs:209-224`). In locale il fetch aggiorna un remoto alla volta (`src-tauri/src/operations.rs:167-195`). La UI rilegge lo stato e poi rimuove l'operazione corrente (`src/renderer/App.tsx:159-175,398-422`). Manca un identificativo che colleghi le fasi. Se il secondo remoto fallisce, dal messaggio non si ricava l'esito del primo.

**Criterio di chiusura**

Correlare UI, comando Rust ed esiti Git con un identificativo locale privo di dati personali. Con due remoti fittizi, uno disponibile e uno indisponibile, risalire dal solo identificativo a ora, fase, risultati certi o ignoti e controllo da fare prima di riprovare. Escludere percorsi, URL, contenuti e messaggi grezzi. Nessuna telemetria necessaria.

### G7 · Media · ADR-002, 010 e 014 · Identità del pacchetto consegnato

`README.md:16-39` documenta firma locale e copia in Applicazioni. `scripts/package.ts` allinea le versioni e `scripts/sign.ts` identifica il firmatario. L’identità del firmatario resta uguale fra build. La guida richiede l’impronta del pacchetto, ma manca un metodo ripetibile per ricavarla dal bundle e confrontarla nel canale di consegna. Con `package:current` due build diverse possono mostrare la stessa versione.

**Criterio di chiusura**

Indicare linea, responsabile, destinazione, effetti e canale. Documentare e provare come risalire dal pacchetto disponibile nel canale autorizzato al bundle collaudato, alla sua impronta, alla versione, all’architettura e allo SHA sorgente. Distinguere due build diverse con lo stesso numero. Per l’eventuale deploy gestito resta V4.

## Le verifiche sospese richiedono prove sul candidato

### G6 · Media · ADR-001, 003 e 006 · MUST · Ripetibilità del primo controllo

La prima prova isolata è indicata in [AGENTS.md](AGENTS.md). Resta da dimostrarne la ripetibilità partendo da un clone pulito su macOS. Prima di aprire l’app separa Portachiavi, host configurati e file personali. Un percorso JSON diverso da solo non isola questi accessi. Ripeti per due volte installazione, typecheck e test sintetici senza account né richieste operative. Verifica esito zero, casi attesi e pulizia dei soli dati creati.

### Altre verifiche in sospeso

| ID e livello | Limite, impatto e prova da acquisire |
| --- | --- |
| **V1 · Alta** · ADR-001, 006, 009, 011 · MUST | I moduli precedentemente fuori da Git sono versionati. Prima del tag prepara su macOS una copia pulita e isolata del commit esatto. Verifica inventario, setup, controllo rapido, suite Node, prove Rust, build, smoke nativo ed E2E (G1). Rileggi JSON, indice, stash e file dopo le operazioni. Registra SHA, configurazione, comandi e casi realmente eseguiti. |
| **V2 · Alta** · ADR-007, 008, 011 · MUST se cambia l'accesso | I test controllano separatamente repository registrati, risposte e cache (`tests/service.test.ts:12-44`, `src-tauri/src/monitor/tests.rs:54-87`, `tests/monitor.test.ts:92-146`). Lo smoke simula le risposte (`scripts/native-smoke.js:103-151`). Manca un esito integrato delle autorizzazioni. Su ambiente sintetico verificare lettura consentita e negata, risposta, dati persistiti, isolamento fra host e assenza di contenuti riservati in diagnostica. `src-tauri/src/git.rs:190-204` propaga testo di errore alla UI, circostanza che da sola non prova una fuga nei log. |
| **V3 · Alta** · ADR-008 e 011 · MUST per nuove dipendenze e contratti | Nella copia auditata, `src-tauri/Cargo.toml:39-41` e `src-tauri/Cargo.lock:2578-2581,2755-2758` indicano origine e versioni di reqwest 0.13.5 e security-framework 3.7.0. Restano da confermare permessi necessari, compatibilità e configurazione effettiva nella build pulita. Provare il contratto di stato e delle esecuzioni con risposte sintetiche valide, assenti e di errore, verificando serializzazione Rust e interpretazione UI. Confermare separatamente la compatibilità del produttore autorizzato prima di farvi affidamento. |
| **V4 · Alta prima dell'operazione** · ADR-000, 002, 005, 010, 012, 014 · MUST condizionale | Ricontrollare protezioni, permessi, trigger ed effetti esterni prima della pubblicazione. Per la sola consegna verificare disponibilità e identità nel canale (G7). Per un deploy gestito verificare percorso tramite tag, gestore, destinazione e OK specifico. Prima dell’installazione collaudare il bundle esatto, anche se riusato. Lo smoke in `scripts/smoke.mjs` usa la variante debug. Verificare poi ricevuta, versione attiva, disponibilità e risultato funzionale per destinazione. Accertare gli effetti prima di ritentare. |

**Raccomandazione separata · ADR-001 · SHOULD · Bassa**

Non risulta un hook pre-commit versionato. Dopo G6 si può richiamare lo stesso controllo rapido da un hook documentato e verificarlo offline. Non sono stati ispezionati hook personali. Le opzioni MAY inutilizzate non generano lacune.
