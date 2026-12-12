import { useMemo, useState } from 'react';
import type { DoneState } from '../worker/tape.worker.ts';
import { fmtInt, mm } from './format.ts';

export function CoordinatePanel({ done }: { done: DoneState | null }) {
  const revs = done?.totals.revisions ?? [];
  const [netQuery, setNetQuery] = useState('0');
  const [origQuery, setOrigQuery] = useState('0');
  const [revId, setRevId] = useState<number | null>(null);

  const rev = useMemo(() => {
    if (!revs.length) return null;
    return revs.find((r) => r.revisionId === revId) ?? revs[revs.length - 1]!;
  }, [revs, revId]);

  if (!done || !rev) return <p className="muted">载入后可做原针↔净幅换算。</p>;

  const pitch = done.totals.needlePitchTenthMm;
  const netN = parseInt(netQuery, 10);
  const origN = parseInt(origQuery, 10);
  const netToOrigVal = Number.isNaN(netN) ? null : netN + rev.leftWaste;
  const origZone =
    Number.isNaN(origN)
      ? '—'
      : origN < 0 || origN >= rev.needleBed
        ? '床外'
        : origN < rev.leftWaste
          ? '左废边'
          : origN >= rev.needleBed - rev.rightWaste
            ? '右废边'
            : '净幅';
  const origToNetVal = origZone === '净幅' ? origN - rev.leftWaste : null;

  return (
    <div className="coord-panel">
      <div className="coord-head">
        <h3>坐标换算</h3>
        <select value={rev.revisionId} onChange={(e) => setRevId(parseInt(e.target.value, 10))}>
          {revs.map((r) => (
            <option key={r.revisionId} value={r.revisionId}>
              rev {r.revisionId} · 床{r.needleBed} · 净{r.netWidth}
            </option>
          ))}
        </select>
      </div>
      <div className="coord-form">
        <label>
          净幅针号
          <input type="number" value={netQuery} onChange={(e) => setNetQuery(e.target.value)} />
        </label>
        <span className="arrow">→</span>
        <output>{netToOrigVal === null ? '—' : `原针 ${netToOrigVal}`}</output>
      </div>
      <div className="coord-form">
        <label>
          原始针号
          <input type="number" value={origQuery} onChange={(e) => setOrigQuery(e.target.value)} />
        </label>
        <span className="arrow">→</span>
        <output>{origToNetVal === null ? `${origZone}` : `净幅 ${origToNetVal}`}</output>
      </div>
      <dl className="coord-dims">
        <div><dt>针床</dt><dd>{fmtInt(rev.needleBed)}</dd></div>
        <div><dt>左废边</dt><dd>{rev.leftWaste} 针 · {mm(rev.leftWaste * pitch)}</dd></div>
        <div><dt>净幅</dt><dd>{fmtInt(rev.netWidth)} 针 · {mm(rev.widthTenthMm)}</dd></div>
        <div><dt>右废边</dt><dd>{rev.rightWaste} 针 · {mm(rev.rightWaste * pitch)}</dd></div>
      </dl>
    </div>
  );
}
