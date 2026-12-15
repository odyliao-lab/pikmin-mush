import test from 'node:test';
import assert from 'node:assert/strict';
import {sameRoster} from '../lib/fleet-policy.mjs';
test('poll order and route changes preserve the roster, joins and departures trigger retagging',()=>{
  const plan = [{agentId:'b'},{agentId:'a'}];
  assert.ok(sameRoster(plan,['a','b']));
  for(const ids of [['a'],['a','c'],['a','b','c']]) assert.ok(!sameRoster(plan,ids));
});
