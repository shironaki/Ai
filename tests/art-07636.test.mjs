import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { drawSprite } from "../miniapp/scene.js";
import { artCoverage } from "../scripts/voice-coverage.mjs";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07636.json", import.meta.url)));
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
for (const pose of manifest.poses) test(`185/36: левый взгляд ${pose.name}, прежние поля побайтно сохранены`, async () => {
  const s = (await import(`../miniapp/her/${pose.name}.js`)).default;
  for (const [k,v] of Object.entries(pose.original)) assert.equal(hash(s[k]), v, k);
  assert.ok(s.lookl); assert.equal(hash(s.lookl), pose.patch);
  assert.notEqual(s.lookl.src, s.lookr.src);
  assert.match(drawSprite(pose.name, s), new RegExp(`id="r-her-${pose.name}-lookl"`, "u"));
});
test("185/36: обе стороны у44поз, осталось7направлений и40поворотов", async () => {
  const a = await artCoverage();
  assert.equal(a.both, 44); assert.equal(a.gaze, 51); assert.equal(a.missingDirections.length, 7); assert.equal(a.missingTurns.length, 40);
});
