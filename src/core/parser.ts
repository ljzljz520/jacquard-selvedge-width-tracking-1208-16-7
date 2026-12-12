import { crc32, RECORD } from './encode.ts';
import type {
  HandMeasurement,
  Measurement,
  ParsedTape,
  TapeGap,
  TapeHeader,
  TapeMeta,
  WeftRecord,
  WidthRevision,
} from './types.ts';

/** Raised when a record's CRC/length is invalid. The parser must stop using it. */
export class TapeFormatError extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(`${message} @byte ${offset}`);
    this.name = 'TapeFormatError';
    this.offset = offset;
  }
}

const SINGLE: Uint8Array[] = Array.from({ length: 256 }, (_, i) => new Uint8Array([i]));

/**
 * Incremental, single-pass reader for the tape byte stream.
 *
 * Design contract that the "split at every byte" tests exercise:
 *  - bytes are buffered until a *whole* framed record (type + len + payload + crc) is present;
 *  - only then is the record atomically validated (CRC) and applied;
 *  - a partially-received record never mutates parsed state, so consumers always observe the
 *    last fully-committed revision/width. No speculative or half-applied fields.
 */
export class TapeParser {
  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;
  /** absolute stream offset of buf[0] */
  private origin = 0;
  private arrival = 0;
  private aborted: TapeFormatError | null = null;

  readonly parsed: ParsedTape = {
    header: { totalWefts: 0, needleBed: 0, needlePitchTenthMm: 0, weftPitchTenthMm: 0 },
    meta: null,
    revisions: [],
    wefts: new Map<number, WeftRecord>(),
    weftOrder: [],
    measurements: [],
    handMeasurement: null,
    gaps: [],
    complete: false,
    bytesConsumed: 0,
    recordCount: 0,
  };

  /** Feed a chunk; returns false once the stream has aborted on a format error. */
  push(chunk: Uint8Array): boolean {
    if (this.aborted) return false;
    if (this.buf.length === 0) {
      // first push: adopt the caller's buffer without a copy (caller must not mutate it)
      this.buf = chunk;
      this.pos = 0;
    } else {
      const pending = this.buf.length - this.pos;
      if (pending === 0) {
        this.origin += this.buf.length;
        this.buf = chunk;
        this.pos = 0;
      } else {
        const merged = new Uint8Array(pending + chunk.length);
        merged.set(this.buf.subarray(this.pos), 0);
        merged.set(chunk, pending);
        this.origin += this.pos;
        this.buf = merged;
        this.pos = 0;
      }
    }
    this.drain();
    if (this.pos > 0 && this.pos === this.buf.length) {
      // fully consumed: drop the buffer so the next chunk is adopted without copying
      this.origin += this.buf.length;
      this.buf = new Uint8Array(0);
      this.pos = 0;
    }
    return !this.aborted;
  }

  /** Feed one byte — used by the exhaustive byte-boundary test harness. */
  pushByte(byte: number): boolean {
    return this.push(SINGLE[byte]!);
  }

  finish(): ParsedTape {
    if (this.aborted) throw this.aborted;
    if (this.pos !== this.buf.length) {
      throw new TapeFormatError(`trailing ${this.buf.length - this.pos} byte(s) after last record`, this.pos);
    }
    return this.parsed;
  }

  get parsedSoFar(): ParsedTape {
    return this.parsed;
  }

  get error(): TapeFormatError | null {
    return this.aborted;
  }

  private locateWeft(weft: number): number {
    const order = this.parsed.weftOrder;
    let lo = 0;
    let hi = order.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (order[mid]!.weft < weft) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private drain(): void {
    const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
    while (this.pos < this.buf.length) {
      const start = this.pos;
      const type = this.buf[start]!;
      if (start + 5 > this.buf.length) return; // not even the frame prefix yet
      const len = view.getUint32(start + 1, true);
      if (len > 1 << 20) {
        this.aborted = new TapeFormatError(`record length ${len} exceeds sane limit`, this.origin + start);
        return;
      }
      const end = start + 5 + len + 4;
      if (end > this.buf.length) return; // wait for the rest of this record
      const payload = this.buf.subarray(start + 5, start + 5 + len);
      const storedCrc = view.getUint32(start + 5 + len, true);
      const actualCrc = crc32(payload);
      const absOffset = this.origin + start;
      this.pos = end;
      if (storedCrc !== actualCrc) {
        this.aborted = new TapeFormatError(`crc mismatch (want ${actualCrc}, got ${storedCrc})`, absOffset);
        return;
      }
      try {
        this.apply(type, payload, absOffset);
      } catch (e) {
        this.aborted = new TapeFormatError(e instanceof Error ? e.message : String(e), absOffset);
        return;
      }
      if (type === RECORD.END) {
        this.parsed.complete = true;
        this.parsed.bytesConsumed = this.origin + this.pos;
        this.pos = this.buf.length;
        return;
      }
    }
    this.parsed.bytesConsumed = this.origin + this.pos;
  }

  private apply(type: number, payload: Uint8Array, offset: number): void {
    const v = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    let p = 0;
    const u8 = () => {
      const x = v.getUint8(p);
      p += 1;
      return x;
    };
    const u16 = () => {
      const x = v.getUint16(p, true);
      p += 2;
      return x;
    };
    const i16 = () => {
      const x = v.getInt16(p, true);
      p += 2;
      return x;
    };
    const u32 = () => {
      const x = v.getUint32(p, true);
      p += 4;
      return x;
    };
    const i32 = () => {
      const x = v.getInt32(p, true);
      p += 4;
      return x;
    };
    const str = () => {
      const n = u16();
      const s = new TextDecoder().decode(payload.subarray(p, p + n));
      p += n;
      return s;
    };

    switch (type) {
      case RECORD.HEADER: {
        const header: TapeHeader = {
          totalWefts: u32(),
          needleBed: u16(),
          needlePitchTenthMm: u16(),
          weftPitchTenthMm: u16(),
        };
        this.parsed.header = header;
        break;
      }
      case RECORD.META: {
        const meta: TapeMeta = { name: str(), notes: str(), createdUnix: u32() };
        this.parsed.meta = meta;
        break;
      }
      case RECORD.REVISION: {
        const r: WidthRevision = {
          revisionId: u16(),
          seq: u16(),
          atWeft: u32(),
          atNeedle: i32(),
          needleBed: u16(),
          leftWaste: u16(),
          rightWaste: u16(),
          supersedes: u16(),
          flags: u16(),
          note: str(),
          byteOffset: offset,
        };
        this.parsed.revisions.push(r);
        break;
      }
      case RECORD.WEFT: {
        const weft = u32();
        const rec: WeftRecord = {
          weft,
          taggedRevisionId: u16(),
          flags: u16(),
          origStart: u16(),
          origCount: u16(),
          runs: [],
          byteOffset: offset,
          arrivalSeq: this.arrival++,
        };
        const runCount = u16();
        for (let i = 0; i < runCount; i++) rec.runs.push({ len: u16(), value: i16() });
        // records may arrive out of order during playback; keep weftOrder sorted by weft
        const prev = this.parsed.weftOrder[this.parsed.weftOrder.length - 1];
        if (!prev || prev.weft < weft) this.parsed.weftOrder.push(rec);
        else this.parsed.weftOrder.splice(this.locateWeft(weft), 0, rec);
        this.parsed.wefts.set(weft, rec);
        break;
      }
      case RECORD.MEASUREMENT: {
        const m: Measurement = {
          weft: u32(),
          atNeedle: i32(),
          leftWaste: u16(),
          rightWaste: u16(),
          measuredWidthTenthMm: u32(),
          flags: u16(),
          note: str(),
          byteOffset: offset,
        };
        this.parsed.measurements.push(m);
        break;
      }
      case RECORD.HAND: {
        const h: HandMeasurement = {
          label: str(),
          measuredWidthTenthMm: u32(),
          measuredLengthTenthMm: u32(),
          measuredLeftSelvageTenthMm: u16(),
          measuredRightSelvageTenthMm: u16(),
          reportedWefts: u32(),
          note: str(),
          byteOffset: offset,
        };
        this.parsed.handMeasurement = h;
        break;
      }
      case RECORD.GAP: {
        const g: TapeGap = { startWeft: u32(), missingWefts: u32(), reason: str(), byteOffset: offset };
        this.parsed.gaps.push(g);
        break;
      }
      case RECORD.END: {
        u32();
        u32();
        break;
      }
      default:
        throw new Error(`unknown record type 0x${type.toString(16)}`);
    }
    if (p !== payload.length) throw new Error(`record 0x${type.toString(16)} length mismatch: read ${p}/${payload.length}`);
    void u8;
    void i16;
    void i32;
  }
}
