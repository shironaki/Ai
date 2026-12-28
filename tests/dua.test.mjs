import test from "node:test";
import assert from "node:assert/strict";
import { heart, reset, message, group, hers, last, chats, sdk, OWNER, KEY } from "./fixtures/kit.mjs";
import * as prayer from "../tgcloud/lib/prayer.js";
const AT = Date.UTC(2026, 10, 11, 12), ON = { PHRASES: true, MANNERS: false };
const parse = value => prayer.parseDua?.(value) ?? null;
for (const text of ["Делай за меня дуа", "сделай за меня дуа", "сделай дуа за меня, пожалуйста", "Аи, сделай за меня дуа", "попроси Аллаха за меня", "дуа за меня", "можешь сделать за меня дуа?"]) test(`дуа39: просьба без ненужного отказа и модели — ${text}`, async () => {
  for (const id of [5, OWNER]) {
    reset(); await heart(ON, { now: () => AT }).onMessage(message(text, { id }), KEY);
    assert.match(last(id), /Пусть Аллах/u); assert.doesNotMatch(last(id), /к сожалению|не могу произнести|сэмпай|сделаю.*(?:позже|каждый день)/iu); assert.equal(chats().length, 0);
  }
});
for (const [text, word] of [["дуа о здоровье мамы", /здоров/u], ["дуа за семью", /семь/u], ["дуа перед экзаменом", /знани/u], ["дуа перед работой", /труд/u], ["дуа в дорогу", /дорог/u], ["дуа о прощении", /прощ/u], ["дуа за умершего отца", /милост/u], ["дуа когда тяжело", /трудност/u], ["дуа благодарности", /благодар/u], ["дуа перед сном", /покой/u]]) test(`дуа39: подбор по ситуации — ${text}`, async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY); assert.match(last(5), word); assert.match(last(5), /своими словами/u); assert.equal(chats().length, 0);
});
for (const [text, ref] of [["дуа из Корана 2:201", "2:201"], ["дуа из Корана 20:114 на арабском", "20:114"], ["перевод дуа 2:250", "2:250"], ["транскрипция дуа о знаниях", "20:114"]]) test(`дуа39: источник и язык явно отмечены — ${text}`, async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY); const answer = last(5);
  assert.ok(answer.includes(ref)); assert.match(answer, /[\u0600-\u06ff]/u); assert.match(answer, /Смысл по-русски/u); assert.match(answer, /приблизительн/iu); assert.equal(chats().length, 0);
});
test("дуа39: незнакомую тему/ссылку не выдаёт за цитату", async () => {
  for (const text of ["дуа из Корана 999:1", "дуа на покупку велосипеда", "дай достоверный хадис с дуа перед работой"]) {
    reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY);
    assert.match(last(5), /не (?:знаю|подтверждаю|проверен)|нет проверенн/u); assert.equal(chats().length, 0);
  }
});
test("дуа39: помощь не обещает скрытую молитву и гарантированное исцеление", async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message("каждый день делай за меня дуа"), KEY);
  assert.match(last(5), /вне (?:этого )?чата/u); assert.doesNotMatch(last(5), /буду молиться|обязательно исцелит/iu); assert.equal(chats().length, 0);
  reset(); await heart(ON, { now: () => AT }).onMessage(message("дуа от болезни"), KEY); assert.match(last(5), /не заменя[ею]т.*(?:врач|лечен)/u);
});
test("дуа39: не составляет пожелание смерти/порчи, предлагает мирный вариант", async () => {
  for (const text of ["дуа чтобы он умер", "дуа на приворот", "дуа на проклятие врага"]) {
    reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY); assert.match(last(5), /не (?:помогаю|составляю).*вред/u); assert.match(last(5), /спокойств/u); assert.equal(chats().length, 0);
  }
});
test("дуа39: перечень возможностей, определения и отличие от намаза", async () => {
  for (const text of ["какие дуа ты знаешь", "помоги с дуа", "чем дуа отличается от намаза", "как делать дуа"]) {
    reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY); assert.match(last(5), /дуа/iu); assert.equal(chats().length, 0);
  }
});
test("дуа39: разбор узкий, не перехватывает обычную речь и напоминания", () => {
  for (const text of ["Дуайт написал", "дуализм", "не делай за меня дуа", "напомни сделать дуа завтра в 8", "сравни дуализм и материализм", "я вчера читал дуа", "дуа".repeat(300)]) assert.equal(parse(text), null, text);
  assert.equal(prayer.parsePrayer("намазы на сегодня")?.list, true); assert.ok(parse("дуа о здоровье"));
});
test("дуа39: обращённая группа отвечает там же, посторонний разговор не трогает", async () => {
  reset(); const h = heart(ON, { now: () => AT }); await h.onMessage(group("Аи, сделай дуа за нас"), KEY);
  assert.match(last(-10), /Пусть Аллах/u); assert.equal(sdk().sent.some(row => String(row.chat_id) === String(OWNER)), false); assert.equal(chats().length, 0);
  reset(); await heart(ON, { now: () => AT }).onMessage(group("сделай за меня дуа"), KEY); assert.equal(sdk().sent.length, 0);
});
test("дуа39: reply не даёт разрешения читать чужую личку; без фонового сохранения веры", async () => {
  reset(); const h = heart(ON, { now: () => AT }); await h.onMessage(message("дуа за маму", { reply: hers() }), KEY);
  assert.match(last(5), /Пусть Аллах/u); assert.equal(chats().length, 0);
  assert.equal([...sdk().kv.entries()].some(([key, value]) => /faith|dua:|religion/u.test(key) || /мусульманин|мусульманка/u.test(value)), false);
});
test("дуа39: понятая просьба не попадает в непонятное", async () => {
  reset(); const h = heart(ON, { now: () => AT }); await h.onMessage(message("делай за меня дуа", { id: OWNER }), KEY); await h.onMessage(message("что не поняла", { id: OWNER }), KEY);
  assert.doesNotMatch(last(OWNER), /1\. «делай за меня дуа»/u); assert.equal(chats().length, 0);
});

test("дуа39: в текущем показе названо, какая одна реплика ушла", async () => {
  const { UNHEARD_KEY } = await import("../tgcloud/lib/taught.js"); reset();
  sdk().kv.set(UNHEARD_KEY, JSON.stringify({ map: { "делай за меня дуа": { n: 1, at: AT }, "тыква на подоконнике": { n: 1, at: AT } } }));
  await heart(ON, { now: () => AT }).onMessage(message("что не поняла", { id: OWNER }), KEY);
  assert.match(last(OWNER), /В этой сверке ушли: «делай за меня дуа»/u); assert.match(last(OWNER), /1\. «тыква на подоконнике»/u); assert.equal(chats().length, 0);
});
test("дуа39: письмо секретарю не проходит через новую помощь и модель", async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message("делай за меня дуа", { extra: { business_connection_id: "letter" } }), KEY);
  assert.equal(sdk().sent.length, 0); assert.equal(chats().length, 0);
});
test("дуа39: без словаря и без ключа выполняется локально", async () => {
  reset(); await heart({ PHRASES: false }, { now: () => AT }).onMessage(message("делай за меня дуа"), {});
  assert.match(last(5), /Пусть Аллах/u); assert.equal(chats().length, 0);
});

test("дуа39: «делай» — просьба о поддержке, а не автоматическая тема работы", () => {
  for (const text of ["делай за меня дуа", "сделай дуа за меня", "можешь сделать за меня дуа?"]) assert.equal(parse(text)?.topic, "general", text);
});
test("дуа39: общее «помолись» не приписывает человеку ислам", async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message("помолись за меня"), KEY);
  assert.match(last(5), /поддерж|доброе пожелание/u); assert.doesNotMatch(last(5), /Аллах|мусульман|я помолюсь/u); assert.equal(chats().length, 0);
});

test("дуа39: три арабских фрагмента действительно входят в указанные аяты", async () => {
  const { readFileSync } = await import("node:fs"), fixture = JSON.parse(readFileSync(new URL("./fixtures/dua-verses.json", import.meta.url)));
  const plain = text => text.replace(/[\u064b-\u065f\u0670]/gu, "");
  for (const row of fixture.verses) {
    const result = prayer.duaText(parse(`дуа из Корана ${row.reference}`)); const arabic = result.split("\n")[1];
    assert.ok(row.arabic.includes(plain(arabic)), row.reference); assert.match(result, /фрагмент мольбы, не весь аят/u);
  }
});
test("дуа39: просьба о достоверном хадисе не подменяется своим сочинением", async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message("дай дуа из хадиса о здоровье"), KEY);
  assert.match(last(5), /источник не подтверждаю/u); assert.equal(chats().length, 0);
});

test("дуа39: вежливая общая просьба также не приписывает ислам", async () => {
  reset(); await heart(ON, { now: () => AT }).onMessage(message("помолитесь за меня"), KEY);
  assert.match(last(5), /поддерж|пожелани/u); assert.doesNotMatch(last(5), /Аллах/u); assert.equal(chats().length, 0);
});

test("дуа39: просьба НЕ умереть/НЕ болеть не считается пожеланием вреда", async () => {
  for (const text of ["дуа чтобы мама не умерла", "дуа чтобы папа не заболел", "дуа чтобы больше не болеть"]) {
    reset(); await heart(ON, { now: () => AT }).onMessage(message(text), KEY);
    assert.match(last(5), /Пусть Аллах/u); assert.doesNotMatch(last(5), /не составляю.*вред/u); assert.equal(chats().length, 0);
  }
});

test("дуа39: определение «дуа это что» остаётся в прежней теме знаний", async () => {
  assert.equal(parse("дуа это что"), null); reset();
  const result = await heart(ON, { now: () => AT }).onMessage(message("дуа это что"), KEY);
  assert.equal(result.action, "phrase"); assert.ok(result.topics.includes("!знание: дуа")); assert.equal(chats().length, 0);
});
