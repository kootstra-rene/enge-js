mdlr('[test]enge:server:listener', ({ include, test }) => {
  const { describe, it, before, after, expect } = test;
  const fsp = include('[node]fs/promises');
  const http = include('[node]http');
  const https = include('[node]https');
  const os = include('[node]os');
  const path = include('[node]path');
  const { createRouter } = include('enge:server');
  const { selfSigned } = include('enge:server:certificate');
  const { routed, createListener } = include('enge:server:listener');

  describe('the path of a request', () => {
    it('should be the same at the root and at /enge', async () => {
      expect(['/a.bin', '/enge/a.bin', '/enge', '/enge/', '/', '/?x=1', '/enge?x=1', '/engex/a'].map(routed))
        .to.eql(['/a.bin', '/a.bin', '/index.html', '/index.html', '/index.html', '/index.html?x=1', '/index.html?x=1', '/engex/a']);
    });
  });

  describe('a port', () => {
    let root;
    let servers;
    const lines = [];

    /**
     * Asks the plain port, or the one with TLS.
     * @returns {Promise<{ status: number, headers: Object<string, string | string[] | undefined>, body: string }>}
     */
    const ask = (url, { method = 'GET', headers = {}, body, secure = false } = {}) => new Promise((resolve, reject) => {
      const { port } = servers[secure ? 1 : 0].address();
      const request = (secure ? https : http).request({ host: '127.0.0.1', port, path: url, method, headers, rejectUnauthorized: false, agent: false }, (response) => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
      });
      request.on('error', reject);
      request.end(body);
    });

    before(async () => {
      root = await fsp.mkdtemp(path.join(os.tmpdir(), 'enge-listener-'));
      const docs = path.join(root, 'docs');
      const games = path.join(root, 'games');
      await fsp.mkdir(docs);
      await fsp.mkdir(games);
      await fsp.writeFile(path.join(docs, 'index.html'), '<p>eNGE</p>');
      await fsp.writeFile(path.join(games, 'disc.bin'), '0123456789');
      const router = await createRouter({ docs, games, cloud: path.join(root, 'cloud') });
      const { privateKey, certificate } = selfSigned();
      servers = [null, { key: privateKey, cert: certificate }].map(tls => createListener(router, tls, line => lines.push(line)));
      await Promise.all(servers.map(server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))));
    });

    after(async () => {
      await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
      await fsp.rm(root, { recursive: true, force: true });
    });

    it('should serve the same over HTTP and HTTPS', async () => {
      for (const secure of [false, true]) {
        const { status, headers, body } = await ask('/', { secure });
        expect([secure, status, headers['content-type'], body]).to.eql([secure, 200, 'text/html; charset=utf-8', '<p>eNGE</p>']);
      }
    });

    it('should serve a part of an image, to the pages and to the app', async () => {
      for (const url of ['/disc.bin', '/enge/disc.bin']) {
        const { status, headers, body } = await ask(url, { headers: { range: 'bytes=2-5' } });
        expect([status, headers['content-range'], body]).to.eql([206, 'bytes 2-5/10', '2345']);
      }
    });

    it('should tell that the games are there, as the app asks it', async () => {
      const { status, body } = await ask('/enge/games.csv', { method: 'HEAD' });
      expect([status, body]).to.eql([200, '']);
    });

    it('should keep a save', async () => {
      const body = '{"version":1}';
      expect((await ask('/enge/api/state', { method: 'PUT', headers: { 'content-length': body.length }, body })).status).to.eql(204);
      expect((await ask('/api/state')).body).to.equal(body);
    });

    it('should refuse a malformed address and go on', async () => {
      expect((await ask('/%zz')).status).to.eql(400);
      expect((await ask('/')).status).to.eql(200);
    });

    it('should log a request', async () => {
      lines.length = 0;
      await ask('/disc.bin', { headers: { range: 'bytes=0-1' } });
      expect(lines).to.eql(['127.0.0.1 GET /disc.bin Range=bytes=0-1']);
    });
  });
})
