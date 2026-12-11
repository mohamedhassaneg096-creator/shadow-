import crypto from 'node:crypto';
import http from 'node:http';
import type {
  AgentId,
  AgentStatusRecord,
  AppSettings,
  HardwareInfo,
  McpServerState,
  ReferenceStyleSpec,
  StudioStoreSnapshot,
  ToolsStoreData,
  VideoProductionProject,
} from './types';

interface SseClient {
  id: string;
  res: http.ServerResponse;
  agentHint: AgentId | null;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpRuntimeContext {
  getToolsData: () => ToolsStoreData;
  getHardware: () => Promise<HardwareInfo>;
  getSettings: () => Promise<AppSettings>;
  getStudioSnapshot: () => StudioStoreSnapshot;
  upsertStyleTrackFromAgent: (input: {
    id?: string;
    name: string;
    description: string;
    style: ReferenceStyleSpec;
  }) => StudioStoreSnapshot;
  updateVideoProjectFromAgent: (
    projectId: string,
    patch: Partial<VideoProductionProject>
  ) => StudioStoreSnapshot;
  onStateChanged: (state: McpServerState) => void;
}

const AGENT_DEFS: Array<{ id: AgentId; name: string }> = [
  { id: 'manus', name: 'Manus' },
  { id: 'claude_code', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'opencode', name: 'OpenCode' },
  { id: 'other', name: 'وكيل آخر' },
];

export class LocalMcpServer {
  private server: http.Server | null = null;
  private sseClients = new Map<string, SseClient>();
  private token: string;
  private port: number;
  private running = false;
  private error: string | null = null;
  private agents: Map<AgentId, AgentStatusRecord>;
  private ctx: McpRuntimeContext;

  constructor(token: string, preferredPort: number, ctx: McpRuntimeContext) {
    this.token = token;
    this.port = preferredPort;
    this.ctx = ctx;
    this.agents = new Map();
    for (const def of AGENT_DEFS) {
      this.agents.set(def.id, {
        id: def.id,
        name: def.name,
        connected: false,
        supportsVision: false,
        lastSeenAt: null,
        lastMethod: null,
        clientName: null,
        callCount: 0,
      });
    }
  }

  public getState(): McpServerState {
    return {
      running: this.running,
      host: '127.0.0.1',
      port: this.port,
      token: this.token,
      error: this.error,
      agents: AGENT_DEFS.map((d) => ({ ...this.agents.get(d.id)! })),
    };
  }

  public setToken(newToken: string): void {
    this.token = newToken;
    this.ctx.onStateChanged(this.getState());
  }

  public async start(): Promise<McpServerState> {
    if (this.server) {
      return this.getState();
    }

    const listenOn = (portToTry: number): Promise<number> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRequest(req, res);
        });

        srv.once('error', (err: NodeJS.ErrnoException) => {
          srv.close();
          reject(err);
        });

        srv.listen(portToTry, '127.0.0.1', () => {
          const addr = srv.address();
          const boundPort =
            addr && typeof addr === 'object' ? addr.port : portToTry;
          this.server = srv;
          resolve(boundPort);
        });
      });

    try {
      this.port = await listenOn(this.port);
      this.running = true;
      this.error = null;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE' && this.port !== 0) {
        try {
          this.port = await listenOn(0);
          this.running = true;
          this.error = null;
        } catch (fallbackErr) {
          this.running = false;
          this.error =
            fallbackErr instanceof Error
              ? fallbackErr.message
              : 'تعذر تشغيل خادم MCP المحلي';
        }
      } else {
        this.running = false;
        this.error =
          err instanceof Error ? err.message : 'تعذر تشغيل خادم MCP المحلي';
      }
    }

    this.ctx.onStateChanged(this.getState());
    return this.getState();
  }

  public stop(): void {
    for (const client of this.sseClients.values()) {
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.running = false;
  }

  private verifyToken(req: http.IncomingMessage): boolean {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) {
      return false;
    }
    const supplied = auth.slice('Bearer '.length).trim();
    const expectedBuf = Buffer.from(this.token, 'utf8');
    const suppliedBuf = Buffer.from(supplied, 'utf8');
    if (expectedBuf.length !== suppliedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, suppliedBuf);
  }

  private resolveAgentId(
    urlObj: URL,
    req: http.IncomingMessage,
    rpcParams?: Record<string, unknown>
  ): { id: AgentId; clientName: string | null } {
    const queryAgent = urlObj.searchParams.get('agent')?.toLowerCase().trim();
    const headerAgent =
      typeof req.headers['x-videostudio-agent'] === 'string'
        ? req.headers['x-videostudio-agent'].toLowerCase().trim()
        : undefined;

    const clientInfo = rpcParams?.clientInfo as { name?: unknown } | undefined;
    const rawClientName =
      typeof clientInfo?.name === 'string' ? clientInfo.name.trim() : null;

    const hint = queryAgent || headerAgent || rawClientName?.toLowerCase() || '';

    if (hint === 'manus' || hint.includes('manus')) {
      return { id: 'manus', clientName: rawClientName };
    }
    if (hint === 'claude_code' || hint.includes('claude')) {
      return { id: 'claude_code', clientName: rawClientName };
    }
    if (hint === 'codex' || hint.includes('codex')) {
      return { id: 'codex', clientName: rawClientName };
    }
    if (hint === 'opencode' || hint.includes('opencode')) {
      return { id: 'opencode', clientName: rawClientName };
    }
    return { id: 'other', clientName: rawClientName };
  }

  private recordAgentCall(
    agentId: AgentId,
    method: string,
    clientName: string | null,
    supportsVision?: boolean
  ): void {
    const current = this.agents.get(agentId);
    if (!current) return;

    this.agents.set(agentId, {
      ...current,
      connected: true,
      supportsVision:
        typeof supportsVision === 'boolean'
          ? supportsVision
          : current.supportsVision,
      lastSeenAt: new Date().toISOString(),
      lastMethod: method,
      clientName: clientName || current.clientName,
      callCount: current.callCount + 1,
    });

    this.ctx.onStateChanged(this.getState());
  }

  private readJsonBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const maxBytes = 2 * 1024 * 1024;

      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          reject(new Error('PAYLOAD_TOO_LARGE'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });

      req.on('error', (err) => reject(err));
    });
  }

  private async handleRpc(
    rpc: JsonRpcRequest,
    agentId: AgentId,
    clientName: string | null
  ): Promise<Record<string, unknown> | null> {
    const method = rpc.method || '';
    const id = rpc.id ?? null;

    if (method === 'notifications/initialized' || id === null) {
      this.recordAgentCall(agentId, method || 'notification', clientName);
      return null;
    }

    if (method === 'initialize') {
      const caps = (rpc.params?.capabilities ?? {}) as Record<string, unknown>;
      const declaredVision = Boolean(caps.vision);
      this.recordAgentCall(agentId, method, clientName, declaredVision || undefined);

      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'VideoStudio',
            version: '0.1.0',
          },
        },
      };
    }

    if (method === 'ping') {
      this.recordAgentCall(agentId, method, clientName);
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      this.recordAgentCall(agentId, method, clientName);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'videostudio_ping',
              description:
                'Verify connection with VideoStudio local MCP server and optionally report vision support.',
              inputSchema: {
                type: 'object',
                properties: {
                  supportsVision: {
                    type: 'boolean',
                    description: 'Set true if this connected agent model can inspect images.',
                  },
                },
              },
            },
            {
              name: 'videostudio_get_environment',
              description:
                'Get detected local tools (FFmpeg, Python, Whisper, etc.) and hardware info without secrets.',
              inputSchema: {
                type: 'object',
                properties: {},
              },
            },
            {
              name: 'videostudio_get_settings',
              description:
                'Get current performance mode, CPU threads, GPU acceleration, and selected Whisper model.',
              inputSchema: {
                type: 'object',
                properties: {},
              },
            },
            {
              name: 'videostudio_get_studio',
              description:
                'Get Style Reference Tracks (visual guidelines, characters, backgrounds, palette, HUD coordinates, forbidden rules) and Video Production Projects.',
              inputSchema: {
                type: 'object',
                properties: {},
              },
            },
            {
              name: 'videostudio_upsert_style_track',
              description:
                'Create or update a Reference Style Track in VideoStudio based on analyzed reference videos or guidelines.',
              inputSchema: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Optional existing track ID to update.' },
                  name: { type: 'string', description: 'Style track name.' },
                  description: { type: 'string', description: 'Short track summary.' },
                  style: { type: 'object', description: 'Structured ReferenceStyleSpec JSON object.' },
                },
                required: ['name', 'style'],
              },
            },
            {
              name: 'videostudio_update_video_project',
              description:
                'Update a Video Production Project inside VideoStudio (scriptText, titleSuggestions, selectedTitle, words, scenes, currentStage).',
              inputSchema: {
                type: 'object',
                properties: {
                  projectId: { type: 'string' },
                  patch: { type: 'object' },
                },
                required: ['projectId', 'patch'],
              },
            },
          ],
        },
      };
    }

    if (method === 'resources/list') {
      this.recordAgentCall(agentId, method, clientName);
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    }

    if (method === 'prompts/list') {
      this.recordAgentCall(agentId, method, clientName);
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (method === 'tools/call') {
      const toolName =
        typeof rpc.params?.name === 'string' ? rpc.params.name : '';
      const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;

      if (toolName === 'videostudio_ping') {
        const supportsVision =
          typeof args.supportsVision === 'boolean' ? args.supportsVision : undefined;
        this.recordAgentCall(agentId, `tools/call:${toolName}`, clientName, supportsVision);

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  app: 'VideoStudio',
                  agent: agentId,
                  supportsVision: Boolean(supportsVision),
                  timestamp: new Date().toISOString(),
                }),
              },
            ],
          },
        };
      }

      this.recordAgentCall(agentId, `tools/call:${toolName}`, clientName);

      if (toolName === 'videostudio_get_environment') {
        const [hardware, toolsData] = await Promise.all([
          this.ctx.getHardware(),
          Promise.resolve(this.ctx.getToolsData()),
        ]);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ hardware, tools: toolsData.tools }, null, 2),
              },
            ],
          },
        };
      }

      if (toolName === 'videostudio_get_settings') {
        const settings = await this.ctx.getSettings();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(settings, null, 2),
              },
            ],
          },
        };
      }

      if (toolName === 'videostudio_get_studio') {
        const snap = this.ctx.getStudioSnapshot();
        const sanitizedTracks = snap.tracks.map((t) => ({
          ...t,
          referenceVideo: t.referenceVideo
            ? {
                ...t.referenceVideo,
                frames: t.referenceVideo.frames.map((f) => ({
                  index: f.index,
                  timestampSec: f.timestampSec,
                  filePath: f.filePath,
                })),
              }
            : null,
        }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    activeTrackId: snap.activeTrackId,
                    activeProjectId: snap.activeProjectId,
                    tracks: sanitizedTracks,
                    projects: snap.projects,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }

      if (toolName === 'videostudio_upsert_style_track') {
        const name = typeof args.name === 'string' ? args.name : 'مسار أسلوب من الوكيل';
        const description = typeof args.description === 'string' ? args.description : '';
        const id = typeof args.id === 'string' ? args.id : undefined;
        const style = args.style as ReferenceStyleSpec | undefined;
        if (!style || typeof style !== 'object') {
          return {
            jsonrpc: '2.0',
            id: rpc.id ?? null,
            error: { code: -32602, message: 'style object is required' },
          };
        }
        const nextSnap = this.ctx.upsertStyleTrackFromAgent({
          id,
          name,
          description,
          style,
        });
        return {
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  activeTrackId: nextSnap.activeTrackId,
                  tracksCount: nextSnap.tracks.length,
                }),
              },
            ],
          },
        };
      }

      if (toolName === 'videostudio_update_video_project') {
        const projectId = typeof args.projectId === 'string' ? args.projectId : '';
        const patch = args.patch as Partial<VideoProductionProject> | undefined;
        if (!projectId || !patch || typeof patch !== 'object') {
          return {
            jsonrpc: '2.0',
            id: rpc.id ?? null,
            error: { code: -32602, message: 'projectId and patch object are required' },
          };
        }
        try {
          const nextSnap = this.ctx.updateVideoProjectFromAgent(projectId, patch);
          return {
            jsonrpc: '2.0',
            id: rpc.id ?? null,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    projectId,
                    projectsCount: nextSnap.projects.length,
                  }),
                },
              ],
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id: rpc.id ?? null,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : 'Failed to update project',
            },
          };
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Unknown tool: ${toolName}`,
        },
      };
    }

    this.recordAgentCall(agentId, method || 'unknown', clientName);
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);

    if (!this.verifyToken(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized: invalid or missing Bearer token' },
        })
      );
      return;
    }

    // Legacy SSE endpoint
    if (urlObj.pathname === '/sse' && req.method === 'GET') {
      const sessionId = crypto.randomUUID();
      const agentHint = this.resolveAgentId(urlObj, req).id;

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      this.sseClients.set(sessionId, { id: sessionId, res, agentHint });
      res.write(
        `event: endpoint\ndata: /messages?sessionId=${sessionId}&agent=${agentHint}\n\n`
      );

      req.on('close', () => {
        this.sseClients.delete(sessionId);
      });
      return;
    }

    if (urlObj.pathname === '/messages' && req.method === 'POST') {
      const sessionId = urlObj.searchParams.get('sessionId') || '';
      const client = this.sseClients.get(sessionId);
      if (!client) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unknown SSE sessionId' }));
        return;
      }

      try {
        const bodyStr = await this.readJsonBody(req);
        const rpc = JSON.parse(bodyStr) as JsonRpcRequest;
        const resolved = this.resolveAgentId(urlObj, req, rpc.params);
        const agentId = client.agentHint || resolved.id;
        const responseObj = await this.handleRpc(rpc, agentId, resolved.clientName);
        if (responseObj) {
          client.res.write(`event: message\ndata: ${JSON.stringify(responseObj)}\n\n`);
        }
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ accepted: true }));
      } catch (err) {
        const status = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON-RPC payload' }));
      }
      return;
    }

    // Streamable HTTP MCP endpoint (/mcp)
    if (urlObj.pathname === '/mcp') {
      if (req.method === 'DELETE') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ closed: true }));
        return;
      }

      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            name: 'VideoStudio MCP',
            transport: 'streamable-http',
            status: 'ready',
          })
        );
        return;
      }

      if (req.method === 'POST') {
        try {
          const bodyStr = await this.readJsonBody(req);
          const payload = JSON.parse(bodyStr) as JsonRpcRequest | JsonRpcRequest[];

          if (Array.isArray(payload)) {
            const responses: Record<string, unknown>[] = [];
            for (const item of payload) {
              const resolved = this.resolveAgentId(urlObj, req, item.params);
              const reply = await this.handleRpc(item, resolved.id, resolved.clientName);
              if (reply) responses.push(reply);
            }
            if (responses.length === 0) {
              res.writeHead(202);
              res.end();
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(responses));
            return;
          }

          const resolved = this.resolveAgentId(urlObj, req, payload.params);
          const reply = await this.handleRpc(payload, resolved.id, resolved.clientName);
          if (!reply) {
            res.writeHead(202);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(reply));
        } catch (err) {
          const status = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32700, message: 'Parse error' },
            })
          );
        }
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  }
}

export function buildAgentSetupText(
  agentId: AgentId,
  state: McpServerState
): string {
  const url = `http://${state.host}:${state.port}/mcp?agent=${agentId}`;
  const sseUrl = `http://${state.host}:${state.port}/sse?agent=${agentId}`;
  const authHeader = `Bearer ${state.token}`;

  switch (agentId) {
    case 'claude_code':
      return [
        '# Claude Code — أمر الإضافة المباشر أو ملف .mcp.json',
        `claude mcp add --transport http videostudio "${url}" --header "Authorization: ${authHeader}"`,
        '',
        JSON.stringify(
          {
            mcpServers: {
              videostudio: {
                type: 'http',
                url,
                headers: {
                  Authorization: authHeader,
                },
              },
            },
          },
          null,
          2
        ),
      ].join('\n');

    case 'codex':
      return [
        '# Codex (~/.codex/config.toml)',
        '[mcp_servers.videostudio]',
        `url = "${url}"`,
        `http_headers = { Authorization = "${authHeader}" }`,
      ].join('\n');

    case 'opencode':
      return JSON.stringify(
        {
          mcp: {
            videostudio: {
              type: 'remote',
              url,
              headers: {
                Authorization: authHeader,
              },
            },
          },
        },
        null,
        2
      );

    case 'manus':
      return JSON.stringify(
        {
          name: 'VideoStudio',
          transport: 'http',
          url,
          sse_fallback_url: sseUrl,
          headers: {
            Authorization: authHeader,
          },
        },
        null,
        2
      );

    case 'other':
      return JSON.stringify(
        {
          mcpServers: {
            videostudio: {
              url,
              sseUrl,
              headers: {
                Authorization: authHeader,
              },
            },
          },
        },
        null,
        2
      );
  }
}
