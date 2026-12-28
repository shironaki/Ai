/**
 * ВКонтакте (идея 217): второй вход рядом с Telegram — событие ВК становится сообщением сердца, ответ — сообщением ВК.
 *
 * Здесь нет сети: проверяется перевод. Событие Bots Long Poll (`message_new`) в том виде, в каком его присылает ВК,
 * превращается в то, что сердце уже умеет (`tests/fixtures/kit.mjs`: `chat`, `from`, `text`), а ответ сердца — в вызов
 * `messages.send`. Проверка стоит на том, что сердце не меняется: транспорт — тонкий слой (`tgcloud/lib/vk.js`).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createVk } from "../tgcloud/lib/vk.js";
import { heart, message, reset, sdk } from "./fixtures/kit.mjs";

/** Событие Bots Long Poll: `message_new` из лички сообществу. */
const eventOf = ({ id = 1001, peer = 1001, text = "привет", fromMe = false, attachments = [], payload = undefined } = {}) => ({
  type: "message_new",
  group_id: 555,
  event_id: "8f2a1c4d5e6b7a90",
  object: {
    message: {
      id,
      date: 1_798_000_000,
      peer_id: peer,
      from_id: peer,
      out: fromMe ? 1 : 0,
      text,
      ...(attachments.length ? { attachments } : {}),
      ...(payload ? { payload } : {}),
    },
    client_info: { button_actions: ["text"], keyboard: true, inline_keyboard: false, lang_id: 0 },
  },
});

test("ВК 0.72.12: событие Long Poll становится сообщением сердца — тот же формат, что у Telegram", async () => {
  const vk = createVk({ token: "token", groupId: 555, api: { send: async () => ({ message_id: 77 }) } });

  // Текст из лички: `peer_id` и `from_id` — один и тот же человек, `chat.type` — личный.
  const turn = vk.heard(eventOf({ text: "как дела?" }));
  assert.equal(turn.kind, "message");
  assert.deepEqual([turn.message.chat.id, turn.message.chat.type, turn.message.from.id], [1001, "private", 1001]);
  assert.equal(turn.message.text, "как дела?");
  assert.equal(turn.message.from.is_bot, false);

  // Из беседы: `peer_id` больше двух миллиардов — это чат, и в сердце он идёт супергруппой (там свои правила).
  const chat = vk.heard(eventOf({ peer: 2_000_000_051, text: "Аи, ты тут?" }));
  assert.deepEqual([chat.message.chat.id, chat.message.chat.type], [2_000_000_051, "supergroup"]);

  // Своё сообщение (out: 1) не разговор: она не отвечает сама себе.
  assert.equal(vk.heard(eventOf({ fromMe: true })).kind, "skip");

  // Фото без подписи — не текст: сердце назовёт это фото и ответит словами.
  const photo = vk.heard(eventOf({ text: "", attachments: [{ type: "photo", photo: { id: 1, owner_id: 1001 } }] }));
  assert.equal(photo.kind, "message");
  assert.ok(photo.message.photo, "вложение стало фото в формате Telegram");

  // Служебное событие (пользователь разрешил сообщения) — приветствие, а не текст.
  assert.equal(vk.heard({ type: "message_allow", object: { user_id: 1001 } }).kind, "allow");
  assert.equal(vk.heard({ type: "message_typing_state", object: { from_id: 1001 } }).kind, "skip");
});

test("ВК 0.72.12: ответ уходит в messages.send — на peer_id, с random_id; кнопки и картинки не ломают текст", async () => {
  const calls = [];
  const vk = createVk({ token: "token", groupId: 555, api: { send: async (params) => { calls.push(params); return { message_id: 90 }; } } });

  const answer = await vk.answer({ peerId: 1001, text: "Привет. Я тут." });
  assert.deepEqual([calls.length, calls[0].peer_id, calls[0].message, calls[0].access_token], [1, 1001, "Привет. Я тут.", "token"]);
  assert.ok(Number.isSafeInteger(calls[0].random_id) && calls[0].random_id > 0, "random_id — число: без него ВК схлопывает сообщения");
  assert.ok(answer.ok);

  // Длинный текст — частями: ВК принимает до 4096 знаков, режем как сердце (по абзацу, потом по слову).
  const long = `${"Первая часть ответа. ".repeat(200)}\n\n${"Вторая часть ответа. ".repeat(200)}`;
  calls.length = 0;
  await vk.answer({ peerId: 1001, text: long });
  assert.ok(calls.length > 1, "длинный ответ ушёл частями");
  for (const call of calls) assert.ok(call.message.length <= 4096, `${call.message.length} знаков`);
  assert.equal(new Set(calls.map(call => call.random_id)).size, calls.length, "у каждой части свой random_id");

  // Разметка Telegram в ВК не понимается — но текст не рвётся: звёздочки остаются как есть.
  calls.length = 0;
  await vk.answer({ peerId: 1001, text: "Это *важное* и _тоже_" });
  assert.equal(calls[0].message, "Это *важное* и _тоже_");

  // Отказ отправки — не исключение: транспорт говорит «не дошло», сердце это уже умеет.
  const broken = createVk({ token: "token", groupId: 555, api: { send: async () => { throw new Error("VK is down"); } } });
  assert.deepEqual(await broken.answer({ peerId: 1001, text: "текст" }), { ok: false, code: "send_failed" });
});

test("ВК 0.72.12: токен и сообщество — из настроек, без них вход закрыт; чужое сообщество не слушается", async () => {
  const api = { send: async () => ({ message_id: 1 }) };
  assert.throws(() => createVk({ api }), /token/u);
  assert.throws(() => createVk({ token: "t", api }), /group/u);

  const vk = createVk({ token: "t", groupId: 555, api });
  // Событие чужого сообщества (Long Poll иногда приносит лишнее) — не её дело.
  assert.equal(vk.heard({ ...eventOf(), group_id: 999 }).kind, "skip");
  // `confirmation` (Callback API) транспорт знает: ответить строкой подтверждения — часть протокола.
  assert.equal(vk.confirm("abc123"), "abc123");
});

test("ВК 0.72.13: сердце говорит через ВК без единой правки — тот же разбор слов, та же память", async () => {
  // Идея 217 на деле: сердцу подменяют только транспорт. Ни `heart.js`, ни словарь, ни память не меняются.
  const sent = [];
  // Транспорт ВК: `sendMessage` сердцу не нужен — оно зовёт `api.sendMessage({ chat_id, text })`, а `chat_id` у нас уже
  // `peer_id` ВК (транспорт и кладёт его туда). Здесь эта подмена — и есть ответ на «место для ВК в сердце».
  const api = { sendMessage: async (params) => { sent.push(params); return { message_id: 500 + sent.length }; } };
  const vkHeart = heart({ PHRASES: true, MANNERS: false, CHAT_MEMORY: false }, { api });
  try {
    reset();
    // Человек пишет в ВК: транспорт перевёл событие — сердце получило своё сообщение. Личка ВК = личка в сердце.
    const heard = createVk({ token: "t", groupId: 555, api: { send: async () => ({}) } }).heard(eventOf({ text: "привет" }));
    assert.equal(heard.kind, "message");
    const out = await vkHeart.onMessage(heard.message, { testRun: false });
    assert.notEqual(out?.ignored, true, "сердце приняло сообщение ВК как своё");
    assert.ok(sent.length >= 1, "и ответило через тот же `api.sendMessage`");
    assert.equal(sent[0].chat_id, 1001, "ответ — в тот же peer_id, откуда пришло");
    assert.match(String(sent[0].text), /\p{L}/u);
  } finally {
    reset();
  }
});

test("0.73.0: человек, связавший площадки в Telegram, не новый и в ВК — и наоборот", async () => {
  // Связка живёт в общей памяти сердца (`heart:link:`), поэтому проверяется на том же сердце: сначала слово в
  // Telegram, потом знакомство в ВК — то же хранилище, другой транспорт и другая площадка (`PLATFORM: "vk"`).
  const sent = [];
  const api = { sendMessage: async (params) => { sent.push(params); return { message_id: 900 + sent.length }; } };
  reset();
  const tg = heart({ PHRASES: false, MANNERS: false });
  await tg.onMessage(message("это я из ВК", { id: 77, chat: 77 }));
  assert.match(sdk().sent.at(-1).text, /один человек/u);
  const vkHeart = heart({ PLATFORM: "vk", PHRASES: false, MANNERS: false }, { api });
  await vkHeart.onMessage(message("/start", { id: 77, chat: 77 }));
  assert.ok(sent.length >= 1, "в ВК она тоже ответила");
  assert.match(String(sent.at(-1).text), /и в Telegram/u, "в ВК она помнит, что человек писал и в Telegram");
  assert.doesNotMatch(String(sent.at(-1).text), /тот же разговор/u);
});

test("37: sendMessage для сердца выбрасывает отказ и возвращает настоящий номер VK", async () => {
  let broken = true;
  const vk = createVk({ token: "fixture", groupId: 99, api: { send: async () => { if (broken) throw Error("offline"); return 41; } } });
  await assert.rejects(vk.sendMessage({ chat_id: 5, text: "ответ" }));
  broken = false; assert.deepEqual(await vk.sendMessage({ chat_id: 5, text: "ответ" }), { message_id: 41 });
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../scripts/vk-bot.mjs", import.meta.url), "utf8"), /sendMessage: vk\.sendMessage/u);
});

for (const result of [null, 0, {}, { message_id: -1 }]) test(`37: sendMessage ВК не подтверждает неизвестный результат ${JSON.stringify(result)}`, async () => {
  const vk = createVk({ token: "fixture", groupId: 99, api: { send: async () => result } });
  await assert.rejects(vk.sendMessage({ chat_id: 5, text: "ответ" }));
});
