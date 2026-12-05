'use strict';
// Load the JSON rules config and the JSON codes config.
//
// Rules file: {"rules": {"QTY005": {"severity": "error"}, "DUP001": {"enabled": false}},
//              "options": {"QTY002": {"mode": "absolute"}, "QTY004": {"count": "item"}}}

const fs = require('node:fs');
const { RULES, OPTIONS } = require('./rules');
const { parseCodes, isObject } = require('./codes');

const SEVERITIES = ['error', 'warning'];
const has = Object.hasOwn;

// Read a JSON file. Throw an Error with a short message for a missing or bad file.
function readJson(path) {
  let raw;
  try {
    raw = fs.readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(`cannot read file: ${path}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path}: not valid JSON: ${err.message}`);
  }
}

// Return { rule ID: { option: value } } after a strict check against OPTIONS.
function parseOptions(data, name) {
  if (!isObject(data)) throw new Error(`${name}: 'options' must be an object`);
  const options = {};
  for (const [rule, entry] of Object.entries(data)) {
    if (!has(OPTIONS, rule)) throw new Error(`${name}: rule '${rule}' has no options`);
    const allowed = OPTIONS[rule];
    if (!isObject(entry) || Object.keys(entry).some((k) => !has(allowed, k))) {
      throw new Error(`${name}: rule ${rule} allows only the options ${JSON.stringify(Object.keys(allowed).sort())}`);
    }
    for (const [key, value] of Object.entries(entry)) {
      if (!allowed[key].includes(value)) {
        throw new Error(`${name}: rule ${rule} option '${key}' must be one of ${JSON.stringify(allowed[key])}`);
      }
    }
    options[rule] = { ...entry };
  }
  return options;
}

// Return { rules: Map(rule ID -> { enabled, severity }), options }. Throw an Error for bad data.
function parseConfig(data, name = 'config') {
  if (!isObject(data) || ('rules' in data && !isObject(data.rules))) {
    throw new Error(`${name}: expected an object with a 'rules' object`);
  }
  const rules = new Map(Object.entries(RULES).map(([id, [severity]]) => [id, { enabled: true, severity }]));
  const options = parseOptions('options' in data ? data.options : {}, name);
  for (const [rule, entry] of Object.entries(data.rules || {})) {
    if (!has(RULES, rule)) throw new Error(`${name}: unknown rule ID '${rule}'`);
    if (!isObject(entry) || Object.keys(entry).some((k) => k !== 'enabled' && k !== 'severity')) {
      throw new Error(`${name}: rule ${rule} allows only 'enabled' and 'severity'`);
    }
    const { enabled, severity } = { ...rules.get(rule), ...entry };
    if (typeof enabled !== 'boolean') throw new Error(`${name}: rule ${rule} 'enabled' must be true or false`);
    if (!SEVERITIES.includes(severity)) throw new Error(`${name}: rule ${rule} severity must be 'error' or 'warning'`);
    rules.set(rule, { enabled, severity });
  }
  return { rules, options };
}

const loadConfig = (path) => parseConfig(readJson(path), path);
const loadCodes = (path) => parseCodes(readJson(path), path);

module.exports = { parseConfig, loadConfig, loadCodes };
