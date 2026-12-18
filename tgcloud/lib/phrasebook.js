/**
 * Словарный запас: разговор без модели.
 *
 * Фразы лежат в текстовом документе PHRASES.txt в корне проекта; из него
 * командой «npm run phrases» собираются data/phrases-1.js и data/phrases-2.js —
 * их и читает сердце. Модулей два, чтобы ни один не был слишком тяжёл для облака.
 * В модулях текст упакован (`pack.js`: буква — один байт, !1 — без повторяемой структуры, !2 — таблица повторов),
 * здесь восстанавливаются прежние объекты тем — один раз, при загрузке.
 * Модель на «привет», «как дела» и «какой твой любимый цвет» не тратится:
 * реплика узнаётся целиком, ответ берётся из каталога.
 *
 * Правило, которое держит это разговором, а не автоответчиком: фраза должна
 * совпасть вся. «Привет, как решить уравнение?» — не приветствие, и уходит к
 * модели; ошибка в сторону «не узнала» стоит одного запроса, ошибка в сторону
 * «узнала не то» стоит доверия.
 */
import { PART as FIRST } from "./data/phrases-1.js";
import { PART as SECOND } from "./data/phrases-2.js";
import { EXCLUSIVES, SKY_TAGS, clean } from "./catalogue.js";
import { unpack } from "./pack.js";
import { plainWords, squeezed, misheard, misheardPhrase } from "./slang.js";

export { TAGS, parseCatalogue, expandTrigger } from "./catalogue.js";

/** Весь словарь: темы в порядке документа. */
export const SECTIONS = Object.freeze([...unpack(FIRST), ...unpack(SECOND)]);

const LEAD = /^(?:ну|а|и|о|ой|эй|слушай|слушайте|кстати|так|ладно|блин|хм|эх|ах|вот|давай|скажи|скажите|ответь|ответьте|расскажи|расскажите)\s+(?=\S)/u;
const TRAIL = /\s+(?:пожалуйста|плиз|пж|а|же|то|ж|вообще|сейчас|сегодня|там|мне|нам|ка|если не секрет|интересно)$/u;
/** Обёртку вокруг сути можно снять: «ну а как дела-то сегодня» → «как дела». */
function variants(value) {
  const seen = [value];
  let current = value;
  for (let step = 0; step < 4; step += 1) {
    const next = current.replace(LEAD, "").replace(TRAIL, "");
    if (next === current || !next) break;
    seen.push(next);
    current = next;
  }
  return seen;
}

// ── подстановки ───────────────────────────────────────────────────────────
const VAR = /\{([^|{}]+)\}/gu;
/** Подставить имя, форму обращения и переменные. Не хватает переменной — null. */
export function fill(text, { formal = true, name = "", vars = {} } = {}) {
  let missing = false;
  let value = String(text).replace(/\{([^|{}]*)\|([^|{}]*)\}/gu, (_, familiar, polite) => (formal ? polite : familiar));
  if (!name) value = value.replace(/,\s*\{имя\}/gu, "").replace(/\{имя\},\s*/gu, "");
  value = value.replace(VAR, (_, key) => {
    if (key === "имя") return name;
    const found = vars[key];
    if (found == null || found === "") { missing = true; return ""; }
    return String(found);
  });
  return missing ? null : value.replace(/[ \t]{2,}/gu, " ").trim();
}

/** Чем точнее пометка, тем охотнее берётся строка: хозяину — его строки, близким — близкие. */
const WEIGHT = Object.freeze({ "хозяин": 30, "ревнует": 14, "близко": 6, "флирт": 5, "не хозяин": 1 });

/** Время суток по часу: для пометок «утро», «день», «вечер», «ночь». */
export const partOfDay = (hour) => (hour < 5 ? "ночь" : hour < 12 ? "утро" : hour < 18 ? "день" : hour < 23 ? "вечер" : "ночь");

/**
 * Имя темы или запаса, как оно лежит в собранном словаре: строчными и с «е»
 * вместо «ё». Запас «+реакция:своё» при сборке становится «+реакция:свое» — и
 * по имени с «ё» его было не найти.
 */
const keyOf = (name) => String(name).toLowerCase().replace(/ё/gu, "е");

export function createPhrasebook({ sections = SECTIONS, random = Math.random } = {}) {
  const byName = new Map(), exact = new Map();
  let compiled = null;
  for (const section of sections) {
    byName.set(section.n, section);
    for (const plain of section.w ?? []) if (!exact.has(plain)) exact.set(plain, section.n);
  }
  const patterns = () => (compiled ??= sections.flatMap(section => (section.p ?? []).map(source => [new RegExp(source, "u"), section.n])));

  function lookup(value) {
    for (const candidate of variants(value)) {
      const found = exact.get(candidate);
      if (found) return found;
      const spaced = `${candidate} `;
      for (const [pattern, name] of patterns()) if (pattern.test(spaced)) return name;
    }
    return null;
  }
  // Запасной слой (0.36.0, `slang.js`): как написано — не нашлось; тогда «чо делаеш» читается как
  // «что делаешь», а «привееет» — как «привет». Точное совпадение всегда первее: слой ничего не
  // отнимает у выписанных фраз и ничего не угадывает «по похожести».
  function loose(value) {
    const plain = plainWords(value);
    if (plain && plain !== value) {
      const found = lookup(plain);
      if (found) return found;
    }
    // Одна не та гласная — не беда (0.75.1, «привят» → «привет», «добрае утро» — тут работает ниже, по частям).
    // Правило узкое, чтобы не съесть лишнее: реплика — **одно слово** от пяти знаков, и вариант должен быть в
    // словаре целиком. «Красивый закат» темой «закат» не станет: там два слова, и догадка не начинается.
    const whole = String(plain || value).trim();
    if (!whole.includes(" ")) {
      for (const candidate of misheard(whole)) {
        const found = lookup(candidate);
        if (found) return found;
      }
    } else {
      // Короткая реплика: одна не та гласная в одном из слов — и она наша («добрае утро»).
      // misheardPhrase отдаёт готовые строки: перебирать их по буквам нельзя — «ф» из «ифтар» станет репликой.
      for (const candidate of misheardPhrase(whole)) {
        const found = lookup(candidate);
        if (found) return found;
      }
    }
    for (const candidate of squeezed(plain || value)) {
      const again = plainWords(candidate);
      const found = lookup(candidate) ?? (again && again !== candidate ? lookup(again) : null);
      if (found) return found;
    }
    return null;
  }

  /** Реплика целиком → названия тем по порядку, или null: это не из словаря. */
  function match(text, { strict = false } = {}) {
    const raw = String(text ?? "").trim();
    if (!raw || raw.length > 140) return null;
    const whole = clean(raw);
    if (!whole) return null;
    // `strict` — только как написано, без слоя опечаток: так спрашивают «знает ли словарь эту фразу сам».
    const single = lookup(whole) ?? (strict ? null : loose(whole));
    if (single) return [single];
    // «Привет! Как дела?» — две темы подряд. Узнаны должны быть все части.
    const parts = raw.split(/[.!?;,]+|\s+[—–]\s+/u).map(clean).filter(Boolean);
    if (parts.length < 2 || parts.length > 3) return null;
    const names = [];
    for (const part of parts) {
      const name = lookup(part) ?? (strict ? null : loose(part));
      if (!name) return null;
      if (names.at(-1) !== name) names.push(name);
    }
    return names;
  }

  const fits = (tag, ctx) => (
    // Небо за её окном: пометка годится, только когда небо названо (в комнате) и оно такое.
    Object.hasOwn(SKY_TAGS, tag) ? SKY_TAGS[tag].includes(ctx.sky)
    : tag === "хозяин" ? ctx.owner === true
      : tag === "не хозяин" ? ctx.owner !== true
        : tag === "близко" ? ctx.owner === true || ctx.level === "close"
          : tag === "тепло" ? ctx.owner === true || ctx.level === "close" || ctx.level === "warm"
            : tag === "знакомы" ? ctx.level === "first"
              : tag === "холодно" ? ctx.level === "cold" && ctx.owner !== true
                : tag === "личка" ? ctx.isPrivate === true
                  : tag === "группа" ? ctx.isPrivate !== true
                    : tag === "флирт" ? ctx.flirt === true
                      // Состояние: устала (лимит на исходе), задета грубостью, довольна добрым словом.
                      : tag === "устала" ? ctx.tired === true
                        : tag === "обижена" ? ctx.hurt === true
                          : tag === "довольна" ? ctx.glad === true
                            // Ревнует (0.35.0): строки не вытесняют остальные, но берутся охотнее — см. WEIGHT.
                            : tag === "ревнует" ? ctx.jealous === true
                            : tag === ctx.part);

  /** Одна строка темы под человека и час. `avoid` — что уже звучало: не повторяться. */
  function pick(name, ctx = {}, { avoid = "" } = {}) {
    const section = byName.get(keyOf(name));
    if (!section) return null;
    let pool = [];
    for (const [tagText, body] of section.l) {
      const tags = tagText ? tagText.split(",") : [];
      if (!tags.every(tag => fits(tag, ctx))) continue;
      const text = fill(body, ctx);
      if (text == null || !text) continue;
      pool.push({ text, weight: 1 + tags.reduce((sum, tag) => sum + (WEIGHT[tag] ?? 3), 0), exclusive: tags.some(tag => EXCLUSIVES.includes(tag)) });
    }
    if (pool.some(item => item.exclusive)) pool = pool.filter(item => item.exclusive);
    if (pool.length > 1 && avoid) pool = pool.filter(item => item.text !== avoid).length ? pool.filter(item => item.text !== avoid) : pool;
    if (!pool.length) return null;
    let roll = Math.min(0.999999, Math.max(0, Number(random()) || 0)) * pool.reduce((sum, item) => sum + item.weight, 0);
    for (const item of pool) { roll -= item.weight; if (roll < 0) return item.text; }
    return pool.at(-1).text;
  }

  /**
   * Все строки запаса, годные этому человеку сейчас, — по одной на каждую (0.44.0): из них комната собирает
   * распорядок, где у каждой реплики своя картинка. Отбор тот же, что у `pick`; порядок — как в словаре.
   */
  function all(name, ctx = {}) {
    const section = byName.get(keyOf(name));
    if (!section) return [];
    let found = [];
    for (const [tagText, body] of section.l) {
      const tags = tagText ? tagText.split(",") : [];
      if (!tags.every(tag => fits(tag, ctx))) continue;
      const text = fill(body, ctx);
      if (text) found.push({ text, exclusive: tags.some(tag => EXCLUSIVES.includes(tag)) });
    }
    if (found.some(item => item.exclusive)) found = found.filter(item => item.exclusive);
    return [...new Set(found.map(item => item.text))];
  }

  /** Все строки запаса как есть (для манер и канона): без пометок и подстановок имени. */
  function pool(name, ctx = {}) {
    const section = byName.get(keyOf(name));
    return section ? section.l.map(([, body]) => fill(body, ctx)).filter(Boolean) : [];
  }

  /** Ответ на реплику из нескольких тем: по строке на тему, одной репликой. */
  function say(names, ctx = {}, options = {}) {
    const out = [];
    for (const name of names) {
      const line = pick(name, ctx, options);
      if (line) out.push(line);
    }
    return out.length ? out.join(" ") : null;
  }

  const stats = () => ({
    sections: sections.filter(section => !section.n.startsWith("+")).length,
    pools: sections.filter(section => section.n.startsWith("+")).length,
    triggers: sections.reduce((sum, section) => sum + (section.w?.length ?? 0) + (section.p?.length ?? 0), 0),
    lines: sections.reduce((sum, section) => sum + section.l.length, 0),
  });

  return Object.freeze({ match, pick, all, pool, say, stats, has: (name) => byName.has(keyOf(name)), names: () => [...byName.keys()] });
}
