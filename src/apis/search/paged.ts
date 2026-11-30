import type { SearchResult } from "./index";

const searchTypes = { songs: 0, albums: 8, artists: 9, playlists: 2 } as const;

type SearchCategory = keyof typeof searchTypes;
type SearchApi = <T>(params: Record<string, unknown>) => Promise<T>;

export const pagedSearch =
  <Item, Result>(
    search: SearchApi,
    category: SearchCategory,
    format: (item: Item) => Result,
    maxPageSize = Infinity,
  ) =>
  async (keywords: string, offset: number, limit: number): Promise<SearchResult<Result>> => {
    const pageSize = Math.min(limit, maxPageSize);
    const body = await search<{ total?: number } & Partial<Record<SearchCategory, Item[]>>>({
      keywords,
      type: searchTypes[category],
      page: Math.floor(offset / pageSize) + 1,
      limit: pageSize,
    });
    const items = (body[category] ?? []).map(format);
    const total = body.total ?? items.length;
    return { items, total, hasMore: offset + items.length < total };
  };
