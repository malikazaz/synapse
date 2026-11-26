# Weekly Passmedicine sync

In your connected assistant, use this request when a new Review extract is available.

> Sync my UKMLA Passmedicine Review history to Synapse. Check the latest sync date, include that whole day, and import the detailed questions and attempts. Save the dashboard snapshot with its original capture date. Propose UKMLA mappings and give me the private review link, any missing records, and the first-attempt drift by category.

## Import contract

1. Call `get_external_sync_status`. Include the boundary day to capture later answers on that day. Full reimports also pick up older corrections and flag changes.
2. Use Review’s question ID as `externalQuestionId` (including when the export calls it `passmedQuestionId`). Group by question ID. Convert UK dates such as `24 Nov 26` to `2026-11-24`. Send A–E answer letters, link URLs and the supplied question metadata. Omit fields missing from the extract. Preserve partial credit such as `2 / 3` as `result: "partial", score: {num: 2, den: 3}`.
3. Prefer the displayed attempt number. Without one, preserve a stable one-based `ordinal` within each question and day across extracts. Include the original ordinal when adding numbers to previously unnumbered attempts. If ordering is ambiguous, reconcile it with the full day's history. Supply `isFirstAttempt` only when known. Synapse holds unknown attempts out of the scored denominator.
4. Call `import_external_attempts` with `source: "passmedicine"`, `sourceBank: "ukmla"`, up to 200 questions and 1,000 attempts per request. Split large text extracts below the 2 MiB transport limit. Reuse a UUID when retrying the same payload. A changed payload needs a new UUID. A replay returns its original receipt. A new overlapping request reports existing rows as unchanged.
5. Read `get_ukmla_content_map` for stable IDs. Send `propose_external_mappings` for ambiguous questions. Set one primary topic and domain. Optional secondary mappings use `role: "secondary"`. Inspect the lead-in when choosing a domain. Leave genuine uncertainty for review. Only the owner confirms or rejects proposals in the private Passmedicine screen.
6. Call `save_external_stats_snapshot` with the actual capture date, overall count and percentage, peer average, percentile and available breakdowns. Category entries use `answered`, `total`, `pct` and `peer_delta`. Omit unavailable metrics. Read `get_external_sync_status` again to compare like-for-like first-attempt counts and percentages.

The summary CSV lacks question IDs and attempt order. Use it to reconcile category counts and dates. Import detailed records as they arrive. Dashboard totals, summary rows and individual attempts are independent observations.

For downloaded files, run `python scripts/prepare-passmedicine.py --summary <csv> --detailed <jsonl>` in the Synapse checkout. Either input may be supplied alone. The converter reports CSV counts and writes deterministic MCP payloads under the git-ignored `private/passmedicine` directory. Pass each payload to `import_external_attempts`.

The converter also accepts the Review export with `question_id`, `date_answered` and `score`. Each multipart item remains one question and one scored attempt. Its shared choices, individual stems, selections, answer keys and explanations appear together in private review text. A blank attempt number and first-attempt flag remain unknown even when the file contains only one row for that ID.

When the owner confirms that a specific extract contains first attempts only, add `--first-attempts-only` to the conversion command. It marks those attempts as first and stops if the detailed history contradicts that confirmation. Reimporting enriches the existing rows.

## Interpreting progress

- A confirmed primary mapping scores the attempt. First attempts have weight 1, known repeats default to 0.5. The Study plan lets you set a weight from 0 to 1. Partial results earn their fraction of one question. Weighted accuracy is total weighted credit divided by total weight.
- Fresh retention assessments group known first attempts by topic and calendar day. A repeat cannot supply a fresh retention check. External questions have unknown learning stage.
- Condition coverage counts distinct mapped questions seen, including confirmed secondary associations. “Correct” requires a full-credit scored answer on that primary topic. A seen condition can still have an untested competency rating.
- Snapshot drift uses all known first attempts through the capture day, independent of mapping decisions. Check the imported count alongside the percentage. Missing questions and unknown attempt order can both explain a difference.
- External stems, answer choices and snippets are available in private question review and account backups. MCP study tools return topic and performance metadata. Generate original questions only on a separate request.

The weekly sync needs an assistant with access to the Review extract and the authenticated Synapse MCP. The website scheduler handles spreadsheet updates.
