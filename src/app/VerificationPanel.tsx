import type { DoneState } from '../worker/tape.worker.ts';
import { fmtInt, mm } from './format.ts';
import { CoordinatePanel } from './CoordinatePanel.tsx';

export function VerificationPanel({ done }: { done: DoneState | null }) {
  if (!done) {
    return (
      <main className="verify">
        <p className="muted">载入手量样带后，这里逐纬展示改幅序列、坐标换算与实布核对。</p>
      </main>
    );
  }
  const t = done.totals;
  return (
    <main className="verify">
      <section className="panel">
        <h2>改幅序列（整带一口气解释）</h2>
        <table className="grid">
          <thead>
            <tr>
              <th>版</th><th>生效纬</th><th>针床</th><th>左废边</th><th>右废边</th><th>净幅(针)</th><th>净幅(mm)</th><th>净幅Δ</th><th>说明</th>
            </tr>
          </thead>
          <tbody>
            {t.changes.map((c) => (
              <tr key={`${c.revisionId}-${c.seq}`}>
                <td>rev {c.revisionId}</td>
                <td>{c.atWeft}</td>
                <td>{c.needleBed}</td>
                <td>{c.leftWaste}<small>{c.deltaLeft ? ` (${c.deltaLeft > 0 ? '+' : ''}${c.deltaLeft})` : ''}</small></td>
                <td>{c.rightWaste}<small>{c.deltaRight ? ` (${c.deltaRight > 0 ? '+' : ''}${c.deltaRight})` : ''}</small></td>
                <td>{c.netWidthNeedles}</td>
                <td>{mm(c.widthTenthMm)}</td>
                <td className={c.deltaNet < 0 ? 'down' : c.deltaNet > 0 ? 'up' : ''}>{c.deltaNet > 0 ? '+' : ''}{c.deltaNet}</td>
                <td className="note">{c.note}{c.narrowing && <b className="tag">收幅</b>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>可裁截段（各段用各自有效净幅）</h2>
        <table className="grid">
          <thead>
            <tr><th>纬段</th><th>纬数</th><th>有效版</th><th>净幅(针)</th><th>宽(mm)</th><th>长(mm)</th><th>面积(cm²)</th></tr>
          </thead>
          <tbody>
            {t.segments.map((s) => (
              <tr key={`${s.fromWeft}-${s.toWeft}`}>
                <td>{s.fromWeft} – {s.toWeft}</td>
                <td>{s.weftCount}</td>
                <td>rev {s.revisionId}</td>
                <td>{s.netWidthNeedles}</td>
                <td>{mm(s.widthTenthMm)}</td>
                <td>{mm(s.lengthTenthMm)}</td>
                <td>{(s.areaTenthMm2 / 100).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="sumline">可领净长合计 <b>{mm(t.claimableLengthTenthMm)} mm</b>（{t.claimableWefts} 纬）</p>
        {t.gapMissingWefts > 0 && (
          <p className="warnline">
            缺报 {t.gapMissingWefts} 纬：
            {t.gapRanges.map((g) => `纬 ${g.fromWeft}–${g.toWeft}`).join('、')}。裁段在此断开，不用旧净宽平移补齐。
          </p>
        )}
      </section>

      <section className="panel">
        <h2>手量核对</h2>
        <table className="grid">
          <thead>
            <tr><th>项目</th><th>机显/机算</th><th>手量</th><th>容差</th><th>结论</th></tr>
          </thead>
          <tbody>
            {t.consistency.rows.map((r) => (
              <tr key={r.key} className={r.pass ? '' : 'bad'}>
                <td>{r.label}</td>
                <td>{r.unit === '纬' ? fmtInt(r.displayValue) : mm(r.displayValue)}</td>
                <td>{r.measuredValue === null ? '—' : r.unit === '纬' ? fmtInt(r.measuredValue) : mm(r.measuredValue)}</td>
                <td>{r.unit === '纬' ? `±${r.tolerance}` : `±${mm(r.tolerance)}`}</td>
                <td>{r.pass ? '✓ 一致' : '✗ 不符'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={`banner ${t.consistency.pass ? 'okb' : 'badb'}`}>
          {t.consistency.pass ? '显示、测量、可领长度与实布手量一致。' : '存在不一致项，需停机核对。'}
        </p>
      </section>

      <section className="panel">
        <h2>结构还原度</h2>
        <ul className="fidelity">
          <li className={t.fidelity.needlesRoundTrip ? 'ok' : 'bad'}>原针↔净幅逐针往返一致：{t.fidelity.needlesRoundTrip ? '通过' : '失败'}</li>
          <li className={t.fidelity.runLengthsMatch ? 'ok' : 'bad'}>每纬段长合计等于针数：{t.fidelity.runLengthsMatch ? '通过' : '失败'}</li>
          <li className={t.fidelity.weftsMonotonic ? 'ok' : 'bad'}>纬号单调（缺段处按记录断开）：{t.fidelity.weftsMonotonic ? '通过' : '失败'}</li>
          <li>实报纬 {t.weftsPresent} / 总纬 {t.weftsTotal}{t.complete ? '（完整）' : '（未读完）'}</li>
        </ul>
        <CoordinatePanel done={done} />
      </section>
    </main>
  );
}
