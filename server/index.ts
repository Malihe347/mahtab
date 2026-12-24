import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { AuthService } from './auth.js';
import { OrderService } from './orders.js';
import { MockGateway } from './payments/mock.js';
import { ZarinpalGateway } from './payments/zarinpal.js';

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

const db = openDb(config.dbPath);
const gateway = config.gateway === 'zarinpal' ? new ZarinpalGateway(config.merchantId ?? '', config.sandbox) : new MockGateway(config.baseUrl);
const log = (event: string, data: object) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
const orders = new OrderService(db, gateway, { baseUrl: config.baseUrl, ttlMs: config.orderTtlMs, log });

orders.recoverInterrupted();
orders.expireStale();
setInterval(() => orders.expireStale(), 60_000).unref();

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, here.includes('dist-server') ? '../../dist' : '../dist');
const app = createApp({ config, gateway, orders, auth: new AuthService(db as any), webRoot });

app.listen(config.port, () => {
  log('listening', { port: config.port, gateway: gateway.name, sandbox: config.sandbox, callbackUrl: `${config.baseUrl}/api/payment/callback` });
});
