import test from "node:test";
import assert from "node:assert/strict";
import { heart, reset, sdk, message, KEY, OWNER, BUILD } from "./fixtures/kit.mjs";

for (const text of ["статус", "/status"]) {
  test(`аварийный ${text}: отвечает без внешней сети и фонового пробуждения`, async () => {
    reset();
    let calls = 0;
    const h = heart({ SELF_REPORTS: true }, { fetchImpl: async () => { calls++; throw new Error("offline"); } });
    await h.onMessage(message(text, { id: OWNER }), KEY);
    assert.equal(calls, 0);
    assert.match(sdk().sent.at(-1).text, new RegExp(BUILD.replaceAll(".", "\\.")));
    assert.match(sdk().sent.at(-1).text, /живая проверка не выполнялась/u);
    assert.ok(!sdk().sent.some(item => /я обновилась/u.test(item.text)));
  });
}

test("объявление сборки не проверяет сеть даже при запасном провайдере", async () => {
  reset();
  let calls = 0;
  const h = heart({ SELF_REPORTS: true, AI_PROVIDERS: [{ id: "spare", baseUrl: "https://spare.example/v1", key: "test", models: ["spare"] }] }, { fetchImpl: async () => { calls++; throw new Error("offline"); } });
  await h.tick({ tick: true, deployed: true, ...KEY });
  assert.equal(calls, 0);
  assert.ok(sdk().sent.some(item => /я обновилась/u.test(item.text)));
  assert.match(sdk().sent.find(item => /я обновилась/u.test(item.text)).text, /живая проверка не выполнялась/u);
});

test("без таймеров и с навсегда зависшей сетью статус и объявление завершаются", { timeout: 3000 }, async () => {
  reset();
  const names = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate"];
  const saved = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let calls = 0;
  for (const name of names) delete globalThis[name];
  try {
    const h = heart({ SELF_REPORTS: true, AI_PROVIDERS: [{ id: "spare", baseUrl: "https://spare.example/v1", key: "test", models: ["spare"] }] }, { fetchImpl: () => { calls++; return new Promise(() => {}); } });
    await h.onMessage(message("статус", { id: OWNER }), KEY);
    assert.equal((await h.tick({ tick: true, deployed: true, ...KEY })).ok, true);
    assert.equal(calls, 0);
    assert.ok(sdk().sent.some(item => /я обновилась/u.test(item.text)));
  } finally {
    for (const name of names) Object.defineProperty(globalThis, name, saved[name]);
  }
});

for (const options of [{ id: 5 }, { id: OWNER, business_connection_id: "private-letter" }, { id: OWNER, bot: true }]) {
  test(`аварийный маршрут не раскрывает статус: ${JSON.stringify(options)}`, async () => {
    reset();
    const input = message("статус", options);
    if (options.business_connection_id) input.business_connection_id = options.business_connection_id;
    if (options.bot) input.from.is_bot = true;
    await heart().onMessage(input, KEY);
    assert.ok(!sdk().sent.some(item => /Сердце:/u.test(item.text)));
  });
}

test("репетиция аварийного статуса не пишет пробу памяти и ничего не отправляет", async () => {
  reset();
  await heart({ SELF_REPORTS: true }).onMessage(message("статус", { id: OWNER }), { ...KEY, testRun: true });
  assert.equal(sdk().kv.size, 0);
  assert.equal(sdk().sent.length, 0);
  assert.equal(sdk().fetches.length, 0);
});
