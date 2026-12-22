import test from "node:test";
import assert from "node:assert/strict";
import { sandbox, skip } from "./fixtures/phone-kit.mjs";

test("пробуждение: ok в выводе не отменяет ненулевой код инструмента", { skip }, () => {
  const box = sandbox();
  try {
    const done = box.run("once", { FAKE_WAKE_FAIL: "1" });
    assert.equal(done.code, 0, done.out);
    assert.match(done.out, /пробуждение не подтвердилось/u);
    assert.doesNotMatch(done.out, /✓ Сборка.*опубликована/u);
    assert.match(done.out, /Загрузка кода не подтверждает работу бота/u);
  } finally { box.clean(); }
});
