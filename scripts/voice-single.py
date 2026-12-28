#!/usr/bin/env python3
"""Одна строка на WAV: безопасно ДОБАВИТЬ записи, не пересобирая прежние.

  PYTHONPATH=/tmp/piper/py python3 scripts/voice-single.py shots/golos/next/manifest.json
  python3 scripts/voice-single.py --check shots/golos/next/manifest.json

Манифест: {"voice_id":"voice-06", "clips":[{"file":"n01.wav","text":"…"}]}.
Каждый WAV записан отдельным generate_speech с этим текстом и voice-06.
Не использовать для длинных записей: им нужны Vosk и проверенные границы asr.json.
Рецепт и MP3 — scripts/say-lines.py; прежние модули не удаляются и не меняются.
Пакеты нужны только для сборки (numpy, lameenc); --check работает без них.
"""
import argparse
import base64
import json
from pathlib import Path
import re
import runpy
import sys

ROOT = Path(__file__).resolve().parent.parent


def manifest(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("voice_id") != "voice-06":
        raise ValueError("Её голос — voice-06; подмена голоса запрещена")
    clips = data.get("clips")
    if not isinstance(clips, list) or not clips:
        raise ValueError("Нужен непустой список clips")
    seen_files, seen_texts = set(), set()
    for clip in clips:
        file, text = clip.get("file"), clip.get("text")
        if not isinstance(file, str) or not re.fullmatch(r"[A-Za-z0-9_-]+\.wav", file):
            raise ValueError("file — имя WAV без пути")
        if not isinstance(text, str) or not text.strip() or "\n" in text:
            raise ValueError("text — одна непустая строка словаря")
        if file in seen_files or text in seen_texts:
            raise ValueError("Повтор файла или текста")
        if not (path.parent / file).is_file():
            raise ValueError(f"Нет записи: {file}")
        seen_files.add(file)
        seen_texts.add(text)
    return clips


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    clips = manifest(args.manifest)
    if args.check:
        print(f"voice-06: манифест и файлы проверены, строк {len(clips)} (содержимое звука не проверено)")
        return
    # Не дать аргументам этого инструмента попасть в сборщик длинных записей.
    argv, sys.argv = sys.argv, [str(ROOT / "scripts/say-lines.py")]
    try:
        builder = runpy.run_path(str(ROOT / "scripts/say-lines.py"))
    finally:
        sys.argv = argv
    np = builder["np"]
    may, out = builder["allowed"](), ROOT / "miniapp/say"
    index = {}
    # Проверить ВСЕ старые модули до первой записи: не терять индекс и не чинить
    # осиротевшие строки молча. Для них есть явный say-lines.py --prune.
    for path in sorted(out.glob("l*.js")):
        found = re.search(r'text: ("(?:[^"\\]|\\.)*"), ms: (\d+),', path.read_text(encoding="utf-8"))
        if not found:
            raise ValueError(f"Не разобран старый модуль: {path.name}")
        text = json.loads(found[1])
        if text not in may or builder["key_of"](text) != path.stem:
            raise ValueError(f"Устаревший модуль: {path.name}; сначала --prune")
        index[path.stem] = int(found[2])
    pending = {}
    for clip in clips:
        text = clip["text"]
        key = builder["key_of"](text)
        if text not in may:
            raise ValueError(f"Нет точной строки в словаре комнаты: {text}")
        if key in index:
            continue
        if key in pending:
            raise ValueError(f"Коллизия ключа: {key}")
        path = args.manifest.parent / clip["file"]
        x, rate, _ = builder["read_wav"](str(path))
        if not len(x) or not np.isfinite(x).all():
            raise ValueError(f"Пустая или испорченная запись: {path.name}")
        peak = float(np.max(np.abs(x)))
        if peak < 0.001:
            raise ValueError(f"Тишина: {path.name}")
        loud = np.flatnonzero(np.abs(x) > peak * 0.02)
        a, b = float(loud[0]) / rate, float(loud[-1] + 1) / rate
        if b - a < 0.2:
            raise ValueError(f"Слишком короткая запись: {path.name}")
        _, done, skipped = builder["build"]((str(path), [{"text": text, "a": a, "b": b}], may))
        if skipped or len(done) != 1:
            raise ValueError(f"Строка не собрана: {path.name}: {skipped}")
        pending[key] = done[0]
    # Всё обработано: только теперь писать. Старые записи не трогать.
    for key, text, ms, tone, audio in pending.values():
        content = (f"// Строка Аи «{text}»: её голос (сборка 0.68.0, voice-06), собрана командой «python3 scripts/voice-single.py». Руками не править.\n"
                   f"export default {{ text: {json.dumps(text, ensure_ascii=False)}, ms: {ms}, src: \"data:audio/mpeg;base64,{base64.b64encode(audio).decode()}\" }};\n")
        (out / f"{key}.js").write_text(content, encoding="utf-8")
        index[key] = ms
        print(f"{key}: {ms} мс, {tone} Гц — {text}")
    builder["write_index"](index)
    print(f"Добавлено {len(pending)}, всего {len(index)}. Ударения и звучание проверяет владелец на слух.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as error:
        sys.exit(str(error))
