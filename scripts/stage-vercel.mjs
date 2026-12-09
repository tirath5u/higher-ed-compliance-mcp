// Copies a package tarball into deploy/vercel as hecm.tgz. The Vercel build installs that exact
// file (its dependencies are bundled inside it), so the hosted function serves the published bytes.
// Usage: node scripts/stage-vercel.mjs <path-to-tgz>
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const tgz = process.argv[2];
if (!tgz || !existsSync(tgz)) {
  console.error('usage: node scripts/stage-vercel.mjs <path-to-tgz>');
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'deploy', 'vercel');
rmSync(join(dir, 'pkg'), { recursive: true, force: true });
rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
rmSync(join(dir, 'package-lock.json'), { force: true });
copyFileSync(resolve(tgz), join(dir, 'hecm.tgz'));
const sha = createHash('sha256').update(readFileSync(join(dir, 'hecm.tgz'))).digest('hex');
console.log(`staged deploy/vercel/hecm.tgz sha256 ${sha}`);
