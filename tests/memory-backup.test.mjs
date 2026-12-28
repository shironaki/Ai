import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync, chmodSync, symlinkSync, linkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
const api = await import("../scripts/memory-backup.mjs").catch(() => ({}));
const setup = async fn => {
  const dir = mkdtempSync(join(tmpdir(), "ai-backup-"));
  try {
    const p = name => join(dir, name);
    const db = await openLocalDb(p("live.db"));
    try { await db.run("INSERT INTO kv_state VALUES (:key,:value,:at)", { key: "private", value: '{"text":"личная память"}', at: 7 }); await fn(p, db); }
    finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const prepare = p => { api.createKey(p("key")); return api.backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") }); };

test("копия: живая WAL-база восстанавливается в новый файл, без открытого текста в архиве", () => setup(async (p, live) => {
  await prepare(p);
  assert.ok(!readFileSync(p("copy.aib")).includes(Buffer.from("личная память")));
  assert.equal(statSync(p("copy.aib")).mode & 0o777, 0o600);
  assert.equal(await api.verifyBackup({ input: p("copy.aib"), keyFile: p("key") }), 1);
  await api.restoreLocal({ input: p("copy.aib"), output: p("restored.db"), keyFile: p("key") });
  const db = await openLocalDb(p("restored.db"));
  try { assert.deepEqual({ ...await db.get("SELECT * FROM kv_state WHERE key=:key", { key: "private" }) }, { key: "private", value: '{"text":"личная память"}', updated_at: 7 }); }
  finally { db.close(); }
  assert.equal((await live.get("SELECT COUNT(*) AS n FROM kv_state")).n, 1);
  assert.equal(statSync(p("restored.db")).mode & 0o777, 0o600);
}));

test("ключ: случайные 32 байта, права600 и запрет перезаписи", () => setup(async p => {
  api.createKey(p("key")); const before = readFileSync(p("key")); assert.equal(before.length, 32);
  assert.equal(statSync(p("key")).mode & 0o777, 0o600);
  assert.throws(() => api.createKey(p("key"))); assert.deepEqual(readFileSync(p("key")), before);
}));

test("архив: неверный ключ не создаёт восстановленную базу", () => setup(async p => {
  await prepare(p); api.createKey(p("wrong"));
  await assert.rejects(api.restoreLocal({ input: p("copy.aib"), output: p("restored.db"), keyFile: p("wrong") }));
  assert.equal(existsSync(p("restored.db")), false);
}));

test("архив: изменение заголовка, nonce, тега или шифротекста обнаруживается", () => setup(async p => {
  await prepare(p); const original = readFileSync(p("copy.aib"));
  for (const offset of [0, 8, 12, 25, original.length - 1]) {
    const bytes = Buffer.from(original); bytes[offset] ^= 1; writeFileSync(p("bad"), bytes, { mode: 0o600 });
    await assert.rejects(api.verifyBackup({ input: p("bad"), keyFile: p("key") }));
  }
}));

test("восстановление не перезаписывает существующую рабочую базу", () => setup(async p => {
  await prepare(p); const before = readFileSync(p("live.db"));
  await assert.rejects(api.restoreLocal({ input: p("copy.aib"), output: p("live.db"), keyFile: p("key") }));
  assert.deepEqual(readFileSync(p("live.db")), before);
}));

test("копия не перезаписывает старый архив", () => setup(async p => {
  await prepare(p); const before = readFileSync(p("copy.aib"));
  await assert.rejects(api.backupLocal({ database: p("live.db"), output: p("copy.aib"), keyFile: p("key") }));
  assert.deepEqual(readFileSync(p("copy.aib")), before);
}));

test("небезопасная папка назначения отвергается", () => setup(async p => {
  api.createKey(p("key")); mkdirSync(p("shared")); chmodSync(p("shared"), 0o777);
  await assert.rejects(api.backupLocal({ database: p("live.db"), output: p("shared/copy.aib"), keyFile: p("key") }));
  assert.equal(existsSync(p("shared/copy.aib")), false);
}));

test("ссылки на ключ, архив, базу и место восстановления не принимаются", () => setup(async p => {
  await prepare(p);
  for (const [target, alias] of [["key", "key-link"], ["copy.aib", "archive-link"], ["live.db", "db-link"]]) symlinkSync(p(target), p(alias));
  await assert.rejects(api.verifyBackup({ input: p("copy.aib"), keyFile: p("key-link") }));
  await assert.rejects(api.verifyBackup({ input: p("archive-link"), keyFile: p("key") }));
  await assert.rejects(api.backupLocal({ database: p("db-link"), output: p("new.aib"), keyFile: p("key") }));
  symlinkSync(p("untouched"), p("restore-link"));
  await assert.rejects(api.restoreLocal({ input: p("copy.aib"), output: p("restore-link"), keyFile: p("key") }));
  assert.equal(existsSync(p("untouched")), false);
}));

test("ключ с широкими правами не используется", () => setup(async p => {
  await prepare(p); chmodSync(p("key"), 0o644);
  await assert.rejects(api.verifyBackup({ input: p("copy.aib"), keyFile: p("key") }));
}));

test("ключ неверной длины не используется", () => setup(async p => {
  await prepare(p); writeFileSync(p("short"), "bad", { mode: 0o600 });
  await assert.rejects(api.verifyBackup({ input: p("copy.aib"), keyFile: p("short") }));
}));

test("ключ с жёсткой ссылкой не используется", t => setup(async p => {
  await prepare(p);
  try { linkSync(p("key"), p("hard")); }
  catch (error) {
    // Android/SELinux может запретить саму фикстуру даже в своей закрытой папке.
    // Пропускается только этот сценарий, не проверки прав/длины или работа копий.
    if (!["EACCES", "EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(error.code)) throw error;
    t.skip(`ОС запрещает создание жёстких ссылок (${error.code}); проверка nlink остаётся в рабочем коде`);
    return;
  }
  assert.equal(statSync(p("key")).nlink, 2);
  await assert.rejects(api.verifyBackup({ input: p("copy.aib"), keyFile: p("key") }));
}));

test("несуществующая исходная база не создаётся при копировании", () => setup(async p => {
  api.createKey(p("key"));
  await assert.rejects(api.backupLocal({ database: p("missing.db"), output: p("copy.aib"), keyFile: p("key") }));
  assert.equal(existsSync(p("missing.db")), false); assert.equal(existsSync(p("copy.aib")), false);
}));

test("остаточные WAL/SHM/journal у назначения блокируют восстановление", () => setup(async p => {
  await prepare(p);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    writeFileSync(p(`new.db${suffix}`), "keep", { mode: 0o600 });
    await assert.rejects(api.restoreLocal({ input: p("copy.aib"), output: p("new.db"), keyFile: p("key") }));
    assert.equal(existsSync(p("new.db")), false); rmSync(p(`new.db${suffix}`));
  }
}));

test("новые копии тех же данных используют разные nonce", () => setup(async p => {
  await prepare(p); await api.backupLocal({ database: p("live.db"), output: p("other.aib"), keyFile: p("key") });
  assert.notDeepEqual(readFileSync(p("copy.aib")), readFileSync(p("other.aib")));
}));

test("проверка схемы после аутентификации: чужая версия, повторы и неверные поля не создают БД", () => setup(async p => {
  const { createCipheriv, randomBytes } = await import("node:crypto"); api.createKey(p("key"));
  const header = Buffer.from("AIBACK01");
  for (const body of [{ v: 2, rows: [] }, { v: 1, rows: [{ key: "x", value: "a", updated_at: 1 }, { key: "x", value: "b", updated_at: 2 }] }, { v: 1, rows: [{ key: "x", value: {}, updated_at: 1 }] }]) {
    const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", readFileSync(p("key")), nonce); cipher.setAAD(header);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(body)), cipher.final()]);
    writeFileSync(p("crafted.aib"), Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]), { mode: 0o600 });
    await assert.rejects(api.restoreLocal({ input: p("crafted.aib"), output: p("new.db"), keyFile: p("key") }));
    assert.equal(existsSync(p("new.db")), false);
  }
}));

test("CLI: ошибки не раскрывают содержимое, ключ или путь к личным данным", () => setup(async p => {
  const { spawnSync } = await import("node:child_process");
  const result = spawnSync(process.execPath, ["scripts/memory-backup.mjs", "verify", "--in", p("sensitive-name"), "--key", p("private-key")], { encoding: "utf8" });
  assert.equal(result.status, 1); assert.doesNotMatch(result.stderr + result.stdout, /sensitive-name|private-key|ENOENT|Error:/u);
  await assert.rejects(api.main(["constructor"]));
}));

test("пустая корректная база восстанавливается; чужие таблицы не включаются", () => setup(async (p, live) => {
  await live.run("DELETE FROM kv_state"); await live.run("CREATE TABLE unrelated(secret TEXT)"); await live.run("INSERT INTO unrelated VALUES('not exported')");
  await prepare(p); assert.equal(await api.verifyBackup({ input: p("copy.aib"), keyFile: p("key") }), 0);
  await api.restoreLocal({ input: p("copy.aib"), output: p("new.db"), keyFile: p("key") });
  const db = await openLocalDb(p("new.db")); try { assert.equal((await db.get("SELECT COUNT(*) AS n FROM kv_state")).n, 0); assert.equal(await db.get("SELECT name FROM sqlite_master WHERE name='unrelated'"), null); } finally { db.close(); }
}));

test("слишком большой архив отвергается до расшифрования", () => setup(async p => {
  const { truncateSync } = await import("node:fs"); api.createKey(p("key"));
  writeFileSync(p("big.aib"), "", { mode: 0o600 }); truncateSync(p("big.aib"), 32 * 1024 * 1024 + 37);
  await assert.rejects(api.verifyBackup({ input: p("big.aib"), keyFile: p("key") }));
  const { createCipheriv, randomBytes } = await import("node:crypto");
  const header = Buffer.from("AIBACK01"), nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", readFileSync(p("key")), nonce); cipher.setAAD(header);
  const body = JSON.stringify({ v: 1, rows: Array.from({ length: 100001 }, (_, i) => ({ key: String(i), value: "x", updated_at: 1 })) });
  const encrypted = Buffer.concat([cipher.update(body), cipher.final()]);
  writeFileSync(p("rows.aib"), Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]), { mode: 0o600 });
  await assert.rejects(api.restoreLocal({ input: p("rows.aib"), output: p("new.db"), keyFile: p("key") }));
  assert.equal(existsSync(p("new.db")), false);
}));

test("Android: запрет создания hardlink не отменяет проверки прав и длины ключа", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  for (const code of ["EACCES", "EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EIO"]) {
    const preload = `import fs from 'node:fs';import{syncBuiltinESMExports}from'node:module';fs.linkSync=()=>{throw Object.assign(new Error('simulated OS hardlink restriction'),{code:${JSON.stringify(code)}})};syncBuiltinESMExports();`;
    const result = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, "--test", "--test-reporter=tap", "--test-name-pattern=^ключ (с широкими правами|с жёсткой ссылкой|неверной длины)", fileURLToPath(import.meta.url)], { encoding: "utf8", timeout: 30000, env });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, code === "EIO" ? 1 : 0, `${code}: ${output}`);
    assert.match(output, /# pass 2\b/u, code);
    assert.match(output, code === "EIO" ? /# fail 1\b/u : /# skipped 1\b/u, code);
  }
});
