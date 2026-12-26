import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { voiceCoverage, speechBatches, artCoverage } from "../scripts/voice-coverage.mjs";

const acceptedArt = { poses: ["art-07632.json", "art-07633.json", "art-07634.json", "art-07636.json", "art-07638.json"].flatMap(name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))).poses) };
const addedDirection = (name, direction) => acceptedArt.poses.some(row => row.name === name && row.added.includes(direction));

// Фиктивный корпус: граница между вариантами обращения и настоящей подстановкой.
test("очередь голоса: ты/вы — две статические строки, имя/часы не выдумываются, сон и тихий час исключены", () => {
  const sections = [
    { n: "+комната:чай", l: [["", "Спасибо, {тебе|вам}."], ["", "Спасибо, {тебе|вам}."], ["", "Привет, {имя}."]] },
    { n: "+комната:она:сон", l: [["", "Сплю."]] },
    { n: "+комната:тихий час:старт", l: [["", "Молчим."]] },
    { n: "не комната", l: [["", "Не записывать."]] },
  ];
  const got = voiceCoverage(sections, text => text === "Спасибо, вам." ? "recorded" : "");
  assert.equal(got.fixed, 2);
  assert.equal(got.covered, 1);
  assert.deepEqual(got.missing.map(item => item.text), ["Спасибо, тебе."]);
  assert.equal(got.dynamic.length, 1);
  assert.equal(got.silent.length, 2);
});

test("план длинных записей: точные строки по порядку, целые фразы, лимит инструмента", () => {
  const lines = ["Один.", "Два.", "Три."].map(text => ({ text }));
  const batches = speechBatches(lines, 11);
  assert.deepEqual(batches.map(item => item.text), ["Один.\n\nДва.", "Три."]);
  assert.deepEqual(batches.flatMap(item => item.lines), lines.map(item => item.text));
  for (const limit of [0, 1501, 1.5]) assert.throws(() => speechBatches(lines, limit));
  for (const text of ["", "Один.\nДва.", "А".repeat(1501)]) assert.throws(() => speechBatches([{ text }]));
  assert.deepEqual(speechBatches([]), []);
});

test("ASR-границы: одинаковые слова, дефисы, ошибки окончаний; пропуск крайнего слова/пересечение запрещены", t => {
  const result = spawnSync("python3", ["-c", `
import runpy
m = runpy.run_path('scripts/voice-align.py')
align = m['align']
def w(text, a, b): return {'word': text, 'start': a, 'end': b}
words = [w('наконец-то', .1, .6), w('чай', .7, 1), w('чай', 1.4, 1.8), w('готов', 2, 2.4)]
rows = align(['Наконец-то чай.', 'Чай готов.'], words, 3)
assert [(r['a'], r['b']) for r in rows] == [(.1, 1), (1.4, 2.4)]
assert align(['Чай готов.'], [w('чая', .1, .4), w('готов', .6, 1)], 2)[0]['a'] == .1
for lines, bad in [(['Чай готов.'], [w('готов', .1, .5)]), (['Чай.', 'Готов.'], [w('чай', .1, .5), w('готов', .53, .9)]), (['Чай.'], [w('чай', .1, 5)])]:
    try: align(lines, bad, 2)
    except ValueError: pass
    else: raise AssertionError('Ненадёжная граница принята')
rejected = align(['Чай готов.'], [w('готов', .1, .5)], 2, partial=True)
assert rejected[0]['rejected']
`], { encoding: "utf8" });
  if (result.error?.code === "ENOENT") return t.skip("Python нужен только для сборщика записей");
  assert.equal(result.status, 0, result.stderr);
});

test("0.76.13: шесть улыбок и четыре взгляда существующих поз присутствуют в инвентаре", async () => {
  const art = await artCoverage();
  assert.equal(art.total, 70);
  assert.equal(art.smile, 51);
  assert.equal(art.gaze, 51);
  assert.equal(art.both, 51);
  assert.equal(art.turns, 29);
  for (const name of ["tired2", "home-tired2", "pajama-tired2", "hoodie-tea", "hoodie-read", "hoodie-work"]) assert.ok(!art.missingSmile.includes(name));
  for (const name of ["tea4", "home-tea4", "play", "home-play"]) assert.ok(!art.missingGaze.includes(name));
});

test("0.76.13: все статические строки запасов комнаты записаны; динамические значения не подменены", () => {
  const report = voiceCoverage();
  assert.equal(report.fixed, 642);
  assert.equal(report.covered, report.fixed);
  assert.deepEqual(report.missing, []);
  assert.equal(report.dynamic.length, 54);
  assert.equal(report.silent.length, 31);
});


test("0.76.14: все моргающие позы улыбаются; каждое отсутствующее направление и поворот названо отдельно", async () => {
  const art = await artCoverage();
  assert.deepEqual(art.missingSmile, []);
  assert.equal(art.smile, art.blink);
  assert.equal(art.missingDirections.length, 0);
  assert.equal(new Set(art.missingDirections.map(item => `${item.name}/${item.direction}`)).size, 0);
  assert.equal(art.missingTurns.length, 37);
  assert.ok(!art.missingTurns.some(name => name.endsWith("walk")));
  assert.ok(!art.missingDirections.some(item => item.name === "home-tea4" && item.direction === "lookl"));
  assert.ok(!art.missingDirections.some(item => item.name === "home-tea4" && item.direction === "lookr"));
});


test("0.76.15: принятые взгляды читающей, работающей, играющей и с метёлкой имеют обе стороны", async () => {
  const art = await artCoverage();
  for (const name of ["read", "work3", "play3", "tidy"]) {
    assert.ok(!art.missingDirections.some(item => item.name === name), name);
  }
  // Неудачные правки не входят в покрытие только потому, что был вызван художник.
  for (const name of ["tea3", "tea4", "read2", "work2", "play", "feed"]) {
    assert.equal(art.missingDirections.some(item => item.name === name && item.direction === "lookl"), !addedDirection(name, "lookl"), name);
  }
});


test("0.76.16: шесть принятых взглядов, две разные стороны и отказ от неверных результатов", async () => {
  const art = await artCoverage();
  for (const name of ["home-tea2", "hoodie-tea"]) assert.ok(!art.missingDirections.some(item => item.name === name), name);
  assert.ok(!art.missingDirections.some(item => item.name === "books" && item.direction === "lookl"));
  assert.ok(!art.missingDirections.some(item => item.name === "hoodie-read" && item.direction === "lookr"));
  for (const [name, direction] of [["books", "lookr"], ["pajama-read", "lookl"], ["pajama-read", "lookr"]]) assert.equal(art.missingDirections.some(item => item.name === name && item.direction === direction), !addedDirection(name, direction));
});


test("0.76.17: шесть новых направлений приняты, четыре неверных не засчитаны", async () => {
  const art = await artCoverage();
  for (const [name, direction] of [["tired2", "lookr"], ["pout2", "lookl"], ["pout2", "lookr"], ["home-books", "lookl"], ["hoodie-work", "lookr"], ["pajama-tea", "lookr"]]) assert.ok(!art.missingDirections.some(item => item.name === name && item.direction === direction), `${name}/${direction}`);
  for (const [name, direction] of [["tired2", "lookl"], ["home-books", "lookr"], ["hoodie-work", "lookl"], ["pajama-tea", "lookl"]]) assert.equal(art.missingDirections.some(item => item.name === name && item.direction === direction), !addedDirection(name, direction), `${name}/${direction}`);
});


test("0.76.19: четыре правых взгляда приняты, неверные левые и feed не засчитаны", async () => {
  const art = await artCoverage();
  for (const name of ["home-jealous", "home-pout2", "home-jealous3", "home-tired2"]) {
    assert.ok(!art.missingDirections.some(item => item.name === name && item.direction === "lookr"), `${name}/lookr`);
    if (["home-jealous", "home-tired2"].includes(name)) assert.ok(!art.missingDirections.some(item => item.name === name && item.direction === "lookl"), `${name}/lookl`);
  }
  for (const direction of ["lookl", "lookr"]) assert.equal(art.missingDirections.some(item => item.name === "feed" && item.direction === direction), !addedDirection("feed", direction), `feed/${direction}`);
});


test("0.76.20: три левых взгляда приняты, семь неудачных деталей не засчитаны", async () => {
  const art = await artCoverage();
  for (const name of ["home-pout2", "home-jealous3", "hoodie-read"]) assert.ok(!art.missingDirections.some(item => item.name === name), name);
  for (const [name, direction] of [["home-jealous", "lookl"], ["home-tired2", "lookl"], ["tired2", "lookl"], ["books", "lookr"], ["pajama-tea", "lookl"], ["home-feed", "lookl"], ["home-feed", "lookr"]]) assert.equal(art.missingDirections.some(item => item.name === name && item.direction === direction), !addedDirection(name, direction), `${name}/${direction}`);
});


test("0.76.21: левый взгляд кормящей в худи принят, девять деталей не засчитаны", async () => {
  const art = await artCoverage();
  assert.ok(!art.missingDirections.some(item => item.name === "hoodie-feed" && item.direction === "lookl"));
  for (const [name, direction] of [["hoodie-feed", "lookr"], ["home-jealous", "lookl"], ["home-tired2", "lookl"], ["tired2", "lookl"], ["books", "lookr"], ["pajama-tea", "lookl"], ["home-books", "lookr"], ["home-feed", "lookl"], ["home-feed", "lookr"]]) assert.equal(art.missingDirections.some(item => item.name === name && item.direction === direction), !addedDirection(name, direction), `${name}/${direction}`);
});


test("0.76.22: только hoodie-books слева из десяти деталей; прежние записи голоса сохранены", async () => {
  const art = await artCoverage();
  assert.ok(!art.missingDirections.some(item => item.name === "hoodie-books" && item.direction === "lookl"));
  for (const [name, direction] of [["hoodie-books", "lookr"], ...["jealous", "jealous3", "pajama-read", "pajama-tea2"].flatMap(name => ["lookl", "lookr"].map(direction => [name, direction]))]) assert.equal(art.missingDirections.some(item => item.name === name && item.direction === direction), !addedDirection(name, direction));
});
