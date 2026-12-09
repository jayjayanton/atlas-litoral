import {estimatedShare} from './income-map.js';
import {distanceKm,featureAt} from './model.js';

// Sub-parish demographic counts come directly from INEC census sector rows.
// Income probabilities still come from the *province*, stratified by age of
// household representative. These are area-level estimates, not individual pay.
const sum=values=>values.reduce((a,b)=>a+b,0);
const hasPoint=p=>Number.isFinite(p?.lat)&&Number.isFinite(p?.lon);
const center=(zone,index)=>{
  const [,south,west,north,east]=index.zones[zone];
  return {lat:(south+north)/2,lon:(west+east)/2};
};

export function zoneCodesFor(parent,index) {
  const prefix=String(parent||'').startsWith('gye-')?'090150':String(parent||'');
  return Object.keys(index?.zones||{}).filter(z=>z.startsWith(prefix)).sort();
}

function aggregateZones(sectors, parent, index) {
  const zones = new Map();
  for (const sector of sectors) {
    let zone = zones.get(sector.zone);
    if (!zone) {
      zone = {code:sector.zone, kind:'Zona censal', name:'Zona '+sector.zone.slice(6),
        parent, zone:sector.zone, homes:[0,0,0,0], rings:[], points:[],
        position:{lat:0,lon:0}, residentPopulation:0};
      zones.set(sector.zone, zone);
    }
    const households = sum(sector.homes);
    sector.homes.forEach((count, i) => { zone.homes[i] += count; });
    zone.position.lat += sector.position.lat * households;
    zone.position.lon += sector.position.lon * households;
    zone.rings.push(sector.rings);
    zone.points.push(sector.position);
    zone.residentPopulation += sector.residents;
  }

  for (const zone of zones.values()) {
    const households = sum(zone.homes);
    zone.position = households ? {
      lat:zone.position.lat / households, lon:zone.position.lon / households
    } : center(zone.code, index);
  }
  return [...zones.values()];
}

// All municipal Guayaquil child sectors use the official census parent code,
// but membership in an urban parish is assigned from each sector's published
// interior point (NOT from the geometry's centroid or from its whole footprint).
export function subdivisionRowsFromZones({blocks,zones,parent,level='zone',zone='',index,
      innerPoints=new Map(),municipal=null,band=0,provinces,minHouseholds=30,point=null}) {
  if(!['zone','sector'].includes(level)||!zones?.length||!Number.isInteger(minHouseholds)||minHouseholds<0)
    return {rows:[],covered:0,discarded:0,eligible:0};
  if (String(parent).startsWith('gye-') && municipal?.properties?.code !== parent)
    throw new Error('Falta el límite de la parroquia municipal seleccionada.');
  const raw=[];
  for(const id of zones){
    if(level==='sector'&&id!==zone)continue;
    for(const [part,counts,rings] of blocks[id]||[]){
      const code=id+part;
      const inside=innerPoints.get(code);
      if(municipal && (!inside||!featureAt([municipal],inside.lat,inside.lon)))continue;
      if(!Array.isArray(counts)||counts.length<8)continue;
      const homes=counts.slice(4,8);
      if(homes.some(n=>!Number.isSafeInteger(n)||n<0))continue;
      const position=inside||center(id,index);
      raw.push({code,zone:id,homes,rings,position,residents:sum(counts.slice(0,4))});
    }
  }
  const eligible=raw.reduce((n,row)=>n+sum(row.homes),0);
  const candidates=level==='sector'?raw.map(row=>({
      code:row.code,kind:'Sector censal',name:'Zona '+row.zone.slice(6)+' · Sector '+row.code.slice(9),
      parent,zone:row.zone,homes:row.homes,rings:[row.rings],position:row.position,points:[row.position],
      residentPopulation:row.residents
    })):aggregateZones(raw,parent,index);
  const provinceCode=String(parent).startsWith('gye-')?'09':String(parent).slice(0,2);
  const refs=provinces?.[provinceCode],out=[];
  for(const candidate of candidates) {
    const base=sum(candidate.homes);
    if(base<minHouseholds)continue;
    const share=band!=null&&refs?estimatedShare(candidate.homes,refs,band):null;
    if(band!=null&&(!Number.isFinite(share)||share<0||share>1))continue;
    const km=hasPoint(point)?distanceKm(point.lat,point.lon,[candidate.position.lon,candidate.position.lat]):null;
    out.push({...candidate,share,eligibleHouseholds:base,estimatedHouseholds:share==null?null:base*share,
      distanceKm:km,canton:String(parent).startsWith('gye-')?'0901':String(parent).slice(0,4)});
  }
  return {rows:out,covered:out.length,discarded:candidates.length-out.length,eligible,rawSectors:raw.length};
}

export function rankSubdivisions(rows,{method='buyer',limit=5,minShare=0,minScore=0,
   order='households',referenceScore=null}={}) {
  const scored=!['income','buyer','nearby'].includes(method);
  const candidates=[];
  for(const row of rows) {
    if(scored && !Number.isFinite(row.score))continue;
    const useIncome=method!=='suitability' && row.share!=null;
    if(useIncome && (row.share<=0 || row.share<minShare))continue;
    if(!useIncome && ['income','buyer','buyer-suitability'].includes(method))continue;
    if(method==='minimum' && row.score<minScore)continue;
    let priority=row.score;
    if(method==='income')priority=row.estimatedHouseholds;
    else if(method==='buyer')priority=order==='households'?row.estimatedHouseholds:100*row.share;
    else if(method==='buyer-suitability' && order==='households')priority=row.estimatedHouseholds*row.score/100;
    else if(scored && useIncome)priority=row.score*row.share;
    const difference=method==='similar'&&Number.isFinite(referenceScore)?row.score-referenceScore:null;
    candidates.push({...row,priority,difference});
  }
  function sort(a,b) {
    if(method==='nearby')return (a.distanceKm??Infinity)-(b.distanceKm??Infinity);
    if(method==='similar')return Math.abs(a.difference??Infinity)-Math.abs(b.difference??Infinity);
    return b.priority-a.priority;
  }
  candidates.sort((a,b)=>sort(a,b)||a.code.localeCompare(b.code,'es'));
  const size=Number.isInteger(limit) && limit>=1 && limit<=10 ? limit : 5;
  return {rows:candidates.slice(0,size),matchedCount:candidates.length,candidates};
}

// Decoded Leaflet polygon coordinates are [lat,lon] and may have nested rings.
// Let Leaflet normalize Polygon vs MultiPolygon before drawing selected shapes.
// Only top-ranked geometries are materialized for responsive mobile maps.
export function subdivisionFeature(row) {
  if(typeof L==='undefined')return null;
  const shapes=[];
  for(const rings of row.rings||[]){
    const g=L.polygon(rings).toGeoJSON().geometry;
    if(g?.type==='Polygon')shapes.push(g.coordinates);
    else if(g?.type==='MultiPolygon')shapes.push(...g.coordinates);
  }
  if(!shapes.length)return null;
  return {type:'Feature',properties:{code:row.code,name:row.name,kind:row.kind,canton:row.canton},
    geometry:{type:'MultiPolygon',coordinates:shapes}};
}
