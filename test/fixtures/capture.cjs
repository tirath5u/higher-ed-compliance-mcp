// Preloaded with --require. Records every outbound connection attempt and DNS
// lookup below the server's own guard, then reports them on stderr at exit.
const net = require('node:net');
const dns = require('node:dns');
const records = [];
const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = args[0];
  records.push({ kind: 'socket', target: typeof a === 'object' && a ? (a.host || a.path || a.port) : a });
  return origConnect.apply(this, args);
};
const origLookup = dns.lookup;
dns.lookup = function (...args) {
  records.push({ kind: 'dns', target: args[0] });
  return origLookup.apply(this, args);
};
const report = () => process.stderr.write(`\nEGRESS-CAPTURE ${JSON.stringify(records)}\n`);
process.on('exit', report);
process.on('SIGTERM', () => process.exit(0));
