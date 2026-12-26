const assert = require('node:assert');
const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const express = require('express');
const { settle } = require('./setup');
const { createPublicFetch } = require('../lib/public-fetch');

const { Cacheism } = require('@andrewshell/cacheism');
const factory = require('../lib/get-if-new');
const log = require('../lib/log');

const fetch = mock.fn();

const START = new Date('2022-01-01T00:00:00.000Z').getTime();

// NOTE ON CACHEISM SEMANTICS
// As of @andrewshell/cacheism 3.0.1, cache.go() honors a Miss *returned* by the
// callback (not just one thrown): `if (result instanceof Miss) response = result`.
// get-if-new returns `existing` / `new Cacheism.Miss(...)` to signal failures, so on
// failure with an EMPTY cache the caller now receives a real Miss. The populated-cache
// paths return the real cached Hit.

// Build a minimal fetch Response.
function response(status, body, etag) {
  return {
    status,
    headers: {
      get: (name) => (name.toLowerCase() === 'etag' ? (etag === undefined ? null : etag) : null),
    },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

describe('get-if-new', () => {
  let cache;
  let getIfNew;

  // Seed the cache so the "existing" value handed to the callback is a real Hit.
  async function seed(scheme, domain, path, data, etag) {
    const name = cache.cacheName(domain, `${scheme}-${path}`);
    await cache.go(domain, `${scheme}-${path}`, Cacheism.Status.onlyFresh, async () =>
      new Cacheism.Hit(name, data, etag)
    );
  }

  beforeEach(() => {
    fetch.mock.resetCalls();
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
    cache = new Cacheism(Cacheism.store.memory());
    getIfNew = factory(cache, fetch);
  });

  afterEach(() => {
    mock.timers.reset();
    log.error.mock?.restore();
  });

  describe('name', () => {
    it('builds the cache name from domain, scheme and path (sanitized by Cacheism)', () => {
      // Cacheism v3 replaces runs of non-alphanumeric chars with a single dash.
      assert.strictEqual(getIfNew.name('http', 'Example.com', 'page.json'), 'Example-com/http-page-json');
    });
  });

  describe('json', () => {
    it('returns a Hit with the parsed body and ETag on a 200', async () => {
      fetch.mock.mockImplementation(async () => (response(200, { foo: 'bar' }, 'etag-1')));

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.onlyFresh);

      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { foo: 'bar' });
      assert.strictEqual(c.etag, 'etag-1');
      const [url, options] = fetch.mock.calls[0].arguments;
      assert.strictEqual(url, 'http://example.com/p.json');
      assert.deepStrictEqual(options.headers, {});
      assert.ok(options.signal instanceof AbortSignal);
    });

    it('sends If-None-Match and keeps the cached value on a 304', async () => {
      await seed('http', 'example.com', 'p.json', { cached: true }, 'old-etag');
      fetch.mock.mockImplementation(async () => (response(304)));

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.onlyFresh);

      assert.deepStrictEqual(fetch.mock.calls[0].arguments[1].headers, { 'If-None-Match': 'old-etag', 'Cache-Control': 'max-age=0' });
      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { cached: true });
    });

    it('keeps the cached value on a 404', async () => {
      await seed('http', 'example.com', 'p.json', { cached: true }, 'e');
      fetch.mock.mockImplementation(async () => (response(404)));

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.onlyFresh);

      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { cached: true });
    });

    it('logs and keeps the cached value on an unexpected status', async () => {
      const errorSpy = mock.method(log, 'error', () => {});
      await seed('http', 'example.com', 'p.json', { cached: true }, 'e');
      fetch.mock.mockImplementation(async () => (response(500)));

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.onlyFresh);

      assert.ok(errorSpy.mock.callCount() > 0);
      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { cached: true });
    });

    it('falls back to the cached value when the fetch throws under cacheOnFail', async () => {
      mock.method(log, 'error', () => {});
      await seed('http', 'example.com', 'p.json', { old: 1 }, 'e1');
      fetch.mock.mockImplementation(async () => { throw new Error('network fail'); });

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.cacheOnFail);

      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { old: 1 });
    });

    it('defaults to cacheOnFail when no cache preference is given', async () => {
      fetch.mock.mockImplementation(async () => (response(200, { n: 1 }, 'e')));

      const c = await getIfNew.json('http', 'example.com', 'p.json');

      assert.strictEqual(c.isHit, true);
      assert.deepStrictEqual(c.data, { n: 1 });
    });

    // Empty cache + failure. See "NOTE ON CACHEISM" above.
    it('returns a Miss on a 404 against an empty cache', async () => {
      fetch.mock.mockImplementation(async () => (response(404)));

      const c = await getIfNew.json('http', 'example.com', 'missing.json', Cacheism.Status.onlyFresh);

      assert.strictEqual(c.isMiss, true);
    });

    it('returns a Miss when the fetch throws under onlyFresh', async () => {
      mock.method(log, 'error', () => {});
      fetch.mock.mockImplementation(async () => { throw new Error('network fail'); });

      const c = await getIfNew.json('http', 'example.com', 'p.json', Cacheism.Status.onlyFresh);

      assert.strictEqual(c.isMiss, true);
    });
  });

  describe('text', () => {
    it('returns a Hit with the response text on a 200', async () => {
      fetch.mock.mockImplementation(async () => (response(200, 'plain text body', 'etag-t')));

      const c = await getIfNew.text('http', 'example.com', 'log.txt', Cacheism.Status.onlyFresh);

      assert.strictEqual(c.isHit, true);
      assert.strictEqual(c.data, 'plain text body');
      assert.strictEqual(c.etag, 'etag-t');
    });

    it('falls back to the cached text when the fetch throws under cacheOnFail', async () => {
      mock.method(log, 'error', () => {});
      await seed('http', 'example.com', 'log.txt', 'cached log', 'e');
      fetch.mock.mockImplementation(async () => { throw new Error('boom'); });

      const c = await getIfNew.text('http', 'example.com', 'log.txt', Cacheism.Status.cacheOnFail);

      assert.strictEqual(c.isHit, true);
      assert.strictEqual(c.data, 'cached log');
    });
  });

  it('refuses private addresses unless told otherwise', async () => {
    mock.timers.reset();
    const errorSpy = mock.method(log, 'error', () => {});

    const c = await factory(cache).json('http', '127.0.0.1:4999', 'p.json', Cacheism.Status.cacheOnFail);

    assert.strictEqual(c.isMiss, true);
    assert.strictEqual(errorSpy.mock.calls[0].arguments[2], 'ENOTPUBLIC');
  });

  it('gets a 304 from a real server when nothing changed', async () => {
    mock.timers.reset();
    const statuses = [];
    const app = express().get('/p.json', (req, res) => {
      res.on('finish', () => statuses.push(res.statusCode));
      res.json({ n: 1 });
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));

    try {
      const local = createPublicFetch({ isAllowed: () => true });
      const domain = `127.0.0.1:${server.address().port}`;
      // A new factory each time skips the wait between requests.
      const first = await factory(cache, local).json('http', domain, 'p.json');
      const second = await factory(cache, local).json('http', domain, 'p.json');

      assert.deepStrictEqual(statuses, [200, 304]);
      assert.strictEqual(first.cached, false);
      assert.strictEqual(second.cached, true);
      assert.deepStrictEqual(second.data, { n: 1 });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  describe('rate limiting', () => {
    async function startTimes(domains) {
      const starts = [];
      fetch.mock.mockImplementation(async () => {
        starts.push(Date.now() - START);
        return response(200, {});
      });
      const all = Promise.all(domains.map((domain, i) => getIfNew.json('http', domain, `p${i}`, Cacheism.Status.onlyFresh)));
      for (let second = 0; second <= domains.length; second++) {
        await settle();
        mock.timers.tick(1000);
      }
      await all;
      return starts;
    }

    it('spaces parallel requests to one domain a second apart', async () => {
      assert.deepStrictEqual(await startTimes(['a', 'a', 'a', 'a']), [0, 1000, 2000, 3000]);
    });

    it('does not make one domain wait for another domain\'s queue', async () => {
      assert.deepStrictEqual(await startTimes(['a', 'a', 'a', 'b']), [0, 1000, 1000, 2000]);
    });

    it('throttles requests to at most one per second', async () => {
      fetch.mock.mockImplementation(async () => (response(200, { n: 1 }, 'e')));

      // First request goes out immediately and records the fetch time.
      await getIfNew.json('http', 'd', 'p1', Cacheism.Status.onlyFresh);
      assert.strictEqual(fetch.mock.callCount(), 1);

      // Second request, issued at the same instant, must wait out the 1s rate.
      const second = getIfNew.json('http', 'd', 'p2', Cacheism.Status.onlyFresh);
      let settled = false;
      second.then(() => {
        settled = true;
      });

      await settle();
      assert.strictEqual(settled, false);
      assert.strictEqual(fetch.mock.callCount(), 1);

      mock.timers.tick(1000);
      await second;
      assert.strictEqual(fetch.mock.callCount(), 2);
    });
  });
});
