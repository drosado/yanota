/**
 * The server side of the Model Context Protocol for a tools-only server: JSON-RPC 2.0 messages,
 * one per line (the stdio transport).
 */

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema of the arguments (type object). */
  inputSchema: Record<string, unknown>;
  /** Returns the text given to the model. A thrown error is reported to the model as a failed call. */
  call(args: Record<string, unknown>): Promise<string>;
}

interface Request {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type Response = { jsonrpc: '2.0'; id: string | number | null } & ({ result: unknown } | { error: { code: number; message: string } });

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

export class McpServer {
  constructor(
    private info: { name: string; version: string },
    private tools: Tool[],
    private instructions?: string,
  ) {}

  /** The reply to one line from the client, or null when the line is a notification. */
  async handleLine(line: string): Promise<string | null> {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return JSON.stringify(this.error(null, PARSE_ERROR, 'Parse error'));
    }
    const res = await this.handle(msg);
    return res ? JSON.stringify(res) : null;
  }

  private error(id: Response['id'], code: number, message: string): Response {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }

  private async handle(msg: unknown): Promise<Response | null> {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof (msg as Request).method !== 'string') {
      const id = (msg as Request | null)?.id;
      // A response from the client (we send no requests) needs no reply.
      if (msg && typeof msg === 'object' && ('result' in msg || 'error' in msg)) return null;
      return this.error(typeof id === 'string' || typeof id === 'number' ? id : null, INVALID_REQUEST, 'Invalid request');
    }
    const req = msg as Request;
    if (req.id === undefined) return null;
    const id = req.id;
    const ok = (result: unknown): Response => ({ jsonrpc: '2.0', id, result });
    switch (req.method) {
      case 'initialize': {
        const asked = req.params?.protocolVersion;
        const protocolVersion = typeof asked === 'string' && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return ok({ protocolVersion, capabilities: { tools: {} }, serverInfo: this.info, ...(this.instructions ? { instructions: this.instructions } : {}) });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: this.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, annotations: { readOnlyHint: true } })) });
      case 'tools/call': {
        const tool = this.tools.find((t) => t.name === req.params?.name);
        if (!tool) return this.error(id, INVALID_PARAMS, `Unknown tool: ${String(req.params?.name)}`);
        const args = req.params?.arguments;
        try {
          const text = await tool.call(args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {});
          return ok({ content: [{ type: 'text', text }] });
        } catch (e) {
          return ok({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
        }
      }
      default:
        return this.error(id, METHOD_NOT_FOUND, `Method not found: ${req.method}`);
    }
  }

  /** Serves the client on `input`/`output` until `input` ends. Requests are answered in arrival order. */
  async serve(input: AsyncIterable<string | Buffer>, write: (line: string) => void): Promise<void> {
    let buf = '';
    for await (const chunk of input) {
      buf += chunk.toString();
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const reply = await this.handleLine(line);
        if (reply) write(reply + '\n');
      }
    }
    const last = buf.trim();
    if (last) {
      const reply = await this.handleLine(last);
      if (reply) write(reply + '\n');
    }
  }
}
