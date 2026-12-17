/**
 * The eNGE server as a program of its own: the emulator's pages, games and saves on one port
 * (SERVER.md). Built to server.js by what build.json lists.
 *
 *   node server.js [--http] [--port 8000] [--docs docs] [--games games] [--cloud cloud-data]
 */
mdlr('enge:server:cli', ({ include }) => {

  const fs = include('[node]fs/promises');
  const os = include('[node]os');
  const path = include('[node]path');
  const { createRouter } = include('enge:server');
  const { selfSigned } = include('enge:server:certificate');
  const { createListener } = include('enge:server:listener');
  const { parseOptions } = include('enge:server:options');
  include('[decl]enge:server');

  /** @returns {string[]} This machine's on the network, IPv4 */
  const addresses = () => Object.values(os.networkInterfaces()).flat().filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address);

  /** @param {string} file @returns {Promise<boolean>} */
  const exists = (file) => fs.access(file).then(() => true, () => false);

  /**
   * The certificate and its key, made the first time unless they are the user's own.
   * @param {CliOptions} options
   * @returns {Promise<{ key: string, cert: string }>}
   */
  const tlsOf = async ({ key, cert, own }) => {
    if (own && !(await exists(key) && await exists(cert))) {
      const { privateKey, certificate } = selfSigned(addresses());
      await fs.mkdir(path.dirname(key), { recursive: true });
      await fs.writeFile(key, privateKey, { mode: 0o600 });
      await fs.writeFile(cert, certificate);
      console.log(`made a self-signed certificate: ${cert}`);
    }
    return { key: await fs.readFile(key, 'utf8'), cert: await fs.readFile(cert, 'utf8') };
  };

  const start = async () => {
    const options = parseOptions(process.argv.slice(2));
    if (!await exists(options.games)) {
      throw new Error(`There is no folder with games at ${path.resolve(options.games)}: name yours with --games <folder>`);
    }
    const router = await createRouter(options);
    const server = createListener(router, options.http ? null : await tlsOf(options), console.log);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port, '0.0.0.0', () => resolve(undefined));
    });
    console.log(`eNGE is at ${options.http ? 'http' : 'https'}://${addresses()[0] ?? '127.0.0.1'}:${options.port}`);
    console.log(`docs=${path.resolve(options.docs)} games=${path.resolve(options.games)} cloud=${path.resolve(options.cloud)}`);
  };

  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
})
