import { cases } from './mutants.mjs';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mode = process.argv[2] ?? 'all';
if (!['all', 'ts', 'rust', 'check'].includes(mode)) throw Error('all | ts | rust | check');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'rp-mut-')));
const hit = path.join(dir, 'hit');
const target = path.resolve(process.env.RP_MUT_CACHE ?? path.join(dir, 'target'));
const driver = path.join(target, 'debug/repopeek-test-driver');
const env = {
  ...process.env,
  CARGO_TARGET_DIR: target,
  CARGO_BUILD_JOBS: '2',
  CARGO_PROFILE_DEV_DEBUG: '0',
  CARGO_INCREMENTAL: '0',
  TSX_DISABLE_CACHE: '1',
  RP_HIT: hit,
};
for (const key of ['RUSTC_WORKSPACE_WRAPPER', 'LLVM_PROFILE_FILE', 'RP_MUTANT']) delete env[key];
const entries = cases
  .map(([file, before, after, suite, pattern], i) => ({
    id: String(i + 1),
    file,
    before,
    after,
    suite: suite ?? file,
    pattern,
    rust: file.endsWith('.rs'),
  }))
  .filter(({ rust }) => mode === 'check' || mode === 'all' || mode === (rust ? 'rust' : 'ts'));
try {
  for (const name of [
    'src/shared',
    'src-tauri/src',
    'src-tauri/Cargo.toml',
    'src-tauri/Cargo.lock',
    'src-tauri/build.rs',
    'package.json',
    'tsconfig.json',
    'scripts',
  ])
    fs.cpSync(name, path.join(dir, name), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'));
  for (const f of fs.globSync('tests/*.ts')) fs.copyFileSync(f, path.join(dir, f));
  fs.symlinkSync(path.resolve('node_modules'), path.join(dir, 'node_modules'), 'dir');
  const originals = new Map();
  fs.mkdirSync(path.join(dir, 'home'));
  const testEnv = {
    ...env,
    HOME: path.join(dir, 'home'),
    XDG_CONFIG_HOME: path.join(dir, 'home'),
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: 'file',
  };
  for (const { file, before, after, id, rust } of entries) {
    const f = path.join(dir, rust ? 'src-tauri/src/' + file : 'src/shared/' + file + '.ts');
    if (!originals.has(f)) originals.set(f, fs.readFileSync(f, 'utf8'));
    const original = originals.get(f);
    if (before === after || original.split(before).length !== 2) throw Error('Ambiguous mutant ' + id);
    const content = fs.readFileSync(f, 'utf8');
    if (content.split(before).length !== 2) throw Error('Overlapping mutant ' + id);
    const change = rust
      ? '(if std::env::var("RP_MUTANT").as_deref()==Ok("' +
        id +
        '"){std::fs::write(std::env::var_os("RP_HIT").unwrap(),b"1").unwrap(); ' +
        after +
        ' }else{ ' +
        before +
        ' })'
      : '(__mutate("' + id + '") ? (' + after + ') : (' + before + '))';
    fs.writeFileSync(
      f,
      content.replace(before, () => change),
    );
  }
  for (const f of originals.keys())
    if (f.endsWith('.ts'))
      fs.appendFileSync(
        f,
        "\nimport {writeFileSync as __write} from 'node:fs';function __mutate(id:string){if(process.env.RP_MUTANT!==id)return false;__write(process.env.RP_HIT!,'1');return true}\n",
      );
  if (mode === 'check') console.log('Verified ' + entries.length + ' unique replacements');
  else {
    if (entries.some((e) => e.rust)) {
      if (target === path.resolve('src-tauri/target') || !target.startsWith(fs.realpathSync(tmpdir()) + '/'))
        throw Error('Use a dedicated cache below TMPDIR');
      const build = spawnSync(
        'cargo',
        [
          'build',
          '--manifest-path',
          'src-tauri/Cargo.toml',
          '--locked',
          '--no-default-features',
          '--features',
          'test-driver',
          '--bin',
          'repopeek-test-driver',
        ],
        { cwd: dir, env, stdio: 'inherit' },
      );
      if (build.status !== 0) throw Error('Mutated driver did not compile');
    }
    const statuses = {};
    for (const entry of entries) {
      const { id, file, suite, pattern, rust } = entry;
      fs.rmSync(hit, { force: true });
      const args = ['--import', 'tsx', '--test', '--test-concurrency=1', '--test-reporter=tap'];
      if (pattern) args.push('--test-name-pattern=' + pattern + '|^M' + id + '\\b');
      args.push('tests/' + suite + '.test.ts');
      const result = spawnSync(process.execPath, args, {
        cwd: dir,
        env: { ...testEnv, RP_MUTANT: id, REPOPEEK_TEST_DRIVER: driver },
        timeout: 90000,
        encoding: 'utf8',
      });
      const out = result.stdout + '\n' + result.stderr;
      const reached = fs.existsSync(hit);
      let status = result.error?.code === 'ETIMEDOUT' ? 'timeout' : 'inconclusive';
      if (!result.error && /\n# tests [1-9]/.test(out)) {
        if (result.status === 0) status = reached ? 'survived' : 'uncovered';
        else if (
          result.status === 1 &&
          reached &&
          /ERR_ASSERTION/.test(out) &&
          !/ENOSPC|EACCES|EAGAIN|ETIMEDOUT|SIGKILL|timed out|Driver Rust non disponibile|testTimeoutFailure/.test(
            out,
          )
        )
          status = 'killed';
      }
      console.log(id, file, status, out.match(/^not ok .+/m)?.[0] ?? '');
      if (status === 'inconclusive') console.error(id, out.slice(-2200));
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
    console.log(
      JSON.stringify({
        ...statuses,
        generated: entries.length,
        invalid: 0,
        equivalent: 0,
        score: (100 * (statuses.killed ?? 0)) / entries.length,
      }),
    );
    if (statuses.timeout || statuses.inconclusive) process.exitCode = 1;
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
