import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { artCoverage } from "../scripts/voice-coverage.mjs";
import { drawSprite } from "../miniapp/scene.js";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07632.json", import.meta.url)));
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
for (const { name, added, original, patches } of manifest.poses) test(`185: новые взгляды ${name} встроены, прежняя фигура/мимика сохранены побайтно`, async () => {
  const sprite = (await import(`../miniapp/her/${name}.js`)).default;
  for (const [key, digest] of Object.entries(original)) assert.equal(hash(sprite[key]), digest, `${name}: прежнее поле ${key} сохранено`);
  for (const key of added) {
    assert.ok(sprite[key], `${name}/${key}: взгляд должен быть встроен`);
    assert.equal(hash(sprite[key]), patches[key], `${name}/${key}: принятая деталь не подменена`);
    assert.notEqual(sprite[key].src, sprite.blink.src);
    assert.match(drawSprite(name, sprite), new RegExp(`id="r-her-${name}-${key}"`, "u"));
    const bytes = Buffer.from(sprite[key].src.split(",")[1], "base64");
    assert.equal(bytes.subarray(0, 4).toString(), "RIFF");
    assert.equal(bytes.subarray(8, 12).toString(), "WEBP");
  }
});
test("185: у всех51поз с веками теперь есть настоящий взгляд; остаток не скрыт за счётом", async () => {
  const art = await artCoverage();
  assert.equal(art.total, 70); assert.equal(art.blink, 51); assert.equal(art.smile, 51);
  assert.equal(art.gaze, 51); assert.deepEqual(art.missingGaze, []);
  assert.equal(art.both, 31); assert.equal(art.missingDirections.length, 20);
  assert.equal(art.missingTurns.length, 42);
  assert.equal(manifest.poses.flatMap(row => row.added).length, 23);
});
