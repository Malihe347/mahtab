import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { AuthService } from '../server/auth.js';
import { OrderService } from '../server/orders.js';
import { MockGateway } from '../server/payments/mock.js';
import { ZarinpalGateway } from '../server/payments/zarinpal.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..', 'dist');

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig();
} catch {
  config = {
    env: 'production',
    port: 3000,
    baseUrl: 'https://mahtab-fawn.vercel.app',
    gateway: 'zarinpal',
    merchantId: undefined,
    sandbox: false,
    orderTtlMs: 20 * 60_000,
    dbPath: ':memory:',
    trustProxy: 1,
  };
}

let db: ReturnType<typeof openDb> | null = null;
try {
  db = openDb(config.dbPath);
} catch {}

const gateway = config.gateway === 'zarinpal' ? new ZarinpalGateway(config.merchantId ?? '', config.sandbox) : new MockGateway(config.baseUrl);
const orders = new OrderService(db, gateway, { baseUrl: config.baseUrl, ttlMs: config.orderTtlMs });

if (db) {
  orders.recoverInterrupted();
  orders.expireStale();
}

const app = createApp({ config, gateway, orders, auth: new AuthService(db as any), webRoot });

export default app;
