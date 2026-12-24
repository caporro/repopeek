import { createInstrumenter } from 'istanbul-lib-instrument';
import coverage from 'istanbul-lib-coverage';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [mode, dir, ...inputs] = process.argv.slice(2);
const save = (f, data) => fs.writeFileSync(path.join(dir, f), JSON.stringify(data));
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const src = fs
  .globSync(['src/shared/*.ts', 'src/renderer/*.{ts,tsx}'])
  .filter((f) => !f.endsWith('.d.ts') && !f.endsWith('/types.ts'))
  .sort();
const options = {
  esModules: true,
  parserPlugins: ['typescript', 'jsx', 'classProperties'],
  coverageGlobalScope: 'globalThis',
  coverageGlobalScopeFunc: false,
};
if (mode === 'prepare') {
  fs.mkdirSync(dir);
  for (const f of ['src', 'package.json', 'tsconfig.json', 'scripts', 'vite.config.ts'])
    fs.cpSync(f, path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.resolve('node_modules'), path.join(dir, 'node_modules'), 'dir');
  fs.mkdirSync(path.join(dir, 'tests'));
  for (const f of fs.globSync('tests/*.ts')) fs.copyFileSync(f, path.join(dir, f));
  const map = coverage.createCoverageMap({});
  for (const f of src) {
    const instrument = createInstrumenter(options);
    const code = instrument.instrumentSync(fs.readFileSync(f, 'utf8'), f);
    fs.writeFileSync(path.join(dir, f), code);
    map.addFileCoverage(instrument.lastFileCoverage());
  }
  save('empty.json', map.toJSON());
  fs.writeFileSync(
    path.join(dir, 'collect.mjs'),
    "import fs from 'node:fs';process.on('exit',()=>{if(globalThis.__coverage__)fs.writeFileSync('node-'+process.pid+'.json',JSON.stringify(globalThis.__coverage__))});",
  );
} else if (mode === 'node') {
  const proc = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      './collect.mjs',
      '--test',
      '--test-concurrency=2',
      ...[
        'branch-graph',
        'change-summary',
        'change-tree',
        'commit-graph',
        'graph-explorer',
        'graph-view',
        'monitor',
        'project-counts',
        'unmerged',
        'worktree-tabs',
      ].map((s) => 'tests/' + s + '.test.ts'),
    ],
    {
      stdio: 'inherit',
      cwd: dir,
      env: {
        ...process.env,
        REPOPEEK_TEST_DRIVER: path.resolve('src-tauri/target/debug/repopeek-test-driver'),
      },
    },
  );
  process.exitCode = proc.status ?? 1;
} else if (mode === 'report') {
  const map = coverage.createCoverageMap(read(path.join(dir, 'empty.json')));
  const result = {};
  for (const f of fs.globSync('node-*.json', { cwd: dir })) map.merge(read(path.join(dir, f)));
  for (const f of inputs) {
    if (f.endsWith('.json')) {
      map.merge(read(f));
      continue;
    }
    let current, name;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (line.startsWith('SF:')) {
        name = path.normalize(line.slice(3)).split('/src-tauri/src/')[1];
        current = undefined;
        if (!name || name.includes('tests.rs') || name.startsWith('bin/')) continue;
        current = result['src-tauri/src/' + name] ??= { lines: {}, branches: {} };
      } else if (current && /^(DA|BRDA):/.test(line)) {
        const [n, ...values] = line.split(':')[1].split(',');
        if (
          {
            'git.rs': n >= 73 && n <= 83,
            'service.rs': n >= 273,
            'monitor/macos.rs': n >= 144,
            'monitor/session.rs': n >= 70,
            'monitor/provision.rs': n >= 87,
            'releases.rs': n >= 114,
          }[name]
        )
          continue;
        const count = Number(values.pop()) || 0;
        const kind = values.length ? 'branches' : 'lines';
        const k = [n, ...values].join('.');
        current[kind][k] = Math.max(current[kind][k] ?? 0, count);
      }
    }
  }
  for (const file of map.files()) {
    const data = map.fileCoverageFor(file);
    result[file] = {
      lines: data.getLineCoverage(),
      branches: Object.fromEntries(
        Object.entries(data.b).flatMap(([k, arr]) =>
          arr.map((v, i) => [data.branchMap[k].loc.start.line + '.' + k + '.' + i, v]),
        ),
      ),
    };
  }
  save('metrics.json', result);
  const groups = {};
  for (const [file, { lines, branches }] of Object.entries(result).sort()) {
    const critical =
      file.startsWith('src/shared/') ||
      /^src-tauri\/src\/(git|settings|service|operations|integration|inventory|worktrees(\/removal)?|history|monitor(\/session)?)\.rs$/.test(
        file,
      );
    const group = file.startsWith('src/shared/')
      ? 'shared'
      : file.startsWith('src/renderer/')
        ? 'renderer'
        : critical
          ? 'core'
          : 'native';
    const stats = [lines, branches].flatMap((obj) => [
      Object.values(obj).filter((x) => x > 0).length,
      Object.keys(obj).length,
    ]);
    console.log(file, ...stats);
    for (const g of ['total', group, ...(critical ? ['critical'] : [])]) {
      const row = (groups[g] ??= [0, 0, 0, 0]);
      stats.forEach((v, i) => (row[i] += v));
    }
  }
  console.log(groups);
} else throw Error('prepare | node | report');
