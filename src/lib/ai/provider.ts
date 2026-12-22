import { responseLines } from './chat-stream';
import { getAiEndpointConfig, resolveAiModel } from '@/lib/config';

export interface AiChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiCompletionResult {
  content: string;
  model: string;
}

export interface AiProvider {
  name: string;
  complete(params: {
    messages: AiChatMessageInput[];
    model?: string;
    temperature?: number;
    onDelta?: (text: string) => void;
    signal?: AbortSignal;
  }): Promise<AiCompletionResult>;
}

/**
 * Strips optional `<think>...</think>` reasoning markup if returned inline
 * so user-facing replies and JSON/`arc-action` blocks parse cleanly.
 */
export function stripReasoningMarkup(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export class OpenAICompatibleProvider implements AiProvider {
  name = 'groq-compatible';

  async complete(params: {
    messages: AiChatMessageInput[];
    model?: string;
    temperature?: number;
    onDelta?: (text: string) => void;
    signal?: AbortSignal;
  }): Promise<AiCompletionResult> {
    const cfg = getAiEndpointConfig();
    if (!cfg.apiKey) {
      throw new Error('AI provider API key is not configured on the server.');
    }

    const model = resolveAiModel(params.model);
    const usesMaxCompletionTokens =
      cfg.baseUrl.includes('groq.com') || model.includes('gpt-oss');

    const payload: Record<string, unknown> = {
      model,
      messages: params.messages,
      ...(params.onDelta ? { stream: true } : {}),
      temperature: params.temperature ?? 0.25,
    };

    if (usesMaxCompletionTokens) {
      // Reasoning models (including openai/gpt-oss-120b) count thinking + answer tokens
      // against max_completion_tokens; budget enough tokens so content isn't truncated.
      payload.max_completion_tokens = 4096;
    } else {
      payload.max_tokens = 2048;
    }

    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: params.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`AI provider error (${res.status}): ${errText.slice(0, 200)}`);
    }

    if (params.onDelta && res.body) {
      let raw = '';
      let complete = false;
      for await (const line of responseLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const event = line.slice(5).trim();
        if (event === '[DONE]') { complete = true; break; }
        const chunk = JSON.parse(event);
        const token = chunk.choices?.[0]?.delta?.content;
        if (typeof token === 'string') { raw += token; params.onDelta(raw); }
      }
      if (!complete || !raw.trim()) throw new Error('Chat stream ended early. Please retry.');
      return { content: stripReasoningMarkup(raw), model };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      model?: string;
    };

    const rawContent = data.choices?.[0]?.message?.content;
    const content = rawContent ? stripReasoningMarkup(rawContent) : '';
    if (!content) {
      throw new Error('AI provider returned an empty response.');
    }

    return {
      content,
      model: data.model || model,
    };
  }
}

export function getAiProvider(): AiProvider {
  return new OpenAICompatibleProvider();
}
