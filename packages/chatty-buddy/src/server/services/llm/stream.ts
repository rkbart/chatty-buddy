import { createSSEParser } from '../../../sse.ts';

async function* readText(response: Response): AsyncGenerator<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No response body');
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/** Yields the `data` of each SSE event, buffered across network chunks. */
export async function* readSSEData(response: Response): AsyncGenerator<string> {
  const parser = createSSEParser();
  for await (const text of readText(response)) {
    for (const ev of parser.push(text)) yield ev.data;
  }
  for (const ev of parser.flush()) yield ev.data;
}

/** Yields each non-empty line of a newline-delimited (NDJSON) stream. */
export async function* readLines(response: Response): AsyncGenerator<string> {
  let buffer = '';
  for await (const text of readText(response)) {
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) if (line.trim()) yield line;
  }
  if (buffer.trim()) yield buffer;
}

/** JSON.parse that returns undefined instead of throwing (providers skip keep-alives and junk). */
export function tryJSON(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The API's own explanation (e.g. "model reached its end of life") instead of a bare status text. */
export async function errorDetail(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  const json = tryJSON(text);
  return String(json?.detail ?? json?.error?.message ?? json?.error ?? (text.slice(0, 300) || response.statusText));
}
