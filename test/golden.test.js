'use strict';
// Each golden case runs the CLI and compares stdout and the exit code with files made by the original.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT } = require('./helpers');

const GOLDEN = path.join(ROOT, 'golden');
const CLI = path.join(ROOT, 'bin', 'cli.js');
const read = (file) => fs.readFileSync(path.join(GOLDEN, file), 'utf8').replace(/\r\n/g, '\n');
const cases = JSON.parse(read('cases.json'));

function runCli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: r.stdout.replace(/\r\n/g, '\n'), err: r.stderr };
}

for (const c of cases) {
  test(`golden ${c.name}`, () => {
    const r = runCli(c.args);
    assert.equal(r.code, c.exit);
    assert.equal(r.out, read(c.file));
    if (c.file.endsWith('.json')) {
      assert.deepEqual(JSON.parse(r.out), JSON.parse(read(c.file)));
    }
  });
}

test('golden has at least 3 cases, with a clean case and a case with defects', () => {
  assert.ok(cases.length >= 3);
  assert.ok(cases.some((c) => c.exit === 0));
  assert.ok(cases.some((c) => c.exit === 1));
});

test('demo prints the same report as the original run on the samples folder', () => {
  const r = runCli(['demo']);
  assert.equal(r.code, 0);
  assert.equal(r.out, read('all_samples_text.txt'));
});

test('demo works from another working folder', () => {
  const r = spawnSync(process.execPath, [CLI, 'demo'], { cwd: path.dirname(ROOT), encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /19 file\(s\), 27 error\(s\), 5 warning\(s\)/);
});
