/** A number as the hexadecimal digits a log or a report shows. */
mdlr('enge:hex', () => {

  /**
   * @param {number} value - number to show, as unsigned 32 bit
   * @param {number} [len] - how many digits to keep, 8 when left out
   * @returns {string}
   */
  function hex(value, len) {
    return ("00000000" + (value >>> 0).toString(16)).substr(-(len || 8));
  }

  return { hex };
});
