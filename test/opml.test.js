const assert = require('node:assert');
const { describe, it } = require('node:test');
require('./setup');
const { buildOpml } = require('../lib/opml');

describe('buildOpml', () => {
  it('escapes head values and outline attributes', () => {
    const xml = buildOpml({
      head: { title: 'Us & Them', length: 1 },
      outlines: [{ text: 'a "b" <c>', active: true }],
    });

    assert.ok(xml.includes('<title>Us &amp; Them</title>'));
    assert.ok(xml.includes('<length>1</length>'));
    assert.ok(xml.includes('<outline text="a &quot;b&quot; &lt;c&gt;" active="true" />'));
  });
});
