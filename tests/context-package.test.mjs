import test from "node:test";
import assert from "node:assert/strict";
import { heart, group, message, reset, sdk, chats, last, system, request, KEY, OWNER } from "./fixtures/kit.mjs";
import { compactHistory } from "../tgcloud/lib/ai-service.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db } from "./fixtures/sdk-stub.mjs";
import { createChatbook } from "../tgcloud/lib/chatbook.js";
const send = (h, text, opts = {}) => h.onMessage(group(`Аи, ${text}`, opts), KEY);
const registry = () => createChatbook({ store: createHeartStore({ db }) });
const prepare = async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  await send(h, "предложение чата: Поездка в Калугу — встречаемся в 18:30", { id: OWNER });
  await send(h, "подтверди решение 1", { id: OWNER });
  for (let i = 0; i < 6; i++) await send(h, `вопрос чата: Книги для полки номер ${i}`);
  return h;
};

test("219: нужный фрагмент в конце старой реплики не теряется в компактной истории", () => {
  const long = "Долгое вступление о погоде. ".repeat(40) + "Поездка в Калугу — встреча в 18:30 у вокзала.";
  const history = [{ role: "user", content: long }, ...Array.from({ length: 7 }, () => ({ role: "assistant", content: "Фоновый разговор" }))];
  const got = compactHistory(history, "Напомни время поездки в Калугу");
  assert.match(got[0].content, /18:30 у вокзала/u);
  assert.ok(got[0].content.length <= 201);
  assert.equal(history[0].content, long);
});

test("221: поиск решения по теме без модели и без неподтверждённых предложений", async () => {
  const h = await prepare();
  await send(h, "предложение чата: Поездка в Тулу завтра");
  await send(h, "что мы решили про поездку");
  assert.match(last(-10), /18:30/u);
  assert.doesNotMatch(last(-10), /Тулу|Книги/u);
  assert.equal(chats().length, 0);
});

test("221: отрицательный поиск не заменяется соседним решением или моделью", async () => {
  const h = await prepare(); await send(h, "что решили про ремонт");
  assert.match(last(-10), /не найден|не нашл/iu);
  assert.doesNotMatch(last(-10), /18:30/u); assert.equal(chats().length, 0);
});

test("221: старое релевантное решение попадает в контекст вместо новых чужих тем", async () => {
  await prepare();
  const text = await registry().discussionContext(-10, "Напомни время поездки в Калугу");
  assert.match(text, /18:30/u);
  assert.match(text, /confirmed/u);
});

test("219/221: reply сохраняет относящееся решение, не подмешивает чужую недавнюю тему", async () => {
  const h = await prepare();
  const reply_to_message = { message_id: 19, from: { id: 21, first_name: "Маша" }, text: "Поездка в Калугу" };
  const msg = group("Аи, объясни подробности", { id: 22 }); msg.reply_to_message = reply_to_message;
  await h.onMessage(msg, KEY);
  assert.match(system(), /18:30/u);
  assert.doesNotMatch(system(), /Книги для полки/u);
});

test("220: паспорт чата показывает явные подтверждения и открытые вопросы без модели", async () => {
  const h = await prepare();
  await send(h, "изучи этот чат", { id: OWNER });
  assert.match(last(-10), /Подтверждённые решения: 1/u);
  assert.match(last(-10), /Открытые вопросы: 6/u);
  assert.match(last(-10), /18:30/u);
  assert.equal(chats().length, 0);
});

test("220: сломанный реестр в паспорте не становится нулём решений", async () => {
  reset(); sdk().kv.set("heart:discussion:-10", '{"v":99}');
  await send(heart(), "изучи этот чат", { id: OWNER });
  assert.match(last(-10), /Реестр обсуждения.*не удалось/iu);
  assert.doesNotMatch(last(-10), /Подтверждённые решения: 0/u);
});

test("221: тематический поиск в личке не открывает группу", async () => {
  const h = await prepare();
  await h.onMessage(message("что мы решили про поездку"), KEY);
  assert.match(last(), /самой группе/u);
  assert.doesNotMatch(last(), /18:30/u); assert.equal(chats().length, 0);
});


test("219: сердце передаёт модели фрагмент по текущему вопросу, оригинал истории не затирается", async () => {
  reset(); const h = heart();
  const long = "Долгое вступление о погоде. ".repeat(40) + "Поездка в Калугу — встреча в 18:30 у вокзала.";
  await h.onMessage(message(long), KEY);
  for (let i = 0; i < 2; i++) await h.onMessage(message(`Обсудим другую мысль номер ${i}`), KEY);
  await heart().onMessage(message("Объясни детали поездки в Калугу"), KEY);
  assert.equal(request().messages.at(-1).content, "Объясни детали поездки в Калугу");
  assert.match(request().messages.find(row => row.role === "user").content, /18:30/u);
  assert.ok(request().messages.find(row => row.role === "user").content.length <= 201);
  const stored = await createHeartStore({ db }).memory.load({ userId: 5, chatId: 5 });
  assert.equal(stored[0].content, long);
});

test("221: отменённое решение исчезает из поиска и контекста", async () => {
  const h = await prepare(); await send(h, "отмени решение 1", { id: OWNER });
  await send(h, "что решили про поездку");
  assert.match(last(-10), /не найден/iu);
  assert.doesNotMatch(await registry().discussionContext(-10, "Поездка Калуга"), /18:30/u);
  await send(h, "изучи этот чат", { id: OWNER });
  assert.match(last(-10), /Подтверждённые решения: 0/u);
  assert.doesNotMatch(last(-10), /18:30/u);
});

test("220: паспорт без свежих прав не читает договорённости, чужой чат изолирован", async () => {
  const h = await prepare(); sdk().apiReplies.getChatMember = { status: "member" };
  await send(h, "изучи этот чат", { id: 23 });
  assert.match(last(-10), /админ/u); assert.doesNotMatch(last(-10), /18:30/u);
  await send(h, "что решили про поездку", { chat: -99 });
  assert.match(last(-99), /не найден/iu); assert.doesNotMatch(last(-99), /18:30/u);
});

test("219: подбор не растит бюджет, не разрезает Unicode и не меняет роли", () => {
  const long = "😀 вступление ".repeat(100) + "Калуга: встречаемся в 18:30.";
  const rows = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: long }));
  const got = compactHistory(rows, "Расскажи про Калугу");
  assert.ok(got.reduce((n, row) => n + row.content.length, 0) <= 3600);
  for (let i = 0; i < got.length; i++) {
    assert.equal(got[i].role, rows[i].role);
    assert.equal(got[i].content.isWellFormed(), true);
    assert.ok(got[i].content.length <= (i < 4 ? 200 : 700));
  }
});


test("221: тематический запрос учитывает разные окончания, все значимые слова и пустой запрос", async () => {
  const h = await prepare();
  await send(h, "что решили про поездку в Калуге"); assert.match(last(-10), /18:30/u);
  await send(h, "что решили про поездку ремонт"); assert.match(last(-10), /не найден/iu);
  await send(h, "что решили про это"); assert.match(last(-10), /не найден/iu);
  assert.equal(chats().length, 0);
});
