import { useEffect, useRef } from 'react';
import type { WeftLite } from '../worker/tape.worker.ts';
import { stitchColor } from './format.ts';

export interface FabricCanvasProps {
  wefts: WeftLite[];
  needleBed: number;
  netWidth: number;
  leftWaste: number;
  rightWaste: number;
  revisionAt: (rev: number) => { leftWaste: number; rightWaste: number; needleBed: number } | null;
  highlightWeft: number | null;
  onHoverWeft?: (weft: number | null) => void;
  showNetClip: boolean;
  mode: 'orig' | 'net';
}

const ROW_H = 3;
const RULER_H = 30;
const PAD_X = 4;

export function FabricCanvas(props: FabricCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rowMap = useRef<{ top: number; weft: number }[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = window.devicePixelRatio || 1;
    const widthCss = wrap.clientWidth;
    const heightCss = Math.max(320, Math.min(760, Math.round(window.innerHeight * 0.6)));
    canvas.width = Math.round(widthCss * dpr);
    canvas.height = Math.round(heightCss * dpr);
    canvas.style.width = `${widthCss}px`;
    canvas.style.height = `${heightCss}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthCss, heightCss);

    const wefts = props.wefts;
    const maxOrig = Math.max(props.needleBed, ...wefts.map((w) => w.origStart + w.origCount), 1);
    const colW = Math.max(0.5, Math.min(4, (widthCss - PAD_X * 2) / maxOrig));
    const bedPx = maxOrig * colW;
    const x0 = (widthCss - bedPx) / 2;
    rowMap.current = [];
    const net = props.mode === 'net';
    const clip = props.showNetClip || net;

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, widthCss, heightCss);

    const netLeftX = x0 + props.leftWaste * colW;
    const netRightX = x0 + (props.needleBed - props.rightWaste) * colW;

    // ---- waste-edge ruler ----
    ctx.save();
    ctx.fillStyle = '#0a1119';
    ctx.fillRect(0, 0, widthCss, RULER_H);
    ctx.strokeStyle = '#1e2a38';
    ctx.beginPath();
    ctx.moveTo(0, RULER_H - 0.5);
    ctx.lineTo(widthCss, RULER_H - 0.5);
    ctx.stroke();
    // waste bands in ruler
    ctx.fillStyle = 'rgba(248,81,73,0.16)';
    ctx.fillRect(x0, 0, props.leftWaste * colW, RULER_H);
    ctx.fillRect(netRightX, 0, props.rightWaste * colW, RULER_H);

    const step = niceStep(maxOrig);
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'center';
    // In net mode the ticks are net indices (0 at the net edge); in orig mode they are needle
    // numbers. Either way the tick lands on a real net boundary so the ruler lines up.
    const tickBase = net ? props.leftWaste : 0;
    const tickSpan = net ? props.netWidth : maxOrig;
    for (let k = 0; k <= tickSpan; k += step) {
      const n = tickBase + k;
      const x = x0 + n * colW;
      ctx.strokeStyle = '#2a3948';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 7);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
      const nearEdge = k === 0 || Math.abs(n - (props.needleBed - props.rightWaste)) < step * 0.6;
      if (!nearEdge) {
        ctx.fillStyle = net ? '#9fb0c2' : '#7d8a99';
        ctx.fillText(String(k), x, RULER_H - 12);
      }
    }
    // waste-edge flags sit in the upper band of the ruler
    ctx.textAlign = 'left';
    ctx.font = '600 10px ui-monospace, monospace';
    ctx.fillStyle = '#ff9c96';
    ctx.fillText(`左废边 ${props.leftWaste}`, x0 + 3, 10);
    ctx.textAlign = 'right';
    ctx.fillText(`右废边 ${props.rightWaste}`, netRightX + props.rightWaste * colW - 3, 10);
    ctx.textAlign = 'center';
    ctx.font = '10px ui-monospace, monospace';
    ctx.strokeStyle = '#58a6ff';
    ctx.lineWidth = 1;
    ctx.strokeRect(netLeftX, 0, netRightX - netLeftX, RULER_H);
    ctx.restore();

    const topY = RULER_H + 4;

    const baseWeft = wefts[0]?.weft ?? 1;
    for (let i = 0; i < wefts.length; i++) {
      const w = wefts[i]!;
      const y = topY + (w.weft - baseWeft) * ROW_H;
      rowMap.current.push({ top: y, weft: w.weft });
      const runs = w.runs;
      let cursor = 0;
      for (let r = 0; r < runs.length; r += 2) {
        const len = runs[r]!;
        const val = runs[r + 1]!;
        const startOrig = w.origStart + cursor;
        cursor += len;
        if (val === 0) continue;
        ctx.fillStyle = stitchColor(val);
        const lx = x0 + startOrig * colW;
        const wpx = Math.max(0.75, len * colW);
        ctx.fillRect(lx, y, wpx, ROW_H - 1);
      }
      if (clip) {
        const geo = props.revisionAt(w.effectiveRev);
        if (geo) {
          const nl = x0 + geo.leftWaste * colW;
          const nr = x0 + (geo.needleBed - geo.rightWaste) * colW;
          ctx.fillStyle = 'rgba(13,17,23,0.82)';
          if (nl > x0) ctx.fillRect(x0, y, nl - x0, ROW_H - 1);
          if (nr < x0 + maxOrig * colW) ctx.fillRect(nr, y, x0 + maxOrig * colW - nr, ROW_H - 1);
        }
      }
    }

    // revision change markers, drawn on top so the badges stay legible
    for (let i = 1; i < wefts.length; i++) {
      const prev = wefts[i - 1]!;
      const cur = wefts[i]!;
      if (cur.effectiveRev !== prev.effectiveRev) {
        const y = topY + (cur.weft - baseWeft) * ROW_H;
        ctx.strokeStyle = 'rgba(210,153,34,0.85)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(widthCss, y);
        ctx.stroke();
        ctx.setLineDash([]);
        const geo = props.revisionAt(cur.effectiveRev);
        if (geo) {
          const nw = geo.needleBed - geo.leftWaste - geo.rightWaste;
          const label = `改幅 纬${cur.weft} → 净${nw} 针`;
          ctx.font = '600 11px ui-monospace, monospace';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = '#d29922';
          ctx.fillRect(6, y - 16, tw + 14, 15);
          ctx.fillStyle = '#1a1205';
          ctx.textAlign = 'left';
          ctx.fillText(label, 13, y - 5);
        }
      }
    }

    if (props.highlightWeft !== null) {
      const idx = props.highlightWeft - baseWeft;
      if (idx >= 0 && idx < wefts.length) {
        const y = topY + idx * ROW_H;
        ctx.strokeStyle = '#58a6ff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x0 - 2, y - 1, maxOrig * colW + 4, ROW_H + 1);
      }
    }
  }, [props.wefts, props.needleBed, props.netWidth, props.leftWaste, props.rightWaste, props.highlightWeft, props.showNetClip, props.mode, props.revisionAt]);

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!props.onHoverWeft) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const rows = rowMap.current;
    if (!rows.length) return;
    const idx = Math.floor((y - rows[0]!.top) / ROW_H);
    if (idx < 0 || idx >= rows.length) {
      props.onHoverWeft(null);
      return;
    }
    props.onHoverWeft(rows[idx]!.weft);
  };

  return (
    <div ref={wrapRef} className="fabric-frame">
      <canvas ref={canvasRef} onMouseMove={handleMove} onMouseLeave={() => props.onHoverWeft?.(null)} />
      <div className="fabric-legend">
        <span><i style={{ background: '#2f81f7' }} />成圈</span>
        <span><i style={{ background: '#d29922' }} />集圈</span>
        <span><i style={{ background: '#8b949e' }} />浮线</span>
        <span><i className="waste" />废边</span>
        <span className="legend-ruler">{props.mode === 'net' ? '标尺：净幅针号' : '标尺：原始针号'}</span>
      </div>
    </div>
  );
}

function niceStep(max: number): number {
  if (max <= 120) return 20;
  if (max <= 300) return 50;
  return 100;
}
