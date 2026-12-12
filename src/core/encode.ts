export const RECORD = {
  HEADER: 0x01,
  META: 0x02,
  REVISION: 0x03,
  WEFT: 0x04,
  MEASUREMENT: 0x05,
  HAND: 0x06,
  GAP: 0x07,
  END: 0x7f,
} as const;

export type RecordType = (typeof RECORD)[keyof typeof RECORD];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Little-endian payload writer; grows geometrically. */
export class ByteWriter {
  private buf = new Uint8Array(64);
  private view = new DataView(this.buf.buffer);
  private len = 0;

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.len + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  u8(v: number): this {
    this.ensure(1);
    this.view.setUint8(this.len, v & 0xff);
    this.len += 1;
    return this;
  }

  u16(v: number): this {
    this.ensure(2);
    this.view.setUint16(this.len, v & 0xffff, true);
    this.len += 2;
    return this;
  }

  i16(v: number): this {
    this.ensure(2);
    this.view.setInt16(this.len, v, true);
    this.len += 2;
    return this;
  }

  u32(v: number): this {
    this.ensure(4);
    this.view.setUint32(this.len, v >>> 0, true);
    this.len += 4;
    return this;
  }

  i32(v: number): this {
    this.ensure(4);
    this.view.setInt32(this.len, v | 0, true);
    this.len += 4;
    return this;
  }

  str(s: string): this {
    const bytes = new TextEncoder().encode(s);
    if (bytes.length > 0xffff) throw new Error('string too long');
    this.u16(bytes.length);
    this.ensure(bytes.length);
    this.buf.set(bytes, this.len);
    this.len += bytes.length;
    return this;
  }

  bytes(): Uint8Array {
    return this.buf.subarray(0, this.len);
  }
}

export interface TapeWriterOptions {
  header: { totalWefts: number; needleBed: number; needlePitchTenthMm: number; weftPitchTenthMm: number };
  meta?: { name: string; notes: string; createdUnix: number };
}

export class TapeWriter {
  private chunks: Uint8Array[] = [];
  private recordCount = 0;
  private totalWefts: number;

  constructor(opts: TapeWriterOptions) {
    this.totalWefts = opts.header.totalWefts;
    const p = new ByteWriter();
    p.u32(opts.header.totalWefts)
      .u16(opts.header.needleBed)
      .u16(opts.header.needlePitchTenthMm)
      .u16(opts.header.weftPitchTenthMm);
    this.push(RECORD.HEADER, p.bytes());
    if (opts.meta) {
      const m = new ByteWriter();
      m.str(opts.meta.name).str(opts.meta.notes).u32(opts.meta.createdUnix);
      this.push(RECORD.META, m.bytes());
    }
  }

  private push(type: RecordType, payload: Uint8Array): void {
    const frame = new Uint8Array(1 + 4 + payload.length + 4);
    const view = new DataView(frame.buffer);
    frame[0] = type;
    view.setUint32(1, payload.length, true);
    frame.set(payload, 5);
    view.setUint32(5 + payload.length, crc32(payload), true);
    this.chunks.push(frame);
    this.recordCount++;
  }

  revision(r: {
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
  }): this {
    const p = new ByteWriter();
    p.u16(r.revisionId)
      .u16(r.seq)
      .u32(r.atWeft)
      .i32(r.atNeedle)
      .u16(r.needleBed)
      .u16(r.leftWaste)
      .u16(r.rightWaste)
      .u16(r.supersedes)
      .u16(r.flags)
      .str(r.note);
    this.push(RECORD.REVISION, p.bytes());
    return this;
  }

  weft(w: {
    weft: number;
    taggedRevisionId: number;
    flags: number;
    origStart: number;
    origCount: number;
    runs: { len: number; value: number }[];
  }): this {
    const p = new ByteWriter();
    p.u32(w.weft).u16(w.taggedRevisionId).u16(w.flags).u16(w.origStart).u16(w.origCount).u16(w.runs.length);
    for (const run of w.runs) p.u16(run.len).i16(run.value);
    this.push(RECORD.WEFT, p.bytes());
    return this;
  }

  measurement(m: {
    weft: number;
    atNeedle: number;
    leftWaste: number;
    rightWaste: number;
    measuredWidthTenthMm: number;
    flags: number;
    note: string;
  }): this {
    const p = new ByteWriter();
    p.u32(m.weft).i32(m.atNeedle).u16(m.leftWaste).u16(m.rightWaste).u32(m.measuredWidthTenthMm).u16(m.flags).str(m.note);
    this.push(RECORD.MEASUREMENT, p.bytes());
    return this;
  }

  hand(h: {
    label: string;
    measuredWidthTenthMm: number;
    measuredLengthTenthMm: number;
    measuredLeftSelvageTenthMm: number;
    measuredRightSelvageTenthMm: number;
    reportedWefts: number;
    note: string;
  }): this {
    const p = new ByteWriter();
    p.str(h.label)
      .u32(h.measuredWidthTenthMm)
      .u32(h.measuredLengthTenthMm)
      .u16(h.measuredLeftSelvageTenthMm)
      .u16(h.measuredRightSelvageTenthMm)
      .u32(h.reportedWefts)
      .str(h.note);
    this.push(RECORD.HAND, p.bytes());
    return this;
  }

  gap(g: { startWeft: number; missingWefts: number; reason: string }): this {
    const p = new ByteWriter();
    p.u32(g.startWeft).u32(g.missingWefts).str(g.reason);
    this.push(RECORD.GAP, p.bytes());
    return this;
  }

  finish(): Uint8Array {
    const p = new ByteWriter();
    p.u32(this.totalWefts).u32(this.recordCount + 1);
    this.push(RECORD.END, p.bytes());
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

// ---- deterministic stitch pattern helpers ----

export type Stitch = 0 | 1 | 2 | 3; // 0 empty, 1 knit, 2 tuck, 3 miss

export function patternRuns(needles: number, seed: number, density = 0.82, block = 4): { len: number; value: number }[] {
  const runs: { len: number; value: number }[] = [];
  let state = seed >>> 0 || 1;
  let current: Stitch | -1 = -1;
  let runLen = 0;
  const emit = () => {
    if (runLen > 0 && current >= 0) runs.push({ len: runLen, value: current });
    runLen = 0;
  };
  for (let i = 0; i < needles; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const r = state / 0x100000000;
    let stitch: Stitch;
    if (r < density) stitch = 1;
    else if (r < density + 0.08) stitch = 2;
    else if (r < density + 0.14) stitch = 3;
    else stitch = 0;
    if (stitch !== current) {
      emit();
      current = stitch;
    }
    runLen++;
  }
  emit();
  // merge adjacent same values that could arise from run boundary reset
  const merged: { len: number; value: number }[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.value === run.value) last.len += run.len;
    else merged.push({ ...run });
  }
  // keep runs small/realistic by splitting long knit runs into block-sized chunks
  const out: { len: number; value: number }[] = [];
  for (const run of merged) {
    if (run.value === 1 && run.len > block * 3) {
      let left = run.len;
      while (left > 0) {
        const n = Math.min(left, block * 2);
        out.push({ len: n, value: 1 });
        left -= n;
      }
    } else out.push(run);
  }
  return out;
}

export function runsLength(runs: { len: number }[]): number {
  let n = 0;
  for (const r of runs) n += r.len;
  return n;
}
