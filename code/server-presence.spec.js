mdlr('[test]enge:server-presence', ({ include, test }) => {

  const { describe, it, expect } = test;
  const { hasServer } = include('enge:server-presence');

  /**
   * Asks a host that has these answers, by address; another is not found.
   * @param {Object<string, unknown>} answers
   * @param {string} [prefix]
   */
  const askedOf = async (answers, prefix) => {
    const asked = [];
    const found = await hasServer({ base: 'https://host/enge', prefix }, async (url) => {
      asked.push(url);
      return { ok: url in answers, json: async () => answers[url] };
    });
    return [found, asked];
  };

  describe('hasServer', () => {

    it('should take the word of what serves the app, and ask the server nothing', async () => {
      expect(await askedOf({ '/api/tools': [{ prefix: '/enge', available: true }] }, '/enge')).to.eql([true, ['/api/tools']]);
      expect(await askedOf({ '/api/tools': [] }, '/enge')).to.eql([false, ['/api/tools']]);
      expect(await askedOf({ '/api/tools': [{ prefix: '/enge', available: false }] }, '/enge')).to.eql([false, ['/api/tools']]);
    });

    it('should ask the server itself where that gives no list, as over plain HTTP', async () => {
      expect(await askedOf({ 'https://host/enge/games.csv': '' }, '/enge')).to.eql([true, ['/api/tools', 'https://host/enge/games.csv']]);
    });

    it('should ask only the server for a page that is no app', async () => {
      expect(await askedOf({})).to.eql([false, ['https://host/enge/games.csv']]);
    });

    it('should find none when nothing answers', async () => {
      expect(await hasServer({ base: '', prefix: '/enge' }, async () => { throw new Error('offline'); })).to.equal(false);
    });

  });

});
