# Security and Privacy

- The server serves bundled public government documents only. It has no file, URL, free-text, private or overlay inputs, and it makes no network calls at runtime.
- `bin/launch.mjs` runs it under the Node permission model with read access limited to the install directory, no writes, no child processes and no workers. It exits with code 78 if that sandbox is missing.
- It takes no credentials. The optional `scripts/with-user-env.mjs` shim for other servers passes only named variables and never prints values.
- Report a vulnerability or a privacy problem (for example, private data in a source file or output) by opening a private security advisory on the GitHub repository.
