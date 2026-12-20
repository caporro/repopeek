# RepoPeek · Audit ADR del 19 dicembre 2026

**Il prossimo merge richiede prove su un candidato completo.** La copia locale supera i controlli TypeScript eseguiti, ma parte dei moduli necessari è ancora fuori da Git. In entrambe le versioni mancano la CI di GitHub Actions e gli E2E Playwright. Lo smoke nativo copre già operazioni Git reali su dati temporanei e va conservato. [Nessun task critico dimostrato](ADR-CRITICAL-TASKS.md).

[Esiti delle 15 ADR](#esiti-delle-15-adr) · [Otto scostamenti](#otto-scostamenti-dimostrati-richiedono-interventi-mirati) · [Quattro verifiche sospese](#le-verifiche-sospese-richiedono-prove-sul-candidato)

## Il commit e la copia locale hanno contenuti diversi

| Riferimento | Riscontro iniziale |
| --- | --- |
| **HEAD** | RepoPeek, ramo `main`, SHA `3d86b262d054023d8b4aa7807a25a4395633aaa1`, 64 file. Versione `0.1.0` in `package.json:4`, `package-lock.json:3-9`, `src-tauri/Cargo.toml:3`, `src-tauri/Cargo.lock:2455-2456` e `src-tauri/tauri.conf.json:4`. |
| **Locale** | Stesso HEAD, **29 modificati, 29 non tracciati, 0 in staging**. Versione `0.3.1` in `package.json:4`, `package-lock.json:3-9`, `src-tauri/Cargo.toml:3`, `src-tauri/Cargo.lock:2562-2563`. Tauri usa il manifest npm in `src-tauri/tauri.conf.json:4`. |
| **Riferimenti locali** | Solo `main` e `origin/main` sullo stesso SHA, 0 avanti e 0 indietro. Un worktree, nessuno stash e nessun tag locale. Nessun fetch. L'allineamento attuale con GitHub resta ignoto. |
| **Perimetro** | Solo RepoPeek. Audit sul posto, senza cambiare ramo, indice o lavoro in corso. Solo tre nuovi documenti nella cartella di audit. La [bozza](AGENTS.md) è inattiva. Restano aperte le lacune della radice. |

Le righe si riferiscono alla **copia locale iniziale** salvo il prefisso **HEAD**, verificabile con `git show HEAD:percorso`. Per le assenze ho confrontato `git ls-tree -r --name-only HEAD`, `git ls-files --cached --others --exclude-standard`, il contenuto della radice e le definizioni dei comandi. L'impronta SHA-256 delle 93 righe di `shasum -a 256` ordinate con `LC_ALL=C sort` è `f2b03b79b0858167fb2182052275273dca3641969a3f848a8999946ca0e8a569`.

**Fonti consultate**

[Indice LogsMe](http://localhost:5178/notes/fiut9y48) `fiut9y48` r7, edizione 4. Le 15 decisioni sono tutte **proposte**. La tabella riporta UID e revisione della singola nota. Procedura [apply-environment-rules](http://localhost:5178/notes/m8kv83fv) r4, Audit completo, allegato attivo `6l5hsgn7` r1, riletto a versione fissata. Il mandato limita la consegna ai tre file locali e prevale sulle scritture in radice e in LogsMe.

**Confronto con il censimento**

Il [censimento del 12 dicembre](http://localhost:5178/notes/amkt9ftf) r1 copre 12 ambiti sullo stesso HEAD. Confermati versione, contraddizione del README e assenza di workflow nel commit. Non risulta un precedente audit periodico comparabile sulle 15 ADR. La revisione del 19 dicembre di ADR-012 estende la verifica a ogni repository e al cambio di incarico. Le differenze locali non bastano per stabilire progressi o regressioni.

## Le prove eseguite coprono TypeScript e sette file di test

I controlli sono stati eseguiti dalla radice della copia locale con dipendenze già presenti, Node `v26.12.1` e TypeScript `7.0.2`.

```sh
./node_modules/.bin/tsc --noEmit
TSX_DISABLE_CACHE=1 node --import tsx --test tests/change-summary.test.ts tests/change-tree.test.ts \
  tests/commit-graph.test.ts tests/branch-graph.test.ts tests/graph-explorer.test.ts \
  tests/graph-view.test.ts tests/monitor.test.ts
```

- **Verificato** · Controllo tipi riuscito, 43 test superati su 43, nessuno saltato. Il sottoinsieme dei primi due file è riuscito anche in due esecuzioni separate, 5 su 5 ciascuna. Sono gli stessi casi, contati una volta. I dati del monitor e lo storage sono simulati in memoria (`tests/monitor.test.ts:53-63,92-146,157-177`).
- **Non verificato** · Nessun clone, installazione, `npm test` completo, test Rust, build, avvio desktop, smoke WKWebView o packaging. Richiederebbero altri file, processi o un profilo dedicato. Nessuna prova su account, Portachiavi, servizi, installazioni o dati reali. Nessun giudizio sulla produzione.

## Esiti delle 15 ADR

**Conforme** e **Da adeguare** indicano rispettivamente un riscontro positivo e uno scostamento verificato per il requisito citato. Una lettura statica prova la presenza di un controllo. **Solo documentato** identifica un'affermazione della guida ancora **Non verificata** in esecuzione. **Non verificato** include ciò che non è verificabile nel perimetro. **Non applicabile** richiede l'assenza del presupposto. I riferimenti G e V rimandano alle lacune e alle verifiche sotto la tabella.

| ADR · UID e revisione | Esito circoscritto ed evidenza |
| --- | --- |
| ADR-000 · Governance · `8qzm3fd9` r3 | **Da adeguare** · MUST autonomia. Scopo e prerequisiti in `README.md:3-19`, ma mancano linea, autorizzazioni e regole d'integrazione in una copia autonoma (G4–G6). **Non verificato** l'iter di eventuali approvazioni precedenti (V4). |
| ADR-001 · Testing · `rloal0g8` r2 | **Conforme** · MUST presenza di unitari e integrazioni. `scripts/test.mjs:2-22` compila il driver Rust e richiama Node. `tests/operations.test.ts:40-95,213-226` prepara un remoto locale e controlla i riferimenti. **Da adeguare** · MUST E2E Playwright e CI (G1–G2). Esecuzione nativa in V1. |
| ADR-002 · Rilascio · `bowchflz` r2 | **Solo documentato** il trasferimento dell'app sul Mac, HEAD `README.md:21-27`, locale `README.md:21-29`. **Da adeguare** · MUST istruzioni per verificare la consegna (G7). **Non verificati** eventuali rilasci o deploy gestiti (V4). |
| ADR-003 · Documentazione · `c62d8s33` r3 | **Conforme** · MUST README con scopo, stack e avvio, `README.md:3-19`. **Da adeguare** · MUST rimandi, registro in radice, prima verifica e coerenza del testo consegnato (G4–G6, G8). |
| ADR-004 · Agenti · `0wf3bnau` r3 | **Da adeguare** · MUST punto d'ingresso. Unico Markdown tracciato iniziale `README.md`, con comandi in `README.md:117-133` ma senza `AGENTS.md` in radice né indicazione degli OK (G4). |
| ADR-005 · Sviluppo · `8avvxv5a` r2 | **Da adeguare** · MUST linea individuabile e CI prima e dopo merge (G2, G4). `package.json:8-19` definisce solo script locali. **Non verificato** il flusso seguito in passato. Il solo stato di `main` non dimostra chi abbia iniziato il lavoro o con quali accordi. |
| ADR-006 · Sviluppo locale · `6spasr2e` r2 | **Conforme** per la prova locale ripetuta su dati sintetici, `tests/change-summary.test.ts:12-48` e `tests/change-tree.test.ts:12-31`. **Da adeguare** · MUST primo controllo riconoscibile e distinto dall'avvio (G6). **Non verificato** il clone pulito (V1). |
| ADR-007 · Osservabilità · `6n5lx7n6` r2 | **Da adeguare** · MUST ricostruire gli effetti di una singola operazione (G3). **Conforme** · SHOULD distinguere l'errore e orientare il recupero su timeout in `src-tauri/src/git.rs:165-177`. Solo locale, indicatori di errore e dati scaduti in `src/shared/host-monitor.ts:112-142` e `tests/monitor.test.ts:302-326`. Disponibilità di un servizio proprio **Non applicabile** all'app desktop. |
| ADR-008 · Sicurezza · `klnmnaau` r2 | **Conforme** per i limiti osservabili nel codice. Finestra e permessi in `src-tauri/capabilities/main.json:3-6`, navigazione in `src-tauri/src/desktop.rs:249-257`, registro dei repository in `src-tauri/src/service.rs:55-61,184-204`. Solo locale, host ammessi e modalità di test in `src-tauri/src/monitor.rs:12,58-63,157-198`, HTTPS senza redirect in `src-tauri/src/monitor/macos.rs:102-118`. **Non verificati** gli effetti con identità diverse e la protezione dei dati diagnostici (V2). Isolamento multi-tenant **Non applicabile** al profilo locale. |
| ADR-009 · Dati · `r5nom6yf` r2 | **Conforme** · SHOULD prova di compatibilità presente. JSON v1 e predefiniti in `src-tauri/src/models.rs:28-57`, blocco su dati illeggibili e scrittura privata con sostituzione atomica in `src-tauri/src/settings.rs:50-78,91-105`. `tests/settings.test.ts:32-42,54-82` rilegge il formato precedente. **Non verificato** il risultato nativo (V1). Migrazione di formato, recupero da backup e rollback **Non applicabili** alla modifica osservata, che conserva v1. |
| ADR-010 · Versioni · `mwlmtj22` r2 | **Conforme** · SHOULD allineamento dei manifest in ciascun albero. Nella copia locale la UI legge la versione npm (`src/renderer/App.tsx:13,480-482`). **Solo documentato** il risultato sul Mac. **Non verificato** il collegamento fra un pacchetto consegnato e i sorgenti (G7, V4). Un incremento per la sola prova locale è facoltativo. |
| ADR-011 · Integrazioni · `37j4oev6` r2 | **Conforme** · SHOULD UI e backend consegnati insieme in un'app, `src-tauri/tauri.conf.json:6-11,34-40`. Per il contratto locale `src/renderer/api.ts:16-23`, `src-tauri/src/monitor.rs:138-155` e `src-tauri/src/releases.rs:58-111` separano dati del server e metadati Actions. **Non verificati** il candidato completo e lo scambio tra produttore e consumatore (V1–V3). Aggiornamento separato di React e Rust **Non applicabile** allo stesso bundle. |
| ADR-012 · Git locale · `enz1fime` r2 | **Conforme** per il controllo dello stato locale iniziale riportato sopra. **Da adeguare** l'ingresso autonomo per l'attività su più repo e la chiusura (G4). `README.md:39-49` descrive i comandi del prodotto. **Non verificati** accordi, conferme o allineamento remoto (V4). Nessun secondo worktree da chiudere. |
| ADR-013 · Collaborazione · `s9p5he9h` r1 | **Conforme** · MUST consultazione delle fonti richieste e rispetto del mandato per questo audit. Verifiche ancorate a `README.md:117-133` e `scripts/test.mjs:2-22`. **Non verificabili** dal codice le consegne passate. Gestione di una missione LogsMe **Non applicabile** perché non è stato assegnato un task LogsMe. |
| ADR-014 · Ambienti · `kxytcfrx` r1 | **Non applicabile** l'obbligo Docker o di modifica VM per questa app macOS (`README.md:3`). Solo locale, `src-tauri/src/releases.rs:12-21,81-111` consulta Actions di altri prodotti e `src/shared/monitor.ts:219-235` associa campioni e SHA. **Verificato** con dati fittizi in `tests/monitor.test.ts:157-177`. Destinazione di distribuzione di RepoPeek in G7 e V4. |

## Otto scostamenti dimostrati richiedono interventi mirati

Le priorità sono una valutazione dell'audit. **Alta** indica una garanzia necessaria prima del passaggio indicato. **Media** riguarda autonomia, manutenzione o preparazione di una futura consegna. Tutte le voci G sono **MUST · Da adeguare**. Le azioni indicate sono proposte.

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

### G4 · Media · ADR-000, 003, 004, 005 e 012 · Mancano le istruzioni operative in radice

L'inventario iniziale non contiene `AGENTS.md`. `README.md:5-19,39-49,117-133` descrive prodotto e prove. Un nuovo collaboratore non può ricavarne linea di sviluppo, separazione dei lavori, effetti dei push e conferme richieste. `main` è la sola linea locale osservata.

**Criterio di chiusura**

Dopo revisione, adottare in radice le istruzioni concordate e collegarle dal README. Un secondo agente, senza LogsMe né registro dei gap, deve saper isolare un secondo repo già modificato, gestire un incarico nuovo prima dell'OK al commit e proporre il passo successivo dopo il solo commit. La bozza allegata non attiva queste regole.

### G5 · Media · ADR-003 · Manca il registro versionato in radice

In HEAD e nella copia iniziale manca `ADR-GAPS.md`. L'unico Markdown tracciato è `README.md`, la cui sezione di verifica (HEAD `README.md:90-104`, locale `README.md:117-133`) descrive i test. Senza registro, una correzione parziale rischia di essere scambiata per chiusura.

**Criterio di chiusura**

Mantenere in radice una voce per lacuna aperta con requisito, prova, impatto e criterio di chiusura. Verificare su una correzione che la voce sia aggiornata nello stesso cambiamento. La consultazione resta facoltativa.

### G6 · Media · ADR-001, 003 e 006 · La prima prova isolata è poco riconoscibile

`README.md:5-19,117-133` elenca prerequisiti e prove ma non individua chiaramente un controllo rapido, cartella ed esito atteso prima dell'avvio ordinario. In locale l'avvio può consultare il Portachiavi e gli host configurati (`src/renderer/App.tsx:151-156,191-195`, `src-tauri/src/monitor.rs:157-164,189-198`). Cambiare la directory del JSON in debug (`src-tauri/src/desktop.rs:331-336`) non isola questi accessi.

**Criterio di chiusura**

Documentare dalla radice setup, controllo tipi e primo sottoinsieme sintetico già provato. Indicare le fasi successive e i loro effetti. Ripetere due volte da copia pulita, senza account personali né richieste operative, con esito zero e casi attesi dopo la pulizia delle sole risorse create.

### G7 · Media · ADR-002, 010 e 014 · La guida termina alla copia dell'app

HEAD `package.json:16` crea il bundle. In locale `package.json:16-18` e `scripts/package.ts:17-46,50-59` distinguono incremento, ricompilazione, firma ad hoc e verifica delle versioni. `tests/package.test.ts:16-44` simula la build. `README.md:21-31` non spiega come associare una consegna allo SHA e all'impronta del pacchetto, né come verificarla nel canale previsto. Due build dello stesso numero potrebbero risultare indistinguibili.

**Criterio di chiusura**

Prima della consegna indicare linea, responsabile, destinazione, effetti e canale. Collegare SHA integrato, versione, architettura e impronta del pacchetto collaudato. Rileggere l'impronta dal canale. Se è previsto un deploy gestito, documentare anche tag `v...`, conferma specifica, controlli prima dell'installazione e riscontri successivi (V4). Il solo packaging locale non implica un deploy.

### G8 · Media · ADR-003 · Il README di HEAD si contraddice

HEAD `README.md:34-39` documenta cambio branch, push e pull e HEAD `README.md:88` li esclude. Il codice li contempla (HEAD `src-tauri/src/service.rs:184-192`). Si rischia di sottovalutare gli effetti sui repository. La correzione è già presente nella copia locale (`README.md:39,45-49,115`).

**Criterio di chiusura**

Conservare la correzione nel candidato pertinente. Rileggere la guida di quel commit insieme ai comandi esposti e verificare che distingua operazioni disponibili ed escluse.

## Le verifiche sospese richiedono prove sul candidato

| ID e livello | Limite, impatto e prova da acquisire |
| --- | --- |
| **V1 · Alta** · ADR-001, 006, 009, 011 · MUST | Prima dell'integrazione verificare un candidato completo. In locale `package.json:16`, `src-tauri/src/lib.rs:7-11`, `src/renderer/App.tsx:15-21` dipendono tra l'altro da `scripts/package.ts`, `src-tauri/src/monitor.rs`, `src-tauri/src/releases.rs` e `src/renderer/ServerDialog.tsx`, tutti non tracciati. Un trasferimento dei soli file modificati perderebbe dipendenze. Non è stato osservato un fallimento di HEAD. Verificare l'inventario dello SHA scelto e, in copia pulita macOS isolata, eseguire setup, controllo rapido, suite Node, test Rust, build e smoke. Rileggere JSON, indice, stash e file dopo le operazioni (`tests/settings.test.ts:54-82`, `tests/operations.test.ts:251-277`). |
| **V2 · Alta** · ADR-007, 008, 011 · MUST se cambia l'accesso | I test controllano separatamente repository registrati, risposte e cache (`tests/service.test.ts:12-44`, `src-tauri/src/monitor/tests.rs:54-87`, `tests/monitor.test.ts:92-146`). Lo smoke simula le risposte (`scripts/native-smoke.js:103-151`). Manca un esito integrato delle autorizzazioni. Su ambiente sintetico verificare lettura consentita e negata, risposta, dati persistiti, isolamento fra host e assenza di contenuti riservati in diagnostica. `src-tauri/src/git.rs:190-204` propaga testo di errore alla UI, circostanza che da sola non prova una fuga nei log. |
| **V3 · Alta** · ADR-008 e 011 · MUST per nuove dipendenze e contratti | Solo locale, `src-tauri/Cargo.toml:39-41` e `src-tauri/Cargo.lock:2578-2581,2755-2758` indicano origine e versioni di reqwest 0.13.5 e security-framework 3.7.0. Restano da confermare permessi necessari, compatibilità e configurazione effettiva nella build pulita. Provare il contratto di stato e delle esecuzioni con risposte sintetiche valide, assenti e di errore, verificando serializzazione Rust e interpretazione UI. Confermare separatamente la compatibilità del produttore autorizzato prima di farvi affidamento. |
| **V4 · Alta prima dell'operazione** · ADR-000, 002, 005, 010, 012, 014 · MUST condizionale | Il repository locale non certifica protezioni remote, automazioni esterne, approvazioni o installazioni. `scripts/smoke.mjs:108-130` controlla la variante debug. Prima di pubblicare controllare trigger e permessi effettivi. Per un eventuale deploy gestito ottenere l'OK specifico e verificare ricevuta, versione attiva, disponibilità e risultato funzionale sul medesimo artefatto. In caso di esito incerto controllare lo stato prima di ritentare. Per la sola consegna di un pacchetto basta la verifica del canale prevista in G7. |

**Raccomandazione separata · ADR-001 · SHOULD · Bassa**

Non risulta un hook pre-commit versionato. Dopo G6 si può richiamare lo stesso controllo rapido da un hook documentato e verificarlo offline. Non sono stati ispezionati hook personali. Le opzioni MAY inutilizzate non generano lacune.

**Ordine consigliato**

Identificare prima i file del candidato (V1), verificare i confini interessati (V2–V3) e proteggere le operazioni Git (G1, G3). Usare quelle prove in CI (G2). Completare le istruzioni (G4–G6, G8) e verificare la consegna solo quando avrà una destinazione (G7, V4).
