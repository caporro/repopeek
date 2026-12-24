import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const dir = process.argv[2];
fs.mkdirSync(dir);
for (const f of ['src', 'scripts', 'src-tauri', 'package.json', 'tsconfig.json', 'vite.config.ts'])
  fs.cpSync(f, path.join(dir, f), {
    recursive: true,
    filter: (s) => !['target', 'gen'].includes(path.basename(s)),
  });
for (const f of ['node_modules', 'src-tauri/target'])
  fs.symlinkSync(
    (f === 'src-tauri/target' && process.env.CARGO_TARGET_DIR) || path.resolve(f),
    path.join(dir, f),
    'dir',
  );
// Instrument the temporary renderer only at build time. Keep type checks on original sources.
const config = path.join(dir, 'vite.config.ts');
const inst = import.meta.resolve('istanbul-lib-instrument');
const options = {
  esModules: true,
  parserPlugins: ['typescript', 'jsx', 'classProperties'],
  coverageGlobalScope: 'globalThis',
  coverageGlobalScopeFunc: false,
};
const plugin =
  "{ name:'test-coverage', enforce:'pre', transform(code:string,id:string){if(id.startsWith(" +
  JSON.stringify(dir + '/src/') +
  ") && /\\.tsx?$/.test(id) && !id.endsWith('/types.ts'))return createInstrumenter(" +
  JSON.stringify(options) +
  ').instrumentSync(code,id.slice(' +
  String(dir.length + 1) +
  '))} }';
fs.writeFileSync(
  config,
  "import {createRequire} from 'node:module';\nconst {createInstrumenter}=createRequire(" +
    JSON.stringify(inst) +
    ")('istanbul-lib-instrument');\n" +
    fs.readFileSync(config, 'utf8').replace('[react()]', '[react(),' + plugin + ' as any]'),
);
// Only add an observation to the final report. No test action, timeout or assertion changes.
const file = path.join(dir, 'scripts/native-smoke.js');
fs.writeFileSync(
  file,
  fs.readFileSync(file, 'utf8').replaceAll('report: {', 'report: { coverage:globalThis.__coverage__,'),
);
const r = spawnSync('npm', ['run', 'test:smoke'], {
  cwd: dir,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
});
console.error(r.stderr);
const idx = r.stdout.indexOf('\n{\n');
if (idx !== -1) {
  const data = JSON.parse(r.stdout.slice(idx + 1));
  const { coverage, checks, ...other } = data;
  console.log({ ...other, checks: checks.length });
  if (data.ok && coverage) fs.writeFileSync(path.join(dir, 'ui.json'), JSON.stringify(coverage));
  else process.exitCode = 1;
} else console.log(r.stdout.slice(-1000));
if (r.status !== 0) process.exitCode = 1;
