import {incomeRangeProvinces} from './income-range.js';
import {occupationAdjustedRows} from './professional-income-model.js';
export const SPACING=500,R=6378137;
export const scopes={gye:'Guayaquil · cabecera censal 090150','09':'Guayas','24':'Santa Elena',both:'Guayas y Santa Elena'};
const sum=a=>a.reduce((x,y)=>x+y,0),count=n=>Number.isSafeInteger(n)&&n>=0,finite=Number.isFinite;
export function project(lat,lon){const r=Math.PI/180;return [R*lon*r,R*Math.log(Math.tan(Math.PI/4+lat*r/2))];}
export function unproject(x,y){return {lat:(2*Math.atan(Math.exp(y/R))-Math.PI/2)*180/Math.PI,lon:x/R*180/Math.PI};}
export function inScope(code,scope){return typeof code==='string'&&/^\d{12}$/.test(code)&&(scope==='gye'?code.startsWith('090150'):scope==='both'?['09','24'].includes(code.slice(0,2)):code.startsWith(scope));}
export function validateOptions(o){
 if(!Object.hasOwn(scopes,o.scope))throw Error('Elige un ámbito de estudio.');
 if(!Number.isInteger(o.threshold)||o.threshold<500||o.threshold>6000||o.threshold%100)throw Error('Ingreso: $500–$6.000 en pasos de $100.');
 if(!finite(o.radius)||o.radius<.5||o.radius>20||!Number.isInteger(o.radius*2))throw Error('Radio: 0,5–20 km en pasos de 0,5 km.');
 if(!['age','occupation'].includes(o.model)||!['count','share','density'].includes(o.metric))throw Error('Modelo o estadística inválidos.');
 if(!count(o.minCount)||o.minCount>1000000||!finite(o.minShare)||o.minShare<0||o.minShare>1||![5,10,20].includes(o.limit))throw Error('Revisa los filtros y el número de focos.');
 return {...o,model:o.scope==='gye'?o.model:'age'};
}
const weighted=(h,p)=>h.reduce((s,n,i)=>s+n*p[i],0);
// Observed census household masses; model estimates only, never individuals.
export function sectorEconomy({residents,households,withoutAge={},distribution,calibration,occupation,options}){
 const o=validateOptions(options),refs=incomeRangeProvinces(distribution,o.threshold,null);
 const ages=Object.fromEntries(Object.entries(refs).map(([p,groups])=>[p,groups.map(g=>g.shares[0])]));
 const zones=new Map(),points=[],seen=new Set();
 if(!Array.isArray(residents?.sectors)||!households)throw Error('Datos censales incompletos.');
 for(const [code,lat,lon] of residents.sectors){
  if(!inScope(code,o.scope))continue;
  const h=households[code],unknown=withoutAge[code]??0,age=ages[code.slice(0,2)];
  if(seen.has(code)||!Array.isArray(h)||h.length!==4||!h.every(count)||!count(unknown)||!finite(lat)||!finite(lon)||Math.abs(lat)>10||lon< -85||lon> -75||age?.length!==4)throw Error('Sector censal no válido: '+code);
  seen.add(code);
  const n=sum(h),expected=weighted(h,age),zoneCode=code.slice(0,9);
  const z=zones.get(zoneCode)||{code:zoneCode,homes:[0,0,0,0],eligibleHouseholds:0,estimatedHouseholds:0};
  z.homes=z.homes.map((x,i)=>x+h[i]);z.eligibleHouseholds+=n;z.estimatedHouseholds+=expected;zones.set(zoneCode,z);
  points.push({code,zoneCode,lat,lon,homes:h,total:n+unknown,modeled:n,expected});
 }
 if(!points.length||Object.keys(households).some(c=>inScope(c,o.scope)&&!seen.has(c)))throw Error('Puntos y conteos censales no coinciden.');
 const zrows=[...zones.values()].filter(z=>z.eligibleHouseholds).map(z=>({...z,share:z.estimatedHouseholds/z.eligibleHouseholds}));
 let adjustment={applied:false,reason:'age_only',total:zrows.length,adjusted:0,excluded:0};
 if(o.model==='occupation'){
  adjustment=occupationAdjustedRows(zrows,calibration,occupation,{incomeModel:'occupation',areaLevel:'zone',parent:'090150',method:'buyer',lower:o.threshold,upper:100000});
  if(adjustment.applied){
   const supported=new Map(adjustment.rows.map(z=>[z.code,z]));
   const m=calibration.provinces['09'],i=calibration.thresholds.indexOf(o.threshold),w=m.occupationWeight,age=m.ageSurvival.map(a=>a[i]);
   // Uniform zone occupational component + sector age component. This
   // preserves zone totals without inventing a within-zone occupation table.
   for(const p of points){const z=supported.get(p.zoneCode);
    p.expected=z?(1-w)*weighted(p.homes,age)+w*p.modeled*z.professionIncomeShare:0;
    if(!z)p.modeled=0;
   }
  }
 }
 return {points,adjustment,model:adjustment.applied?'occupation':'age',zoneCount:zones.size,
  total:points.reduce((s,p)=>s+p.total,0),modeled:points.reduce((s,p)=>s+p.modeled,0),expected:points.reduce((s,p)=>s+p.expected,0)};
}
export function polygons(f){const g=f.geometry;return g?.type==='Polygon'?[g.coordinates]:g?.type==='MultiPolygon'?g.coordinates:[];}
export function gridFor(features,points,spacing=SPACING){
 let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
 const add=(lat,lon)=>{const [x,y]=project(lat,lon);w=Math.min(w,x);s=Math.min(s,y);e=Math.max(e,x);n=Math.max(n,y);};
 for(const f of features)for(const poly of polygons(f))for(const ring of poly)for(const [lon,lat] of ring)add(lat,lon);
 for(const p of points)add(p.lat,p.lon);
 if(![w,s,e,n].every(finite))throw Error('Sin límites de la malla.');
 const x0=Math.floor(w/spacing)*spacing,y0=Math.floor(s/spacing)*spacing,width=Math.ceil((e-x0)/spacing)+1,height=Math.ceil((n-y0)/spacing)+1;
 if(width<1||height<1||width*height>700000)throw Error('Malla demasiado grande.');
 return {x0,y0,width,height,spacing};
}
export function cellIndex(g,lat,lon){
 const [x,y]=project(lat,lon),c=Math.floor((x-g.x0)/g.spacing),r=Math.floor((y-g.y0)/g.spacing);
 return c>=0&&c<g.width&&r>=0&&r<g.height?r*g.width+c:-1;
}
export function cellCenter(g,i){return unproject(g.x0+(i%g.width+.5)*g.spacing,g.y0+(Math.floor(i/g.width)+.5)*g.spacing);}
export function rasterize(g,points){
 const n=g.width*g.height,totals=new Float64Array(n),modeled=new Float64Array(n),expected=new Float64Array(n),sectors=new Float64Array(n);
 for(const p of points){
  const i=cellIndex(g,p.lat,p.lon);
  if(i<0||![p.total,p.modeled,p.expected].every(finite)||p.total<0||p.modeled<0||p.modeled>p.total||p.expected<0||p.expected>p.modeled+1e-8)throw Error('Masa censal no válida.');
  totals[i]+=p.total;modeled[i]+=p.modeled;expected[i]+=p.expected;sectors[i]++;
 }
 return {totals,modeled,expected,sectors};
}
export function diskOffsets(r){
 const rows=[];let cells=0;
 for(let dy=-Math.floor(r);dy<=Math.floor(r);dy++){const dx=Math.floor(Math.sqrt(Math.max(0,r*r-dy*dy))+1e-9);rows.push([dy,dx]);cells+=2*dx+1;}
 return {rows,cells};
}
function prefix(values,w,h){
 const stride=w+1,out=new Float64Array(stride*h);
 for(let y=0;y<h;y++){let run=0;for(let x=0;x<w;x++){run+=values[y*w+x];out[y*stride+x+1]=run;}}
 return out;
}
// Circular moving sum using row prefix sums: each sector mass contributes
// once within each disk. Distinct windows can overlap; do not sum them.
export function focalStatistics(g,mask,masses,radiusKm){
 const {width:w,height:h,spacing,y0}=g,n=w*h,stride=w+1;
 if(mask.length!==n||!finite(radiusKm)||radiusKm<.5||radiusKm>20)throw Error('Radio o máscara inválidos.');
 const src=[masses.expected,masses.modeled,masses.totals,masses.sectors,mask].map(a=>{if(a.length!==n)throw Error('Mallas incompatibles.');return prefix(a,w,h);});
 const out=Array.from({length:4},()=>new Float64Array(n)),scopeFraction=new Float32Array(n);
 for(let y=0;y<h;y++){
  const lat=unproject(0,y0+(y+.5)*spacing).lat*Math.PI/180,{rows,cells}=diskOffsets(radiusKm*1000/(spacing*Math.cos(lat)));
  const spans=rows.filter(([dy])=>y+dy>=0&&y+dy<h).map(([dy,dx])=>[(y+dy)*stride,dx]);
  for(let x=0;x<w;x++){
   const at=y*w+x;if(!mask[at])continue;
   let e=0,m=0,t=0,s=0,a=0;
   for(const [p,dx] of spans){
    const l=p+Math.max(0,x-dx),r=p+Math.min(w,x+dx+1);
    e+=src[0][r]-src[0][l];m+=src[1][r]-src[1][l];t+=src[2][r]-src[2][l];s+=src[3][r]-src[3][l];a+=src[4][r]-src[4][l];
   }
   out[0][at]=Math.min(m,Math.max(0,e));out[1][at]=m;out[2][at]=t;out[3][at]=s;scopeFraction[at]=Math.min(1,a/cells);
  }
 }
 return {grid:g,mask,expected:out[0],modeled:out[1],totals:out[2],sectors:out[3],scopeFraction,radiusKm,areaKm2:Math.PI*radiusKm*radiusKm};
}
export function readCell(surface,i){
 if(i<0||i>=surface.mask.length||!surface.mask[i])return null;
 const total=surface.totals[i],modeled=surface.modeled[i],expected=surface.expected[i],coverage=total?modeled/total:0;
 return {...cellCenter(surface.grid,i),index:i,total,modeled,expected,share:modeled?expected/modeled:null,density:expected/surface.areaKm2,
  sectors:surface.sectors[i],coverage,scopeFraction:surface.scopeFraction[i],valid:modeled>=50&&coverage>=.8&&finite(expected)};
}
export function passes(row,o){return !!row?.valid&&row.expected>=o.minCount&&row.share>=o.minShare;}
export function metric(row,key){return key==='share'?100*row.share:key==='density'?row.density:row.expected;}
export function focalRanking(surface,o){
 const candidates=[];let valid=0,maximum=0;
 for(let i=0;i<surface.mask.length;i++){const row=readCell(surface,i);if(!row?.valid)continue;valid++;if(!passes(row,o))continue;
  const value=metric(row,o.metric);maximum=Math.max(maximum,value);candidates.push({index:i,value,expected:row.expected});}
 candidates.sort((a,b)=>b.value-a.value||b.expected-a.expected||a.index-b.index);
 const selected=[],{width,spacing}=surface.grid,r=o.radius*1000/spacing;
 for(const c of candidates){
  if(selected.some(s=>Math.hypot(c.index%width-s.index%width,Math.floor(c.index/width)-Math.floor(s.index/width))<r))continue;
  selected.push({...readCell(surface,c.index),rank:selected.length+1,value:c.value});if(selected.length>=o.limit)break;
 }
 return {selected,candidates,valid,maximum};
}
