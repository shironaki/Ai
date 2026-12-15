/**
 * Она пишет хозяину первой (утро и перед сном) и меняет поведение по
 * настроению: ворчливая и сонная — короче, игривая — поддразнит.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { heart, message, group, reset, last, chats, says, sdk, source, system, toOwner, toChat, OWNER, KEY, DAY } from "./fixtures/kit.mjs";

const { parseGreet, greetSettings, GREET_KEY } = await import("../tgcloud/lib/greet.js");
const { fajrOn, parseFajr, FAJR_METHODS } = await import("../tgcloud/lib/fajr.js");
const { moodOf, behaviourOf } = await import("../tgcloud/lib/mood.js");
const { createPhrasebook } = await import("../tgcloud/lib/phrasebook.js");

const ON = { PHRASES: true, GREET: true };
const at = (text) => Date.parse(text);
const own = (text) => message(text, { id: OWNER });
const book = createPhrasebook();
const MORNING = book.pool("+утро хозяину", { formal: true, vars: { "настроение": "X", "причина": "Y" } });
const NIGHT = book.pool("+ночь хозяину", { formal: true });
const HOUR = 3_600_000;

test("разбор: время утра и ночи, выключить, включить, спросить; обычное «доброе утро» — не настройка", () => {
  const cases = {
    "пиши мне доброе утро в 7:30": { set: "morning", time: "07:30" }, "желай доброго утра в 8": { set: "morning", time: "08:00" },
    "Желай спокойной ночи в 23 30.": { set: "night", time: "23:30" }, "пиши спокойной ночи в 11 вечера": { set: "night", time: "23:00" },
    "желай доброй ночи в 0:30": { set: "night", time: "00:30" },
    "не пиши мне первой": { off: "all" }, "не желай спокойной ночи": { off: "night" }, "не пиши по утрам": { off: "morning" },
    "пиши первой": { on: "all" }, "желай доброго утра": { on: "morning" }, "желай спокойной ночи": { on: "night" },
    "когда ты пишешь первой?": { show: true },
    "желай доброго утра на фаджр": { set: "morning", by: "fajr" }, "Пиши мне доброе утро по фаджру.": { set: "morning", by: "fajr" },
    "желай доброго утра с рассветом": { set: "morning", by: "fajr" }, "пиши мне к фаджру": { set: "morning", by: "fajr" },
  };
  for (const [said, want] of Object.entries(cases)) assert.deepEqual(parseGreet(said), want, said);
  for (const said of ["доброе утро", "спокойной ночи", "пиши мне", "желай удачи", "пиши доброе утро в 25", "не пиши ночью"]) assert.equal(parseGreet(said), null, said);
  assert.deepEqual(greetSettings(null), { byFajr: true, angle: null, morning: "06:00", night: "23:00", morningOff: false, nightOff: false, m: "", n: "" });
  // Час, названный до появления фаджра, остаётся часом; «на фаджр» — возвращает расчёт.
  assert.equal(greetSettings({ morning: "07:30" }).byFajr, false);
  // 0.76.4, найдено при проверке краёв: «12:60» и «99:99» проходили проверку формата и давали минуту вне суток —
  // её вечер прижимался к девяти вместо половины двенадцатого, а «сон» считался в шесть вечера. Часы — до 23,
  // минуты — до 59; всё прочее — запасной час.
  for (const bad of ["99:99", "24:00", "12:60", "23:60", "7:30", "07:5", "-1:00", "07:30 "]) {
    assert.equal(greetSettings({ night: bad }).night, "23:00", `night=${bad}`);
    assert.equal(greetSettings({ morning: bad, by: "clock" }).morning, "06:00", `morning=${bad}`);
  }
  for (const good of ["00:00", "07:05", "12:00", "23:59"]) {
    assert.equal(greetSettings({ night: good }).night, good, `night=${good}`);
    assert.equal(greetSettings({ morning: good, by: "clock" }).morning, good, `morning=${good}`);
  }
  assert.equal(greetSettings({ morning: "07:30" }).morning, "07:30");
  assert.equal(greetSettings({ morning: "07:30", by: "fajr" }).byFajr, true);
  assert.equal(greetSettings({ angle: 16 }).angle, 16);
  assert.equal(greetSettings({ angle: 90 }).angle, null);
});

test("утром и перед сном — по разу, в свой час, словами из словаря; опоздала на два часа — молчит", async () => {
  reset();
  // Города хозяина она не знает — фаджр не посчитать, утро в запасные шесть.
  let now = at("2026-11-18T02:30:00Z"); // 05:30 по Москве
  const h = heart(ON, { now: () => now });
  await h.tick({});
  assert.equal(toOwner().length, 0, "раньше времени не пишет");
  now = at("2026-11-18T03:05:00Z"); // 06:05
  await h.tick({});
  assert.equal(toOwner().length, 1);
  assert.ok(MORNING.some(line => toOwner()[0].text.startsWith(line.split("X")[0].slice(0, 12))), `утренняя строка из словаря: ${toOwner()[0].text}`);
  assert.match(toOwner()[0].text, /хозяин/iu);
  assert.doesNotMatch(toOwner()[0].text, /[{}]/u, "переменные подставлены");
  await h.tick({});
  now += 30 * 60_000;
  await h.tick({});
  assert.equal(toOwner().length, 1, "второй раз за утро не пишет");
  assert.equal(chats().length, 0, "модель не тратится");

  now = at("2026-11-18T20:10:00Z"); // 23:10
  await h.tick({});
  assert.equal(toOwner().length, 2);
  assert.ok(NIGHT.includes(toOwner()[1].text), `вечерняя строка из словаря: ${toOwner()[1].text}`);
  now = at("2026-11-18T21:30:00Z"); // 00:30 следующего дня — та же ночь
  await h.tick({});
  assert.equal(toOwner().length, 2, "ночь одна — и слова одни");

  // Будильник молчал до половины одиннадцатого: утро пропущено, вечером — снова пишет.
  now = at("2026-11-19T07:35:00Z");
  await h.tick({});
  assert.equal(toOwner().length, 2);
  // Через полночь: в 23:00 будильник молчал, в 00:40 — ещё уместно.
  now = at("2026-11-19T21:40:00Z");
  await h.tick({});
  assert.equal(toOwner().length, 3);
  assert.ok(NIGHT.includes(toOwner()[2].text));

  // Сказанное остаётся в переписке: ответ хозяина модель поймёт.
  sdk().fetchQueue.push(says("И вам, хозяин."));
  now += 60_000;
  await h.onMessage(own("а ты сама-то отдыхаешь хоть иногда, расскажи подробно"), KEY);
  const history = JSON.parse(chats().at(-1).options.body).messages.map(item => item.content).join("\n");
  assert.ok(history.includes(toOwner()[2].text), "её вечерние слова есть в истории");
});

test("не повторяет сказанное: с утра уже говорили, «спокойной ночи» он сказал сам", async () => {
  reset();
  let now = at("2026-11-18T02:20:00Z"); // 05:20 — хозяин уже пишет
  const h = heart(ON, { now: () => now });
  await h.onMessage(own("привет"), KEY);
  const before = toOwner().length;
  now = at("2026-11-18T03:10:00Z"); // 06:10
  await h.tick({});
  assert.equal(toOwner().length, before, "уже разговаривали утром — «доброе утро» вдогонку не шлёт");

  now = at("2026-11-18T19:50:00Z"); // 22:50
  await h.onMessage(own("спокойной ночи"), KEY);
  const after = toOwner().length;
  now = at("2026-11-18T20:15:00Z");
  await h.tick({});
  assert.equal(toOwner().length, after, "он уже попрощался на ночь");
});

test("время и выключатель — словами хозяина; другим она первой не пишет и настройку от них не берёт", async () => {
  reset();
  let now = at("2026-11-18T09:00:00Z");
  const h = heart(ON, { now: () => now });
  await h.onMessage(own("желай доброго утра в 6:30"), KEY);
  assert.match(last(OWNER), /Хорошо, хозяин: доброе утро — в 06:30; спокойной ночи — в 23:00\./u);
  await h.onMessage(own("желай спокойной ночи в 0:30"), KEY);
  await h.onMessage(own("когда ты пишешь первой?"), KEY);
  assert.match(last(OWNER), /доброе утро — в 06:30; спокойной ночи — в 00:30/u);
  const count = toOwner().length;
  now = at("2026-11-19T03:40:00Z"); // 06:40
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "в новый час — пишет");
  now = at("2026-11-19T05:10:00Z"); // 08:10 — второго утра за день нет
  await h.tick({});
  assert.equal(toOwner().length, count + 1);

  await h.onMessage(own("не пиши по утрам"), KEY);
  assert.match(last(OWNER), /по утрам не пишу; спокойной ночи — в 00:30/u);
  await h.onMessage(own("не пиши первой"), KEY);
  assert.match(last(OWNER), /первой писать не буду/u);
  const quiet = toOwner().length;
  for (const moment of ["2026-11-20T03:40:00Z", "2026-11-20T21:40:00Z"]) { now = at(moment); await h.tick({}); }
  assert.equal(toOwner().length, quiet, "выключено — молчит");
  await h.onMessage(own("пиши первой"), KEY);
  assert.match(last(OWNER), /доброе утро — в 06:30; спокойной ночи — в 00:30/u);

  // Посторонний: настройка привета — не его. С 0.49.0 она может написать первой и гостю — о событии своего дня;
  // его «не пиши первой» она слышит и больше ему не пишет (отметка — в записи его комнаты), а привет хозяину не тронут.
  await h.onMessage(message("не пиши первой"), KEY);
  // (Реплик у гостя две, выбирается любая: проверка принимает обе.)
  assert.match(last(), /Первой писать не буду|Больше первой не пишу/u);
  assert.equal(JSON.parse(sdk().kv.get("heart:room:5")).mute, true);
  assert.equal(JSON.parse(sdk().kv.get(GREET_KEY)).morningOff, false);

  // Выключено настройкой сборки или нет словаря — не пишет вовсе.
  for (const config of [{ PHRASES: true, GREET: false }, { PHRASES: false, GREET: true }]) {
    reset();
    now = at("2026-11-18T03:05:00Z");
    const off = heart(config, { now: () => now });
    await off.tick({});
    assert.equal(toOwner().length, 0);
  }
});

// ── утро на фаджр ────────────────────────────────────────────────────────
const utc = (text) => new Date(text).toISOString().slice(0, 16);
const moscow = () => source("geocoding-api.open-meteo.com", { results: [{ name: "Москва", country: "Россия", admin1: "Москва", latitude: 55.7558, longitude: 37.6173, timezone: "Europe/Moscow", feature_code: "PPLC" }] });

test("фаджр по солнцу: сверено с открытой библиотекой расчёта намаза — расхождение меньше двух минут", () => {
  // Эталон — пакет adhan 4.4.6 (правило высоких широт «угол сумерек», без округления): место, дата, угол → фаджр и восход, UTC.
  const rows = [
    ["Мекка", 21.4225, 39.8262, 2026, 3, 1, 18.5, "2026-03-01T02:25Z", "2026-03-01T03:41Z", false],
    ["Москва", 55.7558, 37.6173, 2026, 11, 14, 18, "2026-11-14T02:52Z", "2026-11-14T05:02Z", false],
    ["Москва", 55.7558, 37.6173, 2026, 11, 14, 16, "2026-11-14T03:06Z", "2026-11-14T05:02Z", false],
    ["Казань", 55.7887, 49.1221, 2026, 1, 15, 16, "2026-01-15T03:02Z", "2026-01-15T05:03Z", false],
    ["Амстердам", 52.3676, 4.9041, 2026, 11, 14, 18, "2026-11-14T05:00Z", "2026-11-14T06:59Z", false],
    ["Амстердам", 52.3676, 4.9041, 2026, 6, 21, 18, "2026-06-21T01:08Z", "2026-06-21T03:18Z", true],
    ["Джакарта", -6.2088, 106.8456, 2026, 7, 7, 18, "2026-07-06T21:49Z", "2026-07-06T23:04Z", false],
    ["Нью-Йорк", 40.7128, -74.006, 2026, 12, 25, 15, "2026-12-25T10:56Z", "2026-12-25T12:18Z", false],
    ["Владивосток", 43.1155, 131.8855, 2026, 4, 10, 18, "2026-04-09T18:59Z", "2026-04-09T20:39Z", false],
    ["Гонолулу", 21.3069, -157.8583, 2026, 9, 9, 18, "2026-09-09T15:02Z", "2026-09-09T16:17Z", false],
    ["Санкт-Петербург", 59.9311, 30.3609, 2026, 6, 1, 16, "2026-05-31T23:17Z", "2026-06-01T00:48Z", true],
    ["Кейптаун", -33.9249, 18.4241, 2027, 2, 2, 18, "2027-02-02T02:34Z", "2027-02-02T04:08Z", false],
  ];
  for (const [name, latitude, longitude, y, m, d, angle, fajr, sunrise, adjusted] of rows) {
    const got = fajrOn({ y, m, d, latitude, longitude, angle });
    assert.ok(got, name);
    assert.ok(Math.abs(got.fajr - Date.parse(fajr.replace("Z", ":00Z"))) < 120_000, `${name}: фаджр ${utc(got.fajr)} против ${fajr}`);
    assert.ok(Math.abs(got.sunrise - Date.parse(sunrise.replace("Z", ":00Z"))) < 120_000, `${name}: восход ${utc(got.sunrise)} против ${sunrise}`);
    assert.equal(got.adjusted, adjusted, `${name}: белые ночи — долей ночи`);
  }
  // За полярным кругом в солнцестояние восхода нет — и расчёта нет; негодные числа — тоже.
  assert.equal(fajrOn({ y: 2026, m: 6, d: 21, latitude: 69.6, longitude: 18.9 }), null);
  assert.equal(fajrOn({ y: 2026, m: 12, d: 21, latitude: 69.6, longitude: 18.9 }), null);
  assert.equal(fajrOn({ y: 2026, m: 6, d: 21, latitude: 91, longitude: 0 }), null);
  assert.equal(fajrOn({ y: 2026, m: 6, d: 21, latitude: 50, longitude: 10, angle: 40 }), null);
  assert.equal(fajrOn({ y: 2026, m: 6, d: 21, latitude: "x", longitude: 10 }), null);
  // Фаджр всегда раньше восхода, в любой день года и на любой широте, где восход есть.
  for (const latitude of [-60, -35, 0, 25, 45, 56, 64]) for (let day = 1; day <= 365; day += 9) {
    const date = new Date(Date.UTC(2026, 0, day));
    const got = fajrOn({ y: 2026, m: date.getUTCMonth() + 1, d: date.getUTCDate(), latitude, longitude: 30 });
    assert.ok(got && got.fajr < got.sunrise && got.sunrise - got.fajr < 5 * HOUR, `${latitude}° день ${day}`);
  }
});

test("слова о фаджре: спросить время, сменить угол или общину; чужие фразы — мимо", () => {
  const cases = {
    "когда фаджр": { show: true, tomorrow: false }, "Во сколько сегодня фаджр?": { show: true, tomorrow: false },
    "во сколько завтра фаджр": { show: true, tomorrow: true }, "когда фаджр завтра": { show: true, tomorrow: true },
    "время фаджра": { show: true, tomorrow: false }, "когда начинается утренний намаз": { show: true, tomorrow: false },
    "фаджр": { show: true, tomorrow: false }, "а когда у нас фаджр": { show: true, tomorrow: false },
    "угол фаджра 16": { angle: 16 }, "фаджр по 16 градусам": { angle: 16 }, "считай фаджр по углу 19,5": { angle: 19.5 },
    "считай фаджр по ДУМ": { method: "russia", angle: 16 }, "фаджр по Турции": { method: "turkey", angle: 18 },
    "считай фаджр как в Египте": { method: "egypt", angle: 19.5 }, "фаджр по исна": { method: "isna", angle: 15 },
    "как ты считаешь фаджр?": { methods: true },
  };
  for (const [said, want] of Object.entries(cases)) assert.deepEqual(parseFajr(said), want, said);
  for (const said of ["привет", "доброе утро", "я проспал фаджр", "фаджр по 90 градусам", "расскажи про фаджр подробно, что это за намаз",
    "утренний намаз я уже прочитал", "считай фаджр по настроению", "когда рассвет", "фаджр по 3"]) assert.equal(parseFajr(said), null, said);
  assert.ok(FAJR_METHODS.every(item => item.angle >= 15 && item.angle <= 19.5));
});

test("утро на фаджр: город хозяина известен — пишет с началом рассвета, а не в шесть", async () => {
  reset();
  moscow();
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  await h.onMessage(own("мой город — Москва"), KEY);
  assert.match(last(OWNER), /Запомнила: ваш город — Москва/u);
  await h.onMessage(own("когда ты пишешь первой?"), KEY);
  // 13 ноября в Москве фаджр (18°) — около 05:50.
  assert.match(last(OWNER), /доброе утро — на фаджр \(сегодня он в 05:5\d, Москва\); спокойной ночи — в 23:00/u);
  const count = toOwner().length;

  // 14 ноября фаджр в Москве — 05:52 (02:52 UTC). В 05:45 — рано; в шесть по часам уже не ждёт.
  now = at("2026-11-14T02:45:00Z");
  await h.tick({});
  assert.equal(toOwner().length, count, "до фаджра молчит");
  now = at("2026-11-14T02:54:00Z"); // 05:54
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "с началом фаджра — пишет");
  assert.ok(MORNING.some(line => toOwner().at(-1).text.startsWith(line.split("X")[0].slice(0, 12))), toOwner().at(-1).text);
  assert.doesNotMatch(toOwner().at(-1).text, /фаджр|намаз/iu, "о времени молитвы она не объявляет: это приветствие");
  now = at("2026-11-14T03:10:00Z"); // 06:10
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "второй раз за утро не пишет");
  assert.equal(chats().length, 0);
  // Координаты лежат рядом с настройкой: будильник в справочник больше не ходит.
  assert.equal(JSON.parse(sdk().kv.get(GREET_KEY)).spot.city, "Москва");
  const lookups = sdk().sourceFetches.filter(item => item.url.includes("geocoding")).length;
  now = at("2026-11-15T02:56:00Z");
  await h.tick({});
  assert.equal(sdk().sourceFetches.filter(item => item.url.includes("geocoding")).length, lookups);
  assert.equal(toOwner().length, count + 2, "и на следующий день — по фаджру");

  // Назвал час — пишет по часам; «на фаджр» — возвращает расчёт.
  await h.onMessage(own("желай доброго утра в 7:30"), KEY);
  assert.match(last(OWNER), /доброе утро — в 07:30; спокойной ночи — в 23:00/u);
  const fixed = toOwner().length;
  now = at("2026-11-16T02:58:00Z"); // 05:58 — фаджр уже был, но час назначен другой
  await h.tick({});
  assert.equal(toOwner().length, fixed);
  await h.onMessage(own("желай доброго утра на фаджр"), KEY);
  assert.match(last(OWNER), /доброе утро — на фаджр \(сегодня он в 05:5\d, Москва\)/u);
});

test("поправка фаджра хозяина сдвигает и утреннее приветствие: оно идёт за тем же временем, что названо в списке намазов", async () => {
  reset();
  moscow();
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  await h.onMessage(own("мой город — Москва"), KEY);
  await h.onMessage(own("поправка фаджра +10"), KEY);
  assert.match(last(OWNER), /^Хорошо, хозяин: фаджр — на 10 мин позже расчёта\./u);
  await h.onMessage(own("когда ты пишешь первой?"), KEY);
  assert.match(last(OWNER), /доброе утро — на фаджр \(сегодня он в 06:0\d, Москва\)/u);
  const count = toOwner().length;
  // 14 ноября расчётный фаджр — 05:52; с поправкой — 06:02.
  now = at("2026-11-14T02:54:00Z"); // 05:54
  await h.tick({});
  assert.equal(toOwner().length, count, "по расчёту уже пора, но поправка — десять минут");
  now = at("2026-11-14T03:03:00Z"); // 06:03
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "пишет по времени с поправкой");
  assert.equal(chats().length, 0);
});

test("«когда фаджр?»: время для города человека, с оговоркой; без города — просит город; угол меняет только хозяин", async () => {
  reset();
  moscow();
  const now = at("2026-11-14T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  await h.onMessage(message("когда фаджр?"), KEY);
  assert.match(last(), /мне нужен ваш город\. Скажите: «я живу в Казани»/u);
  await h.onMessage(message("мой город — Москва"), KEY);
  await h.onMessage(message("когда фаджр?"), KEY);
  assert.match(last(), /^Фаджр сегодня — в 05:52, восход — в 08:02 \(Москва, угол 18°\)\. Это мой расчёт по солнцу, а не расписание мечети/u);
  await h.onMessage(message("во сколько завтра фаджр"), KEY);
  assert.match(last(), /^Фаджр завтра — в 05:5\d/u);
  await h.onMessage(message("угол фаджра 16"), KEY);
  assert.equal(last(), "Угол для расчёта выбирает хозяин — и в личке.");

  await h.onMessage(own("мой город — Москва"), KEY);
  await h.onMessage(own("считай фаджр по ДУМ"), KEY);
  assert.match(last(OWNER), /^Хорошо, хозяин: фаджр считаю по углу 16° \(ДУМ России\)\. Фаджр сегодня — в 06:06/u);
  await h.onMessage(message("когда фаджр"), KEY);
  assert.match(last(), /в 06:06.*угол 16°/u, "угол хозяина — для всех");
  await h.onMessage(own("как ты считаешь фаджр?"), KEY);
  assert.match(last(OWNER), /на 16° \(ДУМ России\) ниже горизонта.*Всемирная исламская лига — 18°.*Сменить — «считай фаджр по ДУМ»/u);
  assert.equal(chats().length, 0, "модель не тратится");
});

test("в «добром утре» — строка о погоде в городе хозяина и круглый день знакомства; данных нет — без строки", async () => {
  const forecast = {
    current: { temperature_2m: 4.6, apparent_temperature: 1.2, weather_code: 61, wind_speed_10m: 5.2 },
    daily: { temperature_2m_max: [6.1, 3.4, 1.2], temperature_2m_min: [1.9, -0.6, -3.1], weather_code: [61, 3, 71], precipitation_probability_max: [80, 10, 55] },
  };
  reset();
  moscow();
  source("api.open-meteo.com/v1/forecast", forecast);
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  await h.onMessage(own("мой город — Москва"), KEY);
  now = at("2026-11-14T02:54:00Z"); // 05:54 — фаджр начался
  await h.tick({});
  const [first, ...rest] = toOwner().at(-1).text.split("\n");
  assert.ok(MORNING.some(line => first.startsWith(line.split("X")[0].slice(0, 12))), first);
  assert.deepEqual(rest, ["Сегодня: от +2° до +6°, небольшой дождь, осадки — 80%."]);
  assert.equal(chats().length, 0, "модель не тратится");

  // Сотый день знакомства — утром, если отдельные открытки выключены.
  reset();
  moscow();
  now = at("2026-08-06T09:00:00Z");
  const long = heart({ ...ON, SOURCES: true }, { now: () => now });
  await long.onMessage(own("мой город — Москва"), KEY);
  sdk().kv.set("heart:holidays:v1", JSON.stringify({ cards: false }));
  now = at("2026-11-14T02:54:00Z"); // ровно сто дней спустя, утро
  await long.tick({});
  assert.deepEqual(toOwner().at(-1).text.split("\n").slice(1), ["Сегодня 100-й день, как мы знакомы."]);

  // «Спокойной ночи» — без погоды и дат.
  now = at("2026-11-14T20:10:00Z");
  await long.tick({});
  assert.ok(NIGHT.includes(toOwner().at(-1).text));
});

test("на фаджр она здоровается, даже если ночью говорили; молчит — только если он уже написал после рассвета", async () => {
  reset();
  moscow();
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  await h.onMessage(own("мой город — Москва"), KEY);
  // Ночной разговор в 04:30 — за полтора часа до фаджра (05:52): по часам это было бы «уже говорили».
  now = at("2026-11-14T01:30:00Z");
  await h.onMessage(own("привет"), KEY);
  const before = toOwner().length;
  now = at("2026-11-14T02:54:00Z");
  await h.tick({});
  assert.equal(toOwner().length, before + 1, "с началом фаджра — пишет");

  // На следующий день он сам написал уже после начала фаджра — вдогонку она не здоровается.
  now = at("2026-11-15T02:55:00Z"); // 05:55, фаджр — 05:53
  await h.onMessage(own("привет"), KEY);
  const count = toOwner().length;
  now = at("2026-11-15T02:58:00Z");
  await h.tick({});
  assert.equal(toOwner().length, count);
});

// ── настроение меняет поведение ──────────────────────────────────────────
/** Человек, у которого в этот час нужное настроение: зерно зависит от его номера. */
const someone = (moment, mood, extra = {}) => {
  for (let id = 100; id < 400; id += 1) if (moodOf({ now: moment, timeZone: "Europe/Moscow", userId: id, ...extra }).mood === mood) return id;
  throw new Error(`не нашлось человека с настроением «${mood}»`);
};
/** Случайность с зерном: одна и та же последовательность для сравнения. */
const seeded = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

test("настроение → поведение: виды и подсказки модели", () => {
  assert.equal(behaviourOf("ворчливое").kind, "short");
  assert.equal(behaviourOf("сонное").kind, "short");
  assert.equal(behaviourOf("игривое").kind, "playful");
  assert.equal(behaviourOf("мечтательное").kind, "soft");
  assert.equal(behaviourOf("разговорчивое").kind, "chatty");
  assert.deepEqual(behaviourOf("деловое"), { kind: "plain", hint: "" });
  assert.match(behaviourOf("уставшее").hint, /короче обычного/u);
  assert.match(behaviourOf("хулиганское").hint, /шутить и поддразнивать/u);
});

test("сонная и ворчливая отвечают короче; модели говорится то же", async () => {
  const night = at("2026-11-17T23:30:00Z"); // 02:30 по Москве
  const noon = at("2026-11-18T09:00:00Z");
  const sleepy = someone(night, "сонное");
  const plain = someone(noon, "деловое");
  const total = async (moment, id) => {
    let sum = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      reset();
      const h = heart({ PHRASES: true }, { now: () => moment, random: seeded(seed) });
      await h.onMessage(message("что делаешь", { id }), KEY);
      sum += last(id).length;
    }
    return sum;
  };
  const [short, usual] = [await total(night, sleepy), await total(noon, plain)];
  assert.ok(short < usual, `сонная в сумме короче: ${short} против ${usual}`);

  reset();
  const h = heart({ PHRASES: true }, { now: () => night });
  sdk().fetchQueue.push(says("Мм."));
  await h.onMessage(message("объясни в двух словах, почему ночью тихо", { id: sleepy }), KEY);
  assert.match(system(), /Настроение: сонное/u);
  assert.match(system(), /Сейчас отвечай короче обычного и чуть суше/u);
  sdk().fetchQueue.push(says("Да."));
  const calm = heart({ PHRASES: true }, { now: () => noon });
  await calm.onMessage(message("объясни в двух словах, почему днём шумно", { id: plain }), KEY);
  assert.doesNotMatch(system(), /Сейчас отвечай короче|Сейчас можно шутить/u, "обычное настроение — без добавки");
});

test("игривая поддразнит вдогонку — не всегда, не на прощание и не к серьёзному", async () => {
  const friday = at("2026-11-20T13:30:00Z"); // пятница, 16:30
  const id = someone(friday, "игривое");
  const tails = book.pool("+настроение:игривое", { formal: true });
  const ask = async (text, roll) => {
    reset();
    const h = heart({ PHRASES: true }, { now: () => friday, random: () => roll });
    await h.onMessage(message(text, { id }), KEY);
    return last(id);
  };
  const teased = await ask("где ты живешь", 0.1);
  assert.ok(tails.some(tail => teased.endsWith(` ${tail}`)), `в ответ добавлена игривая строка: ${teased}`);
  const calm = await ask("где ты живешь", 0.9);
  assert.ok(!tails.some(tail => calm.endsWith(` ${tail}`)), "чаще — без добавки");
  const bye = await ask("пока", 0.1);
  assert.ok(!tails.some(tail => bye.endsWith(` ${tail}`)), "на прощание не дразнит");
  const grave = await ask("не хочу жить", 0.1);
  assert.match(grave, /112/u);
  assert.ok(!tails.some(tail => grave.endsWith(` ${tail}`)), "к серьёзному — ничего вдогонку");
});

test("одновременно: будильник ударил дважды — привет один; настройка хозяина и отметка будильника не стирают друг друга", async () => {
  // Запись «писать первой» правят и слова хозяина, и будильник. Раньше каждый писал поверх того,
  // что прочёл сам: два удара будильника здоровались оба, а отметка могла стереть настройку.
  reset();
  let now = at("2026-11-18T03:05:00Z"); // 06:05 по Москве: час утреннего привета
  const h = heart(ON, { now: () => now });
  await Promise.all([h.tick({}), h.tick({})]);
  assert.equal(toOwner().length, 1, "два удара будильника — одно «доброе утро»");

  // Настройки хозяина разом — и удар будильника в вечерний час: легло всё.
  now = at("2026-11-18T20:10:00Z"); // 23:10
  await Promise.all([
    h.tick({}),
    h.onMessage(own("считай аср по ханафитской школе"), KEY),
    h.onMessage(own("Рамадан на день позже"), KEY),
    h.onMessage(own("магриб на 3 минуты позже"), KEY),
    h.tick({}),
  ]);
  const kept = JSON.parse(sdk().kv.get(GREET_KEY));
  assert.equal(kept.asr, 2, "школа асра");
  assert.equal(kept.ramadan?.shift, 1, "поправка Рамадана");
  assert.deepEqual(kept.shift, { maghrib: 3 }, "поправка магриба");
  assert.equal(kept.m, "2026-11-18", "утренняя отметка цела");
  assert.equal(kept.n, "2026-11-18", "вечерняя отметка легла");
  assert.equal(toOwner().filter(item => NIGHT.includes(item.text)).length, 1, "и «спокойной ночи» — одно");
});

test("0.58.0, она встаёт к своему «доброму утру», а ночью её будит слово (сообщение 69: «как так получается, что она спит и отвечает»)", async () => {
  reset();
  moscow();
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  const door = (id) => ({ ...KEY, initData: { user: { id, first_name: "Тест" } } });
  const look = async (id = OWNER) => (await h.onRoom({ do: "look" }, door(id))).her;
  const WOKE = book.pool("+разбудили", { formal: true }), UP = book.pool("+комната:разбудили", { formal: true });
  assert.ok(WOKE.length >= 4 && UP.length >= 3);
  await h.onMessage(own("мой город — Москва"), KEY);
  assert.notEqual((await look()).key, "сон");
  await look(5);

  // Час ночи: она спит. Хозяин пишет — просыпается: ответ начинается с этого, в комнате она сидит в кресле сонная.
  now = at("2026-11-13T22:00:00Z");
  assert.equal((await look()).key, "сон");
  let count = toOwner().length;
  await h.onMessage(own("привет"), KEY);
  assert.equal(toOwner().length, count + 1);
  const first = toOwner().at(-1).text;
  assert.ok(WOKE.some(line => first.startsWith(`${line}\n\n`)), first);
  const woken = await look();
  assert.deepEqual([woken.key, woken.pose, woken.face], ["устала", "chair", "drowsy"]);
  assert.ok(UP.includes(woken.line), woken.line);
  // Пишет дальше — она уже не спит: второй раз «я спала» не говорит.
  now += 2 * 60_000;
  await h.onMessage(own("как дела"), KEY);
  assert.ok(!WOKE.some(line => toOwner().at(-1).text.startsWith(line)), toOwner().at(-1).text);
  // Тишина двадцать минут — засыпает снова.
  now += 25 * 60_000;
  assert.equal((await look()).key, "сон");
  // Слово в комнате будит так же: ответ начинается с пробуждения, а страница по `woke` перечитывает рисунок.
  const said = await h.onRoom({ do: "say", text: "привет", id: "word690001" }, door(OWNER));
  assert.equal(said.woke, true);
  assert.ok(WOKE.some(line => said.line.startsWith(`${line} `)), said.line);
  assert.equal((await look()).key, "устала");
  // Тот, кто в комнате не был: ночной ответ прежний — комната ему не тема.
  await h.onMessage(message("привет", { id: 6 }), KEY);
  assert.ok(!WOKE.some(line => last(6).startsWith(line)), last(6));

  // Утро. 14 ноября (суббота) фаджр в Москве — 05:52: до него она спит, с приветом — уже на ногах; у гостя день прежний.
  now = at("2026-11-14T02:40:00Z");
  await h.tick({});
  assert.equal((await look()).key, "сон", "до фаджра спит");
  count = toOwner().length;
  now = at("2026-11-14T02:54:00Z");
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "«доброе утро» ушло");
  const up = await look();
  assert.deepEqual([up.key, up.stage], ["дело", "подъём"]);
  assert.match(up.line, /^Проснулась/u);
  assert.equal((await look(5)).key, "сон", "у гостя она встаёт как раньше — около восьми в выходной");

  // О намазе она напоминает заранее — значит, к этому времени уже не спит: встаёт на столько же раньше.
  now = at("2026-11-14T09:00:00Z");
  await h.onMessage(own("напоминай о намазе за 15 минут"), KEY);
  assert.match(last(OWNER), /о каждом намазе напомню/u);
  now = at("2026-11-15T02:30:00Z"); // 05:30: до фаджра (05:54) — 24 минуты
  assert.equal((await look()).key, "сон");
  now = at("2026-11-15T02:42:00Z"); // 05:42: до фаджра — 12 минут
  count = toOwner().length;
  await h.tick({});
  assert.equal(toOwner().length, count + 1, "напомнила о фаджре");
  assert.match(toOwner().at(-1).text, /фаджр/iu);
  assert.equal((await look()).stage, "подъём", "напоминает уже проснувшаяся");

  // Привет по часам — подъём по тем же часам; привет выключен — её обычное утро.
  now = at("2026-11-15T09:00:00Z");
  await h.onMessage(own("желай доброго утра в 04:40"), KEY);
  await h.onMessage(own("не напоминай о намазе"), KEY);
  now = at("2026-11-16T01:30:00Z"); // 04:30
  assert.equal((await look()).key, "сон");
  now = at("2026-11-16T01:45:00Z"); // 04:45
  assert.equal((await look()).stage, "подъём");
  // 0.60.0. Встала в 04:40 — и Байт уже не спит (до 0.60.0 до шести утра он «спал» и при этом ждал корм): ждёт, потом ест.
  now = at("2026-11-16T02:05:00Z"); // 05:05 — второй шаг подъёма: корм
  const early = await h.onRoom({ do: "look" }, door(OWNER));
  assert.equal(early.her.pose, "feed");
  assert.notEqual(early.cat.key, "спит");
  now = at("2026-11-16T02:22:00Z"); // 05:22 — отошла с метёлкой: он ест из миски
  const eating = await h.onRoom({ do: "look" }, door(OWNER));
  assert.equal(eating.bowl, "full");
  assert.notEqual(eating.cat.key, "спит");
  now = at("2026-11-16T09:00:00Z");
  await h.onMessage(own("не желай доброго утра"), KEY);
  now = at("2026-11-17T01:45:00Z"); // 04:45
  assert.equal((await look()).key, "сон", "привет выключен — встаёт как раньше");
  assert.equal(chats().length, 0, "всё это — без модели");
});

test("0.63.0, ложится в час своего «спокойной ночи» (хвост 209): у хозяина вечер идёт по названному часу, у гостя — как раньше; уснула раньше одиннадцати — слово её будит", async () => {
  reset();
  moscow();
  let now = at("2026-11-13T09:00:00Z");
  const h = heart({ ...ON, SOURCES: true }, { now: () => now });
  const door = (id) => ({ ...KEY, initData: { user: { id, first_name: "Тест" } } });
  const look = async (id = OWNER) => (await h.onRoom({ do: "look" }, door(id))).her;
  const WOKE = book.pool("+разбудили", { formal: true });
  await h.onMessage(own("мой город — Москва"), KEY);
  await look();
  await look(5);
  await h.onMessage(own("желай спокойной ночи в 22:15"), KEY);
  assert.equal(greetSettings(JSON.parse(sdk().kv.get(GREET_KEY))).night, "22:15");
  // 22:10 по Москве: ещё не спит. 22:20: у хозяина спит, у гостя — нет (его день прежний, сон с одиннадцати).
  now = at("2026-11-13T19:10:00Z");
  assert.notEqual((await look()).key, "сон");
  now = at("2026-11-13T19:20:00Z");
  assert.equal((await look()).key, "сон");
  assert.notEqual((await look(5)).key, "сон");
  // Хозяин пишет в 22:25 — она просыпается: до 0.63.0 раньше одиннадцати слово её не будило.
  now = at("2026-11-13T19:25:00Z");
  await h.onMessage(own("привет"), KEY);
  const first = toOwner().at(-1).text;
  assert.ok(WOKE.some(line => first.startsWith(`${line}\n\n`)), first);
  assert.equal((await look()).key, "устала");
  // Час за полночь (0.72.4, хвост): «в 0:30» — это ночь, а не полвторого пополудни. Она ложится после полуночи.
  now = at("2026-11-14T09:00:00Z");
  await h.onMessage(own("желай спокойной ночи в 0:30"), KEY);
  now = at("2026-11-14T19:40:00Z");
  assert.notEqual((await look()).key, "сон", "22:40 — ещё не спит");
  now = at("2026-11-14T20:10:00Z");
  assert.notEqual((await look()).key, "сон", "23:10 — ещё не спит: названа половина первого");
  now = at("2026-11-14T23:40:00Z");
  assert.equal((await look()).key, "сон", "00:40 — спит: названа половина первого");
  // Привет на ночь выключен — тоже в одиннадцать, даже если час был назван.
  now = at("2026-11-15T09:00:00Z");
  await h.onMessage(own("желай спокойной ночи в 22:15"), KEY);
  await h.onMessage(own("не желай спокойной ночи"), KEY);
  now = at("2026-11-15T19:40:00Z");
  assert.notEqual((await look()).key, "сон");
  assert.equal(chats().length, 0, "всё это — без модели");
});

test("0.76.11: годовщина один раз — открыткой после девяти или утром при выключенных открытках", async () => {
  for (const cards of [true, false]) {
    reset(); let now = at("2026-11-11T09:00:00Z");
    const h = heart({ ...ON, DRAW: false, FEASTS: false }, { now: () => now });
    await h.onMessage(own("желай доброго утра в 6"), KEY);
    sdk().kv.set("heart:holidays:v1", JSON.stringify({ cards }));
    const count = () => toOwner().filter(item => /Сегодня 7-й день, как мы знакомы/u.test(item.text ?? item.caption ?? "")).length;
    now = at("2026-11-18T03:00:00Z"); await h.tick({});
    assert.equal(count(), cards ? 0 : 1, "с открытками утро оставляет годовщину отдельному поздравлению");
    now = at("2026-11-18T06:00:00Z"); await h.tick({});
    now += 61_000; await h.tick({}); assert.equal(count(), 1, "за день ровно одно поздравление");
  }
});
