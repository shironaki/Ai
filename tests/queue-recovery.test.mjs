import test from "node:test";
import assert from "node:assert/strict";
import { createQueue, QUEUE_KEY } from "../tgcloud/lib/queue.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db as sdkDb } from "./fixtures/sdk-stub.mjs";
import { heart, message, OWNER, reset, sdk, last, KEY, refuses, says, chats } from "./fixtures/kit.mjs";
const AT = Date.UTC(2026, 10, 11, 12), DAY = 86_400_000;
const input = (id = 5) => ({ userId: id, chatId: id, messageId: 12, prompt: "Объясни образование облаков", isPrivate: true });
const saved = () => sdk().kv.get(QUEUE_KEY);
function setup(options = {}) {
  reset(); let at = AT;
  const fail = { read: false, write: false, unknown: false };
  const db = { ...sdkDb,
    get: async (sql, p) => { if (fail.read && p?.[":key"] === QUEUE_KEY) throw Error("read offline"); return sdkDb.get(sql, p); },
    run: async (sql, p) => { if (fail.write && p?.[":key"] === QUEUE_KEY) throw Error("write offline"); const r = await sdkDb.run(sql, p); return fail.unknown && p?.[":key"] === QUEUE_KEY ? {} : r; },
  };
  const fresh = () => createQueue({ store: createHeartStore({ db }), now: () => at, ...options });
  return { fail, db, fresh, queue: fresh(), time: n => { at = n; } };
}
test("очередь37: ошибка чтения не затирает записанный вопрос пустым состоянием", async () => {
  const { queue, fresh, fail } = setup(); await queue.push(input()); const before = saved();
  fail.read = true; assert.equal((await fresh().push(input(6))).code, "storage_unavailable"); assert.equal(saved(), before);
});
test("очередь37: неподтверждённая запись не становится памятью/успехом изолята", async () => {
  const { queue, fail } = setup(); fail.write = true;
  assert.equal((await queue.push(input())).ok, false); fail.write = false;
  assert.equal(await queue.size(), 0);
});
test("очередь37: ошибка чтения размера/ожидания/срока не равна нулю", async () => {
  const { fresh, fail } = setup(); fail.read = true;
  for (const read of [q => q.size(), q => q.later(), q => q.waiting(input())]) await assert.rejects(read(fresh()));
});
test("очередь37: два холодных изолята добавляют без потери и повторного номера", async () => {
  const { fresh } = setup(); const results = await Promise.all(Array.from({ length: 8 }, (_, i) => fresh().push(input(i + 10))));
  assert.ok(results.every(r => r.ok)); assert.equal(new Set(results.map(r => r.id)).size, 8); assert.equal(await fresh().size(), 8);
});
test("очередь37: лимит человека проверяется в условной записи", async () => {
  const { fresh, queue } = setup(); await queue.push(input());
  const results = await Promise.all([fresh().push(input()), fresh().push(input())]);
  assert.equal(results.filter(r => r.ok).length, 1); assert.equal(await fresh().size(), 2);
});
test("очередь37: взятый вопрос переживает обрыв изолята и возвращается после аренды", async () => {
  const { fresh, queue, time } = setup(); await queue.push(input());
  const first = (await queue.take()).item; assert.ok(first);
  assert.equal(await fresh().size(), 1); assert.equal((await fresh().take()).item, null);
  time(AT + 600_001); const again = (await fresh().take()).item;
  assert.equal(again.id, first.id); assert.equal(again.prompt, first.prompt); assert.notEqual(again.attempt, first.attempt);
});
test("очередь37: параллельное взятие даёт одну аренду", async () => {
  const { fresh, queue } = setup(); await queue.push(input());
  const got = await Promise.all([fresh().take(), fresh().take(), fresh().take()]);
  assert.equal(got.filter(r => r.item).length, 1); assert.equal(await fresh().size(), 1);
});
for (const stage of ["push", "take"]) test(`очередь37: неизвестный rowsAffected на ${stage} — не разрешение`, async () => {
  const { queue, fail } = setup(); if (stage === "take") await queue.push(input());
  fail.unknown = true;
  const r = stage === "push" ? await queue.push(input()) : await queue.take();
  if (stage === "push") assert.equal(r.ok, false); else assert.equal(r.item, null);
});
test("очередь37: старое подтверждение/возврат не удаляет и не воскрешает новую попытку", async () => {
  const { fresh, queue, time } = setup(); await queue.push(input()); const first = (await queue.take()).item;
  time(AT + 600_001); const second = (await fresh().take()).item; assert.ok(second);
  assert.equal(await queue.settle(first), false); assert.equal(await queue.giveBack(first), false);
  assert.equal(await fresh().settle(second), true); assert.equal(await fresh().size(), 0);
  assert.equal(await queue.giveBack(second), false); assert.equal(await fresh().size(), 0);
});
test("очередь37: возврат под лимитом не вытесняет соседний новый вопрос", async () => {
  const { fresh, queue } = setup({ limit: 2 }); await queue.push(input()); await queue.push(input(6));
  const item = (await queue.take()).item;
  assert.equal((await fresh().push(input(9))).code, "full"); assert.equal(await queue.giveBack(item), true); assert.equal(await fresh().size(), 2);
});
for (const raw of ["broken", "[]", '{"seq":0,"items":{}}', '{"seq":-1,"items":[]}', '{"seq":1,"items":[null]}']) test(`очередь37: повреждённое состояние не перезаписывается: ${raw}`, async () => {
  const { queue } = setup(); sdk().kv.set(QUEUE_KEY, raw);
  assert.equal((await queue.push(input())).ok, false); assert.equal((await queue.take()).item, null); assert.equal(saved(), raw);
  await assert.rejects(queue.size());
});
test("очередь37: SQLite после переоткрытия сохраняет вопрос и аренду", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs"); const { join } = await import("node:path"); const { tmpdir } = await import("node:os");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js"); const root = mkdtempSync(join(tmpdir(), "ai-queue-")); let db = await openLocalDb(join(root, "state.db")), at = AT;
  const fresh = () => createQueue({ store: createHeartStore({ db }), now: () => at });
  try {
    await fresh().push(input()); const first = (await fresh().take()).item;
    db.close(); db = await openLocalDb(join(root, "state.db")); assert.equal(await fresh().size(), 1); assert.equal((await fresh().take()).item, null);
    at += 600_001; const next = (await fresh().take()).item; assert.equal(next.id, first.id); assert.equal(await fresh().settle(next), true);
    db.close(); db = await openLocalDb(join(root, "state.db")); assert.equal(await fresh().size(), 0);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});
test("очередь37: отложенный ответ при отказе транспорта не теряет вопрос", async () => {
  const { queue, db } = setup(); await queue.push(input()); sdk().fetchQueue.push(says("Облака состоят из капель воды.")); sdk().failing.sendMessage = Error("transport offline");
  await heart({}, { db, now: () => AT }).tick({ tick: true, ...KEY });
  assert.equal(await queue.size(), 1);
  delete sdk().failing.sendMessage; sdk().fetchQueue.push(says("Облака состоят из капель воды."));
  await heart({}, { db, now: () => AT + 600_001 }).tick({ tick: true, ...KEY });
  assert.equal(await queue.size(), 0); assert.equal(sdk().sent.filter(s => s.chat_id === 5 && /Облака/u.test(s.text)).length, 1);
});
test("очередь37: при отказе записи не обещает записанный вопрос и не называет это переполнением", async () => {
  const { db, fail } = setup(); fail.write = true; sdk().fetchQueue.push(refuses(429, { code: "rate_limit_exceeded", headers: { "retry-after": "1800" } }));
  await heart({}, { db, now: () => AT }).onMessage(message("Объясни образование облаков"), KEY);
  assert.doesNotMatch(last(), /Вопрос я записала|вопросов уже много/u); assert.match(last(), /не удалось сохранить|не получилось сохранить/u);
});
test("очередь37: статус хозяина различает недоступную очередь и пустую", async () => {
  const { db, fail } = setup(); fail.read = true;
  const h = heart({}, { db, now: () => AT });
  await h.onMessage(message("статус", { id: OWNER }), KEY);
  assert.equal((await h.status()).queue, null);
  assert.match(last(OWNER), /[Оо]черед[ьи].*(?:недоступ|не удалось|неизвест)/u); assert.equal(chats().length, 0);
});

test("очередь37: удаление человека отменяет и ожидающий, и взятый вопрос, сосед не затронут", async () => {
  const { queue, fresh } = setup(); await queue.push(input()); const leased = (await queue.take()).item; await queue.push(input(6));
  assert.equal(await queue.dropWhere(e => String(e.userId) === "5"), true);
  assert.equal(await fresh().size(), 1); assert.equal(await queue.owns(leased), false); assert.equal(await queue.giveBack(leased), false);
});
test("очередь37: удаление не выдаёт отказ/неизвестный CAS за успех", async () => {
  const { queue, fail } = setup(); await queue.push(input()); const before = saved();
  fail.write = true; assert.equal(await queue.dropWhere(() => true), false); assert.equal(saved(), before);
  fail.write = false; fail.unknown = true; assert.equal(await queue.dropWhere(() => true), false);
});
test("очередь37: «удали всё обо мне» удаляет отложенный вопрос до следующего drain", async () => {
  const { queue, db } = setup(); await queue.push(input()); await queue.push(input(6));
  const h = heart({}, { db, now: () => AT });
  await h.onMessage(message("удали всё обо мне")); await h.onMessage(message("да, удали всё"));
  assert.equal(await queue.waiting(input()), 0); assert.equal(await queue.waiting(input(6)), 1);
});
test("очередь37: выход из группы отменяет отложенное только этому чату", async () => {
  const { queue, db } = setup(); await queue.push({ ...input(), chatId: -10, isPrivate: false }); await queue.push({ ...input(6), chatId: -100, isPrivate: false });
  await heart({}, { db, now: () => AT }).onMyChatMember({ chat: { id: -10, type: "supergroup" }, old_chat_member: { status: "member" }, new_chat_member: { status: "left" } });
  assert.equal(await queue.size(), 1); assert.equal((await queue.take()).item.chatId, -100);
});

test("очередь37: после отказа подтверждения доставки вопрос остаётся до аренды и честно повторяется", async () => {
  const { queue, db, fail } = setup(); await queue.push(input());
  const api = { sendMessage: async params => { sdk().sent.push(params); fail.write = true; return { message_id: 1 }; } };
  sdk().fetchQueue.push(says("Облака состоят из капель.")); await heart({}, { db, api, now: () => AT }).tick(KEY);
  fail.write = false; assert.equal(await queue.size(), 1); assert.equal((await queue.take()).item, null);
  sdk().fetchQueue.push(says("Облака состоят из капель.")); await heart({}, { db, now: () => AT + 600_001 }).tick(KEY);
  assert.equal(await queue.size(), 0); assert.equal(sdk().sent.filter(e => /Облака/u.test(e.text)).length, 2);
});
test("очередь37: истёкшая за время модели аренда не начинает отправку", async () => {
  const { queue, db, time } = setup(); let at = AT; await queue.push(input());
  sdk().fetchQueue.push({ ok: true, status: 200, json: async () => { at += 600_001; time(at); return { choices: [{ message: { content: "Устаревший ответ" } }] }; } });
  await heart({}, { db, now: () => at }).tick(KEY);
  assert.equal(sdk().sent.filter(s => /Устаревший ответ/u.test(s.text)).length, 0); assert.equal(await queue.size(), 1);
});
test("очередь37: удаление взятого вопроса во время модели не разрешает отправку", async () => {
  const { queue, db } = setup(); await queue.push(input());
  sdk().fetchQueue.push({ ok: true, status: 200, json: async () => { await queue.dropWhere(e => e.userId === 5); return { choices: [{ message: { content: "Уже удалённый вопрос" } }] }; } });
  await heart({}, { db, now: () => AT }).tick(KEY);
  assert.equal(sdk().sent.filter(s => /Уже удалённый вопрос/u.test(s.text)).length, 0); assert.equal(await queue.size(), 0);
});
test("очередь37: сроки, темы, неизвестные поля и истечение TTL сохраняют прежние границы", async () => {
  const { queue, fresh, time } = setup(); await queue.push({ ...input(), chatId: -10, threadId: 14, after: AT + 30_000 });
  const value = JSON.parse(saved()); value.extra = "keep"; value.items[0].custom = "keep too"; sdk().kv.set(QUEUE_KEY, JSON.stringify(value));
  assert.equal((await fresh().take()).item, null); time(AT + 30_001); const item = (await fresh().take()).item;
  assert.equal(item.threadId, 14); assert.equal(item.custom, "keep too"); assert.equal(JSON.parse(saved()).extra, "keep");
  time(AT + DAY + 1); assert.deepEqual(await fresh().take(), { item: null, dropped: 1 }); assert.equal(await fresh().size(), 0); assert.equal(JSON.parse(saved()).seq, 1);
});

test("очередь37: настоящий адаптер ВК не подтверждает отказ messages.send сердцу", async () => {
  const { createVk } = await import("../tgcloud/lib/vk.js");
  const { queue, db } = setup(); await queue.push(input()); let broken = true; const sent = [];
  const vk = createVk({ token: "fixture", groupId: 99, api: { send: async params => { if (broken) throw Error("VK offline"); sent.push(params); return 41; } } });
  sdk().fetchQueue.push(says("Ответ после восстановления ВК."));
  await heart({ PLATFORM: "vk" }, { db, api: { sendMessage: vk.sendMessage }, now: () => AT }).tick(KEY);
  assert.equal(await queue.size(), 1); broken = false;
  sdk().fetchQueue.push(says("Ответ после восстановления ВК."));
  await heart({ PLATFORM: "vk" }, { db, api: { sendMessage: vk.sendMessage }, now: () => AT + 600_001 }).tick(KEY);
  assert.equal(await queue.size(), 0); assert.equal(sent.filter(e => e.peer_id === 5).length, 1);
});

test("очередь37: неизвестный номер отправленного ответа не удаляет вопрос", async () => {
  const { queue, db } = setup(); await queue.push(input()); sdk().fetchQueue.push(says("Ответ без подтверждения транспорта."));
  await heart({}, { db, api: { sendMessage: async () => ({}) }, now: () => AT }).tick(KEY);
  assert.equal(await queue.size(), 1); assert.equal((await queue.take()).item, null);
});
