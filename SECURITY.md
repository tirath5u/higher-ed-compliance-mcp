# Security and Privacy

## Supported versions

Only the latest release is supported. Security fixes go into a new release; older releases are not patched.

## Reporting a vulnerability

Report a vulnerability or a privacy problem (for example, private data in a source file or an output) through GitHub private vulnerability reporting: the repository's **Security** tab, then **Report a vulnerability**. Please do not open a public issue for it. We aim to acknowledge a report within 5 business days.

## Data handling

- The server accepts only fixed menu values (enums), such as an acknowledgement status or an award year. It rejects names, SSNs, TINs, student or school identifiers, file paths, URLs and free text, and its error messages never echo what was sent.
- It is not designed to receive student, school or taxpayer data, and it does not process FERPA-protected education records.
- It stores nothing, keeps no logs and writes no files. Each question is answered from bundled public government documents and forgotten.
- It takes no credentials or API keys.

## Isolation

- `bin/launch.mjs` runs the server under the Node.js permission model with read access limited to the install folder, no file writes, no child processes and no workers. The server exits with code 78 if that sandbox is not in force.
- The Node permission model has no network control, so network access is blocked in code: the server refuses every Node network entry point (HTTP, HTTPS, HTTP/2, fetch, TCP, TLS, UDP and DNS), and `test/egress-guard.test.ts` checks each one. This guard is best-effort. For a hard guarantee, run the server in a container or behind an OS firewall with no network; `scripts/docker-check.mjs` shows a container run with no network, a read-only file system and no privileges.

## Hosted server

`https://hecm.myproduct.life/mcp` runs the release tarball as a serverless function on Vercel's free plan.

- It keeps no state between requests, stores nothing, takes no credentials and writes no logs of its own.
- The hosting platform keeps its own request logs (time, path, status and client IP address) under its own retention policy. The rate limit uses the client address in memory only.
- Serverless functions cannot run under the Node permission model, so the file-system sandbox of the local version does not apply. The in-process network guard is on, the bundled sources are hash-verified at load, and the function has no secrets and no database. If you need the stronger local isolation, run the server on your own computer.

## Release integrity

Each release publishes the tarball with `SHA256SUMS.txt`, Windows and Linux test receipts, a Docker isolation report and `verify-release.json`, which checks that every file in the tarball matches the tagged source. The checksums prove integrity, not origin; verify them against a release you obtained from this repository.
