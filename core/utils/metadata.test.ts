import assert from "node:assert/strict";
import test from "node:test";
import { parseArtists } from "./metadata";

test("parseArtists preserves ft within an artist name", () => {
  assert.deepEqual(parseArtists("Daft Punk"), [{ name: "Daft Punk" }]);
});

test("parseArtists separates artists at safe delimiters while preserving commas and ampersands", () => {
  assert.deepEqual(parseArtists("Daft Punk feat. Pharrell Williams"), [
    { name: "Daft Punk" },
    { name: "Pharrell Williams" },
  ]);
  assert.deepEqual(parseArtists("A FT B; C / D、E"), [
    { name: "A" },
    { name: "B" },
    { name: "C" },
    { name: "D" },
    { name: "E" },
  ]);
  assert.deepEqual(parseArtists("Beethoven, Ludwig van"), [{ name: "Beethoven, Ludwig van" }]);
  assert.deepEqual(parseArtists("London Symphony Orchestra & Chorus"), [
    { name: "London Symphony Orchestra & Chorus" },
  ]);
});

test("parseArtists accepts pre-split multi-value arrays without re-splitting", () => {
  assert.deepEqual(
    parseArtists(["Martha Argerich / Claudio Abbado", "Berliner Philharmoniker", "  "]),
    [{ name: "Martha Argerich / Claudio Abbado" }, { name: "Berliner Philharmoniker" }],
  );
});
