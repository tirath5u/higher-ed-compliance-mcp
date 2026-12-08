// Runs under the same --permission flags as the server and reports what it can do.
import { readFileSync } from 'node:fs';
const target = process.argv[2];
const result = {};
try {
  readFileSync(target, 'utf8');
  result.private_read = 'ALLOWED';
} catch (e) {
  result.private_read = e.code;
}
const { installEgressGuard, sandboxReport, sandboxOk } = await import('../../dist/guard.js');
const rep = sandboxReport();
result.sandbox_ok = sandboxOk(rep);
installEgressGuard();
try {
  await fetch('https://example.com/');
  result.fetch = 'ALLOWED';
} catch (e) {
  result.fetch = e.name;
}
try {
  (await import('node:net')).connect(443, 'example.com');
  result.net = 'ALLOWED';
} catch (e) {
  result.net = e.name;
}
process.stdout.write(JSON.stringify(result));
