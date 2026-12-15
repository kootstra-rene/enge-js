// The game and BIOS lists the emulator's Network section reads, as name,url CSV.
mdlr('enge:server:catalog', ({ include }) => {
  const fs = include('[node]fs/promises');
  const path = include('[node]path');

  const RAW_SECTOR_BYTES = 2352;

  const csvField = (value) => /[,"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

  const csvText = (entries) =>
    ['name,url', ...entries.map(({ name, url }) => `${csvField(name)},${csvField(url)}`)].join('\n') + '\n';

  // Relative, because the lists are read from wherever the server is mounted.
  const urlFor = (relativePath) => relativePath.split(path.sep).map(segment => encodeURIComponent(segment)).join('/');

  const byName = (left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });

  const walkFiles = async (root) => {
    const files = [];
    const visit = async (directory) => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await visit(fullPath);
        }
        else if (entry.isFile()) {
          files.push(fullPath);
        }
      }
    };
    await visit(root);
    return files;
  };

  const hasExtension = (file, extension) => path.extname(file).toLowerCase() === extension;

  // The images a CUE sheet names, which the sheet already lists.
  const imagesOfCue = async (cue) => {
    const text = await fs.readFile(cue, 'utf8');
    return [...text.matchAll(/^\s*FILE\s+"?(.+?)"?\s+\w+\s*$/gim)]
      .map(([, name]) => path.join(path.dirname(cue), name.replaceAll('\\', '/')).toLowerCase());
  };

  /**
   * @param {string} gamesRoot - The folder the games are in
   * @returns {Promise<string>} The games, as CSV
   */
  const buildGamesCatalog = async (gamesRoot) => {
    const files = await walkFiles(gamesRoot);
    const cues = files.filter(file => hasExtension(file, '.cue'));
    const named = new Set((await Promise.all(cues.map(imagesOfCue))).flat());

    const entries = cues.map((file) => {
      const relative = path.relative(gamesRoot, file);
      const parts = relative.split(path.sep);
      const name = parts.length > 1 ? parts[0] : path.basename(file, path.extname(file));
      return { name, url: urlFor(relative) };
    });
    for (const file of files) {
      if (hasExtension(file, '.iso') && !named.has(file.toLowerCase())) {
        // The emulator only reads raw images. An ISO of 2048-byte sectors lacks what PlayStation discs need.
        const { size } = await fs.stat(file);
        if (size > 0 && size % RAW_SECTOR_BYTES === 0) {
          entries.push({ name: path.basename(file, path.extname(file)), url: urlFor(path.relative(gamesRoot, file)) });
        }
        else {
          console.warn(`not listing ${file}: it is not an image of raw ${RAW_SECTOR_BYTES}-byte sectors`);
        }
      }
    }
    return csvText(entries.sort(byName));
  };

  /**
   * @param {string} gamesRoot - The folder the BIOS images are in
   * @returns {Promise<string>} The BIOS images, as CSV
   */
  const buildBiosCatalog = async (gamesRoot) => {
    const entries = [];
    const seen = new Set();
    for (const file of await walkFiles(gamesRoot)) {
      const filename = path.basename(file);
      const lower = filename.toLowerCase();
      const isBios = lower.startsWith('scph') || lower === 'bios.bin' || lower === 'openbios.bin';
      if (isBios && !seen.has(lower)) {
        seen.add(lower);
        entries.push({ name: filename, url: urlFor(path.relative(gamesRoot, file)) });
      }
    }
    return csvText(entries.sort(byName));
  };

  // An existing file is kept, so a hand-edited list survives a restart.
  const ensureCatalog = async (catalogPath, build) => {
    try {
      await fs.access(catalogPath);
      console.log(`using existing catalog: ${catalogPath}`);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      await fs.writeFile(catalogPath, await build(), 'utf8');
      console.log(`created catalog: ${catalogPath}`);
    }
  };

  /**
   * Writes games.csv and bios.csv in the folder, unless they are there.
   * @param {string} gamesRoot - The folder the games are in
   */
  const ensureCatalogs = async (gamesRoot) => {
    await ensureCatalog(path.join(gamesRoot, 'games.csv'), () => buildGamesCatalog(gamesRoot));
    await ensureCatalog(path.join(gamesRoot, 'bios.csv'), () => buildBiosCatalog(gamesRoot));
  };

  return { buildBiosCatalog, buildGamesCatalog, ensureCatalogs };
})
