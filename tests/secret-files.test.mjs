import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, copyFileSync, statSync, symlinkSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
const run = file => spawnSync(process.execPath, [resolve('scripts/inject-secrets.mjs'), `--file=${file}`], { env: { PATH: process.env.PATH, AI_PROVIDER_KEY: 'test-provider-secret-123' }, encoding: 'utf8' });

test("секреты публикации пишутся в файл600 и не печатаются", () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-secret-'));
  try {
    const file = join(dir, 'secrets.js'); copyFileSync('tgcloud/lib/secrets.js', file);
    const got = run(file);
    assert.equal(got.status, 0);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.match(readFileSync(file, 'utf8'), /test-provider-secret-123/u);
    assert.doesNotMatch(got.stdout + got.stderr, /test-provider-secret-123/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("инъекция секретов не следует подставленной ссылке", () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-secret-'));
  try {
    const target = join(dir, 'target'); copyFileSync('tgcloud/lib/secrets.js', target);
    const before = readFileSync(target, 'utf8'); const file = join(dir, 'link'); symlinkSync(target, file);
    const got = run(file);
    assert.notEqual(got.status, 0);
    assert.equal(readFileSync(target, 'utf8'), before);
    assert.doesNotMatch(got.stdout + got.stderr, /test-provider-secret-123/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
