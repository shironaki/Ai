import test from "node:test";
import assert from "node:assert/strict";
import { createFun } from "../tgcloud/lib/fun.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db as sdkDb } from "./fixtures/sdk-stub.mjs";
import { heart, group, message, reset, sdk, chats, last, KEY, OWNER, request } from "./fixtures/kit.mjs";
const cfg = { CHAT_MEMORY: true, SEARCH: false };
const settingsKey = "heart:chat:-10";
const unavailableDb = () => ({ ...sdkDb, get: async (sql, params) => {
  if (params?.[":key"] === settingsKey) throw Error("settings read failed");
  return sdkDb.get(sql, params);
} });
const logRows = () => [...sdk().kv.entries()].filter(([key]) => key.startsWith("heart:log:-10:"));
const secretLog = () => sdk().kv.set("heart:log:-10:000000000041", JSON.stringify({ u: "21", n: "Маша", t: "PRIVATE_CHAT_CONTEXT_DO_NOT_READ", at: Date.now() }));
for (const damaged of ["broken", "[]", '"unknown"', '{"log":"false"}', '{"rp":0}', '{"quietUntil":"tomorrow"}', '{"followup":1}']) test(`224: повреждённые настройки не разрешают журнал/самостоятельные действия: ${damaged}`, async () => {
  reset(); sdk().kv.set(settingsKey, damaged);
  const fun = createFun({ store: createHeartStore({ db: sdkDb }) });
  const value = await fun.chatSettings(-10);
  assert.equal(value.unavailable, true);
  for (const key of ["log", "rp", "gifs", "welcome", "followup"]) assert.equal(value[key], false, key);
  assert.ok(value.quietUntil > Date.now());
  assert.equal(await fun.saveChat(-10, { log: true }), false);
  assert.equal(sdk().kv.get(settingsKey), damaged);
});
test("224: достоверно отсутствующие настройки — прежние defaults, сбой чтения — безопасный запрет без кэша", async () => {
  reset(); let fail = true;
  const db = { ...sdkDb, get: (sql, params) => fail && params?.[":key"] === settingsKey ? Promise.reject(Error("offline")) : sdkDb.get(sql, params) };
  const fun = createFun({ store: createHeartStore({ db }) });
  assert.equal((await fun.chatSettings(-10)).log, false);
  fail = false; const clean = await fun.chatSettings(-10);
  assert.notEqual(clean.log, false); assert.equal(clean.rp, true); assert.equal(clean.unavailable, undefined);
  assert.equal(await fun.saveChat(-10, { log: false }), true);
  assert.equal((await fun.chatSettings(-10)).log, false);
});
test("224: отказ чтения настроек не записывает ни обычную реплику, ни обращение хозяина", async () => {
  reset(); sdk().kv.set(settingsKey, '{"log":false}'); const h = heart(cfg, { db: unavailableDb() });
  await h.onMessage(group("Эта реплика не должна сохраняться"), KEY);
  await h.onMessage(group("Аи, объясни устройство самолёта", { id: OWNER }), KEY);
  assert.equal(logRows().length, 0);
  assert.equal(chats().length, 1, "хозяин не заблокирован защитным тихим часом");
});
test("224: при сбое настроек старый журнал не передаётся модели даже хозяину", async () => {
  reset(); sdk().kv.set(settingsKey, '{"log":false}'); secretLog();
  await heart(cfg, { db: unavailableDb() }).onMessage(group("Аи, объясни устройство самолёта", { id: OWNER }), KEY);
  assert.equal(chats().length, 1);
  assert.doesNotMatch(JSON.stringify(request()), /PRIVATE_CHAT_CONTEXT_DO_NOT_READ/u);
});
test("224: отключение журнала при неудачной очистке не обещает стирание; повтор действительно очищает", async () => {
  reset(); secretLog();
  const db = { ...sdkDb, run: async (sql, params) => {
    if (/DELETE FROM kv_state/u.test(sql) && String(params?.[":prefix"] ?? "").startsWith("heart:log:")) throw Error("delete denied");
    return sdkDb.run(sql, params);
  } };
  await heart(cfg, { db }).onMessage(group("Аи, не запоминай чат", { id: OWNER }), KEY);
  assert.equal(JSON.parse(sdk().kv.get(settingsKey)).log, false);
  assert.ok(logRows().length > 0);
  assert.doesNotMatch(last(-10), /что помнила — стёрла/u);
  assert.match(last(-10), /не удалось|не подтвер/u);
  await heart(cfg).onMessage(group("Аи, не запоминай чат", { id: OWNER }), KEY);
  assert.equal(logRows().length, 0); assert.match(last(-10), /стёрла/u);
});
test("224: снять тишину при отказе записи — не подтверждать успех и не терять прежний запрет", async () => {
  reset(); sdk().kv.set(settingsKey, JSON.stringify({ quietUntil: Date.now() + 600_000 }));
  const db = { ...sdkDb, run: async (sql, params) => {
    if (params?.[":key"] === settingsKey && /UPDATE kv_state|INSERT INTO kv_state/u.test(sql)) throw Error("write denied");
    return sdkDb.run(sql, params);
  } };
  await heart(cfg, { db }).onMessage(group("Аи, можешь говорить", { id: OWNER }), KEY);
  assert.doesNotMatch(last(-10), /Я снова здесь/u); assert.match(last(-10), /Не запомнилось/u);
  assert.ok(JSON.parse(sdk().kv.get(settingsKey)).quietUntil > Date.now());
});
test("224: репетиция не обходит настройки и не создаёт записи; личка не блокируется сбоем группы", async () => {
  reset(); const h = heart(cfg, { db: unavailableDb() });
  await h.onMessage(group("Аи, изучи этот чат подробно", { id: OWNER }), { ...KEY, testRun: true });
  assert.equal(logRows().length, 0); assert.equal(chats().length, 0);
  await h.onMessage(message("Объясни устройство самолёта"), KEY); assert.equal(chats().length, 1);
});

test("224: без checked-чтения и без хранилища настройки не выдаются за доверенные", async () => {
  for (const store of [null, { available: false }, { available: true, get: async () => ({ log: true }) }, { available: true, getChecked: async () => { throw Error("offline"); } }]) {
    const value = await createFun({ store }).chatSettings(-10);
    assert.equal(value.unavailable, true); assert.equal(value.log, false);
  }
});
test("224: новые невернотипизированные настройки отклоняются без порчи прежнего запрета", async () => {
  reset(); sdk().kv.set(settingsKey, '{"log":false,"quietUntil":12345,"custom":"keep"}');
  const fun = createFun({ store: createHeartStore({ db: sdkDb }) });
  const was = sdk().kv.get(settingsKey);
  for (const patch of [{ log: "true" }, { log: null }, { followup: null }, { quietUntil: -1 }, { quietUntil: NaN }, { welcomeText: [] }, { tone: 2 }]) {
    assert.equal(await fun.saveChat(-10, patch), false); assert.equal(sdk().kv.get(settingsKey), was);
  }
  assert.equal(await fun.saveChat(-10, { rp: false }), true);
  assert.equal(JSON.parse(sdk().kv.get(settingsKey)).custom, "keep");
  assert.equal(JSON.parse(sdk().kv.get(settingsKey)).log, false);
});
test("224: паспорт и настройки честно различают сбой чтения и выключенную память", async () => {
  for (const prompt of ["изучи этот чат", "настройки чата", "что я пропустил", "итоги дня", "изучи этот чат подробно"]) {
    reset(); secretLog();
    await heart(cfg, { db: unavailableDb() }).onMessage(group(`Аи, ${prompt}`, { id: OWNER }), KEY);
    assert.match(last(-10), /не удалось прочитать настройки/iu, prompt);
    assert.doesNotMatch(last(-10), /PRIVATE_CHAT_CONTEXT_DO_NOT_READ/u);
    assert.equal(chats().length, 0);
  }
});
test("224: реальная SQLite после переоткрытия сохраняет запрет, восстанавливает чтение и подтверждает очистку", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  reset(); const root = mkdtempSync(join(tmpdir(), "ai-settings-")), file = join(root, "state.db");
  let db = await openLocalDb(file);
  try {
    const store = createHeartStore({ db });
    assert.equal(await store.set(settingsKey, { log: false, rp: false }), true);
    assert.equal(await store.set("heart:log:-10:000000000041", { u: "21", n: "Маша", t: "OLD_PRIVATE_CONTEXT", at: Date.now() }), true);
    db.close(); db = await openLocalDb(file);
    const broken = { ...db, get: (sql, params) => params?.[":key"] === settingsKey ? Promise.reject(Error("unavailable")) : db.get(sql, params) };
    await heart(cfg, { db: broken }).onMessage(group("Лишняя реплика"), KEY);
    let read = await db.all("SELECT key FROM kv_state WHERE key LIKE 'heart:log:-10:%'");
    assert.equal(read.length, 1);
    const fun = createFun({ store: createHeartStore({ db }) });
    const recovered = await fun.chatSettings(-10);
    assert.equal(recovered.log, false); assert.equal(recovered.rp, false); assert.equal(recovered.unavailable, undefined);
    await heart(cfg, { db }).onMessage(group("Аи, не запоминай чат", { id: OWNER }), KEY);
    read = await db.all("SELECT key FROM kv_state WHERE key LIKE 'heart:log:-10:%'");
    assert.equal(read.length, 0); assert.match(last(-10), /стёрла/u);
    assert.equal((await fun.chatSettings(-10)).log, false);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});

test("224: временная ошибка не включает РП и не становится вечной блокировкой обычного участника", async () => {
  reset(); let fail = true; sdk().kv.set(settingsKey, '{"log":false,"rp":false}');
  const db = { ...sdkDb, get: (sql, params) => fail && params?.[":key"] === settingsKey ? Promise.reject(Error("offline")) : sdkDb.get(sql, params) };
  const h = heart(cfg, { db });
  await h.onMessage(group("Аи, объясни устройство самолёта"), KEY);
  assert.equal(chats().length, 0); assert.equal(logRows().length, 0);
  const sent = sdk().sent.length;
  await h.onMessage(group("обнял", { reply: { message_id: 41, from: { id: 21, is_bot: false, first_name: "Маша" }, text: "Привет" } }), KEY);
  assert.equal(sdk().sent.length, sent);
  fail = false;
  await h.onMessage(group("Аи, объясни устройство самолёта"), KEY);
  assert.equal(chats().length, 1); assert.equal(logRows().length, 0);
  assert.equal(JSON.parse(sdk().kv.get(settingsKey)).rp, false);
});

test("224: обычному участнику при недоступной базе — явная ошибка, не молчание и не старый успешный ответ", async () => {
  reset();
  const h = heart({}, { db: null });
  await h.onMessage(group("Аи, вопрос чата: Кто принесёт чай?"), KEY);
  assert.match(last(-10), /хранилище/u);
  assert.equal(chats().length, 0);
  assert.equal(sdk().sent.filter(row => row.text?.includes("Вопрос №")).length, 0);
});
