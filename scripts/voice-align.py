#!/usr/bin/env python3
"""Длинные voice-06 WAV → проверенные границы и отдельные WAV для voice-single.py.

PYTHONPATH=/tmp/voice-asr-py python3 scripts/voice-align.py <batches.json> --model <vosk-model-small-ru>
План делает voice-coverage.mjs. ASR — локальный Vosk; сеть и иные голоса не используются.
Повторный запуск читает сохранённые слова только при совпадении SHA256 WAV/модели.
Не заменяет прослушивание. Неуверенные строки исключаются и требуют отдельной записи; плохие времена останавливают нарезку.
"""
import argparse
import difflib
import hashlib
import json
from pathlib import Path
import re
import wave


def tokens(text):
    return re.findall(r"[а-яa-z0-9]+", text.lower().replace("ё", "е"))


def align(lines, words, duration, partial=False):
    """Монотонное сопоставление слов; никакого деления по произвольным паузам."""
    if not lines or not words:
        raise ValueError("Нет строк или распознанных слов")
    last = 0
    for word in words:
        if not (0 <= word["start"] < word["end"] <= duration + .05) or word["start"] < last - .03:
            raise ValueError("Неверные времена ASR")
        last = word["end"]
    expected, spans = [], []
    for line in lines:
        row = tokens(line)
        if not row:
            raise ValueError("Пустая строка")
        spans.append((len(expected), len(expected) + len(row)))
        expected.extend(row)
    # Vosk оставляет «наконец-то» одним словом; текстовый токенизатор делит дефис.
    # Разбить и ASR, сохранив внешние границы составного слова.
    expanded = []
    for word in words:
        parts = tokens(word["word"])
        for i, part in enumerate(parts):
            span = (word["end"] - word["start"]) / len(parts)
            expanded.append({**word, "word": part, "start": word["start"] + i * span, "end": word["start"] + (i + 1) * span})
    words = expanded
    actual = [word["word"] for word in words]
    match = difflib.SequenceMatcher(None, expected, actual, autojunk=False)
    positions = {}
    for block in match.get_matching_blocks():
        for offset in range(block.size):
            positions[block.a + offset] = block.b + offset
    # Одиночная ошибка окончания ASR («чай» → «чая») не меняет границы слова.
    # Только замены 1:1 с близким написанием; пропуски/вставки якорями не служат.
    for kind, a0, a1, b0, b1 in match.get_opcodes():
        if kind == "replace" and a1 - a0 == b1 - b0:
            for i, j in zip(range(a0, a1), range(b0, b1)):
                if min(len(expected[i]), len(actual[j])) >= 3 and difflib.SequenceMatcher(None, expected[i], actual[j]).ratio() >= .65:
                    positions[i] = j
    result = []
    for text, (a, b) in zip(lines, spans):
        hits = [positions[i] for i in range(a, b) if i in positions]
        # Начальное и конечное слово — обязательные якоря: иначе можно обрезать слог.
        rejected = a not in positions or b - 1 not in positions or len(hits) / (b - a) < .72
        if (rejected and not partial) or not hits:
            raise ValueError(f"Ненадёжное совпадение: {text}")
        first, end = hits[0], hits[-1]
        # Чужие слова между якорями не должны оказаться незамеченными.
        if (end - first + 1) > (b - a) * 1.35 + 2:
            raise ValueError(f"Лишняя речь внутри строки: {text}")
        result.append({"text": text, "a": words[first]["start"], "b": words[end]["end"], "matched": len(hits), "words": b - a, **({"rejected": "Нет надёжных крайних слов или недостаточно совпадений"} if rejected else {})})
    for left, right in zip(result, result[1:]):
        if right["a"] - left["b"] < .06:
            raise ValueError(f"Нет безопасной границы: {left['text']} / {right['text']}")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("--model", type=Path, required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text())
    if plan.get("voice_id") != "voice-06" or not plan.get("batches"):
        raise ValueError("Нужен план voice-06")
    import numpy as np
    from vosk import Model, KaldiRecognizer, SetLogLevel
    SetLogLevel(-1)
    model = None
    model_sha = hashlib.sha256((args.model / "am/final.mdl").read_bytes()).hexdigest()
    work, report, clips, seen = [], {}, [], set()
    for batch in plan["batches"]:
        file = batch["file"]
        if not re.fullmatch(r"[A-Za-z0-9_-]+\.wav", file) or batch["text"] != "\n\n".join(batch["lines"]):
            raise ValueError("Неверный план записи")
        for text in batch["lines"]:
            if text in seen or not text.strip() or "\n" in text:
                raise ValueError("Повтор или неверная строка")
            seen.add(text)
        path = args.plan.parent / file
        with wave.open(str(path), "rb") as source:
            rate, channels, width = source.getframerate(), source.getnchannels(), source.getsampwidth()
            if width != 2:
                raise ValueError("ASR принимает PCM16 WAV")
            raw = source.readframes(source.getnframes())
        pcm = np.frombuffer(raw, dtype="<i2").reshape(-1, channels).astype(np.float64).mean(axis=1)
        duration = len(pcm) / rate
        cache = path.with_suffix(".words.json")
        vocabulary = [" ".join(re.findall(r"[а-яёa-z0-9]+", line.lower())) for line in batch["lines"]] + ["[unk]"]
        stamp = {"wav_sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "model_sha256": model_sha,
                 "vocabulary_sha256": hashlib.sha256(json.dumps(vocabulary, ensure_ascii=False).encode()).hexdigest()}
        stored = json.loads(cache.read_text()) if cache.exists() else {}
        if all(stored.get(key) == value for key, value in stamp.items()):
            words = stored["words"]
        else:
            if model is None:
                model = Model(str(args.model))
            recognizer = KaldiRecognizer(model, 16000, json.dumps(vocabulary, ensure_ascii=False))
            recognizer.SetWords(True)
            audio = np.interp(np.arange(round(duration * 16000)) * rate / 16000, np.arange(len(pcm)), pcm).clip(-32768, 32767).astype("<i2").tobytes()
            words = []
            for start in range(0, len(audio), 8000):
                if recognizer.AcceptWaveform(audio[start:start + 8000]):
                    words.extend(json.loads(recognizer.Result()).get("result", []))
            words.extend(json.loads(recognizer.FinalResult()).get("result", []))
            cache.write_text(json.dumps({**stamp, "words": words}, ensure_ascii=False, indent=2) + "\n")
        rows = align(batch["lines"], words, duration, partial=True)
        report[file] = rows
        for i, row in enumerate(rows):
            if row.get("rejected"):
                print(f"Нужна отдельная запись: {row['text']}", flush=True)
                continue
            # Границы между словами соседей; запас 100 мс, не захватывая чужую речь.
            a = max(0, row["a"] - .1, (rows[i - 1]["b"] + row["a"]) / 2 if i else 0)
            b = min(duration, row["b"] + .12, (row["b"] + rows[i + 1]["a"]) / 2 if i + 1 < len(rows) else duration)
            name = f"{path.stem}-{i + 1:02}.wav"
            work.append((name, raw[int(a * rate) * channels * width:int(b * rate) * channels * width], rate, channels))
            clips.append({"file": name, "text": row["text"]})
        print(f"{file}: проверено {len(rows)}, принято {sum(not row.get('rejected') for row in rows)}", flush=True)
    # Проверены ВСЕ записи: только теперь создать фрагменты и манифест для безопасного инкрементального сборщика.
    output = args.plan.parent / "aligned"
    output.mkdir(exist_ok=True)
    for name, raw, rate, channels in work:
        with wave.open(str(output / name), "wb") as target:
            target.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
            target.writeframes(raw)
    (output / "manifest.json").write_text(json.dumps({"voice_id": "voice-06", "clips": clips}, ensure_ascii=False, indent=2) + "\n")
    (args.plan.parent / "asr.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(f"Проверено и нарезано {len(clips)} строк; звучание и ударения не проверены на слух")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as error:
        raise SystemExit(str(error))
