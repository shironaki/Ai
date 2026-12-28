import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { HER_TURNS, turnOf, drawSprite } from "../miniapp/scene.js";
import { artCoverage } from "../scripts/voice-coverage.mjs";
const manifest = JSON.parse(readFileSync(new URL("./fixtures/art-07639.json", import.meta.url)));
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
for (const row of manifest.turns) test(`185/39: принятый поворот ${row.pose}, прежняя поза/мимика побайтно прежние`, async () => {
  assert.equal(turnOf(row.pose), row.frame); assert.deepEqual(HER_TURNS[row.pose], [row.frame, row.side]);
  const s = (await import(`../miniapp/her/${row.pose}.js`)).default, frame = (await import(`../miniapp/her/${row.frame}.js`)).default;
  for (const [key, digest] of Object.entries(row.original)) assert.equal(hash(s[key]), digest, key);
  assert.equal(hash(frame), row.hash); assert.equal(frame.cx, row.axis); assert.ok(row.difference <= 4.5);
  assert.match(drawSprite(row.frame, frame), new RegExp(`id="r-her-${row.frame}"`, "u"));
});
test("185/39: шесть принятых поворотов, четыре генерации не засчитаны", async () => {
  const a = await artCoverage(); assert.equal(a.total, 70); assert.equal(a.both, 51); assert.equal(a.gaze, 51);
  assert.deepEqual(a.missingDirections, []); assert.equal(a.turns, 35); assert.equal(a.missingTurns.length, 31);
  for (const name of ["home-tired", "home-sleep", "pajama-tired", "pajama-tired2"]) assert.ok(a.missingTurns.includes(name), name);
});
