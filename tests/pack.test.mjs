/**
 * Упаковка словаря (0.42.0, `tgcloud/lib/pack.js`): русская буква — один байт. Здесь — что упаковка ничего не
 * теряет и что собранные модули словаря действительно лёгкие.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { slimCloud } = await import("../scripts/slim.mjs");
const { swap, pack, unpack, PAIRS } = await import("../tgcloud/lib/pack.js");
const { build, literal, PARTS, DIRECTORY, SOURCE } = await import("../scripts/phrases.mjs");
const { parseCatalogue, SECTIONS } = await import("../tgcloud/lib/phrasebook.js");

test("упаковка: таблица — пары без повторов; перестановка обратима на любом тексте", () => {
  const [from, to] = PAIRS;
  assert.equal(from.length, to.length);
  assert.equal(new Set(from + to).size, from.length * 2, "знак встречается в таблице один раз");
  // Вторая строка — только знаки в один байт, и ни один из них не нужно экранировать ни в запросе, ни в шаблонной строке.
  assert.match(to, /^[A-Za-z#&<>]+$/u);
  assert.ok(!/[\\`$"]/u.test(to));
  // Все строчные буквы, кроме «ъ», и самые частые заглавные.
  for (const letter of "абвгдежзийклмнопрстуфхцчшщыьэюяё") assert.ok(from.includes(letter), letter);
  for (const text of [
    "", "привет", "Привет, хозяин — «как дела»?", "hello, world: lo-fi & Telegram #1 <b>", "ъЪЫЩЮЁ ёжик", "😏 ｡◕‿◕｡ 🫡", "\\S+ {0,4}$ `код` ${x}",
    "строка\nвторая\r\nтретья\u2028четвёртая", JSON.stringify({ n: "тема", w: ["раз", "two"], p: ["^(?:я )(?:\\S+ ){0,4}$"], l: [["хозяин,ночь", "Доброй ночи.\\nСпите."]] }),
  ]) {
    assert.equal(swap(swap(text)), text, JSON.stringify(text));
    assert.equal(swap(text).length, text.length);
  }
  assert.equal(swap("привет"), "pqicfs");
  assert.equal(swap("\"—«»"), "#&<>");
  assert.equal(swap("#&<>"), "\"—«»");
  // Длинный текст — кусками: граница куска ничего не рвёт.
  const long = "Привет, мир — «да»! 😏 ".repeat(3000);
  assert.equal(swap(swap(long)), long);
  assert.deepEqual(unpack(pack({ "ключ": ["значение", 1, null, true, "a\"b\\c"] })), { "ключ": ["значение", 1, null, true, "a\"b\\c"] });
});

test("упаковка: запись шаблонной строкой возвращает тот же текст", () => {
  for (const text of ["", "просто", "a\\b", "`код`", "${x} и $ {y} и $", "\\`\\${", "строка\nвторая", "\\S+ {0,4}$", "конец\\"]) {
    assert.equal(runInNewContext(literal(text)), text, JSON.stringify(text));
  }
});

test("упаковка: модули словаря — тот же словарь, формат и строки совпадают с документом", () => {
  const text = readFileSync(SOURCE, "utf8"), { sections } = parseCatalogue(text);
  // Распакованное — ровно то, что разобрано из документа: темы, вызовы, шаблоны, строки, пометки.
  assert.deepEqual(SECTIONS, sections);
  const made = build(text);
  let rows = 0;
  for (const name of PARTS) {
    const file = readFileSync(join(DIRECTORY, name), "utf8"), body = file.slice(file.indexOf("export const PART = "));
    // Одна тема — одна строка; смена таблицы !2 может менять ссылки и в других строках.
    const lines = body.split("\n");
    assert.equal(lines[0], "export const PART = `!2");
    assert.match(lines[1], /^\[(?:#[A-Za-z]{4,}#(?:,#[A-Za-z]{4,}#)*)?\]$/u);
    assert.equal(lines[2], "[");
    assert.equal(lines.at(-2), "]`;");
    rows += lines.length - 5;
    // PUA-ссылки стоят три байта: прежняя доля однобайтных букв больше не мера веса.
    // Реальная чистая экономия с декодером проверяется ниже на всём корпусе.
    assert.match(body, /[\uE000-\uE3FF]/u, "повторы действительно заменены ссылками");
    assert.ok(!body.includes("\""), `${name}: кавычек в упакованном нет — в запросе каждая стоила бы два байта`);
    assert.equal(made[name].replace(/\r\n/gu, "\n"), file.replace(/\r\n/gu, "\n"));
  }
  assert.equal(rows, sections.length);
  // Сколько это даёт: словарь в запросе — меньше 560 КБ (до упаковки было 883 КБ при 861 теме).
  const weight = PARTS.reduce((sum, name) => sum + Buffer.byteLength(JSON.stringify(readFileSync(join(DIRECTORY, name), "utf8"))), 0);
  assert.ok(weight < Buffer.byteLength(JSON.stringify(sections)) * 0.7, `словарь в запросе: ${weight} байт`);
  assert.ok(readFileSync(join(ROOT, "tgcloud/lib/phrasebook.js"), "utf8").includes("unpack(FIRST)"));
});

test("0.76.10: структурный формат обратим, а прежний JSON по-прежнему читается", async () => {
  const { packSection, SECTION_FORMAT } = await import("../tgcloud/lib/pack.js");
  assert.equal(typeof packSection, "function");
  assert.equal(SECTION_FORMAT, "!1\n");
  const rows = [
    { n: "__proto__", w: [], p: [], l: [] },
    { n: "emoji 😏 ёжик ъЪ", w: ["a\"b\\c", "` ${x}", "\u0000\r\n\u2028\u2029"], p: ["^(?:я )(?:\\S+ ){0,4}$"], l: [["", ""], ["хозяин,ночь", "Доброй ночи.\nСпите."], ["", "[a,b] и {ты|вы}"]] },
  ];
  const encoded = SECTION_FORMAT + `[\n${rows.map(packSection).join(",\n")}\n]`;
  assert.deepEqual(unpack(encoded), rows);
  assert.deepEqual(unpack(SECTION_FORMAT + pack([])), []);
  assert.deepEqual(unpack(pack(rows)), rows, "старые опубликованные данные читаются новым декодером");
  assert.equal(rows[0].n, "__proto__", "сборщик не меняет исходные объекты");
});

test("0.76.10: неизвестный формат и повреждённая структура не превращаются в пустой словарь", async () => {
  const { packSection, SECTION_FORMAT } = await import("../tgcloud/lib/pack.js");
  assert.equal(typeof packSection, "function");
  assert.throws(() => unpack("!3\n" + pack([])), /формат/u);
  for (const value of [null, {}, [null], [["имя", 0, 0]], [["имя", 1, 0, []]], [["имя", [1], 0, []]], [["имя", 0, {}, []]], [["имя", 0, 0, [5]]], [["имя", 0, 0, [["tag", "text", "extra"]]]]]) {
    assert.throws(() => unpack(SECTION_FORMAT + pack(value)), /словар/u, JSON.stringify(value));
  }
  const good = { n: "имя", w: [], p: [], l: [["", "текст"]] };
  for (const value of [{ ...good, future: "не потерять" }, { ...good, w: null }, { ...good, l: [[0, "текст"]] }, { ...good, w: new Array(2) }, { ...good, l: new Array(2) }]) {
    assert.throws(() => packSection(value), /словар/u);
  }
});

test("0.76.10: весь корпус сохраняет порядок и все поля, экономия с полным декодером хотя бы 40 КБ", async () => {
  const { packSection, SECTION_FORMAT } = await import("../tgcloud/lib/pack.js");
  assert.equal(typeof packSection, "function");
  const { sections } = parseCatalogue(readFileSync(SOURCE, "utf8"));
  const old = `[\n${sections.map(pack).join(",\n")}\n]`;
  const next = SECTION_FORMAT + `[\n${sections.map(packSection).join(",\n")}\n]`;
  assert.deepEqual(unpack(next), sections);
  const cost = text => Buffer.byteLength(JSON.stringify(literal(text)));
  // Консервативно вычитаем ВЕСЬ нынешний декодер, а не только добавленные строки.
  const decoder = Buffer.byteLength(JSON.stringify(slimCloud(readFileSync(join(ROOT, "tgcloud/lib/pack.js"), "utf8"))));
  assert.ok(cost(old) - cost(next) - decoder >= 40_000, `чистая экономия не меньше ${cost(old) - cost(next) - decoder} Б`);
});

test("0.76.12: повторы слов обратимы, спецзнаки и старые форматы сохранены", async () => {
  const { packSections, FRAGMENT_FORMAT, SECTION_FORMAT, packSection } = await import("../tgcloud/lib/pack.js");
  assert.equal(typeof packSections, "function");
  assert.equal(FRAGMENT_FORMAT, "!2\n");
  const sections = [{ n: "повторы", w: ["привет привет привет привет"], p: [], l: [
    ["хозяин", "привет ".repeat(60) + "\uE000\uE3FF\uF000\uF000\uE000 😏 ` ${x} \"\\\n\u0000\u2028"],
    ["", ""], ["", "toString constructor __proto__ hellohello hellohello hellohello hellohello"],
  ] }];
  const frozen = JSON.stringify(sections);
  const encoded = packSections(sections);
  assert.ok(encoded.startsWith(FRAGMENT_FORMAT));
  assert.deepEqual(unpack(encoded), sections);
  assert.deepEqual(unpack(SECTION_FORMAT + `[${sections.map(packSection).join(",")}]`), sections);
  assert.deepEqual(unpack(pack(sections)), sections);
  assert.equal(JSON.stringify(sections), frozen);
  assert.equal(packSections(sections), encoded, "сборка детерминирована");
  assert.deepEqual(unpack(packSections([])), []);
  assert.throws(() => packSections(new Array(2)), /словар/u);
  for (let i = 0; i < 48; i++) {
    const marker = String.fromCharCode(0xE000 + i * 21);
    const row = { n: marker, w: [], p: [], l: [["", ("привет ".repeat(i) + marker + "\uF000\uF000\uE3FF\u0000\r\n😏")]] };
    assert.deepEqual(unpack(packSections([row])), [row]);
  }
});

test("0.76.12: повреждённая таблица, ссылка и escape не принимаются молча", async () => {
  const { FRAGMENT_FORMAT } = await import("../tgcloud/lib/pack.js");
  assert.equal(FRAGMENT_FORMAT, "!2\n");
  for (const data of ["", "[]", "null\n[]", "{}\n[]", "[1]\n[]", '[#abc#]\n[]', '[#abcd#,#abcd#]\n[]', '[#abcd#]\n[\uE001]', '[]\n\uF000', '[]\n\uF000A', '[#abcd#]\n{}', '[#abcd#]\n[\uE3FF]', '[#abcd#]\n[null]']) {
    assert.throws(() => unpack(FRAGMENT_FORMAT + data), undefined, JSON.stringify(data));
  }
});

test("0.76.12: весь корпус без потерь; чистая экономия повторов с полным декодером ≥50 КБ", async () => {
  const { packSections, packSection, SECTION_FORMAT } = await import("../tgcloud/lib/pack.js");
  assert.equal(typeof packSections, "function");
  const { sections } = parseCatalogue(readFileSync(SOURCE, "utf8"));
  let before = 0, after = 0;
  // Два самостоятельных модуля, а не одна таблица с заниженной ценой.
  for (const half of [sections.slice(0, Math.ceil(sections.length / 2)), sections.slice(Math.ceil(sections.length / 2))]) {
    const old = SECTION_FORMAT + `[\n${half.map(packSection).join(",\n")}\n]`;
    const next = packSections(half);
    assert.deepEqual(unpack(next), half);
    before += Buffer.byteLength(JSON.stringify(literal(old)));
    after += Buffer.byteLength(JSON.stringify(literal(next)));
  }
  const decoder = Buffer.byteLength(JSON.stringify(slimCloud(readFileSync(join(ROOT, "tgcloud/lib/pack.js"), "utf8"))));
  assert.ok(before - after - decoder >= 50_000, `чистая экономия ${before - after - decoder} Б`);
});
