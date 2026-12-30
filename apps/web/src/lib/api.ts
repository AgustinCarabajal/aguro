export class ApiError extends Error { constructor(public status: number, public code: string, msg?: string, public data?: any) { super(msg ?? code); } }

const inflight = new Map<string, Promise<any>>();

/** GET idénticos en vuelo comparten una sola petición (p. ej. dos secciones que piden /feed/drops). */
export function api<T = any>(path: string, opts: { method?: string; body?: unknown; idem?: string } = {}): Promise<T> {
  if (opts.body || (opts.method && opts.method !== 'GET')) return request<T>(path, opts);
  const pending = inflight.get(path);
  if (pending) return pending;
  const p = request<T>(path, opts).finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

async function request<T>(path: string, opts: { method?: string; body?: unknown; idem?: string }): Promise<T> {
  const r = await fetch('/api' + path, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'), credentials: 'include',
    headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.idem ? { 'idempotency-key': opts.idem } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error ?? 'error', j.message, j);
  return j as T;
}
