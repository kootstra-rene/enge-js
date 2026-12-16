/** The lists of games and BIOSes a server has for the menu: CSV files with a name and a url column. */
mdlr('enge:catalog-csv', () => {

  /** @typedef {{ name: string, url: string }} CatalogEntry - one line of a list */

  /**
   * A field from where it starts: quoted, or up to the next comma or the end of the line.
   * @param {string} text
   * @param {number} start
   * @returns {{ value: string, end: number }} its text, and where it ends
   */
  const readField = (text, start) => {
    let value = '';
    let quoted = false;
    let at = start;
    for (; at < text.length; ++at) {
      const character = text[at];
      if (character === '"') {
        const escaped = quoted && text[at + 1] === '"';
        if (escaped) { value += '"'; ++at; }
        else { quoted = !quoted; }
        continue;
      }
      if (!quoted && /[,\r\n]/.test(character)) { break; }
      value += character;
    }
    return { value, end: at };
  };

  /**
   * @param {string} text - a CSV file
   * @returns {string[][]} its rows, without the empty ones
   */
  const parseRows = (text) => {
    const rows = [];
    let row = [];
    for (let at = 0; at < text.length; ++at) {
      const { value, end } = readField(text, at);
      row.push(value);
      at = end;
      if (text[at] === ',') { continue; }
      if (text[at] === '\r' && text[at + 1] === '\n') { ++at; }
      rows.push(row);
      row = [];
    }
    if (row.length) { rows.push(row); } // the file ends at a comma
    return rows.filter(fields => fields.some(field => field.trim()));
  };

  /**
   * @param {string} text - a list, with a line of column names
   * @returns {CatalogEntry[]} the lines that have a name and a url
   */
  const parseCatalog = (text) => {
    const [names, ...rows] = parseRows(text);
    if (!names) { return []; }
    const headers = names.map(name => name.trim().toLowerCase());
    const nameIndex = headers.indexOf('name');
    const urlIndex = headers.indexOf('url');
    if (nameIndex < 0 || urlIndex < 0) { throw new Error('games.csv must have name and url columns'); }
    return rows.map(fields => ({
      name: (fields[nameIndex] || '').trim(),
      url: (fields[urlIndex] || '').trim(),
    })).filter(({ name, url }) => name && url);
  };

  return { parseCatalog };
});
