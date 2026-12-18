// Test-host only. Keep Cline off the network and redirect its Windows Documents lookup.
const net = require('node:net');
const cp = require('node:child_process');
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = net._normalizeArgs(args);
  const options = normalized[0];
  if (options && !options.path && options.port && options.host &&
      !['127.0.0.1', '::1', 'localhost'].includes(options.host)) {
    throw new Error('External network disabled in Cline test');
  }
  return originalConnect.apply(this, args);
};
const spawn = cp.spawn;
cp.spawn = function (command, args, options) {
  if (/^(?:powershell|powershell\.exe)$/i.test(command) && Array.isArray(args) &&
      args.some(arg => typeof arg === 'string' && arg.includes('GetFolderPath') && arg.includes('MyDocuments'))) {
    return spawn(process.env.PARALLAX_CLINE_NODE, ['-e', 'process.stdout.write(process.env.PARALLAX_CLINE_DOCUMENTS)'], options);
  }
  return spawn.apply(this, arguments);
};
