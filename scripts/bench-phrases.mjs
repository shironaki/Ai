#!/usr/bin/env node
/**
 * Холодная загрузка словаря в отдельных процессах; не серверная квота и не SLA.
 * node scripts/bench-phrases.mjs [корень прежней копии] [число пар, по умолчанию 9]
 * Прежнюю копию получить без смены ветки: git archive <коммит> tgcloud package.json | tar -x -C <папка>.
 * Старый/новый запускаются попеременно; SHA словаря должен совпасть. В обеих копиях собрать один и тот же PHRASES.txt.
 * Печатаются все замеры и медианы, чтобы не скрывать разброс. Node --expose-gc нужен только этому инструменту.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, join } from "node:path";

const self = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
if (process.argv[2] === "--worker") {
  const started = performance.now();
  const { SECTIONS, createPhrasebook } = await import(pathToFileURL(join(resolve(process.argv[3]), "tgcloud/lib/phrasebook.js")));
  const importedMs = performance.now() - started;
  const book = createPhrasebook({ random: () => 0 });
  book.match("несуществующая проверочная реплика для холодной загрузки");
  const readyMs = performance.now() - started;
  globalThis.gc?.();
  const memory = process.memoryUsage();
  const sha256 = createHash("sha256").update(JSON.stringify(SECTIONS)).digest("hex");
  console.log(JSON.stringify({ importedMs, readyMs, heapUsed: memory.heapUsed, rss: memory.rss, sha256, sections: SECTIONS.length }));
} else {
  const baseline = process.argv[2] ? resolve(process.argv[2]) : root;
  const samples = Number(process.argv[3] ?? 9);
  if (!Number.isInteger(samples) || samples < 3 || samples > 50) throw new Error("Число пар — целое от 3 до 50");
  const results = { baseline: [], current: [] };
  for (let index = 0; index < samples; index += 1) {
    const pair = [["baseline", baseline], ["current", root]];
    if (index % 2) pair.reverse();
    for (const [name, directory] of pair) {
      const child = spawnSync(process.execPath, ["--expose-gc", self, "--worker", directory], { encoding: "utf8", timeout: 30_000 });
      if (child.status !== 0) throw new Error(`Не прошёл ${name}: ${child.stderr || child.error || child.status}`);
      results[name].push(JSON.parse(child.stdout));
    }
  }
  if (new Set(Object.values(results).flat().map(row => row.sha256)).size !== 1) throw new Error("Словари различаются: сравнение не на одних данных");
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const medians = Object.fromEntries(Object.entries(results).map(([name, rows]) => [name,
    Object.fromEntries(["importedMs", "readyMs", "heapUsed", "rss"].map(key => [key, median(rows.map(row => row[key]))]))]));
  console.log(JSON.stringify({ node: process.version, samples, baseline, current: root, medians, results }, null, 2));
}
