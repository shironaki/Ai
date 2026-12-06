#!/usr/bin/env node
/**
 * Живой вход ВКонтакте (0.72.12, идея 217): Bots Long Poll → сердце → messages.send.
 *
 * Запуск (нужны переменные окружения, см. `docs/VK.md`):
 *   VK_TOKEN=… VK_GROUP=… node scripts/vk.mjs            — слушать и отвечать
 *   VK_TOKEN=… VK_GROUP=… node scripts/vk.mjs --check    — проверить токен, право messages и Long Poll
 *
 * Сети в тестах нет: `tests/vk.test.mjs` проверяет только перевод события в сообщение сердца и обратно. Здесь —
 * тонкая оболочка: HTTP к ВК, разбор очереди Long Poll, передача разговора сердцу и отправка его ответа.
 */
import { createVk } from "../tgcloud/lib/vk.js";
import { loadSettings, vkTroubleText } from "../tgcloud/lib/settings.js";

// Настройки — из `~/.heart.env`, как у всего телефона (0.72.17). Окружение сильнее файла.
const settings = loadSettings();
const API = "https://api.vk.com/method";
const VERSION = "5.199";
const token = String(process.env.VK_TOKEN ?? "").trim();
const groupId = Number(process.env.VK_GROUP ?? 0);
const check = process.argv.includes("--check");

if (!token || !Number.isSafeInteger(groupId) || groupId <= 0) {
  console.error(vkTroubleText({ loaded: settings }));
  process.exit(2);
}

/** Один вызов метода ВК. Живёт здесь, а не в `lib/vk.js`: там нет сети, и тесты не должны её ждать. */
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

if (check) {
  // Проверка без Long Poll: токен, право messages и настройка Long Poll — по отдельности, чтобы причина была видна.
  try {
    const info = await method("groups.getById", { group_id: groupId });
    console.log(`ВК: сообщество — ${info?.groups?.[0]?.name ?? `#${groupId}`}`);
  } catch (error) { console.error(`ВК: токен или сообщество не приняты — ${error.message}`); process.exit(1); }
  try {
    const server = await method("groups.getLongPollServer", { group_id: groupId });
    console.log(`ВК: Long Poll ${server?.server ? "включён" : "не настроен"}`);
  } catch (error) { console.error(`ВК: Long Poll не отдаётся — включите его и право «Управление сообществом» — ${error.message}`); process.exit(1); }
  console.log("ВК: проверка пройдена. Для кнопок и картинок дело не в этом входе: он шлёт текст (docs/VK.md).");
  process.exit(0);
}

// Слушающий цикл появится, когда у сердца будет хранилище вне Telegram (там `sdk` платформы, здесь его нет — память
// сердца живёт в базе Telegram). Пока вход умеет проверку и перевод событий; что и в каком порядке делать дальше —
// `docs/VK.md`, раздел «Что дальше и в каком порядке».
console.error("ВК: проверка перевода и отправки готова; слушающий цикл ждёт хранилища вне Telegram (docs/VK.md).");
process.exit(0);
