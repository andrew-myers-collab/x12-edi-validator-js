# x12-edi-validator-js

[![ci](https://github.com/andrew-myers-collab/x12-edi-validator-js/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/x12-edi-validator-js/actions/workflows/ci.yml)

Warehouse EDI files (X12 940 shipping orders, 945 shipping advices, 846 inventory reports, 947 inventory adjustments, 856 ship notices, 944 receipt advices) often fail at the trading partner for small reasons: a control number that does not match its trailer, an SE segment count that is off by one, a truncated W12 line, an order sent twice, or line quantities that do not add up to the total. `x12val` reads X12 files, applies a fixed set of numbered rules, and reports each problem with its file, segment position, and rule ID, as text or JSON. It exits nonzero when it finds an error, so it can gate a pipeline. This is a JavaScript (Node, no dependencies) port of the Python project `x12-edi-validator`, with the same rules, messages, and results on the same synthetic data.

## Quick start (30 seconds)

Requires Node 22 (CI also runs Node 20). No packages to install.

```
node bin/cli.js demo                              # validate the bundled good and bad samples
node bin/cli.js samples/bad/945_bad.edi samples/bad/945_resend.edi
node bin/cli.js --format json samples/bad/846_bad.edi
node bin/cli.js --list-rules
node bin/cli.js --rules-config examples/rules.json samples/bad/944_bad.edi
node bin/cli.js --codes-config examples/codes.json samples/bad/940_codes_bad.edi
node --test                                       # tests
```

Exit codes: `0` = no errors (warnings are allowed), `1` = one or more errors, `2` = usage or input problem (for example a path that does not exist). `demo` exits `0` when the run works.

## Sample output

```
> node bin/cli.js samples/bad/945_bad.edi samples/bad/945_resend.edi
samples/bad/945_bad.edi: seg 9 W12: ERROR SEG002: W12 has 3 elements; it needs at least 8
samples/bad/945_bad.edi: seg 12 W12: ERROR QTY002: ordered 5 - shipped 4 = 1, but W1204 is 3
samples/bad/945_bad.edi: seg 13 W03: ERROR QTY001: W0301 total 20 does not equal sum of W1203 lines 14
samples/bad/945_bad.edi: seg 15 GE: ERROR ENV005: GE01 says 2 transaction sets; counted 1
samples/bad/945_resend.edi: seg 1 ISA: ERROR ENV009: ISA13 000000202 was already used in samples/bad/945_bad.edi segment 1
samples/bad/945_resend.edi: seg 4 W06: ERROR DUP001: 945 document DEMO-2002 was already sent in samples/bad/945_bad.edi segment 4
2 file(s), 6 error(s), 0 warning(s)
```

JSON output (`--format json`) has the same findings plus a summary:

```json
{
  "files": ["samples/bad/846_bad.edi"],
  "summary": {"files": 1, "errors": 3, "warnings": 0},
  "findings": [
    {"rule": "SEG001", "severity": "error", "file": "samples/bad/846_bad.edi",
     "segment": 4, "segment_id": "BIA", "message": "BIA03 is mandatory but empty"}
  ]
}
```

`segment` is the 1-based position of the segment in its file. It is `0` for a finding about the whole file.

## Commands and options

`node bin/cli.js [options] PATH...` validates files and folders (`.edi`, `.x12`, `.txt`, `.dat` inside folders). `node bin/cli.js demo` validates the `samples` folder and prints the same report as the original run on that folder.

- `--format text|json`: report format (default `text`).
- `--list-rules`: print the rule catalog. With `--rules-config`, it shows the effective severity, or `off`.
- `--rules-config JSON`: turn a rule off, change its severity, or set the options of `QTY002` (`mode`) and `QTY004` (`count`). An unknown rule ID, key, or value gives exit code 2.
- `--codes-config JSON`: add or replace codes in the lists `UOM`, `N101`, and `BIA01`.
- `--max-bytes N`: refuse a file larger than N bytes (default 52428800). An N below 1 gives exit code 2.
- `-o FILE`: write the report to a UTF-8 file in place of stdout.

## Rules

| ID | Severity | Check |
|----|----------|-------|
| ENV001 | error | ISA header is missing or is not the fixed 106-character length. |
| ENV002 | error | ISA13 interchange control number does not match IEA02. |
| ENV003 | error | IEA01 does not equal the number of functional groups. |
| ENV004 | error | GS06 group control number does not match GE02. |
| ENV005 | error | GE01 does not equal the number of transaction sets in the group. |
| ENV006 | error | ST02 transaction set control number does not match SE02. |
| ENV007 | error | SE01 does not equal the number of segments from ST to SE. |
| ENV008 | error | A trailer is missing or a segment is outside its envelope. |
| ENV009 | error | The same ISA13 is used by more than one interchange (across all input files). |
| SEG001 | error | A mandatory element is empty. |
| SEG002 | error | A segment has fewer elements than its minimum. |
| SEG003 | error | A numeric element does not hold a number. |
| TXN001 | error | A mandatory segment is missing from the transaction set. |
| TXN002 | warning | The transaction set type is not supported; only envelope checks apply. |
| DUP001 | error | The same order, report, or adjustment number is sent in more than one transaction set (across all input files). |
| QTY001 | error | Sum of line quantities does not equal the total (940, 945, 846, 856, 944). |
| QTY002 | error | 945 W12: ordered minus shipped does not equal W1204. |
| QTY003 | error | 846 CTT01 does not equal the number of LIN loops. |
| QTY004 | error | 856 CTT01 does not equal the number of HL segments. |
| QTY005 | warning | 856 SN102 or 944 W0701 quantity is zero or negative. |
| HL001 | error | 856 HL01 is not in sequence from 1, or HL02 names a parent HL that does not come before it. |
| COD001 | error | A coded element holds a value that is not in its code list. |
| DAT001 | error | A date element is not a real calendar date, or a time element is not HHMM or HHMMSS. |
| LEN001 | warning | An element is shorter or longer than its length limits. |
| ORD001 | error | A segment is out of order in its transaction set (one finding per set). |
| HL002 | error | 856 HL03 levels do not follow the order S, O, P, I down the parent chain. |
| QTY006 | warning | 947 W19 quantity is zero, or its sign conflicts with the adjustment reason. |

Document keys for DUP001: 940 W0502, 945 W0602, 846 BIA03, 947 W1502, 856 BSN02, 944 W1703. A 940 and a 945 for the same order are not duplicates; the key includes the set type. The layout is a synthetic 4010-style layout. This tool makes no claim about 5010 or later releases. The code lists are a small starter set, not a copy of an X12 code list.

## Design notes

- Delimiters come from the ISA header: the element separator is character 4, and the component separator and segment terminator follow the 16th element separator.
- The rule catalog and the segment, length, and order tables are plain data in `src/rules.js` and `src/codes.js`. The checks in `src/validator.js` read these tables.
- Quantities use exact decimal arithmetic (`src/decimal.js`, a small BigInt-based type), so `15` and `15.0` compare equal and there is no float rounding. Messages print numbers in the same text form as the original, for example `15.0` stays `15.0`.
- If a quantity element is not a number, the total check for that set is skipped; SEG003 already reports the bad value.
- Duplicate checks (ENV009, DUP001) run across all files in one call, so pass a whole day's folder to find a resend.
- Findings of one file are in segment order, then in the order in which the checks run. This matches the original.
- JSON output escapes non-ASCII characters, like the Python `json.dumps` default, so the bytes match the golden files.
- Tests: golden cases made by the original (`golden/`), one or more tests per rule ID with a coverage test, and input tests for exit codes. CommonJS, Node built-in test runner, no dependencies.

## Differences from the original

Left out of this port:

- Commands `ack` (997 acknowledgment), `explain`, and `diff`. They print a message and exit 2.
- Report formats `junit`, `html`, and `sarif`. `--format` accepts `text` and `json` only.
- The explain recipes, the sample generator `tools/make_samples.py`, and the `builder` module (the tests have their own builder in `test/helpers.js`).

Ported with a different shape:

- The original reads a file in 64 KB blocks. The port reads the whole file; `--max-bytes` still limits the size. The segments and positions are the same.
- `demo` is new. It runs the original `samples` run from the project folder and exits 0 (the original run of `samples` exits 1 because the bad samples hold errors).
- Error text on stderr for an unreadable or invalid config file differs from the Python text. The exit code is the same (2).
- The word `demo` is a command only in the first position, like `ack` in the original. To validate a file with that name, write `./demo`.
- Character classes use ASCII digits. Python also treats other Unicode digits as digits.

All 27 rule IDs, conditions, messages, rounding, and exit codes are ported. A differential run of 2,500 random mutations of the sample files (18,786 findings) gave the same findings in the original and in the port. That run is not part of the repository.

## Limits

- Supports 940, 945, 846, 947, 856, and 944 only, in a 4010-style layout. Other sets get envelope checks and a TXN002 warning.
- The element tables cover the segments used for keys and quantities. It is not a full X12 implementation guide check.
- Segment order (ORD001) ranks whole loops. It does not check the order inside one loop.
- QTY002 offers three sign modes. A partner that sends another formula needs QTY002 turned off.
- Repetition separators (ISA11 in 5010) and binary segments are not handled.
- The port holds the whole file and all parsed segments in memory.

All data is synthetic. Names such as "Acme Distribution", "DEMO-1001", and "DEMO-SKU-A" are fake and do not refer to any real company, order, or product.

## License

MIT. See [LICENSE](LICENSE).
