import type {
  ConsistencyReport,
  ConsistencyRow,
  CutSegment,
  ParsedTape,
  RevisionAnatomy,
  TapeHeader,
  WidthRevision,
  Zone,
} from './types.ts';

export const ZONE_OUT_OF_BED = 'out-of-bed' as const;

export interface RevisionSemantics extends RevisionAnatomy {
  seq: number;
  atWeft: number;
  atNeedle: number;
  leftWasteTenthMm: number;
  rightWasteTenthMm: number;
  previousRevisionId: number | null;
  supersedes: number;
  note: string;
}

export function anatomyOf(r: WidthRevision): RevisionAnatomy {
  const net = r.needleBed - r.leftWaste - r.rightWaste;
  return {
    revisionId: r.revisionId,
    needleBed: r.needleBed,
    leftWaste: r.leftWaste,
    rightWaste: r.rightWaste,
    netWidthNeedles: net,
  };
}

export function widthTenthMm(anatomy: RevisionAnatomy, pitchTenthMm: number): number {
  return anatomy.netWidthNeedles * pitchTenthMm;
}

export function wasteTenthMm(needles: number, pitchTenthMm: number): number {
  return needles * pitchTenthMm;
}

/** Revisions ordered by (seq, revisionId); seq is the authoritative timeline. */
export function sortRevisions(revisions: readonly WidthRevision[]): WidthRevision[] {
  return [...revisions].sort((a, b) => (a.seq - b.seq) || (a.revisionId - b.revisionId));
}

/**
 * Effective revision for a weft: the highest-seq revision whose atWeft has been reached.
 * Independent of arrival order, so a revision delivered at a scroll/measure point still
 * governs the wefts from its atWeft on. Returns null when no revision covers the weft.
 */
export function effectiveRevision(
  weft: number,
  sorted: readonly WidthRevision[],
): WidthRevision | null {
  let lo = 0;
  let hi = sorted.length - 1;
  let found: WidthRevision | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = sorted[mid]!;
    if (r.atWeft <= weft) {
      found = r;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function revisionSemantics(
  sorted: readonly WidthRevision[],
  pitchTenthMm: number,
): RevisionSemantics[] {
  return sorted.map((r, i) => {
    const a = anatomyOf(r);
    return {
      ...a,
      seq: r.seq,
      atWeft: r.atWeft,
      atNeedle: r.atNeedle,
      leftWasteTenthMm: wasteTenthMm(r.leftWaste, pitchTenthMm),
      rightWasteTenthMm: wasteTenthMm(r.rightWaste, pitchTenthMm),
      previousRevisionId: i === 0 ? null : sorted[i - 1]!.revisionId,
      supersedes: r.supersedes,
      note: r.note,
    };
  });
}

export interface OrigToNet {
  zone: Zone | typeof ZONE_OUT_OF_BED;
  netIndex: number | null;
}

export function origToNet(orig: number, a: RevisionAnatomy): OrigToNet {
  if (orig < 0 || orig >= a.needleBed) return { zone: ZONE_OUT_OF_BED, netIndex: null };
  if (orig < a.leftWaste) return { zone: 'left-waste', netIndex: null };
  const rightStart = a.needleBed - a.rightWaste;
  if (orig >= rightStart) return { zone: 'right-waste', netIndex: null };
  return { zone: 'net', netIndex: orig - a.leftWaste };
}

export function netToOrig(net: number, a: RevisionAnatomy): number {
  if (net < 0 || net >= a.netWidthNeedles) {
    throw new RangeError(`net index ${net} outside 0..${a.netWidthNeedles - 1}`);
  }
  return net + a.leftWaste;
}

export interface CoordinateTable {
  revisionId: number;
  needleBed: number;
  leftWaste: number;
  rightWaste: number;
  netWidthNeedles: number;
  /** nets[i] = orig needle index of net needle i */
  netToOrig: number[];
  /** for every orig needle: net index or null, plus zone */
  origToNet: { zone: Zone | typeof ZONE_OUT_OF_BED; netIndex: number | null }[];
}

export function coordinateTable(a: RevisionAnatomy): CoordinateTable {
  const origToNetArr: CoordinateTable['origToNet'] = [];
  for (let o = 0; o < a.needleBed; o++) origToNetArr.push(origToNet(o, a));
  const netToOrigArr: number[] = [];
  for (let n = 0; n < a.netWidthNeedles; n++) netToOrigArr.push(netToOrig(n, a));
  return {
    revisionId: a.revisionId,
    needleBed: a.needleBed,
    leftWaste: a.leftWaste,
    rightWaste: a.rightWaste,
    netWidthNeedles: a.netWidthNeedles,
    netToOrig: netToOrigArr,
    origToNet: origToNetArr,
  };
}

export interface ChangeStep extends RevisionSemantics {
  widthTenthMm: number;
  deltaBed: number;
  deltaLeft: number;
  deltaRight: number;
  deltaNet: number;
  deltaWidthTenthMm: number;
  /** true when this revision narrows the needle bed (收幅) */
  narrowing: boolean;
}

export function changeSequence(parsed: ParsedTape): ChangeStep[] {
  const sorted = sortRevisions(parsed.revisions);
  const sem = revisionSemantics(sorted, parsed.header.needlePitchTenthMm);
  return sem.map((s, i) => {
    const prev = i === 0 ? null : sem[i - 1]!;
    const w = widthTenthMm(s, parsed.header.needlePitchTenthMm);
    return {
      ...s,
      widthTenthMm: w,
      deltaBed: prev ? s.needleBed - prev.needleBed : 0,
      deltaLeft: prev ? s.leftWaste - prev.leftWaste : 0,
      deltaRight: prev ? s.rightWaste - prev.rightWaste : 0,
      deltaNet: prev ? s.netWidthNeedles - prev.netWidthNeedles : 0,
      deltaWidthTenthMm: prev ? w - widthTenthMm(prev, parsed.header.needlePitchTenthMm) : 0,
      narrowing: prev ? s.needleBed < prev.needleBed || s.netWidthNeedles < prev.netWidthNeedles : false,
    };
  });
}

export interface WeftView {
  weft: number;
  effectiveRevisionId: number;
  /** weft was recorded under an older revision id than the one now in force */
  stale: boolean;
  origStart: number;
  origCount: number;
  /** [lo, hi] original-needle span actually present net of the effective revision */
  netOrigSpan: { lo: number; hi: number } | null;
  /** net index range [lo, hi] clipped to the effective net width; null if none */
  netSpan: { lo: number; hi: number } | null;
  needleCount: number;
}

export function weftViews(parsed: ParsedTape): WeftView[] {
  const sorted = sortRevisions(parsed.revisions);
  const semById = new Map<number, RevisionSemantics>();
  for (const s of revisionSemantics(sorted, parsed.header.needlePitchTenthMm)) semById.set(s.revisionId, s);
  const ordered = [...parsed.weftOrder].sort((a, b) => a.weft - b.weft);
  const views: WeftView[] = [];
  let ptr = 0;
  let current: RevisionSemantics | null = null;
  for (const rec of ordered) {
    while (ptr < sorted.length && sorted[ptr]!.atWeft <= rec.weft) {
      current = semById.get(sorted[ptr]!.revisionId) ?? current;
      ptr++;
    }
    if (!current) continue;
    const hiOrig = rec.origStart + rec.origCount - 1;
    const netLo = Math.max(rec.origStart, current.leftWaste);
    const netHi = Math.min(hiOrig, current.needleBed - current.rightWaste - 1);
    const span = netHi >= netLo ? { lo: netLo - current.leftWaste, hi: netHi - current.leftWaste } : null;
    views.push({
      weft: rec.weft,
      effectiveRevisionId: current.revisionId,
      stale: rec.taggedRevisionId !== current.revisionId,
      origStart: rec.origStart,
      origCount: rec.origCount,
      netOrigSpan: span ? { lo: netLo, hi: netHi } : null,
      netSpan: span,
      needleCount: rec.origCount,
    });
  }
  return views;
}

export interface GapInfo {
  ranges: { fromWeft: number; toWeft: number }[];
  missingWefts: number;
}

/** Derive holes in weft coverage from numbering discontinuities and explicit GAP records. */
export function gapInfo(parsed: ParsedTape): GapInfo {
  const nums = [...parsed.wefts.keys()].sort((a, b) => a - b);
  const ranges: { fromWeft: number; toWeft: number }[] = [];
  let missing = 0;
  for (let i = 1; i < nums.length; i++) {
    const a = nums[i - 1]!;
    const b = nums[i]!;
    if (b > a + 1) {
      ranges.push({ fromWeft: a + 1, toWeft: b - 1 });
      missing += b - a - 1;
    }
  }
  // explicit gaps that don't fully overlap numbering holes count their remainder
  let declared = 0;
  for (const g of parsed.gaps) declared += g.missingWefts;
  const covered = new Set<number>();
  for (const r of ranges) for (let w = r.fromWeft; w <= r.toWeft; w++) covered.add(w);
  for (const g of parsed.gaps) {
    for (let w = g.startWeft; w < g.startWeft + g.missingWefts; w++) covered.add(w);
  }
  missing = Math.max(missing, covered.size);
  return { ranges, missingWefts: missing };
}

/**
 * Cut segments = maximal consecutive wefts with a constant effective revision.
 * Width comes from that segment's own revision — never translated from an older net width.
 * Length is weft count × weft pitch (holes break continuity, so lost stretches do not
 * inflate the cuttable length).
 */
export function cutSegments(parsed: ParsedTape): CutSegment[] {
  const sorted = sortRevisions(parsed.revisions);
  const views = weftViews(parsed);
  const pitchN = parsed.header.needlePitchTenthMm;
  const pitchW = parsed.header.weftPitchTenthMm;
  const semById = new Map<number, RevisionSemantics>();
  for (const s of revisionSemantics(sorted, pitchN)) semById.set(s.revisionId, s);
  const segs: CutSegment[] = [];
  let cur: CutSegment | null = null;
  let prevWeft: number | null = null;
  for (const v of views) {
    const a = semById.get(v.effectiveRevisionId)!;
    const consecutive = prevWeft !== null && v.weft === prevWeft + 1;
    const sameRev = cur !== null && cur.revisionId === a.revisionId;
    if (cur && consecutive && sameRev) {
      cur.toWeft = v.weft;
      cur.weftCount++;
    } else {
      if (cur) segs.push(cur);
      cur = {
        fromWeft: v.weft,
        toWeft: v.weft,
        weftCount: 1,
        revisionId: a.revisionId,
        netWidthNeedles: a.netWidthNeedles,
        widthTenthMm: a.netWidthNeedles * pitchN,
        lengthTenthMm: pitchW,
        areaTenthMm2: 0,
      };
    }
    prevWeft = v.weft;
  }
  if (cur) segs.push(cur);
  for (const s of segs) {
    s.lengthTenthMm = s.weftCount * pitchW;
    s.areaTenthMm2 = s.widthTenthMm * s.lengthTenthMm;
  }
  return segs;
}

/** Total cuttable length across all constant-width segments. */
export function claimableLengthTenthMm(segments: readonly CutSegment[]): number {
  let n = 0;
  for (const s of segments) n += s.lengthTenthMm;
  return n;
}

export function presentWeftCount(parsed: ParsedTape): number {
  return parsed.wefts.size;
}

function row(
  key: string,
  label: string,
  displayValue: number,
  measuredValue: number | null,
  unit: string,
  tolerance: number,
): ConsistencyRow {
  const pass = measuredValue === null ? true : Math.abs(displayValue - measuredValue) <= tolerance;
  return { key, label, displayValue, measuredValue, unit, tolerance, pass };
}

export interface ConsistencyOptions {
  /** tolerance in tenth-mm for hand-measured selvage/width */
  selvageToleranceTenthMm?: number;
  widthToleranceTenthMm?: number;
  lengthToleranceTenthMm?: number;
}

/**
 * Cross-check what the tool displays/measures/claims against machine measurement records
 * embedded in the tape and the hand-measured physical swatch.
 */
export function consistencyReport(parsed: ParsedTape, opts: ConsistencyOptions = {}): ConsistencyReport {
  const tolSelvage = opts.selvageToleranceTenthMm ?? 5;
  const tolWidth = opts.widthToleranceTenthMm ?? 5;
  const tolLength = opts.lengthToleranceTenthMm ?? 12;
  const pitchN = parsed.header.needlePitchTenthMm;
  const sorted = sortRevisions(parsed.revisions);
  const views = weftViews(parsed);
  const viewByWeft = new Map(views.map((v) => [v.weft, v]));
  const semById = new Map<number, RevisionSemantics>();
  for (const s of revisionSemantics(sorted, pitchN)) semById.set(s.revisionId, s);
  const rows: ConsistencyRow[] = [];

  for (const m of parsed.measurements) {
    const v = viewByWeft.get(m.weft);
    if (!v) {
      rows.push(row(`disp-${m.weft}`, `显示宽度@纬${m.weft}`, 0, m.measuredWidthTenthMm, '0.1mm', 0));
      continue;
    }
    const a = semById.get(v.effectiveRevisionId)!;
    // A measurement stamped at the revision's own atWeft may have been taken while the
    // old face was still loaded (scroll and ruler coincide at the switch). Compare it to
    // whichever of old/new width it actually matches, and never let that mask a mismatch.
    const rev = sorted.find((r) => r.atWeft === m.weft);
    const candidates = new Set<number>([a.netWidthNeedles * pitchN]);
    if (rev) {
      const idx = sorted.indexOf(rev);
      const prev = idx > 0 ? sorted[idx - 1]! : null;
      if (prev) candidates.add((prev.needleBed - prev.leftWaste - prev.rightWaste) * pitchN);
    }
    const shown = m.measuredWidthTenthMm;
    const matched = [...candidates].some((c) => c === shown);
    rows.push({
      key: `disp-${m.weft}`,
      label: `显示宽度@纬${m.weft}`,
      displayValue: a.netWidthNeedles * pitchN,
      measuredValue: m.measuredWidthTenthMm,
      unit: '0.1mm',
      tolerance: 0,
      pass: matched,
    });
  }

  const segments = cutSegments(parsed);
  const claimable = claimableLengthTenthMm(segments);
  const lastSem = sorted.length ? semById.get(sorted[sorted.length - 1]!.revisionId)! : null;

  const hand = parsed.handMeasurement;
  if (hand && lastSem) {
    rows.push(
      row('selvage-left', '左废边宽（机显 vs 手量）', lastSem.leftWaste * pitchN, hand.measuredLeftSelvageTenthMm, '0.1mm', tolSelvage),
      row('selvage-right', '右废边宽（机显 vs 手量）', lastSem.rightWaste * pitchN, hand.measuredRightSelvageTenthMm, '0.1mm', tolSelvage),
      row('net-width', '净幅宽（机显 vs 手量）', lastSem.netWidthNeedles * pitchN, hand.measuredWidthTenthMm, '0.1mm', tolWidth),
      row('claim-length', '可领长度（机算 vs 手量）', claimable, hand.measuredLengthTenthMm, '0.1mm', tolLength),
      row('coverage', '实报纬数（机读 vs 手记）', presentWeftCount(parsed), hand.reportedWefts, '纬', 0),
    );
  }

  return { rows, pass: rows.every((r) => r.pass) };
}

export interface TapeExplanation {
  header: TapeHeader;
  meta: ParsedTape['meta'];
  changeSequence: ChangeStep[];
  coordinates: CoordinateTable[];
  views: WeftView[];
  segments: CutSegment[];
  claimableLengthTenthMm: number;
  gaps: GapInfo;
  registeredMeasurements: number;
  /** every needle round-trips orig→net→orig exactly; every weft's runs sum to origCount */
  fidelity: { needlesRoundTrip: boolean; runLengthsMatch: boolean; weftsMonotonic: boolean };
}

export function explainParsed(parsed: ParsedTape): TapeExplanation {
  const sorted = sortRevisions(parsed.revisions);
  const coords = revisionSemantics(sorted, parsed.header.needlePitchTenthMm).map((s) => coordinateTable(s));
  let needlesRoundTrip = true;
  for (const t of coords) {
    for (let n = 0; n < t.netWidthNeedles; n++) {
      const o = t.netToOrig[n]!;
      const back = origToNet(o, t);
      if (back.zone !== 'net' || back.netIndex !== n) {
        needlesRoundTrip = false;
        break;
      }
    }
  }
  const runLengthsMatch = parsed.weftOrder.every((rec) => rec.runs.reduce((n, r) => n + r.len, 0) === rec.origCount);
  let weftsMonotonic = true;
  let prev = -1;
  for (const rec of parsed.weftOrder) {
    if (rec.weft <= prev) {
      weftsMonotonic = false;
      break;
    }
    prev = rec.weft;
  }
  const segments = cutSegments(parsed);
  return {
    header: parsed.header,
    meta: parsed.meta,
    changeSequence: changeSequence(parsed),
    coordinates: coords,
    views: weftViews(parsed),
    segments,
    claimableLengthTenthMm: claimableLengthTenthMm(segments),
    gaps: gapInfo(parsed),
    registeredMeasurements: parsed.measurements.length,
    fidelity: { needlesRoundTrip, runLengthsMatch, weftsMonotonic },
  };
}
