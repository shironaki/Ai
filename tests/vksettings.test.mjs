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
    assert.match(text, /import \{ loadSettings, vkTroubleText \} from "\.\.\/tgcloud\/lib\/settings\.js";/u, name);
    assert.match(text, /const settings = loadSettings\(\);/u, name);
    assert.match(text, /console\.error\(vkTroubleText\(\{ loaded: settings \}\)\);/u, name);
    assert.doesNotMatch(text, /нужны VK_TOKEN \(токен сообщества с правом messages\)/u, `${name}: прежний отказ без разбора`);
  }
  const phone = readFileSync(new URL("../scripts/phone.sh", import.meta.url), "utf8");
  assert.match(phone, /\n {4}vk\)/u, "phone.sh знает режим vk");
  assert.match(phone, /node "\$REPO\/scripts\/vk-bot\.mjs" --check/u);
});
