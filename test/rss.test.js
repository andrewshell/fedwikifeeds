const log = require('../lib/log');
const { buildRss, cloudPing } = require('../lib/rss');

const item = (guid, pubDate, extra) => ({ guid, pubDate, title: guid, text: 'text', link: `http://a.com/${guid}`, ...extra });

const feed = (items, maxFeedItems = 100) => ({
  title: 'a.com',
  link: 'http://a.com/',
  description: 'Updates',
  generator: 'fedwikifeeds',
  maxFeedItems,
  image: { url: 'http://a.com/favicon.png', title: 'a.com', link: 'http://a.com/', width: 32, height: 32 },
  rssCloud: { domain: 'rpc.example', port: 5337, path: '/pleaseNotify', registerProcedure: '', protocol: 'http-post' },
  items: Object.fromEntries(items.map((i) => [i.guid, i])),
});

describe('buildRss', () => {
  it('lists the newest items first, up to maxFeedItems', () => {
    const xml = buildRss(feed([
      item('old', '2022-01-01T00:00:00.000Z'),
      item('new', '2022-01-03T00:00:00.000Z'),
      item('mid', '2022-01-02T00:00:00.000Z'),
    ], 2));

    expect(xml.match(/<guid isPermaLink="false">\w+/g).map((m) => m.split('>')[1])).toEqual(['new', 'mid']);
    expect(xml).toContain('<pubDate>Mon, 03 Jan 2022 00:00:00 GMT</pubDate>');
  });

  it('escapes item text and leaves a missing title empty', () => {
    const xml = buildRss(feed([item('a', '2022-01-01T00:00:00.000Z', { title: undefined, text: '<b>x</b> & y' })]));

    expect(xml).toContain('<title></title>');
    expect(xml).toContain('<description>&lt;b&gt;x&lt;/b&gt; &amp; y</description>');
  });

  it('builds a feed with no items', () => {
    expect(buildRss(feed([]))).not.toContain('<item>');
  });
});

describe('cloudPing', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ status: 200 });
    jest.spyOn(log, 'error').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('posts the feed URL as a form', async () => {
    await cloudPing('http://rpc.example/ping', 'https://a.com/rss.xml?x=1&y=2');

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('http://rpc.example/ping');
    expect(options.method).toBe('POST');
    expect(options.body.toString()).toBe('url=https%3A%2F%2Fa.com%2Frss.xml%3Fx%3D1%26y%3D2');
  });

  it('logs a failed ping instead of throwing', async () => {
    fetch.mockRejectedValue(new TypeError('fetch failed'));

    await expect(cloudPing('http://rpc.example/ping', 'https://a.com/rss.xml')).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalled();
  });
});
