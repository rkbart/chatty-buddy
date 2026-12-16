import { describe, it, expect } from 'vitest';
import { createSSEParser, interpretChatEvent } from '../src/sse.ts';

describe('createSSEParser', () => {
  it('reassembles a frame split across chunks', () => {
    const p = createSSEParser();
    expect(p.push('data: {"cont')).toEqual([]);
    expect(p.push('ent":"Hi"}\n')).toEqual([]);
    expect(p.push('\n')).toEqual([{ event: undefined, data: '{"content":"Hi"}' }]);
  });

  it('returns multiple events from one chunk', () => {
    const p = createSSEParser();
    const evs = p.push('data: {"content":"a"}\n\ndata: {"content":"b"}\n\ndata: [DONE]\n\n');
    expect(evs.map((e) => e.data)).toEqual(['{"content":"a"}', '{"content":"b"}', '[DONE]']);
  });

  it('handles \\r\\n line endings, including a \\r\\n split across chunks', () => {
    const p = createSSEParser();
    expect(p.push('event: token\r\ndata: {"token":"x"}\r')).toEqual([]);
    expect(p.push('\n\r\n')).toEqual([{ event: 'token', data: '{"token":"x"}' }]);
  });

  it('joins multi-line data and flushes an unterminated final frame', () => {
    const p = createSSEParser();
    expect(p.push('data: line1\ndata: line2')).toEqual([]);
    expect(p.flush()).toEqual([{ event: undefined, data: 'line1\nline2' }]);
  });

  it('keeps multibyte text intact when decoded with stream: true', () => {
    const bytes = new TextEncoder().encode('data: {"content":"héllo 👋"}\n\n');
    const decoder = new TextDecoder();
    const p = createSSEParser();
    const evs = [...p.push(decoder.decode(bytes.slice(0, 20), { stream: true })), ...p.push(decoder.decode(bytes.slice(20), { stream: true }))];
    expect(interpretChatEvent(evs[0]!)).toEqual({ append: 'héllo 👋' });
  });
});

describe('interpretChatEvent', () => {
  it('handles [DONE]', () => {
    expect(interpretChatEvent({ data: '[DONE]' })).toEqual({ done: true });
  });

  it('accepts { content } and { token }', () => {
    expect(interpretChatEvent({ data: '{"content":"a"}' })).toEqual({ append: 'a' });
    expect(interpretChatEvent({ event: 'token', data: '{"token":"b"}' })).toEqual({ append: 'b' });
  });

  it('handles event: done with { fullReply }', () => {
    expect(interpretChatEvent({ event: 'done', data: '{"fullReply":"all"}' })).toEqual({ done: true, replace: 'all' });
  });

  it('ignores invalid JSON', () => {
    expect(interpretChatEvent({ data: 'nope' })).toEqual({});
  });
});

describe('interpretChatEvent errors', () => {
  it('surfaces event: error', () => {
    expect(interpretChatEvent({ event: 'error', data: '{"error":"The model failed"}' })).toEqual({ error: 'The model failed' });
  });
});
