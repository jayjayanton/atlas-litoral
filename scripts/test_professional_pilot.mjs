import assert from 'node:assert/strict';
import test from 'node:test';
import {rankProfessionalZones,professionalPilotStats,professionalIncomeAssociation} from '../docs/professional-pilot.js';
const source={
  metadata:{
    status:'observed_occupation_counts_with_derived_household_flags',
    sourceIntegrityValidated:true,
    pilot:{nComparableZones:3,spearmanProfessionalHouseholdShareVsModeled2000IncomeShare:.2,
      pearsonProfessionalHouseholdShareVsModeled2000IncomeShare:.3,top10Overlap:1}
  },
  zones:{
    '090150001':{households:100,employed:80,professionalHouseholds:25,
      healthProfessionalHouseholds:null},
    '090150002':{households:200,employed:120,professionalHouseholds:30,
      healthProfessionalHouseholds:12},
    '090150003':{households:90,employed:50,professionalHouseholds:11,
      healthProfessionalHouseholds:null}
  }
};
const input=[
  {code:'090150001',share:.2,estimatedHouseholds:20,eligibleHouseholds:100},
  {code:'090150002',share:.1,estimatedHouseholds:20,eligibleHouseholds:200},
  {code:'090150003',share:.4,estimatedHouseholds:36,eligibleHouseholds:90},
  {code:'240150001',share:.3,estimatedHouseholds:30,eligibleHouseholds:100}
];

test('observed professional households rank separately from modeled income; no joint counts are made',()=>{
 const count=rankProfessionalZones(source,input,{group:'professionalHouseholds',order:'count',limit:10});
 assert.deepEqual(count.rows.map(x=>x.code),['090150002','090150001','090150003']);
 assert.equal(count.rows[0].observedCount,30);
 assert.equal(count.rows[0].modeledHighIncomeCount,20);
 assert.equal(count.rows[0].observedShare,.15);
 assert.equal(count.matchedCount,3);
 const concentration=rankProfessionalZones(source,input,{group:'professionalHouseholds',order:'share',limit:10});
 assert.deepEqual(concentration.rows.map(x=>x.code),['090150001','090150002','090150003']);
 assert.ok(count.rows.every(x=>!Object.hasOwn(x,'highEarningProfessionals')));
});

test('suppressed healthcare-professional household counts remain unavailable rather than zero',()=>{
 const r=rankProfessionalZones(source,input,{group:'healthProfessionalHouseholds',order:'count',limit:10});
 assert.deepEqual(r.rows.map(x=>x.code),['090150002']);
 assert.equal(r.suppressedCount,2);
 assert.equal(r.rows[0].observedCount,12);
});
test('unverified and external-source data are not silently treated as census observations',()=>{
 const r=rankProfessionalZones({...source,metadata:{...source.metadata,sourceIntegrityValidated:false}},input);
 assert.equal(r.reason,'source_unverified');
 assert.equal(r.rows.length,0);
});
test('pilot association metadata explicitly labels the $2,000 fixed threshold',()=>{
 const s=professionalPilotStats(source);
 assert.equal(s.comparableZones,3);
 assert.equal(s.spearman,.2);
 assert.equal(s.top10Overlap,1);
});

test('the correlation follows the selected occupation and modeled income band',()=>{
 const rows=Array.from({length:40},(_,i)=>({code:'090150'+String(i).padStart(3,'0'),
    observedShare:(i+1)/100,modeledHighIncomeShare:(i+1)/200,
    observedHouseholds:100,eligibleHouseholds:120}));
 const positive=professionalIncomeAssociation(rows);
 assert.equal(positive.n,40);
 assert.ok(Math.abs(positive.spearman-1)<1e-10);
 assert.equal(positive.top10Overlap,10);
 assert.equal(positive.reliable,true);
 const inverse=professionalIncomeAssociation(rows.map(x=>({...x,modeledHighIncomeShare:1-x.modeledHighIncomeShare})));
 assert.ok(Math.abs(inverse.spearman+1)<1e-10);
 assert.equal(inverse.top10Overlap,0);
 assert.equal(professionalIncomeAssociation(rows.slice(0,4)).spearman,null);
});
