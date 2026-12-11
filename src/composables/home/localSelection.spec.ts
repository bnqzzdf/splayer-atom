import { describe, expect, it } from "vitest";
import type { AlbumSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import {
  collectRecentAlbumKeys,
  pickRediscoverAlbums,
  pickSpotlightAlbum,
  sortRecentlyAddedAlbums,
} from "./localSelection";

const makeAlbum = (id: string, addedAt: number, cover?: string): AlbumSummary => ({
  id,
  name: `Album ${id}`,
  artist: `Artist ${id}`,
  trackCount: 10,
  addedAt,
  cover,
});

describe("Home local album selection helpers", () => {
  it("sortRecentlyAddedAlbums sorts by addedAt desc then name asc and respects limit", () => {
    const albums = [
      makeAlbum("b", 100),
      makeAlbum("c", 300),
      makeAlbum("a", 100),
      makeAlbum("d", 200),
    ];
    expect(sortRecentlyAddedAlbums(albums, 3).map((a) => a.id)).toEqual(["c", "d", "a"]);
  });

  it("pickSpotlightAlbum prefers albums with covers and excludes current album when possible", () => {
    const withCover = makeAlbum("covered", 100, "/covers/a.jpg");
    const withoutCover = makeAlbum("plain", 200);

    for (let i = 0; i < 10; i++) {
      expect(pickSpotlightAlbum([withoutCover, withCover])?.id).toBe("covered");
    }

    expect(pickSpotlightAlbum([withCover, withoutCover], "covered")?.id).toBe("plain");
    expect(pickSpotlightAlbum([withCover], "covered")?.id).toBe("covered");
    expect(pickSpotlightAlbum([])).toBeNull();
  });

  it("pickRediscoverAlbums excludes recentlyAdded, deprioritizes recent plays, and prefers covers", () => {
    const recentAdded = makeAlbum("new", 500, "/covers/new.jpg");
    const recentlyPlayed = makeAlbum("played", 300, "/covers/played.jpg");
    const unheardCovered = makeAlbum("unheard-cover", 200, "/covers/u.jpg");
    const unheardPlain = makeAlbum("unheard-plain", 100);

    const recentTracks: Track[] = [
      {
        id: "t1",
        source: "local",
        title: "Song",
        artists: [{ name: "Artist" }],
        album: { id: "played", name: "Album played" },
        duration: 180000,
      },
    ];
    const recentKeys = collectRecentAlbumKeys(recentTracks);

    const picked = pickRediscoverAlbums(
      [recentAdded, recentlyPlayed, unheardPlain, unheardCovered],
      new Set(["new"]),
      recentKeys,
      2,
    );

    expect(picked.map((a) => a.id)).toEqual(["unheard-cover", "unheard-plain"]);

    const allThree = pickRediscoverAlbums(
      [recentAdded, recentlyPlayed, unheardPlain, unheardCovered],
      new Set(["new"]),
      recentKeys,
      6,
    );
    expect(allThree.map((a) => a.id)).toEqual(["unheard-cover", "unheard-plain", "played"]);
    expect(pickRediscoverAlbums([recentAdded], new Set(["new"]), recentKeys, 6)).toEqual([]);
  });
});
