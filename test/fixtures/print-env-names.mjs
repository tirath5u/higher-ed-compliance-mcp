// Prints which variables the child received, with SHA-256 digests instead of values.
import { createHash } from 'node:crypto';
const names = process.argv.slice(2);
const out = {};
for (const n of names) out[n] = process.env[n] === undefined ? null : createHash('sha256').update(process.env[n]).digest('hex');
out.__env_count = Object.keys(process.env).length;
out.__has_unrequested = Object.keys(process.env).filter((k) => k.startsWith('HECM_DUMMY_OTHER'));
process.stdout.write(JSON.stringify(out));
