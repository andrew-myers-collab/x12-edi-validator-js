'use strict';
// One or more tests per rule ID: the rule fires on one changed element and stays quiet on a clean file.

const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES } = require('../src/rules');
const { parseConfig } = require('../src/config');
const { parseCodes } = require('../src/codes');
const { body, find, interchange, serialize, build, setval, run, runWith, rulesOf } = require('./helpers');

const SETS = ['940', '945', '846', '947', '856', '944'];
const fired = new Set(); // every rule ID that a test saw

function expectOnly(findings, rule) {
  assert.deepEqual(rulesOf(findings), [rule]);
  fired.add(rule);
}

test('clean baseline: every set has no findings', () => {
  for (const id of SETS) assert.deepEqual(run(build(id)), [], id);
});

test('other delimiters give no findings', () => {
  const segs = interchange(1, [['945', body('945')]], '^');
  assert.deepEqual(run(serialize(segs, '|', '\n')), []);
});

test('ENV001 fires on a missing or short ISA', () => {
  const noIsa = serialize(interchange(1, [['940', body('940')]]).slice(1));
  assert.ok(rulesOf(run(noIsa)).includes('ENV001'));
  const short = run(build('940').replace('DEMOSENDER     ', 'DEMOSENDER'));
  const msg = short.find((f) => f.rule === 'ENV001').message;
  assert.match(msg, /101 characters/);
  assert.equal(short.find((f) => f.rule === 'ENV001').segment, 0);
  fired.add('ENV001');
});

test('ENV002 fires when IEA02 differs from ISA13', () => {
  expectOnly(run(build('940', { editSegs: setval('IEA', 2, '000000002') })), 'ENV002');
});

test('ENV003 fires when IEA01 is not the group count', () => {
  expectOnly(run(build('940', { editSegs: setval('IEA', 1, '2') })), 'ENV003');
});

test('ENV004 fires when GE02 differs from GS06', () => {
  expectOnly(run(build('940', { editSegs: setval('GE', 2, '7') })), 'ENV004');
});

test('ENV005 fires when GE01 is not the set count', () => {
  expectOnly(run(build('940', { editSegs: setval('GE', 1, '3') })), 'ENV005');
});

test('ENV006 fires when SE02 differs from ST02', () => {
  expectOnly(run(build('940', { editSegs: setval('SE', 2, '0009') })), 'ENV006');
});

test('ENV007 fires when SE01 is not the segment count', () => {
  const found = run(build('945', { editSegs: setval('SE', 1, '11') }));
  expectOnly(found, 'ENV007');
  assert.match(found[0].message, /counted 12/);
});

test('ENV008 fires on a missing SE and on a stray segment', () => {
  const noSe = run(build('940', { editSegs: (s) => s.splice(s.findIndex((x) => x[0] === 'SE'), 1) }));
  assert.ok(rulesOf(noSe).includes('ENV008'));
  assert.ok(noSe.some((f) => f.message.includes('no SE trailer')));
  expectOnly(run(build('940', { editSegs: (s) => s.splice(2, 0, ['N9', 'XX', 'STRAY']) })), 'ENV008');
});

test('ENV009 fires when two files use the same ISA13', () => {
  const found = run(build('940', { control: 5 }), build('945', { control: 5 }));
  expectOnly(found, 'ENV009');
  assert.equal(found[0].file, 'f1.edi');
});

test('SEG001 fires on an empty mandatory element', () => {
  const found = run(build('846', { editBody: setval('BIA', 3, '') }));
  expectOnly(found, 'SEG001');
  assert.match(found[0].message, /BIA03/);
});

test('SEG002 fires on a short W12 and gives no SEG001', () => {
  const found = run(build('945', { editBody: (b) => { b[5] = ['W12', 'CC', '10', '10']; } }));
  expectOnly(found, 'SEG002');
  assert.equal(found[0].segment_id, 'W12');
});

test('SEG003 fires on a letter in a number', () => {
  expectOnly(run(build('940', { editBody: setval('W01', 1, '1O') })), 'SEG003');
});

test('TXN001 fires on a missing mandatory segment', () => {
  const found = run(build('940', { editBody: (b) => b.splice(b.findIndex((s) => s[0] === 'W76'), 1) }));
  expectOnly(found, 'TXN001');
  assert.match(found[0].message, /W76/);
});

test('TXN002 is a warning for an unsupported set', () => {
  const found = run(serialize(interchange(1, [['997', [['AK1', 'OW', '1']]]])));
  expectOnly(found, 'TXN002');
  assert.equal(found[0].severity, 'warning');
});

test('DUP001 fires for the same order in two files, not for 940 and 945', () => {
  const found = run(build('940', { control: 1 }), build('940', { control: 2 }));
  expectOnly(found, 'DUP001');
  assert.match(found[0].message, /DEMO-1001/);
  assert.deepEqual(run(build('940', { control: 1 }), build('945', { control: 2 })), []);
});

test('QTY001 fires for 940, 945, 846, 856, and 944 totals', () => {
  expectOnly(run(build('940', { editBody: setval('W76', 1, '16') })), 'QTY001');
  expectOnly(run(build('945', { editBody: setval('W03', 1, '15') })), 'QTY001');
  expectOnly(run(build('846', { editBody: setval('CTT', 2, '161') })), 'QTY001');
  const f856 = run(build('856', { editBody: setval('CTT', 2, '14') }));
  expectOnly(f856, 'QTY001');
  assert.match(f856[0].message, /SN102 15/);
  const f944 = run(build('944', { editBody: setval('W14', 1, '31') }));
  expectOnly(f944, 'QTY001');
  assert.match(f944[0].message, /W0701 lines 30/);
});

test('QTY001 compares decimals exactly and allows an empty 856 hash total', () => {
  assert.deepEqual(run(build('940', { editBody: setval('W76', 1, '15.0') })), []);
  assert.deepEqual(run(build('856', { editBody: setval('CTT', 2, '') })), []);
});

test('QTY001 is skipped when a quantity is not a number', () => {
  const found = run(build('940', { editBody: setval('W01', 1, '1O') }));
  expectOnly(found, 'SEG003');
});

test('QTY002 fires on a wrong ordered-minus-shipped difference', () => {
  const found = run(build('945', { editBody: setval('W12', 4, '2', 1) }));
  expectOnly(found, 'QTY002');
  assert.equal(found[0].message, 'ordered 5 - shipped 4 = 1, but W1204 is 2');
});

test('QTY002 modes change the formula', () => {
  const text = build('945', { editBody: setval('W12', 4, '-1', 1) });
  assert.deepEqual(rulesOf(run(text)), ['QTY002']);
  const shipped = parseConfig({ options: { QTY002: { mode: 'shipped_minus_ordered' } } });
  assert.deepEqual(runWith(shipped, null, text), []);
  const abs = parseConfig({ options: { QTY002: { mode: 'absolute' } } });
  const found = runWith(abs, null, text);
  assert.equal(found[0].message, 'abs(ordered 5 - shipped 4) = 1, but W1204 is -1');
});

test('QTY003 fires when CTT01 is not the LIN count', () => {
  expectOnly(run(build('846', { editBody: setval('CTT', 1, '3') })), 'QTY003');
});

test('QTY004 fires on the HL count, and the item option changes the count', () => {
  const found = run(build('856', { editBody: setval('CTT', 1, '2') }));
  expectOnly(found, 'QTY004');
  assert.match(found[0].message, /counted 4/);
  const item = parseConfig({ options: { QTY004: { count: 'item' } } });
  assert.deepEqual(runWith(item, null, build('856', { editBody: setval('CTT', 1, '2') })), []);
  const itemFound = runWith(item, null, build('856', { editBody: setval('CTT', 1, '4') }));
  assert.match(itemFound[0].message, /item-level HL segments; counted 2/);
});

test('QTY005 is a warning for zero or negative quantities', () => {
  const zero = run(build('944', { editBody: (b) => { find(b, 'W07')[1] = '0'; find(b, 'W14')[1] = '6'; } }));
  expectOnly(zero, 'QTY005');
  assert.equal(zero[0].severity, 'warning');
  const neg = run(build('856', { editBody: (b) => { find(b, 'SN1', 1)[2] = '-5'; find(b, 'CTT')[2] = '5'; } }));
  expectOnly(neg, 'QTY005');
});

test('QTY006 fires on a zero quantity and on a sign that conflicts with the reason', () => {
  const zero = run(build('947', { editBody: setval('W19', 2, '0', 1) }));
  expectOnly(zero, 'QTY006');
  assert.equal(zero[0].severity, 'warning');
  const reason = (code, qty) => ({ editBody: (b) => { find(b, 'W19').splice(1, 2, code, qty); } });
  const dm = run(build('947', reason('DM', '3')));
  expectOnly(dm, 'QTY006');
  assert.match(dm[0].message, /reason DM; it needs a negative quantity/);
  expectOnly(run(build('947', reason('FD', '-2'))), 'QTY006');
  for (const [code, qty] of [['DM', '-3'], ['FD', '2'], ['ZZ', '5']]) {
    assert.deepEqual(run(build('947', reason(code, qty))), [], code);
  }
});

test('HL001 fires on a bad sequence, an unknown parent, and a forward parent', () => {
  const seq = run(build('856', { editBody: setval('HL', 1, '7', 2) }));
  expectOnly(seq, 'HL001');
  assert.match(seq[0].message, /expected 3/);
  const unknown = run(build('856', { editBody: setval('HL', 2, '9', 3) }));
  expectOnly(unknown, 'HL001');
  assert.match(unknown[0].message, /parent '9'/);
  expectOnly(run(build('856', { editBody: setval('HL', 2, '3', 1) })), 'HL001');
});

test('HL002 fires on a level that the parent does not allow', () => {
  const found = run(build('856', { editBody: setval('HL', 3, 'I', 1) }));
  expectOnly(found, 'HL002');
  assert.match(found[0].message, /level 'I' is not allowed under level 'S'/);
  const top = run(build('856', { editBody: setval('HL', 3, 'O', 0) }));
  assert.match(top[0].message, /must be S/);
});

test('COD001 checks the code lists and the added or replaced codes', () => {
  assert.deepEqual(run(build('940', { editBody: setval('W01', 2, 'CA') })), []);
  const bad = run(build('940', { editBody: setval('W01', 2, 'XX') }));
  expectOnly(bad, 'COD001');
  assert.match(bad[0].message, /code list UOM/);
  assert.deepEqual(rulesOf(run(build('940', { editBody: setval('N1', 1, 'ZZ') }))), ['COD001']);
  assert.deepEqual(rulesOf(run(build('846', { editBody: setval('BIA', 1, '99') }))), ['COD001']);
  assert.deepEqual(run(build('945', { editBody: setval('W12', 6, '') })), [], 'empty optional element');
  const text = build('940', { editBody: setval('W01', 2, 'DZ') });
  assert.deepEqual(runWith(null, parseCodes({ codes: { UOM: { add: ['DZ'] } } }), text), []);
  const only = parseCodes({ codes: { UOM: { replace: ['CA'] } } });
  assert.deepEqual(rulesOf(runWith(null, only, build('940'))), ['COD001']);
});

test('DAT001 checks dates and times', () => {
  const date = (v, id = 'BIA') => run(build('846', { editBody: setval(id, 4, v) }));
  expectOnly(date('20260230'), 'DAT001');
  assert.deepEqual(date('20240229'), []);
  assert.deepEqual(rulesOf(date('20260229')), ['DAT001']);
  for (const v of ['2026113', '2026-11-30', '2026113A', '00000101']) assert.deepEqual(rulesOf(date(v)), ['DAT001'], v);
  assert.deepEqual(run(build('940', { editSegs: setval('ISA', 9, '240229') })), []);
  assert.deepEqual(rulesOf(run(build('940', { editSegs: setval('ISA', 9, '261331') }))), ['DAT001']);
  for (const v of ['1200', '120000', '2359']) assert.deepEqual(run(build('940', { editSegs: setval('GS', 5, v) })), [], v);
  for (const v of ['2400', '1260', '12', '120060', '12AB']) {
    assert.deepEqual(rulesOf(run(build('940', { editSegs: setval('GS', 5, v) }))), ['DAT001'], v);
  }
});

test('LEN001 is a warning for a long or short element and counts digits only for numbers', () => {
  const long = run(build('940', { editBody: setval('W05', 2, 'DEMO-2006-EXTRA-LONG-VALUE') }));
  expectOnly(long, 'LEN001');
  assert.equal(long[0].severity, 'warning');
  assert.match(long[0].message, /has length 26; the limit is 1 to 22/);
  assert.match(run(build('940', { editBody: setval('W05', 1, 'XYZ') }))[0].message, /W0501 value 'XYZ' has length 3; the limit is 1 to 2$/);
  assert.deepEqual(run(build('940', { editBody: setval('W76', 1, '15.000000') })), [], 'ten digits are inside the limit');
  assert.deepEqual(rulesOf(run(build('940', { editBody: setval('W76', 1, '1234567890.5') }))), ['LEN001', 'QTY001']);
});

test('ORD001 fires once per set for a segment out of order', () => {
  const found = run(build('944', { editBody: (b) => { const n1 = b.splice(1, 1)[0]; b.splice(2, 0, n1); } }));
  expectOnly(found, 'ORD001');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /^N1 must come before W07 \(segment 5\) in a 944 transaction set$/);
});

test('every rule ID in the catalog has a test that fired it', () => {
  assert.deepEqual([...Object.keys(RULES)].filter((r) => !fired.has(r)), []);
});

test('rules config changes severity and turns rules off', () => {
  const cfg = parseConfig({ rules: { QTY005: { severity: 'error' }, TXN002: { enabled: false } } });
  const zero = build('944', { editBody: (b) => { find(b, 'W07')[1] = '0'; find(b, 'W14')[1] = '6'; } });
  assert.equal(runWith(cfg, null, zero)[0].severity, 'error');
  const unsupported = serialize(interchange(1, [['997', [['AK1', 'OW', '1']]]]));
  assert.deepEqual(runWith(cfg, null, unsupported), []);
  const off = parseConfig({ rules: { QTY006: { enabled: false } } });
  assert.deepEqual(runWith(off, null, build('947', { editBody: setval('W19', 2, '0') })), []);
});

test('findings stay in segment order inside one file', () => {
  const text = build('945', { editBody: setval('W03', 1, '15'), editSegs: setval('GE', 1, '3') });
  const found = run(text);
  assert.deepEqual(found.map((f) => f.segment), [...found.map((f) => f.segment)].sort((a, b) => a - b));
  assert.equal(found.length, 2);
});
