import { globalCache } from "./cache.ts";
import { ClickRepository } from "./clicks.ts";
import { config } from "./config.ts";
import { linkBesidePrice, networkBesidePrice } from "./affiliate/index.ts";
import { disclosure } from "./disclosure.ts";
import { DealRepository } from "./repositories.ts";
import { log } from "./log.ts";
import { SOURCE_LABEL } from "./telegram.ts";
import type { DealView } from "./db.ts";

const LINK_TTL_MS = 10 * 60_000;
const FALLBACK_TTL_MS = 30_000;
const fmt = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Só http(s) vira destino de redirecionamento ou imagem de prévia. */
export function httpUrl(u: string | null | undefined): string | null {
  try {
    const url = new URL(u ?? "");
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export interface DealPageDeps {
  deals?: Pick<DealRepository, "getById">;
  clicks?: Pick<ClickRepository, "record">;
  link?: (source: string, url: string) => Promise<string>;
}

const besidePriceUrl = async (source: string, url: string) => (await linkBesidePrice(source, url)).url;

/** GET /r/:id — resolve o link de afiliado da oferta, conta o clique e redireciona para a loja. */
export async function redirectToStore(dealId: number, deps: DealPageDeps = {}): Promise<Response> {
  const deal = (deps.deals ?? new DealRepository()).getById(dealId);
  const store = deal ? httpUrl(deal.url) : null;
  if (!deal || !store) return new Response("oferta não encontrada", { status: 404, headers: { "cache-control": "no-store" } });

  const key = `aff_${deal.id}`;
  let target = globalCache.get<string>(key);
  if (!target) {
    target = httpUrl(await (deps.link ?? besidePriceUrl)(deal.source, store)) ?? store;
    // Link sem afiliado (rede sem credencial ou falha transitória) só vale por pouco tempo.
    globalCache.set(key, target, target === store ? FALLBACK_TTL_MS : LINK_TTL_MS);
  }
  try {
    (deps.clicks ?? new ClickRepository()).record(deal.id, deal.source);
  } catch (e) {
    log.warn("clique não registrado", (e as Error).message); // o visitante segue para a loja
  }
  return new Response(null, { status: 302, headers: { location: target, "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

export function renderDealPage(d: DealView, origin: string, network = networkBesidePrice(d.source, d.url)): string {
  const notice = disclosure(network);
  const store = SOURCE_LABEL[d.source] ?? d.source;
  const pct = Math.round(d.discount_pct);
  const title = `${fmt(d.price)}${pct > 0 ? ` · -${pct}%` : ""} · ${d.title}`;
  const desc = `Oferta na ${store}. Preço médio ${fmt(d.avg_price)}, agora ${fmt(d.price)}.`;
  const base = config.publicBaseUrl || origin;
  const image = d.image_source !== "demo" ? httpUrl(d.image) : null;
  // Sem foto do produto, a prévia do WhatsApp/Telegram mostra a marca em vez de só texto.
  const preview = image ?? `${base}/og.png`;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#07080f">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(`${base}/d/${d.id}`)}"><meta property="og:image" content="${esc(preview)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">
<style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#07080f;color:#eef0ff;display:grid;place-items:center;min-height:100vh;min-height:100dvh;padding:max(16px,env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) max(16px,env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px))}main{max-width:420px;width:100%}img{width:100%;max-height:300px;object-fit:contain;border-radius:14px;background:#fff;aspect-ratio:4/3}h1{font-size:20px;text-wrap:balance}b.p{font-size:32px;color:#ff6a3d}a.b{display:flex;align-items:center;justify-content:center;min-height:48px;border-radius:12px;background:#ff6a3d;color:#1a0802;font-weight:700;text-decoration:none;margin-top:16px;transition:transform .2s cubic-bezier(.22,1,.36,1),filter .2s}a.b:hover{filter:brightness(1.06)}a.b:active{transform:scale(.97)}a.h{display:inline-flex;align-items:center;gap:10px;margin-bottom:16px;font-weight:800;text-decoration:none;color:inherit}a.h img{width:36px;height:36px;border-radius:9px;background:none;aspect-ratio:1}.n{font-size:13px;color:#a3a9d0;text-align:center;margin:10px 0 0}a.s{display:block;text-align:center;color:#a3a9d0;margin-top:12px}</style>
</head><body><main><a class="h" href="/"><img src="/icon.svg" alt="" width="36" height="36">Radar de Ofertas</a>${image ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer" decoding="async">` : ""}
<h1>${esc(d.title)}</h1><p><b class="p">${esc(fmt(d.price))}</b>${pct > 0 ? ` <span>-${pct}% vs preço médio</span>` : ""}</p>
<p>${esc(store)} · achado pelo Radar de Ofertas</p>
<a class="b" href="/r/${d.id}" rel="nofollow noopener">Ver na loja</a>${notice ? `<p class="n">${esc(notice)}</p>` : ""}<a class="s" href="/">Ver mais ofertas</a></main></body></html>`;
}

/** GET /d/:id — página da oferta com metas de prévia (og:) para WhatsApp, Telegram e afins. */
export function dealPage(dealId: number, origin: string, deals: Pick<DealRepository, "getById"> = new DealRepository()): Response {
  const deal = deals.getById(dealId);
  if (!deal) return new Response("oferta não encontrada", { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(renderDealPage(deal, origin), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}
