import test from 'node:test';
import assert from 'node:assert/strict';
import {mortgageQuote,biessMaxPrincipal,biessNominalRate,educationBudget,suggestedIncomeFloor} from '../docs/mortgage-scenario.js';
import {schoolCatalog,schoolEligible,schoolPoint,schoolAccessCounts,budgetedSchoolScores,nearbyBudgetSchools} from '../docs/school-targeting.js';
import {scoreParishes} from '../docs/parish-suitability.js';

const close=(actual,expected,tolerance=.02)=>assert.ok(Math.abs(actual-expected)<tolerance,actual+' vs '+expected);

test('BIESS November 2026 $160k reference is capped by SBU/LTV tiers, not falsely offered at 100%',()=>{
  close(biessMaxPrincipal(160000),136213.2);
  const q=mortgageQuote({price:160000,down:20,years:25,share:30,provider:'biess'});
  assert.equal(q.principal,128000);assert.equal(q.cashRequired,32000);assert.equal(q.annualRate,8.74);
  close(q.payment,1051.47);close(q.incomeRequired,3504.91);
  assert.equal(suggestedIncomeFloor(q),3600);
  assert.equal(q.premierNotApplicable,true);
  const b=educationBudget(q,{children:1,residualShare:10});
  close(b.perChild,245.34);
  const more=mortgageQuote({price:160000,down:10,years:25,share:30,provider:'biess'});
  close(more.principal,136213.2);assert.ok(more.maxByProvider);
  close(more.cashRequired,23786.8);
});

test('BIESS tiers change with approved amount and term; private bank assumptions remain editable',()=>{
  assert.equal(biessNominalRate(90000,25),6.99);
  assert.equal(biessNominalRate(128000,15),7.99);
  assert.equal(biessNominalRate(128000,25),8.74);
  const bank=mortgageQuote({price:160000,down:20,years:30,share:30,provider:'bank',bankRate:8});
  assert.equal(bank.principal,128000);assert.equal(bank.annualRate,8);
  assert.equal(mortgageQuote({price:160000,down:20,years:30,share:30,provider:'biess'}),null);
  assert.equal(educationBudget(bank,{children:2,residualShare:12,manualBudget:250}).perChild,125);
});

const polygon=(code,west)=>({type:'Feature',properties:{code,name:code,canton:code.slice(0,4)},
  geometry:{type:'Polygon',coordinates:[[[west,-.004],[west+.008,-.004],[west+.008,.004],[west,.004],[west,-.004]]]}});
const areas=[polygon('090150',-.004),polygon('240150',.996)];
const schools=[
  {id:'p',name:'Escuela Fiscal',lat:0,lon:0,sector:'Fiscal',code:'0901'},
  {id:'a',name:'Colegio Particular',lat:0,lon:.002,sector:'Particular',code:'0901'},
  {id:'u',name:'Colegio sin tarifario',lat:0,lon:.003,sector:'Particular',code:'0901'},
  {id:'r',name:'Escuela Fiscal Santa Elena',lat:0,lon:1,sector:'Fiscal',code:'2401'}
];
const fees={rows:[{siteId:'a',period:'may2026',basis:'maximum',grades:['4egb'],monthly:120,enrollment:120,installments:10}]};
const grid={radiiKm:[5],densityColumns:['school','all','public','private'],
  parishes:Object.fromEntries(areas.map(f=>[f.properties.code,
    [{count:1,means:[[.5,.4,.4,.4,0,0,0]],roadDeltaM:[]}]]))};
const scenario={weights:[100,0,0,0,0,0],radius:5,scope:'all',limit:3};
test('school budget caps only schools with documented tuition; unpriced private schools remain unknown',()=>{
  const sites=schoolCatalog(schools,fees,{period:'may2026',grade:'4egb'});
  const priceSchool=sites.find(x=>x.id==='a');
  assert.equal(schoolEligible(priceSchool,{maxFee:100}),false);
  assert.equal(schoolEligible(priceSchool,{maxFee:110}),true);
  const counts=schoolAccessCounts(areas,sites,{radius:5,maxFee:100});
  assert.equal(counts.get('090150').eligible,1);
  assert.equal(counts.get('090150').unpricedPrivate,1);
  assert.equal(counts.get('240150').eligible,1);
  assert.ok(Math.abs(schoolPoint(areas[0]).lat)<.01);
  const near=nearbyBudgetSchools({lat:0,lon:0},sites,{radius:5,maxFee:120});
  assert.ok(near[0].eligible);
  assert.equal(near.filter(x=>x.eligible).length,2);
});
test('an affordable extra school changes the actual parish suitability score',()=>{
  const sites=schoolCatalog(schools,fees,{period:'may2026',grade:'4egb'});
  const baseScores=scoreParishes(grid,scenario);
  const low=budgetedSchoolScores({areas,sites,scenario,baseScores,grid,minFee:0,maxFee:100});
  const high=budgetedSchoolScores({areas,sites,scenario,baseScores,grid,minFee:0,maxFee:120});
  close(low.scores.get('090150').score,100);
  close(low.scores.get('240150').score,100);
  close(high.scores.get('090150').score,100);
  close(high.scores.get('240150').score,50);
  assert.equal(high.access.get('090150').eligible,2);
});
