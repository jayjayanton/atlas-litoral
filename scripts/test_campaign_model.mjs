import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {gunzipSync} from 'node:zlib';
import {rankSectors} from '../docs/campaign-model.js';
import {buildLocalGrid} from '../docs/subdivision-suitability.js';
import {presets} from '../docs/suitability-model.js';

const dataDir = new URL('../docs/data/', import.meta.url);
function readData(path) {
  const bytes = readFileSync(new URL(path, dataDir));
  return JSON.parse(path.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}

const project = {lat: 0, lon: 0};
const sectors = [
  ['02', 0.01, 0, 300, [30]],
  ['01', 0.01, 0, 300, [60]],
  ['03', 0.02, 0, 400, [20]],
  ['04', 1, 1, 500, [130]]
];

test('uses the whole radius as the denominator; resolves equal populations by distance and code', () => {
  const plan = rankSectors(sectors, project, 10, 'population', 2, 0);
  assert.deepEqual(plan.rows.map(row => row.code), ['03', '01', '02']);
  assert.equal(plan.total, 1000);
  assert.equal(plan.pilot, 700);
  assert.equal(plan.group, 110);
  assert.equal(plan.pilotGroup, 80);
});

test('proximity and cohort use distinct priorities; an empty or undersized radius has no extra sectors', () => {
  assert.deepEqual(rankSectors(sectors, project, 10, 'near', 3).shortlist.map(row => row.code), ['01', '02', '03']);
  assert.equal(rankSectors(sectors, project, 10, 'cohort', 1, 0).shortlist[0].code, '01');
  assert.equal(rankSectors(sectors, project, 0.1, 'near', 3).shortlist.length, 0);
  const all = rankSectors(sectors, project, 10, 'population', 5);
  assert.equal(all.shortlist.length, 3);
  assert.equal(all.total, all.group);
  assert.equal(all.pilot, all.total);
});

test('pairs distinct non-pilot sectors in priority order; breaks population ties by distance difference then code', () => {
  const ties = [
    ['p1', 0.01, 0, 500, [20]],
    ['p2', 0.03, 0, 490, [20]],
    ['c2', 0.01, 0, 480, [20]],
    ['c1', 0.01, 0, 480, [20]],
    ['c3', 0.03, 0, 480, [20]]
  ];
  const plan = rankSectors(ties, project, 10, 'population', 2);
  assert.deepEqual(plan.pairs.map(pair => [pair.pilot.code, pair.reference.code]), [['p1', 'c1'], ['p2', 'c3']]);
  const partial = rankSectors(ties, project, 10, 'population', 4);
  assert.equal(partial.pairs.length, 1);
  assert.equal(partial.pairs[0].pilot.code, 'p1');
  assert(!partial.shortlist.some(row => row.code === partial.pairs[0].reference.code));
  assert.deepEqual(rankSectors(ties, project, 10, 'population', 5).pairs, []);
});

test('reproduces the published 2022 reference example at ten kilometers', () => {
  const census = readData('campaign-residents.json.gz');
  const buildings = readData('buildings.json');
  const velin = buildings.find(b => b.id === 'velin-tower');
  const result = rankSectors(census.sectors, velin, 10, 'population', 3);
  assert.equal(result.rows.length, 3532);
  assert.equal(result.total, 1493878);
  assert.equal(result.pilot, 4910);
  assert.deepEqual(result.pairs.map(pair => pair.reference.code), ['090150160001', '090150270002', '090150584002']);
  assert.equal(result.pairs.reduce((sum, pair) => sum + pair.reference.residents, 0), 3014);
  assert.deepEqual(result.shortlist.map(row => row.code), ['090150235005', '090150225001', '090150411001']);
});

test('published sector income estimates use their household ages and an applied band', () => {
  const households = readData('campaign-households.json.gz');
  const census = readData('campaign-residents.json.gz');
  const velin = readData('buildings.json')[0];
  const {provinces,zones} = readData('sectors/index.json');
  const codes = census.sectors.map(s => s[0]);
  assert.deepEqual(Object.keys(households).sort(), codes.sort());
  const run = (rank,band) => rankSectors(census.sectors,velin,10,rank,3,null,households,{provinces,band});
  const cheap = run('population',1), high = run('population',4);
  assert.deepEqual(cheap.shortlist.map(s=>s.code), high.shortlist.map(s=>s.code));
  const total = rows => Math.round(rows.reduce((sum,row)=>sum+row.income.estimated,0));
  assert.equal(total(cheap.shortlist), 504);
  assert.equal(total(high.shortlist), 98);
  assert.equal(high.shortlist.reduce((sum,row)=>sum+row.income.eligible,0), 1440);
  const byIncome = run('income',4).shortlist;
  assert.equal(byIncome[2].code, '090150160001');
  assert.equal(total(byIncome), 101);
  for(const row of byIncome) {
    const zone = row.code.slice(0,9);
    const sector = readData('sectors/'+zones[zone][0])[zone].find(([suffix])=>suffix===row.code.slice(9));
    assert.deepEqual(households[row.code],sector[1].slice(4));
  }
});

test('the income ranking excludes missing estimates and bands with no estimated households', () => {
  const records = [['090001',0,0,300,[20]], ['090002',0,0,200,[20]], ['240003',0,0,250,[10]]];
  const groups = prob => Array.from({length:4},()=>({shares:[prob]}));
  const provinces = {'09':groups(0),'24':groups(.5)};
  const households = {'090001':[0,0,0,0], '090002':[10,0,0,0], '240003':[2,4,6,8]};
  const plan = rankSectors(records,project,5,'income',3,null,households,{band:0,provinces});
  assert.equal(plan.rows.length,3);
  assert.deepEqual(plan.shortlist.map(r=>r.code),['240003']);
  assert.deepEqual(plan.shortlist[0].income,{eligible:20,estimated:10,share:.5});
});

test('VELIN sector selections change with service weights, income band and campaign method', () => {
  const {sectors} = readData('campaign-residents.json.gz');
  const households = readData('campaign-households.json.gz');
  const velin = readData('buildings.json').find(building => building.id === 'velin-tower');
  const {provinces} = readData('sectors/index.json');
  const grid = buildLocalGrid(readData('infra/grid.json'), readData('infra/density.json'),
    readData('infra/amenity-distances.json.gz'));
  function run(order, preset, band, limit = 10) {
    const scenario = {weights:presets[preset], radius:5, scope:'all', limit:3};
    return rankSectors(sectors, velin, 10, order, limit, null, households, {provinces, band}, {scenario, grid});
  }
  const codes = plan => plan.shortlist.map(row => row.code);
  const schools = run('suitability', 'onlySchool', 1, 12);
  const hospitals = run('suitability', 'onlyHospital', 1);
  assert.equal(schools.shortlist.length, 10);
  assert.equal(schools.shortlist[0].code, '090150191007');
  assert.equal(hospitals.shortlist[0].code, '090150269003');
  assert.equal(schools.shortlist[0].score, 100);
  assert.ok(codes(schools).every(code => !codes(hospitals).includes(code)));
  assert.deepEqual(codes(schools), codes(run('suitability', 'onlySchool', 4)));
  const lowIncome = run('income', 'onlySchool', 1);
  const highIncome = run('income', 'onlyHospital', 4);
  assert.ok(codes(lowIncome).some(code => !codes(highIncome).includes(code)));
  assert.deepEqual(codes(highIncome), codes(run('income', 'onlySchool', 4)));
  const lowCombined = run('combined', 'onlySchool', 1);
  const highCombined = run('combined', 'onlySchool', 4);
  assert.equal(lowCombined.shortlist[0].code, '090150185007');
  assert.equal(highCombined.shortlist[0].code, '090150150010');
  assert.equal(run('combined', 'onlyHospital', 4).shortlist[0].code, '090150299001');
  for (const row of highCombined.shortlist) assert.equal(row.priority, row.score * row.income.share);
  for (const plan of [schools, hospitals, lowIncome, highIncome, lowCombined, highCombined]) {
    assert.equal(plan.total, 1493878);
    assert.deepEqual(codes(plan), plan.rows.slice(0, 10).map(row => row.code));
    assert.ok(plan.pairs.every(({reference}) => !codes(plan).includes(reference.code)));
  }
});

test('missing suitability and income cannot qualify through the zero-score tie breaker', () => {
  const grid = buildLocalGrid({columns:['lon','lat','code','roadKm'], cells:[[0,0,'09',5]]},
    {radiiKm:[5], columns:['school','all'], cells:[[0,0,[[1,1]]]]});
  const scoring = {grid, scenario:{weights:[0,0,100], radius:5, scope:'all', limit:3}};
  const records = [
    ['090001',0,.05,10,[]], // Outside the 850 m grid coverage.
    ['090002',0,0,20,[]],   // Covered, income unavailable.
    ['090003',0,0,30,[]]    // Covered, measured road proximity score of zero.
  ];
  const households = {'090003':[5,0,0,0]};
  const income = {band:0, provinces:{'09':Array.from({length:4}, () => ({shares:[1]}))}};
  const run = order => rankSectors(records, project, 10, order, 10, null, households, income, scoring);
  assert.deepEqual(run('suitability').shortlist.map(row => row.code), ['090002','090003']);
  const combined = run('combined');
  assert.deepEqual(combined.shortlist.map(row => row.code), ['090003']);
  assert.equal(combined.shortlist[0].priority, 0);
  assert.equal(combined.total, 60);
  assert.equal(rankSectors(records, project, 10, 'suitability', 10).shortlist.length, 0);
});
