/**
 * Вести владельцу: сердце само говорит, что у него сломалось.
 *
 * До этого модуля о поломке можно было узнать только спросив — `/aidiag`
 * показывал состояние, но показывал его тому, кто уже зашёл. Владелец заходит
 * в разное время и живёт в своём часовом поясе, поэтому отчёт идёт первым, а не
 * ждёт вопроса.
 *
 * Что делает жалобу жалобой, а не шумом:
 *   - одна поломка — одно сообщение в сутки; повторы считаются числом;
 *   - не больше шести сообщений в сутки, остальное видно в `/aidiag`;
 *   - подробность чистится от ключей и обрезается: ни текста разговоров, ни
 *     чужих профилей в отчёте нет;
 *   - не дошло (Telegram, блокировка, офлайн) — осталось в очереди и уйдёт со
 *     следующим обновлением. Поэтому «разное время входа» больше не значит
 *     «не увидел».
 *
 * При отказе базы — только аварийное оповещение без обещания сохранности;
 * без владельца — копится в очереди, с закрытым мостом — работает как обычно.
 */

export const NOTICES_KEY = "notices:registry:v1";
export const OUTBOX_KEY = "notices:outbox:v1";
export const FLUSH_KEY = "notices:flush:v1";
/** Какие вести уже сказаны: «я обновилась» и сводка дня не повторяются. */
export const TOLD_KEY = "notices:told:v1";
/** Сколько сообщений о поломках владелец получает за сутки. */
export const MAX_PER_DAY = 6;
/** Через сколько одна и та же поломка снова имеет право на сообщение. */
export const REPEAT_AFTER_MS = 24 * 3600_000;
/** Слишком частые вызовы flush (одно обновление = один проход). */
export const FLUSH_INTERVAL_MS = 60_000;
/** Больше этого очередь не растёт: отказ новому, без вытеснения несказанного. */
export const OUTBOX_LIMIT = 12;
/** Сколько разных поломок помнить для /aidiag. */
export const KEEP = 24;
const DAY = 86_400_000;

/** Что делать — по компоненту, а не по тексту ошибки. */
const DEFAULT_HINTS = Object.freeze({
  provider: "Проверьте строку AI_PROVIDER_KEY в файле ~/.heart.env и опубликуйте заново: bash scripts/phone.sh deploy.",
  telegram: "Telegram не принял сообщение: проверьте, что бот не заблокирован.",
  storage: "Хранилище не отвечает — работаю без памяти.",
  bridge: "Мост к сестре: канал, секрет и её бот. Пока она молчит, я отвечаю сама и её не жду.",
  // Совет о моделях зависит от причины и передаётся с вестью; это — на случай, если его не передали.
  brains: "Подробности — скажите мне «статус»: там причина и срок.",
  handler: "Подробности — скажите мне «статус».",
  health: "Подробности — скажите мне «статус».",
});

/**
 * Всё, что похоже на секрет, вырезается до сохранения: отчёт о поломке не
 * должен сам становиться утечкой.
 */
const SECRET_SHAPES = Object.freeze([
  /\b\d{6,}:[A-Za-z0-9_-]{20,}\b/gu, // токен бота
  /\b(?:sk|pk|gsk|xai|hf)[-_][A-Za-z0-9_-]{8,}\b/gu, // ключи провайдеров
  /\b[A-Za-z0-9_-]{32,}\b/gu, // длинные случайные строки, включая наши секреты
]);

export function redactDetail(value, limit = 160) {
  let text = String(value ?? "").replace(/\s+/gu, " ").trim();
  for (const shape of SECRET_SHAPES) text = text.replace(shape, "«скрыто»");
  return text.slice(0, limit);
}

function slug(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/gu, "_")
    .replace(/_+/gu, "_")
    .replace(/^[_.:-]+|[_.:-]+$/gu, "")
    .slice(0, 64) || "unknown";
}

/** Устойчивый ключ поломки: перезапуск не делает её новой. */
export function fingerprintOf(component, code) {
  return `${slug(component)}:${slug(code)}`;
}

/**
 * Три тона вести. «Сломалось» — не работает; «работает хуже» — работает, но не
 * так; «к сведению» — не поломка вовсе: всё работает, владельцу просто стоит
 * знать (дневной лимит основной модели вышел, отвечает запасная). Раньше третьего
 * тона не было, и такая весть читалась как ошибка, которую надо чинить.
 */
const SEVERITIES = Object.freeze(["fault", "degraded", "info"]);
const severityOf = (value) => (SEVERITIES.includes(value) ? value : "fault");
const HEADS = Object.freeze({
  fault: "🚨 Хозяин, у меня это сломалось",
  degraded: "△ Хозяин, у меня это работает хуже",
  info: "ℹ️ Хозяин, к сведению — это не поломка",
});

/** Текст, который владелец увидит в личке. */
export function incidentText({ title = "", detail = "", count = 1, hint = "", fingerprint = "", severity = "fault" } = {}) {
  const head = HEADS[severityOf(severity)];
  const lines = [head, "━━━━━━━━━━━━━━━━━━━━", `Где: ${title}`, `Что: ${detail || "без подробностей"}`];
  if (count > 1) lines.push(`Повтор: ${count} ${plural(count)} за сутки`);
  if (hint) lines.push(`Что делать: ${hint}`);
  if (fingerprint) lines.push(`Код: ${fingerprint}`);
  return lines.join("\n");
}

export function plural(count, one = "раз", few = "раза", many = "раз") {
  const value = Math.abs(Number(count) || 0) % 100;
  const last = value % 10;
  if (value > 10 && value < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

export function createNotices({ store = null, send = null, ownerId = null, now = () => Date.now(), maxPerDay = MAX_PER_DAY, repeatAfterMs = REPEAT_AFTER_MS, hints = {} } = {}) {
  const owner = ownerId == null || String(ownerId).trim() === "" || String(ownerId) === "0" ? null : String(ownerId);
  const memory = new Map(), emergency = new Map();
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  const finite = n => Number.isFinite(n) && n >= 0;
  const integer = n => Number.isSafeInteger(n) && n >= 0;
  const lease = item => item.leaseUntil ?? 0;
  const attempt = item => item.attempt ?? 0;
  const storageFailure = () => ({ ok: false, queued: false, code: "storage_unavailable" });
  const same = (a, b) => a.id === b.id && attempt(a) === attempt(b) && lease(a) === lease(b);
  function box(value) {
    if (value == null) return { version: 1, items: [] };
    if (!object(value) || value.version !== 1 || !Array.isArray(value.items)
      || new Set(value.items.map(item => item?.id)).size !== value.items.length
      || value.items.some(item => !object(item) || typeof item.id !== "string" || !item.id || typeof item.text !== "string" || !item.text.trim() || item.text.length > 3800
        || (item.key != null && typeof item.key !== "string") || (item.fingerprint != null && typeof item.fingerprint !== "string")
        || (item.tries != null && !integer(item.tries)) || !finite(item.at) || !finite(lease(item)) || !integer(attempt(item)) || attempt(item) >= Number.MAX_SAFE_INTEGER)
      || ["keys", "reports"].some(key => value[key] != null && (!object(value[key]) || Object.values(value[key]).some(at => !finite(at))))
      || (value.seq != null && !integer(value.seq)) || (value.used != null && !integer(value.used))
      || (value.lastFlush != null && !finite(value.lastFlush))) throw Error("notices unavailable");
    return value;
  }
  function registry(value) {
    if (value == null) return { version: 1, items: {} };
    if (!object(value) || value.version !== 1 || !object(value.items) || Object.values(value.items).some(item => !object(item) || !finite(item.lastAt) || !integer(item.count))) throw Error("notices unavailable");
    return value;
  }
  async function read(key) {
    if (!store) return memory.has(key) ? clone(memory.get(key)) : null;
    const seen = await store.getChecked(key);
    if (!seen.ok) throw Error("notices unavailable");
    return seen.value;
  }
  async function update(key, validate, change) {
    try {
      if (store) return await store.update(key, value => change(validate(value)), { strict: true, tries: 16 });
      const next = change(validate(memory.has(key) ? clone(memory.get(key)) : null));
      if (next == null) return false;
      memory.set(key, clone(next)); return true;
    } catch { return false; }
  }
  const recent = (items, limit) => Object.fromEntries(Object.entries(items).sort((a, b) => Number(a[1]) - Number(b[1])).slice(-limit));
  const dayOf = at => new Date(at).toISOString().slice(0, 10);

  /** Текст, квота и подавление повторов принимаются одной условной записью. */
  async function enqueue({ key = "", text, fingerprint = "tell", incident = false, legacyAt = 0 }) {
    let result;
    let oldKeys = {}, used = 0;
    try {
      if (key) {
        const old = await read(TOLD_KEY);
        if (old != null && (!object(old) || !object(old.keys))) throw Error("legacy notices unavailable");
        oldKeys = old?.keys ?? {};
      }
      if (incident) {
        const old = await read(`notices:day:${dayOf(now())}`);
        if (old != null && !integer(old)) throw Error("legacy quota unavailable");
        used = old ?? 0;
      }
    } catch { return storageFailure(); }
    const written = await update(OUTBOX_KEY, box, current => {
      result = null;
      const pending = current.items.find(item => key ? item.key === key || item.id === `tell:${key}` : incident && item.fingerprint === fingerprint);
      const last = Math.max(Number(current.reports?.[fingerprint]) || 0, legacyAt);
      if (pending) { result = { ok: true, queued: true, duplicate: true, id: pending.id }; return null; }
      if ((key && (Object.hasOwn(oldKeys, key) || Object.hasOwn(current.keys ?? {}, key))) || (incident && last > 0 && now() - last < repeatAfterMs)) {
        result = { ok: true, queued: false, duplicate: true }; return null;
      }
      const count = current.day === dayOf(now()) ? current.used ?? used : used;
      if (incident && count >= maxPerDay) { result = { ok: true, queued: false, code: "daily_cap" }; return null; }
      if (current.items.length >= OUTBOX_LIMIT) { result = { ok: false, queued: false, code: "outbox_full" }; return null; }
      const seq = (current.seq ?? 0) + 1;
      if (!integer(seq)) return null;
      const id = key ? `tell:${key}` : `notice:${now()}:${seq}`;
      result = { ok: true, queued: true, id };
      return { ...current, seq, items: [...current.items, { id, ...(key ? { key } : {}), fingerprint, text, at: now(), tries: 0, attempt: 0, leaseUntil: 0 }],
        ...(incident ? { day: dayOf(now()), used: count + 1, reports: recent({ ...current.reports, [fingerprint]: now() }, KEEP) } : {}) };
    });
    return written || result?.duplicate || !result?.id ? result ?? storageFailure() : storageFailure();
  }

  /** Аренда защищает от одновременной отправки, но сеть и БД не транзакция. */
  async function flush({ force = false, limit = 4, onlyId = null } = {}) {
    let initial;
    try {
      initial = box(await read(OUTBOX_KEY));
      if (!initial.items.length) return { ok: true, sent: 0, failed: 0, pending: 0 };
      const last = initial.lastFlush ?? await read(FLUSH_KEY) ?? 0;
      if (!force && now() - Number(last) < FLUSH_INTERVAL_MS) return { ok: true, skipped: "interval", sent: 0, pending: initial.items.length };
    } catch { return { ok: false, code: "storage_unavailable", sent: 0, pending: null }; }
    if (!owner || typeof send !== "function") return { ok: false, code: owner ? "send_unavailable" : "owner_unknown", sent: 0, pending: initial.items.length };
    const visited = new Set(); let sent = 0, failed = 0, messageId = null, code;
    for (let round = 0; round < Math.max(0, Math.min(OUTBOX_LIMIT, Number(limit) || 0)); round++) {
      let claimed = null;
      const taken = await update(OUTBOX_KEY, box, current => {
        claimed = null;
        const item = current.items.find(entry => !visited.has(entry.id) && (!onlyId || entry.id === onlyId) && lease(entry) <= now());
        if (!item) return null;
        claimed = { ...item, leaseUntil: now() + 120_000, attempt: attempt(item) + 1 };
        return { ...current, lastFlush: now(), items: current.items.map(entry => entry === item ? claimed : entry) };
      });
      if (!taken) { if (claimed) code = "storage_unavailable"; break; }
      visited.add(claimed.id);
      let result;
      try { result = await send(owner, claimed.text); }
      catch {
        failed++;
        await update(OUTBOX_KEY, box, current => ({ ...current, items: current.items.map(item => same(item, claimed) ? { ...item, leaseUntil: 0, tries: (Number(item.tries) || 0) + 1 } : item) }));
        if (failed >= 2) break;
        continue;
      }
      if (store && (!Number.isSafeInteger(result?.message_id) || result.message_id <= 0)) { failed++; code = "send_unconfirmed"; break; }
      sent++; messageId = result?.message_id ?? null;
      const settled = await update(OUTBOX_KEY, box, current => {
        const item = current.items.find(entry => same(entry, claimed));
        if (!item) return null;
        const key = item.key || (item.id.startsWith("tell:") ? item.id.slice(5) : "");
        return { ...current, items: current.items.filter(entry => entry !== item),
          ...(key ? { keys: recent({ ...current.keys, [key]: now() }, 80) } : {}) };
      });
      if (!settled) { code = "confirmation_lost"; break; }
    }
    return { ok: !failed && !code, ...(code ? { code } : {}), sent, failed, messageId, pending: await pending().catch(() => null) };
  }

  /** Сохранить до отправки; старые TOLD читаются, новые квитанции — с outbox. */
  async function tell({ key = "", text = "" } = {}) {
    const clean = String(text ?? "").trim().slice(0, 3800);
    if (!clean) return { ok: false, code: "empty", sent: 0 };
    const kept = await enqueue({ key: String(key ?? ""), text: clean });
    if (!kept.ok || !kept.queued) return { ...kept, sent: 0 };
    const delivered = await flush({ force: true, limit: 1, onlyId: kept.id });
    return { ...delivered, queued: delivered.pending == null || delivered.pending > 0, ...(kept.duplicate ? { duplicate: true } : {}) };
  }

  /** Красивое сообщение не заменяет подтверждение сохранённого инцидента. */
  async function report({ component = "bot", code = "error", title = "", detail = "", severity = "fault", hint = "" } = {}) {
    const fingerprint = fingerprintOf(component, code), at = now();
    const clean = redactDetail(detail, 240), label = redactDetail(title || component, 48);
    let entry;
    const recorded = await update(NOTICES_KEY, registry, current => {
      const previous = current.items[fingerprint];
      entry = { fingerprint, component: slug(component), title: label, code: slug(code), detail: clean, severity: severityOf(severity), firstAt: previous?.firstAt ?? at,
        lastAt: at, count: (Number(previous?.count) || 0) + 1, reportedAt: Number(previous?.reportedAt) || 0, suppressed: Number(previous?.suppressed) || 0 };
      return { ...current, items: Object.fromEntries(Object.entries({ ...current.items, [fingerprint]: entry }).sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, KEEP)) };
    });
    const text = incidentText({ title: label, detail: clean, count: entry?.count ?? 1, hint: redactDetail(hint || hints[component] || DEFAULT_HINTS[component] || "", 600), fingerprint, severity });
    if (!recorded) {
      // Единственное аварийное исключение: метаданные сбоя, не произвольная
      // сохранённая весть. Только хозяину, раз на отпечаток за жизнь изолята;
      // не выдаём за надёжную очередь, не ставим постоянную отметку.
      let sent = 0;
      if (!emergency.has(fingerprint) && emergency.size < maxPerDay) {
        emergency.set(fingerprint, true);
        if (owner && typeof send === "function") { try { await send(owner, text); sent = 1; } catch { /* без обещания очереди */ } }
      }
      return { ok: false, code: "storage_unavailable", queued: false, durable: false, sent, fingerprint };
    }
    const kept = await enqueue({ text, fingerprint, incident: true, legacyAt: entry.reportedAt });
    if (!kept.ok) return { ...kept, sent: 0, fingerprint, count: entry.count };
    if (!kept.duplicate && kept.queued) await update(NOTICES_KEY, registry, current => {
      const item = current.items[fingerprint];
      return !item ? null : { ...current, items: { ...current.items, [fingerprint]: { ...item, reportedAt: at } } };
    });
    if (!kept.queued) return { ...kept, sent: 0, fingerprint, count: entry.count };
    const delivered = await flush({ force: true, limit: 1, onlyId: kept.id });
    return { ...delivered, queued: delivered.pending == null || delivered.pending > 0, duplicate: Boolean(kept.duplicate), fingerprint, count: entry.count, text };
  }

  async function list({ limit = 8, withinMs = DAY } = {}) {
    const current = registry(await read(NOTICES_KEY));
    return Object.values(current.items).filter(item => now() - item.lastAt <= withinMs).sort((a, b) => b.lastAt - a.lastAt).slice(0, Math.max(1, limit));
  }
  async function text({ limit = 5 } = {}) {
    const items = await list({ limit });
    if (!items.length) return "Сбои: нет — за сутки ничего не ломалось.";
    return ["Сбои (за сутки):", ...items.map(item => `${item.severity === "degraded" ? "△" : item.severity === "info" ? "ℹ️" : "✕"} ${item.title}: ${item.detail}${Number(item.count) > 1 ? ` · ${item.count} ${plural(item.count)}` : ""}`)].join("\n");
  }
  async function pending() { return box(await read(OUTBOX_KEY)).items.length; }
  return Object.freeze({ configured: Boolean(store), ownerKnown: owner != null, report, tell, flush, list, text, pending, redactDetail, fingerprintOf, incidentText });
}
