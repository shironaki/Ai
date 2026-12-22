/**
 * Словарь из разговора: чему её научил хозяин и чего она не узнала.
 *
 * Две вещи, обе без модели.
 *
 * 1. Выученное. Хозяин говорит: «на «привет, медвед» отвечай «превед!»» —
 *    и с этой минуты на такую реплику она отвечает так, кому угодно. Править
 *    файл PHRASES.txt для этого не нужно: выученное лежит в базе и важнее
 *    словаря из файла. Учит только хозяин и только в личке: слова, которые
 *    она скажет другим, не должен вкладывать кто попало.
 *
 * 2. Неузнанное. Короткая реплика, которую не взял ни словарь, ни правило,
 *    уходит к модели — и записывается сюда, без автора. По счёту видно, чего
 *    в словаре не хватает на самом деле, а не по догадке.
 */
import { clean } from "./catalogue.js";
import { isLaugh, plainWords, squeezed } from "./slang.js";

export const TAUGHT_KEY = "heart:taught:v1";
export const UNHEARD_KEY = "heart:unheard:v1";
const MAX_ITEMS = 300;
const MAX_ANSWERS = 8;
const MAX_UNHEARD = 200;
// Что было перед непонятой репликой и что она на неё ответила (0.52.0, сообщение 53: «даже ты не знаешь, что было
// до того слова, которое не поняла Аи»): начало двух её реплик, без автора, цифры и адреса закрыты. Только у
// шестидесяти самых свежих записей: список лежит одной записью базы и не должен разбухать.
const CTX_MAX = 110, CTX_KEPT = 60;
const brief = (text) => {
  const line = squash(text).replace(/https?:\S+|www\.\S+|@\w+/giu, "…").replace(/\d/gu, "#");
  return line.length > CTX_MAX ? `${line.slice(0, CTX_MAX).trimEnd()}…` : line;
};
/**
 * Её реплика перед этой репликой человека — из переписки (последние двенадцать сообщений, `store.memory`). Ответ
 * на саму реплику мог уже лечь в переписку: тогда он и реплика — не «до».
 */
export function beforeOf(history, prompt) {
  const list = Array.isArray(history) ? history : [];
  let index = list.length - 1;
  if (list[index]?.role === "assistant" && list[index - 1]?.role === "user" && squash(list[index - 1].content) === squash(prompt).slice(0, 400)) index -= 2;
  while (index >= 0 && list[index]?.role !== "assistant") index -= 1;
  return index >= 0 ? String(list[index].content ?? "") : "";
}
/** «Разбор 3», «контекст 3», «подробнее 3» — что было перед третьей репликой показанного списка. */
const UNHEARD_ROW = /^(?:(?:покажи|дай)\s+)?(?:разбор|разбери|контекст|подробнее)(?:\s+(?:фразы|фразу|реплики|реплику|строки|строку))?\s+(?:№\s*|номер\s+)?(\d{1,2})$/u;

const squash = (text) => String(text ?? "").replace(/\s+/gu, " ").trim();
const unquote = (text) => squash(text).replace(/^[«"“„'`]+|[»"”'`]+$/gu, "").trim();
const Q = "[«\"“„'`]";
const E = "[»\"”'`]";
const SAY = "(?:отвечай|говори|скажи|пиши)(?:те)?";
const TEACH = [
  // на «привет, медвед» отвечай «превед!»
  new RegExp(`^(?:а\\s+)?на\\s+${Q}(.+?)${E}\\s*[-—,:]?\\s*${SAY}\\s*[-—:]?\\s*(.+)$`, "iu"),
  // когда говорят «…», отвечай «…» · если скажут «…» — отвечай «…»
  new RegExp(`^(?:когда|если)\\s+(?:(?:тебе|кто-то|кто\\s+то|люди)\\s+)?(?:говорят|скажут|пишут|напишут|спросят|спрашивают)\\s+${Q}?(.+?)${E}?\\s*[-—,:]\\s*(?:то\\s+)?${SAY}\\s*[-—:]?\\s*(.+)$`, "iu"),
  // выучи фразу: привет медвед = превед!
  /^(?:выучи(?:те)?(?:\s+фразу)?|новая\s+фраза|научись|фраза)\s*:\s*(.+?)\s*(?:=>|->|→|=)\s*(.+)$/iu,
  // на го встр отвечай: давай встретимся — без кавычек: «ёлочки» с телефона набрать трудно, двоеточие — легко
  new RegExp(`^(?:а\\s+)?на\\s+([^«»"“”„:—–]{1,80}?)\\s*,?\\s*${SAY}\\s*(?::|\\s[—–-])\\s*(.+)$`, "iu"),
];
const LIST = /^(?:(?:фразы|словарь)\s+(?:этого\s+)?(?:чата|группы)|чему\s+я\s+тебя\s+(?:на)?учил[аи]?|(?:покажи\s+)?(?:мои|выученные|свои\s+выученные)\s+фразы|что\s+ты\s+выучила|покажи\s+выученное|выученное|чему\s+ты\s+научена)$/iu;
const DROP = new RegExp(`^(?:забудь|разучи|удали|убери)(?:те)?\\s+(?:выученную\\s+)?фразу\\s+(?:(?:номер\\s+|№\\s*)?(\\d{1,3})|${Q}?(.+?)${E}?)$`, "iu");
const NOUN = "(?:фразы|фраз|слова|слов|реплики|реплик|сообщения|сообщений)";
/**
 * Слово о списке. «Непонятое» стояло в её подсказке, а человек написал «забудь непонятное» — обычное слово, —
 * и подсказка не сработала (17.11.2026). Годятся оба, с любым окончанием.
 */
const UNKNOWN_WORD = "(?:не\\s?понят(?:ое|ые|ого|ых|ное|ные|ного|ных)|неузнанн(?:ое|ые|ого|ых))";
const UNHEARD = new RegExp("^(?:(?:а|ну|и)\\s+)?(?:"
  // «что (ты) не поняла», «чего не понимаешь», «что не смогла понять», «какие фразы не поняла»
  + `(?:что|чего|какие(?:\\s+${NOUN})?)\\s+(?:(?:ты|еще|там)\\s+)*не\\s+(?:поняла|понимаешь|узнала|узнаешь|разобрала|смогла\\s+(?:понять|разобрать|узнать))`
  // «что (тебе) не понятно», «что было непонятно», «что непонятного», «что осталось непонятным»
  + "|(?:что|чего)\\s+(?:(?:тебе|еще|там|было|осталось)\\s+)*не\\s?понятн(?:о|ого|ым)"
  + "|(?:что|чего)\\s+не\\s+хватает\\s+в\\s+словаре"
  // «покажи непонятное», «список непонятого», «непонятные фразы»
  + `|(?:(?:покажи|открой|дай|выведи)\\s+)?(?:(?:мне\\s+)?(?:список|перечень)\\s+)?${UNKNOWN_WORD}(?:\\s+${NOUN})?`
  + "|что\\s+(?:ушло|уходит|отдала|отдаешь)\\s+(?:к\\s+)?модели"
  + ")(?:\\s+(?:сегодня|за\\s+неделю|за\\s+день|сейчас|теперь))?$", "iu");
const CLEAR_VERB = "(?:забудь|очисти|сотри|удали|убери|сбрось|обнули|почисти)(?:те)?";
const UNHEARD_CLEAR = new RegExp(`^${CLEAR_VERB}\\s+(?:(?:все|весь|этот|это)\\s+)*(?:(?:список|перечень)\\s+)?${UNKNOWN_WORD}(?:\\s+${NOUN})?$`, "iu");
/**
 * То же без слова «непонятное»: «очисти список», «забудь всё», «очисти». Само по себе это о другом (списки дел,
 * записи памяти) — её слова о списке это, только когда список показан минуту назад: решает сердце.
 */
const CLEAR_LOOSE = new RegExp(`^(?:${CLEAR_VERB}\\s+(?:(?:этот|весь)\\s+)?(?:список|перечень)|${CLEAR_VERB}\\s+(?:это\\s+все|все\\s+это|все\\s+их|их\\s+все|все|их)|очисти(?:ть)?|очистка|сбрось|обнули)$`, "iu");
const bareOf = (text) => squash(text).replace(/[.!?…]+$/u, "").trim().replace(/ё/giu, "е");
/** «Очисти список», «забудь всё» — годится как «очисти список непонятого», если список только что показан. */
export const clearsShownList = (text) => { const bare = bareOf(text); return Boolean(bare) && bare.length <= 40 && CLEAR_LOOSE.test(bare); };

/** Учат без кавычек и без двоеточия: «на го встр отвечай давай встретимся». Где кончается фраза — не угадать. */
const TEACH_BARE = new RegExp(`^(?:а\\s+)?на\\s+([^«»"“”„:—–]{1,60}?)\\s+${SAY}\\s+([^:—–\\s].*)$`, "iu");
/** Фраза целиком латиницей — «kandey sen», «hello there»: в русском разговоре это и есть чужая фраза. */
const LATIN = /^[a-z][a-z0-9 '`’\-!?.,]*$/iu;
/** «На вопросы отвечай коротко», «на грубость отвечай вежливо» — пожелание о манере, а не урок. */
const NOT_A_PHRASE = /^(?:это|то|все|всё|такое|вопросы?|сообщения|письма|звонки|грубость|хамство|оскорбления|критику|комплименты|просьбы|шутки|них|нее|него|меня|нас)$/iu;

/**
 * Слова хозяина о словаре → просьба, иначе null:
 *   { add: { when, say } } · { list: true } · { drop: 3 } · { drop: "фраза" }
 *   { unheard: true } · { unheardClear: true } · { unheardRow: 3 }
 *   { hint: { when, say } } — похоже на урок, но без кавычек и двоеточия: она переспросит, а не угадает
 */
export function parseTeach(text) {
  const value = squash(text);
  if (!value || value.length > 700) return null;
  const bare = bareOf(value);
  if (LIST.test(bare)) return { list: true };
  if (UNHEARD_CLEAR.test(bare)) return { unheardClear: true };
  if (UNHEARD.test(bare)) return { unheard: true };
  if (/^(?:какая|какие)\s+(?:реплика|реплики|фраза|фразы)\s+(?:ушла|ушли|исчезла|исчезли)(?:\s+из\s+списка)?$/iu.test(bare)) return { unheardGone: true };
  if (/^что\s+за\s+(?:реплика|реплики|фраза|фразы)$/iu.test(bare)) return { unheardGone: true, loose: true };
  const row = bare.toLowerCase().match(UNHEARD_ROW);
  if (row) return { unheardRow: Number(row[1]) };
  const drop = bare.match(DROP);
  if (drop) return drop[1] ? { drop: Number(drop[1]) } : { drop: unquote(drop[2]) };
  for (const pattern of TEACH) {
    const found = value.match(pattern);
    if (!found) continue;
    const when = unquote(found[1]), say = unquote(found[2]);
    if (when && say) return { add: { when, say } };
  }
  const loose = value.length <= 200 ? value.match(TEACH_BARE) : null;
  if (loose) {
    const when = unquote(loose[1]), say = unquote(loose[2]);
    // «На звонки не отвечай никому» — запрет, а не урок: «не» перед «отвечай» или сразу после.
    if (when && say && !NOT_A_PHRASE.test(when) && !/(?:^|\s)не$/iu.test(when) && !/^не(?:\s|$)/iu.test(say) && say.split(" ").length <= 12) {
      // Латинская фраза — граница известна (08.12.2026, письмо 92: «kandey sen»). В русской речи латиница — это и
      // есть чужая фраза, которую просят запомнить; в ней не бывает «на вопросы» и «на грубость». Такую учим сразу,
      // без переспроса про двоеточие: иначе телефон с латинской раскладкой не мог научить её ничему.
      if (LATIN.test(when)) return { add: { when, say } };
      return { hint: { when, say } };
    }
  }
  return null;
}

/** Слова, которые зависят от разговора: неузнанными их считать бессмысленно. */
/**
 * Отклики на её слова: смысл у них только вместе с прошлой репликой — «не лишнее» (18.11.2026), «не факт», «поясни»,
 * «как хочешь», «само собой». Отвечает на них модель: в списке непонятого они были бы неправдой, а готовый ответ из
 * словаря — мимо. Пишутся как после `clean`: без «ё», дефисов и знаков.
 */
const REMARKS = "не лишнее|не лишне|не помешает|не помешало бы|не факт|вряд ли|навряд ли|в смысле|например|к примеру|не думаю|не суть|не сейчас|не сегодня|не в этом дело|не до этого|не поняла|не понял|не понятно|непонятно|не помню|не могу|не буду|не хочется|не работает|поясни|подробнее|конкретнее|по делу|ближе к делу|к чему ты|ты о чем|о чем речь|что ты имеешь в виду|повтори|еще раз|продолжай|и все|это все|докажи|обоснуй|само собой|разумеется|естественно|безусловно|без вопросов|без проблем|не вопрос|легко|запросто|как хочешь|как знаешь|тебе виднее|тебе решать|решай сама|на твое усмотрение|мне все равно|без разницы|какая разница|уверен|не уверен|не уверена|не совсем|не обязательно|необязательно|не всегда|не особо|смотря что|смотря как|то есть|в общем|тем более|допустим|предположим|ну допустим|и как|ну как|что дальше|а дальше|и что дальше|а потом|и потом|а что|вот|так|все равно|мне без разницы|по-разному|по разному|иногда|всегда|никогда|редко|часто|немного|чуть-чуть|чуть чуть|совсем|вообще|почти|примерно|как так|как то так|типа того|вроде того|вроде да|вроде нет|вроде бы|кажется|похоже|видимо|скорее да|скорее нет|пожалуй|тоже так думаю|тоже верно|мне тоже|у меня тоже|оба|все|никто|нигде|никак|ни за что|ни разу|сам|сама|один|одна|вдвоем|вместе|зачем это|и зачем|для чего|а смысл|и смысл|какой смысл|сама подумай|подумай|думай".split("|");
const CONTEXTUAL = new Set(["да", "нет", "неа", "не", "ну", "ну да", "ну и", "и что", "ну и что", "что делать", "ээ", "эээ", "ага", "угу", "почему", "зачем", "что", "чего", "как", "когда", "где", "кто", "какой", "какая", "а", "и", "или", "может", "наверное", "точно", "правда", "конечно", "давай", "хочу", "не хочу", "не знаю", "не надо", "еще", "дальше", "потом", "тоже", "первое", "второе", "третье", ...REMARKS]);

/** Второе лицо в реплике — она обращена к ней: такое словарю знать положено. */
const TO_HER = /(?:^|\s)(?:ты|тебя|тебе|тобой|тобою|твой|твоя|твое|твои|твоего|твоей|твою|твоим|твоих|вы|вас|вам|вами|ваш|ваша|ваше|ваши)(?=\s|$)|[а-я]{2,}(?:ешь|ишь|ешься|ишься)(?=\s|$)/u;
const ABOUT_ME = /(?:^|\s)(?:я|меня|мне|мной|мною|мой|моя|мое|мои|моего|моей|мою|моим|моих|мы|нас|нам|нами|наш|наша|наше|наши)(?=\s|$)/u;
/** Начало придаточного или слова о третьем лице: без прошлой реплики смысла нет — это продолжение разговора. */
const CONTINUES = /^(?:если|потому|поэтому|так\s+как|чтобы|чтоб|хотя|зато|но|или|либо|тогда|значит|то\s+есть|просто|он|она|оно|они|его|ее|их|ему|ей|им|у\s+него|у\s+нее|у\s+них|с\s+ним|с\s+ней|с\s+ними)\s/u;
/** Вопрос о мире начинается с вопросительного слова (можно с предлогом): «на что действует…», «почему небо…». */
const WORLD = /^(?:(?:а|ну|и|скажи|подскажи)\s+)?(?:(?:на|в|во|из|от|для|до|с|со|по|за|к|у|о|об|при|про)\s+)?(?:что|чего|чему|чем|кто|кого|кому|кем|где|куда|откуда|когда|почему|зачем|отчего|как|сколько|как(?:ой|ая|ое|ие|ого|ом|ую|их|им|ими)|чей|чья|чье|чьи)\s/u;
/** Запрос к справочнику: «состав …», «столица …», «формула …». */
const REFERENCE = /^(?:состав|формула|столица|население|площадь|история|значение|причины|виды|свойства|строение|устройство|определение|автор|высота|длина|глубина|масса|вес|возраст|температура|скорость|расстояние|диаметр|плотность|симптомы|признаки|лечение|перевод|синонимы?|антонимы?|происхождение|этимология|биография|курс|цена|стоимость)\s+[а-яa-z]/u;
/** Про «сегодня» и «сейчас» модель знать не может — это дело умений: такие вопросы в списке остаются. */
const ABOUT_NOW = /(?:^|\s)(?:сегодня|сейчас|завтра|вчера|послезавтра)(?=\s|$)/u;
/**
 * Голый вопрос к прошлой реплике («кто же», «а почему», «и где же») и указание на показанное («вот так выгляжу»,
 * «вот я», «это я») — тоже продолжение разговора (21.11.2026): нить и присланное фото есть только у модели.
 * Возгласы («вот это да», «вот это номер был») — не указание: они самостоятельны и в списке остаются.
 */
const POINTS_BACK = /^(?:(?:(?:а|и|ну|так|да)\s+){0,2}(?:кто|кого|кому|кем|что|чего|чему|чем|где|куда|откуда|когда|почему|зачем|отчего|как|какой|какая|какое|какие|сколько|чей|чья|чье|чьи)(?:\s+(?:же|ж|именно|это|то|тогда|там|еще))?|вот\s+(?:так|как|такой|такая)\s+(?:я\s+)?выгля(?:жу|дим|дит)|(?:я\s+)?так\s+выгляжу|вот\s+(?:я|мы|он|она|оно|они|смотри|гляди|глянь|держи|тут|здесь)(?:\s.*)?|(?:вот\s+)?это\s+я)$/u;
/**
 * Реплика, которой в словаре не место (17.11.2026): продолжение разговора («если отказывается», «он игнорирует»,
 * «просто Айдина») и вопрос на знание («на что действует правое полушарие мозга», «состав водородной бомбы»).
 * На них и должна отвечать модель; в списке «чего я не поняла» они были неправдой. `key` — после `clean`.
 * Возвращает "talk", "world" или "".
 */
export function notForDictionary(key) {
  const value = String(key ?? "");
  if (!value || TO_HER.test(value)) return "";
  if (CONTINUES.test(`${value} `) || POINTS_BACK.test(value)) return "talk";
  if (ABOUT_ME.test(value) || ABOUT_NOW.test(value)) return "";
  if (REFERENCE.test(value) || (value.split(" ").length >= 4 && WORLD.test(value))) return "world";
  return "";
}

export function createTaught({ store = null, now = () => Date.now(), random = Math.random } = {}) {
  const usable = () => Boolean(store?.available);
  let cache = null, cacheAt = 0;

  async function load() {
    if (cache && now() - cacheAt < 15_000) return cache;
    let saved = null;
    if (usable()) { try { saved = await store.get(TAUGHT_KEY); } catch { saved = null; } }
    const items = Array.isArray(saved?.items) ? saved.items.filter(item => item && typeof item.w === "string" && Array.isArray(item.a) && item.a.length) : [];
    cache = { items };
    cacheAt = now();
    return cache;
  }
  async function save(items) {
    cache = { items };
    cacheAt = now();
    if (!usable()) return false;
    try { await store.set(TAUGHT_KEY, { items, at: now() }); return true; } catch { return false; }
  }

  /** Выучить: та же реплика второй раз — ещё один вариант ответа. */
  async function add(when, say) {
    const key = clean(when), answer = squash(say).slice(0, 400);
    if (!key || key.length > 80) return { ok: false, code: key ? "long" : "empty" };
    if (!answer) return { ok: false, code: "empty" };
    if (!usable()) return { ok: false, code: "storage_unavailable" };
    const items = [...(await load()).items];
    const at = items.findIndex(item => item.w === key);
    if (at >= 0) {
      if (items[at].a.includes(answer)) return { ok: true, duplicate: true, answers: items[at].a.length, total: items.length, when: key };
      if (items[at].a.length >= MAX_ANSWERS) return { ok: false, code: "too_many_answers", answers: items[at].a.length };
      items[at] = { ...items[at], a: [...items[at].a, answer] };
    } else {
      if (items.length >= MAX_ITEMS) return { ok: false, code: "too_many", total: items.length };
      items.push({ w: key, a: [answer], at: now() });
    }
    const item = at >= 0 ? items[at] : items.at(-1);
    return (await save(items)) ? { ok: true, answers: item.a.length, total: items.length, when: key } : { ok: false, code: "storage_unavailable" };
  }

  const list = async () => (await load()).items.map(item => ({ when: item.w, say: [...item.a] }));

  /** Забыть по номеру из списка или по самой реплике. */
  async function drop(which) {
    const items = [...(await load()).items];
    const at = typeof which === "number" ? which - 1 : items.findIndex(item => item.w === clean(which));
    if (!(at >= 0 && at < items.length)) return { ok: false, code: "not_found", total: items.length };
    const [gone] = items.splice(at, 1);
    return (await save(items)) ? { ok: true, when: gone.w, total: items.length } : { ok: false, code: "storage_unavailable" };
  }

  /** Реплика целиком → выученный ответ (один из вариантов) или null. */
  async function match(text) {
    const raw = String(text ?? "").trim();
    if (!raw || raw.length > 160) return null;
    const key = clean(raw);
    if (!key) return null;
    const { items } = await load();
    if (!items.length) return null;
    const item = items.find(entry => entry.w === key);
    if (!item) return null;
    return item.a[Math.min(item.a.length - 1, Math.floor(Math.min(0.999999, Math.max(0, Number(random()) || 0)) * item.a.length))];
  }

  // ── неузнанное ─────────────────────────────────────────────────────────
  /** Годится ли реплика в список неузнанного: короткая, без чисел, ссылок и имён с «@». */
  function worth(text) {
    const raw = String(text ?? "").trim();
    if (!raw || raw.length > 60 || /\d|@|https?:|www\.|\//iu.test(raw)) return "";
    const key = clean(raw);
    if (!key || key.length < 2 || key.split(" ").length > 6 || CONTEXTUAL.has(key)) return "";
    // Смех и растянутое «дааа» — не пробел в словаре: смех она узнаёт сама, а «да» ждёт модель по смыслу.
    if (isLaugh(raw) || CONTEXTUAL.has(plainWords(raw)) || squeezed(raw).some(item => CONTEXTUAL.has(item))) return "";
    // Продолжение разговора и вопрос на знание — дело модели, а не пробел словаря.
    if (notForDictionary(key)) return "";
    return key;
  }
  /**
   * Записать реплику, ушедшую к модели. Без автора: важно, что сказано, а не кем. `before` — её реплика перед
   * этой, `after` — что она ответила (0.52.0): по ним видно, пробел это словаря или продолжение разговора.
   */
  async function note(text, { before = "", after = "" } = {}) {
    const key = worth(text);
    if (!key || !usable()) return false;
    let saved = null;
    try { saved = await store.get(UNHEARD_KEY); } catch { saved = null; }
    const map = saved?.map && typeof saved.map === "object" ? { ...saved.map } : {};
    const was = map[key];
    // Отметка сверки (`b` — какой сборкой проверено, `c` — когда) переживает повтор реплики: модель ответила на неё снова.
    const p = brief(before) || was?.p || "", a = brief(after) || was?.a || "";
    map[key] = { ...(was?.b ? { b: was.b, c: Number(was.c) || 0 } : {}), n: (Number(was?.n) || 0) + 1, at: now(), ...(p ? { p } : {}), ...(a ? { a } : {}) };
    const keys = Object.keys(map);
    // «Что было перед» — только у самых свежих.
    for (const stale of keys.filter(item => map[item].p || map[item].a).sort((one, two) => map[two].at - map[one].at).slice(CTX_KEPT)) map[stale] = { ...map[stale], p: undefined, a: undefined };
    if (keys.length > MAX_UNHEARD) {
      // Лишнее — самое редкое и самое давнее.
      keys.sort((a, b) => (map[a].n - map[b].n) || (map[a].at - map[b].at));
      for (const gone of keys.slice(0, keys.length - MAX_UNHEARD)) delete map[gone];
    }
    try { await store.set(UNHEARD_KEY, { map, since: Number(saved?.since) || now(), at: now() }); return true; } catch { return false; }
  }
  /** Неузнанное по убыванию счёта: `[{ text, n }]`. `sinceMs` — только за последнее время. */
  async function unheard({ limit = 30, sinceMs = 0 } = {}) {
    if (!usable()) return [];
    let saved = null;
    try { saved = await store.get(UNHEARD_KEY); } catch { saved = null; }
    const map = saved?.map && typeof saved.map === "object" ? saved.map : {};
    return Object.entries(map)
      .filter(([, row]) => !sinceMs || Number(row?.at) >= now() - sinceMs)
      .map(([text, row]) => ({ text, n: Number(row?.n) || 0, at: Number(row?.at) || 0, b: typeof row?.b === "string" ? row.b : "", c: Number(row?.c) || 0, p: typeof row?.p === "string" ? row.p : "", a: typeof row?.a === "string" ? row.a : "" }))
      .sort((a, b) => (b.n - a.n) || (b.at - a.at))
      .slice(0, limit);
  }
  /** Выученная реплика больше не «неузнанная». */
  async function settle(when) {
    const key = clean(when);
    if (!key || !usable()) return;
    try {
      const saved = await store.get(UNHEARD_KEY);
      if (!saved?.map || !(key in saved.map)) return;
      const map = { ...saved.map };
      delete map[key];
      await store.set(UNHEARD_KEY, { ...saved, map, at: now() });
    } catch { /* список подождёт */ }
  }
  /** Сборка научилась понимать эти реплики сама — из неузнанного они уходят одной записью. Возвращает, сколько ушло. */
  async function settleAll(list) {
    const keys = (Array.isArray(list) ? list : []).map(item => clean(item)).filter(Boolean);
    if (!keys.length || !usable()) return 0;
    try {
      const saved = await store.get(UNHEARD_KEY);
      if (!saved?.map) return 0;
      const map = { ...saved.map };
      let gone = 0;
      for (const key of keys) if (key in map) { delete map[key]; gone += 1; }
      if (gone) await store.set(UNHEARD_KEY, { ...saved, map, at: now() });
      return gone;
    } catch { return 0; }
  }
  /**
   * Итог сверки списка одной записью: `drop` — реплики уходят; `mark` — проверены сборкой `build` и не поняты:
   * в записи остаются сборка (`b`) и время проверки (`c`), чтобы сутки не проверять их заново, а очередь дошла до
   * остальных. Возвращает, сколько ушло.
   */
  async function sift({ drop = [], mark = [], build = "" } = {}) {
    const gone = drop.map(item => clean(item)).filter(Boolean), kept = mark.map(item => clean(item)).filter(Boolean);
    if ((!gone.length && !kept.length) || !usable()) return 0;
    try {
      const saved = await store.get(UNHEARD_KEY);
      if (!saved?.map) return 0;
      const map = { ...saved.map };
      let removed = 0, touched = false;
      for (const key of gone) if (key in map) { delete map[key]; removed += 1; }
      if (build) for (const key of kept) if (key in map) { map[key] = { ...map[key], b: build, c: now() }; touched = true; }
      if ((removed || touched) && !await store.set(UNHEARD_KEY, { ...saved, map, at: now() })) return 0;
      return removed;
    } catch { return 0; }
  }
  const clearUnheard = async () => (usable() ? store.set(UNHEARD_KEY, { map: {}, since: now(), at: now() }).then(() => true).catch(() => false) : false);
  const count = async () => (await load()).items.length;

  return Object.freeze({ add, list, drop, match, note, unheard, settle, settleAll, sift, clearUnheard, count, worth });
}
