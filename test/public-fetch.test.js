const assert = require('node:assert');
const http = require('node:http');
const { after, before, beforeEach, describe, it } = require('node:test');
const { createPublicFetch, isPublicAddress, publicFetch } = require('../lib/public-fetch');

describe('public-fetch', () => {
  describe('isPublicAddress', () => {
    for (const address of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2a01:4f8:10a:28c1::2']) {
      it(`accepts ${address}`, () => assert.strictEqual(isPublicAddress(address), true));
    }

    for (const address of [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.17.0.2', '192.168.1.1',
      '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1',
      'fe80::1', 'fd00::1', 'ff02::1', '2002:7f00:1::', 'example.com'
    ]) {
      it(`refuses ${address}`, () => assert.strictEqual(isPublicAddress(address), false));
    }
  });

  describe('fetch', () => {
    let server, port, requests;

    before(async () => {
      server = http.createServer((req, res) => {
        requests.push(req.url);
        const target = new URL(req.url, 'http://localhost').searchParams.get('to');
        res.writeHead(target ? 302 : 200, target ? { Location: target } : {});
        res.end('body');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      port = server.address().port;
    });

    after(() => {
      server.closeAllConnections();
      server.close();
    });

    beforeEach(() => {
      requests = [];
    });

    const refused = (err) => 'ENOTPUBLIC' === err.cause?.code;

    // Resolves every name to one address, as a hostile DNS server could.
    const resolvesTo = (...addresses) => (hostname, options, callback) =>
      callback(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

    for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]']) {
      it(`refuses http://${host}`, async () => {
        await assert.rejects(publicFetch(`http://${host}:${port}/`), refused);
        assert.deepStrictEqual(requests, []);
      });
    }

    it('refuses a name that resolves to a private address', async () => {
      const fetch = createPublicFetch({ lookup: resolvesTo('127.0.0.1', '10.0.0.1') });
      await assert.rejects(fetch(`http://wiki.example:${port}/`), refused);
      assert.deepStrictEqual(requests, []);
    });

    // Stands in for a public server, since tests can only listen on loopback.
    const treatAsPublic = { isAllowed: (address) => '127.0.0.1' === address };

    it('fetches from an allowed address, skipping the refused ones', async () => {
      const fetch = createPublicFetch({ ...treatAsPublic, lookup: resolvesTo('10.0.0.1', '127.0.0.1') });
      const response = await fetch(`http://wiki.example:${port}/page.json`);
      assert.strictEqual(await response.text(), 'body');
      assert.deepStrictEqual(requests, ['/page.json']);
    });

    for (const target of ['http://10.0.0.1/', 'http://internal.example/']) {
      it(`refuses a redirect to ${target}`, async () => {
        const lookup = (hostname, ...rest) => resolvesTo('internal.example' === hostname ? '10.0.0.1' : '127.0.0.1')(hostname, ...rest);
        const fetch = createPublicFetch({ ...treatAsPublic, lookup });
        await assert.rejects(fetch(`http://wiki.example:${port}/?to=${encodeURIComponent(target)}`), refused);
        assert.strictEqual(requests.length, 1);
      });
    }
  });
});
