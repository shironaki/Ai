#!/usr/bin/env node
/** Local VK memory only. No cloud credentials, external crypto packages or plaintext staging files.
 * Envelope AIBACK01: authenticated header + nonce + tag + AES-256-GCM JSON.
 * Payload v2 includes conversation history; readers also accept old kv-only payload v1.
 * Random 256-bit key is a separate private file, never a command-line secret.
 */
import * as fs from "node:fs";
import { dirname, resolve, join, sep } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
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
  if (![1, 2].includes(value?.v) || !Array.isArray(value.rows) || value.rows.length > ROWS) fail();
  const keys = new Set();
  for (const row of value.rows) {
    if (typeof row?.key !== "string" || typeof row.value !== "string" || !Number.isSafeInteger(row.updated_at) || keys.has(row.key)) fail();
    keys.add(row.key);
  }
  const conversations = value.v === 1 ? [] : value.conversations;
  if (value.v === 1 && Object.hasOwn(value, "conversations") || !Array.isArray(conversations) || value.rows.length + conversations.length > ROWS) fail();
  const pairs = new Set();
  for (const row of conversations) {
    if (![row?.chat_id, row?.user_id].every(id => typeof id === "string" && id.length > 0 && id.length <= 200) || typeof row.messages !== "string" || !Number.isSafeInteger(row.updated_at)) fail();
    const pair = JSON.stringify([row.chat_id, row.user_id]); if (pairs.has(pair)) fail(); pairs.add(pair);
    const messages = JSON.parse(row.messages);
    if (!Array.isArray(messages) || messages.length > 32 || messages.some(item => !["user", "assistant"].includes(item?.role) || typeof item.content !== "string" || item.content.length > 16000)) fail();
  }
  return { rows: value.rows, conversations };
}
const recordCount = snapshot => snapshot.rows.length + snapshot.conversations.length;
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
    const conversations = [];
    // Old local files may have only kv_state. Do not hide query/corruption errors in an existing table.
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_memory'").get()) {
      for (const row of db.prepare("SELECT chat_id,user_id,messages,updated_at FROM ai_memory ORDER BY chat_id,user_id").iterate()) {
        size += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (rows.length + conversations.length >= ROWS || size > MAX - 128) fail(); conversations.push(row);
      }
    }
    const snapshot = { v: 2, rows, conversations };
    validate(snapshot); db.exec("COMMIT"); db.close(); db = null;
    const plain = Buffer.from(JSON.stringify(snapshot));
    try {
      if (plain.length > MAX) fail();
      const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce); cipher.setAAD(MAGIC);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      writeNew(output, Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), encrypted]));
    } finally { plain.fill(0); }
    return recordCount(snapshot);
  } finally { key.fill(0); db?.close(); }
}
export async function verifyBackup({ input, keyFile }) { return recordCount(openRows(input, keyFile)); }
/** The identical reconstruction is exercised on disk by restore and in RAM by automated checks. */
function fillRestored(db, rows) {
  db.exec("PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE; CREATE TABLE kv_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); CREATE INDEX idx_kv_updated ON kv_state(updated_at); CREATE TABLE ai_memory(chat_id TEXT NOT NULL,user_id TEXT NOT NULL,messages TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(chat_id,user_id)); CREATE INDEX idx_ai_memory_updated ON ai_memory(updated_at)");
  const insert = db.prepare("INSERT INTO kv_state VALUES(?,?,?)");
  for (const row of rows.rows) insert.run(row.key, row.value, row.updated_at);
  const conversation = db.prepare("INSERT INTO ai_memory VALUES(?,?,?,?)");
  for (const row of rows.conversations) conversation.run(row.chat_id, row.user_id, row.messages, row.updated_at);
  db.exec("COMMIT");
  if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" || db.prepare("SELECT COUNT(*) AS n FROM kv_state").get().n !== rows.rows.length || db.prepare("SELECT COUNT(*) AS n FROM ai_memory").get().n !== rows.conversations.length) fail();
}
export async function probeRestore({ input, keyFile }) {
  const rows = openRows(input, keyFile), DatabaseSync = await sqlite();
  const db = new DatabaseSync(":memory:");
  try { db.exec("PRAGMA temp_store=MEMORY"); fillRestored(db, rows); return recordCount(rows); }
  finally { db.close(); }
}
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
    fillRestored(db, rows);
    db.close(); db = null;
    const check = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { regular(check, MAX * 4, true); fs.fsyncSync(check); } finally { fs.closeSync(check); }
    ok = true; return recordCount(rows);
  } finally {
    db?.close();
    if (!ok) for (const suffix of ["", "-journal"]) { try { fs.unlinkSync(file + suffix); } catch { /* best effort cleanup, no overwrite */ } }
  }
}
const AUTO_NAME = /^vk-\d{8}T\d{9}Z-[a-f0-9]{32}\.aib$/u;
function integer(value, fallback, min, max) {
  const raw = value == null || value === "" ? String(fallback) : String(value);
  if (!/^\d+$/u.test(raw)) fail();
  const n = Number(raw); if (!Number.isSafeInteger(n) || n < min || n > max) fail(); return n;
}
function autoPaths({ database, directory, keyFile }) {
  if (![database, directory, keyFile].every(x => typeof x === "string" && x.trim())) fail();
  const paths = { database: resolve(database), directory: resolve(directory), keyFile: resolve(keyFile) };
  for (const name of ["database", "keyFile"]) if (paths[name] === paths.directory || paths[name].startsWith(paths.directory + sep)) fail();
  if (paths.database === paths.keyFile) fail();
  return paths;
}
export function backupOptions(env = process.env, database) {
  if (env.VK_BACKUP !== "1") return null;
  return {
    ...autoPaths({ database, directory: env.VK_BACKUP_DIR, keyFile: env.VK_BACKUP_KEY }),
    everyMs: integer(env.VK_BACKUP_EVERY, 21600, 3600, 604800) * 1000,
    keep: integer(env.VK_BACKUP_KEEP, 7, 1, 30),
  };
}
function autoDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || fs.realpathSync(directory) !== directory) fail();
}
function ownArchive(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > MAX + 36) fail();
  return stat;
}
/** Only after a new authenticated, reconstructable snapshot exists may older authenticated copies be removed. */
export async function rotateBackups(options, { make = backupLocal, probe = probeRestore } = {}) {
  const { database, directory, keyFile } = autoPaths(options), keep = integer(options.keep, 7, 1, 30);
  const now = options.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now < 0 || now > 253402300799999) fail();
  const stamp = new Date(now).toISOString().replace(/[-:.]/gu, "");
  autoDirectory(directory);
  // Validate the key before creating an archive; never generate or silently replace recovery keys.
  const key = keyOf(keyFile); key.fill(0);
  const file = join(directory, `vk-${stamp}-${randomBytes(16).toString("hex")}.aib`);
  let made = false, rows;
  try {
    rows = await make({ database, output: file, keyFile }); made = true;
    if (await probe({ input: file, keyFile }) !== rows) fail();
  } catch (error) {
    if (made) { try { ownArchive(file); fs.unlinkSync(file); } catch { /* no old archives touched */ } }
    throw error;
  }
  // Persist the new directory entry BEFORE pruning an older recovery point.
  const dirfd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(dirfd); } finally { fs.closeSync(dirfd); }
  const candidates = fs.readdirSync(directory).filter(name => AUTO_NAME.test(name) && join(directory, name) !== file).sort().reverse();
  if (candidates.length > 1000) fail();
  const verified = []; let skipped = 0, removed = 0;
  for (const name of candidates) {
    const input = join(directory, name);
    try { const stat = ownArchive(input); await probe({ input, keyFile }); verified.push({ input, stat }); }
    catch { skipped++; }
  }
  // The just-created snapshot is always retained, even after a backwards wall-clock jump.
  for (const { input, stat } of verified.slice(keep - 1)) {
    const current = ownArchive(input);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size || current.mtimeMs !== stat.mtimeMs) { skipped++; continue; }
    fs.unlinkSync(input); removed++;
  }
  return { file, rows, removed, skipped };
}
export async function backupLoop(options, {
  signal, run = rotateBackups, wait = (ms, abort) => pause(ms, undefined, { signal: abort }), report = text => console.log(text),
} = {}) {
  while (!signal?.aborted) {
    let delay = options.everyMs;
    try {
      report("Копии ВК: создаю зашифрованный архив и проверяю восстановление в памяти.");
      const result = await run(options);
      report(`Копии ВК: проверено восстановлением, записей ${result.rows}; удалено старых ${result.removed}; не тронуто непроверенных ${result.skipped}. Это копия на том же устройстве, не защита от его потери.`);
    } catch {
      delay = 300000;
      report("Копии ВК: не выполнено; старые архивы при отказе новой копии не удаляются. Проверьте ключ, права и свободное место. Повтор через 5 минут; значения и содержимое скрыты.");
    }
    if (!signal?.aborted) await wait(delay, signal).catch(error => { if (!signal?.aborted) throw error; });
  }
}
/** Child stays in VK's process group, and receives no API tokens or provider keys. */
export function launchBackupWorker({
  env = process.env, database, spawnChild = spawn, report = text => console.log(text),
  onExit = stop => { process.once("exit", stop); return () => process.off("exit", stop); },
}) {
  let options, child;
  try {
    options = backupOptions(env, database);
    if (!options) { report("Копии ВК: выключены; для включения нужны VK_BACKUP=1, отдельный файл ключа VK_BACKUP_KEY и папка VK_BACKUP_DIR."); return null; }
    const osEnv = Object.fromEntries(Object.entries(env).filter(([name]) => ["HOME", "PATH", "PREFIX", "TMPDIR", "TMP", "TEMP", "LD_LIBRARY_PATH", "LD_PRELOAD", "ANDROID_DATA", "ANDROID_ROOT"].includes(name)));
    const args = [fileURLToPath(import.meta.url), "watch", "--db", options.database, "--dir", options.directory, "--key", options.keyFile, "--every", String(options.everyMs / 1000), "--keep", String(options.keep)];
    child = spawnChild(process.execPath, args, { detached: false, stdio: ["ignore", "inherit", "inherit"], env: osEnv });
  } catch { report("Копии ВК: работник не запущен — проверьте VK_BACKUP_DIR/KEY/EVERY/KEEP. Бот продолжает работать; ключ не создан автоматически."); return null; }
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; try { child.kill("SIGTERM"); } catch { /* already stopped */ } } };
  const detach = onExit(stop);
  child.once("close", code => { detach(); if (!stopped && code !== 0) report("Копии ВК: работник остановился; бот продолжает работать. Проверьте настройки копий и перезапустите ВК после исправления."); });
  child.once("error", () => { report("Копии ВК: ошибка запуска работника; подробности исключения скрыты. Бот продолжает работать."); });
  return stop;
}
async function watch(options) {
  autoDirectory(options.directory);
  const { takeServiceLock } = await import("./phone-home.mjs");
  const release = await takeServiceLock(options.directory, "backup"), controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
  try { await backupLoop(options, { signal: controller.signal }); }
  finally { process.off("SIGTERM", stop); process.off("SIGINT", stop); await release(); }
}
const HELP = `Память ВК: локальная зашифрованная копия (Node22+).
  keygen --key /своя-папка/recovery.aikey
  backup --db /своя-папка/memory.db --out /копии/date.aib --key /ключи/recovery.aikey
  verify --in /копии/date.aib --key /ключи/recovery.aikey
  restore --in /копии/date.aib --out /своя-папка/NEW.db --key /ключи/recovery.aikey
Ключ хранить отдельно от архива, с отдельной защищённой копией. Потерянный ключ
не восстанавливается. Новое имя обязательно: рабочую базу не перезаписываю.
После restore проверить NEW.db; заменять рабочую базу только при остановленном ВК.
Копия включает kv_state и ai_memory. Новые архивы требуют инструмента 0.76.26+;
старые v1 читаются. Число записей — сумма строк обеих таблиц, не число сообщений.
Работающая база остаётся незашифрованной. Облачную память Telegram не копирует.
Автоматически при запуске ВК: VK_BACKUP=1, VK_BACKUP_DIR=/своя-папка/копии,
VK_BACKUP_KEY=/отдельная-папка/recovery.aikey; VK_BACKUP_EVERY=21600 (секунды),
VK_BACKUP_KEEP=7. Без явного включения ничего не создаётся. Ключ вне папки копий.
Проверка восстановления — в оперативной памяти, без открытого временного файла.
Копии на том же телефоне не защищают от его потери; выносите их и ключ отдельно.`;
export async function main(args) {
  if (!args.length || args[0] === "--help") { console.log(HELP); return; }
  const [op, ...rest] = args, options = {};
  const allowed = { keygen: ["key"], backup: ["db", "out", "key"], verify: ["in", "key"], restore: ["in", "out", "key"], watch: ["db", "dir", "key", "every", "keep"] }[op];
  if (!allowed || rest.length !== allowed.length * 2) fail();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].slice(2);
    if (!rest[i].startsWith("--") || !allowed.includes(name) || Object.hasOwn(options, name) || !rest[i + 1] || rest[i + 1].startsWith("--")) fail();
    options[name] = rest[i + 1];
  }
  if (op === "watch") {
    const configured = backupOptions({ VK_BACKUP: "1", VK_BACKUP_DIR: options.dir, VK_BACKUP_KEY: options.key, VK_BACKUP_EVERY: options.every, VK_BACKUP_KEEP: options.keep }, options.db);
    await watch(configured); return;
  }
  const params = { database: options.db, input: options.in, output: options.out, keyFile: options.key };
  const count = op === "keygen" ? createKey(options.key) : await ({ backup: backupLocal, verify: verifyBackup, restore: restoreLocal })[op](params);
  console.log(op === "keygen" ? "Ключ создан (значение скрыто). Храните его отдельно от копий." : `Готово. Записей: ${count}. Содержимое не выводится.`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(() => { console.error("Не выполнено: проверьте ключ, целостность, права и новое имя файла. Содержимое и значения ключей скрыты."); process.exitCode = 1; });
