import {sectorIncome} from './campaign-model.js';
import {incomeRangeProvinces} from './income-range.js';
import {scoreSubdivisions} from './subdivision-suitability.js';

const shortlistSize = 10;

export function rankProvinceSuitability(sectors, provinceCode, scenario, grid) {
  if (!['09', '24'].includes(provinceCode)) throw new RangeError('Elige Guayas o Santa Elena.');
  const candidates = sectors
    .filter(([code]) => code.slice(0, 2) === provinceCode)
    .map(([code, lat, lon, residents]) => ({code, position:{lat, lon}, residents}));
  const scored = scoreSubdivisions(candidates, scenario, grid)
    .filter(row => Number.isFinite(row.score));
  scored.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  const shortlist = scored.slice(0, shortlistSize).map(({code, position, residents, score}, index) => ({
    code, ...position, residents, score, suitabilityRank:index + 1
  }));
  let cutoffTies = 0;
  for (let i = shortlistSize; i < scored.length && scored[i].score === shortlist.at(-1).score; i++) {
    cutoffTies++;
  }
  return {provinceCode, totalSectors:candidates.length, scoredSectors:scored.length, cutoffTies, shortlist};
}

export function refineProvinceShortlist(shortlist, {
  metric = 'households', limit = 3, threshold = 2000, households, distribution
} = {}) {
  if (!['households', 'residents'].includes(metric)) throw new RangeError('Elige una medida de público.');
  if (!Number.isInteger(limit) || limit < 1 || limit > shortlistSize) throw new RangeError('Elige de 1 a 10 sectores.');
  const incomeBand = metric === 'households' ? {band:0, provinces:incomeRangeProvinces(distribution, threshold, null)} : null;
  const rows = shortlist.map(row => {
    const income = incomeBand ? sectorIncome(row.code, households, incomeBand) : null;
    const audience = incomeBand ? income?.estimated ?? null : row.residents;
    return {...row, income, audience, audienceRank:null};
  });
  // Keep the original suitability order available for display and export.
  // A positive audience is required for a recommendation; missing data stay missing.
  const ranked = rows.filter(row => Number.isFinite(row.audience) && row.audience > 0)
    .sort((a, b) => b.audience - a.audience || a.suitabilityRank - b.suitabilityRank);
  ranked.forEach((row, i) => { row.audienceRank = i + 1; });
  return {rows, selected:ranked.slice(0, limit)};
}
