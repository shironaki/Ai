import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandbox, skip } from "./fixtures/phone-kit.mjs";
const api = await import("../scripts/phone-home.mjs").catch(() => ({}));
const withHome = async fn => { const h = mkdtempSync(join(tmpdir(), "ai-home-")); try { await fn(h); } finally { rmSync(h, { recursive: true, force: true }); } };
function rig() {
  const children = [], timers = [], killed = [], output = [];
  const spawn = spec => {
    const c = new EventEmitter(); c.pid = 50000 + children.length;
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.spec = spec; children.push(c); return c;
  };
  return { children, timers, killed, output, options: { spawn, output: (name, text) => output.push([name, text]), kill: (pid, sig) => killed.push([pid, sig]), setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: t => { t.cancelled = true; }, retryMs: 10, graceMs: 20 } };
}

test("общий дом запускает Telegram и ВК независимо и разделяет вывод", async () => {
  const r = rig(), home = api.createSupervisor(r.options);
  home.start([{ name: "Telegram" }, { name: "ВК" }]);
  assert.equal(r.children.length, 2);
  r.children[0].stdout.emit("data", Buffer.from("hello\n")); r.children[1].stderr.emit("data", Buffer.from("world\n"));
  assert.ok(r.output.some(([n, text]) => n === "Telegram" && text.includes("hello")));
  assert.ok(r.output.some(([n, text]) => n === "ВК" && text.includes("world")));
  const stop = home.stop(); for (const c of r.children) c.emit("close", 0); await stop;
});

test("падение ВК не останавливает Telegram, повтор с задержкой и без двойника", async () => {
  const r = rig(), home = api.createSupervisor(r.options); home.start([{ name: "Telegram" }, { name: "ВК" }]);
  const vk = r.children[1]; vk.emit("exit", 1); vk.emit("close", 1);
  assert.equal(r.children.length, 2); assert.equal(r.timers.length, 1); assert.equal(r.timers[0].ms, 10);
  assert.ok(r.killed.every(([pid]) => pid !== r.children[0].pid)); r.timers[0].fn(); assert.equal(r.children.length, 3);
  const stop = home.stop(); r.children[0].emit("close", 0); r.children[2].emit("close", 0); await stop;
});

test("Ctrl+C отменяет отложенный повтор и останавливает обе группы", async () => {
  const r = rig(), home = api.createSupervisor(r.options); home.start([{ name: "Telegram" }, { name: "ВК" }]);
  r.children[1].emit("close", 1); const retry = r.timers[0]; const stop = home.stop();
  assert.equal(retry.cancelled, true); retry.fn(); assert.equal(r.children.length, 2);
  assert.ok(r.killed.some(([pid, sig]) => pid === r.children[0].pid && sig === "SIGTERM"));
  r.children[0].emit("close", 0); await stop; await home.stop();
});

test("не отвечающая группа получает SIGKILL после льготного срока", async () => {
  const r = rig(), home = api.createSupervisor(r.options); home.start([{ name: "ВК" }]);
  const stop = home.stop(); assert.equal(r.timers[0].ms, 20); r.timers[0].fn();
  assert.ok(r.killed.some(([, sig]) => sig === "SIGKILL")); r.children[0].emit("close", null); await stop;
});

test("ошибка запуска не раскрывает исключение и не крутит мгновенный цикл", async () => {
  const r = rig(); r.options.spawn = () => { throw Error("SECRET error details"); };
  const home = api.createSupervisor(r.options); home.start([{ name: "ВК" }]);
  assert.equal(r.timers.length, 1); assert.ok(!JSON.stringify(r.output).includes("SECRET")); await home.stop();
});

test("режим отдельного ВК сохраняет завершение без авторестарта", async () => {
  const r = rig(), home = api.createSupervisor(r.options); home.start([{ name: "ВК", restart: false }]);
  r.children[0].emit("close", 2); assert.equal(await home.done, 2); assert.equal(r.timers.length, 0);
});

test("системный замок не допускает второй запуск и освобождается закрытием", () => withHome(async h => {
  const release = await api.takeServiceLock(h, "vk");
  await assert.rejects(api.takeServiceLock(h, "vk")); await release();
  const again = await api.takeServiceLock(h, "vk"); await again();
  assert.equal(statSync(join(h, "launcher-vk.db")).mode & 0o777, 0o600);
}));

test("разные замки не мешают друг другу", () => withHome(async h => {
  const a = await api.takeServiceLock(h, "all"), b = await api.takeServiceLock(h, "vk"); await b(); await a();
}));

test("журнал600, ограничен по размеру, ссылка вместо журнала отвергается", () => withHome(async h => {
  const log = api.privateLog(h, "vk", 32); log("one\n"); log("x".repeat(40)); log("last\n"); log.close();
  assert.equal(statSync(join(h, "vk.log")).mode & 0o777, 0o600);
  assert.ok(readFileSync(join(h, "vk.log"), "utf8").includes("last"));
  writeFileSync(join(h, "target"), "keep"); symlinkSync(join(h, "target"), join(h, "telegram.log"));
  assert.throws(() => api.privateLog(h, "telegram")); assert.equal(readFileSync(join(h, "target"), "utf8"), "keep");
}));

test("планы запуска: общий git/wake-lock, без запуска платформы самим супервизором", () => {
  const plans = api.servicePlans("all", "/repo/scripts/phone.sh");
  assert.deepEqual(plans.map(x => x.args), [["/repo/scripts/phone.sh", "run"], ["/repo/scripts/phone.sh", "vk-worker"]]);
  assert.equal(plans[1].env.HEART_VK_SHARED_SYNC, "1"); assert.ok(plans.every(p => p.env.HEART_SUPERVISED === "1"));
  assert.equal(api.servicePlans("vk", "/repo/scripts/phone.sh")[0].restart, false);
});

test("настоящий общий запуск: два процесса, повтор отвергнут, Ctrl+C и один wake-lock", { skip }, async () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.phone, "scripts/vk-bot.mjs"), `
      import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => { writeFileSync(process.env.HOME + "/vk-stopped", "yes"); process.exit(0); });
      console.log("VK-CHILD-READY"); setInterval(() => {}, 10000);
    `);
    const { chmodSync } = await import("node:fs");
    for (const cmd of ["termux-wake-lock", "termux-wake-unlock"]) {
      const file = join(s.dir, "bin", cmd);
      writeFileSync(file, `#!/usr/bin/env bash\necho ${cmd} >> "$HOME/wake-test"\n`); chmodSync(file, 0o700);
    }
    let duplicate;
    const result = await s.loop(out => {
      if (!out.includes("VK-CHILD-READY") || !out.includes("опубликована")) return false;
      duplicate ||= s.run("all"); return true;
    }, {}, ["all"]);
    assert.equal(duplicate.code, 1, duplicate.out);
    assert.doesNotMatch(duplicate.out, /SECRET/u);
    assert.equal(result.code, 0, result.out); assert.equal(result.presses, 1);
    assert.equal(readFileSync(join(s.home, "vk-stopped"), "utf8"), "yes");
    assert.deepEqual(readFileSync(join(s.home, "wake-test"), "utf8").trim().split("\n"), ["termux-wake-lock", "termux-wake-unlock"]);
    assert.match(s.state("vk.log"), /VK-CHILD-READY/u);
    assert.match(s.state("telegram.log"), /опубликована/u);
    assert.equal(statSync(join(s.home, ".heart/vk.log")).mode & 0o777, 0o600);
    const release = await api.takeServiceLock(join(s.home, ".heart"), "all"); await release();
  } finally { s.clean(); }
});

test("канальный будильник без токена тоже обновляет Git; ВК сохраняет код75", { skip }, async () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.phone, "scripts/vk-bot.mjs"), `
      import { existsSync, writeFileSync } from "node:fs";
      const marker = process.env.HOME + "/vk-first";
      if (!existsSync(marker)) { writeFileSync(marker, "yes"); console.log("FIRST-75"); process.exit(75); }
      console.log("SECOND-READY"); setInterval(() => {}, 10000);
    `);
    s.keys(["HEART_BRANCH=work", "ALARM_BOT_TOKEN=777:VOICE-SECRET", "ALARM_CHAT_ID=-100"]);
    s.commit("1.0.1");
    const result = await s.loop(out => out.includes("SECOND-READY") && out.includes("Пришёл коммит"), {}, ["all"]);
    assert.equal(result.code, 0, result.out); assert.equal(result.presses, 1);
    assert.match(result.out, /FIRST-75/u); assert.match(result.out, /круг 1/u);
    assert.match(result.out, /сборка 1.0.1/u); assert.equal(s.cli().length, 0);
  } finally { s.clean(); }
});

test("SIGKILL освобождает системный замок без удаления чужого pid-файла", () => withHome(async h => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const script = `import { takeServiceLock } from ${JSON.stringify(new URL("../scripts/phone-home.mjs", import.meta.url).href)}; await takeServiceLock(process.argv[1], "vk"); console.log("READY"); setInterval(() => {}, 10000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, h], { stdio: ["ignore", "pipe", "pipe"] });
  child.stderr.resume();
  try {
    const [chunk] = await once(child.stdout, "data"); assert.match(String(chunk), /READY/u);
    await assert.rejects(api.takeServiceLock(h, "vk"));
    const closed = once(child, "close"); child.kill("SIGKILL"); await closed;
    const release = await api.takeServiceLock(h, "vk"); await release();
  } finally { child.kill("SIGKILL"); }
}));

test("ссылка вместо замка не меняет посторонний файл", () => withHome(async h => {
  writeFileSync(join(h, "target"), "keep"); symlinkSync(join(h, "target"), join(h, "launcher-vk.db"));
  await assert.rejects(api.takeServiceLock(h, "vk"));
  assert.equal(readFileSync(join(h, "target"), "utf8"), "keep");
}));
