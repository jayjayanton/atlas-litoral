import {buildDensityGrid,suitabilityFactors,weightedSuitability} from './suitability-model.js';
import {distanceKm} from './model.js';
import {schoolEligible} from './school-targeting.js';
import {readCompressedJSON} from './compressed-json.js';

let localGridRequest;
export function loadLocalGrid() {
  if (!localGridRequest) {
    const files = ['grid.json', 'density.json', 'amenity-distances.json.gz'];
    localGridRequest = Promise.all(files.map(name => readCompressedJSON('./data/infra/' + name)))
      .then(([grid, density, amenities]) => buildLocalGrid(grid, density, amenities))
      .catch(error => { localGridRequest = null; throw error; });
  }
  return localGridRequest;
}


// The atlas' 500 m suitability observations are coarser than many census
// sectors. Treat a nearby cell (<= 850 m) as a PROXY, never as a precise
// measurement inside a household's sector or a household-level record.
const key=(lat,lon)=>Math.floor(lat*100)+','+Math.floor(lon*100);
export function buildLocalGrid(grid,density,amenities) {
  const data=buildDensityGrid(grid,density,amenities),buckets=new Map();
  for(const c of data.cells) {
    const name=key(c.lat,c.lon);
    if(!buckets.has(name))buckets.set(name,[]);
    buckets.get(name).push(c);
  }
  return {...data,buckets,radiiKm:density.radiiKm,columns:density.columns};
}
export function nearestLocalCell(pos,data,maxKm=.85) {
  if(!Number.isFinite(pos?.lat)||!Number.isFinite(pos?.lon))return null;
  const lat=Math.floor(pos.lat*100),lon=Math.floor(pos.lon*100);
  let closest=null,lowest=maxKm;
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++) {
    for(const c of data.buckets.get((lat+a)+','+(lon+b))||[]) {
      const km=distanceKm(pos.lat,pos.lon,[c.lon,c.lat]);
      if(km<=lowest){closest=c;lowest=km;}
    }
  }
  return closest;
}
// A changed scenario reuses each census point's cell, including a missing match.
// Scores and budget-dependent school counts still use the current inputs.
const censusCellsByGrid=new WeakMap();
function cellAtCensusPoint(point,grid) {
  if(!Number.isFinite(point?.lat)||!Number.isFinite(point?.lon))return null;
  let cells=censusCellsByGrid.get(grid);
  if(!cells) {
    cells=new Map();
    censusCellsByGrid.set(grid,cells);
  }
  const coordinate=point.lat+','+point.lon;
  let cell=cells.get(coordinate);
  if(cell===undefined) {
    cell=nearestLocalCell(point,grid);
    cells.set(coordinate,cell);
  }
  return cell;
}
function countAffordable(point,sites,options) {
  const radius=options.radius,latSpan=radius/110;
  let count=0;
  for(const site of sites){
    if(Math.abs(site.lat-point.lat)>latSpan)continue;
    if(Math.abs(site.lon-point.lon)>latSpan/Math.max(.5,Math.cos(point.lat*Math.PI/180)))continue;
    if(distanceKm(point.lat,point.lon,[site.lon,site.lat])<=radius)count++;
  }
  return count;
}
export function scoreSubdivisions(rows,scenario,data,schoolBudget=null) {
  const ri=data.radiiKm.indexOf(scenario.radius),hi=data.columns.indexOf(scenario.scope);
  if(ri<0||hi<0)return rows.map(row=>({...row,score:null,validCells:0,cells:0}));
  const selected=schoolBudget?.enabled&&scenario.weights[0]>0&&schoolBudget.sites;
  const eligible=selected?schoolBudget.sites.filter(s=>schoolEligible(s,{
    minFee:schoolBudget.minFee,maxFee:schoolBudget.maxFee,scope:schoolBudget.scope
  })):[];
  // Within-parish normalization: no national, absolute-equivalent claims.
  const samples=rows.map(row=>{
    const points=row.points?.length?row.points:[row.position];
    return points.map(p=>{
      const cell=cellAtCensusPoint(p,data);
      return {p,cell,affordable:selected?countAffordable(p,eligible,{radius:scenario.radius}):null};
    });
  });
  const highest=selected?Math.max(0,...samples.flat().map(x=>x.affordable||0)):null;
  return rows.map((row,i)=>{
    let total=0,valid=0;
    const availableSchools=samples[i].reduce((n,s)=>n+(s.affordable||0),0);
    for(const {cell,affordable} of samples[i]){
      if(!cell?.counts?.[ri])continue;
      const densities=cell.counts[ri],factors=suitabilityFactors(
        densities[0],densities[hi],cell.roadKm,data.maxima[ri][0],
        data.maxima[ri][hi],scenario.limit,cell.amenityKm,scenario.radius
      );
      if(selected)factors[0]=highest>0?affordable/highest:0;
      const score=weightedSuitability(factors,scenario.weights);
      if(!Number.isFinite(score))continue;
      total+=score;valid++;
    }
    return {...row,score:valid?total/valid:null,cells:samples[i].length,validCells:valid,
      eligibleSchools:selected?availableSchools:null,schoolBudgetModel:!!selected};
  });
}
