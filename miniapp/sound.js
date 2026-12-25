/**
 * Звук комнаты (сборки 0.41.0 и 0.44.0): то, что за окном, и отклик на заботу. Файлов со звуком нет: шум и тон делает сам
 * телефон (Web Audio) — страница от этого не тяжелеет, а дождь не повторяется по кругу.
 *
 * Модуль грузится, только когда звук включили: кто его не включал, тот его и не качает. `createSound()` — `null`,
 * если браузер звука не умеет; иначе:
 *   on(sky)    — включить и пустить фон: «rain» — дождь, «storm» — гроза (дождь гуще и дальний гром), «snow» —
 *                тихий ветер, «calm» — сухая погода: тихая комната, еле слышный город; обещание — пошёл ли звук;
 *   off()      — выключить;
 *   play(name) — короткий отклик: purr (мурчание), pour (льётся чай), crunch (корм), drip (вода), toy (игра),
 *                pat (погладили её);
 *   scene(what) — что слышно (0.48.0): `open` — окно открыто: улица слышна в полный голос, проезжают машины, днём в
 *                сухую погоду поют птицы (`birds`); закрыто — улица за стеклом, глухо и тихо, а слышен дом:
 *                мурчит Байт (`purr`), шуршат страницы (`pages`), скрипит ручка (`pen`);
 *   humming(her) — напевает за делом (0.72.13, идея 212): руки заняты (готовит, убирает, поливает, танцует) — тихая
 *                мелодия без слов; та же работа подряд второй раз не запевается; `her` — её состояние с рисунка;
 *   voice(name, bytes, line) — её реплика (0.64.0): запись mp3; расшифрована однажды — дальше хватит имени (`knows`);
 *     `line` — строка словаря (0.67.0): встаёт в очередь за репликой и в памяти не держится; очередь длиннее
 *     двадцати секунд новых строк не берёт (0.68.0);
 *   state()    — «running» (звучит), «suspended» (телефон держит звук до нажатия) или «off».
 * Звук начинается только с нажатия человека: так устроены телефоны.
 */
/**
 * Лепет (0.72.15, идея 214): её слова без чужого голоса — по нотке на слог, вопрос вверх, точка вниз. Так «говорят»
 * герои во многих играх. Годится для любых слов — и словарных, и ответов модели; служб, ключей и записей не нужно.
 * Считается без звука: `babbling` отдаёт ноты, `babble` (внутри `createSound`) их играет.
 */
export const BABLE_MAX = 24;
/** Слог — гласная с окружающими согласными; «ё» и «й» считаются гласной и согласной по-русски. */
const SYLLABLES = /[аеёиоуыэюяaeiouy]+/giu;
/** Высота по настроению: радость выше, грусть ниже, спокойствие посередине. */
const MOOD_STEP = Object.freeze({ glad: 4, warm: 2, calm: 0, sad: -3, hurt: -4, tired: -2, jealous: -1 });
export function babbling(text, { mood = "" } = {}) {
  const words = String(text ?? "").replace(/<[^>]+>/gu, " ").replace(/[*_`~#>|]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (!words) return [];
  const base = 262 * 2 ** ((MOOD_STEP[mood] ?? 0) / 12);
  const notes = [];
  // Один слог — одна нота. Длинные слова не растягиваются: лепет — фон, а не пересказ.
  const parts = words.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 12);
  let seed = 0;
  for (const part of parts) {
    const count = Math.min(3, Math.max(1, (part.match(SYLLABLES) ?? []).length));
    for (let at = 0; at < count && notes.length < BABLE_MAX; at += 1) {
      // Мелодия у неё своя и узнаваемая: ход по кругу [0, 2, 4, 2] от настроения, а не случайность.
      seed = (seed + 1) % 4;
      const step = [0, 2, 4, 2][seed] + Math.min(2, part.length % 3);
      notes.push({ hz: Math.round(base * 2 ** (step / 12)), ms: 140 + (part.length % 3) * 30 });
    }
  }
  if (!notes.length) return [];
  // Знак в конце ведёт мелодию: «?» — вверх, «.», «!» и «…» — вниз. Без знака — как точка.
  const end = String(text ?? "").trim().slice(-1);
  const last = notes.at(-1);
  const lift = end === "?" || end === "؟" ? 1.5 : 0.62;
  notes[notes.length - 1] = { ...last, hz: Math.round(last.hz * lift) };
  return notes;
}

export function createSound() {
  const Engine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (typeof Engine !== "function") return null;
  let ctx = null, master = null, bed = null;
  const LEVEL = 0.5;
  // Окно (0.48.0, сообщение 47: «шум дождя сильнее звучит, чем музыка из колонки»). Закрыто — улица за стеклом: тише
  // втрое и глуше (верх срезан); открыто — в полный голос. Пока играет колонка, улица отступает ещё; сама мелодия
  // стала громче почти вдвое.
  const SHUT = 0.3, OPEN = 0.75, DUCK = 0.6, GLASS_HZ = 700, AIR_HZ = 16000, SONG = 1.9;
  let open = false, heard = {}, ambient = 0;

  /** Две секунды шума по кругу: белый (шелест) или «бурый» (низкий гул). */
  const noise = (brown = false) => {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; } else data[i] = white;
    }
    const node = ctx.createBufferSource();
    node.buffer = buffer; node.loop = true;
    return node;
  };
  const filter = (type, frequency, q = 0.7) => { const node = ctx.createBiquadFilter(); node.type = type; node.frequency.value = frequency; node.Q.value = q; return node; };
  const gain = (value) => { const node = ctx.createGain(); node.gain.value = value; return node; };
  const chain = (...nodes) => { for (let i = 0; i < nodes.length - 1; i += 1) nodes[i].connect(nodes[i + 1]); return nodes[0]; };
  /** Громкость отклика: быстро вверх, подержать, плавно вниз. */
  const shape = (node, at, attack, hold, release, peak) => {
    node.gain.setValueAtTime(0.0001, at);
    node.gain.linearRampToValueAtTime(peak, at + attack);
    node.gain.setValueAtTime(peak, at + attack + hold);
    node.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
  };
  /** Короткий тон, который скользит от одной высоты к другой: капля, «бульк». */
  const blip = (at, from, to, length, peak) => {
    const tone = ctx.createOscillator(), out = gain(0);
    tone.type = "sine";
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + length);
    chain(tone, out, master);
    shape(out, at, 0.008, 0.01, length, peak);
    tone.start(at); tone.stop(at + length + 0.08);
  };
  /** Короткий всплеск шума в полосе: хруст, шорох. */
  const burst = (at, type, frequency, q, length, peak) => {
    const from = noise(false), out = gain(0);
    chain(from, filter(type, frequency, q), out, master);
    shape(out, at, 0.006, 0.012, length, peak);
    from.start(at); from.stop(at + length + 0.1);
  };

  function ensure() {
    if (ctx) return true;
    try { ctx = new Engine(); } catch { ctx = null; return false; }
    master = gain(0);
    master.connect(ctx.destination);
    return true;
  }
  /**
   * Фон. Дождь — шелест по стеклу, тонкое шипение и гул по крышам; гроза — тот же дождь гуще и гром вдалеке; снег —
   * тихий ветер; сухая погода — тишина комнаты: еле слышный гул города. Громкость медленно «дышит».
   */
  const BEDS = Object.freeze({
    rain: { level: 0.8, sway: [0.11, 0.07], layers: [[false, "bandpass", 2600, 0.35, 0.16], [false, "highpass", 6500, 0.5, 0.045], [true, "lowpass", 520, 0.5, 0.5]] },
    storm: { level: 0.95, sway: [0.16, 0.12], layers: [[false, "bandpass", 2300, 0.3, 0.22], [false, "highpass", 6000, 0.5, 0.06], [true, "lowpass", 480, 0.5, 0.62]] },
    snow: { level: 0.5, sway: [0.07, 0.12], layers: [[true, "lowpass", 420, 0.4, 0.55], [false, "bandpass", 900, 0.3, 0.02]] },
    calm: { level: 0.3, sway: [0.05, 0.08], layers: [[true, "lowpass", 220, 0.4, 0.5], [false, "bandpass", 500, 0.25, 0.008]] },
  });
  /** Гром: низкий раскат, который долго затихает. */
  const thunder = (at) => {
    const from = noise(true), out = gain(0), band = filter("lowpass", 150, 0.6);
    band.frequency.setValueAtTime(260, at);
    band.frequency.exponentialRampToValueAtTime(70, at + 2.6);
    chain(from, band, out, master);
    shape(out, at, 0.12, 0.5, 2.8, open ? 1.3 : 0.55);
    from.start(at); from.stop(at + 3.8);
  };
  /** Сколько улицы слышно: через стекло или в открытое окно; под музыку — ещё тише. */
  const through = () => (open ? OPEN : SHUT) * (song ? DUCK : 1);
  /** Окно открыли или закрыли, колонка заиграла или смолкла — фон подстраивается плавно. */
  function settle() {
    if (!bed || !ctx) return;
    bed.out.gain.setTargetAtTime(BEDS[bed.sky].level * through(), ctx.currentTime, 0.5);
    bed.glass.frequency.setTargetAtTime(open ? AIR_HZ : GLASS_HZ, ctx.currentTime, 0.3);
  }
  function bedOf(sky) {
    const out = gain(0), glass = filter("lowpass", open ? AIR_HZ : GLASS_HZ, 0.5), nodes = [], kind = BEDS[sky];
    chain(out, glass, master);
    for (const [brown, type, frequency, q, level] of kind.layers) nodes.push(chain(noise(brown), filter(type, frequency, q), gain(level), out));
    const sway = ctx.createOscillator(), depth = gain(kind.sway[1]);
    sway.frequency.value = kind.sway[0];
    sway.connect(depth); depth.connect(out.gain);
    nodes.push(sway);
    for (const node of nodes) node.start();
    out.gain.setTargetAtTime(kind.level * through(), ctx.currentTime, 0.8);
    const made = { out, glass, nodes, sky, timer: 0 };
    // Гроза: гром — раз в четверть минуты или реже, не по часам.
    if (sky === "storm") {
      const roll = () => { made.timer = setTimeout(() => { if (ctx.state === "running" && bed === made) thunder(ctx.currentTime + 0.05); roll(); }, 9000 + Math.random() * 16000); };
      roll();
    }
    return made;
  }
  function dropBed() {
    if (!bed) return;
    const old = bed;
    bed = null;
    clearTimeout(old.timer);
    old.out.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
    setTimeout(() => {
      for (const node of old.nodes) { try { node.stop(); } catch { /* уже остановлен */ } }
      try { old.out.disconnect(); old.glass.disconnect(); } catch { /* уже отключён */ }
    }, 1500);
  }

  const SHOTS = {
    // Мурчание: низкий шум, который «рокочет» двадцать четыре раза в секунду.
    purr(at, peak = 0.9, hold = 1.7) {
      const from = noise(true), throb = gain(0.5), out = gain(0), beat = ctx.createOscillator(), depth = gain(0.5);
      beat.type = "sawtooth"; beat.frequency.value = 24;
      chain(from, filter("lowpass", 240, 0.8), throb, out, master);
      beat.connect(depth); depth.connect(throb.gain);
      shape(out, at, 0.25, hold, 0.6, peak);
      from.start(at); beat.start(at); from.stop(at + hold + 1.1); beat.stop(at + hold + 1.1);
    },
    // Чай льётся в кружку: шум в полосе, которая ползёт вверх, и три «булька».
    pour(at) {
      const from = noise(false), band = filter("bandpass", 700, 2.2), out = gain(0);
      band.frequency.setValueAtTime(700, at);
      band.frequency.exponentialRampToValueAtTime(1900, at + 1.3);
      chain(from, band, out, master);
      shape(out, at, 0.08, 1.0, 0.35, 0.5);
      from.start(at); from.stop(at + 1.7);
      for (const [delay, pitch] of [[0.25, 520], [0.6, 640], [0.95, 760]]) blip(at + delay, pitch, pitch * 1.6, 0.09, 0.12);
    },
    // Корм: четыре коротких хруста.
    crunch(at) { for (const delay of [0, 0.13, 0.27, 0.44]) burst(at + delay, "highpass", 1800, 0.6, 0.05, 0.3); },
    // Вода: три капли.
    drip(at) { for (const [delay, pitch] of [[0, 1500], [0.22, 1250], [0.5, 1700]]) blip(at + delay, pitch, pitch * 0.55, 0.11, 0.2); },
    // Игра: клубок покатился.
    toy(at) { for (const [delay, pitch] of [[0, 520], [0.1, 640], [0.2, 780], [0.32, 620]]) blip(at + delay, pitch, pitch * 1.35, 0.07, 0.14); },
    // Погладили её: два мягких касания. 0.74.0: было 210→130 Гц на 0.3 — низкий гул, который на телефоне звучит как
    // удар в колонку. Теперь выше (190→150 при 0.1), короче и тише втрое: касание слышно, а не гремит.
    pat(at) { for (const delay of [0, 0.16]) blip(at + delay, 190, 150, 0.1, 0.1); },
    // Выключатель лампы (0.46.0): сухой щелчок. 0.74.0: верх срезан с 2600 до 1900, а сам щелчок вдвое тише и мягче —
    // прежний слышался как скрежет в наушниках.
    click(at) { burst(at, "highpass", 1900, 0.5, 0.02, 0.15); blip(at + 0.004, 780, 520, 0.03, 0.08); },
  };

  // Звуки сами по себе (0.48.0): раз в 7–16 секунд — один, из тех, что сейчас к месту. Окно открыто — улица: проехала
  // машина, днём в сухую погоду чирикнула птица. Закрыто — дом: мурчит Байт, шуршит страница, скрипит ручка.
  const AMBIENT = {
    purr(at) { SHOTS.purr(at, 0.4, 2.4); },
    pages(at) { burst(at, "highpass", 3200, 0.5, 0.09, 0.08); burst(at + 0.17, "highpass", 2600, 0.5, 0.12, 0.06); },
    pen(at) { for (const delay of [0, 0.09, 0.21, 0.33]) burst(at + delay, "bandpass", 2400, 3, 0.05, 0.045); },
    birds(at) { for (const [delay, pitch] of [[0, 3100], [0.13, 3700], [0.27, 3300]]) blip(at + delay, pitch, pitch * 1.25, 0.07, 0.06); },
    car(at) {
      const from = noise(false), band = filter("bandpass", 420, 0.8), out = gain(0);
      band.frequency.setValueAtTime(380, at);
      band.frequency.linearRampToValueAtTime(900, at + 1.3);
      band.frequency.linearRampToValueAtTime(340, at + 2.8);
      chain(from, band, out, master);
      shape(out, at, 1.1, 0.3, 1.5, 0.12);
      from.start(at); from.stop(at + 3.2);
    },
  };
  function loop() {
    clearTimeout(ambient);
    ambient = setTimeout(() => {
      if (ctx && ctx.state === "running" && bed) {
        const fits = open ? ["car", ...(heard.birds ? ["birds", "birds"] : [])] : ["purr", "pages", "pen"].filter(name => heard[name]);
        if (fits.length) AMBIENT[fits[Math.floor(Math.random() * fits.length)]](ctx.currentTime + 0.05);
      }
      loop();
    }, 7000 + Math.random() * 9000);
    // Вне браузера (тесты) этот таймер не должен держать процесс: там у него есть `unref`.
    ambient?.unref?.();
  }

  // Мелодия из колонки (0.46.0): тихий lo-fi — четыре аккорда по кругу (ре минор, соль, до мажор, ля минор), ноты
  // перебором и бас. Играет сам телефон: файлов нет. Ноты ставятся на такт вперёд; следующий такт ставит таймер.
  // Высота — в полутонах от ля малой октавы (220 Гц): [бас, четыре ноты аккорда].
  const CHORDS = [[-7, [5, 8, 12, 15]], [-14, [-2, 2, 5, 8]], [-9, [3, 7, 10, 14]], [-12, [0, 3, 7, 10]]];
  const ORDER = [0, 1, 2, 3, 2, 1, 3, 2];
  const pitchOf = (steps) => 220 * 2 ** (steps / 12);
  let song = null;
  function stopSong() {
    if (!song) return;
    const old = song;
    song = null;
    settle();
    clearTimeout(old.timer);
    try { old.out.gain.setTargetAtTime(0, ctx.currentTime, 0.2); } catch { /* уже отключён */ }
    setTimeout(() => { try { old.out.disconnect(); } catch { /* уже отключён */ } }, 1500);
  }
  function key(out, at, pitch, length, peak, type) {
    const tone = ctx.createOscillator(), level = gain(0);
    tone.type = type; tone.frequency.value = pitch;
    chain(tone, level, out);
    shape(level, at, 0.02, 0.04, length, peak);
    tone.start(at); tone.stop(at + length + 0.2);
  }
  function startSong(seconds) {
    stopSong();
    const beat = 60 / 72, bar = beat * 4, out = gain(0), end = ctx.currentTime + seconds;
    chain(out, filter("lowpass", 1500, 0.5), master);
    out.gain.setTargetAtTime(SONG, ctx.currentTime, 0.4);
    const made = { out, timer: 0 };
    let index = 0, next = ctx.currentTime + 0.1;
    const step = () => {
      if (song !== made || ctx.state !== "running") return;
      // Таймер опоздал (страницу сворачивали): пропущенные такты не доигрываются разом — дальше с ближайшего такта.
      if (next < ctx.currentTime) { const missed = Math.ceil((ctx.currentTime + 0.05 - next) / bar); index += missed; next += missed * bar; }
      while (next < ctx.currentTime + bar && next < end) {
        const [bass, notes] = CHORDS[index % CHORDS.length];
        key(out, next, pitchOf(bass), bar * 0.9, 0.22, "sine");
        for (const [slot, which] of ORDER.entries()) key(out, next + slot * beat / 2, pitchOf(notes[which]), beat * 1.4, slot % 2 ? 0.07 : 0.1, "triangle");
        index += 1; next += bar;
      }
      made.timer = next < end ? setTimeout(step, 900) : 0;
    };
    song = made;
    settle();
    step();
  }

  // Напевает за делом (0.72.13, идея 212). Слова не нужны: тихие ноты в до мажоре, шагом по полутонам — то, что
  // человек невольно замечает, а не слушает. Запевается на смену дела, а не на каждый рисунок: пока та же работа —
  // мелодия тянется сама, и только новые ноты держат её живой. Замолкает, когда заговорит её голос или заиграет
  // колонка: две мелодии сразу — шум.
  const HUM_POSES = Object.freeze({ dust: 1, feed: 2, sill: 3, dance: 4 });
  // Ступени мелодии от до первой октавы (261.6 Гц): простая попевка из шести нот, у каждого дела своя перестановка.
  const HUM_NOTES = Object.freeze([0, 4, 7, 9, 7, 4]);
  let hum = null, humBusy = false, humming = 0;
  const humPitch = (step) => 261.63 * 2 ** (step / 12);
  function stopHum() {
    if (!hum) return;
    const old = hum;
    hum = null;
    clearTimeout(old.timer);
    try { old.out.gain.setTargetAtTime(0, ctx.currentTime, 0.25); } catch { /* уже отключён */ }
    setTimeout(() => { try { old.out.disconnect(); } catch { /* уже отключён */ } }, 1200);
  }
  function startHum(pose) {
    stopHum();
    const seed = HUM_POSES[pose] ?? 1, out = gain(0);
    chain(out, filter("lowpass", 1400, 0.4), master);
    out.gain.setTargetAtTime(0.16, ctx.currentTime, 0.5);
    const made = { out, timer: 0, step: 0, pose };
    // Такт — четыре ноты шагом в четверть секунды: попевка слышна уже с первого такта, а не «когда-нибудь».
    const step = 0.42, span = step * 4;
    let next = ctx.currentTime + 0.12;
    const sing = () => {
      if (hum !== made || !ctx || ctx.state !== "running") return;
      if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
      while (next < ctx.currentTime + span) {
        const note = HUM_NOTES[(made.step + seed * 2) % HUM_NOTES.length];
        const tone = ctx.createOscillator(), level = gain(0);
        tone.type = "triangle";
        tone.frequency.value = humPitch(note + (made.step % 4 === 3 ? 12 : 0));
        chain(tone, level, out);
        shape(level, next, 0.03, 0.05, step * 0.8, 0.2);
        tone.start(next);
        tone.stop(next + step * 0.95);
        made.step += 1;
        next += step;
      }
      made.timer = setTimeout(sing, 700);
    };
    hum = made;
    sing();
  }
  // Её голос (0.64.0): расшифрованные реплики остаются в памяти; пока одна звучит, вторая не начинается.
  const spoken = new Map(), VOICE = 2;
  let speaking = 0, voiceEpoch = 0, lineEpoch = 0, powerEpoch = 0;
  const voiceSources = new Map(), babbleSources = new Set(), voiceWaiters = new Set(), decoding = new Set();
  const wakeVoice = () => { for (const done of [...voiceWaiters]) done(); };
  async function voiceRoom(valid) {
    while (valid() && speaking - ctx.currentTime >= 20) {
      await new Promise(resolve => {
        let timer;
        const done = () => { clearTimeout(timer); voiceWaiters.delete(done); resolve(); };
        voiceWaiters.add(done); timer = setTimeout(done, 250);
      });
    }
    return valid();
  }
  function decodeVoice(bytes, valid) {
    return new Promise(resolve => {
      let timer, finished = false;
      const done = buffer => {
        if (finished) return;
        finished = true; clearTimeout(timer); decoding.delete(cancel);
        resolve(valid() ? buffer : null);
      };
      const cancel = () => { if (!valid()) done(null); };
      decoding.add(cancel); timer = setTimeout(() => done(null), 15000);
      try { ctx.decodeAudioData(bytes, done, () => done(null))?.then?.(done, () => done(null)); }
      catch { done(null); }
    });
  }
  // Смена слов отменяет строки, тихий час/off — всю речь. Старый decode не
  // оживает после следующего on; фон комнаты и музыка здесь не трогаются.
  function cancelVoice(linesOnly = false) {
    const pending = [];
    lineEpoch += 1;
    if (!linesOnly) { voiceEpoch += 1; stopHum(); }
    wakeVoice();
    for (const cancel of [...decoding]) cancel();
    for (const [from, item] of voiceSources) if (!linesOnly || item.line) {
      if (item.at > (ctx?.currentTime ?? 0)) pending.push(item.name);
      try { from.stop(); } catch { /* уже закончилась */ }
      voiceSources.delete(from);
    }
    for (const from of babbleSources) { try { from.stop(); } catch { /* уже закончилась */ } }
    babbleSources.clear();
    speaking = Math.max(ctx?.currentTime ?? 0, ...[...voiceSources.values()].map(item => item.until));
    return pending;
  }
  const live = () => Boolean(ctx && ctx.state === "running" && bed), canSpeak = () => live() && ctx.currentTime >= speaking;

  return Object.freeze({
    /** Включить. Зовётся из обработчика нажатия: иначе телефон звука не даст. */
    async on(sky = "rain") {
      const epoch = ++powerEpoch;
      if (!ensure()) return false;
      try { if (ctx.state !== "running") await ctx.resume(); } catch { return false; }
      if (epoch !== powerEpoch) return false;
      master.gain.setTargetAtTime(LEVEL, ctx.currentTime, 0.2);
      // Незнакомое слово — дождь: так было всегда (прежняя страница знает только дождь и снег).
      const wanted = Object.hasOwn(BEDS, sky) ? sky : "rain";
      if (!bed || bed.sky !== wanted) { dropBed(); bed = bedOf(wanted); }
      loop();
      return ctx.state === "running";
    },
    off() {
      powerEpoch += 1;
      cancelVoice();
      if (!ctx) return;
      clearTimeout(ambient);
      stopSong();
      stopHum();
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
      dropBed();
      setTimeout(() => { if (!bed) ctx.suspend().catch(() => {}); }, 900);
    },
    play(name) {
      if (!ctx || ctx.state !== "running" || !bed || !Object.hasOwn(SHOTS, name)) return false;
      SHOTS[name](ctx.currentTime + 0.02);
      return true;
    },
    /** Мелодия из колонки: играть `seconds` секунд (звук должен быть включён). `hush` — оборвать. */
    tune(seconds = 180) {
      if (!ctx || ctx.state !== "running" || !bed || !(seconds > 0)) return false;
      // Колонка заиграла — напевание уступает (0.72.13).
      stopHum();
      startSong(Math.min(600, seconds));
      return true;
    },
    hush() { stopSong(); },
    /** Её реплика вслух: `bytes` — запись (ArrayBuffer) в первый раз. Обещание: зазвучала ли. */
    cancelVoice,
    async voice(name, bytes = null, line = false, current = () => true) {
      const epoch = voiceEpoch, ownLine = lineEpoch;
      const valid = () => epoch === voiceEpoch && (!line || ownLine === lineEpoch) && live() && current();
      // Заговорила — напевание смолкает: два голоса сразу не звучат (0.72.13).
      stopHum();
      // Строка словаря (0.67.0, `line`): ждёт, пока договорит реплика, — слова идут подряд; в памяти не держится.
      const free = line ? () => live() && speaking - ctx.currentTime < 20 : canSpeak;
      if (!valid()) return false;
      while (!free()) { if (!line || !await voiceRoom(valid)) return false; }
      let buffer = spoken.get(name);
      if (!buffer) {
        if (!bytes) return false;
        buffer = await decodeVoice(bytes, valid);
        if (buffer && valid() && !line) spoken.set(name, buffer);
      }
      if (!buffer || !valid()) return false;
      while (!free()) { if (!line || !await voiceRoom(valid)) return false; }
      if (!valid()) return false;
      const from = ctx.createBufferSource(), at = Math.max(ctx.currentTime + 0.03, line ? speaking : 0);
      from.buffer = buffer;
      chain(from, gain(VOICE), master);
      from.start(at);
      speaking = at + (Number(buffer.duration) || 1) + 0.2;
      voiceSources.set(from, { name, at, line, until: speaking });
      from.onended = () => { voiceSources.delete(from); wakeVoice(); };
      return true;
    },
    knows: (name) => spoken.has(name),
    /**
     * Лепет (0.72.15, идея 214): слова под рисунком её «голосом» без чужой записи — тихие нотки в такт слогам.
     * `mood` — её настроение (`glad`, `sad`, …), им мелодия выше или ниже. Обещание: залепетала ли.
     */
    babble(text, { mood = "" } = {}) {
      if (!ctx || ctx.state !== "running" || !bed) return false;
      const notes = babbling(text, { mood });
      if (!notes.length) return false;
      // Своя реплика важнее: пока она говорит записью, лепет не начинается.
      if (speaking > ctx.currentTime) return false;
      const out = gain(0);
      chain(out, filter("lowpass", 1800, 0.3), master);
      out.gain.setTargetAtTime(0.55, ctx.currentTime, 0.05);
      let at = ctx.currentTime + 0.04;
      for (const note of notes) {
        const tone = ctx.createOscillator(), level = gain(0);
        tone.type = "sine";
        tone.frequency.value = note.hz;
        chain(tone, level, out);
        shape(level, at, 0.02, note.ms / 1000 * 0.55, note.ms / 1000 * 0.45, 0.22);
        babbleSources.add(tone);
        tone.onended = () => babbleSources.delete(tone);
        tone.start(at);
        tone.stop(at + note.ms / 1000 + 0.06);
        at += note.ms / 1000 * 0.92;
      }
      return true;
    },
    /**
     * Напевает за делом (0.72.13, идея 212): `her` — её состояние с рисунка (`pose`, `key`). Правда — только когда
     * руки заняты и звук включён; та же работа подряд второй раз не запевается. Обещание: поёт ли сейчас.
     */
    humming(her = {}) {
      if (!ctx || ctx.state !== "running" || !bed) { stopHum(); return false; }
      const pose = String(her?.pose ?? "");
      if (!Object.hasOwn(HUM_POSES, pose)) { stopHum(); return false; }
      if (hum && hum.pose === pose) return true;
      startHum(pose);
      return hum !== null;
    },
    /** Что слышно: открыто ли окно и что сейчас к месту в самой комнате (см. шапку модуля). */
    scene(what = {}) {
      heard = { purr: what.purr === true, pages: what.pages === true, pen: what.pen === true, birds: what.birds === true };
      if ((what.open === true) !== open) { open = what.open === true; settle(); }
    },
    state: () => (!ctx || !bed ? "off" : ctx.state),
    sky: () => bed?.sky ?? "",
  });
}
