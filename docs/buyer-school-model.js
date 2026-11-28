import {distanceKm} from './model.js';

// A planning scenario, not a mortgage approval or an observed household budget.
// Monthly interest is nominal annual rate / 12; installments follow a fixed-payment annuity.
export function buyerProfile({price,down=20,rate=8,years=20,paymentShare=30,educationShare=10,children=1}) {
  if (![price,down,rate,years,paymentShare,educationShare,children].every(Number.isFinite) ||
      price<=0||price>10000000||down<0||down>=100||rate<0||rate>30||
      years<=0||years>40||paymentShare<=0||paymentShare>100||
      educationShare<0||educationShare>100||!Number.isInteger(children)||children<1||children>10) return null;
  const downPayment=price*down/100,principal=price-downPayment;
  const monthlyRate=rate/1200,installments=years*12;
  const mortgagePayment=monthlyRate===0 ? principal/installments :
    principal*monthlyRate/(-Math.expm1(-installments*Math.log1p(monthlyRate)));
  const householdIncome=mortgagePayment/(paymentShare/100);
  const remainingIncome=householdIncome-mortgagePayment;
  const tuitionBudgetPerChild=remainingIncome*(educationShare/100)/children;
  return {price,downPayment,principal,mortgagePayment,householdIncome,remainingIncome,tuitionBudgetPerChild,
    // Income bins in the attached survey are in $100 increments. Rounding up
    // avoids falsely including households below the modeled income minimum.
    incomeFloor:Math.ceil(householdIncome/100)*100};
}

// When installments are not documented, assuming twelve payments and annual
// enrollment is intentionally conservative; the assumption is visible in the UI.
export function schoolMonthlyEquivalent(row) {
  if (!Number.isFinite(row?.monthly) || row.monthly<0) return null;
  const months=Number.isInteger(row.installments)&&row.installments>0 ? row.installments : 12;
  const enrolled=Number.isFinite(row.enrollment)&&row.enrollment>=0;
  return {monthlyEquivalent:(row.monthly*months+(enrolled?row.enrollment:0))/12,
    complete:enrolled, assumedMonths:!Number.isInteger(row.installments)||row.installments<=0,months};
}

export function compareSchoolBudgets({schools,fees,point,period='may2026',grade='4egb',radiusKm=5,
    minPerChild=0,maxPerChild=250,kind='all'}) {
  const empty={fiscal:[],affordable:[],unpriced:0,priced:0,belowRange:0,tooExpensive:0,nearby:0};
  if (!Array.isArray(schools)||!fees?.rows||!Number.isFinite(point?.lat)||!Number.isFinite(point?.lon)||
      !Number.isFinite(radiusKm)||radiusKm<=0||radiusKm>50||!Number.isFinite(maxPerChild)||maxPerChild<0||
      !Number.isFinite(minPerChild)||minPerChild<0||minPerChild>maxPerChild||
      !['all','Fiscal','Particular','Fiscomisional'].includes(kind)||!fees.regimes?.[period]) return empty;
  const sierra=new Set(fees.sierraSiteIds||[]);
  const regime=fees.regimes[period];
  const basis=period==='coast2627'?'published':'maximum';
  const feesBySite=new Map();
  for (const row of fees.rows) {
    if (row.period!==period||row.basis!==basis||!row.grades?.includes(grade))continue;
    const cost=schoolMonthlyEquivalent(row);
    if (!cost)continue;
    const previous=feesBySite.get(row.siteId);
    if (!previous||cost.monthlyEquivalent<previous.cost.monthlyEquivalent)feesBySite.set(row.siteId,{row,cost});
  }
  const seen=new Set(),result={...empty};
  for(const site of schools) {
    if(!site?.id||seen.has(site.id)||!['09','24'].includes(site.code?.slice(0,2)))continue;
    seen.add(site.id);
    if (!['Fiscal','Particular','Fiscomisional'].includes(site.sector))continue;
    if(kind!=='all'&&kind!==site.sector)continue;
    if ((sierra.has(site.id)?'sierra':'costa')!==regime)continue;
    const distance=distanceKm(point.lat,point.lon,[site.lon,site.lat]);
    if(!Number.isFinite(distance)||distance>radiusKm)continue;
    result.nearby++;
    const entry={name:site.name,sector:site.sector,km:distance,site};
    if(site.sector==='Fiscal') { result.fiscal.push(entry);continue; }
    const priced=feesBySite.get(site.id);
    if(!priced||!priced.cost.complete){result.unpriced++;continue;}
    result.priced++;
    if(priced.cost.monthlyEquivalent<minPerChild-1e-9)result.belowRange++;
    else if(priced.cost.monthlyEquivalent<=maxPerChild+1e-9){
      result.affordable.push({...entry,...priced});
    } else result.tooExpensive++;
  }
  const byDistance=(a,b)=>a.km-b.km||a.name.localeCompare(b.name,'es');
  result.fiscal.sort(byDistance);result.affordable.sort(byDistance);
  return result;
}
