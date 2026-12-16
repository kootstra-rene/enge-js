mdlr('[test]enge:catalog-csv', ({ include, test }) => {

  const { describe, it, expect } = test;
  const { parseCatalog } = include('enge:catalog-csv');

  describe('parseCatalog', () => {

    it('should give the name and url of each line, whatever the order of the columns', async () => {
      expect(parseCatalog('url,size,Name\n/a.cue,1,A\r\n/b.cue,2, B \n')).to.eql([
        { name: 'A', url: '/a.cue' }, { name: 'B', url: '/b.cue' },
      ]);
    });

    it('should read quoted fields with commas, quotes and line ends', async () => {
      expect(parseCatalog('name,url\n"One, ""two""\nthree",/a.cue')).to.eql([{ name: 'One, "two"\nthree', url: '/a.cue' }]);
    });

    it('should leave out empty lines and lines without a name or url', async () => {
      expect(parseCatalog('name,url\n\n , \nA,\n,/b.cue\nC,/c.cue\nD')).to.eql([{ name: 'C', url: '/c.cue' }]);
    });

    it('should give nothing for an empty file, and refuse one without the columns', async () => {
      expect(parseCatalog('')).to.eql([]);
      expect(() => parseCatalog('title,link\nA,/a.cue')).to.throw('games.csv must have name and url columns');
    });

  });

});
