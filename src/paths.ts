import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package root: dist/<file>.js lives one level below it. */
export const PKG_ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'));
export const pkgPath = (...parts: string[]): string => join(PKG_ROOT, ...parts);
