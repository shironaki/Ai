/**
 * Память сердца вне Telegram (0.72.14, идея 217): тот же договор `db`, что у платформы, — поверх SQLite в Node.
 *
 * Владелец спросил: «а зачем сервер, если ВК сам даёт публиковать бота». Сервер не нужен ни боту, ни хостингу: ВК даёт
 * токен, Long Poll и `messages.send`. Нужна только **её память вне базы платформы** — и это одна таблица
 * ключ-значение. Такую таблицу держит SQLite, который уже есть в Node 22 (`node:sqlite`, без пакетов и без сети):
 * файл рядом с телефоном. `createHeartStore` (`store.js`) от неё не меняется — он ждёт `get`/`run`/`all`.
 *
 * Имена и типы — как в `tgcloud/schema.js`: `kv_state(key, value, updated_at)`. `value` — текст JSON: одинаково
 * хранится у платформы и здесь, поэтому резервная копия одной стороны читается другой.
 *
 * Чего здесь нет намеренно: миграций и чужих таблиц. Сердце владеет только `kv_state`; всё остальное — дело того, кто
 * его запускает.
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
  const raw = new DatabaseSync(file);
  // Та же таблица, что у платформы: иначе резервная копия и смена дома не сойдутся.
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec(`CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  raw.exec("CREATE INDEX IF NOT EXISTS idx_kv_updated ON kv_state(updated_at)");
  /** Параметры платформы приходят объектом с двоеточиями — SQLite в Node ждёт обычные имена. */
  const bind = (params = {}) => Object.fromEntries(Object.entries(params).map(([name, value]) => [String(name).replace(/^:/u, ""), value]));
  return {
    async get(sql, params) { return raw.prepare(sql).get(bind(params)) ?? null; },
    async all(sql, params) { return raw.prepare(sql).all(bind(params)); },
    async run(sql, params) { raw.prepare(sql).run(bind(params)); return { rows: 1 }; },
    close() { try { raw.close(); } catch { /* уже закрыта */ } },
    file,
  };
}
