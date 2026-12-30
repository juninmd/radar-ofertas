import { clientIp, isAdminRequest } from "./adminAuth.ts";
import { brandAsset } from "./assets.ts";
import { config } from "./config.ts";
import { log } from "./log.ts";
import { isCycleRunning, runCrawlCycle } from "./pipeline.ts";
import { seasonTuning } from "./season.ts";
import { pollCallbacks } from "./telegram.ts";
import { DealService } from "./services.ts";
import { globalCache } from "./cache.ts";
import { getSearchQueries, addSearchQuery, removeSearchQuery } from "./db.ts";
import { parseLimit } from "./query.ts";
import { redirectToStore, dealPage } from "./dealPages.ts";
import { handleCommand } from "./alerts.ts";
import { SourceHealthRepository } from "./sourceHealth.ts";
import { ClickRepository } from "./clicks.ts";
import { createMcpHandler, loopbackApi, parseAllowedLogins } from "./mcp.ts";

const dealService = new DealService();
const VOTER_ID = /^[A-Za-z0-9_-]{8,64}$/;

// Simple in-memory rate limiter
const rateLimits = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_MAX = 100; // requests
const RATE_LIMIT_WINDOW = 60000; // 1 minute

const acceptsGzip = (req: Request) => /\bgzip\b/i.test(req.headers.get("accept-encoding") ?? "");
const encoder = new TextEncoder();

function gzipBody(body: string, contentType: string, req: Request, status = 200, extraHeaders: Record<string, string> = {}): Response {
  const raw = encoder.encode(body);
  const headers: Record<string, string> = { "content-type": contentType, ...extraHeaders };
  if (raw.byteLength >= 1024 && acceptsGzip(req)) {
    headers["content-encoding"] = "gzip";
    headers["vary"] = headers["vary"] ? `${headers["vary"]}, Accept-Encoding` : "Accept-Encoding";
    return new Response(Bun.gzipSync(raw), { status, headers });
  }
  return new Response(raw, { status, headers });
}

const json = (data: unknown, status = 200, extraHeaders: Record<string, string> = {}, req?: Request) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    ...extraHeaders,
  };
  const body = JSON.stringify(data);
  if (req) return gzipBody(body, "application/json; charset=utf-8", req, status, headers);
  return new Response(body, {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
};

const DASHBOARD_PATH = new URL("../public/index.html", import.meta.url);
let dashboardCache: { mtime: number; raw: Uint8Array; gz: Uint8Array } | null = null;

async function serveDashboard(req: Request): Promise<Response> {
  const file = Bun.file(DASHBOARD_PATH);
  const mtime = file.lastModified;
  if (!dashboardCache || dashboardCache.mtime !== mtime) {
    const raw = new Uint8Array(await file.arrayBuffer());
    dashboardCache = { mtime, raw, gz: Bun.gzipSync(raw) };
  }
  const headers: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache",
    vary: "Accept-Encoding",
  };
  if (acceptsGzip(req)) {
    headers["content-encoding"] = "gzip";
    return new Response(dashboardCache.gz, { headers });
  }
  return new Response(dashboardCache.raw, { headers });
}

export function startServer() {
  if (!process.env.ADMIN_TOKEN?.trim()) {
    log.warn("ADMIN_TOKEN não configurado: /api/crawl e /api/queries respondem 403");
  }
  // MCP somente leitura para o megabrain (auth GitHub). Sem a variável, /mcp não existe.
  const mcpHandler = createMcpHandler({
    allowedLogins: parseAllowedLogins(process.env.MCP_ALLOWED_GITHUB_LOGINS),
    api: loopbackApi(config.port),
  });
  const server = Bun.serve({
    port: config.port,
    idleTimeout: 60,
    async fetch(req) {
      const start = performance.now();
      const url = new URL(req.url);
      const { pathname } = url;
      const ip = clientIp(req.headers.get("x-forwarded-for"), server.requestIP(req)?.address);
      const asset = req.method === "GET" ? brandAsset(pathname) : null;

      // Rate Limiting Logic (health checks and static assets don't consume API quota)
      if (pathname !== "/health" && !asset) {
        const now = Date.now();
        let rl = rateLimits.get(ip);
        if (!rl || now > rl.resetTime) {
          rl = { count: 0, resetTime: now + RATE_LIMIT_WINDOW };
        }
        rl.count++;
        rateLimits.set(ip, rl);
        if (rateLimits.size > 1000) {
          for (const [k, v] of rateLimits) if (now > v.resetTime) rateLimits.delete(k);
        }

        if (rl.count > RATE_LIMIT_MAX) {
          log.warn(`Rate limit exceeded for IP: ${ip}`);
          return json({ error: "Too Many Requests" }, 429);
        }
      }

      // Handle CORS preflight
      if (req.method === "OPTIONS") {
        return new Response(null, {
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token",
          }
        });
      }

      let response: Response;

      try {
        const adminWrite =
          (pathname === "/api/crawl" && req.method === "POST") ||
          (pathname === "/api/queries" && (req.method === "POST" || req.method === "DELETE"));
        if (adminWrite && !process.env.ADMIN_TOKEN?.trim()) {
          response = json({ error: "Configure ADMIN_TOKEN no servidor para liberar esta ação" }, 403);
        }
        else if (adminWrite && !isAdminRequest(req)) {
          response = json({ error: "Token de admin inválido" }, 401);
        }
        else if (pathname === "/mcp" && mcpHandler) {
          response = await mcpHandler(req);
        }
        else if (pathname === "/health") {
          response = json({ ok: true, ts: Date.now() });
        }
        else if (pathname === "/api/system/metrics") {
          const mem = process.memoryUsage();
          response = json({
            uptime: process.uptime(),
            memory: {
              rss: Math.round(mem.rss / 1024 / 1024) + "MB",
              heapTotal: Math.round(mem.heapTotal / 1024 / 1024) + "MB",
              heapUsed: Math.round(mem.heapUsed / 1024 / 1024) + "MB",
            },
            cache: globalCache.getStats()
          });
        }
        else if (pathname === "/" || pathname === "/index.html") {
          response = await serveDashboard(req);
        }
        else if (asset) {
          response = asset;
        }
        else if (pathname === "/api/deals" && req.method === "GET") {
          const limit = parseLimit(url.searchParams.get("limit"), 50, 200);
          const cacheKey = `deals_${limit}`;
          
          let deals = globalCache.get<any[]>(cacheKey);
          if (!deals) {
            deals = dealService.getDashboardDeals(limit);
            globalCache.set(cacheKey, deals, 15000); // Cache for 15 seconds
          }
          
          response = json(deals, 200, { "cache-control": "no-cache" }, req);
        }
        else if (pathname === "/api/top" && req.method === "GET") {
          // melhores ofertas (1 por produto) da janela, por score — base do "Top do dia"
          const hours = Math.min(Math.max(Number(url.searchParams.get("hours")) || 24, 1), 24 * 30);
          const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
          const key = `top_${hours}_${limit}`;
          let top = globalCache.get<any[]>(key);
          if (!top) {
            top = dealService.getTopDeals(hours, limit);
            globalCache.set(key, top, 15000);
          }
          response = json(top, 200, { "cache-control": "no-cache" }, req);
        }
        else if (pathname === "/api/season" && req.method === "GET") {
          const t = seasonTuning();
          response = json({
            ...t.season,
            crawlIntervalMin: t.crawlIntervalMin,
            maxNotificationsPerCycle: t.maxNotificationsPerCycle,
            extraQueries: t.extraQueries,
            cycleRunning: isCycleRunning(),
          });
        }
        else if (pathname === "/api/feedback" && req.method === "POST") {
          const body = (await req.json().catch(() => null)) as { dealId?: number; vote?: number; voter?: string } | null;
          const dealId = Number(body?.dealId);
          const vote = body?.vote === 1 ? 1 : body?.vote === -1 ? -1 : null;
          if (!Number.isFinite(dealId) || vote === null) {
            response = json({ error: "dealId e vote (1|-1) obrigatórios" }, 400);
          } else {
            // Um voto por votante e oferta: id gerado pelo navegador, ou o IP quando ele não manda.
            const voter = typeof body?.voter === "string" && VOTER_ID.test(body.voter) ? `web:${body.voter}` : `ip:${ip}`;
            const ok = dealService.registerVote(dealId, vote, voter);
            response = json({ ok }, ok ? 200 : 404);
          }
        }
        else if (req.method === "GET" && /^\/r\/\d+$/.test(pathname)) {
          response = await redirectToStore(Number(pathname.slice(3)));
        }
        else if (req.method === "GET" && /^\/d\/\d+$/.test(pathname)) {
          response = dealPage(Number(pathname.slice(3)), url.origin);
        }
        else if (pathname === "/api/sources" && req.method === "GET") {
          response = json({ sources: new SourceHealthRepository().status(), clicks24h: new ClickRepository().bySource(24) });
        }
        else if (pathname === "/api/crawl" && req.method === "POST" && isCycleRunning()) {
          response = json({ error: "ciclo já em andamento" }, 409);
        }
        else if (pathname === "/api/crawl" && req.method === "POST") {
          const result = await runCrawlCycle();
          globalCache.clear();
          response = json(result);
        }
        else if (pathname === "/api/queries" && req.method === "GET") {
          response = json(getSearchQueries());
        }
        else if (pathname === "/api/queries" && req.method === "POST") {
          const body = (await req.json().catch(() => null)) as { query?: string } | null;
          const q = body?.query?.trim();
          if (!q) {
            response = json({ error: "O campo query é obrigatório" }, 400);
          } else {
            const added = addSearchQuery(q);
            response = json({ ok: added }, added ? 201 : 400);
          }
        }
        else if (pathname === "/api/queries" && req.method === "DELETE") {
          const body = (await req.json().catch(() => null)) as { query?: string } | null;
          const q = body?.query?.trim();
          if (!q) {
            response = json({ error: "O campo query é obrigatório" }, 400);
          } else {
            const removed = removeSearchQuery(q);
            response = json({ ok: removed }, removed ? 200 : 404);
          }
        }
        else {
          response = new Response("not found", { status: 404 });
        }
      } catch (err) {
        log.error(`API Error on ${pathname}:`, err);
        response = json({ error: "Internal Server Error" }, 500);
      }

      const duration = (performance.now() - start).toFixed(2);
      log.info(`HTTP ${req.method} ${pathname} - ${response.status} [${duration}ms] - IP: ${ip}`);
      
      return response;
    },
  });

  log.info(`🚀 Radar de Ofertas PRO Server via Bun em http://localhost:${server.port}`);

  // Long-polling dos botões 👍/👎 do Telegram -> feedback de recomendação.
  // Opt-in: evita conflito 409 com outros consumidores getUpdates (ex.: n8n).
  if (config.telegram.enabled && config.telegram.botToken && config.telegram.pollCallbacks) {
    const offsetRef = { offset: 0 };
    const poll = () =>
      pollCallbacks(
        (dealId, vote, voter) => dealService.registerVote(dealId, vote, voter),
        offsetRef,
        (chatId, text) => handleCommand(chatId, text),
      ).catch(
        (e) => log.debug("pollCallbacks erro", (e as Error).message),
      );
    setInterval(() => void poll(), 5000);
    log.info("Telegram callback poller ativo (5s)");
  }

  return server;
}
