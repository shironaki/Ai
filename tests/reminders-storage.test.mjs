import test from "node:test";
import assert from "node:assert/strict";
import { createReminders, REMINDERS_KEY } from "../tgcloud/lib/reminders.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db as sdkDb } from "./fixtures/sdk-stub.mjs";
import { heart, message, group, hers, OWNER, reset, sdk, last, KEY } from "./fixtures/kit.mjs";
const NOW = Date.UTC(2026, 10, 12, 13);
const input = (userId = 5, text = "выпить воды") => ({ userId, chatId: userId, at: NOW + 60_000, text });
function setup() {
  reset(); const fail = { read: false, write: false };
  const db = { ...sdkDb,
    get: async (sql, params) => {
      if (fail.read && params?.[":key"] === REMINDERS_KEY) throw Error("read unavailable");
      return sdkDb.get(sql, params);
    },
    run: async (sql, params) => {
      if (fail.write && params?.[":key"] === REMINDERS_KEY) throw Error("write unavailable");
      return sdkDb.run(sql, params);
    },
  };
  const store = createHeartStore({ db, now: () => NOW });
  const fresh = () => createReminders({ store, now: () => NOW });
  return { fail, db, fresh, reminders: fresh() };
}
const saved = () => sdk().kv.get(REMINDERS_KEY);

test("напоминания: холодный изолят при сбое чтения не затирает прежние записи", async () => {
  const { fail, fresh, reminders } = setup();
  assert.equal((await reminders.add(input())).ok, true); const before = saved();
  fail.read = true;
  assert.equal((await fresh().add(input(6))).code, "storage_unavailable");
  assert.equal(saved(), before);
  fail.read = false; assert.equal((await fresh().list(5)).length, 1);
});
for (const raw of ["broken", "[]", '"state"', '{"seq":2,"items":{}}', '{"seq":-1,"items":[]}', '{"seq":0,"items":[null]}', '{"seq":0,"items":[{"id":1,"at":123,"userId":"5","chatId":5}]}']) test(`напоминания: повреждённое состояние не заменяется пустым: ${raw}`, async () => {
  const { reminders } = setup(); sdk().kv.set(REMINDERS_KEY, raw);
  assert.equal((await reminders.add(input())).ok, false);
  assert.equal(saved(), raw);
  await assert.rejects(reminders.list(5));
});
test("напоминания: сбой чтения списка/сроков/размера — ошибка, не достоверная пустота", async () => {
  const { fail, fresh } = setup(); fail.read = true;
  for (const read of [r => r.list(5), r => r.due(), r => r.size()]) await assert.rejects(read(fresh()));
});
test("напоминания: два изолята одновременно добавляют без потерь и с разными номерами", async () => {
  const { fresh } = setup();
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => fresh().add(input(i + 10))));
  assert.ok(results.every(result => result.ok));
  assert.equal(new Set(results.map(result => result.item.id)).size, 8);
  assert.equal(await fresh().size(), 8);
});
test("напоминания: лимит человека проверяется внутри условной записи", async () => {
  const { fresh, reminders } = setup();
  for (let i = 0; i < 19; i++) assert.equal((await reminders.add(input())).ok, true);
  const results = await Promise.all([fresh().add(input()), fresh().add(input())]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.find(result => !result.ok).code, "too_many");
  assert.equal((await fresh().list(5)).length, 20);
});
test("напоминания: одновременные добавление и отмена не воскрешают отменённое", async () => {
  const { fresh, reminders } = setup(); await reminders.add(input());
  const [gone, added] = await Promise.all([fresh().cancel(5), fresh().add(input(6))]);
  assert.ok(gone.ok && added.ok);
  assert.equal((await fresh().list(5)).length, 0);
  assert.equal((await fresh().list(6)).length, 1);
});
test("напоминания: settle не подтверждает неудачную запись; повтор после восстановления сохраняется", async () => {
  const { fail, fresh, reminders } = setup(); const { item } = await reminders.add(input()); const before = saved();
  fail.write = true; const result = await reminders.settle(item.id, true);
  assert.equal(result.ok, false); assert.equal(result.code, "storage_unavailable"); assert.equal(saved(), before);
  fail.write = false; assert.equal((await fresh().settle(item.id, true)).ok, true); assert.equal(await fresh().size(), 0);
});
test("напоминания: wipe не называет отказ удаления успехом; повтор безопасен", async () => {
  const { fail, reminders } = setup(); await reminders.add(input()); const before = saved();
  fail.write = true; assert.equal((await reminders.wipe(5)).ok, false); assert.equal(saved(), before);
  fail.write = false; assert.equal((await reminders.wipe(5)).ok, true); assert.equal((await reminders.wipe(5)).ok, true);
});
test("напоминания: ложная запись не превращается в фантом при последующем отсутствии ключа", async () => {
  const { fail, reminders } = setup(); fail.write = true;
  assert.equal((await reminders.add(input())).ok, false);
  fail.write = false; assert.deepEqual(await reminders.list(5), []);
});
test("напоминания: неизвестный результат CAS не разрешает безусловную запись", async () => {
  reset(); const db = { ...sdkDb, run: async (sql, params) => { await sdkDb.run(sql, params); return {}; } };
  const reminders = createReminders({ store: createHeartStore({ db }), now: () => NOW });
  assert.equal((await reminders.add(input())).ok, false);
  for (const prompt of ["напомни через час выпить воды", "карта дня по утрам", "задавай мне вопрос вечера", "Аи, подводи итоги дня"]) {
    reset(); const summary = prompt.startsWith("Аи,");
    const h = heart({ CHAT_MEMORY: true, LIKES: true }, { db, now: () => NOW });
    await h.onMessage(summary ? group(prompt, { id: OWNER }) : message(prompt), KEY);
    assert.match(last(summary ? -10 : 5), /не подтверд/u, prompt);
    assert.match(last(summary ? -10 : 5), /могла сохраниться/u, prompt);
    assert.equal(JSON.parse(saved()).items.length, 1, "запись применилась, хотя подтверждения нет");
  }
});
test("напоминания: не умеющий checked/CAS порт не получает опасную запись", async () => {
  let writes = 0;
  const r = createReminders({ store: { get: async () => null, set: async () => { writes++; return true; } } });
  assert.equal((await r.add(input())).ok, false); assert.equal(writes, 0);
});
test("напоминания: честный ответ человеку при нечитаемом списке", async () => {
  const { db, fail } = setup(); fail.read = true;
  await heart({}, { db, now: () => NOW }).onMessage(message("мои напоминания"), KEY);
  assert.match(last(), /хранилище|не удалось прочитать/iu);
  assert.doesNotMatch(last(), /напоминаний нет/iu);
});
test("рассылка: отказ отмены не выдаётся за отсутствие расписания", async () => {
  const { db, fail } = setup(); const h = heart({}, { db, now: () => NOW });
  await h.onMessage(message("карта дня по утрам"), KEY); const before = saved();
  fail.write = true; await h.onMessage(message("не надо карты дня"), KEY);
  assert.match(last(), /не получилось|не удалось|не сохрани/iu); assert.equal(saved(), before);
});
test("рассылка: новое время сохраняется одним CAS, отказ не удаляет старое расписание", async () => {
  const { db, fail } = setup(); const h = heart({}, { db, now: () => NOW });
  await h.onMessage(message("карта дня по утрам"), KEY); const before = saved();
  // Пропускаем первое изменение: старое удаление успешно, новая запись отказывает.
  const original = db.run; let writes = 0;
  db.run = async (sql, params) => {
    if (params?.[":key"] === REMINDERS_KEY && ++writes >= 2) throw Error("second write unavailable");
    return original(sql, params);
  };
  await h.onMessage(message("карта дня каждый день в 10:30"), KEY);
  const after = JSON.parse(saved()); assert.equal(after.items.length, 1);
  assert.equal(after.items[0].repeat.hh, 10); assert.equal(after.items[0].repeat.mm, 30);
  fail.write = true; const valid = saved(); await h.onMessage(message("карта дня каждый день в 11:30"), KEY);
  assert.equal(saved(), valid); assert.notEqual(saved(), before);
});

test("напоминания: settle вместе с добавлением не воскрешает доставленное", async () => {
  const { fresh, reminders } = setup(); const { item } = await reminders.add(input());
  const [settled, added] = await Promise.all([fresh().settle(item.id, true), fresh().add(input(6))]);
  assert.ok(settled.ok && added.ok); assert.equal((await fresh().list(5)).length, 0); assert.equal((await fresh().list(6)).length, 1);
});
test("напоминания: dropWhere вместе с добавлением не воскрешает снятую рассылку", async () => {
  const { fresh, reminders } = setup(); await reminders.add({ ...input(), kind: "daily" });
  const [gone, added] = await Promise.all([fresh().dropWhere(item => item.kind === "daily"), fresh().add(input(6))]);
  assert.ok(gone.ok && added.ok); assert.equal(await fresh().size(), 1); assert.equal((await fresh().list(5)).length, 0);
});
test("напоминания: wipe при сбое чтения — отказ, а не «уже пусто»", async () => {
  const { fail, fresh, reminders } = setup(); await reminders.add(input()); const before = saved(); fail.read = true;
  assert.equal((await fresh().wipe(5)).ok, false); assert.equal(saved(), before);
});
test("напоминания: смена расписания не теряется рядом с чужим добавлением", async () => {
  const { fresh, reminders } = setup(); await reminders.add({ ...input(), kind: "daily" });
  const [replaced, added] = await Promise.all([
    fresh().replaceWhere(item => item.kind === "daily", { ...input(), kind: "daily", at: NOW + 120_000 }),
    fresh().add(input(6)),
  ]);
  assert.ok(replaced.ok && added.ok); assert.equal(await fresh().size(), 2);
  assert.equal((await fresh().list(5))[0].at, NOW + 120_000);
});

test("напоминания: память без порта, повторы, попытки и отсутствие ключа сохраняют прежний договор", async () => {
  let at = NOW; const r = createReminders({ now: () => at });
  const { item } = await r.add({ ...input(), repeat: { kind: "day", hh: 13, mm: 1 }, zone: "UTC" });
  assert.deepEqual(await r.due(), []); at += 60_001;
  assert.equal((await r.due())[0].id, item.id);
  assert.equal((await r.settle(item.id, false)).dropped, false);
  assert.equal((await r.list(5))[0].tries, 1);
  assert.equal((await r.settle(item.id, false)).dropped, false);
  assert.equal((await r.settle(item.id, false)).dropped, true);
  const [next] = await r.list(5); assert.equal(next.tries, 0); assert.equal(next.misses, 1); assert.ok(next.at > at);
  at = next.at; assert.equal((await r.settle(item.id, true)).ok, true); assert.equal((await r.list(5))[0].misses, 0);
  assert.equal((await r.wipe(5)).ok, true); assert.equal(await r.size(), 0);
  for (let i = 0; i < 200; i++) assert.equal((await r.add(input(i + 100))).ok, true);
  assert.equal((await r.add(input(999))).code, "full"); assert.equal(await r.size(), 200);
});
test("напоминания: CAS сохраняет неизвестные поля конверта и чужой записи", async () => {
  const { reminders, fresh } = setup(); await reminders.add(input());
  const value = JSON.parse(saved()); value.custom = "keep"; value.items[0].custom = "also keep"; sdk().kv.set(REMINDERS_KEY, JSON.stringify(value));
  assert.equal((await fresh().add(input(6))).ok, true);
  const after = JSON.parse(saved()); assert.equal(after.custom, "keep"); assert.equal(after.items[0].custom, "also keep");
});
test("напоминания: реальная SQLite после переоткрытия и гонки сохраняет сроки/номера", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs"); const { join } = await import("node:path"); const { tmpdir } = await import("node:os");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const root = mkdtempSync(join(tmpdir(), "ai-reminders-")), file = join(root, "state.db"); let db = await openLocalDb(file);
  const fresh = () => createReminders({ store: createHeartStore({ db }), now: () => NOW + 120_000 });
  try {
    const results = await Promise.all([fresh().add(input()), fresh().add(input(6))]); assert.ok(results.every(result => result.ok));
    db.close(); db = await openLocalDb(file);
    assert.equal(await fresh().size(), 2); const due = await fresh().due(); assert.equal(due.length, 2); assert.notEqual(due[0].id, due[1].id);
    const done = await Promise.all([fresh().settle(due[0].id, true), fresh().cancel(due[1].userId)]); assert.ok(done.every(result => result.ok));
    db.close(); db = await openLocalDb(file); assert.equal(await fresh().size(), 0);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});

for (const kind of ["вечер", "итоги"]) {
  const summary = kind === "итоги";
  const start = summary ? "подводи итоги дня в 21:30" : "задавай мне вопрос вечера в 21:30";
  const stop = summary ? "не подводи итоги дня" : "не задавай вопрос вечера";
  const msg = text => summary ? group(`Аи, ${text}`, { id: OWNER }) : message(text);
  test(`рассылка ${kind}: отказ отмены не выдаётся за успех/отсутствие`, async () => {
    const { db, fail } = setup(); const h = heart({ CHAT_MEMORY: true, LIKES: true }, { db, now: () => NOW });
    await h.onMessage(msg(start), KEY); const before = saved(); assert.equal(JSON.parse(before).items.length, 1);
    fail.write = true; await h.onMessage(msg(stop), KEY);
    assert.match(last(summary ? -10 : 5), /не получилось|не удалось|не подтверд/iu); assert.equal(saved(), before);
    fail.write = false; await h.onMessage(msg(stop), KEY); assert.equal(JSON.parse(saved()).items.length, 0);
  });
  test(`рассылка ${kind}: смена времени — одна запись, без исчезновения старого`, async () => {
    const { db } = setup(); const h = heart({ CHAT_MEMORY: true, LIKES: true }, { db, now: () => NOW });
    await h.onMessage(msg(start), KEY); assert.equal(JSON.parse(saved()).items.length, 1);
    const original = db.run; let writes = 0;
    db.run = async (sql, params) => {
      if (params?.[":key"] === REMINDERS_KEY && ++writes >= 2) throw Error("second write unavailable");
      return original(sql, params);
    };
    await h.onMessage(msg(start.replace("21:30", "22:30")), KEY);
    const [item] = JSON.parse(saved()).items; assert.ok(item); assert.equal(item.repeat.hh, 22); assert.equal(writes, 1);
  });
}

test("рассылка вечер: «хватит» ответом на вопрос не подтверждает отказ удаления", async () => {
  const { db, fail } = setup(); const h = heart({ LIKES: true }, { db, now: () => NOW });
  await h.onMessage(message("задавай мне вопрос вечера"), KEY); const before = saved();
  fail.write = true;
  await h.onMessage(message("хватит", { reply: hers("🌙 Вопрос вечера: Какой у вас любимый цвет?", 901) }), KEY);
  assert.match(last(), /не получилось|не удалось|не подтверд/iu); assert.equal(saved(), before);
});
