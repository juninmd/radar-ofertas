import { createHash } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

/**
 * Endpoint MCP (Streamable HTTP, stateless) do radar-ofertas para o megabrain.
 *
 * Auth (contrato juninmd/megabrain docs/mcp-auth.md): `Authorization: Bearer <token GitHub>`,
 * validado em GET api.github.com/user; só logins de MCP_ALLOWED_GITHUB_LOGINS passam.
 * Tools SOMENTE LEITURA, camada fina sobre a API pública do próprio servidor.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type ApiGet = (path: string) => Promise<unknown>;

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const MAX_TEXT = 60_000;
const OK_TTL_MS = 5 * 60_000;
const DENY_TTL_MS = 60_000;
const MAX_VERIFIER_CACHE = 1024;

export function parseAllowedLogins(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function createGithubVerifier(
  allowed: Set<string>,
  fetchImpl: FetchLike = fetch,
  now: () => number = Date.now,
) {
  const cache = new Map<string, { until: number; login: string | null }>();
  return async (token: string): Promise<string | null> => {
    if (!token || allowed.size === 0) return null;
    const key = createHash("sha256").update(token).digest("hex");
    const t = now();
    const hit = cache.get(key);
    if (hit && hit.until > t) return hit.login;
    let login: string | null = null;
    try {
      const res = await fetchImpl("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "radar-ofertas-mcp",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { login?: unknown };
        if (typeof body.login === "string" && allowed.has(body.login.toLowerCase())) login = body.login;
      }
    } catch {
      login = null;
    }
    cache.set(key, { until: t + (login ? OK_TTL_MS : DENY_TTL_MS), login });
    if (cache.size > MAX_VERIFIER_CACHE) {
      for (const [k, v] of cache) if (v.until <= t) cache.delete(k);
      // Tokens novos (ainda dentro do TTL) não podem crescer o cache sem teto.
      while (cache.size > MAX_VERIFIER_CACHE) cache.delete(cache.keys().next().value as string);
    }
    return login;
  };
}

export function loopbackApi(port: number, fetchImpl: FetchLike = fetch): ApiGet {
  return async (path) => {
    const res = await fetchImpl(`http://127.0.0.1:${port}${path}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
    return body;
  };
}

function asText(data: unknown) {
  let text = JSON.stringify(data, null, 1);
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n…[truncado]`;
  return { content: [{ type: "text" as const, text }] };
}

export function buildMcpServer(api: ApiGet): McpServer {
  const server = new McpServer({ name: "radar-ofertas", version: "1.0.0" });

  server.registerTool(
    "list_deals",
    {
      title: "Ofertas recentes",
      description: "Ofertas mais recentes do painel (com preço, desconto real e loja).",
      inputSchema: { limit: z.number().int().min(1).max(200).optional() },
      annotations: READ_ONLY,
    },
    async ({ limit }) => asText(await api(`/api/deals?limit=${limit ?? 30}`)),
  );

  server.registerTool(
    "top_deals",
    {
      title: "Top ofertas",
      description: "Melhores ofertas (1 por produto) numa janela de horas, ordenadas por score.",
      inputSchema: {
        hours: z.number().int().min(1).max(720).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ hours, limit }) => asText(await api(`/api/top?hours=${hours ?? 24}&limit=${limit ?? 20}`)),
  );

  server.registerTool(
    "season_status",
    {
      title: "Temporada e crawler",
      description: "Temporada de compras atual (ex.: Black Friday), intervalo do crawler e se um ciclo está rodando.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => asText(await api("/api/season")),
  );

  server.registerTool(
    "list_search_queries",
    {
      title: "Buscas monitoradas",
      description: "Termos de busca que o crawler monitora.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => asText(await api("/api/queries")),
  );

  server.registerTool(
    "system_metrics",
    {
      title: "Métricas",
      description: "Uptime, memória e estatísticas de cache do servidor.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => asText(await api("/api/system/metrics")),
  );

  return server;
}

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/** Handler de /mcp para o Bun.serve. Retorna null se o MCP estiver desligado. */
export function createMcpHandler(opts: {
  allowedLogins: Set<string>;
  api: ApiGet;
  fetchImpl?: FetchLike;
}): ((req: Request) => Promise<Response>) | null {
  if (opts.allowedLogins.size === 0) return null;
  const loginFor = createGithubVerifier(opts.allowedLogins, opts.fetchImpl);
  return async (req) => {
    const header = req.headers.get("authorization") ?? "";
    const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    if (!(await loginFor(token)))
      return rpcError(401, "GitHub authentication required", {
        "WWW-Authenticate": 'Bearer realm="radar-ofertas-mcp"',
      });
    if (req.method !== "POST") return rpcError(405, "Method not allowed.", { Allow: "POST" });
    const server = buildMcpServer(opts.api);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void server.close();
    }
  };
}
