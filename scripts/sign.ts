import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../src-tauri/tauri.conf.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const name = 'RepoPeek Local Code Signing';
const codesign = '/usr/bin/codesign';

function localCertificate() {
  const pem = execFileSync('/usr/bin/security', ['find-certificate', '-a', '-c', name, '-p'], {
    encoding: 'utf8',
  });
  const certificates = (pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [])
    .map((block) => new X509Certificate(block))
    .filter((cert) => cert.subject === 'CN=' + name);
  if (certificates.length > 1)
    throw new Error('Più certificati di firma con lo stesso nome nel Portachiavi.');
  return certificates[0] as X509Certificate | undefined;
}

export function signingRequirement(fingerprint: string) {
  if (!/^[0-9A-F]{40}$/.test(fingerprint)) throw new Error('Impronta del certificato non valida.');
  // Pin both the app and the exact local signer across versions. Never pin a build's cdhash.
  return `identifier "${config.identifier}" and certificate leaf = H"${fingerprint}"`;
}

function sign(path: string, fingerprint: string) {
  const requirement = signingRequirement(fingerprint);
  execFileSync(
    codesign,
    [
      '--force',
      '--sign',
      fingerprint,
      '--timestamp=none',
      '--identifier',
      config.identifier,
      '-r=designated => ' + requirement,
      path,
    ],
    { stdio: 'inherit' },
  );
  execFileSync(codesign, ['--verify', '--deep', '--strict', '-R=' + requirement, path], { stdio: 'inherit' });
}

function main(action: string) {
  let cert = localCertificate();
  if (!cert && action === 'setup') {
    execFileSync('/usr/bin/swift', [join(root, 'scripts/create-signing-identity.swift'), name], {
      stdio: 'inherit',
    });
    cert = localCertificate();
  }
  if (!cert) throw new Error('Identità di firma mancante. Esegui npm run signing:setup su questo Mac.');
  if (!(Date.parse(cert.validFrom) <= Date.now() && Date.now() < Date.parse(cert.validTo)))
    throw new Error('Certificato di firma scaduto o non ancora valido.');
  const fingerprint = cert.fingerprint.replaceAll(':', '');
  console.log(name + ' · ' + fingerprint);
  if (action === 'setup') return;
  const release = join(root, 'src-tauri/target/release');
  sign(join(release, 'repopeek'), fingerprint);
  if (action === 'bundle') sign(join(release, 'bundle/macos/RepoPeek.app'), fingerprint);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
