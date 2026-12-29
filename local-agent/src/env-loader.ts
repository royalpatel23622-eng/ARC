import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Loads key=value pairs from ARC's root `.env.local` and `.env` without
 * overwriting variables already present in `process.env`, and never logs values.
 */
export function loadArcRootEnv(startDir = process.cwd()): void {
  const candidates = Array.from(
    new Set([
      path.resolve(startDir, '.env.local'),
      path.resolve(startDir, '.env'),
      path.resolve(startDir, '..', '.env.local'),
      path.resolve(startDir, '..', '.env'),
      path.resolve(MODULE_DIR, '..', '..', '.env.local'),
      path.resolve(MODULE_DIR, '..', '..', '.env'),
    ])
  );

  for (const filePath of candidates) {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined && process.env[key] !== '') continue;

      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (value) {
        process.env[key] = value;
      }
    }
  }
}
