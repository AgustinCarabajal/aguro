import { useState } from 'react';
import type { SimResult, ThrowInput } from '@aguro/shared';
import ThrowPanel from '../arena/ThrowPanel';
// Solo DEV: corre el simulador del server localmente para iterar sobre la física/animación sin backend.
import { simulate } from '../../../server/src/sim/simulate';

export default function DevArena() {
  const [res, setRes] = useState<{ seq: number; sim: SimResult } | null>(null), [seq, setSeq] = useState(0), [playing, setPlaying] = useState(false), [log, setLog] = useState('');
  const q = new URLSearchParams(location.search);
  const drop = q.has('drop'); // simula una tirada que el servidor nunca contesta
  const fire = (i: ThrowInput) => {
    if (drop) { setLog('tirada enviada (sin respuesta)'); return; }
    const sim = simulate((Math.random() * 2 ** 32) >>> 0, i); setSeq(seq + 1); setPlaying(true); setRes({ seq: seq + 1, sim });
    setLog(`boca arriba: ${sim.faceUpCount}  (${sim.faceUp.map((f) => (f ? '▲' : '▽')).join('')})`);
  };
  return (
    <div className="duel">
      {/* ?ghost: simula que es el turno del rival y que está armando su tirada */}
      <ThrowPanel canThrow={!playing && !q.has('ghost')} result={res} slammerUrl={q.get('img')} slammerRarity={q.get('rarity')} textures={{ tower: null, back: '/tazos/back.png' }} onThrow={fire}
        ghost={q.has('ghost') ? { x: -0.4, y: 0.2, tilt: 0.6, angle: 0.15 } : null} onPlaybackEnd={() => setPlaying(false)} />
      <p className="center" id="log">{log}</p>
    </div>
  );
}
