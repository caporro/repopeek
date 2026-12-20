import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export function nextVersion(current: string, level: string) {
  const index = ['major', 'minor', 'patch'].indexOf(level);
  if (index < 0 || !/^\d+\.\d+\.\d+$/.test(current)) throw new Error('Usa major, minor o patch.');
  return current
    .split('.')
    .map((n, i) => (i < index ? n : i === index ? Number(n) + 1 : 0))
    .join('.');
}

// Local app versions are independent from Git tags. Tauri and the title bar
// both read package.json. Cargo also needs a version in its own manifest.
export function packageRelease(directory: string, level: string, build: (version: string) => void) {
  const files = ['package.json', 'package-lock.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'];
  const original = files.map((name) => readFileSync(join(directory, name), 'utf8'));
  const pkg = JSON.parse(original[0]);
  const lock = JSON.parse(original[1]);
  const current = pkg.version;
  const version = nextVersion(current, level);
  if (lock.version !== current || lock.packages[''].version !== current)
    throw new Error('Versioni npm non allineate.');
  const cargo = `name = "repopeek"\nversion = "${current}"`;
  if (!original[2].includes(cargo) || !original[3].includes(cargo))
    throw new Error('Versioni Cargo e npm non allineate.');
  pkg.version = lock.version = lock.packages[''].version = version;
  const updated = [
    JSON.stringify(pkg, null, 2) + '\n',
    JSON.stringify(lock, null, 2) + '\n',
    ...original.slice(2).map((text) => text.replace(cargo, `name = "repopeek"\nversion = "${version}"`)),
  ];
  try {
    files.forEach((name, i) => writeFileSync(join(directory, name), updated[i]));
    build(version);
  } catch (error) {
    // Never overwrite edits made while the build was running.
    files.forEach((name, i) => {
      const path = join(directory, name);
      if (readFileSync(path, 'utf8') === updated[i]) writeFileSync(path, original[i]);
    });
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  packageRelease(root, process.argv[2] ?? 'patch', (version) => {
    console.log(`RepoPeek v${version}`);
    execFileSync('npm', ['run', 'package:current'], { cwd: root, stdio: 'inherit' });
    const plist = join(root, 'src-tauri/target/release/bundle/macos/RepoPeek.app/Contents/Info.plist');
    for (const field of ['CFBundleShortVersionString', 'CFBundleVersion']) {
      const actual = execFileSync('/usr/bin/plutil', ['-extract', field, 'raw', plist], { encoding: 'utf8' });
      if (actual.trim() !== version) throw new Error(`Versione macOS incoerente in ${field}.`);
    }
  });
}
