import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildTape,
  countRecordTypes,
  makeAsymmetricNarrowingSample,
  makeHandSampleA,
  makeHandSampleB,
  makeLegacyGapSample,
  type SampleSpec,
} from './sample-specs.ts';

const outDir = join(process.cwd(), 'public', 'samples');
mkdirSync(outDir, { recursive: true });

const fixtures: { file: string; spec: SampleSpec }[] = [
  { file: 'asym-narrow.weft', spec: makeAsymmetricNarrowingSample() },
  { file: 'hand-sample-a.weft', spec: makeHandSampleA() },
  { file: 'hand-sample-b.weft', spec: makeHandSampleB() },
  { file: 'legacy-gap.weft', spec: makeLegacyGapSample() },
];

const manifest: { file: string; name: string; notes: string; bytes: number; records: Record<string, number>; revisionCount: number }[] = [];
for (const { file, spec } of fixtures) {
  const bytes = buildTape(spec);
  writeFileSync(join(outDir, file), bytes);
  const records = countRecordTypes(bytes);
  manifest.push({ file, name: spec.name, notes: spec.notes, bytes: bytes.length, records, revisionCount: spec.revisions.length });
  console.log(`${file.padEnd(20)} ${String(bytes.length).padStart(9)} bytes  wefts=${records.weft ?? 0} revisions=${records.revision ?? 0}`);
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ generatedAt: new Date().toISOString(), fixtures: manifest }, null, 2));
console.log(`wrote ${fixtures.length} fixtures to ${outDir}`);
