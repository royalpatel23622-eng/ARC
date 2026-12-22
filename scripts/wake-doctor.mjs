import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const base = new URL('../local-agent/python/', import.meta.url);
const python = fileURLToPath(new URL(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python', base));
const result = spawnSync(python, [fileURLToPath(new URL('wake_doctor.py', base))], {stdio:'inherit', timeout:30000});
if (result.error) console.error('Wake environment unavailable. Install Python 3.11 and run .\\scripts\\setup-wake.ps1, then npm run wake:doctor.');
process.exitCode = result.status ?? 1;
