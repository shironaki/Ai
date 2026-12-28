import test from "node:test";
import assert from "node:assert/strict";
import { createNotices, OUTBOX_KEY, NOTICES_KEY, TOLD_KEY, OUTBOX_LIMIT } from "../tgcloud/lib/notices.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db as sdkDb } from "./fixtures/sdk-stub.mjs";
import { heart, OWNER, KEY, BUILD, reset, sdk, message } from "./fixtures/kit.mjs";
const AT = Date.UTC(2026, 10, 11, 12), DAY = 86_400_000;
const news = { key: "daily", text: "Служебная весть владельцу" };
const saved = key => sdk().kv.get(key);
function setup() {
  reset(); let at = AT; const sent = [], fail = { key: "", read: false, write: false, unknown: false, send: false };
  const db = { ...sdkDb,
    get: async (sql, p) => { if (fail.read && p?.[":key"] === fail.key) throw Error("read unavailable"); return sdkDb.get(sql, p); },
    run: async (sql, p) => { if (fail.write && p?.[":key"] === fail.key) throw Error("write unavailable"); const r = await sdkDb.run(sql, p); return fail.unknown && p?.[":key"] === fail.key ? {} : r; },
  };
  const send = async (id, text) => { if (fail.send) throw Error("offline"); sent.push({ id, text }); return { message_id: sent.length }; };
  const fresh = options => createNotices({ store: createHeartStore({ db }), now: () => at, ownerId: OWNER, send, ...options });
  return { db, fresh, notices: fresh(), sent, fail, time: value => { at = value; } };
}
test("вести38: отказ сохранения текста не ставит вечное «уже сказано» и не разрешает отправку", async () => {
  const { notices, fresh, fail, sent } = setup(); Object.assign(fail, { key: OUTBOX_KEY, write: true, send: true });
  assert.equal((await notices.tell(news)).queued, false); assert.equal(saved(TOLD_KEY), undefined);
  fail.write = false; fail.send = false; await fresh().tell(news); assert.equal(sent.length, 1);
});
test("вести38: неизвестный результат записи текста — не разрешение отправки", async () => {
  const { notices, sent, fail } = setup(); Object.assign(fail, { key: OUTBOX_KEY, unknown: true });
  assert.equal((await notices.tell(news)).ok, false); assert.equal(sent.length, 0);
});
test("вести38: ошибка чтения очереди не затирает её пустотой", async () => {
  const { notices, fresh, fail } = setup(); fail.send = true; await notices.tell(news); const before = saved(OUTBOX_KEY);
  Object.assign(fail, { key: OUTBOX_KEY, read: true });
  assert.equal((await fresh().tell({ key: "second", text: "Вторая весть" })).ok, false); assert.equal(saved(OUTBOX_KEY), before);
  await assert.rejects(fresh().pending());
});
test("вести38: два холодных изолята одного ключа отправляют один раз", async () => {
  const { fresh, sent } = setup(); await Promise.all([fresh().tell(news), fresh().tell(news), fresh().tell(news)]);
  assert.equal(sent.length, 1);
});
test("вести38: flush не затирает добавленное во время внешней отправки", async () => {
  const { fresh, sent } = setup(); const waiting = fresh({ ownerId: 0 }); await waiting.tell(news);
  const n = fresh({ send: async (id, text) => { await waiting.tell({ key: "second", text: "Вторая весть" }); sent.push({ id, text }); return { message_id: 1 }; } });
  await n.flush({ force: true, limit: 1 }); assert.equal(await waiting.pending(), 1);
});
test("вести38: два flush не отправляют одну весть одновременно в пределах аренды", async () => {
  const { fresh, sent } = setup(); await fresh({ ownerId: 0 }).tell(news);
  let entered, release; const started = new Promise(r => { entered = r; }), gate = new Promise(r => { release = r; });
  const first = fresh({ send: async (id, text) => { sent.push({ id, text }); entered(); await gate; return { message_id: 1 }; } }).flush({ force: true });
  await started; await fresh().flush({ force: true }); release(); await first; assert.equal(sent.length, 1);
});
test("вести38: неизвестный результат аренды не разрешает send", async () => {
  const { fresh, fail, sent } = setup(); await fresh({ ownerId: 0 }).tell(news);
  Object.assign(fail, { key: OUTBOX_KEY, unknown: true }); await fresh().flush({ force: true }); assert.equal(sent.length, 0);
});
test("вести38: потеря подтверждения после отправки оставляет текст до истечения аренды", async () => {
  const { fresh, fail, sent, time } = setup(); await fresh({ ownerId: 0 }).tell(news);
  await fresh({ send: async (id, text) => { sent.push({ id, text }); Object.assign(fail, { key: OUTBOX_KEY, write: true }); return { message_id: 1 }; } }).flush({ force: true });
  fail.write = false; assert.equal(await fresh().pending(), 1); await fresh().flush({ force: true }); assert.equal(sent.length, 1);
  time(AT + 120_001); await fresh().flush({ force: true }); assert.equal(sent.length, 2); assert.equal(await fresh().pending(), 0);
});
test("вести38: неизвестный номер сообщения не подтверждает доставку", async () => {
  const { fresh } = setup(); const r = await fresh({ send: async () => ({}) }).tell(news);
  assert.equal(r.ok, false); assert.equal(await fresh().pending(), 1);
});
test("вести38: переполненная очередь не вытесняет несказанное и не помечает новый ключ", async () => {
  const { fresh } = setup(); const n = fresh({ ownerId: 0 });
  for (let i = 0; i < OUTBOX_LIMIT; i++) assert.equal((await n.tell({ key: `k${i}`, text: `Весть ${i}` })).queued, true);
  const before = saved(OUTBOX_KEY); const r = await n.tell({ key: "extra", text: "Новая весть" });
  assert.equal(r.queued, false); assert.equal(saved(OUTBOX_KEY), before); assert.equal(await n.pending(), OUTBOX_LIMIT);
});
for (const raw of ["broken", "[]", '{"version":1,"items":{}}', '{"version":1,"items":[null]}']) test(`вести38: повреждённое не затирается и не отправляется: ${raw}`, async () => {
  const { fresh, sent } = setup(); sdk().kv.set(OUTBOX_KEY, raw);
  assert.equal((await fresh().tell(news)).ok, false); assert.equal((await fresh().flush({ force: true })).ok, false);
  assert.equal(saved(OUTBOX_KEY), raw); assert.equal(sent.length, 0); await assert.rejects(fresh().pending());
});
test("вести38: отказ очереди инцидента не закрывает повтор и не съедает дневную квоту", async () => {
  const { notices, fresh, fail, sent } = setup(); Object.assign(fail, { key: OUTBOX_KEY, write: true });
  const incident = { component: "provider", code: "offline", detail: "сеть не отвечает" };
  assert.equal((await notices.report(incident)).ok, false); fail.write = false;
  await fresh().report(incident); assert.equal(sent.length, 1);
});
test("вести38: параллельные разные инциденты сохраняются, дневной предел проверяется атомарно", async () => {
  const { fresh, sent } = setup();
  await Promise.all(Array.from({ length: 9 }, (_, i) => fresh().report({ component: "provider", code: `error${i}`, detail: "без связи" })));
  assert.equal(sent.length, 6); assert.equal((await fresh().list({ limit: 24 })).length, 9);
});
test("вести38: параллельные повторы одного инцидента не становятся разными отправками", async () => {
  const { fresh, sent } = setup(); await Promise.all(Array.from({ length: 6 }, () => fresh().report({ component: "provider", code: "offline", detail: "связи нет" })));
  assert.equal(sent.length, 1); assert.equal((await fresh().list())[0].count, 6);
});
test("вести38: старый sent marker совместим, старый outbox восстанавливается", async () => {
  const { fresh, sent } = setup(); sdk().kv.set(TOLD_KEY, JSON.stringify({ version: 1, keys: { daily: AT } }));
  assert.equal((await fresh().tell(news)).duplicate, true); assert.equal(sent.length, 0);
  sdk().kv.set(OUTBOX_KEY, JSON.stringify({ version: 1, custom: "keep", items: [{ id: "legacy", text: "Старая весть", fingerprint: "tell", at: AT, tries: 0 }] }));
  await fresh().flush({ force: true }); assert.equal(sent.length, 1); assert.equal(JSON.parse(saved(OUTBOX_KEY)).custom, "keep");
});
test("вести38: настоящий SQLite сохраняет ожидающий текст после закрытия и открытия", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs"), { join } = await import("node:path"), { tmpdir } = await import("node:os");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js"); const root = mkdtempSync(join(tmpdir(), "ai-notices-")), file = join(root, "state.db"); let db = await openLocalDb(file); const sent = [];
  const fresh = options => createNotices({ store: createHeartStore({ db }), ownerId: OWNER, now: () => AT, send: async (id, text) => { sent.push({ id, text }); return { message_id: 1 }; }, ...options });
  try { await fresh({ ownerId: 0 }).tell(news); db.close(); db = await openLocalDb(file); await fresh().flush({ force: true }); assert.equal(sent.length, 1); assert.equal(sent[0].text, news.text); assert.equal(await fresh().pending(), 0); }
  finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});
test("вести38: сводка не ставит отметку дня при отказе сохранения текста", async () => {
  const { db, fail } = setup(); sdk().kv.set("heart:build", JSON.stringify({ build: BUILD, at: AT }));
  const before = AT - DAY;
  const { createPulse } = await import("../tgcloud/lib/pulse.js"); const pulse = createPulse({ store: createHeartStore({ db }), now: () => before }); pulse.bump("answered"); await pulse.commit();
  Object.assign(fail, { key: OUTBOX_KEY, write: true });
  await heart({ SELF_REPORTS: true }, { db, now: () => AT }).tick(KEY);
  assert.notEqual(JSON.parse(saved("heart:digest") ?? "null")?.day, new Date(AT).toISOString().slice(0, 10));
});

for (const patch of [{ key: {} }, { tries: -1 }, { fingerprint: [] }]) test(`вести38: неверные поля записи не отправляются: ${JSON.stringify(patch)}`, async () => {
  const { fresh, sent } = setup(); sdk().kv.set(OUTBOX_KEY, JSON.stringify({ version: 1, items: [{ id: "bad", text: "Текст", at: AT, tries: 0, ...patch }] }));
  const before = saved(OUTBOX_KEY); assert.equal((await fresh().flush({ force: true })).ok, false); assert.equal(saved(OUTBOX_KEY), before); assert.equal(sent.length, 0);
});
test("вести38: квитанция и удаление атомарны даже при неизвестном подтверждении", async () => {
  const { fresh, fail, sent } = setup();
  const r = await fresh({ send: async (id, text) => { sent.push({ id, text }); Object.assign(fail, { key: OUTBOX_KEY, unknown: true }); return { message_id: 1 }; } }).tell(news);
  assert.equal(r.ok, false); fail.unknown = false; await fresh().tell(news); assert.equal(sent.length, 1); assert.equal(await fresh().pending(), 0);
});
test("вести38: позднее подтверждение не удаляет более новую аренду", async () => {
  const { fresh } = setup();
  await fresh({ send: async () => { const value = JSON.parse(saved(OUTBOX_KEY)); value.items[0].attempt++; value.items[0].text = "Новая попытка"; sdk().kv.set(OUTBOX_KEY, JSON.stringify(value)); return { message_id: 1 }; } }).tell(news);
  assert.equal(await fresh().pending(), 1); assert.equal(JSON.parse(saved(OUTBOX_KEY)).items[0].text, "Новая попытка");
});
test("вести38: дневной предел учитывает старый счётчик и открывается на следующие сутки", async () => {
  const { fresh, sent, time } = setup(); sdk().kv.set(`notices:day:${new Date(AT).toISOString().slice(0, 10)}`, "6");
  assert.equal((await fresh().report({ component: "provider", code: "new" })).code, "daily_cap"); assert.equal(sent.length, 0);
  time(AT + DAY + 1); await fresh().report({ component: "provider", code: "new" }); assert.equal(sent.length, 1);
});
test("вести38: отказ отметки инцидента после очереди не создаёт повторной весточки", async () => {
  const { fresh, sent } = setup(); let count = 0;
  const original = sdkDb.run; const store = createHeartStore({ db: { ...sdkDb, run: async (sql, p) => { if (p?.[":key"] === NOTICES_KEY && ++count > 1) throw Error("registry offline"); return original(sql, p); } } });
  await fresh({ store }).report({ component: "provider", code: "one" });
  await fresh().report({ component: "provider", code: "one" }); assert.equal(sent.length, 1); assert.equal(await fresh().pending(), 0);
});
test("вести38: диагностика не называет ошибку чтения очереди нулём", async () => {
  const { db, fail } = setup(); Object.assign(fail, { key: OUTBOX_KEY, read: true }); const h = heart({}, { db, now: () => AT });
  await h.onMessage(message("статус", { id: OWNER }), KEY);
  assert.match(sdk().sent.at(-1).text, /очередь вестей недоступна/u); assert.equal((await h.status()).incidents.pending, null);
});

test("вести38: больше лимита одной отправки доходит до последней весточки", async () => {
  const { fresh, sent } = setup();
  for (let i = 0; i < OUTBOX_LIMIT; i++) await fresh({ ownerId: 0 }).tell({ key: `k${i}`, text: `Весть ${i}` });
  for (let i = 0; i < 3; i++) assert.equal((await fresh().flush({ force: true, limit: 4 })).sent, 4);
  assert.equal(await fresh().pending(), 0); assert.equal(sent.length, OUTBOX_LIMIT); assert.equal(sent.at(-1).text, `Весть ${OUTBOX_LIMIT - 1}`);
});
test("вести38: без store локальный тестовый режим тоже резервирует ключ до await", async () => {
  let calls = 0; const n = createNotices({ ownerId: OWNER, now: () => AT, send: async () => ({ message_id: ++calls }) });
  await Promise.all([n.tell(news), n.tell(news), n.tell(news)]); assert.equal(calls, 1);
});

test("вести38: старый tell из очереди даёт квитанцию и без старого TOLD", async () => {
  const { fresh, sent } = setup(); sdk().kv.set(OUTBOX_KEY, JSON.stringify({ version: 1, items: [{ id: "tell:daily", fingerprint: "tell", text: news.text, at: AT, tries: 0 }] }));
  await fresh().flush({ force: true }); await fresh().tell(news); assert.equal(sent.length, 1);
});
test("вести38: чужие номера получателей не подставляются; секреты очищаются до БД", async () => {
  const { fresh, sent } = setup(); const secret = "test-only-" + "s".repeat(36);
  await fresh({ ownerId: 0 }).report({ component: "provider", code: "offline", detail: secret, title: secret, hint: secret });
  assert.equal(sent.length, 0); assert.doesNotMatch(saved(OUTBOX_KEY), new RegExp(secret)); assert.doesNotMatch(saved(NOTICES_KEY), new RegExp(secret));
  await fresh().flush({ force: true }); assert.equal(sent[0].id, String(OWNER)); assert.doesNotMatch(sent[0].text, new RegExp(secret));
});
