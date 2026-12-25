/**
 * «Вы и Аи» — одна карточка и две настройки, которые человек говорит словами.
 *
 * Раньше на этот экран вели шкалы, картинки и анкета: симпатия, доверие,
 * уважение, сцена, уровень. Человеку нужно другое — знать, как его зовут для
 * Аи, сколько вы знакомы и как она к нему относится. Числа остаются внутри:
 * они нужны коду, а не разговору.
 *
 * Здесь только хранение и разбор фраз. Отношения считает политика, текст
 * карточки собирает сердце — модуль не знает ни модели, ни Telegram.
 */

export const STYLE_KEY = userId => `heart:style:${userId}`;
export const FIRST_KEY = userId => `heart:first:${userId}`;
/** Когда человек писал в последний раз — след, по которому восстанавливается пропавший первый день. */
export const LAST_KEY_OF = userId => `heart:last:${userId}`;

export const LENGTHS = Object.freeze(["кратко", "обычно", "подробно"]);

/** Имя — ярлык для обращения, а не анкета: буквы, цифры, дефис, до 32 знаков. */
export function cleanAddress(value) {
  const name = String(value ?? "").trim().replace(/\s+/gu, " ").replace(/[.,;:!?]+$/u, "");
  if (!name || name.length > 32) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(name)) return null;
  return name;
}

const ADDRESS = /(?:^|[\s,.])(?:зови(?:те)?|называй(?:те)?|обращай(?:ся|тесь)(?:\s+ко\s+мне)?)\s+(?:меня\s+)?(?:как\s+)?([^\n]{1,40})$/iu;

/** «зови меня Алекс», «называй меня просто Лёша» — просьба, а не команда. */
export function addressRequest(text) {
  const match = String(text ?? "").trim().match(ADDRESS);
  if (!match) return null;
  // «зови меня когда хочешь» — это не имя.
  if (/(?:^|\s)(?:когда|если|потом|завтра|сюда|туда|так|всегда|никогда|никак|на\s+(?:ты|вы))(?=\s|$)/iu.test(match[1])) return null;
  // «Зови меня по имени», «называй как хочешь» — не имя: раньше она отвечала «буду обращаться к вам „по имени“».
  if (/^(?:просто\s+)?(?:по\s+имени|по-другому|по\s+другому|иначе|(?:как\s+)?хоче(?:шь|те)|(?:как\s+)?угодно|как-нибудь|нормально|по-человечески|ласково|нежно|уважительно|проще|правильно|по-простому)$/iu.test(match[1].trim().replace(/[.,;:!?]+$/u, ""))) return null;
  return cleanAddress(match[1].replace(/^(?:просто|пожалуйста)\s+/iu, ""));
}

/** После «меня зовут» это не имя: «меня зовут на свадьбу», «меня зовут обедать». */
const NOT_INTRO = /^(?:на|в|во|к|ко|и|а|не|все|всех|друзья|домой|гулять|обедать|ужинать|есть|пить|играть|работать|туда|сюда|так|как|когда|просто|тоже|уже|опять|снова|сегодня|завтра|вчера|обратно|назад|замуж|с|со|никак|по)$/u;
const INTRO = /^(?:(?:привет|здравствуй(?:те)?|кстати|а|ну|аи)[,!.\s]+)*(?:меня\s+зовут|мо[её]\s+имя(?:\s*[—–-])?|зовут\s+меня)\s+(?:просто\s+)?([\p{L}][\p{L}-]{1,24})$/iu;
// То же другим порядком слов: «меня Айдина зовут», «Айдина меня зовут».
const INTRO_TURNED = /^(?:(?:привет|здравствуй(?:те)?|кстати|а|ну|аи)[,!.\s]+)*(?:меня\s+([\p{L}][\p{L}-]{1,24})\s+зовут|([\p{L}][\p{L}-]{1,24})\s+меня\s+зовут)$/iu;

/**
 * «Меня зовут Айдина» — знакомство целиком, без других слов: имя или null.
 * 16.11.2026 такая фраза ушла модели, а имя осталось вопросом «запомнить?» после ответа:
 * человек представился — и не был услышан.
 */
export function introRequest(text) {
  const line = String(text ?? "").trim().replace(/\s+/gu, " ").replace(/[.!…)]+$/u, "");
  if (!line || line.length > 60) return null;
  const match = line.match(INTRO);
  const turned = match ? null : line.match(INTRO_TURNED);
  const name = match ? match[1] : turned ? (turned[1] ?? turned[2]) : "";
  if (!name || NOT_INTRO.test(name.toLowerCase().replace(/ё/gu, "е")) || (turned && NOT_A_NAME.test(name.toLowerCase().replace(/ё/gu, "е")))) return null;
  return cleanAddress(`${name[0].toUpperCase()}${name.slice(1)}`);
}

const WHO_AM_I = /^(?:(?:а|ну|и|аи)[,\s]+)*(?:как\s+меня\s+зовут|как\s+мо[её]\s+имя|какое\s+у\s+меня\s+имя|(?:ты\s+)?(?:помнишь|знаешь|запомнила|не\s+забыла),?\s+как\s+меня\s+зовут|(?:ты\s+)?(?:помнишь|знаешь|запомнила)\s+мо[её]\s+имя|как\s+ты\s+меня\s+(?:называешь|зов[её]шь)|как\s+ты\s+ко\s+мне\s+обращаешься|кто\s+я(?:\s+так(?:ой|ая))?|(?:ты\s+)?знаешь,?\s+кто\s+я(?:\s+так(?:ой|ая))?|назови\s+мо[её]\s+имя|скажи\s+мо[её]\s+имя)$/iu;
const BY_NAME = /^(?:(?:пожалуйста|ну|аи)[,\s]+)*(?:(?:зови|называй)(?:те)?\s+меня\s+(?:просто\s+)?по\s+имени|обращай(?:ся|тесь)\s+(?:ко\s+мне\s+)?(?:просто\s+)?по\s+имени)$/iu;
/**
 * «Где я живу?», «ты знаешь, где я живу?», «какой у меня город?» — о доме, а не о ней (0.74.0).
 *
 * 07.12.2026 владелец написал «где я живу» — и это ушло модели: она ответила «не обладаю сведениями о вашем месте
 * жительства», хотя город знала и держала в настройках (`settings.city`) с самого первого «я живу в …». Спрашивать
 * надо не модель: ответ у неё уже есть. См. `cityQuestion`.
 */
const WHERE_I_LIVE = /^(?:(?:а|ну|и|аи)[,\s]+)*(?:а\s+)?(?:где\s+(?:же\s+)?я\s+(?:живу|обитаю|нахожусь|прописан[а]?)|(?:ты\s+)?(?:знаешь|помнишь|запомнила|не\s+забыла),?\s+где\s+я\s+живу|в\s+каком\s+(?:я\s+)?городе\s+я\s+(?:живу|обитаю)|какой\s+(?:у\s+меня\s+)?город|(?:ты\s+)?(?:знаешь|помнишь),?\s+(?:в\s+каком\s+я\s+городе|какой\s+у\s+меня\s+город))(?:\s+(?:сейчас|вообще|живёшь|живешь))*$/iu;
/**
 * «Как меня зовут?», «ты знаешь, кто я?» → "who"; «зови меня по имени» → "by";
 * «где я живу?» → "where"; иначе null.
 * Ответ — из того, что человек сам о себе сказал: имя-обращение и город. Модель их могла и выдумать.
 */
export function nameQuestion(text) {
  const line = String(text ?? "").trim().toLowerCase().replace(/\s+/gu, " ").replace(/[.!?…)]+$/u, "");
  if (!line || line.length > 60) return null;
  if (WHO_AM_I.test(line)) return "who";
  if (BY_NAME.test(line)) return "by";
  return WHERE_I_LIVE.test(line) ? "where" : null;
}

/** Она спрашивает имя: «как вас зовут?», «как к вам обращаться?», «скажите „меня зовут …“». */
export const ASKS_NAME = /как\s+(?:вас|тебя)\s+зовут|(?:вас|тебя)\s+как\s+зовут|как\s+(?:мне\s+)?к\s+(?:вам|тебе)\s+обращаться|как\s+(?:мне\s+)?(?:вас|тебя)\s+(?:называть|звать)|[«"]меня\s+зовут\s*…[»"]|[«"]зови(?:те)?\s+меня\s*…[»"]|как\s+(?:ваше|твое|твоё)\s+имя/iu;
/** Одним словом на её вопрос об имени отвечают и не именем: «потом», «неважно», «зачем». */
const NOT_A_NAME = /^(?:да|нет|неа|не|ага|угу|ок|окей|оке|ладно|хорошо|понятно|ясно|потом|позже|никак|неважно|зачем|почему|что|чего|как|кто|где|когда|привет|пока|спасибо|отстань|хм|ну|эм|секрет|тайна|угадай|сама|сам|никто|никого|аноним|инкогнито|всё|все|так|это|тут|здесь|там|знаю|незнаю|хозяин|хозяйка|человек|друг|подруга|гость|аи|бот|она|он|мы|вы|ты|я|имя|просто|можно|зови|зовите|называй|называйте|меня|мне|давай|стоп|хватит|дальше|ещё|еще|снова|опять|тоже|уже|нормально|плохо|отлично|супер|класс|круто|жаль|увы|ой|ах|эх|ого|вау|лол|кек|хаха|ахах|блин|черт|фу|фиг|нафиг|пофиг|забей|забудь|нету|нечего|ничего|нисколько|нигде|никогда|часто|редко|иногда|обычно|всегда|давно|теперь|сейчас|щас|везде|дома|куда|занят|занята|некогда|подожди|минуту|секунду|думаю|подумаю|скажу|лень|хз|мб|спс|пж|алло|ау|эй|стой|погоди|момент|зря|мимо|дальше|пропусти|пропустим|отмена|выход|назад|меню|старт|помощь|тест|проверка)$/u;
const NAME_REPLY = /^(?:(?:можно\s+)?просто\s+|зови(?:те)?\s+|называй(?:те)?\s+|имя\s+)?([\p{L}][\p{L}-]{1,20})$/iu;
// «Я Айдина», «это Айдина» — только с большой буквы: «я дома», «я спать» — не имя.
const NAME_REPLY_I = /^(?:я|это|меня)\s+(\p{Lu}[\p{L}-]{1,20})$/u;
/**
 * Ответ одним словом на её вопрос об имени: «Айдина», «просто Айдина», «я Айдина» → имя или null.
 * 17.11.2026: она спросила «как к вам обращаться?», человек ответил «просто Айдина» — и это ушло модели.
 * Годится только сразу после её вопроса: что это ответ на него, решает сердце.
 */
export function nameReply(text) {
  const line = String(text ?? "").trim().replace(/\s+/gu, " ").replace(/[.!…)]+$/u, "");
  if (!line || line.length > 40) return null;
  const match = line.match(NAME_REPLY) ?? line.match(NAME_REPLY_I);
  if (!match || NOT_A_NAME.test(match[1].toLowerCase().replace(/ё/gu, "е"))) return null;
  return cleanAddress(`${match[1][0].toUpperCase()}${match[1].slice(1)}`);
}

/** «Не называй меня так», «не обращайся так» — убрать имя-обращение. Хвост в два слова — оговорка голосового ввода. */
export function addressDrop(text) {
  const line = String(text ?? "").trim().toLowerCase().replace(/ё/gu, "е").replace(/\s+/gu, " ").replace(/[.!…)]+$/u, "");
  if (!line || line.length > 60) return false;
  return /^(?:(?:пожалуйста|ну|аи)[,\s]+)*(?:не\s+(?:надо\s+)?(?:называй(?:те)?|зови(?:те)?|обращай(?:ся|тесь)|называть|звать|обращаться)\s+(?:(?:меня|ко\s+мне)\s+)?(?:так|по\s+имени|этим\s+именем)(?:[,\s]+[а-я\s]{0,20})?|забудь\s+(?:мое\s+)?имя|забудь,?\s+как\s+меня\s+зовут)$/u.test(line);
}

const LENGTH_WORDS = Object.freeze([
  ["кратко", /(?:говори|пиши|отвечай)(?:те)?\s+(?:мне\s+)?(?:кратко|короче|покороче|без\s+воды)|(?:сделай|давай)(?:те)?\s+(?:ответы\s+)?короче/iu],
  ["подробно", /(?:говори|пиши|отвечай)(?:те)?\s+(?:мне\s+)?(?:подробно|подробнее|длиннее|развёрнуто)|(?:сделай|давай)(?:те)?\s+(?:ответы\s+)?(?:подробнее|длиннее)/iu],
  ["обычно", /(?:говори|пиши|отвечай)(?:те)?\s+(?:мне\s+)?(?:как\s+обычно|обычно|нормально)/iu],
]);

/** «говори короче», «пиши подробнее» — пожелание к длине ответа. */
export function lengthRequest(text) {
  const line = String(text ?? "").trim();
  if (!line) return null;
  for (const [length, pattern] of LENGTH_WORDS) if (pattern.test(line)) return length;
  return null;
}

/**
 * «Давай на ты» / «обращайтесь на вы» — просьба о форме обращения. «Ты» —
 * видимый знак близости: оно приходит само, когда отношения потеплели, или
 * по прямой просьбе. Обратно на «вы» можно попросить всегда.
 */
export function formRequest(text) {
  const line = String(text ?? "").trim().toLowerCase().replace(/ё/gu, "е").replace(/[\s.,!?…]+$/u, "");
  if (!line || line.length > 60) return null;
  const ask = "(?:давай(?:те)?|можно|можем|перейдем|перейдемте|говори(?:те)?|обращай(?:ся|тесь)|будем)";
  const match = line.match(new RegExp(`^(?:${ask}\\s+)?(?:(?:со\\s+мной|ко\\s+мне|мне|лучше|перейти|общаться)\\s+)*на\\s+(ты|вы)$`, "u"));
  if (match) return match[1];
  // То же, но по-человечески: «не выкай», «не будь такой вежливой», «говори проще». Хвост — оговорка голосового ввода.
  const lead = "(?:(?:пожалуйста|ну|да|аи)[,\\s]+)*";
  if (new RegExp(`^${lead}(?:не\\s+(?:надо\\s+)?(?:мне\\s+)?вык(?:ай|айте|ать)|хватит\\s+(?:мне\\s+)?выкать|перестань(?:те)?\\s+(?:мне\\s+)?выкать|(?:давай(?:те)?\\s+)?без\\s+(?:этого\\s+|этих\\s+)?(?:вы|выканья|официоза|церемоний)|не\\s+будь\\s+(?:(?:такой|слишком|столь|со\\s+мной)\\s+)*(?:вежлив|официальн|формальн)[а-я]*(?:[,\\s]+[а-я\\s]{0,30})?|не\\s+надо\\s+(?:так\\s+)?(?:вежливо|официально|формально)|(?:говори|общайся|разговаривай|пиши)\\s+(?:со\\s+мной\\s+|мне\\s+)?(?:проще|попроще|по-простому|по\\s+простому|неформально|без\\s+официоза)|(?:можно|давай(?:те)?)\\s+(?:проще|попроще|без\\s+церемоний))$`, "u").test(line)) return "ты";
  if (new RegExp(`^${lead}(?:не\\s+(?:надо\\s+)?(?:мне\\s+)?тык(?:ай|айте|ать)|хватит\\s+(?:мне\\s+)?тыкать|перестань(?:те)?\\s+(?:мне\\s+)?тыкать|без\\s+фамильярност(?:и|ей)|(?:будь|говори|общайся)\\s+(?:со\\s+мной\\s+)?(?:вежливее|повежливее|официальнее|уважительнее)|повежливее)$`, "u").test(line)) return "вы";
  return null;
}

const LAST_KEY = userId => `heart:last:${userId}`;
const DAY_MS = 86_400_000;

export function createPersonal({ store, now = () => Date.now(), dayOf = (at) => new Date(at).toISOString().slice(0, 10) } = {}) {
  async function settings(userId) {
    const value = await store.get(STYLE_KEY(userId));
    return value && typeof value === "object" ? value : {};
  }

  async function save(userId, patch) {
    const before = await settings(userId);
    const next = { ...before, ...patch };
    // Одновременная запись двух настроек не должна затирать одну из них.
    const saved = Object.keys(before).length
      ? await store.compareSet(STYLE_KEY(userId), before, next)
      : await store.setIfAbsent(STYLE_KEY(userId), next);
    if (saved) return { ok: true, settings: next };
    const after = await settings(userId);
    return { ok: Object.keys(after).length > 0, settings: Object.keys(after).length ? after : before };
  }

  async function setAddress(userId, name) {
    const clean = cleanAddress(name);
    if (!clean) return { ok: false, code: "invalid_name" };
    return save(userId, { address: clean });
  }

  /** «Не называй меня так»: имя-обращение убирается, остальные настройки остаются. */
  async function clearAddress(userId) { return save(userId, { address: "" }); }

  async function setLength(userId, length) {
    if (!LENGTHS.includes(length)) return { ok: false, code: "invalid_length" };
    return save(userId, { length });
  }

  async function setForm(userId, form) {
    if (!["ты", "вы"].includes(form)) return { ok: false, code: "invalid_form" };
    return save(userId, { form });
  }

  /**
   * Отметить, что человек пришёл. Возвращает, сколько дней его не было и
   * первый ли это разговор за календарный день: на этом держатся «давно не
   * виделись», шаг отношений и годовщины. Пишет не чаще раза в час.
   */
  async function seen(userId) {
    const at = now();
    const day = dayOf(at);
    const last = await store.get(LAST_KEY(userId));
    const known = Number.isFinite(last?.at);
    const gapDays = known ? Math.max(0, Math.floor((at - last.at) / DAY_MS)) : 0;
    const newDay = !known || last.day !== day;
    if (newDay || at - last.at > 3600_000) await store.set(LAST_KEY(userId), { at, day });
    return { known, gapDays, newDay, day };
  }

  /** Стереть всё личное: имя, длину, форму обращения, первый и последний день. */
  async function wipe(userId) {
    const done = await Promise.all([STYLE_KEY(userId), FIRST_KEY(userId), LAST_KEY(userId)].map(key => store.remove(key)));
    return { ok: done.every(Boolean) };
  }

  /**
   * Сколько дней человек знаком с Аи. Первый день запоминается один раз.
   *
   * 0.74.0, владелец: «новые вещи не появляются больше недели». Часть вины была здесь: `store.get` отдаёт `null` и
   * тогда, когда записи нет, и тогда, когда база не ответила, — а день знакомства молча начинался заново, и вся
   * лестница вещей (а с нею годовщины и «сколько мы знакомы») откатывалась на нулевой день. Теперь так:
   *   • запись читается с проверкой (`getChecked`): «база молчит» — это не «человека впервые вижу», и отвечаем тем,
   *     что есть, ничего не перезаписывая;
   *   • пропал ключ — первый день восстанавливается по следам, которые пишутся каждый разговор и не удаляются:
   *     последняя реплика (`heart:last`) и альбом (`heart:album`). Раньше этих следов нет — тогда уж сегодня;
   *   • найденный день кладётся тем же `setIfAbsent`: две одновременные записи не затирают друг друга.
   */
  async function daysWith(userId) {
    const known = async (key) => {
      if (typeof store.getChecked === "function") {
        const got = await store.getChecked(key).catch(() => ({ ok: false }));
        if (!got?.ok) return { ok: false, value: null };
        return { ok: true, value: got.value };
      }
      const value = await store.get(key).catch(() => null);
      return { ok: true, value };
    };
    const read = await known(FIRST_KEY(userId));
    let first = read.value;
    // База не ответила: день не выдумываем и не переписываем — сколько знаем, столько и говорим.
    if (!read.ok) return { days: 0, at: NaN, unsure: true };
    if (!Number.isFinite(first?.at)) {
      // Пропал ключ: первый день по следам — самая ранняя дата, которую она о нём помнит.
      const [last, album] = await Promise.all([known(LAST_KEY(userId)), known(`heart:album:${userId}`)]);
      // Альбом пишет время каждой картинки: самая ранняя — след первого разговора, если он был.
      const drawn = Array.isArray(album?.value?.items) ? album.value.items.map(item => Number(item?.at)).filter(value => Number.isFinite(value) && value <= now()) : [];
      const marks = [last?.ok ? Number(last.value?.at) : NaN, drawn.length ? Math.min(...drawn) : NaN].filter(value => Number.isFinite(value) && value > 0 && value <= now());
      const started = { at: marks.length ? Math.min(...marks) : now() };
      await store.setIfAbsent(FIRST_KEY(userId), started).catch(() => false);
      const again = await known(FIRST_KEY(userId));
      first = Number.isFinite(again?.value?.at) ? again.value : started;
    }
    const days = Math.floor((now() - first.at) / 86_400_000);
    return { days: Number.isFinite(days) && days > 0 ? days : 0, at: first.at };
  }

  /**
   * Карточка словами. `relationship` — уже готовая фраза от сердца, `facts` —
   * сколько он про себя рассказал. Никаких шкал и никаких чисел, кроме
   * «сколько дней знакомы»: это не оценка человека, а календарь.
   */
  function card({ address = "", days = 0, relationship = "", memories = 0, length = "обычно", formal = true } = {}) {
    const daysLine = days > 0 ? `Мы знакомы ${days} ${daysPhrase(days)}.` : "Мы только начали разговаривать.";
    const nameLine = address
      ? (formal ? `Для меня вы — ${address}.` : `Ты для меня — ${address}.`)
      : (formal ? "Как к вам обращаться, я пока не знаю." : "Как тебя звать, я пока не знаю.");
    const memoryLine = memories > 0
      ? `Я помню о ${formal ? "вас" : "тебе"} ${memories} ${memories === 1 ? "заметку" : memories < 5 ? "заметки" : "заметок"}.`
      : `О ${formal ? "вас" : "тебе"} у меня пока ничего не записано.`;
    return [
      "🤍 Вы и Аи",
      "",
      nameLine,
      daysLine,
      relationship,
      memoryLine,
      "",
      `Отвечаю ${({ кратко: "коротко", обычно: "обычно", подробно: "подробно" })[length] ?? "обычно"}.`,
      "",
      formal
        ? "Скажите словами: «зовите меня …» или «говорите короче» — я запомню. Отношения не настраиваются числами и не покупаются: они складываются из дней и поступков."
        : "Скажи словами: «зови меня …» или «говори короче» — я запомню. Отношения не настраиваются числами и не покупаются: они складываются из дней и поступков.",
    ].filter(line => line !== "").join("\n");
  }

  return Object.freeze({ settings, save, setAddress, clearAddress, setLength, setForm, seen, wipe, daysWith, card });
}

function daysPhrase(days) {
  const tail = days % 100;
  if (tail >= 11 && tail <= 14) return "дней";
  const last = days % 10;
  if (last === 1) return "день";
  if (last >= 2 && last <= 4) return "дня";
  return "дней";
}


// ── Пол и обращение в роде (0.73.0) ─────────────────────────────────────────
// Раньше это был отдельный модуль `person.js`, но модулей у сердца ровно предел — девяносто девять: платформа больше
// сотни не принимает (сторож веса в `tests/upload.test.mjs`). Разбор слов и хранение факта — та же работа, что имя и
// форма обращения, поэтому живут здесь, рядом.

/** Ключ факта о человеке: `{ gender: "м" | "ж" | "", how: "...", at }`. */
export const GENDER_KEY = (userId) => `heart:gender:${userId}`;
/** Сколько раз Аи спрашивала пол: второй вопрос — только после долгой паузы и по делу. */
export const ASKED_KEY = (userId) => `heart:gender:asked:${userId}`;

export const GENDERS = Object.freeze({ m: "м", f: "ж" });

/**
 * Как человек сказал о своём поле. Возвращает `"м"`, `"ж"` или `""`.
 *
 * Только прямые слова о себе, в первом лице: «я парень», «я девушка», «я мужчина», «я женщина», «я мама»,
 * «я папа». Слова о других («мой парень», «её муж») не считаются — это не про него.
 * Отрицание считается тоже: «я не девушка» — это мужчина, а не «неизвестно».
 *
 * Есть слова, которые в русской речи говорят о человеке в любом роде: «я в чёрной куртке», «я ношу очки». Поэтому
 * род берётся не из «я …», а из самого слова: «я мужчина» — мужчина, «я девушка» — девушка, и только явные слова
 * рода. Иначе «я парень в куртке» и «я в тёмной куртке» смешались бы, а «я мать» и «я муж» — тем более.
 */
export function genderSaid(text) {
  const line = String(text ?? "").toLowerCase().replace(/\s+/gu, " ").trim();
  if (!line) return "";
  // Обращение в женском/мужском роде — прямое указание, даже без слова «пол».
  if (/(?:обращайся|говори|пиши|называй)(?:те)?\s+(?:ко\s+мне\s+)?в\s+женском/iu.test(line)) return GENDERS.f;
  if (/(?:обращайся|говори|пиши|называй)(?:те)?\s+(?:ко\s+мне\s+)?в\s+мужском/iu.test(line)) return GENDERS.m;
  // «Девочка» и «сестра» сюда не входят: «я девочка» о себе так не говорят взрослые, а «моя сестра» — про другого.
  // Род берётся из явного слова, а не из «я …»: «я парень в куртке» — мужчина, «я в чёрной куртке» — ничего.
  // «Мама/папа/муж/жена» — только о себе и без второго лица рядом («я мама двоих» — да, «я маме сказал» — нет).
  const self = "(?:^|[\\s,.!—])(?:я|я\\s+же|я\\s+ведь|я\\s+тут)\\s+(?:не\\s+)?";
  const female = new RegExp(`${self}(?:девушка|женщина|мама|мать|жена)(?=$|[\\s,.!?—])(?!\\s+(?:двоих|троих|сказал|сказала))`, "iu");
  const male = new RegExp(`${self}(?:парень|мужчина|папа|отец|муж)(?=$|[\\s,.!?—])(?!\\s+(?:двоих|сказал))`, "iu");
  const isFemale = female.test(line), isMale = male.test(line);
  if (isFemale && isMale) return "";
  // «Я не девушка» — мужчина. Отрицание меняет сторону.
  // «Обращайся в женском роде» — не отрицание: фраза про род разбирается выше и сюда не идёт.
  const denied = /(?:^|[\s,.!—])я\s+(?:же\s+|ведь\s+)?не\s+\S+/u.test(line) && !/(?:обращайся|говори|пиши|называй)(?:те)?\s+(?:ко\s+мне\s+)?в\s+(?:женском|мужском)/iu.test(line);
  if (isFemale) return denied && !male.test(line) ? GENDERS.m : GENDERS.f;
  if (isMale) return denied && !female.test(line) ? GENDERS.f : GENDERS.m;
  return "";
}

/**
 * Поправка («я не он, а она», «не «хозяин», а «хозяйка»»). Возвращает `"м"`, `"ж"` или `""`.
 * Это не то же, что «сказал о себе»: поправка часто приходит без глагола «я», поэтому разбирается отдельно.
 */
export function genderFixed(text) {
  const line = String(text ?? "").toLowerCase().replace(/\s+/gu, " ").trim();
  if (!line) return "";
  // «Не он, а она» и «не в мужском роде» — женское; «не она, а он» — мужское. Отрицания от самой фразы не зависят:
  // «не в женском» — значит, мужчина, и это тот же разбор «не …».
  // Граница слова у кириллицы — не `\b` (он в JavaScript знает только латиницу): после «он» должна стоять не буква.
  const end = "(?=$|[\\s,.!?—«»\"])";
  // Сравнение «не он, а она» — без фразы про род: «в женском роде» — это просьба, а не отрицание.
  const genderTalk = /(?:в\s+(?:женском|мужском)\s+роде)/iu.test(line);
  if (!genderTalk && new RegExp(`не\\s+он${end}[^.!?]{0,24}она${end}`, "iu").test(line)) return GENDERS.f;
  if (!genderTalk && new RegExp(`не\\s+она${end}[^.!?]{0,24}он${end}`, "iu").test(line)) return GENDERS.m;
  // Просьба «говори в женском роде» — уже ответ, а не отрицание: сюда с такими словами не идём.
  if (!genderTalk) {
    if (/не\s+в\s+мужском/iu.test(line)) return GENDERS.f;
    if (/не\s+в\s+женском/iu.test(line)) return GENDERS.m;
  }
  if (/(?<![а-яё])я\s+не\s+(?:мужчина|парень)/iu.test(line)) return GENDERS.f;
  if (/(?<![а-яё])я\s+не\s+(?:женщина|девушка)/iu.test(line)) return GENDERS.m;
  return "";
}

/**
 * Вопрос о поле, когда его не знают. Один раз, коротко и с выходом: «неважно» — тоже ответ, и после него Аи не
 * спрашивает снова.
 */
export function genderQuestion({ formal = true } = {}) {
  return formal
    ? "И ещё одно, чтобы не ошибиться в словах: вы — он или она? Можете не отвечать: тогда буду говорить нейтрально."
    : "И ещё одно, чтобы не ошибиться в словах: ты он или она? Можешь не отвечать: тогда буду говорить нейтрально.";
}

/** «Неважно», «не твоё дело», «без разницы» — ответ, после которого вопрос закрыт навсегда. */
export const GENDER_OFF = /(?:^|[\s,.!—])(?:не\s*важно|неважно|без\s+разницы|не\s+тво[её]\s+дело|не\s+скажу|зачем\s+тебе|какая\s+разница)(?=$|[\s,.!?—])/iu;

/** Как назвать пол словами — для «я так и запишу: вы — она». */
export const genderWord = (gender, { formal = true } = {}) => {
  if (gender === GENDERS.f) return formal ? "вы — она" : "ты — она";
  if (gender === GENDERS.m) return formal ? "вы — он" : "ты — он";
  return "";
};

/**
 * Хранилище факта. `store` — то же хранилище сердца (`get`/`set`/`compareSet`), `now` — часы.
 *
 * Ошибка хранилища не притворяется ответом: `ok: false` — и сердце говорит об этом своими словами, а не «запомнила»
 * в пустоту.
 */
export function createPerson({ store, now = () => Date.now() } = {}) {
  if (!store) throw new TypeError("createPerson needs store");

  async function read(userId) {
    const value = await store.get(GENDER_KEY(userId)).catch(() => null);
    const gender = value?.gender === GENDERS.f || value?.gender === GENDERS.m ? value.gender : "";
    return { gender, how: String(value?.how ?? ""), at: Number(value?.at) || 0, known: Boolean(gender) };
  }

  /**
   * Записать пол. `how` — откуда: "said" (сказал сам), "fixed" (поправил), "asked" (ответил на вопрос), "owner"
   * (владелец — из настроек), "memory" (нашлось в памяти о человеке). Возвращает и прежнее значение: сердце по нему
   * решает, надо ли говорить «поправила».
   */
  async function set(userId, gender, how = "said") {
    const next = gender === GENDERS.f || gender === GENDERS.m ? gender : "";
    if (!next) return { ok: false, code: "invalid_gender" };
    const before = await read(userId);
    const saved = await store.set(GENDER_KEY(userId), { gender: next, how, at: now() }).catch(() => false);
    if (!saved) return { ok: false, code: "storage_unavailable", before };
    return { ok: true, gender: next, how, before, changed: before.gender !== next };
  }

  /** «Неважно»: вопрос закрыт, но пол не придуман. */
  async function off(userId) {
    const saved = await store.set(ASKED_KEY(userId), { off: true, at: now() }).catch(() => false);
    return { ok: saved, code: saved ? "ok" : "storage_unavailable" };
  }

  /** Спрашивали ли уже и не сказал ли человек «неважно». */
  async function asked(userId) {
    const value = await store.get(ASKED_KEY(userId)).catch(() => null);
    return { asked: Number(value?.n) > 0, off: value?.off === true, count: Number(value?.n) || 0, at: Number(value?.at) || 0 };
  }

  /** Отметить вопрос: раз в жизни, потом только «неважно» закрывает навсегда. */
  async function markAsked(userId) {
    const was = await asked(userId);
    const next = { n: was.count + 1, at: now(), ...(was.off ? { off: true } : {}) };
    await store.set(ASKED_KEY(userId), next).catch(() => false);
    return next;
  }

  /**
   * Стоит ли спрашивать. Спрашиваем один раз, и только у того, с кем уже есть разговор: у владельца — не спрашиваем
   * вовсе (он назван хозяином, и пол в его словах не нужен: «хозяин» — это роль, а не род).
   */
  async function shouldAsk(userId, { owner = false } = {}) {
    if (owner) return false;
    const state = await read(userId), was = await asked(userId);
    if (state.known || was.off) return false;
    return was.count === 0;
  }

  return Object.freeze({ read, set, off, asked, markAsked, shouldAsk });
}

// ── Один человек на двух площадках (0.73.0) ─────────────────────────────────
/**
 * Сообщение 91: «чтоб те, кто переходят из ВК в ТГ и так же наоборот, она запоминала их и держала о них сведения,
 * дабы не забыть ничего» и «возможность перехода между ВК и ТГ».
 *
 * Личность у человека одна, а входов два: Telegram и ВКонтакте. Идентификаторы там разные и ничего друг о друге не
 * говорят, поэтому связь — только по слову самого человека: он говорит «я из ВК», «это я, ВК», «мой ВК — 12345»,
 * и Аи записывает это рядом с ним. Обратное тоже работает: в ВК человек говорит «я в телеге», и связь ложится в ту
 * же запись — по номеру, который он назвал.
 *
 * Чего здесь нет: угадывания по имени и совпадению разговоров. Два человека с именем «Алекс» — не один человек, и
 * смешать их хуже, чем не связать вовсе.
 */
export const LINK_KEY = (userId) => `heart:link:${userId}`;
/**
 * Связать Telegram-человека и страницу ВК. Пишет слово самого человека: он назвал, кем он там, — это и есть связь.
 * Одна площадка у человека одна: перепривязка заменяет прежнюю, а не добавляет третью.
 */
export async function linkPerson(store, userId, { platform = "", vk = "" } = {}, now = Date.now) {
  const before = (await store.get(LINK_KEY(userId)).catch(() => null)) ?? {};
  const next = { ...before, ...(platform ? { platform } : {}), ...(vk ? { vk: String(vk).slice(0, 32) } : {}), at: now() };
  const saved = await store.set(LINK_KEY(userId), next).catch(() => false);
  if (saved && vk) await store.set(VK_LINK_KEY(vk), { userId: String(userId), at: now() }).catch(() => false);
  return { ok: saved, link: next, before };
}
/** Что известно о связи: площадка, страница ВК и когда сказано. */
export async function readLink(store, userId) {
  const value = (await store.get(LINK_KEY(userId)).catch(() => null)) ?? {};
  return { platform: String(value.platform ?? ""), vk: String(value.vk ?? ""), at: Number(value.at) || 0, known: Boolean(value.platform || value.vk) };
}
/** Кто уже связан с этой страницей ВК: по нему видно, что человек пришёл с другой площадки. */
export const VK_LINK_KEY = (vkId) => `heart:link:vk:${vkId}`;

/**
 * «это я из ВК», «я из контакта», «перешёл из вк», «пишу из телеграма». Возвращает площадку или "".
 * Граница слова — не `\b`: в JavaScript он знает только латиницу, и после «вк» границы не видит.
 */
export function platformSaid(text) {
  const line = String(text ?? "").toLowerCase();
  if (!line || line.length > 200) return "";
  const end = "(?=$|[\\s,.!?—»])";
  const start = "(?:^|[\\s,.!—])(?:я|это\\s+я|пишу|приш[её]л|пришла|переш[её]л|перешла|заш[её]л|зашла)\\s+(?:сюда\\s+)?(?:из\\s+)?";
  // «В контакте» пишут и слитно, и с предлогом: «я из контакта» — тоже ВК.
  if (new RegExp(`${start}(?:вк|вконтакте|контакт[а-я]*|vk)${end}`, "iu").test(line)) return "vk";
  if (new RegExp(`${start}(?:тг|телеграм[а-я]*|telegram|tg)${end}`, "iu").test(line)) return "tg";
  return "";
}

/**
 * «Мой ВК — 12345», «в ВК я 12345», «найди меня в ВК: 12345». Номер страницы ВК — цифры; логин («vasyan») тоже
 * принимаем: в ВК пишут и так.
 */
export function vkIdSaid(text) {
  const match = String(text ?? "").match(/(?:^|[\s,.!—])(?:в\s*вк|вконтакте|в\s+контакте|мой\s+вк|вк)\s*(?:это|я|пишу)?\s*[:—=]?\s*([a-z0-9._]{2,32})/iu);
  if (!match) return "";
  const value = match[1].toLowerCase();
  if (/^(?:из|и|в|на|мне|меня|мой|моя|тут|там)$/u.test(value)) return "";
  return value;
}

// ── Переход между площадками (0.75.0) ───────────────────────────────────────
/**
 * Владелец: «делаем переход между ВК и ТГ, и при таком переходе Аи сможет запомнить человека». 0.73.0 запоминала
 * **слово** человека («это я из ВК»), но не переносила между входами ничего: у площадок разные базы, и человек
 * начинал заново — без имени, города и того, что просил помнить.
 *
 * Переход — это паспорт (его шифрует и подписывает ключ обоих входов, `bridge.js`): из разговора в Telegram он
 * несёт имя, город, пол, «ты/вы», длину ответов и заметки, а человек переносит его сам — «скопировать» в Telegram
 * или личным сообщением в ВК. Второй вход, прочитав паспорт, **привязывает** вещи к своему человеку: не копирует
 * вслепую, а сначала смотрит, что у него уже есть.
 *
 * Слово человека — тоже начало перехода: «дай паспорт», «перейду в ВК» — она соберёт строку и скажет, что с ней
 * делать. «Перейти в Telegram» с той стороны — просьба принять паспорт, который придёт следующим сообщением.
 */
const HANDOFF_ASK = /^(?:(?:а|ну|и|аи)[,\s]+)*(?:дай|выдай|пришли|скинь|покажи|сделай|создай|открой)\s+(?:мне\s+)?(?:паспорт|переход(?:ник)?|пропуск)(?:\s+(?:в|на|для|между)\s+(?:вк|вконтакте|тг|телеграм[а-я]*|telegram|tg)(?:\s+и\s+(?:вк|тг|телеграм[а-я]*))?)?$/iu;
const HANDOFF_START = /^(?:(?:а|ну|и|аи)[,\s]+)*(?:я\s+)?(?:перехожу|перейду|перебираюсь|переезжаю|ухожу)\s+(?:в\s+)?(?:вк|вконтакте|тг|телеграм[а-я]*|telegram|tg)(?:\s+[а-я]{1,20}){0,2}$/iu;
const HANDOFF_TAKE = /^(?:(?:а|ну|и|аи)[,\s]+)*(?:прими|принять|забери|возьми|впусти|прочитай|запомни)\s+(?:мой\s+)?(?:паспорт|переход(?:ник)?)?$/iu;
/**
 * «Дай паспорт», «перейду в ВК» → `"make"`; «перейди в ВК» с той стороны → `"make"` тоже: паспорт собирается там,
 * где человек сейчас, и уходит с ним. «Прими паспорт» → `"take"`. Иначе `null`.
 */
export function handoffAsk(text) {
  const line = String(text ?? "").trim().replace(/[.!…]+$/u, "");
  if (!line || line.length > 80) return null;
  if (HANDOFF_TAKE.test(line)) return "take";
  if (HANDOFF_ASK.test(line) || HANDOFF_START.test(line)) return "make";
  return null;
}
/** «Это мой паспорт: AI-HANDOFF1 …», «паспорт: AI-HANDOFF1…» — паспорт пришёл в разговор. */
const HANDOFF_LINE = /AI-HANDOFF1[ ]+[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/u;
export function handoffIn(text) {
  return String(text ?? "").match(HANDOFF_LINE)?.[0] ?? "";
}

/** Что переносится: только то, что человек сам о себе сказал (и заметки — его же слова). Всё остальное остаётся дома. */
export function handoffCard({ settings = {}, gender = "", facts = [], at = 0 } = {}) {
  const name = cleanAddress(settings.address);
  const card = {
    v: 1,
    ...(name ? { name } : {}),
    ...(String(settings.city ?? "").trim() ? { city: String(settings.city).trim().slice(0, 60) } : {}),
    ...(String(settings.tz ?? "").trim() ? { tz: String(settings.tz).trim().slice(0, 60) } : {}),
    ...(gender === GENDERS.f || gender === GENDERS.m ? { gender } : {}),
    ...(["ты", "вы"].includes(settings.form) ? { form: settings.form } : {}),
    ...(LENGTHS.includes(settings.length) ? { length: settings.length } : {}),
    ...(Number.isFinite(Number(at)) && Number(at) > 0 ? { first: Number(at) } : {}),
    ...(Array.isArray(facts) && facts.length ? { facts: facts.filter(item => typeof item === "string" && item.trim()).map(item => item.slice(0, 200)).slice(0, 40) } : {}),
  };
  return card;
}

/**
 * Принять карточку и привязать её к человеку этого входа. Ничего не перезаписывает вслепую: имя, город и пол,
 * которые тут уже есть, остаются (человек мог назвать другие) — в ответе сказано, что взято, а что своё.
 * `mark` — источник (`how`), по нему видно, откуда факт.
 */
export async function takeHandoff({ store, userId, take, personal, person, addFact = null, now = () => Date.now() } = {}) {
  const card = take?.card && typeof take.card === "object" ? take.card : null;
  if (!card || !store || !personal) return { ok: false, code: "empty" };
  const before = await personal.settings(userId).catch(() => ({}));
  const patch = {};
  for (const name of ["city", "tz", "form", "length"]) if (String(card[name] ?? "").trim() && !String(before[name] ?? "").trim()) patch[name] = String(card[name]).trim();
  // Имя — только если своего нет: имя, названное здесь, важнее принесённого.
  const name = cleanAddress(card.name);
  if (name && !String(before.address ?? "").trim()) patch.address = name;
  // Первый день — только раньше своего: переход не должен удлинять знакомство, но и не укорачивать его.
  const first = Number(card.first);
  if (Number.isFinite(first) && first > 0 && first <= now()) {
    const mine = await personal.daysWith(userId).catch(() => null);
    if (mine?.unsure !== true && (!Number.isFinite(mine?.at) || first < mine.at)) {
      await store.setIfAbsent(FIRST_KEY(userId), { at: first }).catch(() => false);
      if (Number.isFinite(mine?.at) && mine.at > first) await store.set(FIRST_KEY(userId), { at: first }).catch(() => false);
    }
  }
  // Заметки: принесённые кладутся рядом со своими, повтор не дублируется. Список заметок даёт сердце
  // (`takeHandoff({ addFact })`): модуль личного не знает ни памяти, ни её границ.
  let facts = 0;
  if (Array.isArray(card.facts) && card.facts.length && typeof addFact === "function") {
    for (const fact of card.facts) {
      if (typeof fact !== "string" || !fact.trim()) continue;
      const added = await addFact(fact).catch(() => null);
      if (added?.ok && !added.duplicate) facts += 1;
    }
  }
  // Пол — тем же хранилищем, что и сказанное здесь; «тот, кто принёс», остаётся в `how`.
  let gender = "";
  if ((card.gender === GENDERS.f || card.gender === GENDERS.m) && person) {
    const own = await person.read(userId).catch(() => null);
    if (!own?.known) {
      const done = await person.set(userId, card.gender, "handoff").catch(() => ({ ok: false }));
      if (done.ok) gender = card.gender;
    }
  }
  const saved = await personal.save(userId, patch).catch(() => ({ ok: false }));
  return { ok: saved.ok !== false, code: saved.ok !== false ? "ok" : "storage_unavailable", got: Object.keys(patch), facts, gender };
}
