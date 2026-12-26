const assert = require('node:assert');
const path = require('node:path');
const { inspect, isDeepStrictEqual } = require('node:util');
const { Cacheism } = require('@andrewshell/cacheism');

// The lib modules call Cacheism.store.filesystem(config) when they load. Giving them
// the memory store keeps tests isolated and off the disk.
Cacheism.store.filesystem = Cacheism.store.memory;

const root = path.join(__dirname, '..');

// Load the app's modules afresh, so state they keep at module level doesn't leak between tests.
function resetModules() {
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(path.join(root, 'lib') + path.sep) || file === path.join(root, 'config.js')) {
      delete require.cache[file];
    }
  }
  require('../lib/log').level = 'silent';
}

function assertCalledWith(fn, ...expected) {
  const calls = fn.mock.calls.map((call) => call.arguments);
  assert.ok(calls.some((args) => isDeepStrictEqual(args, expected)), `expected a call with ${inspect(expected)}, got ${inspect(calls)}`);
}

// Let pending promise callbacks run. setImmediate is never mocked in these tests.
const settle = () => new Promise((resolve) => setImmediate(resolve));

resetModules();

module.exports = { assertCalledWith, resetModules, settle };
