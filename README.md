# higher-ed-compliance-mcp

**An AI helper that answers specific higher-ed compliance questions (federal student aid, Direct Loan limits, COD and IRS 1098-T electronic filing) straight from the official government documents, and shows you exactly where each answer came from.**

**Jump to:** [What it answers](#what-it-answers-today) · [Questions to try](#how-to-use-it) · [Install](docs/INSTALL.md) · [Privacy](#privacy-and-safety) · [Roadmap](#roadmap)

> Public-source decision support. Not legal or tax advice, and not an official U.S. Department of Education or IRS tool.

**Quickest: use the hosted server.** Add `https://hecm.myproduct.life/mcp` as a remote MCP server (Streamable HTTP) in any AI app that accepts one. No install, no account, no API key. Live official-source lookup is on there. In Claude Code you can also install it as a plugin: `/plugin marketplace add tirath5u/higher-ed-compliance-mcp`, then `/plugin install higher-ed-compliance@higher-ed-compliance`. Setup steps are in [docs/INSTALL.md](docs/INSTALL.md#hosted-server-no-install).

**Or run it on your own computer** (about five minutes, no account or API key, needs [Node.js 24+](https://nodejs.org)):

1. Add it to your AI app as an MCP server with the command `npx -y higher-ed-compliance-mcp`. Exact steps for Claude Desktop, Claude Code, Codex CLI, Cursor and other MCP apps, on Windows, macOS and Linux, are in [docs/INSTALL.md](docs/INSTALL.md). To install without npm, download the tarball from the [latest release](https://github.com/tirath5u/higher-ed-compliance-mcp/releases/latest) instead.
2. Restart the app and ask: *"Using higher-ed-compliance, our original IRIS 1098-T transmission came back Partially Accepted, and the rejected submissions were 1098-T returns. Correction or replacement?"*
3. Expect a follow-up question when a fact is missing (for example, whether the transmission was an original, a replacement or a correction). That is the tool working as designed: it asks rather than guesses.

The local version works with AI apps that can run a local MCP server, for example Claude Desktop, Claude Code, Codex CLI, Cursor and Antigravity. The hosted server works with apps that accept a remote MCP server URL. Both give the same answers from the same bundled documents.

---

## In plain words

Financial aid and student accounts teams spend hours digging through long federal documents to answer questions like:

- "The IRS rejected part of our 1098-T filing. Do we send a correction or a replacement, and which ID goes where?"
- "COD is moving to a new schema version. What changes for our 2026-27 records?"
- "This graduate student had a loan before July 1, 2026. Do they keep Grad PLUS under the new loan limits?"

The answers are in there, but they are spread across hundreds of pages, and the wording is easy to misread. A general AI chatbot will happily answer from memory, and it is sometimes confidently wrong.

This project gives AI assistants that support the [Model Context Protocol](https://modelcontextprotocol.io) a **reference desk they must use instead of guessing**. When you ask a supported question, the assistant looks up the answer in a bundled copy of the official documents and gets back:

- **What to do**, in plain steps.
- **Why**, with the exact sentence quoted from the official source.
- **Where it says so**: document name, revision, section and page number, so you can check it yourself in seconds.
- **What is still unknown**: if the government has not published something yet, or its own documents disagree, the answer says so instead of making something up.

Think of it as a reference desk with a short shelf. Today it holds IRS Pub 5718 (IRIS A2A), 26 CFR 301.6011-2 and the IRS FIRE page; the COD 5.0e posting and schema files; and, for the new Direct Loan limits, 34 CFR 685, the May 2026 final rule, ED's Loan Limits FAQ and the related COD and NSLDS announcements. It cites the page for every statement and says "the source does not say" when that is the truth.

## Who it is for

| You are... | It helps you... |
|---|---|
| A financial aid director, loan processor or COD processor | Check whether a student or parent keeps the pre-July 1, 2026 loan limits, and how a new COD schema version affects your records. |
| A bursar or student accounts lead working with the software vendor or IT team that builds the 1098-T A2A (XML) file | Decide between a correction and a replacement after an IRIS acknowledgement, and know which identifier to use. |
| A compliance or audit reviewer | See the exact source, page and quote behind every statement, and the known gaps. |
| A software team that builds aid or tax reporting | Get a precise, cited reading of the rule to build against, with conflicts in the source called out. |

## What it answers today

Three topics are covered in depth, plus an opt-in live lookup of official sources. The Loan Limit Exception topic is new in v0.5.0; the hosted server and npm package pick it up when v0.5.0 is released. More topics are planned (see [Roadmap](#roadmap)).

| Topic | Ask it about | Section |
|---|---|---|
| IRS 1098-T correction or replacement | What to send after an IRIS A2A acknowledgement | [1](#1-irs-form-1098-t-correction-or-replacement-iris-a2a) |
| COD schema 5.0e rollout | Which schema version each COD document or response uses | [2](#2-cod-common-record-schema-50e-rollout-federal-student-aid) |
| Direct Loan limit exception (new) | Whether a borrower keeps the pre-July 1, 2026 loan limits | [3](#3-direct-loan-limit-exception-new-in-v050) |
| Live official-source lookup | Searching current Federal Register, eCFR, FSA and IRS documents | [4](#4-live-official-source-lookup-opt-in) |

### 1. IRS Form 1098-T: correction or replacement? (IRIS A2A)

Based on IRS Publication 5718 (Rev. 11-2026), the IRS specifications for filing information returns through IRIS Application to Application (A2A), for Tax Year 2026 returns filed in Processing Year 2027.

**Scope:** IRIS A2A (XML) only. If you file through the IRIS Taxpayer Portal (Pub 5717) or a vendor product, this tool will not tell you which button to press. It is most useful to the software team or vendor contact who builds or supports the A2A file.

You tell the assistant what the IRS acknowledgement said (for example "Partially Accepted"), plus any facts it asks for. It tells you:

- whether to send a **correction** (fixing records the IRS already accepted) or a **replacement** (resending data the IRS rejected);
- which **identifier** goes in which part of the file;
- the **60-day rule** for keeping your original filing date;
- special cases, such as an extension request (Form 8809) rejected in the same filing.

**Example.** *"Our original 1098-T transmission came back Partially Accepted. The rejected parts were 1098-T returns. Correction or replacement?"*

> *(The assistant first asks whether the Partially Accepted transmission was an original, a replacement or a correction. Here it was an original.)*
>
> **Short answer:** Send a replacement for only the rejected submissions. The accepted ones stay filed.
>
> **How:** Mark the transmission as a replacement (type R). In each replacement submission, set `OriginalUniqueSubmissionId` to the ID of the rejected submission. Do not include `OriginalReceiptId`. To keep your original received date, the IRS must receive an acceptable replacement within 60 days after the rejected status of the original transmission became available.
>
> **Source:** IRS Pub 5718 Rev. 11-2026, Sec. 6.3 (PDF page 58), Sec. 6.4 and Sec. 6.4.1 (PDF page 60), each with the quoted sentence.
>
> **Note:** One bullet in Sec. 6.4.1 says "Form Data File" where the rest of the section says Submission Header. The answer follows the Submission Header and flags the wording difference.

### 2. COD Common Record schema 5.0e rollout (federal student aid)

Based on the Federal Student Aid Knowledge Center posting of December 2, 2026, and the 5.0e and 5.0d schema files.

**Example.** *"After spring 2027, what schema version will COD use for unsolicited responses on 2026-27 records?"*

> **Short answer:** 5.0e for unsolicited responses on every award year; your own 2026-27 documents may stay in an older version. FSA plans to start 2027-28 COD processing with schema 5.0e in spring 2027. From then on, unsolicited system-generated responses and COD Web Activity responses use 5.0e regardless of award year. Schools may keep sending 2026-27 and prior-year documents in an older version, and COD answers those in the version they arrived in.
>
> **Still pending:** The eight new optional Direct Loan tags in 5.0e have no published valid values or business rules yet. The answer lists them as pending, not as facts.

### 3. Direct Loan limit exception (new in v0.5.0)

From July 1, 2026, new Direct Loan limits apply: no new Grad PLUS, new caps on Parent PLUS, and a $257,500 lifetime maximum. A borrower whose student was already in a program on June 30, 2026, with a Direct Loan for it, can keep the old limits for a while. ED calls this the interim exception, and COD reports it as the Loan Limit Exception.

Based on the statute (20 U.S.C. 1087e(a)(8)), 34 CFR 685.102, 685.200 and 685.203 (eCFR), the May 1, 2026 final rule, ED's Loan Limits FAQ (May 20, 2026), the 2026-27 FSA Handbook (Volume 8, Chapters 1 and 4), the June 2026 COD System changes, and Electronic Announcements COD-26-05 (updated July 31, 2026) and LOANS-26-05.

You tell the assistant who is borrowing (a graduate or professional student, a parent borrowing PLUS, or an undergraduate) and answer up to four yes-or-no questions. You can also say whether a graduate program is a qualifying health professions program and how the program measures progress (credit hours with terms, clock hours, or nonterm); if you don't, the answer shows what depends on them. It tells you:

- whether the exception **applies, has ended, or never applied**;
- which limits the borrower **keeps**: the standard amounts ED publishes, and the higher ones for certain health professions programs;
- **how long** it lasts (the expected time to credential: the lesser of three academic years or the time left in the program) and what ends it;
- what **COD** does with it, and that schools ask COD, not the data exchange, to correct a wrong status.

**Example.** *"A graduate student was enrolled in their program on June 30, 2026, and had a Direct Unsubsidized Loan for it last spring. Can they still get Grad PLUS?"*

> *(The assistant first asks whether the student has left the program since then, and whether time remains on their expected time to credential. Here: still enrolled, time remains. The program type was not given, so the dollar amounts come back as depending on it.)*
>
> **Short answer:** Yes. The interim exception applies, so the student keeps the pre-July 1, 2026 graduate limits, including Grad PLUS.
>
> **Details:** Any Direct Loan for the program counts; a prior Grad PLUS Loan is not required. The amounts depend on the program: the standard legacy limits are $20,500 a year in Unsubsidized Loans and a $138,500 Subsidized and Unsubsidized aggregate, while a qualifying health professions program keeps higher Unsubsidized limits with a $224,000 combined aggregate (a foreign school may not award those). The exception does not by itself set the amount the student may borrow, and the $257,500 lifetime maximum does not apply during it. The student cannot opt out, but can always borrow less.
>
> **Source:** 34 CFR 685.200(b)(2)(ii); FSA Loan Limits FAQ, IE-Q1, IE-Q10 and GPSLL-Q6; FSA Handbook Volume 8, Chapters 1 and 4. Each comes with the quoted sentence.

**What it flags instead of guessing:**

- The regulatory text of the annual Parent PLUS exception, 34 CFR 685.203(f)(2)(ii)(B), leaves out "prior to July 1, 2026" in both the final rule and eCFR. The answer keeps the cutoff, because the statute itself requires the loan as of June 30, 2026, and lists only a possible correction of the text as pending ED.
- ED's description of COD's June 2026 logic names both the earliest disbursement date and the award begin date for Grad PLUS, but not what happens when they fall on different sides of July 1, 2026. The answer says so.
- Without an Enrollment Status Effective Date on a 2026-27 origination, COD treats the student as not eligible. The date is also required on disbursements; ED announced a temporary hold on rejecting disbursements without it until later in fall 2026, and the answer does not assume that hold is still in place.
- ED measures time completed in credit hours converted to academic years and rounds a fraction of a term up to a whole term, for standard and borrower-based academic years alike. No source covers clock-hour or nonterm programs, so for those the answer says the method is open and marks itself as inferred.
- A student enrolled in two programs keeps the exception after finishing one only if the school reported both CIP codes to NSLDS until that one was completed. The answer states that condition instead of assuming it.
- FSA Training Conference slides are included as **conference material**, never as regulation. Where they describe logic COD has since replaced (the April 2026 rules), the answer marks them as superseded.

### 4. Live official-source lookup (opt-in)

Off unless the server starts with `HECM_DISCOVERY=on`. When it is on, the assistant can search and quote current official documents directly from the source: the Federal Register, eCFR (current or as of a past date), GovInfo, FSA Partner Connect (the FSA Handbook and electronic announcements), and the IRS 1098-T pages. The 2026-27 COD Technical Reference and FAFSA Specifications Guide volumes are quoted from a page index built from the official PDFs.

Only public research terms and citation or document-number shapes are sent, only to six official government hosts. Each passage comes with its publisher, revision, pinpoint and retrieval date. A response that cannot be shown to belong to the document requested is withheld rather than quoted. GovInfo needs a free key from api.data.gov in `GOVINFO_API_KEY` on the server; without it, GovInfo reports itself as unavailable and the other sources still work. Setup is in [docs/INSTALL.md](docs/INSTALL.md#live-official-source-lookup-optional), and the checks and their limits are in [SECURITY.md](SECURITY.md#live-discovery-opt-in).

## When it will not answer

It is built to stop rather than guess. Instead of an answer, you will see one of these:

- **A follow-up question**, when one more fact would change the answer (for example "Did this replacement replace a whole rejected transmission, or rejected submissions from a Partially Accepted original?").
- **"Cannot resolve from the published source"**, when the official document is silent or contradicts itself. The answer names the issue and the exact open question. Four such IRS cases are tracked in [issue #1](https://github.com/tirath5u/higher-ed-compliance-mcp/issues/1).
- **"Withheld"**, if the built-in integrity check finds that a quoted source no longer matches. This should never happen in a released version. It is the safety net if it does.

## How it works

```mermaid
flowchart LR
    U["You ask your AI assistant<br/>a 1098-T or student aid question"] --> A["The assistant calls this server<br/>with a few menu choices<br/>(no names, no files, no student data)"]
    A --> S["The server looks up the rule in<br/>bundled official documents"]
    S --> C{"Do the quoted<br/>sentences still match<br/>the documents?"}
    C -- yes --> P["Answer packet:<br/>what to do, quotes,<br/>page numbers, gaps"]
    C -- no --> W["Answer withheld"]
    P --> R["The assistant writes the answer<br/>and must cite the sources"]
```

1. **Official sources only.** Every document is a copy of a public U.S. government file (IRS, Federal Student Aid, eCFR), stored with a fingerprint (SHA-256 hash) so any change is detected.
2. **Every claim is tied to a quote.** Each rule carries the exact sentence from the source. At start-up the server re-checks every quote against the stored document and works out the section and page itself.
3. **Fixed logic decides, not AI.** The answer comes from written, tested rules, so the same question always gets the same answer. The AI assistant only turns the result into readable prose.
4. **Gaps and conflicts are part of the answer.** Where official documents disagree with each other, or are silent, the answer says so.
5. **Not all sources carry the same weight.** Regulations and ED guidance support answers. Conference slides are labeled as conference material and only add context, and slides that a later ED document replaced are marked as superseded.

## Privacy and safety

- **No student or school data goes in.** The assistant can only send choices from fixed menus, such as "Partially Accepted" or "2026-27". Names, SSNs, TINs, file contents, paths, web addresses and free text are all refused.
- **No internet use by default.** Unless live lookup is turned on, the server never contacts the network. With it on, requests go only to six official government hosts and carry only public research terms (see [SECURITY.md](SECURITY.md#live-discovery-opt-in)). The Node.js permission sandbox blocks file writes, reads outside the install folder, child processes and workers, and the server refuses to start without it. Network calls are blocked separately, in code, because the Node permission model has no network control: every Node network entry point (HTTP, HTTPS, HTTP/2, fetch, TCP, TLS, UDP and DNS) is refused, and a test checks each one. That guard is best-effort; for a hard guarantee, run it in a container or behind an OS firewall with no network (`scripts/docker-check.mjs` shows a container run with no network, a read-only file system and no privileges).
- **No logs, no history.** It keeps nothing between questions and writes no files.
- **Checked, not certified.** Each release ships automated tests, a hash check on every source, test receipts for Windows and Linux, and a release verification report (see `receipts/` and the release assets). No outside audit has been done. You can repeat the citation review yourself with [docs/REVIEW-GUIDE.md](docs/REVIEW-GUIDE.md).

## How to use it

**If you are not technical:** ask whoever manages your AI tools to add this server using [docs/INSTALL.md](docs/INSTALL.md). It takes a few minutes, needs no account or API key, and runs on your own computer. Then start your question with "Using higher-ed-compliance, ...".

**Good questions to try** (expect one or two follow-up questions first):

- "Using higher-ed-compliance, our IRIS 1098-T transmission was Rejected for business rules. What do we send now?"
- "Using higher-ed-compliance, we found a wrong TIN on a 1098-T that IRIS accepted last month. How do we correct it?"
- "Using higher-ed-compliance, which COD schema version will 2027-28 Direct Loan records use?"
- "Using higher-ed-compliance, does a parent who took Parent PLUS last year keep the old limits for this year's PLUS loan?"
- "Using higher-ed-compliance, a student with the Loan Limit Exception withdrew in October. What limits apply when they come back?"

## Directory listing

[![higher-ed-compliance-mcp MCP server](https://glama.ai/mcp/servers/tirath5u/higher-ed-compliance-mcp/badges/score.svg)](https://glama.ai/mcp/servers/tirath5u/higher-ed-compliance-mcp)

The server is listed on [Glama](https://glama.ai/mcp/servers/tirath5u/higher-ed-compliance-mcp), where you can browse its tools, check its quality score and try it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing anything.

## Roadmap

| Status | Item |
|---|---|
| Released | IRIS A2A correction vs. replacement (1098-T and other IRIS returns) |
| Released | COD schema 5.0e rollout and response behavior |
| Released (v0.2.1) | Hash-pinned dependency tree bundled in the tarball |
| Released (v0.2.4) | Published on npm: `npx -y higher-ed-compliance-mcp` |
| Released (v0.3.0) | Hosted server at `https://hecm.myproduct.life/mcp` (free, stateless, no login) |
| Released (v0.4.0) | Opt-in live lookup of official sources (Federal Register, eCFR, GovInfo, FSA Partner Connect, IRS 1098-T pages) |
| v0.5.0 (on main, release pending) | Direct Loan limit exception topic (`fsa.loan-limit-exception`) |
| Next | Track rulemaking as it happens: proposed rules, dockets and comment deadlines from Regulations.gov, the Unified Agenda and ED negotiated rulemaking, plus FERPA, Title IX and VA rules in eCFR ([#7](https://github.com/tirath5u/higher-ed-compliance-mcp/issues/7)) |
| Next | A weekly "what changed" check that drafts updates for review ([#8](https://github.com/tirath5u/higher-ed-compliance-mcp/issues/8)) |
| Planned | Topics for the questions schools ask most: R2T4, SAP, Workforce Pell, enrollment intensity, enrollment status effective date, 90/10, gainful employment ([#9](https://github.com/tirath5u/higher-ed-compliance-mcp/issues/9)) |
| Planned | The four IRIS cases in [issue #1](https://github.com/tirath5u/higher-ed-compliance-mcp/issues/1) once the IRS publishes guidance; deterministic calculators with published receipts |

---

## For technical readers

### Install (keyless)

Requires Node.js 24 or later. No API keys.

```sh
git clone https://github.com/tirath5u/higher-ed-compliance-mcp.git
cd higher-ed-compliance-mcp
git checkout v0.4.1
npm ci
npm run build
npm test            # traces, evidence integrity, isolation, launcher, readiness, packaging, docs, privacy gate
```

Or install the release tarball from [Releases](https://github.com/tirath5u/higher-ed-compliance-mcp/releases) and check it against `SHA256SUMS.txt` (macOS/Linux: `sha256sum --ignore-missing -c SHA256SUMS.txt`; Windows PowerShell: `Get-FileHash .\higher-ed-compliance-mcp-0.4.1.tgz -Algorithm SHA256`, then compare with the line in `SHA256SUMS.txt`), then extract it. The runtime dependencies are bundled inside, so there is no `npm install` step. It also installs as an npm dependency (`npm install ./<tarball>`); see [docs/INSTALL.md](docs/INSTALL.md).

Start command for any MCP client (stdio):

```sh
node <absolute path>/bin/launch.mjs
```

`bin/launch.mjs` re-runs Node with `--permission --allow-fs-read=<package dir>`: no writes, no child processes, no workers, and a minimal environment. Per-client setup (Claude Code, Claude Desktop, Codex CLI, Antigravity) and Windows isolation checks are in [docs/INSTALL.md](docs/INSTALL.md).

Hosted endpoint (Streamable HTTP, stateless, JSON responses): `POST https://hecm.myproduct.life/mcp`. It runs the same release tarball as a serverless function (`src/web.ts`, deployed from `deploy/vercel/`). `GET /healthz` reports the running version. It runs with live lookup on (`HECM_DISCOVERY=on`, with its own GovInfo key), so it lists six tools. See [SECURITY.md](SECURITY.md) for how the hosted isolation differs from the local one.

### Tools

Both tools take enum-only inputs (each FSA topic accepts only its own inputs) with `additionalProperties: false`. Anything else is rejected with `isError: true`, and the error never echoes the submitted value.

| Tool | Topic ID | Typed inputs |
|---|---|---|
| `fsa_trace` | `fsa.cod-50e-rollout` | `award_year` (`2027-28`, `2026-27`, `prior`), `document_kind` (`outbound_document`, `solicited_response`, `unsolicited_response`, `web_activity_response`, `school_report`) |
| `fsa_trace` | `fsa.loan-limit-exception` | `borrower` (`graduate_or_professional_student`, `parent_plus_for_dependent`, `undergraduate_student`), `enrolled_june_30_2026`, `loan_disbursed_before_july_1_2026`, `left_program`, `time_to_credential_remaining`, `health_professions_program`, `calendar` (`credit_hour_terms`, `clock_hour`, `nonterm`) |
| `irs_trace` | `irs.iris-a2a-correction-vs-replacement` | `ack_status`, `transmission_type` (`O`, `R`, `C`), `rejection_stage`, `original_intake` (`IRIS`, `FIRE`, `Third Party`), `record_issue`, `replacement_scope`, `rejected_content`, `replacement_already_rejected`, `prior_correction_accepted` |

Each call returns an answer packet (`structuredContent`, also serialized in `content[0].text`):

- `determination`: action, outcome and supporting finding IDs.
- `questions_to_ask`: what to ask the user when an input is missing.
- `findings`: split into `schema_syntax`, `operational_rule` and `legal_authority` layers, each with evidence (source, revision, pinpoint, quote, SHA-256, retrieved date).
- `authority_chain`, `ripple`, `conflicts`, `unknowns`, `calculations`.
- `readiness`: tested commit and receipt, verified at runtime.
- `integrity`: whether all evidence verified.
- `answer_contract`: how the client must write the prose answer.

The full contract, including every outcome value, is in [docs/CONNECTION-CONTRACT.md](docs/CONNECTION-CONTRACT.md).

Four more tools are listed only when the server starts with `HECM_DISCOVERY=on`: `search_public_sources`, `get_public_source`, `whats_new_public_sources` and `describe_public_sources`. Their inputs are checked at the request boundary against public research vocabulary, structured filters and citation or document-number shapes; anything else is refused without being echoed. Retrieved passages carry `evidence_status` and `check_status`, and a response that cannot be tied to the requested document is returned as `source_unavailable` with no text.

### How evidence is checked

1. `sources/registry.json` lists every allowlisted public source. `scripts/extract.mjs` hashes each snapshot and writes normalized text to `sources/text/`.
2. Each claim in `crosswalk/<profile>/<topic>.yaml` carries verbatim quotes. At load time the resolver checks both hashes, finds every quote in the hashed text, and computes the pinpoint (section anchor and PDF page, or XSD line) from the source itself.
3. If a hash or quote check fails, the finding becomes `source_unavailable` and any determination that depends on it is `withheld`.

### Readiness and release evidence

`status/capabilities.json` records `planned`, `source_verified`, `tested` and `released` separately. "Tested" is set only from a passing receipt in `receipts/`, written from a clean tree, whose commit must match `tested_commit`. The tag commit adds only the status file and the receipt. Each release attaches the tarball, local and CI receipts (Windows and Linux), a `verify-release` report (both install layouts run from the release tarball itself), a Docker isolation check (no network, read-only root, no capabilities, non-root, no ports, no volumes) and `SHA256SUMS.txt`. Pending ED or IRS rules are never part of a readiness claim.

### Bundled sources

| ID | Source | Revision |
|---|---|---|
| `fsa.cod-50e-posting` | FSA Knowledge Center, COD Common Record XML Schema Version 5.0e | Posted 2026-12-02 |
| `fsa.cod-xsd-50e` / `fsa.cod-xsd-50d` | CommonRecord5.0e.xsd / CommonRecord5.0d.xsd | 5.0e / 5.0d |
| `irs.p5718` | IRS Publication 5718, IRIS A2A Specifications | Rev. 11-2026, Processing Year 2027 |
| `irs.fire-transition` | IRS FIRE retirement page | Reviewed 2026-11-20 |
| `ecfr.26cfr301.6011-2` | 26 CFR 301.6011-2 (eCFR point-in-time) | 2026-12-03 |
| `ecfr.34cfr685.102` / `.200` / `.203` | 34 CFR 685.102, 685.200 and 685.203 (eCFR point-in-time) | 2026-12-11 |
| `fr.2026-08556` | Federal Student Loan Program final regulations, FR Doc. 2026-08556 | May 1, 2026 |
| `fsa.loan-limits-faq` | FSA Frequently Asked Questions, Loan Limits | May 20, 2026 |
| `fsa.cod-changes-2627-june` | COD System Changes for 2026-27 Award Year | June 2026 |
| `fsa.loans-26-05` | Electronic Announcement LOANS-26-05, NSLDS eligibility processing | Updated May 7, 2026 |
| `usc.20-1087e` | 20 U.S.C. 1087e (HEA section 455), US Code | Release point 119-120 |
| `fsa.hb2627-v8c1` / `fsa.hb2627-v8c4` | 2026-27 FSA Handbook, Volume 8, Chapters 1 and 4 | 2026-27 |
| `fsa.cod-26-05` | Electronic Announcement COD-26-05, Additional COD System Implementation | Updated July 31, 2026 |
| `fsa.fsatc-2026-lle-part2` | 2026 FSA Training Conference, Loan Limits and Exceptions Part 2 (conference material) | March 2026 |

**Freshness:** the sources were last retrieved on the dates in `sources/manifest.json` (2026-12-06 for the IRS and COD 5.0e sources, 2026-12-16 for the loan limit sources). The IRS and FSA may revise these documents. Check the source link before you rely on an answer, and watch [Releases](https://github.com/tirath5u/higher-ed-compliance-mcp/releases) for updates. Expected next: the 2027-28 COD Technical Reference (early 2027) and any Pub 5718 revision.

### Contributing and review

Findings from any reviewer are fixed in this one codebase, with a regression test for each. See [docs/REVIEW-GUIDE.md](docs/REVIEW-GUIDE.md) for the citation, calculation and release review procedure. Integrations (Claude, Codex, Antigravity, Gemini and others) use this server through the connection contract. Do not build a second server for the same sources.

## License

Apache-2.0. Government source snapshots are public works; see [NOTICE](NOTICE).
