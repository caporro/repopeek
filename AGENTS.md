# Lavorare su RepoPeek

La linea ordinaria è `main`. Verifica eventuali linee dedicate. L’app macOS usa React in `src/renderer`, logica condivisa in `src/shared` e Tauri con Rust in `src-tauri/src`. Confronta [README](README.md), [script npm](package.json), [manifest Cargo](src-tauri/Cargo.toml) e codice della revisione. Mantieni i comandi Tauri specifici, la convalida dei percorsi nel backend e le scritture Git esclusive.

## Flusso Git per ogni repository

1. Prima di scrivere dichiara in chat repository e scopo. Se ne emerge un altro, annuncialo prima di modificarlo e ripeti il flusso. Se esci dall’incarico, chiedi conferma per l’estensione. Leggi anche le istruzioni dell’area. In sola lettura evita operazioni con effetti.
2. In sviluppo aggiorna i riferimenti remoti. Verifica base, stato, diff e staging, commit da ricevere o inviare, rami, worktree e stash. Preserva il lavoro preesistente anche negli stessi file. Se non è separabile, chiarisci prima di toccarlo. Niente scarti, riscritture o cherry-pick senza decisione esplicita di Claudio.
3. Riprendi il ramo dell’attività nella sua copia. Per un nuovo lavoro parti dalla linea aggiornata. Se è solo indietro usa il fast-forward. Se diverge o contiene commit inattesi, preservali e proponi come riconciliarli. Lavora direttamente su `main` oppure crea un feature branch per isolare il lavoro. Preferisci la copia principale e un solo ramo attivo.
4. Concorda con Claudio le scritture parallele indipendenti nello stesso repository. Usa rami e worktree separati e un solo autore per file condiviso. Integra un ramo alla volta e ricontrolla il successivo sulla nuova base.
5. Appena un’unità è verificabile, controlla diff, staging e prove rapide. Proponi tu il commit delle sole modifiche pertinenti e attendi conferma. Prima di iniziare altro nello stesso repository, anche sullo stesso ramo, esegui il commit confermato oppure concorda con Claudio sospensione e isolamento. Una nuova richiesta non vale come OK.
6. A ogni conclusione, cambio di attività o pausa, riferisci per repository ramo, modifiche tue e preesistenti, commit, push, merge, prove e residui. Proponi il passo successivo fino alla chiusura.

### Pubblicazione e integrazione

- Prima di scrivere e prima di integrare o pubblicare verifica protezioni, permessi e automazioni. Il repository non include workflow GitHub Actions. Se non puoi escludere un deploy automatico, fermati prima del push. Rispetta i controlli obbligatori. Usa una PR solo su richiesta di Claudio o se una protezione la impone. In quest’ultimo caso segnala il vincolo e concorda l’apertura.
- Presenta risultato, diff, SHA se disponibile, destinazione, commit inclusi, effetti, prove e limiti. Su `main` proponi commit e push diretto insieme. Da un feature branch proponi il merge diretto in `main` senza PR, eventualmente insieme a push di `main` e pulizia. Esegui solo le operazioni confermate da Claudio nei repository indicati. Dopo il solo commit o merge su `main` proponi il push con destinazione ed effetti.
- La CI è facoltativa prima e dopo push e merge su entrambi i rami. Se manca, puoi procedere senza deroga né avvio manuale di workflow. Esamina eventuali fallimenti. Se avanza la base, controlla le interferenze e ripeti le prove interessate. Se cambia il risultato approvato chiedi un nuovo OK.
- Segnala i conflitti. Dopo il merge verifica SHA e diff effettivi e ripeti le prove interessate da conflitti o cambiamenti. Dopo ogni push verifica lo SHA remoto. Per `main` riallinea anche la copia principale e controlla che coincida con `origin/main`. Se è in uso o rischi di perdere lavoro, lasciala intatta e segnala come procedere.
- Prima della pulizia autorizzata ricontrolla che i rami locali e remoti dell’attività siano interamente integrati e inutilizzati. Rimuovi solo quelli confermati e gli eventuali worktree aggiuntivi liberi e senza lavoro da conservare, con i controlli sotto.

## Registri e collaborazione

- [ADR-GAPS.md](ADR-GAPS.md) è facoltativo durante lo sviluppo. Se risolvi una voce nota, aggiornala nella stessa modifica dopo la verifica. Mantieni i residui. [ADR-CRITICAL-TASKS.md](ADR-CRITICAL-TASKS.md) raccoglie proposte. Claudio decide quali affidare. Nessuna autorizza interventi da sola.
- Per decisioni, agenti e procedure condivise usa LogsMe via MCP solo nel perimetro richiesto. Se Claudio si rivolge a un agente per nome usa `load_agent`. Chiedi solo se il nome è ambiguo. Per un task specifico usa `load_mission` con `task_id` e, solo se hai già un agente selezionato, `include_agent: false`. Incarichi e snapshot non cambiano il ruolo scelto. Non serve un task per lavorare.
- Applica le istruzioni dell’agente e le regole esplicitamente incorporate, rispettando istruzioni superiori e permessi reali. Carica solo le risorse pertinenti. Per le skill leggi la nota o l’allegato `SKILL.md` con `read_attachment`, controllando versione e impronta. Se manca una fonte, segnalalo senza inventarne il contenuto. Registra decisioni durevoli nella fonte di progetto. Per i task verifica lo stato, riprendi il lavoro in corso e consegna risultato, prove e limiti. Nessuna comunicazione esterna senza mandato.

## Prima prova senza aprire l’app

Servono macOS, Node.js 22.12+, npm, Rust e Cargo stabili, Xcode Command Line Tools e `/usr/bin/git`. Controlla script e lockfile. In una copia pulita `npm ci` scarica le dipendenze e ricrea `node_modules`. Con le dipendenze pronte esegui dalla radice

```sh
./node_modules/.bin/tsc --noEmit
TSX_DISABLE_CACHE=1 node --import tsx --test tests/change-summary.test.ts tests/change-tree.test.ts
```

Attendi uscita zero, nessun errore di tipo e sei casi superati su conteggio e albero. `npm run format` riscrive file.

Usa profili, repository e remoti locali temporanei con dati sintetici. Rimuovi solo risorse e processi della prova, anche dopo errori. `npm run dev` e, dopo la build, `npm start` possono usare profilo e repository personali. `REPOPEEK_USER_DATA` in debug isola il percorso delle preferenze. Restano possibili accessi al Portachiavi, ai server configurati e a GitHub tramite `gh`. Prima di accessi reali verifica mandato, account, dati ed effetti. Escludi segreti e dati privati dai riscontri.

## Verifica il componente modificato

- Esegui le prove pertinenti durante lo sviluppo. Per difetti riproducibili mostra il fallimento e conserva il test. Prima del commit controlla tipi, unitari e integrazioni rapide sui file preparati anche senza hook. Correggi i fallimenti pertinenti e segnala i casi mancanti o saltati. Per soli documenti interni basta verificare contenuto, rimandi e diff.
- `npm test` compila il driver Rust senza GUI ed esegue i test Node, inclusi grafo, preferenze, monitor e operazioni Git. Verifica commit del solo indice, pubblicazione del solo ramo scelto sul remoto temporaneo, recupero stash e riapertura del JSON precedente. Preserva le configurazioni illeggibili. Per letture concorrenti e scritture esclusive usa `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --lib --locked`.
- Per merge e worktree verifica destinazione, anteprima aggiornata e conflitti. Distingui commit integrati da patch equivalenti. Prima di rimuovere un worktree controlla anche blocchi, commit in detached HEAD, file ignorati e non tracciati. Ripeti la verifica se cambia l’inventario. I file ignorati sconosciuti o sensibili richiedono conferma aggiuntiva. Dopo esiti incerti rileggi stato locale e remoto prima di ritentare.
- Per il monitor abbina [test TypeScript](tests/monitor.test.ts) e `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib`. Verifica separazione degli host, consenso e rifiuto, riuso e revoca dei token in sessione, cache senza segreti e Git disponibile anche con lettura lenta o fallita. Distingui esito Actions e versione osservata sul server.
- `npm run build:ui` controlla i tipi e compila la UI. Su Mac con GUI `npm run test:smoke` verifica WKWebView e Git in una variante nativa con profilo temporaneo e monitor simulato. Verifica a parte selettore, scorciatoie e Dock. Conserva lo smoke nativo.

## Scelta della versione (ADR-010)

Confronta l’intero diff dall’ultima versione pubblicata del componente sulla stessa linea. Proponi e motiva `MAJOR.MINOR.PATCH` in base all’impatto maggiore, anche in `0.x`. Usa `PATCH` per correzioni e manutenzione compatibili, `MINOR` per funzionalità nuove e compatibili, `MAJOR` per incompatibilità o un passaggio di maturità concordato. Azzera le parti a destra del numero incrementato. La sola documentazione interna esclusa dal pacchetto non richiede un incremento.

A ogni modifica dell’app incrementa la versione per la consegna. Per nuove funzioni usa `npm run package -- minor`, per incompatibilità `npm run package -- major`. Verifica il numero nel pacchetto prodotto.

## Firma e preparazione locale

- [La firma](scripts/sign.ts) usa l’identità locale **RepoPeek Local Code Signing**. Se manca, `npm run signing:setup` la crea nel Portachiavi utente. Eseguilo solo se autorizzato e conserva la stessa identità tra le versioni. `npm run build` firma l’eseguibile senza produrre il bundle.
- [Lo script](scripts/package.ts) di `npm run package` incrementa la patch salvo scelta `minor` o `major`, riscrive manifest e lockfile npm e Cargo e crea il bundle firmato. Non crea commit o tag. Per ricompilare la stessa versione usa `npm run package:current`. Controlla il diff anche dopo un errore.

## Rilascio e consegna

Gli OK Git non autorizzano il rilascio. Presenta risultato revisionabile, prove e limiti. Prima di tag, pubblicazione del pacchetto, installazione, deploy o rollback ottieni l’OK specifico di Claudio per versione, destinazione e operazione, anche se automatica.

### Prima di creare o pubblicare il tag `v...`

- Identifica il commit esatto con la versione definitiva sulla linea autorizzata, diretto o risultante dal merge. Per un ramo non integrato serve una deroga esplicita di Claudio per quel ramo e rilascio. Verifica formato ed effetti del tag, gestore, ambiente, destinazione e canale. Senza un percorso verificato tramite tag sospendi il deploy gestito.
- Esegui la regressione su quel commit, anche interamente in locale in una copia pulita. Includi prima prova, `npm test`, i due comandi Cargo sopra, `npm run build`, smoke nativo e prove manuali su Mac con GUI. Copri percorsi critici, flussi e dipendenze interessati. Servono gli E2E Playwright per il percorso principale e le operazioni a rischio. Finché mancano, fermati prima del tag.
- Registra SHA, componenti, configurazione di destinazione, ambiente, comandi ed esiti. Riusa i risultati solo a parità di SHA, componenti e configurazione. Se cambia il candidato ripeti la regressione. Se una prova richiesta manca, fallisce, viene saltata o annullata, è instabile o senza casi, sospendi il rilascio prima del tag. Segnala il problema, conserva il primo errore, chiarisci la causa e ripeti la prova.

### Prima e dopo l’installazione

- Prima di sostituire la copia in Applicazioni collauda il bundle firmato esatto `src-tauri/target/release/bundle/macos/RepoPeek.app`, anche se riusato o prodotto dal tag. Confronta manifest, versioni nel bundle e nella testata, architettura e firma. Associa allo SHA l’impronta del pacchetto. Lo smoke usa una build diversa.
- Verifica avvio e lettura di un repository sintetico. Puoi usare l’account macOS corrente con una cartella dati temporanea oppure un account separato. Per la build di rilascio avvia l’eseguibile del bundle con `HOME` e `CFFIXED_USER_HOME` temporanee limitate al processo. Prepara `Library/Application Support/RepoPeek/config/settings.json` nella HOME di prova e controlla nella finestra il nome del repository e il commit atteso. `REPOPEEK_USER_DATA` da solo non ha effetto in questa build. Restano possibili accessi al Portachiavi e ai server configurati, da valutare come indicato sopra.
- Se cambia il bundle ripeti il collaudo. Installa solo quello identificato e provato con successo. Se un’automazione salta il collaudo, fermati prima di avviarla. Per la sola consegna verifica disponibilità e impronta nel canale autorizzato.
- Dopo l’installazione verifica per destinazione ricevuta, versione attiva, disponibilità e risultato funzionale autorizzato. Prima di ritentare confronta ricevuta e stato effettivo. Ogni nuovo deploy di produzione, rollback incluso, richiede un nuovo OK.
