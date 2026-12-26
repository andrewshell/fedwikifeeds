const stream = document.getElementById('stream');

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function formatTime(value) {
  const date = new Date(value);
  const time = date.toLocaleTimeString('en-US');
  const day = String(date.getDate()).padStart(2, '0');
  return `${time}; ${day} ${date.toLocaleString('en-US', { month: 'short' })}`;
}

function formatAge(value) {
  const seconds = (new Date(value) - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  const [unit, size] = units.find(([, size]) => Math.abs(seconds) >= size) ?? ['second', 1];
  return new Intl.RelativeTimeFormat('en').format(Math.round(seconds / size), unit);
}

function time(value, text, className = '') {
  return el('time', { dateTime: new Date(value).toISOString(), className }, text);
}

function renderItem(item) {
  const title = el('h3', { className: 'item-title' }, el('a', { href: item.link }, item.title || item.body));
  const node = el('li', { className: 'item' }, title);
  if (item.title && item.body) {
    // The server sanitizes body; the Content-Security-Policy is the second line of defense.
    node.append(el('div', { className: 'description', innerHTML: item.body }));
  }
  node.append(time(item.pubDate, formatAge(item.pubDate), 'item-time'));
  return node;
}

function renderFeed(feed) {
  const items = el('ul', { className: 'items' }, ...feed.item.map(renderItem));
  const toggle = el('button', { type: 'button', className: 'feed-toggle' });
  toggle.setAttribute('aria-expanded', 'true');
  toggle.setAttribute('aria-label', `Show items from ${feed.feedTitle}`);
  toggle.addEventListener('click', () => {
    items.hidden = !items.hidden;
    toggle.setAttribute('aria-expanded', String(!items.hidden));
  });

  const icon = el('img', {
    className: 'icon',
    alt: '',
    src: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(new URL(feed.websiteUrl).host)}`,
  });
  const heading = el('h2', { className: 'feed-title' },
    toggle,
    el('a', { href: feed.websiteUrl }, icon, feed.feedTitle),
    ' (', el('a', { href: feed.feedUrl, title: `Subscribe to ${feed.feedTitle}` }, 'Feed'), ')'
  );
  return el('section', { className: 'feed' },
    el('div', { className: 'feed-heading' }, heading, time(feed.whenLastUpdate, formatTime(feed.whenLastUpdate), 'feed-time')),
    items
  );
}

function setCompact(button, compact) {
  stream.classList.toggle('compact', compact);
  button.textContent = compact ? '☰ Switch to full view' : '☰ Switch to compact view';
}

function renderToolbar(updated) {
  const button = el('button', { type: 'button', className: 'view-toggle' });
  setCompact(button, /(?:^|; )display=compact(?:;|$)/.test(document.cookie));
  button.addEventListener('click', () => {
    const compact = !stream.classList.contains('compact');
    setCompact(button, compact);
    document.cookie = `display=${compact ? 'compact' : 'full'}; path=/; max-age=2592000; samesite=lax`;
  });
  return el('div', { className: 'toolbar' }, button, el('span', {}, 'Updated ', time(updated, formatTime(updated))));
}

async function loadRiver() {
  try {
    const response = await fetch(stream.dataset.feed, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const river = await response.json();
    stream.replaceChildren(renderToolbar(river.metadata.whenGMT), ...river.updatedFeeds.updatedFeed.map(renderFeed));
  } catch (err) {
    console.error(err);
    const reason = err.name === 'TimeoutError' ? 'the server took too long to respond' : 'the server returned an error';
    stream.replaceChildren(el('p', { className: 'notice' }, `Can't display the river because ${reason}. Please try again later.`));
  }
}

loadRiver();
