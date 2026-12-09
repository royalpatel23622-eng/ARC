import { getAiEndpointConfig } from '@/lib/config';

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
  }): Promise<AiCompletionResult>;
}

export class OpenAICompatibleProvider implements AiProvider {
  name = 'groq-compatible';

  async complete(params: {
    messages: AiChatMessageInput[];
    model?: string;
    temperature?: number;
  }): Promise<AiCompletionResult> {
    const cfg = getAiEndpointConfig();
    if (!cfg.apiKey) {
      throw new Error('AI provider API key is not configured on the server.');
    }

    const model = params.model || cfg.defaultModel;
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: params.messages,
        temperature: params.temperature ?? 0.25,
        max_tokens: 1200,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`AI provider error (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      model?: string;
    };

    const content = data.choices?.[0]?.message?.content?.trim();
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
