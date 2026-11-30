import { createHash } from "node:crypto";

const TTL_MS = 2 * 60 * 1000;
const MAX_ENTRIES = 200;

export const buildCacheKey = (name: string, params: unknown): string => {
  const hash = createHash("md5")
    .update(JSON.stringify(params ?? {}))
    .digest("hex")
    .slice(0, 8);
  return `${name}|${hash}`;
};

export class ProviderResponseCache<T> {
  private readonly entries = new Map<string, { value: T; expireAt: number }>();

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expireAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expireAt: Date.now() + TTL_MS });
  }

  clear(): void {
    this.entries.clear();
  }
}
