import test from "node:test";
import assert from "node:assert/strict";
import { createSound } from "../miniapp/sound.js";

function audioFixture() {
  const pending = [], voices = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), detune: param(), playbackRate: param(), connect(to) { return to; }, disconnect() {},
    start(at) { if (this.buffer?.speech) voices.push({ node: this, at }); }, stop() { this.stopped = true; } });
  class Audio {
    constructor() { Audio.ctx = this; this.state = "suspended"; this.currentTime = 10; this.sampleRate = 8000; this.destination = node(); }
    resume() { this.state = "running"; return Promise.resolve(); }
    suspend() { this.state = "suspended"; return Promise.resolve(); }
    createBuffer(channels, length) { return { length, getChannelData: () => new Float32Array(length) }; }
    createGain() { return node(); } createBiquadFilter() { return node(); } createBufferSource() { return node(); } createOscillator() { return node(); }
    decodeAudioData(bytes, done) { pending.push(() => done({ duration: 2, speech: true })); }
  }
  return { Audio, pending, voices };
}

async function withSound(run) {
  const fixture = audioFixture(), kept = globalThis.AudioContext;
  globalThis.AudioContext = fixture.Audio;
  const sound = createSound();
  try { await sound.on("calm"); await run(sound, fixture); }
  finally { sound.off(); if (kept === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = kept; }
}

test("0.76.14: состояние сменилось во время decode — устаревшая запись не начинает звучать", async () => {
  await withSound(async (sound, { pending, voices }) => {
    let current = true;
    const result = sound.voice("line", new ArrayBuffer(8), true, () => current);
    current = false; pending.shift()();
    assert.equal(await result, false);
    assert.equal(voices.length, 0);
  });
});

test("0.76.14: off/on не оживляет декодирование прежнего включения", async () => {
  await withSound(async (sound, { pending, voices }) => {
    const result = sound.voice("line", new ArrayBuffer(8), true);
    sound.off(); await sound.on("calm"); pending.shift()();
    assert.equal(await result, false);
    assert.equal(voices.length, 0);
  });
});

test("0.76.14: отмена строк останавливает их очередь, но не приветствие; полная отмена останавливает всё", async () => {
  await withSound(async (sound, { pending, voices }) => {
    const greet = sound.voice("greet", new ArrayBuffer(8)); pending.shift()(); assert.equal(await greet, true);
    const line = sound.voice("line", new ArrayBuffer(8), true); pending.shift()(); assert.equal(await line, true);
    const stale = sound.voice("stale", new ArrayBuffer(8), true);
    sound.cancelVoice(true);
    assert.ok(!voices[0].node.stopped);
    assert.ok(voices[1].node.stopped);
    pending.shift()(); assert.equal(await stale, false);
    sound.cancelVoice(); assert.ok(voices[0].node.stopped);
    const fresh = sound.voice("fresh", new ArrayBuffer(8), true); pending.shift()(); assert.equal(await fresh, true);
  });
});

// Выполнить именно функцию страницы с отложенной загрузкой индекса, без
// браузерного звука. Меняется только выражение import, не условия функции.
async function pageFixture(recorded = true) {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../miniapp/app.js", import.meta.url), "utf8");
  const start = app.indexOf("function sayLines() {"), end = app.indexOf("// Колонка (0.46.0)", start);
  const body = app.slice(start, end).replace('await import("./say/index.js")', "await loadIndex()").replace('await import(`./say/${name}.js`)', "await loadLine(name)");
  let resolve;
  const loaded = new Promise(done => { resolve = done; });
  const calls = [], state = { ready: true, said: "Первая строка.", her: { key: "уют" } };
  const { maySay, linesToSay, SAY_AGAIN_MS } = await import("../miniapp/logic.js");
  const env = { state, logic: { maySay, linesToSay, SAY_AGAIN_MS }, sound: { voice: async () => { calls.push("voice"); return true; }, babble: () => { calls.push("babble"); return true; }, cancelVoice: () => calls.push("cancel") }, loadIndex: () => loaded, loadLine: async () => ({ default: { src: "fake" } }) };
  const made = new Function("env", `
    let {state, logic, sound, loadIndex, loadLine} = env;
    let soundOn = true, greeted = true, sayFor = "", heardOnce = false, sayAt = 0, saying = Promise.resolve(0), greeting = null;
    const saidAt = new Map(), document = {hidden:false, documentElement:{dataset:{}}};
    const greetOnce = () => {}, voiceBytes = x => x;
    ${body}
    return {run:sayLines, set:next => {state = {...state,...next}}};
  `)(env);
  return { ...made, calls, release: () => resolve({ nameOf: () => recorded ? "line" : "" }) };
}

test("0.76.14: страница не использует разрешение на речь, сохранённое до загрузки индекса", async () => {
  const page = await pageFixture();
  const playing = page.run(); page.set({ quiet: 60000 }); page.release();
  assert.equal(await playing, 0);
  assert.ok(!page.calls.includes("voice") && !page.calls.includes("babble"));
});

test("0.76.14: незаписанный старый текст не лепечет поверх нового", async () => {
  const page = await pageFixture(false);
  const playing = page.run(); page.set({ said: "Другая строка." }); page.release();
  assert.equal(await playing, 0);
  assert.ok(!page.calls.includes("voice") && !page.calls.includes("babble"));
});
