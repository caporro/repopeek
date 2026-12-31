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
  function checkTitlebar() {
    const bar = document.querySelector('.titlebar');
    const bounds = bar.getBoundingClientRect();
    const items = bar.querySelectorAll('.brand > *, button');
    const gap =
      bar.querySelector('.titlebar-right').getBoundingClientRect().left -
      bar.querySelector('.brand').getBoundingClientRect().right;
    check(
      'Barra di 44 px su una riga con spazio per trascinare · ' + bar.clientWidth + ' px',
      bounds.height === 44 &&
        gap > 0 &&
        bar.scrollWidth <= bar.clientWidth &&
        [...items].every((item) => {
          const rect = item.getBoundingClientRect();
          return Math.abs(rect.top + rect.height / 2 - bounds.top - 22) <= 0.5;
        }),
    );
  }
  async function remoteChecks(api, path, sha) {
    // Simulate the focus state for this block even on a sleeping display.
    Object.defineProperty(document, 'hasFocus', { value: () => true });
    Object.defineProperty(document, 'hidden', { value: false });
    const node = (selector) => document.querySelector(selector);
    const open = () => node('.open-servers').click();
    const close = () => node('[aria-label="Chiudi pannello"]').click();
    const calls = [];
    const accessRetries = [];
    const indicator = (host) => node('.host-indicator[data-host="' + host + '"]');
    const emit = (event) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event, payload: null });
    let failed = false;
    let releaseSlowHost;
    const slowHost = new Promise((resolve) => {
      releaseSlowHost = resolve;
    });
    const graph = api.getGraphIndex;
    api.getGraphIndex = async (...args) => ({ ...(await graph(...args)), githubRepo: 'caporro/kinetios' });
    const inventory = api.inventory;
    api.inventory = async (repo) => ({
      ...(await inventory(repo)),
      githubRepo: repo === path ? 'caporro/kinetios' : null,
    });
    let configured = ['wn4', 'wn5'];
    api.configuredHosts = async () => configured;
    api.hostStatus = async (host, retryAccess) => {
      accessRetries.push(retryAccess);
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
    check(
      'Solo Aggiorna può riprovare un accesso negato al Portachiavi',
      accessRetries.slice(-4).join() === 'true,false,true,false',
    );
    node('.jump-run').click();
    await wait(
      () => !node('.remote-dialog') && node('.graph-row.selected .runtime-badge'),
      'salto al runtime sul grafo',
    );
    check('SHA esatto nel grafo', node('.graph-row.selected').dataset.hash === sha);
    const base = await wait(() => node('.repo-strip.selected .project-base'), 'produzione in sidebar');
    check(
      'Conteggio di progetto rispetto alla produzione',
      base.textContent.includes('Prod · v2.0.4') && base.querySelector('strong').textContent === '130',
    );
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
    checkTitlebar();
    const state = await api.refresh();
    const first = state.settings.repositories[0].path;
    const second = state.settings.repositories[1].path;
    graphStorageKeys.push('repopeek.graph.' + first, 'repopeek.graph.' + second);
    for (const root of [first, second])
      graphStorageKeys.push('repopeek.worktree.' + root, 'repopeek.worktreeMode.' + root);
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
    {
      const other = document.querySelector('.repo-strip:not(.selected)');
      await wait(
        () => card.querySelector('.project-base') && other.querySelector('.project-outgoing'),
        'conteggi iniziali dei due repository',
      );
      const fastCounts = card.querySelector('.project-state');
      const slowCounts = other.querySelector('.project-state');
      const previous = slowCounts.textContent;
      const refresh = api.refresh;
      const inventory = api.inventory;
      let release;
      const slow = new Promise((resolve) => {
        release = resolve;
      });
      const bar = document.querySelector('.titlebar');
      let resume;
      const pause = new Promise((resolve) => {
        resume = resolve;
      });
      api.refresh = async () => {
        await pause;
        return refresh();
      };
      api.inventory = async (path) => {
        const result = await inventory(path);
        if (path === second) await slow;
        result.refs.unshift([
          'refs/tags/v9.9.9',
          result.refs.find(([ref]) => ref === 'refs/heads/main')[1],
          '',
        ]);
        return result;
      };
      try {
        await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
          event: 'repopeek:refocused',
          payload: null,
        });
        await wait(() => bar.querySelector('.is-refreshing'), 'aggiornamento in corso');
        bar.style.width = '1000px';
        checkTitlebar();
        bar.style.removeProperty('width');
        resume();
        const updated = (row) => row.querySelector('.project-base')?.textContent.includes('v9.9.9');
        await wait(() => updated(card), 'nuovo conteggio del primo repository');
        check(
          'Al ritorno in primo piano il repository lento conserva colore e conteggi',
          fastCounts.isConnected &&
            slowCounts.isConnected &&
            other.querySelector('.repo-name.ahead') &&
            slowCounts.textContent === previous,
        );
        release();
        await wait(() => updated(other), 'nuovo conteggio del secondo repository');
      } finally {
        bar.style.removeProperty('width');
        api.refresh = refresh;
        resume();
        release();
        api.inventory = inventory;
      }
    }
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
      const localPin = (name) =>
        row(page.head).querySelector('[data-ref-key="branch:' + name + '"] .ref-pin');
      const pinSelect = document.querySelector('[aria-label="Branch fissato a sinistra"]');
      const previewPin = localPin('feature/preview');
      const bounds = previewPin.getBoundingClientRect();
      check(
        'Una punta per commit e puntine visibili anche sui branch liberi',
        row(page.head).querySelectorAll('.graph-lanes circle').length === 1 &&
          row(page.head).querySelectorAll('.branch-tip,.tag .ref-pin').length === 0 &&
          row(page.head).querySelectorAll('.ref-pin').length === 2 &&
          localPin('main').getAttribute('aria-pressed') === 'true' &&
          previewPin.getAttribute('aria-pressed') === 'false' &&
          bounds.width >= 14 &&
          previewPin.contains(
            document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2),
          ),
      );
      previewPin.click();
      await wait(() => pinSelect.value === 'refs/heads/feature/preview', 'pin dal nome del branch');
      localPin('feature/preview').click();
      await wait(() => !pinSelect.value && !document.querySelector('.graph-pin'), 'sgancio dalla puntina');
      pinSelect.value = 'refs/remotes/origin/main';
      pinSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(
        () => localPin('main').title === 'Sgancia origin/main',
        'riferimento remoto fissato sul gruppo',
      );
      row(page.head)
        .querySelector('.ref-origin')
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 440, clientY: 270 }),
        );
      const unpin = await wait(() => document.querySelector('.point-pin'), 'sgancio dal menu del globo');
      check(
        'Il menu del globo agisce sul remoto',
        unpin.textContent === 'Sgancia' &&
          document.querySelector('.point-menu strong').textContent === 'origin/main',
      );
      unpin.click();
      await wait(() => !pinSelect.value && !document.querySelector('.point-menu'), 'pin remoto rimosso');
      check('Il pin non cambia il commit selezionato', selectedHash() === page.head);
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
      check(
        'Solo conserva la corsia del branch senza duplicarne la punta',
        row(page.head).querySelectorAll('.ref-badge').length === 1 && !!localPin('feature/preview'),
      );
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
      'Locale e origin allineati condividono una sola etichetta con due icone',
      mainBadge.textContent === 'main' &&
        !!mainBadge.closest('.ref-badge').querySelector('.ref-origin[data-ref-key="remote:origin/main"]') &&
        !refRow.querySelector('.ref-badge.remote') &&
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
    const badgeBounds = mainBadge.closest('.ref-badge').getBoundingClientRect();
    const line = lanes.querySelector('[data-node-link]');
    const nodeBounds = lanes.querySelector('circle').getBoundingClientRect();
    const connector = line.getBoundingClientRect();
    const nearly = (x, y) => Math.abs(x - y) <= 1;
    check(
      'Etichetta, segmento e centro del nodo allineati e dello stesso colore',
      nearly(badgeBounds.right + 6, connector.left) &&
        nearly(connector.right, nodeBounds.left + nodeBounds.width / 2) &&
        nearly(connector.top, nodeBounds.top + nodeBounds.height / 2) &&
        nearly(
          refRow.getBoundingClientRect().top + refRow.getBoundingClientRect().height / 2,
          connector.top,
        ) &&
        getComputedStyle(mainBadge.closest('.ref-badge')).borderRightColor === getComputedStyle(line).stroke,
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
      'Quattro riferimenti raggruppati in tre etichette connesse a un solo nodo',
      badges.length === 3 &&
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
      'Riferimenti dello stesso commit con un solo colore',
      badges.every(
        (item) =>
          getComputedStyle(item).borderRightColor === getComputedStyle(lanes.querySelector('circle')).stroke,
      ),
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
    (
      await wait(() => card.querySelector('.project-outgoing:not(:disabled)'), 'freccia del progetto')
    ).click();
    const activeGroup = await wait(
      () => document.querySelector('.outgoing-list section[aria-label="main"]'),
      'commit del branch attivo',
    );
    check(
      'Pannello con upstream e titolo del commit attivo',
      activeGroup.textContent.includes('origin/main') &&
        activeGroup.textContent.includes('Native smoke commit'),
    );
    [...activeGroup.querySelectorAll('button')].find((b) => b.textContent === 'Push…').click();
    const confirmPush = await wait(
      () => document.querySelector('.tree-dialog .primary-button'),
      'conferma dal pannello',
    );
    check(
      'Il pannello chiede conferma anche per il push omonimo',
      confirmPush.textContent === 'Conferma push' && !document.querySelector('.tree-dialog .caution'),
    );
    document.querySelector('.tree-dialog footer button').click();
    await wait(() => !document.querySelector('.tree-dialog'), 'annullamento push dal pannello');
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
    {
      const node = (selector) => document.querySelector(selector);
      const button = (text) =>
        [...document.querySelectorAll('.tree-dialog button, .point-menu button')].find(
          (el) => el.textContent.trim() === text && !el.disabled,
        );
      const click = async (text) => (await wait(() => button(text), text)).click();
      const context = async (label) => {
        const el = await wait(
          () =>
            node('.graph-row [data-ref-key="remote:origin/main"]') &&
            !node('.branch-picker select').disabled &&
            node('.graph-row [data-ref-key="remote:origin/main"]'),
          label,
        );
        el.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 440, clientY: 270 }),
        );
      };
      await wait(() => card.querySelector('.project-base strong')?.textContent === '2', 'conteggio tag');
      check(
        'Commit unici su più branch e file separati dal tag',
        card.querySelector('.pending-counts .files')?.textContent === '✎2',
      );
      const topics = () => card.querySelector('.project-unmerged');
      check('Il progetto conta un branch fuori da main', topics()?.textContent.trim() === '1');
      topics().click();
      const topic = await wait(() => node('.topic-list section'), 'pannello branch da integrare');
      await wait(
        () => topic.textContent.includes('Incompatible change') && !topic.querySelector('[role=status]'),
        'titolo e simulazione',
      );
      check(
        'Anteprima del branch da integrare',
        topic.textContent.includes('feature/incompatible') &&
          topic.textContent.includes('Solo locale') &&
          topic.textContent.includes('Senza worktree') &&
          (topic.textContent.includes('Conflitti previsti') ||
            topic.textContent.includes('Nessun conflitto')) &&
          button('Confronta') &&
          button('Merge…'),
      );
      await click('Confronta');
      await wait(() => node('.merge-form select')?.value === 'main', 'confronto dei branch da integrare');
      check(
        'Il pannello apre il confronto senza eseguire il merge',
        node('.merge-form h2').textContent.includes('feature/incompatible → main') &&
          !button('Conferma merge'),
      );
      await click('Annulla');
      await wait(() => !node('.tree-dialog'), 'uscita dal confronto');
      topics().click();
      await click('Configura…');
      const alternative = await wait(
        () =>
          [...document.querySelectorAll('.topic-targets label')].find((el) =>
            el.textContent.includes('feature/incompatible'),
          ),
        'seconda destinazione',
      );
      alternative.querySelector('input').click();
      await click('Salva');
      await wait(() => topics().textContent === '0', 'due destinazioni');
      check(
        'Destinazioni salvate per progetto',
        JSON.parse(localStorage.getItem('repopeek.integrationTargets.' + first)).includes(
          'feature/incompatible',
        ),
      );
      await click('Configura…');
      await click('Ripristina predefiniti');
      await click('Mostra nel grafo');
      await wait(() => node('.graph-filter-reset') && node('.topic-count'), 'filtro branch da integrare');
      check(
        'Solo i branch da integrare e le destinazioni nel grafo',
        !node('[data-branch="feature/preview"]') &&
          node('[data-branch="main"]') &&
          node('[data-branch="feature/incompatible"] .topic-count')?.textContent === '+1',
      );
      node('.graph-filter-reset').click();
      await wait(() => node('[data-branch="feature/preview"]'), 'ripristino grafo completo');
      node('.graph-explorer-toggle').click();
      (await wait(() => node('.graph-topics'), 'filtro dal menu dei riferimenti')).click();
      await wait(() => node('.graph-filter-reset') && node('.topic-count'), 'filtro attivo dal menu');
      node('.graph-filter-reset').click();
      await wait(() => node('[data-branch="feature/preview"]'), 'ripristino dopo il filtro dal menu');
      card.querySelector('.project-outgoing').click();
      const local = await wait(() => node('.outgoing-list section'), 'branch rimasto locale');
      check(
        'Dopo il push di main il pannello spiega il commit su un altro branch',
        node('.outgoing-dialog strong').textContent.includes('1 commit distinto') &&
          local.textContent.includes('feature/incompatible') &&
          local.textContent.includes('Senza worktree') &&
          local.textContent.includes('Senza upstream') &&
          local.textContent.includes('Incompatible change') &&
          !button('Push…') &&
          button('Passa al branch') &&
          button('Crea worktree…'),
      );
      await click('Confronta e integra…');
      await wait(() => node('.merge-form select')?.value === 'main', 'confronto con main');
      check(
        'Il confronto dal pannello conserva la destinazione e il branch di origine',
        node('.merge-form h2').textContent.includes('feature/incompatible → main'),
      );
      await click('Annulla');
      await wait(() => !node('.tree-dialog'), 'chiusura del confronto');
      await context('menu sul remoto');
      await click('Crea worktree da qui…');
      const input = await wait(() => node('.tree-dialog input[placeholder]'), 'nuovo branch');
      setInput(input, 'newsletter');
      node('.tree-track input').click();
      await click('Crea e apri worktree');
      await wait(
        () => node('.branch-picker select')?.value === 'newsletter' && !toolbarButton('Push').disabled,
        'apertura nuovo worktree',
      );
      const child = (await api.refresh()).worktrees[first].find((w) => w.branch === 'newsletter');
      check(
        'Nuovo worktree senza duplicare la scheda',
        !!child &&
          node('.worktree-tabs [aria-selected=true]')?.textContent.includes('newsletter') &&
          document.querySelectorAll('.repo-strip').length === 2,
      );
      const activeTab = () => node('.worktree-tabs [aria-selected=true]');
      const inTree = (label) =>
        activeTab()?.textContent.includes(label) &&
        node('.branch-picker select')?.value === label &&
        !node('.branch-picker select').disabled;
      await wait(() => inTree('newsletter'), 'scheda attiva del worktree');
      const sidebar = node('.repository-sidebar');
      const other = node('.repo-strip:not(.selected)');
      const right = (el) => el.getBoundingClientRect().right;
      sidebar.style.maxHeight = '100px';
      try {
        const menu = card.querySelector('.repo-menu-trigger');
        const toggle = card.querySelector('.tree-toggle');
        check(
          'Menu allineati a destra con e senza selettore worktree',
          sidebar.scrollHeight > sidebar.clientHeight &&
            Math.abs(right(menu) - right(other.querySelector('.repo-menu-trigger'))) < 1 &&
            Math.abs(right(menu) - right(card.querySelector('.repo-name-row'))) < 1 &&
            right(toggle) <= menu.getBoundingClientRect().left,
        );
        if (CSS.supports('scrollbar-color', 'red blue')) {
          check(
            'Barre sottili e trasparenti fuori dalla zona del puntatore',
            [sidebar, node('.graph-scroll')].every((el) => {
              const style = getComputedStyle(el);
              const thumb = el.matches(':hover') ? 'rgb(89, 97, 111)' : 'rgba(0, 0, 0, 0)';
              return style.scrollbarWidth === 'thin' && style.scrollbarColor === thumb + ' rgba(0, 0, 0, 0)';
            }),
          );
        }
      } finally {
        sidebar.style.removeProperty('max-height');
      }
      const tabs = node('.worktree-tabs');
      check(
        'Schede sopra il grafo',
        tabs.querySelectorAll('[role=tab]').length === 3 &&
          tabs.querySelector('[role=tab]').textContent.includes('Tutti i worktree') &&
          tabs.getBoundingClientRect().bottom <= node('.history-graph').getBoundingClientRect().top,
      );
      await wait(
        () =>
          tabs.querySelector('.pending-counts .files') && activeTab().querySelector('.pending-counts .ok'),
        'stato dei worktree',
      );
      check(
        'Worktree principale con modifiche e push già completato',
        tabs.querySelector('.pending-counts .files').textContent === '✎2' &&
          !tabs.querySelector('.pending-counts .out') &&
          card.querySelector('.pending-counts .out')?.textContent === '↑1',
      );
      tabs.querySelectorAll('[role=tab]')[1].click();
      await wait(() => inTree('main'), 'scheda principale');
      activeTab().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await wait(() => inTree('newsletter'), 'passaggio tra schede da tastiera');
      node('[aria-label="Seleziona repository Second demo"]').click();
      await wait(
        () => !node('.worktree-tabs') && node('.repo-strip.selected') !== card,
        'progetto senza worktree',
      );
      card.querySelector('.project-outgoing').click();
      await wait(
        () => inTree('newsletter') && node('.outgoing-list section'),
        'ritorno al worktree selezionato',
      );
      check(
        'La freccia di un altro progetto apre il pannello nel worktree ricordato',
        node('.outgoing-dialog h2').textContent.includes('Native demo') &&
          node('.outgoing-list').textContent.includes('feature/incompatible'),
      );
      await click('Chiudi');
      await wait(() => !node('.tree-dialog'), 'chiusura del pannello');
      check(
        'Scheda salvata per singolo progetto',
        localStorage.getItem('repopeek.worktree.' + first) === child.path &&
          !localStorage.getItem('repopeek.worktree.' + second),
      );
      activeTab().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await wait(() => button('Apri nel Finder'), 'gestione dal tab');
      check(
        'Il worktree attivo spiega perché non può essere eliminato',
        !button('Rimuovi…') && node('.tree-dialog').textContent.includes('passa prima'),
      );
      await click('Annulla');
      toolbarButton('Push').click();
      await wait(() => button('Conferma push'), 'conferma verso branch diverso');
      check(
        'Conferma mostra origine e destinazione',
        node('.tree-dialog').textContent.includes('newsletter') &&
          node('.tree-dialog').textContent.includes('origin/main'),
      );
      await click('Annulla');
      await wait(() => !node('.tree-dialog'), 'push annullato');
      toolbarButton('Push').click();
      await click('Conferma push');
      await wait(
        () => node('.git-operation-status').textContent.includes('Push completato'),
        'push confermato sul remoto temporaneo',
      );
      const incompatible = await wait(
        () => node('.graph-row [data-branch="feature/incompatible"]'),
        'origine in conflitto',
      );
      incompatible.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 440, clientY: 270 }),
      );
      await click('Merge in newsletter…');
      await wait(() => node('.merge-form .tree-track input'), 'conflitti simulati');
      check(
        'Conflitto segnalato e conferma bloccata',
        !button('Conferma merge') && node('.merge-form details.caution').textContent.includes('code.ts'),
      );
      node('.merge-form .tree-track input').click();
      await click('Conferma merge');
      await wait(() => node('.merge-form h2')?.textContent.includes('Merge in sospeso'), 'merge in sospeso');
      await click('Chiudi');
      await wait(() => toolbarButton('Annulla merge…'), 'merge attivo nel worktree');
      const allTab = () => node('.worktree-tabs [role=tab]');
      const wip = (path) =>
        [...document.querySelectorAll('.wip-row')].find((r) => r.dataset.worktree === path);
      allTab().click();
      await wait(() => wip(child.path) && wip(first), 'due WIP nello stesso grafo');
      check(
        'Tutti mantiene separati i WIP su uno stesso commit',
        activeTab() === allTab() &&
          wip(first).textContent.includes('2 file') &&
          wip(child.path).textContent.includes('newsletter') &&
          wip(child.path).classList.contains('selected') &&
          document.querySelectorAll('.wip-row circle[stroke-dasharray]').length === 2,
      );
      wip(first).click();
      const stageNew = '[aria-label="Aggiungi file new.txt allo staging"]';
      const unstageNew = '[aria-label="Rimuovi file new.txt dallo staging"]';
      await wait(
        () => wip(first)?.classList.contains('selected') && node(stageNew) && !node(stageNew).disabled,
        'WIP del principale',
      );
      setInput(node('[aria-label="Titolo commit"]'), 'Bozza solo principale');
      node(stageNew).click();
      await wait(() => node(unstageNew) && !node(unstageNew).disabled, 'staging nel principale da Tutti');
      check(
        'Staging sulla sola cartella selezionata',
        (await api.getLocalStatus(first)).changes.some(
          (c) => c.path === 'new.txt' && c.section === 'staged',
        ) && (await api.getLocalStatus(child.path)).changes.some((c) => c.kind === 'conflict'),
      );
      node(unstageNew).click();
      await wait(() => node(stageNew) && !node(stageNew).disabled, 'unstaging in Tutti');
      node('.file-row[title="code.ts"]').click();
      await wait(
        () => node('.monaco-diff-editor .view-lines')?.textContent.includes('export'),
        'diff da Tutti',
      );
      node('.back-button').click();
      await wait(() => !node('.diff-panel'), 'ritorno ai WIP');
      node('[aria-label="Seleziona repository Second demo"]').click();
      await wait(() => !node('.worktree-tabs'), 'cambio progetto da Tutti');
      card.querySelector('.repo-select').click();
      await wait(() => wip(first) && wip(child.path), 'ripristino Tutti al cambio progetto');
      check(
        'Tutti salvato per progetto insieme al worktree operativo e alla bozza',
        activeTab() === allTab() &&
          localStorage.getItem('repopeek.worktreeMode.' + first) === 'all' &&
          !localStorage.getItem('repopeek.worktreeMode.' + second) &&
          node('[aria-label="Titolo commit"]').value === 'Bozza solo principale',
      );
      wip(child.path).click();
      await wait(
        () => wip(child.path)?.classList.contains('selected') && toolbarButton('Annulla merge…'),
        'WIP del worktree in conflitto',
      );
      check(
        'Il WIP selezionato cambia cartella senza uscire da Tutti né spostare la bozza',
        activeTab() === allTab() &&
          node('[aria-label="Titolo commit"]').value === '' &&
          !node(stageNew) &&
          node('.branch-picker select').value === 'newsletter',
      );
      node('.worktree-tabs [data-active-tree]').click();
      await wait(
        () => activeTab()?.textContent.includes('newsletter') && !wip(first),
        'ritorno al singolo worktree',
      );
      check(
        'La scheda singola sostituisce Tutti anche a parità di cartella',
        !localStorage.getItem('repopeek.worktreeMode.' + first) &&
          localStorage.getItem('repopeek.worktree.' + first) === child.path,
      );
      (await wait(() => toolbarButton('Annulla merge…'), 'annullamento nella barra Git')).click();
      await click('Annulla merge');
      await wait(
        () => inTree('newsletter') && !toolbarButton('Annulla merge…') && !toolbarButton('Push').disabled,
        'ripristino dopo annullamento',
      );
      const clean = await api.getLocalStatus(child.path);
      check('Annullamento ripristina la destinazione', clean.state === 'clean' && clean.head === child.head);
      await context('checkout remoto detached');
      await click('Checkout in Detached HEAD…');
      await click('Checkout detached');
      await wait(
        () =>
          node('.branch-picker select')?.value.startsWith('Detached') &&
          !node('.branch-picker select').disabled,
        'detached attivo',
      );
      check(
        'Detached disabilita Push e Pull',
        toolbarButton('Push').disabled && toolbarButton('Pull').disabled,
      );
      const select = node('.branch-picker select');
      select.value = 'main';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(() => button('Apri worktree'), 'scelta branch occupato');
      check('Offre apertura e checkout detached', !!button('Checkout detached qui'));
      await click('Apri worktree');
      await wait(
        () => node('.branch-picker select')?.value === 'main' && !node('.branch-picker select').disabled,
        'ritorno alla cartella principale',
      );
      if (!node('.tree-list')) card.querySelector('.tree-toggle').click();
      (await wait(() => node('.tree-line:not(.active) .icon-button'), 'azioni worktree')).click();
      await click('Mostra file ignorati');
      await wait(() => node('.ignored-scroll li'), 'file ignorati della cartella');
      check(
        'File locali prioritari anche in una cartella di build',
        node('.ignored-scroll li').textContent.includes('dist/.env.local') &&
          node('.ignored-scroll').textContent.includes('dist/app.js') &&
          !node('.ignored-files').textContent.includes('test-only'),
      );
      setInput(node('.ignored-browser input'), 'app.js');
      await wait(
        () => document.querySelectorAll('.ignored-scroll li').length === 1,
        'filtro dei file ignorati',
      );
      check('Filtro per percorso ignorato', node('.ignored-scroll li').textContent.includes('dist/app.js'));
      await click('Rimuovi…');
      const approve = await wait(() => node('.ignored-files input[type=checkbox]'), 'conferma file locali');
      check(
        'Nessuna eliminazione di file da verificare senza conferma',
        !button('Elimina cartella') && !approve.checked,
      );
      approve.click();
      await click('Elimina cartella');
      await wait(
        () =>
          !card.querySelector('.tree-toggle') && !node('.worktree-tabs') && !toolbarButton('Push').disabled,
        'rimozione worktree',
      );
      check(
        'Rimozione preserva branch e modifiche del principale',
        (await api.getGraphIndex(first)).commits.some((c) => c.branches.includes('newsletter')) &&
          (await api.getLocalStatus(first)).state === 'dirty',
      );
    }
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
    {
      const scroller = document.querySelector('.graph-scroll');
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll'));
      const row = await wait(
        () => document.querySelector('.graph-row [data-branch="long-history"]'),
        'ritorno alla punta da integrare',
      );
      const tip = (await api.getGraphIndex(second)).commits.find((c) =>
        c.branches.includes('long-history'),
      ).hash;
      row.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 440, clientY: 270 }),
      );
      const click = async (text) =>
        (
          await wait(
            () =>
              [...document.querySelectorAll('.tree-dialog button, .point-menu button')].find(
                (el) => !el.disabled && el.textContent.trim() === text,
              ),
            text,
          )
        ).click();
      await click('Confronta con main…');
      await wait(() => document.querySelector('.merge-form details'), 'anteprima di confronto');
      check(
        'Confronto senza checkout e senza merge',
        document.querySelector('.merge-form').textContent.includes('130 commit in ingresso') &&
          (await api.getLocalStatus(second)).head !== tip,
      );
      await click('Prepara merge…');
      await click('Conferma merge');
      await wait(
        () => document.querySelector('.merge-form h2')?.textContent.includes('Merge completato'),
        'esito del merge',
      );
      await click('Chiudi');
      const result = await api.getGraphIndex(second);
      check(
        'Fast-forward locale con origine preservata e senza push',
        result.head === tip &&
          result.commits[0].branches.includes('long-history') &&
          !result.commits[0].remoteBranches.includes('origin/main'),
      );
    }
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
