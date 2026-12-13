import assert from "node:assert/strict";
import test from "node:test";
import type { Track } from "@shared/types/player";
import {
  canonicalizeComposer,
  computeWorkId,
  extractCatalogToken,
  foldDiacritics,
  groupAlbumWorks,
  isClassicalGenre,
  isKnownClassicalComposer,
  normalizeCatalogToken,
} from "./classicalGrouping";

const makeTrack = (overrides: Partial<Track> & { id: string; title: string }): Track => ({
  source: "local",
  artists: [],
  duration: 180_000,
  ...overrides,
});

test("diacritic folding, catalog extraction, and multilingual composer canonicalization", () => {
  assert.equal(foldDiacritics("Antonín Dvořák"), "Antonin Dvorak");
  assert.equal(foldDiacritics("Béla Bartók"), "Bela Bartok");
  assert.equal(canonicalizeComposer("贝多芬"), "Ludwig van Beethoven");
  assert.equal(canonicalizeComposer("Beethoven, Ludwig van"), "Ludwig van Beethoven");
  assert.equal(canonicalizeComposer("ドヴォルザーク"), "Antonín Dvořák");
  assert.equal(canonicalizeComposer("Dvorak"), "Antonín Dvořák");
  assert.equal(isKnownClassicalComposer("J.S. Bach"), true);
  assert.equal(isKnownClassicalComposer("Unknown Pop Singer"), false);
  assert.equal(isClassicalGenre("Classical"), true);
  assert.equal(isClassicalGenre("古典交响乐"), true);
  assert.equal(isClassicalGenre("Synthwave"), false);

  assert.equal(extractCatalogToken("Symphony No. 5 in C minor, Op. 67"), "Op. 67");
  assert.equal(extractCatalogToken("Goldberg Variations, BWV 988"), "BWV 988");
  assert.equal(extractCatalogToken("Symphony No. 40, KV 550"), "KV 550");
  assert.equal(normalizeCatalogToken("KV 550"), normalizeCatalogToken("K. 550"));
  assert.equal(normalizeCatalogToken("Op. 67"), normalizeCatalogToken("Op.67"));
  assert.equal(
    computeWorkId("贝多芬", "Symphony No. 5", "Op. 67"),
    computeWorkId("Ludwig van Beethoven", "Symphony No. 5", "Op.67"),
  );
});

test("groupAlbumWorks groups explicit Tier 2 WORK tags per disc", () => {
  const tracks: Track[] = [
    makeTrack({
      id: "t1",
      disc: 1,
      track: 1,
      composer: "Ludwig van Beethoven",
      workTitle: "Symphony No. 5 in C minor, Op. 67",
      movementTitle: "I. Allegro con brio",
      movementNumber: 1,
      title: "I. Allegro con brio",
      duration: 420_000,
    }),
    makeTrack({
      id: "t2",
      disc: 1,
      track: 2,
      composer: "Ludwig van Beethoven",
      workTitle: "Symphony No. 5 in C minor, Op. 67",
      movementTitle: "II. Andante con moto",
      movementNumber: 2,
      title: "II. Andante con moto",
      duration: 580_000,
    }),
    makeTrack({
      id: "t3",
      disc: 2,
      track: 1,
      composer: "Ludwig van Beethoven",
      workTitle: "Symphony No. 5 in C minor, Op. 67",
      title: "Encore I",
      duration: 200_000,
    }),
  ];

  const { works, hasClassicalGrouping } = groupAlbumWorks(tracks);
  assert.equal(hasClassicalGrouping, true);
  assert.equal(works.length, 2);
  assert.equal(works[0]!.source, "tag");
  assert.equal(works[0]!.disc, 1);
  assert.equal(works[0]!.catalogNumber, "Op. 67");
  assert.deepEqual(works[0]!.trackIds, ["t1", "t2"]);
  assert.equal(works[0]!.durationMs, 1_000_000);
  assert.equal(works[1]!.disc, 2);
  assert.deepEqual(works[1]!.trackIds, ["t3"]);
});

test("groupAlbumWorks applies conservative Tier 3 fallback for classical movement titles", () => {
  const tracks: Track[] = [
    makeTrack({
      id: "p1",
      disc: 1,
      track: 1,
      genre: "Classical",
      artists: [{ name: "Serge Prokofiev" }],
      title: "Piano Sonata No. 3 in A Minor, Op. 28",
    }),
    makeTrack({
      id: "p2",
      disc: 1,
      track: 2,
      genre: "Classical",
      artists: [{ name: "Serge Prokofiev" }],
      title: "Piano Sonata No. 7 in B-Flat Major, Op. 83: I. Allegro inquieto",
    }),
    makeTrack({
      id: "p3",
      disc: 1,
      track: 3,
      genre: "Classical",
      artists: [{ name: "Serge Prokofiev" }],
      title: "Piano Sonata No. 7 in B-Flat Major, Op. 83: II. Andante caloroso",
    }),
    makeTrack({
      id: "p4",
      disc: 1,
      track: 4,
      genre: "Classical",
      artists: [{ name: "Serge Prokofiev" }],
      title: "Piano Sonata No. 7 in B-Flat Major, Op. 83: III. Precipitato",
    }),
  ];

  const { works, hasClassicalGrouping } = groupAlbumWorks(tracks);
  assert.equal(hasClassicalGrouping, true);
  assert.equal(works.length, 1);
  assert.equal(works[0]!.source, "heuristic");
  assert.equal(works[0]!.title, "Piano Sonata No. 7 in B-Flat Major, Op. 83");
  assert.equal(works[0]!.catalogNumber, "Op. 83");
  assert.equal(works[0]!.composer, "Serge Prokofiev");
  assert.deepEqual(works[0]!.trackIds, ["p2", "p3", "p4"]);
});

test("groupAlbumWorks does not false-positive on pop albums", () => {
  const popTracks: Track[] = [
    makeTrack({
      id: "pop1",
      disc: 1,
      track: 1,
      genre: "Pop",
      artists: [{ name: "Taylor Swift" }],
      title: "Midnight Rain - Intro",
    }),
    makeTrack({
      id: "pop2",
      disc: 1,
      track: 2,
      genre: "Pop",
      artists: [{ name: "Taylor Swift" }],
      title: "Midnight Rain - Finale",
    }),
  ];

  const { works, hasClassicalGrouping } = groupAlbumWorks(popTracks);
  assert.equal(hasClassicalGrouping, false);
  assert.deepEqual(works, []);
});
