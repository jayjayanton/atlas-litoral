import {featureAt} from './model.js';
import {parseCoordinates} from './buildings.js';
import {queryCampaignParishes} from './parish-income.js';
import {compareCampaignProvinces} from './campaign-provinces.js';
import {readCompressedJSON} from './compressed-json.js';
import {scoreParishes} from './parish-suitability.js';
import {criterionNames, weightShares} from './suitability-model.js';
import {incomeRangeProvinces} from './income-range.js';
import {incomeBandLabels} from './income-map.js';
import {groupMunicipalParishes} from './parishes.js';
import {zoneCodesFor,subdivisionRowsFromZones,rankSubdivisions,subdivisionFeature} from './subdivision-income.js';
import {loadLocalGrid,scoreSubdivisions} from './subdivision-suitability.js';
import {schoolCatalog,budgetedSchoolScores} from './school-targeting.js';
import {initBuyerSchoolControls} from './school-finance-ui.js';
import {initProfessionalPilot} from './professional-pilot.js';
import {occupationAdjustedRows} from './professional-income-model.js';
import {suggestedIncomeFloor} from './mortgage-scenario.js';

const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat('es-EC');
const percent = new Intl.NumberFormat('es-EC',{style:'percent',maximumFractionDigits:1});
const distance = new Intl.NumberFormat('es-EC',{maximumFractionDigits:1});
const points = new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
const filterNumber = new Intl.NumberFormat('es-EC',{maximumFractionDigits:12});
const scoreText = score => points.format(score)+' / 100';
const searchModes = {aptitud:'suitability', ingreso:'income', prioridad:'target', similares:'similar', puntaje:'minimum', finanzas:'buyer', finanzasAptitud:'buyer-suitability'};
const needsScores = method => !['nearby','buyer','income'].includes(method);
const campaignObjectives = {
  suitability:'Ordena las áreas por aptitud de servicios (0–100). Elige los servicios que importan para la campaña.',
  income:'Ordena las áreas por el número estimado de hogares en el tramo de ingreso mensual que elijas.',
  target:'Ordena las áreas por aptitud de servicios multiplicada por la proporción estimada de hogares en tu tramo de ingreso.'
};
const autoBuyer = method => ['buyer','buyer-suitability'].includes(method);
const usesPriority = query => ['target','minimum','buyer','buyer-suitability'].includes(query.method) && query.band!=='';
const cellsText = row => (row.validCells===row.cells ? integer.format(row.validCells) : integer.format(row.validCells)+' de '+integer.format(row.cells))+(row.cells===1?' celda de 500 m':' celdas de 500 m');
export const titleCase = text => text.toLocaleLowerCase('es')
  .replace(/(^|[\s(])\p{L}/gu, initial => initial.toLocaleUpperCase('es'))
  .replace(/\b(De|Del|Y)\b/g, word=>word.toLowerCase());
const distanceLabel = km => km===0 ? 'Contiene el punto · 0 km' : (km<.1 ? 'A menos de 0,1' : 'A '+distance.format(km))+' km del límite';

function element(tag,text) {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}

function initParishMap() {
  const container=$('parish-income-map'), reset=$('parish-income-reset');
  let map, background, matches, origin, extent, buttons, grouping, nearby;
  const plotted=new Map(), fills=new Map();
  const colors=['#f3e8ed','#e3c4d1','#cc9eb1','#af748f','#86445f'];
  const cuts=[.05,.1,.2,.35];
  const incomeKey=$('parish-map-income-key');
  const labels=['Menos del 5 %','5–<10 %','10–<20 %','20–<35 %','35 % o más'];
  for(const [i,label] of labels.entries()) {
    const item=element('span',label),swatch=document.createElement('i');
    swatch.style.backgroundColor=colors[i];item.prepend(swatch);incomeKey.append(item);
  }
  function choose(code,fromList=false) {
    for(const [id,polygon] of plotted) {
      const selected=id===code;
      polygon.setStyle({weight:selected?3.4:1.7,color:selected?'#49223b':'#82536e',
        fillColor:fills.get(id) || (selected?'#a76187':'#d7b7c9'),fillOpacity:.85});
      buttons.get(id).setAttribute('aria-pressed',String(id===code));
    }
    reset.hidden=!code;
    const chosen=plotted.get(code);
    if(chosen)chosen.bringToFront();
    origin?.bringToFront();
    const bounds=chosen?chosen.getBounds():extent;
    if(origin && nearby)bounds.extend(origin.getLatLng());
    map.fitBounds(bounds,{padding:[18,18],maxZoom:13,animate:false});
    if(fromList && matchMedia('(max-width:600px)').matches)container.scrollIntoView({block:'nearest'});
  }
  reset.onclick=()=>choose('');
  return function render({point,rows,areas,urban,reference,rowButtons,method,backgroundAreas}) {
    nearby=method==='nearby';
    if(!map) {
      map=L.map(container,{scrollWheelZoom:false,attributionControl:false,zoomSnap:.25,minZoom:3,maxZoom:17}).setView(point?[point.lat,point.lon]:[-2,-80],8);
      L.control.attribution({prefix:false}).addTo(map).addAttribution('CONALI · Municipio de Guayaquil');
      L.control.scale({imperial:false,position:'bottomleft'}).addTo(map);
      matches=L.layerGroup().addTo(map);
      if(window.ResizeObserver)new ResizeObserver(()=>map.invalidateSize({pan:false})).observe(container);
    }
    map.invalidateSize({pan:false});
    if(grouping!==urban) {
      background?.remove();
      background=L.geoJSON(backgroundAreas||areas,{interactive:false,style:{color:'#b8b1a5',weight:.8,fillColor:'#f4f2eb',fillOpacity:1}}).addTo(map);
      background.bringToBack();
      grouping=urban;
    }
    matches.clearLayers();plotted.clear();fills.clear();buttons=rowButtons;
    const mappedIncome=rows.some(row=>row.share!=null);
    incomeKey.hidden=!mappedIncome;
    $('parish-result-legend').hidden=mappedIncome;
    extent=L.latLngBounds([]);origin=null;
    $('parish-origin-legend').hidden=!point;
    $('parish-ref-legend').hidden=!reference;
    if(point) {
      const anchor=[point.lat,point.lon];
      origin=L.circleMarker(anchor,{radius:5,color:'white',weight:2,fillColor:'#442437',fillOpacity:1})
        .bindTooltip(element('span',point.name)).addTo(matches);
      extent.extend(anchor);
    }
    if(reference) {
      const feature=areas.find(f=>f.properties.code===reference.code);
      const layer=L.geoJSON(feature,{interactive:false,style:{weight:3,color:'#234f53',fillColor:'#c8ddda',fillOpacity:.55,dashArray:'6 4'}}).addTo(matches);
      extent.extend(layer.getBounds().getCenter());
    }
    rows.forEach((row,i)=>{
      const feature=areas.find(f=>f.properties.code===row.code);
      const layer=L.geoJSON(feature).getLayers()[0].addTo(matches);
      layer.bindTooltip(element('span',String(i+1)),{permanent:true,direction:'center',className:'parish-income-number'});
      layer.on('click',()=>choose(row.code));
      buttons.get(row.code).onclick=()=>choose(row.code,true);
      if(row.share!=null)fills.set(row.code,colors[cuts.filter(cut=>row.share>=cut).length]);
      plotted.set(row.code,layer);
      extent.extend(layer.getCenter());
    });
    // Include a shape's extent when all mapped result centres happen to coincide.
    if(extent.getSouthWest().equals(extent.getNorthEast()))extent.extend(plotted.values().next().value.getBounds());
    choose('');
  };
}

export function initCampaignParishIncome({cantons,parishes,sectorIndex,shareQuery,onApplyIncome,onProvinceComparison}) {
  const panel=$('ingresos-parroquiales'), band=$('parish-income-band'), group=$('parish-income-group');
  const minimum=$('parish-income-min'), status=$('parish-income-status'), output=$('parish-income-results');
  const retry=$('parish-income-retry'), list=$('parish-income-list'), urbanNote=$('parish-income-urban-note');
  const share=$('parish-share-query'), useCampaignPoint=$('parish-use-campaign-point');
  const cantonByCode=new Map(cantons.map(f=>[f.properties.code,f.properties]));
  const resultLimit=$('parish-result-limit');
  const subdivisionLevel=$('parish-area-level'), parentSelect=$('parish-parent-select');
  const zoneSelect=$('parish-zone-select'), subdivisionMin=$('parish-min-households');
  const subdivisionOrder=$('parish-subdivision-order');
  const urbanSeat=parishes?.find(f=>f.properties.code==='090150');
  const drawMap=initParishMap(), files=new Map();
  const form=$('parish-query-form'), pending=$('parish-pending'), appliedBox=$('parish-applied');
  const method=$('parish-query-mode'), minScore=$('parish-score-min'), source=$('parish-score-source');
  const lower=$('parish-income-lower'), upper=$('parish-income-upper'), refCard=$('parish-score-reference');
  const allIncomes=new Option('Todos los tramos',''), customIncome=new Option('Rango personalizado','range');
  let campaignPoint, linkedPoint, sectorMode=false, anchorKey, choiceMade=false;
  let scenario, scoreControls, scores, scoreKey, shareUrl, lastIncomeKey, schoolAccess, schoolSites, schoolData, feeData;
  let applied, dirty=false, needsRender=false, committing=false, revision=0;
  let previousRanking=null;
  let sourceGroup, preferredSource='', optionsRevision=0, lastNearbyBand='1';
  let urbanSubdivisionParishes=null, parentChosen=false, subdivisionPointIndex=null;
  let resultLimitChosen=false, refreshIncomeOnOpen=false, campaignBandRevision=0;
  const buyer=initBuyerSchoolControls({onChange:()=>pendingChanges(),onUseIncome:floor=>{
    method.value='target';band.value='range';lower.value=String(floor);upper.value='100000';
    applyDraft(true);
  }});
  if(sectorIndex) {
    band.replaceChildren(...incomeBandLabels(sectorIndex.incomeCuts).map((name,i)=>new Option(name,String(i))));
    band.value=lastNearbyBand;band.disabled=false;
  }
  function load(file) {
    if(!files.has(file))files.set(file,(file.endsWith('.gz')?readCompressedJSON('./data/'+file):fetch('./data/'+file).then(response=>{
      if(!response.ok)throw new Error(file);
      return response.json();
    })).catch(error=>{files.delete(file);throw error;}));
    return files.get(file);
  }
  // The official six-digit INEC parish is the parent of every census zone.
  // The municipal urban polygons of Guayaquil are optional overlays whose
  // constituent sectors are assigned using their census interior point.
  let municipalTask=null, zoneOptionsParent, parentOptionsReady=false;
  function refreshParentOptions(){
    parentOptionsReady=true;
    const old=parentSelect.value;
    const areas=[...(parishes||[]),...(urbanSubdivisionParishes||[])];
    const eligible=areas.filter(f=>zoneCodesFor(f.properties.code,sectorIndex).length>0)
      .sort((a,b)=>a.properties.name.localeCompare(b.properties.name,'es'));
    parentSelect.replaceChildren(...eligible.map(f=>new Option(
      titleCase(f.properties.name)+' · '+(f.properties.code.startsWith('gye-')?'urbana municipal':'censo INEC')+' · '+f.properties.code,
      f.properties.code)));
    const desired=new URLSearchParams(location.search).get('parroquiaDesglose');
    if(parentSelect.querySelector('option[value="'+CSS.escape(old)+'"]'))parentSelect.value=old;
    else if(desired&&eligible.some(f=>f.properties.code===desired)){parentSelect.value=desired;parentChosen=true;}
    else if(eligible.length)parentSelect.value=eligible.some(f=>f.properties.code==='090150')?'090150':eligible[0].properties.code;
    refreshZoneOptions(true);
  }
  function loadMunicipalOptions() {
    if(municipalTask)return municipalTask;
    municipalTask=load('guayaquil-urban.json').then(data=>{
      urbanSubdivisionParishes=groupMunicipalParishes(data.features);
      refreshParentOptions();
    }).catch(()=>{municipalTask=null;});
    return municipalTask;
  }
  function refreshZoneOptions(preserve=true){
    if(preserve && zoneOptionsParent===parentSelect.value)return;
    zoneOptionsParent=parentSelect.value;
    const codes=zoneCodesFor(parentSelect.value,sectorIndex);
    const previous=preserve?zoneSelect.value:'';
    const desired=new URLSearchParams(location.search).get('zonaDesglose');
    zoneSelect.replaceChildren(...codes.map(z=>new Option('Zona '+z.slice(6),z)));
    if(codes.includes(previous))zoneSelect.value=previous;
    else if(codes.includes(desired))zoneSelect.value=desired;
    else if(codes.length){
      const point=pointFor(method.value,linkedPoint);
      const inside=point&&codes.find(code=>{
        const [,s,w,n,e]=sectorIndex.zones[code];
        return point.lat>=s&&point.lat<=n&&point.lon>=w&&point.lon<=e;
      });
      zoneSelect.value=inside||codes[0];
    }
    zoneSelect.disabled=!codes.length;
  }
  function updateAreaInputs() {
    const level=subdivisionLevel.value,fine=level!=='parish';
    $('parish-parent-field').hidden=!fine;
    $('parish-income-group').closest('label').hidden=fine;
    $('parish-zone-field').hidden=level!=='sector';
    $('parish-min-households-field').hidden=!fine || method.value==='suitability';
    $('parish-subdivision-order-field').hidden=!fine || !autoBuyer(method.value);
    $('parish-subdivision-note').hidden=!fine;
    if(fine)$('parish-subdivision-note').textContent='Unidad censal dentro de '+
      (parentSelect.selectedOptions[0]?.textContent||'la parroquia elegida')+'. '+
      'Ingreso inferido desde ENIGHUR provincial por edad del representante y hogares censados en 2022, no salarios observados de estos sectores. '+
      'La aptitud de servicios proviene de una malla de 500 m cercana, no de la misma resolución que los límites censales. '+
      'Si se activa el presupuesto escolar, su indicador se normaliza solo dentro del conjunto de subdivisiones elegido: no compares el puntaje de sectores de distintas zonas como una escala absoluta.';
    if(fine){
      if(!parentOptionsReady)refreshParentOptions();
      loadMunicipalOptions();
      if(!parentChosen){
        const point=pointFor(method.value,linkedPoint);
        const feature=point&&featureAt(parishes,point.lat,point.lon);
        if(feature&&parentSelect.querySelector('option[value="'+feature.properties.code+'"]'))
          parentSelect.value=feature.properties.code;
      }
      refreshZoneOptions(true);
    }
    $('parish-results-heading').textContent=fine?
      (level==='sector'?'Sectores censales':'Zonas censales')+' dentro de la parroquia seleccionada':
      'Parroquias de la comparación';
    $('parish-result-legend').lastChild.textContent=fine?'Subdivisiones censales de la lista':'Parroquias de la lista';
    $('parish-income-map').setAttribute('aria-label',fine?
      'Mapa de las '+(level==='sector'?'subdivisiones sectoriales':'zonas censales')+
      ' dentro de '+(parentSelect.selectedOptions[0]?.textContent||'la parroquia seleccionada'):
      'Mapa de las parroquias y del punto de campaña');
  }
  const professionPilot=initProfessionalPilot({load});
  function pointFor(query, shared) {
    return query!=='nearby' && shared!==undefined ? shared : campaignPoint;
  }

  function updateInputs() {
    const scored=needsScores(method.value),fromMortgage=autoBuyer(method.value);
    updateAreaInputs();
    const point=pointFor(method.value,linkedPoint);
    if(['similar','minimum'].includes(method.value)) {
      if(!band.contains(allIncomes))band.insertBefore(allIncomes,band.firstChild);
    } else {
      if(band.value==='')band.value=lastNearbyBand;
      allIncomes.remove();
    }
    if(sectorIndex&&!band.contains(customIncome))band.append(customIncome);
    const custom=band.value==='range';
    $('parish-score-settings').hidden=!scored;
    const pureSuitability=method.value==='suitability';
    $('parish-manual-income-field').hidden=fromMortgage || pureSuitability;
    const automatic=Object.hasOwn(campaignObjectives,method.value);
    $('parish-apply').textContent=automatic?'Ver resultados':'Calcular comparación';
    $('parish-objective-hint').textContent=campaignObjectives[method.value]||'Pulsa Calcular comparación después de ajustar los filtros.';
    $('parish-income-origin').hidden=automatic && !point?.linked;
    const mortgageState=buyer.readDraft(),floor=suggestedIncomeFloor(mortgageState.quote);
    $('parish-buyer-income-info').hidden=!fromMortgage;
    $('parish-income-model-field').hidden=!(fromMortgage&&subdivisionLevel.value==='zone'&&parentSelect.value==='090150');
    if(fromMortgage)$('parish-buyer-income-info').textContent=floor!==null&&floor<100000?
      'Filtro automático estimado: hogares con ingreso monetario desde $'+integer.format(floor)+
      ' por mes, derivado de la cuota hipotecaria. ENIGHUR no confirma la aprobación de un crédito.':
      'No hay financiación válida o el ingreso está fuera del rango estadístico. Revisa el perfil del comprador.';
    $('parish-score-source-field').hidden=method.value!=='similar';
    $('parish-score-min-field').hidden=method.value!=='minimum';
    $('parish-income-min-field').hidden=pureSuitability || (band.value===''&&!fromMortgage);
    $('parish-income-lower-field').hidden=$('parish-income-upper-field').hidden=$('parish-custom-hint').hidden=!custom||fromMortgage||pureSuitability;
    useCampaignPoint.hidden=method.value==='nearby'||linkedPoint===undefined||!campaignPoint||
      (point?.lat===campaignPoint.lat&&point?.lon===campaignPoint.lon);
    if(!choiceMade)group.value=point?
      (urbanSeat&&featureAt([urbanSeat],point.lat,point.lon)?'urban':'census'):
      (method.value!=='nearby'?'urban':'census');
    const place=sectorMode?'punto interior del sector censal':point?.reference?'ubicación aproximada del proyecto':point?.temporary?'punto marcado en el mapa':'ubicación del proyecto';
    $('parish-income-origin').textContent=point?.linked?'Punto de la consulta · '+point.lat+', '+point.lon:point?
      'Desde '+point.name+' · '+place:method.value!=='nearby'?'Guayas y Santa Elena':'Elige un proyecto o marca un punto en el mapa para comparar sus parroquias cercanas.';
    if(method.value==='similar')prepareReferences();
  }

  async function prepareReferences() {
    const ticket=++optionsRevision, urban=group.value==='urban';
    const first=pointFor(method.value,linkedPoint)?'Usar la parroquia del punto':'Elegir una parroquia';
    if(sourceGroup===urban){source.options[0].text=first;source.disabled=false;return;}
    source.disabled=true;
    try {
      const urbanParishes=urban?groupMunicipalParishes((await load('guayaquil-urban.json')).features):null;
      if(ticket!==optionsRevision)return;
      const areas=urban?[...(parishes||[]).filter(f=>f.properties.code!=='090150'),...urbanParishes]:[...(parishes||[])];
      areas.sort((a,b)=>a.properties.name.localeCompare(b.properties.name,'es'));
      source.replaceChildren(new Option(first,''),...areas.map(f=>new Option(
        titleCase(f.properties.name)+' · '+f.properties.kind+' · '+(cantonByCode.get(f.properties.canton)?.name||f.properties.canton),f.properties.code)));
      preferredSource=areas.some(f=>f.properties.code===preferredSource)?preferredSource:'';
      source.value=preferredSource;sourceGroup=urban;
    } catch {
      if(ticket===optionsRevision)source.replaceChildren(new Option('No se pudieron cargar los nombres',''));
    } finally {if(ticket===optionsRevision)source.disabled=false;}
  }

  function showRows(result,areas,urban,query,point) {
    const {rows,reference}=result, buttons=new Map(),scored=needsScores(query.method);
    list.setAttribute('aria-label',query.method==='income'?'Parroquias por número estimado de hogares en el tramo':query.method==='buyer'?'Parroquias por proporción de hogares con ingresos hipotecarios estimados':
      scored?'Parroquias que cumplen la búsqueda por puntaje':'Parroquias por distancia al punto de campaña');
    list.replaceChildren(...rows.map((row,i)=>{
      const item=document.createElement('li'), button=document.createElement('button');
      button.type='button';button.setAttribute('aria-controls','parish-income-map');
      const value=element('b',query.method==='income'?'≈ '+integer.format(Math.round(row.estimatedHouseholds))+' hogares':query.method==='buyer'?'Hogares con ingreso '+percent.format(row.share):
        usesPriority(query)?'Prioridad '+scoreText(row.priority):scored?scoreText(row.score):percent.format(row.share));
      if(scored||['buyer','income'].includes(query.method))value.className='parish-result-score';
      const canton=cantonByCode.get(row.canton);
      button.append(element('strong',(i+1)+'. '+titleCase(row.name)),value,
        element('small',[row.kind,titleCase(canton?.name||row.canton),canton?.province].filter(Boolean).join(' · ')));
      if(row.share!=null) {
        const income=element('small',((scored||query.method==='income')?percent.format(row.share)+' · ':'')+
          '≈ '+integer.format(Math.round(row.estimatedHouseholds))+' de '+integer.format(row.eligibleHouseholds)+' hogares en la base de estimación');
        income.className='parish-row-income';button.append(income);
      }
      if(reference) {
        const gap=Math.abs(row.difference);
        const label=gap===0?'Mismo puntaje que la referencia':(gap<.01?'Menos de 0,01':points.format(gap))+' puntos '+(row.difference>0?'por encima':'por debajo')+' de la referencia';
        const detail=element('small',label);detail.className='parish-score-difference';button.append(detail);
      }
      if(scored)button.append(element('small','Aptitud '+scoreText(row.score)+' · '+cellsText(row)));
      if(scored && schoolAccess?.has(row.code) && query.school?.enabled && query.scenario?.weights?.[0]>0) {
        const access=schoolAccess.get(row.code);
        button.append(element('small','Escuelas compatibles con presupuesto: '+access.eligible+
          ' dentro de '+access.radius+' km del centro de la parroquia · '+access.unpricedPrivate+' particulares sin tarifa documentada'));
      }
      if(row.distanceKm!=null)button.append(element('small',distanceLabel(row.distanceKm)));
      buttons.set(row.code,button);item.append(button);return item;
    }));
    output.hidden=false;
    // Compare rankings only when the geographic division, income, reference and
    // number of displayed places are unchanged. This distinguishes changed
    // scores from a real change in the recommended parish shortlist.
    const comparisonKey=JSON.stringify([query.method,query.band,query.lower,query.upper,
      query.minShare,query.minScore,query.reference,urban,point?.lat,point?.lon,query.limit]);
    if(previousRanking?.key===comparisonKey) {
      const prior=previousRanking.rows;
      const oldPositions=new Map(prior.map((row,i)=>[row.code,i]));
      const newEntries=rows.filter(row=>!oldPositions.has(row.code)).length;
      const positionsChanged=rows.filter((row,i)=>oldPositions.get(row.code)!==i).length;
      const valuesChanged=rows.some((row,i)=>row.score!==prior[i]?.score || row.priority!==prior[i]?.priority);
      if(!newEntries && !positionsChanged) {
        status.textContent+=valuesChanged ?
          ' Son las mismas parroquias en el mismo orden, aunque sus puntajes cambiaron.' :
          ' Esta selección produce los mismos puntajes y el mismo orden.';
      } else {
        status.textContent+=' Respecto al cálculo anterior: '+newEntries+' parroquias nuevas y '+
          positionsChanged+' posiciones diferentes en la lista.';
      }
    }
    previousRanking={key:comparisonKey,rows:rows.map(row=>({code:row.code,score:row.score,priority:row.priority}))};
    drawMap({point,rows,areas,urban,reference,rowButtons:buttons,method:query.method});
  }

  function checkInputs(custom) {
    const requireScore=method.value==='minimum', useIncome=method.value!=='suitability'&&band.value!=='';
    const badScore=requireScore && !minScore.validity.valid;
    const badMin=useIncome && !minimum.validity.valid;
    const lo=lower.valueAsNumber,hi=upper.valueAsNumber;
    const badLo=custom && (!Number.isFinite(lo)||!lower.validity.valid);
    const badHi=custom && (!Number.isFinite(hi)||!upper.validity.valid||hi<=lo);
    [[minScore,badScore],[minimum,badMin],[lower,badLo],[upper,badHi]].forEach(([el,bad])=>el.setAttribute('aria-invalid',String(bad)));
    if(badScore)return 'El puntaje de aptitud va de 0 a 100. Ingresa un mínimo dentro de esa escala.';
    if(badLo||badHi)return 'Ingresa dos límites de ingreso entre $0 y $100.000 en pasos de $100. El límite superior debe ser mayor.';
    if(badMin)return 'Ingresa un porcentaje mínimo entre 0 y 100, o deja el campo vacío.';
    return '';
  }

  function showReference(reference) {
    refCard.hidden=false;
    const name=element('strong',titleCase(reference.name));
    const value=element('b',reference.score==null?'Sin puntaje':scoreText(reference.score));
    const coverage=reference.score==null?'Sin celdas con datos suficientes para estos criterios.':cellsText(reference)+' con datos de aptitud.';
    refCard.replaceChildren(element('small','Parroquia de referencia'),name,value,element('span',coverage));
  }

  function readDraft() {
    const school=buyer.readDraft(),fromMortgage=autoBuyer(method.value);
    const incomeFloor=fromMortgage?suggestedIncomeFloor(school.quote):null;
    const value=method.value==='suitability'?'':fromMortgage?'range':band.value,custom=value==='range';
    const minIncome=fromMortgage?incomeFloor:lower.valueAsNumber;
    const maxIncome=fromMortgage?100000:upper.valueAsNumber;
    return {method:method.value,autoIncome:fromMortgage,limit:Number(resultLimit.value),
      band:value,lower:minIncome,upper:maxIncome,
      label:custom&&Number.isFinite(minIncome)?'$'+integer.format(minIncome)+' a menos de $'+integer.format(maxIncome):
        value===''?'Todos los tramos':band.selectedOptions[0]?.textContent,
      minShare:value!==''&&minimum.value!==''?minimum.valueAsNumber/100:0,
      minScore:minScore.valueAsNumber,reference:preferredSource,
      division:group.value,autoDivision:!choiceMade,sharedPoint:linkedPoint,
      scenario:scoreControls?.readDraft()??scenario,school,
      areaLevel:subdivisionLevel.value,parent:parentSelect.value,zone:zoneSelect.value,
      minHouseholds:method.value==='suitability'?0:subdivisionMin.valueAsNumber,subdivisionOrder:subdivisionOrder.value,
      incomeModel:fromMortgage&&subdivisionLevel.value==='zone'&&parentSelect.value==='090150'?
        $('parish-income-model').value:'age'};
  }

  function queryUrl(query,reference,point,urban) {
    const url=new URL(location.href);
    url.search='';url.hash=panel.id;
    const params=url.searchParams,config=query.scenario??{preset:'balanced',weights:[33,33,33,0,0,0],radius:5,scope:'all',limit:3};
    params.set('comparar',Object.keys(searchModes).find(key=>searchModes[key]===query.method));
    if(reference)params.set('referencia',reference.code);
    else if(query.method==='minimum')params.set('minPuntaje',String(query.minScore));
    params.set('division',urban?'urban':'census');
    params.set('limite',String(query.limit));
    if(query.areaLevel!=='parish'){
      params.set('nivelDesglose',query.areaLevel);
      params.set('parroquiaDesglose',query.parent);
      if(query.areaLevel==='sector')params.set('zonaDesglose',query.zone);
      params.set('minHogares',String(query.minHouseholds));
      if(query.subdivisionOrder!=='households')params.set('ordenDesglose',query.subdivisionOrder);
      if(query.incomeModel==='occupation')params.set('ingresoModelo','occupation');
    }
    params.set('origen',point?point.lat+','+point.lon:'');
    params.set('modelo',config.preset);
    if(config.preset==='custom')params.set('pesos',config.weights.join(','));
    params.set('radio',String(config.radius));params.set('red',config.scope);
    if(Number.isFinite(config.limit) && config.limit>=.1 && config.limit<=200)params.set('via',String(config.limit));
    if(query.band==='range') {
      params.set('desde',String(query.lower));params.set('hasta',String(query.upper));
    } else if(query.band!=='')params.set('tramo',query.band);
    if(query.minShare>0)params.set('porcentaje',String(Number((query.minShare*100).toFixed(12))));
    if(query.school){
      const q=query.school,loan=q.quote,budget=q.budget;
      if(loan){params.set('precio',String(loan.price));
        if(loan.appraisal!==loan.price)params.set('avaluo',String(loan.appraisal));
        params.set('entrada',String(loan.down));params.set('plazo',String(loan.years));
        params.set('cuota',String(loan.share));params.set('financiamiento',loan.provider);
        if(loan.existingDebts>0)params.set('deudas',String(loan.existingDebts));
        if(loan.provider==='bank')params.set('tasa',String(loan.annualRate));}
      params.set('escuelasTarifa',q.enabled?'1':'0');params.set('gradoColegio',q.grade);
      params.set('periodoColegio',q.period);params.set('tipoColegio',q.scope);
      params.set('minColegio',String(q.minFee));
      if(budget){params.set('hijos',String(budget.children));
        params.set('educacion',String(Number(document.getElementById('buyer-school-percent').value)));
        if(budget.manual)params.set('presupuestoColegio',String(budget.householdBudget));
        if(document.getElementById('buyer-household-income').value!=='')
          params.set('ingresoNeto',String(budget.assumedIncome));}
    }
    return url;
  }

  function showApplied(query,result,point) {
    const order=query.method==='similar'?'Diferencia de aptitud con '+titleCase(result.reference?.name||'la referencia'):
      query.method==='minimum'?'Aptitud de '+filterNumber.format(query.minScore)+' o más':
      query.method==='buyer'?'Etapa 2 · Porcentaje de hogares sobre ingreso hipotecario mínimo':
      query.method==='buyer-suitability'?'Etapa 3 · Capacidad hipotecaria y aptitud de servicios':
      query.method==='suitability'?'Aptitud de servicios':query.method==='income'?'Más hogares estimados en el tramo':
      query.method==='target'?'Aptitud × proporción estimada de hogares en el tramo':'Cercanía a '+(point?.name||'la ubicación');
    let preset=!needsScores(query.method)?'':Array.from($('parish-suit-preset').options).find(o=>o.value===query.scenario?.preset)?.text;
    if(needsScores(query.method) && query.scenario?.preset==='custom') {
      preset=weightShares(query.scenario.weights).flatMap((share,i)=>share>0?[criterionNames[i]+' '+percent.format(share)]:[]).join(', ');
    }
    if(needsScores(query.method) && query.school?.enabled && query.scenario?.weights?.[0]>0) {
      preset+= ' · Escuelas hasta '+integer.format(Math.round(query.school.maxFee))+' USD/mes por estudiante';
    }
    const criteria=[preset,query.band===''?'':query.label+' al mes'].filter(Boolean).join(' · ')+
      (query.minShare?' · Mínimo de hogares en ese tramo: '+filterNumber.format(query.minShare*100)+' %':'');
    $('parish-applied-filters').textContent=order+' · '+criteria+' · Hasta '+query.limit+
      (query.areaLevel==='parish'?' parroquias':query.areaLevel==='sector'?' sectores censales':' zonas censales');
    const total=$('parish-household-total');
    total.hidden=query.band==='' || !result.rows.length;
    if(!total.hidden) {
      const homes=result.rows.reduce((sum,row)=>sum+row.eligibleHouseholds,0);
      const estimated=result.rows.reduce((sum,row)=>sum+row.estimatedHouseholds,0);
      total.textContent='≈ '+integer.format(Math.round(estimated))+' hogares en el tramo · '+percent.format(estimated/homes)+
        ' de '+integer.format(homes)+' hogares con edad conocida en '+(result.rows.length===1?'la parroquia mostrada':'las '+result.rows.length+' parroquias mostradas')+'.';
    }
    $('parish-pilot-link').hidden=query.band==='' || $('campaign-results').hidden;
    $('parish-results-heading').hidden=false;
    appliedBox.hidden=false;
    return query.method==='similar' || query.method==='minimum' ? order+' · '+criteria : criteria;
  }

  function showProvinces(query,rows,criteria) {
    const useIncome=query.band!=='',scored=needsScores(query.method);
    const metric=query.method==='income'?'estimatedHouseholds':query.method==='buyer'?'share':usesPriority(query)?'priority':query.method==='similar'?'difference':scored?'score':'share';
    const metricNames={estimatedHouseholds:'Hogares estimados en el tramo',priority:'Prioridad de campaña',difference:'Diferencia de aptitud con la referencia',score:'Aptitud media',share:'Hogares en el tramo (%)'};
    const format=value=>value==null?'Sin datos':metric==='share'?percent.format(value):metric==='estimatedHouseholds'?'≈ '+integer.format(Math.round(value))+' hogares':
      metric==='difference'?points.format(Math.abs(value))+' pts.':scoreText(value);
    const columns=[['Provincia',row=>row.name]];
    if(metric==='priority' || metric==='difference')columns.push([metricNames[metric],row=>format(row[metric])]);
    if(scored)columns.push(['Aptitud media',row=>row.score==null?'Sin datos':scoreText(row.score)]);
    if(useIncome)columns.push(['Hogares en el tramo (%)',row=>row.share==null?'Sin datos':percent.format(row.share)],
      ['Hogares estimados',row=>row.estimatedHouseholds==null?'Sin datos':'≈ '+integer.format(Math.round(row.estimatedHouseholds))]);
    const heads=columns.map(([name])=>{const th=element('th',name);th.scope='col';return th;});
    $('province-comparison-columns').replaceChildren(...heads);
    $('province-comparison-rows').replaceChildren(...rows.map(row=>{
      const tr=document.createElement('tr');
      columns.forEach(([,display],i)=>{
        const cell=element(i?'td':'th',display(row));
        if(!i) {
          cell.scope='row';
          if(!row.matchesFilters)cell.append(element('small','Fuera de la selección'));
        }
        tr.append(cell);
      });
      return tr;
    }));
    const explanation={
      estimatedHouseholds:'Se ordenan por el número estimado de hogares en el tramo.',
      priority:'Se ordenan por aptitud media × proporción de hogares en el tramo.',
      difference:'Se ordenan por la menor diferencia entre la aptitud media provincial y la de la parroquia de referencia.',
      score:'Se ordenan por aptitud media.',
      share:'Se ordenan por el porcentaje estimado de hogares en el tramo. La cercanía ordena la lista de parroquias.'
    };
    $('province-comparison-order').textContent='Se compara cada provincia completa. '+
      (query.method==='buyer'?'Orden: concentración de hogares por encima del ingreso hipotecario mínimo; también se muestra su número absoluto.':
       query.method==='buyer-suitability'?'Orden: aptitud de servicios × proporción estimada de hogares por encima del ingreso mínimo requerido.':explanation[metric]);
    $('province-comparison').hidden=false;
    onProvinceComparison?.({rows,metric,format,label:metricNames[metric]+' · '+criteria});
  }

  function pendingChanges(message) {
    dirty=true;share.disabled=true;
    pending.textContent=message||'Cambios sin aplicar. Pulsa '+$('parish-apply').textContent+'.';
  }
  function clearPending() {dirty=false;pending.textContent='';}
  function clearResult() {
    output.hidden=true;refCard.hidden=true;appliedBox.hidden=true;
    professionPilot.hide();
    for(const id of ['province-comparison','parish-results-heading','parish-household-total','parish-pilot-link'])$(id).hidden=true;
    onProvinceComparison?.(null);
    shareUrl=undefined;share.disabled=true;
  }
  function applyIncome(query,provinces,bandIndex) {
    if(query.method==='suitability')return;
    const key=JSON.stringify([query.band,query.band==='range'?query.lower:null,query.band==='range'?query.upper:null]);
    if(key===lastIncomeKey)return;
    lastIncomeKey=key;
    onApplyIncome?.(query.band===''?null:{label:query.label,band:bandIndex,provinces});
  }

  async function calculateSubdivisions({query,point,provinces,bandIndex,rawSchools,rawFees,ticket}) {
    const parent=query.parent,level=query.areaLevel;
    if(!parent||!zoneCodesFor(parent,sectorIndex).length)
      throw Error('No hay zonas censales para esta parroquia.');
    const zones=level==='sector'?[query.zone]:zoneCodesFor(parent,sectorIndex);
    if(zones.some(z=>!sectorIndex?.zones?.[z]||!z.startsWith(parent.startsWith('gye-')?'090150':parent)))
      throw Error('La zona censal debe pertenecer a la parroquia.');
    const filenames=[...new Set(zones.map(z=>sectorIndex.zones[z][0]))];
    const [payloads,pointsPayload,municipalPayload]=await Promise.all([
      Promise.all(filenames.map(file=>load('sectors/'+file))),
      subdivisionPointIndex?null:load('campaign-residents.json.gz'),
      parent.startsWith('gye-')?load('guayaquil-urban.json'):null
    ]);
    if(ticket!==revision)return null;
    if(!subdivisionPointIndex)subdivisionPointIndex=new Map(pointsPayload.sectors.map(([id,lat,lon])=>
      [id,{lat,lon}]));
    const blocks={};
    for(const [i,file] of filenames.entries())for(const z of zones)
      if(sectorIndex.zones[z][0]===file&&payloads[i][z])blocks[z]=payloads[i][z];
    const municipality=parent.startsWith('gye-')?
      groupMunicipalParishes(municipalPayload.features).find(f=>f.properties.code===parent):null;
    const base=subdivisionRowsFromZones({blocks,zones,parent,level,zone:query.zone,
      index:sectorIndex,innerPoints:subdivisionPointIndex,municipal:municipality,
      band:bandIndex,provinces,minHouseholds:query.minHouseholds,point});
    const needsModel=needsScores(query.method);
    let rows=base.rows,calibrationState={applied:false,reason:'age_only'};
    if(query.incomeModel==='occupation'){
      const [calibration,occupation]=await Promise.all([
        load('professional-income-calibration.json').catch(()=>null),
        load('occupation-guayaquil-zones-2022.json').catch(()=>null)
      ]);
      if(ticket!==revision)return null;
      calibrationState=occupationAdjustedRows(rows,calibration,occupation,query);
      rows=calibrationState.rows;
    }
    if(needsModel){
      const fineGrid=await loadLocalGrid();
      if(ticket!==revision)return null;
      const sites=query.school?.enabled&&query.scenario.weights[0]>0?
        schoolCatalog(rawSchools,rawFees,query.school):null;
      rows=scoreSubdivisions(rows,query.scenario,fineGrid,sites?{
        ...query.school,sites
      }:null);
    }
    const result=rankSubdivisions(rows,{method:query.method,minShare:query.minShare,
      minScore:query.minScore,limit:query.limit,order:query.subdivisionOrder});
    const parentFeature=municipality||parishes.find(f=>f.properties.code===parent);
    const features=result.rows.map(subdivisionFeature).filter(Boolean);
    if(features.length!==result.rows.length)throw Error('No se pudieron reconstruir algunos límites censales.');
    return {result,features,parentFeature,base,calibrationState};
  }

  function showSubdivisionRows(response,query,point) {
    const {result,features,parentFeature,base,calibrationState}=response;
    const buttons=new Map(),isScore=needsScores(query.method);
    const kind=query.areaLevel==='sector'?'sectores':'zonas';
    list.setAttribute('aria-label','Subdivisiones por ingreso estimado y aptitud');
    list.replaceChildren(...result.rows.map((row,i)=>{
      const li=document.createElement('li'),button=document.createElement('button');
      button.type='button';button.setAttribute('aria-controls','parish-income-map');
      const headline=element('strong',(i+1)+'. '+row.name);
      let mainMetric='Cercanía';
      if(query.method==='income' || (query.method==='buyer' && query.subdivisionOrder==='households'))
        mainMetric='≈ '+integer.format(Math.round(row.estimatedHouseholds))+' hogares';
      else if(query.method==='buyer')mainMetric='Ingreso objetivo '+percent.format(row.share);
      else if(query.method==='buyer-suitability' && query.subdivisionOrder==='households')
        mainMetric=points.format(row.priority)+' hogares ponderados por aptitud';
      else if(isScore)mainMetric=(query.band===''?'Aptitud ':'Prioridad ')+scoreText(row.priority);
      const target=element('b',mainMetric);
      if(isScore)target.className='parish-result-score';
      button.append(headline,target);
      if(row.share!=null)button.append(element('small',percent.format(row.share)+' · ≈ '+
        integer.format(Math.round(row.estimatedHouseholds))+' de '+
        integer.format(row.eligibleHouseholds)+' hogares estimados en este tramo'));
      if(row.incomeModel==='occupation')button.append(element('small',
        'Edad sola: '+percent.format(row.baselineShare)+' (≈ '+integer.format(Math.round(row.baselineEstimatedHouseholds))+
        ' hogares) · Con profesionales: '+percent.format(row.share)+' (≈ '+
        integer.format(Math.round(row.estimatedHouseholds))+' hogares estimados) · '+
        integer.format(row.professionalHouseholds)+' hogares con profesionales observados.'));
      if(isScore)button.append(element('small','Aptitud local aproximada '+scoreText(row.score)+
        ' · '+row.validCells+' de '+row.cells+' muestras cercanas de la malla de 500 m'));
      if(row.eligibleSchools!=null)button.append(element('small','Escuelas compatibles en muestras de proximidad: '+row.eligibleSchools));
      if(row.distanceKm!=null)button.append(element('small','Punto de referencia a ≈ '+distance.format(row.distanceKm)+' km en línea recta'));
      buttons.set(row.code,button);li.append(button);return li;
    }));
    const estimated=result.rows.reduce((n,row)=>n+row.estimatedHouseholds,0);
    const homes=result.rows.reduce((n,row)=>n+row.eligibleHouseholds,0);
    $('parish-household-total').hidden=query.band==='' || !result.rows.length;
    if(!$('parish-household-total').hidden)$('parish-household-total').textContent='≈ '+integer.format(Math.round(estimated))+
      ' hogares estimados en el tramo, de '+integer.format(homes)+' hogares en las '+result.rows.length+
      ' subdivisiones mostradas. Los sectores se cuentan una sola vez.';
    $('parish-income-status').textContent=result.rows.length+' '+kind+' de '+
      integer.format(result.matchedCount)+' coincidencias · '+base.discarded+
      ' excluidos por cobertura o tamaño mínimo. '+integer.format(base.rawSectors)+' sectores censales examinados. '+
      (calibrationState?.applied?'Modelo de ingreso: edad + ocupación (experimental, validado en encuesta); '+
        integer.format(calibrationState.adjusted)+' de '+integer.format(calibrationState.total)+' zonas comparables, cobertura de hogares '+
        percent.format(calibrationState.coverage)+'. Se omiten '+integer.format(calibrationState.excluded)+' zonas sin bases comparables o con valores protegidos. ':
        query.incomeModel==='occupation'?'Se conserva edad sola: '+({threshold:'el umbral no superó la prueba de validación',coverage:'cobertura censal insuficiente para el ajuste',unverified:'calibración o datos ocupacionales no verificados',scope:'ámbito fuera del piloto'}[calibrationState?.reason]||'ajuste no disponible')+'. ':
        query.band===''?'':'Ingreso mensual del hogar estimado por composición de edades. ')+
      (isScore?'La aptitud usa muestras de una malla de 500 m, no mediciones exactas a nivel de sector.':'');
    output.hidden=false;
    drawMap({point,rows:result.rows,areas:features,
      backgroundAreas:parentFeature?[parentFeature]:features,
      urban:query.areaLevel+'|'+query.parent+'|'+query.zone,reference:null,rowButtons:buttons,method:query.method});
  }

  async function calculate(query) {
    const ticket=++revision, bandRevision=campaignBandRevision;
    needsRender=false;
    const point=pointFor(query.method,query.sharedPoint),scored=needsScores(query.method);
    const useIncome=query.band!=='', custom=query.band==='range', config=query.scenario;
    let urban=query.division==='urban';
    if(query.autoDivision)urban=point?!!(urbanSeat && featureAt([urbanSeat],point.lat,point.lon)):query.method!=='nearby';
    retry.hidden=true;share.disabled=true;
    if(!point && query.method==='nearby'){clearResult();status.textContent='Elige un proyecto o un sector para calcular la cercanía.';return;}
    if(scored && !config?.valid) {
      clearResult();status.textContent=config===undefined?'Cargando el escenario de aptitud…':
        config?.message||'El escenario de aptitud no está disponible.';
      return;
    }
    if(!parishes?.length || (useIncome && !sectorIndex)){clearResult();status.textContent='No se pudieron cargar los datos de la consulta. Recarga la página para reintentar.';return;}
    status.textContent='Calculando la comparación…';
    try {
      const wholeParishes=query.areaLevel==='parish';
      const applySchoolBudget=scored && query.school?.enabled && config.weights[0]>0;
      const showSchoolBudget=applySchoolBudget || (query.autoIncome && query.school?.enabled);
      const [households,boundaries,counts,grid,distribution,rawSchools,rawFees]=await Promise.all([
        wholeParishes && useIncome?load('parish-income-households.json'):null,
        wholeParishes && urban?load('guayaquil-urban.json'):null,
        wholeParishes && urban && useIncome?load('guayaquil-urban-households.json'):null,
        wholeParishes && scored?load('infra/parish-suitability.json.gz'):null,
        custom?load('parish-income-ranges.json'):null,
        showSchoolBudget?load('infra/schools.json'):null,
        showSchoolBudget?load('infra/school-fees.json'):null
      ]);
      if(ticket!==revision)return;
      let urbanParishes=boundaries?groupMunicipalParishes(boundaries.features):undefined;
      if(urbanParishes && query.autoDivision && point && !featureAt(urbanParishes,point.lat,point.lon)) {
        urban=false;urbanParishes=undefined;
        if(!dirty && query===applied){group.value='census';if(method.value==='similar')prepareReferences();}
      }
      const areas=urbanParishes?[...parishes.filter(f=>f.properties.code!=='090150'),...urbanParishes]:parishes;
      if(wholeParishes && scored) {
        const school=query.school;
        const key=JSON.stringify([config.weights,config.radius,config.scope,config.limit,urban,
          school?.enabled,applySchoolBudget?school.maxFee:null,applySchoolBudget?school.minFee:null,
          applySchoolBudget?school.period:null,applySchoolBudget?school.grade:null,
          applySchoolBudget?school.scope:null]);
        if(scoreKey!==key) {
          scores=scoreParishes(grid,config);schoolAccess=null;schoolSites=null;
          if(applySchoolBudget) {
            schoolSites=schoolCatalog(rawSchools,rawFees,school);
            const adjusted=budgetedSchoolScores({areas:[...parishes,...(urbanParishes||[])],sites:schoolSites,
              scenario:config,baseScores:scores,grid,minFee:school.minFee,maxFee:school.maxFee,scope:school.scope});
            scores=adjusted.scores;schoolAccess=adjusted.access;
          }
          scoreKey=key;
        }
      }
      schoolData=rawSchools;feeData=rawFees;
      const provinces=custom?incomeRangeProvinces(distribution,query.lower,query.upper):sectorIndex?.provinces;
      const bandIndex=useIncome?(custom?0:Number(query.band)):null;
      if(query.areaLevel!=='parish') {
        const fine=await calculateSubdivisions({query,point,provinces,bandIndex,rawSchools,rawFees,ticket});
        if(ticket!==revision||!fine)return;
        clearResult();
        if(bandRevision===campaignBandRevision)applyIncome(query,provinces,bandIndex);
        buyer.renderSchools(schoolData,feeData,{...query.school,radius:config?.radius||5},point);
        showApplied(query,{rows:fine.result.rows},point);
        if(query.incomeModel==='occupation')$('parish-applied-filters').textContent+=fine.calibrationState?.applied?
          ' · Ingreso: edad + ocupación, modelo experimental':' · Ingreso: edad sola (ajuste no habilitado para esta consulta)';
        $('province-comparison').hidden=true;
        onProvinceComparison?.(null); // Province summary only belongs to whole-parish comparison.
        share.hidden=query.method==='nearby'||!shareQuery;
        if(query.method!=='nearby'&&shareQuery){
          shareUrl=queryUrl(query,null,point,urban);share.disabled=dirty;
        }
        if(!fine.result.rows.length){
          status.textContent=query.method==='suitability'?'Ninguna subdivisión tiene cobertura de aptitud para estos servicios. Prueba otra zona o parroquia.':'Ninguna subdivisión satisface el ingreso, el mínimo de hogares y la aptitud solicitada. '+
            'Prueba otra zona o reduce el mínimo de hogares.';
          output.hidden=true;return;
        }
        showSubdivisionRows(fine,query,point);
        // This view has observed occupation aggregates only at the complete
        // Guayaquil census parish/zone level. Never infer profession by sector.
        if(useIncome && query.areaLevel==='zone' && query.parent==='090150')
          void professionPilot.show(query,fine.base.rows);
        return;
      }
      const result=queryCampaignParishes({point,method:query.method,referenceCode:query.reference,band:bandIndex,
        minShare:query.minShare,minScore:query.minScore,limit:query.limit,parishes,households,provinces,
        urbanParishes,urbanHouseholds:urban?counts?.households:undefined,scores});
      clearResult();
      urbanNote.hidden=!urban||!useIncome;
      if(urban && useIncome) {
        const coverage=counts.coverage;
        urbanNote.textContent='La división municipal de Guayaquil incluye '+integer.format(coverage.assignedHouseholds)+
          ' de '+integer.format(coverage.mappedHouseholds)+' hogares en los sectores cartografiados de la cabecera. Cada sector se asigna por su punto interior.';
      }
      if(query.method==='similar') {
        if(!result.reference){status.textContent='Elige una parroquia de referencia o selecciona un punto dentro de su límite.';return;}
        showReference(result.reference);
        if(result.reference.score==null){status.textContent='Elige una parroquia de referencia con un puntaje disponible.';return;}
      }
      if(bandRevision===campaignBandRevision)applyIncome(query,provinces,bandIndex);
      buyer.renderSchools(schoolData,feeData,{...query.school,radius:config?.radius},point);
      const criteria=showApplied(query,result,point);
      showProvinces(query,compareCampaignProvinces({parishes,households,provinces,band:bandIndex,
        scores:scored?scores:null,method:query.method,referenceScore:result.reference?.score,
        minShare:query.minShare,minScore:query.minScore}),criteria);
      share.hidden=query.method==='nearby'||!shareQuery;
      if(query.method!=='nearby'&&shareQuery){shareUrl=queryUrl(query,result.reference,point,urban);share.disabled=dirty;}
      const found=result.rows.length;
      if(!found) {
        status.textContent=query.method==='minimum' && result.maxScore!=null?
          'Ninguna parroquia alcanza ese puntaje mínimo. El mayor puntaje con los demás filtros es '+scoreText(result.maxScore)+'.':
          'Ninguna parroquia con datos cumple estos filtros. Prueba otro tramo o reduce el mínimo.';
        return;
      }
      const order=query.method==='similar'?'menor diferencia con la referencia':
        query.method==='income'?'mayor número estimado de hogares en el tramo':
        query.method==='buyer'?'mayor proporción estimada de hogares sobre ingreso hipotecario mínimo':
        usesPriority(query)?'mayor prioridad de campaña':scored?'mayor aptitud':'menor distancia al punto';
      status.textContent=(found===1?'1 parroquia':found+' parroquias')+(result.matchedCount>found?' de '+integer.format(result.matchedCount)+' coincidencias':'')+
        ', en orden de '+order+'. Toca una fila para ubicarla.';
      showRows(result,areas,urban,query,point);
    } catch {
      if(ticket!==revision)return;
      clearResult();status.textContent='No se pudo completar la comparación.';retry.hidden=false;
    }
  }

  function applyDraft(commitScore=false) {
    refreshIncomeOnOpen=false;
    updateInputs();
    const query=readDraft(),scored=needsScores(query.method);
    let message=checkInputs(query.band==='range'&&!query.autoIncome);
    if(query.autoIncome&&(!query.school?.financingValid||!Number.isFinite(query.lower)||query.lower>=100000))
      message=query.school?.message||'El ingreso mínimo supera el límite estadístico disponible ($100.000) o la entrada es insuficiente.';
    if(query.areaLevel!=='parish') {
      if(!query.parent||!zoneCodesFor(query.parent,sectorIndex).length)
        message='Elige una parroquia con zonas censales disponibles.';
      else if(query.areaLevel==='sector'&&!sectorIndex?.zones?.[query.zone])
        message='Elige una zona censal dentro de la parroquia.';
      else if(!Number.isSafeInteger(query.minHouseholds)||query.minHouseholds<0||query.minHouseholds>1000000)
        message='Ingresa un mínimo de hogares válido entre 0 y 1.000.000.';
      else if(query.method==='similar')
        message='La comparación de puntajes similares requiere parroquias completas. Para subdivisiones elige ingreso objetivo, cercanía o puntaje mínimo.';
    }
    if(scored && query.scenario!==undefined && !query.scenario?.valid)message=query.scenario?.message||'No se pudo cargar la aptitud.';
    if(scored && query.school?.enabled && query.scenario?.weights?.[0]>0 && !query.school.valid)
      message=query.school.message;
    if(message) {
      if(Object.hasOwn(campaignObjectives,query.method)) {
        revision++;
        clearResult();
        status.textContent='';
      }
      pendingChanges(message);
      const invalid=form.querySelector('[aria-invalid="true"]');
      if(invalid?.closest('#parish-extra-controls'))$('parish-extra-controls').open=true;
      invalid?.focus();
      return;
    }
    if(scored && commitScore && scoreControls && query.scenario?.valid) {
      committing=true;
      try {query.scenario=scoreControls.applyDraft();}
      finally {committing=false;}
    }
    clearPending();applied=query;calculate(query);
  }

  function jumpTo(control) {
    control.focus({preventScroll:true});
    control.scrollIntoView({block:'start'});
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(dirty || !applied || !Object.hasOwn(campaignObjectives,method.value))applyDraft(true);
    if(!dirty)jumpTo($('parish-result-start'));
  });
  $('parish-edit-criteria').onclick=()=>jumpTo(subdivisionLevel);
  $('parish-view-map').onclick=()=>jumpTo($('parish-income-map'));
  $('parish-view-list').onclick=()=>jumpTo(list);
  function edited(event) {
    const target=event.target;
    if(target===method && !Object.hasOwn(campaignObjectives,method.value))$('parish-extra-controls').open=true;
    if(target===group){choiceMade=true;preferredSource='';source.value='';}
    if(target===parentSelect){parentChosen=true;refreshZoneOptions(false);}
    if(target===resultLimit)resultLimitChosen=true;
    if(target===subdivisionLevel&&subdivisionLevel.value!=='parish'){
      if(!resultLimitChosen)resultLimit.value='10';
      refreshZoneOptions(true);
    }
    if(target===source)preferredSource=source.value;
    if(target===band && band.value!=='')lastNearbyBand=band.value;
    if(event.type==='change' && panel.open && Object.hasOwn(campaignObjectives,method.value))applyDraft(true);
    else {updateInputs();pendingChanges();}
  }
  form.addEventListener('input',edited);
  form.addEventListener('change',edited);
  share.onclick=()=>{if(!dirty && shareUrl)shareQuery(shareUrl);};
  retry.onclick=()=>{if(applied)calculate(applied);};
  useCampaignPoint.onclick=()=>{linkedPoint=undefined;updateInputs();pendingChanges();};
  panel.addEventListener('toggle',()=>{
    if(!panel.open)return;
    updateInputs();
    if(refreshIncomeOnOpen)applyDraft();
    else if(!applied && !dirty) {
      if(!hasLinkedQuery && !$('sector-income-card').hidden && /^[0-4]$/.test($('sector-profile-band').value))
        band.value=lastNearbyBand=$('sector-profile-band').value;
      applyDraft();
    }
    else if(needsRender && applied)calculate(applied);
  });

  const queryParams=new URLSearchParams(location.search);
  const hasLinkedQuery=location.hash==='#'+panel.id && Object.hasOwn(searchModes,queryParams.get('comparar'));
  if(hasLinkedQuery) {
    method.value=searchModes[queryParams.get('comparar')];
    if(['zone','sector'].includes(queryParams.get('nivelDesglose'))){
      subdivisionLevel.value=queryParams.get('nivelDesglose');
      refreshParentOptions();
    }
    const selectedParent=queryParams.get('parroquiaDesglose');
    if(selectedParent&&[...parentSelect.options].some(o=>o.value===selectedParent)){
      parentSelect.value=selectedParent;parentChosen=true;
    } else if(selectedParent?.startsWith('gye-')) {
      // Municipal boundaries load asynchronously. Restore the requested parent
      // before the first calculation after the catalog is available.
      parentChosen=true;loadMunicipalOptions().then(()=>{
        if([...parentSelect.options].some(o=>o.value===selectedParent)){
          parentSelect.value=selectedParent;refreshZoneOptions(false);updateInputs();applyDraft();
        }
      });
    }
    if(queryParams.has('zonaDesglose'))refreshZoneOptions(false);
    if(queryParams.has('minHogares'))subdivisionMin.value=queryParams.get('minHogares');
    if(queryParams.get('ingresoModelo')==='occupation')$('parish-income-model').value='occupation';
    if(['share','households'].includes(queryParams.get('ordenDesglose')))
      subdivisionOrder.value=queryParams.get('ordenDesglose');
    if(/^(?:[1-9]|10)$/.test(queryParams.get('limite'))){
      resultLimit.value=queryParams.get('limite');resultLimitChosen=true;
    }else resultLimit.value=subdivisionLevel.value==='parish'?'5':'10';
    if(['urban','census'].includes(queryParams.get('division'))){group.value=queryParams.get('division');choiceMade=true;}
    if(method.value==='similar')preferredSource=queryParams.get('referencia')||'';
    if(queryParams.has('origen')) {
      const coords=parseCoordinates(queryParams.get('origen'));
      if(coords)linkedPoint={...coords,name:'Punto de la consulta',linked:true};
      else if(queryParams.get('origen')==='')linkedPoint=null;
    }
    updateInputs();
    band.value='';
    if(queryParams.has('minPuntaje'))minScore.value=queryParams.get('minPuntaje');
    if(queryParams.has('desde') || queryParams.has('hasta')) {
      band.value='range';lower.value=queryParams.get('desde')??'';upper.value=queryParams.get('hasta')??'';
    } else if(/^[0-4]$/.test(queryParams.get('tramo')))band.value=queryParams.get('tramo');
    if(queryParams.has('porcentaje'))minimum.value=queryParams.get('porcentaje');
    if(method.value==='target' && band.value==='')method.value='suitability';
    if(!Object.hasOwn(campaignObjectives,method.value) || Number(minimum.value)>0 ||
      (subdivisionLevel.value!=='parish' && method.value!=='suitability' && subdivisionMin.value!=='30') ||
      queryParams.get('escuelasTarifa')==='1')$('parish-extra-controls').open=true;
  }
  function openFromLink(){if(location.hash==='#'+panel.id)panel.open=true;}
  window.addEventListener('hashchange',openFromLink);openFromLink();

  // A sector-map income choice follows the user when they scroll to the plan.
  // Existing results continue to describe the previously submitted band.
  $('income-band').addEventListener('change',event=>{
    if(!/^[0-4]$/.test(event.target.value) || band.value===event.target.value)return;
    lastNearbyBand=band.value=event.target.value;updateInputs();pendingChanges();
  });

  function showBand(value) {
    if(method.value==='suitability')method.value='income';
    linkedPoint=undefined;updateInputs();
    lastNearbyBand=band.value=value;panel.open=true;applyDraft(true);
  }
  function compareParish(code) {
    if(!code)return;
    if(code.startsWith('gye-'))group.value='urban';
    else if(code==='090150')group.value='census';
    linkedPoint=undefined;choiceMade=true;preferredSource=code;method.value='similar';
    if(sourceGroup===(group.value==='urban'))source.value=code;
    panel.open=true;applyDraft();panel.scrollIntoView({block:'start'});
  }
  function setScoreScenario(next,controls) {
    if(controls)scoreControls=controls;
    const previous=scenario;scenario=next;
    if(committing || !needsScores(method.value))return;
    if(applied && needsScores(applied.method) && applied.scenario===undefined) {
      applied={...applied,scenario:next};calculate(applied);
    } else if(previous!==undefined && JSON.stringify(previous)!==JSON.stringify(next)) {
      if(panel.open && Object.hasOwn(campaignObjectives,method.value))applyDraft();
      else pendingChanges();
    }
  }
  return {showBand,compareParish,setScoreScenario,setBandDraft(value) {
    if(!/^[0-4]$/.test(value))return;
    campaignBandRevision++;
    lastNearbyBand=band.value=String(value);
    // The sector planner already applied this band. Only publish back if the regional choice differs.
    lastIncomeKey=JSON.stringify([band.value,null,null]);
    if(['income','target'].includes(method.value)) {
      if(panel.open)applyDraft();
      else refreshIncomeOnOpen=true;
    } else if(!autoBuyer(method.value) && method.value!=='suitability' && applied) {
      updateInputs();pendingChanges();
    }
  },setPoint(next,single) {
    const key=JSON.stringify([next?.lat,next?.lon,next?.name,next?.price,next?.reference,next?.temporary,single]);
    if(key===anchorKey)return;
    anchorKey=key;campaignPoint=next;sectorMode=single;buyer.setProject(next);
    if(subdivisionLevel.value!=='parish'&&!parentChosen)updateAreaInputs();
    if(!panel.open){needsRender=true;return;}
    updateInputs();
    if(applied)calculate(applied);
    else if(!dirty)applyDraft();
  }};
}
