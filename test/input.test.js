'use strict';
// Input problems: each gives the documented exit code (2 = usage or input problem).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main, parseArgs, posix } = require('../src/cli');
const { parseConfig } = require('../src/config');
const { parseCodes, validDate, validTime } = require('../src/codes');
const dec = require('../src/decimal');
const { parseText } = require('../src/parser');
const { ROOT, build } = require('./helpers');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'x12val-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Run main in the project folder. Return { code, out, err }.
function cli(args) {
  const io = { out: (t) => { io.o += t; }, err: (t) => { io.e += t; }, o: '', e: '' };
  const here = process.cwd();
  process.chdir(ROOT);
  try {
    const code = main(args, io);
    return { code, out: io.o, err: io.e };
  } finally {
    process.chdir(here);
  }
}
const write = (name, text) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, text);
  return file;
};

test('a missing path exits 2', () => {
  const r = cli(['samples/nope.edi']);
  assert.equal(r.code, 2);
  assert.match(r.err, /path not found: samples\/nope\.edi/);
});

test('an empty file gives ENV001 and exit 1', () => {
  const r = cli([write('empty.edi', '')]);
  assert.equal(r.code, 1);
  assert.match(r.out, /ENV001: file does not start with an ISA header/);
});

test('a folder without X12 files exits 2', () => {
  fs.mkdirSync(path.join(tmp, 'none'));
  write('none/readme.md', 'x');
  assert.equal(cli([path.join(tmp, 'none')]).code, 2);
});

test('no arguments exits 2', () => {
  assert.equal(cli([]).code, 2);
});

test('an unknown option exits 2', () => {
  assert.equal(cli(['--bogus', 'samples']).code, 2);
});

test('a bad --format value exits 2', () => {
  assert.equal(cli(['--format', 'xml', 'samples']).code, 2);
});

test('--max-bytes: a bad value, zero, and a small limit exit 2', () => {
  assert.equal(cli(['--max-bytes', 'abc', 'samples']).code, 2);
  assert.equal(cli(['--max-bytes', '0', 'samples']).code, 2);
  const r = cli(['--max-bytes', '10', 'samples/good/940_good.edi']);
  assert.equal(r.code, 2);
  assert.match(r.err, /larger than --max-bytes 10/);
});

test('a bad rules config exits 2: missing file, bad JSON, unknown rule, bad severity, bad option', () => {
  assert.equal(cli(['--rules-config', 'nope.json', 'samples']).code, 2);
  assert.equal(cli(['--rules-config', write('bad.json', '{'), 'samples']).code, 2);
  assert.equal(cli(['--rules-config', write('r1.json', '{"rules":{"XYZ001":{}}}'), 'samples']).code, 2);
  assert.equal(cli(['--rules-config', write('r2.json', '{"rules":{"QTY005":{"severity":"fatal"}}}'), 'samples']).code, 2);
  assert.equal(cli(['--rules-config', write('r3.json', '{"options":{"QTY002":{"mode":"x"}}}'), 'samples']).code, 2);
  assert.equal(cli(['--rules-config', write('r4.json', '{"rules":{"QTY005":{"enabled":1}}}'), 'samples']).code, 2);
});

test('a bad codes config exits 2', () => {
  assert.equal(cli(['--codes-config', write('c1.json', '{"codes":{"NOPE":{"add":["A"]}}}'), 'samples']).code, 2);
  assert.equal(cli(['--codes-config', write('c2.json', '{"codes":{"UOM":{"add":[""]}}}'), 'samples']).code, 2);
  assert.equal(cli(['--codes-config', write('c3.json', '{"x":1}'), 'samples']).code, 2);
});

test('the exit code is 0 for a clean folder, 0 for warnings only, and 1 for errors', () => {
  assert.equal(cli(['samples/good']).code, 0);
  assert.equal(cli(['samples/bad/947_qty_bad.edi']).code, 0);
  assert.equal(cli(['samples/bad/945_bad.edi']).code, 1);
});

test('-o writes the report to a file and prints nothing', () => {
  const out = path.join(tmp, 'report.json');
  const r = cli(['--format', 'json', '-o', out, 'samples/good']);
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).summary.files, 6);
});

test('ack, explain, and diff are reported as not ported with exit 2', () => {
  for (const name of ['ack', 'explain', 'diff']) assert.equal(cli([name]).code, 2);
});

test('--list-rules prints every rule and shows "off" for a disabled rule', () => {
  const r = cli(['--list-rules']);
  assert.equal(r.out.trim().split('\n').length, 27);
  const off = cli(['--list-rules', '--rules-config', 'examples/rules.json']);
  assert.match(off.out, /^TXN002 {2}off {5} /m);
});

test('option parsing: abbreviations, = form, and -- are accepted', () => {
  const a = parseArgs(['--rules=x.json', '--format=json', '--', '--odd']);
  assert.deepEqual([a.rulesConfig, a.format, a.paths], ['x.json', 'json', ['--odd']]);
  assert.throws(() => parseArgs(['--format']));
});

test('posix keeps the path as typed, with forward slashes', () => {
  assert.equal(posix('.\\samples\\'), 'samples');
  assert.equal(posix('./a//b'), 'a/b');
  assert.equal(posix('.'), '.');
});

test('a folder run sorts the files part by part and reads only X12 extensions', () => {
  write('tree-a.edi', build('940'));
  fs.mkdirSync(path.join(tmp, 'tree'));
  write('tree/b.EDI', build('945', { control: 2 }));
  write('tree/c.md', 'skip');
  const r = cli(['--format', 'json', tmp]);
  const files = JSON.parse(r.out).files;
  assert.ok(files.every((f) => /\.edi$/i.test(f)));
  // Part by part, the folder 'tree' sorts before the file 'tree-a.edi'; a plain string sort would not.
  assert.ok(files.findIndex((f) => f.endsWith('tree/b.EDI')) < files.findIndex((f) => f.endsWith('tree-a.edi')));
});

test('decimal: exact sums, equality, and Python-style text', () => {
  const p = dec.parse;
  assert.equal(dec.str(dec.sum([p('0.1'), p('0.2')])), '0.3');
  assert.ok(dec.eq(p('15'), p('15.0')));
  assert.equal(dec.str(p('15.0')), '15.0');
  assert.equal(dec.str(p('-0')), '-0');
  assert.equal(dec.str(p('.5')), '0.5');
  assert.equal(dec.str(p('0.0000001')), '1E-7');
  assert.equal(dec.str(dec.sub(p('1'), p('2.50'))), '-1.50');
  assert.equal(p('abc'), null);
  assert.equal(p('1e5'), null);
  assert.equal(p(''), null);
});

test('parser: leading BOM and blanks are dropped, delimiters come from ISA', () => {
  const text = build('940').replace(/\*/g, '|').replace(/~/g, '!');
  const { segments, problem } = parseText('﻿ \n' + text);
  assert.equal(problem, null);
  assert.equal(segments[0].id, 'ISA');
  assert.equal(segments[0].pos, 1);
  assert.equal(segments[1].get(1), 'OW');
  assert.equal(segments[1].get(99), '');
});

test('parser reports ISA problems', () => {
  assert.match(parseText('ISA*00*').problem, /fewer than 16 elements/);
  assert.match(parseText('ST*940*0001~').problem, /does not start with an ISA/);
  assert.match(parseText(build('940').replace('ZZ*DEMOSENDER     ', 'ZZ*DEMO')).problem, /characters, not 106/);
});

test('codes: date and time checks, and config parse errors', () => {
  assert.ok(validDate('20240229', 8) && !validDate('21000229', 8) && validDate('20000229', 8));
  assert.ok(!validDate('20261232', 8) && !validDate('20260431', 8));
  assert.ok(validTime('235959') && !validTime('240000'));
  assert.throws(() => parseCodes([]), /expected an object/);
  assert.throws(() => parseCodes({ codes: { UOM: {} } }), /allows only/);
  assert.throws(() => parseConfig([]), /expected an object/);
  assert.throws(() => parseConfig({ options: { QTY001: {} } }), /has no options/);
});
