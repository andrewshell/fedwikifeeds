const assert = require('node:assert');
const { beforeEach, describe, it, mock } = require('node:test');
const { resetModules } = require('./setup');
const { Cacheism } = require('@andrewshell/cacheism');

let feedHelper;
let fedwikiHelper;
let rss;

// fedwiki-helper is the data layer and cloudPing uses the network. Stub them on
// their modules, so feed-helper runs in isolation with the real RSS and OPML code.
function reload() {
  resetModules();
  fedwikiHelper = require('../lib/fedwiki-helper');
  for (const name of Object.keys(fedwikiHelper)) {
    mock.method(fedwikiHelper, name, () => undefined);
  }
  rss = require('../lib/rss');
  mock.method(rss, 'cloudPing', async () => {});
  feedHelper = require('../lib/feed-helper');
}

// A feed-list entry as stored in allfeeds.data.
function feedEntry(domain, active = true) {
  return {
    type: 'rss',
    text: domain,
    xmlUrl: `http://localhost:3000/${domain}/rss.xml`,
    description: `Updates from ${domain} fedwiki`,
    htmlUrl: `http://${domain}/`,
    version: 'RSS2',
    active,
  };
}

beforeEach(() => {
  reload();
  fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({ data: {}, etag: 'etag', cached: false }));
  fedwikiHelper.saveAllFeeds.mock.mockImplementation(async () => {});
  fedwikiHelper.homepageUrl.mock.mockImplementation(async (domain) => `http://${domain}`);
});

describe('feed-helper', () => {
  describe('fetchAllFeeds', () => {
    it('renders every feed as an OPML subscription list', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com'), 'b.com': feedEntry('b.com') },
        etag: 'etag',
        cached: false,
      }));

      const list = await feedHelper.fetchAllFeeds();

      assert.strictEqual(typeof list.data, 'string');
      assert.ok(list.data.includes('All Federated Wiki Feeds'));
      assert.ok(list.data.includes('a.com'));
      assert.ok(list.data.includes('b.com'));
      assert.strictEqual(list.cached, false);
    });
  });

  describe('fetchActiveFeeds', () => {
    it('includes only feeds flagged active', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'active.com': feedEntry('active.com', true), 'idle.com': feedEntry('idle.com', false) },
        etag: 'etag',
        cached: false,
      }));

      const list = await feedHelper.fetchActiveFeeds();

      assert.ok(list.data.includes('Active Federated Wiki Feeds'));
      assert.ok(list.data.includes('active.com'));
      assert.ok(!list.data.includes('idle.com'));
    });
  });

  describe('fetchPeersOpml', () => {
    it('builds an OPML list of a domain\'s peers', async () => {
      fedwikiHelper.fetchPeers.mock.mockImplementation(async () => ({
        isHit: true,
        isMiss: false,
        cached: false,
        data: ['peer1.com', 'peer2.com'],
      }));

      const result = await feedHelper.fetchPeersOpml('example.com', Cacheism.Status.onlyFresh);

      assert.ok(result.data.includes('Peers of example.com'));
      assert.ok(result.data.includes('peer1.com'));
      assert.ok(result.data.includes('peer2.com'));
      assert.deepStrictEqual(fedwikiHelper.suggestFeeds.mock.calls[0].arguments, [['peer1.com', 'peer2.com']]);
      assert.strictEqual(fedwikiHelper.saveAllFeeds.mock.callCount(), 0);
    });
  });

  describe('fetchRosterOpml', () => {
    it('builds an OPML list from a roster, escaping the description', async () => {
      fedwikiHelper.fetchRoster.mock.mockImplementation(async () => ({
        isHit: true,
        isMiss: false,
        cached: false,
        data: { title: 'Team Roster', description: 'Us & Them', domains: ['member.com'] },
      }));

      const result = await feedHelper.fetchRosterOpml('example.com', 'team', Cacheism.Status.onlyFresh);

      assert.ok(result.data.includes('Team Roster'));
      assert.ok(result.data.includes('member.com'));
      // buildOpml turns & into &amp;
      assert.ok(result.data.includes('Us &amp; Them'));
      assert.deepStrictEqual(fedwikiHelper.suggestFeeds.mock.calls[0].arguments, [['member.com']]);
    });
  });

  describe('fetchRiver', () => {
    function siteFeedWithItem(domain, title, text, pubDate, guid) {
      return {
        isHit: true,
        isMiss: false,
        data: {
          items: {
            [guid]: {
              title,
              text,
              type: 'markdown',
              link: `http://${domain}/view/welcome-visitors/view/${guid}`,
              pubDate,
              guid,
            },
          },
        },
      };
    }

    it('builds a River of News with rendered item bodies', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com', true), 'b.com': feedEntry('b.com', true) },
        etag: 'etag',
        cached: false,
      }));
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async (domain) =>
        domain === 'a.com'
          ? siteFeedWithItem('a.com', 'Hello World', 'See [[Some Page]] and [http://x.com a link]', '2022-01-02T00:00:00.000Z', 'guid-a')
          : siteFeedWithItem('b.com', 'Second', 'plain', '2022-01-01T00:00:00.000Z', 'guid-b'));

      const river = await feedHelper.fetchRiver('Test River', ['a.com', 'b.com']);

      assert.strictEqual(river.data.metadata.name, 'Test River');
      const feeds = river.data.updatedFeeds.updatedFeed;
      // Both feeds are present, newest first; the trailing block is no longer dropped.
      assert.strictEqual(feeds.length, 2);
      assert.deepStrictEqual(feeds.map((f) => f.feedTitle), ['a.com', 'b.com']);
      assert.strictEqual(feeds[0].item.length, 1);
      const item = feeds[0].item[0];
      assert.strictEqual(item.title, 'Hello World');
      assert.strictEqual(item.id, 'guid-a');
      // resolveLinks turns [[Some Page]] into an internal anchor (appended to the
      // item link) and [http://... a link] into an external nofollow anchor.
      assert.ok(item.body.includes('<a href="http://a.com/view/welcome-visitors/view/guid-a/view/some-page">Some Page</a>'));
      assert.ok(item.body.includes('<a href="http://x.com" rel="nofollow">a link</a>'));
    });

    it('includes the only feed group for a single-domain river', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com', true) },
        etag: 'etag',
        cached: false,
      }));
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => (siteFeedWithItem('a.com', 'Solo', 'just one', '2022-01-02T00:00:00.000Z', 'guid-a')));

      const river = await feedHelper.fetchRiver('Solo River', ['a.com']);

      const feeds = river.data.updatedFeeds.updatedFeed;
      assert.strictEqual(feeds.length, 1);
      assert.strictEqual(feeds[0].feedTitle, 'a.com');
      assert.strictEqual(feeds[0].item.length, 1);
      assert.strictEqual(feeds[0].item[0].title, 'Solo');
    });

    for (const [name, text] of [
      ['external link text', '[http://x.com <img src=x onerror=alert(1)>]'],
      ['internal link text', '[[<img src=x onerror=alert(1)>]]'],
      ['external link href', '[http://x.com"onmouseover="alert(1) hover]'],
    ]) it(`strips active markup from ${name}`, async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com', true) },
        etag: 'etag',
        cached: false,
      }));

      for (const type of ['markdown', 'html', 'paragraph']) {
        const feed = siteFeedWithItem('a.com', 'Attack', text, '2022-01-02T00:00:00.000Z', 'guid-a');
        feed.data.items['guid-a'].type = type;
        fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => (feed));

        const river = await feedHelper.fetchRiver('River', ['a.com']);

        const { body } = river.data.updatedFeeds.updatedFeed[0].item[0];
        assert.ok(body.includes('<a '));
        assert.doesNotMatch(body, /<(img|script)\b|<[^>]*\bon\w+\s*=/i);
      }
    });

    it('renders markdown, html and plain-text item bodies', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com', true), 'z.com': feedEntry('z.com', true) },
        etag: 'etag',
        cached: false,
      }));
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async (domain) => {
        if (domain === 'a.com') {
          return {
            isHit: true,
            isMiss: false,
            data: {
              items: {
                md: { title: 'md', text: '# Heading', type: 'markdown', link: 'http://a.com/view/md', pubDate: '2022-03-03T00:00:00.000Z', guid: 'md' },
                html: { title: 'html', text: '<b>bold</b><script>alert(1)</script>', type: 'html', link: 'http://a.com/view/html', pubDate: '2022-03-02T00:00:00.000Z', guid: 'html' },
                plain: { title: 'plain', text: 'line1\nline2', type: 'plaintext', link: 'http://a.com/view/plain', pubDate: '2022-03-01T00:00:00.000Z', guid: 'plain' },
              },
            },
          };
        }
        // A second feed; a.com sorts first since its items are newer.
        return {
          isHit: true,
          isMiss: false,
          data: { items: { z: { title: 'z', text: 'z', type: 'markdown', link: 'http://z.com/view/z', pubDate: '2022-01-01T00:00:00.000Z', guid: 'z' } } },
        };
      });

      const river = await feedHelper.fetchRiver('Mixed River', ['a.com', 'z.com']);
      const items = river.data.updatedFeeds.updatedFeed[0].item;
      const byTitle = Object.fromEntries(items.map((i) => [i.title, i.body]));

      // markdown: heading renderer is overridden to <h3>
      assert.ok(byTitle.md.includes('<h3>Heading</h3>'));
      // html: sanitize-html keeps <b> and strips <script>
      assert.ok(byTitle.html.includes('<b>bold</b>'));
      assert.ok(!byTitle.html.includes('<script>'));
      // default/plain: newlines become <br />
      assert.ok(byTitle.plain.includes('line1<br />line2'));
    });

    it('shows markdown as plain text when it is nested too deeply to parse', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'a.com': feedEntry('a.com', true) },
        etag: 'etag',
        cached: false,
      }));
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () =>
        siteFeedWithItem('a.com', 'Deep', `${'> '.repeat(20000)}end`, '2022-01-02T00:00:00.000Z', 'guid-a')
      );

      const river = await feedHelper.fetchRiver('River', ['a.com']);

      const { body } = river.data.updatedFeeds.updatedFeed[0].item[0];
      assert.ok(body.startsWith('&gt; &gt; '));
      assert.ok(body.endsWith('end'));
    });

    it('skips domains that are inactive or unknown', async () => {
      fedwikiHelper.fetchAllFeeds.mock.mockImplementation(async () => ({
        data: { 'idle.com': feedEntry('idle.com', false) },
        etag: 'etag',
        cached: false,
      }));

      const river = await feedHelper.fetchRiver('Empty River', ['idle.com', 'missing.com']);

      assert.deepStrictEqual(river.data.updatedFeeds.updatedFeed, []);
      assert.strictEqual(fedwikiHelper.fetchSiteFeed.mock.callCount(), 0);
    });
  });

  describe('fetchSiteRss', () => {
    function siteFeed(overrides = {}) {
      return {
        isHit: true,
        isMiss: false,
        cached: true,
        etag: 'etag',
        cacheName: 'a.com/feed.json',
        data: {
          title: 'a.com',
          link: 'http://a.com/',
          description: 'Updates from a.com fedwiki',
          generator: 'fedwikifeeds',
          maxFeedItems: 100,
          image: { url: 'http://a.com/favicon.png', title: 'a.com', link: 'http://a.com/', width: 32, height: 32 },
          rssCloud: {
            domain: 'rpc.rsscloud.io',
            port: 5337,
            path: '/pleaseNotify',
            registerProcedure: '',
            protocol: 'http-post',
          },
          items: {
            'guid-1': {
              title: 'First Post',
              text: 'Body text',
              link: 'http://a.com/view/welcome-visitors/view/first-post',
              pubDate: '2022-01-01T00:00:00.000Z',
              guid: 'guid-1',
            },
          },
        },
        ...overrides,
      };
    }

    it('renders the site feed as RSS XML', async () => {
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => (siteFeed()));

      const result = await feedHelper.fetchSiteRss('a.com', Cacheism.Status.preferCache);

      assert.strictEqual(typeof result.data, 'string');
      assert.ok(result.data.includes('<rss'));
      assert.ok(result.data.includes('First Post'));
      assert.strictEqual(result.cached, true);
    });

    it('passes through a missed site feed', async () => {
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => ({ isHit: false, isMiss: true, cacheName: 'a.com/feed.json' }));

      const result = await feedHelper.fetchSiteRss('a.com', Cacheism.Status.preferCache);

      assert.strictEqual(result.isMiss, true);
    });

    it('returns a Miss when the feed has no rssCloud block', async () => {
      const feed = siteFeed();
      delete feed.data.rssCloud;
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => (feed));

      const result = await feedHelper.fetchSiteRss('a.com', Cacheism.Status.preferCache);

      assert.strictEqual(result.isMiss, true);
    });

    it('pings rsscloud when the feed is freshly built', async () => {
      fedwikiHelper.fetchSiteFeed.mock.mockImplementation(async () => (siteFeed({ cached: false })));

      await feedHelper.fetchSiteRss('a.com', Cacheism.Status.preferCache);

      assert.ok(rss.cloudPing.mock.callCount() > 0);
    });
  });
});
