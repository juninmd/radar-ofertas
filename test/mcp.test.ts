import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createGithubVerifier, createMcpHandler, parseAllowedLogins } from "../src/mcp.ts";

const githubFetch = mock(async (_url: string, init?: RequestInit) => {
  const auth = new Headers(init?.headers).get("authorization");
  if (auth === "Bearer good") return Response.json({ login: "JuninMD" });
  if (auth === "Bearer other") return Response.json({ login: "intruso" });
  return new Response("{}", { status: 401 });
});
const api = mock(async (path: string) => ({ path }));

let server: ReturnType<typeof Bun.serve>;
let url: URL;

beforeAll(() => {
  const handler = createMcpHandler({ allowedLogins: parseAllowedLogins("juninmd"), api, fetchImpl: githubFetch });
  server = Bun.serve({ port: 0, fetch: (req) => handler!(req) });
  url = new URL(`http://127.0.0.1:${server.port}/mcp`);
});
afterAll(() => server.stop(true));

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  return client;
}

describe("radar-ofertas MCP", () => {
  it("is disabled without allowed logins", () => {
    expect(createMcpHandler({ allowedLogins: parseAllowedLogins(""), api })).toBeNull();
  });

  it("rejects missing, invalid and non-allowlisted tokens", async () => {
    const none = await fetch(url, { method: "POST", body: "{}" });
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain("Bearer");
    for (const token of ["bad", "other"]) {
      const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: "{}" });
      expect(res.status).toBe(401);
    }
  });

  it("exposes only read-only tools backed by the REST API", async () => {
    const client = await connect("good");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "list_deals",
      "list_search_queries",
      "season_status",
      "system_metrics",
      "top_deals",
    ]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    const res = await client.callTool({ name: "top_deals", arguments: { hours: 48, limit: 5 } });
    expect(api).toHaveBeenLastCalledWith("/api/top?hours=48&limit=5");
    expect(JSON.stringify(res.content)).toContain("/api/top");
    const bad = await client.callTool({ name: "list_deals", arguments: { limit: 9999 } });
    expect(bad.isError).toBe(true);
    await client.close();
  });

  it("caches GitHub validation and fails closed", async () => {
    const fetchImpl = mock(async () => Response.json({ login: "juninmd" }));
    const loginFor = createGithubVerifier(new Set(["juninmd"]), fetchImpl);
    expect(await loginFor("t")).toBe("juninmd");
    expect(await loginFor("t")).toBe("juninmd");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const offline = createGithubVerifier(new Set(["juninmd"]), async () => {
      throw new Error("offline");
    });
    expect(await offline("t")).toBeNull();
  });

  it("bounds the token cache even with fresh unique tokens", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return Response.json({ login: "juninmd" });
    };
    const loginFor = createGithubVerifier(new Set(["juninmd"]), fetchImpl, () => 1_000);
    await loginFor("tok-0");
    for (let i = 1; i <= 1024; i++) await loginFor(`tok-${i}`);
    expect(calls).toBe(1025);
    // o mais antigo foi evictado: valida de novo em vez de crescer sem teto
    await loginFor("tok-0");
    expect(calls).toBe(1026);
    // token recente continua em cache
    await loginFor("tok-1024");
    expect(calls).toBe(1026);
  });
});
