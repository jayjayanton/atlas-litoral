const region = [['09', 'Guayas'], ['24', 'Santa Elena']];

function provinceIncome(codes, households, references, band) {
  const ageCounts = [0, 0, 0, 0];
  const missing = {eligibleHouseholds:null, estimatedHouseholds:null, share:null};
  if (!codes.length) return missing;
  for (const code of codes) {
    const counts = households?.[code];
    if (!counts || counts.length < ageCounts.length) return missing;
    for (let i = 0; i < ageCounts.length; i++) {
      if (!Number.isSafeInteger(counts[i]) || counts[i] < 0) return missing;
      ageCounts[i] += counts[i];
    }
  }
  const eligibleHouseholds = ageCounts.reduce((sum, n) => sum + n, 0);
  const result = {...missing, eligibleHouseholds};
  if (band == null || !eligibleHouseholds) return result;
  let estimatedHouseholds = 0;
  for (const [i, count] of ageCounts.entries()) {
    if (!count) continue;
    const probability = references?.[i]?.shares?.[band];
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) return result;
    estimatedHouseholds += count * probability;
  }
  return {eligibleHouseholds, estimatedHouseholds, share:estimatedHouseholds / eligibleHouseholds};
}

function provinceSuitability(codes, scores) {
  let cells = 0, validCells = 0, total = 0, hasCoverage = false;
  for (const code of codes) {
    const area = scores?.get(code);
    if (!Number.isSafeInteger(area?.cells) || area.cells < 0) continue;
    cells += area.cells;
    hasCoverage = true;
    if (!Number.isFinite(area.score) || !Number.isSafeInteger(area.validCells) ||
        area.validCells <= 0 || area.validCells > area.cells) continue;
    validCells += area.validCells;
    total += area.score * area.validCells;
  }
  return {score:validCells ? total / validCells : null,
    cells:hasCoverage ? cells : null, validCells:hasCoverage ? validCells : null};
}

// Use the full official census division for both provinces, including Guayaquil
// as one cantonal seat. Its municipal subdivisions overlap that seat.
export function compareCampaignProvinces({parishes, households, provinces, band, scores,
                                          method='target', referenceScore, minShare=0, minScore=0}) {
  const official = [...new Set((parishes || []).map(area => area.properties.code)
    .filter(code => /^\d{6}$/.test(code)))];
  const rows = region.map(([code, name]) => {
    const codes = official.filter(parish => parish.startsWith(code));
    const income = provinceIncome(codes, households, provinces?.[code], method==='suitability'?null:band);
    const suitability = provinceSuitability(codes, method==='income'?null:scores);
    const {share} = income, {score} = suitability;
    const priority = method==='suitability' ? score : method==='income' ? income.estimatedHouseholds : method==='buyer' ? (share==null?null:100*share) :
      score == null || (band != null && share == null) ? null : score * (band == null ? 1 : share);
    const difference = method === 'similar' && score != null && Number.isFinite(referenceScore) ? score - referenceScore : null;
    const matchesIncome = method==='suitability' || band == null || (share != null && share > 0 && share >= minShare);
    let matchesMethod = ['income','buyer'].includes(method) ? share!=null : score!=null;
    if (method === 'nearby') matchesMethod = share != null;
    if (method === 'similar') matchesMethod = difference != null;
    if (method === 'minimum') matchesMethod = score != null && score >= minScore;
    return {code, name, ...income, ...suitability, priority, difference, matchesFilters:matchesIncome && matchesMethod};
  });

  // Express every ordering as descending. Unavailable values sort last.
  function rank(row) {
    if (method === 'nearby') return row.share;
    if (method === 'similar') return row.difference == null ? null : -Math.abs(row.difference);
    return row.priority;
  }
  function descending(a, b) {
    if (a === b) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return b - a;
  }
  return rows.sort((a, b) => Number(b.matchesFilters) - Number(a.matchesFilters) ||
    descending(rank(a), rank(b)) || descending(a.share, b.share) || a.code.localeCompare(b.code));
}
