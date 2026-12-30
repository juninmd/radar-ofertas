const FILES: Record<string, string> = {
  "/icon.svg": "image/svg+xml",
  "/manifest.webmanifest": "application/manifest+json; charset=utf-8",
  "/og.png": "image/png",
  "/sw.js": "application/javascript; charset=utf-8",
  "/icons/icon-192.png": "image/png",
  "/icons/icon-512.png": "image/png",
  "/icons/icon-maskable-512.png": "image/png",
  "/icons/apple-touch-icon.png": "image/png",
};

/** Arquivos de identidade e PWA servidos de public/. Lista fechada: nenhum outro caminho chega ao disco. */
export function brandAsset(pathname: string): Response | null {
  if (!Object.hasOwn(FILES, pathname)) return null;
  const headers: Record<string, string> = {
    "content-type": FILES[pathname]!,
    "cache-control": pathname === "/sw.js" ? "no-cache" : "public, max-age=86400",
  };
  if (pathname === "/sw.js") headers["service-worker-allowed"] = "/";
  return new Response(Bun.file(new URL(`../public${pathname}`, import.meta.url)), { headers });
}
