import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {sectorEconomy,gridFor,rasterize,focalStatistics,readCell,focalRanking,cellCenter,cellIndex,project,unproject} from '../docs/economic-focal-model.js';
const read=p=>JSON.parse(fs.readFileSync(new URL('../docs/data/'+p,import.meta.url),'utf8'));
const gz=p=>JSON.parse(gunzipSync(fs.readFileSync(new URL('../docs/data/'+p,import.meta.url))));
const residents=gz('campaign-residents.json.gz'),households=gz('campaign-households.json.gz'),index=read('sectors/index.json'),distribution=read('parish-income-ranges.json'),calibration=read('professional-income-calibration.json'),occupation=read('occupation-guayaquil-zones-2022.json');
const base={scope:'gye',threshold:2000,radius:5,model:'occupation',metric:'count',minCount:0,minShare:0,limit:10};
const inputs={residents,households,withoutAge:index.withoutAgeBySector,distribution,calibration,occupation};
const g={x0:-8900000,y0:-240000,width:9,height:9,spacing:500},at=(x,y)=>y*g.width+x;
const close=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<t,a+' != '+b);
test('projection and grid assignment',()=>{const [x,y]=project(-2.18376,-79.9799),p=unproject(x,y);close(p.lat,-2.18376);close(p.lon,-79.9799);const c=cellCenter(g,at(4,4));assert.equal(cellIndex(g,c.lat,c.lon),at(4,4));});
test('actual occupation-enhanced zone 224 total reconciles and fallback remains explicit',()=>{
 const e=sectorEconomy({...inputs,options:base});assert.equal(e.model,'occupation');assert.equal(e.points.length,6413);assert.equal(e.zoneCount,699);assert.equal(e.adjustment.adjusted,694);
 const p=e.points.filter(x=>x.zoneCode==='090150224');close(p.reduce((n,x)=>n+x.expected,0),166.59812052819181,1e-6);assert.equal(p.reduce((n,x)=>n+x.modeled,0),1359);
 assert.ok(e.modeled/e.total>.98);
 console.log('REAL_ECONOMY',JSON.stringify({sectors:e.points.length,zones:e.zoneCount,total:e.total,modeled:e.modeled,expected:e.expected,excluded:e.adjustment.excluded}));
 const high=sectorEconomy({...inputs,options:{...base,threshold:3600}});assert.equal(high.model,'age');assert.equal(high.adjustment.reason,'threshold');
 const all=sectorEconomy({...inputs,options:{...base,scope:'both'}});assert.equal(all.model,'age');assert.equal(all.points.length,12497);
});
test('mass conservation and focal circle matches brute force at every center',()=>{
 const pts=[{...cellCenter(g,at(4,4)),total:100,modeled:90,expected:30},{...cellCenter(g,at(6,4)),total:100,modeled:100,expected:10},{...cellCenter(g,at(6,6)),total:100,modeled:100,expected:20},{...cellCenter(g,at(0,0)),total:80,modeled:20,expected:4}];
 const mask=new Uint8Array(81).fill(1),m=rasterize(g,pts);assert.equal(m.totals.reduce((a,b)=>a+b,0),380);assert.equal(m.expected.reduce((a,b)=>a+b,0),64);
 const s=focalStatistics(g,mask,m,1),r=readCell(s,at(4,4));assert.equal(r.expected,40);assert.equal(r.total,200);assert.equal(r.modeled,190);close(r.share,40/190);assert.equal(r.sectors,2);assert.equal(r.valid,true);
 assert.equal(readCell(s,at(0,0)).valid,false);assert.ok(readCell(s,at(0,0)).scopeFraction<1);
 for(let i=0;i<81;i++){const y=Math.floor(i/9),x=i%9,lat=cellCenter(g,i).lat*Math.PI/180,radius=1000/(500*Math.cos(lat));let expected=0;for(let j=0;j<81;j++)if(Math.hypot(x-j%9,y-Math.floor(j/9))<=radius+1e-8)expected+=m.expected[j];close(s.expected[i],expected);}
});
test('adjustable radius, count/share filters, distinct centers, masked cells',()=>{
 const m=rasterize(g,[{...cellCenter(g,at(4,4)),total:100,modeled:100,expected:30},{...cellCenter(g,at(8,8)),total:80,modeled:80,expected:50}]);
 const mask=new Uint8Array(81).fill(1);mask[0]=0;
 const small=focalStatistics(g,mask,m,.5),big=focalStatistics(g,mask,m,5);
 assert.ok(big.expected[at(4,4)]>=small.expected[at(4,4)]);assert.equal(readCell(small,0),null);
 const r=focalRanking(small,{...base,radius:.5,minCount:40,minShare:.5});assert.equal(r.selected[0].expected,50);assert.ok(r.selected.every(x=>x.expected>=40&&x.share>=.5));
});
test('real 5 km Guayaquil focal statistics on populated cells',()=>{
 const e=sectorEconomy({...inputs,options:base}),shapes=read('parishes.json').features.filter(f=>f.properties.code==='090150');
 const g2=gridFor(shapes,e.points),m=rasterize(g2,e.points),mask=Uint8Array.from(m.totals,n=>n>0?1:0),s=focalStatistics(g2,mask,m,5),rank=focalRanking(s,base);
 assert.ok(rank.selected.length>=2);assert.ok(rank.selected[0].expected>10000);assert.ok(rank.selected.every(r=>r.expected<=e.expected+1e-6&&r.modeled<=e.modeled));
 console.log('REAL_FOCAL_5KM',JSON.stringify({grid:[g2.width,g2.height],candidates:rank.candidates.length,top:rank.selected.slice(0,5).map(r=>({lat:r.lat,lon:r.lon,count:Math.round(r.expected),share:r.share,base:r.modeled,coverage:r.coverage}))}));
});
