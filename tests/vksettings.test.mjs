/**
 * Настройки ВК с телефона (0.72.17).
 *
 * Слово владельца: «я короче в termuxe указал как ты описал в документации, и всё равно пришло "ВК: нужны VK_TOKEN…".
 * Смысле блин, я же указал и группу, и токен и владельца». Скрипты ВК читали только окружение, а `~/.heart.env`
 * разбирал один `phone.sh` — поэтому вписанное в файл до бота не доходило. Здесь проверяется, что файл читается
 * самими скриптами, правила разбора те же, что у `phone.sh`, и что отказ говорит по делу, а не «нужны…».
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { parseSettings, loadSettings, present, vkTrouble, vkTroubleText, SHAPES } = await import("../tgcloud/lib/settings.js");

const home = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "heart-env-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};

test("0.72.17, файл ключей: строки «ИМЯ=значение», комментарии, export, кавычки — как читает phone.sh", () => {
  const parsed = parseSettings([
    "# ключи Аи",
    "",
    "VK_TOKEN=abc123def456ghi789jkl",
    "export VK_GROUP = 12345",
    "VK_OWNER='987'",
    "AI_PROVIDER_KEY=\"ключ модели\"",
    "мусор без равно",
    "плохое имя=1",
  ].join("\r\n"));
  assert.deepEqual(parsed.values, { VK_TOKEN: "abc123def456ghi789jkl", VK_GROUP: "12345", VK_OWNER: "987", AI_PROVIDER_KEY: "ключ модели" });
  assert.deepEqual(parsed.unread, [7, 8], "номера строк, которые не «ИМЯ=значение»");
});

test("0.72.17, настройки с телефона: скрипт читает ~/.heart.env сам, окружение сильнее файла", () => {
  const dir = home({ ".heart.env": "VK_TOKEN=из-файла\nVK_GROUP=111\nVK_OWNER=222\n" });
  try {
    const env = {};
    const loaded = loadSettings({ env, home: dir });
    assert.deepEqual([loaded.found, loaded.file], [true, join(dir, ".heart.env")]);
    assert.deepEqual(env, { VK_TOKEN: "из-файла", VK_GROUP: "111", VK_OWNER: "222" });
    // Значение из окружения не перебивается файлом: так можно проверить другой ключ, не трогая файл.
    const mine = { VK_TOKEN: "из-окружения" };
    loadSettings({ env: mine, home: dir });
    assert.equal(mine.VK_TOKEN, "из-окружения");
    // Прежний файл будильника тоже читается (в нём те же имена).
    const both = home({ ".heart.env": "VK_GROUP=1\n", ".heart-alarm.env": "VK_TOKEN=старый\n" });
    const merged = {};
    loadSettings({ env: merged, home: both });
    assert.deepEqual(merged, { VK_GROUP: "1", VK_TOKEN: "старый" });
    rmSync(both, { recursive: true, force: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("0.72.17, чего нет — сказано по делу: где искали, что не так, куда вписать; значения не печатаются", () => {
  const file = { found: true, file: "/home/me/.heart.env", unread: ["пусто:3"] };
  const missing = vkTroubleText({ loaded: file, env: {} });
  assert.match(missing, /Файл ключей: \/home\/me\/\.heart\.env/u);
  assert.match(missing, /Не прочитаны строки .*пусто:3/u);
  assert.match(missing, /Нет VK_TOKEN\./u);
  assert.match(missing, /Нет VK_GROUP\./u);
  assert.match(missing, /VK_GROUP=номер сообщества, цифрами/u);
  // Число вместо строки и строка вместо числа: сказано, что именно не похоже, а само значение обрезано.
  const wrong = vkTrouble({ env: { VK_TOKEN: "короткий", VK_GROUP: "vk.com/ai" } });
  assert.deepEqual(wrong.missing, []);
  assert.deepEqual(wrong.malformed.map(item => item.name), ["VK_TOKEN", "VK_GROUP"]);
  const said = vkTroubleText({ loaded: file, env: { VK_TOKEN: "короткий", VK_GROUP: "vk.com/ai" } });
  assert.match(said, /VK_GROUP есть, но на него не похоже/u);
  assert.doesNotMatch(said, /короткий/u, "значение ключа не печатается");
  // Всё на месте — молчание (скрипт идёт дальше).
  assert.equal(vkTroubleText({ loaded: file, env: { VK_TOKEN: "a".repeat(30), VK_GROUP: "123" } }), "");
  assert.deepEqual(present(["VK_TOKEN", "VK_GROUP", "VK_OWNER"], { env: { VK_TOKEN: "  ", VK_GROUP: "1" } }), ["VK_GROUP"]);
  assert.ok(SHAPES.VK_GROUP.test("123456789") && !SHAPES.VK_GROUP.test("abc"));
});

test("0.72.17, скрипты ВК берут настройки из файла, а не только из окружения", async () => {
  // Оба входа (короткий и полный бот) читают файл сами: иначе вписанное в ~/.heart.env до них не доходило.
  const { readFileSync } = await import("node:fs");
  for (const name of ["scripts/vk-bot.mjs", "scripts/vk.mjs"]) {
    const text = readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
    // 0.73.0: бот берёт из того же модуля ещё `filesHaveKeys` и `vkNotes` — по ним он при запуске говорит, что
    // делает сам и что выключали (`VK_TICK=0` больше не загадка).
    assert.match(text, /import \{[^}]*loadSettings[^}]*\} from "\.\.\/tgcloud\/lib\/settings\.js";/u, name);
    assert.match(text, /const settings = loadSettings\(\);/u, name);
    assert.match(text, /console\.error\(vkTroubleText\(\{ loaded: settings \}\)\);/u, name);
    assert.doesNotMatch(text, /нужны VK_TOKEN \(токен сообщества с правом messages\)/u, `${name}: прежний отказ без разбора`);
  }
  // Ключ модели сердце ждёт в контексте хода: без него разговор в ВК не начнётся, хоть ключ и вписан в файл.
  const bot = readFileSync(new URL("../scripts/vk-bot.mjs", import.meta.url), "utf8");
  assert.match(bot, /heart\.onMessage\(heard\.message, \{ env: \{ AI_PROVIDER_KEY:/u, "ключ модели передаётся ходу");
  assert.match(bot, /ключ модели — \$\{model \? "есть"/u, "проверка говорит, будет ли ключ модели");
  const phone = readFileSync(new URL("../scripts/phone.sh", import.meta.url), "utf8");
  assert.match(phone, /\n {4}vk\|vk-worker\)/u, "phone.sh знает режим vk");
  assert.match(phone, /run_vk --check/u);
  assert.match(phone, /node "\$REPO\/scripts\/vk-bot\.mjs" "\$@"/u);
});

test("0.72.17, ключ модели: сердце берёт его из контекста хода, а не из окружения процесса", async () => {
  // Найдено рядом с ВК: `createHeart` ищет ключ в `ctx.env` (`resolveKey`), а бот звал `onMessage(message, {})`.
  // Ключ в `~/.heart.env` на месте, а разговор отвечал бы отказом «ключ не вписан». Здесь — то, что бот теперь передаёт.
  const { createHeart } = await import("../tgcloud/lib/heart.js");
  const { openLocalDb } = await import("../tgcloud/lib/localkit.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = mkdtempSync(join(tmpdir(), "heart-vk-key-"));
  const db = await openLocalDb(join(folder, "heart.db"));
  const keys = [];
  const sent = [];
  const h = createHeart({
    db,
    api: { async sendMessage(params) { sent.push(params); return { message_id: sent.length }; }, async setMessageReaction() { return true; } },
    // Сети нет: запоминаем, с каким ключом шли к модели, и отвечаем как настоящий провайдер.
    fetchImpl: async (url, options = {}) => {
      keys.push(String(options.headers?.Authorization ?? ""));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Привет." } }], model: "test" }) };
    },
    config: { PHRASES: true, MANNERS: false, CHAT_MEMORY: false, SELF_REPORTS: false, TIME_ZONE: "Europe/Moscow" },
    now: () => Date.parse("2026-11-18T11:00:00Z"),
    random: () => 0,
    wall: () => 0,
  });
  // Не «привет»: на приветствие она отвечает записанной строкой, без модели; вопрос — идёт к модели.
  const update = { message_id: 1, chat: { id: 1001, type: "private" }, from: { id: 1001, first_name: "Оля", is_bot: false }, text: "почему небо синее, объясни мне" };
  try {
    // Так зовёт бот: ключ лежит строкой в файле, в окружении процесса его нет — и это нормально.
    await h.onMessage(update, { env: { AI_PROVIDER_KEY: "из-файла-ключ-123456" } });
    assert.ok(keys.length >= 1, "до модели дошли");
    // А без ключа в контексте — не выдумывает: говорит, что ключа нет (так было в ВК до этой правки).
    await h.onMessage({ ...update, message_id: 2 }, {});
    assert.ok(keys.every(value => value.includes("из-файла-ключ-123456")), "второй ход без ключа к провайдеру не пошёл");
    assert.ok(keys.every(value => value === "Bearer из-файла-ключ-123456"), "модель получила ключ из контекста хода");
    assert.ok(sent.length >= 1, "ответ ушёл в ВК");
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("0.73.0, «что за VK_TICK=0?»: бот ВК сам объясняет, что делает по часам и что выключали", async () => {
  const { vkNotes, filesHaveKeys, parseSettings } = await import("../tgcloud/lib/settings.js");
  // По умолчанию — оба включены, и это сказано словами, а не молчанием.
  const quiet = vkNotes({ env: {} }).join("\n");
  assert.match(quiet, /часы бьют раз в 60 с/u);
  assert.match(quiet, /новую сборку беру сам/u);
  // Владелец увидел где-то `VK_TICK=0` — и бот говорит, чей это ноль: из файла телефона или из запуска.
  const fromFile = vkNotes({ env: { VK_TICK: "0" }, have: new Set(["VK_TICK"]) }).join("\n");
  assert.match(fromFile, /часы не бьют — VK_TICK=0, и это в файле телефона/u);
  assert.match(fromFile, /только после вашего сообщения/u);
  const fromEnv = vkNotes({ env: { VK_TICK: "0" }, have: new Set() }).join("\n");
  assert.match(fromEnv, /часы не бьют: /u);
  assert.doesNotMatch(fromEnv, /в файле телефона/u);
  // Ноль в периоде — то же выключение, и он тоже объясняется.
  assert.match(vkNotes({ env: { VK_TICK_EVERY: "0" } }).join("\n"), /часы не бьют — VK_TICK_EVERY=0/u);
  assert.match(vkNotes({ env: { VK_SYNC: "0" }, have: new Set(["VK_SYNC"]) }).join("\n"), /новую сборку не беру сам — VK_SYNC=0, и это в файле телефона/u);
  // Явная единица — тоже объясняется: образец файла ключей пишет `VK_TICK=1`, и это не загадка (0.74.0).
  const ones = vkNotes({ env: { VK_TICK: "1", VK_SYNC: "1" }, have: new Set(["VK_TICK", "VK_SYNC"]) }).join("\n");
  assert.match(ones, /часы бьют раз в 60 с — VK_TICK=1, и это в файле телефона/u);
  assert.match(ones, /новую сборку беру сам — VK_SYNC=1, и это в файле телефона/u);
  // Свой период — своим числом.
  assert.match(vkNotes({ env: { VK_TICK_EVERY: "120", VK_SYNC_EVERY: "30" } }).join("\n"), /раз в 120 с[\s\S]*раз в 30 с/u);
  // Разбор файла — только имена, без значений: ключи не печатаются.
  const { values } = parseSettings("VK_TICK=0\nVK_TOKEN=secret-token\n");
  assert.deepEqual(Object.keys(values).sort(), ["VK_TICK", "VK_TOKEN"]);
  // В самом боте пояснение зовётся до цикла и до `--check`, а не живёт в документации.
  const bot = (await import("node:fs")).readFileSync(new URL("../scripts/vk-bot.mjs", import.meta.url), "utf8");
  assert.match(bot, /vkNotes\(\{ env: process\.env, have: filesHaveKeys\(\) \}\)/u);
  assert.match(bot, /for \(const note of vkNotes/u);
});

test("0.76.11: HEART_ENV и отчёт источников без значений и сетевой пробы", async () => {
  const dir = home({ "chosen.env": "AI_PROVIDER_KEY=hidden-primary\nKEY_GIGACHAT=hidden-spare-123456789\n" });
  try {
    const { settingsSummary } = await import("../tgcloud/lib/settings.js");
    const env = { HEART_ENV: join(dir, "chosen.env"), VK_TOKEN: "hidden-token" };
    const settings = loadSettings({ env, home: dir });
    assert.equal(env.AI_PROVIDER_KEY, "hidden-primary");
    const report = settingsSummary({ settings, env, spare: { keys: { gigachat: "hidden-spare" }, bad: ["KEY_EXA"] } });
    assert.match(report, /chosen\.env/u);
    assert.match(report, /из файла: AI_PROVIDER_KEY, KEY_GIGACHAT/u);
    assert.match(report, /окружение: VK_TOKEN/u);
    assert.match(report, /принято.*1/u);
    assert.match(report, /не приняты.*KEY_EXA/u);
    assert.match(report, /не проверка доступа/u);
    assert.doesNotMatch(report, /hidden-/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
