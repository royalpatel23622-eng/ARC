import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FreefallMode } from '@/integrations/freefall/types';

export interface FreefallResolvedConfig {
  runtimePath: string | null;
  pythonPath: string | null;
  windowsExePath: string | null;
  globalBinary: string | null;
  provider: string;
  decider: string;
  brainHost: string;
  brainPort: number;
  mcpEnabled: boolean;
  defaultMode: FreefallMode;
  ollamaBaseUrl: string;
  ollamaModel: string;
  visionTimeoutMs: number;
  taskTimeoutMs: number;
  validationErrors: string[];
}

function isLoopbackHost(host: string): boolean {
  const clean = host.trim().replace(/^\[|\]$/g, '').toLowerCase();
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}

export function resolveFreefallConfig(env: NodeJS.ProcessEnv = process.env): FreefallResolvedConfig {
  const errors: string[] = [];
  const localAppData = env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  const programFiles = env.ProgramFiles?.trim() || 'C:\\Program Files';

  const runtimeCandidates = [
    env.FREEFALL_RUNTIME_PATH?.trim() || '',
    path.join(localAppData, 'ARC-Freefall', 'PFiles64', 'Freefall'),
    path.join(programFiles, 'Freefall'),
  ].filter(Boolean);

  let runtimePath: string | null = null;
  for (const candidate of runtimeCandidates) {
    if (existsSync(candidate)) {
      runtimePath = candidate;
      break;
    }
  }

  const pythonCandidate =
    env.FREEFALL_PYTHON_PATH?.trim() ||
    (runtimePath ? path.join(runtimePath, 'brain', 'python', 'python.exe') : '');
  const pythonPath = pythonCandidate && existsSync(pythonCandidate) ? pythonCandidate : null;

  const exeCandidate =
    env.FREEFALL_WINDOWS_EXE?.trim() ||
    (runtimePath ? path.join(runtimePath, 'bin', 'freefall-windows.exe') : '');
  const windowsExePath = exeCandidate && existsSync(exeCandidate) ? exeCandidate : null;

  const globalBinary = env.FREEFALL_BIN?.trim() || null;

  const brainHost = env.FREEFALL_BRAIN_HOST?.trim() || '127.0.0.1';
  if (!isLoopbackHost(brainHost)) {
    errors.push(`FREEFALL_BRAIN_HOST must be loopback (127.0.0.1 or localhost), got "${brainHost}".`);
  }

  const brainPortRaw = Number(env.FREEFALL_BRAIN_PORT || 8765);
  const brainPort = Number.isInteger(brainPortRaw) && brainPortRaw >= 1024 && brainPortRaw <= 65535
    ? brainPortRaw
    : 8765;
  if (brainPort !== brainPortRaw && env.FREEFALL_BRAIN_PORT) {
    errors.push(`FREEFALL_BRAIN_PORT must be a valid port between 1024 and 65535.`);
  }

  const ollamaBaseUrl = (env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
  try {
    const parsedOllama = new URL(ollamaBaseUrl);
    if (!['http:', 'https:'].includes(parsedOllama.protocol)) {
      errors.push('OLLAMA_BASE_URL must use http:// or https://.');
    }
    if (parsedOllama.protocol === 'http:' && !isLoopbackHost(parsedOllama.hostname)) {
      errors.push('Cleartext http:// OLLAMA_BASE_URL is permitted only for loopback hosts.');
    }
  } catch {
    errors.push(`OLLAMA_BASE_URL is not a valid URL.`);
  }

  const ollamaModel = env.OLLAMA_MODEL?.trim() || 'qwen3.5:4b';
  const provider = env.FREEFALL_PROVIDER?.trim() || `ollama:${ollamaModel}`;
  const decider = env.FREEFALL_DECIDER?.trim() || 'local';
  const mcpEnabled = env.FREEFALL_MCP_ENABLED?.trim().toLowerCase() !== 'false';

  const modeRaw = (env.ARC_FREEFALL_DEFAULT_MODE?.trim() || 'dry-run') as FreefallMode;
  const defaultMode: FreefallMode = ['dry-run', 'background', 'drive', 'guide'].includes(modeRaw)
    ? modeRaw
    : 'dry-run';

  const visionTimeoutRaw = Number(env.ARC_OLLAMA_VISION_TIMEOUT_MS || 150000);
  const visionTimeoutMs = Number.isFinite(visionTimeoutRaw) && visionTimeoutRaw >= 10000
    ? visionTimeoutRaw
    : 150000;

  const taskTimeoutRaw = Number(env.ARC_FREEFALL_TASK_TIMEOUT_MS || 180000);
  const taskTimeoutMs = Number.isFinite(taskTimeoutRaw) && taskTimeoutRaw >= 15000
    ? taskTimeoutRaw
    : 180000;

  return {
    runtimePath,
    pythonPath,
    windowsExePath,
    globalBinary,
    provider,
    decider,
    brainHost,
    brainPort,
    mcpEnabled,
    defaultMode,
    ollamaBaseUrl,
    ollamaModel,
    visionTimeoutMs,
    taskTimeoutMs,
    validationErrors: errors,
  };
}
