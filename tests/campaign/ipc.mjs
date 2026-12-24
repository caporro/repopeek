import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

// Materialize only the Rust integration crate and its build inputs. Activate
// tauri/test via Cargo, leaving the application's manifest and lock untouched.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-commands-'));
const target = path.resolve(process.env.CARGO_TARGET_DIR ?? path.join(root, 'target'));
try {
  for (const file of ['package.json', 'dist/renderer', 'scripts/native-smoke.js', 'src-tauri']) {
    fs.cpSync(file, path.join(root, file), {
      recursive: true,
      filter: (f) => !['target', 'gen', 'tests'].includes(path.basename(f)),
    });
  }
  fs.mkdirSync(path.join(root, 'src-tauri/tests'));
  fs.copyFileSync(new URL('./ipc.rs', import.meta.url), path.join(root, 'src-tauri/tests/ipc.rs'));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const env = {
    ...process.env,
    CARGO_TARGET_DIR: target,
    CARGO_HOME: process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo'),
    RUSTUP_HOME: process.env.RUSTUP_HOME ?? path.join(os.homedir(), '.rustup'),
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_TERMINAL_PROMPT: '0',
  };
  const result = spawnSync(
    'cargo',
    [
      'test',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--locked',
      '--features',
      'smoke,tauri/test,tauri/custom-protocol',
      '--test',
      'ipc',
      '--',
      '--test-threads=1',
    ],
    { cwd: root, env, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
