const assert = require('node:assert');
const express = require('express');
const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const { resetModules } = require('./setup');

describe('routes', () => {
  let fedwikiHelper, feedHelper, server, base;

  beforeEach(async () => {
    resetModules();
    delete require.cache[require.resolve('../routes/index')];
    fedwikiHelper = require('../lib/fedwiki-helper');
    feedHelper = require('../lib/feed-helper');
    mock.method(feedHelper, 'fetchRiver', async () => ({ isHit: true, cacheName: 'river', data: {} }));
    mock.method(feedHelper, 'fetchRosterOpml', async () => ({ isHit: true, data: '<opml />' }));
    mock.method(feedHelper, 'fetchSiteRss', async () => ({ isHit: true, data: '<rss />' }));
    const app = express().use(require('../routes/index'));
    app.use((err, req, res, next) => res.sendStatus(err.status || 500));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  for (const domain of ['wiki.example', 'Wiki.Example:3000', '95.217.160.82']) {
    it(`serves a feed for ${domain}`, async () => {
      assert.strictEqual((await fetch(`${base}/${domain}/rss.xml`)).status, 200);
    });
  }

  for (const domain of ['localhost', 'redis:6379', '__proto__', '*.wiki.example', 'user@wiki.example', 'wiki.example%2Fpath']) {
    it(`responds 404 to ${domain}`, async () => {
      assert.strictEqual((await fetch(`${base}/${domain}/rss.xml`)).status, 404);
      assert.strictEqual(feedHelper.fetchSiteRss.mock.callCount(), 0);
    });
  }

  for (const format of ['opml', 'json']) {
    it(`watches a roster that lists wikis when roster.${format} is requested`, async () => {
      mock.method(fedwikiHelper, 'fetchRoster', async () => ({ isHit: true, data: { domains: ['a.example'] } }));
      assert.strictEqual((await fetch(`${base}/wiki.example/team/roster.${format}`)).status, 200);
      const rosters = (await fedwikiHelper.fetchAllRosters()).data;
      assert.deepStrictEqual(Object.keys(rosters), ['wiki.example/team']);
    });

    it(`does not watch a page without wikis when roster.${format} is requested`, async () => {
      mock.method(fedwikiHelper, 'fetchRoster', async () => ({ isHit: true, data: { domains: [] } }));
      assert.strictEqual((await fetch(`${base}/wiki.example/nothing/roster.${format}`)).status, 200);
      assert.deepStrictEqual((await fedwikiHelper.fetchAllRosters()).data, {});
    });
  }
});
