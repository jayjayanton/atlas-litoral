import test from 'node:test';
import assert from 'node:assert/strict';
import {mortgageQuote,biessMaxPrincipal,biessNominalRate,educationBudget,suggestedIncomeFloor,compareMortgageTerms,shortestAffordableMortgage,minimumDownPayment} from '../docs/mortgage-scenario.js';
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
  assert.equal(more.allowed,false);assert.ok(more.maxByProvider);
  assert.equal(more.principal,144000);assert.equal(more.payment,null);
  close(more.requiredDown,23786.8);
  close(more.deficit,7786.8);
  assert.equal(suggestedIncomeFloor(more),null);
});

test('BIESS tiers change with approved amount and term; private bank assumptions remain editable',()=>{
  assert.equal(biessNominalRate(90000,25),6.99);
  assert.equal(biessNominalRate(128000,15),7.99);
  assert.equal(biessNominalRate(128000,25),8.74);
  const bank=mortgageQuote({price:160000,down:20,years:25,share:30,provider:'bank',bankRate:8});
  assert.equal(bank.principal,128000);assert.equal(bank.annualRate,8);assert.equal(bank.allowed,true);
  assert.equal(mortgageQuote({price:160000,down:15,years:25,share:30,provider:'bank'}).allowed,false);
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

test('down payment of 50% reduces the principal and may cross into a lower BIESS rate tier',()=>{
  const q=mortgageQuote({price:160000,down:50,years:25,share:30,provider:'biess'});
  assert.equal(q.allowed,true);assert.equal(q.principal,80000);assert.equal(q.annualRate,6.99);
  close(q.payment,564.913);close(q.incomeRequired,1883.04);
  assert.equal(suggestedIncomeFloor(q),1900);
  const terms=compareMortgageTerms({price:160000,down:50,share:30,provider:'biess'});
  assert.deepEqual(terms.map(x=>x.years),[5,10,15,20,25]);
  assert.ok(terms[0].totalInterest<terms.at(-1).totalInterest);
  const shorter=shortestAffordableMortgage({price:160000,down:50,share:30,provider:'biess'},3500);
  assert.equal(shorter.years,9);
  assert.ok(shorter.payment<=1050);
  assert.equal(shortestAffordableMortgage({price:160000,down:50,share:30,provider:'biess'},100),null);
});

test('minimum down payment follows lender, loan amount and appraised value',()=>{
  close(minimumDownPayment({price:160000,appraisal:160000,provider:'biess'}).minimumPct,14.86675);
  close(minimumDownPayment({price:160000,appraisal:160000,provider:'bank'}).minimumPct,20);
  close(minimumDownPayment({price:160000,appraisal:150000,provider:'bank'}).minimumPct,25);
  const finance=mortgageQuote({price:160000,down:20,years:25,share:30,provider:'biess',existingDebts:250});
  close(finance.incomeRequired,3754.91);
});
