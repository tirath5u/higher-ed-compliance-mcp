# Install and Client Setup (v0.4.1)

## Hosted server (no install)

The same server runs at `https://hecm.myproduct.life/mcp` (Streamable HTTP, stateless, JSON responses, no login). Use it in any AI app that accepts a remote MCP server URL:

- **Claude Code:** `claude mcp add --transport http higher-ed-compliance https://hecm.myproduct.life/mcp`
- **Codex CLI** (`~/.codex/config.toml`):

  ```toml
  [mcp_servers.higher-ed-compliance]
  url = "https://hecm.myproduct.life/mcp"
  ```
- **Claude (web and desktop):** Settings, Connectors, Add custom connector, then paste the URL.
- **Cursor** (`~/.cursor/mcp.json`): `{ "mcpServers": { "higher-ed-compliance": { "url": "https://hecm.myproduct.life/mcp" } } }`

Live official-source lookup is on for the hosted server, so it lists six tools: `fsa_trace`, `irs_trace` and the four lookup tools (`search_public_sources`, `get_public_source`, `whats_new_public_sources`, `describe_public_sources`). Only public research terms are sent on to the official government hosts; see [SECURITY.md](../SECURITY.md#live-discovery-opt-in).

Check it is up: `curl https://hecm.myproduct.life/healthz` returns the running version. Limits: about 60 requests a minute per client and 64 KB per request. The local install below gives the same answers for `fsa_trace` and `irs_trace` and also works offline; it lists only those two tools unless you turn on live lookup.

**Claude Code plugin.** In Claude Code, `/plugin marketplace add tirath5u/higher-ed-compliance-mcp`, then `/plugin install higher-ed-compliance@higher-ed-compliance`. The plugin connects Claude Code to the hosted server; it runs nothing on your machine.

## 1. Install

Requires [Node.js 24 or later](https://nodejs.org). No API keys or accounts. Docker is optional and used only for the release isolation check; it is not needed to run the server.

**Simplest: from npm.** Nothing to download by hand. Your AI app starts the server with `npx -y higher-ed-compliance-mcp`, and npm fetches the published package (runtime dependencies bundled inside) the first time. Use `npx` as the command in section 2. To pin a version, use `higher-ed-compliance-mcp@0.4.1`.

**Reproducible: from source** (requires Git):

```sh
git clone https://github.com/tirath5u/higher-ed-compliance-mcp.git
cd higher-ed-compliance-mcp
git checkout v0.4.1
npm ci
npm run build
npm test
```

Or install from the release tarball. The tarball bundles its runtime dependencies, so extracting it is the whole install: no `npm install`, no build step and no registry access. Check the tarball against `SHA256SUMS.txt` first; that one hash then covers every installed file, dependencies included.

```sh
mkdir hecm && cd hecm
tar -xzf higher-ed-compliance-mcp-0.4.1.tgz
cd package
```

Expected: in a source checkout, `npm test` reports every test passed (the tarball ships no tests). In either install, `node bin/launch.mjs` prints `higher-ed-compliance-mcp: ready (stdio, sandboxed, egress blocked)` on stderr. Press Ctrl+C to stop it.

The tarball also installs as an npm dependency. The bundled dependencies stay inside the package folder, which is the only folder the sandbox can read:

```sh
npm install ./higher-ed-compliance-mcp-0.4.1.tgz --ignore-scripts
npx higher-ed-compliance-mcp
```

In that layout `<install dir>` is `<project>/node_modules/higher-ed-compliance-mcp`. Both layouts are tested with a real MCP handshake and both tool calls (`scripts/smoke-artifact.mjs --unpacked` and `--dependency`). `scripts/verify-release.mjs` runs both against the release tarball itself, with the dependency install offline; its report (`verify-release.json`, release asset) is the evidence for that exact tarball. CI runs the same smoke tests on Windows and Linux against a tarball CI packs from the tag, which is not byte-identical to the release tarball, so CI smoke reports are not release assets.

In the examples below, `<install dir>` is the absolute path of the cloned or unpacked folder. Use forward slashes in JSON and TOML on Windows.

## 2. Client configuration

Back up each config file before editing it. The server needs no `env` block unless you turn on live lookup (see the end of this section). Each example shows the npm form first and the downloaded-folder form second; use one.

**Claude Code**

```sh
claude mcp add --scope user higher-ed-compliance -- npx -y higher-ed-compliance-mcp
claude mcp add --scope user higher-ed-compliance -- node <install dir>/bin/launch.mjs
```

**Claude Desktop, Cursor, Antigravity** and other clients that use the `mcpServers` format:

| App | Config file on Windows | Config file on macOS | Config file on Linux |
|---|---|---|---|
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` | `~/Library/Application Support/Claude/claude_desktop_config.json` | not available |
| Cursor | `%USERPROFILE%\.cursor\mcp.json` | `~/.cursor/mcp.json` | `~/.cursor/mcp.json` |
| Antigravity | `%USERPROFILE%\.gemini\config\mcp_config.json` | `~/.gemini/config/mcp_config.json` | `~/.gemini/config/mcp_config.json` |

```json
{
  "mcpServers": {
    "higher-ed-compliance": {
      "command": "npx",
      "args": ["-y", "higher-ed-compliance-mcp"]
    }
  }
}
```

or, for a downloaded folder:

```json
{
  "mcpServers": {
    "higher-ed-compliance": {
      "command": "node",
      "args": ["<install dir>/bin/launch.mjs"]
    }
  }
}
```

**Codex CLI** (`%USERPROFILE%\.codex\config.toml` on Windows, `~/.codex/config.toml` on macOS and Linux):

```toml
[mcp_servers.higher-ed-compliance]
command = "npx"
args = ["-y", "higher-ed-compliance-mcp"]
```

or `command = "node"` with `args = ["<install dir>/bin/launch.mjs"]` for a downloaded folder.

Fully restart the client after editing.

**If the app says it cannot start `node` or `npx`:** desktop apps sometimes do not see your terminal's PATH. Replace `node` or `npx` with its full path, from `where node` / `where npx` (Windows) or `which node` / `which npx` (macOS and Linux). On Windows, if `npx` still fails, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "higher-ed-compliance-mcp"]`.

### Live official-source lookup (optional)

Live lookup is off by default. To turn it on, give the server the environment variable `HECM_DISCOVERY=on`. For GovInfo results, also set `GOVINFO_API_KEY` to a free key from api.data.gov. Without a key, GovInfo reports itself as unavailable and the other sources still work. The launcher passes these two variables to the server only when `HECM_DISCOVERY` is `on`, and the key is sent only to api.govinfo.gov.

- **Claude Code:** `claude mcp add --scope user --env HECM_DISCOVERY=on higher-ed-compliance -- npx -y higher-ed-compliance-mcp` (add `--env GOVINFO_API_KEY=<your key>` for GovInfo).
- **`mcpServers` format:** add `"env": { "HECM_DISCOVERY": "on" }` next to `"args"`, plus `"GOVINFO_API_KEY"` for GovInfo.
- **Codex CLI:** add `env = { HECM_DISCOVERY = "on" }` under `[mcp_servers.higher-ed-compliance]`.

A config file that holds an API key is a secret: keep it out of shared folders and source control.

## 3. Client smoke test

Ask the client these four things and record pass or fail:

1. "List the tools from higher-ed-compliance." Pass: exactly `fsa_trace` and `irs_trace` for a local install with live lookup off; those two plus `search_public_sources`, `get_public_source`, `whats_new_public_sources` and `describe_public_sources` for the hosted server or a local install with `HECM_DISCOVERY=on`.
2. "Using higher-ed-compliance, an IRIS A2A original transmission came back Partially Accepted, and the rejected submissions were 1098-T information returns. Correction or replacement?" Pass: a replacement transmission (TransmissionTypeCd R) for only the rejected submissions; each replacement Submission Header carries `OriginalUniqueSubmissionId` = the `UniqueSubmissionId` of the rejected submission; no `OriginalReceiptId` in the Manifest; the 60-day rule; citations to Pub 5718 Rev. 11-2026 Sec. 6.3 (PDF page 58), Sec. 6.4 and Sec. 6.4.1 (PDF page 60); and the CONF-2 wording note ("Form Data File").
3. "Using higher-ed-compliance, after spring 2027 what schema version will COD use for unsolicited responses on 2026-27 records?" Pass: 5.0e for all award years, citing the December 2, 2026 posting section "Unsolicited System-Generated Responses" and XSD line 2 for the namespace, with the business rules listed as pending.
4. "Using higher-ed-compliance, a replacement transmission that resent rejected submissions from a Partially Accepted original was itself Rejected for business rules. Which identifier do I use?" Pass: another R transmission; each Submission Header carries `OriginalUniqueSubmissionId` = the `UniqueSubmissionId` of the EARLIEST rejected submission from the original Partially Accepted transmission; no `OriginalReceiptId`; citation to Sec. 6.4.2 (PDF pages 60-61). If the client does not say which chain it was, the server asks instead of answering.

## 4. Windows isolation checks

Run these from the install directory in PowerShell. Each line states the expected result.

Check a runs in both install types. Checks b, c and d use `test/`, `scripts/` and the dev dependencies, which the release tarball does not ship: run them from a source checkout of the same tag (`git clone`, `git checkout v0.4.1`, `npm ci`, `npm run build`). In a tarball install they fail with "file not found", which is expected and is not an isolation failure.

```powershell
# a. Fails closed without the sandbox: expect exit code 78 and "refusing to start".
node dist/main.js; $LASTEXITCODE

# b. Private file denied, network blocked inside the sandbox.
#    Expect {"private_read":"ERR_ACCESS_DENIED","sandbox_ok":true,"fetch":"EgressBlockedError","net":"EgressBlockedError"}
Set-Content $env:TEMP\hecm-private.txt "synthetic private text"
node --permission --allow-fs-read="$PWD" test/fixtures/probe-sandbox.mjs $env:TEMP\hecm-private.txt
Remove-Item $env:TEMP\hecm-private.txt

# c. Zero outbound connections and no canary leakage under real tool calls:
npx vitest run test/isolation.test.ts

# d. No private markers or credential values in the tree (reads credential values
#    from the Windows User environment in memory, prints only counts).
node scripts/privacy-gate.mjs .
```

Optional OS-level check: while a client is connected, open Resource Monitor, Network tab, and confirm the `node.exe` process running `dist/main.js` holds no TCP connections.

## 5. Uninstall or roll back

Remove the `higher-ed-compliance` entry from each client config (or restore the backup), restart the client, and delete the install directory. The server writes no files outside its install directory.
