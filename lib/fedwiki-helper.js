const { Cacheism } = require('@andrewshell/cacheism');

const config = require('../config');
const log = require('./log');
const { isHostname } = require('./util');

const cache = new Cacheism(Cacheism.store.filesystem(config));
const getIfNew = require('./get-if-new')(cache);
const logPrefix = 'fedwiki-helper';
const maxFeedItems = 100;
const maxSuggestions = 1000;

let preferredScheme = {};
let allFeedsCache = null;
let allRostersCache = null;
const suggestions = new Set();

function _synopsis(text) {
  if ('string' === typeof text) {
    return text;
  } else if ('string' === typeof text?.text) {
    return text.text;
  }
  return '';
}

// Pages come from other people's servers, so the story may be missing or malformed.
function _story(page) {
  return Array.isArray(page?.story) ? page.story.filter((item) => null != item) : [];
}

async function fetchPath(domain, path, cachePref, defaultValue) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchPath: %s/%s', domain, path);

  let c = false;
  let schemes = [preferredScheme[domain] || 'http'];
  schemes[1] = 'http' === schemes[0] ? 'https': 'http';

  for (let scheme of schemes) {
    try {
      c = await getIfNew.json(scheme, domain, path, cachePref || Cacheism.Status.cacheOnFail);
      if (c.isHit) {
        preferredScheme[domain] = scheme;
        return c;
      }
    } catch (err) {
      c = cache.miss(getIfNew.name(scheme, domain, path), err);
    }
  }

  if (c.isMiss && null != defaultValue) {
    c = cache.hit(getIfNew.name(schemes[0], domain, path), defaultValue);
  }

  return c;
}

async function fetchAllPeerDomains() {
  log.info(logPrefix, 'fetchAllPeerDomains');

  const allFeeds = await fetchAllFeeds(), peerDomains = {};
  let parts, sub, domain;

  for (const feed of Object.values(allFeeds.data)) {
    parts = feed.text.split('.');
    while (2 < parts.length) {
      sub = parts.shift();
      domain = parts.join('.').toLowerCase();
      if (undefined === peerDomains[domain]) {
        peerDomains[domain] = `${sub}.${domain}`;
      }
    }
  }

  return Object.values(peerDomains);
}

async function mergeSearchRoster() {
  log.info(logPrefix, 'mergeSearchRoster');

  let c, row, domain, homepage, feed;

  let allfeeds = (await fetchAllFeeds()).data;

  try {
    c = await getIfNew.text('http', 'search.federatedwiki.org:3030', 'logs/online', Cacheism.Status.cacheOnFail);

    if (c.isMiss) {
      return [];
    }

    for (row of c.data.split("\n")) {
      if (0 === row.length || '#' === row[0] || -1 === row.indexOf("\t")) {
        continue;
      }

      domain = row.split("\t", 2)[1].trim().toLowerCase();

      if (undefined === allfeeds[domain]) {
        log.info(logPrefix, 'adding %s to allfeeds.opml', domain);
        homepage = await homepageUrl(domain);

        feed = {
          type: 'rss',
          text: domain,
          xmlUrl: `${config.docroot}/${domain}/rss.xml`,
          description: `Updates from ${domain} fedwiki`,
          htmlUrl: `${homepage}/`,
          version: 'RSS2'
        };

        allfeeds[domain] = feed;
        allfeeds[domain].active = true;

        await saveAllFeeds(allfeeds);
      }
    }
  } catch (err) {
    log.error(logPrefix, '%s', err.stack);
  }

  return await saveAllFeeds(allfeeds);
}

function _filterBlackList(data) {
  for (let domain of config.blacklist) {
    if (domain in data) {
      delete data[domain];
    }
  }
  return data;
}

async function fetchAllFeeds() {
  if (null != allFeedsCache) {
    return allFeedsCache;
  }

  allFeedsCache = await cache.go('-internal', 'allfeeds.json', Cacheism.Status.preferCache, () => {
    return {};
  });

  if (0 === Object.keys(allFeedsCache.data).length) {
    log.error(logPrefix, 'All Feeds Cache is empty!');
    throw new Error('All Feeds Cache is empty');
  }

  for (const domain of Object.keys(allFeedsCache.data)) {
    if (domain !== domain.toLowerCase()) {
      delete allFeedsCache.data[domain];
    }
  }

  return allFeedsCache;
}

async function saveAllFeeds(data) {
  log.info(logPrefix, 'saveAllFeeds');

  if (0 === Object.keys(data).length) {
    log.error(logPrefix, 'Refusing to save empty feeds cache!');
    throw new Error('Refusing to save empty feeds cache');
  }

  await cache.go('-internal', 'allfeeds.json', Cacheism.Status.onlyFresh, _filterBlackList.bind(null, data));

  return;
}

// Peer lists and rosters can name any domain. The update loop fetches these, and
// fetchSiteFeed adds the ones that answer to the feed list.
async function suggestFeeds(domains) {
  const allfeeds = (await fetchAllFeeds()).data;

  for (const domain of domains) {
    if (suggestions.size >= maxSuggestions) {
      return;
    }
    if (isHostname(domain) && undefined === allfeeds[domain.toLowerCase()]) {
      suggestions.add(domain.toLowerCase());
    }
  }
}

function takeSuggestions(count) {
  const taken = [...suggestions].slice(0, count);
  taken.forEach((domain) => suggestions.delete(domain));
  return taken;
}

async function fetchAllRosters() {
  log.info(logPrefix, 'fetchAllRosters()');

  if (null != allRostersCache) {
    return allRostersCache;
  }

  allRostersCache = await cache.go('-internal', 'allrosters.json', Cacheism.Status.preferCache, () => {
    return {};
  });

  return allRostersCache;
}

async function saveAllRosters(data) {
  return await cache.go('-internal', 'allrosters.json', Cacheism.Status.onlyFresh, () => { return data; });
}

async function fetchPeers(domain, cachePref) {
  log.info(logPrefix, 'fetchPeers(%s)', domain);

  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  let c = await fetchPath(domain, 'plugin/present/roll', cachePref, { roll: [ { site: domain } ] });

  if (c.isMiss) {
    return c;
  }

  const roll = Array.isArray(c.data?.roll) ? c.data.roll : [ { site: domain } ];

  return cache.hit(c.cacheName, roll.map(site => site?.site).filter(isHostname), c.etag);
}

async function fetchReferences(domain, page, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchReferences %s/%s', domain, page);

  let c = await fetchPath(domain, `${page}.json`, cachePref, { title: page, story: [], journal: [] });

  if (c.isMiss) {
    return c;
  }

  const domains = new Set();

  for (const story of _story(c.data)) {
    if (story.type === 'reference' && isHostname(story.site)) {
      domains.add(story.site);
    }
  }

  return cache.hit(c.cacheName, [...domains], c.etag);
}

async function fetchRoster(domain, page, cachePref, skip) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchRoster %s/%s', domain, page);

  let c = await fetchPath(domain, `${page}.json`, cachePref, { title: page, story: [], journal: [] });

  if (c.isMiss) {
    return c;
  }

  if (null == skip) {
    skip = {};
  }

  skip[`${domain}/${page}`] = true;

  const roster = {
    title: c.data?.title || page,
    description: _synopsis(_story(c.data)[0])
  };

  const domains = new Set();

  for (const story of _story(c.data)) {
    if (story.type === 'roster' && 'string' === typeof story.text) {

      let lines = story.text.split(/\r?\n/), rosterParts, subRoster;
      for (let line of lines) {
        let match = line.match(/^([a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)(:\d+)?$/);
        if (null == match) {
          match = line.match(/^localhost(:\d+)?$/);
        }
        if (null != match) {
          domains.add(match[0]);
          continue;
        }
        if (null == match) {
          match = line.match(/^ROSTER ([A-Za-z0-9.-:]+\/[a-z0-9-]+)$/);
        }
        if (null != match) {
          if (skip[match[1]]) {
            continue;
          }
          skip[match[1]] = true;
          rosterParts = match[1].split('/', 2);
          if (2 === rosterParts.length) {
            subRoster = await fetchRoster(rosterParts[0], rosterParts[1], cachePref, skip)
            if (subRoster.isHit && Array.isArray(subRoster.data?.domains)) {
              subRoster.data.domains.forEach((d) => {
                domains.add(d);
              });
            }
          }
          continue;
        }
        if (null == match) {
          match = line.match(/^REFERENCES ([A-Za-z0-9.-:]+\/[a-z0-9-]+)$/);
        }
        if (null != match) {
          const refParts = match[1].split('/', 2);
          if (2 === refParts.length) {
            const references = await fetchReferences(refParts[0], refParts[1], cachePref)
            if (references.isHit && Array.isArray(references.data)) {
              references.data.forEach((d) => {
                domains.add(d);
              });
            }
          }
          continue;
        }
      } // for lines

    }
  }

  roster.domains = [...domains];

  return cache.hit(c.cacheName, roster, c.etag);
}

async function fetchSitemap(domain, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchSitemap: %s', domain);

  const now = Date.now();
  const filterDate = new Date(now - (7 * 24 * 60 * 60 * 1000)); // One Week
  const futureDate = new Date(now); // Ignore pages dated in the future (bad data)
  const defaultPageSlugs = ['federated-wiki', 'how-to-wiki', 'smallest-federated-wiki', 'welcome-visitors'];

  let c = await fetchPath(domain, 'system/sitemap.json', cachePref);

  if (c.isMiss) {
    return c;
  }

  if (!Array.isArray(c.data)) {
    return cache.miss(c.cacheName, new Error('Invalid data'));
  }

  // An unchanged sitemap means unchanged pages.
  const pageCachePref = c.cached ? Cacheism.Status.preferCache : cachePref;

  const data = await Promise.all(c.data.filter((page) => {
    if (null == page) {
      return false;
    }
    const pageDate = new Date(page.date);
    return pageDate > filterDate && pageDate <= futureDate && !defaultPageSlugs.includes(page.slug);
  }).sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, maxFeedItems).map(async (page) => {
    let d = await fetchPath(domain, `${page.slug}.json`, pageCachePref, []);
    return { ...page, story: _story(d?.data) };
  }));

  return cache.hit(c.cacheName, data, c.etag);
}

async function fetchSiteFeed(domain, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  return cache.go(domain, 'feed.json', cachePref, async (existing) => {
    const sitemap = await fetchSitemap(domain, cachePref);
    const homepage = await homepageUrl(domain);

    let feed = null, guid;

    if (sitemap.isHit && (!sitemap.cached || existing.isMiss)) {
      feed = {
        title: domain,
        link: `${homepage}/`,
        description: `Updates from ${domain} fedwiki`,
        generator: config.generator,
        maxFeedItems,
        image: {
          url: `${homepage}/favicon.png`,
          title: domain,
          link: `${homepage}/`,
          width: 32,
          height: 32
        },
        rssCloud: {
          domain: "rpc.rsscloud.io",
          port: 5337,
          path: "/pleaseNotify",
          registerProcedure: "",
          protocol: "http-post"
        },
        items: {}
      };

      for (let page of sitemap.data) {
        guid = `${homepage}/${page.slug}.html#${page.date}`;
        if (null == feed.items[guid]) {
          feed.items[guid] = {
            title: page.title,
            text: _synopsis(page?.story[0]?.text || page?.synopsis || ''),
            type: page?.story[0]?.type || 'markdown',
            link: `${homepage}/view/welcome-visitors/view/${page.slug}`,
            target: domain,
            pubDate: (new Date(page.date)).toISOString(),
            seen: Date.now(),
            guid
          };
        }
      }
    }

    let allfeeds = (await fetchAllFeeds()).data;

    // Anyone can request any domain, so only add the ones that answer like a wiki.
    if (sitemap.isHit || undefined !== allfeeds[domain]) {
      allfeeds[domain] = {
        type: 'rss',
        text: domain,
        xmlUrl: `${config.docroot}/${domain}/rss.xml`,
        description: `Updates from ${domain} fedwiki`,
        htmlUrl: `${homepage}/`,
        version: 'RSS2',
        active: isActive(sitemap)
      };

      await saveAllFeeds(allfeeds);
    }

    if (null === feed) {
      return existing;
    }

    return feed;
  });

}

async function homepageUrl(domain) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  if (null == preferredScheme[domain]) {
    await fetchSitemap(domain, true);
  }

  return `${preferredScheme[domain] || 'http'}://${domain}`;
}

function isActive(sitemap) {
  if (sitemap.isMiss) {
    return false;
  }

  return 0 < sitemap.data.length;
}

module.exports = {
  fetchAllFeeds,
  fetchAllPeerDomains,
  fetchAllRosters,
  fetchPeers,
  fetchReferences,
  fetchRoster,
  fetchSitemap,
  fetchSiteFeed,
  homepageUrl,
  isActive,
  mergeSearchRoster,
  saveAllFeeds,
  saveAllRosters,
  suggestFeeds,
  takeSuggestions
};
