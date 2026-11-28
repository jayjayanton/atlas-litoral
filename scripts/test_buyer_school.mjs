import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {buyerProfile,schoolMonthlyEquivalent,compareSchoolBudgets} from '../docs/buyer-school-model.js';

const json=name=>JSON.parse(readFileSync(new URL('../docs/data/infra/'+name,import.meta.url)));
const point={name:'VELIN Tower',lat:-2.18376,lon:-79.9799};

test('a 160,000 USD apartment uses an actual mortgage payment, not 30% of its sale price',()=>{
  const p=buyerProfile({price:160000,down:20,rate:8,years:20,paymentShare:30,educationShare:10,children:1});
  assert.equal(p.downPayment,32000);
  assert.equal(p.principal,128000);
  assert.ok(Math.abs(p.mortgagePayment-1070.6432883)<.001);
  assert.ok(Math.abs(p.householdIncome-3568.810961)<.001);
  assert.equal(p.incomeFloor,3600);
  assert.ok(Math.abs(p.tuitionBudgetPerChild-249.8167673)<.001);
  assert.ok(Math.abs(buyerProfile({price:160000,down:20,rate:0,years:20,paymentShare:30,
    educationShare:10,children:1}).mortgagePayment-128000/240)<1e-9);
  assert.equal(buyerProfile({price:0}),null);
  assert.equal(buyerProfile({price:160000,paymentShare:0}),null);
});

test('documented school annual fees are allocated across twelve budgeting months',()=>{
  const cost=schoolMonthlyEquivalent({monthly:200,enrollment:120,installments:10});
  assert.deepEqual(cost,{monthlyEquivalent:(200*10+120)/12,complete:true,assumedMonths:false,months:10});
  const upper=schoolMonthlyEquivalent({monthly:200,enrollment:120,installments:null});
  assert.deepEqual(upper,{monthlyEquivalent:210,complete:true,assumedMonths:true,months:12});
  assert.equal(schoolMonthlyEquivalent({monthly:null}),null);
});

test('the school matching selector does not treat missing tuition as zero',()=>{
  const schools=json('schools.json'),fees=json('school-fees.json');
  const p=buyerProfile({price:160000,down:20,rate:8,years:20,paymentShare:30,educationShare:10,children:1});
  const basic={schools,fees,point,period:'may2026',grade:'4egb',radiusKm:5,maxPerChild:p.tuitionBudgetPerChild};
  const matches=compareSchoolBudgets(basic);
  assert.ok(matches.fiscal.length>0);
  assert.ok(matches.priced>0);
  assert.ok(matches.affordable.length>0);
  assert.ok(matches.affordable.every(r=>r.cost.complete&&r.cost.monthlyEquivalent<=p.tuitionBudgetPerChild));
  assert.ok(matches.affordable.every(r=>['Particular','Fiscomisional'].includes(r.sector)));
  assert.ok(matches.fiscal.every(r=>r.sector==='Fiscal'));
  assert.ok(matches.nearby>=matches.fiscal.length+matches.priced+matches.unpriced);
  const low=compareSchoolBudgets({...basic,maxPerChild:50});
  assert.ok(low.affordable.length<matches.affordable.length);
  const tuitionRange=compareSchoolBudgets({...basic,minPerChild:200});
  assert.ok(tuitionRange.affordable.every(item=>item.cost.monthlyEquivalent>=200));
  assert.ok(tuitionRange.affordable.length<=matches.affordable.length);
  assert.ok(tuitionRange.belowRange>=0);
  const fiscal=compareSchoolBudgets({...basic,kind:'Fiscal'});
  assert.equal(fiscal.affordable.length,0);
  assert.deepEqual(fiscal.fiscal,matches.fiscal);
  const privateOnly=compareSchoolBudgets({...basic,kind:'Particular'});
  assert.equal(privateOnly.fiscal.length,0);
  assert.ok(privateOnly.affordable.length>0);
});
