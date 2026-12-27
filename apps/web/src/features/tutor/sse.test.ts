import { describe, expect, it } from 'vitest';
import { createSseParser, readSse } from './sse';

const feedAll = (chunks: string[]) => {
  const parser = createSseParser();
  return chunks.flatMap((c) => parser.feed(c));
};

describe('createSseParser', () => {
  it('parses several events in one chunk', () => {
    expect(
      feedAll(['event: delta\ndata: {"text":"a"}\n\nevent: delta\ndata: {"text":"b"}\n\n']),
    ).toEqual([
      { event: 'delta', data: '{"text":"a"}' },
      { event: 'delta', data: '{"text":"b"}' },
    ]);
  });

  it('waits for the blank line and joins chunks split mid-line and mid-event', () => {
    const parser = createSseParser();
    expect(parser.feed('eve')).toEqual([]);
    expect(parser.feed('nt: done\nda')).toEqual([]);
    expect(parser.feed('ta: {"id":')).toEqual([]);
    expect(parser.feed('1}\n')).toEqual([]);
    expect(parser.feed('\nevent: x\n')).toEqual([{ event: 'done', data: '{"id":1}' }]);
  });

  it('handles CRLF and CR line endings, including a CRLF split across chunks', () => {
    expect(feedAll(['event: a\r\ndata: 1\r', '\n\r', '\nevent: b\rdata: 2\r\rdata: 3'])).toEqual([
      { event: 'a', data: '1' },
      { event: 'b', data: '2' },
    ]);
  });

  it('joins multi-line data, ignores comments and other fields, defaults the event name', () => {
    expect(
      feedAll([': keep-alive\n\nid: 7\nretry: 100\ndata: line 1\ndata:line 2\ndata\n\n']),
    ).toEqual([{ event: 'message', data: 'line 1\nline 2\n' }]);
  });

  it('does not emit events without data', () => {
    expect(feedAll(['event: ping\n\n'])).toEqual([]);
  });
});

describe('readSse', () => {
  it('decodes a byte stream, including multi-byte characters split across chunks', async () => {
    const bytes = new TextEncoder().encode(
      'event: delta\ndata: {"text":"é→"}\n\nevent: done\ndata: x',
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split inside the multi-byte "é".
        const cut = bytes.indexOf(0xc3) + 1;
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    });
    const events = [];
    for await (const e of readSse(stream)) events.push(e);
    expect(events).toEqual([
      { event: 'delta', data: '{"text":"é→"}' },
      { event: 'done', data: 'x' },
    ]);
  });
});
