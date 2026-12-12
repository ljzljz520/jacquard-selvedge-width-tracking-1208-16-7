export interface TapeHeader {
  totalWefts: number;
  needleBed: number;
  needlePitchTenthMm: number;
  weftPitchTenthMm: number;
}

export interface TapeMeta {
  name: string;
  notes: string;
  createdUnix: number;
}

export interface WidthRevision {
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
  byteOffset: number;
}

export interface WeftRun {
  len: number;
  value: number;
}

export interface WeftRecord {
  weft: number;
  taggedRevisionId: number;
  flags: number;
  origStart: number;
  origCount: number;
  runs: WeftRun[];
  byteOffset: number;
  arrivalSeq: number;
}

export interface Measurement {
  weft: number;
  atNeedle: number;
  leftWaste: number;
  rightWaste: number;
  measuredWidthTenthMm: number;
  flags: number;
  note: string;
  byteOffset: number;
}

export interface HandMeasurement {
  label: string;
  measuredWidthTenthMm: number;
  measuredLengthTenthMm: number;
  measuredLeftSelvageTenthMm: number;
  measuredRightSelvageTenthMm: number;
  reportedWefts: number;
  note: string;
  byteOffset: number;
}

export interface TapeGap {
  startWeft: number;
  missingWefts: number;
  reason: string;
  byteOffset: number;
}

export interface ParsedTape {
  header: TapeHeader;
  meta: TapeMeta | null;
  revisions: WidthRevision[];
  wefts: Map<number, WeftRecord>;
  weftOrder: WeftRecord[];
  measurements: Measurement[];
  handMeasurement: HandMeasurement | null;
  gaps: TapeGap[];
  complete: boolean;
  bytesConsumed: number;
  recordCount: number;
}

export type CoordMode = 'orig' | 'net';

export type Zone = 'left-waste' | 'net' | 'right-waste';

export interface RevisionAnatomy {
  revisionId: number;
  netWidthNeedles: number;
  leftWaste: number;
  rightWaste: number;
  needleBed: number;
}

export interface CutSegment {
  fromWeft: number;
  toWeft: number;
  weftCount: number;
  revisionId: number;
  netWidthNeedles: number;
  widthTenthMm: number;
  lengthTenthMm: number;
  areaTenthMm2: number;
}

export interface ConsistencyRow {
  key: string;
  label: string;
  displayValue: number;
  measuredValue: number | null;
  unit: string;
  tolerance: number;
  pass: boolean;
}

export interface ConsistencyReport {
  rows: ConsistencyRow[];
  pass: boolean;
}
