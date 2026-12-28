/**
 * Отчёт ВК (0.72.18).
 *
 * Слова владельца: два «самопроверки» рядом — в Telegram «Мозги: gpt-oss-20b …», в ВК «Мозги: нет — ключ провайдера
 * не задан» и «Рисование: ключа нет (строка KEY_CLOUDFLARE)», хотя ключ модели вписан и строка с красками в файле есть.
 * Причина была не в ключах: бот с телефона отдавал сердцу урезанный набор настроек из пяти строк — без имени модели,
 * без запасных провайдеров и без ключей из `~/.heart.env` (`lib/secrets.js` в git пуст, его вписывает публикация).
 * Тестов здесь два вида: что бот отдаёт сердцу, и что сердце в ВК говорит правду, а не «телефон не назвал адрес».
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../tgcloud/lib/config.js";
import { extraKeysFromEnv } from "../tgcloud/lib/settings.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BOT = readFileSync(join(ROOT, "scripts/vk-bot.mjs"), "utf8");
const CLOUDFLARE = "0123456789abcdef0123456789abcdef:tokentokentokentoken1";

test("0.72.18, бот отдаёт сердцу полные настройки, а не пять строк", () => {
  assert.match(BOT, /\.\.\.CONFIG,/u, "основа — общий CONFIG, как у сердца в Telegram");
  assert.match(BOT, /PLATFORM: "vk"/u, "сердце знает, что говорит из ВК");
  assert.match(BOT, /OWNER_TG_ID: Number\(process\.env\.VK_OWNER/u, "хозяин — номер в ВК");
  assert.match(BOT, /AI_EXTRA_KEYS: spare\.keys/u);
  assert.match(BOT, /DRAW_KEY: spare\.keys\.cloudflare/u, "краски — ключом из файла");
  // Имени модели в настройках больше нет руками: оно приходит из CONFIG.
  assert.doesNotMatch(BOT, /config: \{\s*PHRASES: true,/u, "урезанного набора настроек нет");
});

test("0.75.1, короткое имя ВК: бот читает VK_SCREEN, облако — из слота секретов, проверка о нём говорит", () => {
  // Бот ВК живёт на телефоне и файл телефона читает сам — а вот облако Telegram его не видит: там имя приходит слотом
  // в `lib/secrets.js`, как ключ перехода. Без этой пары ссылка «напиши мне в ВК» в облаке была бы недостижима.
  assert.match(BOT, /VK_SCREEN: String\(process\.env\.VK_SCREEN/u, "бот берёт короткое имя из файла телефона");
  assert.match(BOT, /короткое имя для ссылки/u, "проверка говорит, есть ли имя: без него ссылки нет");
  const secrets = readFileSync(join(ROOT, "tgcloud/lib/secrets.js"), "utf8");
  assert.match(secrets, /export const VK_SCREEN = "";/u, "слот в секретах облака");
  const inject = readFileSync(join(ROOT, "scripts/inject-secrets.mjs"), "utf8");
  assert.match(inject, /export const VK_SCREEN = \$\{JSON\.stringify\(vkScreen\)\}/u, "публикация вписывает имя в слот");
  const heart = readFileSync(join(ROOT, "tgcloud/lib/heart.js"), "utf8");
  assert.match(heart, /vkChatLink\(config\.VK_SCREEN \|\| VK_SCREEN_FROM_SECRET\)/u, "сердце берёт имя из настроек или из секрета");
});

test("0.72.18, запасные ключи с телефона: KEY_* и AI_EXTRA_KEYS — как у публикации, значения не печатаются", () => {
  const got = extraKeysFromEnv({ KEY_GIGACHAT: "giga-key-123456", KEY_CLOUDFLARE: CLOUDFLARE, AI_EXTRA_KEYS: JSON.stringify({ explabs: "xpl_123456" }) });
  assert.deepEqual(Object.keys(got.keys).sort(), ["cloudflare", "explabs", "gigachat"]);
  assert.deepEqual(got.bad, []);
  // Ключ Cloudflare не того вида — выключен, но назван: молча «красок нет» не бывает.
  const wrong = extraKeysFromEnv({ KEY_CLOUDFLARE: "просто-строка", KEY_X: "мал" });
  assert.deepEqual(Object.keys(wrong.keys), []);
  assert.deepEqual(wrong.bad.sort(), ["cloudflare", "x"]);
  const broken = extraKeysFromEnv({ AI_EXTRA_KEYS: "{не json" });
  assert.deepEqual(broken.keys, {});
});

test("0.72.18, сердце из ВК говорит правду о комнате, будильнике, мосте и дверях", async () => {
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const folder = mkdtempSync(join(tmpdir(), "heart-vkbot-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const sent = [];
  const h = createHeart({
    db,
    api: { async sendMessage(params) { sent.push(params); return { message_id: sent.length }; }, async setMessageReaction() { return true; } },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }], model: "openai/gpt-oss-20b" }) }),
    config: { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "vk", AI_EXTRA_KEYS: { cloudflare: CLOUDFLARE }, DRAW_KEY: CLOUDFLARE },
    now: () => Date.parse("2026-11-18T11:00:00Z"), random: () => 0, wall: () => 0,
  });
  try {
    await h.onMessage({ message_id: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "почему небо синее, объясни мне" }, { env: { AI_PROVIDER_KEY: "ключ-из-файла-1234567890" } });
    const line = (prefix) => (sent[0]?.text ?? "").split("\n").find(text => text.startsWith(prefix)) ?? "";
    // Главное: мозги и краски на месте — тот же CONFIG, что у Telegram, и ключ из файла.
    assert.match(line("Мозги: "), /gpt-oss-20b \(осн\.\)/u);
    assert.match(line("Ключ модели: "), /есть/u);
    assert.match(line("Рисование: "), /краски есть/u);
    // А чего в ВК нет — сказано прямо, без «телефон не назвал адрес страницы» и без «мост закрыт» из-за ключа.
    assert.match(line("Комната: "), /только в Telegram/u);
    // 0.73.0: у способностей пропало «работаю одна» — правда простая: они живут в Telegram.
    assert.match(line("Способности: "), /в ВК только разговор/u);
    // С 0.72.19 будильник в ВК есть — его бьёт сам бот (`heart.tick`); без ударов он не считает частоту подтверждённой.
    assert.match(line("Будильник: "), /не подтверждён — служебных ударов ещё не видела/u);
    assert.equal(line("Дверь приложения: "), "", "двери в ВК нет — и строки тоже");
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.72.18, в Telegram те же строки — прежние", async () => {
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const folder = mkdtempSync(join(tmpdir(), "heart-tgbot-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const sent = [];
  const h = createHeart({
    db,
    api: { async sendMessage(params) { sent.push(params); return { message_id: sent.length }; }, async setMessageReaction() { return true; } },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }], model: "openai/gpt-oss-20b" }) }),
    config: { ...CONFIG, OWNER_TG_ID: 555, AI_EXTRA_KEYS: { cloudflare: CLOUDFLARE }, DRAW_KEY: CLOUDFLARE },
    now: () => Date.parse("2026-11-18T11:00:00Z"), random: () => 0, wall: () => 0,
  });
  try {
    await h.onMessage({ message_id: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "почему небо синее, объясни мне" }, { env: { AI_PROVIDER_KEY: "ключ-из-файла-1234567890" } });
    const line = (prefix) => (sent[0]?.text ?? "").split("\n").find(text => text.startsWith(prefix)) ?? "";
    assert.match(line("Мозги: "), /gpt-oss-20b \(осн\.\)/u);
    assert.match(line("Комната: "), /словами|мини-приложение/u);
    assert.doesNotMatch(line("Комната: "), /только в Telegram/u, "в Telegram платформа своя");
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.72.18, «печатает…» в ВК: сердце зовёт точку в беседе, а не молчит десять секунд", async () => {
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const folder = mkdtempSync(join(tmpdir(), "heart-vktype-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const activity = [];
  const h = createHeart({
    db,
    // Как у бота ВК: `sendChatAction` нет, есть `setActivity`.
    api: {
      async sendMessage() { return { message_id: 1 }; },
      async setMessageReaction() { return true; },
      async setActivity(params) { activity.push(params); return true; },
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }], model: "openai/gpt-oss-20b" }) }),
    config: { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "vk" },
    now: () => Date.parse("2026-11-18T11:00:00Z"), random: () => 0, wall: () => 0,
  });
  try {
    await h.onMessage({ message_id: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "почему небо синее, объясни мне" }, { env: { AI_PROVIDER_KEY: "ключ-из-файла-1234567890" } });
    assert.ok(activity.length >= 1, "точка «печатает» ушла до ответа");
    assert.equal(activity[0].chat_id, 555, "в ту же беседу, из которой написали");
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.75.1, будильник в ВК не глушится «чужой сборкой»: своя память — свои правила", async () => {
  // Сообщение 94: «Уведомления и события сами должны приходить, как в тг» — и это было не так. У ВК память своя, на
  // телефоне: опубликованной сборки там нет вовсе, `heart:build` — это то, что записало это же сердце в прошлый раз.
  // Пока проверка «код не тот, что опубликован» стояла для обоих входов, после каждой правки бот ВК молчал до первого
  // сообщения человека: тик упирался в build_mismatch. Теперь проверка — только у облака Telegram.
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const folder = mkdtempSync(join(tmpdir(), "heart-vkbuild-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const base = Date.parse("2026-11-18T10:00:00Z");
  let at = base;
  const sent = [];
  const api = { async sendMessage(params) { sent.push(params); return { message_id: sent.length }; }, async setMessageReaction() { return true; }, async setActivity() { return true; } };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }] }) });
  const config = { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "vk" };
  try {
    const talk = createHeart({ db, api, fetchImpl, config, now: () => at, random: () => 0, wall: () => at });
    await talk.onMessage({ message_id: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "напомни через минуту выпить чай" }, { env: { AI_PROVIDER_KEY: "ключ-из-файла-1234567890" } });
    // Память осталась от прежней сборки — ровно то, что раньше глушило тик (пишем прямо в базу, как писала она).
    const put = (build) => db.run("INSERT OR REPLACE INTO kv_state (key, value, updated_at) VALUES (:key, :value, :at)", { ":key": "heart:build", ":value": JSON.stringify({ build, at: 1 }), ":at": 1 });
    await put("0.0.1-old");
    sent.length = 0;
    at += 61_000;
    const out = await talk.tick({});
    assert.equal(out.ok, true, `тик в ВК не отказывается от своей же памяти: ${JSON.stringify(out)}`);
    assert.equal(sent.filter(item => /Напоминаю: выпить чай/u.test(String(item.text ?? ""))).length, 1, "напоминание пришло само");
    // А в Telegram тот же тик обязан остановиться: там код в рабочей копии может быть новее опубликованного.
    sent.length = 0;
    await put("0.0.1-old");
    const cloud = createHeart({ db, api, fetchImpl, config: { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "telegram" }, now: () => at, random: () => 0, wall: () => at });
    const stopped = await cloud.tick({});
    assert.equal(stopped.ok, false);
    assert.equal(stopped.code, "build_mismatch");
    assert.equal(sent.length, 0, "чужая сборка в облаке ничего не трогает");
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.72.19, будильник в ВК: удар часов будит напоминание без единого сообщения от людей", async () => {
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const folder = mkdtempSync(join(tmpdir(), "heart-vktick-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  let at = Date.parse("2026-11-18T10:00:00Z");
  const sent = [];
  const h = createHeart({
    db,
    api: { async sendMessage(params) { sent.push(params); return { message_id: sent.length }; }, async setMessageReaction() { return true; }, async setActivity() { return true; } },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }] }) }),
    config: { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "vk" },
    now: () => at, random: () => 0, wall: () => at,
  });
  const env = { AI_PROVIDER_KEY: "ключ-из-файла-1234567890" };
  try {
    await h.onMessage({ message_id: 1, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "напомни через минуту выпить чай" }, { env });
    sent.length = 0;
    at += 61_000;
    // Так её будит бот: `heart.tick` раз в минуту (VK_TICK_EVERY).
    const out = await h.tick({ env });
    assert.equal(out.ok, true);
    assert.equal(sent.length, 1, "напоминание пришло ударом часов, без сообщения");
    assert.match(sent[0].text, /Напоминаю: выпить чай/u);
    assert.equal(sent[0].chat_id, 555);
    // И часы после этого честные: в самопроверке «будят», а не «просыпаюсь только от сообщений».
    // Ещё один удар через минуту — часы помнят два, и точность у них минутная.
    at += 60_000;
    await h.tick({ env });
    at += 5_000;
    // «статус» — тот же отчёт, что владелец видит в чате, и его можно спросить в любой момент.
    const said = [];
    const talk = createHeart({
      db,
      api: { async sendMessage(params) { said.push(params); return { message_id: 9 }; }, async setMessageReaction() { return true; }, async setActivity() { return true; } },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Да." } }] }) }),
      config: { ...CONFIG, OWNER_TG_ID: 555, PLATFORM: "vk" },
      now: () => at, random: () => 0, wall: () => at,
    });
    await talk.onMessage({ message_id: 3, chat: { id: 555, type: "private" }, from: { id: 555, first_name: "Хозяин", is_bot: false }, text: "/status" }, { env });
    const all = said.map(item => String(item.text ?? "")).join("\n");
    const line = all.split("\n").find(text => text.startsWith("Будильник: ")) ?? "";
    assert.match(line, /будят/u, `часы бьют — так и говорю: «${line}»; пришло: ${JSON.stringify(all.slice(0, 160))}`);
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
