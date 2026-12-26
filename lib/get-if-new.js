const { Cacheism } = require('@andrewshell/cacheism');

const log = require('./log');
const { publicFetch } = require('./public-fetch');
const logPrefix = 'get-if-new    ';

function sleep(milisec) {
    return new Promise(resolve => {
        setTimeout(() => { resolve('') }, milisec);
    })
}

function factory(cache, fetch = publicFetch) {

  const rate = 1000; // 1 second
  const nextTurns = new Map();
  let lastFetch = 0;

  // Requests start at least a second after the last one, and parallel requests
  // to the same domain queue up a second apart.
  async function waitTurn(domain) {
    const now = Date.now();
    for (const [key, time] of nextTurns) {
      if (time <= now) {
        nextTurns.delete(key);
      }
    }

    const turn = Math.max(now, lastFetch + rate, nextTurns.get(domain) ?? 0);
    nextTurns.set(domain, turn + rate);
    if (turn > now) {
      await sleep(turn - now);
    }
    lastFetch = Date.now();
  }

  async function getResponse(scheme, domain, path, etag) {
    const headers = {};
    const timeout = 10000; // 10 seconds

    if (null != etag) {
      headers['If-None-Match'] = etag;
      // Otherwise fetch adds no-cache, and servers send the full body instead of a 304.
      headers['Cache-Control'] = 'max-age=0';
    }

    await waitTurn(domain);

    const url = `${scheme}://${domain}/${path}`
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeout)
    });

    if (200 !== response.status) {
      // Native fetch holds the connection open until the body is read or cancelled.
      await response.body?.cancel();
    }

    return response;
  }

  function getCacheName(scheme, domain, path) {
    return cache.cacheName(domain, `${scheme}-${path}`);
  }

  async function getJsonIfNew(scheme, domain, path, cachePref) {
    return cache.go(domain, `${scheme}-${path}`, cachePref || Cacheism.Status.cacheOnFail, async (existing) => {
      let response;
      try {
        response = await getResponse(scheme, domain, path, existing.etag);
      } catch (err) {
        log.error(logPrefix, '%s: %s://%s/%s', err.cause?.code ?? err.name, scheme, domain, path);
        if (cachePref === Cacheism.Status.onlyFresh) {
          return new Cacheism.Miss(existing.cacheName, err);
        } else {
          return existing;
        }
      }

      if (200 === response.status) {
        const etag = response.headers.get('ETag');
        return new Cacheism.Hit(existing.cacheName, await response.json(), etag);
      } else if (304 === response.status || 404 === response.status) {
        return existing;
      } else {
        log.error(logPrefix, '%s: %s://%s/%s', response.status, scheme, domain, path);
        return existing;
      }
    });
  }

  async function getTextIfNew(scheme, domain, path, cachePref) {
    return cache.go(domain, `${scheme}-${path}`, cachePref || Cacheism.Status.cacheOnFail, async (existing) => {
      let response;
      try {
        response = await getResponse(scheme, domain, path, existing.etag);
      } catch (err) {
        log.error(logPrefix, '%s: %s://%s/%s', err.cause?.code ?? err.name, scheme, domain, path);
        if (cachePref === Cacheism.Status.onlyFresh) {
          return new Cacheism.Miss(existing.cacheName, err);
        } else {
          return existing;
        }
      }

      if (200 === response.status) {
        const etag = response.headers.get('ETag');
        return new Cacheism.Hit(existing.cacheName, await response.text(), etag);
      } else if (304 === response.status || 404 === response.status) {
        return existing;
      } else {
        log.error(logPrefix, '%s: %s://%s/%s', response.status, scheme, domain, path);
        return existing;
      }
    });
  }

  return {
    json: getJsonIfNew,
    text: getTextIfNew,
    name: getCacheName
  }
}

module.exports = factory;
