# RepoPeek · Lacune aperte

[Guida operativa](AGENTS.md) · [Proposte critiche](ADR-CRITICAL-TASKS.md)

Registro aggiornato il 20 dicembre 2026 sulla linea `main`. La lettura è facoltativa. Per ogni voce risolta conserva la prova nella modifica e lascia qui solo l’eventuale parte aperta. Le verifiche in sospeso indicano prove da acquisire.

I riferimenti di riga e le osservazioni dell’audit del 19 dicembre si riferiscono a `3d86b26`. Il rapporto completo è nel commit `b0876b4` sotto `docs/audit/adr/`. La revisione del 20 dicembre riguarda istruzioni e registri. Le altre evidenze restano da ricontrollare prima di intervenire. Nessuna conclusione sullo stato della produzione.

P0 indica priorità critica, P1 alta e P2 media. MUST identifica requisiti applicabili, SHOULD raccomandazioni. Nelle verifiche, D indica ciò che è solo documentato e NV ciò che resta da verificare.

## Scostamenti e azioni minime

Per i riferimenti alla copia locale dell’audit usa il commit `d8c005f` che l’ha versionata. Verifica le prove sul candidato corrente.

### G1 · Alta · ADR-001 · Mancano gli E2E Playwright

Lo smoke inietta JavaScript in WKWebView (HEAD `src-tauri/src/desktop.rs:230-232`, locale `src-tauri/src/desktop.rs:258-262`). Controlla commit e stash (HEAD `scripts/native-smoke.js:185-231`, locale `scripts/native-smoke.js:589-682`). Nessuna dipendenza o suite Playwright nei due inventari, in HEAD `package.json:8-38` o in locale `package.json:8-40`. Manca quindi una suite comune per ripetere questi percorsi dall'ingresso pubblico e verificarne l'effetto finale.

**Criterio di chiusura**

Mantenere lo smoke nativo. Aggiungere una prova Playwright dall'ingresso pubblico che rilegga il commit e distingua indice, file di lavoro e remoto temporaneo. Coprire anche i flussi a rischio di perdita o esposizione, inclusi ripristino stash, push e accessi del monitor se inclusi. Mostrare casi eseguiti ed effetti finali sul candidato. Distinguere le parti simulate da quelle esercitate sulla app nativa.

### G2 · Alta · ADR-001 e ADR-005 · Manca la CI di RepoPeek

Nessun file in `.github/workflows/` nei due inventari. `scripts/test.mjs:2-22` e `scripts/smoke.mjs:7-31,108-133` sono comandi locali. La vista Rilasci descritta in `README.md:78` osserva altri progetti. Non si può dimostrare automaticamente che i controlli superati sul ramo di lavoro valgano anche dopo l'integrazione.

**Criterio di chiusura**

Su push al ramo di lavoro e a `main`, eseguire in GitHub Actions controlli rapidi, unitari, integrazioni, build ed E2E pertinenti, includendo G1 e una fase macOS per le prove native. Verificare i casi effettivi sullo SHA proposto e su quello integrato. Per soli documenti interni bastano controlli sul contenuto. Finché manca la CI, il merge richiede la deroga esplicita di Claudio per quella integrazione e prove equivalenti prima e dopo.

### G3 · Alta · ADR-007 · Non si ricostruiscono gli effetti parziali di un tentativo Git

In entrambe le versioni `src-tauri/src/desktop.rs:23-31` passa il messaggio di errore. Il push restituisce solo successo o errore (HEAD `src-tauri/src/operations.rs:139-154`, locale `src-tauri/src/operations.rs:209-224`). In locale il fetch aggiorna un remoto alla volta (`src-tauri/src/operations.rs:167-195`). La UI rilegge lo stato e poi rimuove l'operazione corrente (`src/renderer/App.tsx:159-175,398-422`). Manca un identificativo che colleghi le fasi. Se il secondo remoto fallisce, dal messaggio non si ricava l'esito del primo.

**Criterio di chiusura**

Correlare UI, comando Rust ed esiti Git con un identificativo locale privo di dati personali. Con due remoti fittizi, uno disponibile e uno indisponibile, risalire dal solo identificativo a ora, fase, risultati certi o ignoti e controllo da fare prima di riprovare. Escludere percorsi, URL, contenuti e messaggi grezzi. Nessuna telemetria necessaria.

### G6 · Media · ADR-001, 003 e 006 · Ripetibilità del primo controllo

La prima prova isolata è indicata in [AGENTS.md](AGENTS.md). Resta da dimostrarne la ripetibilità partendo da un clone pulito su macOS. Prima di aprire l’app separa Portachiavi, host configurati e file personali. Un percorso JSON diverso da solo non isola questi accessi. Ripeti per due volte installazione, typecheck e test sintetici senza account né richieste operative. Verifica esito zero, casi attesi e pulizia dei soli dati creati.

### G7 · Media · ADR-002, 010 e 014 · La guida termina alla copia dell'app

HEAD `package.json:16` crea il bundle. In locale `package.json:16-18` e `scripts/package.ts:17-46,50-59` distinguono incremento, ricompilazione, firma ad hoc e verifica delle versioni. `tests/package.test.ts:16-44` simula la build. `README.md:21-31` non spiega come associare una consegna allo SHA e all'impronta del pacchetto, né come verificarla nel canale previsto. Due build dello stesso numero potrebbero risultare indistinguibili.

**Criterio di chiusura**

Prima della consegna indicare linea, responsabile, destinazione, effetti e canale. Collegare SHA integrato, versione, architettura e impronta del pacchetto collaudato. Rileggere l'impronta dal canale. Se è previsto un deploy gestito, documentare anche tag `v...`, conferma specifica, controlli prima dell'installazione e riscontri successivi (V4). Il solo packaging locale non implica un deploy.

## Le verifiche sospese richiedono prove sul candidato

| ID e livello | Limite, impatto e prova da acquisire |
| --- | --- |
| **V1 · Alta** · ADR-001, 006, 009, 011 · MUST | I moduli precedentemente fuori da Git sono versionati. Prima di integrare verifica nella copia macOS isolata l’inventario dello SHA candidato, setup, controllo rapido, suite Node, prove Rust, build e smoke nativo. Rileggi JSON, indice, stash e file dopo le operazioni. |
| **V2 · Alta** · ADR-007, 008, 011 · MUST se cambia l'accesso | I test controllano separatamente repository registrati, risposte e cache (`tests/service.test.ts:12-44`, `src-tauri/src/monitor/tests.rs:54-87`, `tests/monitor.test.ts:92-146`). Lo smoke simula le risposte (`scripts/native-smoke.js:103-151`). Manca un esito integrato delle autorizzazioni. Su ambiente sintetico verificare lettura consentita e negata, risposta, dati persistiti, isolamento fra host e assenza di contenuti riservati in diagnostica. `src-tauri/src/git.rs:190-204` propaga testo di errore alla UI, circostanza che da sola non prova una fuga nei log. |
| **V3 · Alta** · ADR-008 e 011 · MUST per nuove dipendenze e contratti | Nella copia auditata, `src-tauri/Cargo.toml:39-41` e `src-tauri/Cargo.lock:2578-2581,2755-2758` indicano origine e versioni di reqwest 0.13.5 e security-framework 3.7.0. Restano da confermare permessi necessari, compatibilità e configurazione effettiva nella build pulita. Provare il contratto di stato e delle esecuzioni con risposte sintetiche valide, assenti e di errore, verificando serializzazione Rust e interpretazione UI. Confermare separatamente la compatibilità del produttore autorizzato prima di farvi affidamento. |
| **V4 · Alta prima dell'operazione** · ADR-000, 002, 005, 010, 012, 014 · MUST condizionale | Il repository locale non certifica protezioni remote, automazioni esterne, approvazioni o installazioni. `scripts/smoke.mjs:108-130` controlla la variante debug. Prima di pubblicare controllare trigger e permessi effettivi. Per un eventuale deploy gestito ottenere l'OK specifico e verificare ricevuta, versione attiva, disponibilità e risultato funzionale sul medesimo artefatto. In caso di esito incerto controllare lo stato prima di ritentare. Per la sola consegna di un pacchetto basta la verifica del canale prevista in G7. |

**Raccomandazione separata · ADR-001 · SHOULD · Bassa**

Non risulta un hook pre-commit versionato. Dopo G6 si può richiamare lo stesso controllo rapido da un hook documentato e verificarlo offline. Non sono stati ispezionati hook personali. Le opzioni MAY inutilizzate non generano lacune.
