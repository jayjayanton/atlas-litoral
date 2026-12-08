import {rankProvinceSuitability, refineProvinceShortlist} from './province-shortlist.js';
import {createReportControls} from './campaign-report.js';
import {provinceCampaignCsv} from './province-campaign-output.js';
import {loadLocalGrid} from './subdivision-suitability.js';

const number = new Intl.NumberFormat('es-EC');
const points = new Intl.NumberFormat('es-EC', {maximumFractionDigits:2});
const money = new Intl.NumberFormat('es-EC', {style:'currency', currency:'USD', maximumFractionDigits:0});
const get = name => document.getElementById('province-campaign-'+name);

function textNode(tag, value, className) {
  const node=document.createElement(tag);
  node.textContent=value;
  if (className) node.className=className;
  return node;
}

function sectorRow(row, metric, finalRank) {
  const item=document.createElement('li');
  const isFinalList=!!metric;
  const rank=isFinalList ? row.audienceRank : row.suitabilityRank;
  item.dataset.code=row.code;
  item.dataset.rank=rank;
  item.dataset.suitabilityRank=row.suitabilityRank;
  item.classList.toggle('province-in-final',!!finalRank);
  const location=document.createElement('div');
  location.append(textNode('strong',row.locality),
    textNode('small','Zona '+row.code.slice(6,9)+' · Sector '+row.code.slice(9)));
  location.title='Sector INEC '+row.code;
  const metricCell=document.createElement('div');
  metricCell.className='province-sector-metric';
  if (isFinalList) {
    const estimate=row.audience<1?'Menos de 1 hogar':'≈ '+number.format(Math.round(row.audience))+' hogares';
    metricCell.append(textNode('strong',metric==='households'?estimate:number.format(row.audience)+' residentes'),
      textNode('small','Aptitud #'+row.suitabilityRank+' · '+points.format(row.score)+'/100'));
  } else {
    metricCell.append(textNode('strong',points.format(row.score)+' / 100','province-sector-score'));
    if (finalRank) metricCell.append(textNode('small','Finalista #'+finalRank));
  }
  item.append(textNode('span',rank,'province-rank'),location,metricCell);
  return item;
}

async function loadIncomeRanges() {
  const res=await fetch('./data/parish-income-ranges.json');
  if (!res.ok) throw new Error('Falta la distribución provincial de ingresos');
  return res.json();
}

// Share in-flight reads across changes of province, thresholds and map scope.
// A failed read can be retried without reloading the page.
function cachedRead(read) {
  let request;
  return () => request ??= read().catch(error=>{ request=undefined; throw error; });
}

export function initProvinceCampaign({loadResidents,loadHouseholds,localityFor,download,updateMap,reportAssets}) {
  const section=document.getElementById('province-campaign');
  const province=get('province'), refine=get('refine'), metric=get('metric');
  const threshold=get('threshold'), limit=get('count'), toggle=get('show-all');
  const results=get('results'), status=get('status'), incomeStatus=get('final-status');
  const topList=get('top-list'), finalList=get('final-list'), exportButton=get('export');
  const readSectors=cachedRead(()=>Promise.all([loadResidents(),loadLocalGrid()]));
  const readIncome=cachedRead(()=>Promise.all([loadHouseholds(),loadIncomeRanges()]));
  let active=false, scenario, revision=0, ranking, rankingKey, incomeInputs, exportPlan;
  const report=createReportControls(get('report'),reportAssets);

  function showTopRows() {
    const expanded=toggle.getAttribute('aria-expanded')==='true';
    for (const [i,item] of [...topList.children].entries()) item.hidden=!expanded && i>=3;
    toggle.hidden=topList.childElementCount<=3;
    toggle.textContent=expanded?'Mostrar los primeros 3':'Ver los '+topList.childElementCount+' por aptitud';
  }

  function displayTop(plan) {
    const finalRanks=new Map(plan.selected.map(row=>[row.code,row.audienceRank]));
    topList.replaceChildren(...plan.shortlist.map(row=>sectorRow(row,null,finalRanks.get(row.code))));
    showTopRows();
  }

  function publish(plan) {
    displayTop(plan);
    updateMap?.(plan);
    exportPlan=plan;
    exportButton.disabled=false;
    const finalists=new Set(plan.selected.map(row=>row.code));
    const audience=plan.metric==='households'?'Hogares con ingreso mensual desde '+money.format(plan.threshold):plan.metric==='residents'?'Total de residentes':null;
    report.setPlan({
      title:'Provincia completa · '+plan.provinceName,provinceName:plan.provinceName,provinceCode:plan.provinceCode,
      criteria:'Sin radio del proyecto. '+status.textContent+(audience?' '+audience+'. '+incomeStatus.textContent:''),
      scenario:plan.scenario,metricLabel:'Aptitud de servicios'+(audience?' y subselección por '+audience:''),
      finalCount:plan.selected.length,rows:plan.shortlist.map(row=>({...row,rank:row.suitabilityRank,final:finalists.has(row.code)}))
    });
  }

  function clearBase(message) {
    status.textContent=message;
    results.hidden=true;
    exportPlan=null;
    exportButton.disabled=true;
    report.setPlan(null);
    updateMap?.(null);
  }

  async function calculate() {
    const ticket=++revision;
    if (!active) return;
    const code=province.value, name=province.selectedOptions[0].textContent;
    get('retry').hidden=true;
    get('income-retry').hidden=true;
    if (!scenario?.valid) {
      clearBase(scenario===undefined?'Cargando los criterios de aptitud…':
        scenario?.message || 'No se pudieron cargar los criterios de aptitud. Recarga la página para reintentar.');
      return;
    }
    const key=JSON.stringify([code,scenario]);
    if (key!==rankingKey) {
      clearBase('Comparando la aptitud de los sectores de '+name+'…');
      try {
        const [data,grid]=await readSectors();
        if (ticket!==revision) return;
        const matched=rankProvinceSuitability(data.sectors ?? data,code,scenario,grid);
        const shortlist=matched.shortlist.map(row=>({...row,locality:localityFor(row) || 'Sector INEC '+row.code}));
        ranking={...matched,shortlist};
        rankingKey=key;
      } catch {
        if (ticket!==revision) return;
        clearBase('No se pudieron cargar los sectores o su malla de aptitud.');
        get('retry').hidden=false;
        return;
      }
    }
    const {shortlist,totalSectors,scoredSectors,cutoffTies}=ranking;
    if (!shortlist.length) {
      clearBase('No hay sectores con un puntaje disponible en '+name+' para estos criterios.');
      return;
    }
    get('top-heading').textContent='Los '+shortlist.length+' sectores con mayor aptitud en '+name;
    status.textContent=number.format(scoredSectors)+' de '+number.format(totalSectors)+' sectores con puntaje.'+
      (cutoffTies ? ' Sectores adicionales con el mismo puntaje que el último elegido: '+number.format(cutoffTies)+'. Se priorizó el código INEC menor.' : '');
    results.hidden=false;
    const basePlan={provinceCode:code,provinceName:name,scenario,shortlist,selected:[],metric:null,threshold:null,limit:null};
    get('refine-settings').hidden=!refine.checked;
    const byIncome=metric.value==='households';
    get('threshold-field').hidden=get('income-help').hidden=!byIncome;
    threshold.disabled=!refine.checked || !byIncome;
    const invalid=refine.checked && byIncome && !threshold.validity.valid;
    threshold.setAttribute('aria-invalid',String(invalid));
    finalList.replaceChildren();
    if (!refine.checked) {
      publish(basePlan);
      return;
    }
    exportPlan=null;
    exportButton.disabled=true;
    report.setPlan(null);
    if (invalid) {
      displayTop(basePlan);
      updateMap?.(basePlan);
      incomeStatus.textContent='Ingresa un mínimo de 0 a 100.000 USD en pasos de 100.';
      return;
    }
    let households, distribution;
    if (byIncome && !incomeInputs) {
      displayTop(basePlan);
      updateMap?.(basePlan);
      incomeStatus.textContent='Calculando los hogares en los sectores preseleccionados…';
      try {
        incomeInputs=await readIncome();
        if (ticket!==revision) return;
      } catch {
        if (ticket!==revision) return;
        incomeStatus.textContent='No se pudieron cargar las estimaciones de hogares. La lista de aptitud sigue disponible.';
        get('income-retry').hidden=false;
        return;
      }
    }
    if (byIncome) [households,distribution]=incomeInputs;
    const count=Number(limit.value), floor=byIncome?threshold.valueAsNumber:null;
    const {rows,selected}=refineProvinceShortlist(shortlist,{metric:metric.value,limit:count,threshold:floor,households,distribution});
    const definition=byIncome?'hogares con ingreso mensual desde '+money.format(floor):'residentes del Censo 2022';
    incomeStatus.textContent=selected.length
      ? 'Elegidos '+selected.length+' de los '+shortlist.length+' sectores por número de '+definition+'.'
      : 'Ninguno de los '+shortlist.length+' sectores tiene un conteo positivo disponible para '+definition+'.';
    if (selected.length>0 && selected.length<count)
      incomeStatus.textContent+=' La cantidad restante carece de un conteo positivo disponible.';
    finalList.replaceChildren(...selected.map(row=>sectorRow(row,metric.value,row.audienceRank)));
    publish({...basePlan,metric:metric.value,limit:count,threshold:floor,shortlist:rows,selected});
  }

  province.onchange=refine.onchange=metric.onchange=limit.onchange=calculate;
  threshold.oninput=calculate;
  get('retry').onclick=get('income-retry').onclick=calculate;
  toggle.onclick=()=>{
    toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
    showTopRows();
  };
  exportButton.onclick=()=>{
    if (exportPlan) download('atlas_litoral_sectores_provinciales.csv',provinceCampaignCsv(exportPlan));
  };
  return {
    setActive(on) {
      if (active===on) return;
      active=on;
      section.hidden=!on;
      if (on) calculate();
      else { revision++; exportPlan=null; exportButton.disabled=true; report.setPlan(null); updateMap?.(null); }
    },
    setScenario(next) {
      if (JSON.stringify(next)===JSON.stringify(scenario)) return;
      scenario=next;
      if (active) calculate();
    }
  };
}
