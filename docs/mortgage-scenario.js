// Published lending constraints, modelled as preliminary eligibility checks.
// BIESS: November 2026 tariff, 2026 Ecuador SBU of USD 482.
// Banco Guayaquil Casafácil: up to 80% of home value, up to 25 years.
// No estimate is a pre-approval, and fees, insurance, taxes, floating-rate
// adjustments, income verification, age and IESS contribution rules remain outside this model.
export const biessReference = {
  month:'2026-11', sbu:482,
  terms:'https://www.biess.fin.ec/hipotecarios/vivienda-terminada',
  caps:'https://www.biess.fin.ec/sala-de-prensa/noticias/noticia/archive/noticias/2026/01/15/gobierno-de-daniel-noboa-fortalece-el-acceso-a-vivienda--biess-incrementa-los-montos-de-prestamos-hipotecarios-para-2026',
  rates:'https://www.biess.fin.ec/files/ley-transaparencia/tarifario/2026/tarifario/TARIFARIO_noviembre-2026-VF.pdf',
  bankReference:'https://www.bancoguayaquil.com/ayuda/articulos/hasta-que-monto-y-plazo-puedo-solicitar-un-credito-casafacil',
  netIncomeShareLimit:40,
  premierMaxProperty:71504.70, premierMaxLoan:65000
};
export const biessTiers = [
  {max:195.65*482,ltv:.95,rates:[6.80,6.94,6.99]},
  {max:282.60*482,ltv:.90,rates:[6.99,7.99,8.74]},
  {max:434.78*482,ltv:.85,rates:[7.99,8.45,8.74]},
  {max:1022*482,ltv:.80,rates:[8.19,8.65,8.74]}
];
const finite = n => Number.isFinite(n);
export function monthlyMortgage(principal, annualNominalPct, years) {
  if(!finite(principal)||principal<0||!finite(annualNominalPct)||annualNominalPct<0||
    !finite(years)||years<=0)return null;
  if(principal===0)return 0;
  const n=years*12,r=annualNominalPct/1200;
  return r===0?principal/n:principal*r/(-Math.expm1(-n*Math.log1p(r)));
}
export function biessMaxPrincipal(appraisedValue) {
  if(!finite(appraisedValue)||appraisedValue<=0)return null;
  // A candidate can fall in a LOWER amount tier if its requested financing
  // is small enough. The tier is determined by the requested CREDIT AMOUNT.
  return Math.max(...biessTiers.map(t=>Math.min(t.max,appraisedValue*t.ltv)));
}
export function biessNominalRate(principal,years) {
  if(!finite(principal)||principal<0||!finite(years)||years<1||years>25)return null;
  const tier=biessTiers.find(t=>principal<=t.max+1e-7);
  return tier?.rates[years<=10?0:years<=15?1:2]??null;
}
export function maximumPrincipal({price,appraisal=price,provider='biess'}) {
  if(!finite(price)||price<=0||!finite(appraisal)||appraisal<=0)return null;
  if(provider==='biess')return biessMaxPrincipal(appraisal);
  if(provider==='bank')return .8*Math.min(price,appraisal); // Casafácil, not a national standard.
  return null;
}
export function minimumDownPayment({price,appraisal=price,provider='biess'}) {
  const cap=maximumPrincipal({price,appraisal,provider});
  if(cap===null)return null;
  const financed=Math.min(price,cap),minimumCash=Math.max(0,price-financed);
  return {cap,minimumCash,minimumPct:100*minimumCash/price,
    financePct:100*financed/price};
}
// A user-selected down payment is CASH THE BUYER HAS, not a lender's "maximum
// loan request". If the requested loan exceeds the product maximum, show an
// INVALID scenario and the minimum required down payment. Never silently reduce
// the loan principal and pretend it used the selected down payment.
export function mortgageQuote({price,appraisal=price,down=20,years=25,share=30,
                               provider='biess',bankRate=8,existingDebts=0}) {
  if(![price,appraisal,down,years,share,existingDebts].every(finite)||
    price<=0||appraisal<=0||down<0||down>=100||years<1||years>25||
    share<=0||share>40||existingDebts<0||existingDebts>1e7||
    !['biess','bank'].includes(provider)||
    (provider==='bank'&&(!finite(bankRate)||bankRate<0||bankRate>40)))return null;
  const limits=minimumDownPayment({price,appraisal,provider});
  if(!limits)return null;
  const requested=price*(1-down/100),cap=limits.cap;
  const cashAvailable=price-requested;
  const allowed=requested<=cap+1e-7;
  const deficit=Math.max(0,requested-cap);
  const principal=requested; // preserve the actual user-selected scenario, even if blocked.
  const annualRate=provider==='biess'?biessNominalRate(principal,years):bankRate;
  if(annualRate===null)return null;
  const payment=allowed?monthlyMortgage(principal,annualRate,years):null;
  const incomeRequired=allowed ? (payment/(share/100)+existingDebts) : null;
  return {
    price,appraisal,down,years,share,provider,cap,requested,principal,annualRate,
    allowed,deficit,requiredDown:limits.minimumCash,requiredDownPct:limits.minimumPct,
    cashAvailable,cashRequired:price-principal,existingDebts,
    payment,incomeRequired,
    totalInterest:allowed?Math.max(0,payment*years*12-principal):null,
    financingPct:100*principal/appraisal,
    maxByProvider:!allowed,
    premierNotApplicable:provider==='biess'&&price>biessReference.premierMaxProperty,
    policyNetIncomeShareLimit:provider==='biess'?biessReference.netIncomeShareLimit:null
  };
}
export function compareMortgageTerms(options) {
  const provider=options?.provider||'biess';
  const choices=provider==='biess'?[5,10,15,20,25]:[5,10,15,20,25];
  return choices.map(years=>mortgageQuote({...options,years})).filter(q=>q?.allowed);
}
export function shortestAffordableMortgage(options,netMonthlyIncome) {
  // Only user-supplied income supports a shorter-term recommendation.
  if(!finite(netMonthlyIncome)||netMonthlyIncome<=0)return null;
  const incomeAfterDebt=netMonthlyIncome-(options.existingDebts??0);
  if(incomeAfterDebt<=0)return null;
  for(let years=1;years<=25;years++) {
    const quote=mortgageQuote({...options,years});
    if(quote?.allowed&&quote.payment<=incomeAfterDebt*options.share/100)return quote;
  }
  return null;
}
export function educationBudget(quote,{income=null,children=1,residualShare=10,manualBudget=null}={}) {
  if(!quote?.allowed||!Number.isInteger(children)||children<1||children>10||
    !finite(residualShare)||residualShare<0||residualShare>100||
    (income!==null&&(!finite(income)||income<=0))||
    (manualBudget!==null&&(!finite(manualBudget)||manualBudget<0)))return null;
  const assumedIncome=income??quote.incomeRequired;
  const remaining=Math.max(0,assumedIncome-quote.existingDebts-quote.payment);
  const householdBudget=manualBudget??remaining*(residualShare/100);
  return {assumedIncome,remaining,householdBudget,perChild:householdBudget/children,children,
    manual:manualBudget!==null};
}
export function suggestedIncomeFloor(quote) {
  if(!quote?.allowed)return null;
  // The INEC/ENIGHUR approximation uses USD 100 increments. Round UP, not down.
  return Math.ceil(quote.incomeRequired/100)*100;
}
