/**
 * Где она есть и как читает опечатки (0.75.1). Слово владельца (сообщение 94):
 *
 *   1. «спросит человек, где ты ещё обитаешь, или же есть ли ты в других соц сетях — а она даст ссылку для перехода
 *      к боту в ВК»: на такой вопрос — адрес, а не отговорка;
 *   2. «просто ПРОСТО СЛОВАРЬ НАДО ПОПОЛНЯТЬ»: одна не та гласная — ещё не чужая реплика («привят» → «привет»,
 *      «карова» → «корова»), но «погода» не должна становиться «погоди».
 *
 * Почему отдельным файлом: это два разных обещания — «дай адрес» и «пойми меня с опечаткой», и оба живут вне
 * словаря и вне модели.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { heart, message, reset, last, sdk, OWNER } from "./fixtures/kit.mjs";
import { vkScreen, vkChatLink } from "../tgcloud/lib/vk.js";
import { misheard, misheardPhrase } from "../tgcloud/lib/slang.js";

const KEY = { HANDOFF_KEY: "where-test-key-0123456789abcdef012345" };
const link = (text) => String(text ?? "");

test("ссылка ВК: имя сообщества принимается без собаки и пробелов, мусор — нет", () => {
  assert.equal(vkScreen("@ai_community"), "ai_community");
  assert.equal(vkScreen("  ai_community  "), "ai_community");
  assert.equal(vkScreen("ai.community_1"), "ai.community_1");
  // 0.75.2: адрес собирается на vk.ru — так его назвал владелец (https://vk.ru/angelfredoom).
  assert.equal(vkChatLink("ai_community"), "https://vk.ru/ai_community");
  // Принимается и адрес целиком: имя берётся из хвоста, лишнее отбрасывается.
  for (const same of ["https://vk.ru/ai_community", "https://vk.com/ai_community", "vk.ru/ai_community/", "http://www.vk.com/@ai_community", "https://vk.ru/ai_community?w=wall-1_2"]) {
    assert.equal(vkScreen(same), "ai_community", `адрес: ${same}`);
    assert.equal(vkChatLink(same), "https://vk.ru/ai_community", `адрес: ${same}`);
  }
  // Ссылка-приглашение в чат — не имя сообщества: в хвосте три части через слэш.
  for (const join of ["https://vk.me/join/AbCdEf123", "vk.me/join/AbCdEf123", "https://vk.ru/join/AbCdEf123"]) assert.equal(vkScreen(join), "", `приглашение: ${join}`);
  // Мусор — пусто, а не «почти ссылка»: по такой ссылке человек уйдёт в никуда.
  for (const bad of ["", "  ", "ai community", "ай_сообщество", "ab", "имя!", "x".repeat(65), null, undefined]) {
    assert.equal(vkScreen(bad), "", `мусор: ${JSON.stringify(bad)}`);
    assert.equal(vkChatLink(bad), "", `мусор: ${JSON.stringify(bad)}`);
  }
});

test("где ты есть: две ссылки, одна кнопкой, без предпросмотра; где ты живёшь — словарю", async () => {
  reset();
  const h = heart({ ...KEY, VK_SCREEN: "ai_community" });
  await h.onMessage(message("привет"), KEY);
  const question = "где ты ещё есть";
  await h.onMessage(message(question), KEY);
  const text = link(last());
  assert.match(text, /Я здесь и ещё вот где/u, "человек спросил адрес — она его дала");
  assert.match(text, /• Telegram: https:\/\/t\.me\/ai_heart_bot/u);
  assert.match(text, /• ВКонтакте: https:\/\/vk\.ru\/ai_community/u);
  assert.match(text, /паспорт/u, "и сказала, как перенести память");
  const sent = sdk().sent.at(-1);
  assert.equal(sent.disable_web_page_preview, true, "ссылки не разворачиваются картинкой");
  // Две ссылки — не кнопка: кнопка была бы одной, и вторая потерялась бы.
  assert.equal(sent.reply_markup, undefined);

  // Тот же вопрос по-другому: «ты есть в ВК?» — тот же ответ.
  await h.onMessage(message("ты есть в вконтакте?"), KEY);
  assert.match(link(last()), /vk\.ru\/ai_community/u);
  await h.onMessage(message("дай ссылку"), KEY);
  assert.match(link(last()), /Я здесь и ещё вот где/u);

  // А «где ты живёшь» — словарный вопрос про квартиру, и ссылки его не отнимают.
  await h.onMessage(message("где ты живёшь"), KEY);
  assert.doesNotMatch(link(last()), /vk\.(?:me|ru)\//u);
});

test("где ты есть: без короткого имени ВК — честная строка, одна ссылка кнопкой", async () => {
  reset();
  const h = heart({ ...KEY, VK_SCREEN: "" });
  await h.onMessage(message("привет"), KEY);
  await h.onMessage(message("есть ли ты в других соцсетях"), KEY);
  const text = link(last());
  assert.doesNotMatch(text, /vk\.(?:me|ru)\//u, "адреса ВК нет — и выдуманного адреса тоже");
  assert.match(text, /t\.me\/ai_heart_bot/u);
  const sent = sdk().sent.at(-1);
  assert.equal(sent.reply_markup?.inline_keyboard?.[0]?.[0]?.url, "https://t.me/ai_heart_bot", "одна ссылка — кнопкой");
});

test("где ты есть: на репетиции ссылок не отправляет", async () => {
  reset();
  const h = heart({ ...KEY, VK_SCREEN: "ai_community" });
  await h.onMessage(message("привет"), KEY);
  await h.onMessage(message("где ты ещё обитаешь"), { ...KEY, testRun: true });
  assert.doesNotMatch(link(last()), /vk\.(?:me|ru)\/|t\.me\/ai_heart_bot/u, "репетиция — без живых адресов");
});

test("опечатки: одна не та гласная — ещё наша реплика, а «погода» — нет", async () => {
  assert.deepEqual(misheard("привят").includes("привет"), true);
  assert.deepEqual(misheard("превет").includes("привет"), true);
  assert.deepEqual(misheard("добрае").includes("доброе"), true);
  assert.deepEqual(misheardPhrase("добрае утро").includes("доброе утро"), true);
  // Анти-кейсы: угадывать «по похожести» нельзя.
  assert.equal(misheard("погода").includes("погоди"), false, "«погода» — не «погоди»");
  // Варианты есть, но пары в словаре нет: сам слой не угадывает, а сверяется с темами.
  const { createPhrasebook } = await import("../tgcloud/lib/phrasebook.js");
  const book = createPhrasebook();
  assert.deepEqual(book.match("карова"), ["пасхалка: корова"], "одна опечатка — и тема своя");
  for (const foreign of ["зелёный трактор", "красивый фонарь", "сегодня холодно"]) {
    assert.equal(book.match(foreign), null, `чужое не становится своим: ${foreign}`);
  }
  // Фраза из двух слов: слой перебирает по одному слову, но сам ничего не решает — решает словарь.
  assert.deepEqual(misheardPhrase("красивый закат").includes("красивый закат"), false);
  assert.deepEqual(misheardPhrase("три слова тут"), [], "длинную фразу не трогаем");
  assert.deepEqual(misheardPhrase("привет"), [], "одно слово — не фраза");
  assert.deepEqual(misheard(""), []);
  assert.deepEqual(misheard("кот"), [], "короткие слова не трогаем: слишком легко попасть в чужое");
});
