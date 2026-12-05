'use strict';
// Checks for X12 warehouse files (940, 945, 846, 947, 856, 944).

const dec = require('./decimal');
const codes = require('./codes');
const { parseText } = require('./parser');
const {
  RULES, SEGMENT_SPECS, SET_SPECS, LENGTHS, SET_ORDER, HL_LEVELS, KNOWN_LEVELS,
} = require('./rules');

const has = Object.hasOwn;
const pad2 = (n) => String(n).padStart(2, '0');
const ids = (segs, id) => segs.filter((s) => s.id === id);

// Sum element pos over the segments. Return null when one value is not a number.
function total(segs, pos) {
  const values = segs.map((s) => dec.parse(s.get(pos)));
  return values.includes(null) ? null : dec.sum(values);
}

// True when value is an integer that differs from expected.
function differs(value, expected) {
  const text = value.trim();
  return /^\d+$/.test(text) && BigInt(text) !== BigInt(expected);
}

function checkElements(seg, add) {
  if (!has(SEGMENT_SPECS, seg.id)) return;
  const [mandatory, numeric] = SEGMENT_SPECS[seg.id];
  const count = seg.elements.length - 1;
  const need = Math.max(...mandatory);
  if (count < need) {
    add('SEG002', seg, `${seg.id} has ${count} elements; it needs at least ${need}`);
  } else {
    for (const p of mandatory) {
      if (!seg.get(p).trim()) add('SEG001', seg, `${seg.id}${pad2(p)} is mandatory but empty`);
    }
  }
  for (const p of numeric) {
    const value = seg.get(p).trim();
    if (value && dec.parse(value) === null) {
      add('SEG003', seg, `${seg.id}${pad2(p)} value '${value}' is not a number`);
    }
  }
}

// COD001, DAT001, and LEN001 on one segment. Empty elements are skipped.
function checkValues(seg, add, lists) {
  const sid = seg.id;
  for (const [pos, listName] of codes.CODED_ELEMENTS[sid] || []) {
    const value = seg.get(pos).trim();
    if (value && !lists[listName].has(value)) {
      add('COD001', seg, `${sid}${pad2(pos)} value '${value}' is not in code list ${listName}`);
    }
  }
  for (const [pos, digits] of codes.DATE_ELEMENTS[sid] || []) {
    const value = seg.get(pos).trim();
    if (value && !codes.validDate(value, digits)) {
      const form = digits === 6 ? 'YYMMDD' : 'CCYYMMDD';
      add('DAT001', seg, `${sid}${pad2(pos)} value '${value}' is not a valid date (${form})`);
    }
  }
  for (const pos of codes.TIME_ELEMENTS[sid] || []) {
    const value = seg.get(pos).trim();
    if (value && !codes.validTime(value)) {
      add('DAT001', seg, `${sid}${pad2(pos)} value '${value}' is not a valid time (HHMM or HHMMSS)`);
    }
  }
  const numeric = has(SEGMENT_SPECS, sid) ? SEGMENT_SPECS[sid][1] : [];
  for (const [pos, low, high] of LENGTHS[sid] || []) {
    const value = seg.get(pos).trim();
    if (!value) continue;
    let size;
    if (numeric.includes(pos)) {
      if (dec.parse(value) === null) continue; // SEG003 reports it
      size = value.replace(/[-.]/g, '').length;
    } else {
      size = [...value].length;
    }
    if (size < low || size > high) {
      const limit = low === high ? String(low) : `${low} to ${high}`;
      add('LEN001', seg, `${sid}${pad2(pos)} value '${value}' has length ${size}; the limit is ${limit}`);
    }
  }
}

// ORD001: report the first segment that comes before one that must precede it.
function checkOrder(setId, body, add) {
  const ranks = has(SET_ORDER, setId) ? SET_ORDER[setId] : {};
  let latest = null;
  for (const seg of body) {
    if (!has(ranks, seg.id)) continue;
    if (latest && ranks[seg.id] < ranks[latest.id]) {
      add('ORD001', seg, `${seg.id} must come before ${latest.id} (segment ${latest.pos}) in a ${setId} transaction set`);
      return;
    }
    latest = seg;
  }
}

// Check ISA/GS/ST nesting and trailers. Return a list of { st, body }.
function walkEnvelope(segments, add, noteIsa) {
  const txns = [];
  let isa = null;
  let gs = null;
  let st = null;
  let groups = 0;
  let sets = 0;
  let body = [];

  // Close the envelopes that are still open when segment sid arrives.
  const closeOpen = (sid) => {
    if (st && ['ST', 'GS', 'GE', 'ISA', 'IEA', null].includes(sid)) {
      add('ENV008', st, `ST ${st.get(2)} has no SE trailer`);
      txns.push({ st, body });
      st = null;
      body = [];
    }
    if (gs && ['GS', 'ISA', 'IEA', null].includes(sid)) {
      add('ENV008', gs, `GS ${gs.get(6)} has no GE trailer`);
      gs = null;
    }
    if (isa && ['ISA', null].includes(sid)) {
      add('ENV008', isa, `ISA ${isa.get(13)} has no IEA trailer`);
      isa = null;
    }
  };

  for (const seg of segments) {
    const sid = seg.id;
    if (sid === 'ISA') {
      closeOpen(sid);
      isa = seg;
      groups = 0;
      noteIsa(seg);
    } else if (sid === 'GS') {
      closeOpen(sid);
      if (!isa) add('ENV008', seg, 'GS is outside an ISA envelope');
      gs = seg;
      sets = 0;
      groups += 1;
    } else if (sid === 'ST') {
      closeOpen(sid);
      if (!gs) add('ENV008', seg, 'ST is outside a GS group');
      st = seg;
      body = [seg];
      sets += 1;
    } else if (sid === 'SE') {
      if (!st) {
        add('ENV008', seg, 'SE has no matching ST');
        continue;
      }
      body.push(seg);
      if (st.get(2).trim() !== seg.get(2).trim()) {
        add('ENV006', seg, `ST02 '${st.get(2)}' does not match SE02 '${seg.get(2)}'`);
      }
      if (differs(seg.get(1), body.length)) {
        add('ENV007', seg, `SE01 says ${seg.get(1)} segments; counted ${body.length}`);
      }
      txns.push({ st, body });
      st = null;
      body = [];
    } else if (sid === 'GE') {
      closeOpen(sid);
      if (!gs) {
        add('ENV008', seg, 'GE has no matching GS');
        continue;
      }
      if (gs.get(6).trim() !== seg.get(2).trim()) {
        add('ENV004', seg, `GS06 '${gs.get(6)}' does not match GE02 '${seg.get(2)}'`);
      }
      if (differs(seg.get(1), sets)) {
        add('ENV005', seg, `GE01 says ${seg.get(1)} transaction sets; counted ${sets}`);
      }
      gs = null;
    } else if (sid === 'IEA') {
      closeOpen(sid);
      if (!isa) {
        add('ENV008', seg, 'IEA has no matching ISA');
        continue;
      }
      if (isa.get(13).trim() !== seg.get(2).trim()) {
        add('ENV002', seg, `ISA13 '${isa.get(13)}' does not match IEA02 '${seg.get(2)}'`);
      }
      if (differs(seg.get(1), groups)) {
        add('ENV003', seg, `IEA01 says ${seg.get(1)} groups; counted ${groups}`);
      }
      isa = null;
    } else if (st) {
      body.push(seg);
    } else {
      add('ENV008', seg, `${sid} is outside an ST/SE transaction set`);
    }
  }
  closeOpen(null);
  return txns;
}

// QTY005: a quantity must be greater than zero.
function checkPositive(seg, pos, add) {
  const value = dec.parse(seg.get(pos));
  if (value !== null && dec.cmp(value, dec.ZERO) <= 0) {
    add('QTY005', seg, `${seg.id}${pad2(pos)} quantity is ${dec.str(value)}`);
  }
}

// QTY006: a 947 W19 quantity must not be zero and must match its reason code.
function checkAdjustment(seg, add) {
  const value = dec.parse(seg.get(2));
  if (value === null) return; // SEG003 reports it
  const reason = seg.get(1).trim();
  const sign = codes.ADJUSTMENT_SIGNS[reason];
  const cmp = dec.cmp(value, dec.ZERO);
  if (cmp === 0) {
    add('QTY006', seg, `W1902 adjustment quantity is 0 (reason ${reason})`);
  } else if ((sign === 'negative' && cmp > 0) || (sign === 'positive' && cmp < 0)) {
    add('QTY006', seg, `W1902 quantity ${dec.str(value)} conflicts with reason ${reason}; it needs a ${sign} quantity`);
  }
}

// HL01 must count 1, 2, 3...; HL02 must name an earlier HL01.
function checkHlTree(hls, add) {
  const seen = new Set();
  hls.forEach((hl, i) => {
    const hlId = hl.get(1).trim();
    const parent = hl.get(2).trim();
    if (hlId !== String(i + 1)) add('HL001', hl, `HL01 is '${hlId}'; expected ${i + 1}`);
    if (parent && !seen.has(parent)) add('HL001', hl, `HL02 parent '${parent}' is not an earlier HL`);
    seen.add(hlId);
  });
}

// HL03 must run S, O, P, I down the parent chain. Unknown levels and parents are skipped.
function checkHlLevels(hls, add) {
  const levels = new Map();
  for (const hl of hls) {
    const hlId = hl.get(1).trim();
    const parent = hl.get(2).trim();
    const level = hl.get(3).trim();
    if (!parent) {
      if (KNOWN_LEVELS.includes(level) && level !== 'S') {
        add('HL002', hl, `HL03 level '${level}' is at the top of the hierarchy; it must be S`);
      }
    } else if (levels.has(parent)) {
      const parentLevel = levels.get(parent);
      if (has(HL_LEVELS, parentLevel) && KNOWN_LEVELS.includes(level) && !HL_LEVELS[parentLevel].includes(level)) {
        add('HL002', hl, `HL03 level '${level}' is not allowed under level '${parentLevel}'; order is S, O, P, I`);
      }
    }
    levels.set(hlId, level);
  }
}

function checkQuantities(setId, body, add, options) {
  const ne = (a, b) => a !== null && b !== null && !dec.eq(a, b);
  if (setId === '940') {
    const lineSum = total(ids(body, 'W01'), 1);
    for (const t of ids(body, 'W76')) {
      const expected = dec.parse(t.get(1));
      if (ne(lineSum, expected)) {
        add('QTY001', t, `W7601 total ${dec.str(expected)} does not equal sum of W0101 lines ${dec.str(lineSum)}`);
      }
    }
  } else if (setId === '945') {
    const lines = ids(body, 'W12');
    const mode = (options.QTY002 || {}).mode || 'ordered_minus_shipped';
    for (const w of lines) {
      const ordered = dec.parse(w.get(2));
      const shipped = dec.parse(w.get(3));
      const diff = dec.parse(w.get(4));
      if (!ordered || !shipped || !diff) continue;
      const [o, s, d] = [ordered, shipped, diff].map(dec.str);
      if (mode === 'shipped_minus_ordered') {
        const calc = dec.sub(shipped, ordered);
        if (!dec.eq(calc, diff)) add('QTY002', w, `shipped ${s} - ordered ${o} = ${dec.str(calc)}, but W1204 is ${d}`);
      } else if (mode === 'absolute') {
        const calc = dec.abs(dec.sub(ordered, shipped));
        if (!dec.eq(calc, diff)) add('QTY002', w, `abs(ordered ${o} - shipped ${s}) = ${dec.str(calc)}, but W1204 is ${d}`);
      } else {
        const calc = dec.sub(ordered, shipped);
        if (!dec.eq(calc, diff)) add('QTY002', w, `ordered ${o} - shipped ${s} = ${dec.str(calc)}, but W1204 is ${d}`);
      }
    }
    const lineSum = total(lines, 3);
    for (const t of ids(body, 'W03')) {
      const expected = dec.parse(t.get(1));
      if (ne(lineSum, expected)) {
        add('QTY001', t, `W0301 total ${dec.str(expected)} does not equal sum of W1203 lines ${dec.str(lineSum)}`);
      }
    }
  } else if (setId === '846') {
    const linCount = ids(body, 'LIN').length;
    const qtySum = total(ids(body, 'QTY'), 2);
    for (const c of ids(body, 'CTT')) {
      if (differs(c.get(1), linCount)) {
        add('QTY003', c, `CTT01 says ${c.get(1)} line items; counted ${linCount} LIN`);
      }
      const hash = dec.parse(c.get(2));
      if (ne(hash, qtySum)) {
        add('QTY001', c, `CTT02 hash total ${dec.str(hash)} does not equal sum of QTY02 ${dec.str(qtySum)}`);
      }
    }
  } else if (setId === '856') {
    const hls = ids(body, 'HL');
    const lines = ids(body, 'SN1');
    checkHlTree(hls, add);
    checkHlLevels(hls, add);
    const itemOnly = (options.QTY004 || {}).count === 'item';
    const counted = itemOnly ? hls.filter((h) => h.get(3).trim() === 'I') : hls;
    for (const s of lines) checkPositive(s, 2, add);
    const qtySum = total(lines, 2);
    for (const c of ids(body, 'CTT')) {
      if (differs(c.get(1), counted.length)) {
        const kind = itemOnly ? 'item-level HL segments' : 'HL segments';
        add('QTY004', c, `CTT01 says ${c.get(1)} ${kind}; counted ${counted.length}`);
      }
      const hash = dec.parse(c.get(2));
      if (ne(hash, qtySum)) {
        add('QTY001', c, `CTT02 hash total ${dec.str(hash)} does not equal sum of SN102 ${dec.str(qtySum)}`);
      }
    }
  } else if (setId === '947') {
    for (const w of ids(body, 'W19')) checkAdjustment(w, add);
  } else if (setId === '944') {
    const lines = ids(body, 'W07');
    for (const s of lines) checkPositive(s, 1, add);
    const lineSum = total(lines, 1);
    for (const t of ids(body, 'W14')) {
      const expected = dec.parse(t.get(1));
      if (ne(lineSum, expected)) {
        add('QTY001', t, `W1401 total ${dec.str(expected)} does not equal sum of W0701 lines ${dec.str(lineSum)}`);
      }
    }
  }
}

function checkTransaction(st, body, add, noteDoc, options) {
  const setId = st.get(1).trim();
  if (!has(SET_SPECS, setId)) {
    add('TXN002', st, `transaction set '${setId}' is not supported`);
    return;
  }
  const spec = SET_SPECS[setId];
  const present = new Set(body.map((s) => s.id));
  for (const req of spec.required) {
    if (!present.has(req)) add('TXN001', st, `${setId} ${st.get(2)} has no ${req} segment`);
  }
  const [keyId, keyPos] = spec.key;
  const keySeg = body.find((s) => s.id === keyId);
  if (keySeg && keySeg.get(keyPos).trim()) noteDoc(setId, keySeg.get(keyPos).trim(), keySeg);
  checkQuantities(setId, body, add, options);
  checkOrder(setId, body, add);
}

// Validate a list of { name, text }. Return a list of findings.
// config is { rules: Map(rule ID -> { enabled, severity }), options } or null.
// lists maps a code list name to a Set of codes, or is null for the defaults.
function validate(sources, config = null, lists = null) {
  const rules = config ? config.rules : null;
  const options = config ? config.options : {};
  const codeLists = lists || codes.defaultLists();
  const findings = [];
  const seenIsa = new Map();
  const seenDocs = new Map();

  for (const { name, text } of sources) {
    const add = (rule, seg, message) => {
      const setting = rules ? rules.get(rule) : null;
      const enabled = setting ? setting.enabled : true;
      const severity = setting ? setting.severity : RULES[rule][0];
      if (enabled) {
        findings.push({
          rule, severity, file: name,
          segment: seg ? seg.pos : 0, segment_id: seg ? seg.id : '', message,
        });
      }
    };
    const noteIsa = (seg) => {
      const ctl = seg.get(13).trim();
      if (seenIsa.has(ctl)) add('ENV009', seg, `ISA13 ${ctl} was already used in ${seenIsa.get(ctl)}`);
      else seenIsa.set(ctl, `${name} segment ${seg.pos}`);
    };
    const noteDoc = (setId, key, seg) => {
      const id = `${setId}\u0000${key}`;
      if (seenDocs.has(id)) add('DUP001', seg, `${setId} document ${key} was already sent in ${seenDocs.get(id)}`);
      else seenDocs.set(id, `${name} segment ${seg.pos}`);
    };

    const start = findings.length;
    const { segments, problem } = parseText(text);
    if (problem) add('ENV001', null, problem);
    for (const seg of segments) {
      checkElements(seg, add);
      checkValues(seg, add, codeLists);
    }
    for (const { st, body } of walkEnvelope(segments, add, noteIsa)) {
      checkTransaction(st, body, add, noteDoc, options);
    }
    // Report each file in segment order. The sort is stable.
    const own = findings.splice(start).sort((a, b) => a.segment - b.segment);
    findings.push(...own);
  }
  return findings;
}

module.exports = { validate, total };
