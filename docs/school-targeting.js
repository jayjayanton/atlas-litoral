import {distanceKm,featureAt,normalize} from './model.js';
import {scoreParishes} from './parish-suitability.js';
import {isValidWeights} from './suitability-model.js';
import {schoolMonthlyEquivalent} from './buyer-school-model.js';

// Schools are grouped by campus, not by programme/grade, to avoid double counts.
// A ministerial "maximum" is an AUTHORIZED CEILING, not a verified actual fee.
export function schoolCatalog(schools,feeData,{period='may2026',grade='4egb'}={}) {
  const rows=new Map();
  for(const r of feeData?.rows||[]) {
    if(r.period===period && r.grades?.includes(grade) && Number.isFinite(r.monthly) && r.monthly>=0)
      rows.set(r.siteId,r);
  }
  const seen=new Set(),items=[];
  for(const s of schools||[]) {
    if(!['09','24'].includes(String(s.code).slice(0,2))||
      !Number.isFinite(s.lat)||!Number.isFinite(s.lon))continue;
    const key=[s.code,normalize(s.name),s.lat,s.lon].join('|');
    if(seen.has(key))continue;
    seen.add(key);
    const publicSchool=['Fiscal','Municipal'].includes(s.sector);
    const fee=rows.get(s.id)||null;
    const feeCost=schoolMonthlyEquivalent(fee);
    items.push({...s,publicSchool,fee,feeCost,feeType:fee?.basis==='published'?'Precio publicado':
      fee?.basis==='maximum'?'Máximo autorizado':'Sin precio documentado'});
  }
  return items;
}
export function schoolEligible(s,{minFee=0,maxFee=Infinity,scope='all'}={}) {
  if(!['all','public','private'].includes(scope)||!Number.isFinite(minFee)||
    minFee<0||maxFee<minFee)return false;
  if(s.publicSchool)return scope!=='private'&&minFee===0;
  if(scope==='public')return false;
  // Compare an annualized reference of enrollment plus monthly pensions;
  // incomplete prices cannot establish affordability.
  return s.feeCost?.complete===true && Number.isFinite(s.feeCost.monthlyEquivalent) &&
    s.feeCost.monthlyEquivalent>=minFee&&s.feeCost.monthlyEquivalent<=maxFee;
}
export function schoolPoint(feature) {
  const polygons=feature.geometry.type==='Polygon'?[feature.geometry.coordinates]:feature.geometry.coordinates;
  let ring=null,largest=-1,centroid=null;
  for(const polygon of polygons) {
    const r=polygon[0];
    let area=0,cx=0,cy=0;
    for(let i=0;i<r.length-1;i++){
      const cross=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];
      area+=cross;cx+=(r[i][0]+r[i+1][0])*cross;cy+=(r[i][1]+r[i+1][1])*cross;
    }
    if(Math.abs(area)>largest){largest=Math.abs(area);ring=r;
      centroid=Math.abs(area)>1e-12?[cx/(3*area),cy/(3*area)]:null;}
  }
  if(!ring?.length)return null;
  const x=centroid?.[0]??ring[0][0],y=centroid?.[1]??ring[0][1];
  if(featureAt([feature],y,x))return {lat:y,lon:x};
  // A concave parish can have its centroid outside; anchor on the first edge.
  return {lat:(ring[0][1]+ring[1][1])/2,lon:(ring[0][0]+ring[1][0])/2};
}
function near(center,site,radius) {
  if(!center)return false;
  if(Math.abs(center.lat-site.lat)>radius/110||
     Math.abs(center.lon-site.lon)>radius/110/Math.max(.5,Math.cos(center.lat*Math.PI/180)))return false;
  return distanceKm(center.lat,center.lon,[site.lon,site.lat])<=radius;
}
export function nearbyBudgetSchools(point,sites,options={}) {
  if(!point||!Number.isFinite(point.lat)||!Number.isFinite(point.lon))return [];
  const radius=options.radius||5;
  return sites.filter(site=>near(point,site,radius)).map(site=>({
    ...site,km:distanceKm(point.lat,point.lon,[site.lon,site.lat]),
    eligible:schoolEligible(site,options)
  })).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||a.km-b.km||a.name.localeCompare(b.name,'es'));
}
export function schoolAccessCounts(areas,sites,options={}) {
  const radius=options.radius||5;
  const result=new Map();
  for(const area of areas) {
    const center=schoolPoint(area);
    let known=0,eligible=0,publicSchools=0,privateSchools=0,unpricedPrivate=0;
    for(const site of sites){
      if(!near(center,site,radius))continue;
      if(site.publicSchool) {
        publicSchools++;
        known++;
      } else if(site.feeCost?.complete) {
        privateSchools++;
        known++;
      } else unpricedPrivate++;
      if(schoolEligible(site,options))eligible++;
    }
    result.set(area.properties.code,{eligible,known,publicSchools,privateSchools,unpricedPrivate,
      center,radius});
  }
  return result;
}
// Substitute only the school component of the six-weight suitability model.
// The other five components retain their underlying 500 m geographic model.
// The budgeted-school component is based on centres of parish polygons, so it
// is an indicative ACCESS measure rather than proof of school enrolment.
export function budgetedSchoolScores({areas,sites,scenario,baseScores,grid,
                                        minFee=0,maxFee,scope='all'}) {
  if(!isValidWeights(scenario?.weights)||!Number.isFinite(maxFee)||maxFee<0)
    return {scores:baseScores,access:new Map(),active:false};
  const schoolWeight=scenario.weights[0];
  if(!schoolWeight)return {scores:baseScores,access:new Map(),active:false};
  const countOptions={radius:scenario.radius,minFee,maxFee,scope};
  const access=schoolAccessCounts(areas,sites,countOptions);
  const regionMax=Math.max(0,...[...access].filter(([code])=>/^\d{6}$/.test(code)).map(([,row])=>row.eligible));
  const others=[0,...scenario.weights.slice(1)];
  const otherWeight=others.reduce((sum,n)=>sum+n,0);
  const otherScores=otherWeight?scoreParishes(grid,{...scenario,weights:others}):null;
  const totalWeight=scenario.weights.reduce((sum,n)=>sum+n,0),scores=new Map();
  for(const [code,base] of baseScores) {
    const row=access.get(code);
    if(!row||!Number.isFinite(base?.score)||!regionMax){
      scores.set(code,{...base,score:null,validCells:0});
      continue;
    }
    const other=otherScores?.get(code);
    if(otherWeight && !Number.isFinite(other?.score)){
      scores.set(code,{...base,score:null,validCells:0});
      continue;
    }
    const schoolScore=100*row.eligible/regionMax;
    const score=(schoolWeight*schoolScore+(otherWeight?(otherWeight*other.score):0))/totalWeight;
    scores.set(code,{...base,score,schoolBudgetScore:schoolScore,eligibleSchools:row.eligible});
  }
  return {scores,access,active:true,regionMax};
}
