import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {occupationAdjustedRows} from '../docs/professional-income-model.js';
import {rankSubdivisions} from '../docs/subdivision-income.js';
const read=p=>JSON.parse(fs.readFileSync(new URL('../docs/data/'+p,import.meta.url),'utf8'));
const calibration=read('professional-income-calibration.json'),occupation=read('occupation-guayaquil-zones-2022.json');
const index=read('sectors/index.json'),range=read('parish-income-ranges.json');
const baseQuery={incomeModel:'occupation',areaLevel:'zone',parent:'090150',method:'buyer',upper:100000,lower:1900};
function rows(threshold) {
  const files=new Map(),lo=threshold/100;
  const age=range.provinces['09'].map(g=>g.weights.slice(lo).reduce((a,b)=>a+b,0)/g.weights.reduce((a,b)=>a+b,0));
  return Object.entries(index.zones).filter(([z])=>z.startsWith('090150')).map(([code,[filename]])=>{
    if(!files.has(filename))files.set(filename,JSON.parse(gunzipSync(fs.readFileSync(new URL('../docs/data/sectors/'+filename,import.meta.url)))));
    const h=[0,0,0,0];
    for(const r of files.get(filename)[code])for(let i=0;i<4;i++)h[i]+=r[1][4+i];
    const n=h.reduce((a,b)=>a+b,0),count=h.reduce((s,v,i)=>s+v*age[i],0);
    return {code,homes:h,eligibleHouseholds:n,share:n?count/n:0,estimatedHouseholds:count};
  }).filter(r=>r.eligibleHouseholds>=30);
}
test('real Guayaquil model covers most households and changes the eligible audience estimates',()=>{
  const base=rows(1900),result=occupationAdjustedRows(base,calibration,occupation,baseQuery);
  assert.equal(result.applied,true);
  assert.ok(result.coverage>=.70);
  assert.ok(result.adjusted>=500);
  assert.ok(result.rows.every(r=>r.incomeModel==='occupation'&&r.share>=0&&r.share<=1));
  const oldTop=rankSubdivisions(base,{method:'buyer',limit:5,order:'households'});
  const newTop=rankSubdivisions(result.rows,{method:'buyer',limit:5,order:'households'});
  console.log('REAL_GUAYAQUIL',JSON.stringify({total:result.total,adjusted:result.adjusted,excluded:result.excluded,coverage:result.coverage,oldTop:oldTop.rows.map(r=>[r.code,Math.round(r.estimatedHouseholds)]),newTop:newTop.rows.map(r=>[r.code,Math.round(r.estimatedHouseholds),Math.round(r.baselineEstimatedHouseholds),r.share,r.professionalHouseholds]),zone224:result.rows.find(r=>r.code==='090150224')}));
  assert.notDeepEqual(oldTop.rows.map(r=>r.code),newTop.rows.map(r=>r.code));
});
test('a failed threshold returns all age-only estimates and no partial adjustment',()=>{
  const base=rows(3600),r=occupationAdjustedRows(base,calibration,occupation,{...baseQuery,lower:3600});
  assert.equal(r.applied,false);assert.equal(r.reason,'threshold');assert.equal(r.rows,base);
});
test('sector, municipal, and unverified data cannot use whole-zone occupation rates',()=>{
  const base=rows(1900);
  assert.equal(occupationAdjustedRows(base,calibration,occupation,{...baseQuery,areaLevel:'sector'}).reason,'scope');
  assert.equal(occupationAdjustedRows(base,calibration,occupation,{...baseQuery,parent:'gye-tarqui'}).reason,'scope');
  assert.equal(occupationAdjustedRows(base,calibration,{...occupation,metadata:{...occupation.metadata,sourceIntegrityValidated:false}},baseQuery).reason,'unverified');
});
test('with missing or suppressed data, a small subset cannot silently replace the whole comparison',()=>{
  const base=rows(1900),subset={...occupation,zones:{'090150224':occupation.zones['090150224']}};
  const r=occupationAdjustedRows(base,calibration,subset,baseQuery);
  assert.equal(r.applied,false);assert.equal(r.reason,'coverage');assert.equal(r.rows,base);
});
test('combined scoring consumes the revised income share and not the original age-only value',()=>{
  const base=rows(1900),r=occupationAdjustedRows(base,calibration,occupation,baseQuery);
  const one={...r.rows[0],score:80};
  const ranked=rankSubdivisions([one],{method:'buyer-suitability',order:'share',limit:5});
  assert.equal(ranked.rows[0].priority,80*one.share);
});
