/**
 * Память сердца вне Telegram (0.72.14, идея 217): тот же договор `db`, что у платформы, — поверх SQLite в Node.
 *
 * Владелец спросил: «а зачем сервер, если ВК сам даёт публиковать бота». Сервер не нужен ни боту, ни хостингу: ВК даёт
 * токен, Long Poll и `messages.send`. Нужна **её память вне базы платформы**:
 * факты и переписка. Их хранит SQLite в Node 22 (`node:sqlite`, без пакетов и без сети):
 * файл рядом с телефоном. `createHeartStore` (`store.js`) от неё не меняется — он ждёт `get`/`run`/`all`.
 *
 * Имена и типы — как в `tgcloud/schema.js`: `kv_state(key, value, updated_at)`. `value` — текст JSON: одинаково
 * хранится у платформы и здесь. ai_memory хранит JSON-историю по паре chat_id/user_id.
 *
 * Локальная схема включает kv_state и ai_memory, как на платформе: факты и историю
 * разговора. CREATE IF NOT EXISTS дополняет старый файл, не удаляя его записи.
 */

/**
 * Открыть (или создать) файл памяти и отдать `db` для `createHeartStore`. Договор — как у `sdk/db`: `get` — одна
 * строка по имени параметра (`:key`), `run` — запись без ответа, `all` — все строки.
 *
 * `node:sqlite` на 22-й ветке Node помечает себя опытом — предупреждение в консоль здесь гасится только у себя и
 * только на время загрузки модуля: телефон не должен пугаться слова «experimental» при каждом запуске.
 */
export async function openLocalDb(file = ":memory:") {
  if (!file) throw new Error("localkit: нужно имя файла памяти");
  // Модуль берётся динамическим импортом: так его не тянет за собой ни сердце, ни платформа (там `node:sqlite` нет).
  let DatabaseSync;
  try {
    // На 22-й ветке Node помечает node:sqlite опытом и пишет предупреждение в консоль. Телефон не должен пугаться
    // слова «experimental» при каждом запуске: предупреждение гасится только на время загрузки этого модуля.
    const quiet = (warning) => !/SQLite is an experimental feature/u.test(String(warning?.message ?? warning));
    const emit = process.emitWarning;
    process.emitWarning = (warning, ...rest) => { if (quiet(warning)) emit.call(process, warning, ...rest); };
    try {
      ({ DatabaseSync } = await import("node:sqlite"));
    } finally {
      process.emitWarning = emit;
    }
  } catch {
    throw new Error("localkit: в этом Node нет node:sqlite — нужен Node 22 или новее");
  }
  let protect = () => {};
  if (file !== ":memory:") {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const uid = process.getuid?.();
    const parent = fs.statSync(path.dirname(path.resolve(file)));
    if (uid == null || parent.uid !== uid || (parent.mode & 0o022)) throw new Error("localkit: небезопасная папка памяти — нужна своя папка без права записи для посторонних");
    const lockFile = (name, create = false) => {
      let fd;
      try {
        fd = fs.openSync(name, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | (create ? fs.constants.O_CREAT : 0), 0o600);
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== uid) throw new Error("not a private regular file");
        fs.fchmodSync(fd, 0o600);
      } catch (error) {
        if (!create && error.code === "ENOENT") return;
        throw new Error("localkit: файл памяти или журнал небезопасен — ссылки и чужие файлы запрещены");
      } finally { if (fd != null) fs.closeSync(fd); }
    };
    // До SQLite: не позволяем ему открыть подставленный WAL/SHM/journal.
    protect = () => { for (const suffix of ["-wal", "-shm", "-journal"]) lockFile(`${file}${suffix}`); };
    protect();
    lockFile(file, true);
  }
  const raw = new DatabaseSync(file);
  try {
  // Та же таблица, что у платформы: иначе резервная копия и смена дома не сойдутся.
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec(`CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  raw.exec("CREATE INDEX IF NOT EXISTS idx_kv_updated ON kv_state(updated_at)");
  // store.memory uses this table too. Without it VK silently lost conversation history.
  raw.exec(`CREATE TABLE IF NOT EXISTS ai_memory (
    chat_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    messages TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(chat_id, user_id)
  )`);
  raw.exec("CREATE INDEX IF NOT EXISTS idx_ai_memory_updated ON ai_memory(updated_at)");
  protect();
  } catch (error) { raw.close(); throw error; }
  /** Параметры платформы приходят объектом с двоеточиями — SQLite в Node ждёт обычные имена. */
  const bind = (params = {}) => Object.fromEntries(Object.entries(params).map(([name, value]) => [String(name).replace(/^:/u, ""), value]));
  return {
    async get(sql, params) { return raw.prepare(sql).get(bind(params)) ?? null; },
    async all(sql, params) { return raw.prepare(sql).all(bind(params)); },
    async run(sql, params) { const result = raw.prepare(sql).run(bind(params)); return { rowsAffected: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) }; },
    close() { try { raw.close(); } catch { /* уже закрыта */ } },
    file,
  };
}
