'use strict';
// Small code lists and the date and time element tables.
// The lists hold only the codes the synthetic samples use. They are a starter set,
// not a copy of any X12 code list. A codes config file adds or replaces codes.

const DEFAULT_LISTS = {
  UOM: ['EA', 'CA', 'CS', 'PL', 'BX'], // unit of measure
  N101: ['ST', 'SF', 'BT', 'WH'],      // entity identifier code
  BIA01: ['00', '05'],                 // transaction set purpose code
};

// 947 W1901 adjustment reason -> the sign its quantity must have.
// DM and FD are synthetic codes. A reason that is not listed accepts any sign.
const ADJUSTMENT_SIGNS = { DM: 'negative', FD: 'positive' };

// Segment ID -> [[element position, code list name]].
const CODED_ELEMENTS = {
  W01: [[2, 'UOM']], W12: [[6, 'UOM']], W07: [[2, 'UOM']], W19: [[3, 'UOM']],
  SN1: [[3, 'UOM']], QTY: [[3, 'UOM']],
  N1: [[1, 'N101']],
  BIA: [[1, 'BIA01']],
};

// Segment ID -> [[element position, digits]]. 8 = CCYYMMDD, 6 = YYMMDD (ISA09).
const DATE_ELEMENTS = {
  ISA: [[9, 6]], GS: [[4, 8]], BIA: [[4, 8]], W06: [[3, 8]], W17: [[2, 8]],
  W15: [[1, 8]], BSN: [[3, 8]], G62: [[2, 8]],
};

// Segment ID -> positions of time elements (HHMM or HHMMSS).
const TIME_ELEMENTS = { ISA: [10], GS: [5], BSN: [4] };

function defaultLists() {
  const lists = {};
  for (const [name, codes] of Object.entries(DEFAULT_LISTS)) lists[name] = new Set(codes);
  return lists;
}

const isDigits = (value) => /^\d+$/.test(value);

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

// True when value is a real calendar date with the given digit count.
function validDate(value, digits) {
  if (value.length !== digits || !isDigits(value)) return false;
  let year = Number(value.slice(0, digits - 4));
  if (digits === 6) year += 2000; // YYMMDD: assume 20YY
  const month = Number(value.slice(digits - 4, digits - 2));
  const day = Number(value.slice(digits - 2));
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const days = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}

// True when value is HHMM or HHMMSS in range.
function validTime(value) {
  if ((value.length !== 4 && value.length !== 6) || !isDigits(value)) return false;
  const hh = Number(value.slice(0, 2));
  const mm = Number(value.slice(2, 4));
  const ss = value.length === 6 ? Number(value.slice(4)) : 0;
  return hh < 24 && mm < 60 && ss < 60;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Return code lists with the data applied. Throw an Error for a bad structure.
function parseCodes(data, name = 'codes config') {
  if (!isObject(data) || Object.keys(data).some((k) => k !== 'codes') ||
      ('codes' in data && !isObject(data.codes))) {
    throw new Error(`${name}: expected an object with only a 'codes' object`);
  }
  const lists = defaultLists();
  for (const [listName, entry] of Object.entries(data.codes || {})) {
    if (!Object.hasOwn(lists, listName)) throw new Error(`${name}: unknown code list '${listName}'`);
    if (!isObject(entry) || Object.keys(entry).length === 0 ||
        Object.keys(entry).some((k) => k !== 'add' && k !== 'replace')) {
      throw new Error(`${name}: list ${listName} allows only 'add' and 'replace'`);
    }
    for (const key of ['replace', 'add']) { // replace first, then add
      if (!(key in entry)) continue;
      const values = entry[key];
      if (!Array.isArray(values) || !values.every((v) => typeof v === 'string' && v.trim())) {
        throw new Error(`${name}: list ${listName} '${key}' must be a list of non-empty strings`);
      }
      const set = new Set(values.map((v) => v.trim()));
      lists[listName] = key === 'replace' ? set : new Set([...lists[listName], ...set]);
    }
  }
  return lists;
}

module.exports = {
  DEFAULT_LISTS, ADJUSTMENT_SIGNS, CODED_ELEMENTS, DATE_ELEMENTS, TIME_ELEMENTS,
  defaultLists, validDate, validTime, parseCodes, isObject,
};
