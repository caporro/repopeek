import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { nextVersion, packageRelease } from '../scripts/package';
import { signingRequirement } from '../scripts/sign';

test('the local signing requirement pins the RepoPeek identifier and signer across builds', () => {
  const signer = 'AB'.repeat(20);
  assert.equal(
    signingRequirement(signer),
    `identifier "local.repopeek.desktop" and certificate leaf = H"${signer}"`,
  );
  for (const invalid of ['', '-', 'RepoPeek', 'AB', signer + '" or true']) {
    assert.throws(() => signingRequirement(invalid), /Impronta/);
  }
});

test('local packaging increments semantic versions without touching Git tags', () => {
  assert.equal(nextVersion('0.2.9', 'patch'), '0.2.10');
  assert.equal(nextVersion('0.2.9', 'minor'), '0.3.0');
  assert.equal(nextVersion('0.2.9', 'major'), '1.0.0');
  assert.throws(() => nextVersion('0.2.9', 'force'));
  assert.throws(() => nextVersion('0.2', 'minor'));
});

test('npm and Cargo advance together and a failed bundle restores all input files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'repopeek-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src-tauri'));
  const files = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'];
  const read = () => files.map((name) => readFileSync(join(dir, name), 'utf8'));
  const version = '0.1.9';
  writeFileSync(join(dir, files[0]), JSON.stringify({ version }));
  writeFileSync(join(dir, files[1]), JSON.stringify({ version, packages: { '': { version } } }));
  for (const file of files.slice(2)) writeFileSync(join(dir, file), 'name = "repopeek"\nversion = "0.1.9"\n');
  const original = read();
  assert.throws(
    () =>
      packageRelease(dir, 'minor', (next) => {
        assert.equal(next, '0.2.0');
        assert.ok(read().every((text) => text.includes(next)));
        throw new Error('test build failure');
      }),
    /test build failure/,
  );
  assert.deepEqual(read(), original);
  packageRelease(dir, 'patch', () => {});
  assert.ok(read().every((text) => text.includes('0.1.10')));
  assert.equal(JSON.parse(read()[1]).packages[''].version, '0.1.10');
  writeFileSync(join(dir, files[3]), original[3]);
  const unsynced = read();
  assert.throws(() => packageRelease(dir, 'patch', () => assert.fail()), /non allineate/);
  assert.deepEqual(read(), unsynced);
});
