import { describe, it, expect } from 'vitest';
import { applyThrow, createMatch, scoreThrow, forfeit, type MatchState, type Side } from '../src/match';

const play = (s: MatchState, seq: number[]) => seq.reduce((st, n) => applyThrow(st, st.turn, n).state, s);

describe('scoring', () => {
  it('1-4 = n, 5 = 7, 0 = 0', () => {
    expect([0, 1, 2, 3, 4, 5].map(scoreThrow)).toEqual([0, 1, 2, 3, 4, 7]);
  });
  it('rechaza valores imposibles', () => { expect(() => scoreThrow(6)).toThrow(); expect(() => scoreThrow(-1)).toThrow(); expect(() => scoreThrow(1.5)).toThrow(); });
});

describe('match flow', () => {
  it('alterna turno y rechaza tirar fuera de turno', () => {
    const s = createMatch(0);
    expect(() => applyThrow(s, 1, 1)).toThrow('not your turn');
    expect(applyThrow(s, 0, 2).state.turn).toBe(1);
  });
  it('gana el primero en llegar a 15 (puede pasarse con +7)', () => {
    // P0: 4,4,4 =12 ; P1: 0,0 ; P0 tira 5 -> 19
    const s = play(createMatch(0), [4, 0, 4, 0, 4, 0, 5]);
    expect(s.winner).toBe(0); expect(s.scores[0]).toBe(19);
  });
  it('no se puede tirar tras terminar', () => {
    const s = play(createMatch(0), [5, 0, 5, 0, 5]);
    expect(s.winner).toBe(0);
    expect(() => applyThrow(s, s.turn, 1)).toThrow('finished');
  });
});

describe('14-14', () => {
  // P0: 7+7 = 14 ; P1: 4+4+3+3 = 14 -> intercalado
  const to1414 = () => play(createMatch(0), [5, 4, 5, 4, /* P0 14, P1 8 */ 0, 3, 0, 3]);
  it('entra en desempate sin sumar puntos', () => {
    const s = to1414();
    expect(s.scores).toEqual([14, 14]); expect(s.phase).toBe('tiebreak'); expect(s.winner).toBeNull();
    const first = s.turn;
    const a = applyThrow(s, first, 3).state;
    const b = applyThrow(a, a.turn, 1).state;
    expect(b.winner).toBe(first); expect(b.scores).toEqual([14, 14]);
  });
  it('empate en desempate repite y alterna el que abre', () => {
    const s = to1414(); const first = s.turn as Side;
    const a = applyThrow(s, first, 2).state;
    const r = applyThrow(a, a.turn, 2);
    expect(r.tiebreakRepeated).toBe(true); expect(r.state.winner).toBeNull();
    expect(r.state.turn).toBe(first === 0 ? 1 : 0);
    const c = applyThrow(r.state, r.state.turn, 0).state;
    const d = applyThrow(c, c.turn, 1).state;
    expect(d.winner).toBe(d.winner === first ? first : (first === 0 ? 1 : 0));
    expect(d.winner).not.toBeNull();
  });
  it('14-13 y +1 gana directo (no es 14-14)', () => {
    const s = play(createMatch(0), [5, 4, 5, 4, 0, 4, 0, 1 /* P1 13 */, 1]);
    expect(s.scores).toEqual([15, 13]); expect(s.winner).toBe(0);
  });
});

it('forfeit da la victoria al rival', () => { expect(forfeit(createMatch(), 0).winner).toBe(1); });
