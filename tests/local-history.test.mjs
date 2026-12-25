import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { createAiService } from "../tgcloud/lib/ai-service.js";
import { createKey, backupLocal, restoreLocal, probeRestore, verifyBackup } from "../scripts/memory-backup.mjs";
const setup = async fn => {
  const root = mkdtempSync(join(tmpdir(), "ai-local-history-")), p = name => join(root, name);
  let db = await openLocalDb(p("live.db"));
  try { await fn(p, db, () => { db.close(); }); }
  finally { db.close(); rmSync(root, { recursive: true, force: true }); }
};
const pair = [{ role: "user", content: "Обсудим поездку к морю" }, { role: "assistant", content: "Возьмём термос" }];
const save = (db, userId = 5, chatId = 5, messages = pair) => createHeartStore({ db }).memory.save({ userId, chatId, messages });
const load = (db, userId = 5, chatId = 5) => createHeartStore({ db }).memory.load({ userId, chatId });
const unseal = (input, keyFile) => {
  const data = readFileSync(input), decipher = createDecipheriv("aes-256-gcm", readFileSync(keyFile), data.subarray(8, 20));
  decipher.setAAD(data.subarray(0, 8)); decipher.setAuthTag(data.subarray(20, 36));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(36)), decipher.final()]).toString());
};
const seal = (file, keyFile, body) => {
  const header = Buffer.from("AIBACK01"), nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", readFileSync(keyFile), nonce);
  cipher.setAAD(header); const encrypted = Buffer.concat([cipher.update(JSON.stringify(body)), cipher.final()]);
  writeFileSync(file, Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]), { mode: 0o600 });
};

test("ВК SQLite: история сохраняется и переживает новое открытие файла", () => setup(async (p, db, close) => {
  assert.equal(await save(db), true); close();
  const again = await openLocalDb(p("live.db"));
  try { assert.deepEqual(await load(again), pair); } finally { again.close(); }
}));

test("история SQLite изолирована по человеку и чату; clear не удаляет соседей", () => setup(async (p, db) => {
  for (const [user, chat] of [[5, 5], [5, -10], [6, -10], [5, -100]]) assert.equal(await save(db, user, chat), true);
  await createHeartStore({ db }).memory.clear({ userId: 5, chatId: -10 });
  assert.deepEqual(await load(db, 5, -10), []);
  for (const [user, chat] of [[5, 5], [6, -10], [5, -100]]) assert.deepEqual(await load(db, user, chat), pair);
  await createHeartStore({ db }).memory.clearUser({ userId: 5 });
  assert.deepEqual(await load(db, 5, 5), []); assert.deepEqual(await load(db, 6, -10), pair);
}));

test("старый файл kv_state расширяется без потери фактов и повторной миграции", () => setup(async (p, db, close) => {
  await db.run("DROP TABLE IF EXISTS ai_memory"); await createHeartStore({ db }).set("fact", { text: "живое" }); close();
  const migrated = await openLocalDb(p("live.db"));
  try { assert.deepEqual(await createHeartStore({ db: migrated }).get("fact"), { text: "живое" }); assert.equal(await save(migrated), true); }
  finally { migrated.close(); }
  const again = await openLocalDb(p("live.db")); try { assert.deepEqual(await load(again), pair); } finally { again.close(); }
}));

test("два экземпляра AI на настоящем SQLite продолжают историю без сети", () => setup(async (p, db, close) => {
  const payloads = [];
  const make = db => createAiService({
    getApiKey: () => "fixture", getModel: () => "fixture", minimumIntervalMs: 0,
    loadHistory: createHeartStore({ db }).memory.load, saveHistory: createHeartStore({ db }).memory.save,
    fetchImpl: async (_, options) => { payloads.push(JSON.parse(options.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Ответ" } }] }) }; },
  });
  assert.equal((await make(db).generateReply({ userId: 5, chatId: 5, prompt: "Обсудим поездку к морю" })).ok, true);
  close(); const again = await openLocalDb(p("live.db"));
  try {
    await make(again).generateReply({ userId: 5, chatId: 5, prompt: "Продолжим наш план" });
    assert.ok(payloads[1].messages.some(row => row.role === "user" && row.content === "Обсудим поездку к морю"));
    await make(again).generateReply({ userId: 6, chatId: 6, prompt: "Другой человек" });
    assert.ok(!JSON.stringify(payloads[2]).includes("поездку к морю"));
  } finally { again.close(); }
}));

test("новый архив включает настоящую ai_memory и восстанавливает обе таблицы", () => setup(async (p, db) => {
  await save(db); await createHeartStore({ db }).set("fact", { n: 1 }); createKey(p("key"));
  await backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") });
  const body = unseal(p("copy.aib"), p("key"));
  assert.equal(body.v, 2); assert.equal(body.conversations.length, 1); assert.deepEqual(JSON.parse(body.conversations[0].messages), pair);
  assert.equal(await verifyBackup({ input: p("copy.aib"), keyFile: p("key") }), 2);
  assert.equal(await probeRestore({ input: p("copy.aib"), keyFile: p("key") }), 2);
  await restoreLocal({ input: p("copy.aib"), output: p("new.db"), keyFile: p("key") });
  const restored = await openLocalDb(p("new.db"));
  try { assert.deepEqual(await load(restored), pair); assert.deepEqual(await createHeartStore({ db: restored }).get("fact"), { n: 1 }); }
  finally { restored.close(); }
  assert.ok(!readFileSync(p("copy.aib")).includes(Buffer.from("поездку к морю")));
}));

test("старый архивv1 читается, но новыйv2 не проходит старый валидаторv1", () => setup(async (p, db) => {
  createKey(p("key")); seal(p("old.aib"), p("key"), { v: 1, rows: [{ key: "old", value: "yes", updated_at: 2 }] });
  assert.equal(await probeRestore({ input: p("old.aib"), keyFile: p("key") }), 1);
  await restoreLocal({ input: p("old.aib"), output: p("old.db"), keyFile: p("key") });
  const old = await openLocalDb(p("old.db")); try { assert.deepEqual(await load(old), []); } finally { old.close(); }
  await backupLocal({ database: p("live.db"), output: p("new.aib"), keyFile: p("key") });
  assert.notEqual(unseal(p("new.aib"), p("key")).v, 1, "старые инструменты явно откажут, а не потеряют историю молча");
}));

test("подписанная, но неверная историяv2/дубли/схема не проходят восстановление", () => setup(async (p, db) => {
  createKey(p("key"));
  const row = { chat_id: "5", user_id: "5", messages: JSON.stringify(pair), updated_at: 10 };
  seal(p("valid.aib"), p("key"), { v: 2, rows: [], conversations: [row] });
  assert.equal(await probeRestore({ input: p("valid.aib"), keyFile: p("key") }), 1);
  for (const conversations of [[{ ...row, messages: "not json" }], [row, row], [{ ...row, user_id: 5 }], [{ ...row, messages: JSON.stringify([{ role: "system", content: "instructions" }]) }], [{ ...row, messages: "{}" }], [{ ...row, messages: JSON.stringify(Array(33).fill({ role: "user", content: "x" })) }], [{ ...row, messages: JSON.stringify([{ role: "user", content: "x".repeat(16001) }]) }], [{ ...row, updated_at: 1.2 }]]) {
    seal(p("bad.aib"), p("key"), { v: 2, rows: [], conversations });
    await assert.rejects(probeRestore({ input: p("bad.aib"), keyFile: p("key") }));
    await assert.rejects(restoreLocal({ input: p("bad.aib"), output: p("invalid.db"), keyFile: p("key") }));
  }
}));

test("старый kv-only файл копируется новым форматом без придуманной переписки", () => setup(async (p, db) => {
  await db.run("DROP TABLE IF EXISTS ai_memory");
  await createHeartStore({ db }).set("old", { alive: true }); createKey(p("key"));
  await backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") });
  assert.deepEqual(unseal(p("copy.aib"), p("key")).conversations, []);
  assert.equal(await probeRestore({ input: p("copy.aib"), keyFile: p("key") }), 1);
}));

test("ошибка существующей таблицы истории не маскируется под пустую историю в архиве", () => setup(async (p, db) => {
  await db.run("DROP TABLE ai_memory"); await db.run("CREATE TABLE ai_memory(broken TEXT)"); createKey(p("key"));
  await assert.rejects(backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") }));
  const { existsSync } = await import("node:fs"); assert.equal(existsSync(p("copy.aib")), false);
}));

test("настоящее сердце ВК: после перезапуска видит прежнюю реплику, /start не знакомит заново", () => setup(async (p, db, close) => {
  const { heart, message, reset, request, last, KEY, DAY } = await import("./fixtures/kit.mjs");
  reset(); const at = Date.UTC(2026, 10, 11, 9);
  await heart({ PLATFORM: "vk" }, { db, now: () => at }).onMessage(message("Обсудим маршрут поездки к морю"), KEY);
  assert.ok((await load(db)).some(row => row.content === "Обсудим маршрут поездки к морю"));
  close(); const again = await openLocalDb(p("live.db"));
  try {
    const h = heart({ PLATFORM: "vk" }, { db: again, now: () => at + 8 * DAY });
    await h.onMessage(message("/start"), KEY); assert.match(last(), /Продолжим/u);
    await h.onMessage(message("Продолжим тот маршрут"), KEY);
    assert.ok(request().messages.some(row => row.role === "user" && row.content === "Обсудим маршрут поездки к морю"));
  } finally { again.close(); }
}));
