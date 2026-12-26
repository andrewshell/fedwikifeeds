const { buildOpml } = require('../lib/opml');

describe('buildOpml', () => {
  it('escapes head values and outline attributes', () => {
    const xml = buildOpml({
      head: { title: 'Us & Them', length: 1 },
      outlines: [{ text: 'a "b" <c>', active: true }],
    });

    expect(xml).toContain('<title>Us &amp; Them</title>');
    expect(xml).toContain('<length>1</length>');
    expect(xml).toContain('<outline text="a &quot;b&quot; &lt;c&gt;" active="true" />');
  });
});
