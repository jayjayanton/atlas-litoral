import {showAnalysis} from './explorer-ui.js';
import {createReportControls} from './campaign-report.js';
import {initProvinceCampaign} from './province-campaign.js';
import {rankSectors,sectorIncome} from './campaign-model.js';
import {incomeBandLabels} from './income-map.js';
import {initCampaignParishIncome,titleCase} from './campaign-parish-income.js';
import {initCampaignOutcomes} from './campaign-outcomes.js';
import {nearestFacility} from './access-model.js';
import {readCompressedJSON} from './compressed-json.js';
import {criterionNames,weightShares} from './suitability-model.js';
import {loadLocalGrid} from './subdivision-suitability.js';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('es-EC');
const percent = new Intl.NumberFormat('es-EC',{style:'percent',maximumFractionDigits:1});
const km = n => n.toLocaleString('es-EC',{minimumFractionDigits:1,maximumFractionDigits:1})+' km';
const ageLabel = ([lo,hi]) => hi===120?lo+' años o más':lo+'–'+hi+' años';
const usesScore = order => order === 'suitability' || order === 'combined';
const usesIncome = order => order === 'income' || order === 'combined';
const rankLabels = {
  suitability:'Aptitud del entorno', income:'Ingreso mensual del hogar', combined:'Aptitud e ingreso del hogar',
  near:'Cercanía al proyecto', population:'Más residentes', cohort:'Más residentes del grupo de edad'
};
const rankNotes = {
  suitability:'Prioriza los sectores con mejor acceso a los servicios que elijas.',
  income:'Prioriza los sectores con más hogares en tu tramo de ingreso estimado.',
  combined:'Combina el puntaje de servicios con el porcentaje estimado de hogares en tu tramo.',
  near:'Primero aparecen los sectores más cercanos al proyecto.',
  population:'Primero aparecen los sectores con más residentes censados.',
  cohort:'Primero aparecen los sectores con más residentes del grupo de edad elegido.'
};
const bands = [[18,24],[25,34],[35,44],[45,54],[55,64],[65,120]];

function adsAgeNote(range) {
  const overlap=bands.filter(([lo,hi])=>lo<=range[1] && hi>=range[0]);
  const exact=overlap[0][0]===range[0] && overlap.at(-1)[1]===range[1];
  if (overlap.length===1 && exact) return 'Esta edad coincide con el intervalo '+ageLabel(range)+' de Google Ads.';
  const span=ageLabel([overlap[0][0],overlap.at(-1)[1]]);
  return 'Los intervalos de Google Ads que cubren este grupo son '+overlap.map(ageLabel).join(', ')+'. '+(exact?'Juntos cubren el rango elegido.':'Juntos abarcan '+span+'.');
}

const columns = [
  'codigo_sector','canton','cabecera_o_parroquia','latitud_interior','longitud_interior','censo',
  'residentes_totales','edad_residentes','residentes_del_grupo','proporcion_del_sector','proyecto',
  'radio_comparacion_km','orden','km_recta_al_proyecto','hospital_referencia','hospital_km_recta',
  'zona_de_prueba','posicion','latitud_proyecto','longitud_proyecto','ubicacion_del_proyecto',
  'sectores_en_seleccion','sectores_en_radio','residentes_en_seleccion','residentes_en_radio',
  'proporcion_grupo_en_seleccion','proporcion_grupo_en_radio','criterio_de_medicion',
  'localidad_del_punto_interior','consultas_compatibles_canton_origen_90d_una_fila_por_canton',
  'sector_piloto_asociado','diferencia_residentes_referencia_menos_piloto',
  'ingreso_mensual_del_hogar_usd','hogares_con_edad_del_representante','hogares_estimados_en_tramo','proporcion_estimada_de_hogares_en_tramo',
  'aptitud_0_a_100','prioridad_combinada_0_a_100','pesos_de_aptitud','radio_de_servicios_km','red_hospitalaria','distancia_maxima_a_vias_km'
];

const metric = 'Gasto publicitario en USD dividido por visitas agendadas en el mismo período';
const locationType = project => project.reference ? 'Acceso aproximado de referencia' : project.temporary ? 'Punto marcado en el mapa' : 'Punto registrado';
const countLabel = (value, singular, plural) => number.format(value) + ' ' + (value === 1 ? singular : plural);

// Both search scopes reuse successful census loads. A failed request can be retried.
function censusLoader(filename) {
  let request;
  return () => {
    if (!request) request=readCompressedJSON('./data/'+filename).catch(error=>{request=null;throw error;});
    return request;
  };
}

export function initCampaign({state,cantons,parishes,sectorIndex,selectBuilding,pickOnMap,previewRadius,updatePlanMap,updateProvinceMap,matchesForProject,localityFor,showOrigins,download,shareQuery,onProvinceComparison,reportAssets}) {
  const building=$('campaign-building'), radius=$('campaign-radius'), cohort=$('campaign-age');
  const form=$('campaign-params'), objectives=$('campaign-rank');
  const rank=form.elements.namedItem('campaign-objective'), status=$('campaign-status'), limit=$('campaign-limit');
  const locationFields=$('campaign-location-fields'), viewResults=$('campaign-view-results');
  const readResidents=censusLoader('campaign-residents.json.gz');
  const readHouseholds=censusLoader('campaign-households.json.gz');
  const scoreSettings=$('campaign-score-settings'), localScoreSlot=scoreSettings.parentElement;
  const localLayout=$('campaign-local'), provinceSection=$('province-campaign');
  const provinceHash='#campana-provincia';
  let provinceActive=false;
  const codeInput=$('campaign-code'), adRadius=$('campaign-ad-radius');
  const outcomes = initCampaignOutcomes($('campaign-outcomes'));
  const incomeSelect=$('campaign-income-select');
  const standardBands=sectorIndex ? incomeBandLabels(sectorIndex.incomeCuts).map((label,band)=>({label,band,provinces:sectorIndex.provinces})) : [];
  incomeSelect.replaceChildren(...standardBands.map(({label,band})=>new Option(label,String(band))));
  let appliedIncome=standardBands[1] ?? null;
  incomeSelect.disabled=!standardBands.length;
  incomeSelect.value=String(appliedIncome?.band ?? '');
  let scoreScenario, grid, gridLoading=false, gridError=false;
  const campaignSection=$('campana');
  let plannerVisible=campaignSection.contains($(location.hash.slice(1))) || !window.IntersectionObserver;
  let households, householdRequest, householdError=false;
  let applied={mode:'near',radius:radius.value,age:cohort.value,rank:rank.value,limit:limit.value};
  const names=new Map([...cantons,...(parishes||[])].map(f=>[f.properties.code,f.properties.name]));
  const areaName=code=>names.get(code.slice(0,6)) || names.get(code.slice(0,4)) || code.slice(0,4);
  const locality=row=>localityFor?.(row) || areaName(row.code);
  const codeLabel=row=>locality(row)+' · Zona '+row.code.slice(6,9)+' · Sector '+row.code.slice(9);
  let data,byCode,loading=false,failed=false,optionsList,lastView,exportPlan;
  const report=createReportControls($('campaign-report'),reportAssets);
  let hospitals=null,facilitiesReady=false,selectedCode='',mapKey='';
  const initial=new URL(location.href).searchParams;
  if(initial.has('sectorCampana')) {
    selectedCode=codeInput.value=initial.get('sectorCampana').trim();
    applied.mode='sector';
    plannerVisible=true;
  }

  const provincePlanner=initProvinceCampaign({
    loadResidents:async()=>(await readResidents()).sectors,
    loadHouseholds:readHouseholds,
    localityFor:row=>{
      const place=locality(row).replace(/^Parroquia urbana /i,'');
      const canton=names.get(row.code.slice(0,4));
      return [...new Set([place,canton].filter(Boolean).map(titleCase))].join(' · ');
    },
    download,updateMap:updateProvinceMap,reportAssets
  });
  let parishIncome;
  parishIncome=initCampaignParishIncome({cantons,parishes,sectorIndex,shareQuery,onApplyIncome,onProvinceComparison});
  function onApplyIncome(next) {
    // The advanced comparison can supply a custom range with its own provincial probabilities.
    if (!next && usesIncome(applied.rank)) return;
    if (next?.label===appliedIncome?.label && next?.band===appliedIncome?.band) return;
    appliedIncome=next;
    updateBandSelect();
    if(parishIncome)refresh();
  }

  function updateBandSelect() {
    incomeSelect.querySelector('[value="advanced"]')?.remove();
    const band=standardBands.find(entry=>entry.label===appliedIncome?.label);
    if (band) incomeSelect.value=String(band.band);
    else {
      incomeSelect.add(new Option(appliedIncome?.label ?? 'Todos los tramos','advanced'));
      incomeSelect.value='advanced';
    }
  }

  function requestGrid() {
    if (grid || gridLoading || gridError || !plannerVisible) return;
    gridLoading=true;
    loadLocalGrid().then(value=>{grid=value;}).catch(()=>{gridError=true;})
      .finally(()=>{gridLoading=false;refresh();});
  }

  function loadHouseholds() {
    if(householdRequest || households || !sectorIndex) return;
    householdError=false;
    householdRequest=readHouseholds()
      .then(value=>{households=value;}).catch(()=>{householdError=true;})
      .finally(()=>{householdRequest=null;refresh();});
  }

  function showScoreSettings(scoring) {
    scoreSettings.hidden=!scoring;
    scoreSettings.disabled=!scoring;
    $('campaign-weight-summary').textContent=scoring && scoreScenario ?
      (weightShares(scoreScenario.weights) || []).flatMap((share,i)=>share>0?[criterionNames[i]+' '+percent.format(share)]:[]).join(' · ') : '';
  }

  function setProvinceScope(active) {
    if (provinceActive===active) return;
    provinceActive=active;
    $('campaign-scope-near').checked=!active;
    $('campaign-scope-province').checked=active;
    localLayout.hidden=active;
    provinceSection.hidden=!active;
    (active?$('province-campaign-score-slot'):localScoreSlot).append(scoreSettings);
    lastView=null;
    if (active) {showScoreSettings(true);report.setPlan(null);}
    provincePlanner.setActive(active);
    if (!active) refresh();
  }

  function changeScope(active) {
    setProvinceScope(active);
    const hash=active?provinceHash:'#campana';
    if (location.hash!==hash) history.replaceState(history.state,'',location.pathname+location.search+hash);
  }
  $('campaign-scope-near').onchange=()=>changeScope(false);
  $('campaign-scope-province').onchange=()=>changeScope(true);
  window.addEventListener('hashchange',()=>{
    const anchor=$(location.hash.slice(1));
    if (location.hash===provinceHash || (anchor && provinceSection.contains(anchor))) setProvinceScope(true);
    else if (location.hash==='#campana' || (anchor && localLayout.contains(anchor))) setProvinceScope(false);
  },{capture:true});

  function syncForm(project) {
    const single=applied.mode==='sector';
    $('campaign-specific').hidden=!single;
    $('campaign-near').hidden=single;
    $('campaign-find-sector').hidden=single;
    locationFields.hidden=single;
    if (!single && !project) locationFields.open=true;
    radius.disabled=single;
    $('campaign-location-summary').textContent=[project?.name || 'Elige un proyecto',
      !single && radius.validity.valid ? number.format(radius.valueAsNumber)+' km' : '',limit.selectedOptions[0].textContent].filter(Boolean).join(' · ');
    codeInput.disabled=!single;
    codeInput.required=single;
    $('campaign-radius-error').hidden=single || radius.validity.valid;
    radius.setAttribute('aria-invalid',String(!single && !radius.validity.valid));
    viewResults.textContent=single?'Consultar sector':'Ver sectores';
    const scoring=!single && usesScore(rank.value);
    showScoreSettings(scoring);
    $('campaign-rank-note').textContent=rankNotes[rank.value];
    $('campaign-income-field').hidden=!single && rank.value==='suitability';
    $('campaign-income-label').textContent=single || usesIncome(rank.value)
      ? 'Ingreso mensual del hogar' : 'Ingreso mensual del hogar (referencia)';
    $('campaign-age-field').hidden=!single && (usesScore(rank.value) || usesIncome(rank.value));
    $('campaign-audience-fields').hidden=$('campaign-age-field').hidden && $('campaign-income-field').hidden;
    $('campaign-age-label-input').textContent=!single && rank.value==='cohort' ? 'Grupo de edad para ordenar' : 'Edad de los residentes (referencia)';
    $('campaign-score-retry').hidden=!scoring || (!gridError && scoreScenario!==null);

    $('campaign-income-load-retry').hidden=!householdError || $('campaign-income-field').hidden;
  }

  function submitSettings(event) {
    event.preventDefault();
    if (applied.mode==='sector') selectedCode=codeInput.value.trim();
    else applied.radius=radius.value;
    plannerVisible=true;
    refresh();
    focusResults();
  }

  function focusResults() {
    const destination=exportPlan ? $('campaign-result-title') : status;
    destination.focus({preventScroll:true});
    destination.scrollIntoView({block:'start'});
  }

  const catalogDetails=$('campaign-catalog'), places=$('campaign-google-place'), placeNote=$('campaign-place-note');
  const types={City:'Ciudad',District:'Distrito',Neighborhood:'Barrio',Province:'Provincia',Municipality:'Municipio','City Region':'Zona urbana','Postal Code':'Código postal',Canton:'Cantón'};
  let catalog,fetchingCatalog=false,catalogProvince='';
  function describePlace() {
    const [name,type,id]=catalog.provinces[catalogProvince].find(row=>row[2]===places.value)||[];
    placeNote.textContent=(id?name+' · '+(types[type]||type)+' · ID de Google Ads '+id+'. ':'')+'Catálogo de Google del '+catalog.date+'. Comprueba en Google Ads la cobertura del lugar elegido.';
  }
  async function showCatalog() {
    if(!catalogDetails.open || !byCode?.has(selectedCode)) return;
    if(!catalog) {
      if(fetchingCatalog) return;
      fetchingCatalog=true;$('campaign-catalog-retry').hidden=true;
      placeNote.textContent='Cargando ubicaciones publicadas…';
      try {
        const r=await fetch('./data/google-ads-locations.json');
        if(!r.ok) throw Error('Catálogo');
        catalog=await r.json();
      } catch {
        places.disabled=true;placeNote.textContent='No se pudo cargar el catálogo.';$('campaign-catalog-retry').hidden=false;return;
      } finally {fetchingCatalog=false;}
      if(!catalogDetails.open || !byCode.has(selectedCode)) return;
    }
    const province=selectedCode.slice(0,2);
    if(province!==catalogProvince) {
      catalogProvince=province;
      const options=catalog.provinces[province].map(([name,type,id])=>new Option(name+' · '+(types[type]||type),id));
      places.replaceChildren(new Option('Seleccionar ubicación de Google',''),...options);places.disabled=false;
    }
    describePlace();
  }
  catalogDetails.ontoggle=showCatalog;places.onchange=describePlace;$('campaign-catalog-retry').onclick=showCatalog;

  async function loadData() {
    loading=true;
    try {
      const json=await readResidents();
      if(json.unit!=='residents') throw Error('Unidad censal desconocida');
      byCode=new Map(json.sectors.map(row=>[row[0],row]));
      cohort.replaceChildren(new Option('Todas las edades','all'),...json.cohorts.map((range,i)=>new Option(ageLabel(range),String(i))));
      const index=json.cohorts.findIndex(range=>range.join('-')===initial.get('edad'));
      applied.age=cohort.value=index<0?'all':String(index);
      cohort.disabled=false;data=json;
    } catch {failed=true;}
    finally {loading=false;refresh();}
  }
  function useSector(code,scroll=true) {
    selectedCode=codeInput.value=code.trim();applied.mode='sector';plannerVisible=true;
    if (provinceActive) changeScope(false);
    refresh();
    if(scroll) {showAnalysis('campana',false);focusResults();}
  }
  function writeExport() {
    if(!exportPlan) return;
    const {project, radiusKm, order, age, plan, rows, hospital, matches, income, scenario}=exportPlan;
    const pilotSize=plan?.shortlist.length ?? 0;
    const pilotCodes=new Set(plan?.shortlist.map(row=>row.code));
    const paired=new Map(plan?.pairs.map(pair=>[pair.reference.code,pair.pilot]) ?? []);
    const seenCantons=new Set();
    const lines=rows.map((row,index)=>{
      const canton=row.code.slice(0,4);
      const queries=matches && !seenCantons.has(canton) ? (matches[canton]??0) : null;
      const partner=paired.get(row.code);
      seenCantons.add(canton);
      return [
        row.code,names.get(row.code.slice(0,4)),areaName(row.code),row.lat,row.lon,data.year,
        row.residents,age ?? 'Todas las edades',row.count,row.count/row.residents,project?.name,radiusKm,
        order,row.distance==null?null:Number(row.distance.toFixed(2)),hospital?.item.name,
        hospital?Number(hospital.km.toFixed(2)):null,plan?(pilotCodes.has(row.code)?'Selección':'Resto del radio'):'Sector consultado',
        plan?index+1:null,project?.lat,project?.lon,project?locationType(project):null,pilotSize||null,
        plan?.rows.length,plan?.pilot,plan?.total,plan?plan.pilotGroup/plan.pilot:null,
        plan?plan.group/plan.total:null,plan?metric:null,locality(row),queries,partner?.code,
        partner?row.residents-partner.residents:null,income?.label,
        row.income?.eligible,row.income?Math.round(row.income.estimated):null,row.income?.share,
        row.score, row.priority, scenario?.weights.map((w,i)=>criterionNames[i]+' '+w).join(' | '),
        scenario?.radius, scenario?.scope, scenario?.limit
      ];
    });
    download(plan?'atlas_litoral_plan_de_campana.csv':'atlas_litoral_sector.csv',[columns,...lines]);
  }

  function updateGeographies(project,radiusKm,plan) {
    const references=plan?.pairs.map(pair=>pair.reference) ?? [];
    const key=plan?JSON.stringify([project.id,project.lat,project.lon,project.name,radiusKm,plan.shortlist.map(row=>row.code),references.map(row=>row.code)]):'';
    if(key!==mapKey) {
      mapKey=key;
      updatePlanMap?.(plan?{project,radius:radiusKm,shortlist:plan.shortlist,references}:null);
    }
    outcomes.setPlan(references.length?JSON.stringify([key,applied.rank,applied.limit,applied.age,usesIncome(applied.rank)?appliedIncome?.label:null,usesScore(applied.rank)?scoreScenario:null,project.price,project.rooms,project.sector]):null);
  }

  function unavailable(message) {
    status.textContent=message;
    $('campaign-results').hidden=true;
    $('campaign-export').disabled=true;
    exportPlan=null;
    report.setPlan(null);
    updateGeographies(null,null,null);
  }

  function drawSingle(age,ageIndex) {
    if(!selectedCode) return unavailable('Elige un sector en el mapa o ingresa su código censal.');
    const row=byCode.get(selectedCode);
    if(!row) return unavailable('Ese código no tiene un sector censal con población en el atlas. Revisa los 12 dígitos o elige el sector en el mapa.');
    const [code,lat,lon,residents,ages]=row, count=ageIndex===null?residents:ages[ageIndex];
    $('campaign-result-title').textContent=codeLabel({code,lat,lon});
    $('campaign-summary').textContent=(code.startsWith('09')?'Guayas':'Santa Elena')+' · '+(names.get(code.slice(0,4))||code.slice(0,4))+' · Código INEC '+code;
    $('campaign-announcement').textContent='Sector '+code+' · '+countLabel(residents,'residente','residentes')+'.';
    $('campaign-pop').textContent=number.format(residents);
    $('campaign-single-age').hidden=ageIndex===null;
    $('campaign-count').textContent=number.format(count);
    $('campaign-age-label').textContent=age;
    $('campaign-share').textContent=percent.format(count/residents)+' de la población del sector';
    $('campaign-location').textContent='Punto interior del sector: '+lat.toFixed(5)+', '+lon.toFixed(5)+'. Compara el polígono con un radio de referencia y verifica qué ubicación admite Google Ads.';
    $('campaign-google-age').hidden=ageIndex===null;
    if(age) $('campaign-google-age').textContent=adsAgeNote(data.cohorts[ageIndex]);
    showCatalog();
    updateGeographies(null,null,null);
    const detail={code,lat,lon,residents,count,income:sectorIncome(code,households,appliedIncome)};
    showIncome([detail],true);
    exportPlan={age,order:'Sector elegido',rows:[detail],income:appliedIncome};
  }

  function showIncome(rows,single,income=appliedIncome) {
    const card=$('campaign-income-result');
    const slot=$(single?'campaign-single-income':'campaign-plan-income');
    if(card.parentElement!==slot)slot.append(card);
    card.hidden=!income;
    if(!income)return;
    $('campaign-income-heading').textContent='Ingreso mensual del hogar · '+income.label+' · '+(single?'sector consultado':'sectores seleccionados');
    const available=rows.filter(row=>row.income);
    const eligible=available.reduce((sum,row)=>sum+row.income.eligible,0);
    const estimated=available.reduce((sum,row)=>sum+row.income.estimated,0);
    $('campaign-income-estimate').textContent=eligible?'≈ '+number.format(Math.round(estimated))+' hogares':'Sin estimación';
    $('campaign-income-base').textContent=eligible?percent.format(estimated/eligible)+' de '+number.format(eligible)+
      ' hogares con edad conocida de su representante. Censo 2022 y ENIGHUR 2024–2025.':
      !households?(householdError?'No se pudieron cargar los conteos de hogares.':'Cargando los conteos de hogares…'):
      'Sin hogares con edad conocida del representante.';
    if(eligible && applied.age!=='all' && (single || (!usesScore(applied.rank) && !usesIncome(applied.rank))))$('campaign-income-base').textContent+=' El filtro de edad describe residentes. El ingreso abarca los hogares con edad del representante conocida.';
  }

  $('campaign-map-jump').onclick=()=>{
    const panel=$('campaign-map-panel');
    panel.open=true;
    panel.querySelector('summary').focus({preventScroll:true});
  };
  const points=new Intl.NumberFormat('es-EC',{maximumFractionDigits:2});
  function rankingMetric(row, age) {
    switch(applied.rank) {
      case 'suitability':
        return [points.format(row.score)+' / 100', km(row.distance)+' al proyecto'];
      case 'combined':
        return [points.format(row.priority)+' / 100',
          points.format(row.score)+' de aptitud × '+percent.format(row.income.share)+' de hogares'];
      case 'income':
        return ['≈ '+number.format(Math.round(row.income.estimated))+' hogares',
          percent.format(row.income.share)+' de '+number.format(row.income.eligible)+' hogares'];
      case 'cohort':
        return [number.format(row.count)+' residentes', percent.format(row.count/row.residents)+' del sector'];
      case 'near':
        return [km(row.distance), number.format(age?row.count:row.residents)+(age?' residentes de '+age:' residentes')];
      default:
        return [number.format(row.residents)+' residentes', age?number.format(row.count)+' de '+age:km(row.distance)+' al proyecto'];
    }
  }

  function renderRows(rows, age) {
    const body=$('campaign-rows');
    body.replaceChildren();
    const headings={suitability:'Puntaje de servicios',income:'Hogares en el tramo',combined:'Prioridad combinada',
      near:'Distancia',population:'Población',cohort:age};
    $('campaign-metric-heading').textContent=headings[applied.rank];
    for(const [i,row] of rows.entries()) {
      const tr=body.insertRow(), first=tr.insertCell(), button=document.createElement('button');
      const place=document.createElement('span'),sector=document.createElement('span'),position=document.createElement('span');
      sector.textContent='Zona\u00a0'+row.code.slice(6,9)+' · Sector\u00a0'+row.code.slice(9);
      sector.className='campaign-ranked-sector';place.textContent=titleCase(locality(row).replace(/^Parroquia urbana /,''));
      position.className='campaign-position';position.textContent=String(i+1);
      button.type='button';button.className='linkbutton';button.append(place,sector);
      button.setAttribute('aria-label','Consultar '+codeLabel(row)+', puesto '+(i+1));
      button.onclick=()=>useSector(row.code);
      const small=document.createElement('small');small.textContent=row.code;
      first.append(position,button,small);
      const cell=tr.insertCell(),value=document.createElement('strong'),context=document.createElement('span');
      const [primary,detail]=rankingMetric(row,age);
      value.textContent=primary;context.textContent=detail;
      cell.append(value,context);
    }
    const toggle=$('campaign-list-toggle');
    const previewCount=3;
    function setExpanded(expanded) {
      toggle.setAttribute('aria-expanded',String(expanded));
      for(const tr of body.rows)tr.hidden=!expanded && tr.sectionRowIndex>=previewCount;
      toggle.textContent=expanded?'Mostrar los primeros '+previewCount:'Ver los '+rows.length+' sectores';
    }
    toggle.hidden=rows.length<=previewCount;
    setExpanded(!toggle.hidden && toggle.getAttribute('aria-expanded')==='true');
    toggle.onclick=()=>setExpanded(toggle.getAttribute('aria-expanded')!=='true');
  }

  function renderReferences(plan) {
    const {pairs,shortlist}=plan;
    $('campaign-references').hidden=!pairs.length;
    if(!pairs.length) return;
    const body=$('campaign-reference-rows');
    body.replaceChildren();
    let pilotTotal=0,referenceTotal=0;
    for(const {pilot,reference} of pairs) {
      const tr=body.insertRow();
      for(const row of [pilot,reference]) {
        const cell=tr.insertCell(),button=document.createElement('button');
        button.className='linkbutton';button.type='button';button.textContent=codeLabel(row);
        button.onclick=()=>useSector(row.code);
        const note=document.createElement('small');
        note.textContent=row.code+' · '+countLabel(row.residents,'residente','residentes');
        cell.append(button,note);
      }
      const delta=reference.residents-pilot.residents;
      tr.insertCell().textContent=(delta>0?'+':'')+number.format(delta);
      pilotTotal+=pilot.residents;
      referenceTotal+=reference.residents;
    }
    $('campaign-reference-summary').textContent='Sectores piloto con referencia: '+number.format(pairs.length)+' de '+number.format(shortlist.length)+'. En estos pares se censaron '+number.format(pilotTotal)+' residentes en el piloto y '+number.format(referenceTotal)+' en la referencia.';
  }

  function renderObserved(shortlist,matches) {
    const target=$('campaign-observed');
    $('campaign-all-origins').hidden=!matches;
    if(!matches) {
      target.textContent='Importa tus consultas para ver desde qué cantones preguntaron por una vivienda compatible con este proyecto.';
      return;
    }
    const ranked=Object.entries(matches).sort(([codeA,countA],[codeB,countB])=>countB-countA || codeA.localeCompare(codeB));
    if(!ranked.length) {
      target.textContent='Tu archivo no registra consultas compatibles con el sector, los dormitorios y el precio del proyecto en los últimos 90 días.';
      return;
    }
    const pilotCantons=new Set(shortlist.map(row=>row.code.slice(0,4)));
    const origins=ranked.slice(0,3).map(([code,count])=>(names.get(code)||code)+' ('+number.format(count)+')');
    const outside=ranked.filter(([code])=>!pilotCantons.has(code)).reduce((sum,[,count])=>sum+count,0);
    target.textContent='Principales cantones de origen en tu muestra de los últimos 90 días: '+origins.join(', ')+'. '+
      (outside?countLabel(outside,'consulta proviene','consultas provienen')+' de cantones distintos a los del piloto. ':'')+
      'Los conteos corresponden a cantones completos. Cada solicitud se cuenta una sola vez.';
  }

  function drawPlan(project,age,ageIndex,matches) {
    if(!project) return unavailable('Elige un proyecto o marca un punto en el mapa para comparar los sectores cercanos.');
    const radiusKm=Number(applied.radius);
    const scored=usesScore(applied.rank), income=applied.rank==='suitability'?null:appliedIncome;
    if (scored) {
      requestGrid();
      if (scoreScenario===null || gridError) return unavailable('No se pudo cargar la aptitud de los sectores. Reintenta la carga o elige el método de ingreso.');
      if (!scoreScenario || !grid) return unavailable('Cargando la malla de aptitud de los sectores…');
      if (!scoreScenario.valid) return unavailable(scoreScenario.message || 'Revisa los pesos de aptitud.');
    }
    if (usesIncome(applied.rank)) {
      if (!sectorIndex || !income) return unavailable('Faltan los tramos de ingreso de los hogares. Recarga la página para reintentar.');
      if (!households) return unavailable(householdError?'No se pudieron cargar los hogares de los sectores. Reintenta la carga.':'Cargando los hogares por sector…');
    }
    if (applied.rank==='cohort' && ageIndex===null) return unavailable('Elige un grupo de edad para ordenar los sectores.');
    const scenario=scored?scoreScenario:null;
    const plan=rankSectors(data.sectors,project,radiusKm,applied.rank,Number(applied.limit),ageIndex,households,income,{scenario,grid});
    if(!plan.rows.length) return unavailable('No hay sectores censados dentro de este radio. Amplía el radio o elige otro proyecto.');

    const {rows,shortlist,total,pilot,group,pilotGroup}=plan;
    if(!shortlist.length) {
      if (applied.rank==='suitability') return unavailable('Ningún sector del radio tiene cobertura de aptitud. Amplía el radio o elige otro proyecto.');
      if (applied.rank==='combined') return unavailable('Ningún sector del radio reúne una estimación de hogares en el tramo y un puntaje de aptitud. Ajusta el tramo o el radio.');
      return unavailable('Ningún sector de este radio tiene hogares estimados en el tramo. Ajusta el radio o el tramo de ingreso.');
    }
    const order=rankLabels[applied.rank];
    const paired=plan.pairs.length;
    $('campaign-result-title').textContent=countLabel(shortlist.length,'sector recomendado','sectores recomendados')+' para '+project.name;
    const criteria=['Hasta '+number.format(radiusKm)+' km'];
    if (scored) {
      const preset=$('campaign-suit-preset');
      criteria.push(preset.value==='custom'?$('campaign-weight-summary').textContent:preset.selectedOptions[0].textContent);
    } else if (!usesIncome(applied.rank)) criteria.push(order);
    if (usesIncome(applied.rank)) criteria.push(income.label+' al mes');
    $('campaign-summary').textContent=criteria.join(' · ')+'.';
    $('campaign-announcement').textContent=countLabel(shortlist.length,'sector seleccionado','sectores seleccionados')+' de '+number.format(rows.length)+'. '+countLabel(pilot,'residente en la selección','residentes en la selección')+'.';
    $('campaign-pilot-size').textContent=number.format(shortlist.length);
    $('campaign-area-size').textContent='de '+countLabel(rows.length,'sector en el radio','sectores en el radio');
    $('campaign-pilot-pop').textContent=number.format(pilot);
    $('campaign-pilot-coverage').textContent=percent.format(pilot/total)+' de la población del radio';
    $('campaign-area-pop').textContent=number.format(total);
    $('campaign-rest-pop').textContent=number.format(total-pilot)+' fuera de la selección';
    $('campaign-age-benchmark').hidden=!age;
    if(age) $('campaign-age-benchmark').textContent=age+' · '+number.format(pilotGroup)+' residentes en la selección ('+percent.format(pilotGroup/pilot)+') y '+number.format(group)+' en todo el radio ('+percent.format(group/total)+').';
    $('campaign-google-age').hidden=true;
    showIncome(shortlist,false,income);
    renderRows(shortlist,age);

    renderReferences(plan);
    $('campaign-measure').hidden=!paired;
    const test=$('campaign-test-area');
    test.textContent=paired?'Prueba el mismo anuncio y la misma oferta con presupuestos equivalentes en la zona piloto y en la de referencia. Revisa los pares sugeridos y verifica que ambas zonas de pauta estén disponibles y no se superpongan.':'La selección cubre todos los sectores disponibles. Amplía el radio o reduce la selección para obtener otra zona de comparación.';
    if(paired && paired<shortlist.length) test.textContent+=' Hay menos sectores de referencia que sectores piloto. Compara los pares disponibles o amplía el radio.';

    const hospital=hospitals?.length?nearestFacility(project.lat,project.lon,hospitals):null;
    $('campaign-hospital').hidden=!hospital;
    if(hospital) $('campaign-hospital').textContent='Un dato para el anuncio: '+hospital.item.name+' figura a '+km(hospital.km)+' en línea recta desde el proyecto. Verifica el trayecto antes de ofrecer tiempos de viaje.';
    renderObserved(shortlist,matches);
    updateGeographies(project,radiusKm,plan);
    exportPlan={project,radiusKm,order,age,plan,rows,hospital,matches,income,scenario};
  }

  function refresh() {
    if (provinceActive) return;
    const waitingAtStatus=document.activeElement===status;
    const {project:active,buildings,matches,sample,localities,selectionStarted}=state();
    const project=active ?? (selectionStarted?null:buildings[0]);
    if(optionsList!==buildings) {
      optionsList=buildings;
      building.replaceChildren(...buildings.map(b=>new Option(b.name+(b.reference?' · referencia':''),b.id)));
      const placeholder=new Option(buildings.length?'Elegir un proyecto':'Sin proyectos registrados','');
      placeholder.disabled=true;building.add(placeholder,0);
      building.disabled=!buildings.length;
    }
    building.value=project?.id??'';
    const single=applied.mode==='sector';
    const sectorPoint=single && byCode?.get(selectedCode);
    parishIncome.setPoint(single
      ? (sectorPoint ? {lat:sectorPoint[1],lon:sectorPoint[2],name:'Sector '+selectedCode} : null)
      : project, single);
    syncForm(project);
    // A cohort describes the consulted sector or a demographic comparison.
    const showAge=single || (!usesScore(applied.rank) && !usesIncome(applied.rank));
    const ageIndex=showAge && applied.age!=='all'?Number(applied.age):null;
    const key=[single,selectedCode,project,matches,sample,localities,applied.rank,applied.radius,applied.limit,applied.age,data,failed,hospitals,facilitiesReady,households,householdError,appliedIncome,grid,gridError,scoreScenario,plannerVisible,single || radius.validity.valid];
    if(lastView && key.every((v,i)=>v===lastView[i])) return;
    lastView=key;
    $('campaign-retry').hidden=!failed;
    if (!single && !radius.validity.valid) {
      unavailable('Ajusta el radio para ver los sectores.');
      return;
    }
    if (plannerVisible && appliedIncome && (single || applied.rank!=='suitability') && !householdError) loadHouseholds();
    if(!data) {
      unavailable(failed?'No se pudo cargar la base censal.':'Cargando los conteos de residentes…');
      if(plannerVisible && !loading && !failed) loadData();
      return;
    }
    status.textContent='';
    exportPlan=null;
    $('campaign-single').hidden=!single;
    $('campaign-list').hidden=single;
    const age=ageIndex===null?null:ageLabel(data.cohorts[ageIndex]);
    if(single) drawSingle(age,ageIndex);
    else drawPlan(project,age,ageIndex,project && (matchesForProject?matchesForProject(project):matches));
    $('campaign-results').hidden=!exportPlan;
    $('campaign-export').disabled=!exportPlan;
    if(exportPlan){
      const {project,radiusKm,order,plan,rows,scenario,income}=exportPlan;
      const shortlist=plan?.shortlist||rows;
      report.setPlan({
        title:order,project:project?{name:project.name,lat:project.lat,lon:project.lon,price:project.price}:null,
        radius:radiusKm,criteria:$('campaign-summary').textContent,
        metricLabel:order,scenario,rows:shortlist.map((row,i)=>({
          ...row,rank:i+1,locality:titleCase(locality(row).replace(/^Parroquia urbana /i,'')),
          metricText:plan?rankingMetric(row,age)[0]:null
        }))
      });
    }else report.setPlan(null);
    if (exportPlan && waitingAtStatus) focusResults();
  }
  codeInput.oninput=()=>{
    if (selectedCode && codeInput.value.trim()!==selectedCode) { selectedCode='';refresh(); }
  };
  building.onchange=()=>selectBuilding(building.value);
  radius.oninput=()=>{
    // Incomplete numeric edits clear the previous plan. A valid change commits on blur or Enter.
    if (!radius.validity.valid) refresh();
  };
  radius.onchange=()=>{applied.radius=radius.value;refresh();};
  $('campaign-find-sector').onclick=()=>{
    plannerVisible=true;
    applied.mode='sector';refresh();codeInput.focus();
  };
  objectives.onchange=limit.onchange=cohort.onchange=event=>{
    plannerVisible=true;
    if (!appliedIncome && usesIncome(rank.value)) {
      appliedIncome=standardBands[1] ?? null;
      updateBandSelect();
    }
    if (event.currentTarget===objectives && (usesScore(rank.value) || usesIncome(rank.value))) cohort.value='all';
    if (event.currentTarget===objectives && !['near','population','cohort'].includes(rank.value)) $('campaign-other-methods').open=false;
    applied={...applied,rank:rank.value,limit:limit.value,age:cohort.value};
    refresh();
  };
  incomeSelect.onchange=()=>{
    const selected=standardBands[Number(incomeSelect.value)];
    if (!selected) return;
    appliedIncome=selected;
    updateBandSelect();
    parishIncome.setBandDraft(incomeSelect.value);
    refresh();
  };
  $('campaign-score-retry').onclick=()=>{
    if (scoreScenario===null) {window.location.reload();return;}
    gridError=false;
    requestGrid();
    refresh();
  };
  function returnToPlan(event) {
    applied.mode='near';plannerVisible=true;refresh();
    if(event.currentTarget===$('campaign-back')) focusResults();
    else objectives.querySelector(':checked').focus();
  }
  $('campaign-back').onclick=$('campaign-exit-lookup').onclick=returnToPlan;
  form.onsubmit=submitSettings;
  viewResults.disabled=false;
  $('campaign-income-load-retry').onclick=loadHouseholds;
  $('campaign-pick').onclick=pickOnMap;
  $('campaign-preview').onclick=()=>{
    if(!adRadius.reportValidity()) return;
    const row=byCode?.get(selectedCode);
    if(row) previewRadius(row[0],row[1],row[2],adRadius.valueAsNumber);
  };
  $('campaign-retry').onclick=()=>{failed=false;lastView=null;refresh();};
  $('campaign-export').onclick=writeExport;
  $('campaign-all-origins').onclick=()=>showOrigins(exportPlan.project);
  if (!plannerVisible) {
    const observer=new IntersectionObserver(entries=>{
      if (!entries.some(entry=>entry.isIntersecting)) return;
      plannerVisible=true;observer.disconnect();refresh();
    },{rootMargin:'200px'});
    observer.observe(campaignSection);
  }
  function setScoreScenario(next,controls) {
    parishIncome.setScoreScenario(next,controls);
    if (JSON.stringify(next)===JSON.stringify(scoreScenario)) return;
    scoreScenario=next;
    provincePlanner.setScenario(next);
    if (provinceActive) showScoreSettings(true);
    else if (usesScore(applied.rank)) refresh();
  }
  if (location.hash===provinceHash) setProvinceScope(true);
  else refresh();
  return {
    refresh,useSector,setScoreScenario,
    compareParish(code){if(provinceActive)changeScope(false);parishIncome.compareParish(code);},
    showParishIncomeBand:parishIncome.showBand,
    useProject(){plannerVisible=true;applied.mode='near';if(provinceActive)changeScope(false);refresh();},
    setHospitals(items){facilitiesReady=true;hospitals=items;refresh();}
  };
}
