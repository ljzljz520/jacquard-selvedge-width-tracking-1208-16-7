import { TapeParser } from '../core/parser.ts';
import { changeSequence, consistencyReport, cutSegments, explainParsed, type GapInfo } from '../core/analysis.ts';
import type { ConsistencyReport, CutSegment, Measurement, ParsedTape } from '../core/types.ts';

export interface RevisionLite {
  revisionId: number;
  seq: number;
  atWeft: number;
  needleBed: number;
  leftWaste: number;
  rightWaste: number;
  netWidth: number;
  widthTenthMm: number;
  note: string;
}

export interface WeftLite {
  weft: number;
  effectiveRev: number;
  taggedRev: number;
  stale: boolean;
  origStart: number;
  origCount: number;
  netLo: number | null;
  netHi: number | null;
  runs: Int16Array;
}

export interface Totals {
  weftsTotal: number;
  weftsPresent: number;
  netWidthNeedles: number;
  widthTenthMm: number;
  needlePitchTenthMm: number;
  weftPitchTenthMm: number;
  claimableLengthTenthMm: number;
  claimableWefts: number;
  gapRanges: { fromWeft: number; toWeft: number }[];
  gapMissingWefts: number;
  segments: CutSegment[];
  consistency: ConsistencyReport;
  measurements: Measurement[];
  gaps: GapInfo;
  revisions: RevisionLite[];
  changes: ReturnType<typeof changeSequence>;
  fidelity: ReturnType<typeof explainParsed>['fidelity'];
  complete: boolean;
  bytesConsumed: number;
  bytesTotal: number;
  error: string | null;
}

export interface WorkerStart {
  type: 'start';
  bytes: Uint8Array<ArrayBuffer>;
  filename: string;
  chunkSize: number;
  /** ms between feeder steps during playback (0 = as fast as possible) */
  paceMs: number;
}

export type WorkerIn =
  | WorkerStart
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'step' }
  | { type: 'setPace'; paceMs: number }
  | { type: 'setScroll'; weft: number };

export interface ProgressState {
  type: 'progress';
  bytesFed: number;
  bytesTotal: number;
  weftsPresent: number;
  totalWefts: number;
  /** highest-seq revision committed so far (drives the live width readout) */
  latestRevisionId: number | null;
  latestNetWidthNeedles: number;
  latestWidthTenthMm: number;
  latestAtWeft: number | null;
  revisionCount: number;
  /** revision effective at the scroll position (drives the fabric view) */
  effectiveRev: number | null;
  netWidthNeedles: number;
  widthTenthMm: number;
  effectiveAtWeft: number | null;
  paused: boolean;
  running: boolean;
  complete: boolean;
  error: string | null;
  /** worker-side ms from committing the latest revision to posting the frame that shows it */
  workerLatencyMs: number | null;
}

export interface DoneState {
  type: 'done';
  totals: Totals;
  wefts: WeftLite[];
  error: string | null;
}

export type WorkerOut = ProgressState | DoneState;

const DEFAULT_CHUNK = 256;

let parser: TapeParser | null = null;
let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(0);
let fed = 0;
let paused = false;
let running = false;
let paceMs = 6;
let chunkSize = DEFAULT_CHUNK;
let timer: ReturnType<typeof setTimeout> | null = null;
let scrollWeft = 1;
let revisionCommittedAt: number | null = null;
let revisionWaitingForFrame = false;
let lastRevisionLatencyMs: number | null = null;
let pendingDone = false;

function sortedParsed(): ParsedTape {
  const p = parser!;
  const wefts = p.parsedSoFar.wefts;
  return { ...p.parsedSoFar, weftOrder: [...wefts.values()].sort((a, b) => a.weft - b.weft) };
}

function liteRevisions(): RevisionLite[] {
  if (!parser) return [];
  const seen = new Set<number>();
  const out: RevisionLite[] = [];
  for (const c of changeSequence(sortedParsed())) {
    if (seen.has(c.revisionId)) continue;
    seen.add(c.revisionId);
    out.push({
      revisionId: c.revisionId,
      seq: c.seq,
      atWeft: c.atWeft,
      needleBed: c.needleBed,
      leftWaste: c.leftWaste,
      rightWaste: c.rightWaste,
      netWidth: c.netWidthNeedles,
      widthTenthMm: c.widthTenthMm,
      note: c.note,
    });
  }
  return out;
}

function effectiveAt(weft: number): RevisionLite | null {
  let found: RevisionLite | null = null;
  for (const r of liteRevisions()) if (r.atWeft <= weft) found = r;
  return found;
}

function stopTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function emitProgress(): void {
  if (!parser) return;
  if (revisionWaitingForFrame && revisionCommittedAt !== null) {
    lastRevisionLatencyMs = performance.now() - revisionCommittedAt;
    revisionWaitingForFrame = false;
  }
  const revs = liteRevisions();
  const latest = revs.length ? revs[revs.length - 1]! : null;
  const eff = effectiveAt(scrollWeft) ?? revs[0] ?? null;
  const progress: ProgressState = {
    type: 'progress',
    bytesFed: fed,
    bytesTotal: bytes.length,
    weftsPresent: parser.parsedSoFar.wefts.size,
    totalWefts: parser.parsedSoFar.header.totalWefts,
    latestRevisionId: latest?.revisionId ?? null,
    latestNetWidthNeedles: latest?.netWidth ?? 0,
    latestWidthTenthMm: latest?.widthTenthMm ?? 0,
    latestAtWeft: latest?.atWeft ?? null,
    revisionCount: parser.parsedSoFar.revisions.length,
    effectiveRev: eff?.revisionId ?? null,
    netWidthNeedles: eff?.netWidth ?? 0,
    widthTenthMm: eff?.widthTenthMm ?? 0,
    effectiveAtWeft: eff?.atWeft ?? 0,
    paused,
    running,
    complete: parser.parsedSoFar.complete,
    error: parser.error?.message ?? null,
    workerLatencyMs: lastRevisionLatencyMs,
  };
  postMessage(progress);
}

function emitDone(error: string | null): void {
  if (!parser) return;
  const parsed = sortedParsed();
  const ex = explainParsed(parsed);
  const segs = cutSegments(parsed);
  let claimableWefts = 0;
  for (const s of segs) claimableWefts += s.weftCount;
  const last = ex.changeSequence.at(-1);
  const totals: Totals = {
    weftsTotal: parsed.header.totalWefts,
    weftsPresent: parsed.wefts.size,
    netWidthNeedles: last?.netWidthNeedles ?? 0,
    widthTenthMm: last?.widthTenthMm ?? 0,
    needlePitchTenthMm: parsed.header.needlePitchTenthMm,
    weftPitchTenthMm: parsed.header.weftPitchTenthMm,
    claimableLengthTenthMm: ex.claimableLengthTenthMm,
    claimableWefts,
    gapRanges: ex.gaps.ranges,
    gapMissingWefts: ex.gaps.missingWefts,
    segments: segs,
    consistency: consistencyReport(parsed),
    measurements: parsed.measurements,
    gaps: ex.gaps,
    revisions: liteRevisions(),
    changes: ex.changeSequence,
    fidelity: ex.fidelity,
    complete: parsed.complete,
    bytesConsumed: parsed.bytesConsumed,
    bytesTotal: bytes.length,
    error,
  };
  const lites: WeftLite[] = [];
  const transfers: ArrayBuffer[] = [];
  for (const v of ex.views) {
    const rec = parsed.wefts.get(v.weft)!;
    const runs = new Int16Array(rec.runs.length * 2);
    rec.runs.forEach((r, i) => {
      runs[i * 2] = r.len;
      runs[i * 2 + 1] = r.value;
    });
    transfers.push(runs.buffer as ArrayBuffer);
    lites.push({
      weft: v.weft,
      effectiveRev: v.effectiveRevisionId,
      taggedRev: rec.taggedRevisionId,
      stale: v.stale,
      origStart: v.origStart,
      origCount: v.origCount,
      netLo: v.netSpan?.lo ?? null,
      netHi: v.netSpan?.hi ?? null,
      runs,
    });
  }
  const done: DoneState = { type: 'done', totals, wefts: lites, error };
  postMessage(done, transfers);
}

/** Feed exactly one chunk. Returns false when playback should stop (done or aborted). */
function feedOne(): boolean {
  if (!parser) return false;
  if (fed >= bytes.length) return false;
  const end = Math.min(fed + chunkSize, bytes.length);
  const before = parser.parsedSoFar.revisions.length;
  const t0 = performance.now();
  const ok = parser.push(bytes.subarray(fed, end));
  fed = end;
  if (parser.parsedSoFar.revisions.length > before) {
    revisionCommittedAt = t0;
    revisionWaitingForFrame = true;
  }
  if (!ok) {
    running = false;
    stopTimer();
    pendingDone = true;
    return false;
  }
  if (parser.parsedSoFar.complete) {
    running = false;
    stopTimer();
    return false;
  }
  if (fed >= bytes.length) {
    // stream exhausted without an END record: surface what we have
    running = false;
    stopTimer();
    pendingDone = true;
    return false;
  }
  return true;
}

function tick(): void {
  timer = null;
  if (!parser || paused || !running) return;
  feedOne();
  if (pendingDone) {
    emitProgress();
    emitDone(parser.error?.message ?? null);
    pendingDone = false;
    return;
  }
  if (!running) {
    // completed cleanly: final readable frame, then the full payload
    emitProgress();
    if (parser.parsedSoFar.complete) {
      emitDone(null);
    }
    return;
  }
  // release a readable frame on every tick; the parser only mutates on whole records
  emitProgress();
  timer = setTimeout(tick, paceMs);
}

function start(msg: WorkerStart): void {
  parser = new TapeParser();
  bytes = msg.bytes;
  fed = 0;
  paused = false;
  running = true;  chunkSize = msg.chunkSize > 0 ? msg.chunkSize : DEFAULT_CHUNK;
  paceMs = Math.max(0, msg.paceMs);
  revisionCommittedAt = null;
  lastRevisionLatencyMs = null;
  pendingDone = false;
  revisionWaitingForFrame = false;
  scrollWeft = 1;
  stopTimer();
  emitProgress();
  timer = setTimeout(tick, 0);
}

self.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'start':
      start(msg);
      break;
    case 'pause':
      paused = true;
      stopTimer();
      emitProgress();
      break;
    case 'resume':
      if (!paused || !parser) break;
      paused = false;
      running = true;
      stopTimer();
      timer = setTimeout(tick, 0);
      break;
    case 'step':
      if (!parser) break;
      paused = true;
      stopTimer();
      if (!parser.parsedSoFar.complete && fed < bytes.length) {
        running = true;
        feedOne();
        if (pendingDone) {
          emitProgress();
          emitDone(parser.error?.message ?? null);
          pendingDone = false;
        } else if (parser.parsedSoFar.complete) {
          emitProgress();
          emitDone(null);
        } else {
          emitProgress();
        }
        running = false;
      }
      break;
    case 'setPace':
      paceMs = Math.max(0, msg.paceMs);
      break;
    case 'setScroll':
      scrollWeft = msg.weft;
      emitProgress();
      break;
  }
};
