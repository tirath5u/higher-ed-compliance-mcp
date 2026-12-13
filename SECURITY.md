# Security and Privacy

## Supported versions

Only the latest release is supported. Security fixes go into a new release; older releases are not patched.

## Reporting a vulnerability

Report a vulnerability or a privacy problem (for example, private data in a source file or an output) through GitHub private vulnerability reporting: the repository's **Security** tab, then **Report a vulnerability**. Please do not open a public issue for it. We aim to acknowledge a report within 5 business days.

## Data handling

- The server accepts only fixed menu values (enums), such as an acknowledgement status or an award year. It rejects names, SSNs, TINs, student or school identifiers, file paths, URLs and free text, and its error messages never echo what was sent.
- It is not designed to receive student, school or taxpayer data, and it does not process FERPA-protected education records.
- It stores nothing, keeps no logs and writes no files. Each question is answered from bundled public government documents and forgotten.
- It takes no credentials or API keys. The opt-in live discovery tools can use a GovInfo API key from the server environment (see below).

## Isolation

- `bin/launch.mjs` runs the server under the Node.js permission model with read access limited to the install folder, no file writes, no child processes and no workers. The server exits with code 78 if that sandbox is not in force.
- The Node permission model has no network control, so network access is blocked in code: the server refuses every Node network entry point (HTTP, HTTPS, HTTP/2, fetch, TCP, TLS, UDP and DNS), and `test/egress-guard.test.ts` checks each one. This guard is best-effort. For a hard guarantee, run the server in a container or behind an OS firewall with no network; `scripts/docker-check.mjs` shows a container run with no network, a read-only file system and no privileges.

## Live discovery (opt-in)

Live discovery is off unless the server starts with `HECM_DISCOVERY=on`. When it is off, nothing above changes. When it is on:

- Discovery sends requests only to six official hosts over HTTPS: www.federalregister.gov, www.ecfr.gov, api.govinfo.gov, www.govinfo.gov, fsapartners.ed.gov and www.irs.gov. Every redirect is checked against the same list. This is enforced inside the discovery fetch layer and tested there. The process-wide network guard above stays best-effort: for a hard guarantee, run behind a firewall or egress proxy that allows only those hosts.
- Requests are built from validated research terms, years, dates, citations and refs that came from an official listing. Terms must use public vocabulary or public number shapes, a number must come with a word that says what it is ("edit 150", not "150"), and identifier, email, URL and path shapes are refused. Refusals and errors never repeat the input or the ref. These checks limit the shape of what is sent. They cannot tell whether a string of public words describes a private matter, so send research terms, never case facts.
- `GOVINFO_API_KEY`, when set, is read from the server environment and sent only to api.govinfo.gov, as its `api_key` parameter. Every keyed request, the first one included, is checked before it is sent: it is refused if its path or request body carries the key, and any other parameter, parameter name or fragment carrying the key is dropped, so the key goes only as `api_key`. GovInfo download and detail URLs are built from the validated ref, never taken from API metadata, and a GovInfo result that would contain the key in any field is withheld whole. A request that carries the key follows redirects only within https://api.govinfo.gov; any redirect to another origin, at any hop, is refused before a second request is made. A redirect within that origin is refused if its path carries the key, raw or under any percent-encoding; otherwise its query parameters and fragment that carry the key are dropped, and the key is added back only as `api_key`. Returned URLs drop `api_key` and any parameter or fragment that carries the key. The key is never logged or included in errors. These checks cover what this server sends and returns; they cannot control what api.govinfo.gov writes into the body of its own response.
- Refs are validated before any request: a ref can never contain a dot segment or resolve to a parent or sibling path. Retrieved text then goes through the checks below, and is withheld (`source_mismatch`) when one fails:
  - Every document fetch (FSA page, IRS publication, Federal Register metadata and text, eCFR section, GovInfo summary and text) refuses a redirect that changes the origin, the path (a trailing slash aside) or the query. Only the order of differently named parameters may change; repeated values must stay in order. `api_key` is ignored only on GovInfo requests, where this server sets it; on any other request it counts like any other parameter.
  - A Federal Register document is quoted only when its metadata names the requested document number, its text URL is the official full-text path for that number, and the text carries at least one FR Doc marker, every one naming that number.
  - An eCFR response is parsed as XML and refused if it is not well formed. An attribute given twice on one element is refused, including the same name in different letter case, so the section number, type and metadata each have exactly one value. It must contain exactly one section element (a DIV8, or any element typed SECTION), whose N attribute names the requested section. Its hierarchy metadata, when present, must include both a citation and a path, and both must name the requested title and section; metadata missing either field, or naming any key twice (in any nested object, an escaped spelling counting as the same key), is refused. The path must have exactly the form eCFR uses, and its date must be either eCFR's placeholder or the as-of date the passages are labeled with. Real eCFR responses carry the placeholder, so the version date shown comes from the request and cannot be confirmed from the response itself. Inside it, no other division level, N attribute or hierarchy metadata may appear, and its first HEAD must name the requested section and no other. No element, whatever its tag, and no bare text in the section may open with a section reference (§, §§ or Sec., in any letter case) that names another section; every number in a list such as "§§ 685.203, 685.204", "§§ 685.203 through 685.205" or "§§ 685.203 and § 685.204" is checked, including a § or Sec. repeated after a separator. The one exception is a table-of-contents section in Title 26 (number ending -0), whose content is a list of other sections; there only HEAD and HED elements are checked. All of this is checked before any passage is taken, and passages come only from that element. A heading that names no section number, or a reference that appears later in a line, cannot be told apart from ordinary text.
  - A GovInfo package or granule is fetched only at the URL its ref implies.
  - Links shown as `official_url` point at the requested document.

  What these checks can and cannot show: they compare the identifiers that official sources publish (URLs, document numbers, section numbers and headings) with the ref that was requested, so they catch a redirect, metadata link or response that names a different document. They cannot detect an official server that returns another document's text under correct identifiers, and they cannot prove that the content itself is correct. Check the text at `official_url` when it matters.
- COD Technical Reference and FAFSA Specifications Guide passages come from page text that ships with the package (`sources/index`). Each document records the SHA-256 of the official PDF it was built from, and `node scripts/build-pdf-index.mjs --check` reports when FSA replaces a PDF.

## Hosted server

`https://hecm.myproduct.life/mcp` runs the release tarball as a serverless function on Vercel's free plan.

- It keeps no state between requests, stores nothing, takes no credentials and writes no logs of its own.
- The hosting platform keeps its own request logs (time, path, status and client IP address) under its own retention policy. The rate limit uses the client address in memory only.
- Live official-source lookup is on (`HECM_DISCOVERY=on`), so the function sends requests to the six official hosts listed under live discovery, carrying only public research terms, and to no other host. All of the live-discovery checks above apply.
- Its one secret is a GovInfo key used only by the hosted server, set in the platform's encrypted environment settings and not shared with any other deployment. It is sent only to api.govinfo.gov, as described above, and never appears in output.
- Serverless functions cannot run under the Node permission model, so the file-system sandbox of the local version does not apply. The bundled sources are hash-verified at load and the function has no database. If you need the stronger local isolation, run the server on your own computer with live lookup off.

## Release integrity

Each release publishes the tarball with `SHA256SUMS.txt`, Windows and Linux test receipts, a Docker isolation report and `verify-release.json`, which checks that every file in the tarball matches the tagged source. The checksums prove integrity, not origin; verify them against a release you obtained from this repository.
