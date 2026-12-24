import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Catalog } from '../shared/types.js';
import type { Database as DbInstance } from 'better-sqlite3';

const require = createRequire(import.meta.url);

export type Db = DbInstance;

type DbConstructor = new (filename: string, options?: any) => Db;

let Database: DbConstructor | null = null;
try {
  Database = require('better-sqlite3');
} catch {}

const here = path.dirname(fileURLToPath(import.meta.url));
const catalogFile = path.join(here, 'data', 'catalog.json');
const catalogSource = here.includes('dist-server') ? path.join(here, '..', '..', 'server', 'data', 'catalog.json') : catalogFile;

const AVAILABLE_CAP = 5;

const schema = `
CREATE TABLE IF NOT EXISTS categories (slug TEXT PRIMARY KEY, title TEXT NOT NULL, sort INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price > 0),
  description TEXT NOT NULL, sizes TEXT NOT NULL, colors TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock (
  product_id INTEGER NOT NULL REFERENCES products(id), color_index INTEGER NOT NULL, size_index INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (product_id, color_index, size_index)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending','verifying','paid','failed','expired','cancelled')),
  total INTEGER NOT NULL, name TEXT NOT NULL, mobile TEXT NOT NULL, postal_code TEXT NOT NULL, address TEXT NOT NULL,
  gateway TEXT NOT NULL, authority TEXT UNIQUE, ref_id TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL, color_index INTEGER NOT NULL,
  size_index INTEGER NOT NULL, quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, mobile TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, expires_at);
`;

interface SeedProduct {
  id: number; category: string; name: string; price: number; description: string; sizes: string[];
  colors: unknown[]; stock: number[][];
}

export function openDb(file: string): Db | null {
  const dbConstructor = Database;
  if (!dbConstructor) return null;
  try {
    if (file !== ':memory:') {
      try { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); } catch {}
    }
    const db = new dbConstructor(file);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(schema);
    seedIfEmpty(db);
    return db;
  } catch {
    return null;
  }
}

function seedIfEmpty(db: Db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number };
  if (n > 0) return;
  const data = JSON.parse(fs.readFileSync(catalogSource, 'utf8')) as { categories: { slug: string; title: string }[]; products: SeedProduct[] };
  const insC = db.prepare('INSERT INTO categories VALUES (?,?,?)');
  const insP = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?)');
  const insS = db.prepare('INSERT INTO stock VALUES (?,?,?,?)');
  db.transaction(() => {
    data.categories.forEach((c, i) => insC.run(c.slug, c.title, i));
    for (const p of data.products) {
      insP.run(p.id, p.category, p.name, p.price, p.description, JSON.stringify(p.sizes), JSON.stringify(p.colors));
      p.stock.forEach((row, ci) => row.forEach((q, si) => insS.run(p.id, ci, si, q)));
    }
  })();
}

export function loadCatalogFromJson(): Catalog {
  const data = JSON.parse(fs.readFileSync(catalogSource, 'utf8')) as { categories: { slug: string; title: string }[]; products: SeedProduct[] };
  return {
    categories: data.categories.map((c, i) => ({ slug: c.slug, title: c.title, sort: i })),
    products: data.products.map((p) => ({
      id: p.id,
      category: p.category,
      name: p.name,
      price: p.price,
      description: p.description,
      sizes: p.sizes,
      colors: (p.colors as { name: string; hex: string; image: { src: string; small: string; width: number; height: number } }[]).map((c) => ({
        name: c.name,
        hex: c.hex,
        image: c.image,
      })),
      available: p.stock.map((row: number[]) => row.map((q) => Math.min(q, AVAILABLE_CAP))),
      sales: 0,
    })),
  };
}
