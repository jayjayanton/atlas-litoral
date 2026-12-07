import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {gunzipSync} from 'node:zlib';
import {compareCampaignProvinces} from '../docs/campaign-provinces.js';
import {incomeRangeProvinces} from '../docs/income-range.js';
import {scoreParishes} from '../docs/parish-suitability.js';
import {presets} from '../docs/suitability-model.js';

function read(name) {
  const data = readFileSync(new URL('../docs/data/' + name, import.meta.url));
  return JSON.parse(name.endsWith('.gz') ? gunzipSync(data) : data);
}
const dataset = read('infra/parish-suitability.json.gz');
const scoresFor = preset => scoreParishes(dataset, {weights:presets[preset], scope:'all', radius:5, limit:3});
const inputs = {parishes:read('parishes.json').features, households:read('parish-income-households.json'),
  provinces:read('sectors/index.json').provinces, scores:scoresFor('balanced')};
const compare = options => compareCampaignProvinces({...inputs, ...options});
const codes = rows => rows.map(row => row.code);

test('the higher-concentration province changes with the selected income band', () => {
  const low = compare({method:'nearby', band:0});
  const high = compare({method:'nearby', band:4});
  assert.deepEqual(codes(low), ['24', '09']);
  assert.deepEqual(codes(high), ['09', '24']);
  assert.deepEqual(low.map(row => (100 * row.share).toFixed(2)), ['46.53', '39.15']);
  assert.deepEqual(high.map(row => (100 * row.share).toFixed(2)), ['6.77', '2.90']);
  assert.deepEqual(high.map(row => row.eligibleHouseholds), [1319163, 105932]);
});

test('full-province custom-range estimates include every official parish exactly once', () => {
  const provinces = incomeRangeProvinces(read('parish-income-ranges.json'), 1800, 2200);
  const expected = compare({method:'target', provinces, band:0});
  assert.deepEqual(expected.map(row => Math.round(row.estimatedHouseholds)), [52772, 1612]);
  const duplicate = inputs.parishes[0];
  const municipal = {properties:{code:'gye-TARQUI', canton:'0901'}};
  assert.deepEqual(compare({method:'target', provinces, band:0, parishes:[...inputs.parishes, duplicate, municipal],
    households:{...inputs.households, 'gye-TARQUI':[1000,1000,1000,1000,0]}}), expected);
});

test('score presets and income bands both change targeting priority using the published grid', () => {
  const tourism = scoresFor('tourism');
  const low = compare({scores:tourism, method:'target', band:0});
  const high = compare({scores:tourism, method:'target', band:4});
  const balanced = compare({method:'target', band:0});
  assert.deepEqual(codes(low), ['24', '09']);
  assert.deepEqual(codes(high), ['09', '24']);
  assert.deepEqual(codes(balanced), ['09', '24']);
  assert.deepEqual(low.map(row => row.score.toFixed(2)), ['7.08', '6.45']);
  assert.deepEqual(balanced.map(row => row.score.toFixed(2)), ['8.12', '4.89']);
  assert.deepEqual(balanced.map(row => row.validCells), [57423, 14672]);
  assert.ok(low.every(row => row.priority === row.score * row.share));
  assert.ok(compare({band:null}).every(row => row.priority === row.score && row.share === null));
});

function fixture({method, band=0, scores, references, ...options}) {
  const parishes = ['090150','090151','240150'].map(code => ({properties:{code}}));
  const households = Object.fromEntries(parishes.map(({properties:{code}}) => [code,[10,0,0,0,100]]));
  const provinces = {'09':[{shares:[.4]}], '24':[{shares:[.6]}]};
  return compareCampaignProvinces({method, band, parishes, households, provinces:references ?? provinces, scores, ...options});
}
const measured = new Map([
  ['090150',{score:100, validCells:1, cells:1}], ['090151',{score:0, validCells:3, cells:4}],
  ['240150',{score:35, validCells:2, cells:2}]
]);

test('similarity ranks absolute gaps, then share; minimums use unrounded inclusive comparisons', () => {
  const similar = fixture({method:'similar', scores:measured, referenceScore:29});
  assert.deepEqual(codes(similar), ['09','24']);
  assert.deepEqual(similar.map(row => row.difference), [-4,6]);
  assert.deepEqual(codes(fixture({method:'similar', scores:measured, referenceScore:30})), ['24','09']);
  const threshold = fixture({method:'minimum', scores:measured, minScore:35});
  assert.deepEqual(threshold.map(row => [row.code,row.matchesFilters]), [['24',true],['09',false]]);
  assert.equal(threshold[1].validCells, 4);
  assert.equal(threshold[1].cells, 5);
  assert.deepEqual(fixture({method:'target', scores:measured, minShare:.6}).map(row => row.matchesFilters), [true,false]);
  assert.ok(fixture({method:'similar', scores:measured, referenceScore:null}).every(row => !row.matchesFilters));
});

test('missing data and legitimate zeroes remain distinct; partial household totals are unavailable', () => {
  const scores = new Map([
    ['090150',{score:null, validCells:0, cells:2}], ['240150',{score:0, validCells:2, cells:2}]
  ]);
  const references = {'09':[{shares:[null]}], '24':[{shares:[0]}]};
  const rows = fixture({method:'target', scores, references});
  const [santa, guayas] = rows;
  assert.deepEqual([santa.code,santa.score,santa.share,santa.estimatedHouseholds,santa.priority], ['24',0,0,0,0]);
  assert.deepEqual([guayas.code,guayas.score,guayas.share,guayas.estimatedHouseholds,guayas.priority], ['09',null,null,null,null]);
  assert.ok(rows.every(row => !row.matchesFilters));
  const absent = fixture({method:'minimum', band:null, scores:new Map(), households:{'090150':[10,0,0,0,0]}});
  assert.ok(absent.every(row => row.cells === null && row.score === null && row.eligibleHouseholds === null));
  const nearby = fixture({method:'nearby', scores:new Map()});
  assert.ok(nearby.every(row => row.matchesFilters && row.score === null));
});

test('financing-only province comparison ranks the income-qualified share, with no geographic scores',()=>{
  const income=compare({method:'buyer',band:4,scores:null});
  assert.deepEqual(codes(income),['09','24']);
  assert.equal(income[0].score,null);
  assert.ok(income.every(row=>row.priority===100*row.share));
  const combined=compare({method:'buyer-suitability',band:4});
  assert.deepEqual(codes(combined),['09','24']);
  assert.ok(combined.every(row=>row.priority===row.score*row.share));
});

test('manual income counts and pure service scores use their own units and coverage',()=>{
  const income=fixture({method:'income',scores:null});
  assert.deepEqual(income.map(r=>[r.code,r.priority]),[['09',8],['24',6]]);
  assert.ok(income.every(r=>r.matchesFilters && r.score===null));
  const suitability=fixture({method:'suitability',scores:measured,references:{}});
  assert.deepEqual(suitability.map(r=>[r.code,r.priority]),[['24',35],['09',25]]);
  assert.ok(suitability.every(r=>r.matchesFilters && r.share===null));
});
