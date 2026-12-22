import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { drawSprite } from "../miniapp/scene.js";
import { artCoverage } from "../scripts/voice-coverage.mjs";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07634.json", import.meta.url)));
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
for (const { name, original, patches, added } of manifest.poses) test(`185/0.76.34: левый взгляд ${name}, прежние фигура/мимика/оси не изменены`, async () => {
  const sprite = (await import(`../miniapp/her/${name}.js`)).default;
  for (const [key, digest] of Object.entries(original)) assert.equal(hash(sprite[key]), digest, `${name}/${key}`);
  assert.deepEqual(added, ["lookl"]);
  assert.equal(hash(sprite.lookl), patches.lookl);
  assert.notEqual(sprite.lookl.src, sprite.lookr.src);
  assert.match(drawSprite(name, sprite), new RegExp(`id="r-her-${name}-lookl"`, "u"));
  const bytes = Buffer.from(sprite.lookl.src.split(",")[1], "base64");
  assert.equal(bytes.subarray(0, 4).toString(), "RIFF"); assert.equal(bytes.subarray(8, 12).toString(), "WEBP");
});
test("185/0.76.34: шесть принятых деталей, остаток десять направлений и сорок два поворота", async () => {
  const art = await artCoverage();
  assert.deepEqual(manifest.poses.map(row => row.name).sort(), ["home-tea4", "home-work2", "pajama-tea2", "pajama-tea3", "tea4", "work2"]);
  assert.equal(art.total, 70); assert.equal(art.blink, 51); assert.equal(art.smile, 51); assert.equal(art.gaze, 51); assert.equal(art.both, 41); assert.equal(art.turns, 24);
  const missing = ["read2", "play", "tired2", "jealous", "home-read2", "home-play", "home-tired2", "home-jealous", "pajama-tired2", "hoodie-play"];
  assert.deepEqual(art.missingDirections.map(row => row.name).sort(), missing.sort());
  assert.ok(art.missingDirections.every(row => row.direction === "lookl"));
  assert.equal(art.missingTurns.length, 42);
  assert.deepEqual(manifest.stats, { gaze: 51, both: 41, remaining: 10, turnsMissing: 42 });
});
