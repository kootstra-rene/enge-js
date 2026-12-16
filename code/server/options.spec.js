mdlr('[test]enge:server:options', ({ include, test }) => {
  const { describe, it, expect } = test;
  const { parseOptions } = include('enge:server:options');

  describe('the command line', () => {
    it('should serve HTTPS on port 8000 from the folders of the repository', async () => {
      const { port, docs, games, cloud, http, own } = parseOptions([]);
      expect({ port, docs, games, cloud, http, own }).to.eql({ port: 8000, docs: 'docs', games: 'games', cloud: 'cloud-data', http: false, own: true });
    });

    it('should take a value after a space or an =', async () => {
      const { port, docs, http } = parseOptions(['--port', '8123', '--docs=a=b', '--http']);
      expect([port, docs, http]).to.eql([8123, 'a=b', true]);
    });

    it('should take a certificate with its key', async () => {
      const { key, cert, own } = parseOptions(['--tls-key', 'a.pem', '--tls-cert', 'b.pem']);
      expect([key, cert, own]).to.eql(['a.pem', 'b.pem', false]);
      expect(() => parseOptions(['--tls-key', 'a.pem'])).to.throw('HTTPS requires both --tls-key and --tls-cert');
    });

    it('should say what it can not use', async () => {
      expect(() => parseOptions(['--port', '70000'])).to.throw('Invalid port: 70000');
      expect(() => parseOptions(['--games'])).to.throw('--games needs a value');
      expect(() => parseOptions(['--prot', '1'])).to.throw('Unknown option: --prot');
    });
  });
})
