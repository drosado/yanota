import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { McpServer, PROTOCOL_VERSIONS, type Tool } from '../protocol';

const echo: Tool = {
  name: 'echo',
  description: 'Echoes its text',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  async call(args) {
    if (args.text === 'fail') throw new Error('it failed');
    return `echo: ${String(args.text)}`;
  },
};

const server = () => new McpServer({ name: 'test', version: '1' }, [echo], 'Be nice');
const ask = async (s: McpServer, msg: unknown) => {
  const reply = await s.handleLine(JSON.stringify(msg));
  return reply === null ? null : JSON.parse(reply);
};

describe('McpServer', () => {
  it('answers initialize with the requested protocol version when supported, else its latest', async () => {
    const s = server();
    expect(await ask(s, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' }, instructions: 'Be nice' },
    });
    const r = await ask(s, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    expect(r.result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
  });

  it('lists tools as read-only', async () => {
    const r = await ask(server(), { jsonrpc: '2.0', id: 'a', method: 'tools/list' });
    expect(r.result.tools).toEqual([{ name: 'echo', description: 'Echoes its text', inputSchema: echo.inputSchema, annotations: { readOnlyHint: true } }]);
  });

  it('calls a tool; its error becomes a failed result, an unknown tool a protocol error', async () => {
    const s = server();
    expect((await ask(s, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } })).result).toEqual({
      content: [{ type: 'text', text: 'echo: hi' }],
    });
    expect((await ask(s, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'fail' } } })).result).toEqual({
      content: [{ type: 'text', text: 'it failed' }],
      isError: true,
    });
    expect((await ask(s, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } })).error.code).toBe(-32602);
  });

  it('answers ping and unknown methods; ignores notifications and client responses', async () => {
    const s = server();
    expect(await ask(s, { jsonrpc: '2.0', id: 1, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    expect((await ask(s, { jsonrpc: '2.0', id: 2, method: 'resources/list' })).error.code).toBe(-32601);
    expect(await ask(s, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await ask(s, { jsonrpc: '2.0', id: 9, result: {} })).toBeNull();
    expect((await ask(s, [1, 2])).error.code).toBe(-32600);
    expect(JSON.parse((await s.handleLine('{not json'))!).error.code).toBe(-32700);
  });

  it('serves newline-delimited messages split across chunks, in order', async () => {
    const lines = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'héllo ✓' } } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    ].join('\n') + '\n';
    const chunks = [lines.slice(0, 17), lines.slice(17, 90), lines.slice(90)];
    const out: string[] = [];
    await server().serve(Readable.from(chunks), (l) => out.push(l));
    expect(out.map((l) => JSON.parse(l).id)).toEqual([1, 2]);
    expect(out.every((l) => l.endsWith('\n'))).toBe(true);
    expect(JSON.parse(out[0]).result.content[0].text).toBe('echo: héllo ✓');
  });

  it('answers a last message that has no trailing newline', async () => {
    const out: string[] = [];
    await server().serve(Readable.from([JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })]), (l) => out.push(l));
    expect(out.map((l) => JSON.parse(l).id)).toEqual([3]);
  });
});
