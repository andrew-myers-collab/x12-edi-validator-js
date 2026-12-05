'use strict';
// Command line. Exit 0 = no errors, 1 = errors found, 2 = usage or input problem.
//
//   x12val [options] PATH...   validate files and folders (the default command)
//   x12val demo                validate the bundled samples and print the report

const fs = require('node:fs');
const path = require('node:path');
const { validate } = require('./validator');
const { RULES } = require('./rules');
const { loadConfig, loadCodes } = require('./config');

const EXTENSIONS = new Set(['.edi', '.x12', '.txt', '.dat']);
const MAX_BYTES = 52428800; // 50 MB
const NOT_PORTED = ['ack', 'explain', 'diff'];
const FORMATS = ['text', 'json'];
const LONG = ['--format', '--list-rules', '--rules-config', '--codes-config', '--max-bytes', '--output', '--help'];
const WITH_VALUE = new Set(['--format', '--rules-config', '--codes-config', '--max-bytes', '--output']);

const USAGE = 'usage: x12val [-h] [--format {text,json}] [--list-rules] [--rules-config JSON]\n' +
  '              [--codes-config JSON] [--max-bytes N] [-o FILE] [paths ...]\n';

class UsageError extends Error {}

// Parse the arguments like a small argparse. Throw UsageError for a bad command line.
function parseArgs(argv) {
  const args = { paths: [], format: 'text', listRules: false, rulesConfig: null, codesConfig: null,
    maxBytes: MAX_BYTES, output: null, help: false };
  let only = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (only || arg === '-' || !arg.startsWith('-')) {
      args.paths.push(arg);
      continue;
    }
    if (arg === '--') {
      only = true;
      continue;
    }
    let name = arg;
    let value = null;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) [name, value] = [arg.slice(0, eq), arg.slice(eq + 1)];
      const hits = LONG.includes(name) ? [name] : LONG.filter((o) => o.startsWith(name));
      if (hits.length !== 1) throw new UsageError(`unrecognized arguments: ${arg}`);
      name = hits[0];
    } else if (arg.startsWith('-o')) {
      name = '--output';
      value = arg.length > 2 ? arg.slice(2) : null;
    } else if (arg === '-h') {
      name = '--help';
    } else {
      throw new UsageError(`unrecognized arguments: ${arg}`);
    }
    if (!WITH_VALUE.has(name)) {
      if (value !== null) throw new UsageError(`argument ${name}: ignored explicit argument '${value}'`);
      if (name === '--help') args.help = true;
      else args.listRules = true;
      continue;
    }
    if (value === null) {
      i += 1;
      if (i >= argv.length || (argv[i].startsWith('-') && argv[i] !== '-')) {
        throw new UsageError(`argument ${name}: expected one argument`);
      }
      value = argv[i];
    }
    if (name === '--format') {
      if (!FORMATS.includes(value)) throw new UsageError(`argument --format: invalid choice: '${value}' (choose from text, json)`);
      args.format = value;
    } else if (name === '--max-bytes') {
      if (!/^\s*[+-]?\d+\s*$/.test(value)) throw new UsageError(`argument --max-bytes: invalid int value: '${value}'`);
      args.maxBytes = Number(value);
    } else if (name === '--rules-config') {
      args.rulesConfig = value;
    } else if (name === '--codes-config') {
      args.codesConfig = value;
    } else {
      args.output = value;
    }
  }
  return args;
}

// Normalize a path as typed: forward slashes, no "." parts, no trailing slash.
function posix(p) {
  const parts = p.replace(/\\/g, '/').split('/').filter((part, i) => part !== '.' && (part !== '' || i === 0));
  const text = parts.join('/');
  return text === '' ? '.' : text;
}

// Compare two paths part by part, like a path object does.
function comparePaths(a, b) {
  const x = a.split('/');
  const y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

function suffix(name) {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i).toLowerCase() : '';
}

// List the files under a folder, with the same text form as the folder path.
function walk(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = dir === '.' ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...walk(full));
    else if (fs.statSync(full).isFile() && EXTENSIONS.has(suffix(entry.name))) found.push(full);
  }
  return found;
}

// Return the list of files for the paths. Throw an Error with code ENOENT for a missing path.
function collect(paths) {
  const files = [];
  for (const raw of paths) {
    const p = posix(raw);
    let stat;
    try {
      stat = fs.statSync(p);
    } catch (err) {
      throw Object.assign(new Error(p), { code: 'ENOENT' });
    }
    if (stat.isDirectory()) files.push(...walk(p).sort(comparePaths));
    else if (stat.isFile()) files.push(p);
    else throw Object.assign(new Error(p), { code: 'ENOENT' });
  }
  return files;
}

function formatText(findings, fileCount, errors, warnings) {
  const lines = findings.map((f) => {
    const where = f.segment ? `seg ${f.segment} ${f.segment_id}` : 'file';
    return `${f.file}: ${where}: ${f.severity.toUpperCase()} ${f.rule}: ${f.message}`;
  });
  lines.push(`${fileCount} file(s), ${errors} error(s), ${warnings} warning(s)`);
  return lines.join('\n') + '\n';
}

// Same layout as Python json.dumps(indent=2): non-ASCII characters are escaped.
function formatJson(report) {
  return JSON.stringify(report, null, 2).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';
}

// Run the CLI. io = { out(text), err(text) }. Return the exit code.
function main(argv, io = { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) }) {
  const fail = (message) => {
    io.err(`x12val: ${message}\n`);
    return 2;
  };
  if (argv.length && NOT_PORTED.includes(argv[0])) {
    return fail(`the '${argv[0]}' command is not part of this port; use the original x12-edi-validator`);
  }
  if (argv[0] === 'demo' && argv.length === 1) return demo(io);

  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    io.err(`${USAGE}x12val: error: ${err.message}\n`);
    return 2;
  }
  if (args.help) {
    io.out(`${USAGE}\nValidate X12 940/945/846/947/856/944 warehouse files.\n`);
    return 0;
  }

  let config = null;
  let lists = null;
  try {
    if (args.rulesConfig) config = loadConfig(args.rulesConfig);
  } catch (err) {
    return fail(`rules config: ${err.message}`);
  }
  try {
    if (args.codesConfig) lists = loadCodes(args.codesConfig);
  } catch (err) {
    return fail(`codes config: ${err.message}`);
  }
  if (args.listRules) {
    for (const [rule, [defaultSeverity, text]] of Object.entries(RULES)) {
      let severity = defaultSeverity;
      if (config) {
        const setting = config.rules.get(rule);
        severity = setting.enabled ? setting.severity : 'off';
      }
      io.out(`${rule}  ${severity.padEnd(7)}  ${text}\n`);
    }
    return 0;
  }
  if (!args.paths.length) {
    io.err(USAGE);
    return 2;
  }
  let files;
  try {
    files = collect(args.paths);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return fail(`path not found: ${err.message}`);
  }
  if (!files.length) return fail('no X12 files found');
  if (args.maxBytes < 1) return fail('--max-bytes must be 1 or more');

  const sources = [];
  for (const file of files) {
    try {
      if (fs.statSync(file).size > args.maxBytes) {
        return fail(`file is larger than --max-bytes ${args.maxBytes}: ${file}`);
      }
      sources.push({ name: file, text: fs.readFileSync(file, 'utf8') });
    } catch (err) {
      return fail(`cannot read file: ${file}`);
    }
  }
  const findings = validate(sources, config, lists);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.length - errors;

  const text = args.format === 'json'
    ? formatJson({
      files: files,
      summary: { files: sources.length, errors, warnings },
      findings,
    })
    : formatText(findings, sources.length, errors, warnings);
  if (args.output) {
    try {
      fs.writeFileSync(args.output, text, 'utf8');
    } catch (err) {
      return fail(`cannot write file: ${args.output}`);
    }
  } else {
    io.out(text);
  }
  return errors ? 1 : 0;
}

// Validate the bundled samples (good and bad) and print the report. Exit 0 when the run works.
function demo(io) {
  const root = path.resolve(__dirname, '..');
  const here = process.cwd();
  process.chdir(root); // report paths stay relative to the project folder
  try {
    main(['samples'], io);
  } finally {
    process.chdir(here);
  }
  return 0;
}

module.exports = { main, parseArgs, collect, posix };
