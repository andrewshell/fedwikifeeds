const { Cacheism } = require('@andrewshell/cacheism');

const log = require('./log');
const logPrefix = 'get-if-new    ';

function sleep(milisec) {
    return new Promise(resolve => {
        setTimeout(() => { resolve('') }, milisec);
    })
}

function factory(cache) {

  let lastFetch = 0;

  async function getResponse(scheme, domain, path, etag) {
    const headers = {};
    const rate = 1000; // 1 seconds
    const timeout = 10000; // 10 seconds

    if (null != etag) {
      headers['If-None-Match'] = etag;
    }

    const elapsed = Date.now() - lastFetch;
    if (elapsed < rate) {
      await sleep(rate - elapsed);
    }
    lastFetch = Date.now();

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
