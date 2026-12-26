const assert = require('node:assert');
const { describe, it } = require('node:test');
require('./setup');
const dayjs = require('../lib/day');

describe('day', () => {
  it('exports a callable dayjs factory', () => {
    assert.strictEqual(typeof dayjs, 'function');
    assert.strictEqual(dayjs().isValid(), true);
  });

  it('has the utc plugin extended', () => {
    assert.strictEqual(typeof dayjs.utc, 'function');
    // A known instant formatted as UTC should not depend on the local timezone.
    assert.strictEqual(dayjs.utc('2022-01-02T03:04:05Z').format('YYYY-MM-DD HH:mm:ss'), '2022-01-02 03:04:05');
  });

  it('returns the same singleton dayjs across requires', () => {
    assert.strictEqual(require('../lib/day'), dayjs);
  });
});
