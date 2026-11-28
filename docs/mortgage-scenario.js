// Reference-only affordability assumptions. BIESS: November 2026 official tariff and 2026 SBU.
// The published maximum is not an approval, an appraisal, an eligibility finding,
// or a promise of financing. Both insurance and acquisition fees are excluded.
export const biessReference = {
  month:'2026-11', sbu:482,
  terms:'https://www.biess.fin.ec/hipotecarios/vivienda-terminada',
  caps:'https://www.biess.fin.ec/sala-de-prensa/noticias/noticia/archive/noticias/2026/01/15/gobierno-de-daniel-noboa-fortalece-el-acceso-a-vivienda--biess-incrementa-los-montos-de-prestamos-hipotecarios-para-2026',
  rates:'https://www.biess.fin.ec/files/ley-transaparencia/tarifario/2026/tarifario/TARIFARIO_noviembre-2026-VF.pdf',
  netIncomeShareLimit:40,
  premierMaxProperty:71504.70, premierMaxLoan:65000
};
// The maximum loan AMOUNT determines its BIESS tier; the percentage refers to
// the commercial appraisal, not necessarily the seller's asking price.
export const biessTiers = [
  {max:195.65*482, ltv:.95, rates:[6.80,6.94,6.99]},
  {max:282.60*482, ltv:.90, rates:[6.99,7.99,8.74]},
  {max:434.78*482, ltv:.85, rates:[7.99,8.45,8.74]},
  {max:1022*482, ltv:.80, rates:[8.19,8.65,8.74]}
];
const finite = n => Number.isFinite(n);
export function monthlyMortgage(principal, annualNominalPct, years) {
  if(!finite(principal)||principal<0||!finite(annualNominalPct)||annualNominalPct<0||
    !finite(years)||years<=0)return null;
  if(principal===0)return 0;
  const n=years*12, r=annualNominalPct/1200;
  return r===0?principal/n:principal*r/(-Math.expm1(-n*Math.log1p(r)));
}
export function biessMaxPrincipal(appraisedValue) {
  if(!finite(appraisedValue)||appraisedValue<=0)return null;
  return Math.max(...biessTiers.map(t=>Math.min(t.max, appraisedValue*t.ltv)));
}
export function biessNominalRate(principal,years) {
  if(!finite(principal)||principal<0||!finite(years)||years<1||years>25)return null;
  const tier=biessTiers.find(t=>principal<=t.max+1e-7);
  return tier?.rates[years<=10?0:years<=15?1:2]??null;
}
// price and appraisal are independent. When appraisal is unknown, defaulting it
// to the advertised price is visibly labeled as a SIMULATION, never a guarantee.
export function mortgageQuote({price,appraisal=price,down=20,years=25,share=30,provider='biess',bankRate=8}) {
  if(![price,appraisal,down,years,share].every(finite)||price<=0||appraisal<=0||
    down<0||down>=100||years<1||years>30||share<=0||share>40||
    (provider!=='biess' && provider!=='bank')||
    (provider==='biess'&&years>25)||(provider==='bank'&&(!finite(bankRate)||bankRate<0||bankRate>40)))
    return null;
  const cap=provider==='biess'?biessMaxPrincipal(appraisal):price;
  const requested=price*(1-down/100);
  const principal=Math.min(requested,cap);
  const annualRate=provider==='biess'?biessNominalRate(principal,years):bankRate;
  if(annualRate===null)return null;
  const payment=monthlyMortgage(principal,annualRate,years);
  const incomeRequired=payment/(share/100);
  return {price,appraisal,down,years,share,provider,cap,requested,principal,annualRate,payment,
    incomeRequired, cashRequired:price-principal,
    financingPct:100*principal/appraisal,
    maxByProvider:cap+1e-7<requested,
    premierNotApplicable:provider==='biess'&&price>biessReference.premierMaxProperty,
    policyNetIncomeShareLimit:provider==='biess'?biessReference.netIncomeShareLimit:null};
}
export function educationBudget(quote,{income=null,children=1,residualShare=10,manualBudget=null}={}) {
  if(!quote||!Number.isInteger(children)||children<1||children>10||
    !finite(residualShare)||residualShare<0||residualShare>100||
    (income!==null&&(!finite(income)||income<=0))||
    (manualBudget!==null&&(!finite(manualBudget)||manualBudget<0)))return null;
  const assumedIncome=income??quote.incomeRequired;
  const remaining=Math.max(0,assumedIncome-quote.payment);
  const householdBudget=manualBudget??remaining*(residualShare/100);
  return {assumedIncome,remaining,householdBudget,perChild:householdBudget/children,children,
    manual:manualBudget!==null};
}
export function suggestedIncomeFloor(quote) {
  if(!quote)return null;
  // The range estimator works in USD 100 increments and has an exclusive upper bound.
  return Math.min(99900,Math.max(0,Math.ceil(quote.incomeRequired/100)*100));
}
