"""Prepare private MCP import payloads from a Review JSONL and reconcile a summary CSV."""
import argparse
import csv
import hashlib
import json
import re
import uuid
from collections import Counter
from datetime import date, datetime
from pathlib import Path


def day(value):
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        return datetime.strptime(value, "%d %b %y").date().isoformat()


def outcome(value, score=None):
    text = str(value).strip().lower()
    fraction = re.fullmatch(r"(\d+)\s*/\s*(\d+)", text)
    if fraction:
        num, den = map(int, fraction.groups())
        if not 0 <= num <= den or den == 0:
            raise ValueError("Invalid fraction")
        text = "correct" if num == den else "incorrect" if num == 0 else "partial"
        score = {"num": num, "den": den}
    result = {"yes": "correct", "no": "incorrect", "true": "correct", "false": "incorrect"}.get(text, text)
    if result not in ("correct", "incorrect", "partial") or (result == "partial" and not score):
        raise ValueError("Missing or invalid outcome")
    return {"result": result, **({"score": score} if score else {})}


def summary(path):
    counts = Counter()
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            day(row["date"])
            outcome(row["correct"])
            counts[row["category"]] += 1
    return dict(counts)


def detailed(path):
    questions = {}
    with path.open(encoding="utf-8-sig") as handle:
        for line_number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                external_id = row.get("externalQuestionId", row.get("passmedQuestionId"))
                if external_id is None or not str(external_id).strip():
                    raise ValueError("Missing question ID")
                q = questions.setdefault(str(external_id), {"externalQuestionId": str(external_id), "attempts": []})
                for key in ("category", "subcategory", "topicTitle", "stem", "options", "correctAnswer",
                            "explanationHeading", "explanationSnippet", "references", "peerPctCorrect"):
                    if row.get(key) is not None:
                        q[key] = row[key]
                for attempt in row.get("attempts", [row]):
                    a = {k: attempt[k] for k in ("attemptNumber", "isFirstAttempt", "chosenAnswer", "ordinal", "flagged")
                         if attempt.get(k) is not None}
                    a["answeredOn"] = day(attempt["answeredOn"])
                    a.update(outcome(attempt["result"], attempt.get("score")))
                    if a not in q["attempts"]:
                        q["attempts"].append(a)
            except (KeyError, TypeError, ValueError) as error:
                raise ValueError(f"Invalid detailed record on line {line_number}: {error}") from error
    return list(questions.values())


def batches(items):
    current, size, attempts = [], 0, 0
    for item in items:
        length = len(json.dumps(item).encode())
        count = len(item["attempts"])
        if length > 1_900_000 or count > 200:
            raise ValueError("Split the oversized question history before sending it")
        if current and (len(current) == 200 or size + length > 1_900_000 or attempts + count > 1000):
            yield current
            current, size, attempts = [], 0, 0
        current.append(item)
        size += length
        attempts += count
    if current:
        yield current


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--summary", type=Path)
    parser.add_argument("--detailed", type=Path)
    args = parser.parse_args()
    if not (args.summary or args.detailed):
        parser.error("Supply --summary or --detailed")
    if args.summary:
        print("Summary rows by category:", json.dumps(summary(args.summary)))
    if args.detailed:
        target = Path(__file__).resolve().parents[1] / "private" / "passmedicine"
        target.mkdir(parents=True, exist_ok=True)
        for group in batches(detailed(args.detailed)):
            payload = {"source": "passmedicine", "sourceBank": "ukmla", "items": group}
            digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
            request_id = str(uuid.uuid5(uuid.NAMESPACE_URL, "synapse-passmedicine:" + digest))
            payload["requestId"] = request_id
            dest = target / (request_id + ".json")
            dest.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            print(f"{len(group)} questions prepared in {dest}")


if __name__ == "__main__":
    main()
