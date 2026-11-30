
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const ARTIST_AREAS = new Set([-1, 7, 96, 8, 16]);
const ARTIST_TYPES = new Set([-1, 1, 2, 3]);

const pickInt = (value: unknown, fallback: number, allowed: Set<number>): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && allowed.has(parsed) ? parsed : fallback;
};

const artistList: NeteaseModule = (query, request) => {
  const data = {
    area: pickInt(query.area, -1, ARTIST_AREAS),
    type: pickInt(query.type, -1, ARTIST_TYPES),
    initial: Number.isInteger(Number(query.initial)) ? Number(query.initial) : -1,
    limit: query.limit ?? 30,
    offset: Number(query.offset ?? 0) || 0,
  };
  return request("/api/v1/artist/list", data, createOption(query, "weapi"));
};

export default artistList;
