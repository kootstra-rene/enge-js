/**
 * Puts the machine together in the `enge:psx:state` it is given: every part but the page's. The emulator
 * (`enge:psx`) and the specs (`enge:psx:test-machine`) both build theirs with it.
 *
 * The order is part of the machine: a part takes the ones before it when it is included, and the ids of
 * the clock's events, which a save state holds, are given in it.
 */
mdlr('enge:psx:machine', ({ include }) => {

  const { machine } = include('enge:psx:state');
  const shared = { 'enge:psx:state': { machine } };

  Object.assign(machine, include('enge:psx:core', shared));
  Object.assign(machine, include('enge:psx:serial', shared));
  Object.assign(machine, include('enge:psx:cpu', shared));
  Object.assign(machine, include('enge:psx:cdr', shared));
  Object.assign(machine, include('enge:psx:mdec', shared));
  Object.assign(machine, include('enge:psx:gpu', shared));
  Object.assign(machine, include('enge:psx:gte', shared));
  Object.assign(machine, include('enge:psx:pgxp', shared));
  Object.assign(machine, include('enge:psx:mmu', shared));
  Object.assign(machine, include('enge:psx:rec', shared));
  Object.assign(machine, include('enge:psx:spu', shared));
  Object.assign(machine, include('enge:psx:stall', shared));
});
