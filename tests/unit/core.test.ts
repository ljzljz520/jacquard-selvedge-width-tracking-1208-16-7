import { describe, expect, it } from 'vitest';
import { TapeParser } from '../../src/core/parser.ts';
import {
  buildTape,
  makeAsymmetricNarrowingSample,
  makeHandSampleA,
  makeHandSampleB,
  makeLegacyGapSample,
  scanRecords,
} from '../../scripts/sample-specs.ts';
import { RECORD } from '../../src/core/encode.ts';
import {
  changeSequence,
  claimableLengthTenthMm,
  consistencyReport,
  coordinateTable,
  cutSegments,
  explainParsed,
  netToOrig,
  origToNet,
  revisionSemantics,
  sortRevisions,
  weftViews,
} from '../../src/core/analysis.ts';
import type { ParsedTape } from '../../src/core/types.ts';

function parseAll(bytes: Uint8Array, chunk = bytes.length): ParsedTape {
  const p = new TapeParser();
  for (let i = 0; i < bytes.length; i += chunk) p.push(bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  return p.finish();
}

const asym = buildTape(makeAsymmetricNarrowingSample());
const handA = buildTape(makeHandSampleA());
const handB = buildTape(makeHandSampleB());
const legacyGap = buildTape(makeLegacyGapSample());

function lastCommittedWidth(parsed: ParsedTape, weft = 1): number | null {
  const sorted = sortRevisions(parsed.revisions);
  const sem = revisionSemantics(sorted, parsed.header.needlePitchTenthMm);
  let eff = null as (typeof sem)[number] | null;
  for (const s of sem) if (s.atWeft <= weft) eff = s;
  return eff ? eff.netWidthNeedles * parsed.header.needlePitchTenthMm : null;
}

describe('tape format + parser', () => {
  it('round-trips every record through whole-buffer and chunked feeding', () => {
    const a = parseAll(asym, asym.length);
    const b = parseAll(asym, 7);
    const c = parseAll(asym, 1);
    for (const p of [a, b, c]) {
      expect(p.complete).toBe(true);
      expect(p.wefts.size).toBe(180);
      expect(p.revisions).toHaveLength(2);
      expect(p.bytesConsumed).toBe(asym.length);
    }
    expect([...c.wefts.keys()].sort((x, y) => x - y)).toEqual([...a.wefts.keys()].sort((x, y) => x - y));
  });

  it('rejects a corrupted record via CRC and stops applying later records', () => {
    const corrupt = asym.slice();
    const revRecord = scanRecords(asym).find((r) => r.type === RECORD.REVISION)!;
    corrupt[revRecord.offset + 8] = (corrupt[revRecord.offset + 8] ?? 0) ^ 0xff;
    const p = new TapeParser();
    expect(() => {
      p.push(corrupt);
      p.finish();
    }).toThrow(/crc mismatch/);
    expect(p.parsed.revisions).toHaveLength(0);
  });

  it('does not apply a truncated final record', () => {
    const truncated = asym.subarray(0, asym.length - 3);
    const p = new TapeParser();
    p.push(truncated);
    expect(p.parsed.complete).toBe(false);
    expect(() => p.finish()).toThrow(/trailing/);
  });
});

describe('byte-split pause/resume invariant', () => {
  // The core requirement: split the stream at EVERY byte position, pause, and read the
  // width. The new revision's fields must never leak partially; until its record is fully
  // received the last valid width must be used.
  it('exposes only whole-committed revisions at every split point (asymmetric sample)', () => {
    // A compact tape with the same structure keeps the exhaustive single-byte scan fast.
    const compactSpec = makeAsymmetricNarrowingSample();
    compactSpec.header.totalWefts = 12;
    compactSpec.wefts = compactSpec.wefts.slice(0, 12);
    compactSpec.measurements = [];
    const bytes = buildTape(compactSpec);
    const revOffsets = scanRecords(bytes)
      .filter((r) => r.type === RECORD.REVISION)
      .map((r) => ({ start: r.offset, end: r.offset + r.length }));
    expect(revOffsets).toHaveLength(2);

    const full = parseAll(bytes);
    const rev1Width = (420 - 48 - 30) * 3;
    const p = new TapeParser();
    for (let split = 0; split < bytes.length; split++) {
      // feed one more byte, then "pause" and inspect
      p.pushByte(bytes[split]!);
      const parsed = p.parsedSoFar;
      const width = lastCommittedWidth(parsed);
      const inSecondRev = split >= revOffsets[1]!.start && split < revOffsets[1]!.end - 1;
      if (inSecondRev) {
        expect(parsed.revisions.length, `split ${split} inside rev2 must not commit it`).toBe(1);
        expect(width).toBe(rev1Width);
      }
      if (parsed.revisions.length === 1) expect(width).toBe(rev1Width);
      if (parsed.revisions.length === 0) expect(width).toBeNull();
      // whatever is committed is a prefix of the full revision list
      expect(parsed.revisions.map((r) => r.revisionId)).toEqual(
        full.revisions.slice(0, parsed.revisions.length).map((r) => r.revisionId),
      );
    }
  });

  it('resuming from any split produces the identical final parse', () => {
    const full = parseAll(asym);
    const expectedSeq = changeSequence(full);
    for (const split of [1, 2, 5, 63, 1024, asym.length >> 1, asym.length - 1]) {
      const p = new TapeParser();
      p.push(asym.subarray(0, split));
      const mid = p.parsedSoFar;
      p.push(asym.subarray(split));
      const done = p.finish();
      expect(done.wefts.size).toBe(full.wefts.size);
      expect(changeSequence(done)).toEqual(expectedSeq);
      expect(mid.revisions.length).toBeLessThanOrEqual(full.revisions.length);
    }
  });
});

describe('change sequence + coordinate mapping', () => {
  it('reports asymmetric waste and a mid-stream narrowing with correct deltas', () => {
    const parsed = parseAll(asym);
    const seq = changeSequence(parsed);
    expect(seq).toHaveLength(2);
    expect(seq[0]).toMatchObject({ revisionId: 1, netWidthNeedles: 342, widthTenthMm: 1026, narrowing: false });
    expect(seq[1]).toMatchObject({
      revisionId: 2,
      atWeft: 96,
      netWidthNeedles: 272,
      widthTenthMm: 816,
      deltaNet: -70,
      deltaLeft: -12,
      deltaRight: 22,
      narrowing: true,
    });
  });

  it('maps orig→net and net→orig exactly for every needle in every revision', () => {
    const parsed = parseAll(asym);
    const sorted = sortRevisions(parsed.revisions);
    for (const s of revisionSemantics(sorted, parsed.header.needlePitchTenthMm)) {
      const t = coordinateTable(s);
      expect(t.netToOrig).toHaveLength(s.netWidthNeedles);
      for (let n = 0; n < s.netWidthNeedles; n++) {
        const o = netToOrig(n, s);
        expect(origToNet(o, s)).toEqual({ zone: 'net', netIndex: n });
        expect(o).toBeGreaterThanOrEqual(s.leftWaste);
        expect(o).toBeLessThan(s.needleBed - s.rightWaste);
      }
      for (let o = 0; o < s.leftWaste; o++) expect(origToNet(o, s).zone).toBe('left-waste');
      for (let o = s.needleBed - s.rightWaste; o < s.needleBed; o++) expect(origToNet(o, s).zone).toBe('right-waste');
      expect(origToNet(-1, s).zone).toBe('out-of-bed');
      expect(origToNet(s.needleBed, s).zone).toBe('out-of-bed');
    }
  });

  it('tags transitional wefts as stale under the new revision yet maps them to the new net width', () => {
    const parsed = parseAll(asym);
    const views = weftViews(parsed);
    const w100 = views.find((v) => v.weft === 100)!;
    const rec100 = parsed.wefts.get(100)!;
    expect(rec100.taggedRevisionId).toBe(1);
    expect(w100.effectiveRevisionId).toBe(2);
    expect(w100.stale).toBe(true); // record still tagged rev1 but governed by rev2
    // rev2 window is orig [36, 308); a rev1-tagged full-bed weft clips to that window
    expect(w100.netOrigSpan).toEqual({ lo: 36, hi: 307 });
    expect(w100.netSpan).toEqual({ lo: 0, hi: 271 });
  });
});

describe('cut segments use each revision\'s own net width', () => {
  it('does not translate the new width from the old net width', () => {
    const parsed = parseAll(asym);
    const segs = cutSegments(parsed);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ fromWeft: 1, toWeft: 95, weftCount: 95, revisionId: 1, netWidthNeedles: 342, widthTenthMm: 1026 });
    expect(segs[1]).toMatchObject({ fromWeft: 96, toWeft: 180, weftCount: 85, revisionId: 2, netWidthNeedles: 272, widthTenthMm: 816 });
    // naive (wrong) translation would keep 342-12-22 = 308 net needles; must not happen
    expect(segs[1]!.netWidthNeedles).not.toBe(342 - 12 - 22);
    expect(segs[1]!.widthTenthMm).toBe(816);
    expect(claimableLengthTenthMm(segs)).toBe(180 * 12);
  });

  it('breaks a segment at a data hole rather than spanning it', () => {
    const parsed = parseAll(legacyGap);
    const segs = cutSegments(parsed);
    expect(segs.map((s) => [s.fromWeft, s.toWeft])).toEqual([
      [1, 95],
      [96, 119],
      [136, 180],
    ]);
    expect(claimableLengthTenthMm(segs)).toBe((180 - 16) * 12);
  });
});

describe('consistency against hand-measured swatches', () => {
  it('hand sample A: display, measurement and claimable length all agree', () => {
    const rep = consistencyReport(parseAll(handA));
    expect(rep.pass).toBe(true);
    expect(rep.rows.every((r) => r.pass)).toBe(true);
  });

  it('hand sample B (constant width then narrowing): all rows agree', () => {
    const rep = consistencyReport(parseAll(handB));
    expect(rep.pass).toBe(true);
    const claim = rep.rows.find((r) => r.key === 'claim-length')!;
    expect(claim.displayValue).toBe(96 * 12);
    expect(claim.measuredValue).toBe(96 * 12);
  });

  it('legacy sample (narrowing + reported-missing stretch): all rows agree', () => {
    const rep = consistencyReport(parseAll(legacyGap));
    expect(rep.pass).toBe(true);
    const claim = rep.rows.find((r) => r.key === 'claim-length')!;
    expect(claim.displayValue).toBe((180 - 16) * 12);
    expect(claim.measuredValue).toBe((180 - 16) * 12);
  });

  it('detects a physical swatch that disagrees with the tape', () => {
    const spec = makeHandSampleA();
    spec.hand!.measuredWidthTenthMm -= 40; // 4mm off
    const rep = consistencyReport(parseAll(buildTape(spec)));
    expect(rep.pass).toBe(false);
    expect(rep.rows.find((r) => r.key === 'net-width')!.pass).toBe(false);
  });
});

describe('explanation fidelity', () => {
  it('reports full structural fidelity on all fixtures', () => {
    for (const bytes of [asym, handA, handB, legacyGap]) {
      const ex = explainParsed(parseAll(bytes));
      expect(ex.fidelity).toEqual({ needlesRoundTrip: true, runLengthsMatch: true, weftsMonotonic: true });
    }
  });
});
