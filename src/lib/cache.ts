// Remembers answers of a slow or rate-limited service for a while, per server instance.
// Failures are not kept, and calls for the same key share one request.
export function cached<T>(ttlMs: number, load: (key: string) => Promise<T>, max = 500) {
  const saved = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string): Promise<T> => {
    const id = key.trim().toLowerCase();
    const hit = saved.get(id);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = load(key);
    saved.delete(id);
    saved.set(id, { until: Date.now() + ttlMs, value });
    if (saved.size > max) saved.delete(saved.keys().next().value!);
    value.catch(() => {
      if (saved.get(id)?.value === value) saved.delete(id);
    });
    return value;
  };
}
