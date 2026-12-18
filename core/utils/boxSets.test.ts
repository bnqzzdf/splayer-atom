import assert from "node:assert/strict";
import test from "node:test";
import {
  detectBoxSets,
  extractLeadingDiscOrder,
  makeBoxSetDirKey,
  type BoxSetCandidateAlbum,
  type BoxSetOverrideRecord,
} from "./boxSets";

const makeAlbum = (
  overrides: Partial<BoxSetCandidateAlbum> & { albumId: string; title: string; albumDir: string },
): BoxSetCandidateAlbum => ({
  trackCount: 8,
  durationMs: 3_600_000,
  workCount: 2,
  formats: ["FLAC 24bit/96kHz"],
  ...overrides,
});

test("extractLeadingDiscOrder parses numbered disc folders cleanly", () => {
  assert.deepEqual(extractLeadingDiscOrder("01 - Abbado Beethoven"), { order: 1, label: "CD 1" });
  assert.deepEqual(extractLeadingDiscOrder("CD15 Rachmaninov"), { order: 15, label: "CD15" });
  assert.deepEqual(extractLeadingDiscOrder("082 - Cantatas"), { order: 82, label: "CD 82" });
  assert.deepEqual(extractLeadingDiscOrder("Vol. 3 - Concertos"), { order: 3, label: "Vol. 3" });
  assert.equal(extractLeadingDiscOrder("Goldberg Variations"), null);
});

test("Strategy 1 (auto-dir) detects box-cue and sequentially numbered directories with zero false positives", () => {
  const albums: BoxSetCandidateAlbum[] = [
    // 正例 1: 显式套装目录名（41 CDs）
    makeAlbum({
      albumId: "abb-1",
      title: "Symphonies 1 & 2",
      albumDir: "/music/Claudio Abbado - Symphony Edition (41 CDs)/Abbado Beethoven",
      label: "Deutsche Grammophon",
      year: 2000,
      composerSummary: "Ludwig van Beethoven",
      hasBooklet: true,
    }),
    makeAlbum({
      albumId: "abb-2",
      title: "Symphony No. 5",
      albumDir: "/music/Claudio Abbado - Symphony Edition (41 CDs)/Abbado Mahler",
      label: "Deutsche Grammophon",
      year: 2004,
      composerSummary: "Gustav Mahler",
    }),
    makeAlbum({
      albumId: "abb-3",
      title: "Symphony No. 4",
      albumDir: "/music/Claudio Abbado - Symphony Edition (41 CDs)/Abbado Brahms",
      label: "Deutsche Grammophon",
      year: 1990,
      composerSummary: "Johannes Brahms",
    }),

    // 正例 2: >= 75% 顺序编号子目录
    makeAlbum({
      albumId: "seq-2",
      title: "Brandenburg Concertos",
      albumDir: "/music/Karl Richter Edition/02 - Brandenburg",
    }),
    makeAlbum({
      albumId: "seq-1",
      title: "St Matthew Passion",
      albumDir: "/music/Karl Richter Edition/01 - Matthew",
    }),
    makeAlbum({
      albumId: "seq-3",
      title: "Mass in B minor",
      albumDir: "/music/Karl Richter Edition/03 - Mass",
    }),

    // 反例 1: 普通艺人目录（/music/Apple/郎朗），无套装词且无顺序编号
    makeAlbum({
      albumId: "ll-1",
      title: "Chopin Nocturnes",
      albumDir: "/music/Apple/郎朗/Chopin",
    }),
    makeAlbum({
      albumId: "ll-2",
      title: "Goldberg Variations",
      albumDir: "/music/Apple/郎朗/Goldberg",
    }),
    makeAlbum({
      albumId: "ll-3",
      title: "Liszt Piano Works",
      albumDir: "/music/Apple/郎朗/Liszt",
    }),

    // 反例 2: 通用分类目录 Compilations（即使子目录带编号也不得误判）
    makeAlbum({
      albumId: "comp-1",
      title: "Mix 1",
      albumDir: "/music/Apple/Compilations/01 - Hits",
    }),
    makeAlbum({
      albumId: "comp-2",
      title: "Mix 2",
      albumDir: "/music/Apple/Compilations/02 - More Hits",
    }),
    makeAlbum({
      albumId: "comp-3",
      title: "Mix 3",
      albumDir: "/music/Apple/Compilations/03 - Best",
    }),

    // 反例 3: 扫描根目录直接子专辑（即使带编号也不得把扫描根目录当套装）
    makeAlbum({
      albumId: "root-1",
      title: "Root 1",
      albumDir: "/scanroot/01 - One",
    }),
    makeAlbum({
      albumId: "root-2",
      title: "Root 2",
      albumDir: "/scanroot/02 - Two",
    }),
    makeAlbum({
      albumId: "root-3",
      title: "Root 3",
      albumDir: "/scanroot/03 - Three",
    }),
  ];

  const detected = detectBoxSets(albums, ["/music", "/scanroot"]);
  assert.equal(detected.length, 2);

  const abbado = detected.find((b) => b.summary.title.includes("Abbado"));
  assert.ok(abbado);
  assert.equal(abbado.summary.source, "auto-dir");
  assert.equal(abbado.summary.discCount, 3);
  assert.equal(abbado.summary.yearRange, "1990–2004");
  assert.equal(abbado.summary.label, "Deutsche Grammophon");
  assert.equal(abbado.summary.hasBooklet, true);

  const richter = detected.find((b) => b.summary.title === "Karl Richter Edition");
  assert.ok(richter);
  assert.equal(richter.summary.source, "auto-dir");
  assert.deepEqual(
    richter.discs.map((d) => d.albumId),
    ["seq-1", "seq-2", "seq-3"],
  );
});

test("Strategy 2 (auto-series) detects Beethoven 2020 and Argerich DG Complete Recordings series", () => {
  const albums: BoxSetCandidateAlbum[] = [
    makeAlbum({
      albumId: "b2020-1",
      title: "Beethoven 2020 – Symphonies",
      albumDir: "/music/Apple/Beethoven/Symphonies",
    }),
    makeAlbum({
      albumId: "b2020-2",
      title: "Beethoven 2020 – Piano Concertos",
      albumDir: "/music/Apple/Beethoven/Piano Concertos",
    }),
    makeAlbum({
      albumId: "b2020-3",
      title: "Beethoven 2020 – String Quartets",
      albumDir: "/music/Apple/Beethoven/String Quartets",
    }),
    makeAlbum({
      albumId: "arg-1",
      title: "Argerich A-Z: Solo Piano (Complete Recordings on Deutsche Grammophon)",
      albumDir: "/music/Apple/Argerich/Solo",
    }),
    makeAlbum({
      albumId: "arg-2",
      title: "Argerich A-Z: Concertos (Complete Recordings on Deutsche Grammophon)",
      albumDir: "/music/Apple/Argerich/Concertos",
    }),
    makeAlbum({
      albumId: "arg-3",
      title: "Argerich A-Z: Chamber Music (Complete Recordings on Deutsche Grammophon)",
      albumDir: "/music/Apple/Argerich/Chamber",
    }),
    // 仅 2 张不应成套
    makeAlbum({
      albumId: "small-1",
      title: "Mozart 225 – Operas",
      albumDir: "/music/Apple/Mozart/Operas",
    }),
    makeAlbum({
      albumId: "small-2",
      title: "Mozart 225 – Symphonies",
      albumDir: "/music/Apple/Mozart/Symphonies",
    }),
  ];

  const detected = detectBoxSets(albums, ["/music"]);
  assert.equal(detected.length, 2);

  const beethoven = detected.find((b) => b.summary.title === "Beethoven 2020");
  assert.ok(beethoven);
  assert.equal(beethoven.summary.source, "auto-series");
  assert.equal(beethoven.summary.discCount, 3);

  const argerich = detected.find((b) =>
    b.summary.title.includes("Complete Recordings on Deutsche Grammophon"),
  );
  assert.ok(argerich);
  assert.equal(argerich.summary.source, "auto-series");
  assert.equal(argerich.summary.title, "Argerich — Complete Recordings on Deutsche Grammophon");
  assert.equal(argerich.summary.discCount, 3);
});

test("manual box_set_overrides support include, rename, and exclude", () => {
  const albums: BoxSetCandidateAlbum[] = [
    makeAlbum({ albumId: "a1", title: "Vol 1", albumDir: "/music/CustomBox/CD1" }),
    makeAlbum({ albumId: "a2", title: "Vol 2", albumDir: "/music/CustomBox/CD2" }),
    makeAlbum({ albumId: "b1", title: "Beethoven 2020 – Symphonies", albumDir: "/music/B/Symphonies" }),
    makeAlbum({ albumId: "b2", title: "Beethoven 2020 – Sonatas", albumDir: "/music/B/Sonatas" }),
    makeAlbum({ albumId: "b3", title: "Beethoven 2020 – Quartets", albumDir: "/music/B/Quartets" }),
  ];

  const overrides: BoxSetOverrideRecord[] = [
    {
      targetKey: makeBoxSetDirKey("/music/CustomBox"),
      action: "include",
      title: "My Custom 2-CD Set",
      updatedAt: 100,
    },
    {
      targetKey: "series:prefix:beethoven 2020",
      action: "exclude",
      updatedAt: 100,
    },
  ];

  const detected = detectBoxSets(albums, ["/music"], overrides);
  assert.equal(detected.length, 1);
  assert.equal(detected[0]!.summary.source, "manual");
  assert.equal(detected[0]!.summary.title, "My Custom 2-CD Set");
  assert.equal(detected[0]!.summary.discCount, 2);
});

test("multi-layer box set preserves discDir order, extracts official sections, and falls back to DISCNUMBER", () => {
  const root = "/music/Beethoven - BTHVN 2020 - The New Complete Edition (118 CD) (FLAC_split)";
  const orchestralParent = `${root}/FLAC/(001-023) Orchestral Music`;
  const stageParent = `${root}/FLAC/(024-031) Music for the Stage`;

  // Deliberately pass out-of-order members whose albumDir was stripped by localAlbumRoot()
  const albums: BoxSetCandidateAlbum[] = [
    makeAlbum({
      albumId: "cd-25",
      title: "Dances & Marches WoO 7, 8",
      albumDir: stageParent,
      discDir: `${stageParent}/CD 025`,
      discNumber: 25,
    }),
    makeAlbum({
      albumId: "cd-24",
      title: "Ritterballett / The Creatures of Prometheus",
      albumDir: stageParent,
      discDir: `${stageParent}/CD 024`,
      discNumber: 24,
    }),
    makeAlbum({
      albumId: "cd-3",
      title: "Coriolan / Symphony No. 5",
      albumDir: orchestralParent,
      discDir: `${orchestralParent}/CD 003`,
      discNumber: 3,
    }),
    makeAlbum({
      albumId: "cd-1",
      title: "Symphonies nos. 1 & 2",
      albumDir: orchestralParent,
      discDir: `${orchestralParent}/CD 001`,
      discNumber: 1,
    }),
    makeAlbum({
      albumId: "cd-2",
      title: "Symphonies nos. 3 & 4",
      albumDir: orchestralParent,
      discDir: `${orchestralParent}/CD 002`,
      discNumber: 2,
    }),
  ];

  const overrides: BoxSetOverrideRecord[] = [
    {
      targetKey: makeBoxSetDirKey(root),
      action: "include",
      title: "BTHVN 2020",
      updatedAt: 100,
    },
  ];

  const detected = detectBoxSets(albums, ["/music"], overrides);
  assert.equal(detected.length, 1);
  const discs = detected[0]!.discs;
  assert.deepEqual(
    discs.map((d) => [d.albumId, d.discOrder, d.dirName, d.sectionTitle, d.sectionOrder]),
    [
      ["cd-1", 1, "CD 001", "Orchestral Music", 1],
      ["cd-2", 2, "CD 002", "Orchestral Music", 1],
      ["cd-3", 3, "CD 003", "Orchestral Music", 1],
      ["cd-24", 24, "CD 024", "Music for the Stage", 2],
      ["cd-25", 25, "CD 025", "Music for the Stage", 2],
    ],
  );

  // When folders have no leading CD number, distinct DISCNUMBER values still sort discs accurately
  const unnumberedAlbums: BoxSetCandidateAlbum[] = [
    makeAlbum({
      albumId: "u-3",
      title: "Zeta Quartet",
      albumDir: "/music/UnnumberedBox/Zeta",
      discDir: "/music/UnnumberedBox/Zeta",
      discNumber: 3,
    }),
    makeAlbum({
      albumId: "u-1",
      title: "Alpha Overture",
      albumDir: "/music/UnnumberedBox/Omega",
      discDir: "/music/UnnumberedBox/Omega",
      discNumber: 1,
    }),
    makeAlbum({
      albumId: "u-2",
      title: "Beta Concerto",
      albumDir: "/music/UnnumberedBox/Beta",
      discDir: "/music/UnnumberedBox/Beta",
      discNumber: 2,
    }),
  ];
  const unnumbered = detectBoxSets(unnumberedAlbums, ["/music"], [
    { targetKey: makeBoxSetDirKey("/music/UnnumberedBox"), action: "include", updatedAt: 100 },
  ]);
  assert.deepEqual(
    unnumbered[0]!.discs.map((d) => d.albumId),
    ["u-1", "u-2", "u-3"],
  );
});

test("scattered auto-series and album-selection manual box sets omit artist folder sections and sort by Vol/title", () => {
  const bachAlbums: BoxSetCandidateAlbum[] = [
    makeAlbum({
      albumId: "bach-1",
      title: "Bach 333: 4-Part Chorales (Vol. 1)",
      albumDir: "/music/Tidal/albums/Augsburger Domsingknaben/2018 - Chorales Vol 1",
    }),
    makeAlbum({
      albumId: "bach-2",
      title: "Bach 333: Organ Works",
      albumDir: "/music/Tidal/albums/Christian Schmitt/2018 - Organ Works",
    }),
    makeAlbum({
      albumId: "bach-3",
      title: "Bach 333: Harpsichord Works",
      albumDir: "/music/Tidal/albums/Justin Taylor/2018 - Harpsichord Works",
    }),
    makeAlbum({
      albumId: "bach-4",
      title: "Bach 333: Bach à la Jazz",
      albumDir: "/music/Tidal/albums/Various Artists/2018 - Bach a la Jazz",
    }),
  ];

  const ansermetAlbums: BoxSetCandidateAlbum[] = [
    makeAlbum({
      albumId: "ans-7",
      title: "Ernest Ansermet Collection, Vol. 7 : Hommage à l'Espagne",
      albumDir: "/music/Tidal/albums/Arthur Rubinstein, Ernest Ansermet/2017 - Vol 7",
    }),
    makeAlbum({
      albumId: "ans-3",
      title: "Ernest Ansermet Collection, Vol. 3 : Piano Concerto No. 5 and Symphony No. 5",
      albumDir: "/music/Tidal/albums/Ernest Ansermet, Rudolf Serkin/2016 - Vol 3",
    }),
    makeAlbum({
      albumId: "ans-1",
      title: "Ernest Ansermet Collection, Vol. 1: Les illuminations et War Requiem, Pt. 1",
      albumDir: "/music/Tidal/albums/Ernest Ansermet/2016 - Vol 1",
    }),
    makeAlbum({
      albumId: "ans-2",
      title: "Ernest Ansermet Collection, Vol. 2: War Requiem, Pt. 2",
      albumDir: "/music/Tidal/albums/Ernest Ansermet/2016 - Vol 2",
    }),
  ];

  const overrides: BoxSetOverrideRecord[] = [
    {
      targetKey: "manual:ansermet",
      action: "include",
      title: "Ernest Ansermet Collection",
      albumIds: ["ans-7", "ans-3", "ans-1", "ans-2"],
      updatedAt: 100,
    },
  ];

  const detected = detectBoxSets([...bachAlbums, ...ansermetAlbums], ["/music"], overrides);
  const bach = detected.find((b) => b.summary.title === "Bach 333");
  const ansermet = detected.find((b) => b.summary.title === "Ernest Ansermet Collection");
  assert.ok(bach);
  assert.ok(ansermet);

  assert.equal(
    bach.discs.every((d) => d.sectionTitle === undefined && d.sectionOrder === undefined),
    true,
  );
  assert.deepEqual(
    bach.discs.map((d) => d.albumId),
    ["bach-1", "bach-4", "bach-3", "bach-2"],
  );

  assert.equal(
    ansermet.discs.every((d) => d.sectionTitle === undefined && d.sectionOrder === undefined),
    true,
  );
  assert.deepEqual(
    ansermet.discs.map((d) => [d.albumId, d.discOrder, d.discLabel]),
    [
      ["ans-1", 1, "Vol. 1"],
      ["ans-2", 2, "Vol. 2"],
      ["ans-3", 3, "Vol. 3"],
      ["ans-7", 7, "Vol. 7"],
    ],
  );
});
