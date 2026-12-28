#!/usr/bin/env node
/** One foreground command, two independently supervised services. Local Node22+, no cloud actions here. */
import * as fs from "node:fs";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function safeHome(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const s = fs.lstatSync(home);
  if (!s.isDirectory() || s.isSymbolicLink() || s.uid !== process.getuid?.() || (s.mode & 0o022)) throw Error("Нужна своя папка дома без записи для посторонних.");
}
/** SQLite holds an OS file lock for the lifetime of this connection; a killed process releases it automatically. */
export async function takeServiceLock(home, name) {
  if (!["all", "vk", "backup"].includes(name)) throw Error("Неизвестный замок.");
  safeHome(home); let db;
  const file = join(home, `launcher-${name}.db`);
  // No WAL, schema or user data: only an OS-managed exclusive SQLite lock.
  // In particular, opening a competing launcher must never migrate a live DB.
  try {
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      let fd;
      try {
        fd = fs.openSync(file + suffix, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        const s = fs.fstatSync(fd);
        if (suffix !== "-journal" || !s.isFile() || s.nlink !== 1 || s.uid !== process.getuid?.()) throw Error("Unsafe sidecar");
        fs.fchmodSync(fd, 0o600);
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      finally { if (fd != null) fs.closeSync(fd); }
    }
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, 0o600);
    try {
      const s = fs.fstatSync(fd);
      if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid?.()) throw Error("Unsafe lock file");
      fs.fchmodSync(fd, 0o600);
    } finally { fs.closeSync(fd); }
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  }
  catch { db?.close(); throw Error("Этот запуск уже работает или его защищённый замок недоступен. Старые отдельные окна остановите через Ctrl+C."); }
  let closed = false;
  return async () => { if (!closed) { closed = true; db.close(); } };
}
export function privateLog(home, name, max = 1024 * 1024) {
  if (!["vk", "telegram"].includes(name)) throw Error("Неизвестный журнал.");
  safeHome(home);
  const fd = fs.openSync(join(home, `${name}.log`), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, 0o600);
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid?.()) throw Error("Небезопасный журнал.");
    fs.fchmodSync(fd, 0o600);
  } catch (error) { fs.closeSync(fd); throw error; }
  const log = text => { const bytes = Buffer.from(text); const tail = bytes.subarray(Math.max(0, bytes.length - max)); if (fs.fstatSync(fd).size + tail.length > max) fs.ftruncateSync(fd, 0); fs.writeSync(fd, tail); };
  log.close = () => fs.closeSync(fd); return log;
}
export function servicePlans(mode, script) {
  if (mode === "vk") return [{ name: "ВК", command: "bash", args: [script, "vk-worker"], env: {}, restart: false }];
  if (mode !== "all") throw Error("Режимы: all или vk.");
  return [
    { name: "Telegram", command: "bash", args: [script, "run"], env: { HEART_SUPERVISED: "1" } },
    { name: "ВК", command: "bash", args: [script, "vk-worker"], env: { HEART_SUPERVISED: "1", HEART_VK_SHARED_SYNC: "1" } },
  ];
}
export function createSupervisor({
  spawn: launch = spec => spawn(spec.command, spec.args, { env: { ...process.env, ...spec.env }, detached: true, stdio: ["ignore", "pipe", "pipe"] }),
  output = (name, text) => process.stdout.write(`[${name}] ${text}`),
  kill = (pid, signal) => { try { process.kill(-pid, signal); } catch (error) { if (error.code !== "ESRCH") throw error; } },
  setTimer = setTimeout, clearTimer = clearTimeout, retryMs = 30000, graceMs = 3000,
} = {}) {
  let stopping = false, started = false, code = 0, resolveDone;
  const slots = [], done = new Promise(resolve => { resolveDone = resolve; });
  const say = (name, text) => { try { output(name, text); } catch { /* a broken log must not orphan services */ } };
  const finishIfDone = () => { if (slots.every(s => !s.child && !s.retry)) resolveDone(code); };
  function run(s) {
    if (stopping) return;
    s.retry = null; let child;
    const finished = (exitCode, signal) => {
      if (s.child !== child || s.finished) return;
      // bash can finish before its Node/sleep descendants: never leave that old group behind.
      if (child?.pid) { try { kill(child.pid, "SIGKILL"); } catch { /* group already gone */ } }
      s.finished = true; s.child = null;
      if (s.force) { clearTimer(s.force); s.force = null; }
      if (stopping) { finishIfDone(); return; }
      if (s.spec.restart === false) { code = Number.isInteger(exitCode) ? exitCode : 1; finishIfDone(); return; }
      const wait = Math.min(300000, retryMs * 2 ** Math.min(s.failures++, 4));
      say(s.spec.name, `Процесс завершился (${signal || exitCode || 0}); повтор через ${Math.ceil(wait / 1000)} с. Второй сервис продолжает работать.\n`);
      s.retry = setTimer(() => { if (!stopping) run(s); }, wait);
    };
    try { child = launch(s.spec); s.child = child; s.finished = false; }
    catch { child = null; s.child = null; s.finished = false; finished(1); return; }
    say(s.spec.name, "Процесс запущен; это не проверка доступа к площадке или моделям.\n");
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", data => say(s.spec.name, data.toString("utf8")));
    child.once("error", () => { say(s.spec.name, "Не удалось запустить процесс; детали исключения скрыты.\n"); if (!child.pid) finished(1); });
    child.once("exit", finished); child.once("close", finished);
  }
  return {
    done,
    start(specs) { if (started) throw Error("Уже запущено."); started = true; for (const spec of specs) { const s = { spec, child: null, retry: null, force: null, failures: 0 }; slots.push(s); run(s); } },
    stop() {
      if (stopping) return done; stopping = true;
      for (const s of slots) {
        if (s.retry) { clearTimer(s.retry); s.retry = null; }
        if (s.child?.pid) {
          const pid = s.child.pid;
          try { kill(pid, "SIGTERM"); } catch { say(s.spec.name, "Не удалось послать сигнал остановки.\n"); }
          s.force = setTimer(() => { if (s.child?.pid === pid) { try { kill(pid, "SIGKILL"); } catch { /* only our process group */ } } }, graceMs);
        }
      }
      finishIfDone(); return done;
    },
  };
}
function runningTelegram(home) {
  try { const pid = Number(fs.readFileSync(join(home, "lock/pid"), "utf8").trim()); if (!Number.isSafeInteger(pid) || pid <= 1) return false; process.kill(pid, 0); return true; }
  catch (error) { return error.code === "EPERM"; }
}
export async function main(mode = "all") {
  const script = fileURLToPath(new URL("./phone.sh", import.meta.url));
  const home = resolve(process.env.HEART_HOME || join(homedir(), ".heart"));
  const plans = servicePlans(mode, script), releases = [], logs = new Map(); let runner, awake = false;
  const halt = () => { void runner?.stop(); };
  try {
    if (mode === "all") {
      releases.push(await takeServiceLock(home, "all"));
      if (runningTelegram(home)) throw Error("Telegram уже запущен отдельно. Сначала Ctrl+C в его старом окне, затем общий запуск.");
    }
    releases.push(await takeServiceLock(home, "vk"));
    for (const p of plans) logs.set(p.name, privateLog(home, p.name === "ВК" ? "vk" : "telegram"));
    if (mode === "all") { spawnSync("termux-wake-lock", [], { stdio: "ignore" }); awake = true; }
    runner = createSupervisor({ output: (name, text) => {
      try { logs.get(name)?.(text); } catch { /* protected log could be full; services remain supervised */ }
      process.stdout.write(`[${name}] ${text}`);
    } });
    process.on("SIGINT", halt); process.on("SIGTERM", halt);
    console.log(mode === "all" ? "Общий дом: Telegram и ВК в одном окне. Ctrl+C останавливает оба. Журналы: telegram.log / vk.log в папке дома." : "ВК: защищённый отдельный запуск. Ctrl+C — остановить.");
    runner.start(plans); return await runner.done;
  } finally {
    await runner?.stop(); process.off("SIGINT", halt); process.off("SIGTERM", halt);
    for (const log of logs.values()) log.close();
    for (const release of releases.reverse()) await release();
    if (awake) spawnSync("termux-wake-unlock", [], { stdio: "ignore" });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2] || "all").then(code => { process.exitCode = code; }).catch(error => { console.error(error.message === "Telegram уже запущен отдельно. Сначала Ctrl+C в его старом окне, затем общий запуск." ? error.message : "Общий запуск не выполнен: проверьте отдельные процессы и права папки дома. Ключи в чат не присылайте."); process.exitCode = 1; });
