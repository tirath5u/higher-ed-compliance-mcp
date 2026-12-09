# Hosted deployment (Vercel, free Hobby plan)

Serves `https://hecm.myproduct.life/mcp` (also `https://higher-ed-compliance-mcp.vercel.app/mcp`) from a release tarball.

1. Download the release tarball and `SHA256SUMS.txt` from GitHub Releases and check the hash.
2. `node scripts/stage-vercel.mjs <path-to-tgz>` copies it here as `hecm.tgz`.
3. From this folder: `npx vercel deploy --prod --yes --force`. Keep `--force`: the build cache otherwise keeps the previously installed package, because the dependency spec (`file:./hecm.tgz`) does not change between releases.
4. Delete `.env.local` if the CLI wrote one (it holds a short-lived token).
5. Check `GET /healthz` reports the new version, then run the live checks.

Project environment variable: `HECM_CLIENT_IP_HEADER=x-real-ip` (production), used only in memory for rate limiting.
