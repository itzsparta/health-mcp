export interface TokenStore<T> {
  get(): Promise<T | null>;
  put(v: T): Promise<void>;
}

export function kvStore<T>(kv: KVNamespace, key: string): TokenStore<T> {
  return {
    get: () => kv.get<T>(key, "json"),
    put: (v) => kv.put(key, JSON.stringify(v)),
  };
}

/** Pour les tests. */
export function memoryStore<T>(initial: T | null): TokenStore<T> & { value: T | null } {
  const s = {
    value: initial,
    get: async () => s.value,
    put: async (v: T) => {
      s.value = v;
    },
  };
  return s;
}
