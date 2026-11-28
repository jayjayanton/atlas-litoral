import {mortgageQuote,educationBudget,suggestedIncomeFloor,biessReference,shortestAffordableMortgage,compareMortgageTerms} from './mortgage-scenario.js';
import {nearbyBudgetSchools,schoolCatalog} from './school-targeting.js';

const $=id=>document.getElementById(id);
const money=new Intl.NumberFormat('es-EC',{style:'currency',currency:'USD',maximumFractionDigits:0});
const integer=new Intl.NumberFormat('es-EC');
const show=n=>money.format(n);
const amount=(id,otherwise=null)=>$(id).value===''?otherwise:$(id).valueAsNumber;
const urlParams=new URL(location.href);
const linked=urlParams.hash==='#ingresos-parroquiales' && urlParams.searchParams.has('comparar');
function fromLink(key,element,valid) {
  const raw=linked?urlParams.searchParams.get(key):null;
  if(raw!==null && valid(raw))element.value=raw;
}
export function initBuyerSchoolControls({onChange,onUseIncome}) {
  const ids=['buyer-price','buyer-appraisal','buyer-down','buyer-years','buyer-share','buyer-provider',
    'buyer-bank-rate','buyer-household-income','buyer-debts','buyer-children','buyer-school-percent',
    'buyer-manual-tuition','buyer-school-min','buyer-school-type','buyer-school-period',
    'buyer-school-grade','buyer-enable-schools'];
  const controls=ids.map($);
  let priceEdited=false,point=null;
  const {searchParams}=urlParams;
  const num=(name,id,min,max)=>fromLink(name,$(id),v=>Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max);
  num('precio','buyer-price',1000,10000000);
  num('avaluo','buyer-appraisal',1000,10000000);
  num('entrada','buyer-down',0,99);
  num('plazo','buyer-years',1,25);
  num('cuota','buyer-share',1,40);
  num('tasa','buyer-bank-rate',0,40);
  num('ingresoNeto','buyer-household-income',1,1000000);
  num('deudas','buyer-debts',0,1000000);
  num('hijos','buyer-children',1,10);
  num('educacion','buyer-school-percent',0,100);
  num('presupuestoColegio','buyer-manual-tuition',0,100000);
  num('minColegio','buyer-school-min',0,100000);
  for(const [name,id,valid] of [
    ['financiamiento','buyer-provider',v=>['biess','bank'].includes(v)],
    ['tipoColegio','buyer-school-type',v=>['all','public','private'].includes(v)],
    ['periodoColegio','buyer-school-period',v=>['may2026','coast2627'].includes(v)],
    ['gradoColegio','buyer-school-grade',v=>['4egb','7egb','10egb','1bgu'].includes(v)]
  ])fromLink(name,$(id),valid);
  if(linked&&searchParams.has('escuelasTarifa'))$('buyer-enable-schools').checked=searchParams.get('escuelasTarifa')==='1';
  if(linked&&searchParams.has('precio'))priceEdited=true;

  function readDraft() {
    const provider=$('buyer-provider').value,price=amount('buyer-price'),appraisal=amount('buyer-appraisal');
    const quote=mortgageQuote({price,appraisal:appraisal??price,down:amount('buyer-down'),
      years:amount('buyer-years'),share:amount('buyer-share'),provider,
      bankRate:amount('buyer-bank-rate'),existingDebts:amount('buyer-debts',0)});
    const budget=educationBudget(quote,{income:amount('buyer-household-income'),children:amount('buyer-children'),
      residualShare:amount('buyer-school-percent'),manualBudget:amount('buyer-manual-tuition')});
    const minFee=amount('buyer-school-min',0);
    const message=!quote?'Revisa precio, avalúo, entrada, plazo, cuota y tasa del crédito. El máximo de los productos simulados es de 25 años.':
      !quote.allowed?'No permitido: entrada insuficiente. El producto permite como máximo '+show(quote.cap)+
        ' de préstamo con este avalúo. Entrada mínima '+show(quote.requiredDown)+' ('+quote.requiredDownPct.toFixed(1)+
        ' %); faltan '+show(quote.deficit)+' de capital propio.':
      !budget?'Revisa el ingreso del hogar, número de estudiantes y presupuesto escolar.':
      !Number.isFinite(minFee)||minFee<0||minFee>budget.perChild?
        'La pensión mínima no puede superar el presupuesto mensual por estudiante.':'';
    return {quote,budget,valid:!message,financingValid:!!quote?.allowed,message,
      enabled:$('buyer-enable-schools').checked,
      minFee, maxFee:budget?.perChild??0,scope:$('buyer-school-type').value,
      period:$('buyer-school-period').value,grade:$('buyer-school-grade').value};
  }
  function preview() {
    const state=readDraft(),{quote,budget,message,enabled}=state;
    const income=amount('buyer-household-income');
    $('buyer-bank-rate-field').hidden=$('buyer-provider').value!=='bank';
    $('buyer-finance-status').textContent=message;
    $('buyer-income-use').disabled=!state.financingValid||!!message||quote.incomeRequired>=100000;
    $('buyer-min-down-use').hidden=!(quote&&!quote.allowed);
    $('buyer-shortest-use').disabled=!state.financingValid||!Number.isFinite(income);
    $('buyer-term-details').hidden=!state.financingValid;
    $('buyer-term-rows').replaceChildren();
    $('buyer-credit-result').hidden=!quote;
    $('buyer-credit-result').replaceChildren();
    $('buyer-credit-hint').textContent='';
    $('buyer-shortest-note').textContent='';
    if(!quote)return;
    const rows=quote.allowed?[
      ['Préstamo máximo permitido por producto',show(quote.cap)],
      ['Préstamo solicitado con la entrada indicada',show(quote.principal)],
      ['Entrada elegida',show(quote.cashRequired)+' ('+quote.down+' %)'],
      ['Entrada mínima por producto',show(quote.requiredDown)+' ('+quote.requiredDownPct.toFixed(1)+' %)'],
      ['Tasa nominal anual según monto y plazo',quote.annualRate.toFixed(2)+' %'],
      ['Cuota mensual de capital e interés',show(quote.payment)],
      ['Ingreso neto mensual mínimo (cuota '+quote.share+' %)',show(quote.incomeRequired)],
      ['Interés total a lo largo del plazo',show(quote.totalInterest)],
      ['Presupuesto escolar mensual por estudiante',show(budget?.perChild)]
    ]:[
      ['Tope de préstamo para este producto',show(quote.cap)],
      ['Préstamo solicitado',show(quote.principal)],
      ['Entrada mínima necesaria',show(quote.requiredDown)+' ('+quote.requiredDownPct.toFixed(1)+' %)'],
      ['Entrada disponible',show(quote.cashAvailable)],
      ['Capital adicional faltante',show(quote.deficit)]
    ];
    const dl=document.createElement('dl');dl.className='buyer-results';
    for(const [name,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=name;dd.textContent=value;dl.append(dt,dd);}
    $('buyer-credit-result').append(dl);
    if(!quote.allowed){
      $('buyer-credit-hint').textContent='No permitido con la entrada indicada en este producto. No se calcula un ingreso financiable sobre un préstamo rechazado por monto.';
      return;
    }
    const options={price:quote.price,appraisal:quote.appraisal,down:quote.down,share:quote.share,
      provider:quote.provider,bankRate:amount('buyer-bank-rate'),existingDebts:quote.existingDebts};
    for(const term of compareMortgageTerms(options)){
      const tr=document.createElement('tr');
      if(term.years===quote.years)tr.className='buyer-active-term';
      for(const value of [term.years+' años',term.annualRate.toFixed(2)+' %',show(term.payment),
        show(term.incomeRequired),show(term.totalInterest)]){
        const td=document.createElement('td');td.textContent=value;tr.append(td);
      }
      $('buyer-term-rows').append(tr);
    }
    $('buyer-credit-hint').textContent=(quote.provider==='biess'?
      'BIESS · tarifario noviembre 2026, tramos por monto aprobado y avalúo comercial. ':
      'Banco Guayaquil Casafácil · financiación máxima 80 %; tasa manual, no es una oferta. ')+
      'Una entrada mayor NO acorta automáticamente el plazo. Debes elegir un plazo más corto o una cuota mayor. '+
      'No se incluyen seguros, impuestos, gastos legales ni reajustes futuros de tasa. '+
      (budget?.manual?'El presupuesto escolar es manual.':'El presupuesto escolar corresponde al porcentaje elegido del saldo después de deudas y cuota. ')+
      (enabled?'El puntaje escolar utiliza ese presupuesto si el criterio escuelas está activo.':'No se restringen escuelas por tarifa.');
    if(Number.isFinite(income)){
      const shortest=shortestAffordableMortgage(options,income);
      $('buyer-shortest-note').textContent=shortest?
        'Con ingreso '+show(income)+' el plazo entero más corto al '+quote.share+' % sería '+shortest.years+
          ' años: cuota '+show(shortest.payment)+', interés total '+show(shortest.totalInterest)+'.':
        'Con ese ingreso no hay un plazo viable de hasta 25 años bajo el límite de cuota.';
      $('buyer-shortest-use').disabled=!shortest;
    }else $('buyer-shortest-note').textContent='Ingresa un ingreso neto mensual para calcular el plazo más corto; no se supone automáticamente.';
    $('buyer-income-use').textContent=quote.incomeRequired>=100000?
      'Ingreso requerido fuera del rango estadístico disponible':
      'Usar ingreso de referencia desde '+show(suggestedIncomeFloor(quote))+' mensuales';
  }
  function setProject(next) {
    point=next;
    if(!priceEdited&&Number.isFinite(next?.price)&&next.price>0) {
      $('buyer-price').value=String(next.price);
    }
    preview();
  }
  function renderSchools(schools,fees,options,pointOverride=null) {
    const element=$('buyer-school-nearby'),summary=$('buyer-school-nearby-heading');
    element.replaceChildren();
    if(!options?.valid){summary.textContent='Completa primero la simulación financiera.';return;}
    const pointToUse=pointOverride??point;
    if(!pointToUse){summary.textContent='Selecciona un proyecto o punto para consultar planteles cercanos.';return;}
    const sites=schoolCatalog(schools,fees,options);
    const radius=options.radius||5;
    const matched=nearbyBudgetSchools(pointToUse,sites,{radius,minFee:options.minFee,
      maxFee:options.maxFee,scope:options.scope});
    const approved=matched.filter(s=>s.eligible);
    const unknown=matched.filter(s=>!s.publicSchool&&!s.feeCost?.complete);
    summary.textContent=approved.length+' planteles con presupuesto compatible dentro de '+radius+
      ' km · '+unknown.length+' particulares/fiscomisionales sin pensión y matrícula comparables. '+
      'La compatibilidad usa el costo anual dividido entre 12 meses; si la fuente no indica número de cuotas, presupone 12.';
    const formatSchool=site=> {
      const li=document.createElement('li');
      const label=document.createElement('strong');label.textContent=site.name;
      const sub=document.createElement('small');
      const fee=site.publicSchool?'Fiscal/municipal · sin pensión particular':
        (site.feeCost?.complete?site.feeType+' · pensión '+show(site.fee.monthly)+
          ' · matrícula '+show(site.fee.enrollment)+' · equivalente '+show(site.feeCost.monthlyEquivalent)+'/mes':
          'Sin pensión y matrícula comparables');
      sub.textContent=site.sector+' · '+fee+' · '+new Intl.NumberFormat('es-EC',{maximumFractionDigits:1}).format(site.km)+' km en línea recta';
      li.append(label,sub);
      const source=fees?.sources?.[site.fee?.source];
      if(source?.url?.startsWith('https://')){
        const link=document.createElement('a');link.href=source.url;link.target='_blank';
        link.rel='noopener noreferrer';link.textContent='Fuente de tarifa escolar';li.append(link);
      }
      return li;
    };
    // Show eligible named schools and a few unpriced alternatives separately.
    element.append(...approved.slice(0,8).map(formatSchool));
    if(!approved.length){
      const li=document.createElement('li');li.textContent='No hay planteles con tarifa verificable en este presupuesto y radio.';element.append(li);
    }
  }
  for(const item of controls) {
    item.addEventListener('input',()=>{if(item.id==='buyer-price')priceEdited=true;preview();onChange?.();});
    item.addEventListener('change',()=>{preview();onChange?.();});
  }
  $('buyer-min-down-use').onclick=()=> {
    const quote=readDraft().quote;
    if(!quote||quote.allowed)return;
    $('buyer-down').value=String(Math.ceil(quote.requiredDownPct*10-1e-9)/10);
    preview();onChange?.();
  };
  $('buyer-shortest-use').onclick=()=> {
    const quote=readDraft().quote,income=amount('buyer-household-income');
    if(!quote?.allowed||!Number.isFinite(income))return;
    const shortest=shortestAffordableMortgage({price:quote.price,appraisal:quote.appraisal,
      down:quote.down,share:quote.share,provider:quote.provider,bankRate:amount('buyer-bank-rate'),
      existingDebts:quote.existingDebts},income);
    if(!shortest)return;
    $('buyer-years').value=String(shortest.years);preview();onChange?.();
  };
  $('buyer-income-use').onclick=()=> {
    const {quote,valid}=readDraft();
    if(quote?.allowed && valid && quote.incomeRequired<100000)onUseIncome?.(suggestedIncomeFloor(quote));
  };
  preview();
  return {readDraft,preview,setProject,renderSchools,reference:biessReference};
}
