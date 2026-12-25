/**
 * Настройки телефона для скриптов вне Telegram (0.72.17): строки «ИМЯ=значение» из `~/.heart.env`.
 *
 * Зачем. Владелец вписал `VK_TOKEN`, `VK_GROUP` и `VK_OWNER` в `~/.heart.env` — как написано в `docs/PHONE.md` — а
 * `scripts/vk-bot.mjs` их не увидел: он читал только окружение, а файл разбирал один `phone.sh`. Отсюда и было
 * «ВК: нужны VK_TOKEN…», хотя всё указано. Теперь скрипты читают файл сами, теми же правилами, что `phone.sh`:
 * строки `ИМЯ=значение`, `#` — комментарий, пустые строки — мимо; значение в кавычках — без кавычек; уже заданное
 * окружение сильнее файла (так можно проверить другой ключ, не правя файл).
 *
 * Ключи тут не печатаются: наружу отдаются только имена и «есть / нет», и только по явной просьбе (`report`).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

/** Файлы настроек телефона: первый — нынешний, второй — прежний будильник (в нём те же имена). */
export const SETTINGS_FILES = Object.freeze([".heart.env", ".heart-alarm.env"]);

/** Разобрать текст файла в пары имя → значение. Строки, которые не «ИМЯ=значение», попадают в `unread` (номерами). */
export function parseSettings(text = "") {
  const values = {}, unread = [];
  String(text ?? "").split(/\r?\n/u).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    if (!line.includes("=")) { unread.push(index + 1); return; }
    const at = line.indexOf("=");
    let key = line.slice(0, at).trim().replace(/^export\s+/u, "").replace(/\s+/gu, "");
    if (!/^[A-Z][A-Z0-9_]*$/u.test(key)) { unread.push(index + 1); return; }
    let value = line.slice(at + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[key] = value;
  });
  return { values, unread };
}

/**
 * Прочитать настройки с телефона и положить их в окружение процесса (не перебивая уже заданное).
 * Возвращает: `{ file, found, unread, loaded, keys }` — какой файл нашли, сколько строк прочитано, какие имена есть.
 */
export function loadSettings({ env = process.env, home = homedir(), files = env.HEART_ENV ? [resolve(home, env.HEART_ENV), ".heart-alarm.env"] : SETTINGS_FILES } = {}) {
  let file = "", found = false, unread = [], loaded = [];
  for (const name of files) {
    const path = resolve(home, name);
    let text = null;
    try { text = readFileSync(path, "utf8"); } catch { continue; }
    const parsed = parseSettings(text);
    found = true;
    if (!file) file = path;
    unread = [...unread, ...parsed.unread.map(line => `${name}:${line}`)];
    for (const [key, value] of Object.entries(parsed.values)) {
      // Окружение сильнее файла: `VK_TOKEN=… node …` проверяет другой ключ, не трогая файл.
      if (env[key] === undefined || env[key] === "") { env[key] = value; loaded.push(key); }
    }
  }
  const keys = files.flatMap(name => {
    let text = null;
    try { text = readFileSync(resolve(home, name), "utf8"); } catch { return []; }
    return Object.keys(parseSettings(text).values);
  });
  return { file, found, unread, loaded, keys: [...new Set(keys)] };
}

/** Только имена и количества: наличие настройки не доказывает доступ к провайдеру. */
export function settingsSummary({ settings, env = process.env, spare = { keys: {}, bad: [] } } = {}) {
  const relevant = name => /^(?:VK_|AI_|KEY_)/u.test(name);
  const fromFile = settings.loaded.filter(relevant);
  const inherited = Object.keys(env).filter(name => relevant(name) && String(env[name] ?? "").trim() && !settings.loaded.includes(name)).sort();
  return `настройки — ${settings.found ? settings.file : "только окружение"}; из файла: ${fromFile.join(", ") || "нет"}; окружение: ${inherited.join(", ") || "нет"}${env.HEART_SETTINGS_RELOADED === "1" ? "; phone.sh перечитал файлы перед запуском" : ""}; запасных ключей принято: ${Object.keys(spare.keys).length}; не приняты: ${spare.bad.join(", ") || "нет"}. Это наличие настроек, не проверка доступа; скажите «проверь мозги»`;
}

/**
 * Какие имена человек вписывал сам: `~/.heart.env` (и прежний `.heart-alarm.env`). Читаются только имена, значения не
 * нужны — по имени видно, выключал ли он то, что теперь делает бот (0.73.0: «что за VK_TICK=0?»).
 */
export function filesHaveKeys({ env = process.env, home = homedir(), files = env.HEART_ENV ? [resolve(home, env.HEART_ENV), ".heart-alarm.env"] : SETTINGS_FILES } = {}) {
  const have = new Set();
  for (const name of files) {
    let text = null;
    try { text = readFileSync(resolve(home, name), "utf8"); } catch { continue; }
    for (const key of Object.keys(parseSettings(text).values)) have.add(key);
  }
  return have;
}

/**
 * Что бот ВК делает сам и что из этого выключено — словами, при запуске. `VK_TICK=0` и `VK_SYNC=0` человек ставит
 * осознанно, и бот об этом говорит, а не молчит: иначе через месяц «0» в файле выглядит загадкой (0.73.0).
 */
export function vkNotes({ env = process.env, have = new Set() } = {}) {
  const num = (name, fallback) => {
    const raw = String(env[name] ?? "").trim();
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
  };
  const off = (name) => String(env[name] ?? "").trim() === "0";
  const from = (name) => (have.has(name) ? ` — ${name}=0, и это в файле телефона` : "");
  // Явная единица — тоже ответ, а не то же молчание (0.74.0): образец файла ключей теперь пишет `VK_TICK=1` и
  // `VK_SYNC=1` открыто, и человек, увидев единицу, хочет знать, что это значит.
  const on = (name) => (String(env[name] ?? "").trim() === "1" && have.has(name) ? ` — ${name}=1, и это в файле телефона` : "");
  const tickEvery = num("VK_TICK_EVERY", 60), syncEvery = num("VK_SYNC_EVERY", 60);
  const notes = [];
  if (off("VK_TICK")) notes.push(`часы не бьют${from("VK_TICK")}: напоминания, отложенные ответы и утренняя сводка сами не придут — только после вашего сообщения`);
  else if (tickEvery <= 0) notes.push(`часы не бьют${from("VK_TICK_EVERY") || " — VK_TICK_EVERY=0"}: напоминания сами не придут`);
  else notes.push(`часы бьют раз в ${tickEvery} с${on("VK_TICK")}: напоминания, отложенные ответы и утренняя сводка приходят в ВК сами`);
  if (off("VK_SYNC")) notes.push(`новую сборку не беру сам${from("VK_SYNC")}: после публикации нужен перезапуск`);
  else if (syncEvery <= 0) notes.push(`новую сборку не беру сам${from("VK_SYNC_EVERY") || " — VK_SYNC_EVERY=0"}: после публикации нужен перезапуск`);
  else notes.push(`новую сборку беру сам${on("VK_SYNC")}: раз в ${syncEvery} с сверяю коммит и сборку и перезапускаюсь на новых файлах`);
  return notes;
}

/** Какие из имён заданы — без значений: для «есть / нет» в отказе и в `--check`. */
export function present(names, { env = process.env } = {}) {
  return names.filter(name => String(env[name] ?? "").trim() !== "");
}

/** Имена, значение которых похоже на чужое: `VK_GROUP` — число, `VK_TOKEN` — длинная строка без пробелов. */
export const SHAPES = Object.freeze({
  VK_GROUP: { test: (value) => /^\d{1,20}$/u.test(value), why: "номер сообщества — только цифры (например 123456789)" },
  VK_TOKEN: { test: (value) => value.length >= 20 && !/\s/u.test(value), why: "токен — длинная строка без пробелов" },
  VK_OWNER: { test: (value) => /^\d{1,20}$/u.test(value), why: "номер страницы ВК — только цифры" },
  // 0.75.1: короткое имя сообщества — из адреса vk.ru/<имя>. 0.75.3: принимается и адрес целиком — его хвост
  // достаёт `vkScreen` в сердце; здесь проверка мягче на одну форму: сначала снимаем `https://vk.ru/`, потом собаку.
  VK_SCREEN: { test: (value) => /^[A-Za-z0-9._]{3,64}$/u.test(value.trim().replace(/^https?:\/\//u, "").replace(/^(?:www\.|m\.)?vk\.(?:ru|com)\/?/iu, "").replace(/\/+$/u, "").replace(/^@/u, "")), why: "короткое имя — латиница, цифры, точка или подчёркивание (например angelfredoom); можно вписать и адрес vk.ru/…" },
  AI_PROVIDER_KEY: { test: (value) => value.length >= 10 && !/\s/u.test(value), why: "ключ — длинная строка без пробелов" },
});

/**
 * Что не так с настройкой ВК — словами, по одной причине за раз, чтобы не гадать. Пусто — всё на месте.
 * Возвращает `{ missing, malformed }`: имена, которых нет, и имена, значение которых не похоже на настоящее.
 *
 * `VK_SCREEN` (0.75.1) бота не останавливает: без него ВК работает, просто на вопрос «где ты ещё есть» она не даст
 * ссылку. Поэтому он проверяется по виду, но в `missing` не попадает — иначе проверка писала бы «ВК не настроен»
 * тому, у кого всё настроено.
 */
export function vkTrouble({ env = process.env } = {}) {
  const needed = ["VK_TOKEN", "VK_GROUP"];
  const have = present(needed, { env });
  const missing = needed.filter(name => !have.includes(name));
  const shaped = [...needed, ...present(["VK_SCREEN"], { env })];
  const malformed = shaped.filter(name => {
    const value = String(env[name] ?? "").trim();
    return value && SHAPES[name] && !SHAPES[name].test(value);
  }).map(name => ({ name, why: SHAPES[name].why, shape: String(env[name] ?? "").trim() }));
  return { missing, malformed };
}

/**
 * Что напечатать, если настройки не дошли. Вместо прежнего «нужны VK_TOKEN…» — по делу: где искали, что нашли,
 * что именно не так и куда смотреть. Значения ключей не печатаются никогда.
 */
export function vkTroubleText({ loaded = { found: false, file: "", unread: [] }, env = process.env } = {}) {
  const { missing, malformed } = vkTrouble({ env });
  const where = loaded.found ? `Файл ключей: ${loaded.file}` : "Файл ключей ~/.heart.env не найден.";
  const unread = loaded.unread?.length ? `\nНе прочитаны строки (нужно «ИМЯ=значение» в одной строке): ${loaded.unread.join(", ")}.` : "";
  if (!missing.length && !malformed.length) return "";
  const lines = [`ВК: настройки не дошли до бота.`, where + unread];
  for (const name of missing) lines.push(`Нет ${name}.`);
  // Само значение не печатается: и ключ, и часть ключа — секрет. Видно только, сколько знаков и что не так.
  for (const item of malformed) lines.push(`${item.name} есть, но на него не похоже (${item.why}; сейчас ${item.shape.length} знаков).`);
  lines.push("");
  lines.push("Впишите в ~/.heart.env две строки (и третью, чтобы она знала вас):");
  lines.push("  VK_TOKEN=ключ сообщества (права «Управление сообществом» и «Сообщения сообщества»)");
  lines.push("  VK_GROUP=номер сообщества, цифрами");
  lines.push("  VK_OWNER=номер вашей страницы ВК, цифрами");
  lines.push("Затем — bash scripts/phone.sh vk (проверит и запустит) или node scripts/vk-bot.mjs --check.");
  lines.push("Как взять ключ и номер — docs/VK.md, пять шагов.");
  return lines.join("\n");
}

/**
 * Файл ключей против слепка для облака: имя, но не значение.
 *
 * `lib/secrets.js` в облако уходит пустым (ключи вписывает публикация), и настройки с телефона туда же: имя
 * `VK_TOKEN=` в слепке — не секрет, а значение в облачный код попадать не должно. Заодно слепок перестаёт
 * отличаться от себя самого между проходами: «вписано или пусто» — как у остальных ключей.
 */
export function compactSettings(text = "") {
  const { values, unread } = parseSettings(text);
  const lines = [
    "/**",
    " * Настройки телефона на время публикации: в git этого файла нет — сюда его пишет `phone.sh`.",
    " * Ключи из `~/.heart.env` в облако не уходят: имена остаются, значения стираются (0.72.17).",
    " */",
  ];
  for (const name of Object.keys(values)) lines.push(`export const ${name} = "";`);
  if (unread.length) lines.push(`/** Строки, которые не прочитались: ${unread.join(", ")}. */`);
  return `${lines.join("\n")}\n`;
}

/**
 * Запасные ключи с телефона: `KEY_GIGACHAT=…`, `KEY_CLOUDFLARE=…` и `AI_EXTRA_KEYS={"gigachat":"…"}` — как у
 * `scripts/inject-secrets.mjs`. Публикация вписывает их в `lib/secrets.js` только на время отправки и тут же стирает,
 * поэтому бот с телефона до этой правки жил без них: «Рисование: ключа нет (строка KEY_CLOUDFLARE)», хотя строка была
 * в `~/.heart.env`. Значения наружу не отдаются — только имена, которые не прошли проверку.
 */
export function extraKeysFromEnv(env = process.env) {
  const keys = {}, bad = [];
  const keyLike = (value) => /^[\x21-\x7e]{6,}$/u.test(String(value ?? ""));
  let parsed = {};
  try { parsed = JSON.parse(String(env.AI_EXTRA_KEYS ?? "{}")); } catch { parsed = {}; }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value !== "string" || !value.trim()) continue;
      if (keyLike(value.trim())) keys[name] = value.trim(); else bad.push(name);
    }
  }
  for (const [name, value] of Object.entries(env)) {
    const id = name.match(/^KEY_([A-Za-z0-9_]+)$/u)?.[1];
    if (!id || typeof value !== "string" || !value.trim()) continue;
    if (keyLike(value.trim())) keys[id.toLowerCase()] = value.trim(); else bad.push(id.toLowerCase());
  }
  // Cloudflare — «ID аккаунта:токен»; ключ другого вида рисунок и запасной мозг только сломает.
  if (keys.cloudflare && !/^[0-9a-f]{32}:[\x21-\x7e]{20,}$/iu.test(keys.cloudflare)) { delete keys.cloudflare; bad.push("cloudflare"); }
  return { keys, bad: [...new Set(bad)] };
}
