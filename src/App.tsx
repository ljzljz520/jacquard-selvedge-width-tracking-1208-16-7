import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReaderApp } from './app/ReaderApp.tsx';
import type { DoneState, ProgressState, WorkerIn, WorkerOut } from './worker/tape.worker.ts';

const PRESETS = [
  { file: 'asym-narrow.weft', label: '样例：废边不等 + 中途收幅' },
  { file: 'hand-sample-a.weft', label: '手量样 A：等高废边' },
  { file: 'hand-sample-b.weft', label: '手量样 B：收幅' },
  { file: 'legacy-gap.weft', label: '旧样：收幅 + 缺报一段' },
];

export function App() {
  const workerRef = useRef<Worker | null>(null);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [done, setDone] = useState<DoneState | null>(null);
  const [filename, setFilename] = useState('');
  const [pacing, setPacing] = useState(6);
  const [busy, setBusy] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const lastRevCount = useRef(0);

  useEffect(() => {
    const w = new Worker(new URL('./worker/tape.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        setProgress(msg);
        if (msg.workerLatencyMs !== null && msg.revisionCount > lastRevCount.current) {
          lastRevCount.current = msg.revisionCount;
          const receivedAt = performance.now();
          const workerMs = msg.workerLatencyMs;
          // add the main-thread hop from message receipt to the next painted frame
          requestAnimationFrame(() =>
            requestAnimationFrame(() => setLatencyMs(workerMs + (performance.now() - receivedAt))),
          );
        }
      } else {
        setDone(msg);
        setBusy(false);
      }
    };
    workerRef.current = w;
    return () => w.terminate();
  }, []);

  const post = useCallback((msg: WorkerIn, transfer?: Transferable[]) => {
    workerRef.current?.postMessage(msg, transfer ?? []);
  }, []);

  const loadBytes = useCallback(
    (bytes: Uint8Array, name: string) => {
      setBusy(true);
      setDone(null);
      setProgress(null);
      setLatencyMs(null);
      lastRevCount.current = 0;
      setFilename(name);
      const copy = bytes.slice();
      post({ type: 'start', bytes: copy, filename: name, chunkSize: 256, paceMs: pacing }, [copy.buffer]);
    },
    [post, pacing],
  );

  const loadPreset = useCallback(
    async (file: string, label: string) => {
      setBusy(true);
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${file}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      loadBytes(buf, label);
    },
    [loadBytes],
  );

  const onLoadFile = useCallback(
    async (file: File) => {
      const buf = new Uint8Array(await file.arrayBuffer());
      loadBytes(buf, file.name);
    },
    [loadBytes],
  );

  const onScrollWeft = useCallback(
    (weft: number) => {
      post({ type: 'setScroll', weft });
    },
    [post],
  );

  const onSetPace = useCallback(
    (ms: number) => {
      setPacing(ms);
      post({ type: 'setPace', paceMs: ms });
    },
    [post],
  );

  const presetBar = useMemo(
    () => (
      <div className="preset-bar">
        <span className="preset-label">内置样带</span>
        {PRESETS.map((p) => (
          <button key={p.file} onClick={() => void loadPreset(p.file, p.label)} disabled={busy}>
            {p.label}
          </button>
        ))}
        {filename && <span className="loaded">已载入：{filename}</span>}
      </div>
    ),
    [loadPreset, busy, filename],
  );

  return (
    <>
      {presetBar}
      <ReaderApp
        progress={progress}
        done={done}
        onScrollWeft={onScrollWeft}
        onPause={() => post({ type: 'pause' })}
        onResume={() => post({ type: 'resume' })}
        onStep={() => post({ type: 'step' })}
        onSetPace={onSetPace}
        pacing={pacing}
        onLoadFile={onLoadFile}
        busy={busy}
        filename={filename}
        latencyMs={latencyMs}
      />
    </>
  );
}
