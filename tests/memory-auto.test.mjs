import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { openLocalDb } from "../tgcloud/lib/localkit.js";
const api = await import("../scripts/memory-backup.mjs");
const home = async fn => {
  const root = fs.mkdtempSync(join(tmpdir(), "ai-auto-")), database = join(root, "live.db"), directory = join(root, "copies"), keyFile = join(root, "recovery.aikey");
  const db = await openLocalDb(database);
  try {
    await db.run("INSERT INTO kv_state VALUES (:key,:value,:at)", { key: "private", value: "секретная память", at: 12 });
    api.createKey(keyFile);
    await fn({ database, directory, keyFile, keep: 2 }, db, root);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
};
const names = dir => fs.readdirSync(dir).filter(x => x.endsWith(".aib"));

test("автокопии выключены по умолчанию; явное включение требует отдельный ключ и папку", () => {
  assert.equal(api.backupOptions({}, "/db"), null);
  assert.equal(api.backupOptions({ VK_BACKUP: "0", VK_BACKUP_KEY: "/key" }, "/db"), null);
  assert.throws(() => api.backupOptions({ VK_BACKUP: "1" }, "/db"));
  const cfg = api.backupOptions({ VK_BACKUP: "1", VK_BACKUP_DIR: "/copies", VK_BACKUP_KEY: "/keys/recovery.aikey" }, "/live.db");
  assert.equal(cfg.everyMs, 21600000); assert.equal(cfg.keep, 7); assert.equal(cfg.database, "/live.db");
});

test("период/число копий строго ограничены; ключ и база вне папки архивов", () => {
  assert.equal(typeof api.backupOptions, "function");
  const env = { VK_BACKUP: "1", VK_BACKUP_DIR: "/copies", VK_BACKUP_KEY: "/key" };
  for (const value of ["NaN", "0", "-1", "1.5", "100000000"]) {
    assert.throws(() => api.backupOptions({ ...env, VK_BACKUP_EVERY: value }, "/db"));
    assert.throws(() => api.backupOptions({ ...env, VK_BACKUP_KEEP: value }, "/db"));
  }
  assert.throws(() => api.backupOptions({ ...env, VK_BACKUP_KEY: "/copies/recovery.aikey" }, "/db"));
  assert.throws(() => api.backupOptions(env, "/copies/live.db"));
});

test("реальная WAL-память: новые архивы проверяются восстановлением, хранятся последние два", () => home(async opts => {
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await api.rotateBackups({ ...opts, now: 1800000000000 + i * 1000 }));
  assert.equal(names(opts.directory).length, 2); assert.equal(results[3].removed, 1);
  assert.equal(results[3].rows, 1);
  for (const name of names(opts.directory)) {
    const input = join(opts.directory, name);
    assert.equal(await api.probeRestore({ input, keyFile: opts.keyFile }), 1);
    assert.equal(fs.statSync(input).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(input).includes(Buffer.from("секретная память")), false);
  }
  assert.equal(fs.statSync(opts.directory).mode & 0o777, 0o700);
}));

test("отказ проверки новой копии не удаляет прежние и не объявляется успехом", () => home(async opts => {
  await api.rotateBackups(opts); const old = names(opts.directory);
  await assert.rejects(api.rotateBackups(opts, { probe: async () => { throw Error("SECRET"); } }));
  assert.deepEqual(names(opts.directory), old);
}));

test("неверный/широко доступный ключ не удаляет старые копии и не создаётся автоматически", () => home(async (opts, db, root) => {
  await api.rotateBackups(opts); const old = names(opts.directory);
  fs.chmodSync(opts.keyFile, 0o644);
  await assert.rejects(api.rotateBackups(opts)); assert.deepEqual(names(opts.directory), old);
  const missing = join(root, "missing.aikey");
  await assert.rejects(api.rotateBackups({ ...opts, keyFile: missing })); assert.equal(fs.existsSync(missing), false);
}));

test("после смены ключа старые зашифрованные копии не стираются новым ключом", () => home(async (opts, db, root) => {
  await api.rotateBackups(opts); const old = names(opts.directory)[0];
  const keyFile = join(root, "other.aikey"); api.createKey(keyFile);
  const result = await api.rotateBackups({ ...opts, keyFile, keep: 1 });
  assert.equal(result.skipped, 1); assert.ok(names(opts.directory).includes(old));
  assert.equal(names(opts.directory).length, 2);
}));

test("чужие файлы, повреждённый архив и ссылка не участвуют в удалении", () => home(async (opts, db, root) => {
  await api.rotateBackups(opts);
  const bad = "vk-20260101T000000000Z-0123456789abcdef0123456789abcdef.aib";
  fs.writeFileSync(join(opts.directory, bad), "keep", { mode: 0o600 });
  fs.writeFileSync(join(opts.directory, "manual.aib"), "manual", { mode: 0o600 });
  const link = "vk-20250101T000000000Z-0123456789abcdef0123456789abcdef.aib";
  fs.writeFileSync(join(root, "target"), "target", { mode: 0o600 }); fs.symlinkSync(join(root, "target"), join(opts.directory, link));
  const result = await api.rotateBackups({ ...opts, keep: 1 });
  assert.equal(result.skipped, 2);
  assert.equal(fs.readFileSync(join(opts.directory, bad), "utf8"), "keep");
  assert.equal(fs.readFileSync(join(opts.directory, "manual.aib"), "utf8"), "manual");
  assert.equal(fs.readFileSync(join(root, "target"), "utf8"), "target");
}));

test("откат часов и одинаковая миллисекунда не перезаписывают архив и сохраняют текущую копию", () => home(async opts => {
  await api.rotateBackups({ ...opts, now: 1800000000000 });
  const a = await api.rotateBackups({ ...opts, now: 1700000000000, keep: 1 });
  const b = await api.rotateBackups({ ...opts, now: 1700000000000, keep: 2 });
  assert.notEqual(a.file, b.file); assert.ok(fs.existsSync(b.file));
  assert.equal(names(opts.directory).length, 2);
}));

test("общая или подменённая папка архивов отвергается, база остаётся на месте", () => home(async (opts, db, root) => {
  const shared = join(root, "shared"); fs.mkdirSync(shared, { mode: 0o700 });
  // mkdir modes are filtered by umask (Termux commonly uses 077).
  // Make the unsafe fixture actually readable by others under either mask.
  fs.chmodSync(shared, 0o755);
  assert.equal(fs.statSync(shared).mode & 0o777, 0o755);
  await assert.rejects(api.rotateBackups({ ...opts, directory: shared }));
  // Isolate the symlink rejection from the permissions rejection.
  fs.chmodSync(shared, 0o700);
  const link = join(root, "link"); fs.symlinkSync(shared, link);
  await assert.rejects(api.rotateBackups({ ...opts, directory: link }));
  assert.equal((await db.get("SELECT value FROM kv_state WHERE key='private'")).value, "секретная память");
}));

test("проба восстановления работает без открытого файла и отказывает повреждённому архиву", () => home(async (opts, db, root) => {
  const result = await api.rotateBackups(opts);
  const before = fs.readdirSync(root).sort();
  assert.equal(await api.probeRestore({ input: result.file, keyFile: opts.keyFile }), 1);
  assert.deepEqual(fs.readdirSync(root).sort(), before);
  const bytes = fs.readFileSync(result.file); bytes[bytes.length - 1] ^= 1; fs.writeFileSync(result.file, bytes);
  await assert.rejects(api.probeRestore({ input: result.file, keyFile: opts.keyFile }));
}));

test("цикл не пересекает копии; ошибка скрывает детали, повтор через пять минут", async () => {
  const controller = new AbortController(), waits = [], reports = []; let rounds = 0, active = 0;
  await api.backupLoop({ everyMs: 21600000 }, {
    signal: controller.signal,
    run: async () => { assert.equal(active++, 0); await Promise.resolve(); active--; if (++rounds === 1) throw Error("SECRET"); return { rows: 1, removed: 0, skipped: 0 }; },
    wait: async ms => { waits.push(ms); if (waits.length === 2) controller.abort(); },
    report: text => reports.push(text),
  });
  assert.deepEqual(waits, [300000, 21600000]); assert.equal(rounds, 2);
  assert.ok(!reports.join(" ").includes("SECRET"));
});

test("уже остановленный цикл не пишет копию", async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  await api.backupLoop({}, { signal: controller.signal, run: async () => { calls++; } }); assert.equal(calls, 0);
});

test("работник ВК: отдельный процесс в той же группе, без ключей площадок в окружении, остановка один раз", () => {
  const child = new EventEmitter(); let killed = 0, spec, exit;
  child.kill = signal => { assert.equal(signal, "SIGTERM"); killed++; };
  const stop = api.launchBackupWorker({ database: "/live.db", env: { HOME: "/home", PATH: "/bin", VK_TOKEN: "SECRET", AI_PROVIDER_KEY: "SECRET", VK_BACKUP: "1", VK_BACKUP_DIR: "/copies", VK_BACKUP_KEY: "/key" }, spawnChild: (...args) => { spec = args; return child; }, onExit: fn => { exit = fn; return () => {}; }, report: () => {} });
  assert.equal(spec[2].detached, false); assert.equal(spec[2].env.VK_TOKEN, undefined); assert.equal(spec[2].env.AI_PROVIDER_KEY, undefined);
  assert.ok(spec[1].includes("watch")); stop(); exit(); assert.equal(killed, 1);
});

test("выключенный/неверно настроенный работник не мешает боту и не запускается", () => {
  let calls = 0; const reports = [];
  const spawnChild = () => { calls++; throw Error("SECRET"); };
  assert.equal(api.launchBackupWorker({ env: {}, database: "/db", spawnChild }), null);
  assert.equal(api.launchBackupWorker({ env: { VK_BACKUP: "1" }, database: "/db", spawnChild, report: text => reports.push(text) }), null);
  assert.equal(calls, 0); assert.ok(!reports.join(" ").includes("SECRET"));
});

test("реальный работник: сразу проверяет архив, второй отвергнут, TERM прерывает ожидание", () => home(async opts => {
  const { spawn, spawnSync } = await import("node:child_process");
  const { once } = await import("node:events");
  const script = new URL("../scripts/memory-backup.mjs", import.meta.url);
  const args = [script.pathname, "watch", "--db", opts.database, "--dir", opts.directory, "--key", opts.keyFile, "--keep", "2", "--every", "3600"];
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stderr.on("data", data => { out += data; });
  const closed = once(child, "close");
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on("data", data => { out += data; if (out.includes("проверено восстановлением")) resolve(); });
      child.once("exit", code => reject(Error(`Worker exited before success: ${code}`)));
    });
    assert.equal(names(opts.directory).length, 1);
    const duplicate = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10000 });
    assert.equal(duplicate.status, 1, duplicate.stdout + duplicate.stderr);
    child.kill("SIGTERM"); const [code, signal] = await closed;
    assert.equal(code, 0, out); assert.equal(signal, null);
    assert.doesNotMatch(out, /секретная память/u);
    const { takeServiceLock } = await import("../scripts/phone-home.mjs");
    const release = await takeServiceLock(opts.directory, "backup"); await release();
  } finally { child.kill("SIGKILL"); }
}));

test("подключение работника ограничено слушающим режимом и общим механизмом реконструкции", () => {
  const bot = fs.readFileSync(new URL("../scripts/vk-bot.mjs", import.meta.url), "utf8");
  assert.match(bot, /if \(mode === "loop"\) \{\s*const \{ launchBackupWorker \} = await import\("\.\/memory-backup\.mjs"\);\s*launchBackupWorker\(\{ database: file \}\);/u);
  const script = fs.readFileSync(new URL("../scripts/memory-backup.mjs", import.meta.url), "utf8");
  assert.equal((script.match(/fillRestored\(db, rows\)/gu) ?? []).length, 3, "одно определение и два применения — настоящее restore и проба в памяти");
  assert.match(script, /PRAGMA temp_store=MEMORY/u);
});

test("ошибка записи новой копии не запускает удаление старых", () => home(async opts => {
  await api.rotateBackups(opts); const old = names(opts.directory);
  await assert.rejects(api.rotateBackups({ ...opts, keep: 1 }, { make: async () => { throw Object.assign(Error("SECRET"), { code: "ENOSPC" }); } }));
  assert.deepEqual(names(opts.directory), old);
}));

test("ошибка spawn скрывается; слушатель выхода снимается после закрытия работника", () => {
  const env = { VK_BACKUP: "1", VK_BACKUP_DIR: "/copies", VK_BACKUP_KEY: "/key" }, reports = [];
  const report = text => reports.push(text);
  assert.equal(api.launchBackupWorker({ env, database: "/db", report, spawnChild: () => { throw Error("SECRET"); } }), null);
  const child = new EventEmitter(); let detached = 0;
  child.kill = () => {};
  api.launchBackupWorker({ env, database: "/db", report, spawnChild: () => child, onExit: () => () => { detached++; } });
  child.emit("error", Error("SECRET")); child.emit("close", 1);
  assert.equal(detached, 1); assert.doesNotMatch(reports.join(" "), /SECRET/u);
});

test("проверка общей папки не зависит от строгой umask077 телефона", () => {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const script = `process.umask(0o077); await import(${JSON.stringify(import.meta.url)});`;
  return import("node:child_process").then(({ spawnSync }) => {
    const child = spawnSync(process.execPath, ["--test-reporter=tap", "--test-name-pattern=^общая или подменённая папка", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 30000, env });
    assert.equal(child.status, 0, child.stdout + child.stderr);
    assert.match(child.stdout, /# pass 1\b/u);
  });
});
