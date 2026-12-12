import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TapeParser } from '../src/core/parser.ts';
import { explainParsed } from '../src/core/analysis.ts';
import type { ParsedTape } from '../src/core/types.ts';

const SAMPLE = join(process.cwd(), 'public', 'samples', 'asym-narrow.weft');
const bytes = readFileSync(SAMPLE);
const bytesTotal = bytes.length;

function parseChunked(chunk: number): ParsedTape {
  const p = new TapeParser();
  for (let i = 0; i < bytes.length; i += chunk) p.push(bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  return p.finish();
}

/** Total needle positions = sum of origCount over every weft (the unit the requirement uses). */
function needlePositions(p: ParsedTape): number {
  let n = 0;
  for (const rec of p.weftOrder) n += rec.origCount;
  return n;
}

function timeIt(fn: () => ParsedTape, reps: number): { ms: number; parsed: ParsedTape } {
  const t0 = performance.now();
  let last!: ParsedTape;
  for (let r = 0; r < reps; r++) last = fn();
  return { ms: performance.now() - t0, parsed: last };
}

const CHUNK = 512;
const REPS = 40;
// warm up JIT
for (let i = 0; i < 5; i++) parseChunked(CHUNK);

const { ms, parsed } = timeIt(() => {
  const p = parseChunked(CHUNK);
  explainParsed(p); // include the "explain whole tape" pass that the reader performs
  return p;
}, REPS);

const parsedPerRun = explainParsed(parsed);
const needles = needlePositions(parsed);
const wefts = parsed.wefts.size;
const totalNeedles = needles * REPS;
const totalBytes = bytesTotal * REPS;
const sec = ms / 1000;

const needlePerSec = totalNeedles / sec;
const weftPerSec = (wefts * REPS) / sec;
const mbPerSec = totalBytes / sec / 1e6;

const line = (label: string, value: string) => console.log(`  ${label.padEnd(34)} ${value}`);

console.log('织稿读带器 · 吞吐基准');
line('样带', `${SAMPLE.split('/').pop()} (${bytesTotal.toLocaleString()} B)`);
line('处理方式', `push ${CHUNK}B/包 + 整带 explain，重复 ${REPS} 次`);
line('每遍针位', `${needles.toLocaleString()} 针位 / ${wefts} 纬`);
line('耗时', `${ms.toFixed(1)} ms (${sec.toFixed(3)} s)`);
line('吞吐 · 字节', `${mbPerSec.toFixed(1)} MB/s`);
line('吞吐 · 纬', `${Math.round(weftPerSec).toLocaleString()} 纬/s`);
line('吞吐 · 针位', `${Math.round(needlePerSec).toLocaleString()} 针位/s`);
line('还原度', JSON.stringify(parsedPerRun.fidelity));
line('改幅序列', parsedPerRun.changeSequence.map((c) => `纬${c.atWeft}:净${c.netWidthNeedles}`).join(' → '));

const TARGET = 200_000;
const ok = needlePerSec >= TARGET;
console.log(`\n  目标 ≥ ${TARGET.toLocaleString()} 针位/s（双核）：${ok ? '达标 ✓' : '未达标 ✗'}  余量 ${(needlePerSec / TARGET).toFixed(1)}×`);
if (!ok) process.exitCode = 1;
