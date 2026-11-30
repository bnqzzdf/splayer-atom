import { runtimeFetch } from "@main/atom/runtime/fetch";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;

export const fetchBytes = async (
  url: string,
  options: { timeoutMs?: number; requireImage?: boolean } = {},
): Promise<Buffer | null> => {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, requireImage = false } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await runtimeFetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) return null;
    if (requireImage) {
      const type = (res.headers.get("content-type") ?? "").toLowerCase();
      const acceptable =
        type === "" || type.startsWith("image/") || type.startsWith("application/octet-stream");
      if (!acceptable) return null;
    }

    const contentLength = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) return null;

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BYTES) {
        controller.abort();
        return null;
      }
      chunks.push(value);
    }
    if (total === 0) return null;
    return Buffer.concat(chunks, total);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};
