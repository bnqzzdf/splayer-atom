import assert from "node:assert/strict";
import test from "node:test";
import type { Track } from "@shared/types/player";
import {
  canonicalizeComposer,
  classifyEnsembleHeuristic,
  cleanCanonicalWorkTitle,
  computeWorkId,
  extractCatalogToken,
  extractMovementOrderNumber,
  foldDiacritics,
  groupAlbumWorks,
  isClassicalGenre,
  isKnownClassicalComposer,
  lookupConductorInfo,
  normalizeCatalogToken,
  parseCatalogParts,
  parsePerformerRoleText,
  splitClassicalCreditList,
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
  assert.equal(works.length, 2);
  assert.equal(works[0]!.title, "Piano Sonata No. 3 in A Minor, Op. 28");
  assert.equal(works[0]!.catalogNumber, "Op. 28");
  assert.deepEqual(works[0]!.trackIds, ["p1"]);
  assert.equal(works[1]!.source, "heuristic");
  assert.equal(works[1]!.title, "Piano Sonata No. 7 in B-Flat Major, Op. 83");
  assert.equal(works[1]!.catalogNumber, "Op. 83");
  assert.equal(works[1]!.composer, "Serge Prokofiev");
  assert.deepEqual(works[1]!.trackIds, ["p2", "p3", "p4"]);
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

test("catalog parsing preserves sub-numbers and separates performer roles cleanly", () => {
  const op59No1 = parseCatalogParts("String Quartet, Op. 59 No. 1");
  const op59No2 = parseCatalogParts("String Quartet, Op. 59 Nr. 2");
  assert.equal(op59No1?.display, "Op. 59 No. 1");
  assert.equal(op59No2?.display, "Op. 59 No. 2");
  assert.ok(op59No1!.catalogSortKey < op59No2!.catalogSortKey);
  assert.notEqual(
    computeWorkId("Beethoven", "String Quartet", "Op. 59 No. 1"),
    computeWorkId("Beethoven", "String Quartet", "Op. 59 No. 2"),
  );
  assert.equal(
    computeWorkId("贝多芬", "Sinfonie Nr. 9, Op. 125"),
    computeWorkId("Ludwig van Beethoven", "Symphony No. 9 in D minor, Op. 125"),
  );

  assert.equal(classifyEnsembleHeuristic("Berliner Philharmoniker"), "orchestra");
  assert.equal(classifyEnsembleHeuristic("Emerson String Quartet"), "ensemble");
  assert.deepEqual(parsePerformerRoleText("Martha Argerich (piano)"), {
    name: "Martha Argerich",
    instrument: "piano",
    explicitRole: "soloist",
  });
  assert.deepEqual(parsePerformerRoleText("Claudio Abbado (conductor)"), {
    name: "Claudio Abbado",
    explicitRole: "conductor",
  });
});

test("Phase 4 real-library sub-movement Roman suffixes, standalone classical works, and non-classical protection", () => {
  const beethovenTracks: Track[] = [
    makeTrack({
      id: "b9-4a",
      disc: 1,
      track: 1,
      composer: "Ludwig van Beethoven",
      title: 'Symphony No. 9 in D Minor, Op. 125 "Choral": IVa-b. Presto – Allegro assai',
    }),
    makeTrack({
      id: "b9-4c",
      disc: 1,
      track: 2,
      composer: "Ludwig van Beethoven",
      title: 'Symphony No. 9 in D Minor, Op. 125 "Choral": IVc-j. Presto – Allegro assai vivace',
    }),
    makeTrack({
      id: "cs1-a",
      disc: 1,
      track: 3,
      composer: "Ludwig van Beethoven",
      title: "Cello Sonata No. 1 in F Major, Op. 5 No. 1: Ia. Adagio sostenuto –",
    }),
    makeTrack({
      id: "cs1-b",
      disc: 1,
      track: 4,
      composer: "Ludwig van Beethoven",
      title: "Cello Sonata No. 1 in F Major, Op. 5 No. 1: Ib. Allegro",
    }),
    makeTrack({
      id: "cs1-c",
      disc: 1,
      track: 5,
      composer: "Ludwig van Beethoven",
      title: "Cello Sonata No. 1 in F Major, Op. 5 No. 1: Ic. Adagio – Presto",
    }),
    makeTrack({
      id: "cs1-2",
      disc: 1,
      track: 6,
      composer: "Ludwig van Beethoven",
      title: "Cello Sonata No. 1 in F Major, Op. 5 No. 1: II. Rondo. Allegro vivace",
    }),
    makeTrack({
      id: "ov-coriolan",
      disc: 1,
      track: 7,
      composer: "Ludwig van Beethoven",
      title: "Coriolan Overture, Op. 62",
    }),
    makeTrack({
      id: "ov-prometheus",
      disc: 1,
      track: 8,
      composer: "Ludwig van Beethoven",
      title: "Die Geschöpfe des Prometheus, Op. 43: Overture",
    }),
    makeTrack({
      id: "woo40",
      disc: 1,
      track: 9,
      composer: "Ludwig van Beethoven",
      title: "12 Variations in F Major, WoO 40: Theme. Variations 1-12 – Coda",
    }),
    makeTrack({
      id: "satie-1",
      disc: 1,
      track: 10,
      composer: "Erik Satie",
      title: "Gymnopédie No. 1",
    }),
  ];

  const { works, hasClassicalGrouping } = groupAlbumWorks(beethovenTracks);
  assert.equal(hasClassicalGrouping, true);
  assert.equal(works.length, 6);
  assert.deepEqual(works[0]!.trackIds, ["b9-4a", "b9-4c"]);
  assert.deepEqual(works[1]!.trackIds, ["cs1-a", "cs1-b", "cs1-c", "cs1-2"]);
  assert.deepEqual(works[2]!.trackIds, ["ov-coriolan"]);
  assert.equal(works[2]!.title, "Coriolan Overture, Op. 62");
  assert.deepEqual(works[3]!.trackIds, ["ov-prometheus"]);
  assert.equal(works[3]!.title, "Die Geschöpfe des Prometheus, Op. 43");
  assert.deepEqual(works[4]!.trackIds, ["woo40"]);
  assert.equal(works[4]!.title, "12 Variations in F Major, WoO 40");
  assert.deepEqual(works[5]!.trackIds, ["satie-1"]);
  assert.equal(works[5]!.title, "Gymnopédie No. 1");

  // 流行/原声专辑不得误触发独立古典作品
  const ostTracks: Track[] = [
    makeTrack({
      id: "ost-1",
      genre: "Soundtrack",
      artists: [{ name: "Hans Zimmer" }],
      title: "Main Theme Overture",
    }),
    makeTrack({
      id: "ost-2",
      genre: "Pop",
      artists: [{ name: "Jay Chou" }],
      title: "Nocturne",
    }),
  ];
  assert.deepEqual(groupAlbumWorks(ostTracks).works, []);
});

test("splitClassicalCreditList splits Apple Music compound credits while protecting inverted names and ensembles", () => {
  assert.deepEqual(
    splitClassicalCreditList("Alfred Brendel, Vienna Philharmonic & Sir Simon Rattle"),
    ["Alfred Brendel", "Vienna Philharmonic", "Sir Simon Rattle"],
  );
  assert.deepEqual(
    splitClassicalCreditList("Alfons Kontarsky, Aloys Kontarsky, 维也纳爱乐 & 卡尔・伯姆"),
    ["Alfons Kontarsky", "Aloys Kontarsky", "维也纳爱乐", "卡尔・伯姆"],
  );
  assert.deepEqual(
    splitClassicalCreditList("Academy of St Martin in the Fields & Sir Neville Marriner"),
    ["Academy of St Martin in the Fields", "Sir Neville Marriner"],
  );
  assert.deepEqual(
    splitClassicalCreditList("Ludwig van Beethoven & Johann Friedrich Rochlitz", true),
    ["Ludwig van Beethoven", "Johann Friedrich Rochlitz"],
  );
  // 保护倒序人名与带 Chorus 后缀的乐团名
  assert.deepEqual(splitClassicalCreditList("Beethoven, Ludwig van", true), [
    "Beethoven, Ludwig van",
  ]);
  assert.deepEqual(splitClassicalCreditList("London Symphony Orchestra & Chorus"), [
    "London Symphony Orchestra & Chorus",
  ]);

  assert.equal(lookupConductorInfo("Sir Simon Rattle")?.name, "Simon Rattle");
  assert.equal(lookupConductorInfo("卡尔・伯姆")?.name, "Karl Böhm");
  assert.equal(lookupConductorInfo("Sir Neville Marriner")?.name, "Neville Marriner");
  assert.equal(classifyEnsembleHeuristic("维也纳爱乐"), "orchestra");
  assert.equal(classifyEnsembleHeuristic("古乐学会"), "ensemble");
});

test("groupAlbumWorks groups opera scenes, tone poems, and fugues while blocking bare composer works", () => {
  const tristanTracks: Track[] = [
    makeTrack({
      id: "tr-1",
      disc: 1,
      track: 1,
      composer: "Richard Wagner",
      title: "Tristan und Isolde, WWV 90, Act I: Prelude",
    }),
    makeTrack({
      id: "tr-2",
      disc: 1,
      track: 2,
      composer: "Richard Wagner",
      title: "Tristan und Isolde, WWV 90, Act I: Westwärts schweift der Blick",
    }),
    makeTrack({
      id: "tr-3",
      disc: 1,
      track: 3,
      composer: "Richard Wagner",
      title: "Tristan und Isolde, WWV 90, Act I: Frisch weht der Wind der Heimat zu",
    }),
  ];
  const tristanGrouped = groupAlbumWorks(tristanTracks);
  assert.equal(tristanGrouped.works.length, 1);
  assert.deepEqual(tristanGrouped.works[0]!.trackIds, ["tr-1", "tr-2", "tr-3"]);

  const alpineTracks: Track[] = [
    makeTrack({
      id: "alp-1",
      disc: 1,
      track: 1,
      composer: "Richard Strauss",
      title: "An Alpine Symphony, Op. 64, TrV 233: Nacht (Night) -",
    }),
    makeTrack({
      id: "alp-2",
      disc: 1,
      track: 2,
      composer: "Richard Strauss",
      title: "An Alpine Symphony, Op. 64, TrV 233: Sonnenaufgang (Sunrise) -",
    }),
  ];
  const alpineGrouped = groupAlbumWorks(alpineTracks);
  assert.equal(alpineGrouped.works.length, 1);
  assert.deepEqual(alpineGrouped.works[0]!.trackIds, ["alp-1", "alp-2"]);

  const fugueTracks: Track[] = [
    makeTrack({
      id: "fug-1",
      disc: 1,
      track: 1,
      composer: "J.S. Bach",
      title: "The Art of the Fugue, BWV 1080: Contrapunctus I (2015 Remastered Version)",
    }),
    makeTrack({
      id: "fug-2",
      disc: 1,
      track: 2,
      composer: "J.S. Bach",
      title: "The Art of the Fugue, BWV 1080: Contrapunctus II (2015 Remastered Version)",
    }),
  ];
  const fugueGrouped = groupAlbumWorks(fugueTracks);
  assert.equal(fugueGrouped.works.length, 1);
  assert.deepEqual(fugueGrouped.works[0]!.trackIds, ["fug-1", "fug-2"]);

  // 禁止将纯作曲家名前缀切分成为作品名（如 "Mozart"）
  const mozartSingles: Track[] = [
    makeTrack({
      id: "mz-1",
      disc: 1,
      track: 1,
      composer: "Wolfgang Amadeus Mozart",
      title: "Mozart: Adagio in E Major, K. 261",
    }),
    makeTrack({
      id: "mz-2",
      disc: 1,
      track: 2,
      composer: "Wolfgang Amadeus Mozart",
      title: "Mozart: Rondo in A Minor, K. 511",
    }),
  ];
  const mozartGrouped = groupAlbumWorks(mozartSingles);
  assert.equal(mozartGrouped.works.length, 2);
  assert.ok(mozartGrouped.works.every((w) => w.title !== "Mozart"));
  assert.notEqual(mozartGrouped.works[0]!.workId, mozartGrouped.works[1]!.workId);

  assert.equal(
    cleanCanonicalWorkTitle("Tristan und Isolde, WWV 90, Act I", "Richard Wagner", "heuristic"),
    "Tristan und Isolde, WWV 90",
  );
  assert.equal(
    cleanCanonicalWorkTitle(
      'Leonore, Op. 72, Act I: Dialogue. Es wahr, in Wahrheit',
      "Ludwig van Beethoven",
      "heuristic",
    ),
    "Leonore, Op. 72",
  );
  assert.equal(
    cleanCanonicalWorkTitle(
      "Haydn: Die Jahreszeiten - Hob. XXI:3 - Der Frühling: Einleitung - aria",
      "Joseph Haydn",
      "heuristic",
    ),
    "Die Jahreszeiten - Hob. XXI:3 - Der Frühling",
  );
  assert.equal(
    cleanCanonicalWorkTitle("Mozart: Adagio in E Major, K. 261", "Wolfgang Amadeus Mozart", "heuristic"),
    "Adagio in E Major, K. 261",
  );

  assert.equal(
    extractMovementOrderNumber({ title: "Piano Concerto No. 2, Op. 18: I. Moderato" }),
    1,
  );
  assert.equal(
    extractMovementOrderNumber({ title: "Piano Concerto No. 2, Op. 18: II. Adagio sostenuto" }),
    2,
  );
  assert.equal(
    extractMovementOrderNumber({ title: "Rachmaninoff: Piano Concerto No. 2: 2. Adagio sostenuto" }),
    2,
  );
  assert.equal(
    extractMovementOrderNumber({ title: "Movement", movementNumber: 3 }),
    3,
  );
  assert.equal(
    extractMovementOrderNumber({ title: "Cello Sonata, Op. 5 No. 1: Ia. Adagio" }),
    undefined,
  );
  assert.equal(
    extractMovementOrderNumber({ title: "Tristan und Isolde, WWV 90, Act I: Prelude" }),
    undefined,
  );
});
