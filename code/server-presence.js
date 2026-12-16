/**
 * Whether the page has a server with games, BIOS images and cloud saves. The app has none when its
 * code runs in an editor without a monitor, nor has a page from docs/ on a host of files; there
 * the network menu says so, and games are opened from the player's own files.
 */
mdlr('enge:server-presence', () => {

  /**
   * As far as it is asked with here.
   * @typedef {(url: string, options: { method?: string, cache: 'no-store' }) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} Ask
   */

  /**
   * Whether what serves the app has the server on a path, as it lists it.
   * @param {string} prefix - Such as `/enge`
   * @param {Ask} ask
   * @returns {Promise<boolean|null>} Null when it gives no list, as over plain HTTP, where only the app and its server are reached
   */
  const isListed = async (prefix, ask) => {
    try {
      const response = await ask('/api/tools', { cache: 'no-store' });
      const tools = response.ok ? await response.json() : null;
      return Array.isArray(tools) ? tools.some(tool => tool.prefix === prefix && tool.available !== false) : null;
    }
    catch {
      return null;
    }
  };

  /**
   * @param {object} where
   * @param {string} where.base - Where the server is, without a / at its end
   * @param {string} [where.prefix] - Its path, when the page is an app: what serves that lists its servers
   * @param {Ask} ask - `fetch`
   * @returns {Promise<boolean>}
   */
  const hasServer = async ({ base, prefix }, ask) => {
    const listed = prefix ? await isListed(prefix, ask) : null;
    if (listed !== null) { return listed; }
    try {
      return (await ask(`${base}/games.csv`, { method: 'HEAD', cache: 'no-store' })).ok;
    }
    catch {
      return false;
    }
  };

  return { hasServer };
});
