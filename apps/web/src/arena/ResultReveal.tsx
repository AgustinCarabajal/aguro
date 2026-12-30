import { useLayoutEffect, useRef, type RefObject } from 'react';
import { resultCelebration, scoreThrow } from '@aguro/shared';
import { PearlIcon } from '../components/PearlIcon';
import { VIEW } from './projection';
import type { ArenaResolution, TowerItem } from './bridge';
import './result-reveal.css';

const STARS = [[12, 35], [86, 32], [19, 62], [79, 63], [28, 23], [73, 23], [39, 69], [62, 69]] as const;
const SIZE = [0, .34, .285, .245, .203, .163] as const;
const SPACING = [0, 0, .32, .268, .231, .193] as const;
const DECORATION_SIZE = [0, 4.5, 4.8, 5.6, 6.2, 7] as const;
const EASE = 'cubic-bezier(.22,.74,.24,1)';

type Props = {
  arena: RefObject<HTMLDivElement>;
  resolution: ArenaResolution;
  count: number;
  tower: TowerItem[];
  frame?: string | null;
};

export function ResultReveal({ arena, resolution, count, tower, frame }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const { coins, startsAt, limitedEffects } = resolution;
  const tier = resultCelebration(count);
  const stars = limitedEffects ? Math.ceil(tier.stars / 2) : tier.stars;
  const rings = limitedEffects ? Math.max(0, tier.rings - 1) : tier.rings;

  useLayoutEffect(() => {
    const overlay = stage.current, host = arena.current;
    const board = host?.querySelector<HTMLCanvasElement>(':scope > canvas:not(.arena-coins-3d)');
    if (!overlay || !board) return;
    const rect = overlay.getBoundingClientRect(), play = board.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animations: Animation[] = [];
    const animate = (el: Element, frames: Keyframe[], duration: number, delay = 0) => {
      const anim = el.animate(frames, { duration, delay, fill: 'both' });
      anim.currentTime = Math.max(0, Date.now() - startsAt);
      animations.push(anim);
    };
    const endFade = count ? Math.min(300, tier.duration * .23) : 130;
    animate(overlay, [{ opacity: 0 }, { opacity: 1, offset: .09 }, { opacity: 1, offset: (tier.duration - endFade) / tier.duration }, { opacity: 0 }], tier.duration);
    const title = overlay.querySelector<HTMLElement>('.pvp-result-title')!;
    animate(title, reduced ? [
      { opacity: 0 }, { opacity: 1, offset: .24 }, { opacity: 1 },
    ] : [
      { opacity: 0, transform: 'translateY(9px) scale(.78) rotate(-5deg)' },
      { opacity: 1, transform: `translateY(-3px) scale(${count >= 3 ? 1.09 : 1.015}) rotate(${count >= 3 ? -3 : 0}deg)`, offset: .56, easing: EASE },
      { opacity: 1, transform: `scale(1) rotate(${count >= 3 ? -3 : 0}deg)` },
    ], count ? 320 : 155, tier.accentAt);
    const sheen = title.querySelector<HTMLElement>('.pvp-result-sheen');
    if (sheen && !reduced) animate(sheen, [
      { opacity: .12, transform: 'translateX(-85%) skewX(-22deg)' },
      { opacity: .55, offset: .55 },
      { opacity: 0, transform: 'translateX(160%) skewX(-22deg)' },
    ], 470, tier.accentAt + 80);

    const items = overlay.querySelectorAll<HTMLElement>('.pvp-result-coin');
    items.forEach((el, i) => {
      const coin = coins[i]!, canvas = el.querySelector('canvas')!;
      canvas.getContext('2d')?.drawImage(coin.image, 0, 0, canvas.width, canvas.height);
      const offset = i - (coins.length - 1) / 2;
      const size = rect.width * (SIZE[count] ?? .17);
      const x = rect.width * (.5 + offset * (SPACING[count] ?? .19));
      const y = rect.height * (.49 + Math.abs(offset) ** 1.45 * .024);
      const dx = play.left - rect.left + coin.x * play.width / VIEW.w - x;
      const dy = play.top - rect.top + coin.y * play.height / VIEW.h - y;
      const scale = Math.min(1.05, Math.max(.35, coin.diameter * play.width / VIEW.w / size));
      const roll = offset * (count >= 5 ? 5.5 : 5);
      const face = el.querySelector<HTMLElement>('.pvp-result-disc')!;
      const pointAt = tier.points[i] ?? tier.accentAt;
      el.style.left = `${100 * x / rect.width}%`;
      el.style.top = `${100 * y / rect.height}%`;
      el.style.width = `${100 * size / rect.width}%`;
      animate(face, reduced ? [
        { opacity: 0 }, { opacity: 1 },
      ] : [
        { opacity: 0, transform: `perspective(380px) translate3d(${dx}px,${dy}px,0) scale(${scale}) rotateX(63deg) rotateZ(${roll - 14}deg)`, easing: 'cubic-bezier(.37,.05,.2,1)' },
        { opacity: 1, transform: `perspective(380px) translateY(-4px) scale(1.07) rotateX(10deg) rotateZ(${roll}deg)`, offset: .8, easing: EASE },
        { opacity: 1, transform: `perspective(380px) scale(1) rotateX(15deg) rotateZ(${roll}deg)` },
      ], tier.lift, Math.max(0, pointAt - tier.lift));
      const point = el.querySelector<HTMLElement>('.pvp-result-point')!;
      animate(point, [
        { opacity: 0, transform: reduced ? 'none' : 'translateY(7px) scale(.8)' },
        { opacity: 1, transform: reduced ? 'none' : 'translateY(-3px) scale(1.06)', offset: .28 },
        { opacity: 0, transform: reduced ? 'none' : 'translateY(-15px) scale(.99)' },
      ], 460, pointAt);
    });

    if (!reduced) {
      overlay.querySelectorAll<HTMLElement>('.pvp-result-orbit').forEach((el, i) => animate(el, [
        { opacity: 0, transform: 'rotate(-17deg) scale(.42)' },
        { opacity: .77, offset: .24 },
        { opacity: 0, transform: 'rotate(-17deg) scale(1.48)' },
      ], count === 5 ? 850 : 580, tier.accentAt - (count === 5 ? 25 : 15) + i * 105));
      overlay.querySelectorAll<HTMLElement>('.pvp-result-star').forEach((el, i) => animate(el, [
        { opacity: 0, transform: 'scale(.34) rotate(-21deg)' },
        { opacity: .95, transform: 'scale(1.08) rotate(7deg)', offset: .34 },
        { opacity: 0, transform: 'scale(.46) rotate(16deg)' },
      ], count >= 4 ? 700 : 480, tier.accentAt - 25 + i * 29));
      if (tier.zoom > 1 && !limitedEffects && host) {
        host.querySelectorAll<HTMLCanvasElement>(':scope > canvas').forEach(canvas => animate(canvas, [
          { scale: '1' }, { scale: tier.zoom, offset: .33, easing: EASE }, { scale: '1' },
        ], count === 5 ? 735 : 560, tier.accentAt));
      }
      const anticipation = overlay.querySelector('.pvp-result-anticipation');
      if (anticipation) animate(anticipation, [
        { opacity: 0, transform: 'scale(1.3) rotate(-17deg)' },
        { opacity: .7, transform: 'scale(.64) rotate(-17deg)', offset: .85 },
        { opacity: 0, transform: 'scale(.46) rotate(-17deg)' },
      ], 250, tier.accentAt - 250);
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [arena, coins, count, limitedEffects, startsAt, tier]);

  return (
    <div className={`pvp-result-reveal pvp-result-reveal--${count}`} ref={stage}>
      {!!count && <div className="pvp-result-wash" aria-hidden="true" />}
      {Array.from({ length: rings }, (_, i) => <i className="pvp-result-orbit" aria-hidden="true" key={i} />)}
      {count === 5 && <i className="pvp-result-anticipation" aria-hidden="true" />}
      {STARS.slice(0, stars).map(([x, y], i) => <i key={i} className="pvp-result-star" aria-hidden="true"
        style={{ left: `${x}%`, top: `${y}%`, width: `${(DECORATION_SIZE[count] ?? 5) * (i % 3 ? .68 : 1)}%` }}>
        <PearlIcon name="spark" />
      </i>)}
      <div className="pvp-result-title" role="status">
        <strong>{tier.label}</strong>
        {count >= 4 && <i aria-hidden="true" className="pvp-result-sheen" />}
        {count >= 3 && <span>+{count} · {count} boca arriba</span>}
        {count === 5 && <small>+{scoreThrow(count) - count} de torre completa</small>}
      </div>
      {coins.map(coin => <div className={`pvp-result-coin r-${tower[coin.slot]?.rarity ?? 'common'}`} key={coin.slot}>
        <div className={`pvp-result-disc${frame === 'frame_gold' ? ' pvp-result-disc--gold' : frame === 'frame_neon' ? ' pvp-result-disc--neon' : ''}`}>
          <canvas width={160} height={160} role="img" aria-label={tower[coin.slot]?.name ?? `Tazo ${coin.slot + 1}`} />
        </div>
        <span className="pvp-result-point" aria-hidden="true">+1</span>
      </div>)}
    </div>
  );
}
