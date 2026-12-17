import type { ParsedArcModelRequest, ArcModelResponse } from '@/core/contracts';
import { getAiEndpointConfig, resolveAiModel } from '@/lib/config';
import { stripReasoningMarkup } from '@/lib/ai/provider';
import {
  estimateTokenCostUsd,
  getRegisteredModel,
  isProviderConfigured,
  PROVIDER_REGISTRY,
} from '@/models/registry';
import type { ModelProviderId, ProviderHealthStatus } from '@/models/types';

export interface ModelProviderAdapter {
  readonly id: ModelProviderId;
  isConfigured(): boolean;
  complete(model: string, req: ParsedArcModelRequest): Promise<ArcModelResponse>;
  healthCheck(): Promise<ProviderHealthStatus>;
}

async function completeOpenAICompatible(params: {
  providerId: ModelProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  req: ParsedArcModelRequest;
}): Promise<ArcModelResponse> {
  const startedAt = Date.now();
  const usesMaxCompletionTokens =
    params.baseUrl.includes('groq.com') || params.model.includes('gpt-oss') || params.model.startsWith('o3');

  const body: Record<string, unknown> = {
    model: params.model,
    messages: params.req.messages,
    temperature: params.req.temperature,
  };
  if (usesMaxCompletionTokens) {
    body.max_completion_tokens = Math.max(params.req.maxTokens, 2048);
  } else {
    body.max_tokens = params.req.maxTokens;
  }
  if (params.req.requireJson) {
    body.response_format = { type: 'json_object' };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const res = await fetch(`${params.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(params.req.timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${params.providerId} HTTP ${res.status}: ${errText.slice(0, 180)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    model?: string;
  };
  const rawContent = json.choices?.[0]?.message?.content || '';
  const content = stripReasoningMarkup(rawContent);
  if (!content) {
    throw new Error(`${params.providerId} returned an empty response.`);
  }

  const promptTokens = json.usage?.prompt_tokens ?? 0;
  const completionTokens = json.usage?.completion_tokens ?? 0;
  const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
  const effectiveModel = json.model || params.model;
  const spec = getRegisteredModel(effectiveModel, params.providerId);

  return {
    content,
    provider: params.providerId,
    model: effectiveModel,
    latencyMs: Date.now() - startedAt,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateTokenCostUsd(spec, promptTokens, completionTokens),
    },
    fallbackUsed: false,
  };
}

class GroqProviderAdapter implements ModelProviderAdapter {
  readonly id = 'groq' as const;
  isConfigured() {
    return isProviderConfigured('groq');
  }
  async complete(model: string, req: ParsedArcModelRequest) {
    const cfg = getAiEndpointConfig();
    if (!cfg.apiKey) throw new Error('GROQ_API_KEY is not configured.');
    return completeOpenAICompatible({
      providerId: 'groq',
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: resolveAiModel(model),
      req,
    });
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.groq;
    const configured = this.isConfigured();
    return {
      provider: 'groq',
      displayName: desc.displayName,
      configured,
      isLocal: false,
      healthy: configured,
      statusNote: configured ? 'GROQ_API_KEY configured server-side.' : 'Set GROQ_API_KEY in .env.local.',
      defaultModel: resolveAiModel(desc.defaultModel),
      checkedAt: new Date().toISOString(),
    };
  }
}

class OpenAIProviderAdapter implements ModelProviderAdapter {
  readonly id = 'openai' as const;
  isConfigured() {
    return isProviderConfigured('openai');
  }
  async complete(model: string, req: ParsedArcModelRequest) {
    const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (!apiKey) throw new Error('OPENAI_API_KEY is not configured.');
    return completeOpenAICompatible({
      providerId: 'openai',
      baseUrl: process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1',
      apiKey,
      model: model || PROVIDER_REGISTRY.openai.defaultModel,
      req,
    });
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.openai;
    const configured = this.isConfigured();
    return {
      provider: 'openai',
      displayName: desc.displayName,
      configured,
      isLocal: false,
      healthy: configured,
      statusNote: configured ? 'OPENAI_API_KEY configured server-side.' : 'Optional: set OPENAI_API_KEY.',
      defaultModel: desc.defaultModel,
      checkedAt: new Date().toISOString(),
    };
  }
}

class AnthropicProviderAdapter implements ModelProviderAdapter {
  readonly id = 'anthropic' as const;
  isConfigured() {
    return isProviderConfigured('anthropic');
  }
  async complete(model: string, req: ParsedArcModelRequest): Promise<ArcModelResponse> {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not configured.');
    const startedAt = Date.now();
    const systemMsg = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const chatMsgs = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    const effectiveModel = model || PROVIDER_REGISTRY.anthropic.defaultModel;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: effectiveModel,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        ...(systemMsg ? { system: systemMsg } : {}),
        messages: chatMsgs,
      }),
      signal: AbortSignal.timeout(req.timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`anthropic HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }

    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      model?: string;
    };
    const content = (json.content || [])
      .filter((c) => c.type === 'text' && c.text)
      .map((c) => c.text)
      .join('\n')
      .trim();
    if (!content) throw new Error('anthropic returned an empty response.');

    const promptTokens = json.usage?.input_tokens ?? 0;
    const completionTokens = json.usage?.output_tokens ?? 0;
    const spec = getRegisteredModel(json.model || effectiveModel, 'anthropic');

    return {
      content,
      provider: 'anthropic',
      model: json.model || effectiveModel,
      latencyMs: Date.now() - startedAt,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCostUsd: estimateTokenCostUsd(spec, promptTokens, completionTokens),
      },
      fallbackUsed: false,
    };
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.anthropic;
    const configured = this.isConfigured();
    return {
      provider: 'anthropic',
      displayName: desc.displayName,
      configured,
      isLocal: false,
      healthy: configured,
      statusNote: configured ? 'ANTHROPIC_API_KEY configured server-side.' : 'Optional: set ANTHROPIC_API_KEY.',
      defaultModel: desc.defaultModel,
      checkedAt: new Date().toISOString(),
    };
  }
}

class GeminiProviderAdapter implements ModelProviderAdapter {
  readonly id = 'gemini' as const;
  isConfigured() {
    return isProviderConfigured('gemini');
  }
  async complete(model: string, req: ParsedArcModelRequest): Promise<ArcModelResponse> {
    const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
    if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
    const startedAt = Date.now();
    const effectiveModel = model || PROVIDER_REGISTRY.gemini.defaultModel;
    const systemText = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const contents = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
        contents,
        generationConfig: {
          temperature: req.temperature,
          maxOutputTokens: req.maxTokens,
          ...(req.requireJson ? { responseMimeType: 'application/json' } : {}),
        },
      }),
      signal: AbortSignal.timeout(req.timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`gemini HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    };
    const content = (json.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();
    if (!content) throw new Error('gemini returned an empty response.');

    const promptTokens = json.usageMetadata?.promptTokenCount ?? 0;
    const completionTokens = json.usageMetadata?.candidatesTokenCount ?? 0;
    const spec = getRegisteredModel(effectiveModel, 'gemini');

    return {
      content,
      provider: 'gemini',
      model: effectiveModel,
      latencyMs: Date.now() - startedAt,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: json.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens,
        estimatedCostUsd: estimateTokenCostUsd(spec, promptTokens, completionTokens),
      },
      fallbackUsed: false,
    };
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.gemini;
    const configured = this.isConfigured();
    return {
      provider: 'gemini',
      displayName: desc.displayName,
      configured,
      isLocal: false,
      healthy: configured,
      statusNote: configured ? 'GEMINI_API_KEY configured server-side.' : 'Optional: set GEMINI_API_KEY.',
      defaultModel: desc.defaultModel,
      checkedAt: new Date().toISOString(),
    };
  }
}

class OllamaProviderAdapter implements ModelProviderAdapter {
  readonly id = 'ollama' as const;
  private getBaseUrl() {
    return (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
  }
  isConfigured() {
    return isProviderConfigured('ollama');
  }
  async complete(model: string, req: ParsedArcModelRequest): Promise<ArcModelResponse> {
    const startedAt = Date.now();
    const effectiveModel = model || process.env.OLLAMA_DEFAULT_MODEL?.trim() || PROVIDER_REGISTRY.ollama.defaultModel;
    const res = await fetch(`${this.getBaseUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: effectiveModel,
        messages: req.messages,
        stream: false,
        options: { temperature: req.temperature },
        ...(req.requireJson ? { format: 'json' } : {}),
      }),
      signal: AbortSignal.timeout(req.timeoutMs),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`ollama HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
      model?: string;
    };
    const content = stripReasoningMarkup(json.message?.content || '');
    if (!content) throw new Error('ollama returned an empty response.');
    const promptTokens = json.prompt_eval_count ?? 0;
    const completionTokens = json.eval_count ?? 0;
    return {
      content,
      provider: 'ollama',
      model: json.model || effectiveModel,
      latencyMs: Date.now() - startedAt,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCostUsd: 0,
      },
      fallbackUsed: false,
    };
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.ollama;
    const configured = this.isConfigured();
    let healthy = false;
    let note = 'Set OLLAMA_BASE_URL=http://127.0.0.1:11434 to enable local Ollama models.';
    if (configured) {
      try {
        const res = await fetch(`${this.getBaseUrl()}/api/tags`, {
          signal: AbortSignal.timeout(1500),
        });
        healthy = res.ok;
        note = res.ok ? 'Local Ollama daemon reachable.' : `Ollama returned HTTP ${res.status}.`;
      } catch {
        healthy = false;
        note = 'Ollama configured, but daemon is not reachable on loopback.';
      }
    }
    return {
      provider: 'ollama',
      displayName: desc.displayName,
      configured,
      isLocal: true,
      healthy,
      statusNote: note,
      defaultModel: process.env.OLLAMA_DEFAULT_MODEL?.trim() || desc.defaultModel,
      checkedAt: new Date().toISOString(),
    };
  }
}

class LocalOpenAICompatibleAdapter implements ModelProviderAdapter {
  readonly id = 'openai_compatible' as const;
  isConfigured() {
    return isProviderConfigured('openai_compatible');
  }
  async complete(model: string, req: ParsedArcModelRequest) {
    const baseUrl = process.env.ARC_LOCAL_LLM_BASE_URL?.trim() || '';
    if (!baseUrl) throw new Error('ARC_LOCAL_LLM_BASE_URL is not configured.');
    return completeOpenAICompatible({
      providerId: 'openai_compatible',
      baseUrl,
      apiKey: process.env.ARC_LOCAL_LLM_API_KEY?.trim() || '',
      model: model || process.env.ARC_LOCAL_LLM_MODEL?.trim() || 'local-default',
      req,
    });
  }
  async healthCheck(): Promise<ProviderHealthStatus> {
    const desc = PROVIDER_REGISTRY.openai_compatible;
    const configured = this.isConfigured();
    return {
      provider: 'openai_compatible',
      displayName: desc.displayName,
      configured,
      isLocal: true,
      healthy: configured,
      statusNote: configured
        ? 'Local OpenAI-compatible endpoint configured.'
        : 'Optional: set ARC_LOCAL_LLM_BASE_URL (e.g. LM Studio).',
      defaultModel: process.env.ARC_LOCAL_LLM_MODEL?.trim() || desc.defaultModel,
      checkedAt: new Date().toISOString(),
    };
  }
}

export const PROVIDER_ADAPTERS: Record<ModelProviderId, ModelProviderAdapter> = {
  groq: new GroqProviderAdapter(),
  openai: new OpenAIProviderAdapter(),
  anthropic: new AnthropicProviderAdapter(),
  gemini: new GeminiProviderAdapter(),
  ollama: new OllamaProviderAdapter(),
  openai_compatible: new LocalOpenAICompatibleAdapter(),
};
