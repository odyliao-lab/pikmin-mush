import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { deferRegularClaim, recentRegularAttempts } from '../lib/fleet-policy.mjs';

const now = Date.parse('2026-12-19T21:00:00+08:00');
const job = { id: 592, cycle: 0 };
const rotation = { job_id: job.id };
const candidate = { verification_kind: '', required_agent_id: '', priority: 0 };

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const migration of ['0003_fair_dragon_man', '0007_condemned_nekra']) {
    sql.exec(readFileSync(new URL('../drizzle/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  sql.exec(`ALTER TABLE scan_targets ADD priority INTEGER DEFAULT 0;
    ALTER TABLE scan_targets ADD verification_kind TEXT DEFAULT '';
    ALTER TABLE scan_targets ADD required_agent_id TEXT DEFAULT '';`);
  const db = {
    prepare(query) {
      return { bind: (...args) => ({ all: async () => ({ results: sql.prepare(query).all(...args) }) }) };
    },
  };
  function event(ageS, type = 'target_failed', {
    kind = '', assigned = '', agent = 'a', jobId = 592, cycle = 0,
  } = {}) {
    const target = sql.prepare(`INSERT INTO scan_targets
      (job_id,cycle,sequence,city,lat,lng,created_at,updated_at,verification_kind,required_agent_id)
      VALUES(?,?,0,'city',0,0,0,0,?,?)`).run(jobId, cycle, kind, assigned);
    sql.prepare(`INSERT INTO scan_agent_events
      (agent_id,event_type,at,job_id,target_id) VALUES(?,?,?,?,?)`)
      .run(agent, type, now - ageS * 1000, jobId, target.lastInsertRowid);
  }
  const defer = (after = 0, id = 'a') =>
    deferRegularClaim(db, { id }, job, rotation, candidate, now + after * 1000);
  return { sql, event, defer };
}

test('ordinary errors back off 60/120/180 seconds, never extending on polls or blocking peers', async t => {
  const { event, defer } = fixture(t);
  event(30);
  assert.equal(await defer(), false);
  for (const [age, seconds] of [[20,60], [10,120], [5,180], [0,180]]) {
    event(age);
    assert.equal(await defer(), true);
    assert.equal(await defer(seconds - age - 1), true);
    assert.equal(await defer(seconds - age), false);
    assert.equal(await defer(0, 'b'), false);
  }
  event(0, 'target_completed'); // zero-row ordinary completion
  event(0, 'target_no_data');
  assert.equal(await defer(), false);
});

test('no penalty for ordinary empty points, old or unrelated events, verification, return or manual work', async t => {
  const { event, defer } = fixture(t);
  event(901);
  for (const options of [{kind:'return'}, {kind:'giant-recheck'}, {assigned:'a'}, {jobId:591}, {cycle:1}]) {
    event(8, 'target_failed', options);
  }
  event(4, 'target_no_data');
  event(2);
  assert.equal(await defer(), false);
  event(0);
  assert.equal(await defer(), true);
  const noRead = { prepare() { assert.fail('protected work should skip backoff'); } };
  for (const [run, point] of [[null, candidate], [{job_id:591}, candidate],
    [{...rotation, assignments_json:'[{"id":"manual-route-manual"}]'}, candidate],
    [rotation, {...candidate, priority:1}],
    [rotation, {...candidate, verification_kind:'return'}], [rotation, {...candidate, required_agent_id:'a'}]]) {
    assert.equal(await deferRegularClaim(noRead, { id:'a' }, job, run, point, now), false);
  }
});

test('attempt lookup uses bounded indexed events and target primary keys', async t => {
  const { sql, event, defer } = fixture(t);
  event(100);
  event(90);
  for (let i = 0; i < 48; i++) event(i, 'heartbeat');
  assert.equal(await defer(), false);
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + recentRegularAttempts)
    .all('a', now - 900_000, now, job.id, job.cycle).map(row => row.detail).join('\n');
  assert.match(plan, /SEARCH scan_agent_events USING INDEX scan_agent_events_agent_at_idx/);
  assert.match(plan, /SEARCH t USING INTEGER PRIMARY KEY/);
  assert.doesNotMatch(plan, /SCAN scan_agent_events|SCAN t\b/);
});
