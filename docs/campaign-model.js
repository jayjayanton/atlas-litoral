import {distanceKm} from './model.js';
import {estimatedShare} from './income-map.js';
import {scoreSubdivisions} from './subdivision-suitability.js';

function comparisonSectors(shortlist, candidates) {
  const available = new Set(candidates);
  const pairs = [];
  for (const pilot of shortlist) {
    if (!available.size) break;
    function compare(a, b) {
      return Math.abs(a.residents - pilot.residents) - Math.abs(b.residents - pilot.residents)
        || Math.abs(a.distance - pilot.distance) - Math.abs(b.distance - pilot.distance)
        || a.code.localeCompare(b.code);
    }
    let best;
    for (const candidate of available) {
      if (!best || compare(candidate, best) < 0) best = candidate;
    }
    pairs.push({pilot, reference: best});
    available.delete(best);
  }
  return pairs;
}

export function sectorIncome(code, households, income) {
  const homes = households?.[code], refs = income?.provinces?.[code.slice(0,2)];
  if (!homes || !refs) return null;
  const share = estimatedShare(homes, refs, income.band);
  if (!Number.isFinite(share)) return null;
  const eligible = homes.reduce((sum,n) => sum+n, 0);
  return {eligible, estimated:share*eligible, share};
}

export function rankSectors(sectors, project, radiusKm, order, limit, ageIndex = null, households = null, income = null, scoring = null) {
  const rows = [];
  for (const [code, lat, lon, residents, ages] of sectors) {
    const distance = distanceKm(project.lat, project.lon, [lon, lat]);
    if (distance > radiusKm) continue;
    const count = ageIndex === null ? residents : ages[ageIndex];
    rows.push({code, lat, lon, residents, count, distance, income:sectorIncome(code,households,income),
      score:null, priority:null});
  }

  if ((order === 'suitability' || order === 'combined') && scoring?.scenario && scoring.grid) {
    // Sample the local grid at each census sector's published interior point.
    const samples = scoreSubdivisions(rows.map(position => ({position})), scoring.scenario, scoring.grid);
    for (const [i, row] of rows.entries()) {
      row.score = samples[i].score;
      if (order === 'combined' && Number.isFinite(row.score) && row.income?.estimated > 0) {
        row.priority = row.score * row.income.share;
      }
    }
  }

  function rankValue(row) {
    switch (order) {
      case 'suitability': return row.score;
      case 'income': return row.income?.estimated > 0 ? row.income.estimated : null;
      case 'combined': return row.priority;
      case 'population': return row.residents;
      case 'cohort': return row.count;
      default: return -row.distance;
    }
  }
  // Keep all in-radius sectors for radius totals and potential comparison areas.
  // Eligible rows sort first, including a measured suitability score of zero.
  rows.sort((a, b) => (rankValue(b) ?? -Infinity) - (rankValue(a) ?? -Infinity)
    || a.distance - b.distance || a.code.localeCompare(b.code));

  const size = Math.max(1, Math.min(10, Math.trunc(Number(limit)) || 1));
  const shortlist = rows.filter(row => Number.isFinite(rankValue(row))).slice(0, size);
  const total = rows.reduce((sum, row) => sum + row.residents, 0);
  const pilot = shortlist.reduce((sum, row) => sum + row.residents, 0);
  const group = rows.reduce((sum, row) => sum + row.count, 0);
  const pilotGroup = shortlist.reduce((sum, row) => sum + row.count, 0);
  const pairs = comparisonSectors(shortlist, rows.slice(shortlist.length));
  return {rows, shortlist, total, pilot, group, pilotGroup, pairs};
}
