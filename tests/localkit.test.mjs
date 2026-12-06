/**
 * Память сердца вне Telegram (0.72.14, идея 217): та же таблица `kv_state`, что у платформы, — в SQLite на телефоне.
 *
 * Зачем это здесь. Владелец спросил: «а зачем сервер, если ВК сам даёт публиковать бота». Ответ — сервер не нужен ни
 * для бота, ни для хостинга; нужна только её память вне базы платформы. Память — таблица ключ-значение (`store.js`),
 * и такая же есть в SQLite, который уже стоит в Node 22 (`node:sqlite`): файл на телефоне, без сети, без сервера.
 *
 * Проверка стоит на том, что сердце не знает, где лежит его память: ему дают `db`, и оно работает.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
import { createHeartStore } from "../tgcloud/lib/store.js";

test("0.72.14: память сердца в SQLite — тот же договор, что у платформы (get/set/getChecked/remove/sweep/dump/compareSet)", async () => {
  const folder = mkdtempSync(join(tmpdir(), "heart-kv-"));
  const file = join(folder, "heart.db");
  const db = await openLocalDb(file);
  try {
    const store = createHeartStore({ db, now: () => 1000 });
    assert.equal(await store.set("имя:5", { name: "Оля", at: 1 }), true);
    assert.deepEqual(await store.get("имя:5"), { name: "Оля", at: 1 });
    assert.equal(await store.get("нет такого"), null);
    // Значение — ровно то, что положили: объекты, массивы, числа, пустая строка.
    for (const value of [{ a: [1, 2] }, ["x"], 42, "", false]) {
      await store.set("значение", value);
      assert.deepEqual(await store.get("значение"), value, JSON.stringify(value));
    }
    // Проверенное чтение говорит, ответила ли база, — от этого зависит «память работает» в статусе.
    assert.deepEqual(await store.getChecked("имя:5"), { ok: true, value: { name: "Оля", at: 1 } });
    // Только отсутствующее: второй раз не перезаписывает.
    assert.equal(await store.setIfAbsent("сборка", { build: "0.72.14" }), true);
    assert.equal(await store.setIfAbsent("сборка", { build: "0.72.15" }), false);
    assert.deepEqual(await store.get("сборка"), { build: "0.72.14" });
    // Оптимистичная запись: устаревшее «до» не затирает новое.
    assert.equal(await store.compareSet("сборка", { build: "0.72.13" }, { build: "x" }), false);
    assert.equal(await store.compareSet("сборка", { build: "0.72.14" }, { build: "0.72.15" }), true);
    assert.deepEqual(await store.get("сборка"), { build: "0.72.15" });
    // Хвост и резервная копия по началу ключа; удаление одного и уборка старых.
    await store.set("журнал:2", { n: 2 });
    await store.set("журнал:1", { n: 1 });
    assert.deepEqual((await store.tail("журнал:")).map(row => row.key), ["журнал:1", "журнал:2"]);
    assert.deepEqual((await store.dump("журнал:")).map(row => row.key), ["журнал:1", "журнал:2"]);
    assert.equal(await store.remove("журнал:1"), true);
    assert.equal(await store.get("журнал:1"), null);
    assert.equal(await store.sweep("журнал:", -1), true, "отрицательный срок — «всё, что есть»");
    assert.equal(await store.get("журнал:2"), null);
    // База закрыта — чтение честно говорит «не прочитано», а не выдумывает пустую память.
    db.close();
    assert.deepEqual(await store.getChecked("имя:5"), { ok: false, reason: "storage_unavailable" });
  } finally {
    try { db.close(); } catch { /* уже закрыта */ }
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.72.14: файл памяти переживает перезапуск — сердце помнит человека между запусками", async () => {
  const folder = mkdtempSync(join(tmpdir(), "heart-kv-"));
  const file = join(folder, "heart.db");
  try {
    const first = await openLocalDb(file);
    await createHeartStore({ db: first }).set("кто:7", { days: 3, name: "Хозяин" });
    first.close();
    // Телефон перезапустили: новый процесс, тот же файл — память на месте.
    const second = await openLocalDb(file);
    assert.deepEqual(await createHeartStore({ db: second }).get("кто:7"), { days: 3, name: "Хозяин" });
    second.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.72.14: сердце целиком живёт на чужой базе — то же сердце, та же память, другой дом", async () => {
  // Это и есть ответ на «зачем сервер»: сервер не нужен, нужна база вне платформы. Сердце собирается с ней без
  // единой правки — ему всё равно, платформенная это таблица или файл на телефоне.
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = mkdtempSync(join(tmpdir(), "heart-home-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const sent = [];
  const h = createHeart({
    db,
    api: {
      // Транспорт ВК: сердце зовёт `sendMessage({ chat_id, text })`, а `chat_id` здесь — peer_id ВК.
      async sendMessage(params) { sent.push(params); return { message_id: sent.length }; },
      async setMessageReaction() { return true; },
    },
    fetchImpl: async () => { throw new Error("сети нет: проверяется память, а не модель"); },
    config: { PHRASES: true, MANNERS: false, CHAT_MEMORY: false, SELF_REPORTS: false, TIME_ZONE: "Europe/Moscow" },
    now: () => Date.parse("2026-11-18T11:00:00Z"),
    random: () => 0,
    wall: () => 0,
  });
  try {
    // Сказала человеку hello — и запомнила, что говорила: запись легла в файл, а не в базу платформы.
    const out = await h.onMessage({ message_id: 1, chat: { id: 1001, type: "private" }, from: { id: 1001, first_name: "Оля", is_bot: false }, text: "привет" }, {});
    assert.notEqual(out?.ignored, true);
    assert.ok(sent.length >= 1, "ответила на базу-файл");
    const rows = await db.all("SELECT key FROM kv_state");
    assert.ok(rows.length > 0, "память легла в файл");
    // Второй дом не мешает первому: сердце читает свою память снова, уже новым обращением.
    const again = await h.onMessage({ message_id: 2, chat: { id: 1001, type: "private" }, from: { id: 1001, first_name: "Оля", is_bot: false }, text: "привет" }, {});
    assert.notEqual(again?.ignored, true);
    assert.ok(sent.length >= 2);
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
