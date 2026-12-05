'use strict';
// Build synthetic X12 interchanges for the tests. All data is fake.

const path = require('node:path');
const { validate } = require('../src/validator');

const ROOT = path.resolve(__dirname, '..');
const FUNC_IDS = { 940: 'OW', 945: 'SW', 846: 'IB', 947: 'AW', 856: 'SH', 944: 'RE' };

// Clean transaction bodies (the segments between ST and SE).
const BODIES = {
  940: [
    ['W05', 'N', 'DEMO-1001', 'PO-DEMO-1001'],
    ['N1', 'ST', 'Acme Distribution', '92', 'DEMO-ST-01'],
    ['N3', '100 Example Road'],
    ['N4', 'Sampletown', 'ZZ', '00000'],
    ['G62', '10', '20261201'],
    ['LX', '1'],
    ['W01', '10', 'EA', '', 'VN', 'DEMO-SKU-A'],
    ['LX', '2'],
    ['W01', '5', 'CS', '', 'VN', 'DEMO-SKU-B'],
    ['W76', '15'],
  ],
  945: [
    ['W06', 'F', 'DEMO-1001', '20261201', 'SHIP-DEMO-1001'],
    ['N1', 'ST', 'Acme Distribution', '92', 'DEMO-ST-01'],
    ['G62', '11', '20261201'],
    ['W27', 'M', 'DEMO'],
    ['LX', '1'],
    ['W12', 'CC', '10', '10', '0', 'EA', '', 'VN', 'DEMO-SKU-A'],
    ['N9', 'LT', 'LOT-DEMO-01'],
    ['LX', '2'],
    ['W12', 'CP', '5', '4', '1', 'CS', '', 'VN', 'DEMO-SKU-B'],
    ['W03', '14', '12.5', 'LB'],
  ],
  846: [
    ['BIA', '00', 'MM', 'INV-DEMO-1001', '20261130'],
    ['LIN', '1', 'VN', 'DEMO-SKU-A'],
    ['QTY', '33', '120', 'EA'],
    ['LIN', '2', 'VN', 'DEMO-SKU-B'],
    ['QTY', '33', '40', 'CS'],
    ['CTT', '2', '160'],
  ],
  947: [
    ['W15', '20261130', 'ADJ-DEMO-1001'],
    ['N1', 'WH', 'Demo Warehouse', '92', 'DEMO-WH-01'],
    ['W19', 'AA', '-3', 'EA', '', 'VN', 'DEMO-SKU-A'],
    ['N9', 'LT', 'LOT-DEMO-01'],
    ['W19', 'AU', '2', 'CS', '', 'VN', 'DEMO-SKU-B'],
  ],
  856: [
    ['BSN', '00', 'SHIP-DEMO-3001', '20261201', '1200'],
    ['HL', '1', '', 'S'],
    ['TD1', 'CTN', '3'],
    ['N1', 'ST', 'Acme Distribution', '92', 'DEMO-ST-01'],
    ['HL', '2', '1', 'O'],
    ['PRF', 'PO-DEMO-3001'],
    ['HL', '3', '2', 'I'],
    ['LIN', '', 'VN', 'DEMO-SKU-A'],
    ['SN1', '', '10', 'EA'],
    ['HL', '4', '2', 'I'],
    ['LIN', '', 'VN', 'DEMO-SKU-B'],
    ['SN1', '', '5', 'CS'],
    ['CTT', '4', '15'],
  ],
  944: [
    ['W17', 'F', '20261201', 'RCV-DEMO-4001', 'PO-DEMO-4001'],
    ['N1', 'WH', 'Demo Warehouse', '92', 'DEMO-WH-01'],
    ['W07', '24', 'EA', '', 'VN', 'DEMO-SKU-A'],
    ['N9', 'LT', 'LOT-DEMO-02'],
    ['W07', '6', 'CS', '', 'VN', 'DEMO-SKU-B'],
    ['W14', '30'],
  ],
};

const body = (setId) => BODIES[setId].map((s) => [...s]);

function isa(control, comp = '>') {
  return ['ISA', '00', ' '.repeat(10), '00', ' '.repeat(10), 'ZZ', 'DEMOSENDER'.padEnd(15),
    'ZZ', 'DEMORECEIVER'.padEnd(15), '261130', '1200', 'U', '00401',
    String(control).padStart(9, '0'), '0', 'T', comp];
}

// One ISA with one GS. sets = [[setId, body], ...]. Return a list of segments.
function interchange(control, sets, comp = '>') {
  const segs = [isa(control, comp)];
  segs.push(['GS', FUNC_IDS[sets[0][0]] || 'XX', 'DEMOSENDER', 'DEMORECEIVER',
    '20261130', '1200', String(control), 'X', '004010']);
  sets.forEach(([setId, segBody], n) => {
    const ctl = String(n + 1).padStart(4, '0');
    segs.push(['ST', setId, ctl], ...segBody, ['SE', String(segBody.length + 2), ctl]);
  });
  segs.push(['GE', String(sets.length), String(control)]);
  segs.push(['IEA', '1', String(control).padStart(9, '0')]);
  return segs;
}

const serialize = (segs, elem = '*', term = '~\n') => segs.map((s) => s.join(elem) + term).join('');

// Return the nth segment with this ID (a mutable list).
const find = (segs, id, nth = 0) => segs.filter((s) => s[0] === id)[nth];

// Build one interchange as text. editBody runs before SE is counted, editSegs after.
function build(setId, { editBody, editSegs, control = 1 } = {}) {
  const b = body(setId);
  if (editBody) editBody(b);
  const segs = interchange(control, [[setId, b]]);
  if (editSegs) editSegs(segs);
  return serialize(segs);
}

// Return an editor that sets element pos of the nth segment.
const setval = (id, pos, value, nth = 0) => (segs) => { find(segs, id, nth)[pos] = value; };

// Validate texts as files f0.edi, f1.edi, ...
const run = (...texts) => validate(texts.map((text, i) => ({ name: `f${i}.edi`, text })));
const runWith = (config, lists, ...texts) =>
  validate(texts.map((text, i) => ({ name: `f${i}.edi`, text })), config, lists);

const rulesOf = (findings) => [...new Set(findings.map((f) => f.rule))].sort();

module.exports = {
  ROOT, body, interchange, serialize, find, build, setval, run, runWith, rulesOf, isa,
};
