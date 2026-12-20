# RepoPeek

App desktop locale per macOS per controllare più repository Git, gestire lo staging, creare commit e consultare le diff. Tauri 2 + Rust per il backend, React + TypeScript per l’interfaccia, WebKit di macOS per il rendering. Nessun runtime Electron o Node.js nell’app compilata.

## Avvio

Per sviluppare: Node.js 22.12+, Rust/Cargo stabile, Xcode Command Line Tools e Git disponibile in `/usr/bin/git`. Per usare l’app compilata bastano macOS e Git. Rust si installa con [rustup](https://rustup.rs/); la toolchain serve soltanto allo sviluppo.

```sh
npm ci
npm run dev
```

Per avviare la build compilata:

```sh
npm run build
npm start
```

Per creare una nuova versione locale senza firma di distribuzione, esegui

```sh
npm run package
```

L'app è in `src-tauri/target/release/bundle/macos/RepoPeek.app`. La build usa l'architettura del Mac corrente, applica una firma ad hoc locale al pacchetto completo e ne verifica l’integrità. Sposta il pacchetto in Applicazioni per sostituire la copia precedente.

`npm run package` incrementa la patch, per esempio da `0.2.0` a `0.2.1`. Usa `npm run package -- minor` per passare a `0.3.0` o `npm run package -- major` per `1.0.0`. La procedura sincronizza npm, Cargo e i due lockfile, controlla entrambe le versioni nel pacchetto macOS e annulla l’incremento in caso di errore. Non crea commit o tag Git. Per ricostruire la stessa versione usa `npm run package:current`. Anche `npm run build` e i test mantengono la versione corrente.

La testata mostra la versione di `package.json`, usata anche da Tauri. La finestra, il grafo e l’editor delle diff sono sempre scuri. L’eventuale preferenza del tema salvata nelle installazioni precedenti è conservata per compatibilità e ignorata dall’interfaccia.

## Utilizzo

- **Aggiungi repository** / `⌘O`: selezione multipla di cartelle. Le sottocartelle vengono ricondotte alla radice Git; percorsi equivalenti e duplicati vengono rifiutati. Sono supportati anche i worktree.
- **Colonna sinistra:** elenco compatto dei repository con il percorso nel tooltip del nome. Il menu **⋯** su ogni scheda raccoglie i comandi di riordino, rinomina e rimozione. Il click sulla scheda o sul nome seleziona il repository e salva la selezione per il riavvio.
- La **colonna centrale** mostra il grafo in ordine di data, mantenendo ciascun figlio prima dei genitori. I commit ordinari hanno un cerchio vuoto, i merge un punto pieno e il WIP un cerchio tratteggiato. Il colore collega il nome del branch al nodo. Passa sul nome o dagli il focus per evidenziarne la storia, compresi i rami confluiti con merge.
- Il grafo mostra **un nodo per commit**. Le linee seguono i genitori del commit. Se `main` e `origin/main` puntano allo stesso commit, condividono un’etichetta con le icone del computer e del globo. Si separano quando le punte divergono. Branch con nomi diversi, altri remoti e tag sullo stesso commit hanno etichette distinte collegate allo stesso nodo.
- Un clic su un’etichetta seleziona e centra il commit. Per cambiare branch locale usa il **doppio clic** sul nome o il selettore sopra il grafo. Git conserva le modifiche compatibili e rifiuta il cambio se rischia di sovrascrivere file locali.
- Clicca la **puntina accanto al nome** nel grafo per fissare il branch a sinistra. Clicca di nuovo per sganciarlo. Il selettore **Fissato** sopra il grafo permette di scegliere un branch locale, un riferimento remoto o **Nessuno**. Puoi anche usare il clic destro sul nome locale o sul globo per agire sul remoto. La scelta resta salvata per quel worktree e lascia invariato il checkout.
- In **Branch e tag** cerca un riferimento e selezionalo per raggiungerne la punta. La puntina fissa la linea dei primi genitori nella prima corsia anche quando lavori su un altro branch. Inizialmente RepoPeek usa il branch indicato da `origin/HEAD`, poi cerca `main`, `master` o il branch attivo. Se il branch locale predefinito è rimasto indietro e tutti i suoi commit sono già sul corrispondente ramo di `origin`, la scelta automatica segue il riferimento remoto. La tua scelta manuale ha sempre la precedenza. Clicca la puntina della colonna **Grafo** per saltare alla punta fissata.
- **Solo** mostra le storie dei riferimenti scelti, **Nascondi** esclude i loro nomi e i commit che non sono raggiungibili dagli altri branch visibili. Il WIP segue la visibilità del branch attivo. La × azzera i filtri. Queste scelte sono temporanee e non modificano Git.
- Con **⌘F** cerca titolo, autore, hash, branch o tag nell’intera cronologia indicizzata. Usa Invio e ⇧Invio per spostarti fra i risultati, Esc per cancellare la ricerca. **HEAD** raggiunge il commit corrente. Se la destinazione è esclusa dai filtri, la navigazione li azzera.
- Trascina i divisori di **Branch / Tag** e **Grafo** o usa le frecce orizzontali quando hanno il focus. Doppio clic o Invio ripristinano la larghezza automatica. WebKit conserva larghezze e branch fissato per repository in `localStorage`.
- La spunta indica il branch attivo. Il computer indica un branch locale, il globo un branch remoto. Quando sono raggruppati, il doppio clic sul nome riguarda il branch locale. Il pannello destro mantiene i nomi completi e separati con il colore del commit e mostra in grigio i riferimenti esclusi dai filtri.
- In alto, **↑** conta i commit esclusivi del branch locale e **↓** quelli esclusivi dell’upstream conosciuto. Se la destinazione di push è diversa, compare a parte. **Aggiorna** rilegge lo stato Git locale e lo stato dei server configurati. **Fetch** aggiorna le copie locali dei branch di tutti i remoti senza integrare modifiche, eliminare riferimenti obsoleti o scaricare tag. Solo Fetch, Push e Pull contattano i remoti Git.
- **Push** invia soltanto il branch corrente, senza force push o invio automatico di tag/altri branch. Rispetta `branch.<nome>.pushRemote`, `remote.pushDefault` e l’upstream; senza upstream pubblica su `origin` o sull’unico remoto configurato e imposta il tracking. Se il nome del branch di destinazione differisce da quello locale, RepoPeek mostra cartella, origine, destinazione e commit. Per esempio, da `newsletter` verso `origin/v1.7` devi confermare il Push. Un cambio di branch, destinazione o commit invalida la conferma. In Detached HEAD, Push e Pull sono disattivati.
- **Pull** aggiorna dall’upstream solo in fast-forward, senza rebase, merge automatico o autostash. Richiede working tree e staging puliti. Branch divergenti restano da riconciliare separatamente. Autenticazione tramite credenziali Git/SSH già configurate; nessun modulo di login nell’app. Timeout delle operazioni di rete: 120 secondi, rispetto ai 15 delle letture locali.
- Per **Fetch**, **Push** e **Pull**, RepoPeek aggiunge in fondo al `PATH` di Git le directory Homebrew mancanti (`/opt/homebrew/bin` e `/usr/local/bin`). Così Git trova anche gli strumenti di autenticazione come `gh` quando apri l’app dal Dock o dal Finder.
- **Stash** apre il salvataggio con messaggio facoltativo e scelta dei file non tracciati (inclusi per default, ignorati esclusi), più l’elenco degli stash esistenti. **Ripristina** applica lo stash scelto tramite il suo hash, recupera anche lo staging e mantiene lo stash salvato. Il ripristino richiede uno stato pulito; eventuali conflitti vengono mostrati e lo stash resta disponibile. Le bozze del modulo Commit vengono conservate.
- Se ci sono modifiche locali, il grafo mostra un unico nodo **WIP** sopra HEAD. Selezionandolo si vedono insieme **Working changes** e **Staged changes** nel pannello destro. I conteggi del WIP deduplicano i percorsi presenti in entrambe le sezioni.
- **Colonna destra:** dettaglio del commit selezionato con hash, titolo, autore, data, descrizione, riferimenti e albero dei file modificati. Per il WIP mostra invece le due sezioni Working/Staged e il modulo per creare un commit.
- Il click su un file apre la diff al posto del grafo centrale: elenco repository e dettaglio a destra restano visibili. **Torna al grafo** conserva selezione del commit e posizione di scorrimento. Le cartelle si espandono e si richiudono al click; le catene senza diramazioni vengono compattate.
- L'azione accanto a un file o a una cartella lo sposta da Working allo staging o viceversa. **Stage tutto** e **Unstage tutto** agiscono su tutte le modifiche della rispettiva sezione, preservando il contenuto dei file e lasciando fuori gli ignorati. Le operazioni sui singoli file vengono accodate: puoi selezionarne altri senza aspettare un refresh completo. Solo i file/cartelle coinvolti restano temporaneamente disabilitati. Lo stato Working/Staged si aggiorna dopo la conferma di Git; i conteggi delle righe del solo repository interessato vengono ricalcolati in background al termine della sequenza. Il grafo e gli altri repository non vengono ricaricati. Il commit attende che la coda sia conclusa.
- Il modulo **Commit** richiede un titolo e accetta una descrizione opzionale. Il contatore dei 72 caratteri è solo un'indicazione; il limite del messaggio completo è 10.000 caratteri. Il commit comprende soltanto le modifiche già nello staging; eventuali Working changes restano fuori. Conflitti ancora presenti disabilitano il pulsante. Le bozze restano in memoria durante il cambio di repository o di commit e si svuotano dopo un commit riuscito; non vengono salvate su disco.
- Nella **barra laterale** il numero arancione conta i commit distinti fuori dalla versione di riferimento, su tutti i branch locali, i riferimenti remoti conosciuti e le posizioni detached aperte. I commit condivisi contano una volta. La spunta verde indica zero commit fuori versione. Il confronto usa lo SHA della **produzione** rilevata, con un asterisco se il campione è vecchio. Se manca o lo SHA non è nel grafo, usa l’ultimo tag locale per data di creazione Git (data del commit per i tag leggeri, ordine di versione a parità di data). Senza entrambi i riferimenti mostra “Nessun tag”.
- Per **WorkLume** le linee `v1.7` e `v2.0` hanno ciascuna il proprio riferimento. La linea in produzione usa lo SHA osservato, l’altra il proprio ultimo tag. I commit esterni alle due versioni vengono attribuiti per discendenza dai rispettivi rami e rilasci. Le storie senza un’attribuzione univoca finiscono in **Altre linee**.
- A livello di progetto **↑** conta i commit locali assenti da tutti i riferimenti remoti conosciuti e **✎** somma i file in sospeso nei worktree disponibili. Un percorso in staging e nel working tree conta una volta per cartella. Per esempio, tre commit già pubblicati su tre branch ma assenti da Prod danno **3** e **↑0**. Il riquadro Rilasci sopra il grafo resta riferito al solo HEAD della scheda attiva.
- Clicca sul **↑** blu del progetto per vedere i commit solo locali, anche su branch senza worktree e su worktree in Detached HEAD. Il pannello mostra titolo, hash e upstream. I commit condivisi compaiono su ogni branch che li contiene e contano una volta nel totale. Puoi aprire il worktree, cambiare branch o avviare un confronto prima del merge. Dal pannello, **Push…** chiede conferma e pubblica soltanto il branch attivo. Il conteggio confronta gli hash, quindi uno squash o un cherry-pick può lasciare visibile il commit originale.
- Riordina i repository trascinando **⋯**, usando ↑/↓ con il pulsante a fuoco o scegliendo **Sposta su** e **Sposta giù** dal menu. L’ordine viene salvato nel JSON locale e ripristinato al riavvio.
- I contatori di file/righe a zero sono nascosti. I conteggi delle sezioni Working/Staged mostrano anche zero per rendere esplicito lo stato dello staging.
- Il grafo mostra inizialmente fino a 40 commit e ne aggiunge 20 alla volta con lo scorrimento o **Carica altri commit**. Per il repository aperto, RepoPeek indicizza i metadati dei commit raggiungibili da HEAD e dai branch locali e remoti. I tag decorano questi commit. I dettagli dei file si caricano vicino alle righe visibili o su selezione. Aggiorna conserva la profondità raggiunta e riallinea i riferimenti. Sono supportati anche repository senza commit e HEAD detached.
- Con **Aggiorna** o `⌘R` rileggi tutti i repository e i server configurati, anche se i dati sono recenti. Le richieste ai server già in corso vengono riutilizzate.
- Matita: cambia soltanto il nome visualizzato. Cestino: rimuove soltanto il repository dalla lista.
- La X della finestra la chiude; `⌘Q` termina l'app. Il Dock riapre la finestra.

Il nome del progetto diventa arancione con commit fuori versione o solo locali, rosso se ci sono file da committare o il repository non è disponibile. Il rosso ha precedenza.

I contatori dei commit indicano **file** modificati, aggiunti ed eliminati. I contatori delle cartelle indicano **righe** aggiunte e tolte, sommate sui file discendenti della relativa sezione. I non tracciati testuali contribuiscono con tutte le loro righe. Un asterisco segnala un totale parziale: passando sul conteggio si vede quanti file non sono conteggiabili (binari, submodule, conflitti o file non leggibili). Staged e Working sono confronti distinti, non una diff cumulativa rispetto a HEAD.

La diff di un commit confronta i blob del commit con quelli del suo genitore; per un merge si usa il **primo genitore**, per il primo commit una versione vuota. Il contenuto attuale del working tree non interviene nella preview storica.

### Confronto e merge locale

1. Clic destro su branch, riferimento remoto, tag o commit nel grafo. Scegli **Confronta con…** oppure **Merge in…** e seleziona il branch locale di destinazione. L’anteprima mostra i commit in ingresso, il numero di commit esclusivi della destinazione, i file coinvolti e gli eventuali conflitti. Per storie divergenti usa `git merge-tree --write-tree` con un archivio temporaneo di oggetti.
2. Controlla cartella e riferimenti. Se il branch è già aperto, il merge avviene in quel worktree. Se è libero, la conferma cambia il branch nella cartella corrente. RepoPeek richiede una destinazione pulita, segnala un eventuale ritardo rispetto all’upstream e verifica nuovamente l’anteprima. Nessun Pull o Push automatico.
3. **Automatica** avanza in fast-forward quando possibile, altrimenti crea un commit di merge. Puoi forzare un commit di merge o scegliere **Squash** per creare un singolo commit senza includere la storia di origine. Con conflitti previsti lo squash è disabilitato e il merge normale richiede una conferma aggiuntiva.
4. Per un merge in sospeso apri la destinazione. Risolvi i file nell’editor, aggiungili allo staging e completa il commit, oppure usa **Annulla merge** nella barra Git. L’annullamento può perdere le modifiche apportate dopo l’avvio del merge.
5. Dopo un merge ordinario puoi confermare separatamente la rimozione dell’origine locale, compreso l’eventuale worktree collegato. RepoPeek controlla l’integrazione, protegge `main` e `master`, conserva i worktree principali o attivi e applica i controlli di rimozione descritti sotto. Il branch remoto resta invariato.

### Checkout e worktree

- **Clic destro nel grafo** su un branch, un tag o una riga di commit per aprire il menu. Per provare la versione nota di `origin/v1.7`, scegli **Checkout in Detached HEAD**. Il checkout usa il commit selezionato. Un successivo Fetch aggiorna il riferimento remoto e lascia HEAD sul commit scelto. Per conservare nuovi commit crea un branch da HEAD prima di spostarti.
- **Crea branch locale da qui** crea e apre il branch senza upstream. Su un riferimento remoto puoi scegliere **Crea branch locale collegato** o attivare la casella dell’upstream. Il collegamento stabilisce il riferimento per i confronti e il Pull.
- **Crea worktree da qui** apre una nuova cartella con un nuovo branch, un branch locale libero o un commit in Detached HEAD. Il selettore della posizione sceglie la cartella che conterrà la nuova directory.
- **Freccia accanto al nome del repository** espande i worktree rilevati da Git. Apri una riga per cambiare cartella mantenendo separati file, staging e bozze. Le schede e le righe mostrano **✎** per i file in sospeso, **↑** e **↓** per i commit in anticipo e in ritardo rispetto all’upstream, entrambe le frecce viola in caso di divergenza. Senza upstream, **↑** conta i commit assenti dai remoti conosciuti. **✓** indica che non risultano attività in sospeso, **?** indica un dato incompleto. Passa sul simbolo per il dettaglio. Lo stash di Git è condiviso fra worktree.
- **Schede sopra il grafo** per i progetti con più worktree disponibili. Clicca su una scheda o usa le frecce della tastiera per cambiare cartella senza eseguire un checkout. Con il clic destro puoi gestire il worktree e vedere cosa impedisce di rimuoverlo. RepoPeek ricorda in locale l’ultima cartella per ciascun progetto anche dopo il riavvio. Se il worktree non è più disponibile riapre la cartella registrata.
- **Tutti i worktree** riunisce in cima al grafo una riga WIP per ogni cartella con modifiche. Ogni riga indica quanti file sono in sospeso ed è collegata al commit di partenza del worktree, anche quando due cartelle condividono lo stesso commit. Seleziona un WIP per vedere i file e le diff nella cartella corrispondente. La vista resta aperta. **Attivo** indica il worktree a cui si applicano staging, commit e comandi Git. Ogni cartella conserva la propria bozza. RepoPeek ricorda per ogni progetto sia la vista scelta (Tutti o singola) sia la cartella attiva. I filtri del grafo si applicano anche ai WIP.
- **Branch occupato** nel grafo o nel selettore indica che un’altra cartella usa già quel branch. Con il doppio clic sul nome nel grafo puoi aprire quella cartella o fare checkout detached dello stesso commit nella cartella corrente.
- Il **menu ⋯ del worktree** apre il Finder e permette di bloccare, sbloccare o rimuovere un worktree collegato. Il blocco protegge dalla rimozione e dalla pulizia automatica di Git. Puoi continuare a modificare i file e creare commit. Per rimuoverlo passa prima a un’altra cartella. L’eliminazione della cartella richiede conferma e conserva il branch. RepoPeek verifica lo stato, inclusi file ignorati e non tracciati, blocchi, operazioni Git in corso e commit detached senza un altro riferimento.
- **Mostra file ignorati** apre un elenco filtrabile per percorso, inclusi i file nelle cartelle ignorate. RepoPeek usa i nomi per riconoscere dipendenze, build e cache, senza leggere il contenuto o seguire i collegamenti simbolici. La classificazione è indicativa. Controlla l’elenco prima di eliminare la cartella. Per percorsi sconosciuti o potenzialmente importanti, come `.env` o un database locale, serve una spunta aggiuntiva. Se l’elenco o i metadati dei file cambiano, ripeti la verifica. Le stesse precauzioni valgono per la rimozione facoltativa del worktree insieme al branch dopo un merge.
- **Registrazioni obsolete** mostra l’anteprima dei percorsi mancanti. Prima di confermare controlla eventuali volumi scollegati. La pulizia riguarda solo i percorsi indicati e viene interrotta se l’elenco cambia.

## Server e rilasci

All’avvio RepoPeek aggiorna i repository e legge in parallelo lo stato dei server configurati. Git resta utilizzabile anche se una macchina è lenta o irraggiungibile. Al ritorno in primo piano aggiorna i repository e ricontrolla solo le macchine per cui sono trascorsi almeno cinque minuti dall’ultima lettura o dall’ultimo tentativo fallito. Cambiare repository o branch, modificare lo staging e creare un commit non avvia richieste ai server.

- In testata, **WN4** e **WN5** mostrano lo stato di ciascuna macchina. Passa il puntatore sul nome per vedere l’orario dell’ultima lettura e le segnalazioni. Fai clic per aprire direttamente la macchina. Durante la lettura compare un indicatore di attività.
- Il verde indica dati aggiornati senza avvisi. L’arancione segnala dati scaduti, accesso da verificare, problemi dei servizi oppure CPU, RAM o disco al 90% o più. Il rosso segnala una lettura fallita. Il grigio indica che manca la configurazione o si attende la prima lettura.
- **Server** apre l’inventario di WN4 o WN5, anche senza un repository aperto. La prima volta seleziona la macchina, inserisci il suo `STATUS_TOKEN` e scegli **Salva e aggiorna**. Occorre prima abilitare [il servizio di stato in infra](https://github.com/caporro/infra/blob/main/docs/deploy-https.md#stato-della-macchina). Il token di sola lettura viene conservato nel Portachiavi macOS, separato per macchina. **Accesso** consente di sostituirlo o rimuoverlo. La rimozione cancella anche il campione della macchina su questo Mac.
- Una singola richiesta `GET /status` su `https://wn4.kinetios.com` oppure `https://wn5.kinetios.com` restituisce CPU, RAM e disco della macchina, container Docker e servizi previsti ma assenti. Puoi filtrare per stato o nome, ordinare per CPU e RAM e aprire i dettagli senza altre richieste. I contatori di rete e disco sono cumulativi. Il trattino indica un dato indisponibile. Su più core, la CPU di un container può superare il 100%.
- **Live** richiede un campione ogni cinque secondi per la sola macchina selezionata. Uscire dal pannello, cambiare macchina, perdere il focus o ricevere un errore interrompe il ciclo. Il ritorno in primo piano mantiene Live disattivato. Una lettura già avviata può concludersi.
- **Rilasci** mostra le ultime 15 esecuzioni del workflow GitHub Actions per Kinetios, Kinetios Ops, Lume, MedicineMax, LoadMission e WorkLume. RepoPeek riconosce il progetto dall’URL GitHub di `origin` e usa GitHub CLI (`gh` da Homebrew) con l’accesso già configurato. **Segui** rilegge solo l’esecuzione scelta ogni cinque secondi. Alla conclusione verifica una volta la macchina associata se configurata. Il controllo si interrompe anche alla chiusura del pannello, alla perdita del focus, in caso di errore o dopo 30 minuti.
- La **cache** di WebKit conserva l’ultimo campione per macchina e l’elenco delle esecuzioni per progetto in locale. Aprendo il pannello, RepoPeek riutilizza i dati se hanno meno di cinque minuti. La scadenza da sola aggiorna gli indicatori senza avviare richieste. Puoi sempre forzare una lettura dal singolo pannello. Un errore conserva l’ultima lettura con il suo orario. Nessun token è scritto nella cache.
- Nel **grafo** le etichette Prod, Test e Dev identificano i commit dei container osservati in esecuzione. Un asterisco segnala un campione da aggiornare. Seleziona la versione per raggiungere il commit. Il conteggio misura i commit raggiungibili da HEAD successivi allo SHA osservato, inclusi i merge. Un riferimento assente, una storia divergente e un HEAD più vecchio hanno indicazioni distinte. L’esito di GitHub Actions descrive il workflow. I frontend esterni a Docker non ricevono un’etichetta di produzione sulla sola base di un’esecuzione riuscita.

RepoPeek non esegue deploy, non invia token di rilascio, non apre connessioni SSH per il monitoraggio e non modifica i tag.

Per una verifica puntuale senza aprire finestre, il comando `/Applications/RepoPeek.app/Contents/MacOS/repopeek --check-status wn4` legge il Portachiavi e stampa un riepilogo JSON. Sostituisci `wn4` con `wn5` per l’altra macchina. Durante la prima configurazione, `--install-status-token wn4` accetta il nuovo token da 43 caratteri solo tramite pipe privata. Verifica prima l’endpoint HTTPS, aggiunge la credenziale senza sostituire quelle esistenti e ripete la lettura usando il Portachiavi. Non inserire mai il token negli argomenti o nella cronologia del terminale.

## Dati e confini

Configurazione: `~/Library/Application Support/RepoPeek/config/settings.json`. Contiene versione del formato, percorsi, nomi personalizzati, tema e preferenze compatibili con le versioni precedenti. Il repository selezionato viene ripristinato al riavvio; il campo legacy vista lista/albero è accettato senza migrazioni. La navigazione dei file usa il tree. Le scritture sono atomiche e serializzate. Se il JSON non è leggibile viene preservato e viene mostrato il percorso da correggere; non viene sovrascritto.

Gli stati Git, la cronologia, i conteggi e le diff non vengono salvati. Il JSON esistente di Electron viene riutilizzato nello stesso percorso, senza migrazione distruttiva. WebKit può mantenere le proprie cache dell’interfaccia; non sono una cache degli stati Git.

React → comandi Tauri specifici → Rust → Git di sistema / lettura file. La webview non dispone di Node.js, di una shell generica o dell’accesso generico al filesystem. I comandi Git operano sui repository registrati e sui loro worktree verificati da Git. Rust controlla l’appartenenza del percorso al repository e valida gli argomenti delle operazioni. Navigazione esterna bloccata e CSP locale. Le operazioni disponibili includono stage/unstage, commit, checkout, creazione di branch, gestione worktree, confronto, merge locale, annullamento del merge, fetch, push, pull e salvataggio/ripristino stash. Il contenuto dei file cambia soltanto attraverso i comandi Git richiesti dall’utente. Le letture possono procedere in parallelo; le mutazioni attendono le letture in corso e sono esclusive. Operazioni Git incomplete e conflitti bloccano push/pull e stash. Il refresh legge fino a tre repository e la cronologia fino a due commit per volta, con un massimo globale di sei processi Git. Monaco e worker sono inclusi nella build, senza CDN, e caricati soltanto alla prima diff. Il monitoraggio opzionale usa esclusivamente le fonti specificate sopra.

Git usa porcelain v2 con terminatori NUL, percorsi letterali e lock opzionali disabilitati. Vengono disattivati aggiornamento automatico dell'indice, fsmonitor e lazy fetch; non vengono eseguiti diff esterni o textconv. Per Monaco si leggono i blob originali di HEAD/indice e i byte dei file locali, senza filtri smudge/textconv. Symlink: si mostra il percorso di destinazione, senza seguirlo.

I comandi stash non ricevono pathspec dall’interfaccia: per questi soli comandi Git può interpretare i propri pathspec interni `:(literal)`, necessari per salvare e rimuovere correttamente file non tracciati con nomi speciali.

## Casi particolari

| Caso                             | Comportamento                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| Staged                           | Ultimo commit → indice; anche prima del primo commit.                                            |
| Working                          | Indice → file locale.                                                                            |
| Non tracciato                    | Versione vuota → contenuto locale.                                                               |
| Eliminato                        | Versione precedente → versione vuota.                                                            |
| Rinominato                       | Percorso precedente e nuovo, con confronto delle versioni corrette.                              |
| Conflitto                        | Singola voce Working; contenuto attuale con eventuali marker, senza risoluzione o diff di merge. |
| Binario / non UTF-8              | Messaggio, senza anteprima.                                                                      |
| Oltre 2 MiB per versione         | Messaggio, senza diff; lettura limitata anche se il file cresce.                                 |
| Submodule                        | Una voce per sezione interessata; riepilogo dello stato, senza lista dei file interni.           |
| Repository assente / illeggibile | Rimane nella lista come non disponibile; si riprova al refresh.                                  |
| HEAD detached                    | Mostra l'identificativo breve del commit.                                                        |
| Modifica di soli permessi / nome | Messaggio quando il contenuto è invariato.                                                       |

Per rebase e reset usa Git o un altro client. La risoluzione manuale dei file in conflitto richiede un editor esterno.

## Verifica

```sh
npm test
npm run build
npm run test:smoke
```

I test Git lavorano esclusivamente su repository temporanei: stage/unstage di file e cartelle, commit del solo staging, staged/working, cronologia su branch locali e remoti, diff dei commit solo remoti, invalidazione delle pagine dopo cambi dei riferimenti, tag, primo commit, merge, preview storiche indipendenti dal working tree, conteggi delle righe, rinomine, nomi speciali, conflitti, symlink, binari, limiti, worktree, submodule e integrità delle operazioni di lettura. I test del tree verificano compattazione e aggregazione senza doppio conteggio. I test del grafo verificano corsie e colori, WIP, merge, continuità durante la paginazione, ricerca, filtri, riferimenti e conteggi di divergenza. I test JSON verificano persistenza, concorrenza e preservazione della configurazione corrotta.

`npm test` compila un driver Rust senza GUI e riutilizza i test Git/JSON esistenti contro il backend nativo. I test del tree e del grafo restano in TypeScript. Il driver non è incluso nel bundle desktop. `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --lib --locked` verifica inoltre che le letture siano concorrenti e le scritture esclusive.

I test Fetch/Push/Pull usano remoti temporanei locali e verificano aggiornamento dei riferimenti, pubblicazione del solo branch corrente, configurazioni matching/mirror/tag, upstream distinto dal remoto di push, fast-forward, dirty state, divergenza e rifiuto del push. I test Stash verificano staging/working separati, file binari e nomi speciali, ignorati, esclusione dei non tracciati, ripristino per hash dopo variazioni della lista, conflitti e merge incompleti.

`npm run build:ui` verifica TypeScript e compila l’interfaccia. `npm run test:smoke` compila l’interfaccia e una variante nativa con la feature opzionale `smoke`, la avvia con un profilo e repository temporanei e verifica direttamente nella WKWebView le tre colonne, ridimensionamento, paginazione, pin, filtri, ricerca e salto a HEAD su una storia di 131 commit, selezione e checkout, creazione e rimozione di un worktree, branch occupati, conferma del Push verso un altro nome, conteggi rispetto a tag e produzione simulata, confronto e merge locale, Fetch, Monaco, stage/unstage dalla UI, commit del solo staging, diff storiche, preferenze e validazione dei percorsi. Non accede ai repository personali. Se la finestra è nascosta e WebKit sospende i fotogrammi, il solo test usa un timer di riserva e ne riporta gli interventi in `timedFrames`. Le normali cancellazioni Monaco alla chiusura dell’editor sono conteggiate separatamente dagli errori JS. L’iniezione dei test e il comando che salva il rapporto esistono soltanto nella variante `smoke`, esclusa da `npm run package`. Lo smoke non automatizza il selettore cartelle, le scorciatoie di macOS o il riavvio dal Dock: questi richiedono anche una verifica manuale.

I test in `tests/monitor.test.ts` coprono avvio, ritorno in primo piano, aggiornamento manuale, indicatori, durata e invalidazione dei campioni, richieste simultanee, stati Docker e confronto fra commit. `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib` verifica anche gli indirizzi consentiti, il contratto della risposta e i metadati dei workflow. La prova nativa verifica anche gli indicatori e la disponibilità di Git durante una lettura lenta. Usa campioni e risposte GitHub simulati in un profilo temporaneo, con accesso al Portachiavi e alle macchine disattivato.
