#!/usr/bin/env node
/**
 * Облегчает код перед отправкой в облако: убирает комментарии.
 *
 * Зачем. Инструмент публикации отправляет на репетицию весь код одним запросом
 * (`tgcloud run`: все модули — одной картой JSON). 17.11.2026 сборки 0.36.0–0.36.2
 * не опубликовались ни разу: запрос перешёл за три миллиона байт, и облако
 * обрывало передачу (журнал — docs/JOURNAL.md, «Сообщение 31»). Пятая часть
 * кода — комментарии: облаку они не нужны, а людям и агентам нужны. Поэтому в
 * репозитории код лежит с комментариями, а в облако уходит без них.
 *
 * Как. Комментарии находит настоящий разборщик JavaScript (acorn, лежит рядом —
 * `scripts/vendor/acorn.mjs`), а не выражения «на глаз»: «//» внутри строки,
 * шаблона или регулярного выражения комментарием не является. Облегчённый текст
 * разбирается ещё раз и сверяется с исходным лексема за лексемой, вместе с
 * переносами строк между ними (от них зависит расстановка «;»). Не сошлось —
 * ошибка, и ни один файл не тронут. Для облака затем уплотняются пробелы между лексемами
 * (slimCloud), но не внутри строк или шаблонов. Номера строк сохраняются: на месте
 * комментария остаются его переносы, так что строка в сообщении об ошибке из
 * облака — та же, что в репозитории.
 *
 *   node scripts/slim.mjs          облегчить tgcloud/ в текущей папке. Это должна быть
 *                                  копия для облака: в папке с .git скрипт откажется
 *   node scripts/slim.mjs --here   облегчить и в папке с .git: для одноразовой копии
 *                                  (кнопка в GitHub Actions), не для рабочей папки
 *   node scripts/slim.mjs --size   ничего не менять: только посчитать, сколько уйдёт
 *
 * Итог — одна строка JSON: { files, before, after, body, bodyBefore } — число
 * модулей, их вес в байтах до и после и вес запроса репетиции после и до.
 *
 * Страница мини-приложения (0.51.0). В той же копии лежит папка `miniapp/` — она
 * уходит на платформу файлами, как лежит. Комментарии в её коде — больше трети
 * веса (21.11.2026: четыре файла страницы — 468 КБ, без комментариев — 306), а
 * комната открывается тем быстрее, чем страница легче. Поэтому тот же скрипт тем
 * же разбором и с той же сверкой облегчает и её: `*.js` в самой папке. Картинки
 * (`miniapp/her/`) — данные, комментариев в них нет; `index.html` не трогается.
 * Страница — надстройка: не разобрался её файл — она уходит как лежит, а код
 * облака облегчается всё равно. В итог добавляются { page, pageBefore,
 * pageFiles } — вес кода страницы вместе с `index.html` после и до и число
 * облегчённых файлов; не вышло — ещё и `pageError`.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "./vendor/acorn.mjs";

const OPTIONS = Object.freeze({ ecmaVersion: "latest", sourceType: "module" });

/** Лексемы и комментарии текста — так, как их видит разбор, а не догадка. */
function read(source) {
  const tokens = [], comments = [];
  parse(source, { ...OPTIONS, onToken: tokens, onComment: (block, text, start, end) => comments.push({ block, start, end }) });
  return { tokens, comments };
}

/** Перенос строки по правилам языка: от него зависит, где кончается оператор. */
const BREAK = /[\n\r\u2028\u2029]/u;

/** Одна и та же программа: те же лексемы в том же порядке и те же переносы между ними. */
export function sameProgram(before, after) {
  const a = read(before), b = read(after);
  if (b.comments.length) return false;
  if (a.tokens.length !== b.tokens.length) return false;
  let endA = 0, endB = 0;
  for (let index = 0; index < a.tokens.length; index += 1) {
    const x = a.tokens[index], y = b.tokens[index];
    if (x.type.label !== y.type.label) return false;
    if (before.slice(x.start, x.end) !== after.slice(y.start, y.end)) return false;
    if (BREAK.test(before.slice(endA, x.start)) !== BREAK.test(after.slice(endB, y.start))) return false;
    endA = x.end; endB = y.end;
  }
  return true;
}

/**
 * Текст модуля без комментариев. Перенос строки не убирается ни один: комментарий
 * в несколько строк оставляет свои переносы, однострочный — тот, что за ним.
 * Пробелы перед комментарием убираются — они стоят между лексемами, а не внутри.
 */
export function slim(source) {
  const text = String(source);
  const { comments } = read(text);
  if (!comments.length) return text;
  let out = "", at = 0;
  for (const { block, start, end } of comments) {
    out += text.slice(at, start).replace(/[ \t]+$/u, "");
    if (block) {
      const lines = text.slice(start, end).split(/\r\n|[\n\r\u2028\u2029]/u).length - 1;
      // Комментарий посреди строки («a /* … */ b») не должен склеить соседей.
      out += lines ? "\n".repeat(lines) : (/[ \t\n\r]$/u.test(out) || /^[ \t\n\r]/u.test(text.slice(end, end + 1)) || !out || end === text.length ? "" : " ");
    }
    at = end;
  }
  out += text.slice(at);
  if (!sameProgram(text, out)) throw new Error("после удаления комментариев программа изменилась");
  return out;
}

/**
 * Облачная копия: после комментариев уплотняются пробелы только МЕЖДУ лексемами.
 * Строки, сырые части шаблонов (включая String.raw) и регулярные выражения неизменны.
 * Все переносы сохраняются буквально: ASI и номера строк остаются прежними.
 * Страница пока использует прежний slim: её облегчение — отдельное изменение.
 */
// Если убрать разделитель, эти сочетания стали бы другим оператором или комментарием.
const JOINED = ["++", "--", "**", "==", "!=", "<=", ">=", "<<", ">>", "&&", "||", "??", "+=", "-=", "*=", "/=", "%=", "&=", "^=", "|=", "=>", "?.", "...", "//", "/*", "<!--", "-->"];
const wordToken = token => Boolean(token && (token.type.keyword || ["name", "num", "privateId"].includes(token.type.label)));

/** Нужен ли разделитель между двумя лексемами: имена, числа, флаги regexp, операторы. */
function needsSpace(previous, token, tail, head) {
  if (!previous || token.type.label === "eof") return false;
  if (wordToken(previous) && wordToken(token)) return true;
  if (previous.type.label === "regexp" && wordToken(token)) return true;
  if (previous.type.label === "num" && head.startsWith(".")) return true;
  if (previous.type.label === "." && token.type.label === "num") return true;
  const joined = tail + head;
  return JOINED.some(operator => {
    for (let at = Math.max(0, tail.length - operator.length + 1); at < tail.length; at += 1) {
      if (at + operator.length > tail.length && joined.startsWith(operator, at)) return true;
    }
    return false;
  });
}

export function slimCloud(source) {
  const text = slim(source);
  const { tokens } = read(text);
  let out = "", at = 0, previous = null;
  for (const token of tokens) {
    const raw = text.slice(token.start, token.end);
    const gap = text.slice(at, token.start);
    // Только промежутки МЕЖДУ лексемами: внутри строк/шаблонов не трогаем ни байта.
    // Все пять видов переносов сохраняются буквально, включая CRLF.
    if (BREAK.test(gap)) out += gap.replace(/[^\r\n\u2028\u2029]/gu, "");
    else if (gap && needsSpace(previous, token, out.slice(-4), raw.slice(0, 4))) out += " ";
    out += raw;
    at = token.end;
    previous = token;
  }
  out += text.slice(at);
  // Разделители — осторожное правило, не доказательство. Последнее слово — у разбора.
  if (!sameProgram(text, out)) throw new Error("после уплотнения пробелов программа изменилась");
  return out;
}

/**
 * Что уходит в облако из `lib/`: только то, что живёт там. `settings.js` читает файл с телефона — в облаке его нет,
 * платформа такой импорт не поддержит. И это не потеря: сердцу ключи ВК не нужны, их читают скрипты телефона
 * (`scripts/vk-bot.mjs`), которые берут этот модуль из репозитория. Так же устроены тесты публикации и двери: в
 * облако уходит слепок без того, что нужно только телефону.
 */
const PHONE_ONLY = Object.freeze(["lib/settings.js"]);

/** Модули проекта — те же, что берёт инструмент публикации: schema.js и *.js в lib/, handlers/, endpoints/. */
export function modules(root) {
  const base = join(root, "tgcloud"), found = [];
  const walk = (directory, name) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = `${name}/${entry.name}`;
      if (entry.isDirectory()) walk(join(directory, entry.name), path);
      else if (entry.isFile() && entry.name.endsWith(".js")) found.push(path);
    }
  };
  if (existsSync(join(base, "schema.js"))) found.push("schema.js");
  for (const name of ["lib", "handlers", "endpoints"]) if (existsSync(join(base, name)) && statSync(join(base, name)).isDirectory()) walk(join(base, name), name);
  return found.filter(path => !PHONE_ONLY.includes(path)).sort();
}

/** Вес запроса репетиции в байтах: все модули одной картой JSON — как его собирает `tgcloud run`. */
export function runBody(sources) {
  const named = Object.fromEntries(Object.entries(sources).map(([path, code]) => [path.replace(/\.js$/u, ""), code]));
  return Buffer.byteLength(JSON.stringify({ module: "handlers/message", sources: named, args: { chat: { id: 1, type: "private" }, from: { id: 1 }, text: "/start" }, ctx: { testRun: true } }));
}

/**
 * Что не облегчается: схема базы. Её текст платформа сравнивает с прежним, чтобы
 * решить, менялись ли таблицы; комментариев в ней на сотни байт — трогать незачем.
 */
export const KEPT = Object.freeze(["schema.js"]);

/** Облегчить проект в папке `root`. `write: false` — только посчитать. Возвращает итог в байтах. */
export function slimProject(root, { write = true } = {}) {
  const before = {}, after = {};
  for (const path of modules(root)) {
    const text = readFileSync(join(root, "tgcloud", path), "utf8");
    before[path] = text;
    try { after[path] = KEPT.includes(path) ? text : slimCloud(text); } catch (error) { throw new Error(`${path}: ${error.message}`); }
  }
  const weigh = (map) => Object.values(map).reduce((sum, code) => sum + Buffer.byteLength(code), 0);
  // Пишется всё или ничего: сверка каждого модуля уже прошла.
  if (write) for (const [path, code] of Object.entries(after)) if (code !== before[path]) writeFileSync(join(root, "tgcloud", path), code);
  // Самый тяжёлый модуль после облегчения (0.49.0): у модуля свой предел (`tests/upload.test.mjs`), и подойти к нему
  // незаметно легко — число видно при каждом счёте, а не только когда предел уже пробит.
  const [heaviest, heaviestBytes] = Object.entries(after).map(([path, code]) => [path, Buffer.byteLength(code)]).sort((one, two) => two[1] - one[1])[0] ?? ["", 0];
  return { files: Object.keys(before).length, before: weigh(before), after: weigh(after), body: runBody(after), bodyBefore: runBody(before), heaviest, heaviestBytes };
}

/** Код страницы мини-приложения: `*.js` в самой папке `miniapp/` (картинки в `her/` — данные, их не трогаем). */
export function pageFiles(root) {
  const base = join(root, "miniapp");
  if (!existsSync(base) || !statSync(base).isDirectory()) return [];
  return readdirSync(base, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith(".js")).map(entry => entry.name).sort();
}

/**
 * Облегчить страницу в папке `root` (0.51.0). Пишется всё или ничего: не разобрался хоть один файл — не тронут ни
 * один, и итог несёт `pageError`. Нет страницы или в ней нет кода — пустой итог. `write: false` — только посчитать.
 */
export function slimPage(root, { write = true } = {}) {
  const names = pageFiles(root);
  if (!names.length) return {};
  const base = join(root, "miniapp"), before = {}, after = {};
  const html = existsSync(join(base, "index.html")) ? statSync(join(base, "index.html")).size : 0;
  const weigh = (map) => html + Object.values(map).reduce((sum, code) => sum + Buffer.byteLength(code), 0);
  for (const name of names) before[name] = readFileSync(join(base, name), "utf8");
  for (const name of names) {
    try { after[name] = slim(before[name]); } catch (error) {
      return { page: weigh(before), pageBefore: weigh(before), pageFiles: 0, pageError: `${name}: ${String(error?.message ?? error)}`.slice(0, 200) };
    }
  }
  if (write) for (const name of names) if (after[name] !== before[name]) writeFileSync(join(base, name), after[name]);
  return { page: weigh(after), pageBefore: weigh(before), pageFiles: names.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sizeOnly = process.argv.includes("--size"), here = process.argv.includes("--here");
  const root = process.cwd();
  try {
    if (!sizeOnly && !here && existsSync(join(root, ".git"))) throw new Error("здесь репозиторий (.git): комментарии убираются только из копии для облака. Посчитать вес — «node scripts/slim.mjs --size»");
    const code = slimProject(root, { write: !sizeOnly });
    // Страница — после кода и отдельно: её неудача публикации кода не касается.
    let page = {};
    try { page = slimPage(root, { write: !sizeOnly }); } catch (error) { page = { pageError: String(error?.message ?? error).slice(0, 200) }; }
    console.log(JSON.stringify({ ...code, ...page }));
  } catch (error) {
    console.error(`Облегчить код не вышло: ${error.message}`);
    process.exit(1);
  }
}
