import {readCompressedJSON} from './compressed-json.js';
import {SPACING,scopes,validateOptions,sectorEconomy,gridFor,polygons,project,unproject,cellIndex,rasterize,focalStatistics,readCell,passes,metric,focalRanking} from './economic-focal-model.js';
const $=id=>document.getElementById(id),num=new Intl.NumberFormat('es-EC',{maximumFractionDigits:0}),dec=new Intl.NumberFormat('es-EC',{maximumFractionDigits:1}),pct=new Intl.NumberFormat('es-EC',{style:'percent',maximumFractionDigits:1});
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
const palette=['#e1f2ef','#b5dfd3','#74bdad','#328d80','#07594f'],grey='#bcbfbc';
const labels={count:'Hogares sobre el umbral',share:'Porcentaje de hogares',density:'Hogares / km² de círculo'};
const reasons={threshold:'el umbral no pasó la prueba ENIGHUR',coverage:'cobertura ocupacional insuficiente',unverified:'datos de calibración no disponibles',scope:'ámbito fuera del piloto'};
async function json(file){const r=await fetch('./data/'+file);if(!r.ok)throw Error('No se pudo cargar '+file);return r.json();}
function maskFor(g,features){
 const c=document.createElement('canvas');c.width=g.width;c.height=g.height;
 const ctx=c.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';
 for(const f of features)for(const p of polygons(f)){
  ctx.beginPath();for(const ring of p){ring.forEach(([lon,lat],i)=>{
   const [x,y]=project(lat,lon),a=(x-g.x0)/g.spacing,b=g.height-(y-g.y0)/g.spacing;
   if(i===0)ctx.moveTo(a,b);else ctx.lineTo(a,b);
  });ctx.closePath();}ctx.fill('evenodd');
 }
 const rgba=ctx.getImageData(0,0,g.width,g.height).data,mask=new Uint8Array(g.width*g.height);
 for(let y=0;y<g.height;y++)for(let x=0;x<g.width;x++)mask[y*g.width+x]=rgba[((g.height-y-1)*g.width+x)*4+3]>=128?1:0;
 return mask;
}
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const label=(v,k)=>k==='share'?dec.format(v)+' %':k==='density'?dec.format(v)+'/km²':num.format(Math.round(v));
function imageFor(surface,ranking,o){
 const g=surface.grid,c=document.createElement('canvas');c.width=g.width;c.height=g.height;
 const ctx=c.getContext('2d'),im=ctx.createImageData(g.width,g.height),shades=palette.map(rgb),muted=rgb(grey),max=ranking.maximum;
 for(let y=0;y<g.height;y++)for(let x=0;x<g.width;x++){
  const r=readCell(surface,y*g.width+x);if(!r?.valid)continue;
  const ok=passes(r,o),ix=max?Math.max(0,Math.min(4,Math.floor(metric(r,o.metric)/max*5))):0;
  const color=ok?shades[ix]:muted,i=((g.height-y-1)*g.width+x)*4;
  im.data[i]=color[0];im.data[i+1]=color[1];im.data[i+2]=color[2];im.data[i+3]=ok?220:105;
 }
 ctx.putImageData(im,0,0);return c.toDataURL('image/png');
}
function boundsFor(g){
 const a=unproject(g.x0,g.y0),b=unproject(g.x0+g.width*g.spacing,g.y0+g.height*g.spacing);
 return [[a.lat,a.lon],[b.lat,b.lon]];
}
export function initEconomicFocal({map,features,parishes,index,download,shareQuery}){
 const controls=$('economic-focal-controls'),results=$('economic-focal-results'),form=$('economic-focal-form'),
  status=$('focal-status'),detail=$('focal-detail'),tbody=$('focal-rank-rows'),scope=$('focal-scope'),model=$('focal-model'),button=$('focal-apply'),csv=$('focal-export'),share=$('focal-share');
 if(!controls||!index||!parishes?.some(f=>f.properties.code==='090150'))return null;
 const pane=map.createPane('economic-focal-surface');pane.style.zIndex=385;pane.style.pointerEvents='none';
 const markersPane=map.createPane('economic-focal-pins');markersPane.style.zIndex=442;
 const pins=L.layerGroup(),circle=L.layerGroup();
 let active=false,last=null,overlay=null,dataTask,calibrationTask,version=0,dirty=false,computing=false;
 const p=new URLSearchParams(location.search);
 for(const [id,key] of [['focal-scope','focalAmbito'],['focal-threshold','focalIngreso'],['focal-radius','focalRadio'],['focal-model','focalModelo'],['focal-metric','focalMetrica'],['focal-min-count','focalMinHogares'],['focal-min-share','focalMinPct'],['focal-limit','focalTop']])if(p.has(key))$(id).value=p.get(key);
 function updateModel(){
  const opt=model.querySelector('[value="occupation"]');opt.disabled=scope.value!=='gye';
  if(opt.disabled&&model.value==='occupation')model.value='age';
 }
 updateModel();
 const readOptions=()=>validateOptions({scope:scope.value,threshold:$('focal-threshold').valueAsNumber,radius:$('focal-radius').valueAsNumber,model:model.value,metric:$('focal-metric').value,minCount:$('focal-min-count').valueAsNumber,minShare:$('focal-min-share').valueAsNumber/100,limit:Number($('focal-limit').value)});
 function data(){
  if(!dataTask)dataTask=Promise.all([readCompressedJSON('./data/campaign-residents.json.gz'),readCompressedJSON('./data/campaign-households.json.gz'),json('parish-income-ranges.json')]).catch(e=>{dataTask=null;throw e;});
  return dataTask;
 }
 function calibrated(){
  if(!calibrationTask)calibrationTask=Promise.all([json('professional-income-calibration.json'),json('occupation-guayaquil-zones-2022.json')]).catch(()=>{calibrationTask=null;return [null,null];});
  return calibrationTask;
 }
 function clearMap(){overlay?.remove();overlay=null;pins.clearLayers();pins.remove();circle.clearLayers();circle.remove();}
 function legend(){
  $('legend-title').textContent='Focos económicos · ingreso mensual del hogar';
  const dest=$('legend');dest.replaceChildren();
  if(!last){dest.append(el('small',computing?'Calculando malla focal…':'Calcula un escenario para ver el mapa.'));return;}
  const {options:o,ranking:r}=last;
  dest.append(el('small','≥ $'+num.format(o.threshold)+' · radio '+dec.format(o.radius)+' km · '+labels[o.metric]+' · '+scopes[o.scope]));
  if(r.maximum>0)palette.forEach((c,i)=>{
   const k=el('span');k.className='key';const sw=el('i');sw.className='sw';sw.style.backgroundColor=c;
   k.append(sw,label(r.maximum*i/5,o.metric)+(i===4?' – ':' a menos de ')+label(r.maximum*(i+1)/5,o.metric));dest.append(k);
  });
  const k=el('span'),sw=el('i');k.className='key';sw.className='sw';sw.style.backgroundColor=grey;k.append(sw,'Fuera de filtros');dest.append(k);
  dest.append(el('small','Sin color: base insuficiente o fuera del ámbito. Celdas de 500 m aproximados; sin interpolación.'));
 }
 function focus(r,move){
  if(!last||!r)return;
  circle.clearLayers();L.circle([r.lat,r.lon],{radius:last.options.radius*1000,pane:'economic-focal-pins',interactive:false,weight:2.5,color:'#512840',dashArray:'6 5',fill:false}).addTo(circle);
  L.circleMarker([r.lat,r.lon],{pane:'economic-focal-pins',radius:4,weight:2,color:'#fff',fillColor:'#512840',fillOpacity:1,interactive:false}).addTo(circle);
  const title=el('strong',r.rank?'Foco '+r.rank:'Centro de la malla');
  const values=el('p',r.valid?'≈ '+num.format(Math.round(r.expected))+' hogares de '+num.format(r.modeled)+' con estimación ('+pct.format(r.share)+') · '+dec.format(r.density)+' hogares/km² de círculo.':'Sin estimación publicable: se requieren ≥50 hogares modelados y ≥80 % de cobertura.');
  const note=el('small',(r.valid?(passes(r,last.options)?'Cumple filtros':'Fuera de filtros'):'Datos insuficientes')+' · '+num.format(r.sectors)+' puntos de sectores · cobertura '+pct.format(r.coverage)+' · '+pct.format(r.scopeFraction)+' del círculo en el ámbito (aprox.). Centro: '+r.lat.toFixed(5)+', '+r.lon.toFixed(5)+'.');
  detail.replaceChildren(title,values,note);detail.hidden=false;
  for(const tr of tbody.querySelectorAll('tr'))tr.toggleAttribute('data-selected',Number(tr.dataset.index)===r.index);
  if(move){map.fitBounds(L.circle([r.lat,r.lon],{radius:last.options.radius*1000}).getBounds(),{padding:[20,20],maxZoom:15,animate:false});$('map').scrollIntoView({block:'center'});}
 }
 function attach(){
  if(!active||!last)return;
  clearMap();overlay=L.imageOverlay(last.image,boundsFor(last.surface.grid),{pane:'economic-focal-surface',interactive:false,opacity:.9,className:'economic-focal-raster',alt:'Malla de ingreso focal de hogares'}).addTo(map);
  pins.addTo(map);circle.addTo(map);
  for(const r of last.ranking.selected){
   const icon=L.divIcon({className:'economic-focal-pin',html:'<span>'+r.rank+'</span>',iconSize:[27,27],iconAnchor:[13,13]});
   const m=L.marker([r.lat,r.lon],{pane:'economic-focal-pins',icon,title:'Foco '+r.rank,keyboard:true,bubblingMouseEvents:false}).addTo(pins);
   m.bindTooltip('Foco '+r.rank+' · ≈ '+num.format(Math.round(r.expected))+' hogares',{direction:'top'});m.on('click',()=>focus(r,false));
  }legend();
 }
 function render(){
  const {options:o,economy:e,ranking:r}=last;
  const fallback=o.model==='occupation'&&!e.adjustment.applied?' Se conserva edad sola: '+(reasons[e.adjustment.reason]||'ajuste no disponible')+'.':'';
  status.textContent=num.format(r.candidates.length)+' centros cumplen filtros · '+num.format(r.valid)+' con datos suficientes. Modelo: '+(e.model==='occupation'?'edad + ocupación (experimental; validado en encuesta)':'edad del representante')+'.'+fallback;
  $('focal-scope-summary').textContent=num.format(e.points.length)+' sectores · '+num.format(e.zoneCount)+' zonas · '+num.format(e.total)+' hogares cartografiados; '+pct.format(e.modeled/e.total)+' con estimación. ≈ '+num.format(Math.round(e.expected))+' hogares sobre el umbral en todo el ámbito (conteo único, no suma de focos).';
  tbody.replaceChildren();
  for(const x of r.selected){
   const tr=el('tr');tr.dataset.index=x.index;const td=el('td'),b=el('button','Foco '+x.rank);b.type='button';b.className='linkbutton';b.onclick=()=>focus(x,true);
   const coord=el('small',x.lat.toFixed(4)+', '+x.lon.toFixed(4));coord.className='focal-coordinates';td.append(b,coord);tr.append(td);
   for(const value of [num.format(Math.round(x.expected)),pct.format(x.share),num.format(x.modeled),pct.format(x.coverage),pct.format(x.scopeFraction)])tr.append(el('td',value));
   tbody.append(tr);
  }
  if(!r.selected.length){const tr=el('tr'),td=el('td','No hay focos que cumplan los filtros.');td.colSpan=6;tr.append(td);tbody.append(tr);}
  $('focal-ranking-note').textContent='Centros destacados separados por al menos '+dec.format(o.radius)+' km en la malla. Las ventanas pueden solaparse: NO sumes sus conteos. Orden: '+labels[o.metric]+'.';
  results.hidden=false;detail.hidden=true;csv.disabled=!r.candidates.length;share.disabled=dirty;
 }
 function fitScope(){if(last)map.fitBounds(boundsFor(last.surface.grid),{padding:[12,12],maxZoom:last.options.scope==='gye'?12:10,animate:false});}
 async function apply(fit=false){
  if(!active)return;
  let o;try{o=readOptions();}catch(e){status.textContent=e.message;return;}
  const ticket=++version,oldScope=last?.options.scope;
  last=null;dirty=false;computing=true;clearMap();results.hidden=true;csv.disabled=share.disabled=button.disabled=true;
  status.textContent='Calculando ventanas circulares de ingreso…';legend();
  try{
   const [[residents,households,distribution],[calibration,occupation]]=await Promise.all([data(),o.model==='occupation'?calibrated():Promise.resolve([null,null])]);
   if(ticket!==version||!active)return;
   const shapes=o.scope==='gye'?parishes.filter(f=>f.properties.code==='090150'):features.filter(f=>o.scope==='both'||f.properties.code.startsWith(o.scope));
   if(!shapes.length)throw Error('Faltan límites del ámbito.');
   await new Promise(resolve=>requestAnimationFrame(resolve));if(ticket!==version||!active)return;
   const economy=sectorEconomy({residents,households,withoutAge:index.withoutAgeBySector,distribution,calibration,occupation,options:o});
   const grid=gridFor(shapes,economy.points,SPACING),mask=maskFor(grid,shapes),surface=focalStatistics(grid,mask,rasterize(grid,economy.points),o.radius),ranking=focalRanking(surface,o);
   last={options:o,economy,surface,ranking,image:imageFor(surface,ranking,o)};
   attach();render();if(fit||oldScope!==o.scope)fitScope();if(ranking.selected.length)focus(ranking.selected[0],false);
  }catch(e){if(ticket!==version)return;console.warn('Atlas: focal económico',e);status.textContent='No se pudo calcular: '+e.message;last=null;clearMap();legend();}
  finally{if(ticket===version){computing=false;button.disabled=false;legend();}}
 }
 function refresh(on){
  controls.hidden=!on;results.hidden=!on||!last;
  if(!on){if(active){active=false;version++;computing=false;button.disabled=false;clearMap();}return;}
  $('map-hint').textContent='Toca una celda o un foco numerado para consultar su ventana de ingreso. Ajusta radio y umbral arriba.';
  if(!active){active=true;if(last){attach();render();fitScope();if(last.ranking.selected.length)focus(last.ranking.selected[0],false);}else void apply(true);}
  legend();
 }
 form.addEventListener('submit',e=>{e.preventDefault();void apply();});
 function edit(){updateModel();dirty=true;share.disabled=true;if(!computing)status.textContent='Cambios sin aplicar. Pulsa Calcular focos.';}
 form.addEventListener('input',edit);form.addEventListener('change',edit);
 csv.onclick=()=>{
  if(!last)return;const {options:o,surface:s,ranking:r,economy:e}=last;
  const header=['centro_lat','centro_lon','radio_km','ingreso_minimo_usd','ambito','modelo','hogares_estimados','hogares_modelados','hogares_totales','proporcion','densidad_por_km2_circulo','cobertura_hogares','fraccion_circulo_en_ambito','sectores','rango_foco'];
  const ranks=new Map(r.selected.map(x=>[x.index,x.rank]));
  download('atlas_focos_'+o.scope+'_'+o.threshold+'usd_'+o.radius+'km.csv',[header,...r.candidates.map(c=>{const x=readCell(s,c.index);return [x.lat.toFixed(6),x.lon.toFixed(6),o.radius,o.threshold,o.scope,e.model,x.expected.toFixed(3),x.modeled,x.total,x.share.toFixed(7),x.density.toFixed(3),x.coverage.toFixed(7),x.scopeFraction.toFixed(5),x.sectors,ranks.get(x.index)||''];})]);
 };
 share.onclick=()=>{
  if(!last||dirty)return;const o=last.options,url=new URL(location.href);url.search='';url.hash='explorar';
  Object.entries({capa:'focal-income',focalAmbito:o.scope,focalIngreso:o.threshold,focalRadio:o.radius,focalModelo:o.model,focalMetrica:o.metric,focalMinHogares:o.minCount,focalMinPct:o.minShare*100,focalTop:o.limit}).forEach(([k,v])=>url.searchParams.set(k,String(v)));
  shareQuery(url);
 };
 $('focal-fit').onclick=fitScope;
 return {refresh,fitScope,inspect(lat,lon){
  if(!active)return false;if(last){const r=readCell(last.surface,cellIndex(last.surface.grid,lat,lon));if(r)focus(r,false);else{circle.clearLayers();detail.hidden=false;detail.textContent='Punto fuera de la malla del ámbito elegido.';}}return true;
 }};
}
