import { useId } from 'react';

export type PearlCurrency = 'lumi' | 'astra';
const NAMES: Record<PearlCurrency, string> = { lumi: 'Lumi', astra: 'Astra' };
const amountFormat = new Intl.NumberFormat('es-AR');

export function PearlCurrencyIcon({ currency, size = 28 }: { currency: PearlCurrency; size?: number }) {
  const id = useId();
  const fill = `url(#${id})`;
  const lumi = currency === 'lumi';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="4" y1="2" x2="29" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--pearl-white, #f7f1fc)" />
          <stop offset=".45" stopColor={lumi ? 'var(--pearl-ice, #b5c9f2)' : 'var(--pearl-sakura, #f2a5d5)'} />
          <stop offset=".7" stopColor={lumi ? 'var(--pearl-lavender, #bda9f4)' : 'var(--pearl-ice, #b5c9f2)'} />
          <stop offset="1" stopColor={lumi ? '#77769c' : '#9a72d1'} />
        </linearGradient>
      </defs>
      {lumi ? <>
        <circle cx="16" cy="16" r="13.2" fill={fill} stroke="#f7f1fc" strokeWidth="1.1" />
        <circle cx="16" cy="16" r="10.5" stroke="#77769c" strokeOpacity=".73" />
        <ellipse cx="16" cy="16" rx="8" ry="3.3" stroke="#54456b" strokeWidth="1.2" transform="rotate(-31 16 16)" />
        <path d="M16 11c.7 2.9 2.1 4.3 5 5-2.9.7-4.3 2.1-5 5-.7-2.9-2.1-4.3-5-5 2.9-.7 4.3-2.1 5-5Z" fill="#f7f1fc" stroke="#625076" strokeWidth=".7" />
      </> : <>
        <path d="m16 2 11 6 3 8-3 8-11 6-11-6-3-8 3-8 11-6Z" fill={fill} stroke="#f7f1fc" strokeWidth="1.1" />
        <path d="m16 2 4 7 7-1-4 8 4 8-7-1-4 7-4-7-7 1 4-8-4-8 7 1 4-7Z" fill="#f7f1fc" fillOpacity=".39" />
        <path d="m16 7 2.5 6.5L25 16l-6.5 2.5L16 25l-2.5-6.5L7 16l6.5-2.5L16 7Z" fill="var(--pearl-star, #ffe38c)" stroke="#806029" strokeWidth=".8" />
        <path d="m16 7 2.5 6.5L16 16l-2.5 2.5L16 25V16L7 16l6.5-2.5L16 7Z" fill="#fff5c9" />
      </>}
    </svg>
  );
}

export function PearlCurrencyBalance({ currency, amount }: { currency: PearlCurrency; amount: number }) {
  return <span className={`pearl-currency-balance pearl-currency-balance--${currency}`}>
    <PearlCurrencyIcon currency={currency} size={24} />
    <span>{NAMES[currency]}</span>
    <b className="pearl-value" key={amount}>{amountFormat.format(amount)}</b>
  </span>;
}
