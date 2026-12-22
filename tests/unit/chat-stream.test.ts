import { afterEach, expect, it, vi } from 'vitest';
import { responseLines, visibleChatPrefix } from '@/lib/ai/chat-stream';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('never displays partial reasoning or action markup during token delivery', () => {
  const raw = '<think>private</think>Hello\n```arc-action\n{"type":"create_task"}\n```';
  for (let i=0; i<=raw.length; i++) expect('Hello\n'.startsWith(visibleChatPrefix(raw.slice(0,i)))).toBe(true);
  expect(visibleChatPrefix(raw)).toBe('Hello\n');
});

it('decodes split UTF-8 and CRLF events', async () => {
  const bytes = new TextEncoder().encode('क\r\nnext\n');
  const stream = new ReadableStream<Uint8Array>({start(c) {
    for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
    c.close();
  }});
  const lines = [];
  for await (const line of responseLines(stream)) lines.push(line);
  expect(lines).toEqual(['क','next']);
});

it('coalesces chat status requests with a four-second expiry', async () => {
  vi.useFakeTimers();
  const status = vi.spyOn(LocalAgentBridge.prototype, 'getStatus').mockResolvedValue({} as Awaited<ReturnType<LocalAgentBridge['getStatus']>>);
  const bridge = new LocalAgentBridge({port: 45555, token: 'fixture'});
  await Promise.all([bridge.getChatStatus(), bridge.getChatStatus()]);
  expect(status).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(4001);
  await bridge.getChatStatus();
  expect(status).toHaveBeenCalledTimes(2);
});
