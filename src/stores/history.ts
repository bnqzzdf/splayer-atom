import localforage from "localforage";
import type { Track } from "@shared/types/player";

const db = localforage.createInstance({ name: "splayer", storeName: "history" });
const HISTORY_KEY = "entries";

const MAX_HISTORY = 500;

export interface HistoryEntry {
  track: Track;
  playedAt: number;
}

const keyOf = (track: Track): string => `${track.source}:${track.id}`;

export const useHistoryStore = defineStore("history", () => {
  const entries = shallowRef<HistoryEntry[]>([]);
  let loadPromise: Promise<void> | null = null;

  const persist = (): void => {
    void db.setItem(HISTORY_KEY, toRaw(entries.value)).catch(() => {});
  };

  const load = (): Promise<void> => {
    if (!loadPromise) {
      loadPromise = db
        .getItem<HistoryEntry[]>(HISTORY_KEY)
        .then((cached) => {
          if (Array.isArray(cached)) entries.value = cached;
        })
        .catch(() => {});
    }
    return loadPromise;
  };

  const record = async (track: Track): Promise<void> => {
    if (!track?.id) return;
    await load();
    const key = keyOf(track);
    const filtered = entries.value.filter((item) => keyOf(item.track) !== key);
    entries.value = [{ track, playedAt: Date.now() }, ...filtered].slice(0, MAX_HISTORY);
    persist();
  };

  const remove = (track: Track): void => {
    const key = keyOf(track);
    const next = entries.value.filter((entry) => keyOf(entry.track) !== key);
    if (next.length === entries.value.length) return;
    entries.value = next;
    persist();
  };

  const clear = (): void => {
    entries.value = [];
    persist();
  };

  const tracks = computed<Track[]>(() => entries.value.map((entry) => entry.track));

  return {
    entries,
    tracks,
    load,
    record,
    remove,
    clear,
  };
});
