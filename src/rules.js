'use strict';
// Rule catalog and the segment, set, length, and order tables.

// Rule ID -> [default severity, description]. The order is the order of --list-rules.
const RULES = {
  ENV001: ['error', 'ISA header is missing or is not the fixed 106-character length.'],
  ENV002: ['error', 'ISA13 interchange control number does not match IEA02.'],
  ENV003: ['error', 'IEA01 does not equal the number of functional groups.'],
  ENV004: ['error', 'GS06 group control number does not match GE02.'],
  ENV005: ['error', 'GE01 does not equal the number of transaction sets in the group.'],
  ENV006: ['error', 'ST02 transaction set control number does not match SE02.'],
  ENV007: ['error', 'SE01 does not equal the number of segments from ST to SE.'],
  ENV008: ['error', 'Envelope structure is broken: a trailer is missing or a segment is outside its envelope.'],
  ENV009: ['error', 'The same ISA13 interchange control number is used by more than one interchange.'],
  SEG001: ['error', 'A mandatory element is empty.'],
  SEG002: ['error', 'A segment has fewer elements than its minimum (truncated or malformed).'],
  SEG003: ['error', 'A numeric element does not hold a number.'],
  TXN001: ['error', 'A mandatory segment is missing from the transaction set.'],
  TXN002: ['warning', 'The transaction set type is not supported; only envelope checks apply.'],
  DUP001: ['error', 'The same order, report, or adjustment number is sent in more than one transaction set.'],
  QTY001: ['error', 'The sum of the line quantities does not equal the total quantity.'],
  QTY002: ['error', '945 W12: quantity ordered minus quantity shipped does not equal the quantity difference.'],
  QTY003: ['error', '846 CTT01 does not equal the number of LIN line items.'],
  QTY004: ['error', '856 CTT01 does not equal the number of HL segments.'],
  QTY005: ['warning', '856 SN102 or 944 W0701 quantity is zero or negative.'],
  HL001: ['error', '856 HL01 is not in sequence from 1, or HL02 names a parent HL that does not come before it.'],
  COD001: ['error', 'A coded element holds a value that is not in its code list.'],
  DAT001: ['error', 'A date element is not a real calendar date, or a time element is not HHMM or HHMMSS.'],
  LEN001: ['warning', 'An element is shorter or longer than its length limits.'],
  ORD001: ['error', 'A segment is out of order in its transaction set.'],
  HL002: ['error', '856 HL03 levels do not follow the order S, O, P, I down the parent chain.'],
  QTY006: ['warning', '947 W19 quantity is zero, or its sign conflicts with the adjustment reason.'],
};

// Segment ID -> [mandatory element positions, numeric element positions].
// The highest mandatory position is also the minimum element count.
const SEGMENT_SPECS = {
  GS: [[1, 2, 3, 4, 5, 6, 7, 8], [6]],
  ST: [[1, 2], []],
  SE: [[1, 2], [1]],
  GE: [[1, 2], [1, 2]],
  IEA: [[1, 2], [1, 2]],
  N1: [[1], []],
  LX: [[1], [1]],
  W05: [[1, 2], []],
  W01: [[1, 2, 5], [1]],
  W76: [[1], [1, 2]],
  W06: [[1, 2, 3], []],
  W12: [[1, 3, 5, 8], [2, 3, 4]],
  W03: [[1], [1, 2]],
  BIA: [[1, 2, 3, 4], []],
  LIN: [[2, 3], []],
  QTY: [[1, 2], [2]],
  CTT: [[1], [1, 2]],
  W15: [[1, 2], []],
  W19: [[1, 2, 3], [2]],
  BSN: [[1, 2, 3, 4], []],
  HL: [[1, 3], [1, 2]],
  SN1: [[2, 3], [2]],
  W17: [[1, 2, 3], []],
  W07: [[1, 2, 5], [1]],
  W14: [[1], [1]],
};

// Set ID -> required segments and the [segment, position] of the document key.
const SET_SPECS = {
  940: { required: ['W05', 'W01', 'W76'], key: ['W05', 2] },
  945: { required: ['W06', 'W12', 'W03'], key: ['W06', 2] },
  846: { required: ['BIA', 'LIN'], key: ['BIA', 3] },
  947: { required: ['W15', 'W19'], key: ['W15', 2] },
  856: { required: ['BSN', 'HL', 'SN1'], key: ['BSN', 2] },
  944: { required: ['W17', 'W07', 'W14'], key: ['W17', 3] },
};

// Segment ID -> [[element position, min length, max length]].
// Numeric length counts digits only. DAT001 checks the date and time elements.
const LENGTHS = {
  ST: [[1, 3, 3], [2, 4, 9]],
  SE: [[1, 1, 10], [2, 4, 9]],
  GS: [[1, 2, 2], [2, 2, 15], [3, 2, 15], [6, 1, 9], [7, 1, 2], [8, 1, 12]],
  GE: [[1, 1, 6], [2, 1, 9]],
  IEA: [[1, 1, 5], [2, 9, 9]],
  N1: [[1, 2, 3], [2, 1, 60]],
  LX: [[1, 1, 6]],
  W05: [[1, 1, 2], [2, 1, 22], [3, 1, 22]],
  W06: [[1, 1, 2], [2, 1, 22], [4, 1, 30]],
  W01: [[1, 1, 10]],
  W12: [[1, 2, 2], [2, 1, 10], [3, 1, 10], [4, 1, 10]],
  W76: [[1, 1, 10]],
  W03: [[1, 1, 9]],
  BIA: [[1, 2, 2], [2, 2, 2], [3, 1, 30]],
  QTY: [[1, 2, 2], [2, 1, 15]],
  CTT: [[1, 1, 6], [2, 1, 10]],
  W15: [[2, 1, 30]],
  W19: [[2, 1, 10]],
  BSN: [[1, 2, 2], [2, 1, 30]],
  HL: [[1, 1, 12], [2, 1, 12], [3, 1, 2]],
  SN1: [[2, 1, 10]],
  W17: [[1, 1, 1], [3, 1, 22]],
  W07: [[1, 1, 10]],
  W14: [[1, 1, 10]],
};

// Set ID -> { segment ID: rank }. A segment with a lower rank than an earlier segment is out
// of order. Segments with the same rank (a loop) may repeat. Other segments are ignored.
const SET_ORDER = {
  940: { W05: 0, N1: 1, N3: 1, N4: 1, G62: 2, LX: 3, W01: 3, W76: 4 },
  945: { W06: 0, N1: 1, G62: 2, W27: 3, LX: 4, W12: 4, N9: 4, W03: 5 },
  846: { BIA: 0, LIN: 1, QTY: 1, CTT: 2 },
  947: { W15: 0, N1: 1, W19: 2, N9: 2 },
  856: { BSN: 0, HL: 1, TD1: 1, N1: 1, PRF: 1, LIN: 1, SN1: 1, CTT: 2 },
  944: { W17: 0, N1: 1, W07: 2, N9: 2, W14: 3 },
};

// Parent level -> allowed child levels, for HL03. A top-level HL must be S.
const HL_LEVELS = { S: ['O'], O: ['P', 'I'], P: ['I'], I: [] };
const KNOWN_LEVELS = ['S', 'O', 'P', 'I'];

// Options of a rule: rule ID -> option name -> allowed values.
const OPTIONS = {
  QTY002: { mode: ['ordered_minus_shipped', 'shipped_minus_ordered', 'absolute'] },
  QTY004: { count: ['all', 'item'] },
};

module.exports = {
  RULES, SEGMENT_SPECS, SET_SPECS, LENGTHS, SET_ORDER, HL_LEVELS, KNOWN_LEVELS, OPTIONS,
};
