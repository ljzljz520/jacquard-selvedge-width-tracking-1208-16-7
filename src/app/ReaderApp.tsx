import { useMemo, useState } from 'react';
import type { DoneState, ProgressState, WeftLite } from '../worker/tape.worker.ts';
import { FabricCanvas } from './FabricCanvas.tsx';
import { VerificationPanel } from './VerificationPanel.tsx';
import { fmtInt, mm, zoneLabel } from './format.ts';

export interface ReaderAppProps {
  progress: ProgressState | null;
  done: DoneState | null;
  onScrollWeft: (weft: number) => void;
  onPause: () => void;
  onResume: () => void;
  onStep: () => void;
  onSetPace: (ms: number) => void;
  pacing: number;
  onLoadFile: (file: File) => void;
  busy: boolean;
  filename: string;
  /** cross-thread ms from the revision's committing byte to this rendered frame */
  latencyMs: number | null;
}

type Tab = 'reader' | 'verify';

export function ReaderApp(props: ReaderAppProps) {
  const { progress, done } = props;
  const [tab, setTab] = useState<Tab>('reader');
  const [mode, setMode] = useState<'orig' | 'net'>('orig');
  const [showNetClip, setShowNetClip] = useState(false);
  const [firstWeftInput, setFirstWeftInput] = useState('1');
  const [hoverWeft, setHoverWeft] = useState<number | null>(null);

  const wefts: WeftLite[] = done?.wefts ?? [];
  const firstWeft = wefts[0]?.weft ?? 1;
  const lastWeft = wefts[wefts.length - 1]?.weft ?? 1;

  const focusedWeft = hoverWeft ?? clamp(parseInt(firstWeftInput, 10) || 1, firstWeft, lastWeft);
  const focused = useMemo(() => wefts.find((w) => w.weft === focusedWeft) ?? null, [wefts, focusedWeft]);

  const revs = done?.totals.revisions ?? [];
  const currentRev = useMemo(() => {
    let found = revs[0] ?? null;
    for (const r of revs) if (r.atWeft <= focusedWeft) found = r;
    return found;
  }, [revs, focusedWeft]);

  const revisionAt = (rev: number) => {
    const r = revs.find((x) => x.revisionId === rev);
    return r ? { leftWaste: r.leftWaste, rightWaste: r.rightWaste, needleBed: r.needleBed } : null;
  };

  const liveNet = progress ? progress.latestNetWidthNeedles : done?.totals.netWidthNeedles ?? 0;
  const liveWidth = progress ? progress.latestWidthTenthMm : done?.totals.widthTenthMm ?? 0;
  const latencyMs = props.latencyMs;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">织</span>
          <div>
            <h1>织稿读带器 · 废边标尺</h1>
            <p>打开看第一纬 · 原针号 / 净幅双坐标 · 收幅逐纬还原</p>
          </div>
        </div>
        <nav className="tabs">
          <button className={tab === 'reader' ? 'on' : ''} onClick={() => setTab('reader')}>读带</button>
          <button className={tab === 'verify' ? 'on' : ''} onClick={() => setTab('verify')}>验收</button>
        </nav>
        <label className="file-btn">
          <input
            type="file"
            accept=".weft,application/octet-stream"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onLoadFile(f);
            }}
          />
          {props.busy ? '读入中…' : '打开 .weft'}
        </label>
      </header>

      <div className="readout">
        <div className="readout-cell">
          <label>当前有效净幅</label>
          <strong className="big">{fmtInt(liveNet)}<small>针</small></strong>
          <span>{mm(liveWidth)} mm · 版 {progress?.latestRevisionId ?? done?.totals.revisions.at(-1)?.revisionId ?? '—'}</span>
        </div>
        <div className="readout-cell">
          <label>生效纬号</label>
          <strong className="big">{progress?.latestAtWeft ?? currentRev?.atWeft ?? 0}</strong>
          <span>当前离线纬 {focusedWeft}</span>
        </div>
        <div className="readout-cell">
          <label>已读纬 / 总纬</label>
          <strong className="big">{fmtInt(progress?.weftsPresent ?? wefts.length)}<small>/ {fmtInt(progress?.totalWefts || done?.totals.weftsTotal || 0)}</small></strong>
          <span>{progress ? `${(progress.bytesFed / Math.max(1, progress.bytesTotal) * 100).toFixed(0)}% 字节` : '待载入'}</span>
        </div>
        <div className="readout-cell">
          <label>改幅指令 → 界面可读</label>
          <strong className={`big ${latencyMs === null ? '' : latencyMs > 65 ? 'warn' : 'ok'}`}>
            {latencyMs === null ? '—' : `${latencyMs.toFixed(1)}`}<small>ms</small>
          </strong>
          <span>P95 目标 ≤ 65ms</span>
        </div>
      </div>

      {tab === 'reader' ? (
        <main className="reader">
          <section className="stage">
            <div className="stage-toolbar">
              <div className="seg">
                <button className={mode === 'orig' ? 'on' : ''} onClick={() => setMode('orig')}>原始针号</button>
                <button className={mode === 'net' ? 'on' : ''} onClick={() => setMode('net')}>净幅坐标</button>
              </div>
              <label className="clip-toggle">
                <input type="checkbox" checked={showNetClip} onChange={(e) => setShowNetClip(e.target.checked)} />
                按有效净幅裁显
              </label>
              <div className="firstweft">
                <label>首纬定位</label>
                <input
                  type="number"
                  min={firstWeft}
                  max={lastWeft}
                  value={firstWeftInput}
                  onChange={(e) => {
                    setFirstWeftInput(e.target.value);
                    const n = parseInt(e.target.value, 10);
                    if (!Number.isNaN(n)) props.onScrollWeft(clamp(n, firstWeft, lastWeft));
                  }}
                />
              </div>
            </div>
            <FabricCanvas
              wefts={wefts}
              needleBed={currentRev?.needleBed ?? 0}
              netWidth={currentRev?.netWidth ?? 0}
              leftWaste={currentRev?.leftWaste ?? 0}
              rightWaste={currentRev?.rightWaste ?? 0}
              revisionAt={revisionAt}
              highlightWeft={focusedWeft}
              onHoverWeft={(w) => {
                setHoverWeft(w);
                if (w) props.onScrollWeft(w);
              }}
              showNetClip={showNetClip}
              mode={mode}
            />
            {done && (
              <div className="feed-bar">
                <button onClick={props.onPause} disabled={progress?.complete}>暂停</button>
                <button onClick={props.onResume} disabled={progress?.complete}>续读</button>
                <button onClick={props.onStep} disabled={progress?.complete}>单包</button>
                <label className="pace">
                  放带节奏 {props.pacing === 0 ? '极速' : `${props.pacing}ms/包`}
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={2}
                    value={props.pacing}
                    onChange={(e) => props.onSetPace(parseInt(e.target.value, 10))}
                  />
                </label>
                {progress?.error && <span className="err">{progress.error}</span>}
              </div>
            )}
          </section>

          <aside className="inspector">
            <h2>第一纬 · 即时查号</h2>
            {focused ? (
              <FocusedWeft focused={focused} revs={revs} mode={mode} />
            ) : (
              <p className="muted">载入后点选织物任一纬查看。</p>
            )}
          </aside>
        </main>
      ) : (
        <VerificationPanel done={done} />
      )}

      <footer className="statusbar">
        <span>{props.filename || '未载入样带'}</span>
        <span>{progress?.error ? <b className="err">解析错误：{progress.error}</b> : progress?.complete ? '读取完成' : progress?.paused ? '已暂停（沿用上次有效宽度）' : '读取中'}</span>
        <span>悬停织物可滚动定位 · 原针号↔净幅双向核对</span>
      </footer>
    </div>
  );
}

function FocusedWeft({
  focused,
  revs,
  mode,
}: {
  focused: WeftLite;
  revs: DoneState['totals']['revisions'];
  mode: 'orig' | 'net';
}) {
  const rev = revs.find((r) => r.revisionId === focused.effectiveRev);
  const tally = useMemo(() => {
    const counts: Record<string, number> = { knit: 0, tuck: 0, miss: 0, empty: 0 };
    for (let i = 0; i < focused.runs.length; i += 2) {
      const len = focused.runs[i]!;
      const val = focused.runs[i + 1]!;
      const key = val === 1 ? 'knit' : val === 2 ? 'tuck' : val === 3 ? 'miss' : 'empty';
      counts[key] = (counts[key] ?? 0) + len;
    }
    return counts;
  }, [focused]);

  const origEnd = focused.origStart + focused.origCount - 1;
  const netLo = focused.netLo;
  const netHi = focused.netHi;
  const revLeft = rev?.leftWaste ?? 0;
  const revRight = rev?.rightWaste ?? 0;
  const revBed = rev?.needleBed ?? 0;

  return (
    <div className="weft-card">
      <div className="weft-head">
        <strong>纬 {focused.weft}</strong>
        {focused.stale && <span className="badge stale">旧版落单 · 按新有效幅裁</span>}
        {!focused.stale && <span className="badge ok">同版</span>}
      </div>
      <dl>
        <div><dt>原始针号</dt><dd>{focused.origStart} – {origEnd}</dd></div>
        <div>
          <dt>净幅坐标</dt>
          <dd>{netLo === null ? <span className="muted">不在净幅内</span> : `${netLo} – ${netHi}（${(netHi! - netLo + 1)} 针）`}</dd>
        </div>
        <div><dt>有效版</dt><dd>rev {focused.effectiveRev}{rev ? `（床${revBed}/左${revLeft}/右${revRight}）` : ''}</dd></div>
        <div><dt>记录标注版</dt><dd>rev {focused.taggedRev}</dd></div>
      </dl>
      <div className="tally">
        <span><b>{tally.knit}</b> 成圈</span>
        <span><b>{tally.tuck}</b> 集圈</span>
        <span><b>{tally.miss}</b> 浮线</span>
        <span><b>{tally.empty}</b> 空针</span>
      </div>
      <div className="zones">
        <span>左废边 {revLeft} 针</span>
        <span>净幅 {rev ? rev.netWidth : 0} 针</span>
        <span>右废边 {revRight} 针</span>
      </div>
      <p className="hint">
        {mode === 'orig'
          ? '当前按原始针号显示：废边内针位原样保留，便于对机床针位。'
          : '当前按净幅坐标显示：仅净幅内针位参与丈量，废边已剔除。'}
      </p>
      <div className="zone-strip" aria-hidden>
        {rev && <ZoneStrip left={revLeft} net={rev.netWidth} right={revRight} />}
      </div>
      <p className="muted small">左废边 {zoneLabel('left-waste')} · 净幅 {zoneLabel('net')} · 右废边 {zoneLabel('right-waste')}</p>
    </div>
  );
}

function ZoneStrip({ left, net, right }: { left: number; net: number; right: number }) {
  const total = left + net + right || 1;
  return (
    <div className="strip">
      <span className="s-left" style={{ width: `${(left / total) * 100}%` }} />
      <span className="s-net" style={{ width: `${(net / total) * 100}%` }} />
      <span className="s-right" style={{ width: `${(right / total) * 100}%` }} />
    </div>
  );
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
