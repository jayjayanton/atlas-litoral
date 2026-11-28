import {buyerProfile,compareSchoolBudgets} from './buyer-school-model.js';

const $=id=>document.getElementById(id);
const usd=new Intl.NumberFormat('es-EC',{style:'currency',currency:'USD',maximumFractionDigits:0});
const usd2=new Intl.NumberFormat('es-EC',{style:'currency',currency:'USD',maximumFractionDigits:2});
const integer=new Intl.NumberFormat('es-EC');
const km=new Intl.NumberFormat('es-EC',{maximumFractionDigits:1});
const price=n=>Number.isFinite(n)?usd.format(n):'—';
const numeric=id=>$(id).valueAsNumber;

function addSchoolItem(item,feeData) {
  const li=document.createElement('li'),strong=document.createElement('strong');
  strong.textContent=item.name;
  const description=document.createElement('span');
  const parts=[item.sector,km.format(item.km)+' km en línea recta'];
  if(item.row)parts.push('Pensión '+usd2.format(item.row.monthly),
    'Matrícula '+usd2.format(item.row.enrollment),
    '≈ '+usd2.format(item.cost.monthlyEquivalent)+'/mes al distribuir el costo anual');
  else parts.push('Oferta fiscal; no se aplica una pensión particular.');
  description.textContent=parts.join(' · ');
  li.append(strong,description);
  if(item.row){
    const source=feeData.sources[item.row.source];
    if(source?.url?.startsWith('https://')){
      const a=document.createElement('a');
      a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';
      a.textContent=item.row.basis==='maximum'?'Fuente del máximo autorizado':'Fuente del tarifario';
      li.append(a);
    }
    if(item.cost.assumedMonths){
      const note=document.createElement('small');
      note.textContent='Estimación conservadora: 12 pensiones y una matrícula anual (cuotas no documentadas).';
      li.append(note);
    }
  }
  return li;
}

export function initBuyerSchool({getPoint,onUseIncome}) {
  const section=$('buyer-school-panel');
  if(!section)return {refreshPoint(){}};
  const inputs=Array.from(section.querySelectorAll('input,select'));
  const financialIds=['buyer-price','buyer-down','buyer-rate','buyer-years','buyer-payment-share','buyer-education-share','buyer-children'];
  let schools=null,fees=null,loading=null;
  let lastPointKey='';
  function profile(){
    const args=Object.fromEntries(financialIds.map(id=>[id,numeric(id)]));
    return buyerProfile({price:args['buyer-price'],down:args['buyer-down'],rate:args['buyer-rate'],
      years:args['buyer-years'],paymentShare:args['buyer-payment-share'],
      educationShare:args['buyer-education-share'],children:args['buyer-children']});
  }
  function showMatches(p){
    const point=getPoint();
    const output=$('buyer-school-results'),list=$('buyer-school-list');
    list.replaceChildren();
    if(!schools||!fees){
      output.hidden=true;
      $('buyer-school-status').textContent=loading?'Consultando sedes y tarifas documentadas…':'Abre este panel para consultar colegios y tarifas disponibles.';
      return;
    }
    if(!point || !Number.isFinite(point.lat)||!Number.isFinite(point.lon)){
      output.hidden=true;$('buyer-school-status').textContent='Selecciona un proyecto o marca un punto para comparar colegios cercanos.';return;
    }
    const minimum=numeric('buyer-school-min');
    if(!Number.isFinite(minimum)||minimum<0||minimum>p.tuitionBudgetPerChild){
      output.hidden=true;
      $('buyer-school-status').textContent='La tarifa mínima debe ser mayor o igual a cero y no superar el presupuesto escolar por hijo.';
      return;
    }
    const budget=compareSchoolBudgets({schools,fees,point,period:$('buyer-fee-period').value,
      grade:$('buyer-school-grade').value,radiusKm:numeric('buyer-school-radius'),
      minPerChild:minimum,maxPerChild:p.tuitionBudgetPerChild,kind:$('buyer-school-kind').value});
    const choices=[...budget.affordable,...budget.fiscal].sort((a,b)=>a.km-b.km||a.name.localeCompare(b.name,'es'));
    $('buyer-school-status').textContent=point.name+' · '+integer.format(budget.nearby)+
      ' planteles del tipo elegido dentro del radio: '+integer.format(budget.fiscal.length)+' fiscales, '+
      integer.format(budget.affordable.length)+' particulares/fiscomisionales con tarifa compatible, '+
      integer.format(budget.tooExpensive)+' por encima del presupuesto, '+integer.format(budget.belowRange)+
      ' por debajo de la tarifa mínima y '+integer.format(budget.unpriced)+
      ' sin tarifa comparable. No se excluyen por falta de información de precio.';
    const periodLabel=$('buyer-fee-period').selectedOptions[0]?.textContent;
    $('buyer-school-prices-note').textContent='Se muestran hasta 10 planteles por cercanía, con tarifa para el grado seleccionado. '+
      periodLabel+'. Los máximos autorizados no son pagos efectivamente cobrados; la disponibilidad de cupos, admisión, transporte y otros gastos no se verifican.';
    list.replaceChildren(...choices.slice(0,10).map(c=>addSchoolItem(c,fees)));
    if(!choices.length)list.replaceChildren(Object.assign(document.createElement('li'),{textContent:'Ningún plantel cumple con los filtros documentados para este radio. Puedes ampliarlo o cambiar el nivel.'}));
    output.hidden=false;
  }
  function refresh(){
    const p=profile(),status=$('buyer-finance-error');
    status.textContent=p?'':'Revisa el precio, los porcentajes, la tasa, el plazo y el número de hijos.';
    $('buyer-use-income').disabled=!p||p.incomeFloor>=100000;
    for(const [id,value] of Object.entries({
      'buyer-down-payment':p?.downPayment,'buyer-monthly-payment':p?.mortgagePayment,
      'buyer-income-required':p?.householdIncome,'buyer-income-remaining':p?.remainingIncome,
      'buyer-school-budget':p?.tuitionBudgetPerChild
    }))$(id).textContent=price(value);
    $('buyer-income-floor').textContent=p?'Buscar desde '+price(p.incomeFloor)+'/mes (redondeo a tramos de $100).':'';
    if(!p){$('buyer-school-results').hidden=true;$('buyer-school-status').textContent='';return;}
    showMatches(p);
  }
  async function ensureData(){
    if(schools&&fees)return refresh();
    if(loading)return loading;
    const load=async file=>{
      const res=await fetch('./data/infra/'+file);
      if(!res.ok)throw new Error('No disponible: '+file);
      return res.json();
    };
    loading=Promise.all([load('schools.json'),load('school-fees.json')]).then(([s,f])=>{
      schools=s;fees=f;
    }).catch(()=>{
      $('buyer-school-status').textContent='No fue posible cargar el inventario escolar. Reabre el panel para reintentar.';
    }).finally(()=>{loading=null;refresh();});
    return loading;
  }
  section.addEventListener('toggle',()=>{if(section.open)ensureData();});
  for(const control of inputs)control.addEventListener('input',refresh);
  $('buyer-use-project').onclick=()=>{
    const point=getPoint();
    if(Number.isFinite(point?.price)&&point.price>0){$('buyer-price').value=point.price;refresh();}
  };
  $('buyer-use-income').onclick=()=>{
    const p=profile();
    if(!p||p.incomeFloor>=100000)return;
    onUseIncome(p.incomeFloor);
  };
  function refreshPoint(){
    const point=getPoint(),key=[point?.name,point?.lat,point?.lon,point?.price].join('|');
    if(key===lastPointKey)return;
    lastPointKey=key;
    const button=$('buyer-use-project');
    button.hidden=!(Number.isFinite(point?.price)&&point.price>0);
    if(!button.hidden)button.textContent='Usar precio del proyecto ('+price(point.price)+')';
    if(section.open)refresh();
  }
  refreshPoint();refresh();
  return {refreshPoint};
}
