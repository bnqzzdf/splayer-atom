import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

const fixture = resolve(
  process.cwd(),
  "core/services/fixtures/coreOnlinePlaybackAcceptance.mock.ts",
);

test("Core online playback lifecycle passes deterministic acceptance harness", () => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-test-module-mocks", "--import", "tsx", "--test", fixture],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: resolve(process.cwd(), "tsconfig.node.json"),
      },
    },
  );

  assert.equal(
    result.status,
    0,
    [result.stdout, result.stderr].filter(Boolean).join("\n") || "acceptance harness failed",
  );
});
