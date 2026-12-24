# Prove locali di RepoPeek

Eseguire dalla radice su macOS con Node 26, Git Apple, Rust 1.99 e i programmi llvm-cov e llvm-profdata della stessa toolchain in PATH. La [baseline](../../docs/testing/2026-12-24-baseline.md) fissa file, limiti, selettori e denominatori. Installare una volta `npm ci --ignore-scripts` e `npm ci --prefix tests/campaign --ignore-scripts`. Per il browser usare `tests/campaign/node_modules/.bin/playwright install chromium` se manca il browser della versione bloccata. Non occorre il profilo di un browser esistente.

## Preparare la sessione

Usare una shell dedicata. Conservare il percorso delle dipendenze prima di cambiare HOME. I comandi Git delle prove usano solo repository e remoti locali. Non eseguire operazioni reali con questa configurazione.

```sh
export D="$(mktemp -d)"
mkdir "$D/home" "$D/prof" "$D/tmp"
export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
export HOME="$D/home" TMPDIR="$D/tmp" XDG_CONFIG_HOME="$D/home/.config"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_ALLOW_PROTOCOL=file
export GIT_TERMINAL_PROMPT=0 TSX_DISABLE_CACHE=1 CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
export RAYON_NUM_THREADS=2
export TOOLS="$PWD/tests/campaign"
```

Per la base senza strumenti, impostare `TOOLS` al percorso assoluto di questa cartella in una seconda copia e usare la revisione della baseline come directory corrente. Usare directory nuove per ogni misura.

## Controlli rapidi e mutazioni

```sh
./node_modules/.bin/tsc --noEmit
node --import tsx --test tests/change-summary.test.ts tests/change-tree.test.ts
node "$TOOLS/mutate.mjs" check
node "$TOOLS/mutate.mjs" ts
node "$TOOLS/mutate.mjs" rust
```

Prima di interpretare i mutanti verificare che la suite ordinaria passi sugli stessi sorgenti. `check` verifica univocità e assenza di sovrapposizioni delle 64 sostituzioni. Il runner crea una copia minima per esecuzione e compila una volta sola il driver di prova. Il selettore di processo attiva una sola modifica per volta. Per ripetizioni Rust si può indicare una cache **dedicata e vuota inizialmente** con `RP_MUT_CACHE="$TMPDIR/mutation-cache"`. Non riutilizzarla per il prodotto.

Sono accreditati solo errori di asserzione con il marcatore di esecuzione della mutazione. Le eccezioni isolate restano inconcludenti e richiedono esame del TAP. Un errore di compilazione interrompe la misura. Il codice di uscita segnala anche prove inconcludenti o scadute. Il punteggio include i mutanti non coperti, i sopravvissuti, gli inconcludenti e i timeout. Nessuna esclusione automatica di equivalenti. Non pubblicare i log grezzi. Il campione è fisso, non esaustivo.

## Regressione e copertura

In una copia di prova pulita usare il wrapper solo per la misura. La variante branch del compilatore è sperimentale. Per ripetere una prova ordinaria omettere il wrapper e usare un target Cargo pulito. Questi comandi separano le due fasi di `npm test` per limitare i processi.

```sh
export RUSTC_WORKSPACE_WRAPPER="$TOOLS/rust-coverage.sh" LLVM_PROFILE_FILE="$D/prof/%8m.profraw"
cargo build --manifest-path src-tauri/Cargo.toml --locked --no-default-features --features test-driver --bin repopeek-test-driver
node --import tsx --test --test-concurrency=2 'tests/*.test.ts'
cargo test --manifest-path src-tauri/Cargo.toml --locked --no-default-features --lib
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
npm run build:ui
# Solo quando è presente src-tauri/tests/campaign.rs
cargo test --manifest-path src-tauri/Cargo.toml --locked --no-default-features --features test-driver --test campaign
cargo test --manifest-path src-tauri/Cargo.toml --locked --features smoke,tauri/custom-protocol --test campaign
node "$TOOLS/coverage.mjs" prepare "$D/ts"
node "$TOOLS/coverage.mjs" node "$D/ts"
node "$TOOLS/native-measure.mjs" "$D/native"
```

Lo smoke nativo richiede macOS con GUI. Il comando finale usa una copia temporanea, strumenta i sorgenti in Vite e aggiunge i contatori al rapporto dello smoke. Per un controllo indipendente eseguire `npm run test:smoke` senza strumentazione. Le sorgenti di rete e il Portachiavi sono disabilitati nella variante smoke. Non lanciare l'app ordinaria. Un fallimento rimane un fallimento anche se si può calcolare una copertura parziale.

Dopo le esecuzioni aggregare con zsh. Confrontare l'elenco degli oggetti prodotti con le righe `Running` di Cargo. Escludere altri binari da compilazioni precedenti. In caso di timeout nativo senza rapporto, omettere solo l'argomento `ui.json`, conservare il binario nel denominatore e dichiarare la misura parziale. Per più rapporti UI aggiungerli come argomenti JSON separati.

```zsh
llvm-profdata merge -sparse "$D"/prof/*.profraw -o "$D/all.profdata"
objects=()
for bin in src-tauri/target/debug/deps/repopeek_core-*(.x) src-tauri/target/debug/deps/campaign-*(N.x) src-tauri/target/debug/{repopeek-test-driver,repopeek}; do
  objects+=(-object "$bin")
done
llvm-cov export -format=lcov -instr-profile="$D/all.profdata" "${objects[@]}" > "$D/native.info"
node "$TOOLS/coverage.mjs" report "$D/ts" "$D/native.info" "$D/native/ui.json"
```

Ogni riga dell'output riporta righe coperte, righe totali, rami coperti, rami totali. `metrics.json` nella cartella di misura contiene i singoli contatori. A fine lavoro rimuovere soltanto la propria directory temporanea e le proprie build di prova.

## Percorso Playwright con Git reale

Installare anche WebKit con `tests/campaign/node_modules/.bin/playwright install webkit` se necessario. Dalla shell isolata preparata sopra, dopo la build UI e quella del driver, eseguire

```sh
node --import tsx --test --test-concurrency=1 tests/campaign/e2e.mjs
# Misura opzionale dopo coverage.mjs prepare e node
(cd "$D/ts" && node_modules/.bin/vite build)
RP_COVERAGE_DIR="$D/ts" node --import tsx --test --test-concurrency=1 tests/campaign/e2e.mjs
```

Aggiungere `"$D/ts"/ui-*.json` agli argomenti di `coverage.mjs report`. I contatori vengono salvati solo alla fine dei casi riusciti, incluse le viste precedenti a un reload. Per le ripetizioni usare una directory pulita o verificare che corrispondano tutti agli stessi casi.

La pagina iniziale è quella di Vite, caricata da Playwright intercettando le richieste in memoria. I browser usano profili effimeri. Le risorse esterne sono bloccate. Il ponte Tauri di prova inoltra le operazioni al driver Rust, un processo per comando. Il selettore restituisce solo percorsi della fixture. Monitor, eventi desktop, credenziali e workflow sono simulati. I test su disco controllano il JSON, Git, l’indice, i file e i remoti locali. Le chiamate dirette al driver non attestano le autorizzazioni della finestra Tauri.

`repro/rename.mjs` è una riproduzione separata del problema di attivazione del menu. Il test ordinario usa il clic DOM per raggiungere il modulo e verificare il salvataggio. Per riprodurre il problema con il puntatore usare `BROWSER=webkit node --import tsx --test tests/campaign/repro/rename.mjs` e ripetere con `BROWSER=chromium`. Vedere il rapporto sui problemi applicativi.

Per i worktree collegati il driver convalida prima il rapporto con la radice tramite `openWorktree`. Un profilo di test separato rende quel percorso disponibile alle chiamate successive del driver senza duplicare la scheda nella UI. Questo adattamento del test non convalida la durata dell'autorizzazione nella memoria del desktop. I casi separati del servizio servono a verificare l'autorizzazione nella stessa istanza.

## Comandi Tauri in una sessione condivisa

`ipc.mjs` crea una copia temporanea, inserisce `ipc.rs` solo nella cartella dei test della copia e abilita `tauri/test` via CLI. Il modulo Rust include il file originale dei comandi e registra esplicitamente le azioni provate in un runtime Tauri simulato. Il percorso passa da richieste JSON, deserializzazione, stato condiviso e risposte Tauri. Non convalida la registrazione dei comandi nel binario finale, la finestra, gli eventi del SO, il Portachiavi o i dialoghi nativi.

Usare la stessa shell delle prove precedenti e una build `dist/renderer` presente. Mantenere separati i profili IPC. Per conservare gli oggetti per LLVM e ripetere sullo stesso eseguibile indicare un target Cargo temporaneo dedicato.

```zsh
mkdir "$D/ipcprof"
CARGO_TARGET_DIR="$D/ipc-target" LLVM_PROFILE_FILE="$D/ipcprof/%8m.profraw" node tests/campaign/ipc.mjs
ipc=("$D"/ipc-target/debug/deps/ipc-*(.x))
[[ ${#ipc} = 1 ]] || exit 1
for i in 1 2 3; do
  LLVM_PROFILE_FILE="$D/ipcprof/%8m.profraw" "$ipc[1]" --test-threads=1 || exit 1
done
llvm-profdata merge -sparse "$D"/ipcprof/*.profraw -o "$D/ipc.profdata"
llvm-cov export -format=lcov -instr-profile="$D/ipc.profdata" -object "$ipc[1]" > "$D/ipc.info"
```

Per replicare l'aggregazione con smoke interrotto usare il percorso del binario dello smoke esatto e contenere i profili di questa prova in una cartella separata. Il binario rimane nel denominatore con contatori azzerati. Escluderlo dalla lista degli oggetti a cui si applica il profilo dei test riusciti. Prima di lanciare `ipc.mjs` salvare il binario dello smoke se si riutilizza lo stesso target Cargo.

```zsh
llvm-cov export -format=lcov -empty-profile -object src-tauri/target/debug/repopeek > "$D/desktop-empty.info"
objects=()
for bin in src-tauri/target/debug/deps/repopeek_core-*(.x) src-tauri/target/debug/deps/campaign-*(.x) src-tauri/target/debug/repopeek-test-driver; do
  objects+=(-object "$bin")
done
llvm-profdata merge -sparse "$D"/prof/*.profraw -o "$D/all.profdata"
llvm-cov export -format=lcov -instr-profile="$D/all.profdata" "${objects[@]}" > "$D/native.info"
node "$TOOLS/coverage.mjs" report "$D/ts" "$D/native.info" "$D/desktop-empty.info" "$D/ipc.info" "$D/ts"/ui-*.json
```

L'aggregatore normalizza anche i percorsi dei file Rust inclusi tramite `../src/` e unisce per file e posizione. La misura resta riferita ai sorgenti della baseline. In caso di successo dello smoke usare i suoi contatori reali e il rapporto UI.
