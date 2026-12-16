export type SSEEvent = { event?: string; data: string };

function parseFrame(raw: string): SSEEvent | null {
  let event: string | undefined;
  const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

/** Buffered SSE parser: frames may be split across (or packed into) network chunks. */
export function createSSEParser() {
  let buffer = '';
  const take = (raw: string, out: SSEEvent[]) => {
    const ev = parseFrame(raw);
    if (ev) out.push(ev);
  };
  return {
    push(chunk: string): SSEEvent[] {
      // Normalize line endings; a lone trailing \r may be the first half of a \r\n split across chunks.
      buffer = (buffer + chunk).replace(/\r\n|\r(?!$)/g, '\n');
      const events: SSEEvent[] = [];
      let i: number;
      while ((i = buffer.indexOf('\n\n')) !== -1) {
        take(buffer.slice(0, i), events);
        buffer = buffer.slice(i + 2);
      }
      return events;
    },
    /** Emit a final frame the server closed without a blank line. */
    flush(): SSEEvent[] {
      const events: SSEEvent[] = [];
      take(buffer.replace(/\r/g, '\n'), events);
      buffer = '';
      return events;
    },
  };
}

export type ChatUpdate = { done?: boolean; append?: string; replace?: string; error?: string };

/**
 * Interpret one chat event. Accepts the built-in server format
 * (`data: {"content"}` ... `data: [DONE]`) and the documented one
 * (`event: token` / `{"token"}` ... `event: done` / `{"fullReply"}`).
 */
export function interpretChatEvent(ev: SSEEvent): ChatUpdate {
  if (ev.data === '[DONE]') return { done: true };
  let parsed: { content?: unknown; token?: unknown; fullReply?: unknown; error?: unknown };
  try {
    parsed = JSON.parse(ev.data);
  } catch {
    if (ev.event === 'error') return { error: ev.data || 'Stream error' };
    return ev.event === 'done' ? { done: true } : {};
  }
  if (ev.event === 'error' || typeof parsed.error === 'string') {
    return { error: typeof parsed.error === 'string' ? parsed.error : 'Stream error' };
  }
  const update: ChatUpdate = {};
  if (typeof parsed.fullReply === 'string') update.replace = parsed.fullReply;
  else if (typeof parsed.content === 'string') update.append = parsed.content;
  else if (typeof parsed.token === 'string') update.append = parsed.token;
  if (ev.event === 'done') update.done = true;
  return update;
}
