import assert from "node:assert/strict";
import test from "node:test";
import { parseArtists } from "./metadata";

test("parseArtists preserves ft within an artist name", () => {
  assert.deepEqual(parseArtists("Daft Punk"), [{ name: "Daft Punk" }]);
});

test("parseArtists separates artists at standalone collaboration markers", () => {
  assert.deepEqual(parseArtists("Daft Punk feat. Pharrell Williams"), [
    { name: "Daft Punk" },
    { name: "Pharrell Williams" },
  ]);
  assert.deepEqual(parseArtists("A FT B & C"), [{ name: "A" }, { name: "B" }, { name: "C" }]);
});
