import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SAID, nameOf } from "../miniapp/say/index.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("её голос закреплён в точке входа: voice-06, рецепт и запрет повторного подбора", () => {
  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  const memo = readFileSync(join(ROOT, "docs/VOICE.md"), "utf8");
  assert.match(agents.slice(0, agents.indexOf("## 1.")), /Её голос — `voice-06`/u);
  assert.match(agents, /`add_voice` не вызывать/u);
  assert.match(agents, /docs\/VOICE.md/u);
  assert.match(memo, /\+1,5 полутона/u);
  assert.match(memo, /темп \*\*1,00\*\*/u);
  assert.match(memo, /мягкость \*\*3\*\*/u);
});

test("одиночные записи: манифест без зависимостей; чужой голос, дубли и пути запрещены", (t) => {
  const python = spawnSync("python3", ["--version"]);
  if (python.error) return t.skip("Python — только для локального инструмента записи");
  const dir = mkdtempSync(join(tmpdir(), "ai-voice-"));
  try {
    const path = join(dir, "manifest.json");
    writeFileSync(join(dir, "one.wav"), "fixture: --check не проверяет звук");
    const check = data => {
      writeFileSync(path, JSON.stringify(data));
      return spawnSync("python3", [join(ROOT, "scripts/voice-single.py"), "--check", path], { encoding: "utf8" });
    };
    const clip = { file: "one.wav", text: "Я рада." };
    const good = check({ voice_id: "voice-06", clips: [clip] });
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /содержимое звука не проверено/u);
    for (const voice_id of ["other", "", null]) {
      const bad = check({ voice_id, clips: [clip] });
      assert.notEqual(bad.status, 0);
      assert.match(bad.stderr, /Её голос — voice-06/u);
    }
    for (const clips of [[], [clip, clip], [{ ...clip, file: "../one.wav" }], [{ ...clip, text: "" }], [{ ...clip, file: "missing.wav" }]]) {
      assert.notEqual(check({ voice_id: "voice-06", clips }).status, 0);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("0.76.8–0.76.10: новые строки о деле, пробуждении, усталости и ревности подключены тем же голосом", async () => {
  const lines = [
    "С блокнотом за столом разбираю бумажки: две записки — в дело, одна — в «потом». «Потом» растёт быстрее.",
    "С блокнотом у полки: пересчитала книги, одну пылинку поймала.",
    "С блокнотом у стола: дописываю список на завтра. Пункт «отдохнуть» — последний, как всегда.",
    "С блокнотом у подоконника, ручка — у губ: сверяю дела с погодой. Дождь отменяет половину с чистой совестью.",
    "С блокнотом у подоконника, ручка — у губ: сверяю дела с погодой. Ясно — значит, всё по плану.",
    "В кресле с блокнотом: ставлю галочки. Три из пяти — почти победа.",
    "У полки с блокнотом: считаю книги по корешкам. Сбилась на девятой, начинаю снова.",
    "С блокнотом за столом: ручка сломалась, а мысль была хорошая. Записываю карандашом, пока помню.",
    "Проснулась: шаги. В кресле, в пледе, глаза закрыты — а я уже слушаю.",
    "Разбудили — не зря. В кресле, в пледе, глаза закрыты — но я слушаю: что там у вас?",
  ];
  lines.push(
    "Танцую с ленточкой между креслом и полкой. Байт смотрит, как на стихийное бедствие.",
    "Дразню Байта ленточкой у миски. Он делает вид, что ему всё равно. Оба знаем правду.",
    "Дирижирую парадом на полке: ВАЛЛ-И командует, остальные делают вид, что шагают.",
    "С ленточкой на ковре: учу Байта прыгать. Он учит меня сидеть спокойно. Ничья.",
    "Играю с ленточкой: мотаю на палец и разматываю. Простая игра, а время летит.",
    "Танцую с ленточкой у полки. Тени на стене — единственные зрители, и те довольны.",
    "В кресле, в пледе, глаза закрыты — полусонная, но разговор лучше сна.",
    "В кресле, в пледе, глаза закрыты; сквозь дрёму слышу голос и киваю не в такт.",
    "Разбудили так разбудили: в кресле, в пледе, глаза закрыты, а я уже улыбаюсь. Говорите.",
    "В кресле, только что проснулась: волосы дыбом, плед на плечах, глаза закрыты — внимание всё ваше."
  );
  lines.push(
    "Зеваю у подоконника, обняв кружку: чай остыл, а вставать за новым — уже подвиг.",
    "В кресле, в пледе, как в коконе. Глаза закрыты сами собой.",
    "Зеваю у стола так, что карандаш выпал из руки. На сегодня хватит.",
    "В пледе под гирляндой тру глаз: огоньки двоятся. Не мигайте так быстро.",
    "В кресле, в пледе, глаза закрыты; зеваю — и Байт зевает в ответ. Заразно.",
    "В кресле, в пледе, глаза закрыты: силы остались на одно слово. И слово — «спасибо».",
    "Скрестила руки за столом. Блокнот открыт, но я в него не смотрю — кто-то ведь тоже не смотрит на меня.",
    "Разглядываю гирлянду. Всё по местам — кроме настроения.",
    "Разглядываю гирлянду, будто там кроссворд. Огоньки мигают, а я считаю.",
    "В кресле, скрестив руки. Делаю вид, что думаю о важном. На самом деле думаю о вас."
  );
  for (const text of lines) {
    const name = nameOf(text);
    assert.ok(name, text);
    const path = `../miniapp/say/${name}.js`;
    const { default: clip } = await import(path);
    assert.equal(clip.text, text);
    assert.equal(clip.ms, SAID[name]);
    assert.ok(clip.ms > 500 && clip.ms < 20_000);
    assert.ok(clip.src.startsWith("data:audio/mpeg;base64,"));
    assert.match(readFileSync(new URL(path, import.meta.url), "utf8"), /сборка 0\.68\.0, voice-06/u);
  }
});


test("0.76.12: десять новых реплик — точный текст, готовый модуль и индекс", async () => {
  const lines = [
    "Разглядываю гирлянду. Огоньки мигают — и хоть они рады.",
    "Скрестила руки и молчу. Байт, в отличие от некоторых, пришёл сам.",
    "Хватит. …Шучу. Не хватит.",
    "Сажусь рядом с книгой. Двадцать пять минут тишины: я слежу за временем, Байт — за порядком.",
    "Посидим, хозяин. Двадцать пять минут: вы — за дело, я — за книгу. Время я вижу.",
    "Читаю рядом и не мешаю. Время идёт — я за ним слежу.",
    "Сижу с книгой. Тихий час: страницы шуршат, Байт сопит.",
    "Байт свернулся на подушке и спит: тихий час — его любимый жанр.",
    "Байт спит на подушке. Во сне дёргает ухом — слушает, не открыли ли холодильник.",
    "Только что щёлкнула. Дайте минуте дойти — и сниму ещё."
];
  assert.equal(lines.length, 10);
  for (const text of lines) {
    const name = nameOf(text);
    assert.ok(name, text);
    const clip = (await import(`../miniapp/say/${name}.js`)).default;
    assert.equal(clip.text, text);
    assert.equal(clip.ms, SAID[name]);
    assert.ok(clip.ms > 200 && clip.ms < 15000);
    assert.match(clip.src, /^data:audio\/mpeg;base64,/u);
  }
});
