import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.ARC_DATA_DIR = mkdtempSync(join(tmpdir(), 'arc-vitest-'));
