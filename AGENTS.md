# Lavorare su RepoPeek

La linea ordinaria è `main`. Verifica eventuali linee dedicate. L’app macOS usa React in `src/renderer`, logica condivisa in `src/shared` e Tauri con Rust in `src-tauri/src`. Confronta [README](README.md), [script npm](package.json), [manifest Cargo](src-tauri/Cargo.toml) e codice della revisione. Mantieni i comandi Tauri specifici, la convalida dei percorsi nel backend e le scritture Git esclusive.

## Flusso Git per ogni repository

1. Prima di scrivere dichiara in chat repository e scopo. Se ne emerge un altro, annuncialo prima di modificarlo. Se esci dall’incarico, chiedi conferma per l’estensione. Leggi anche le istruzioni dell’area. In sola lettura evita operazioni con effetti.
2. In sviluppo aggiorna i riferimenti remoti. Verifica base, stato, diff e staging, commit da ricevere o inviare, rami, worktree e stash. Preserva il lavoro preesistente anche negli stessi file. Se non è separabile, chiarisci prima di toccarlo. Niente scarti, riscritture o cherry-pick senza decisione esplicita di Claudio.
3. Riprendi il ramo dell’attività nella sua copia. Per un nuovo sviluppo aggiorna la linea di riferimento solo in fast-forward e crea il feature branch prima delle modifiche. Segnala divergenze o commit inattesi. Preferisci un solo ramo attivo. Concorda eventuali scritture parallele indipendenti, con rami e worktree separati e un solo autore per file condiviso.
4. Appena un’unità logica è verificabile, controlla diff, staging e prove rapide. Proponi tu il commit delle sole modifiche pertinenti e attendi conferma. Prima di iniziare altro nello stesso repository, anche sullo stesso ramo, esegui il commit confermato oppure concorda con Claudio sospensione e isolamento. Una nuova richiesta non vale come OK.
5. A ogni conclusione, cambio di attività o pausa, riferisci per repository ramo, modifiche tue e preesistenti, commit, push, merge, prove e residui. Proponi il passo successivo fino alla chiusura. Ogni OK vale solo per i repository e le operazioni indicate. Dopo il solo commit proponi il push, con destinazione ed effetti.
6. Presenta risultato, diff, SHA, destinazione, prove e limiti. Verifica la CI sullo SHA proposto o concorda una deroga specifica con prove equivalenti prima e dopo. Proponi il merge diretto senza PR e attendi l’OK. Se la base avanza ripeti i controlli pertinenti. Se cambia il risultato, chiedi un nuovo OK. Rispetta le protezioni e segnala eventuali conflitti.
7. Esplicita push e pulizia nella proposta. Dopo ogni push autorizzato verifica lo SHA remoto. Dopo il push della linea integrata verifica anche la CI o le prove concordate e riallinea la copia principale se libera e sicura. Rimuovi solo dopo conferma i rami dell’attività interamente integrati e inutilizzati e i worktree aggiuntivi senza lavoro da conservare.
8. Il merge non autorizza il rilascio. Per tag di deploy `v...`, pubblicazione, deploy e rollback serve conferma specifica di Claudio per versione, destinazione e operazione. Parti dalla linea integrata e collaudata. Mai da un feature branch salvo deroga esplicita per quel ramo e rilascio, nel rispetto dei vincoli del progetto.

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

- Per difetti riproducibili mostra il fallimento e conserva il test. Prima del commit controlla tipi, unitari e integrazioni rapide pertinenti. Per soli documenti interni verifica contenuto, rimandi e diff.
- `npm test` compila il driver Rust senza GUI ed esegue i test Node, inclusi grafo, preferenze, monitor e operazioni Git. Verifica commit del solo indice, pubblicazione del solo ramo scelto sul remoto temporaneo, recupero stash e riapertura del JSON precedente. Preserva le configurazioni illeggibili. Per letture concorrenti e scritture esclusive usa `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --lib --locked`.
- Per merge e worktree verifica destinazione, anteprima aggiornata e conflitti. Distingui commit integrati da patch equivalenti. Prima di rimuovere un worktree controlla anche blocchi, commit in detached HEAD, file ignorati e non tracciati. Ripeti la verifica se cambia l’inventario. I file ignorati sconosciuti o sensibili richiedono conferma aggiuntiva. Dopo esiti incerti rileggi stato locale e remoto prima di ritentare.
- Per il monitor abbina [test TypeScript](tests/monitor.test.ts) e `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib`. Verifica separazione degli host, consenso e rifiuto, riuso e revoca dei token in sessione, cache senza segreti e Git disponibile anche con lettura lenta o fallita. Distingui esito Actions e versione osservata sul server.
- `npm run build:ui` controlla i tipi e compila la UI. Su Mac con GUI `npm run test:smoke` verifica WKWebView e Git in una variante nativa con profilo temporaneo e monitor simulato. Verifica a parte selettore, scorciatoie e Dock. Conserva lo smoke nativo. Per gli E2E occorre anche Playwright, assente nel checkout. Segnala casi mancanti o saltati.

Il repository non include workflow GitHub Actions. Verifica i trigger prima del push. Finché manca la CI sui push al ramo di lavoro e a `main`, ogni merge richiede la deroga esplicita di Claudio e prove equivalenti prima e dopo, in copia pulita sui rispettivi SHA.

## Firma e consegna locale

- [La firma](scripts/sign.ts) usa l’identità locale **RepoPeek Local Code Signing**. Se manca, `npm run signing:setup` la crea nel Portachiavi utente. Eseguilo solo se autorizzato e conserva la stessa identità tra le versioni. `npm run build` firma l’eseguibile senza produrre il bundle.
- [Lo script](scripts/package.ts) di `npm run package` incrementa la patch salvo scelta `minor` o `major`, riscrive manifest e lockfile npm e Cargo e crea il bundle firmato. Non crea commit o tag. Per ricompilare la stessa versione usa `npm run package:current`. Controlla il diff anche dopo un errore.
- Verifica `src-tauri/target/release/bundle/macos/RepoPeek.app`, versione, architettura e firma. Associa all’artefatto collaudato lo SHA integrato e l’impronta, poi rileggi l’impronta dal canale autorizzato. Distingui preparazione, pubblicazione, sostituzione in Applicazioni e verifica. Lo smoke usa una build di prova.
- Per un eventuale deploy gestito serve un percorso verificato tramite tag. In sua assenza sospendi il deploy. Dopo l’installazione verifica ricevuta, versione attiva, disponibilità e risultato funzionale per destinazione. Ogni deploy di produzione, rollback incluso, richiede un OK specifico.
