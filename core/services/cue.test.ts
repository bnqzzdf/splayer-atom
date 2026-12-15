import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { decodeAuto } from "../utils/encoding";
import { getCueAudioPaths, inspectCueSheet, parseCueSheet, toCueTrackPath } from "./cue";

const sample = `
REM GENRE Classical
REM DATE 1961
PERFORMER "Serge Prokofiev"
TITLE "Archive Recordings"
FILE "Serge Prokofiev - Archive Recordings.flac" WAVE
  TRACK 01 AUDIO
    TITLE "Piano Sonata No. 3 in A Minor, Op. 28"
    PERFORMER "Serge Prokofiev"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Piano Sonata No. 7 in B-Flat Major, Op. 83: I. Allegro inquieto"
    INDEX 01 07:14:18
  TRACK 03 AUDIO
    TITLE "Piano Sonata No. 7 in B-Flat Major, Op. 83: II. Andante caloroso"
    INDEX 01 15:41:12
`;

describe("parseCueSheet", () => {
  it("区分西欧 CUE、GBK 与 UTF-8", () => {
    for (const title of ["Tänze", "»Rasumowsky«", "Frédéric", "Plötzlich größer"]) {
      const text = `TITLE "${title}"`;
      assert.equal(decodeAuto(Buffer.from(text, "latin1"), true), text);
      assert.equal(decodeAuto(Buffer.from(text), true), text);
    }
    assert.equal(decodeAuto(Buffer.from("d6d0cec4", "hex"), true), "中文");
    assert.equal(decodeAuto(Buffer.from("939294", "hex"), true), "“’”");
  });

  it("EAC 跨文件分轨按 INDEX 01 归属并保留 TRACK 元数据", () => {
    const cue = `TITLE "Tänze"
FILE "01.flac" WAVE
  TRACK 01 AUDIO
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Dance No. 2"
    INDEX 00 02:52:63
FILE "02.flac" WAVE
    INDEX 01 00:00:01
FILE "03.flac" WAVE
  TRACK 03 AUDIO
    INDEX 01 00:00:00`;
    const file = "/music/dances.cue";
    const paths = getCueAudioPaths(cue, file);
    const tracks = parseCueSheet(cue, file, new Map(paths.map((p) => [p, 176000])));
    assert.equal(inspectCueSheet(cue, file)?.indexedTrackCount, 3);
    assert.deepEqual(tracks.map((t) => t.cueAudioPath), paths);
    assert.equal(tracks[0].duration, 176000);
    assert.equal(tracks[1].title, "Dance No. 2");
    assert.equal(tracks[1].cueStartFrame75, 1);
    assert.equal(tracks[2].album?.name, "Tänze");
  });

  it("解析单文件 CUE 并生成分轨时间", () => {
    const cuePath = path.join("C:", "Music", "Archive Recordings.cue");
    const tracks = parseCueSheet(sample, cuePath, 1_200_000);

    assert.equal(tracks.length, 3);
    assert.equal(tracks[0].title, "Piano Sonata No. 3 in A Minor, Op. 28");
    assert.equal(tracks[0].artists[0].name, "Serge Prokofiev");
    assert.equal(tracks[0].album?.name, "Archive Recordings");
    assert.equal(tracks[0].album?.year, 1961);
    assert.equal(tracks[0].track, 1);
    assert.equal(tracks[0].cueStartMs, 0);
    assert.equal(tracks[0].cueEndMs, 434_240);
    assert.equal(tracks[0].cueStartFrame75, 0);
    assert.equal(tracks[0].cueEndFrame75, 32_568);
    assert.equal(tracks[0].duration, 434_240);
    assert.equal(tracks[1].cueStartFrame75, 32_568);
    assert.equal(tracks[1].cueEndFrame75, 70_587);
    assert.equal(tracks[2].cueEndMs, 1_200_000);
    assert.equal(tracks[2].cueEndFrame75, undefined);
  });

  it("保留 CUE 75fps 原始边界，不用毫秒反推 Direct sample 边界", () => {
    const cuePath = path.join("C:", "Music", "exact.cue");
    const tracks = parseCueSheet(
      `FILE "exact.flac" WAVE\n  TRACK 01 AUDIO\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    INDEX 01 00:00:01`,
      cuePath,
      10_000,
    );

    assert.equal(tracks[0].cueEndMs, 13);
    assert.equal(tracks[0].cueEndFrame75, 1);
    assert.equal(tracks[1].cueStartFrame75, 1);
  });

  it("生成稳定且可入库的虚拟路径", () => {
    assert.equal(toCueTrackPath("D:/a/b.cue", 7), "cue://D:/a/b.cue#track=07");
  });

  it("解析多 FILE CUE 与古典元数据指令 (SONGWRITER / CATALOG / ISRC / REM)", () => {
    const multiCue = `
CATALOG 0028947751234
REM GENRE "Classical"
REM DATE 1963-10-14
REM DISCNUMBER 2
REM TOTALDISCS 5
REM DISCSUBTITLE "Symphonies Nos. 5 & 7"
REM LABEL "Deutsche Grammophon"
REM CONDUCTOR "Herbert von Karajan"
REM ENSEMBLE "Berliner Philharmoniker"
SONGWRITER "Ludwig van Beethoven"
PERFORMER "Herbert von Karajan; Berliner Philharmoniker"
TITLE "Beethoven: 9 Symphonies"
FILE "01-sym5.flac" WAVE
  TRACK 01 AUDIO
    TITLE "I. Allegro con brio"
    ISRC DEF056300101
    REM WORK "Symphony No. 5 in C minor, Op. 67"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "II. Andante con moto"
    REM WORK "Symphony No. 5 in C minor, Op. 67"
    INDEX 01 07:10:00
FILE "02-sym7.flac" WAVE
  TRACK 03 AUDIO
    TITLE "I. Poco sostenuto - Vivace"
    REM COMPOSER "Ludwig van Beethoven"
    REM WORK "Symphony No. 7 in A major, Op. 92"
    INDEX 01 00:00:00
`;
    const cuePath = path.join("/music", "Beethoven", "disc2.cue");
    const audioPaths = getCueAudioPaths(multiCue, cuePath);
    assert.deepEqual(audioPaths, [
      path.resolve("/music/Beethoven/01-sym5.flac"),
      path.resolve("/music/Beethoven/02-sym7.flac"),
    ]);
    const inspection = inspectCueSheet(multiCue, cuePath);
    assert.equal(inspection?.indexedTrackCount, 3);
    assert.equal(inspection?.audioPaths.length, 2);

    const durations = new Map<string, number>([
      [audioPaths[0]!, 900_000],
      [audioPaths[1]!, 750_000],
    ]);
    const tracks = parseCueSheet(multiCue, cuePath, durations);
    assert.equal(tracks.length, 3);
    assert.equal(tracks[0]!.composer, "Ludwig van Beethoven");
    assert.equal(tracks[0]!.catalogNumber, "0028947751234");
    assert.equal(tracks[0]!.label, "Deutsche Grammophon");
    assert.equal(tracks[0]!.conductor, "Herbert von Karajan");
    assert.equal(tracks[0]!.ensemble, "Berliner Philharmoniker");
    assert.equal(tracks[0]!.disc, 2);
    assert.equal(tracks[0]!.discTotal, 5);
    assert.equal(tracks[0]!.discSubtitle, "Symphonies Nos. 5 & 7");
    assert.equal(tracks[0]!.recordingDate, "1963-10-14");
    assert.equal(tracks[0]!.genre, "Classical");
    assert.equal(tracks[0]!.isrc, "DEF056300101");
    assert.equal(tracks[0]!.workTitle, "Symphony No. 5 in C minor, Op. 67");
    assert.equal(tracks[0]!.cueAudioPath, audioPaths[0]);
    assert.equal(tracks[0]!.duration, 430_000);
    assert.equal(tracks[1]!.duration, 470_000);
    assert.equal(tracks[2]!.cueAudioPath, audioPaths[1]);
    assert.equal(tracks[2]!.duration, 750_000);
    assert.equal(tracks[2]!.workTitle, "Symphony No. 7 in A major, Op. 92");
  });
});
