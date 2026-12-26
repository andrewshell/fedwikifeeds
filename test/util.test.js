const assert = require('node:assert');
const { describe, it } = require('node:test');
require('./setup');
const util = require('../lib/util');

describe('util.escapeXml', () => {
  it('escapes the five XML special characters', () => {
    assert.strictEqual(util.escapeXml('<'), '&lt;');
    assert.strictEqual(util.escapeXml('>'), '&gt;');
    assert.strictEqual(util.escapeXml('&'), '&amp;');
    assert.strictEqual(util.escapeXml("'"), '&apos;');
    assert.strictEqual(util.escapeXml('"'), '&quot;');
  });

  it('escapes all special characters within a larger string', () => {
    assert.strictEqual(util.escapeXml(`Tom & Jerry's "5 < 10 > 3" show`), 'Tom &amp; Jerry&apos;s &quot;5 &lt; 10 &gt; 3&quot; show');
  });

  it('leaves strings without special characters unchanged', () => {
    assert.strictEqual(util.escapeXml('plain text 123'), 'plain text 123');
  });

  it('returns an empty string unchanged', () => {
    assert.strictEqual(util.escapeXml(''), '');
  });

  it('escapes every occurrence, not just the first', () => {
    assert.strictEqual(util.escapeXml('a<b<c'), 'a&lt;b&lt;c');
  });

  it('throws when given a non-string value', () => {
    assert.throws(() => util.escapeXml(undefined));
    assert.throws(() => util.escapeXml(null));
  });
});
