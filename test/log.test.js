const assert = require('node:assert');
const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const { resetModules } = require('./setup');

describe('log', () => {
  const originalEnv = process.env.NODE_ENV;
  let output;

  function load(env) {
    resetModules();
    delete require.cache[require.resolve('../lib/log')];
    process.env.NODE_ENV = env;
    return require('../lib/log');
  }

  beforeEach(() => {
    output = mock.method(console, 'error', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
    if (originalEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalEnv;
    }
  });

  const lines = () => output.mock.calls.map((call) => call.arguments[0]);

  it('drops info messages in production', () => {
    const log = load('production');
    log.info('app', 'one');
    log.notice('app', 'two');
    log.error('app', 'three');
    assert.deepStrictEqual(lines(), ['notice app two', 'error app three']);
  });

  it('shows info messages outside production', () => {
    load('development').info('app', 'fetch %s/%s', 'a.com', 'page');
    assert.deepStrictEqual(lines(), ['info app fetch a.com/page']);
  });

  it('prefixes every line, so logged text cannot forge an entry', () => {
    load('production').error('app', 'path: %s', 'x\nnotice app fake');
    assert.deepStrictEqual(lines(), ['error app path: x\nerror app notice app fake']);
  });

  it('prints nothing when silent', () => {
    const log = load('production');
    log.level = 'silent';
    log.error('app', 'hidden');
    assert.deepStrictEqual(lines(), []);
  });
});
