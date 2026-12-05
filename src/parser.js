'use strict';
// Split raw X12 text into segments. The delimiters come from the ISA header.

const ISA_LENGTH = 106; // fixed length of the ISA segment, terminator included
const LEADING = /^[﻿ \t\r\n]+/;

class Segment {
  constructor(pos, elements) {
    this.pos = pos;               // 1-based position in the file
    this.id = elements[0].toUpperCase();
    this.elements = elements;     // elements[0] is the segment ID
  }

  // Return element i, or an empty string when it is absent.
  get(i) {
    return i < this.elements.length ? this.elements[i] : '';
  }
}

// Return { elem, comp, term, problem } for the text. problem is null for a valid ISA.
function findDelimiters(text) {
  if (!text.startsWith('ISA') || text.length < 4) {
    return { elem: '*', comp: '>', term: '~', problem: 'file does not start with an ISA header' };
  }
  const elem = text[3];
  let idx = 3;
  // ISA16 is the one character after the 16th element separator.
  for (let found = 1; found < 16; found++) {
    idx = text.indexOf(elem, idx + 1);
    if (idx < 0) return { elem, comp: '>', term: '~', problem: 'ISA header has fewer than 16 elements' };
  }
  if (idx + 2 >= text.length) return { elem, comp: '>', term: '~', problem: 'ISA header is cut off' };
  const comp = text[idx + 1];
  const term = text[idx + 2];
  const length = idx + 3;
  if (length !== ISA_LENGTH) {
    return { elem, comp, term, problem: `ISA header is ${length} characters, not ${ISA_LENGTH}` };
  }
  return { elem, comp, term, problem: null };
}

// Return { segments, problem } for a whole text.
function parseText(text) {
  const clean = text.replace(LEADING, '');
  const { elem, term, problem } = findDelimiters(clean);
  const segments = [];
  for (const piece of clean.split(term)) {
    const raw = piece.trim();
    if (raw) segments.push(new Segment(segments.length + 1, raw.split(elem)));
  }
  return { segments, problem };
}

module.exports = { Segment, findDelimiters, parseText, ISA_LENGTH };
