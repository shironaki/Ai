/**
 * ВКонтакте (идея 217, 0.72.12): второй вход рядом с Telegram.
 *
 * Сердце (`lib/heart.js`) не знает, откуда пришло слово: оно получает сообщение формата Telegram (`chat`, `from`,
 * `text`) и отвечает через `api.sendMessage`. Поэтому транспорт ВК — тонкий слой, а не второе сердце:
 *
 *   событие Bots Long Poll  →  `heard`  →  сообщение вида Telegram  →  сердце  →  `answer`  →  messages.send
 *
 * Что берётся у ВК и как это проверено — `docs/VK.md`. Здесь нет сети: `api.send` — то, что подставит вызывающий
 * (`scripts/vk.mjs` для живого запуска, тест — для проверки перевода). Так же устроены и обработчики Telegram:
 * тонкая оболочка, вся логика в сердце.
 */

/**
 * Событие Bots Long Poll → что с ним делать.
 *   message — разговор: `message` в формате Telegram, его отдают сердцу (`heart.onMessage`);
 *   allow   — человек разрешил сообщения сообществу (ВК не присылает отдельного «начал диалог»): это приветствие;
 *   skip    — не её дело: своё сообщение, чужое сообщество, служебное событие.
 */

/** ВК разрешает до 4096 знаков в сообщении; сердце режет по 3900 — здесь свой предел с запасом на разметку. */
export const VK_LIMIT = 4096;

/** Беседа ВК: `peer_id` от 2 000 000 000 — это чат (у личных он равен id человека). */
const CHAT_START = 2_000_000_000;

/**
 * Длинный текст — частями, как сердце в Telegram (`partsOf`): по абзацу, затем по фразе, затем по слову. Никогда
 * посреди слова: человек читает это глазами.
 */
export function partsOf(text, limit = 3900) {
  const out = [];
  let rest = String(text ?? "");
  while (rest.length > limit) {
    const slice = rest.slice(0, limit);
    const floor = limit * 0.4;
    let at = slice.lastIndexOf("\n\n");
    if (at < floor) at = slice.lastIndexOf("\n");
    if (at < floor) at = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "), slice.lastIndexOf("… ")) + 1;
    if (at < floor) at = slice.lastIndexOf(" ");
    if (at < floor) at = limit;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out.length ? out : [""];
}

/**
 * Где она есть (0.75.1). Владелец: «спросит человек, где ты ещё обитаешь, или же есть ли ты в других соц сетях — а она
 * даст ссылку для перехода к боту в ВК». Ссылку она умеет собрать сама, а вот **адрес сообщества** знает только
 * телефон: он в `VK_GROUP` (номер) и в коротком имени — короткое имя и есть адрес.
 *
 * `VK_SCREEN` — короткое имя сообщества без `@` («angelfredoom»): из него выходит `https://vk.me/<имя>`, ссылка на
 * личный разговор с Аи в ВК. Номер сообщества в ссылку не годится — `vk.me/club123` в браузере откроет сообщество,
 * но не диалог. Пусто или мусор — ссылки нет, и сердце честно говорит, чего не хватает.
 *
 * 0.75.2: владелец дал адрес целиком — `https://vk.ru/angelfredoom`. Поэтому принимается и адрес: хвост после
 * `vk.ru/` (и старого `vk.com/`) — это и есть короткое имя, а `?w=…`, `@` и слэш в конце отбрасываются. Чат
 * приложения ВК присылает ссылки в виде `vk.me/join/…` — такой хвост коротким именем не считается: в нём три
 * части через слэш, а имя одно.
 */
export function vkScreen(value) {
  const raw = String(value ?? "").trim();
  const tail = raw.replace(/^https?:\/\//u, "").replace(/^(?:www\.|m\.)?vk\.(?:ru|com)\/?/iu, "").replace(/[?#].*$/u, "").replace(/\/+$/u, "").replace(/^@/u, "");
  const name = tail || raw.replace(/^@/u, "");
  return /^[A-Za-z0-9._]{3,64}$/u.test(name) ? name : "";
}

/**
 * Ссылка «написать ей в ВК» и ссылка «где она есть». Пусто — если короткого имени нет.
 * 0.75.2: адрес собирается на `vk.ru` — так владелец назвал его сам; `vk.me` по-прежнему открывается, но
 * показывает адрес `vk.ru`, а не `vk.com`.
 */
export const vkChatLink = (screen) => {
  const name = vkScreen(screen);
  return name ? `https://vk.ru/${name}` : "";
};

/**
 * Вложение ВК → поле сообщения Telegram, которое сердце уже понимает (`senseOf` в `heart.js`: photo, video, voice,
 * file, sticker, gif). Неизвестное вложение не выдумывается: тогда это просто сообщение без медиа.
 */
function mediaOf(attachments = []) {
  const of = (type) => attachments.find(item => item?.type === type);
  const photo = of("photo");
  if (photo) return { photo: [{ file_id: `${photo.photo?.owner_id ?? 0}_${photo.photo?.id ?? 0}`, width: 0, height: 0 }] };
  const sticker = of("sticker");
  if (sticker) return { sticker: { file_id: `${sticker.sticker?.owner_id ?? 0}_${sticker.sticker?.id ?? 0}`, emoji: sticker.sticker?.emoji ?? "" } };
  const doc = of("doc");
  if (doc) {
    const kind = String(doc.doc?.ext ?? "").toLowerCase();
    const isVoice = kind === "ogg" || kind === "mp3" || doc.doc?.type === 5;
    return { [isVoice ? "voice" : "document"]: { file_id: `${doc.doc?.owner_id ?? 0}_${doc.doc?.id ?? 0}`, file_name: doc.doc?.title ?? "" } };
  }
  const video = of("video");
  if (video) return { video: { file_id: `${video.video?.owner_id ?? 0}_${video.video?.id ?? 0}` } };
  const audio = of("audio") ?? of("audio_message");
  if (audio) return { audio: { file_id: `${audio.audio?.owner_id ?? 0}_${audio.audio?.id ?? 0}` } };
  return {};
}

export function createVk({ token = "", groupId = 0, api = null } = {}) {
  if (!token || typeof token !== "string") throw new Error("ВК: нет токена сообщества (token)");
  if (!Number.isSafeInteger(Number(groupId)) || Number(groupId) <= 0) throw new Error("ВК: нет номера сообщества (group)");
  const group = Number(groupId);
  // Счётчик частей: random_id у каждой свой — по нему ВК отличает сообщения и схлопывает повторы.
  let serial = 0;
  const nextId = () => {
    serial = (serial + 1) % 1_000_000;
    return (Date.now() % 1_000_000_000) * 1000 + serial;
  };

  /**
   * Событие Long Poll (или Callback API) → `{ kind, message? }`.
   * Формат события и то, что ВК присылает вместо «начал диалог», — `docs/VK.md`.
   */
  function heard(event = {}) {
    if (!event || typeof event !== "object") return { kind: "skip" };
    // Чужое сообщество: Long Poll иногда приносит лишнее — не её разговор.
    if (event.group_id != null && Number(event.group_id) !== group) return { kind: "skip" };
    if (event.type === "confirmation") return { kind: "confirm" };
    // Пользователь разрешил сообщения сообществу — единственный случай, когда она может написать первой.
    if (event.type === "message_allow") return { kind: "allow", userId: Number(event.object?.user_id) || 0 };
    if (event.type !== "message_new") return { kind: "skip" };
    const raw = event.object?.message ?? event.object ?? {};
    if (Number(raw.out) === 1) return { kind: "skip" };
    const peer = Number(raw.peer_id) || 0, from = Number(raw.from_id) || peer;
    if (!peer) return { kind: "skip" };
    const chat = peer >= CHAT_START;
    const text = String(raw.text ?? "");
    return {
      kind: "message",
      message: {
        // Номер сообщения ВК — тот же смысл, что `message_id` Telegram: по нему узнают ответ на её слова.
        message_id: Number(raw.id) || 0,
        chat: { id: peer, type: chat ? "supergroup" : "private" },
        from: { id: from, first_name: "", is_bot: false },
        ...(text ? { text } : {}),
        ...mediaOf(Array.isArray(raw.attachments) ? raw.attachments : []),
      },
    };
  }

  /**
   * Ответ в ВК: `messages.send` частями. `peer_id` — куда (личка или беседа), `random_id` — свой у каждой части.
   * Отказ отправки — `{ ok: false, code: "send_failed" }`, как у сердца: не исключение.
   */
  async function answer({ peerId = 0, text = "", ...rest } = {}) {
    const peer = Number(peerId) || 0;
    if (!peer || !api?.send) return { ok: false, code: "send_failed" };
    const parts = partsOf(text).filter(part => part.length > 0);
    let last = null;
    try {
      for (const part of parts.length ? parts : [""]) {
        last = await api.send({ access_token: token, peer_id: peer, message: part, random_id: nextId(), ...rest });
      }
      return { ok: true, messageId: Number.isSafeInteger(last) ? last : last?.message_id ?? null, parts: Math.max(1, parts.length) };
    } catch {
      return { ok: false, code: "send_failed" };
    }
  }

  return {
    heard, answer, partsOf,
    // Сердце ждёт исключение при отказе, а не {ok:false}: иначе оно удаляло
    // отложенный вопрос как доставленный. answer для прочих вызовов прежний.
    sendMessage: async ({ chat_id, text }) => {
      const result = await answer({ peerId: chat_id, text });
      if (!result.ok || !Number.isSafeInteger(result.messageId) || result.messageId <= 0) throw Error("VK send unconfirmed");
      return { message_id: result.messageId };
    },
    group,
    /** Строка подтверждения Callback API: её ВК ждёт дословно. */
    confirm: (code = "") => String(code ?? ""),
  };
}
