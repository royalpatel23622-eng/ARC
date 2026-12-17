import { execFile } from 'node:child_process';
import type { FreefallMode, LocalFreefallConfig } from './freefall-config.js';
import type { FreefallManager } from './freefall-manager.js';

export interface ParsedJpegInfo {
  cleanBase64: string;
  byteLength: number;
  width: number;
  height: number;
}

export interface VisionAnalysisResult {
  ok: true;
  model: string;
  provider: 'ollama';
  durationMs: number;
  description: string;
}

export interface DescribeDesktopResult {
  ok: true;
  capturedAt: string;
  seq: number | null;
  mode: FreefallMode | string | null;
  label: string | null;
  imageBytes: number;
  width: number;
  height: number;
  model: string;
  provider: 'ollama';
  durationMs: number;
  description: string;
  rawMeta: Record<string, unknown>;
}

const MAX_VISION_IMAGE_BYTES = 12 * 1024 * 1024;

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().replace(/^\[|\]$/g, '').toLowerCase();
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}

export function validateAndInspectJpegBase64(input: string): ParsedJpegInfo {
  const raw = String(input || '').trim();
  const stripped = raw.replace(/^data:image\/jpe?g;base64,/i, '').replace(/\s+/g, '');
  if (!stripped || stripped.length < 16) {
    throw new Error('Desktop screenshot payload is empty or truncated.');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
    throw new Error('Desktop screenshot payload is not valid base64.');
  }

  const buf = Buffer.from(stripped, 'base64');
  if (buf.length < 24) {
    throw new Error('Desktop screenshot is smaller than a valid JPEG frame.');
  }
  if (buf.length > MAX_VISION_IMAGE_BYTES) {
    throw new Error(`Desktop screenshot (${buf.length} bytes) exceeds 12MB safety limit.`);
  }
  if (buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error('Desktop observation payload does not start with a valid JPEG SOI header.');
  }

  // Parse JPEG SOF marker dimensions cleanly without third-party native dependencies
  let offset = 2;
  let width = 0;
  let height = 0;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) {
      break;
    }
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3
    ) {
      if (segmentLength >= 7) {
        height = buf.readUInt16BE(offset + 3);
        width = buf.readUInt16BE(offset + 5);
      }
      break;
    }
    offset += segmentLength;
  }

  if (width <= 0 || height <= 0) {
    throw new Error('Desktop JPEG frame has invalid or unreadable image dimensions.');
  }

  return {
    cleanBase64: stripped,
    byteLength: buf.length,
    width,
    height,
  };
}

export function assertLocalVisionEndpoint(ollamaBaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(ollamaBaseUrl);
  } catch {
    throw new Error(`Invalid OLLAMA_BASE_URL "${ollamaBaseUrl}".`);
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Error(
      `Privacy guard: screen images can only be sent to loopback Ollama, refused host "${parsed.hostname}".`
    );
  }
  return parsed.toString().replace(/\/$/, '');
}

export async function analyzeImageWithLocalOllama(params: {
  jpegBase64: string;
  prompt?: string;
  config: LocalFreefallConfig;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<VisionAnalysisResult> {
  if (params.signal?.aborted) {
    const abortedErr = new Error('Local Ollama vision analysis aborted by stop or timeout request.');
    abortedErr.name = 'TaskAbortedError';
    throw abortedErr;
  }

  const endpoint = assertLocalVisionEndpoint(params.config.ollamaBaseUrl);
  const jpeg = validateAndInspectJpegBase64(params.jpegBase64);
  const fetchFn = params.fetchFn ?? fetch;
  const userPrompt =
    params.prompt?.trim() ||
    'Describe what is visible on the user desktop right now: active windows, readable headings, and actionable state in 2-4 concise sentences.';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.config.visionTimeoutMs);
  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const startedAt = Date.now();

  try {
    const response = await fetchFn(`${endpoint}/v1/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: params.config.ollamaModel,
        stream: false,
        think: false,
        reasoning_effort: 'none',
        temperature: 0.1,
        max_tokens: 240,
        ...(params.config.ollamaModel.startsWith('qwen') ? { enable_thinking: false } : {}),
        messages: [
          {
            role: 'system',
            content:
              'You are ARC local desktop vision. Describe strictly what is clearly visible in the screenshot. Never invent windows, errors, files, or hidden data.',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/jpeg;base64,${jpeg.cleanBase64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Local Ollama vision returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 180)}` : ''}.`
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      error?: { message?: string };
    };
    if (payload.error?.message) {
      throw new Error(`Local Ollama vision error: ${payload.error.message}`);
    }

    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error(
        `Local Ollama (${params.config.ollamaModel}) returned an empty vision response.`
      );
    }

    return {
      ok: true,
      model: params.config.ollamaModel,
      provider: 'ollama',
      durationMs: Date.now() - startedAt,
      description: content,
    };
  } catch (err) {
    if (params.signal?.aborted) {
      const abortedErr = new Error('Local Ollama vision analysis aborted by stop or timeout request.');
      abortedErr.name = 'TaskAbortedError';
      throw abortedErr;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `Local Ollama (${params.config.ollamaModel}) timed out after ${Math.round(
          params.config.visionTimeoutMs / 1000
        )}s.`
      );
    }
    throw err instanceof Error ? err : new Error('Local Ollama vision analysis failed.');
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

interface McpToolCallResponse {
  content?: Array<{ type?: string; text?: string; data?: string; mimeType?: string }>;
}

export async function describeDesktopWithVision(params: {
  freefall: FreefallManager;
  config: LocalFreefallConfig;
  prompt?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  manageRunningFlag?: boolean;
}): Promise<DescribeDesktopResult> {
  if (params.signal?.aborted) {
    const abortedErr = new Error('Desktop vision observation aborted by stop or timeout request.');
    abortedErr.name = 'TaskAbortedError';
    throw abortedErr;
  }
  const manageRunning = params.manageRunningFlag !== false;
  if (manageRunning) {
    params.freefall.setTaskRunning(true);
  }
  try {
    let raw: McpToolCallResponse;
    try {
      raw = (await params.freefall.callTool(
        'freefall_observe',
        {},
        30000,
        params.signal
      )) as McpToolCallResponse;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Freefall observe failed.';
      if (/getcursorpos|bitblt|desktop|capture/i.test(msg)) {
        throw new Error(
          `${msg} Ensure ARC Local Agent is running inside an active interactive Windows desktop session (or attach freefall-windows.exe to ${params.config.brainHost}:${params.config.brainPort}).`
        );
      }
      throw err instanceof Error ? err : new Error(msg);
    }
    const textPart = raw?.content?.find((c) => c.type === 'text')?.text;
    let rawMeta: Record<string, unknown> = {};
    if (textPart) {
      try {
        rawMeta = JSON.parse(textPart) as Record<string, unknown>;
      } catch {
        rawMeta = { rawText: textPart };
      }
    }

    const imagePart = raw?.content?.find((c) => c.type === 'image' && typeof c.data === 'string');
    if (!imagePart?.data) {
      throw new Error(
        'Freefall desktop observation returned metadata without an image frame. Ensure an interactive Windows desktop session (and Freefall Windows client if required) is active.'
      );
    }

    const capturedAt = new Date().toISOString();
    let jpeg = validateAndInspectJpegBase64(imagePart.data);
    const limit = Number(process.env.ARC_VISION_MAX_EDGE ?? 896);
    const python = params.config.pythonPath;
    if (python && Number.isInteger(limit) && limit >= 512 && Math.max(jpeg.width, jpeg.height) > limit && !params.fetchFn) {
      const original = jpeg;
      const encoded = await new Promise<string>((resolve, reject) => {
        const child = execFile(python, ['-I', '-B', '-c', [
          'from PIL import Image',
          'import sys,io',
          'im=Image.open(io.BytesIO(sys.stdin.buffer.read()))',
          'im.thumbnail((int(sys.argv[1]),)*2)',
          'im.convert("RGB").save(sys.stdout.buffer,"JPEG",quality=86)',
        ].join('\n'), String(limit)], {
          encoding: 'buffer', windowsHide: true, timeout: 6000, maxBuffer: 8*1024*1024, signal: params.signal,
          env: { NODE_ENV: process.env.NODE_ENV, SystemRoot: process.env.SystemRoot },
        }, (err, out) => err ? reject(new Error('Local screenshot resize failed.')) : resolve(out.toString('base64')));
        child.stdin?.on('error', reject);
        child.stdin?.end(Buffer.from(original.cleanBase64, 'base64'));
      });
      jpeg = validateAndInspectJpegBase64(encoded);
    }
    const analysis = await analyzeImageWithLocalOllama({
      jpegBase64: jpeg.cleanBase64,
      prompt: params.prompt,
      config: params.config,
      fetchFn: params.fetchFn,
      signal: params.signal,
    });

    const seqRaw = rawMeta.seq ?? rawMeta.frame_seq;
    return {
      ok: true,
      capturedAt,
      seq: typeof seqRaw === 'number' ? seqRaw : null,
      mode: typeof rawMeta.mode === 'string' ? rawMeta.mode : null,
      label: typeof rawMeta.label === 'string' ? rawMeta.label : null,
      imageBytes: jpeg.byteLength,
      width: jpeg.width,
      height: jpeg.height,
      model: analysis.model,
      provider: 'ollama',
      durationMs: analysis.durationMs,
      description: analysis.description,
      rawMeta,
    };
  } finally {
    if (manageRunning) {
      params.freefall.setTaskRunning(false);
    }
  }
}

export interface VerifyDesktopOutcomeResult {
  verified: boolean;
  observed: string;
  vision: DescribeDesktopResult;
}

export function parseVerificationResponse(rawText: string): {
  verified: boolean;
  observed: string;
} {
  const clean = rawText.trim();
  const jsonMatch = clean.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as { verified?: unknown; observed?: unknown };
      if (typeof parsed.verified === 'boolean') {
        return {
          verified: parsed.verified,
          observed: typeof parsed.observed === 'string' && parsed.observed.trim()
            ? parsed.observed.trim()
            : clean,
        };
      }
    } catch {
      // fall through to conservative prose inspection
    }
  }

  const lower = clean.toLowerCase();
  const hasNegative =
    /\b(?:not\s+visible|not\s+open|not\s+found|cannot\s+see|can't\s+see|did\s+not\s+open|didn't\s+open|unable\s+to\s+confirm|no\s+(?:sign|window)|false)\b/i.test(
      lower
    );
  const hasExplicitAffirmative =
    /\b(?:is\s+open|is\s+visible|appears?\s+on\s+screen|successfully\s+opened|verified\s*:\s*true)\b/i.test(
      lower
    );
  return {
    verified: hasExplicitAffirmative && !hasNegative,
    observed: clean || 'Vision verification returned an empty description.',
  };
}

export async function verifyDesktopOutcomeWithVision(params: {
  freefall: FreefallManager;
  config: LocalFreefallConfig;
  command: string;
  expectedTarget?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  manageRunningFlag?: boolean;
}): Promise<VerifyDesktopOutcomeResult> {
  const targetLabel = params.expectedTarget?.trim() || params.command.trim();
  const prompt = [
    `Inspect this post-action Windows desktop screenshot carefully.`,
    `Requested user action: "${params.command.trim()}".`,
    `Target application or outcome: "${targetLabel}".`,
    `Determine ONLY from visible pixels whether "${targetLabel}" actually opened or is clearly visible on screen now.`,
    `Reply strictly as JSON: {"verified": true or false, "observed": "1-2 concise sentences describing what windows are visibly on screen"}`,
  ].join(' ');

  const vision = await describeDesktopWithVision({
    freefall: params.freefall,
    config: params.config,
    prompt,
    fetchFn: params.fetchFn,
    signal: params.signal,
    manageRunningFlag: params.manageRunningFlag,
  });

  const parsed = parseVerificationResponse(vision.description);
  return {
    verified: parsed.verified,
    observed: parsed.observed,
    vision,
  };
}

