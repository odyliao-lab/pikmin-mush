import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { CATALOGUE_REVISION } from '../lib/catalogue-seed.mjs';

const source = readFileSync(new URL('../lib/event-spots.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const catalogue = {};
new Function('exports', outputText)(catalogue);

test('Hakodate has six seedling stops and two postcard stops with annual rewards', () => {
  const spots = catalogue.EVENT_SPOT_SEED.filter(spot => spot.id.startsWith('jp-hakodate-motomachi-mini-walk-'));
  assert.deepEqual(spots.map(spot => [spot.name.split(' — ')[1], spot.lat, spot.lng, spot.rewardSummary]), [
    ['函館山纜車', 41.760928, 140.714118, '山岳徽章飾品金色花苗'],
    ['五島軒本店', 41.763411, 140.716069, '餐廳飾品金色花苗'],
    ['十字街站', 41.764505, 140.719417, '車票飾品金色花苗'],
    ['金森紅磚倉庫', 41.766843, 140.716668, '照片胸章飾品金色花苗'],
    ['函館市舊英國領事館', 41.766136, 140.710386, '下午茶飾品金色花苗'],
    ['元町公園', 41.765652, 140.709654, '公園飾品金色花苗'],
    ['函館市地域交流中心', 41.763860, 140.717088, '活動明信片'],
    ['八幡坂', 41.763845, 140.711623, '活動明信片'],
  ]);
  assert.equal(spots.filter(spot => spot.rewardKind === 'gold_seedling').length, 6);
  for (const spot of spots) {
    assert.equal(spot.spotKind, 'permanent');
    assert.equal(spot.startAt, Date.parse('2026-12-07T00:00:00Z') / 1000);
    assert.equal(spot.endAt, 0);
    assert.equal(spot.verificationStatus, 'official');
    assert.match(spot.cooldownNote, /每年 1\/1 日本時間 00:00 重置/);
    assert.match(spot.eligibilityNote, /日本 09:00、台灣 08:00/);
    assert.match(spot.eligibilityNote, /滑動任意 5 個特殊地點.*金色禮物貼紙・白色.*7 株金色花苗及 2 張明信片/);
  }
  assert.ok(CATALOGUE_REVISION >= 2026120701);
});
