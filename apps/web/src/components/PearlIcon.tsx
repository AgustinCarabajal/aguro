const icons = {
  orbit: <><ellipse cx="12" cy="12" rx="10" ry="4.8" transform="rotate(-28 12 12)" /><path d="M12 7.5c.6 3 1.5 3.9 4.5 4.5-3 .6-3.9 1.5-4.5 4.5-.6-3-1.5-3.9-4.5-4.5 3-.6 3.9-1.5 4.5-4.5Z" /></>,
  spark: <path d="M12 2c1.5 6.6 3.4 8.5 10 10-6.6 1.5-8.5 3.4-10 10C10.5 15.4 8.6 13.5 2 12c6.6-1.5 8.5-3.4 10-10Z" />,
  pack: <><path d="M6 3.5h12l-.8 3 .8 13.8H6l.8-13.8L6 3.5ZM7 6.5h10M7 17.8h10" /><path d="M12 8.6c.45 2.2 1.1 2.85 3.3 3.4-2.2.55-2.85 1.2-3.3 3.4-.45-2.2-1.1-2.85-3.3-3.4 2.2-.55 2.85-1.2 3.3-3.4Z" /></>,
  arena: <><path d="M3 13c2.2-5.4 5.3-7.8 9-7.8s6.8 2.4 9 7.8M4 15.7c3.1 2.4 5.7 3.3 8 3.3s4.9-.9 8-3.3" /><ellipse cx="12" cy="13.4" rx="5" ry="2.5" /><path d="M12 2.8v2.4M5.1 6.4l2 2m11.8-2-2 2" /></>,
  collection: <><path d="M12 3.8 21 8l-9 4.2L3 8l9-4.2ZM3 12l9 4.2 9-4.2M3 16l9 4.2 9-4.2" /><path d="M12 6.5v3m-1.5-1.5h3" /></>,
  pass: <><path d="M5 5h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6V7a2 2 0 0 1 2-2Z" /><path d="M12 8.5c.6 2.3 1.2 2.9 3.5 3.5-2.3.6-2.9 1.2-3.5 3.5-.6-2.3-1.2-2.9-3.5-3.5 2.3-.6 2.9-1.2 3.5-3.5Z" /></>,
  medal: <><path d="m8 3 4 5 4-5h3l-4.2 6.5M8 3H5l4.2 6.5" /><circle cx="12" cy="15" r="5.5" /><path d="M12 12.3c.4 1.6 1 2.2 2.7 2.7-1.7.5-2.3 1.1-2.7 2.7-.4-1.6-1-2.2-2.7-2.7 1.7-.5 2.3-1.1 2.7-2.7Z" /></>,
  clock: <><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l2.7 1.5M10 2.5h4m3.7 4 1.5-1.5" /></>,
  profile: <><circle cx="12" cy="8" r="3.2" /><path d="M5 19.5a7 7 0 0 1 14 0" /></>,
  discord: <><path d="M7 6.8c3.3-1.2 6.7-1.2 10 0l2.2 2.1 1.2 7.3-4 1.8-1.4-2h-6l-1.4 2-4-1.8 1.2-7.3L7 6.8Z" /><path d="M9 11.9v.7m6-.7v.7" /></>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  external: <path d="M6 18 18 6M7 6h11v11" />,
  lock: <><rect x="5.5" y="10" width="13" height="10" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2" /></>,
  casual: <><path d="M12 3.5c2.5 2 5.2 2.9 8 3.4v4.9c0 4.2-2.8 7.2-8 9-5.2-1.8-8-4.8-8-9V6.9c2.8-.5 5.5-1.4 8-3.4Z" /><ellipse cx="12" cy="12" rx="5.6" ry="2.5" transform="rotate(-32 12 12)" /><path d="M12 8.7v6.6m-3.3-3.3h6.6" /></>,
  bet: <><path d="m12 2.5 8.8 5.4v8.2L12 21.5l-8.8-5.4V7.9L12 2.5Z" /><path d="m12 5.8 1.8 4.4 4.4 1.8-4.4 1.8-1.8 4.4-1.8-4.4L5.8 12l4.4-1.8 1.8-4.4Z" /></>,
  search: <><circle cx="10.4" cy="10.4" r="5.7" /><path d="m14.7 14.7 4.8 4.8" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12 4.3 4.3L19 7" />,
  frame: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="5" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2" /></>,
  backdrop: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><path d="m4 15 5-4 3 2.5 3.5-4 4.5 4M9 8.5h.01" /></>,
  pogFlat: <><ellipse cx="12" cy="10.5" rx="9" ry="4.8" /><path d="M3 10.5v3c0 2.65 4 4.8 9 4.8s9-2.15 9-4.8v-3M9.5 10.7l1.8.9 3.4-2.2" /></>,
  pogUpright: <g transform="rotate(18 12 12)"><path d="M9.5 3h3.2c3 0 5.5 4 5.5 9s-2.5 9-5.5 9H9.5" /><ellipse cx="9.5" cy="12" rx="5.5" ry="9" /><path d="m7.8 12 1.4 1.4 2-3" /></g>,
  sound: <><path d="M4 9h4l4-4v14l-4-4H4V9Z" /><path d="M15 9a4.4 4.4 0 0 1 0 6m2.2-8.2a7.4 7.4 0 0 1 0 10.4" /></>,
  mute: <><path d="M4 9h4l4-4v14l-4-4H4V9Z" /><path d="m15.5 10 4 4m0-4-4 4" /></>,
} as const;

export type PearlIconName = keyof typeof icons;

export function PearlIcon({ name, className }: { name: PearlIconName; className?: string }) {
  return <svg className={className} aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="24" height="24"
    fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}
