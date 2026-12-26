const { Marked, Renderer } = require('marked');
const sanitizeHtml = require('sanitize-html');

const config = require('../config');
const dayjs = require('./day');
const fedwikiHelper = require('./fedwiki-helper');
const log = require('./log');
const logPrefix = 'feed-helper   ';
const { buildOpml } = require('./opml');
const rss = require('./rss');

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    heading({ tokens }) {
      return `<h3>${this.parser.parseInline(tokens)}</h3>`;
    },
    link(token) {
      return Renderer.prototype.link.call(this, token).replace('<a ', '<a target="_blank" ');
    }
  }
});

function expand(text) {
  try {
    return markdown.parse(text);
  } catch (err) {
    // Deep nesting overflows marked's stack. One bad post must not break the whole river.
    log.error(logPrefix, 'markdown failed: %s', err.name);
    return plainText(text);
  }
};

dayjs.extend(require('dayjs/plugin/utc'))

const { Cacheism } = require('@andrewshell/cacheism');
const cache = new Cacheism(Cacheism.store.filesystem(config));

async function fetchAllFeeds() {
  const allfeeds = await fedwikiHelper.fetchAllFeeds();

  const feeds = Object.values(allfeeds.data);

  const opmlDocument = {
    head: {
      title: `All Federated Wiki Feeds`,
      length: feeds.length
    },
    outlines: feeds
  };

  const list = cache.hit(cache.cacheName('-internal', `allfeeds.opml`), buildOpml(opmlDocument), allfeeds.etag);
  list.cached = allfeeds.cached;
  Object.freeze(list);

  return list;
}

const resolutionContext = []

const bodySanitizeOptions = {
  allowedAttributes: {
    ...sanitizeHtml.defaults.allowedAttributes,
    a: [...sanitizeHtml.defaults.allowedAttributes.a, 'rel']
  }
};

function escape(string) {
  return (string || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
};

function plainText(text) {
  return escape(text).replace(/\n/g, '<br />');
}

function typeSanitizer(type) {
  switch (type) {
    case 'markdown':
      return (text) => sanitizeHtml(expand(text));
    case 'html':
      return sanitizeHtml;
    default:
      return plainText;
  }
}

function resolveLinks(string, baseurl, sanitize) {
  var external, internal, stash, stashed, unstash;

  if (sanitize == null) {
    sanitize = escape;
  }

  stashed = [];
  stash = function(text) {
    var here;
    here = stashed.length;
    stashed.push(text);
    return "〖" + here + "〗";
  };
  unstash = function(match, digits) {
    return stashed[+digits];
  };
  internal = function(match, name) {
    var slug;
    slug = asSlug(name);
    if (slug.length) {
      if (baseurl.endsWith(slug)) {
        return stash("<a href=\"" + `${baseurl}` + "\">" + name + "</a>");
      }
      return stash("<a href=\"" + `${baseurl}/view/${slug}` + "\">" + name + "</a>");
    } else {
      return match;
    }
  };
  external = function(match, href, protocol, rest) {
    return stash("<a href=\"" + href + "\" rel=\"nofollow\">" + rest + "</a>");
  };
  asSlug = function(name) {
    return name.replace(/\s/g, '-').replace(/[^A-Za-z0-9-]/g, '').toLowerCase();
  };
  string = (string || '').replace(/〖(\d+)〗/g, "〖 $1 〗").replace(/\[\[([^\]]+)\]\]/gi, internal).replace(/\[((http|https|ftp):.*?) (.*?)\]/gi, external);
  // Link text and hrefs come from remote wikis, so sanitize again once they are restored.
  return sanitizeHtml(sanitize(string).replace(/〖(\d+)〗/g, unstash), bodySanitizeOptions);
};

async function fetchRiver(name, domains) {
  const riverDateFormat = 'ddd, DD MMM YYYY HH:mm:ss [GMT]';
  const localDateFormat = 'M/D/YYYY, h:mm:ss A';

  const allfeeds = await fedwikiHelper.fetchAllFeeds();
  const river = {
    updatedFeeds: {
      updatedFeed: []
    },
    metadata: {
      name,
      docs: "http://scripting.com/stories/2010/12/06/innovationRiverOfNewsInJso.html",
      secs: 0,
      ctBuilds: 0,
      ctDuplicatesSkipped: 0,
      whenGMT: dayjs().utc().format(riverDateFormat),
      whenLocal: dayjs().local().format(localDateFormat),
      aggregator: config.generator
    }
  };

  let feed, items = [];

  for (let domain of domains) {
    if (domain !== domain.toLowerCase()) {
      domain = domain.toLowerCase();
    }

    if (null != allfeeds.data[domain] && allfeeds.data[domain].active) {
      feed = await fedwikiHelper.fetchSiteFeed(domain, Cacheism.Status.onlyCache);
      if (feed.isHit && null != feed.data.items) {
        items.push(...Object.values(feed.data.items).map(item => Object.assign(item, { domain })));
      }
    }
  }

  items = items.sort((a, b) => dayjs(b.pubDate).diff(a.pubDate)).slice(0, config.riverLimit);
  feed = null;

  for (let item of items) {
    if (null != feed && feed.feedTitle !== item.domain) {
      river.updatedFeeds.updatedFeed.push(feed);
      feed = null;
    }
    if (null == feed) {
      feed = {
        feedTitle: allfeeds.data[item.domain].text,
        feedUrl: allfeeds.data[item.domain].xmlUrl,
        websiteUrl: allfeeds.data[item.domain].htmlUrl,
        feedDescription: allfeeds.data[item.domain].description,
        whenLastUpdate: dayjs(item.pubDate).utc().format(riverDateFormat),
        item: []
      };
    }
    feed.item.push({
      "title": item.title,
      "link": item.link,
      "body": resolveLinks(item.text, item.link, typeSanitizer(item?.type) ),
      "pubDate": dayjs(item.pubDate).utc().format(riverDateFormat),
      "permaLink": "",
      "id": item.guid,
    });
  }

  // Push the final accumulated feed block; the loop only flushes when the domain
  // changes, so without this the last group (or the only group) would be lost.
  if (null != feed) {
    river.updatedFeeds.updatedFeed.push(feed);
  }

  const riverjs = cache.hit(cache.cacheName('-internal', `river.json`), river);
  riverjs.cached = true;
  Object.freeze(riverjs);

  return riverjs;
}

async function fetchActiveFeeds() {
  const allfeeds = await fedwikiHelper.fetchAllFeeds();

  const feeds = Object.values(allfeeds.data)
      .filter(filter => true === filter.active )

  const opmlDocument = {
    head: {
      title: `Active Federated Wiki Feeds`,
      length: feeds.length
    },
    outlines: feeds
  };

  const list = cache.hit(cache.cacheName('-internal', `activefeeds.opml`), buildOpml(opmlDocument), allfeeds.etag);
  list.cached = true;
  Object.freeze(list);

  return list;
}

async function fetchPeersOpml(domain, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchPeersOpml: %s', domain);

  return cache.go(domain, `peers.opml`, cachePref, async (existing) => {
    const peers = await fedwikiHelper.fetchPeers(domain, cachePref);

    let allfeeds = (await fedwikiHelper.fetchAllFeeds()).data;

    if (peers.isHit && (false === peers.cached || existing.isMiss)) {
      const opmlDocument = {
        head: {
          title: `Peers of ${domain}`
        },
        outlines: await Promise.all(peers.data.map(async (peer) => {
          const homepage = await fedwikiHelper.homepageUrl(peer);
          const feed = {
            type: 'rss',
            text: peer,
            xmlUrl: `${config.docroot}/${peer}/rss.xml`,
            description: `Updates from ${peer} fedwiki`,
            htmlUrl: `${homepage}/`,
            version: 'RSS2'
          };
          if (undefined === allfeeds[peer]) {
            allfeeds[peer] = feed;
            allfeeds[peer].active = true;
          }
          return feed;
        }))
      };

      await fedwikiHelper.saveAllFeeds(allfeeds);

      return buildOpml(opmlDocument);
    }

    return existing;
  });
}

async function fetchRosterOpml(domain, page, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchRosterOpml: %s/%s', domain, page);

  return cache.go(domain, `${page}/roster.opml`, cachePref, async (existing) => {
    const roster = await fedwikiHelper.fetchRoster(domain, page, cachePref);

    let allfeeds = (await fedwikiHelper.fetchAllFeeds()).data;

    if (roster.isHit && (false === roster.cached || existing.isMiss)) {
      const opmlDocument = {
        head: {
          title: roster.data.title,
          description: roster.data.description
        },
        outlines: await Promise.all(roster.data.domains.map(async (peer) => {
          const homepage = await fedwikiHelper.homepageUrl(peer);
          const feed = {
            type: 'rss',
            text: peer,
            xmlUrl: `${config.docroot}/${peer}/rss.xml`,
            description: `Updates from ${peer} fedwiki`,
            htmlUrl: `${homepage}/`,
            version: 'RSS2'
          };
          if (undefined === allfeeds[peer]) {
            allfeeds[peer] = feed;
            allfeeds[peer].active = true;
          }
          return feed;
        }))
      };

      await fedwikiHelper.saveAllFeeds(allfeeds);

      return buildOpml(opmlDocument);
    }

    return existing;
  });
}

async function fetchSiteRss(domain, cachePref) {
  if (domain !== domain.toLowerCase()) {
    domain = domain.toLowerCase();
  }

  log.info(logPrefix, 'fetchSiteRss: %s', domain);

  let feed = await fedwikiHelper.fetchSiteFeed(domain, cachePref);

  if (feed.isMiss) {
    return feed;
  }

  if (null == feed.data.rssCloud) {
    return cache.miss(feed.cacheName, new Error('Invalid feed'));
  }

  if (false === feed.cached && Object.keys(feed.data.items).length > 0) {
    log.info(logPrefix, 'ping: %s/%s/rss.xml', config.docroot, domain);
    rss.cloudPing(`http://rpc.rsscloud.io:5337/ping`, `${config.docroot}/${domain}/rss.xml`);
  }

  let rssxml = cache.hit(cache.cacheName(domain, `rss.xml`), rss.buildRss(feed.data), feed.etag);
  rssxml.cached = feed.cached;
  Object.freeze(rssxml);

  return rssxml;
}

module.exports = {
  fetchAllFeeds,
  fetchActiveFeeds,
  fetchPeersOpml,
  fetchRosterOpml,
  fetchRiver,
  fetchSiteRss
};
