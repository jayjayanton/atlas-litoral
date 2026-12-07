import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {gunzipSync} from 'node:zlib';
import {rankProvinceSuitability, refineProvinceShortlist} from '../docs/province-shortlist.js';
import {buildLocalGrid} from '../docs/subdivision-suitability.js';
import {presets} from '../docs/suitability-model.js';

function readData(path) {
  const bytes = readFileSync(new URL('../docs/data/' + path, import.meta.url));
  return JSON.parse(path.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}

const sectors = readData('campaign-residents.json.gz').sectors;
const households = readData('campaign-households.json.gz');
const distribution = readData('parish-income-ranges.json');
const grid = buildLocalGrid(readData('infra/grid.json'), readData('infra/density.json'), readData('infra/amenity-distances.json.gz'));
const scenario = {weights:presets.balanced, radius:5, scope:'all', limit:3};
const codes = rows => rows.map(row => row.code);

test('compares every published sector in each province; ties use INEC code before the cutoff', () => {
  const guayas = rankProvinceSuitability(sectors, '09', scenario, grid);
  const santaElena = rankProvinceSuitability(sectors, '24', scenario, grid);
  assert.deepEqual([guayas.totalSectors, guayas.scoredSectors], [11457, 11000]);
  assert.deepEqual([santaElena.totalSectors, santaElena.scoredSectors], [1040, 1036]);
  for (const result of [guayas, santaElena]) {
    assert.equal(result.shortlist.length, 10);
    result.shortlist.forEach((row, i) => {
      assert.equal(row.code.slice(0, 2), result.provinceCode);
      assert.equal(row.suitabilityRank, i + 1);
      if (i > 0) assert.ok(result.shortlist[i - 1].score >= row.score);
    });
  }
  const schools = {...scenario, weights:presets.onlySchool};
  const schoolsForward = rankProvinceSuitability(sectors, '09', schools, grid);
  const schoolsReversed = rankProvinceSuitability([...sectors].reverse(), '09', schools, grid);
  assert.deepEqual(schoolsForward.shortlist, schoolsReversed.shortlist);
  assert.equal(schoolsForward.cutoffTies, 6);
  assert.equal(guayas.cutoffTies, 3);
  assert.equal(schoolsForward.shortlist[0].code, '090150184002');
  assert.notDeepEqual(codes(schoolsForward.shortlist), codes(guayas.shortlist));
  assert.throws(() => rankProvinceSuitability(sectors, '', scenario, grid), RangeError);
});

test('a new income floor or census-population ranking can replace finalists only inside the original ten', () => {
  const {shortlist} = rankProvinceSuitability(sectors, '24', scenario, grid);
  const original = structuredClone(shortlist);
  const refine = options => refineProvinceShortlist(shortlist, {households, distribution, ...options});
  const low = refine({threshold:500});
  const high = refine({threshold:2000});
  const residents = refine({metric:'residents'});
  assert.deepEqual(codes(low.selected), ['240352005010', '240352005008', '240352005007']);
  assert.deepEqual(codes(high.selected), ['240250001007', '240250011001', '240250001009']);
  assert.deepEqual(high.selected.map(row => row.suitabilityRank), [7, 2, 1]);
  assert.deepEqual(residents.selected.map(row => row.audience), [574, 432, 387]);
  for (const result of [low, high, residents]) {
    assert.deepEqual(codes(result.rows), codes(shortlist));
    assert.deepEqual(result.selected.map(row => row.audienceRank), [1, 2, 3]);
    assert.ok(result.selected.every(row => row.code === shortlist[row.suitabilityRank - 1].code));
  }
  assert.deepEqual(shortlist, original);
  assert.equal(refine({threshold:1800, limit:7}).selected.length, 7);
  assert.equal(refine({threshold:2000, limit:1}).selected[0].code, high.selected[0].code);
  assert.throws(() => refine({threshold:2050}), RangeError);
});

test('smaller scopes, missing estimates, a valid zero, and audience ties retain their meanings', () => {
  const chosen = sectors.find(row => row[0] === '090150272007');
  const records = [
    ['090000000001', chosen[1], chosen[2], 12],
    ['090000000002', chosen[1], chosen[2], 12],
    ['090000000003', chosen[1], chosen[2], 12],
    ['090000000004', chosen[1], chosen[2], 13],
    ['090000000005', 0, 0, 9000]
  ];
  const {totalSectors, scoredSectors, cutoffTies, shortlist} = rankProvinceSuitability(records, '09', scenario, grid);
  assert.deepEqual([totalSectors, scoredSectors, shortlist.length], [5, 4, 4]);
  assert.equal(cutoffTies, 0);
  const distribution = {stepUSD:100, provinces:{'09':[{weights:[1, 1]}, {weights:[2, 0]}]}};
  const households = {'090000000001':[10, 0], '090000000002':[10, 0], '090000000003':[0, 10]};
  const atLeast100 = refineProvinceShortlist(shortlist, {threshold:100, households, distribution});
  assert.deepEqual(atLeast100.rows.map(row => row.audience), [5, 5, 0, null]);
  assert.deepEqual(atLeast100.rows.map(row => row.audienceRank), [1, 2, null, null]);
  assert.deepEqual(codes(atLeast100.selected), codes(shortlist).slice(0, 2));
  assert.deepEqual(atLeast100.rows[2].income, {eligible:10, estimated:0, share:0});
  assert.equal(atLeast100.rows[3].income, null);
  const unrepresented = refineProvinceShortlist(shortlist, {threshold:200, households, distribution});
  assert.deepEqual(unrepresented.selected, []);
  assert.deepEqual(codes(unrepresented.rows), codes(shortlist));
  assert.deepEqual(codes(refineProvinceShortlist(shortlist, {metric:'residents', limit:10}).selected),
    ['090000000004', '090000000001', '090000000002', '090000000003']);
});
