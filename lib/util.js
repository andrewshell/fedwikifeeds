function escapeXml(unsafe) {
  return unsafe.replace(/[<>&'"]/g, function (c) {
    switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
    }
  });
}

// A dotted name or IPv4 address, with an optional port.
function isHostname(value) {
  return 'string' === typeof value && /^[a-z0-9_-]+(\.[a-z0-9_-]+)+(:\d{1,5})?$/i.test(value);
}

module.exports = {
  escapeXml,
  isHostname,
};
