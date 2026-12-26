const assert = require('node:assert');
const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const { assertCalledWith, resetModules } = require('./setup');
const { Cacheism } = require('@andrewshell/cacheism');

// get-if-new is a `factory(cache)` that fedwiki-helper invokes at require time.
// Replace it with a controllable stub so no real network/caching happens.
const mockGetIfNew = {
  json: mock.fn(),
  text: mock.fn(),
  name: (scheme, domain, path) => `${domain}/${scheme}-${path}`,
};

let fedwikiHelper;
let config;

// Reload the module so its module-level caches (preferredScheme, allFeedsCache,
// allRostersCache) reset between tests.
function reload() {
  resetModules();
  const file = require.resolve('../lib/get-if-new');
  require.cache[file] = { id: file, filename: file, loaded: true, exports: () => mockGetIfNew };
  config = require('../config');
  config.blacklist = [];
  fedwikiHelper = require('../lib/fedwiki-helper');
}

// Lightweight stand-ins for Cacheism responses returned by the get-if-new stub.
function hit(data, etag = 'etag') {
  return { isHit: true, isMiss: false, data, etag, cacheName: 'stub/name', cached: false };
}
function miss() {
  return { isHit: false, isMiss: true, data: null, etag: null, cacheName: 'stub/name', error: 'err' };
}

beforeEach(() => {
  for (const fn of [mockGetIfNew.json, mockGetIfNew.text]) {
    fn.mock.resetCalls();
    fn.mock.mockImplementation(() => undefined);
  }
  reload();
});

describe('fedwiki-helper', () => {
  describe('isActive', () => {
    it('is false for a missed sitemap', () => {
      assert.strictEqual(fedwikiHelper.isActive({ isMiss: true }), false);
    });

    it('is false for an empty sitemap', () => {
      assert.strictEqual(fedwikiHelper.isActive({ isMiss: false, data: [] }), false);
    });

    it('is true for a non-empty sitemap', () => {
      assert.strictEqual(fedwikiHelper.isActive({ isMiss: false, data: [{ slug: 'x' }] }), true);
    });
  });

  describe('saveAllFeeds / fetchAllFeeds', () => {
    it('throws when saving an empty feed set', async () => {
      await assert.rejects(fedwikiHelper.saveAllFeeds({}), { message: 'Refusing to save empty feeds cache' });
    });

    it('throws when the feed cache is empty', async () => {
      await assert.rejects(fedwikiHelper.fetchAllFeeds(), { message: 'All Feeds Cache is empty' });
    });

    it('round-trips saved feeds', async () => {
      await fedwikiHelper.saveAllFeeds({ 'a.com': { text: 'a.com' } });
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.deepStrictEqual(all.data, { 'a.com': { text: 'a.com' } });
    });

    it('drops feed keys that are not lower-cased', async () => {
      await fedwikiHelper.saveAllFeeds({ 'a.com': { text: 'a.com' }, 'Mixed.Com': { text: 'Mixed.Com' } });
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.deepStrictEqual(Object.keys(all.data), ['a.com']);
    });

    it('filters blacklisted domains on save', async () => {
      config.blacklist = ['bad.com'];
      await fedwikiHelper.saveAllFeeds({ 'a.com': { text: 'a.com' }, 'bad.com': { text: 'bad.com' } });
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.deepStrictEqual(Object.keys(all.data), ['a.com']);
    });

    it('memoizes the feed cache across calls', async () => {
      await fedwikiHelper.saveAllFeeds({ 'a.com': { text: 'a.com' } });
      const first = await fedwikiHelper.fetchAllFeeds();
      const second = await fedwikiHelper.fetchAllFeeds();
      assert.strictEqual(second, first);
    });
  });

  describe('saveAllRosters / fetchAllRosters', () => {
    it('defaults to an empty object', async () => {
      const rosters = await fedwikiHelper.fetchAllRosters();
      assert.deepStrictEqual(rosters.data, {});
    });

    it('round-trips saved rosters', async () => {
      await fedwikiHelper.saveAllRosters({ 'a.com/welcome': { domains: ['a.com'] } });
      const rosters = await fedwikiHelper.fetchAllRosters();
      assert.deepStrictEqual(rosters.data, { 'a.com/welcome': { domains: ['a.com'] } });
    });
  });

  describe('fetchAllPeerDomains', () => {
    it('derives parent domains from feed text', async () => {
      await fedwikiHelper.saveAllFeeds({
        'a.example.com': { text: 'a.example.com' },
        'x.y.example.com': { text: 'x.y.example.com' },
      });
      const peers = await fedwikiHelper.fetchAllPeerDomains();
      assert.deepStrictEqual(new Set(peers), new Set(['a.example.com', 'x.y.example.com']));
    });
  });

  describe('fetchPeers', () => {
    it('maps the roll plugin sites to a domain list', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => (hit({ roll: [{ site: 'p1.com' }, { site: 'p2.com' }] })));
      const peers = await fedwikiHelper.fetchPeers('example.com');
      assert.strictEqual(peers.isHit, true);
      assert.deepStrictEqual(peers.data, ['p1.com', 'p2.com']);
    });

    it('lower-cases the requested domain before fetching', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => (hit({ roll: [{ site: 'p1.com' }] })));
      await fedwikiHelper.fetchPeers('Example.COM');
      assertCalledWith(mockGetIfNew.json, 'http', 'example.com', 'plugin/present/roll', Cacheism.Status.cacheOnFail);
    });

    it('falls back to a self-roll default when both schemes miss', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => (miss()));
      const peers = await fedwikiHelper.fetchPeers('example.com');
      assert.strictEqual(peers.isHit, true);
      assert.deepStrictEqual(peers.data, ['example.com']);
    });

    for (const [name, body] of [['no roll', {}], ['a null body', null], ['a roll that is not a list', { roll: 'x' }]]) {
      it(`falls back to a self-roll for ${name}`, async () => {
        mockGetIfNew.json.mock.mockImplementation(async () => hit(body));
        assert.deepStrictEqual((await fedwikiHelper.fetchPeers('example.com')).data, ['example.com']);
      });
    }

    it('skips roll entries that are not wiki domains', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => hit({ roll: [null, {}, { site: 7 }, { site: 'localhost' }, { site: 'p1.com' }] }));
      assert.deepStrictEqual((await fedwikiHelper.fetchPeers('example.com')).data, ['p1.com']);
    });
  });

  describe('fetchReferences', () => {
    it('collects the sites of reference stories', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => (hit({
          title: 'Page',
          story: [
            { type: 'reference', site: 'r1.com' },
            { type: 'markdown', text: 'ignored' },
            { type: 'reference', site: 'r2.com' },
            { type: 'reference', site: 'r1.com' },
          ],
        })));
      const refs = await fedwikiHelper.fetchReferences('example.com', 'welcome-visitors');
      assert.strictEqual(refs.isHit, true);
      assert.deepStrictEqual(refs.data, ['r1.com', 'r2.com']);
    });
  });

  describe('fetchRoster', () => {
    it('extracts domains, title and description from a roster page', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => (hit({
          title: 'My Roster',
          story: [{ type: 'roster', text: 'a.com\nb.com\nlocalhost:3000' }],
        })));
      const roster = await fedwikiHelper.fetchRoster('example.com', 'my-roster');
      assert.strictEqual(roster.isHit, true);
      assert.strictEqual(roster.data.title, 'My Roster');
      assert.strictEqual(roster.data.description, 'a.com\nb.com\nlocalhost:3000');
      assert.deepStrictEqual(roster.data.domains, ['a.com', 'b.com', 'localhost:3000']);
    });

    for (const [name, body] of [['a null body', null], ['no story', { title: 'T' }], ['bad story items', { story: [null, { type: 'roster' }] }]]) {
      it(`returns no domains for ${name}`, async () => {
        mockGetIfNew.json.mock.mockImplementation(async () => hit(body));
        assert.deepStrictEqual((await fedwikiHelper.fetchRoster('example.com', 'team')).data.domains, []);
        assert.deepStrictEqual((await fedwikiHelper.fetchReferences('example.com', 'team')).data, []);
      });
    }

    it('inlines a nested ROSTER reference', async () => {
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => {
        if (domain === 'example.com') {
          return hit({ title: 'Top', story: [{ type: 'roster', text: 'a.com\nROSTER other.com/list' }] });
        }
        if (domain === 'other.com') {
          return hit({ title: 'Sub', story: [{ type: 'roster', text: 'c.com\nd.com' }] });
        }
        return miss();
      });
      const roster = await fedwikiHelper.fetchRoster('example.com', 'my-roster');
      assert.deepStrictEqual(new Set(roster.data.domains), new Set(['a.com', 'c.com', 'd.com']));
    });
  });

  describe('fetchSitemap', () => {
    const NOW = new Date('2022-06-15T00:00:00.000Z').getTime();
    const DAY = 24 * 60 * 60 * 1000;

    beforeEach(() => {
      mock.timers.enable({ apis: ['Date'], now: NOW });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    it('keeps only recent, non-default, non-future pages and attaches their story', async () => {
      const pages = [
        { slug: 'recent-page', title: 'Recent', date: NOW - DAY },
        { slug: 'welcome-visitors', title: 'Welcome', date: NOW - DAY },
        { slug: 'too-old', title: 'Old', date: NOW - 10 * DAY },
        { slug: 'from-the-future', title: 'Future', date: NOW + DAY },
      ];
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => {
        if (path === 'system/sitemap.json') return hit(pages);
        if (path === 'recent-page.json') return hit({ story: [{ text: 'hello', type: 'markdown' }] });
        return miss();
      });

      const sitemap = await fedwikiHelper.fetchSitemap('example.com');
      assert.strictEqual(sitemap.isHit, true);
      assert.strictEqual(sitemap.data.length, 1);
      assert.strictEqual(sitemap.data[0].slug, 'recent-page');
      assert.deepStrictEqual(sitemap.data[0].story, [{ text: 'hello', type: 'markdown' }]);
    });

    it('returns a Miss when the wiki does not answer', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => miss());
      assert.strictEqual((await fedwikiHelper.fetchSitemap('example.com')).isMiss, true);
    });

    for (const [cached, expected] of [[true, Cacheism.Status.preferCache], [false, Cacheism.Status.cacheOnFail]]) {
      it(`${cached ? 'reuses cached pages when' : 'fetches pages again unless'} the sitemap is unchanged`, async () => {
        mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => (
          path === 'system/sitemap.json' ? { ...hit([{ slug: 'recent', date: NOW - DAY }]), cached } : hit({ story: [] })
        ));
        await fedwikiHelper.fetchSitemap('example.com', Cacheism.Status.cacheOnFail);
        assertCalledWith(mockGetIfNew.json, 'http', 'example.com', 'recent.json', expected);
      });
    }

    it('fetches only the 100 newest pages', async () => {
      const pages = Array.from({ length: 150 }, (_, i) => ({ slug: `p${i}`, date: NOW - 1000 * (150 - i) }));
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => hit(path === 'system/sitemap.json' ? pages : { story: [] }));
      const { data } = await fedwikiHelper.fetchSitemap('example.com');
      assert.strictEqual(data.length, 100);
      assert.strictEqual(data[0].slug, 'p149');
      assert.strictEqual(mockGetIfNew.json.mock.callCount(), 101);
    });

    it('returns a Miss when the sitemap is not an array', async () => {
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => {
        if (path === 'system/sitemap.json') return hit({ not: 'an array' });
        return miss();
      });
      const sitemap = await fedwikiHelper.fetchSitemap('example.com');
      assert.strictEqual(sitemap.isMiss, true);
    });
  });

  describe('homepageUrl', () => {
    it('uses the scheme that successfully served the sitemap', async () => {
      mockGetIfNew.json.mock.mockImplementation(async (scheme) => (scheme === 'http' ? hit([]) : miss()));
      assert.strictEqual(await fedwikiHelper.homepageUrl('example.com'), 'http://example.com');
    });

    it('falls through to https when http misses', async () => {
      mockGetIfNew.json.mock.mockImplementation(async (scheme) => (scheme === 'https' ? hit([]) : miss()));
      assert.strictEqual(await fedwikiHelper.homepageUrl('example.com'), 'https://example.com');
    });
  });

  describe('fetchSiteFeed', () => {
    const NOW = new Date('2022-06-15T00:00:00.000Z').getTime();
    const DAY = 24 * 60 * 60 * 1000;

    beforeEach(async () => {
      mock.timers.enable({ apis: ['Date'], now: NOW });
      // fetchSiteFeed reads & writes the all-feeds cache, which must be non-empty.
      await fedwikiHelper.saveAllFeeds({ 'seed.com': { text: 'seed.com' } });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    it('builds a site feed from the sitemap and records the feed as active', async () => {
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => {
        if (path === 'system/sitemap.json') {
          return hit([{ slug: 'recent-page', title: 'Recent', date: NOW - DAY }]);
        }
        if (path === 'recent-page.json') {
          return hit({ story: [{ text: 'a synopsis', type: 'markdown' }] });
        }
        return miss();
      });

      const feed = await fedwikiHelper.fetchSiteFeed('example.com', Cacheism.Status.onlyFresh);

      assert.strictEqual(feed.isHit, true);
      assert.strictEqual(feed.data.title, 'example.com');
      assert.strictEqual(feed.data.link, 'http://example.com/');
      const items = Object.values(feed.data.items);
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].title, 'Recent');
      assert.strictEqual(items[0].text, 'a synopsis');
      assert.strictEqual(items[0].link, 'http://example.com/view/welcome-visitors/view/recent-page');
      assert.strictEqual(items[0].guid, `http://example.com/recent-page.html#${NOW - DAY}`);

      // The feed is registered as active in the all-feeds list.
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.strictEqual(all.data['example.com'].active, true);
    });

    it('does not add a domain that does not answer', async () => {
      mockGetIfNew.json.mock.mockImplementation(async () => miss());

      const feed = await fedwikiHelper.fetchSiteFeed('made-up.com', Cacheism.Status.cacheOnFail);

      assert.strictEqual(feed.isMiss, true);
      assert.deepStrictEqual(Object.keys((await fedwikiHelper.fetchAllFeeds()).data), ['seed.com']);
    });

    it('returns a Miss and marks a known feed inactive when the sitemap is invalid', async () => {
      await fedwikiHelper.saveAllFeeds({ 'example.com': { text: 'example.com', active: true } });
      mockGetIfNew.json.mock.mockImplementation(async (scheme, domain, path) => {
        if (path === 'system/sitemap.json') return hit({ not: 'an array' });
        return miss();
      });

      const feed = await fedwikiHelper.fetchSiteFeed('example.com', Cacheism.Status.onlyFresh);

      // The callback returns `existing` (a Miss for the empty cache); cacheism 3.0.1
      // honors a returned Miss, so the result is a real Miss.
      assert.strictEqual(feed.isMiss, true);
      // The feed is recorded as inactive in the all-feeds list.
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.strictEqual(all.data['example.com'].active, false);
    });
  });

  describe('suggestFeeds / takeSuggestions', () => {
    beforeEach(() => fedwikiHelper.saveAllFeeds({ 'known.com': { text: 'known.com' } }));

    it('hands out each new domain once and saves none of them', async () => {
      await fedwikiHelper.suggestFeeds(['known.com', 'New.com', 'new.com', 'localhost:3000', 'other.com']);

      assert.deepStrictEqual(fedwikiHelper.takeSuggestions(1), ['new.com']);
      assert.deepStrictEqual(fedwikiHelper.takeSuggestions(10), ['other.com']);
      assert.deepStrictEqual(fedwikiHelper.takeSuggestions(10), []);
      assert.deepStrictEqual(Object.keys((await fedwikiHelper.fetchAllFeeds()).data), ['known.com']);
    });

    it('keeps at most 1000 domains waiting', async () => {
      await fedwikiHelper.suggestFeeds(Array.from({ length: 1500 }, (_, i) => `w${i}.com`));
      assert.strictEqual(fedwikiHelper.takeSuggestions(5000).length, 1000);
    });
  });

  describe('mergeSearchRoster', () => {
    const NOW = new Date('2022-06-15T00:00:00.000Z').getTime();

    beforeEach(async () => {
      mock.timers.enable({ apis: ['Date'], now: NOW });
      await fedwikiHelper.saveAllFeeds({ 'existing.com': { text: 'existing.com' } });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    function onlineLog(data) {
      return { isHit: true, isMiss: false, data, created: new Date(NOW) };
    }

    it('does nothing when the online log is a miss', async () => {
      mockGetIfNew.text.mock.mockImplementation(async () => (miss()));

      const result = await fedwikiHelper.mergeSearchRoster();

      assert.deepStrictEqual(result, []);
    });

    it('adds new domains from the log, skipping comments and known domains', async () => {
      mockGetIfNew.text.mock.mockImplementation(async () => (onlineLog('#comment\n\nfoo\tnew.com\nbar\texisting.com')));
      // homepageUrl -> fetchSitemap needs a sitemap response.
      mockGetIfNew.json.mock.mockImplementation(async () => (hit([])));

      await fedwikiHelper.mergeSearchRoster();

      // cacheOnFail fetches every time; a cache-only status would never see new sites.
      assertCalledWith(mockGetIfNew.text, 'http', 'search.federatedwiki.org:3030', 'logs/online', Cacheism.Status.cacheOnFail);
      const all = await fedwikiHelper.fetchAllFeeds();
      assert.notStrictEqual(all.data['new.com'], undefined);
      assert.strictEqual(all.data['new.com'].active, true);
      assert.ok(all.data['new.com'].xmlUrl.includes('new.com'));
    });
  });
});
