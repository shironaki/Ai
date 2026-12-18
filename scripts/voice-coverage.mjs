#!/usr/bin/env node
/** Статическая очередь озвучки комнаты: оба обращения, без выдуманных значений переменных.
 * node scripts/voice-coverage.mjs [--json] [--batches <папка>]
 * Записи сна/тишины не считаются обязательной озвучкой. Наличие файла не отменяет maySay.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECTIONS } from "../tgcloud/lib/phrasebook.js";
import { nameOf, SAID } from "../miniapp/say/index.js";
import { HER_SPRITES, HER_TURNS } from "../miniapp/scene.js";

export function voiceCoverage(sections = SECTIONS, recorded = nameOf) {
  const fixed = new Map(), dynamic = [], silent = [];
  for (const section of sections.filter(item => item.n.startsWith("+комната:"))) {
    const quiet = /^\+комната:(?:она:сон|.*:сон)$/u.test(section.n) || /тихий час/u.test(section.n);
    for (const [tag, body] of section.l) {
      if (quiet) { silent.push({ pool: section.n, tag, text: body }); continue; }
      if (/\{[^{}|]+\}/u.test(body)) { dynamic.push({ pool: section.n, tag, text: body }); continue; }
      for (const formal of [true, false]) {
        const text = body.replace(/\{([^{}|]*)\|([^{}]*)\}/gu, (_, familiar, polite) => formal ? polite : familiar);
        if (!fixed.has(text)) fixed.set(text, { pool: section.n, tag, text });
      }
    }
  }
  const all = [...fixed.values()], missing = all.filter(item => !recorded(item.text));
  return { fixed: all.length, covered: all.length - missing.length, missing, dynamic, silent };
}

export function speechBatches(lines, limit = 1450) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1500) throw new Error("Лимит записи от 1 до 1500 знаков");
  const batches = []; let text = "", rows = [];
  for (const item of lines) {
    if (!item?.text || item.text.includes("\n") || item.text.length > limit) throw new Error("Строка не помещается в одну запись");
    if (text && text.length + 2 + item.text.length > limit) { batches.push({ text, lines: rows }); text = ""; rows = []; }
    text += (text ? "\n\n" : "") + item.text; rows.push(item.text);
  }
  if (rows.length) batches.push({ text, lines: rows });
  return batches;
}

export async function artCoverage() {
  const sprites = {};
  for (const name of Object.keys(HER_SPRITES)) sprites[name] = (await import(`../miniapp/her/${name}.js`)).default;
  const names = Object.keys(sprites), lidded = names.filter(name => sprites[name].blink);
  return { total: names.length, blink: lidded.length, smile: names.filter(name => sprites[name].smile).length,
    gaze: names.filter(name => sprites[name].lookr || sprites[name].lookl).length,
    both: names.filter(name => sprites[name].lookr && sprites[name].lookl).length, turns: Object.keys(HER_TURNS).length,
    missingSmile: lidded.filter(name => !sprites[name].smile), missingGaze: lidded.filter(name => !sprites[name].lookr && !sprites[name].lookl),
    missingDirections: lidded.flatMap(name => ["lookl", "lookr"].filter(key => !sprites[name][key]).map(direction => ({ name, direction }))),
    // «Идёт» — переход между местами, не неподвижная поза с третьим кадром.
    missingTurns: names.filter(name => HER_SPRITES[name].kind !== "walk" && !Object.hasOwn(HER_TURNS, name)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const voice = voiceCoverage(), art = await artCoverage();
  const at = process.argv.indexOf("--batches");
  if (at >= 0) {
    if (!process.argv[at + 1]) throw new Error("Нужна папка для плана записей");
    const dir = resolve(process.argv[at + 1]); mkdirSync(dir, { recursive: true });
    const batches = speechBatches(voice.missing).map((batch, index) => ({ file: `b${String(index + 1).padStart(2, "0")}.wav`, ...batch }));
    writeFileSync(join(dir, "batches.json"), JSON.stringify({ voice_id: "voice-06", batches }, null, 2) + "\n");
  }
  const report = { recordings: Object.keys(SAID).length, voice, art };
  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else console.log(JSON.stringify({ recordings: report.recordings, fixed: voice.fixed, covered: voice.covered, missing: voice.missing.length,
    dynamic: voice.dynamic.length, silent: voice.silent.length, art }, null, 2));
}
