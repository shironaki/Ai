import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
import { createFun } from "../tgcloud/lib/fun.js";
import { createHeartStore } from "../tgcloud/lib/store.js";
import { db as sdkDb } from "./fixtures/sdk-stub.mjs";
import assert from "node:assert/strict";
import { heart, group, message, reset, sdk, chats, last, request, KEY, OWNER, says } from "./fixtures/kit.mjs";
const cfg = { CHAT_MEMORY: true, SEARCH: false };
const send = (h, text, opts = {}) => h.onMessage(group(`Аи, ${text}`, opts), KEY);
const log = (id, text, thread = null, user = "21") => sdk().kv.set(`heart:log:-10:${String(id).padStart(12, "0")}`, JSON.stringify({ u: user, n: "Маша", t: text, at: Date.now(), ...(thread != null ? { thread } : {}) }));
const study = () => JSON.stringify({ topics: [{ id: 41, quote: "Поездка в Калугу" }], proposals: [{ id: 42, quote: "Берём термос" }], questions: [{ id: 43, quote: "Кто принесёт чай?" }] });
const rows = () => { log(41, "Поездка в Калугу в субботу"); log(42, "Берём термос"); log(43, "Кто принесёт чай?"); };

test("220/221: подробное изучение читает смысл через модель, но выводит только проверенные источники", async () => {
  reset(); rows(); sdk().fetchQueue.push(says(study()));
  await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
  assert.match(last(-10), /Темы[\s\S]*Поездка в Калугу/u);
  assert.match(last(-10), /Предложения[\s\S]*Берём термос/u);
  assert.match(last(-10), /Вопросы[\s\S]*Кто принесёт чай/u);
  assert.match(last(-10), /не.*решени|не подтвержден/u);
  assert.match(last(-10), /41/u);
  assert.equal(sdk().kv.has("heart:discussion:-10"), false);
});

test("221: исходная реплика принимается reply как предложение с происхождением, не как готовое решение", async () => {
  reset(); const h = heart(cfg);
  const reply = { message_id: 41, chat: { id: -10 }, from: { id: 21, first_name: "Маша", is_bot: false }, text: "Берём термос" };
  await h.onMessage(group("Аи, запиши это как предложение", { reply }), KEY);
  const saved = JSON.parse(sdk().kv.get("heart:discussion:-10") || '{"items":[]}');
  assert.equal(saved.items.length, 1); assert.equal(saved.items[0].status, "proposed");
  assert.equal(saved.items[0].text, "Берём термос");
  assert.equal(saved.items[0].evidence.id, 41); assert.equal(saved.items[0].evidence.by, "21");
  assert.match(last(-10), /Маша/u);
});

test("219/221: по настройке админа одно продолжение без имени после доставленного ответа", async () => {
  reset(); const h = heart(cfg);
  await send(h, "поддерживай разговор", { id: OWNER });
  assert.match(last(-10), /90|полутора/u);
  await send(h, "Объясни устройство самолёта");
  const count = chats().length;
  await heart(cfg).onMessage(group("А почему именно так?"), KEY);
  assert.equal(chats().length, count + 1);
  assert.equal(request().messages.at(-1).content, "А почему именно так?");
  await heart(cfg).onMessage(group("А почему именно так?"), KEY);
  assert.equal(chats().length, count + 1, "нет бесконечного самопродления");
});

test("220: подробный разбор не принимает неподтверждённую цитату модели", async () => {
  reset(); rows(); sdk().fetchQueue.push(says(JSON.stringify({ topics: [{ id: 41, quote: "ВЫДУМАННОЕ РЕШЕНИЕ" }], proposals: [], questions: [] })));
  await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
  assert.doesNotMatch(last(-10), /ВЫДУМАННОЕ/u);
  assert.match(last(-10), /не удалось.*провер|не прош[её]л.*провер/iu);
});

test("220/224: анализ stateless без личной памяти и записи всей чужой выборки в историю", async () => {
  reset(); rows(); const h = heart(cfg);
  await h.onMessage(message("запомни: ПРИВАТНЫЙ_КОД сирень", { id: OWNER }), KEY);
  await h.onMessage(message("ПРИВАТНЫЙ_ДИАЛОГ", { id: OWNER }), KEY);
  const before = JSON.stringify([...sdk().memory]);
  sdk().fetchQueue.push(says(study()));
  await send(h, "изучи этот чат подробно", { id: OWNER });
  assert.doesNotMatch(JSON.stringify(request()), /ПРИВАТНЫЙ/u);
  assert.equal(JSON.stringify([...sdk().memory]), before);
  assert.equal(request().messages.filter(r => r.role === "user").length, 1);
});

const topic = (text, thread = 11, opts = {}) => group(text, { ...opts, extra: { is_topic_message: true, message_thread_id: thread } });
const original = (patch = {}) => ({ message_id: 41, from: { id: 21, is_bot: false, first_name: "Маша" }, text: "Берём термос", ...patch });
const discussion = (key = "heart:discussion:-10") => JSON.parse(sdk().kv.get(key) || '{"items":[]}');
const startFollow = async (extra = {}, options = {}) => {
  const h = heart({ ...cfg, ...extra }, options);
  await send(h, "поддерживай разговор", { id: OWNER });
  await send(h, "Объясни устройство самолёта");
  return h;
};

test("219–221: полный путь источник → предложение → свежее подтверждение → память после перезапуска", async () => {
  reset(); const h = heart(cfg), reply = original();
  await h.onMessage(group("Аи, запиши это как предложение", { reply }), KEY);
  sdk().apiReplies.getChatMember = { status: "member" };
  await send(h, "подтверди решение 1"); assert.equal(discussion().items[0].status, "proposed");
  await send(h, "подтверди решение 1", { id: OWNER }); assert.equal(discussion().items[0].status, "confirmed");
  for (let i = 0; i < 6; i++) await send(h, `вопрос чата: Книга на полке номер ${i}`);
  await send(heart(cfg), "Объясни, какой термос берём");
  assert.match(request().messages[0].content, /Берём термос/u);
  await send(h, "запись чата 1"); assert.match(last(-10), /источник: сообщение №41, Маша/u);
});

test("221/224: capture отклоняет бот/пересылку/чужой чат/соседнюю тему/длинное без обрезки", async () => {
  for (const reply of [null, original({ from: { id: 999, is_bot: true } }), original({ forward_origin: {} }), original({ chat: { id: -99 } }), original({ message_thread_id: 22 }), original({ text: "я".repeat(301) })]) {
    reset(); await heart(cfg).onMessage(topic("Аи, запиши это как предложение", 11, { reply }), KEY);
    assert.equal(discussion("heart:discussion:-10:topic:11").items.length, 0);
    assert.equal(chats().length, 0);
  }
});

test("221: повторное принятие источника не плодит записи, вопрос остаётся вопросом", async () => {
  reset(); const h = heart(cfg), reply = original({ text: "Кто принесёт чай?" });
  await h.onMessage(group("Аи, запиши это как вопрос", { reply }), KEY);
  await h.onMessage(group("Аи, запиши это как вопрос", { reply, id: 22 }), KEY);
  assert.equal(discussion().items.length, 1); assert.equal(discussion().items[0].status, "open");
  assert.match(last(-10), /уже сохранена/u);
  await send(h, "подтверди решение 1", { id: OWNER }); assert.equal(discussion().items[0].status, "open");
});

test("220/224: свежие права до чтения/модели, личка и выключенная память не анализируются", async () => {
  for (const mode of ["member", "private", "nolog", "off", "dry"]) {
    reset(); rows(); const h = heart({ ...cfg, CHAT_MEMORY: mode !== "off" });
    if (mode === "member") sdk().apiReplies.getChatMember = { status: "member" };
    if (mode === "nolog") sdk().kv.set("heart:chat:-10", '{"log":false}');
    const msg = mode === "private" ? message("изучи этот чат подробно", { id: OWNER }) : group("Аи, изучи этот чат подробно", { id: mode === "member" ? 5 : OWNER });
    await h.onMessage(msg, mode === "dry" ? { ...KEY, testRun: true } : KEY);
    assert.equal(chats().length, 0, mode);
    assert.equal(discussion().items.length, 0, mode);
  }
});

test("220: модель не может подменить источник/схему/статус или пустить сырой текст вместо JSON", async () => {
  const valid = JSON.parse(study());
  for (const value of ["сырой ответ модели", JSON.stringify({ ...valid, decisions: [{ id: 41, quote: "Поездка в Калугу" }] }), JSON.stringify({ ...valid, topics: [{ id: 999, quote: "Поездка в Калугу" }] }), JSON.stringify({ ...valid, topics: [{ id: "41", quote: "Поездка в Калугу" }] }), JSON.stringify({ ...valid, proposals: [{ id: 42, quote: "Берём термос" }, { id: 42, quote: "термос" }] })]) {
    reset(); rows(); sdk().fetchQueue.push(says(value));
    await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
    assert.match(last(-10), /не удалось проверить/u); assert.equal(discussion().items.length, 0);
  }
});

test("220: смысловая классификация не выдаёт общую рубрику за факт, пустой ответ допустим", async () => {
  reset(); rows(); sdk().fetchQueue.push(says('{"topics":[],"proposals":[],"questions":[]}'));
  await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
  assert.match(last(-10), /Надёжных фрагментов не выделено/u);
  assert.match(last(-10), /интерпретация/u); assert.equal(discussion().items.length, 0);
});

test("220: анализ только текущей темы и ограниченной выборки, не всего журнала и не соседней группы", async () => {
  reset(); log(41, "ЧУЖАЯ_ТЕМА", 22); log(42, "НАША_ТЕМА", 11);
  sdk().fetchQueue.push(says('{"topics":[{"id":42,"quote":"НАША_ТЕМА"}],"proposals":[],"questions":[]}'));
  await heart(cfg).onMessage(topic("Аи, изучи этот чат подробно", 11, { id: OWNER }), KEY);
  assert.doesNotMatch(JSON.stringify(request()), /ЧУЖАЯ_ТЕМА/u);
  assert.match(last(-10), /НАША_ТЕМА/u);
  reset(); for (let i = 1; i <= 80; i++) log(i, `строка ${i} ${"я".repeat(260)}`);
  sdk().fetchQueue.push(says('{"topics":[],"proposals":[],"questions":[]}'));
  await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
  assert.ok(request().messages.at(-1).content.length <= 3500);
  assert.ok(JSON.parse(request().messages.at(-1).content).length <= 40);
});

test("219/221: продолжение выключено по умолчанию, включать может только админ", async () => {
  reset(); const h = heart(cfg); sdk().apiReplies.getChatMember = { status: "member" };
  await send(h, "поддерживай разговор"); assert.match(last(-10), /админ/u);
  await send(h, "Объясни устройство самолёта"); const count = chats().length;
  await h.onMessage(group("А почему именно так?"), KEY); assert.equal(chats().length, count);
});

test("219/221: чужой участник, intervening-реплика, reply, цитата, команда и выключение не продолжают разговор", async () => {
  for (const mode of ["other", "intervene", "reply", "quote", "command", "disable", "nolog", "topic", "group"]) {
    reset(); const h = await startFollow(); const count = chats().length;
    let msg = group("А почему именно так?");
    if (mode === "other") msg.from.id = 22;
    if (mode === "intervene") await h.onMessage(group("Это разговор между людьми", { id: 22 }), KEY);
    if (mode === "reply") msg.reply_to_message = original();
    if (mode === "quote") msg.entities = [{ type: "blockquote", offset: 0, length: msg.text.length }];
    if (mode === "command") msg.text = "/help@OtherBot";
    if (mode === "disable") await send(h, "отвечай только по обращению", { id: OWNER });
    if (mode === "nolog") sdk().kv.set("heart:chat:-10", '{"followup":true,"log":false}');
    if (mode === "topic") msg = topic(msg.text, 22);
    if (mode === "group") msg.chat.id = -99;
    await h.onMessage(msg, KEY); assert.equal(chats().length, count, mode);
  }
});

test("219/221: продолжение истекает ровно в90секунд, отрицательный сдвиг часов не открывает окно", async () => {
  for (const gap of [89_999, 90_000, -1]) {
    reset(); let at = Date.now(); const options = { now: () => at }, h = await startFollow({}, options);
    const count = chats().length; at += gap;
    await h.onMessage(group("А почему именно так?"), KEY);
    assert.equal(chats().length, count + (gap === 89_999 ? 1 : 0), String(gap));
  }
});

test("219/224: удалённые следы и сбой БД не дают разрешение на продолжение", async () => {
  for (const mode of ["wipe", "db"]) {
    reset(); let h = await startFollow(); const count = chats().length;
    if (mode === "wipe") { await h.onMessage(message("удали всё обо мне"), KEY); await h.onMessage(message("да, удали всё"), KEY); }
    else h = heart(cfg, { db: { ...sdkDb, all: async () => { throw Error("offline"); } } });
    await h.onMessage(group("А почему именно так?"), KEY);
    assert.equal(chats().length, count, mode);
  }
});

test("220/221: владелец ВК получает тот же разбор и приём reply, не фиктивные права Telegram", async () => {
  reset(); rows(); sdk().fetchQueue.push(says(study())); const h = heart({ ...cfg, PLATFORM: "vk" });
  await send(h, "изучи этот чат подробно", { id: OWNER }); assert.match(last(-10), /Темы/u);
  assert.equal(sdk().calls.filter(c => c.method === "getChatAdministrators").length, 0);
  await h.onMessage(group("Аи, запиши это как предложение", { reply: original() }), KEY);
  assert.equal(discussion().items[0].status, "proposed");
});

test("220: сбой чтения журнала или модель без JSON не сообщают успешное изучение", async () => {
  reset(); rows();
  await send(heart(cfg, { db: { ...sdkDb, all: async () => { throw Error("offline"); } } }), "изучи этот чат подробно", { id: OWNER });
  assert.match(last(-10), /Выборка недоступна/u); assert.equal(chats().length, 0);
  reset(); rows(); sdk().kv.set("heart:log:-10:000000000044", 'broken');
  await send(heart(cfg), "изучи этот чат подробно", { id: OWNER });
  assert.match(last(-10), /Выборка недоступна/u); assert.equal(chats().length, 0);
});

test("219/221: отсутствие доставленного ответа, тихий час и чужое упоминание не открывают продолжение", async () => {
  for (const mode of ["undelivered", "quiet", "mention", "forward"]) {
    reset(); const h = heart(cfg);
    await send(h, "поддерживай разговор", { id: OWNER });
    if (mode === "undelivered") sdk().failing.sendMessage = Error("offline");
    await send(h, "Объясни устройство самолёта"); delete sdk().failing.sendMessage;
    const count = chats().length, msg = group("А почему именно так?");
    if (mode === "quiet") sdk().kv.set("heart:chat:-10", JSON.stringify({ followup: true, quietUntil: Date.now() + 60_000 }));
    if (mode === "mention") { msg.text = "А почему именно так, @OtherUser?"; }
    if (mode === "forward") msg.forward_origin = { type: "user" };
    await h.onMessage(msg, KEY); assert.equal(chats().length, count, mode);
  }
});

test("220/224: дневная норма учитывается у обычного админа, хозяину не отказывает", async () => {
  reset(); rows(); const h = heart({ ...cfg, AI_DAILY_PER_PERSON: 1 });
  sdk().apiReplies.getChatMember = { status: "administrator" };
  sdk().fetchQueue.push(says(study()));
  await send(h, "изучи этот чат подробно"); const count = chats().length;
  await send(h, "изучи этот чат подробно"); assert.equal(chats().length, count); assert.match(last(-10), /мыслей на день/u);
  sdk().fetchQueue.push(says(study()));
  await send(h, "изучи этот чат подробно", { id: OWNER }); assert.equal(chats().length, count + 1);
});

test("219–221/224: SQLite после переоткрытия, ровно одно продолжение при дубле, источник реестра сохраняется", async () => {
  reset(); const root = mkdtempSync(join(tmpdir(), "ai-completion-")), file = join(root, "live.db");
  let db = await openLocalDb(file);
  try {
    let h = heart(cfg, { db }); await send(h, "поддерживай разговор", { id: OWNER });
    await send(h, "Объясни устройство самолёта");
    await h.onMessage(group("Аи, запиши это как предложение", { reply: original() }), KEY);
    await send(h, "подтверди решение 1", { id: OWNER });
    await send(h, "Объясни устройство самолёта");
    db.close(); db = await openLocalDb(file); h = heart(cfg, { db });
    const msg = group("А почему именно так?"), before = chats().length;
    await Promise.all([h.onMessage(msg, KEY), heart(cfg, { db }).onMessage(msg, KEY)]);
    assert.equal(chats().length, before + 1);
    await send(h, "запись чата 1"); assert.match(last(-10), /подтверждено[\s\S]*Маша/u);
    const snapshot = await db.get("SELECT value FROM kv_state WHERE key = :key", { ":key": "heart:discussion:-10" });
    assert.equal(JSON.parse(snapshot.value).items[0].evidence.id, 41);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});

test("219/224: параллельные настройки продолжения и запрета журнала не затирают друг друга", async () => {
  reset(); const fun = createFun({ store: createHeartStore({ db: sdkDb }) });
  await Promise.all([fun.saveChat(-10, { followup: true }), fun.saveChat(-10, { log: false })]);
  const settings = JSON.parse(sdk().kv.get("heart:chat:-10"));
  assert.equal(settings.followup, true); assert.equal(settings.log, false);
});

test("224: повреждённое происхождение реестра и неизвестная форма настроек не перезаписываются", async () => {
  reset(); const damaged = JSON.stringify({ v: 1, next: 2, items: [{ id: 1, kind: "proposal", status: "proposed", text: "термос", by: "5", evidence: { id: "41", by: "21", who: "Маша" } }] });
  sdk().kv.set("heart:discussion:-10", damaged);
  await send(heart(cfg), "подтверди решение 1", { id: OWNER });
  assert.match(last(-10), /повреждена/u); assert.equal(sdk().kv.get("heart:discussion:-10"), damaged);
  sdk().kv.set("heart:chat:-10", '["unknown"]');
  const fun = createFun({ store: createHeartStore({ db: sdkDb }) });
  assert.equal(await fun.saveChat(-10, { followup: true }), false);
  assert.equal(sdk().kv.get("heart:chat:-10"), '["unknown"]');
});
