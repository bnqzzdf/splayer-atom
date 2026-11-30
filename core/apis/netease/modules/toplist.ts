
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

interface RawToplistEntry {
  id?: number | string;
  name?: unknown;
  coverImgUrl?: unknown;
  updateFrequency?: unknown;
  trackCount?: unknown;
  ToplistType?: unknown;
}

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const toplist: NeteaseModule = async (query, request) => {
  const result = await request("/api/toplist", {}, createOption(query, "weapi"));
  const body = result.body as { code?: number; list?: RawToplistEntry[] } | undefined;

  const list = (body?.list ?? [])
    .map((raw) => {
      const id = raw?.id != null ? String(raw.id) : undefined;
      const name = asString(raw?.name);
      if (!id || !name) return null;
      return {
        id,
        name,
        cover: asString(raw?.coverImgUrl),
        updateFrequency: asString(raw?.updateFrequency),
        trackCount: asNumber(raw?.trackCount),
        toplistType: asString(raw?.ToplistType),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return { ...result, body: { ...body, list } };
};

export default toplist;
