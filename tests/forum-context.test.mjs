import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heart, group, reset, last, request, system, chats, sdk, KEY, OWNER } from "./fixtures/kit.mjs";
import { createKey, backupLocal, restoreLocal } from "../scripts/memory-backup.mjs";
import { createAiService } from "../tgcloud/lib/ai-service.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
const topic = (text, thread = 11, opts = {}) => group(text, { ...opts, extra: { is_topic_message: true, message_thread_id: thread } });
const send = (h, text, thread = 11, opts = {}) => h.onMessage(topic(`Аи, ${text}`, thread, opts), KEY);
const setup = async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  await send(h, "предложение чата: ПоездкаСекрет в Калугу", 11, { id: OWNER });
  await send(h, "подтверди решение 1", 11, { id: OWNER });
  return h;
};

test("форум: личная нить одного участника не перескакивает в соседнюю тему", async () => {
  reset(); const h = heart();
  await send(h, "Обсудим ОРБИТАЛЬНЫЙ_ПЛАН", 11);
  await send(heart(), "Расскажи про маяк", 22);
  assert.doesNotMatch(JSON.stringify(request()), /ОРБИТАЛЬНЫЙ_ПЛАН/u);
  await send(heart(), "Продолжим ОРБИТАЛЬНЫЙ_ПЛАН", 11);
  assert.ok(request().messages.filter(row => row.role === "user").some(row => /Обсудим ОРБИТАЛЬНЫЙ_ПЛАН/u.test(row.content)));
});

test("форум: чужой ответ в общей нити не подмешивается в другой топик", async () => {
  reset(); const h = heart();
  await send(h, "Обсудим ПОСТОРОННЯЯ_ТЕМА", 11, { id: 21 });
  await send(h, "Расскажи про маяк", 22, { id: 22 });
  assert.doesNotMatch(system(), /ПОСТОРОННЯЯ_ТЕМА/u);
});

test("форум: фон и пропущенные сообщения ограничены текущей темой", async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  await h.onMessage(topic("ЧужаяТема_Термос", 11, { id: 21 }), KEY);
  await h.onMessage(topic("НашаТема_Книги", 22, { id: 23 }), KEY);
  await send(h, "Расскажи про маяк", 22, { id: 22 });
  assert.doesNotMatch(system(), /ЧужаяТема_Термос/u);
  assert.match(system(), /НашаТема_Книги/u);
  await send(h, "что я пропустил", 22, { id: 24 });
  assert.doesNotMatch(last(-10), /ЧужаяТема_Термос/u);
});

test("форум: решение из другой темы не выдаётся поиском или обычным контекстом", async () => {
  const h = await setup();
  await send(h, "что решили про поездку", 22); assert.match(last(-10), /не найден/iu);
  await send(h, "Расскажи про поездку", 22); assert.doesNotMatch(system(), /ПоездкаСекрет/u);
  await send(h, "что решили про поездку", 11); assert.match(last(-10), /ПоездкаСекрет/u);
});

test("форум: паспорт текущей темы не раскрывает реестр соседней", async () => {
  const h = await setup(); await send(h, "изучи этот чат", 22, { id: OWNER });
  assert.match(last(-10), /Подтверждённые решения: 0/u);
  assert.doesNotMatch(last(-10), /ПоездкаСекрет/u);
  assert.equal(chats().length, 0);
});

test("форум: сообщения вне топика не получают историю из темы", async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  await send(h, "Обсудим ФОРУМНАЯ_МЫСЛЬ", 11);
  await h.onMessage(group("Аи, Расскажи про маяк"), KEY);
  assert.doesNotMatch(JSON.stringify(request()), /ФОРУМНАЯ_МЫСЛЬ/u);
});

test("настоящая SQLite: темы переживают открытие, clear и clearUser не путают границы", async () => {
  const root = mkdtempSync(join(tmpdir(), "ai-forum-")), file = join(root, "live.db");
  let db = await openLocalDb(file);
  try {
    let store = createHeartStore({ db });
    const messages = text => [{ role: "user", content: text }];
    for (const [threadId, text] of [[null, "общая"], [11, "первая"], [22, "вторая"]]) assert.equal(await store.memory.save({ chatId: -10, userId: 5, threadId, messages: messages(text) }), true);
    db.close(); db = await openLocalDb(file); store = createHeartStore({ db });
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId: 11 }), messages("первая"));
    await store.memory.clear({ chatId: -10, userId: 5, threadId: 11 });
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId: 22 }), messages("вторая"));
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5 }), messages("общая"));
    await store.memory.clearUser({ userId: 5 });
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId: 22 }), []);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});


test("форум: словарный /start сохраняется только в своей теме, транспортный chat_id прежний", async () => {
  reset(); const h = heart();
  await h.onMessage(topic("/start", 11), KEY);
  await send(h, "Обсудим фонарик на маяке", 22);
  assert.doesNotMatch(JSON.stringify(request()), /Могу поговорить|список умений/u);
  const sent = sdk().sent.filter(item => item.chat_id === -10).at(-1);
  assert.equal(sent.chat_id, -10); assert.equal(sent.message_thread_id, 22);
});

test("форум: одинаковые номера решений независимы, очистка соседней темы не стирает первую", async () => {
  const h = await setup();
  await send(h, "предложение чата: КнигиСоседнейТемы", 22, { id: OWNER });
  assert.match(last(-10), /№1/u);
  await send(h, "подтверди решение 1", 22, { id: OWNER });
  await send(h, "очисти обсуждение чата", 22, { id: OWNER });
  await send(h, "решения чата", 11); assert.match(last(-10), /ПоездкаСекрет/u);
  assert.doesNotMatch(last(-10), /КнигиСоседнейТемы/u);
});

test("форум: объяснение прошлого ответа не берёт след из другой темы", async () => {
  reset(); const h = heart();
  await send(h, "Обсудим СЛЕД_ПЕРВОЙ_ТЕМЫ", 11);
  await send(h, "почему ты так ответила", 22);
  assert.match(last(-10), /нет записи/u); assert.doesNotMatch(last(-10), /СЛЕД_ПЕРВОЙ_ТЕМЫ/u);
});

test("форум: итоги дня и спор не видят участников соседнего топика", async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  for (let i = 0; i < 4; i++) await h.onMessage(topic(`Спорное утверждение номер ${i}`, 11, { id: i % 2 ? 21 : 22, name: "ЧужойТопик" }), KEY);
  await h.onMessage(topic("Обычная наша мысль", 22, { id: 24, name: "НашТопик" }), KEY);
  await send(h, "итоги дня", 22);
  assert.doesNotMatch(last(-10), /ЧужойТопик/u);
  await send(h, "кто прав", 22);
  assert.match(last(-10), /Спора я не вижу/u); assert.equal(chats().length, 0);
});

test("форум: неверный threadId не падает обратно в общую историю", async () => {
  const root = mkdtempSync(join(tmpdir(), "ai-topic-invalid-")), db = await openLocalDb(join(root, "live.db"));
  try {
    const store = createHeartStore({ db }), messages = [{ role: "user", content: "ОбщаяЗапись" }];
    await store.memory.save({ chatId: -10, userId: 5, messages });
    for (const threadId of [0, -1, 1.2, "11", NaN]) {
      assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId }), []);
      assert.equal(await store.memory.save({ chatId: -10, userId: 5, threadId, messages: [] }), false);
      assert.equal(await store.memory.clear({ chatId: -10, userId: 5, threadId }), false);
    }
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5 }), messages);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});

test("форум: архивv2 восстанавливает границы тем и явные решения без смены схемы", async () => {
  const root = mkdtempSync(join(tmpdir(), "ai-topic-backup-")), p = name => join(root, name), db = await openLocalDb(p("live.db"));
  try {
    const store = createHeartStore({ db });
    for (const threadId of [null, 11, 22]) await store.memory.save({ chatId: -10, userId: 5, threadId, messages: [{ role: "user", content: `тема ${threadId}` }] });
    await store.set("heart:discussion:-10:topic:11", { marker: "РешениеВТеме" });
    createKey(p("key")); await backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") });
    await restoreLocal({ input: p("copy.aib"), output: p("new.db"), keyFile: p("key") });
    const restored = await openLocalDb(p("new.db"));
    try {
      const target = createHeartStore({ db: restored });
      for (const threadId of [null, 11, 22]) assert.deepEqual(await target.memory.load({ chatId: -10, userId: 5, threadId }), [{ role: "user", content: `тема ${threadId}` }]);
      assert.deepEqual(await target.get("heart:discussion:-10:topic:11"), { marker: "РешениеВТеме" });
    } finally { restored.close(); }
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});

test("форум: уход из группы чистит новые KV-семейства тем, не соседний chatId", async () => {
  reset(); const h = heart();
  const keys = ["heart:discussion:", "heart:thread:", "heart:daysum:"];
  for (const prefix of keys) for (const chat of [-10, -100]) sdk().kv.set(`${prefix}${chat}:topic:11`, JSON.stringify({ at: Date.now() }));
  const event = { chat: { id: -10, type: "supergroup" }, from: { id: OWNER }, old_chat_member: { status: "member", user: { id: 999 } }, new_chat_member: { status: "left", user: { id: 999 } } };
  await h.onMyChatMember(event);
  for (const prefix of keys) {
    assert.equal(sdk().kv.has(`${prefix}-10:topic:11`), false);
    assert.equal(sdk().kv.has(`${prefix}-100:topic:11`), true);
  }
});

test("форум: старые записи без topic не подставляются новой теме, но сохраняются", async () => {
  reset(); const h = heart({ CHAT_MEMORY: true });
  await h.onMessage(group("Аи, Обсудим СТАРАЯ_НЕРАЗМЕЧЕННАЯ_МЫСЛЬ"), KEY);
  await send(h, "Обсудим маяк на берегу", 11);
  assert.doesNotMatch(JSON.stringify(request()), /СТАРАЯ_НЕРАЗМЕЧЕННАЯ_МЫСЛЬ/u);
  await h.onMessage(group("Аи, Продолжим прежнюю мысль"), KEY);
  assert.match(JSON.stringify(request()), /СТАРАЯ_НЕРАЗМЕЧЕННАЯ_МЫСЛЬ/u);
});

test("форум: полное сердце на настоящей SQLite после переоткрытия продолжает только свою тему", async () => {
  reset(); const root = mkdtempSync(join(tmpdir(), "ai-heart-topic-")), file = join(root, "live.db");
  let db = await openLocalDb(file);
  try {
    await send(heart({}, { db }), "Обсудим НАСТОЯЩАЯ_SQLITE_ТЕМА", 11);
    db.close(); db = await openLocalDb(file);
    const h = heart({}, { db });
    await send(h, "Расскажи про маяк", 22);
    assert.doesNotMatch(JSON.stringify(request()), /НАСТОЯЩАЯ_SQLITE_ТЕМА/u);
    await send(h, "Продолжим прежнюю мысль", 11);
    assert.match(JSON.stringify(request()), /НАСТОЯЩАЯ_SQLITE_ТЕМА/u);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});


test("форум: clearConversation сервиса удаляет только переданную тему", async () => {
  const root = mkdtempSync(join(tmpdir(), "ai-topic-service-")), db = await openLocalDb(join(root, "live.db"));
  try {
    const store = createHeartStore({ db }), messages = [{ role: "user", content: "Сохранено" }];
    for (const threadId of [null, 11, 22]) await store.memory.save({ chatId: -10, userId: 5, threadId, messages });
    const ai = createAiService({ clearHistory: store.memory.clear });
    assert.equal((await ai.clearConversation({ chatId: -10, userId: 5, threadId: 11 })).ok, true);
    assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId: 11 }), []);
    for (const threadId of [null, 22]) assert.deepEqual(await store.memory.load({ chatId: -10, userId: 5, threadId }), messages);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});
