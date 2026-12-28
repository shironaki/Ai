import test from "node:test";
import assert from "node:assert/strict";
import { heart, reset, sdk, message, group, last, chats, KEY, OWNER, DAY } from "./fixtures/kit.mjs";
import { UNHEARD_KEY } from "../tgcloud/lib/taught.js";

const NOON = Date.UTC(2026, 10, 18, 9);
const own = text => message(text, { id: OWNER });
const seed = () => sdk().kv.set(UNHEARD_KEY, JSON.stringify({ map: { "привет": { n: 1, at: NOON } } }));

for (const text of ["Что за реплика?", "Какая реплика ушла из списка?"]) {
  test(`ушедшая реплика — из записи, не модели: ${text}`, async () => {
    reset(); seed();
    let h = heart({ PHRASES: true }, { now: () => NOON });
    await h.onMessage(own("Что не поняла?"), KEY);
    assert.match(last(OWNER), /Из списка ушла 1 реплика/u);
    h = heart({ PHRASES: true }, { now: () => NOON });
    await h.onMessage(own(text), KEY);
    assert.match(last(OWNER), /«привет»/u);
    assert.equal(chats().length, 0);
  });
}

test("старый показ34 без снимка: не угадывает удалённую реплику", async () => {
  reset();
  sdk().kv.set("heart:unheard:shown", JSON.stringify({ at: NOON, list: [] }));
  await heart({ PHRASES: true }, { now: () => NOON }).onMessage(own("Какая реплика ушла из списка?"), KEY);
  assert.match(last(OWNER), /не сохранил|не записан/u);
  assert.equal(chats().length, 0);
});

test("снимок ушедшего не отдаётся гостю, группе или письму секретарю", async () => {
  reset(); seed();
  const h = heart({ PHRASES: true }, { now: () => NOON });
  await h.onMessage(own("Что не поняла?"), KEY);
  for (const input of [message("Какая реплика ушла из списка?"), group("Аи, какая реплика ушла из списка?", { id: OWNER }), message("Какая реплика ушла из списка?", { id: OWNER, extra: { business_connection_id: "letter" } })]) {
    sdk().sent.length = 0;
    await h.onMessage(input, KEY);
    assert.ok(!sdk().sent.some(item => /«привет»/u.test(item.text)));
  }
});

test("снимок истекает и очищается со списком", async () => {
  reset(); seed();
  let at = NOON;
  const h = heart({ PHRASES: true }, { now: () => at });
  await h.onMessage(own("Что не поняла?"), KEY);
  at += DAY + 1;
  await h.onMessage(own("Какая реплика ушла из списка?"), KEY);
  assert.ok(!/«привет»/u.test(last(OWNER)));
  assert.equal(chats().length, 0);
  seed(); at = NOON;
  await h.onMessage(own("Что не поняла?"), KEY);
  await h.onMessage(own("забудь непонятное"), KEY);
  await h.onMessage(own("Какая реплика ушла из списка?"), KEY);
  assert.ok(!/«привет»/u.test(last(OWNER)));
  assert.equal(chats().length, 0);
});

for (const result of [false, undefined]) {
  test(`сверка не подтверждает удаление без подтверждения записи: ${result}`, async () => {
    const { createTaught } = await import("../tgcloud/lib/taught.js");
    const saved = { map: { "привет": { n: 1 } } };
    const taught = createTaught({ store: { available: true, get: async () => saved, set: async () => result } });
    assert.equal(await taught.sift({ drop: ["привет"] }), 0);
    assert.ok(saved.map["привет"]);
  });
}

test("при отказе сохранения сверки не объявляет удаление свершившимся", async () => {
  reset(); seed();
  const { db } = await import("./fixtures/sdk-stub.mjs");
  const broken = { ...db, run: async (sql, params) => {
    if (params?.[":key"] === UNHEARD_KEY) throw new Error("storage offline");
    return db.run(sql, params);
  } };
  const h = heart({ PHRASES: true }, { now: () => NOON, db: broken });
  await h.onMessage(own("Что не поняла?"), KEY);
  assert.match(last(OWNER), /удаление.*не подтверждено/u);
  assert.doesNotMatch(last(OWNER), /Из списка ушла/u);
  assert.ok(JSON.parse(sdk().kv.get(UNHEARD_KEY)).map["привет"]);
  await h.onMessage(own("Какая реплика ушла из списка?"), KEY);
  assert.ok(!/«привет»/u.test(last(OWNER)));
  assert.equal(chats().length, 0);
});
