# RepoPeek · Bozza non attiva di AGENTS.md

> Solo per revisione. Il testo delimitato è una proposta per la radice. Non impartisce istruzioni in questa cartella o nel repository e non autorizza operazioni.

````markdown
# Lavorare su RepoPeek

App macOS con React in `src/renderer`, logica in `src/shared`, Tauri e Git in `src-tauri/src`. Consulta `README.md` (Avvio, Dati e confini, Verifica), `package.json` e le istruzioni dell'area. Confrontali con codice e automazioni della revisione. Mantieni i controlli più rigorosi. Una richiesta di valutazione autorizza la sola analisi.

## Separa i lavori prima di scrivere

1. Dichiara in chat repository e scopo di ciascuno. Se ne emerge un altro, annuncialo prima di modificarlo. Chiedi conferma per estendere il mandato. Ripeti il flusso in ogni repository.
2. Per RepoPeek parti da `main`, verificando eventuali linee dedicate. Aggiorna i riferimenti con `git fetch` quando consentito. Controlla `git status -sb`, `git diff`, `git diff --cached`, `git branch -avv`, `git worktree list`, `git stash list` e i commit da ricevere o pubblicare. Segnala se la base resta incerta. Preserva staging, stash e modifiche preesistenti anche negli stessi file.
3. Riprendi il ramo dell'attività nel suo worktree. Preferisci un solo ramo attivo. Se c'è altro lavoro, concorda con Claudio chiusura, isolamento o parallelismo prima di aprire un nuovo ramo. In parallelo assegna ramo e worktree distinti per attività e un solo autore per file condiviso. Integra un ramo alla volta e ricontrolla il successivo.
4. Per nuovo sviluppo crea un feature branch `codex/<attività>` dalla base aggiornata prima di modificare file. Se la base è solo indietro, aggiornala in fast-forward quando è sicuro e autorizzato. Se è divergente, proponi come riconciliarla. Scarto, riscrittura della storia e cherry-pick richiedono decisione esplicita di Claudio.

## La prima prova si esegue dalla radice senza aprire l'app

Servono macOS, Node 22.12+, npm, Rust e Cargo stabili, Xcode Command Line Tools e `/usr/bin/git`. Controlla copia, lockfile e script. In un clone pulito `npm ci` scarica dipendenze e ricrea `node_modules`. Con le dipendenze pronte, questi controlli devono uscire con codice zero, senza errori di tipo e con tutti i casi di conteggio e albero superati.

```sh
./node_modules/.bin/tsc --noEmit
TSX_DISABLE_CACHE=1 node --import tsx --test tests/change-summary.test.ts tests/change-tree.test.ts
```

Usa dati sintetici e destinazioni simulate. Rimuovi solo risorse e processi di prova creati da te, anche in caso di errore. L'avvio ordinario con `npm run dev` o, dopo la build, `npm start` può usare profilo e repository personali. Se presente, il monitor può accedere a Portachiavi e server configurati anche con un JSON isolato. Per accessi reali verifica prima mandato, account, dati ed effetti. Escludi segreti e dati privati dai riscontri.

## Verifica l'effetto sul componente modificato

- Per un difetto riproducibile mostra prima il fallimento e conserva il test. Prima del commit controlla diff, staging, tipi senza riscritture, unitari e integrazioni rapide pertinenti. `npm run format` riscrive file. Per soli documenti interni verifica contenuto, rimandi e diff.
- Per Git, grafo e preferenze usa `npm test` (driver Rust e test Node, `scripts/test.mjs`). Verifica commit del solo indice, remoto temporaneo, stash recuperabile e riapertura del JSON precedente. Per l'esclusività delle scritture usa `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --lib --locked`. Controlla lo stato prima di ritentare operazioni incerte.
- Per la UI usa `npm run build:ui`. `npm run build` produce l'eseguibile senza bundle. Su Mac con GUI `npm run test:smoke` verifica WKWebView e operazioni Git in profilo temporaneo (`scripts/smoke.mjs`). Verifica a parte selettore, scorciatoie e Dock. Conserva lo smoke nativo. Gli E2E richiedono Playwright. La revisione esaminata non include questa suite. Segnala i casi mancanti o saltati.
- Se il monitor è incluso, aggiungi `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib` e i casi di `tests/monitor.test.ts`. Verifica accesso consentito e negato, effetti, separazione degli host e Git disponibile con lettura fallita. Distingui esito Actions e versione osservata.

## Proponi ogni passo fino alla chiusura

- A fine unità verifica diff e prove rapide, proponi tu il commit delle sole modifiche pertinenti e attendi conferma. Prima di altro lavoro indipendente nello stesso repository, anche sullo stesso ramo, serve il commit confermato ed eseguito o una sospensione con isolamento concordata con Claudio. Una nuova richiesta non vale come OK.
- A ogni conclusione, cambio di attività o pausa, ricontrolla e riassumi in chat per repository ramo, worktree, modifiche tue e preesistenti, ultimo commit, push, merge, residui e prossimo passo. Ogni OK vale solo per i repository e le operazioni indicate. Dopo il solo commit proponi il push indicando destinazione, automazioni ed effetti. Dopo il solo merge proponi push e pulizia. Riprendi da quel punto dopo ogni conferma.
- Controlla protezioni e pubblicazioni automatiche prima del push. Se serve una PR o rischi una pubblicazione non autorizzata, sospendi quel passaggio senza aggirarlo. Verifica la CI GitHub Actions sui push al ramo di lavoro e a `main`, sullo SHA proposto e su quello integrato. La revisione esaminata non include workflow CI. Finché mancano, per quel merge serve una deroga esplicita di Claudio con prove equivalenti prima e dopo in copia pulita.
- Dopo le prove presenta risultato, diff, SHA, destinazione e limiti. Proponi merge diretto senza PR e attendi l'OK. Se avanza la base, ripeti le prove interessate e chiedi un nuovo OK se cambia il risultato. Dopo il push verifica commit integrato e CI sul remoto. Riallinea la copia principale se è libera e sicura, altrimenti segnala come completare il lavoro. Proponi di rimuovere solo rami di lavoro locali e remoti e worktree aggiuntivi integrati, liberi e senza lavoro residuo. Ricontrollali prima della pulizia autorizzata.

## Distingui preparazione, pubblicazione, installazione e controllo

Verifica `package.json`. Quando richiama `scripts/package.ts`, `npm run package` incrementa la versione e scrive i manifest e lockfile npm e Cargo. `npm run package:current`, se definito, ricompila la stessa versione. Verifica bundle, versione, SHA e impronta nel canale autorizzato.

Tag `v...` e deploy richiedono linea integrata, regressione completa e conferma separata di Claudio per versione, destinazione e operazione. Da feature branch serve anche una deroga esplicita per quel ramo e rilascio. Senza percorso verificato tramite tag sospendi il deploy. In produzione presenta il risultato revisionabile e ottieni l'OK specifico prima dell'azione che lo attiva, anche per rollback. Verifica ricevuta, versione attiva, disponibilità e risultato funzionale per destinazione gestita.

Aggiorna le guide interessate nella stessa modifica. Leggere `ADR-GAPS.md` è facoltativo. Se risolvi una voce già nota, aggiornala dopo la verifica nella stessa modifica, indicando gli eventuali residui.
````
