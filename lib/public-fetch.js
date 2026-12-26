const dns = require('node:dns');
const net = require('node:net');
const { Agent, buildConnector, fetch } = require('undici');

// Only 2000::/3 is global unicast in IPv6, so everything outside it is refused too.
const globalIPv6 = new net.BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');

const reserved = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3]
]) {
  reserved.addSubnet(address, prefix, 'ipv4');
}
// Teredo and 6to4 addresses can carry a private IPv4 address.
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) {
  reserved.addSubnet(address, prefix, 'ipv6');
}

function isPublicAddress(address) {
  switch (net.isIP(address)) {
    case 4:
      return !reserved.check(address, 'ipv4');
    case 6:
      return globalIPv6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
    default:
      return false;
  }
}

function refused(hostname) {
  return Object.assign(new Error(`${hostname} is not a public address`), { code: 'ENOTPUBLIC' });
}

// The check runs on each new connection, so it also covers redirects, and it sees
// the same address the socket uses, so a changing DNS answer can't get past it.
function createPublicFetch({ isAllowed = isPublicAddress, lookup = dns.lookup } = {}) {
  const connect = buildConnector({
    lookup(hostname, options, callback) {
      lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) {
          return callback(err);
        }
        const allowed = addresses.filter(({ address }) => isAllowed(address));
        if (0 === allowed.length) {
          return callback(refused(hostname));
        }
        if (options.all) {
          return callback(null, allowed);
        }
        callback(null, allowed[0].address, allowed[0].family);
      });
    }
  });

  const dispatcher = new Agent({
    connect(options, callback) {
      // Sockets skip the lookup when the host is already an IP address.
      const host = options.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(host) && !isAllowed(host)) {
        return callback(refused(host));
      }
      return connect(options, callback);
    }
  });

  return (url, options) => fetch(url, { ...options, dispatcher });
}

module.exports = { createPublicFetch, isPublicAddress, publicFetch: createPublicFetch() };
