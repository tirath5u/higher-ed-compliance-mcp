# higher-ed-compliance plugin for Claude Code

Connects Claude Code to the hosted higher-ed-compliance MCP server at `https://hecm.myproduct.life/mcp`. It installs no code and runs nothing on your machine.

## Install

```
/plugin marketplace add tirath5u/higher-ed-compliance-mcp
/plugin install higher-ed-compliance@higher-ed-compliance
```

Restart Claude Code if the tools do not appear, then ask: "List the tools from higher-ed-compliance." You should see six tools: `fsa_trace`, `irs_trace`, `search_public_sources`, `get_public_source`, `whats_new_public_sources` and `describe_public_sources`.

## What it sends

Only the typed tool inputs: topic IDs, enum values, public research terms and citation or document-number shapes. Never send names, IDs, SSNs, file paths or other private data; the server refuses free text it cannot match to public vocabulary. See [SECURITY.md](../../SECURITY.md) for what the hosted server keeps and what it contacts.

## Run it locally instead

To keep everything on your own machine, skip the plugin and add the npm package directly:

```
claude mcp add --scope user higher-ed-compliance -- npx -y higher-ed-compliance-mcp
```

Live lookup is off locally unless you set `HECM_DISCOVERY=on`. See [docs/INSTALL.md](../../docs/INSTALL.md).
