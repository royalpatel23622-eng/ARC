export async function* responseLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        yield buffer.slice(0, newline).trimEnd();
        buffer = buffer.slice(newline + 1);
      }
      if (done) break;
    }
    if (buffer) yield buffer.trimEnd();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function visibleChatPrefix(raw: string) {
  const text = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '');
  // Hold incomplete markup until it can be distinguished from private output.
  return text.split(/```arc-action/i)[0].replace(/(?:<t?h?i?n?k?|`{1,2}|```a?r?c?-?a?c?t?i?o?n?)$/i, '');
}
