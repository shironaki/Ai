import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { drawSprite } from "../miniapp/scene.js";
import { artCoverage } from "../scripts/voice-coverage.mjs";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07633.json", import.meta.url)));
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
for (const { name, original, patches, added } of manifest.poses) test(`185/0.76.33: принятый левый взгляд ${name}, прежние поля не изменены`, async () => {
  const sprite = (await import(`../miniapp/her/${name}.js`)).default;
  for (const [key, digest] of Object.entries(original)) assert.equal(hash(sprite[key]), digest, `${name}/${key}: исходное поле`);
  for (const key of added) {
    assert.ok(sprite[key]); assert.equal(hash(sprite[key]), patches[key]);
    assert.notEqual(sprite[key].src, sprite.lookr.src);
    assert.match(drawSprite(name, sprite), new RegExp(`id="r-her-${name}-${key}"`, "u"));
  }
});
test("185/0.76.33: четыре реальные детали, восемь неверных генераций не засчитаны", async () => {
  const a = await artCoverage();
  assert.equal(a.total, 70); assert.equal(a.blink, 51); assert.equal(a.gaze, 51);
  assert.equal(a.both, 41); assert.equal(a.missingDirections.length, 10); assert.equal(a.missingTurns.length, 42);
  assert.equal(manifest.poses.flatMap(row => row.added).length, 4);
  for (const name of ["read2", "play", "tired2", "jealous", "pajama-tired2", "hoodie-play"]) assert.ok(a.missingDirections.some(row => row.name === name && row.direction === "lookl"), name);
});
