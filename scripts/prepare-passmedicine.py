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


def review_export(row):
    """Translate a snake_case Review export without inferring attempt order."""
    score = outcome(row["score"])
    declared = {"yes": "correct", "no": "incorrect", "partial": "partial"}[row["correct"]]
    if score["result"] != declared:
        raise ValueError("Result and marks disagree")
    question = {
        "externalQuestionId": row["question_id"], "category": row["category"],
        "subcategory": row.get("subcategory"), "topicTitle": row["topic_title"],
        "explanationHeading": row.get("explanation_topic_heading"),
        "explanationSnippet": row.get("explanation_first300"), "references": row.get("nice_cks_links"),
        "peerPctCorrect": float(str(row["pct_users_correct"]).removesuffix("%")) if row.get("pct_users_correct") is not None else None,
    }
    attempt = {
        "answeredOn": row["date_answered"], "attemptNumber": row.get("attempt_number"),
        "isFirstAttempt": row.get("first_attempt"), **score,
    }
    if row.get("flagged") is not None:
        attempt["flagged"] = {"yes": True, "no": False, True: True, False: False}[row["flagged"]]
    choices = {o["letter"]: o["text"] for o in row["options"]}
    if len(choices) != len(row["options"]):
        raise ValueError("Repeated option letter")
    if row.get("multipart"):
        parts = row["parts"]
        if len(parts) != row["max_marks"] or len(parts) != score["score"]["den"]:
            raise ValueError("Part count and available marks disagree")
        # The standard option controls accept A–E. Keep the entire extended
        # matching item and its individual answers in private review text.
        lead = row.get("lead_in") or ""
        full_choices = "\n".join(f"{k}. {v}" for k, v in choices.items())
        if not all(str(v) in lead for v in choices.values()):
            lead = full_choices + "\n\n" + lead
        question["stem"] = "\n\n".join(filter(None, [row.get("theme"), lead] + [
            f"Part {p['part']}. {p['stem']}" for p in parts
        ]))
        lines = []
        for p in parts:
            selected = f"{p.get('selected_answer') or 'unrecorded'} {p.get('selected_text') or ''}".strip()
            correct = f"{p['correct_answer']} {p['correct_text']}"
            lines.append(f"Part {p['part']} · Your answer {selected} · Correct answer {correct}\n{p.get('explanation_first300') or ''}")
        question["explanationSnippet"] = "\n\n".join(lines)
    else:
        if set(choices) != set("ABCDE"):
            raise ValueError("Single-answer item needs A–E choices")
        question.update(stem=row["stem"], options=choices, correctAnswer=row["correct_answer"])
        attempt["chosenAnswer"] = row.get("selected_answer")
    return {**question, "attempts": [attempt]}


def detailed(path):
    questions = {}
    with path.open(encoding="utf-8-sig") as handle:
        for line_number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if "question_id" in row and "date_answered" in row:
                    row = review_export(row)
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


def mark_confirmed_first_attempts(items):
    for item in items:
        attempts = item["attempts"]
        if len(attempts) != 1 or attempts[0].get("attemptNumber", 1) != 1 or attempts[0].get("isFirstAttempt") is False:
            raise ValueError("First-attempt confirmation conflicts with the detailed history")
        attempts[0]["isFirstAttempt"] = True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--summary", type=Path)
    parser.add_argument("--detailed", type=Path)
    parser.add_argument("--first-attempts-only", action="store_true",
                        help="Use only when the owner has verified this extract contains first attempts only")
    args = parser.parse_args()
    if not (args.summary or args.detailed):
        parser.error("Supply --summary or --detailed")
    if args.summary:
        print("Summary rows by category:", json.dumps(summary(args.summary)))
    if args.detailed:
        target = Path(__file__).resolve().parents[1] / "private" / "passmedicine"
        target.mkdir(parents=True, exist_ok=True)
        items = detailed(args.detailed)
        if args.first_attempts_only:
            mark_confirmed_first_attempts(items)
        for group in batches(items):
            payload = {"source": "passmedicine", "sourceBank": "ukmla", "items": group}
            digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
            request_id = str(uuid.uuid5(uuid.NAMESPACE_URL, "synapse-passmedicine:" + digest))
            payload["requestId"] = request_id
            dest = target / (request_id + ".json")
            dest.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            print(f"{len(group)} questions prepared in {dest}")


if __name__ == "__main__":
    main()
