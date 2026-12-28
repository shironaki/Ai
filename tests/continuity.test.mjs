import test from "node:test";
import assert from "node:assert/strict";
import { heart, message, group, reset, last, sdk, chats, system, request, KEY, OWNER, DAY } from "./fixtures/kit.mjs";
import { createPhrasebook } from "../tgcloud/lib/phrasebook.js";

const NOON = Date.UTC(2026, 10, 11, 9);
const ON = { PHRASES: true };

test("продолжение: история переживает новый экземпляр сердца и долгую паузу", async () => {
  reset();
  await heart({}, { now: () => NOON }).onMessage(message("Обсудим план поездки"), KEY);
  await heart({}, { now: () => NOON + 8 * DAY }).onMessage(message("Продолжим наш план"), KEY);
  assert.match(system(), /Это продолжение разговора в этом чате/u);
  assert.match(system(), /не знакомься заново/u);
  assert.ok(request().messages.some(row => row.role === "user" && row.content === "Обсудим план поездки"));
});

test("нет истории: это не доказательство первого знакомства", async () => {
  reset();
  await heart().onMessage(message("Давай обсудим поездку"), KEY);
  assert.match(system(), /Отсутствие сохранённой истории не означает первое знакомство/u);
  assert.doesNotMatch(system(), /Это продолжение разговора в этом чате/u);
});

test("группа: личная история и чужой чат не становятся общей памятью", async () => {
  reset();
  const h = heart();
  await h.onMessage(message("Личный пароль от кладовки — сирень"), KEY);
  await h.onMessage(group("Аи, поговорим о книгах"), KEY);
  assert.doesNotMatch(system(), /Это продолжение разговора в этом чате/u);
  assert.doesNotMatch(JSON.stringify(request()), /сирень/u);
  await h.onMessage(group("Аи, продолжим о книгах"), KEY);
  assert.match(system(), /Это продолжение разговора в этом чате/u);
  await h.onMessage(group("Аи, что обсудим?", { chat: -99 }), KEY);
  assert.doesNotMatch(system(), /Это продолжение разговора в этом чате/u);
  assert.doesNotMatch(JSON.stringify(request()), /продолжим о книгах|сирень/u);
});

test("/start после разговора не начинает знакомство и не стирает нить", async () => {
  reset();
  const h = heart();
  await h.onMessage(message("Обсудим план поездки"), KEY);
  await h.onMessage(message("/start"), KEY);
  assert.match(last(), /Продолжим/u);
  assert.doesNotMatch(last(), /Могу поговорить|режим общения|Как к вам обращаться/u);
  await h.onMessage(message("Что было в плане?"), KEY);
  assert.ok(request().messages.some(row => row.content === "Обсудим план поездки"));
});

test("первый /start сохраняет нить, второй не повторяет знакомство", async () => {
  reset();
  await heart().onMessage(message("/start"), KEY);
  assert.match(last(), /Могу поговорить/u);
  await heart().onMessage(message("/start"), KEY);
  assert.match(last(), /Продолжим/u);
  assert.doesNotMatch(last(), /Могу поговорить/u);
  assert.equal(chats().length, 0);
});

test("готовность к работе: точная фраза со скриншота и вопрос — не новое знакомство", async () => {
  for (const id of [5, OWNER]) {
    reset();
    const h = heart(ON, { now: () => NOON });
    for (const text of ["Аи готова к работе", "ты готова к работе?", "готова работать?"]) {
      await h.onMessage(group(`Аи, ${text}`, { id }), KEY);
      assert.match(last(-10), /здесь|тут|готова|на связи/iu, text);
      assert.doesNotMatch(last(-10), /Добро пожаловать|Я Аи|хозяин/iu);
    }
    assert.equal(chats().length, 0);
  }
});

test("приветствия словаря не объявляют знакомство заново из-за низкого счёта", () => {
  const all = createPhrasebook().all("привет", { level: "first", formal: true, part: "день" });
  assert.doesNotMatch(all.join("\n"), /Я Аи|Можно просто по имени/u);
});

test("юмор: весь запас без повторов, включая перезапуск и промежуточный разговор", async () => {
  reset();
  const jokes = createPhrasebook().all("шутка", { formal: true, part: "день", level: "first" });
  assert.ok(jokes.length >= 40, "не четырнадцать заготовок на все темы");
  const heard = [];
  for (let i = 0; i < jokes.length; i += 1) {
    const h = heart(ON, { now: () => NOON, random: () => 0.2 });
    await h.onMessage(message(i % 2 ? "ещё анекдот" : "расскажи шутку"), KEY);
    const text = last();
    assert.ok(jokes.includes(text), "посторонняя приписка не ломает концовку анекдота");
    assert.ok(!heard.includes(text), `повтор на ${i + 1}: ${text}`);
    heard.push(text);
    await h.onMessage(message("как дела?"), KEY);
  }
  await heart(ON, { now: () => NOON, random: () => 0.2 }).onMessage(message("расскажи анекдот"), KEY);
  assert.notEqual(last(), heard.at(-1), "на границе цикла нет немедленного повтора");
  assert.equal(chats().length, 0);
});

test("юмор: у каждой группы и лички свой цикл", async () => {
  reset();
  const h = heart(ON, { now: () => NOON, random: () => 0.1 });
  await h.onMessage(message("расскажи шутку"), KEY);
  const first = last();
  await h.onMessage(group("Аи, расскажи шутку"), KEY);
  assert.equal(last(-10), first);
  await h.onMessage(group("Аи, ещё шутку", { id: 21 }), KEY);
  assert.notEqual(last(-10), first, "другой участник той же группы не слышит тот же анекдот");
  await h.onMessage(group("Аи, расскажи шутку", { chat: -99 }), KEY);
  assert.equal(last(-99), first);
});

test("юмор: одновременные просьбы в одном чате не резервируют одну шутку", async () => {
  reset();
  await Promise.all([5, 21].map(id => heart(ON, { now: () => NOON, random: () => 0.2 })
    .onMessage(group("Аи, расскажи анекдот", { id }), KEY)));
  const sent = sdk().sent.filter(row => row.chat_id === -10);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].text, sent[1].text);
});


test("сложная просьба не подменяется короткой готовностью", async () => {
  reset();
  await heart(ON).onMessage(message("Ты готова к работе над системой уравнений? Объясни метод Гаусса"), KEY);
  assert.equal(chats().length, 1);
});

test("ВК: то же сердце продолжает разговор и чередует анекдоты", async () => {
  reset();
  const make = () => heart({ ...ON, PLATFORM: "vk" }, { now: () => NOON, random: () => 0.3 });
  await make().onMessage(message("расскажи анекдот"), KEY);
  const first = last();
  await make().onMessage(message("как дела?"), KEY);
  await make().onMessage(message("ещё анекдот"), KEY);
  assert.notEqual(last(), first);
  await make().onMessage(message("Продолжим о путешествиях"), KEY);
  assert.match(system(), /Это продолжение разговора в этом чате/u);
  await make().onMessage(message("/start"), KEY);
  assert.match(last(), /Продолжим/u);
});

test("репетиция /start и юмора не пишет историю или цикл", async () => {
  reset();
  const h = heart(ON);
  await h.onMessage(message("/start"), { testRun: true });
  await h.onMessage(message("расскажи шутку"), { testRun: true });
  assert.equal(sdk().kv.size, 0);
  assert.equal(sdk().memory.size, 0);
  assert.equal(sdk().sent.length, 0);
});

test("сбой хранилища не мешает ответить шуткой, но цикл без записи не гарантирован", async () => {
  reset();
  const db = { get: async () => { throw new Error("storage offline"); }, run: async () => { throw new Error("storage offline"); } };
  await heart(ON, { db, now: () => NOON }).onMessage(message("расскажи анекдот"), KEY);
  assert.ok(last());
  assert.equal(chats().length, 0);
});

test("юмор: посторонний словарный ответ не возвращает предыдущую шутку", async () => {
  reset();
  const make = () => heart(ON, { now: () => NOON, random: () => 0.37 });
  await make().onMessage(message("расскажи анекдот"), KEY);
  const first = last();
  await make().onMessage(message("как дела"), KEY);
  await make().onMessage(message("расскажи анекдот"), KEY);
  assert.notEqual(last(), first);
});

test("юмор: манера не добавляет мяуканье и вопросы после концовки", async () => {
  reset();
  const jokes = createPhrasebook().all("шутка", { owner: true, formal: true, level: "close", part: "день" });
  const h = heart({ ...ON, MANNERS: true }, { now: () => NOON, random: () => 0.37 });
  await h.onMessage(message("расскажи шутку", { id: OWNER }), KEY);
  assert.ok(jokes.includes(last(OWNER)));
});

test("уход из группы стирает её цикл шуток, но не цикл соседней группы", async () => {
  reset();
  const h = heart(ON, { now: () => NOON });
  for (const chat of [-10, -100]) await h.onMessage(group("Аи, расскажи анекдот", { chat }), KEY);
  assert.ok(sdk().kv.has("heart:humor:-10"));
  await h.onMyChatMember({ chat: { id: -10, type: "supergroup" }, from: { id: OWNER },
    old_chat_member: { status: "administrator", user: { id: 999 } },
    new_chat_member: { status: "left", user: { id: 999 } } });
  assert.equal(sdk().kv.has("heart:humor:-10"), false);
  assert.equal(sdk().kv.has("heart:humor:-100"), true);
});


test("служебная генерация без собеседника не притворяется продолжением разговора", async () => {
  const { createAiService } = await import("../tgcloud/lib/ai-service.js");
  let payload;
  const ai = createAiService({
    getApiKey: () => "test-key", getModel: () => "test-model", minimumIntervalMs: 0,
    loadHistory: async () => { throw new Error("stateless must not load history"); },
    fetchImpl: async (_, options) => { payload = JSON.parse(options.body); return {
      ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Ответ" } }] }),
    }; },
  });
  const answer = await ai.generateReply({ userId: 5, chatId: 5, prompt: "Служебная проверка", stateless: true });
  assert.equal(answer.ok, true);
  assert.doesNotMatch(payload.messages[0].content, /Это продолжение разговора в этом чате|Отсутствие сохранённой истории/u);
});
