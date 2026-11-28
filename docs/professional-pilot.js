// Guayaquil pilot: observed occupation is an INDEPENDENT descriptive layer.
 // It is never silently multiplied by modeled household income or by schooling.
export const professionalGroups={
  professionalHouseholds:'Hogares con al menos un profesional científico o intelectual',
  managerHouseholds:'Hogares con al menos un director o gerente',
  technicalHouseholds:'Hogares con al menos un técnico o profesional de nivel medio',
  healthIndustryHouseholds:'Hogares con ocupados en actividades de salud o asistencia social',
  healthProfessionalHouseholds:'Hogares con profesionales ocupados en salud o asistencia social (no solo médicos)'
};
export function rankProfessionalZones(source,incomeZones,{group='professionalHouseholds',
    order='count',limit=5,minHouseholds=50}={}) {
  const metadata=source?.metadata,available=source?.zones;
  if(metadata?.status!=='observed_occupation_counts_with_derived_household_flags'||
    metadata.sourceIntegrityValidated!==true||!available||
    !Object.hasOwn(professionalGroups,group))return {rows:[],reason:'source_unverified'};
  const found=[],suppressed=[];
  for(const area of incomeZones||[]) {
    if(!/^090150[0-9]{3}$/.test(area.code))continue;
    const observed=available[area.code];
    if(!observed||observed.households<minHouseholds||!Number.isFinite(area.share))continue;
    const count=observed[group];
    if(!Number.isSafeInteger(count)) {suppressed.push(area.code);continue;}
    const share=count/observed.households;
    found.push({...area,observedCount:count,observedShare:share,
      observedHouseholds:observed.households,observedEmployed:observed.employed,
      modeledHighIncomeCount:area.estimatedHouseholds,
      modeledHighIncomeShare:area.share});
  }
  found.sort((a,b)=>order==='share'?b.observedShare-a.observedShare||b.observedCount-a.observedCount:
    b.observedCount-a.observedCount||b.observedShare-a.observedShare);
  return {rows:found.slice(0,limit===10?10:5),all:found,
    matchedCount:found.length,suppressedCount:suppressed.length,reason:null};
}
export function professionalPilotStats(source) {
  const x=source?.metadata?.pilot;
  if(!x||!Number.isInteger(x.nComparableZones))return null;
  return {comparableZones:x.nComparableZones,
    spearman:x.spearmanProfessionalHouseholdShareVsModeled2000IncomeShare,
    pearson:x.pearsonProfessionalHouseholdShareVsModeled2000IncomeShare,
    top10Overlap:x.top10Overlap};
}
const $=id=>document.getElementById(id);
const num=new Intl.NumberFormat('es-EC');
const pct=new Intl.NumberFormat('es-EC',{style:'percent',maximumFractionDigits:1});
const decimals=new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
const svgNS='http://www.w3.org/2000/svg';
function scatter(rows){
  const root=$('profession-pilot-scatter');
  root.replaceChildren();
  root.setAttribute('viewBox','0 0 340 205');
  const create=(tag,attrs,text)=>{
    const node=document.createElementNS(svgNS,tag);
    for(const [k,v] of Object.entries(attrs||{}))node.setAttribute(k,v);
    if(text!=null)node.textContent=text;
    return node;
  };
  const left=43,right=328,top=16,bottom=173,width=right-left,height=bottom-top;
  const xMax=Math.max(.01,...rows.map(r=>r.observedShare))*1.05;
  const yMax=Math.max(.01,...rows.map(r=>r.modeledHighIncomeShare))*1.05;
  root.append(create('line',{x1:left,y1:bottom,x2:right,y2:bottom,stroke:'#9b8990'}),
    create('line',{x1:left,y1:top,x2:left,y2:bottom,stroke:'#9b8990'}),
    create('text',{x:185,y:197,'text-anchor':'middle',fill:'#4e4249','font-size':10},
      'Hogares con profesión (%) · censo observado'),
    create('text',{x:20,y:91,transform:'rotate(-90 20 91)','text-anchor':'middle',fill:'#4e4249','font-size':10},
      'Ingreso estimado (%)'));
  for(const [x,y] of [[left,bottom],[right,bottom],[left,top]]){
    root.append(create('circle',{cx:x,cy:y,r:1.8,fill:'#897383'}));
  }
  root.append(create('text',{x:left,y:186,fill:'#594b51','font-size':9},'0'),
    create('text',{x:right,y:186,'text-anchor':'end',fill:'#594b51','font-size':9},
      pct.format(xMax)),
    create('text',{x:38,y:21,'text-anchor':'end',fill:'#594b51','font-size':9},
      pct.format(yMax)));
  for(const r of rows) {
    const circle=create('circle',{cx:left+width*r.observedShare/xMax,
      cy:bottom-height*r.modeledHighIncomeShare/yMax,r:2.3,fill:'#7c465b','fill-opacity':.65});
    circle.append(create('title',{},r.code+': profesionales '+pct.format(r.observedShare)+
      ' · ingreso estimado '+pct.format(r.modeledHighIncomeShare)));
    root.append(circle);
  }
}
export function initProfessionalPilot({load}) {
  const section=$('profession-pilot'),status=$('profession-pilot-status'),
    list=$('profession-pilot-list'),group=$('profession-pilot-group'),
    ordering=$('profession-pilot-order');
  let current=null,source=null,loading=null;
  async function show(query,zones){
    current={query,zones};
    const eligible=query.areaLevel==='zone'&&query.parent==='090150';
    section.hidden=!eligible;
    if(!eligible)return;
    if(!source){
      status.textContent='Consultando los conteos ocupacionales agregados del Censo 2022…';
      if(!loading)loading=load('occupation-guayaquil-zones-2022.json').then(r=>{source=r;})
        .catch(()=>{source=null;}).finally(()=>{loading=null;});
      await loading;
      if(current?.query!==query)return;
    }
    if(!source?.metadata?.sourceIntegrityValidated){
      status.textContent='No hay una tabla ocupacional verificada disponible. '+
        'No se generan conteos de profesionales a partir de la edad de los hogares.';
      list.replaceChildren();$('profession-pilot-scatter').replaceChildren();return;
    }
    update();
  }
  function update(){
    if(!current||!source)return;
    const {query,zones}=current;
    const res=rankProfessionalZones(source,zones,{group:group.value,order:ordering.value,
      limit:query.limit,minHouseholds:Math.max(50,query.minHouseholds)});
    list.replaceChildren();
    const stats=professionalPilotStats(source);
    status.textContent=res.matchedCount+' zonas de Guayaquil con conteo publicado · '+
      res.suppressedCount+' zonas con categoría protegida por supresión de valores pequeños. '+
      (stats?.comparableZones? 'Prueba descriptiva sobre '+stats.comparableZones+
      ' zonas: Spearman entre proporción de hogares con profesional e ingreso mensual estimado ≥$2.000 = '+
      (stats.spearman==null?'no calculable':decimals.format(stats.spearman))+
      '; coincidencia de top 10 = '+stats.top10Overlap+'. ':'')+
      'La asociación no valida ingresos individuales ni demuestra dónde viven médicos.';
    for(const [i,r] of res.rows.entries()){
      const item=document.createElement('li');
      const header=document.createElement('strong');
      header.textContent=(i+1)+'. Zona '+r.code.slice(6)+' · '+num.format(r.observedCount)+
        ' hogares en el grupo seleccionado ('+pct.format(r.observedShare)+')';
      const detail=document.createElement('small');
      detail.textContent='Censo 2022: '+num.format(r.observedHouseholds)+
        ' hogares en total. Ingreso del hogar modelado para el tramo actual: ≈ '+
        num.format(Math.round(r.modeledHighIncomeCount))+' de '+
        num.format(r.eligibleHouseholds)+' con edad de referencia conocida ('+
        pct.format(r.modeledHighIncomeShare)+'). No se conoce la intersección entre ambos grupos.';
      item.append(header,detail);list.append(item);
    }
    if(!res.rows.length){
      const item=document.createElement('li');item.textContent='Sin conteos publicados comparables para este grupo.';
      list.append(item);
    }
    scatter(res.all||[]);
    $('profession-pilot-coverage').textContent='Cobertura censal publicada: '+
      num.format(source.metadata.publishedZones)+' zonas de la cabecera Guayaquil; grupos con menos de 10 '+
      'hogares no se publican, y zonas con bases pequeñas se excluyen. Fuente: Censo 2022; '+
      'análisis de ingresos: INEC ENIGHUR 2024–2025.';
  }
  for(const [key,label] of Object.entries(professionalGroups))group.add(new Option(label,key));
  group.value='professionalHouseholds';
  group.onchange=ordering.onchange=update;
  section.hidden=true;
  return {show,hide(){section.hidden=true;current=null;}};
}
