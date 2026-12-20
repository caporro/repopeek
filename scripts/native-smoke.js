// Injected only by a native build with the opt-in `smoke` Cargo feature.
(() => {
  // Keep the user's persistent remote snapshots out of the smoke webview.
  Object.defineProperty(window, 'localStorage', { value: window.sessionStorage });
  const errors = [],
    checks = [];
  const graphStorageKeys = [];
  let editorCancellations = 0;
  // On a sleeping display WebKit may stop delivering frames altogether.
  // The smoke harness still runs the real editor, worker and layout assertions.
  // Report timer-driven frames separately from a foreground run.
  let timedFrames = 0;
  const requestFrame = window.requestAnimationFrame.bind(window);
  const cancelFrame = window.cancelAnimationFrame.bind(window);
  const timers = new Map();
  window.requestAnimationFrame = (callback) => {
    const id = requestFrame((time) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
      callback(time);
    });
    if (document.hidden) {
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          cancelFrame(id);
          timedFrames++;
          callback(performance.now());
        }, 250),
      );
    }
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
    cancelFrame(id);
  };
  addEventListener('error', (event) => errors.push(event.message));
  addEventListener('unhandledrejection', (event) => {
    // Monaco cancels pending tokenization/diff work when its models are disposed.
    if (event.reason?.name === 'Canceled' && event.reason?.message === 'Canceled') {
      editorCancellations++;
      event.preventDefault();
      return;
    }
    errors.push(String(event.reason));
  });
  const wait = async (test, label) => {
    if (window.__TAURI_INTERNALS__?.invoke)
      void window.__TAURI_INTERNALS__.invoke('smoke_progress', { label });
    const started = Date.now();
    while (Date.now() - started < 30000) {
      const value = test();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const graph = document.querySelector('.graph-scroll');
    const status = {
      selection: document.querySelector('.graph-row.selected')?.dataset.hash,
      detail: document.querySelector('.selection-heading strong')?.title,
      scroll: graph?.scrollTop,
      rows: graph?.querySelectorAll('.graph-row').length,
      last: graph?.querySelector('.graph-row:last-child')?.dataset.hash,
      result: document.querySelector('.graph-search [role="status"]')?.textContent,
      visibility: document.visibilityState,
      timedFrames,
      editors: document.querySelectorAll('.monaco-editor').length,
      error: document.querySelector('[role="alert"]')?.textContent,
    };
    throw new Error(`Timeout: ${label} ${JSON.stringify(status)}`);
  };
  const check = (label, value) => {
    if (!value) throw new Error(label);
    checks.push(label);
  };
  const setInput = (node, value) => {
    const prototype =
      node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const refreshUI = async () => {
    document.querySelector('.refresh-button').click();
    await wait(() => !document.querySelector('.refresh-button').disabled, 'refresh');
  };
  async function remoteChecks(api, path, sha) {
    // Simulate the focus state for this block even on a sleeping display.
    Object.defineProperty(document, 'hasFocus', { value: () => true });
    Object.defineProperty(document, 'hidden', { value: false });
    const node = (selector) => document.querySelector(selector);
    const open = () => node('.open-servers').click();
    const close = () => node('[aria-label="Chiudi pannello"]').click();
    const calls = [];
    const indicator = (host) => node('.host-indicator[data-host="' + host + '"]');
    const emit = (event) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event, payload: null });
    let failed = false;
    let releaseSlowHost;
    const slowHost = new Promise((resolve) => {
      releaseSlowHost = resolve;
    });
    const graph = api.getGraphIndex;
    api.getGraphIndex = async (...args) => ({ ...(await graph(...args)), githubRepo: 'caporro/kinetios' });
    let configured = ['wn4', 'wn5'];
    api.configuredHosts = async () => configured;
    api.hostStatus = async (host) => {
      calls.push(host);
      if (host === 'wn5') await slowHost;
      if (failed) throw new Error('Host non raggiungibile');
      return {
        schema: 1,
        host,
        observedAt: new Date().toISOString(),
        cpuPercent: 26,
        memoryUsedBytes: 1024,
        memoryTotalBytes: 8192,
        diskUsedBytes: 2048,
        diskTotalBytes: 4096,
        services: [
          {
            name: 'kinetios-api',
            service: 'kinetios-api',
            expected: 'running',
            state: 'running',
            health: 'healthy',
            sourceSha: sha,
            version: 'v2.0.4',
            cpuPercent: 3.5,
            memoryUsedBytes: 1048576,
            restarts: 2,
            startedAt: new Date(Date.now() - 3600000).toISOString(),
          },
          { name: 'readit', service: 'readit', expected: 'suspended', state: 'exited', exitCode: 0 },
          ...(host === 'wn4'
            ? [{ name: 'absent', service: 'absent', expected: 'running', state: 'missing' }]
            : []),
        ],
      };
    };
    api.releaseRuns = async (repo, slug, id) => {
      if (repo !== path || slug !== 'caporro/kinetios') throw new Error('Progetto inatteso');
      calls.push(id ?? 'runs');
      return [
        {
          id: 92,
          headSha: sha,
          headBranch: 'test-ref',
          status: id ? 'completed' : 'in_progress',
          conclusion: id ? 'success' : null,
          event: 'push',
          updatedAt: new Date().toISOString(),
        },
      ];
    };
    await refreshUI();
    await wait(() => node('.open-releases'), 'riconoscimento repository per rilasci');
    await wait(
      () =>
        node('.runtime-bar code')?.textContent === 'v2.0.4' &&
        indicator('wn5').getAttribute('aria-busy') === 'true',
      'versione senza aprire Server',
    );
    check(
      'Git e grafo usabili durante la lettura parallela dei server',
      calls.join() === 'wn4,wn5' &&
        !node('.refresh-button').disabled &&
        !node('.remote-dialog') &&
        indicator('wn4').classList.contains('warn') &&
        indicator('wn4').title.includes('absent'),
    );
    await refreshUI();
    await wait(() => calls.length >= 3, 'refresh forzato con WN5 ancora occupato');
    check('La lettura in corso è condivisa e il refresh manuale rilegge WN4', calls.join() === 'wn4,wn5,wn4');
    releaseSlowHost();
    await wait(() => indicator('wn5').classList.contains('ok'), 'WN5 aggiornato');
    check(
      'Indicatore verde con orario, senza allarme per i sospesi',
      indicator('wn5').title.includes('Ultima lettura'),
    );
    indicator('wn5').click();
    await wait(
      () => node('.machine-switch button:last-child[aria-pressed=true]') && node('.service-row'),
      'apertura diretta di WN5',
    );
    check('Clic su WN5 apre la macchina indicata senza duplicare la richiesta', calls.length === 3);
    close();
    configured = ['wn4'];
    calls.length = 0;
    await emit('repopeek:refresh-requested');
    await wait(
      () =>
        calls.length === 1 &&
        indicator('wn5')?.title.includes('Da configurare') &&
        !node('.refresh-button').disabled,
      'evento del menu Aggiorna',
    );
    check(
      'Il comando del menu forza il server configurato e disattiva quello senza token',
      calls[0] === 'wn4' && indicator('wn5').classList.contains('muted'),
    );
    open();
    await wait(() => document.querySelectorAll('.service-row').length === 3, 'inventario Server');
    const live = () => node('.monitor-toolbar button[aria-pressed]');
    check(
      'Solo una chiamata per macchina, Live inattivo',
      calls.join() === 'wn4' && live().getAttribute('aria-pressed') === 'false',
    );
    const table = node('.monitor-table');
    check(
      'Metriche e stato atteso/assente',
      table.textContent.includes('3,5%') &&
        table.textContent.includes('1 MiB') &&
        table.textContent.includes('Sospeso') &&
        table.textContent.includes('Assente') &&
        table.scrollWidth <= table.clientWidth + 1,
    );
    node('.service-row button[title="kinetios-api"]').click();
    await wait(() => node('.container-details')?.textContent.includes(sha), 'SHA nei dettagli Docker');
    const filter = node('[aria-label="Filtra container"]');
    setInput(filter, 'readit');
    await wait(() => document.querySelectorAll('.service-row').length === 1, 'ricerca container');
    node('.machine-switch button:last-child').click();
    await wait(() => node('.token-form input[type=password]'), 'accesso a macchina non configurata');
    check('Nessuna chiamata senza token', calls.length === 1);
    close();
    await wait(
      () => !node('.remote-dialog') && node('.runtime-bar code')?.textContent === 'v2.0.4',
      'versione nel grafo',
    );
    open();
    await wait(() => node('.service-row'), 'riapertura Server da cache');
    let localReads = 0;
    const localRefresh = api.refresh;
    api.refresh = async () => {
      localReads++;
      return localRefresh();
    };
    await emit('repopeek:refocused');
    await wait(
      () => localReads > 0 && !node('.refresh-button').disabled,
      'refresh al ritorno in primo piano',
    );
    api.refresh = localRefresh;
    check('Il ritorno in primo piano riusa i campioni recenti', calls.length === 1);
    live().click();
    await wait(
      () => calls.length === 2 && live().getAttribute('aria-pressed') === 'true',
      'modalità Live esplicita',
    );
    window.dispatchEvent(new Event('blur'));
    await wait(() => live().getAttribute('aria-pressed') === 'false', 'arresto Live alla perdita di focus');
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 5100));
    check('Live resta spento al ritorno in primo piano', calls.length === 2);
    failed = true;
    node('.monitor-toolbar button:last-child').click();
    await wait(() => node('.monitor-error'), 'errore remoto');
    check('Errore visibile, ultima lettura conservata', !!node('.service-row') && !!node('.sample-time.old'));
    check(
      'Errore di lettura visibile anche in testata',
      indicator('wn4').classList.contains('bad') && indicator('wn4').title.includes('Host non raggiungibile'),
    );
    failed = false;
    close();
    await wait(() => !node('.remote-dialog'), 'chiusura Server');
    node('.open-releases').click();
    await wait(() => node('.releases tbody button[aria-pressed]'), 'azioni GitHub');
    node('.releases tbody button[aria-pressed]').click();
    await wait(
      () => node('.releases')?.textContent.includes('Riuscito') && calls.length === 6,
      'esito e ultima verifica della macchina',
    );
    check(
      'Segui interroga solo il run scelto e verifica il server a fine rilascio',
      calls.join() === 'wn4,wn4,wn4,runs,92,wn4',
    );
    node('.jump-run').click();
    await wait(
      () => !node('.remote-dialog') && node('.graph-row.selected .runtime-badge'),
      'salto al runtime sul grafo',
    );
    check('SHA esatto nel grafo', node('.graph-row.selected').dataset.hash === sha);
  }
  async function run() {
    await wait(
      () =>
        window.repopeek &&
        document.querySelectorAll('.repo-strip').length === 2 &&
        document.querySelector('.file-row'),
      'UI iniziale',
    );
    const api = window.repopeek;
    const state = await api.refresh();
    const first = state.settings.repositories[0].path;
    const second = state.settings.repositories[1].path;
    graphStorageKeys.push('repopeek.graph.' + first, 'repopeek.graph.' + second);
    check(
      'WebKit senza Node/Electron nel renderer',
      typeof window.require === 'undefined' && typeof window.process === 'undefined',
    );
    check(
      'Migrazione JSON e repository selezionato',
      document.querySelector('.repo-strip.selected').getAttribute('aria-label') === 'Repository Native demo',
    );
    check(
      'Tre colonne visibili',
      document.querySelector('.repository-sidebar').getBoundingClientRect().width > 0 &&
        document.querySelector('.repository-center').getBoundingClientRect().width > 0 &&
        document.querySelector('.selection-panel').getBoundingClientRect().width > 0,
    );
    const card = document.querySelector('.repo-strip.selected');
    check(
      'Sidebar compatta con azioni nel menu',
      !document.querySelector('.sidebar-heading, .repo-actions') &&
        card.getBoundingClientRect().height < 90 &&
        !card.querySelector('.repo-menu-panel'),
    );
    const toolbar = document.querySelector('.git-toolbar');
    const toolbarButton = (label) =>
      [...toolbar.querySelectorAll('button')].find((button) => button.textContent.trim() === label);
    check(
      'Push Pull Stash sopra il grafo',
      ['Push', 'Pull', 'Stash'].every((label) => toolbarButton(label)) &&
        toolbar.getBoundingClientRect().bottom <=
          document.querySelector('.history-graph').getBoundingClientRect().top &&
        toolbarButton('Pull').disabled,
    );
    check(
      'Monaco caricato su richiesta',
      !performance.getEntriesByType('resource').some((resource) => resource.name.includes('CodeDiff-')),
    );
    const page = await api.getHistory(first);
    check(
      'Cronologia e paginazione native',
      page.commits.length === 20 &&
        !!page.nextCursor &&
        (await api.getHistory(first, page.nextCursor)).commits.length > 0,
    );
    const rows = () => [...document.querySelectorAll('.graph-row:not(.wip-row)')].map((row) => row.title);
    const graphScroll = document.querySelector('.graph-scroll');
    const shownCommits = (count) => rows().length === count && !document.querySelector('.history-loading');
    await wait(() => shownCommits(40), '40 commit al primo caricamento');
    graphScroll.scrollTop = graphScroll.scrollHeight;
    await wait(() => shownCommits(60), 'caricamento automatico allo scorrimento');
    // The new bottom is outside the observed region until the user scrolls again.
    graphScroll.scrollTop = graphScroll.scrollHeight;
    await wait(() => shownCommits(66), 'ultima pagina caricata automaticamente');
    check('Paginazione automatica fino a esaurimento', !document.querySelector('.load-history'));
    graphScroll.scrollTop = 0;
    const beforeRefresh = rows();
    const originalHistory = api.getGraphIndex;
    let historyRequests = 0;
    api.getGraphIndex = (...args) => {
      historyRequests++;
      return originalHistory(...args);
    };
    await refreshUI();
    await wait(
      () => historyRequests >= 1 && !document.querySelector('.history-loading'),
      'refresh delle pagine caricate',
    );
    api.getGraphIndex = originalHistory;
    check(
      'Refresh conserva i commit precedenti senza duplicati',
      JSON.stringify(rows()) === JSON.stringify(beforeRefresh),
    );
    {
      const selectedHash = () => document.querySelector('.graph-row.selected')?.dataset.hash;
      const initialHash = [...document.querySelectorAll('.graph-row')].at(-1).dataset.hash;
      const sideHash = page.commits.find((commit) => commit.subject === 'Incompatible change').hash;
      const row = (hash) => document.querySelector(`.graph-row[data-hash="${hash}"]`);
      const key = (node, key) => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const search = document.querySelector('[aria-label="Cerca nella cronologia"]');
      setInput(search, 'Initial');
      await wait(
        () => document.querySelector('.graph-search [role="status"]')?.textContent === '1',
        'un risultato',
      );
      key(search, 'Enter');
      await wait(() => selectedHash() === initialHash && graphScroll.scrollTop > 0, 'salto al primo commit');
      check('Ricerca e centratura del commit più vecchio', row(initialHash).title.includes('Initial'));
      key(search, 'Escape');
      document.querySelector('[aria-label="Vai a HEAD"]').click();
      await wait(() => selectedHash() === page.head && !search.value, 'ritorno a HEAD');
      check('HEAD selezionato sulla corsia principale', row(page.head).classList.contains('is-pinned'));
      const branchTip = () => row(page.head)?.querySelector('[data-tip="feature/preview"]');
      check(
        'Il branch sullo stesso SHA ha un ramo separato e un solo nodo di commit',
        branchTip()?.getBoundingClientRect().left >
          row(page.head).querySelector('.graph-lanes circle').getBoundingClientRect().right &&
          row(page.head).querySelectorAll('.graph-lanes circle').length === 1 &&
          row(page.head).querySelectorAll('.branch-tip').length === 2 &&
          row(page.head).querySelectorAll('[data-tag="v1.0"]').length === 1,
      );

      const picker = document.querySelector('[aria-label="Branch e tag"]');
      const refAction = (name, action) =>
        document.querySelector(`.graph-ref-entry[data-ref="refs/heads/${name}"] [data-action="${action}"]`);
      picker.click();
      const refSearch = await wait(
        () => document.querySelector('[aria-label="Cerca branch o tag"]'),
        'elenco riferimenti',
      );
      setInput(refSearch, 'incompatible');
      await wait(() => document.querySelectorAll('.graph-ref-entry').length === 1, 'filtro dei riferimenti');
      refAction('feature/incompatible', 'pin').click();
      await wait(() => row(sideHash)?.classList.contains('is-pinned'), 'pin sul branch laterale');
      check('Il pin sposta il branch a sinistra', row(sideHash).dataset.column === '0');
      setInput(refSearch, '');
      await wait(() => refAction('main', 'pin'), 'ripristino elenco riferimenti');
      refAction('main', 'pin').click();
      await wait(
        () => !row(sideHash)?.classList.contains('is-pinned') && row(page.head)?.dataset.column === '0',
        'pin su main',
      );
      refAction('feature/preview', 'solo').click();
      await wait(() => shownCommits(65) && !document.querySelector('.wip-row'), 'Solo sul branch preview');
      check('Solo nasconde WIP e cronologia estranea', !row(sideHash) && row(page.head));
      check('Solo conserva la corsia del branch senza duplicarne la punta', !branchTip());
      refAction('feature/preview', 'solo').click();
      await wait(() => shownCommits(66), 'disattivazione Solo');
      refAction('feature/incompatible', 'hide').click();
      await wait(() => shownCommits(65) && document.querySelector('.wip-row'), 'branch laterale nascosto');
      check('Nascondi preserva la linea attiva', !row(sideHash) && row(page.head));
      key(refSearch, 'Escape');
      await wait(() => picker.getAttribute('aria-expanded') === 'false', 'chiusura elenco riferimenti');
      document.querySelector('[aria-label="Mostra tutti i riferimenti"]').click();
      await wait(() => shownCommits(66) && row(sideHash), 'ripristino del grafo');
      check('Esplorazione senza checkout', (await api.getLocalStatus(first)).branch === 'main');
      document.querySelector('.wip-row').click();
      await wait(() => document.querySelector('.wip-row.selected'), 'ritorno al WIP');
    }
    const branchPicker = document.querySelector('[aria-label="Cambia branch"]');
    const chooseBranch = (value) => {
      branchPicker.value = value;
      branchPicker.dispatchEvent(new Event('change', { bubbles: true }));
    };
    check(
      'Selettore con i soli branch locali',
      Array.from(branchPicker.options, (option) => option.value).join() ===
        'feature/incompatible,feature/preview,main',
    );
    chooseBranch('feature/incompatible');
    await wait(() => document.querySelector('.notice[role="alert"]'), 'checkout incompatibile rifiutato');
    check('HEAD resta su main in caso di conflitto', (await api.getLocalStatus(first)).branch === 'main');
    await wait(() => !branchPicker.disabled && shownCommits(66), 'cronologia dopo il cambio rifiutato');
    const mainBadge = document.querySelector('.graph-row [data-branch="main"]');
    const refRow = mainBadge.closest('.graph-row');
    check(
      'Locale e upstream separati con icone distinte',
      mainBadge.textContent === 'main' &&
        refRow.querySelector('.ref-badge.remote')?.textContent === 'origin/main' &&
        document.querySelector('.graph-sync').textContent.includes('↑0 ↓0'),
    );
    const divider = document.querySelector('[aria-label="Larghezza branch e tag"]');
    const oldWidth = divider.getAttribute('aria-valuenow');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await wait(
      () => Number(divider.getAttribute('aria-valuenow')) === Number(oldWidth) + 10,
      'aumento larghezza colonna',
    );
    divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await wait(() => divider.getAttribute('aria-valuenow') === oldWidth, 'ripristino larghezza colonna');
    check('Ridimensionamento e reset delle colonne', graphScroll.scrollWidth <= graphScroll.clientWidth);
    const graphDivider = document.querySelector('[aria-label="Larghezza grafo"]');
    const lanes = refRow.querySelector('.graph-lanes');
    const width = lanes.getBoundingClientRect().width;
    graphDivider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await wait(() => lanes.getBoundingClientRect().width === width + 10, 'ridimensionamento del grafo');
    graphDivider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(() => lanes.getBoundingClientRect().width === width, 'reset larghezza grafo');
    const badgeBounds = mainBadge.getBoundingClientRect();
    const line = lanes.querySelector('path');
    const nodeBounds = lanes.querySelector('circle').getBoundingClientRect();
    const connector = line.getBoundingClientRect();
    const nearly = (x, y) => Math.abs(x - y) <= 1;
    check(
      'Etichetta, segmento e centro del nodo allineati e dello stesso colore',
      nearly(badgeBounds.right, connector.left) &&
        nearly(connector.right, nodeBounds.left + nodeBounds.width / 2) &&
        nearly(connector.top, nodeBounds.top + nodeBounds.height / 2) &&
        nearly(badgeBounds.top + badgeBounds.height / 2, connector.top) &&
        getComputedStyle(mainBadge).borderRightColor === getComputedStyle(line).stroke,
    );
    check(
      'Cerchio tratteggiato del WIP distinto dal commit ordinario',
      !!document.querySelector('.wip-row circle[stroke-dasharray]') &&
        !lanes.querySelector('circle').hasAttribute('stroke-dasharray'),
    );
    mainBadge.focus();
    await wait(() => document.querySelector('.graph-row.unrelated'), 'evidenziazione della cronologia');
    check(
      'Evidenziati i genitori, senza il ramo incompatibile',
      refRow.classList.contains('related') &&
        document.querySelector('.graph-row.unrelated:not(.wip-row)').title.includes('Incompatible'),
    );
    mainBadge.blur();
    const preview = refRow.querySelector('[data-branch="feature/preview"]');
    const badges = [...refRow.querySelectorAll('.ref-badge')];
    check(
      'Quattro riferimenti leggibili e collegati senza aprire un menu',
      badges.length === 4 &&
        !refRow.querySelector('.ref-more') &&
        badges.every((item, i) => {
          const rect = item.getBoundingClientRect();
          const link = refRow.querySelector(`[data-ref-link="${item.dataset.refKey}"]`);
          return (
            rect.height > 0 &&
            rect.bottom <= refRow.getBoundingClientRect().bottom &&
            (!i || badges[i - 1].getBoundingClientRect().bottom < rect.top) &&
            nearly(rect.top + rect.height / 2, link.getBoundingClientRect().top) &&
            getComputedStyle(item).borderRightColor === getComputedStyle(link).stroke
          );
        }),
    );
    check(
      'Colore del ramo condiviso uguale al suo badge',
      getComputedStyle(preview).borderRightColor ===
        getComputedStyle(refRow.querySelector('[data-tip="feature/preview"]')).stroke,
    );
    const previewBox = preview.getBoundingClientRect();
    check(
      'Il secondo branch è raggiungibile direttamente col puntatore',
      preview.contains(
        document.elementFromPoint(previewBox.x + previewBox.width / 2, previewBox.y + previewBox.height / 2),
      ),
    );
    preview.click();
    await wait(() => refRow.classList.contains('selected'), 'click sul badge');
    await wait(
      () => document.querySelectorAll('.selection-heading [data-ref-key]').length === 4,
      'riferimenti nel dettaglio',
    );
    check(
      'Grafo e dettaglio usano gli stessi colori per ogni branch e tag',
      badges.every((item) => {
        const match = document.querySelector(`.selection-heading [data-ref-key="${item.dataset.refKey}"]`);
        return (
          match &&
          getComputedStyle(match).color === getComputedStyle(item).color &&
          getComputedStyle(match).borderLeftColor === getComputedStyle(item).borderRightColor
        );
      }),
    );
    check('Clic singolo seleziona senza checkout', (await api.getLocalStatus(first)).branch === 'main');
    preview.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await wait(() => !branchPicker.disabled && branchPicker.value === 'feature/preview', 'cambio dal badge');
    chooseBranch('main');
    await wait(() => !branchPicker.disabled && branchPicker.value === 'main', 'cambio dal selettore');
    check(
      'Cambio branch aggiorna testata e working tree',
      (await api.getLocalStatus(first)).branch === 'main',
    );
    const staged = await api.getDiff(first, 'staged:code.ts');
    const working = await api.getDiff(first, 'working:code.ts');
    check(
      'Diff staged e working indipendenti',
      staged.original === 'export const value = 1;\n' &&
        staged.modified === 'export const value = 2;\n' &&
        working.modified === 'export const value = 3;\n',
    );
    document.querySelector('.file-row[title="code.ts"]').click();
    await wait(
      () => document.querySelector('.monaco-diff-editor .view-lines')?.textContent.includes('export'),
      'Monaco WebKit e worker',
    );
    await wait(() => document.querySelector('.line-insert,.char-insert'), 'calcolo diff Monaco');
    check('Monaco reale in WebKit', document.querySelectorAll('.monaco-editor').length >= 2);
    check(
      'Editor scuro anche con la vecchia preferenza chiara',
      !!document.querySelector('.monaco-editor.vs-dark'),
    );
    document.querySelector('.back-button').click();
    await wait(() => !document.querySelector('.diff-panel'), 'ritorno al grafo');
    check('Editor rilasciato al ritorno al grafo', !document.querySelector('.monaco-editor'));
    const move = document.querySelector('[aria-label="Aggiungi file new.txt allo staging"]');
    move.click();
    await wait(
      () => document.querySelector('[aria-label="Rimuovi file new.txt dallo staging"]'),
      'staging dalla UI',
    );
    document.querySelector('[aria-label="Rimuovi file new.txt dallo staging"]').click();
    await wait(
      () => document.querySelector('[aria-label="Aggiungi file new.txt allo staging"]'),
      'unstaging dalla UI',
    );
    check(
      'Stage e unstage dalla UI',
      (await api.getLocalStatus(first)).changes.some((c) => c.path === 'new.txt' && c.section === 'working'),
    );
    setInput(document.querySelector('[aria-label="Titolo commit"]'), 'Native smoke commit');
    setInput(document.querySelector('[aria-label="Descrizione commit"]'), 'Only the index');
    await wait(() => !document.querySelector('.commit-submit').disabled, 'titolo commit');
    document.querySelector('.commit-submit').click();
    await wait(
      () =>
        document.querySelector('[aria-label="Titolo commit"]')?.value === '' &&
        !document.querySelector('.refresh-button').disabled,
      'commit dalla UI',
    );
    const after = await api.getLocalStatus(first);
    check(
      'Commit del solo staging',
      !after.changes.some((c) => c.section === 'staged') &&
        after.changes.some((c) => c.path === 'code.ts' && c.section === 'working') &&
        after.changes.some((c) => c.path === 'new.txt' && c.section === 'working'),
    );
    const history = await api.getHistory(first);
    check(
      'Commit persistito con descrizione',
      history.commits[0].subject === 'Native smoke commit' && history.commits[0].body === 'Only the index',
    );
    const commit = history.commits[0];
    const diff = await api.getCommitDiff(first, commit.hash, commit.changes[0].key);
    check(
      'Diff storica indipendente dal working',
      diff.type === 'text' && diff.modified === 'export const value = 2;\n',
    );
    await wait(() => !toolbarButton('Stash').disabled, 'azioni Git disponibili');
    toolbarButton('Stash').click();
    await wait(() => document.querySelector('.stash-dialog #stash-message'), 'dialog stash');
    setInput(document.querySelector('#stash-message'), 'Native UI stash');
    const saveStash = [...document.querySelectorAll('.stash-dialog button')].find(
      (button) => button.textContent.trim() === 'Salva stash',
    );
    await wait(() => !saveStash.disabled, 'salvataggio stash disponibile');
    saveStash.click();
    await wait(
      () => !document.querySelector('.stash-dialog') && !toolbarButton('Pull').disabled,
      'stash dalla UI',
    );
    check(
      'Stash dalla UI pulisce il working tree',
      (await api.getLocalStatus(first)).state === 'clean' && (await api.getStashes(first)).length === 1,
    );
    await wait(
      () => document.querySelector('.graph-sync')?.textContent.includes('↑1 ↓0'),
      'contatore del commit locale',
    );
    toolbarButton('Fetch').click();
    await wait(
      () =>
        toolbar.querySelector('[role="status"]').textContent.includes('Fetch completato') &&
        !toolbarButton('Push').disabled,
      'fetch dalla UI',
    );
    check('Fetch mantiene il commit locale', (await api.getLocalStatus(first)).head === commit.hash);
    toolbarButton('Push').click();
    await wait(
      () => toolbar.querySelector('[role="status"]').textContent.includes('Push completato'),
      'push dalla UI',
    );
    await wait(() => !toolbarButton('Pull').disabled, 'pull disponibile');
    await wait(
      () => document.querySelector('.graph-sync')?.textContent.includes('↑0 ↓0'),
      'riallineamento indice dopo il push',
    );
    toolbarButton('Pull').click();
    await wait(
      () => toolbar.querySelector('[role="status"]').textContent.includes('Pull completato'),
      'pull dalla UI',
    );
    check('Push e Pull dalla UI sul remoto temporaneo', !document.querySelector('.notice[role="alert"]'));
    await wait(() => !toolbarButton('Stash').disabled, 'ripristino stash disponibile');
    toolbarButton('Stash').click();
    const restore = await wait(
      () => document.querySelector('.stash-dialog [aria-label="Ripristina stash@{0}"]'),
      'stash salvato',
    );
    await wait(() => !restore.disabled, 'ripristino disponibile');
    restore.click();
    await wait(
      () => !document.querySelector('.stash-dialog') && !toolbarButton('Stash').disabled,
      'ripristino dalla UI',
    );
    const restored = await api.getLocalStatus(first);
    check(
      'Ripristino stash conserva file e stash salvato',
      restored.changes.some((change) => change.path === 'code.ts') &&
        restored.changes.some((change) => change.path === 'new.txt') &&
        (await api.getStashes(first)).length === 1,
    );
    check(
      'Tema sempre scuro senza selettore anche dopo il refresh',
      !document.querySelector('[aria-label="Tema"]') &&
        getComputedStyle(document.documentElement).colorScheme === 'dark' &&
        getComputedStyle(document.querySelector('.graph-scroll')).backgroundColor === 'rgb(23, 26, 32)' &&
        (await api.refresh()).settings.preferences.theme === 'light',
    );
    check(
      'Versione nella testata',
      /^v\d+\.\d+\.\d+$/.test(document.querySelector('.brand .version')?.textContent),
    );
    card.querySelector('.repo-menu-trigger').click();
    const menu = await wait(() => card.querySelector('.repo-menu-panel'), 'apertura menu repository');
    const actions = [...menu.querySelectorAll('button')];
    const down = actions.find((button) => button.textContent.trim() === 'Sposta giù');
    const bounds = down.getBoundingClientRect();
    check(
      'Menu ancorato al box con tutte le azioni',
      actions.length === 4 && !!down && down.contains(document.elementFromPoint(bounds.x + 6, bounds.y + 6)),
    );
    down.click();
    await wait(
      () => document.querySelector('.repo-strip') !== card && !document.querySelector('.repo-menu-panel'),
      'riordino dal menu',
    );
    check('Riordino dal menu persistito', (await api.refresh()).settings.repositories[0].path === second);
    {
      const { head, commits } = await api.getGraphIndex(second);
      const middle = commits.find((entry) => entry.subject === 'Long history 64');
      const merge = commits[0];
      check('HEAD oltre le prime 125 righe', commits.length > 125 && commits.at(-1).hash === head);
      document.querySelector('[aria-label="Seleziona repository Second demo"]').click();
      const tip = await wait(
        () => document.querySelector(`.graph-row.merge-row[data-hash="${merge.hash}"] .graph-lanes circle`),
        'merge del secondo repository',
      );
      check(
        'Nodo pieno per il merge',
        merge.parents.length === 2 &&
          tip.getAttribute('stroke-width') === '0' &&
          tip.getAttribute('fill') === 'var(--lane-color)',
      );
      const scroller = document.querySelector('.graph-scroll');
      const selectedInView = (hash) => {
        const selected = document.querySelector(`.graph-row.selected[data-hash="${hash}"]`);
        if (!selected || !document.querySelector('.selection-heading strong')?.title.startsWith(hash))
          return false;
        const bounds = selected.getBoundingClientRect();
        const area = scroller.getBoundingClientRect();
        return bounds.top >= area.top && bounds.bottom <= area.bottom + 1;
      };
      document.querySelector('[aria-label="Vai a HEAD"]').click();
      await wait(() => selectedInView(head), 'salto a HEAD fuori pagina');
      check(
        'Salto profondo senza montare l’intera cronologia',
        scroller.scrollTop > 0 &&
          rows().length < 100 &&
          !tip.isConnected &&
          !document.querySelector('.load-history'),
      );
      const search = document.querySelector('[aria-label="Cerca nella cronologia"]');
      setInput(search, middle.subject);
      await wait(
        () => document.querySelector('.graph-search [role="status"]')?.textContent === '1',
        'ricerca a metà cronologia',
      );
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(() => selectedInView(middle.hash), 'selezione di un commit nella finestra virtuale');
      check(
        'Ricerca profonda con dettaglio del file e DOM limitato',
        rows().length < 100 &&
          !!document.querySelector('.selection-panel .file-row[title="midpoint.txt"]') &&
          (await api.getLocalStatus(second)).head === head,
      );
      const remote = '.selection-heading [title="origin/long-history"]';
      check('Riferimento remoto presente prima del fetch', !!document.querySelector(remote));
      const fetchButton = [...document.querySelectorAll('.git-toolbar button')].find(
        (button) => button.textContent.trim() === 'Fetch',
      );
      await wait(() => !fetchButton.disabled, 'Fetch su Second demo disponibile');
      fetchButton.click();
      await wait(() => !fetchButton.disabled && !document.querySelector(remote), 'aggiornamento riferimento');
      check(
        'Fetch aggiorna il dettaglio del commit selezionato fuori pagina',
        selectedInView(middle.hash) &&
          !!document.querySelector('.selection-panel .file-row[title="midpoint.txt"]') &&
          (await api.getGraphIndex(second)).commits[0].remoteBranches.includes('origin/long-history'),
      );
    }
    try {
      await api.getDiff('/not-registered', 'working:code.ts');
      throw new Error('Repository esterno accettato');
    } catch (error) {
      check('Confine repository registrati', String(error).includes('Repository non presente'));
    }
    try {
      await api.stage(first, { path: '../outside', kind: 'file' });
      throw new Error('Traversal accettato');
    } catch (error) {
      check('Percorsi di mutazione validati', String(error).includes('non valido'));
    }
    await remoteChecks(api, second, (await api.getGraphIndex(second)).head);
    check('Nessun errore JS', errors.length === 0);
  }
  run()
    .finally(() => {
      for (const key of graphStorageKeys) localStorage.removeItem(key);
    })
    .then(() =>
      window.__TAURI_INTERNALS__.invoke('smoke_complete', {
        report: {
          ok: true,
          checks,
          errors,
          editorCancellations,
          timedFrames,
          version: document.querySelector('.brand .version')?.textContent,
          userAgent: navigator.userAgent,
        },
      }),
    )
    .catch((error) =>
      window.__TAURI_INTERNALS__.invoke('smoke_complete', {
        report: { ok: false, checks, errors, error: String(error), stack: error.stack },
      }),
    );
})();
