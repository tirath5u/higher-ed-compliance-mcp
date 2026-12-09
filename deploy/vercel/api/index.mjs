// Vercel function: hands every request to the package's Web-standard handler.
// The package is installed from deploy/vercel/hecm.tgz (see scripts/stage-vercel.mjs). Nothing here logs.
import { handle } from 'higher-ed-compliance-mcp/dist/web.js';

export const GET = handle;
export const POST = handle;
export const OPTIONS = handle;
export const DELETE = handle;
