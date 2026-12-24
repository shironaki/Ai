import test from "node:test";
import assert from "node:assert/strict";
import { heart, reset, sdk, KEY, OWNER, BUILD } from "./fixtures/kit.mjs";
import { db } from "./fixtures/sdk-stub.mjs";

const AT = Date.UTC(2026, 10, 18, 9);
const record = () => JSON.parse(sdk().kv.get("heart:build") ?? "null");
const news = () => sdk().sent.filter(item => /я обновилась/u.test(item.text));
const deployed = { tick: true, deployed: true, ...KEY };
const make = (options = {}, config = {}) => heart({ SELF_REPORTS: true, ...config }, { now: () => AT, ...options });

test("объявление: отказ подготовки текста не оставляет вечную отметку «уже сказано»", async () => {
  reset();
  const h = make();
  const bad = { tick: true, deployed: true, get env() { throw new Error("preparation stopped"); } };
  await h.tick(bad);
  assert.equal(news().length, 0);
  await make().tick(deployed);
  assert.equal(news().length, 1);
  assert.equal(record().build, BUILD);
});

test("объявление: отказ Telegram и обычной очереди не теряет текст между изолятами", async () => {
  reset();
  const broken = { ...db, run: async (sql, params) => {
    if (params?.[":key"] === "notices:outbox:v1") throw new Error("outbox unavailable");
    return db.run(sql, params);
  } };
  sdk().failing.sendMessage = new Error("Telegram offline");
  await make({ db: broken }).tick(deployed);
  assert.equal(news().length, 0);
  delete sdk().failing.sendMessage;
  await make({ now: () => AT + 180_000 }).tick(deployed);
  assert.equal(news().length, 1);
});

test("объявление: отправка ждёт подтверждения записи, восстановление повторяет попытку", async () => {
  reset();
  let broken = true;
  const storage = { ...db, run: async (sql, params) => {
    if (broken && params?.[":key"] === "heart:build") throw new Error("database offline");
    return db.run(sql, params);
  } };
  const h = make({ db: storage });
  await h.tick(deployed);
  assert.equal(news().length, 0);
  broken = false;
  await h.tick(deployed);
  assert.equal(news().length, 1);
});

test("объявление: параллельные изоляты не отправляют одну подготовленную весть одновременно", async () => {
  reset();
  await Promise.all([make().tick(deployed), make().tick(deployed), make().tick(deployed)]);
  assert.equal(news().length, 1);
});

test("объявление: потеря подтверждения после отправки — пауза, затем честный повтор", async () => {
  reset();
  let at = AT;
  const storage = { ...db, run: async (sql, params) => {
    const value = params?.[":value"] ? JSON.parse(params[":value"]) : null;
    if (params?.[":key"] === "heart:build" && value?.announcement?.state === "sent") throw new Error("settle offline");
    return db.run(sql, params);
  } };
  await make({ db: storage, now: () => at }).tick(deployed);
  assert.equal(news().length, 1);
  const first = news()[0].text;
  await make({ now: () => at }).tick(deployed);
  assert.equal(news().length, 1);
  at += 180_000;
  await make({ now: () => at }).tick(deployed);
  assert.equal(news().length, 2);
  assert.equal(news()[1].text, first);
});

test("объявление: прежняя запись без нового состояния совместима, выключенные вести молчат", async () => {
  reset();
  sdk().kv.set("heart:build", JSON.stringify({ build: BUILD, at: AT }));
  await make().tick(deployed);
  assert.equal(news().length, 0);
  sdk().kv.delete("heart:build");
  await make({}, { SELF_REPORTS: false }).tick(deployed);
  assert.equal(record().build, BUILD);
  assert.equal(news().length, 0);
});

test("объявление: без хозяина текст остаётся ожидающим, с хозяином доходит только ему", async () => {
  reset();
  await make({}, { OWNER_TG_ID: 0 }).tick(deployed);
  assert.equal(news().length, 0);
  await make({ now: () => AT + 180_000 }).tick(deployed);
  assert.equal(news().length, 1);
  assert.equal(String(news()[0].chat_id), String(OWNER));
});

for (const stage of ["prepare", "pending", "lease"]) {
  test(`объявление: неизвестный результат CAS на шаге ${stage} не разрешает отправку`, async () => {
    reset();
    const storage = { ...db, run: async (sql, params) => {
      const result = await db.run(sql, params);
      const value = params?.[":value"] ? JSON.parse(params[":value"]) : null;
      const a = value?.announcement;
      const match = stage === "lease" ? a?.leaseUntil > 0 : a?.state === stage && !a?.leaseUntil;
      return params?.[":key"] === "heart:build" && match ? {} : result;
    } };
    await make({ db: storage }).tick(deployed);
    assert.equal(news().length, 0);
    await make({ now: () => AT + 180_000 }).tick(deployed);
    assert.equal(news().length, 1);
  });
}

test("объявление: подтверждение старой отправки не затирает новую сборку", async () => {
  reset();
  const newer = { build: "next-build", at: AT + 1, announcement: { state: "prepare" } };
  sdk().duringSend = async params => {
    if (/я обновилась/u.test(params.text)) sdk().kv.set("heart:build", JSON.stringify(newer));
  };
  await make().tick(deployed);
  assert.deepEqual(record(), newer);
});

test("статус объявления: отличает ожидающую отправку от подтверждённой Telegram", async () => {
  reset();
  const { message } = await import("./fixtures/kit.mjs");
  sdk().failing.sendMessage = new Error("offline");
  await make().tick(deployed);
  delete sdk().failing.sendMessage;
  await make().onMessage(message("статус", { id: OWNER }), KEY);
  assert.match(sdk().sent.at(-1).text, /Обновление:.*ожидает отправки/u);
  await make({ now: () => AT + 180_000 }).tick(deployed);
  await make().onMessage(message("статус", { id: OWNER }), KEY);
  assert.match(sdk().sent.at(-1).text, /Обновление:.*принято Telegram/u);
});

for (const bad of [{ state: "pending" }, { state: "pending", text: { bad: true }, leaseUntil: 0, attempt: 0 }, { state: "pending", text: "x".repeat(3801), leaseUntil: 0, attempt: 0 }, { state: "pending", text: "text", leaseUntil: "broken", attempt: 0 }]) {
  test(`объявление: повреждённая ожидающая запись не отправляется (${typeof bad.text}/${String(bad.text).length}/${bad.leaseUntil})`, async () => {
    reset();
    const saved = JSON.stringify({ build: BUILD, at: AT, announcement: bad });
    sdk().kv.set("heart:build", saved);
    await make().tick(deployed);
    assert.equal(sdk().sent.length, 0);
    assert.equal(sdk().kv.get("heart:build"), saved);
  });
}

test("объявление: действующая аренда не позволяет второму изоляту отправить параллельно", async () => {
  reset();
  let release, start;
  const started = new Promise(resolve => { start = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  let attempts = 0;
  sdk().duringSend = async params => { if (/я обновилась/u.test(params.text)) { attempts++; start(); await blocked; } };
  const first = make().tick(deployed);
  await started;
  try { await make().tick(deployed); assert.equal(attempts, 1); }
  finally { release(); await first; }
  assert.equal(news().length, 1);
});

test("объявление: реальный SQLite сохраняет ожидающий текст после закрытия файла", async () => {
  reset();
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const root = mkdtempSync(join(tmpdir(), "ai-build-")), file = join(root, "state.db");
  let storage = await openLocalDb(file);
  try {
    sdk().failing.sendMessage = new Error("Telegram offline");
    await make({ db: storage }).tick(deployed);
    assert.equal(news().length, 0);
    storage.close(); storage = await openLocalDb(file);
    delete sdk().failing.sendMessage;
    await Promise.all([make({ db: storage, now: () => AT + 180_000 }).tick(deployed), make({ db: storage, now: () => AT + 180_000 }).tick(deployed)]);
    assert.equal(news().length, 1);
    const saved = await storage.get("SELECT value FROM kv_state WHERE key = :key", { ":key": "heart:build" });
    assert.equal(JSON.parse(saved.value).announcement.state, "sent");
  } finally { storage.close(); rmSync(root, { recursive: true, force: true }); }
});

test("объявление: обычный удар будильника повторяет сохранённую весть без флага deployed", async () => {
  reset();
  sdk().failing.sendMessage = new Error("Telegram offline");
  await make().tick(deployed);
  delete sdk().failing.sendMessage;
  await make({ now: () => AT + 180_000 }).tick({ tick: true, ...KEY });
  assert.equal(news().length, 1);
});
