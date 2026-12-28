import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
export function useFetch<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState<string>('');
  const reload = useCallback(() => { if (path) api<T>(path).then(setData).catch((e) => setErr(e.message)); }, [path]);
  useEffect(reload, [reload]);
  return { data, err, reload };
}
