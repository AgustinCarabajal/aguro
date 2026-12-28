export class ApiError extends Error { constructor(public status: number, public code: string, msg?: string, public data?: any) { super(msg ?? code); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; idem?: string } = {}): Promise<T> {
  const r = await fetch('/api' + path, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'), credentials: 'include',
    headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.idem ? { 'idempotency-key': opts.idem } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error ?? 'error', j.message, j);
  return j as T;
}
