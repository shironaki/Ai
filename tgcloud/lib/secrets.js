/**
 * Deploy-time secret slot. Keep this file EMPTY in git.
 *
 * Telegram Serverless has no environment variables, so a provider key that lives
 * in a GitHub secret can only reach the runtime if it is written into a
 * deployed module at publish time. The **Heart** workflow (`mode: deploy`)
 * fills this file from the secrets, publishes, and restores it immediately.
 *
 * Never commit a real value here. If one appears: rotate the key, then
 * `git checkout -- tgcloud/lib/secrets.js`.
 */
export const AI_API_KEY = "";

/**
 * Числовой Telegram ID владельца — запасной источник: основной лежит в
 * `config.js`. Приходит из GitHub-секрета OWNER_TG_ID только на время
 * публикации. Пусто и там, и здесь — «владелец не задан»: отчёты о поломках
 * копятся, но никому не уходят.
 */
export const OWNER_TG_ID = "";

/**
 * Ключи запасных провайдеров: `{ "имя": "ключ" }`, имя — `id` из
 * `CONFIG.AI_PROVIDERS`. Приходят из GitHub-секрета AI_EXTRA_KEYS (JSON) на
 * время публикации. Пустой объект — запасных провайдеров нет.
 */
export const AI_EXTRA_KEYS = {};

/**
 * Ключ перехода между площадками (0.75.0): им шифруется паспорт, который человек несёт из ВК в Telegram или
 * обратно. Один и тот же ключ у обоих входов: здесь — из GitHub-секрета HANDOFF_KEY, на телефоне — из файла
 * телефона. Пусто — переход закрыт, и сердце говорит это словами, а не молчит.
 */
export const HANDOFF_KEY = "";

/**
 * Короткое имя сообщества ВКонтакте (0.75.1): по нему сердце даёт ссылку «напиши мне в ВК». Не секрет — имя и так
 * видно всем, — но приходит тем же путём, что и ключ перехода: облако Telegram не читает файл телефона. Пусто —
 * ссылки нет, и она честно говорит, что адреса ей не назвали.
 */
export const VK_SCREEN = "";
