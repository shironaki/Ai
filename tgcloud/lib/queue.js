/**
 * Отложенные обычные ответы: до двух вопросов человеку, двадцати всего, сутки.
 * Взятие — аренда, не удаление: оборванный изолят не уносит вопрос с собой.
 * Подтверждённая отправка снимает запись; сеть и БД не общая транзакция,
 * поэтому при потере подтверждения возможен повтор. Новый ключ не нужен.
 */
export const QUEUE_KEY = "heart:queue:v1";
const DAY = 86_400_000;
const clone = value => JSON.parse(JSON.stringify(value));
const safe = n => Number.isSafeInteger(n) && n >= 0;
const lease = item => Number(item.leaseUntil ?? 0);
const attempt = item => Number(item.attempt ?? 0);
const sameClaim = (a, b) => a.id === b.id && lease(a) === lease(b) && attempt(a) === attempt(b) && lease(a) > 0;

export function createQueue({ store = null, now = () => Date.now(), limit = 20, perUser = 2, ttlMs = DAY, leaseMs = 120_000 } = {}) {
  let memory = { seq: 0, items: [] };
  function state(value) {
    if (value == null) return { seq: 0, items: [] };
    if (typeof value !== "object" || Array.isArray(value) || !safe(value.seq) || !Array.isArray(value.items)
      || new Set(value.items.map(item => item?.id)).size !== value.items.length
      || value.items.some(item => !item || !safe(item.id) || item.id < 1 || item.id > value.seq
        || item.chatId == null || item.userId == null || typeof item.prompt !== "string" || item.prompt.length > 2000
        || !Number.isFinite(item.at) || item.at < 0
        || ["after", "leaseUntil"].some(key => item[key] != null && (!Number.isFinite(item[key]) || item[key] < 0))
        || (item.attempt != null && !safe(item.attempt)))) throw Error("queue unavailable");
    return value;
  }
  async function read() {
    if (!store) return clone(memory);
    const seen = await store.getChecked(QUEUE_KEY);
    if (!seen.ok) throw Error("queue unavailable");
    return state(seen.value);
  }
  async function update(change) {
    try {
      if (store) return await store.update(QUEUE_KEY, value => change(state(value)), { strict: true, tries: 8 });
      const next = change(clone(memory));
      if (next == null) return false;
      memory = clone(next); return true;
    } catch { return false; }
  }
  const fresh = entry => now() - entry.at < ttlMs;

  /** Успех — только после подтверждённого CAS, лимиты внутри него. */
  async function push(item = {}) {
    let result;
    const written = await update(current => {
      result = null;
      const items = current.items.filter(fresh);
      if (items.filter(entry => String(entry.userId) === String(item.userId)).length >= perUser) {
        result = { ok: false, code: "user_cap", size: items.length }; return null;
      }
      if (items.length >= limit) { result = { ok: false, code: "full", size: items.length }; return null; }
      if (current.seq >= Number.MAX_SAFE_INTEGER || item.chatId == null || item.userId == null) return null;
      const entry = {
        id: current.seq + 1, chatId: item.chatId, userId: item.userId,
        messageId: item.messageId ?? null, threadId: item.threadId ?? null,
        prompt: String(item.prompt ?? "").slice(0, 2000), note: String(item.note ?? "").slice(0, 600),
        isPrivate: Boolean(item.isPrivate), name: String(item.name ?? "").slice(0, 32), at: now(),
        after: Number.isFinite(Number(item.after)) && Number(item.after) > now() ? Number(item.after) : 0,
      };
      result = { ok: true, id: entry.id, size: items.length + 1 };
      return { ...current, seq: entry.id, items: [...items, entry] };
    });
    return written || result?.ok === false ? result : { ok: false, code: "storage_unavailable", size: 0 };
  }

  /** Вопрос остаётся на диске и учитывается в квотах до settle или TTL. */
  async function take() {
    let result;
    const written = await update(current => {
      result = null;
      const items = current.items.filter(fresh), dropped = current.items.length - items.length;
      const index = items.findIndex(entry => Number(entry.after ?? 0) <= now() && lease(entry) <= now() && attempt(entry) < Number.MAX_SAFE_INTEGER);
      result = { item: null, dropped, ...(index < 0 && items.length ? { later: items.length } : {}) };
      if (index < 0) return dropped ? { ...current, items } : null;
      const item = { ...items[index], leaseUntil: now() + leaseMs, attempt: attempt(items[index]) + 1 };
      result = { item, dropped };
      return { ...current, items: items.map((entry, i) => i === index ? item : entry) };
    });
    if (!written && (result?.item || result?.dropped)) return { item: null, dropped: 0 };
    return result ?? { item: null, dropped: 0 };
  }

  /** Только нынешняя аренда вправе снять или вернуть вопрос; старое не воскресает. */
  async function changeClaim(item, change) {
    if (!item) return false;
    return update(current => {
      const found = current.items.find(entry => sameClaim(entry, item));
      if (!found) return null;
      return { ...current, items: current.items.flatMap(entry => entry === found ? change(entry) : [entry]) };
    });
  }
  const settle = item => changeClaim(item, () => []);
  const giveBack = (item, { after = 0 } = {}) => changeClaim(item, entry => [{ ...entry, leaseUntil: 0,
    after: Number.isFinite(Number(after)) && Number(after) > now() ? Number(after) : 0 }]);
  const owns = async item => Boolean(item && (await read()).items.some(entry => sameClaim(entry, item) && fresh(entry) && lease(entry) > now()));
  const count = async test => (await read()).items.filter(entry => fresh(entry) && test(entry)).length;
  const size = () => count(() => true);
  const later = () => count(entry => Number(entry.after ?? 0) > now() || lease(entry) > now());
  const waiting = ({ chatId, userId } = {}) => count(entry => String(entry.chatId) === String(chatId) && String(entry.userId) === String(userId));
  const dropWhere = test => update(current => ({ ...current, items: current.items.filter(entry => !test(entry)) }));
  return Object.freeze({ push, take, settle, giveBack, owns, size, waiting, later, dropWhere });
}
