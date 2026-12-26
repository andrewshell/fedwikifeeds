const { escapeXml } = require('./util');

function outline(attributes) {
  const pairs = Object.entries(attributes).map(([name, value]) => ` ${name}="${escapeXml(String(value))}"`);
  return `\t\t<outline${pairs.join('')} />`;
}

function buildOpml({ head, outlines }) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '\t<head>',
    ...Object.entries(head).map(([name, value]) => `\t\t<${name}>${escapeXml(String(value))}</${name}>`),
    '\t</head>',
    '\t<body>',
    ...outlines.map(outline),
    '\t</body>',
    '</opml>',
    ''
  ].join('\n');
}

module.exports = { buildOpml };
