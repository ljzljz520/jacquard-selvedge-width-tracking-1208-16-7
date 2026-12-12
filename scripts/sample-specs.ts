import { patternRuns, runsLength, TapeWriter } from '../src/core/encode.ts';
import { crc32, RECORD } from '../src/core/encode.ts';

/** A high-level spec that both the tape writer and the hand-check oracle consume. */
export interface SampleWeftSpec {
  weft: number;
  origStart: number;
  origCount: number;
  runs: { len: number; value: number }[];
  taggedRevisionId: number;
  flags: number;
}

export interface SampleRevisionSpec {
  revisionId: number;
  seq: number;
  atWeft: number;
  atNeedle: number;
  needleBed: number;
  leftWaste: number;
  rightWaste: number;
  supersedes: number;
  flags: number;
  note: string;
}

export interface SampleMeasurementSpec {
  weft: number;
  atNeedle: number;
  leftWaste: number;
  rightWaste: number;
  measuredWidthTenthMm: number;
  flags: number;
  note: string;
}

export interface SampleGapSpec {
  startWeft: number;
  missingWefts: number;
  reason: string;
}

export interface SampleSpec {
  name: string;
  notes: string;
  header: { totalWefts: number; needleBed: number; needlePitchTenthMm: number; weftPitchTenthMm: number };
  revisions: SampleRevisionSpec[];
  wefts: SampleWeftSpec[];
  measurements: SampleMeasurementSpec[];
  hand: {
    label: string;
    measuredWidthTenthMm: number;
    measuredLengthTenthMm: number;
    measuredLeftSelvageTenthMm: number;
    measuredRightSelvageTenthMm: number;
    reportedWefts: number;
    note: string;
  } | null;
  gaps: SampleGapSpec[];
}

/**
 * Encode a tape in stream order: each revision is written immediately before the weft it
 * first governs, measurements/gaps at their weft position, so a mid-tape width change really
 * arrives mid-stream (and can be paused on while its record is still incomplete).
 */
export function buildTape(spec: SampleSpec): Uint8Array {
  const w = new TapeWriter({
    header: spec.header,
    meta: { name: spec.name, notes: spec.notes, createdUnix: 1765468800 },
  });
  const revisions = [...spec.revisions].sort((a, b) => a.atWeft - b.atWeft);
  const measurements = [...spec.measurements].sort((a, b) => a.weft - b.weft);
  const gaps = [...spec.gaps].sort((a, b) => a.startWeft - b.startWeft);
  let ri = 0;
  let mi = 0;
  let gi = 0;
  for (const weft of spec.wefts) {
    while (ri < revisions.length && revisions[ri]!.atWeft <= weft.weft) w.revision(revisions[ri++]!);
    while (gi < gaps.length && gaps[gi]!.startWeft <= weft.weft) w.gap(gaps[gi++]!);
    while (mi < measurements.length && measurements[mi]!.weft <= weft.weft) w.measurement(measurements[mi++]!);
    w.weft(weft);
  }
  for (; ri < revisions.length; ri++) w.revision(revisions[ri]!);
  for (; gi < gaps.length; gi++) w.gap(gaps[gi]!);
  for (; mi < measurements.length; mi++) w.measurement(measurements[mi]!);
  if (spec.hand) w.hand(spec.hand);
  return w.finish();
}

export interface GenOptions {
  seed?: number;
}

/**
 * Asymmetric waste edges that narrow partway through (收幅), with a mid-stream
 * face revision that supersedes the initial one. Weft records carry the *revision
 * that was in force when they were cut*, so many are tagged with the old id even
 * though the newer revision governs them — that is the "old straggler" case.
 */
export function makeAsymmetricNarrowingSample(seed = 20261212): SampleSpec {
  const pitchN = 3; // 0.3mm per needle
  const pitchW = 12; // 1.2mm per weft
  const needleBed = 420;
  const totalWefts = 180;
  const rev1: SampleRevisionSpec = {
    revisionId: 1,
    seq: 10,
    atWeft: 0,
    atNeedle: 0,
    needleBed,
    leftWaste: 48, // 144 tenth-mm
    rightWaste: 30, // 90 tenth-mm
    supersedes: 0,
    flags: 1,
    note: '首版：左废边宽、右废边窄',
  };
  // Face revision delivered mid-stream: bed narrows, both edges re-trimmed.
  const rev2: SampleRevisionSpec = {
    revisionId: 2,
    seq: 20,
    atWeft: 96,
    atNeedle: 120,
    needleBed: 360,
    leftWaste: 36, // 108 tenth-mm
    rightWaste: 52, // 156 tenth-mm
    supersedes: 1,
    flags: 3,
    note: '中途收幅：针床 420→360，左右废边重定',
  };

  const wefts: SampleWeftSpec[] = [];
  for (let i = 0; i < totalWefts; i++) {
    const weft = i + 1;
    let revisionTag: number;
    let start: number;
    let count: number;
    let flags = 0;
    if (weft <= 96) {
      revisionTag = 1;
      start = 0;
      count = needleBed;
    } else if (weft <= 112) {
      // transitional wefts still written against the wide bed (old stragglers)
      revisionTag = 1;
      start = 0;
      count = needleBed;
      flags = 0x2;
    } else {
      revisionTag = 2;
      start = 30;
      count = 330;
    }
    const runs = patternRuns(count, seed + weft * 7919, 0.8, 3);
    if (runsLength(runs) !== count) throw new Error(`weft ${weft} run length mismatch`);
    wefts.push({ weft, origStart: start, origCount: count, runs, taggedRevisionId: revisionTag, flags });
  }

  // measurements recorded at the face point where scroll & ruler coincide
  const measurements: SampleMeasurementSpec[] = [
    { weft: 40, atNeedle: 40, leftWaste: 48, rightWaste: 30, measuredWidthTenthMm: (needleBed - 48 - 30) * pitchN, flags: 1, note: '前段例行宽检' },
    { weft: 96, atNeedle: 120, leftWaste: 36, rightWaste: 52, measuredWidthTenthMm: (rev2.needleBed - 36 - 52) * pitchN, flags: 3, note: '收幅生效点：滚动与丈量同处' },
    { weft: 150, atNeedle: 130, leftWaste: 36, rightWaste: 52, measuredWidthTenthMm: (rev2.needleBed - 36 - 52) * pitchN, flags: 3, note: '后段复核' },
  ];
  return {
    name: '无题·废边不等收幅样带',
    notes: '左48/右30 起织，纬96处收幅为针床360、左36/右52；含旧版落单纬段。',
    header: { totalWefts, needleBed, needlePitchTenthMm: pitchN, weftPitchTenthMm: pitchW },
    revisions: [rev1, rev2],
    wefts,
    measurements,
    hand: null,
    gaps: [],
  };
}

/**
 * Physical swatch #1: clean, symmetric-ish tape with a hand measurement that
 * matches what the tool should display, measure and claim.
 */
export function makeHandSampleA(): SampleSpec {
  const pitchN = 3;
  const pitchW = 12;
  const needleBed = 400;
  const totalWefts = 120;
  const rev: SampleRevisionSpec = {
    revisionId: 1,
    seq: 1,
    atWeft: 0,
    atNeedle: 0,
    needleBed,
    leftWaste: 40, // 120 tenth-mm
    rightWaste: 34, // 102 tenth-mm
    supersedes: 0,
    flags: 1,
    note: '手量样A：左40/右34',
  };
  const wefts: SampleWeftSpec[] = [];
  for (let i = 0; i < totalWefts; i++) {
    const runs = patternRuns(needleBed, 9001 + i * 104729, 0.85, 4);
    if (runsLength(runs) !== needleBed) throw new Error(`weft ${i + 1} run length mismatch`);
    wefts.push({ weft: i + 1, origStart: 0, origCount: needleBed, runs, taggedRevisionId: 1, flags: 0 });
  }
  const net = needleBed - rev.leftWaste - rev.rightWaste;
  const length = totalWefts * pitchW;
  return {
    name: '手量样A·等高废边',
    notes: '整带同宽，手量三处。',
    header: { totalWefts, needleBed, needlePitchTenthMm: pitchN, weftPitchTenthMm: pitchW },
    revisions: [rev],
    wefts,
    measurements: [
      { weft: 60, atNeedle: 20, leftWaste: 40, rightWaste: 34, measuredWidthTenthMm: net * pitchN, flags: 1, note: '中段宽检' },
    ],
    hand: {
      label: '样A',
      measuredWidthTenthMm: net * pitchN,
      measuredLengthTenthMm: length,
      measuredLeftSelvageTenthMm: rev.leftWaste * pitchN,
      measuredRightSelvageTenthMm: rev.rightWaste * pitchN,
      reportedWefts: totalWefts,
      note: '尺量：净幅、左右废边、全长达标',
    },
    gaps: [],
  };
}

/**
 * Physical swatch #2: a clean, constant-width tape that *narrows partway* with asymmetric
 * waste edges. Carries its own hand-measured figures so display / measurement / claimable
 * length can all be cross-checked against the real swatch.
 */
export function makeHandSampleB(): SampleSpec {
  const pitchN = 3;
  const pitchW = 12;
  const needleBed = 360;
  const totalWefts = 96;
  const rev1: SampleRevisionSpec = {
    revisionId: 1,
    seq: 1,
    atWeft: 0,
    atNeedle: 0,
    needleBed,
    leftWaste: 30, // 90 tenth-mm
    rightWaste: 44, // 132 tenth-mm
    supersedes: 0,
    flags: 1,
    note: '手量样B上段：左30/右44',
  };
  const rev2: SampleRevisionSpec = {
    revisionId: 2,
    seq: 2,
    atWeft: 60,
    atNeedle: 0,
    needleBed: 300,
    leftWaste: 40, // 120 tenth-mm
    rightWaste: 26, // 78 tenth-mm
    supersedes: 1,
    flags: 3,
    note: '手量样B下段收幅：针床360→300、左40/右26',
  };
  const wefts: SampleWeftSpec[] = [];
  for (let i = 0; i < totalWefts; i++) {
    const weft = i + 1;
    const wide = weft <= 60;
    const runs = patternRuns(wide ? needleBed : rev2.needleBed, 5150 + i * 6151, 0.84, 4);
    if (runsLength(runs) !== (wide ? needleBed : rev2.needleBed)) throw new Error(`weft ${weft} run mismatch`);
    wefts.push({
      weft,
      origStart: 0,
      origCount: wide ? needleBed : rev2.needleBed,
      runs,
      taggedRevisionId: wide ? 1 : 2,
      flags: 0,
    });
  }
  const net = rev2.needleBed - rev2.leftWaste - rev2.rightWaste;
  return {
    name: '手量样B·收幅',
    notes: '两段等宽后收幅，手量按收幅后净幅与全长。',
    header: { totalWefts, needleBed, needlePitchTenthMm: pitchN, weftPitchTenthMm: pitchW },
    revisions: [rev1, rev2],
    wefts,
    measurements: [
      { weft: 30, atNeedle: 0, leftWaste: 30, rightWaste: 44, measuredWidthTenthMm: (needleBed - 30 - 44) * pitchN, flags: 1, note: '上段宽检' },
      { weft: 80, atNeedle: 0, leftWaste: 40, rightWaste: 26, measuredWidthTenthMm: net * pitchN, flags: 3, note: '收幅后宽检' },
    ],
    hand: {
      label: '样B',
      measuredWidthTenthMm: net * pitchN,
      measuredLengthTenthMm: totalWefts * pitchW,
      measuredLeftSelvageTenthMm: rev2.leftWaste * pitchN,
      measuredRightSelvageTenthMm: rev2.rightWaste * pitchN,
      reportedWefts: totalWefts,
      note: '尺量：收幅后净幅、废边、全长；上段另量宽核对',
    },
    gaps: [],
  };
}

/**
 * Real legacy sample: an old report with one stretch missing (缺报一段). Uses the
 * asymmetric narrowing base, drops 16 consecutive wefts, and carries a GAP record plus a
 * hand measurement of the *present* physical specimen.
 */
export function makeLegacyGapSample(): SampleSpec {
  const base = makeAsymmetricNarrowingSample(424242);
  const gapStart = 120;
  const gapMissing = 16;
  const present: SampleWeftSpec[] = [];
  let reported = 0;
  for (let i = 0; i < base.wefts.length; i++) {
    const weft = i + 1;
    if (weft >= gapStart && weft < gapStart + gapMissing) continue;
    present.push(base.wefts[i]!);
    reported++;
  }
  const pitchN = base.header.needlePitchTenthMm;
  const pitchW = base.header.weftPitchTenthMm;
  const rev2 = base.revisions[1]!;
  const net = rev2.needleBed - rev2.leftWaste - rev2.rightWaste;
  const claimableWefts = base.header.totalWefts - gapMissing;
  return {
    ...base,
    name: '旧样·收幅缺报一段',
    notes: '旧报告缺报16纬（纬120–135）；现存段按各自有效净幅裁，缺段不计可领长度。',
    wefts: present,
    gaps: [{ startWeft: gapStart, missingWefts: gapMissing, reason: '缺报一段' }],
    hand: {
      label: '旧样',
      measuredWidthTenthMm: net * pitchN,
      measuredLengthTenthMm: claimableWefts * pitchW,
      measuredLeftSelvageTenthMm: rev2.leftWaste * pitchN,
      measuredRightSelvageTenthMm: rev2.rightWaste * pitchN,
      reportedWefts: reported,
      note: '尺量：收幅后净幅、废边、现存可领长度',
    },
  };
}

/** Raw diagnostic: dump a tape's record boundaries, used by tests and the fixture CLI. */
export function scanRecords(bytes: Uint8Array): { type: number; offset: number; length: number; crcOk: boolean }[] {
  const out: { type: number; offset: number; length: number; crcOk: boolean }[] = [];
  let p = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (p < bytes.length) {
    const type = bytes[p]!;
    const len = view.getUint32(p + 1, true);
    const payload = bytes.subarray(p + 5, p + 5 + len);
    const stored = view.getUint32(p + 5 + len, true);
    out.push({ type, offset: p, length: 5 + len + 4, crcOk: crc32(payload) === stored });
    p += 5 + len + 4;
    if (type === RECORD.END) break;
  }
  return out;
}

export function countRecordTypes(bytes: Uint8Array): Record<string, number> {
  const names: Record<number, string> = {
    [RECORD.HEADER]: 'header',
    [RECORD.META]: 'meta',
    [RECORD.REVISION]: 'revision',
    [RECORD.WEFT]: 'weft',
    [RECORD.MEASUREMENT]: 'measurement',
    [RECORD.HAND]: 'hand',
    [RECORD.GAP]: 'gap',
    [RECORD.END]: 'end',
  };
  const counts: Record<string, number> = {};
  for (const r of scanRecords(bytes)) {
    const n = names[r.type] ?? `0x${r.type.toString(16)}`;
    counts[n] = (counts[n] ?? 0) + 1;
  }
  return counts;
}
