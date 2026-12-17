#!/usr/bin/env node
/** Local VK memory only. No cloud credentials, external crypto packages or plaintext staging files.
 * Format AIBACK01: authenticated header + random 96-bit nonce + 128-bit tag + AES-256-GCM JSON.
 * Random 256-bit key is a separate private file, never a command-line secret.
 */
import * as fs from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
const MAGIC = Buffer.from("AIBACK01"), MAX = 32 * 1024 * 1024, ROWS = 100000;
const fail = () => { throw new Error("Копия не выполнена: проверьте ключ, целостность, права файлов и свободное новое имя. Данные и ключ в журнал не выводятся."); };
function parent(file) {
  const full = resolve(file), dir = dirname(full), s = fs.statSync(dir);
  if (process.getuid?.() !== s.uid || (s.mode & 0o022) || fs.realpathSync(dir) !== dir) fail();
  return full;
}
function regular(fd, limit, secret = false) {
  const s = fs.fstatSync(fd);
  if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid?.() || s.size > limit || (secret && (s.mode & 0o077))) fail();
  return s;
}
function read(file, limit, secret = true) {
  const full = parent(file);
  const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try { regular(fd, limit, secret); const data = fs.readFileSync(fd); if (data.length > limit) fail(); return data; }
  finally { fs.closeSync(fd); }
}
function reserve(file) {
  const full = parent(file);
  const fd = fs.openSync(full, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
  try { regular(fd, MAX, true); fs.fchmodSync(fd, 0o600); }
  catch (error) { fs.closeSync(fd); fs.unlinkSync(full); throw error; }
  return { full, fd };
}
function writeNew(file, data) {
  const { full, fd } = reserve(file); let ok = false;
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); ok = true; }
  finally { fs.closeSync(fd); if (!ok) fs.unlinkSync(full); }
}
const keyOf = file => { const key = read(file, 32); if (key.length !== 32) fail(); return key; };
export function createKey(file) { writeNew(file, randomBytes(32)); }
async function sqlite() {
  // Same warning handling as localkit. No code in this local script runs on the cloud platform.
  const emit = process.emitWarning;
  process.emitWarning = (warning, ...args) => { if (!/SQLite is an experimental feature/u.test(String(warning?.message ?? warning))) emit.call(process, warning, ...args); };
  try { return (await import("node:sqlite")).DatabaseSync; }
  finally { process.emitWarning = emit; }
}
function validate(value) {
  if (value?.v !== 1 || !Array.isArray(value.rows) || value.rows.length > ROWS) fail();
  const keys = new Set();
  for (const row of value.rows) {
    if (typeof row?.key !== "string" || typeof row.value !== "string" || !Number.isSafeInteger(row.updated_at) || keys.has(row.key)) fail();
    keys.add(row.key);
  }
  return value.rows;
}
function openRows(input, keyFile) {
  const key = keyOf(keyFile);
  try {
    const data = read(input, MAX + 36);
    if (data.length < 36 || !data.subarray(0, 8).equals(MAGIC)) fail();
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(8, 20));
    decipher.setAAD(MAGIC); decipher.setAuthTag(data.subarray(20, 36));
    const plain = Buffer.concat([decipher.update(data.subarray(36)), decipher.final()]);
    try { return validate(JSON.parse(plain.toString("utf8"))); }
    finally { plain.fill(0); }
  } finally { key.fill(0); }
}
export async function backupLocal({ database, output, keyFile }) {
  const key = keyOf(keyFile); let db;
  try {
    const file = parent(database);
    // Check main database and existing journals before SQLite follows any path.
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      let fd;
      try { fd = fs.openSync(file + suffix, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); regular(fd, MAX * 4, true); }
      catch (error) { if (!(suffix && error.code === "ENOENT")) throw error; }
      finally { if (fd != null) fs.closeSync(fd); }
    }
    const DatabaseSync = await sqlite(); db = new DatabaseSync(file, { readOnly: true });
    db.exec("BEGIN");
    const rows = []; let size = 0;
    for (const row of db.prepare("SELECT key,value,updated_at FROM kv_state ORDER BY key").iterate()) {
      size += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (rows.length >= ROWS || size > MAX - 128) fail(); rows.push(row);
    }
    validate({ v: 1, rows }); db.exec("COMMIT"); db.close(); db = null;
    const plain = Buffer.from(JSON.stringify({ v: 1, rows }));
    try {
      if (plain.length > MAX) fail();
      const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce); cipher.setAAD(MAGIC);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      writeNew(output, Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), encrypted]));
    } finally { plain.fill(0); }
    return rows.length;
  } finally { key.fill(0); db?.close(); }
}
export async function verifyBackup({ input, keyFile }) { return openRows(input, keyFile).length; }
export async function restoreLocal({ input, output, keyFile }) {
  // Authentication and complete schema validation happen BEFORE touching the destination.
  const rows = openRows(input, keyFile), file = parent(output);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try { fs.lstatSync(file + suffix); fail(); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const DatabaseSync = await sqlite(); const { fd } = reserve(file); fs.closeSync(fd);
  let db, ok = false;
  try {
    db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE; CREATE TABLE kv_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); CREATE INDEX idx_kv_updated ON kv_state(updated_at)");
    const insert = db.prepare("INSERT INTO kv_state VALUES(?,?,?)");
    for (const row of rows) insert.run(row.key, row.value, row.updated_at);
    db.exec("COMMIT");
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" || db.prepare("SELECT COUNT(*) AS n FROM kv_state").get().n !== rows.length) fail();
    db.close(); db = null;
    const check = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { regular(check, MAX * 4, true); fs.fsyncSync(check); } finally { fs.closeSync(check); }
    ok = true; return rows.length;
  } finally {
    db?.close();
    if (!ok) for (const suffix of ["", "-journal"]) { try { fs.unlinkSync(file + suffix); } catch { /* best effort cleanup, no overwrite */ } }
  }
}
const HELP = `Память ВК: локальная зашифрованная копия (Node22+).
  keygen --key /своя-папка/recovery.aikey
  backup --db /своя-папка/memory.db --out /копии/date.aib --key /ключи/recovery.aikey
  verify --in /копии/date.aib --key /ключи/recovery.aikey
  restore --in /копии/date.aib --out /своя-папка/NEW.db --key /ключи/recovery.aikey
Ключ хранить отдельно от архива, с отдельной защищённой копией. Потерянный ключ
не восстанавливается. Новое имя обязательно: рабочую базу не перезаписываю.
После restore проверить NEW.db; заменять рабочую базу только при остановленном ВК.
Работающая база остаётся незашифрованной. Облачную память Telegram не копирует.`;
export async function main(args) {
  if (!args.length || args[0] === "--help") { console.log(HELP); return; }
  const [op, ...rest] = args, options = {};
  const allowed = { keygen: ["key"], backup: ["db", "out", "key"], verify: ["in", "key"], restore: ["in", "out", "key"] }[op];
  if (!allowed || rest.length !== allowed.length * 2) fail();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].slice(2);
    if (!rest[i].startsWith("--") || !allowed.includes(name) || Object.hasOwn(options, name) || !rest[i + 1] || rest[i + 1].startsWith("--")) fail();
    options[name] = rest[i + 1];
  }
  const params = { database: options.db, input: options.in, output: options.out, keyFile: options.key };
  const count = op === "keygen" ? createKey(options.key) : await ({ backup: backupLocal, verify: verifyBackup, restore: restoreLocal })[op](params);
  console.log(op === "keygen" ? "Ключ создан (значение скрыто). Храните его отдельно от копий." : `Готово. Записей: ${count}. Содержимое не выводится.`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(() => { console.error("Не выполнено: проверьте ключ, целостность, права и новое имя файла. Содержимое и значения ключей скрыты."); process.exitCode = 1; });
