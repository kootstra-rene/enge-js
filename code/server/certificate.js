/**
 * A self-signed certificate, for serving HTTPS on a local network without OpenSSL: X.509 written
 * out as DER, as Node's crypto makes keys and signs but has no certificates of its own. A browser
 * needs HTTPS before it gives a page its AudioWorklet, and asks once whether to trust this one.
 */
mdlr('enge:server:certificate', ({ include }) => {

  const crypto = include('[node]crypto');

  /** DER tags, by what they mark */
  const TAG = { boolean: 0x01, integer: 0x02, bits: 0x03, octets: 0x04, none: 0x05, oid: 0x06, utf8: 0x0c, time: 0x17, sequence: 0x30, set: 0x31 };
  const SHA256_WITH_RSA = '1.2.840.113549.1.1.11';
  const COMMON_NAME = '2.5.4.3';
  const BASIC_CONSTRAINTS = '2.5.29.19', KEY_USAGE = '2.5.29.15', EXTENDED_KEY_USAGE = '2.5.29.37', ALTERNATIVE_NAMES = '2.5.29.17';
  const SERVER_AUTHENTICATION = '1.3.6.1.5.5.7.3.1';

  /**
   * A number's bytes, the highest first.
   * @param {number} value
   * @returns {number[]}
   */
  const bytesOf = (value) => {
    const bytes = [];
    for (let left = value; left; left = Math.floor(left / 256)) { bytes.unshift(left % 256); }
    return bytes;
  };

  /**
   * One DER value: its tag, its length and its content.
   * @param {number} tag
   * @param {Uint8Array} content
   * @returns {Buffer}
   */
  const der = (tag, content) => {
    const { length } = content;
    const size = bytesOf(length);
    return Buffer.concat([Buffer.from(length < 128 ? [tag, length] : [tag, 0x80 | size.length, ...size]), content]);
  };

  /** @param {Buffer[]} values @returns {Buffer} */
  const sequence = (...values) => der(TAG.sequence, Buffer.concat(values));

  /**
   * A whole number above zero. One whose first bit is set gets a zero before it: it would be read
   * as negative.
   * @param {Buffer} bytes
   * @returns {Buffer}
   */
  const integer = (bytes) => {
    const first = bytes.findIndex(byte => byte !== 0);
    const short = bytes.subarray(first < 0 ? bytes.length - 1 : first);
    return der(TAG.integer, short[0] & 0x80 ? Buffer.concat([Buffer.from([0]), short]) : short);
  };

  /**
   * An object identifier: its first two numbers in one byte, the others in groups of 7 bits.
   * @param {string} id
   * @returns {Buffer}
   */
  const oid = (id) => {
    const [first, second, ...rest] = id.split('.').map(Number);
    const bytes = [40 * first + second];
    for (const arc of rest) {
      const groups = [arc % 128];
      for (let left = Math.floor(arc / 128); left; left = Math.floor(left / 128)) { groups.unshift(0x80 | (left % 128)); }
      bytes.push(...groups);
    }
    return der(TAG.oid, Buffer.from(bytes));
  };

  /** @param {Uint8Array} bytes - With every bit of them used @returns {Buffer} */
  const bits = (bytes) => der(TAG.bits, Buffer.concat([Buffer.from([0]), bytes]));

  /** @param {Date} date @returns {Buffer} As `yymmddhhmmssZ` */
  const utcTime = (date) => der(TAG.time, Buffer.from(`${date.toISOString().slice(2, 19).replace(/\D/g, '')}Z`));

  /**
   * @param {string} id
   * @param {Buffer} value
   * @param {boolean} [critical] - Whether who doesn't know it has to refuse the certificate
   * @returns {Buffer}
   */
  const extension = (id, value, critical = false) =>
    sequence(oid(id), ...(critical ? [der(TAG.boolean, Buffer.from([0xff]))] : []), der(TAG.octets, value));

  /** @param {string} address - IPv4 @returns {Buffer} */
  const addressBytes = (address) => {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
      throw new Error(`not an IPv4 address: ${address}`);
    }
    return Buffer.from(parts);
  };

  /** @param {Buffer} bytes @returns {string} As text, the way a server is given it */
  const pem = (bytes) => `-----BEGIN CERTIFICATE-----\n${bytes.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;

  /**
   * What the certificate says it is for: a server with these names, and not a signer of others.
   * @param {string[]} addresses
   * @returns {Buffer}
   */
  const extensionsFor = (addresses) => {
    const names = [der(0x82, Buffer.from('localhost')), ...[...new Set(['127.0.0.1', ...addresses])].map(address => der(0x87, addressBytes(address)))];
    return sequence(
      extension(BASIC_CONSTRAINTS, sequence(), true),
      // Signing and encrypting keys: the first and third bit, of which 5 are left over
      extension(KEY_USAGE, der(TAG.bits, Buffer.from([5, 0xa0])), true),
      extension(EXTENDED_KEY_USAGE, sequence(oid(SERVER_AUTHENTICATION))),
      extension(ALTERNATIVE_NAMES, sequence(...names)),
    );
  };

  /**
   * A key with a certificate of it for a year, for this machine under its addresses.
   * @param {string[]} [addresses] - IPv4, besides its own 127.0.0.1
   * @returns {{ privateKey: string, certificate: string }} Both as PEM
   */
  const selfSigned = (addresses = []) => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const from = new Date();
    const until = new Date(from);
    until.setUTCFullYear(until.getUTCFullYear() + 1);
    const algorithm = sequence(oid(SHA256_WITH_RSA), der(TAG.none, Buffer.alloc(0)));
    const name = sequence(der(TAG.set, sequence(oid(COMMON_NAME), der(TAG.utf8, Buffer.from('localhost')))));
    const signed = sequence(
      der(0xa0, integer(Buffer.from([2]))), // the third version, which has extensions
      integer(crypto.randomBytes(16)),
      algorithm, name, sequence(utcTime(from), utcTime(until)), name,
      publicKey,
      der(0xa3, extensionsFor(addresses)),
    );
    const signature = crypto.sign('sha256', signed, privateKey);
    return { privateKey, certificate: pem(sequence(signed, algorithm, bits(signature))) };
  };

  return { selfSigned };
})
