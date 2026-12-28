import type { Database } from "bun:sqlite";

// Schema SQLite compartilhado. Toda conexão que consulta as tabelas precisa
// chamar ensureSchema() antes: não dá para depender do import de `db.ts` ter
// rodado antes, porque a ordem de avaliação dos módulos muda entre versões do
// Bun e entre execuções isoladas (ex.: `bun test` de um único arquivo).
export function ensureSchema(db: Database): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title       TEXT NOT NULL,
  url         TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'geral',
  image       TEXT,
  image_source TEXT DEFAULT 'unknown',
  query       TEXT NOT NULL DEFAULT '',
  first_seen  TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, external_id)
);

CREATE TABLE IF NOT EXISTS price_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price       REAL NOT NULL,
  captured_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_price_product ON price_history(product_id);
CREATE INDEX IF NOT EXISTS idx_price_product_captured ON price_history(product_id, captured_at DESC);
-- cobre o MIN(price) histórico por produto sem varrer o histórico inteiro
CREATE INDEX IF NOT EXISTS idx_price_product_price ON price_history(product_id, price);

CREATE TABLE IF NOT EXISTS deals (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id   INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price        REAL NOT NULL,
  list_price   REAL,
  avg_price    REAL NOT NULL,
  discount_pct REAL NOT NULL,
  zscore       REAL NOT NULL,
  score        REAL NOT NULL,
  reasons      TEXT NOT NULL DEFAULT '',
  ai_comment   TEXT,
  notified     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deals_created ON deals(created_at);

-- feedback do usuário (curtir/não curtir) p/ algoritmo de recomendação
CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id    INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  category   TEXT NOT NULL,
  keywords   TEXT NOT NULL DEFAULT '',
  vote       INTEGER NOT NULL, -- +1 curtir, -1 não curtir
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_cat ON feedback(category);

-- cliques no botão "Ir à loja" (rota /r/:id)
CREATE TABLE IF NOT EXISTS clicks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id    INTEGER NOT NULL,
  source     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clicks_created ON clicks(created_at);

-- resultado de cada coleta por loja (saúde das fontes)
CREATE TABLE IF NOT EXISTS crawl_runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT NOT NULL,
  items      INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_crawl_runs_source ON crawl_runs(source, id DESC);

-- alerta de preço-alvo pedido pelo Telegram
CREATE TABLE IF NOT EXISTS price_alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  target     REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  fired_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_chat ON price_alerts(chat_id);
CREATE INDEX IF NOT EXISTS idx_alerts_open ON price_alerts(fired_at);

-- posts nos canais extras (limite diário por canal); posted_at em ms
CREATE TABLE IF NOT EXISTS publish_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  channel   TEXT NOT NULL,
  posted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_publish_log_channel ON publish_log(channel, posted_at);

-- um resumo diário por horário (evita reenviar no ciclo seguinte)
CREATE TABLE IF NOT EXISTS digest_log (
  slot    TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

  // Migrações aditivas (bancos antigos): coluna nova só entra se faltar.
  addColumns(db, "products", {
    image_source: "TEXT DEFAULT 'unknown'",
    rating: "REAL",
    reviews: "INTEGER",
    sold_count: "INTEGER",
    best_seller_rank: "INTEGER",
    badges: "TEXT NOT NULL DEFAULT ''",
  });
  addColumns(db, "deals", { flags: "TEXT NOT NULL DEFAULT ''", list_price: "REAL" });
  // Valor lido na loja. NULL = gravado pelo parser antigo, único que PriceRepository.repairScale pode corrigir.
  addColumns(db, "price_history", { raw_price: "REAL" });
  // Um voto por votante e oferta; linhas antigas (voter NULL) ficam como estão.
  addColumns(db, "feedback", { voter: "TEXT" });
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_voter ON feedback(deal_id, voter) WHERE voter IS NOT NULL;");
  db.exec("CREATE INDEX IF NOT EXISTS idx_deals_product ON deals(product_id, created_at DESC);");
}

function addColumns(db: Database, table: string, cols: Record<string, string>): void {
  const have = new Set((db.query(`PRAGMA table_info(${table});`).all() as { name: string }[]).map((c) => c.name));
  for (const [name, def] of Object.entries(cols)) {
    if (have.has(name)) continue;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def};`);
    } catch (e) {
      console.log(`[DB] migração ${table}.${name} falhou:`, (e as Error).message);
    }
  }
}

// SELECT único da visão de oferta (dashboard, Telegram, API).
export const DEAL_SELECT = `SELECT d.id, d.product_id, p.external_id, p.title, p.url, p.source, p.category, p.image, p.image_source,
  d.price, d.list_price, d.avg_price, d.discount_pct, d.score, d.reasons, d.flags, d.ai_comment, d.created_at,
  p.rating, p.reviews, p.sold_count, p.best_seller_rank, p.badges,
  (SELECT MIN(price) FROM price_history WHERE product_id = p.id) min_price,
  (SELECT MAX(price) FROM price_history WHERE product_id = p.id) max_price,
  (SELECT COUNT(*) FROM price_history WHERE product_id = p.id) points
FROM deals d JOIN products p ON p.id = d.product_id`;
