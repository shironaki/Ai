import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
const mode = file => statSync(file).mode & 0o777;

test("файл памяти и WAL доступны только владельцу, старые широкие права снимаются", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-security-"));
  try {
    const file = join(dir, "heart.db");
    let db = await openLocalDb(file);
    try {
      await db.run("INSERT INTO kv_state VALUES (:key,:value,:at)", { key: "private", value: "secret-test", at: 1 });
      assert.equal(mode(file), 0o600);
      assert.equal(mode(`${file}-wal`), 0o600);
      assert.equal(mode(`${file}-shm`), 0o600);
    } finally { db.close(); }
    chmodSync(file, 0o644);
    db = await openLocalDb(file);
    db.close();
    assert.equal(mode(file), 0o600);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("память не открывает подставленную символическую ссылку", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-security-"));
  try {
    const target = join(dir, "target.db");
    const link = join(dir, "link.db");
    const db = await openLocalDb(target); db.close();
    symlinkSync(target, link);
    await assert.rejects(openLocalDb(link), /ссылк|безопас|файл/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("подставленная ссылка WAL не меняет чужой файл", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-security-"));
  try {
    const file = join(dir, "heart.db");
    const target = join(dir, "unrelated"); writeFileSync(target, "keep");
    symlinkSync(target, `${file}-wal`);
    await assert.rejects(openLocalDb(file), /ссылк|безопас|файл/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("память отказывается от папки, в которой посторонние могут подменять файлы", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-security-"));
  try {
    chmodSync(dir, 0o777);
    await assert.rejects(openLocalDb(join(dir, "heart.db")), /папк|безопас/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("результат условной записи SQLite честно сообщает, что ни одна строка не изменена", async () => {
  const db = await openLocalDb();
  try {
    const result = await db.run("UPDATE kv_state SET value=:value WHERE key=:key", { value: "new", key: "missing" });
    assert.equal(result.rowsAffected, 0);
  } finally { db.close(); }
});
