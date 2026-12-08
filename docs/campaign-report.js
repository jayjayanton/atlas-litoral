// Reports use the exact applied campaign snapshot, never a second ranking calculation.
import {criterionNames, weightShares} from './suitability-model.js';

const fmt=new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
const money=new Intl.NumberFormat('es-EC',{style:'currency',currency:'USD',maximumFractionDigits:0});
const number=x=>Number.isFinite(x)?fmt.format(x):'—';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const color={navy:'#173348',muted:'#52697a',paper:'#f4f7f8',teal:'#087d71',orange:'#b96835',ink:'#183449'};
const W=1684,H=1190;
const date=()=>new Intl.DateTimeFormat('es-EC',{dateStyle:'long',timeZone:'America/Guayaquil'}).format(new Date());
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

function canvas(w,h){const el=document.createElement('canvas');el.width=w;el.height=h;return el;}
function line(ctx,text,x,y,size=24,bold=false,fill=color.ink){
  ctx.font=(bold?'700 ':'400 ')+size+'px Arial, sans-serif';ctx.fillStyle=fill;ctx.fillText(String(text),x,y);
}
function wrapped(ctx,text,x,y,width,size=22,bold=false,fill=color.muted){
  ctx.font=(bold?'700 ':'400 ')+size+'px Arial, sans-serif';ctx.fillStyle=fill;
  let row='',offset=0;for(const word of String(text).split(/\s+/)){
    const next=row?row+' '+word:word;
    if(row&&ctx.measureText(next).width>width){ctx.fillText(row,x,y+offset);offset+=size*1.35;row=word;}else row=next;
  }if(row)ctx.fillText(row,x,y+offset);return y+offset+size*1.35;
}
function ellipsis(ctx,text,x,y,width,size=20,bold=false,fill=color.ink){
  ctx.font=(bold?'700 ':'400 ')+size+'px Arial, sans-serif';let s=String(text);
  if(ctx.measureText(s).width>width){while(s.length&&ctx.measureText(s+'…').width>width)s=s.slice(0,-1);s+='…';}
  line(ctx,s,x,y,size,bold,fill);
}
function header(ctx,title,subtitle,page){
  ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);
  ctx.fillStyle=color.navy;ctx.fillRect(0,0,W,170);
  line(ctx,'ATLAS LITORAL  /  INTELIGENCIA TERRITORIAL',56,44,20,true,'#a1dfd4');
  ellipsis(ctx,title,56,107,W-112,43,true,'#fff');
  ellipsis(ctx,subtitle,56,145,W-112,23,false,'#e2edf2');
  ctx.fillStyle='#c8d4dc';ctx.fillRect(56,H-59,W-112,2);
  line(ctx,'Atlas Litoral · '+date()+' · Censo 2022 / ENIGHUR 2024–2025',56,H-29,19,false,color.muted);
  line(ctx,String(page)+' / 2',W-126,H-29,19,true,color.muted);
}
function merc(lat,lon,z){
  const n=256*2**z,r=clamp(lat,-85.05112878,85.05112878)*Math.PI/180;
  return [(lon+180)/360*n,(1-Math.asinh(Math.tan(r))/Math.PI)/2*n];
}
function collectPairs(value,callback){
  if(!Array.isArray(value))return;
  if(value.length>=2&&finite(value[0])&&finite(value[1])){callback(value);return;}
  for(const item of value)collectPairs(item,callback);
}
function rings(value,callback){
  if(!Array.isArray(value)||!value.length)return;
  if(Array.isArray(value[0])&&finite(value[0][0])&&finite(value[0][1])){callback(value);return;}
  for(const item of value)rings(item,callback);
}
function geoFeatures(value){
  if(!value)return [];
  return Array.isArray(value)?value:value.type==='FeatureCollection'?value.features||[]:value.type==='Feature'?[value]:[];
}
function viewport(points,w,h,maxZoom){
  if(!points.length)throw Error('No hay coordenadas para el mapa.');
  const base=points.map(p=>merc(p[0],p[1],0));
  const xs=base.map(p=>p[0]),ys=base.map(p=>p[1]);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const zoom=clamp(Math.floor(Math.log2(Math.min((w-100)/Math.max(right-left,0.000001),(h-100)/Math.max(bottom-top,0.000001)))),3,maxZoom);
  const scale=2**zoom,ox=(left+right)/2*scale-w/2,oy=(top+bottom)/2*scale-h/2;
  return {zoom,ox,oy,xy:(lat,lon)=>{const p=merc(lat,lon,zoom);return [p[0]-ox,p[1]-oy];}};
}
function tile(url){
  return new Promise(resolve=>{
    const img=new Image();img.crossOrigin='anonymous';let settled=false;
    const finish=value=>{if(settled)return;settled=true;clearTimeout(timeout);resolve(value);};
    const timeout=setTimeout(()=>finish(null),6500);
    img.onload=()=>finish(img);img.onerror=()=>finish(null);img.src=url;
  });
}
function drawGeo(ctx,features,view,style){
  ctx.strokeStyle=style.stroke;ctx.fillStyle=style.fill||'transparent';ctx.lineWidth=style.width||1;
  for(const f of geoFeatures(features)){
    const g=f.geometry;if(!g||!g.coordinates)continue;
    const polygon=g.type==='Polygon'||g.type==='MultiPolygon';
    if(!polygon&&!['LineString','MultiLineString'].includes(g.type))continue;
    ctx.beginPath();
    rings(g.coordinates,ring=>{
      ring.forEach(([lon,lat],i)=>{const [x,y]=view.xy(lat,lon);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      if(polygon)ctx.closePath();
    });
    if(polygon&&style.fill)ctx.fill('evenodd');ctx.stroke();
  }
}
function circlePoints(project,radius){
  const dy=radius/111.32,dx=dy/Math.cos(project.lat*Math.PI/180);
  return [[project.lat-dy,project.lon-dx],[project.lat+dy,project.lon+dx]];
}
async function readPolygons(rows,readZone){
  const data=new Map();
  const zones=[...new Set(rows.map(row=>row.code.slice(0,9)))];
  await Promise.all(zones.map(async zone=>{
    try{for(const [part,,geometry] of await readZone?.(zone)||[]){if(geometry?.length)data.set(zone+part,geometry);}}catch{/* markers remain usable */}
  }));
  return data;
}
async function drawMap(plan,geometries,assets,detail){
  const w=760,h=510,el=canvas(w,h),ctx=el.getContext('2d');
  const points=plan.rows.map(r=>[r.lat,r.lon]);
  if(detail){
    for(const row of plan.rows)collectPairs(geometries.get(row.code),p=>points.push(p));
  }else if(plan.project){
    points.push([plan.project.lat,plan.project.lon]);
    if(finite(plan.radius)&&plan.radius>0)points.push(...circlePoints(plan.project,plan.radius));
  }else if(plan.provinceCode){
    const bounds=[];for(const f of geoFeatures(assets.cantons).filter(f=>f.properties?.code?.startsWith(plan.provinceCode))){
      collectPairs(f.geometry?.coordinates,([lon,lat])=>bounds.push([lat,lon]));
    }
    // Sample only the extrema to avoid spreading a large boundary array.
    if(bounds.length){let a=90,b=180,c=-90,d=-180;for(const [lat,lon] of bounds){a=Math.min(a,lat);b=Math.min(b,lon);c=Math.max(c,lat);d=Math.max(d,lon);}points.push([a,b],[c,d]);}
  }
  // Fit using extrema only; detailed census geometry can have thousands of vertices.
  let a=90,b=180,c=-90,d=-180;for(const [lat,lon] of points){a=Math.min(a,lat);b=Math.min(b,lon);c=Math.max(c,lat);d=Math.max(d,lon);}
  const view=viewport([[a,b],[c,d]],w,h,detail?17:13);
  ctx.fillStyle='#e6eef0';ctx.fillRect(0,0,w,h);
  drawGeo(ctx,assets.context,{...view},{stroke:'#b5c7c9',fill:'#f3f0e8',width:1});
  drawGeo(ctx,assets.streets,view,{stroke:'#a8a399',width:1.4});
  drawGeo(ctx,assets.cantons,view,{stroke:'#a6a9ad',width:1});
  const tiles=[],n=2**view.zoom;
  for(let y=Math.floor(view.oy/256);y<=Math.floor((view.oy+h-1)/256);y++){
    for(let x=Math.floor(view.ox/256);x<=Math.floor((view.ox+w-1)/256);x++){
      if(y<0||y>=n)continue;
      const tx=((x%n)+n)%n;
      tiles.push({x,y,promise:tile('https://tile.openstreetmap.org/'+view.zoom+'/'+tx+'/'+y+'.png')});
    }
  }
  let loaded=0;
  await Promise.all(tiles.map(async t=>{const img=await t.promise;if(img){ctx.drawImage(img,t.x*256-view.ox,t.y*256-view.oy,256,256);loaded++;}}));
  if(plan.provinceCode)drawGeo(ctx,geoFeatures(assets.cantons).filter(f=>f.properties?.code?.startsWith(plan.provinceCode)),view,{stroke:'#34546b',width:1.5});
  if(plan.project&&finite(plan.radius)&&plan.radius>0&&!detail){
    const [x,y]=view.xy(plan.project.lat,plan.project.lon);
    const [edge]=view.xy(plan.project.lat,plan.project.lon+plan.radius/(111.32*Math.cos(plan.project.lat*Math.PI/180)));
    ctx.beginPath();ctx.arc(x,y,Math.abs(edge-x),0,Math.PI*2);ctx.strokeStyle='#263e55';ctx.lineWidth=2.5;ctx.setLineDash([9,6]);ctx.stroke();ctx.setLineDash([]);
  }
  for(const row of plan.rows){
    const geometry=geometries.get(row.code);if(!geometry)continue;
    ctx.beginPath();rings(geometry,ring=>{ring.forEach(([lat,lon],i)=>{const [x,y]=view.xy(lat,lon);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.closePath();});
    ctx.fillStyle=row.final?'rgba(0,125,105,.37)':'rgba(207,111,54,.34)';
    ctx.strokeStyle=row.final?'#006451':'#974b23';ctx.lineWidth=2;ctx.fill('evenodd');ctx.stroke();
  }
  for(const row of plan.rows){
    const [x,y]=view.xy(row.lat,row.lon),r=detail?12:5;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=row.final?color.teal:color.orange;ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle='#fff';ctx.stroke();
    if(detail){ctx.textAlign='center';line(ctx,row.rank,x,y+5,14,true,'#fff');ctx.textAlign='left';}
  }
  if(plan.project){
    const [x,y]=view.xy(plan.project.lat,plan.project.lon);
    if(x>=0&&x<=w&&y>=0&&y<=h){
      ctx.fillStyle='#a21e38';ctx.strokeStyle='#fff';ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(x,y-12);ctx.lineTo(x+12,y);ctx.lineTo(x,y+12);ctx.lineTo(x-12,y);ctx.closePath();ctx.fill();ctx.stroke();
      const tx=clamp(x+17,8,w-225),ty=clamp(y-10,24,h-44);
      ctx.fillStyle='rgba(255,255,255,.9)';ctx.fillRect(tx-5,ty-19,217,26);ellipsis(ctx,plan.project.name,tx,ty,208,17,true,color.navy);
    }
  }
  ctx.fillStyle='rgba(255,255,255,.92)';ctx.fillRect(w-48,10,38,74);
  line(ctx,'N',w-36,30,17,true,color.navy);ctx.strokeStyle=color.navy;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(w-29,67);ctx.lineTo(w-29,37);ctx.lineTo(w-35,46);ctx.moveTo(w-29,37);ctx.lineTo(w-23,46);ctx.stroke();
  const centerLat=(a+c)/2,metresPerPixel=40075016.686*Math.cos(centerLat*Math.PI/180)/(256*2**view.zoom);
  const candidate=120*metresPerPixel,unit=10**Math.floor(Math.log10(candidate)),length=[5,2,1].map(x=>x*unit).find(x=>x<=candidate)||unit/2;
  ctx.fillStyle='rgba(255,255,255,.94)';ctx.fillRect(8,h-65,185,32);ctx.fillStyle=color.navy;ctx.fillRect(18,h-45,length/metresPerPixel,4);
  line(ctx,length>=1000?number(length/1000)+' km':number(length)+' m',18,h-49,14,true,color.navy);
  ctx.fillStyle='rgba(255,255,255,.96)';ctx.fillRect(0,h-29,w,29);
  const source=loaded===tiles.length&&loaded?'© OpenStreetMap contributors':loaded?'© OpenStreetMap contributors · fondo parcial':'Fondo local del Atlas · calles externas no disponibles';
  line(ctx,source+'  |  Límites INEC',10,h-9,15,false,color.navy);
  ctx.strokeStyle='#8ea3b0';ctx.strokeRect(.5,.5,w-1,h-1);
  return {canvas:el,complete:loaded===tiles.length&&loaded>0,loaded,total:tiles.length};
}

function scenarioText(plan){
  const parts=[plan.criteria];
  if(plan.scenario){
    const shares=weightShares(plan.scenario.weights);
    if(shares)parts.push(shares.map((v,i)=>v>0?criterionNames[i]+' '+number(v*100)+'%':null).filter(Boolean).join(' · '));
    if(finite(plan.scenario.radius))parts.push('Radio de servicios: '+number(plan.scenario.radius)+' km');
    if(plan.scenario.scope)parts.push('Red hospitalaria: '+plan.scenario.scope);
    if(finite(plan.scenario.limit))parts.push('Distancia máxima a vías: '+number(plan.scenario.limit)+' km');
  }
  return parts.filter(Boolean).join(' | ');
}
function total(rows,accessor){
  const vals=rows.map(accessor);return vals.some(finite)?vals.filter(finite).reduce((s,v)=>s+v,0):null;
}
function localitySummary(rows){
  return [...new Set(rows.map(r=>r.locality).filter(Boolean))].join(' · ');
}
function renderPages(plan,maps,geometryCount){
  const first=canvas(W,H),a=first.getContext('2d'),second=canvas(W,H),b=second.getContext('2d');
  const title=plan.project?.name||plan.provinceName||'Consulta territorial';
  header(a,title,'Informe de campaña · '+plan.title,1);
  const counts=[['Sectores seleccionados',number(plan.rows.length)],['Residentes Censo 2022',number(total(plan.rows,r=>r.residents))],['Hogares estimados en tramo',number(total(plan.rows,r=>r.income?.estimated))]];
  counts.forEach(([label,value],i)=>{
    const x=56+i*530;a.fillStyle=color.paper;a.fillRect(x,195,510,112);line(a,label,x+18,228,21,true,color.muted);line(a,value,x+18,282,42,true,color.navy);
  });
  let y=wrapped(a,scenarioText(plan),56,339,W-112,22,true,color.ink);
  if(plan.project&&finite(plan.project.price)&&plan.project.price>0)y=wrapped(a,'Precio registrado del proyecto: '+money.format(plan.project.price)+' (no altera el ranking territorial).',56,y+4,W-112,20,false,color.muted);
  y=wrapped(a,'Localidades: '+localitySummary(plan.rows),56,y+5,W-112,21,false,color.muted);
  const mapY=455;
  line(a,plan.radius?'Contexto · radio del proyecto':plan.provinceName?'Contexto · provincia':'Contexto territorial',56,mapY-14,24,true);
  line(a,'Detalle · sectores y puestos',868,mapY-14,24,true);
  a.drawImage(maps[0].canvas,56,mapY,760,510);a.drawImage(maps[1].canvas,868,mapY,760,510);
  line(a,'Naranja: ranking  ·  Verde: finalista  ·  Rombo rojo: proyecto  ·  Círculo: radio, si aplica',56,1000,21,true);
  wrapped(a,geometryCount+' de '+plan.rows.length+' sectores con geometría; los restantes se muestran por su punto interior. '+(maps.every(m=>m.complete)?'Fondo de calles cargado.':'Fondo cartográfico parcial o no disponible en al menos un mapa; se conservan las capas locales y puntos.'),56,1036,W-112,20,false,color.muted);
  header(b,'Ranking territorial','Selección aplicada · '+plan.title,2);
  const cols=[['#',65,48],['Sector INEC',128,218],['Parroquia / localidad',350,410],['Residentes',772,148],['Aptitud',925,120],['Hog. tramo',1052,157],['% hogares',1218,139],['km / final',1364,260]];
  b.fillStyle=color.navy;b.fillRect(56,194,W-112,49);for(const [label,x] of cols)line(b,label,x,226,21,true,'#fff');
  for(const [i,row] of plan.rows.entries()){
    const top=243+i*47;b.fillStyle=row.final?'#dcefe8':i%2===0?'#eef3f5':'#fff';b.fillRect(56,top,W-112,47);
    const values=[row.rank,row.code,row.locality,number(row.residents),number(row.score),number(row.income?.estimated),finite(row.income?.share)?number(row.income.share*100)+'%':'—',row.final?'Final #'+row.audienceRank:finite(row.distance)?number(row.distance)+' km':'—'];
    values.forEach((v,j)=>ellipsis(b,v,cols[j][1],top+30,cols[j][2]-8,21,j===0||j===7&&row.final));
  }
  let ty=243+47*plan.rows.length+38;
  ty=wrapped(b,'Criterio de orden: '+plan.metricLabel+'. '+(plan.finalCount?'Finalistas: '+plan.finalCount+' de '+plan.rows.length+' sectores. ':'')+(plan.rows.some(r=>finite(r.priority))?'Prioridad combinada = aptitud × proporción estimada del tramo. ':'')+(plan.rows.some(r=>r.metricText)?'Valores del criterio por puesto: '+plan.rows.map(r=>r.rank+': '+r.metricText).join(' · '):''),56,ty,W-112,20,true);
  ty=wrapped(b,'Metodología: aptitud en celda de 500 m más próxima al punto censal (hasta 850 m); distancias lineales. Los hogares en tramo se estiman con Censo 2022 y ENIGHUR provincial 2024–2025 según edad del representante. Un guion indica dato no calculado o no disponible.',56,ty+8,W-112,20,false);
  ty=wrapped(b,'Activación: comparar áreas con presupuestos equivalentes, mismo anuncio y fechas; medir consultas calificadas, visitas agendadas y costo por visita. Verificar la cobertura de pauta. El ingreso estimado no es solvencia individual ni aprobación hipotecaria.',56,ty+8,W-112,20,false);
  return [first,second];
}

// Standard two-page PDF with compressed image streams (no server or third-party PDF library).
export function imagePdf(images){
  const enc=new TextEncoder(),chunks=[],offsets=[0];let length=0;
  const append=data=>{const v=typeof data==='string'?enc.encode(data):data;chunks.push(v);length+=v.length;};
  const object=(id,body,stream)=>{offsets[id]=length;append(id+' 0 obj\n'+body);if(stream){append('\nstream\n');append(stream);append('\nendstream');}append('\nendobj\n');};
  append('%PDF-1.4\n%AtlasLitoral\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+images.length+' /Kids ['+images.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
  images.forEach(({bytes,width,height},i)=>{
    const page=3+i*3,img=page+1,content=page+2;
    object(page,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im '+img+' 0 R >> >> /Contents '+content+' 0 R >>');
    object(img,'<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>',bytes);
    const commands=enc.encode('q\n842 0 0 595 0 0 cm\n/Im Do\nQ\n');
    object(content,'<< /Length '+commands.length+' >>',commands);
  });
  const xref=length;append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(let i=1;i<offsets.length;i++)append(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
  append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}
async function jpeg(el){
  const blob=await new Promise(resolve=>el.toBlob(resolve,'image/jpeg',.92));
  if(!blob)throw Error('No se pudo convertir la página en PDF.');
  return {bytes:new Uint8Array(await blob.arrayBuffer()),width:el.width,height:el.height};
}
export async function buildCampaignPdf(plan,assets={}){
  if(!plan?.rows?.length)throw Error('No hay sectores seleccionados.');
  const geometries=await readPolygons(plan.rows,assets.readZone);
  const maps=await Promise.all([drawMap(plan,geometries,assets,false),drawMap(plan,geometries,assets,true)]);
  const count=plan.rows.filter(row=>geometries.has(row.code)).length;
  const pages=renderPages(plan,maps,count);
  return {blob:imagePdf(await Promise.all(pages.map(jpeg))),complete:maps.every(m=>m.complete),mapped:count};
}

export function createReportControls(host,assets={}){
  if(!host)return {setPlan(){}};
  host.classList.add('atlas-report-controls');
  host.innerHTML='<h3>Informe de la selección</h3><p>Exporta el escenario aplicado con dos mapas de calles, polígonos censales, ranking y recomendaciones. No se requiere iniciar sesión.</p><div class="atlas-report-actions"><button type="button" class="button primary" disabled>Generar informe PDF</button><a class="button subtle" hidden download>Descargar PDF</a><a class="linkbutton" hidden target="_blank" rel="noopener">Abrir PDF</a></div><p class="mini" role="status" aria-live="polite"></p><a href="#informes-atlas">Ver informes VELIN Tower preparados</a>';
  const button=host.querySelector('button'),download=host.querySelector('a[download]'),open=host.querySelector('a[target]'),status=host.querySelector('[role=status]');
  let plan=null,key='',revision=0,url=null;
  function clear(){if(url)URL.revokeObjectURL(url);url=null;download.hidden=open.hidden=true;download.removeAttribute('href');open.removeAttribute('href');}
  button.onclick=async()=>{
    if(!plan)return;
    const snapshot=plan,ticket=++revision;clear();button.disabled=true;
    status.textContent='Generando el PDF y cargando la cartografía…';
    try{
      const result=await buildCampaignPdf(snapshot,assets);
      if(ticket!==revision)return;
      url=URL.createObjectURL(result.blob);
      const name=(snapshot.project?.name||snapshot.provinceName||'sector').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9]+/g,'_').slice(0,80);
      download.href=open.href=url;download.download='Atlas_Litoral_'+name+'_'+new Date().toISOString().slice(0,10)+'.pdf';
      download.hidden=open.hidden=false;
      status.textContent='Informe listo. '+(!result.complete?'El fondo de calles no cargó por completo; el PDF lo indica. ':'')+(result.mapped<snapshot.rows.length?'Algunos límites no están disponibles; se muestran sus puntos. ':'')+'Puedes descargarlo o abrirlo.';
    }catch(error){if(ticket===revision)status.textContent='No se pudo generar el PDF. Reintenta. '+(error?.message||'');}
    finally{if(ticket===revision)button.disabled=!plan;}
  };
  return {setPlan(next){
    const nextKey=JSON.stringify(next);if(nextKey===key)return;
    key=nextKey;revision++;clear();plan=next;button.disabled=!plan;status.textContent='';
  }};
}
