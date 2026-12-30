import { useState } from 'react';
import type { SimResult, ThrowInput } from '@aguro/shared';
import ThrowPanel from '../arena/ThrowPanel';
import { DEFAULT_TAZO_BACK } from '../arena/bridge';
// Solo DEV: corre el simulador del server localmente para iterar sobre la física/animación sin backend.

export default function DevArena() {
  const [res, setRes] = useState<{ seq: number; sim: SimResult } | null>(null), [seq, setSeq] = useState(0), [playing, setPlaying] = useState(false), [log, setLog] = useState('');
  const q = new URLSearchParams(location.search);
  const drop = q.has('drop'); // simula una tirada que el servidor nunca contesta
  const fire = async (i: ThrowInput) => {
    if (drop) { setLog('tirada enviada (sin respuesta)'); return; }
    const next = seq + 1; setSeq(next); setPlaying(true); setLog('simulando monedas…');
    let sim: SimResult;
    try {
      const response = await fetch('/api/dev/simulate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seed: (Math.random() * 2 ** 32) >>> 0, input: i }) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      ({ sim } = await response.json() as { sim: SimResult });
    } catch (e) { setPlaying(false); setLog(`error de simulación: ${e instanceof Error ? e.message : 'desconocido'}`); return; }
    setRes({ seq: next, sim });
    setLog(`boca arriba: ${sim.faceUpCount}  (${sim.faceUp.map((f) => (f ? '▲' : '▽')).join('')})`);
  };
  return (
    <div className="duel">
      {/* ?ghost: simula que es el turno del rival y que está armando su tirada */}
      <ThrowPanel canThrow={!playing && !q.has('ghost')} result={res} slammerUrl={q.get('img')} slammerRarity={q.get('rarity')} textures={{ tower: null, back: DEFAULT_TAZO_BACK }} onThrow={fire}
        ghost={q.has('ghost') ? { x: -0.4, y: 0.2, tilt: 0.6, angle: 0.15 } : null} onPlaybackEnd={() => { setRes(null); setPlaying(false); }} />
      <p className="center" id="log">{log}</p>
    </div>
  );
}
