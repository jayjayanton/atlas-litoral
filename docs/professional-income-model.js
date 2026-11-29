// Experimental survey-calibrated income estimator for the *whole* Guayaquil
// census parish's zones. The census contains separate age and occupation
// marginals, not joint age x occupation counts. A convex mixture can therefore
// be evaluated from the published aggregates without inventing intersections.
const finite=x=>Number.isFinite(x);
const probability=x=>finite(x)&&x>=0&&x<=1;
const positiveInteger=x=>Number.isSafeInteger(x)&&x>0;
export function occupationAdjustedRows(rows,calibration,occupations,query) {
  const fallback=reason=>({rows,applied:false,reason,total:rows.length,adjusted:0,excluded:0});
  if(query?.incomeModel!=='occupation')return fallback('age_only');
  if(query.areaLevel!=='zone'||query.parent!=='090150'||
     !['buyer','buyer-suitability'].includes(query.method)||query.upper!==100000)
    return fallback('scope');
  const m=calibration?.provinces?.['09'],metadata=calibration?.metadata;
  if(metadata?.status!=='survey_validated_experimental'||metadata?.target!=='ing_mon_cor'||
     metadata?.split!=='five nested PSU-grouped folds'||metadata?.occupationColumn!=='PA20_2'||
     !m?.adopt||!probability(m.occupationWeight)||m.occupationWeight<=0||
     occupations?.metadata?.sourceIntegrityValidated!==true||
     occupations?.metadata?.status!=='observed_occupation_counts_with_derived_household_flags')
    return fallback('unverified');
  const t=query.lower,i=calibration.thresholds?.indexOf(t)??-1,metric=m.thresholdMetrics?.[String(t)];
  if(i<0||metric?.passed!==true)return fallback('threshold');
  const age=m.ageSurvival?.map(a=>a[i]),occ=m.professionalSurvival?.map(a=>a[i]);
  if(age?.length!==4||occ?.length!==2||![...age,...occ].every(probability))
    return fallback('unverified');
  let excluded=0,allHomes=0,usedHomes=0;
  const adjusted=[];
  for(const row of rows) {
    const n=row.eligibleHouseholds;
    if(positiveInteger(n))allHomes+=n;
    const observed=occupations.zones?.[row.code],p=observed?.professionalHouseholds,total=observed?.households;
    // The occupation base and age-known base must be comparable. Do not fill
    // suppressed groups, or apply full-zone occupation counts to partial zones.
    if(!/^090150\d{3}$/.test(row.code)||!positiveInteger(n)||n<50||
       !positiveInteger(total)||total<50||!Number.isSafeInteger(p)||p<0||p>total||
       Math.abs(total-n)/total>.05||!Array.isArray(row.homes)||row.homes.length!==4||
       !row.homes.every(x=>Number.isSafeInteger(x)&&x>=0)||
       row.homes.reduce((a,b)=>a+b,0)!==n||!probability(row.share)){
      excluded++;continue;
    }
    const q=p/total,ageShare=row.homes.reduce((s,h,a)=>s+h*age[a],0)/n,
      professionShare=(1-q)*occ[0]+q*occ[1],w=m.occupationWeight,
      share=(1-w)*ageShare+w*professionShare;
    if(!probability(share)){excluded++;continue;}
    usedHomes+=n;
    adjusted.push({...row,baselineShare:row.share,baselineEstimatedHouseholds:row.estimatedHouseholds,
      ageCalibrationShare:ageShare,professionIncomeShare:professionShare,
      professionalHouseholds:p,professionalHouseholdShare:q,occupationHouseholdBase:total,
      share,estimatedHouseholds:n*share,incomeModel:'occupation'});
  }
  // Don't silently compare differently-covered populations. Require most of
  // the requested household universe and report omitted zones explicitly.
  if(!adjusted.length||!allHomes||usedHomes/allHomes<.70)return fallback('coverage');
  return {rows:adjusted,applied:true,reason:'validated_threshold',total:rows.length,
    adjusted:adjusted.length,excluded,coverage:usedHomes/allHomes,metric,weight:m.occupationWeight,
    surveyHouseholds:m.n};
}
