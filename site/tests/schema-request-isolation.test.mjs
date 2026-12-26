import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const cloud = await readFile(new URL('../lib/cloud.ts', import.meta.url), 'utf8');
// Exercise the real schema gate without importing Cloudflare bindings or a DB.
const gate = cloud.slice(cloud.indexOf('let schemaReady'), cloud.indexOf('export function safeEqual'))
  .replace('export async function', 'async function');

function fixture() {
  const requests = new AsyncLocalStorage();
  const calls = [];
  const context = vm.createContext({
    columnsPatched: false,
    runtime: () => ({DB: requests.getStore()}),
    probeSchema: async db => {
      calls.push(['probe', db.id]);
      if (db.probe) return db.probe();
      return db.exists ?? true;
    },
    initializeSchema: async () => {
      const db = requests.getStore();
      calls.push(['initialize', db.id]);
      if (db.initialize) await db.initialize();
    },
    ensureCopyAuditSchema: async db => {
      calls.push(['audit', db.id]);
      if (db.audit) await db.audit();
    },
  });
  vm.runInContext(`${gate}\nglobalThis.runSchemaGate = ensureSchema;`, context);
  return {calls, run: db => requests.run(db, () => context.runSchemaGate())};
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

test('a second request does not await another request-owned D1 promise', async () => {
  const f = fixture(), pending = deferred();
  const first = f.run({id: 'ended-request', probe: () => pending.promise});
  const firstResult = first.catch(error => error);
  const second = f.run({id: 'live-request'});
  try {
    // The old global in-flight Promise skips this request's independent probe.
    assert.deepEqual(f.calls, [['probe', 'ended-request'], ['probe', 'live-request']]);
    await second;
  } finally {
    pending.reject(new Error('first request I/O context ended'));
    await firstResult;
    await second.catch(() => {});
  }
  // Failure of the first request cannot erase another request's completed gate.
  const before = f.calls.length;
  await f.run({id: 'later-request'});
  assert.equal(f.calls.length, before);
});

test('completed readiness is reused without additional D1 or migration calls', async () => {
  const f = fixture();
  await f.run({id: 'first'});
  await f.run({id: 'second'});
  assert.deepEqual(f.calls, [['probe', 'first'], ['audit', 'first']]);
});

test('a transient probe failure fails locally and the next request can retry', async () => {
  const f = fixture();
  await assert.rejects(f.run({id: 'overloaded', probe: () => {
    throw new Error('D1 DB is overloaded');
  }}), /overloaded/);
  await f.run({id: 'retry'});
  assert.deepEqual(f.calls, [['probe', 'overloaded'], ['probe', 'retry'], ['audit', 'retry']]);
});

test('a genuinely incomplete schema still initializes and only caches success', async () => {
  const f = fixture();
  await assert.rejects(f.run({id: 'incomplete', exists: false, initialize: () => {
    throw new Error('migration interrupted');
  }}), /migration interrupted/);
  await f.run({id: 'retry', exists: false});
  await f.run({id: 'ready'});
  assert.deepEqual(f.calls, [
    ['probe', 'incomplete'], ['initialize', 'incomplete'],
    ['probe', 'retry'], ['initialize', 'retry'], ['audit', 'retry'],
  ]);
});

test('copy-audit migration failure does not incorrectly mark schema ready', async () => {
  const f = fixture();
  await assert.rejects(f.run({id: 'audit-failed', audit: () => {
    throw new Error('audit migration interrupted');
  }}), /audit migration interrupted/);
  await f.run({id: 'retry'});
  assert.deepEqual(f.calls, [
    ['probe', 'audit-failed'], ['audit', 'audit-failed'],
    ['probe', 'retry'], ['audit', 'retry'],
  ]);
});
