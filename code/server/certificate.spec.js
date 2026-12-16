mdlr('[test]enge:server:certificate', ({ include, test }) => {
  const { describe, it, expect } = test;
  const { X509Certificate, createPrivateKey } = include('[node]crypto');
  const { selfSigned } = include('enge:server:certificate');

  describe('a self-signed certificate', () => {
    it('should be of its own key, for this machine under each of its addresses', async () => {
      const { privateKey, certificate } = selfSigned(['192.168.0.27', '10.0.0.200', '127.0.0.1']);
      const read = new X509Certificate(certificate);
      expect(read.checkPrivateKey(createPrivateKey(privateKey))).to.equal(true);
      expect(read.verify(read.publicKey)).to.equal(true);
      expect(read.subjectAltName).to.equal('DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.0.27, IP Address:10.0.0.200');
      expect(read.ca).to.equal(false);
    });

    it('should hold from now, for a year', async () => {
      const { validFrom, validTo } = new X509Certificate(selfSigned().certificate);
      expect(Math.abs(Date.parse(validFrom) - Date.now()) < 60_000).to.equal(true);
      expect(Math.round((Date.parse(validTo) - Date.parse(validFrom)) / 86_400_000) >= 365).to.equal(true);
    });

    it('should refuse an address that is none', async () => {
      expect(() => selfSigned(['fe80::1'])).to.throw('not an IPv4 address: fe80::1');
    });
  });
})
