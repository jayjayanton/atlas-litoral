import {mortgageQuote,educationBudget,suggestedIncomeFloor,biessReference} from './mortgage-scenario.js';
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
    'buyer-bank-rate','buyer-household-income','buyer-children','buyer-school-percent',
    'buyer-manual-tuition','buyer-school-min','buyer-school-type','buyer-school-period',
    'buyer-school-grade','buyer-enable-schools'];
  const controls=ids.map($);
  let priceEdited=false,point=null;
  const {searchParams}=urlParams;
  const num=(name,id,min,max)=>fromLink(name,$(id),v=>Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max);
  num('precio','buyer-price',1000,10000000);
  num('avaluo','buyer-appraisal',1000,10000000);
  num('entrada','buyer-down',0,99);
  num('plazo','buyer-years',1,30);
  num('cuota','buyer-share',1,40);
  num('tasa','buyer-bank-rate',0,40);
  num('ingresoNeto','buyer-household-income',1,1000000);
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
      bankRate:amount('buyer-bank-rate')});
    const budget=educationBudget(quote,{income:amount('buyer-household-income'),children:amount('buyer-children'),
      residualShare:amount('buyer-school-percent'),manualBudget:amount('buyer-manual-tuition')});
    const minFee=amount('buyer-school-min',0);
    const message=!quote?'Revisa precio, avalúo, entrada, plazo, cuota y tasa del crédito. BIESS permite hasta 25 años en vivienda terminada.':
      !budget?'Revisa el ingreso del hogar, número de estudiantes y presupuesto escolar.':
      !Number.isFinite(minFee)||minFee<0||minFee>budget.perChild?
        'La pensión mínima no puede superar el presupuesto mensual por estudiante.':'';
    return {quote,budget,valid:!message,message,
      enabled:$('buyer-enable-schools').checked,
      minFee, maxFee:budget?.perChild??0,scope:$('buyer-school-type').value,
      period:$('buyer-school-period').value,grade:$('buyer-school-grade').value};
  }
  function preview() {
    const {quote,budget,message,enabled}=readDraft();
    $('buyer-bank-rate-field').hidden=$('buyer-provider').value!=='bank';
    $('buyer-finance-status').textContent=message;
    $('buyer-income-use').disabled=!!message || (quote?.incomeRequired>=100000);
    $('buyer-credit-result').hidden=!!message;
    if(message)return;
    $('buyer-credit-result').replaceChildren();
    const rows=[
      ['Préstamo máximo referencial del escenario',show(quote.cap)],
      ['Préstamo simulado con la entrada elegida',show(quote.principal)],
      ['Entrada mínima efectiva de este escenario',show(quote.cashRequired)],
      ['Tasa nominal referencial',quote.annualRate.toFixed(2).replace('.',',')+' %'],
      ['Cuota mensual de capital e interés',show(quote.payment)],
      ['Ingreso neto mensual requerido al '+quote.share+' %',show(quote.incomeRequired)],
      ['Presupuesto escolar mensual por estudiante',show(budget.perChild)]
    ];
    const dl=document.createElement('dl');dl.className='buyer-results';
    for(const [name,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=name;dd.textContent=value;dl.append(dt,dd);}
    $('buyer-credit-result').append(dl);
    $('buyer-credit-hint').textContent=(quote.provider==='biess'?
      'BIESS noviembre 2026 · 25 años máx. · máximo hipotecario y tasa según monto aprobado y avalúo estimado. '+
        (quote.premierNotApplicable?'Credicasa 2,99 % no aplica a este precio. ':'')+
        (quote.maxByProvider?'El tope BIESS requiere una entrada mayor que la seleccionada. ':''):
      'Banco privado: tasa configurable, no es una oferta de una institución. ')+
      'La simulación no incluye seguros, impuestos, costos de escritura ni otras deudas. '+
      'El presupuesto escolar usa '+(budget.manual?'el importe mensual indicado':'el '+amount('buyer-school-percent')+
       ' % del dinero restante después de pagar la hipoteca')+'. '+
      (enabled?'Al calcular se filtra el componente escolar si tiene un peso mayor a cero.':'El puntaje de escuelas mantiene su cobertura original.');
    $('buyer-income-use').textContent=quote.incomeRequired>=100000?
      'El ingreso necesario supera el rango disponible de $100.000':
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
  $('buyer-income-use').onclick=()=> {
    const {quote,valid}=readDraft();
    if(valid && quote.incomeRequired<100000)onUseIncome?.(suggestedIncomeFloor(quote));
  };
  preview();
  return {readDraft,preview,setProject,renderSchools,reference:biessReference};
}
