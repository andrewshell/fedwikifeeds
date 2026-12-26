const log = require('./log');
const { escapeXml } = require('./util');
const logPrefix = 'rss           ';

function element(name, value) {
  return `<${name}>${escapeXml(String(value ?? ''))}</${name}>`;
}

function rssItem(item) {
  return [
    '\t\t<item>',
    `\t\t\t${element('title', item.title)}`,
    `\t\t\t${element('description', item.text)}`,
    `\t\t\t${element('pubDate', new Date(item.pubDate).toUTCString())}`,
    `\t\t\t${element('link', item.link)}`,
    `\t\t\t<guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
    '\t\t</item>'
  ].join('\n');
}

// Takes feed.json data as built by fedwikiHelper.fetchSiteFeed.
function buildRss(feed) {
  const items = Object.values(feed.items).sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
  const { domain, port, path, registerProcedure, protocol } = feed.rssCloud;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '\t<channel>',
    `\t\t${element('title', feed.title)}`,
    `\t\t${element('link', feed.link)}`,
    `\t\t${element('description', feed.description)}`,
    `\t\t${element('pubDate', new Date(items[0]?.pubDate ?? 0).toUTCString())}`,
    `\t\t${element('generator', feed.generator)}`,
    `\t\t${element('lastBuildDate', new Date().toUTCString())}`,
    `\t\t<cloud domain="${domain}" port="${port}" path="${path}" registerProcedure="${registerProcedure}" protocol="${protocol}" />`,
    '\t\t<image>',
    ...['url', 'title', 'link', 'width', 'height'].map((name) => `\t\t\t${element(name, feed.image[name])}`),
    '\t\t</image>',
    ...items.slice(0, feed.maxFeedItems).map(rssItem),
    '\t</channel>',
    '</rss>',
    ''
  ].join('\n');
}

async function cloudPing(pingUrl, feedUrl) {
  try {
    const response = await fetch(pingUrl, {
      method: 'POST',
      body: new URLSearchParams({ url: feedUrl }),
      signal: AbortSignal.timeout(10000)
    });
    await response.body?.cancel();
  } catch (err) {
    log.error(logPrefix, 'ping failed for %s: %s', feedUrl, err.cause?.code ?? err.name);
  }
}

module.exports = { buildRss, cloudPing };
