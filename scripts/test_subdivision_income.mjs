import assert from 'node:assert/strict';
import test from 'node:test';
import {zoneCodesFor,subdivisionRowsFromZones,rankSubdivisions} from '../docs/subdivision-income.js';
import {buildLocalGrid,nearestLocalCell,scoreSubdivisions} from '../docs/subdivision-suitability.js';

const index={zones:{
  '090150001':['a.json.gz',-.01,-.01,.01,.01],
  '090150002':['a.json.gz',-.01,.99,.01,1.01],
  '090151001':['b.json.gz',-.01,2,.01,2.01]
}};
const shape=w=>[[[-.004,w],[-.004,w+.008],[.004,w+.008],[.004,w],[-.004,w]]];
const blocks={
  '090150001':[
    ['001',[100,0,0,0,100,0,0,0],shape(-.004)],
    ['002',[0,100,0,0,0,60,0,0],shape(.001)]
  ],
  '090150002':[['001',[50,50,0,0,40,40,0,0],shape(.996)]]
};
const points=new Map([
  ['090150001001',{lat:0,lon:0}],
  ['090150001002',{lat:0,lon:.004}],
  ['090150002001',{lat:0,lon:1}]
]);
const refs={'09':[{shares:[.02]},{shares:[.18]},{shares:[.05]},{shares:[.10]}]};
function query(level,extra={}) {
  return subdivisionRowsFromZones({blocks,zones:['090150001','090150002'],
    parent:'090150',level,zone:'090150001',index,innerPoints:points,
    band:0,provinces:refs,minHouseholds:30,...extra});
}
test('zone list is derived from the parent INEC parish and municipal overlays use the census cabecera',()=>{
  assert.deepEqual(zoneCodesFor('090150',index),['090150001','090150002']);
  assert.deepEqual(zoneCodesFor('gye-TARQUI',index),['090150001','090150002']);
  assert.deepEqual(zoneCodesFor('090151',index),['090151001']);
});
test('reconstruct zone affordability without duplicating household bases and rank a subset',()=>{
  const result=query('zone');
  assert.equal(result.rows.length,2);
  const zone=result.rows[0];
  assert.equal(zone.code,'090150001');
  assert.equal(zone.eligibleHouseholds,160);
  assert.ok(Math.abs(zone.estimatedHouseholds-(100*.02+60*.18))<1e-10);
  assert.equal(zone.rings.length,2);
  assert.equal(zone.points.length,2);
  const total=rankSubdivisions(result.rows,{method:'buyer',limit:10,order:'households'});
  assert.deepEqual(total.rows.map(r=>r.code),['090150001','090150002']);
  const concentration=rankSubdivisions(result.rows,{method:'buyer',limit:10,order:'share'});
  assert.deepEqual(concentration.rows.map(r=>r.code),['090150002','090150001']);
  assert.equal(total.matchedCount,2);
});
test('zone centers weight sector positions by households and fall back to the published bounds for an empty zone',()=>{
  const emptyZone='090150002';
  const emptyBlocks={...blocks,[emptyZone]:[['001',[4,3,2,1,0,0,0,0],shape(.996)]]};
  const {rows}=query('zone',{blocks:emptyBlocks,band:null,minHouseholds:0});
  assert.deepEqual(rows.map(row=>row.residentPopulation),[200,10]);
  assert.deepEqual(rows.map(row=>row.position),[{lat:0,lon:.004*60/160},{lat:0,lon:1}]);
  assert.deepEqual(rows.map(row=>row.points.length),[2,1]);
});
test('sector drilldown uses only the specified zone, excludes undersized sectors and remains anchored to census interior points',()=>{
  const short=query('sector');
  assert.deepEqual(short.rows.map(r=>r.code),['090150001001','090150001002']);
  assert.equal(short.rows[1].eligibleHouseholds,60);
  assert.equal(short.rows[1].position.lon,.004);
  const filtered=query('sector',{minHouseholds:80});
  assert.deepEqual(filtered.rows.map(r=>r.code),['090150001001']);
});
test('municipal parish filtering follows census interior points and does not allocate a sector multiple times',()=>{
  const municipality={type:'Feature',properties:{code:'gye-TEST'},geometry:{
    type:'Polygon',coordinates:[[[-.005,-.005],[.002,-.005],[.002,.005],[-.005,.005],[-.005,-.005]]]
  }};
  assert.throws(()=>query('zone',{parent:'gye-TEST'}), /límite de la parroquia municipal/);
  assert.throws(()=>query('zone',{parent:'gye-OTHER',municipal:municipality}), /límite de la parroquia municipal/);
  const out=query('zone',{parent:'gye-TEST',municipal:municipality});
  assert.deepEqual(out.rows.map(r=>r.code),['090150001']);
  assert.equal(out.rows[0].eligibleHouseholds,100);
});
test('subdivision suitability uses near grid samples, never fabricates unavailable cells',()=>{
  const grid={columns:['lon','lat','code','roadKm'],cells:[
    [0,0,'0901',.3],[1,0,'0901',2]
  ]};
  const density={radiiKm:[5],columns:['school','all','public','private'],
    cells:[[0,0,[[20,1,1,0]]],[1,0,[[1,9,4,5]]]]};
  const local=buildLocalGrid(grid,density,null);
  assert.equal(nearestLocalCell({lat:0,lon:0},local).lon,0);
  assert.equal(nearestLocalCell({lat:10,lon:10},local),null);
  const zones=query('zone').rows;
  const weights=[100,0,0,0,0,0];
  const scored=scoreSubdivisions(zones,{weights,radius:5,scope:'all',limit:3},local);
  assert.ok(scored[0].score>scored[1].score);
  const combined=rankSubdivisions(scored,{method:'buyer-suitability',limit:10,order:'share'});
  assert.equal(combined.rows[0].code,'090150001');
  assert.ok(combined.rows.every(r=>r.validCells>0));
});

test('zone and sector audiences sort by the metric displayed for the campaign objective',()=>{
  for(const level of ['zone','sector']) {
    const areas=query(level).rows;
    const rows=areas.map((r,i)=>({...r,score:i?60:50}));
    const ranked=(method,more={})=>rankSubdivisions(rows,{method,limit:1,...more}).rows[0];
    assert.equal(ranked('suitability').code,rows[1].code);
    assert.equal(ranked('income').code,[...rows].sort((a,b)=>b.estimatedHouseholds-a.estimatedHouseholds)[0].code);
    assert.equal(ranked('income').priority,ranked('income').estimatedHouseholds);
    const combined=ranked('target');
    assert.equal(combined.priority,combined.score*combined.share);
    assert.equal(combined.priority,Math.max(...rows.map(r=>r.score*r.share)));
  }
  const areas=query('zone',{band:null,provinces:null,minHouseholds:0}).rows;
  assert.ok(areas.every(r=>r.share===null && r.estimatedHouseholds===null));
  const rows=areas.map((r,i)=>({...r,score:i?100:0}));
  assert.deepEqual(rankSubdivisions(rows,{method:'suitability',limit:1}).rows.map(r=>r.code),[areas[1].code]);
});

test('each shortlist length from one through ten is honored after ranking',()=>{
  const rows=Array.from({length:12},(_,i)=>({code:String(i),score:i,share:.5,estimatedHouseholds:i+1}));
  for(let limit=1;limit<=10;limit++){
    const result=rankSubdivisions(rows,{method:'target',limit});
    assert.equal(result.rows.length,limit);
    assert.equal(result.matchedCount,12);
    assert.equal(result.rows[0].score,11);
  }
});
