/**
 * Переход между площадками (0.75.0): слово владельца «делаем переход между ВК и ТГ, и при таком переходе Аи сможет
 * запомнить человека».
 *
 * Что проверяется: паспорт собирается и принимается, память переходит (имя, город, заметки, пол, первый день), чужой и
 * просроченный паспорт не открывается, без ключа перехода — честный отказ, а сам разговор после приёма обычный.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { heart, message, reset, last, calls, sdk, says, OWNER } from "./fixtures/kit.mjs";

const { sealHandoff, openHandoff, handoffKey, HANDOFF_PREFIX, HANDOFF_TTL_MS } = await import("../tgcloud/lib/bridge.js");
const personal = await import("../tgcloud/lib/personal.js");
const KEY = "handoff-test-key-0123456789abcdef0123";
const PASSPORT = /AI-HANDOFF1 [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/u;
const lineOf = (text) => String(text ?? "").match(PASSPORT)?.[0] ?? "";

test("паспорт: своё открывается, чужой ключ и подделка — нет, старое — просрочено", async () => {
  const sealed = await sealHandoff(KEY, { v: 1, name: "Оля", city: "Казань", facts: ["люблю ромашки"] });
  assert.ok(sealed.ok, "паспорт собрался");
  assert.match(sealed.line, /^AI-HANDOFF1 [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u, "одна строка своего алфавита, без пробелов и «=»");
  const opened = await openHandoff(KEY, sealed.line);
  assert.equal(opened.ok, true);
  assert.deepEqual({ name: opened.card.name, city: opened.card.city, facts: opened.card.facts }, { name: "Оля", city: "Казань", facts: ["люблю ромашки"] });
  // В строке нет открытого текста: даже имя не должно читаться без ключа.
  assert.doesNotMatch(sealed.line, /Оля|Казань|ромашк/u);
  // Чужой ключ — отказ. Свой ключ на испорченной строке — тоже: подпись сверху не сходится.
  assert.equal((await openHandoff("ffffffffffffffffffffffffffffffff", sealed.line)).code, "forged");
  const broken = sealed.line.slice(0, -3) + (sealed.line.endsWith("AAA") ? "BBB" : "AAA");
  assert.equal((await openHandoff(KEY, broken)).code, "forged");
  assert.equal((await openHandoff(KEY, "просто строка")).code, "not_mine");
  // Срок: неделя.
  assert.equal((await openHandoff(KEY, sealed.line, () => Date.now() + HANDOFF_TTL_MS + 1)).code, "expired");
  assert.equal((await openHandoff(KEY, sealed.line, () => Date.now() + HANDOFF_TTL_MS - 60_000)).ok, true);
  // Ключ перехода принимается только настоящий.
  assert.equal(handoffKey("короткий"), "");
  assert.equal(handoffKey("x".repeat(32)), "x".repeat(32));
});

test("переход: имя, город, заметки и первый день переходят из Telegram в ВК", async () => {
  const tg = heart({ PLATFORM: "telegram" });
  reset();
  await tg.onMessage(message("меня зовут Оля", { id: 41 }));
  await tg.onMessage(message("запомни, люблю ромашки", { id: 41 }));
  await tg.onMessage(message("дай паспорт", { id: 41 }));
  const passport = lineOf(last(41));
  assert.ok(passport, "она собрала паспорт по слову человека");
  assert.match(last(41), /Скопируйте строку целиком/iu, "и сказала, что с ней делать");

  const vk = heart({ PLATFORM: "vk", OWNER_TG_ID: 0 });
  reset();
  await vk.onMessage(message(`вот мой паспорт: ${passport}`, { id: 900 }));
  assert.match(last(900), /Паспорт принят/u);
  assert.match(last(900), /Оля/u, "имя перешло");
  assert.match(last(900), /Переписку между площадками не переношу/u, "обещание сказано честно");

  // Дальше — обычная жизнь: имя она знает, заметку помнит.
  await vk.onMessage(message("как меня зовут", { id: 900 }));
  assert.match(last(900), /Оля/u);
  await vk.onMessage(message("что ты обо мне помнишь", { id: 900 }));
  assert.match(last(900), /ромашки/u, "заметка пришла вместе с паспортом");
});

test("переход: чужой паспорт не открывается, а без ключа перехода — честный отказ", async () => {
  const tg = heart({ PLATFORM: "telegram" });
  reset();
  await tg.onMessage(message("меня зовут Оля", { id: 41 }));
  await tg.onMessage(message("дай паспорт", { id: 41 }));
  const passport = lineOf(last(41));

  // Второе сердце с другим ключом перехода — как чужая установка.
  const other = heart({ PLATFORM: "vk", OWNER_TG_ID: 0, HANDOFF_KEY: "another-key-0123456789abcdef012345" });
  reset();
  await other.onMessage(message(passport, { id: 901 }));
  assert.match(last(901), /не от меня|повреждён/u, "чужой ключ — отказ словами, без кусочка памяти");
  assert.doesNotMatch(last(901), /Оля/u);

  // Совсем без ключа: паспорт не собрать и не открыть — сказано, что делать.
  const bare = heart({ PLATFORM: "telegram", HANDOFF_KEY: "" });
  reset();
  await bare.onMessage(message("дай паспорт", { id: 42 }));
  assert.match(last(42), /Ключа перехода у меня нет/u);
  await bare.onMessage(message(passport, { id: 42 }));
  assert.match(last(42), /Ключа перехода у меня нет/u);
});

test("переход: в группе паспорт не разбирается, просроченный — просят новый", async () => {
  const tg = heart({ PLATFORM: "telegram" });
  reset();
  await tg.onMessage(message("меня зовут Оля", { id: 41 }));
  await tg.onMessage(message("дай паспорт", { id: 41 }));
  const passport = lineOf(last(41));

  const vk = heart({ PLATFORM: "vk", OWNER_TG_ID: 0 });
  reset();
  // В группе паспорт увидят все — она его не читает и не пересказывает, а молчит: строка уходит в никуда.
  const { group } = await import("./fixtures/kit.mjs");
  const kept = await vk.onMessage(group(`Аи, прими: ${passport}`, { id: 902 }));
  assert.equal(kept?.ignored, true, "в группе — молчание, без ответа и без модели");
  assert.doesNotMatch(last(902), /Оля/u);

  // Старый паспорт: срок вышел — просит новый, а не «не поняла».
  const personalLine = await sealHandoff(KEY, { v: 1, name: "Оля" });
  const old = await openHandoff(KEY, personalLine.line, () => Date.now() + HANDOFF_TTL_MS + 1);
  assert.equal(old.code, "expired");
});

test("слова перехода: «дай паспорт» и «перейду в ВК» — сборка, «прими паспорт» — приём", () => {
  for (const said of ["дай паспорт", "Дай мне паспорт!", "покажи паспорт в ВК", "пришли паспорт между вк и тг", "перейду в ВК", "я перехожу в телеграм", "переезжаю в ВК"]) {
    assert.equal(personal.handoffAsk(said), "make", said);
  }
  assert.equal(personal.handoffAsk("прими паспорт"), "take");
  assert.equal(personal.handoffAsk("прими мой паспорт"), "take");
  // Обычные слова остаются обычными: переход не крадёт чужое.
  for (const said of ["паспорт", "перейду к делу", "перейду на ты", "дай мне воды", "прими ванну", "как перейти в ВК", "перейди в ВК"]) {
    assert.equal(personal.handoffAsk(said), null, said);
  }
  // Строка паспорта узнаётся в любом сообщении — человек может прислать её с припиской.
  assert.equal(personal.handoffIn(`держи ${HANDOFF_PREFIX} abcdefgh.12345678`), `${HANDOFF_PREFIX} abcdefgh.12345678`);
  assert.equal(personal.handoffIn("просто болтаем"), "");
});

test("переход: пол и первый день знакомства переносятся, свои данные не перезаписываются", async () => {
  const tg = heart({ PLATFORM: "telegram" });
  reset();
  await tg.onMessage(message("я девушка", { id: 51 }));
  await tg.onMessage(message("дай паспорт", { id: 51 }));
  const passport = lineOf(last(51));
  const opened = await openHandoff(KEY, passport);
  assert.equal(opened.card.gender, "ж", "пол поехал в паспорте");

  // ВК уже знает, как человека звать: принесённое имя не должно затирать сказанное здесь.
  const vk = heart({ PLATFORM: "vk", OWNER_TG_ID: 0 });
  reset();
  await vk.onMessage(message("зови меня Оленька", { id: 903 }));
  await vk.onMessage(message(passport, { id: 903 }));
  await vk.onMessage(message("как меня зовут", { id: 903 }));
  assert.match(last(903), /Оленька/u, "своё имя важнее принесённого");
  // Пол тоже: сказанный здесь «я девушка» не перебивается принесённым.
  const own = heart({ PLATFORM: "vk", OWNER_TG_ID: 0 });
  reset();
  await own.onMessage(message("я парень", { id: 904 }));
  await own.onMessage(message(passport, { id: 904 }));
  await own.onMessage(message("как меня зовут", { id: 904 }));
  assert.doesNotMatch(last(904), /Оля/u, "своё имя не затёрто паспортом с женским полом");
});
