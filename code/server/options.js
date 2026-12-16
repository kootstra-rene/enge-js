// What the server is told on its command line: --port 8000, --port=8000 and --http.
mdlr('enge:server:options', ({ include }) => {

  include('[decl]enge:server');

  /** @type {CliOptions} */
  const DEFAULTS = {
    port: 8000,
    docs: 'docs',
    games: 'games',
    cloud: 'cloud-data',
    http: false,
    key: '.enge-certs/server-key.pem',
    cert: '.enge-certs/server-cert.pem',
    own: true,
  };

  /** What each flag with a value sets */
  const VALUES = { '--port': 'port', '--docs': 'docs', '--games': 'games', '--cloud': 'cloud', '--tls-key': 'key', '--tls-cert': 'cert' };

  /**
   * @param {string[]} args
   * @returns {Map<string, string>} Each flag with its value, '' for one that has none
   */
  const flagsIn = (args) => {
    const flags = new Map();
    for (let index = 0; index < args.length; index++) {
      const [, flag, inline] = /^(--[^=]+)(?:=(.*))?$/.exec(args[index]) ?? [];
      if (!flag || !(flag in VALUES || flag === '--http' || flag === '--https')) {
        throw new Error(`Unknown option: ${args[index]}`);
      }
      flags.set(flag, flag in VALUES ? inline ?? args[++index] ?? '' : '');
    }
    return flags;
  };

  /**
   * @param {string[]} args - What is after the script
   * @returns {CliOptions}
   */
  const parseOptions = (args) => {
    const flags = flagsIn(args);
    const given = Object.fromEntries([...flags].filter(([flag]) => flag in VALUES).map(([flag, value]) => [VALUES[flag], value]));
    const empty = Object.keys(VALUES).find(flag => flags.get(flag) === '');
    if (empty) { throw new Error(`${empty} needs a value`); }
    if (flags.has('--tls-key') !== flags.has('--tls-cert')) { throw new Error('HTTPS requires both --tls-key and --tls-cert'); }
    const port = Number(given.port ?? DEFAULTS.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) { throw new Error(`Invalid port: ${given.port}`); }
    return { ...DEFAULTS, ...given, port, http: flags.has('--http'), own: !flags.has('--tls-key') };
  };

  return { parseOptions };
})
