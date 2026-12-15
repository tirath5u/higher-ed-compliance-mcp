# Connection Contract (v0.4.1)

This is the public contract any client or agent integration (Claude, Codex, Antigravity, Gemini and others) uses to call this server. Integrate with this server. Do not build a second server for the same sources.

## Transport

- **stdio** (local). Command: `node <install dir>/bin/launch.mjs`. No arguments, no environment variables, no API keys.
- The launcher starts `dist/main.js` under the Node permission model (`--permission --allow-fs-read=<install dir>`). The server exits with code 78 if that sandbox is not active.
- The Node permission model has no network scope, so network access is refused by an in-process guard on every Node network entry point. It is best-effort; see [SECURITY.md](../SECURITY.md) for the isolation details and how to get a hard guarantee.
- **Streamable HTTP** (hosted): `POST https://hecm.myproduct.life/mcp`. Stateless (no session ID, no server-initiated stream), JSON responses (`enableJsonResponse`). `GET` and `DELETE` on `/mcp` return 405. `GET /healthz` returns `{ ok, name, version }`. Limits: 64 KB per request body (413), about 60 requests a minute per client address (429 with `retry-after`), `Content-Type: application/json` required (415), malformed JSON returns 400 with JSON-RPC code -32700. Same packet schema and same answers as stdio. The hosted server runs with live lookup on (see the tool list below), so it also lists the four live-lookup tools.
- The hosted server runs as a serverless function (`src/web.ts`), where the Node permission model is not available. The in-process network guard is on before the first request is served.

## Discovery

`initialize` returns server `higher-ed-compliance-mcp`, version `0.4.1`, capability `tools` only (no resources, no prompts), and `instructions` containing the answer contract below.

`tools/list` returns exactly two tools. Each `inputSchema` has `additionalProperties: false`, and every string field is an enum. A server started with `HECM_DISCOVERY=on` also lists the four live-lookup tools described in the README and [SECURITY.md](../SECURITY.md#live-discovery-opt-in); the hosted server runs with it on, so it lists six. The two tools below behave the same either way.

### `fsa_trace`

| Field | Required | Values |
|---|---|---|
| `topic` | yes | `fsa.cod-50e-rollout`, `fsa.loan-limit-exception` |
| `award_year` | no | `fsa.cod-50e-rollout` only: `2027-28`, `2026-27`, `prior` |
| `document_kind` | no | `fsa.cod-50e-rollout` only: `outbound_document`, `solicited_response`, `unsolicited_response`, `web_activity_response`, `school_report` |
| `borrower` | no | `fsa.loan-limit-exception` only: `graduate_or_professional_student`, `parent_plus_for_dependent`, `undergraduate_student` |
| `enrolled_june_30_2026` | no | `fsa.loan-limit-exception` only: boolean, the student was enrolled in the program of study as of June 30, 2026 |
| `loan_disbursed_before_july_1_2026` | no | `fsa.loan-limit-exception` only: boolean, a Direct Loan for that program was disbursed (not canceled) before July 1, 2026 |
| `left_program` | no | `fsa.loan-limit-exception` only: boolean, the student withdrew or otherwise left the program after the exception was established. Not leaving: approved leave of absence with return to the same program within 180 days, same-program teach-out after a school closure, finishing one of two dually enrolled programs while staying in the other when the school reported both CIP codes to NSLDS until one was completed (the case ED addresses in FAQ IE-Q16; without that reporting, do not set `false` on this basis alone), change of major within the same degree or certificate |
| `time_to_credential_remaining` | no | `fsa.loan-limit-exception` only: boolean, time remains on the expected time to credential |
| `health_professions_program` | no | `fsa.loan-limit-exception` only, graduate or professional students: boolean. Set `true` only after confirming the student is enrolled at least half time in a health professions program listed in FSA Handbook Volume 8, Chapter 4, Tables 3A and 3B, accredited by the agency named there, at a school that may award the increased amounts (foreign schools may not). Omit it if any condition is unconfirmed: both sets of limits are then returned as conditional background |
| `calendar` | no | `fsa.loan-limit-exception` only: `credit_hour_terms`, `clock_hour`, `nonterm`. ED's method for measuring the part completed is stated for credit hours and terms; for the other two the answer says these sources do not establish the method, and `basis` is `inferred` because of that source-coverage statement, not because eligibility or a method was inferred. Omitted: the method is conditional background |

Each FSA topic accepts only its own inputs; sending another topic's input is rejected like any unknown field. `fsa.loan-limit-exception` decides as soon as the known facts settle the outcome: a false eligibility condition, a confirmed departure or an exhausted expected time to credential needs no further input, and supplying the missing inputs never changes that outcome. Legacy-benefit findings apply only when the exception is established on the inputs; they are conditional while inputs are missing and are not shown once the exception is denied or ended.

`fsa_trace` outcomes for `fsa.cod-50e-rollout`: `schema_5.0e_required`, `schema_5.0e_or_older`, `response_in_5.0e`, `response_echoes_incoming_version`, `response_in_5.0e_all_years`, `non_xml`. For `fsa.loan-limit-exception`: `new_limits_apply`, `exception_applies`, `exception_ended` (the action and details name every known reason: leaving the program, an exhausted expected time to credential, or both). Either topic can also return `withheld`.

### `irs_trace`

| Field | Required | Values |
|---|---|---|
| `topic` | yes | `irs.iris-a2a-correction-vs-replacement` |
| `ack_status` | no | `Accepted`, `Accepted with Errors`, `Partially Accepted`, `Rejected` |
| `transmission_type` | no | `O`, `R`, `C` |
| `rejection_stage` | no | `pre_receipt`, `xml_schema_validation`, `business_rule` |
| `original_intake` | no | `IRIS`, `FIRE`, `Third Party` |
| `record_issue` | no | `none`, `incorrect_name_or_tin`, `incorrect_amounts`, `incorrect_code_or_indicator`, `should_not_have_been_filed`, `wrong_form_type` |
| `replacement_scope` | no | `whole_transmission`, `submissions` (for an R transmission) |
| `rejected_content` | no | `form_8809_only`, `information_returns_only`, `mixed` |
| `replacement_already_rejected` | no | boolean |
| `prior_correction_accepted` | no | boolean: for a correction, whether IRIS already accepted an earlier correction of this record. Asked for records originally filed through FIRE or a third party. |
| `wrong_form_type` | no | boolean, deprecated alias of `record_issue: wrong_form_type` |
| `form_8809_only` | no | boolean, deprecated alias of `rejected_content: form_8809_only` |

`irs_trace` outcomes: `no_action`, `one_step_correction`, `one_step_correction_zero_amounts`, `two_step_correction`, `resend_as_correction`, `resend_same_type`, `resend_as_original`, `replace_transmission`, `replace_rejected_submissions`, `replace_submission_chain`, `refile_original_8809`, `refile_8809_and_replace_rejected_submissions`, `refile_8809_and_replace_submission_chain`, `needs_irs_clarification` (the server cannot resolve the point from the published source; `details` gives the issue and the open question), and `withheld` (evidence failed verification). Do not present a `needs_irs_clarification` or `withheld` outcome as an answer. `determination.basis` is `verified`, `inferred` (at least one line extends a published rule; today only `resend_as_correction` for a Partially Accepted correction transmission, and FSA importer guidance) or `unresolved`.

Any other field, any value outside the enums, file paths, URLs and free text are rejected with `isError: true`. The error names the failing field and never echoes the submitted value.

## Answer packet (`structuredContent`, also serialized in `content[0].text`)

| Key | Meaning |
|---|---|
| `packet_version` | `"1"` |
| `server` | `{ name, version }` |
| `tool`, `topic`, `profile`, `title`, `as_of`, `scope`, `inputs` | What was answered |
| `determination` | `{ action, outcome, details[], findings[], basis, detail_evidence[] }`, or `null` when an input is missing. `outcome: "withheld"` when supporting evidence failed verification. |
| `determination.detail_evidence[]` | One entry per `details` line: `{ detail, label, spans[] }`. `label` is `Verified`, `Inferred` or `Unresolved`. Each span is `{ finding, source_id, pinpoint, quote, verified }`, the exact source text behind that instruction. |
| `determination.background[]` | Optional. Findings a line cites only as conditional context, for example the 2-step procedure when the record issue is unknown. They are not support for the determination and their `applicability_status` is `conditional`. Citing a finding never makes it applicable: every finding in `determination.findings` applies on the given inputs. |
| `questions_to_ask` | Questions to put to the user before concluding |
| `short_answer` | Gated by the branch. With a determination that answers: its `action`, then only statements on findings it cites or that hold unconditionally. With `needs_irs_clarification` or `withheld`: the `action`, then only unconditional statements, never filing instructions. With no determination yet: applicable and conditional statements, each conditional one written as "If <condition>, ...". A statement on a finding whose evidence failed verification is withheld and noted. |
| `short_answer_parts[]` | `{ text, findings[], status, in_answer }`. `status` is `applies`, `conditional` or `withheld`; `in_answer` says whether the statement is in `short_answer` for this branch. |
| `findings[]` | `{ id, layer, label, status, claim, applicability, effective, evidence[], applicability_status, conditional_on?, withheld_reason? }`. `withheld_reason` is present only when the finding's evidence failed verification; it names what failed, the finding's statements are withheld, and `integrity.problems` lists it. `layer` is `schema_syntax`, `operational_rule` or `legal_authority`. `label` is `Verified`, `Inferred`, `Pending ED`, `Pending IRS` or `Secondary` (general attribution, not direct evidence). `status` is `supported`, `conflicting`, `inapplicable`, `source_unavailable` or `pending_publication`. `applicability_status` is `applies` or `conditional` (an input it depends on is unknown; `conditional_on` names it; `unresolved_determination` means the server could not resolve the case, so only unconditional findings apply). Findings the inputs rule out are not returned. |
| `findings[].evidence[]` | `{ source_id, title, publisher, revision, url, pinpoint, quote, sha256, retrieved, verified, quote_form, locator }`. `quote_form` is `typography_normalized`: quotes are matched after folding typographic quotes, dashes, bullets and whitespace, so they are not character-for-character verbatim. `locator` is `{ occurrence, occurrences, source_text, excerpt, line_start?, line_end?, element_path? }`: the one exact occurrence in the hashed text. For the XSD schema files `excerpt` is the raw lines and `element_path` names the parent elements. eCFR regulation text is served as extracted text, so its spans carry a paragraph-level pinpoint (for example `26 CFR 301.6011-2(c)(4)(i)`) and the exact excerpt, not raw XML line ranges or element paths. |
| `layers` | Finding IDs grouped by layer |
| `authority_chain[]` | `{ level, status, note }` from schema to statute |
| `ripple[]` | `{ from, to, relation, status, finding, applicability_status }`. Edges inherit their finding's evidence status and applicability and carry `in_answer`; ruled-out edges, and edges outside an answered or unresolved branch, are not returned. |
| `conflicts[]`, `unknowns[]` | Recorded disagreements between sources, and gaps |
| `calculations` | `{ results[], note }`. Numbers appear only with a pinned calculator receipt. |
| `readiness` | `{ id, planned, source_verified, tested, released, receipt, tested_commit, tested_version, candidate, release_state, platform_receipts, receipt_verified, receipt_ref, platforms, clients, artifact_binding }` for this tool and topic. `id` is `<tool>:<topic>`. `tested_commit` and `tested_version` are the commit and version the receipt ran on. `candidate` (the release candidate tag) and `release_state` are present while a candidate is under review. `receipt_ref` is `{ path, sha256, receipt_version, version, commit, platform, verified }`. `platforms` and `clients` are `tested` only with a bundled, verified receipt, otherwise `unknown`. The release asset `verify-release.json` binds the tarball SHA-256. |
| `integrity` | `{ all_evidence_verified, problems[] }` |
| `answer_contract[]` | How to write the prose answer |
| `disclaimer` | Public-source decision support statement |

Treat `outcome`, `status`, `layer` and field names as stable within major version 1. New topics and fields may be added.

## Answer contract (render in this order, in prose)

1. Short answer (2-3 sentences).
2. What it is and why it exists, citing `legal_authority` findings only for what they support.
3. How it works operationally, keeping schema syntax and operational rules distinct.
4. Where else it shows up: only the `ripple` edges in the packet.
5. Academic calendar dimension when it affects applicability, timing or calculation. Say so when the packet lists it as unknown.
6. What it means for a school or filer: the next step.
7. Implementation implications supported by public sources.
8. Open questions and not-yet-published items: every `unknown` and `pending_publication` finding.
9. Sources: publisher, title, revision, pinpoint and retrieved date for each cited finding.

Never state a fact that is not in a `supported` finding, and never compute numbers in the model. Present `Inferred` lines and findings as inferences, `conditional` findings only with their condition, and `Secondary` findings as attribution, not evidence. Never use withheld statements.

## Privacy rules for integrators

- Send only the enum inputs above. Never send names, SSNs, TINs, student or school identifiers, file contents, paths or URLs.
- Keep private questions and files in a separate session from the one connected to this server.
- The server writes no logs and keeps no history. Client-side logging is the integrator's responsibility.

## Smoke test

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"irs_trace","arguments":{"topic":"irs.iris-a2a-correction-vs-replacement","ack_status":"Partially Accepted","transmission_type":"O","rejected_content":"information_returns_only"}}}
```

Expected: `determination.outcome` is `replace_rejected_submissions`, and `integrity.all_evidence_verified` is `true`.
