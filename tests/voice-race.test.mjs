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
    decodeAudioData(bytes, done) { pending.push((duration = 2) => done({ duration, speech: true })); }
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
  let failures = 0, voiceFailures = 0, wrongText = false, pendingCancellation = false;
  const calls = [], state = { ready: true, said: "Первая строка.", her: { key: "уют" } };
  const { maySay, linesToSay, speechMatches, SAY_AGAIN_MS } = await import("../miniapp/logic.js");
  const env = { state, logic: { maySay, linesToSay, speechMatches, SAY_AGAIN_MS }, sound: { voice: async () => { calls.push("voice"); return voiceFailures-- <= 0; }, babble: () => { calls.push("babble"); return true; }, cancelVoice: () => { calls.push("cancel"); return pendingCancellation ? ["line"] : []; } }, loadIndex: () => loaded, loadLine: async () => { if (failures-- > 0) throw new Error("сеть"); return { default: { src: "fake", text: wrongText ? "Соседняя чужая запись." : state.said } }; } };
  const made = new Function("env", `
    let {state, logic, sound, loadIndex, loadLine} = env;
    let sayEpoch = 0, soundOn = true, greeted = true, sayFor = "", heardOnce = false, sayAt = 0, sayRetryAt = 0, sayRetryFor = "", saying = Promise.resolve(0), greeting = null;
    const saidAt = new Map(), document = {hidden:false, documentElement:{dataset:{}}};
    const greetOnce = () => {}, voiceBytes = x => x;
    ${body}
    return {run:sayLines, retry:()=>{sayRetryAt=0;}, set:next => {state = {...state,...next}}};
  `)(env);
  return { ...made, calls, cancelPending: () => { pendingCancellation = true; }, wrong: () => { wrongText = true; }, failVoice: () => { voiceFailures = 1; }, fail: () => { failures = 1; }, release: () => resolve({ nameOf: () => recorded ? "line" : "" }) };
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

test("0.76.15: off во время resume не включает фон после завершения resume", async () => {
  const fixture = audioFixture(), kept = globalThis.AudioContext;
  globalThis.AudioContext = fixture.Audio;
  const sound = createSound();
  let resume;
  fixture.Audio.prototype.resume = function () { return new Promise(done => { resume = () => { this.state = "running"; done(); }; }); };
  try {
    const starting = sound.on("calm"); sound.off(); resume();
    assert.equal(await starting, false);
    assert.equal(sound.babble("привет"), false, "отменённый resume не создаёт фон и не разрешает речь");
  } finally { sound.off(); if (kept === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = kept; }
});

test("0.76.15: A→B→A до загрузки индекса не озвучивает старое A второй раз", async () => {
  const page = await pageFixture();
  const first = page.run();
  page.set({ said: "Вторая строка." }); const second = page.run();
  page.set({ said: "Первая строка." }); const third = page.run(); page.release();
  assert.deepEqual(await Promise.all([first, second, third]), [0, 0, 1]);
  assert.equal(page.calls.filter(x => x === "voice").length, 1);
});

async function powerFixture() {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../miniapp/app.js", import.meta.url), "utf8");
  const body = app.slice(app.indexOf("async function startSound() {"), app.indexOf("const ring =", app.indexOf("async function startSound() {")))
    .replace('(await import("./sound.js"))', '(await loadSound())');
  let release; const loaded = new Promise(done => { release = done; });
  let starts = 0, stops = 0;
  const sound = { on: async () => { starts++; return true; }, off: () => { stops++; } };
  const made = new Function("loadSound", `
    let sound = null, soundOn = false, soundBusy = false, soundWanted = false, soundStart = 0, sayFor = "", sayEpoch = 0;
    const canSound = true, document = {hidden:false}; let resting = false;
    const cancelSpeech = () => {}, paintSound = () => {}, soundScene = () => {}, skyOf = () => "calm", greetOnce = () => {};
    ${body}
    return {start:startSound, stop:stopSound, hide:()=>{document.hidden=true;resting=true;}, status:()=>({soundOn,soundBusy})};
  `)(() => loaded);
  return { ...made, release: () => release({ createSound: () => sound }), counts: () => ({ starts, stops }) };
}

test("0.76.15: stop во время import звука не включает его позже", async () => {
  const page = await powerFixture(), starting = page.start(); page.stop(); page.release();
  assert.equal(await starting, null, "отмена отличается от ошибки телефона");
  assert.equal(page.status().soundOn, false); assert.equal(page.counts().starts, 0);
});

test("0.76.15: сворачивание во время import звука не запускает AudioContext скрытой страницы", async () => {
  const page = await powerFixture(), starting = page.start(); page.hide(); page.release();
  assert.equal(await starting, null); assert.equal(page.status().soundOn, false); assert.equal(page.counts().starts, 0);
});


test("0.76.15: неудачный import записи не делает эту подпись навсегда немой", async () => {
  const page = await pageFixture(); page.fail(); page.release();
  assert.equal(await page.run(), 0);
  assert.equal(await page.run(), 0, "повтор сети не запускается на каждом кадре");
  page.retry();
  assert.equal(await page.run(), 1);
});

test("0.76.15: недавно сказанная запись не заменяется лепетом", async () => {
  const page = await pageFixture(); page.release(); assert.equal(await page.run(), 1);
  page.set({ said: "Другая подпись." }); assert.equal(await page.run(), 0);
  assert.ok(!page.calls.includes("babble"), "все известные строки на паузе повтора — это тишина, не незаписанный текст");
});

async function greetingFixture(allowed, result) {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../miniapp/app.js", import.meta.url), "utf8");
  const body = app.slice(app.indexOf("function greetOnce() {"), app.indexOf("function sayLines() {"));
  return new Function("allowed", "result", `
    let soundOn=true, greeted=false, voiceAt=0, greeting=null, calls=0, lines=0;
    const state={ready:true},document={hidden:false},logic={voiceFor:()=>allowed,VOICE_GAP_MS:4000};
    const speak=async()=>{calls++;return result;},sayLines=()=>{lines++;};
    ${body}
    return {run:async()=>{greetOnce();if(greeting) await greeting;return {greeted,calls,lines};}};
  `)(allowed, result);
}

test("0.76.15: приветствие сна/тишины не расходуется и не выдаётся за прозвучавшее", async () => {
  const quiet = await greetingFixture(false, true);
  assert.deepEqual(await quiet.run(), { greeted: false, calls: 0, lines: 0 });
  const failed = await greetingFixture(true, false);
  assert.deepEqual(await failed.run(), { greeted: false, calls: 1, lines: 0 });
  const said = await greetingFixture(true, true);
  assert.deepEqual(await said.run(), { greeted: true, calls: 1, lines: 1 });
  assert.deepEqual(await said.run(), { greeted: true, calls: 1, lines: 1 });
});

test("0.76.15: отмена включения основной кнопкой не стирает выбор и не пишет отказ телефона", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../miniapp/app.js", import.meta.url), "utf8");
  const start = app.indexOf('$("sound")?.addEventListener("click", async () => {');
  const body = app.slice(start + app.slice(start).indexOf("{") + 1, app.indexOf('\n});', start));
  const calls = [];
  await new Function("calls", `return (async()=>{
    let state={},soundBusy=false,soundOn=false;
    const startSound=async()=>null,stopSound=()=>calls.push("stop"),keepSound=()=>calls.push("keep"),retune=()=>calls.push("retune"),paint=()=>calls.push("warn");
    ${body}
  })()`)(calls);
  assert.deepEqual(calls, []);
});

const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

async function fillQueue(sound, fixture) {
  for (const name of ["long-a", "long-b"]) {
    const started = sound.voice(name, new ArrayBuffer(8), true);
    fixture.pending.shift()(11);
    assert.equal(await started, true);
  }
}

test("0.76.16: третья длинная запись ждёт место в двадцатисекундной очереди, а не теряется", async () => {
  await withSound(async (sound, fixture) => {
    await fillQueue(sound, fixture);
    const third = sound.voice("third", new ArrayBuffer(8), true);
    await settle(); assert.equal(fixture.pending.length, 0, "не декодируем сверх заполненной очереди");
    fixture.Audio.ctx.currentTime = 22;
    fixture.voices[0].node.onended(); await settle();
    assert.equal(fixture.pending.length, 1, "дождались свободного места");
    fixture.pending.shift()(); assert.equal(await third, true);
    assert.equal(fixture.voices.length, 3);
    assert.ok(fixture.voices[2].at >= fixture.voices[1].at + 11, "длинные строки не накладываются");
  });
});

for (const kind of ["lines", "all", "off"]) test(`0.76.16: ожидание очереди отменяется сразу — ${kind}`, async () => {
  await withSound(async (sound, fixture) => {
    await fillQueue(sound, fixture);
    let result = "pending";
    const waiting = sound.voice("third", new ArrayBuffer(8), true).then(ok => { result = ok; });
    await settle(); assert.equal(result, "pending", "это действительно ожидание, а не немедленный отказ");
    if (kind === "off") sound.off(); else sound.cancelVoice(kind === "lines");
    await waiting; assert.equal(result, false); assert.equal(fixture.pending.length, 0);
  });
});


test("0.76.16: отказ decode допускает повтор как ошибка import, а не запирает подпись", async () => {
  const page = await pageFixture(); page.failVoice(); page.release();
  assert.equal(await page.run(), 0); page.retry();
  assert.equal(await page.run(), 1);
});


test("0.76.16: верное имя из индекса с чужим текстом модуля не произносится", async () => {
  const page = await pageFixture(); page.wrong(); page.release();
  assert.equal(await page.run(), 0);
  assert.ok(!page.calls.includes("voice"), "нельзя доверять только32битномуключу или старому кэшу");
});

test("0.76.16: проверка текста не путает новые вещи, числа и частичные совпадения", async () => {
  const { speechMatches } = await import("../miniapp/logic.js");
  assert.equal(typeof speechMatches, "function");
  for (const [caption, clip] of [["Спасибо, вам!", "СПАСИБО ВАМ."], ["Новое в комнате. Ёлка у окна.\nБайт рядом.", "Елка у окна"], ["Байт рядом.", "Байт рядом."]]) assert.equal(speechMatches(caption, clip), true);
  for (const [caption, clip] of [["Солнце встанет в 7:15.", "Солнце встанет в 7:16."], ["Я не устала.", "Я устала."], ["Окно открыто. Байт рядом.", "Байт рядом."], ["Байт рядом.", ""], [" ", " "]]) assert.equal(speechMatches(caption, clip), false);
});

test("0.76.16: отмена возвращает только ещё не начавшиеся записи для снятия паузы повтора", async () => {
  await withSound(async (sound, fixture) => {
    await fillQueue(sound, fixture);
    fixture.Audio.ctx.currentTime = 11;
    assert.deepEqual(sound.cancelVoice(true), ["long-b"], "long-a уже началась, long-b ещё не произносилась");
    assert.deepEqual(sound.cancelVoice(true), []);
  });
});

test("0.76.16: ожидающие одновременно записи повторно проверяют свободное место после decode", async () => {
  await withSound(async (sound, fixture) => {
    await fillQueue(sound, fixture);
    const third = sound.voice("third", new ArrayBuffer(8), true);
    const fourth = sound.voice("fourth", new ArrayBuffer(8), true);
    fixture.Audio.ctx.currentTime = 22; fixture.voices[0].node.onended(); await settle();
    assert.equal(fixture.pending.length, 2);
    fixture.pending.shift()(11); await settle();
    fixture.pending.shift()(11); await settle();
    assert.equal(fixture.voices.length, 3, "четвёртая не перелезла через заново заполненную очередь");
    fixture.Audio.ctx.currentTime = 35; fixture.voices[1].node.onended();
    assert.deepEqual(await Promise.all([third, fourth]), [true, true]);
    assert.ok(fixture.voices[3].at >= fixture.voices[2].at + 11);
  });
});


test("0.76.16: отменённая до начала строка не считается недавно произнесённой", async () => {
  const page = await pageFixture(); page.release(); assert.equal(await page.run(), 1);
  page.cancelPending(); page.set({ said: "Первая строка!" });
  assert.equal(await page.run(), 1, "отменённая очередь освобождает паузу повтора");
});

for (const mode of ["lines", "all", "off"]) test(`0.76.17: отмена завершает Promise зависшего decode без callback — ${mode}`, async () => {
  await withSound(async (sound, fixture) => {
    let result = "pending";
    const waiting = sound.voice("hung", new ArrayBuffer(8), true).then(value => { result = value; });
    await settle(); assert.equal(result, "pending");
    if (mode === "off") sound.off(); else sound.cancelVoice(mode === "lines");
    await settle(); const observed = result;
    // Завершить и на старом коде, чтобы красный тест не оставлял висящий ресурс.
    fixture.pending.shift()(); await waiting;
    assert.equal(observed, false, "отмена не должна ждать callback телефона");
  });
});

test("0.76.17: поздний decode отменённого события не наполняет кэш короткого голоса", async () => {
  await withSound(async (sound, fixture) => {
    const old = sound.voice("cancelled", new ArrayBuffer(8)); sound.cancelVoice();
    fixture.pending.shift()(); assert.equal(await old, false);
    assert.equal(sound.knows("cancelled"), false);
  });
});

test("0.76.17: отмена строк прерывает их decode, не затрагивая decode приветствия", async () => {
  await withSound(async (sound, fixture) => {
    let result = "pending";
    const greet = sound.voice("greet", new ArrayBuffer(8));
    const line = sound.voice("line", new ArrayBuffer(8), true).then(value => { result = value; });
    sound.cancelVoice(true); await settle(); const observed = result;
    fixture.pending[0](); fixture.pending[1]();
    assert.equal(await greet, true); await line;
    assert.equal(observed, false); assert.equal(sound.knows("greet"), true);
    assert.equal(fixture.voices.length, 1);
  });
});

test("0.76.17: отмена decode и новое включение не дают позднему callback затронуть новую запись", async () => {
  await withSound(async (sound, fixture) => {
    const old = sound.voice("old", new ArrayBuffer(8), true);
    sound.off(); await sound.on("calm");
    const fresh = sound.voice("fresh", new ArrayBuffer(8), true);
    fixture.pending[1](); assert.equal(await fresh, true);
    fixture.pending[0](); assert.equal(await old, false);
    assert.equal(fixture.voices.length, 1); assert.ok(!fixture.voices[0].node.stopped);
  });
});

test("0.76.17: зависший decode ограничен15с, поздний ответ не оживляет его", async t => {
  await withSound(async (sound, fixture) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      let result = "pending";
      const hung = sound.voice("timeout", new ArrayBuffer(8), true).then(value => { result = value; });
      t.mock.timers.tick(14999); await settle(); assert.equal(result, "pending");
      t.mock.timers.tick(1); await settle(); assert.equal(result, false); await hung;
      fixture.pending.shift()(); await settle(); assert.equal(fixture.voices.length, 0);
      const fresh = sound.voice("fresh", new ArrayBuffer(8), true); fixture.pending.shift()();
      assert.equal(await fresh, true);
    } finally { t.mock.timers.reset(); }
  });
});

for (const mode of ["resolve", "reject", "throw"]) test(`0.76.17: decode поддерживает Promise без callback и отказ — ${mode}`, async () => {
  await withSound(async (sound, fixture) => {
    fixture.Audio.ctx.decodeAudioData = () => {
      if (mode === "throw") throw new Error("decoder");
      return mode === "resolve" ? Promise.resolve({ duration: 2, speech: true }) : Promise.reject(new Error("decoder"));
    };
    assert.equal(await sound.voice("promise", new ArrayBuffer(8), true), mode === "resolve");
    assert.equal(fixture.voices.length, mode === "resolve" ? 1 : 0);
  });
});

test("0.76.17: callback и Promise одного decode ставят источник только один раз", async () => {
  await withSound(async (sound, fixture) => {
    fixture.Audio.ctx.decodeAudioData = (bytes, done) => {
      const buffer = { duration: 2, speech: true }; done(buffer); return Promise.resolve(buffer);
    };
    assert.equal(await sound.voice("both", new ArrayBuffer(8), true), true);
    await settle(); assert.equal(fixture.voices.length, 1);
  });
});
