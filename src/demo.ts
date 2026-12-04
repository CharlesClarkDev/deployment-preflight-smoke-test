import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { main } from './cli.js';

let readyCalls = 0;
function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.url === '/health') return reply(res, 200, { status: 'ok' });
  if (req.url === '/ready') {
    readyCalls += 1;
    return reply(res, readyCalls < 3 ? 503 : 200, { ready: readyCalls >= 3 });
  }
  if (req.url === '/api/orders') return reply(res, 200, { service: 'orders', count: 3 });
  if (req.url === '/api/orders/wrong-expectation')
    return reply(res, 200, { service: 'orders', count: 3 });
  reply(res, 404, { error: 'not found' });
}

const server = createServer(handler);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Local fixture failed to bind.');
const base = `http://127.0.0.1:${address.port}`;
const common = (
  name: string,
  kind: string,
  path: string,
  expectedStatus: number[],
  retries = 0
): {
  name: string;
  kind: string;
  url: string;
  expectedStatus: number[];
  timeoutMs: number;
  retries: number;
  backoffMs: number;
} => ({
  name,
  kind,
  url: `${base}${path}`,
  expectedStatus,
  timeoutMs: 800,
  retries,
  backoffMs: 5
});
const config = (checks: unknown[]): { name: string; requiredEnv: string[]; checks: unknown[] } => ({
  name: 'Local deployment fixture',
  requiredEnv: ['DEMO_API_TOKEN'],
  checks
});
const asFile = async (object: object): Promise<string> => {
  const { writeFile, mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'deploy-check-demo-'));
  const path = join(dir, 'checks.yaml');
  const { stringify } = await import('yaml');
  await writeFile(path, stringify(object), { mode: 0o600 });
  return path;
};
const paths: string[] = [];
let overall = 0;
try {
  const success = config([
    { ...common('Health', 'health', '/health', [200]), json: { path: 'status', equals: 'ok' } },
    {
      ...common('Readiness', 'readiness', '/ready', [200], 3),
      json: { path: 'ready', equals: true }
    },
    {
      ...common('Critical orders route', 'endpoint', '/api/orders', [200]),
      json: { path: 'service', equals: 'orders' },
      headers: [{ name: 'content-type', equals: 'application/json' }]
    }
  ]);
  paths.push(await asFile(success));
  console.log(
    'DEMO 1 — successful preflight; readiness fails twice, then passes within retry allowance'
  );
  const passCode = await main([paths[0]!], {
    ...process.env,
    DEMO_API_TOKEN: 'demo-value-present'
  });
  overall ||= passCode;

  const failure = config([
    {
      ...common('Orders contract assertion', 'endpoint', '/api/orders/wrong-expectation', [200]),
      json: { path: 'service', equals: 'billing' }
    }
  ]);
  paths.push(await asFile(failure));
  console.log('\nDEMO 2 — controlled assertion failure');
  const failureCode = await main([paths[1]!, '--json'], {
    ...process.env,
    DEMO_API_TOKEN: 'demo-value-present'
  });
  console.log(`Expected failure exit code: ${failureCode}`);
  if (passCode !== 0 || failureCode !== 1) overall = 1;
} finally {
  const { rm } = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  await Promise.all(paths.map((path) => rm(dirname(path), { recursive: true, force: true })));
  server.close();
  await once(server, 'close');
}
process.exitCode = overall;
