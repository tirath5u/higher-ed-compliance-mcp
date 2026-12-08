# Review Guide: Citation, Calculation and Release Review

Use this for independent review of a tagged build. Review the tag, not a working copy. Report findings as GitHub issues (or one list) with the finding ID, the file and line, the source pinpoint, and the expected text. Fixes land in this one codebase.

## Inputs

- Release tag and its assets: the package tarball and `test-receipt-v<version>-<platform>.json`.
- `sources/manifest.json`: every source with URL, revision, retrieved date and SHA-256.
- `crosswalk/fsa/*.yaml` and `crosswalk/irs/*.yaml`: every claim and its verbatim quotes.

## 1. Citation review

For each finding in each crosswalk file:

1. Open the official URL from the manifest. Confirm the revision still matches, or record that the live document changed (the snapshot remains the cited evidence).
2. Confirm the quote is in the source at the pinpoint the packet reports (run `irs_trace` or `fsa_trace` with no optional inputs to see every finding's pinpoint). Quotes are typography-normalized, not verbatim: typographic quotes, dashes, bullets and whitespace are folded before matching. `locator.excerpt` is the exact occurrence in the hashed text, and a quote that occurs more than once must name its `occurrence`.
3. Confirm the `claim` says no more than the quotes support. Anything beyond them must carry the `Inferred` label.
4. Confirm the `layer`. Schema syntax, operational rules and legal authority must not stand in for each other.
5. Confirm `applies_when`, `applicability` and `effective` match the source's own scope and dates.
6. Check `conflicts` and `unknowns` for anything missing, especially pending ED or IRS items that the claim could be mistaken for.

To re-verify hashes independently:

```sh
curl -sL --compressed -o check.pdf https://www.irs.gov/pub/irs-pdf/p5718.pdf
sha256sum check.pdf    # compare with sources/manifest.json; a difference means IRS revised the file
```

## 2. Decision logic review

`src/decide.ts` maps typed inputs to a determination. Every determination lists the finding IDs it relies on, and `detail_evidence` attaches the exact quote behind each detail line, labeled `Verified` or `Inferred`. For each branch, confirm each span supports its line and that inferences are labeled. `test/irs-trace.test.ts` and `test/fsa-trace.test.ts` enumerate the branches. Propose missing branches as failing tests.

## 3. Calculation review

This release has no calculators. Both topics return `calculations.results: []`. Any future numeric result must include the pinned calculator name and version, normalized inputs, intermediate stages, rounding and outputs. Reject any packet that shows a number without that receipt.

## 4. Release review

Check out the tag, download the release assets into a folder, and run:

```sh
npm ci && npm run build
node scripts/verify-release.mjs --assets <assets folder>
```

It must print `"verified": true` and the `tarball.sha256` it checked. It proves:

1. The tag matches the package version and points at a commit whose only parent is the tested commit, and that adds only `status/capabilities.json` and the receipt.
2. The receipt passed with no failures or skips, on a clean working tree, at that tested commit, for this version.
3. The source manifest and both crosswalk files at the tag have the hashes recorded in the receipt.
4. Every capability's `tested`, `tested_commit` and `receipt` agree, and the receipt file's SHA-256 matches.
5. Each asset matches `SHA256SUMS.txt`, and the tarball ships the same status file and receipt.
6. Every file in the uploaded tarball equals the same file built from the tag (`npm ci` and `npm run build` first), the runtime dependencies are bundled inside it, and a real MCP handshake plus both tool calls pass when run from it, both unpacked and installed offline as an npm dependency (`artifact_smoke` and `artifact_smoke_dependency`).
7. Every platform receipt listed in the status file (Windows locally, Linux from CI) passed at the tested commit.

At runtime, every packet's `readiness.receipt_verified` repeats check 4 against the installed package. Also confirm that CI passed for the tag on Windows and Linux (the tag job runs the same smoke tests against a tarball CI packs itself; that tarball and its receipts are not the release artifacts, so CI smoke reports are not attached to the release), and that `node scripts/privacy-gate.mjs . --git` passes.

## Severity

- **Release-blocking:** fabricated or misattributed citation, wrong filing or eligibility instruction, unsupported number, any private data or credential in the tree, artifacts or outputs.
- **Fix before next release:** imprecise pinpoint, missing unknown or conflict, overbroad claim wording.
- **Note:** style or narrative quality.
