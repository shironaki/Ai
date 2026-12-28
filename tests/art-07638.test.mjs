import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { drawSprite } from "../miniapp/scene.js";
import { artCoverage } from "../scripts/voice-coverage.mjs";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07638.json", import.meta.url)));
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
for (const { name, original, patches, added } of manifest.poses) test(`185/0.76.38: принятый левый взгляд ${name}, прежние поля не изменены`, async () => {
  const sprite = (await import(`../miniapp/her/${name}.js`)).default;
  for (const [key, digest] of Object.entries(original)) assert.equal(hash(sprite[key]), digest, `${name}/${key}: исходное поле`);
  for (const key of added) {
    assert.ok(sprite[key]); assert.equal(hash(sprite[key]), patches[key]);
    assert.notEqual(sprite[key].src, sprite.lookr.src);
    assert.match(drawSprite(name, sprite), new RegExp(`id="r-her-${name}-${key}"`, "u"));
  }
});

test("185/38: три полных поворота, все семь недостающих направлений закрыты", async () => {
  const { HER_TURNS, turnOf } = await import("../miniapp/scene.js");
  const { artCoverage } = await import("../scripts/voice-coverage.mjs");
  const art = await artCoverage(); assert.equal(art.total, 70); assert.equal(art.both, 51); assert.deepEqual(art.missingDirections, []);
  assert.equal(art.turns, 35); assert.equal(art.missingTurns.length, 31);
  for (const row of manifest.turns) {
    assert.equal(turnOf(row.pose), row.frame); assert.deepEqual(HER_TURNS[row.pose], [row.frame, "l"]);
    const sprite = (await import(`../miniapp/her/${row.pose}.js`)).default;
    const frame = (await import(`../miniapp/her/${row.frame}.js`)).default;
    for (const [key, digest] of Object.entries(row.original)) assert.equal(hash(sprite[key]), digest, `${row.pose}/${key}`);
    assert.equal(hash(frame), row.hash); assert.equal(frame.cx, row.axis); assert.ok(row.difference <= 4.5);
  }
});
