import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heart, message, reset, sdk, system, last, KEY } from "./fixtures/kit.mjs";
import { createMemory } from "../tgcloud/lib/memory.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { createChatLog } from "../tgcloud/lib/chatlog.js";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
const local = async fn => {
  const root = mkdtempSync(join(tmpdir(), "ai-memory-pack-")), db = await openLocalDb(join(root, "live.db"));
  try { await fn(createHeartStore({ db }), db); } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
};

test("219: старое явное сведение подбирается к вопросу после многих новых фактов", async () => {
  reset(); const h = heart();
  await h.onMessage(message("запомни: Поездка в Калугу — встреча в 18:30 у вокзала"), KEY);
  for (let i = 0; i < 12; i++) await h.onMessage(message(`запомни: Книга на полке номер ${i}`), KEY);
  await heart().onMessage(message("Объясни детали поездки в Калугу"), KEY);
  assert.match(system(), /18:30 у вокзала/u);
});

test("219: заполнение памяти не стирает первую запись молча", () => local(async store => {
  const memory = createMemory({ store });
  for (let i = 0; i < 40; i++) assert.equal((await memory.add(5, `факт ${i}`)).ok, true);
  const before = await memory.list(5), result = await memory.add(5, "лишний факт");
  assert.equal(result.ok, false); assert.equal(result.code, "full");
  assert.deepEqual(await memory.list(5), before);
}));

test("219: одновременные явные записи не затирают друг друга", () => local(async store => {
  const memory = createMemory({ store });
  const result = await Promise.all(Array.from({ length: 8 }, (_, i) => memory.add(5, `параллельный факт ${i}`)));
  assert.ok(result.every(row => row.ok)); assert.equal((await memory.list(5)).length, 8);
}));

test("220: соседние темы не вытесняют нужные строки за первым хвостом", () => local(async store => {
  const log = createChatLog({ store });
  await log.note(-10, { id: 1, userId: 5, threadId: 11, text: "НУЖНАЯ_ТЕМА" });
  for (let i = 2; i < 310; i++) await log.note(-10, { id: i, userId: 6, threadId: 22, text: "соседняя" });
  const rows = await log.recent(-10, 8, { threadId: 11 });
  assert.deepEqual(rows.map(row => row.t), ["НУЖНАЯ_ТЕМА"]);
}));

test("224: подтверждённое удаление убирает следы всех тем и свой текст общего контекста", async () => {
  reset(); const h = heart();
  sdk().kv.set("heart:trace:-10:topic:11:5", JSON.stringify({ q: "УДАЛЯЕМЫЙ_СЛЕД", at: Date.now() }));
  sdk().kv.set("heart:trace:-10:topic:11:15", JSON.stringify({ q: "ЧУЖОЙ_СЛЕД", at: Date.now() }));
  sdk().kv.set("heart:thread:-10:topic:22", JSON.stringify({ items: [{ uid: 5, q: "УДАЛЯЕМЫЙ_ВОПРОС" }, { uid: 15, q: "ЧУЖОЙ_ВОПРОС" }] }));
  sdk().kv.set("heart:log:-10:000000000001", JSON.stringify({ u: "5", t: "УДАЛЯЕМЫЙ_ЖУРНАЛ", at: Date.now() }));
  await h.onMessage(message("удали всё обо мне"), KEY);
  assert.match(last(), /Общие решения и цитаты, сообщения на площадке и отдельные архивы не удаляются/u);
  assert.ok(sdk().kv.has("heart:trace:-10:topic:11:5"));
  await h.onMessage(message("да, удали всё"), KEY);
  assert.equal(sdk().kv.has("heart:trace:-10:topic:11:5"), false);
  assert.ok(sdk().kv.has("heart:trace:-10:topic:11:15"));
  assert.equal(sdk().kv.has("heart:log:-10:000000000001"), false);
  assert.deepEqual(JSON.parse(sdk().kv.get("heart:thread:-10:topic:22")).items, [{ uid: 15, q: "ЧУЖОЙ_ВОПРОС" }]);
  assert.doesNotMatch(last(), /Стёрла не всё/u);
});

test("219: приватное старое сведение не становится публичным из-за совпадения темы", async () => {
  reset(); const h = heart();
  await h.onMessage(message("запомни: ПоездкаСекретКод — сирень"), KEY);
  const groupMessage = message("Аи, Объясни детали ПоездкаСекретКод", { chat: -10, type: "supergroup" });
  await h.onMessage(groupMessage, KEY);
  assert.doesNotMatch(system(), /сирень/u);
});

test("219: полная память принимает дубль, но не теряет старое при гонке у границы", () => local(async store => {
  const memory = createMemory({ store });
  for (let i = 0; i < 39; i++) await memory.add(5, `факт ${i}`);
  const added = await Promise.all(Array.from({ length: 8 }, (_, i) => memory.add(5, `последнее место ${i}`)));
  assert.equal(added.filter(row => row.ok).length, 1);
  assert.equal((await memory.list(5)).length, 40);
  assert.equal((await memory.add(5, "факт 0")).duplicate, true);
  await memory.removeAt(5, 1);
  assert.equal((await memory.add(5, "новое после удаления")).ok, true);
  assert.equal((await memory.list(5)).length, 40);
}));

test("store: курсорные страницы SQLite не пропускают и не повторяют строки", () => local(async store => {
  for (let i = 0; i < 300; i++) await store.set(`page:${String(i).padStart(3, "0")}`, { i });
  const a = await store.scan("page:"), b = await store.scan("page:", { before: a.at(-1).key }), c = await store.scan("page:", { before: b.at(-1).key });
  assert.deepEqual([a.length, b.length, c.length], [128, 128, 44]);
  assert.equal(new Set([...a, ...b, ...c].map(row => row.key)).size, 300);
  assert.equal(JSON.parse(c.at(-1).value).i, 0);
}));

test("220: предел сканирования и отказ БД не выдаются за пустую полную историю", async () => {
  let id = 9000;
  const base = { available: true, tail: async () => [] };
  const log = createChatLog({ store: { ...base, scan: async () => Array.from({ length: 128 }, () => ({ key: `heart:log:-10:${String(id--).padStart(12, "0")}`, value: JSON.stringify({ u: "6", t: "соседняя", thread: 22, at: Date.now() }) })) } });
  const capped = await log.readRecent(-10, 8, { threadId: 11 });
  assert.equal(capped.limited, true); assert.deepEqual(capped.rows, []);
  const failed = await createChatLog({ store: { ...base, scan: async () => null } }).readRecent(-10);
  assert.equal(failed.available, false);
});

test("224: удаление контекста сохраняет чужую одновременную правку общей нити", () => local(async (store, db) => {
  const key = "heart:thread:-10:topic:11";
  await store.set(key, { items: [{ uid: 5, q: "удалить" }, { uid: 6, q: "сохранить" }] });
  let raced = false;
  const wrapped = { get: (...args) => db.get(...args), all: (...args) => db.all(...args), run: async (query, params) => {
    if (!raced && query.startsWith("UPDATE kv_state") && params[":key"] === key) {
      raced = true;
      await store.set(key, { items: [{ uid: 5, q: "удалить" }, { uid: 6, q: "сохранить" }, { uid: 7, q: "новая чужая" }] });
      return { rowsAffected: 0 };
    }
    return db.run(query, params);
  } };
  assert.equal(await createHeartStore({ db: wrapped }).eraseContext(5), true);
  assert.deepEqual((await store.get(key)).items.map(row => row.uid), [6, 7]);
}));

test("224: конфликт удаления trace не перезаписывает новое значение и не объявляется успехом", () => local(async (store, db) => {
  const key = "heart:trace:-10:topic:11:5"; await store.set(key, { q: "старая" });
  let raced = false;
  const wrapped = { get: (...args) => db.get(...args), all: (...args) => db.all(...args), run: async (query, params) => {
    if (!raced && query.startsWith("DELETE FROM kv_state") && params[":key"] === key) {
      raced = true; await store.set(key, { q: "новая" });
    }
    return db.run(query, params);
  } };
  assert.equal(await createHeartStore({ db: wrapped }).eraseContext(5), false);
  assert.equal((await store.get(key)).q, "новая");
}));

test("224: повреждённый журнал и ошибка scan оставляют честный отказ, не чужое удаление", () => local(async (store, db) => {
  await db.run("INSERT INTO kv_state VALUES (:key,:value,:at)", { key: "heart:log:-10:1", value: "{bad", at: Date.now() });
  await store.set("heart:trace:-10:15", { q: "сохранить" });
  assert.equal(await store.eraseContext(5), false);
  assert.deepEqual(await store.get("heart:trace:-10:15"), { q: "сохранить" });
  const wrapped = { get: (...args) => db.get(...args), run: (...args) => db.run(...args), all: async () => { throw Error("offline"); } };
  const bad = createHeartStore({ db: wrapped }); assert.equal(await bad.scan("heart:"), null); assert.equal(await bad.eraseContext(5), false);
}));

test("219: пользователь узнаёт о полной памяти, а не слышит ложное «запомнила»", async () => {
  reset(); const h = heart(); for (let i = 0; i < 40; i++) await h.memory.add(5, `факт ${i}`);
  await h.onMessage(message("запомни: новая важная поездка"), KEY);
  assert.match(last(), /40 явных записей/u); assert.doesNotMatch(last(), /^Запомнила/u);
  assert.equal((await h.memory.list(5))[0], "факт 0");
});

test("219: удаление одного факта не теряет параллельно добавленный", () => local(async store => {
  const memory = createMemory({ store }); await memory.add(5, "старый"); await memory.add(5, "сохранить");
  await Promise.all([memory.removeAt(5, 1), memory.add(5, "новый")]);
  assert.deepEqual(new Set(await memory.list(5)), new Set(["сохранить", "новый"]));
}));

test("224: отказ чтения контекста при полном удалении виден человеку", async () => {
  reset(); const { db: backing } = await import("./fixtures/sdk-stub.mjs");
  const wrapped = { get: (...args) => backing.get(...args), run: (...args) => backing.run(...args), all: async (query, params) => {
    if (params[":prefix"] === "heart:log:%") throw Error("offline");
    return backing.all(query, params);
  } };
  const h = heart({}, { db: wrapped });
  await h.onMessage(message("удали всё обо мне"), KEY); await h.onMessage(message("да, удали всё"), KEY);
  assert.match(last(), /Стёрла не всё/u); assert.doesNotMatch(last(), /чистого листа/u);
});

test("219: длинное обещание и повреждённое хранилище не заменяются обрезанной или пустой записью", () => local(async store => {
  const memory = createMemory({ store }); await memory.add(5, "Сохранённое");
  const long = await memory.add(5, "я".repeat(201)); assert.equal(long.code, "too_long");
  assert.deepEqual(await memory.list(5), ["Сохранённое"]);
  await store.set("heart:facts:5", { unexpected: "не перезаписывать" });
  assert.equal((await memory.add(5, "новое")).ok, false);
  assert.deepEqual(await store.get("heart:facts:5"), { unexpected: "не перезаписывать" });
}));

test("220: повреждённая строка журнала означает неполную выборку", () => local(async (store, db) => {
  await db.run("INSERT INTO kv_state VALUES (:key,:value,:at)", { key: "heart:log:-10:000000000001", value: "{bad", at: Date.now() });
  const sample = await createChatLog({ store }).readRecent(-10);
  assert.equal(sample.limited, true); assert.equal(sample.available, true);
}));
