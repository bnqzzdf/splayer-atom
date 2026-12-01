import assert from "node:assert/strict";
import test from "node:test";
import {
  menuLocations,
  readTrackInfoContext,
  sanitizePlaybackThemes,
  sanitizeTrackInfoResult,
} from "./presentation";

test("track information keeps public metadata and applies the content contract", () => {
  const track = readTrackInfoContext({
    title: " A track ",
    artists: ["A band", 5],
    source: "local",
    album: "An album",
    durationMs: 250000,
    platformId: "/music/a.flac",
    path: "/music/a.flac",
    password: "ignore me",
  });
  assert.deepEqual(track, {
    title: "A track",
    artists: ["A band"],
    source: "local",
    album: "An album",
    durationMs: 250000,
    platformId: undefined,
  });
  const result = sanitizeTrackInfoResult({
    status: "ok",
    entries: [
      {
        id: "recording",
        title: "Recording",
        text: "Paragraph",
        thumbnail: "data:image/png,x",
        links: [
          { label: "Source", url: "https://example.org" },
          { label: "Invalid", url: "javascript:ignored" },
        ],
        facts: [{ label: "Year", value: "2019" }],
        images: ["https://example.org/cover.png", "file:///invalid"],
      },
      { id: "recording", title: "Duplicate" },
    ],
  });
  assert.deepEqual(result, {
    status: "ok",
    entries: [
      {
        id: "recording",
        title: "Recording",
        text: "Paragraph",
        thumbnail: undefined,
        links: [{ label: "Source", url: "https://example.org/" }],
        facts: [{ label: "Year", value: "2019" }],
        images: ["https://example.org/cover.png"],
      },
    ],
  });
  assert.deepEqual(sanitizeTrackInfoResult({ status: "ok", entries: [] }), { status: "empty" });
  assert.deepEqual(sanitizeTrackInfoResult({ status: "unavailable" }), { status: "unavailable" });
});

test("playback themes accept readable hex gradients and limited options", () => {
  const valid = {
    id: "paper",
    label: "Paper",
    background: ["#f8f0df", "#d6c3aa"],
    coverShape: "square",
    motion: "drift",
  };
  assert.deepEqual(
    sanitizePlaybackThemes([
      valid,
      valid,
      { ...valid, id: "invalid-color", background: ["url(file:///x)", "#ffffff"] },
      { ...valid, id: "contrast", background: ["#000000", "#ffffff"] },
    ]),
    [{ ...valid, foreground: "dark" }],
  );
});

test("legacy menu items retain their location while API level 4 can opt into playback", () => {
  const item = { id: "credit", label: "Copy credit", locations: ["nowPlaying"] as ["nowPlaying"] };
  assert.deepEqual(menuLocations(item, 3), ["trackMenu"]);
  assert.deepEqual(menuLocations(item, 4), ["nowPlaying"]);
  assert.deepEqual(menuLocations({ id: "credit", label: "Copy credit" }, 4), ["trackMenu"]);
});
