#!/usr/bin/env node
/**
 * Бот Аи во ВКонтакте — целиком, с телефона, без сервера (0.72.14, идея 217).
 *
 * Владелец спросил: «а зачем вообще сервер, если ВК сам даёт помещать и публиковать бота». Никакого сервера и не
 * нужно: ВК даёт токен сообщества, очередь событий (Bots Long Poll) и `messages.send`; наш код живёт на телефоне —
 * там же, где дверь и публикация. Память сердца — файл SQLite рядом (`tgcloud/lib/localkit.js`), а не база платформы
 * Telegram: база платформы доступна только изнутри её облака.
 *
 *   VK_TOKEN=… VK_GROUP=… AI_PROVIDER_KEY=… node scripts/vk-bot.mjs        — слушать и отвечать
 *   VK_TOKEN=… VK_GROUP=… node scripts/vk-bot.mjs --check                   — проверить токен и Long Poll
 *   VK_TOKEN=… VK_GROUP=… node scripts/vk-bot.mjs --once                    — прочитать очередь один раз
 *
 * Ещё настройки (не обязательны): HEART_DB (файл памяти, по умолчанию `~/.heart-vk.db`), VK_OWNER (id человека в ВК,
 * который для неё хозяин). Ключ модели берётся из окружения телефона — там же, где он у сердца в Telegram.
 *
 * Что где: транспорт — `tgcloud/lib/vk.js` (проверен без сети), память — `tgcloud/lib/localkit.js`, сердце — то же
 * `tgcloud/lib/heart.js`, что у Telegram, без единой правки. Отсюда только сеть ВК и цикл опроса.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createVk } from "../tgcloud/lib/vk.js";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
import { loadSettings, vkTroubleText, filesHaveKeys, vkNotes, settingsSummary } from "../tgcloud/lib/settings.js";

// Настройки — из `~/.heart.env`, как у всего телефона (0.72.17, сообщение владельца: «я же указал и группу, и токен и
// владельца» — указал, а скрипт смотрел только в окружение). Окружение сильнее файла.
const settings = loadSettings();
const { CONFIG } = await import("../tgcloud/lib/config.js");
const { extraKeysFromEnv } = await import("../tgcloud/lib/settings.js");
const spare = extraKeysFromEnv();
/**
 * Настройки — полные, те же, что у сердца в Telegram (0.72.18). До этой правки бот передавал урезанный набор из
 * пяти строк, и сердце честно писало в самопроверке «Мозги: нет — ключ провайдера не задан», хотя ключ был: имени
 * модели (`AI_MODEL`) в настройках не было вовсе, а вместе с ним пропадали запасные провайдеры, часовой пояс и
 * сводка. Владелец читал это как «в ВК я глупее», и был прав.
 *
 * Что меняется для ВК: хозяин — `VK_OWNER` (номера из Telegram в ВК не значат ничего), и всё, что умеет только
 * Telegram (мини-приложение, будильник платформы, мост к сестре), сердце в отчёте называет честно — по `PLATFORM`.
 */
const PHONE_CONFIG = {
  ...CONFIG,
  OWNER_TG_ID: Number(process.env.VK_OWNER ?? 0) || 0,
  PLATFORM: "vk",
  NAME: CONFIG.NAME ?? "Аи",
  // Запасные ключи и рисунок — из `~/.heart.env` (`KEY_GIGACHAT`, `KEY_CLOUDFLARE`, `AI_EXTRA_KEYS`): бот публикацию
  // не делает, а `lib/secrets.js` в git пуст, так что эти строки — единственный источник.
  AI_EXTRA_KEYS: spare.keys,
  // Переход между площадками (0.75.0): паспорт шифруется ключом, общим для обоих входов. Он не «ключ мозга» и не
  // секрет двери — своя строка HANDOFF_KEY в файле телефона, та же, что у сердца в Telegram.
  HANDOFF_KEY: String(process.env.HANDOFF_KEY ?? "").trim(),
  // Где она есть (0.75.1): короткое имя сообщества, чтобы дать ссылку «напиши мне в ВК» на вопрос «где ты ещё
  // обитаешь». Из ВК ссылку на Telegram сердце собирает само (`whoAmI`), а короткое имя ВК знает только телефон.
  VK_SCREEN: String(process.env.VK_SCREEN ?? "").trim().replace(/^@/u, ""),
  SEARCH_KEYS: { tavily: spare.keys.tavily, exa: spare.keys.exa, you: spare.keys.you },
  DRAW_KEY: spare.keys.cloudflare,
};

const API = "https://api.vk.com/method";
const VERSION = "5.199";
const token = String(process.env.VK_TOKEN ?? "").trim();
const groupId = Number(process.env.VK_GROUP ?? 0);
const mode = process.argv.includes("--check") ? "check" : process.argv.includes("--once") ? "once" : "loop";

if (!token || !Number.isSafeInteger(groupId) || groupId <= 0) {
  console.error(vkTroubleText({ loaded: settings }));
  process.exit(2);
}

if (mode !== "check") console.log(`ВК: ${settingsSummary({ settings, spare })}`);

/** Один вызов метода ВК. Живёт здесь: в `lib/vk.js` сети нет, и тесты её не ждут. */
async function method(name, params = {}, { post = false } = {}) {
  const query = new URLSearchParams({ ...params, access_token: token, v: VERSION });
  const url = `${API}/${name}`;
  const response = post
    ? await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: query })
    : await fetch(`${url}?${query}`);
  const body = await response.json().catch(() => ({}));
  if (body?.error) throw Object.assign(new Error(`ВК ${name}: ${body.error.error_msg}`), { vk: body.error });
  return body?.response;
}

const vk = createVk({ token, groupId, api: { send: (params) => method("messages.send", params, { post: true }) } });

if (mode === "check") {
  // Ключ модели сердце ждёт в контексте хода (`ctx.env`); здесь видно, будет ли он там, — значение не печатается.
  const model = String(process.env.AI_PROVIDER_KEY ?? "").trim();
  console.log(`ВК: ключ модели — ${model ? "есть" : "не задан: разговор будет отвечать отказом «ключ не вписан», попробуйте bash scripts/phone.sh check"}`);
  // Запасные ключи с телефона (0.72.18): до этой правки бот их не читал, и отчёт честно писал «краски: ключа нет».
  const spareNames = Object.keys(spare.keys);
  console.log(`ВК: запасные ключи — ${spareNames.length ? spareNames.join(", ") : "нет (KEY_GIGACHAT, KEY_CLOUDFLARE, AI_EXTRA_KEYS — необязательны)"}${spare.bad.length ? `; не похожи на ключ: ${spare.bad.join(", ")}` : ""}`);
  console.log(`ВК: мозги (настройки) — ${PHONE_CONFIG.AI_MODEL ?? "модель не задана"}${Array.isArray(PHONE_CONFIG.AI_MODELS) && PHONE_CONFIG.AI_MODELS.length ? ` · запасные: ${PHONE_CONFIG.AI_MODELS.join(", ")}` : ""}`);
  console.log(`ВК: ${settingsSummary({ settings, spare })}`);
  console.log(`ВК: сообщество ${groupId}${Number(process.env.VK_OWNER ?? 0) > 0 ? `, хозяин — ${process.env.VK_OWNER}` : " (VK_OWNER не задан: хозяина в ВК не будет)"}`);
  // 0.75.1: короткое имя — не обязанность, но без него на вопрос «где ты ещё есть» она не даст ссылку. Говорим это
  // здесь, а не в общем отказе: ВК и без строки работает.
  console.log(`ВК: короткое имя для ссылки — ${PHONE_CONFIG.VK_SCREEN ? PHONE_CONFIG.VK_SCREEN : "не задано (строка VK_SCREEN: на «где ты ещё есть» ссылки на ВК не будет)"}`);
  try {
    const info = await method("groups.getById", { group_id: groupId });
    console.log(`ВК: сообщество — ${info?.groups?.[0]?.name ?? `#${groupId}`}`);
  } catch (error) { console.error(`ВК: токен или сообщество не приняты — ${error.message}`); process.exit(1); }
  try {
    const server = await method("groups.getLongPollServer", { group_id: groupId });
    console.log(`ВК: Long Poll ${server?.server ? "включён" : "не настроен"}`);
  } catch (error) { console.error(`ВК: Long Poll не отдаётся — включите его и право «Управление сообществом» — ${error.message}`); process.exit(1); }
  // 0.73.0: заодно сказать, что бот делает сам и что выключали — `VK_TICK` и `VK_SYNC` из файла телефона.
  for (const note of vkNotes({ env: process.env, have: filesHaveKeys() })) console.log(`ВК: ${note}`);
  console.log("ВК: проверка пройдена — можно запускать без --check.");
  process.exit(0);
}

// ── сердце и его память ──────────────────────────────────────────────────────
const { homedir } = await import("node:os");
const { join } = await import("node:path");
const file = String(process.env.HEART_DB ?? "").trim() || join(homedir(), ".heart-vk.db");
const db = await openLocalDb(file);
const { createHeart } = await import("../tgcloud/lib/heart.js");
const heart = createHeart({
  db,
  // `chat_id` сердца — это `peer_id` ВК: транспорт и сердце сходятся без перевода.
  api: {
    sendMessage: async (params) => { await vk.answer({ peerId: params.chat_id, text: params.text }); return { message_id: 0 }; },
    // «Печатает…» (0.72.18): ВК умеет `messages.setActivity` — точка в заголовке беседы, пока она думает.
    setActivity: async (params) => { await method("messages.setActivity", { peer_id: params.chat_id, type: "typing", group_id: groupId }, { post: true }); return true; },
  },
  fetchImpl: typeof fetch === "function" ? fetch : null,
  config: PHONE_CONFIG,
});
console.log(`ВК: бот слушает сообщество ${groupId}; память — ${file}. Ctrl+C — остановить.`);
// Optional encrypted backups are isolated from Long Poll and get no API/model credentials.
// The worker shares this process group; normal build-exit also sends it TERM.
if (mode === "loop") {
  const { launchBackupWorker } = await import("./memory-backup.mjs");
  launchBackupWorker({ database: file });
}


// ── очередь Long Poll ────────────────────────────────────────────────────────
let longPoll = null;
async function connect() {
  const server = await method("groups.getLongPollServer", { group_id: groupId });
  if (!server?.server) throw new Error("Long Poll не включён в настройках сообщества");
  longPoll = { url: server.server, key: server.key, ts: server.ts };
}
async function once() {
  if (!longPoll) await connect();
  // Срок ожидания — не дольше, чем до следующего удара: иначе часы ждали бы 25 с, пока очередь молчит.
  const wait = ticking ? Math.min(25, Math.max(1, Math.round(TICK_EVERY))) : 25;
  const query = new URLSearchParams({ act: "a_check", key: longPoll.key, ts: String(longPoll.ts), wait: String(wait) });
  const response = await fetch(`${longPoll.url}?${query}`).then(body => body.json()).catch(() => null);
  if (!response) return [];
  // Failed 1 — обновить ts; 2 — ключ; 3 — всё соединение. Иначе очередь встанет молча.
  if (response.failed === 1) { longPoll.ts = response.ts; return []; }
  if (response.failed === 2) { longPoll.key = (await method("groups.getLongPollServer", { group_id: groupId })).key; return []; }
  if (response.failed === 3) { await connect(); return []; }
  longPoll.ts = response.ts;
  return Array.isArray(response.updates) ? response.updates : [];
}
async function take(updates) {
  for (const event of updates) {
    const heard = vk.heard(event);
    if (heard.kind === "message") {
      // Ключ модели — в контексте хода: сердце ищет его в `ctx.env` (`AI_PROVIDER_KEY`), а не в окружении.
      try { await heart.onMessage(heard.message, { env: { AI_PROVIDER_KEY: String(process.env.AI_PROVIDER_KEY ?? "").trim() } }); } catch (error) { console.error(`ВК: ход не доигран — ${error.message}`); }
    } else if (heard.kind === "allow") {
      // ВК не присылает «открыл диалог»: единственный первый ход — разрешение сообщений. Здороваемся, пока не поздно.
      try { await vk.answer({ peerId: heard.userId, text: "Привет. Я Аи. Пишите — отвечу." }); } catch { /* второй раз не надо */ }
    }
  }
}
if (mode === "once") {
  await take(await once());
  db.close();
  process.exit(0);
}
/**
 * Будильник в ВК (0.72.19, идея 217). Телеграмный будильник бьёт по часам платформы; здесь такой нет, но бот и так
 * живёт на телефоне круглыми сутками — значит, часы у него свои: раз в `VK_TICK_EVERY` секунд (по умолчанию минута)
 * он зовёт `heart.tick`, и напоминания, отложенные ответы и утренняя сводка приходят в ВК без единого сообщения от
 * людей. `VK_TICK=0` выключает: тогда бот по-прежнему просыпается только от сообщений.
 *
 * Почему это честно. Пока удары идут, `heart.clockLine` сам говорит «будят каждую минуту»; часы живут в той же
 * памяти (`~/.heart-vk.db`), что и всё остальное, — перезапуск их не сбрасывает, а долгая пауза видна: сердце
 * compares разницу и не врёт о точности.
 */
/**
 * Обновление на ходу (0.73.0, сообщение 91: «автообновление на ВК не работает, приходится перезапускать»).
 *
 * Почему не работало. Обновлял телефон — тот самый `phone.sh run`: он берёт ветку, переходит на новый коммит и
 * перезапускает **себя**. Бот ВК при этом — отдельный процесс, запущенный из той же папки: `node` уже прочитал
 * модули в память, и подмена файлов под ним ничего не меняет до перезапуска. Отсюда и «приходится перезапускать».
 *
 * Что теперь. Раз в `VK_SYNC_EVERY` секунд (по умолчанию — минута) бот смотрит на тот же коммит, что и телефон, и
 * на свою сборку. Коммит сменился — он мягко выходит с кодом 75, а `phone.sh vk` запускает его снова уже на новых
 * файлах. Сборка сменилась без нового коммита (`node --check` правил) — та же история. Папка грязная — не трогаем
 * ничего: чужие правки не наша забота.
 *
 * `VK_SYNC=0` выключает: тогда бот живёт на том, что было при запуске.
 */
const SYNC_EVERY = Math.max(0, Number(process.env.VK_SYNC_EVERY ?? 60) || 0);
const syncOn = SYNC_EVERY > 0 && String(process.env.VK_SYNC ?? "1") !== "0";
const REPO = fileURLToPath(new URL("..", import.meta.url));
const BUILD_NOW = (() => { try { return String(readFileSync(new URL("../tgcloud/lib/heart.js", import.meta.url), "utf8").match(/^export const BUILD = "([^"]+)";/mu)?.[1] ?? ""); } catch { return ""; } })();
/** Тихо спросить git, ничего не меняя: только чтение. */
function gitText(args) {
  try { return String(execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000 }) ?? "").trim(); } catch { return ""; }
}
const headNow = () => gitText(["rev-parse", "HEAD"]);
let seenHead = headNow(), seenBuild = BUILD_NOW;
/**
 * Коммит сменился — выйти и родиться снова. `phone.sh vk` ждёт именно этот код и перезапускает бота: так модули
 * читаются заново, а память (`~/.heart-vk.db`) остаётся на месте.
 */
function followBuild(where) {
  if (!syncOn) return false;
  const head = headNow();
  if (!head) return false;
  if (head !== seenHead) {
    console.log(`ВК: пришёл коммит ${head.slice(0, 7)} — перезапускаюсь, чтобы работать на нём (${where}). Память на месте.`);
    return true;
  }
  let build = "";
  try { build = String(readFileSync(new URL("../tgcloud/lib/heart.js", import.meta.url), "utf8").match(/^export const BUILD = "([^"]+)";/mu)?.[1] ?? ""); } catch { /* файла нет — сборка не сменится */ }
  if (build && seenBuild && build !== seenBuild) {
    console.log(`ВК: сборка в папке ${build}, а работаю на ${seenBuild} — перезапускаюсь (${where}).`);
    return true;
  }
  seenHead = head; seenBuild = build || seenBuild;
  return false;
}
const RESTART_CODE = 75;

const TICK_EVERY = Math.max(0, Number(process.env.VK_TICK_EVERY ?? 60) || 0);
const ticking = TICK_EVERY > 0 && String(process.env.VK_TICK ?? "1") !== "0";
let lastTick = 0;
async function tick(force = false) {
  if (!ticking) return;
  if (!force && Date.now() - lastTick < TICK_EVERY * 1000) return;
  lastTick = Date.now();
  try {
    const out = await heart.tick({ env: { AI_PROVIDER_KEY: String(process.env.AI_PROVIDER_KEY ?? "").trim() } });
    if (out?.ok === false && out.code !== "build_mismatch") console.error(`ВК: будильник — ${out.code ?? "без ответа"}`);
  } catch (error) { console.error(`ВК: будильник не сработал — ${error.message}`); }
}
// Что бот делает сам и что из этого выключали (0.73.0: владелец спросил «что за VK_TICK=0?» — значит, строка в
// `~/.heart.env` должна объясняться при запуске, а не искаться в документации).
if (mode !== "check") for (const note of vkNotes({ env: process.env, have: filesHaveKeys() })) console.log(`ВК: ${note}`);

for (;;) {
  // Пока очередь ждёт события до двадцати пяти секунд, часы проверяются до и после ожидания: напоминание не
  // опаздывает на весь срок Long Poll.
  // Новый коммит или сборка — выходим до опроса очереди: телефон поднимет бота заново уже на новых файлах.
  if (followBuild("перед ударом")) { db.close(); process.exit(RESTART_CODE); }
  await tick();
  const updates = await once().catch((error) => { console.error(`ВК: очередь не прочитана — ${error.message}`); return []; });
  await take(updates);
  await tick();
  // Держим темп сообщества: не больше двадцати ответов в секунду (docs/VK.md). Пауза — только когда очередь пуста:
  // после пачки `once()` и так ждёт следующего события до двадцати пяти секунд, и лишние 300 мс были платой ни за что
  // (0.72.18: владелец заметил, что бот отвечает «слегка с задержкой»).
  if (!updates.length) await new Promise(done => setTimeout(done, 300));
  if (followBuild("после ответа")) { db.close(); process.exit(RESTART_CODE); }
}
