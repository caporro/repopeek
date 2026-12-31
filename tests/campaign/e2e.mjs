import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { fixture, check } from './browser.mjs';

test('registration persists after reload, rename and removal forms persist their changes (DOM activation)', async (t) => {
  const { page, button, file, git, capture, finish } = await fixture(t, 'profile', undefined, 'webkit');
  await button('Scegli cartelle').click();
  await button('Azioni per demo').click();
  // Exercise the form independently. Real pointer activation fails in repro/rename.mjs.
  await button('Rinomina').dispatchEvent('click');
  await page.locator('.rename-dialog input').fill('Cliente');
  await button('Salva').click();
  await check(button('Seleziona repository Cliente')).toBeVisible();
  assert.equal(JSON.parse(fs.readFileSync(file)).repositories[0].name, 'Cliente');
  await capture();
  await page.reload();
  await button('Azioni per Cliente').click();
  await button('Rimuovi dalla lista').dispatchEvent('click');
  await check(button('Scegli cartelle')).toBeVisible();
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).repositories, []);
  assert.equal(git('log', '-1', '--format=%s'), 'Initial');
  await finish();
});

test('working diff, index-only commit, stash, cancelled and confirmed push and restore', async (t) => {
  const { page, button, git, remote, toolbar, finish } = await fixture(
    t,
    'git',
    async ({ service, work, git, write }) => {
      write('code.ts', 'export const value = 2;');
      git('add', 'code.ts');
      write('code.ts', 'export const value = 3;');
      write('new.txt', 'untracked');
      await service('add', [work]);
    },
  );
  const tip = () => git('--git-dir=' + remote, 'rev-parse', 'release');
  const before = tip();
  const action = (name) => button(name, toolbar);
  const status = toolbar.getByRole('status');
  await page.locator('.file-row[title="code.ts"]').first().click();
  await check(page.locator('.monaco-diff-editor .view-lines').first()).toContainText('export');
  await page.locator('.back-button').click();
  await button('Aggiungi file new.txt allo staging').click();
  await check(button('Rimuovi file new.txt dallo staging')).toBeVisible();
  assert.equal(git('show', ':new.txt'), 'untracked');
  await button('Rimuovi file new.txt dallo staging').click();
  await check(button('Aggiungi file new.txt allo staging')).toBeVisible();
  await check(page.locator('.commit-submit')).toBeDisabled();
  const title = page.getByLabel('Titolo commit');
  await title.fill('Reviewed');
  await page.getByLabel('Descrizione commit').fill('Index only');
  await page.locator('.commit-submit').click();
  await check(title).toHaveValue('');
  assert.equal(git('log', '-1', '--format=%B'), 'Reviewed\n\nIndex only');
  assert.equal(git('show', 'HEAD:code.ts'), 'export const value = 2;');
  assert.equal(git('status', '--porcelain'), 'M code.ts\n?? new.txt');
  await check(action('Pull')).toBeDisabled();
  await action('Stash').click();
  await page.locator('#stash-message').fill('save work');
  await button('Salva stash').click();
  await check(action('Pull')).toBeEnabled();
  assert.equal(git('status', '--porcelain'), '');
  const stash = git('rev-parse', 'stash');
  await action('Fetch').click();
  await check(status).toContainText('Fetch completato');
  await action('Push').click();
  await check(page.getByRole('dialog')).toContainText('release');
  await button('Annulla').click();
  assert.equal(tip(), before);
  await action('Push').click();
  await button('Conferma push').click();
  await check(status).toContainText('Push completato');
  assert.equal(tip(), git('rev-parse', 'HEAD'));
  assert.equal(git('--git-dir=' + remote, 'branch', '--format=%(refname:short)'), 'release');
  await action('Pull').click();
  await check(status).toContainText('Pull completato');
  await action('Stash').click();
  await button('Ripristina stash@{0}').click();
  await check(button('Aggiungi file new.txt allo staging')).toBeVisible();
  assert.equal(git('status', '--porcelain'), 'M code.ts\n?? new.txt');
  assert.equal(git('rev-parse', 'stash'), stash);
  assert.match(git('diff'), /value = 3/);
  await finish();
});

async function topic(state, conflict = false) {
  const { git, work, service, write } = state;
  git('switch', '-c', 'topic');
  write('code.ts', 'export const value = 7;');
  git('commit', '-am', 'Feature');
  git('switch', 'main');
  if (conflict) {
    write('code.ts', 'export const value = 9;');
    git('commit', '-am', 'Independent');
  }
  await service('add', [work]);
}

test('topic review, graph filter, fast-forward and separately confirmed cleanup', async (t) => {
  const { page, button, git, finish } = await fixture(t, 'merge', topic);
  const topics = page.locator('.project-unmerged');
  const start = git('rev-parse', 'main'),
    tip = git('rev-parse', 'topic');
  await topics.click();
  await check(page.locator('.topic-list')).toContainText('Feature');
  await button('Confronta').click();
  await check(page.locator('.merge-form h2')).toContainText('topic → main');
  await check(button('Conferma merge')).toHaveCount(0);
  await button('Annulla').click();
  await topics.click();
  await button('Mostra nel grafo').click();
  await check(page.locator('[data-branch="topic"] .topic-count')).toHaveText('+1');
  await page.locator('.graph-filter-reset').click();
  await page.locator('.graph-row [data-branch="topic"]').click({ button: 'right' });
  await button('Merge in main…').click();
  await check(button('Conferma merge')).toBeEnabled();
  assert.equal(git('rev-parse', 'HEAD'), start);
  await button('Conferma merge').click();
  await check(page.locator('.merge-form h2')).toContainText('Merge completato');
  assert.equal(git('rev-parse', 'main'), tip);
  await button('Elimina branch locale…').click();
  await button('Conserva').click();
  assert.equal(git('rev-parse', 'topic'), tip);
  await button('Elimina branch locale…').click();
  await button('Conferma eliminazione').click();
  await check(page.locator('.merge-form')).toContainText('Origine locale rimossa');
  assert.equal(git('branch', '--list', 'topic'), '');
  assert.equal(git('rev-parse', 'origin/release'), start);
  await button('Chiudi').click();
  await finish();
});

test('predicted conflict needs consent, abort restores HEAD and work, detached disables sync', async (t) => {
  const { page, button, git, toolbar, finish } = await fixture(t, 'conflict', (state) => topic(state, true));
  const start = git('rev-parse', 'main');
  await page.locator('.graph-row [data-branch="topic"]').click({ button: 'right' });
  await button('Merge in main…').click();
  await check(page.locator('.merge-form details.caution')).toContainText('code.ts');
  await check(button('Conferma merge')).toBeDisabled();
  assert.equal(git('status', '--porcelain'), '');
  await page.locator('.merge-form .tree-track input').check();
  await button('Conferma merge').click();
  await check(page.locator('.merge-form h2')).toContainText('Merge in sospeso');
  assert.equal(git('status', '--porcelain'), 'UU code.ts');
  await button('Chiudi').click();
  await button('Annulla merge…', toolbar).click();
  await button('Annulla merge').click();
  await check(button('Push', toolbar)).toBeEnabled();
  assert.equal(git('rev-parse', 'HEAD'), start);
  assert.equal(git('status', '--porcelain'), '');
  await page.locator('.graph-row [data-ref-key="remote:origin/release"]').click({ button: 'right' });
  await button('Checkout in Detached HEAD…').click();
  await button('Checkout detached').click();
  await check(page.locator('.branch-picker select')).toHaveValue(/^Detached/);
  assert.equal(git('branch', '--show-current'), '');
  await check(button('Push', toolbar)).toBeDisabled();
  await check(button('Pull', toolbar)).toBeDisabled();
  await finish();
});

test('inactive worktree review hides file contents, requires consent and preserves its branch', async (t) => {
  const { page, button, git, root, finish } = await fixture(
    t,
    'removal',
    async ({ root, work, git, service }) => {
      git('worktree', 'add', '-b', 'review', root + '/review');
      fs.writeFileSync(work + '/.git/info/exclude', 'dist/\n');
      fs.mkdirSync(root + '/review/dist');
      fs.writeFileSync(root + '/review/dist/.env.local', 'synthetic-private-content');
      fs.writeFileSync(root + '/review/dist/app.js', 'built');
      await service('add', [work]);
    },
  );
  const tabs = page.locator('.worktree-tabs');
  await check(tabs.getByRole('tab')).toHaveCount(3);
  await tabs.getByRole('tab').first().click();
  await check(tabs.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab').filter({ hasText: 'main' }).click();
  await page.locator('.tree-toggle').click();
  await page.locator('.tree-line:not(.active) .icon-button').click();
  await button('Mostra file ignorati').click();
  await check(page.locator('.ignored-scroll li').first()).toContainText('dist/.env.local');
  await check(page.locator('.ignored-files')).not.toContainText('synthetic-private-content');
  await page.locator('.ignored-browser input').fill('app.js');
  await check(page.locator('.ignored-scroll li')).toHaveCount(1);
  await button('Rimuovi…').click();
  await check(button('Elimina cartella')).toBeDisabled();
  assert.equal(fs.readFileSync(root + '/review/dist/.env.local', 'utf8'), 'synthetic-private-content');
  await page.locator('.ignored-files input[type=checkbox]').check();
  await button('Elimina cartella').click();
  await check(tabs).toHaveCount(0);
  assert.equal(fs.existsSync(root + '/review'), false);
  assert.equal(git('rev-parse', 'review'), git('rev-parse', 'main'));
  assert.equal(git('status', '--porcelain'), '');
  await finish();
});

function sample(host, sha) {
  return {
    schema: 1,
    host,
    observedAt: '2026-12-24T11:00:00Z',
    cpuPercent: 93,
    memoryUsedBytes: 1024,
    memoryTotalBytes: 8192,
    diskUsedBytes: 0,
    diskTotalBytes: null,
    services: [
      {
        name: 'demo',
        service: 'kinetios-api',
        expected: 'running',
        state: 'running',
        health: 'healthy',
        sourceSha: sha,
        version: 'v1.0.0',
        cpuPercent: 3.5,
        memoryUsedBytes: 1048576,
        restarts: 2,
        startedAt: '2026-12-24T10:00:00Z',
      },
      { name: 'stopped', service: 'paused', expected: 'suspended', state: 'exited', exitCode: 0 },
      { name: 'missing', service: 'other', expected: 'running', state: 'missing' },
    ],
  };
}
test('Git works while monitoring waits, manual retry, last sample and separate workflow outcome', async (t) => {
  const gate = Promise.withResolvers(),
    attempts = [],
    runs = [];
  let fail = true;
  const { page, button, git, toolbar, finish } = await fixture(t, 'remote', async (s) => {
    const sha = s.git('rev-parse', 'HEAD');
    s.git('commit', '--allow-empty', '-m', 'Newer');
    const head = s.git('rev-parse', 'HEAD');
    await s.service('add', [s.work]);
    s.slug = 'caporro/kinetios';
    s.expectedError = (cmd, e) => cmd === 'host_status' && e.message === 'Accesso negato';
    s.mock.configured_hosts = () => ['wn4', 'wn5'];
    s.mock.host_status = async ({ host, retryAccess }) => {
      if (host === 'wn5') await gate.promise;
      else {
        attempts.push(retryAccess);
        if (fail) throw Error('Accesso negato');
      }
      return sample(host, sha);
    };
    s.mock.release_runs = ({ slug, runId }) => {
      assert.equal(slug, s.slug);
      runs.push(runId);
      return [
        {
          id: 92,
          headSha: head,
          headBranch: 'main',
          status: runId ? 'completed' : 'in_progress',
          conclusion: runId ? 'success' : null,
          event: 'push',
          updatedAt: new Date().toISOString(),
        },
      ];
    };
  });
  try {
    const slow = page.locator('.host-indicator[data-host="wn5"]');
    await check(slow).toHaveAttribute('aria-busy', 'true');
    await button('Fetch', toolbar).click();
    await check(toolbar.getByRole('status')).toContainText('Fetch completato');
    await check(slow).toHaveAttribute('aria-busy', 'true');
  } finally {
    gate.resolve();
  }
  await page.locator('.open-servers').click();
  await check(page.locator('.monitor-error')).toContainText('Accesso negato');
  assert.equal(attempts[0], false);
  fail = false;
  await button('Aggiorna').click();
  await check(page.locator('.service-row')).toHaveCount(3);
  assert.equal(attempts.at(-1), true);
  await button('demo').click();
  await check(page.locator('.container-details')).toContainText(git('rev-parse', 'HEAD~1'));
  await page.getByLabel('Filtra container').fill(' MISSING ');
  await check(page.locator('.service-row')).toHaveCount(1);
  await check(page.locator('.service-row')).toContainText('Assente');
  await page.getByLabel('Filtra container').clear();
  for (const filter of ['Fermi 1', 'Assenti 1', 'Attivi 1', 'Tutti 3']) {
    await button(filter).click();
    await check(page.locator('.service-row')).toHaveCount(filter === 'Tutti 3' ? 3 : 1);
  }
  fail = true;
  await button('Aggiorna').click();
  await check(page.locator('.sample-time.old')).toBeVisible();
  await check(page.locator('.service-row')).toHaveCount(3);
  fail = false;
  await button('Chiudi pannello').click();
  await page.locator('.open-releases').click();
  await page.locator('.releases tbody button[aria-pressed]').click();
  await check(page.locator('.releases')).toContainText('Riuscito');
  await check(page.locator('.runtime-bar > button code')).toHaveText('v1.0.0');
  assert.deepEqual(runs, [undefined, 92]);
  await page.locator('.jump-run').click();
  await check(page.locator('.graph-row.selected')).toHaveAttribute('data-hash', git('rev-parse', 'HEAD'));
  await check(page.locator('.graph-row.selected .runtime-badge')).toHaveCount(0);
  await check(page.locator('.runtime-badge').first()).toBeVisible();
  await finish();
});

test('search and pin survive graph reload and file tree stages exactly one folder', async (t) => {
  const { page, button, git, work, file, capture, finish } = await fixture(t, 'graph', async (s) => {
    await topic(s);
    s.git('tag', 'v1');
    fs.mkdirSync(s.work + '/nested');
    s.write('nested/a.md', 'one');
    s.write('nested/b.md', 'two');
    s.write('other.md', 'outside');
  });
  const start = git('rev-parse', 'main');
  const branch = git('rev-parse', 'topic');
  const search = page.getByLabel('Cerca nella cronologia');
  await search.fill('Feature');
  await check(page.locator('.graph-search [role=status]')).toHaveText('1');
  await search.press('Enter');
  await check(page.locator('.graph-row.selected')).toHaveAttribute('data-hash', branch);
  await check(page.locator('.selection-panel')).toContainText('code.ts');
  await search.press('Escape');
  await check(search).toHaveValue('');
  await button('Branch e tag').click();
  const ref = page.getByLabel('Cerca branch o tag');
  await ref.fill('missing');
  await check(page.locator('.graph-ref-list')).toContainText('Nessun riferimento');
  await ref.fill('topic');
  await button('Fissa a sinistra topic', page.locator('.graph-ref-list')).click();
  await button('Solo topic').click();
  await check(button('Rimuovi da Solo topic')).toBeVisible();
  await button('Rimuovi da Solo topic').click();
  await button('Nascondi topic').click();
  await check(page.locator('.graph-row [data-branch="topic"]')).toHaveCount(0);
  await button('Mostra topic').click();
  await ref.press('Escape');
  await check(page.locator('.graph-row [data-branch="topic"]')).toBeVisible();
  const separator = page.getByRole('separator').first();
  const width = Number(await separator.getAttribute('aria-valuenow'));
  await separator.press('ArrowRight');
  await check(separator).toHaveAttribute('aria-valuenow', String(width + 10));
  await capture();
  await page.reload();
  await check(separator).toHaveAttribute('aria-valuenow', String(width + 10));
  await check(page.getByLabel('Branch fissato a sinistra')).toHaveValue(/topic$/);
  await separator.press('Home');
  await page.locator('.wip-row').click();
  await button('Cartella nested').click();
  await check(page.locator('.file-row[title="nested/a.md"]')).toHaveCount(0);
  await button('Cartella nested').click();
  await button('Aggiungi cartella nested allo staging').click();
  await check(button('Rimuovi cartella nested dallo staging')).toBeVisible();
  assert.equal(git('diff', '--cached', '--name-only'), 'nested/a.md\nnested/b.md');
  await button('Stage tutto').click();
  await check(button('Stage tutto')).toHaveCount(0);
  assert.equal(git('diff', '--cached', '--name-only'), 'nested/a.md\nnested/b.md\nother.md');
  await button('Unstage tutto').click();
  await check(button('Unstage tutto')).toHaveCount(0);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  assert.equal(git('rev-parse', 'HEAD'), start);
  assert.equal(JSON.parse(fs.readFileSync(file)).repositories[0].path, work);
  await finish();
});

test('access is validated, retried and revoked without persisting form values', async (t) => {
  const value = 'a'.repeat(43),
    stored = new Set(),
    reads = [];
  let refuse = true;
  const { page, button, finish } = await fixture(t, 'access', async (s) => {
    s.expectedError = (cmd, e) => cmd === 'save_status_token' && e.message === 'Prova negata';
    s.mock.configured_hosts = () => [...stored];
    s.mock.save_status_token = ({ host, token }) => {
      assert.equal(token, value);
      if (refuse) throw Error('Prova negata');
      stored.add(host);
    };
    s.mock.remove_status_token = ({ host }) => {
      stored.delete(host);
    };
    s.mock.host_status = ({ host }) => {
      assert.ok(stored.has(host));
      reads.push(host);
      return sample(host, 'a'.repeat(40));
    };
  });
  await page.locator('.open-servers').click();
  const field = page.getByLabel('STATUS_TOKEN');
  await field.fill('short');
  await button('Salva e aggiorna').click();
  assert.deepEqual([...stored], []);
  await field.fill(value);
  await button('Salva e aggiorna').click();
  await check(page.locator('.token-form [role=alert]')).toContainText('Prova negata');
  assert.deepEqual(reads, []);
  refuse = false;
  await button('Salva e aggiorna').click();
  await check(page.locator('.service-row')).toHaveCount(3);
  await page.locator('.machine-switch button').last().click();
  await check(field).toHaveValue('');
  await page.locator('.machine-switch button').first().click();
  await button('Accesso').click();
  await button('Rimuovi accesso').click();
  assert.deepEqual([...stored], ['wn4']);
  await button('Conferma rimozione').click();
  await check(page.locator('.token-form')).toContainText('Collega WN4');
  assert.deepEqual([...stored], []);
  assert.deepEqual(reads, ['wn4']);
  assert.equal(
    await page.evaluate((text) => JSON.stringify([localStorage, sessionStorage]).includes(text), value),
    false,
  );
  await button('Chiudi pannello').click();
  await finish();
});

test('outgoing review refuses changed HEAD, then a fresh plan succeeds without publishing other tips', async (t) => {
  const { page, button, git, remote, toolbar, finish } = await fixture(t, 'outgoing', async (s) => {
    await topic(s);
    s.git('commit', '--allow-empty', '-m', 'Review me');
    s.expectedError = (cmd, e) => cmd === 'push' && e.message.includes('Ripeti il push');
  });
  const before = git('rev-parse', 'origin/release');
  await page.locator('.project-outgoing').click();
  const active = page.locator('.outgoing-list section[aria-label=main]');
  await check(active).toContainText('Review me');
  await check(page.locator('.outgoing-list section[aria-label=topic]')).toContainText('Senza upstream');
  await button('Push…', active).click();
  const review = page.getByRole('dialog');
  await check(review).toContainText(git('rev-parse', 'HEAD').slice(0, 12));
  git('commit', '--allow-empty', '-m', 'Updated');
  await button('Conferma push').click();
  await check(page.locator('.notice')).toContainText('Ripeti il push');
  assert.equal(git('--git-dir=' + remote, 'rev-parse', 'release'), before);
  await button('Chiudi messaggio').click();
  await button('Push', toolbar).click();
  await check(review).toContainText(git('rev-parse', 'HEAD').slice(0, 12));
  await button('Conferma push').click();
  await check(toolbar.getByRole('status')).toContainText('Push completato');
  assert.equal(git('--git-dir=' + remote, 'rev-parse', 'release'), git('rev-parse', 'HEAD'));
  assert.equal(git('--git-dir=' + remote, 'branch', '--list', 'topic'), '');
  await page.locator('.project-outgoing').click();
  await check(page.locator('.outgoing-list section')).toHaveCount(1);
  await button('Passa al branch').click();
  await check(page.locator('.branch-picker select')).toHaveValue('topic');
  assert.equal(git('branch', '--show-current'), 'topic');
  await finish();
});

test('linked checkout tracks a different name, protects the active tab and separates drafts and indexes', async (t) => {
  const { page, button, root, git, work, finish } = await fixture(t, 'linked', async (s) => {
    s.write('first.txt', 'local');
    await s.service('add', [s.work]);
  });
  const picker = page.locator('.branch-picker select');
  const linked = root + '/linked';
  const tab = page.getByRole('tab').filter({ hasText: 'review' });
  const title = page.getByLabel('Titolo commit');
  await title.fill('Draft in main');
  await page.locator('.graph-row [data-ref-key="remote:origin/release"]').click({ button: 'right' });
  await button('Crea worktree da qui…').click();
  await page.locator('.tree-dialog input[placeholder]').fill('review');
  await page.locator('.tree-track input').check();
  const directory = page.getByLabel('Nome della nuova cartella');
  await directory.fill('../outside');
  await check(button('Crea e apri worktree')).toBeDisabled();
  await directory.fill('linked');
  await button('Crea e apri worktree').click();
  await check(picker).toHaveValue('review');
  assert.equal(git('-C', linked, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/release');
  await tab.click({ button: 'right' });
  await check(page.getByRole('dialog')).toContainText('passa prima');
  await check(button('Rimuovi…')).toBeDisabled();
  await button('Annulla').click();
  fs.writeFileSync(linked + '/second.txt', 'other');
  await page.locator('.refresh-button').click();
  await check(button('Aggiungi file second.txt allo staging')).toBeVisible();
  await check(title).toHaveValue('');
  await title.fill('Draft in review');
  await tab.press('Home');
  await check(page.locator('.wip-row')).toHaveCount(2);
  await page.locator('.wip-row[data-worktree="' + work + '"]').click();
  await check(title).toHaveValue('Draft in main');
  await button('Aggiungi file first.txt allo staging').click();
  await check(button('Rimuovi file first.txt dallo staging')).toBeVisible();
  assert.equal(git('diff', '--cached', '--name-only'), 'first.txt');
  assert.equal(git('-C', linked, 'diff', '--cached', '--name-only'), '');
  await page.locator('.wip-row[data-worktree="' + linked + '"]').click();
  await check(title).toHaveValue('Draft in review');
  await tab.click();
  await check(tab).toHaveAttribute('aria-selected', 'true');
  await picker.selectOption('main');
  await button('Apri worktree').click();
  await check(picker).toHaveValue('main');
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(git('-C', linked, 'branch', '--show-current'), 'review');
  await finish();
});

test('project switch, keyboard reorder, drag and restored selection use the saved JSON', async (t) => {
  const { page, button, root, work, file, capture, finish } = await fixture(t, 'order', async (s) => {
    const second = s.root + '/second';
    s.git('clone', '-q', s.remote, second);
    s.choose.push(second);
    await s.service('add', s.choose);
  });
  const items = page.locator('.repo-strip');
  const state = () => JSON.parse(fs.readFileSync(file));
  await check(items).toHaveCount(2);
  await button('Azioni per demo').press('ArrowDown');
  await check(items.first()).toHaveAttribute('aria-label', 'Repository second');
  assert.deepEqual(
    state().repositories.map((x) => x.path),
    [root + '/second', work],
  );
  await items.first().press('Enter');
  await check(page.locator('.branch-picker select')).toHaveValue('release');
  await check.poll(() => state().preferences.selectedRepository).toBe(root + '/second');
  await button('Azioni per demo').dragTo(items.first(), { targetPosition: { x: 10, y: 5 } });
  await check(items.first()).toHaveAttribute('aria-label', 'Repository demo');
  assert.deepEqual(
    state().repositories.map((x) => x.path),
    [work, root + '/second'],
  );
  await capture();
  await page.reload();
  await check(page.locator('.repo-strip.selected')).toHaveAttribute('aria-label', 'Repository second');
  await button('Seleziona repository demo').click();
  await check(page.locator('.branch-picker select')).toHaveValue('main');
  await check.poll(() => state().preferences.selectedRepository).toBe(work);
  await finish();
});

test('graph retry, virtualized history, deep selection, keyboard navigation and stale decorations', async (t) => {
  const { page, button, git, work, finish } = await fixture(t, 'deep', async (s) => {
    const start = s.git('rev-parse', 'main');
    const commits = Array.from({ length: 132 }, (_, i) => {
      const msg = 'Milestone ' + (i + 1);
      return (
        'commit refs/heads/long\ncommitter Fixture <test@localhost> ' +
        (1700000000 + i) +
        ' +0000\ndata ' +
        msg.length +
        '\n' +
        msg +
        '\n' +
        (i ? '' : 'from ' + start + '\n') +
        (i === 65 ? 'M 100644 inline marker.txt\ndata 3\none\n' : '') +
        '\n'
      );
    }).join('');
    const { execFileSync } = await import('node:child_process');
    execFileSync('/usr/bin/git', ['-C', s.work, 'fast-import', '--quiet'], { input: commits + 'done\n' });
    await s.service('add', [s.work]);
    s.expectedError = (cmd, e) => cmd === 'get_graph_index' && e.message === 'Indice in pausa';
    s.mock.get_graph_index = () => {
      delete s.mock.get_graph_index;
      throw Error('Indice in pausa');
    };
  });
  await check(page.locator('.graph-error')).toContainText('Indice in pausa');
  await button('Ricarica cronologia').click();
  const tip = git('rev-parse', 'long'),
    middle = git('rev-parse', 'long~66');
  await check(page.locator('.graph-row[data-hash="' + tip + '"]')).toBeVisible();
  await button('Vai a HEAD').click();
  const selected = page.locator('.graph-row.selected');
  await check(selected).toHaveAttribute('data-hash', git('rev-parse', 'HEAD'));
  assert.ok((await page.locator('.graph-row').count()) < 100);
  await page.keyboard.press('Control+f');
  const search = page.getByLabel('Cerca nella cronologia');
  await check(search).toBeFocused();
  await search.fill('Milestone 66');
  await search.press('Enter');
  await check(selected).toHaveAttribute('data-hash', middle);
  await check(page.locator('.file-row[title="marker.txt"]')).toBeVisible();
  git('tag', 'mid', middle);
  await page.locator('.refresh-button').click();
  await check(page.locator('.selection-heading')).toContainText('mid');
  await search.fill('Milestone 12');
  await button('Risultato successivo').click();
  await check(selected).not.toHaveAttribute('data-hash', middle);
  await button('Risultato precedente').click();
  await search.press('Escape');
  const divider = page.getByRole('separator').first();
  const box = await divider.boundingBox();
  const start = Number(await divider.getAttribute('aria-valuenow'));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await check(divider).toHaveAttribute('aria-valuenow', String(start + 24));
  const layout = await page.evaluate(
    (work) => JSON.parse(localStorage.getItem('repopeek.graph.' + work)),
    work,
  );
  assert.equal(layout.refs, start + 24);
  await divider.dblclick();
  await check(divider).toHaveAttribute('aria-valuenow', String(start));
  assert.equal(git('branch', '--show-current'), 'main');
  await finish();
});

test('stash read failure, keyboard focus, untracked exclusion, stale restore and retry', async (t) => {
  const { page, button, git, toolbar, work, root, finish } = await fixture(t, 'stash', async (s) => {
    s.write('extra.txt', 'untracked');
    s.write('code.ts', 'changed');
    await s.service('add', [s.work]);
    s.expectedError = (cmd, e) =>
      (cmd === 'get_stashes' && e.message === 'Lista sospesa') ||
      (cmd === 'restore_stash' && /stash/i.test(e.message));
    s.mock.get_stashes = () => {
      delete s.mock.get_stashes;
      throw Error('Lista sospesa');
    };
  });
  const open = () => button('Stash', toolbar).click();
  const close = button('Chiudi stash');
  await open();
  await check(page.locator('.stash-error')).toContainText('Lista sospesa');
  await close.press('Shift+Tab');
  await check(button('Salva stash')).toBeFocused();
  await page.keyboard.press('Tab');
  await check(close).toBeFocused();
  await close.press('Escape');
  await open();
  await page.locator('.stash-checkbox input').uncheck();
  await button('Salva stash').click();
  await check(toolbar.getByRole('status')).toContainText('Stash salvato');
  assert.equal(git('status', '--porcelain'), '?? extra.txt');
  await open();
  await page.locator('.stash-checkbox input').uncheck();
  await check(button('Salva stash')).toBeDisabled();
  const restore = button('Ripristina stash@{0}');
  await check(restore).toBeDisabled();
  await close.click();
  fs.renameSync(work + '/extra.txt', root + '/extra.txt');
  await page.locator('.refresh-button').click();
  await check(button('Pull', toolbar)).toBeEnabled();
  await open();
  await check(restore).toBeEnabled();
  const old = git('rev-parse', 'stash');
  git('stash', 'drop');
  await restore.click();
  await check(page.locator('.notice')).toContainText(/stash/i);
  assert.equal(git('status', '--porcelain'), '');
  git('stash', 'store', old);
  await close.click();
  await open();
  await restore.click();
  await check(toolbar.getByRole('status')).toContainText('Stash ripristinato');
  assert.equal(git('status', '--porcelain'), 'M code.ts');
  assert.equal(fs.readFileSync(root + '/extra.txt', 'utf8'), 'untracked\n');
  await finish();
});

test('integration targets are reversible and squash preserves the source and its content', async (t) => {
  const { page, button, git, work, finish } = await fixture(t, 'squash', topic);
  const tip = git('rev-parse', 'topic');
  const targets = () =>
    page.evaluate((work) => JSON.parse(localStorage.getItem('repopeek.integrationTargets.' + work)), work);
  const topics = page.locator('.project-unmerged');
  await topics.click();
  await button('Configura…').click();
  await page.getByLabel('topic', { exact: true }).check();
  await button('Salva').click();
  await check(topics).toHaveText('0');
  assert.ok((await targets()).includes('topic'));
  await button('Configura…').click();
  await button('Ripristina predefiniti').click();
  await check(topics).toHaveText('1');
  await button('Merge…').click();
  await page.getByLabel('Strategia').selectOption('squash');
  await button('Conferma merge').click();
  await check(page.locator('.merge-form h2')).toContainText('Merge completato');
  assert.equal(git('rev-parse', 'topic'), tip);
  assert.notEqual(git('rev-parse', 'HEAD'), tip);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), git('rev-parse', 'topic^{tree}'));
  assert.equal(git('rev-parse', 'HEAD~1'), git('rev-parse', 'origin/release'));
  await button('Chiudi').click();
  await finish();
});

test('deploy exclusions persist, leave push visible, and can be reset from the sidebar', async (t) => {
  const { page, button, git, capture, finish } = await fixture(
    t,
    'deploy-count',
    async ({ service, work, git }) => {
      git('tag', 'v1.0');
      git('commit', '--allow-empty', '-m', 'Docs');
      git('commit', '--allow-empty', '-m', 'More docs');
      await service('add', [work]);
    },
    'webkit',
  );
  const count = page.locator('.deploy-count');
  const name = page.locator('.repo-name');
  await check(count.locator('strong')).toHaveText('2');
  await count.click();
  const docs = page.locator('.deploy-list li').filter({ hasText: 'More docs' });
  await button('Ignora fino a qui', docs).click();
  await check(count.locator('s')).toHaveText('2');
  await check(name).toHaveClass(/clean/);
  await check(page.locator('.project-outgoing')).toHaveText('↑2');
  await capture();
  git('commit', '--allow-empty', '-m', 'Product change');
  await page.reload();
  await check(count.locator('strong')).toHaveText('1');
  await check(count.locator('s')).toHaveText('2');
  await check(name).toHaveClass(/ahead/);
  await page.locator('.graph-row[data-hash="' + git('rev-parse', 'HEAD') + '"]').click({ button: 'right' });
  await button('Ignora fino a qui nel conteggio deploy').click();
  await check(count.locator('s')).toHaveText('3');
  await check(name).toHaveClass(/clean/);
  await count.click();
  await button('Ripristina conteggio').click();
  await check(count.locator('strong')).toHaveText('3');
  await check(count.locator('s')).toHaveCount(0);
  assert.equal(git('rev-list', '--count', 'v1.0..HEAD'), '3');
  assert.equal(git('status', '--porcelain'), '');
  await finish();
});

test('scrollbars follow the pointer independently without resizing the panes', async (t) => {
  const { page, finish } = await fixture(
    t,
    'scrollbars',
    async ({ service, work }) => {
      await service('add', [work]);
    },
    'webkit',
  );
  const sidebar = page.locator('.repository-sidebar');
  const graph = page.locator('.graph-scroll');
  await graph.waitFor();
  await sidebar.evaluate((el) => (el.style.maxHeight = '45px'));
  await graph.evaluate((el) => (el.style.maxHeight = '20px'));
  const width = await sidebar.evaluate((el) => el.clientWidth);
  await sidebar.hover();
  await check(sidebar).toHaveCSS('scrollbar-width', 'thin');
  const visible = 'rgb(89, 97, 111) rgba(0, 0, 0, 0)';
  const hidden = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)';
  await check(sidebar).toHaveCSS('scrollbar-color', visible);
  await check(graph).toHaveCSS('scrollbar-color', hidden);
  await graph.hover();
  await check(graph).toHaveCSS('scrollbar-color', visible);
  await check(sidebar).toHaveCSS('scrollbar-color', hidden);
  assert.equal(await sidebar.evaluate((el) => el.clientWidth), width);
  await finish();
});
