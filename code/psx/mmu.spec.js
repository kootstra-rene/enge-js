mdlr('[test]enge:psx:mmu', ({ include, test }) => {

  const { describe, it, expect, beforeEach } = test;
  const { createMachine } = include('enge:psx:test-machine');

  // The SPU sits on a 16-bit bus: a byte read gives the byte of the
  // halfword at that address, the high byte for an odd address (psx-spx,
  // "SPU Memory Access"). A register no case handles reads as 0, as the
  // DMA's unused registers do (enge:psx:dma).

  const MAIN_VOLUME_LEFT = 0x1f801d80;
  const UNUSED = 0x1f801400;

  let m;

  beforeEach(async () => {
    m = createMachine();
  });

  describe('a byte read of an spu register', { tags: ['@story(enge-s-hardware-reads-give-a-number-for-every-address)'] }, () => {

    it('gives the low byte of the halfword at an even address', async () => {
      m.write16(MAIN_VOLUME_LEFT, 0x1234);
      expect(m.read8(MAIN_VOLUME_LEFT)).to.eql(0x34);
    });

    it('gives the high byte of the halfword at an odd address', async () => {
      m.write16(MAIN_VOLUME_LEFT, 0x1234);
      expect(m.read8(MAIN_VOLUME_LEFT + 1)).to.eql(0x12);
    });

    it('sign-extends the high byte, as lb does', async () => {
      m.write16(MAIN_VOLUME_LEFT, 0x8001);
      expect(m.read8(MAIN_VOLUME_LEFT + 1)).to.eql(-128);
    });
  });

  describe('a read of a register no case handles', { tags: ['@story(enge-s-hardware-reads-give-a-number-for-every-address)'] }, () => {

    it('gives 0 for a byte', async () => {
      expect(m.read8(UNUSED)).to.eql(0);
    });

    it('gives 0 for a halfword', async () => {
      expect(m.read16(UNUSED)).to.eql(0);
    });
  });
});
