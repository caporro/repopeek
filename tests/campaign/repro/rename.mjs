import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { fixture, check } from '../browser.mjs';

test('registration, rename and reopening persist on disk without deleting the checkout', async (t) => {
  const { page, button, file, git, capture, finish } = await fixture(
    t,
    'profile',
    undefined,
    process.env.BROWSER ?? 'webkit',
  );
  await button('Scegli cartelle').click();
  await button('Azioni per demo').click();
  await button('Rinomina').click();
  await page.locator('.rename-dialog input').fill('Cliente');
  await button('Salva').click();
  await check(button('Seleziona repository Cliente')).toBeVisible();
  assert.equal(JSON.parse(fs.readFileSync(file)).repositories[0].name, 'Cliente');
  await capture();
  await page.reload();
  await button('Azioni per Cliente').click();
  await button('Rimuovi dalla lista').click();
  await check(button('Scegli cartelle')).toBeVisible();
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).repositories, []);
  assert.equal(git('log', '-1', '--format=%s'), 'Initial');
  await finish();
});
