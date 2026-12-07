const $ = id => document.getElementById(id);
const usd = new Intl.NumberFormat('es-EC', {style:'currency', currency:'USD', maximumFractionDigits:2});
const num = new Intl.NumberFormat('es-EC');
export const isSectorTheme = theme => theme === 'sectors' || theme === 'sector-income';

export function incomeBandLabels(cuts) {
  const money = value => '$' + num.format(value);
  return ['Menos de '+money(cuts[0]), ...cuts.slice(0,-1).map((low,i)=>money(low)+' a menos de '+money(cuts[i+1])), money(cuts.at(-1))+' o más'];
}

// Each bracket uses fixed percentage-point intervals in both provinces and at every zoom.
const breaksByBand = [[36,39,40,43], [32,34,36,39], [9,12,13,14], [3,5,6,7], [3,5,6.5,7]];
const palette = ['#f0edf7','#d4c6e5','#b09acb','#8465a4','#583876'];
const missingColor = '#b8bcbf';

export function estimatedShare(homes, refs, band) {
  let total=0, estimated=0;
  for(const [i,count] of homes.entries()) {
    if(!Number.isSafeInteger(count)||count<0)return null;
    if(count===0)continue;
    const probability=refs?.[i]?.shares?.[band];
    if(!Number.isFinite(probability)||probability<0||probability>1)return null;
    total+=count;
    estimated+=count*probability;
  }
  return total ? estimated/total : null;
}

export function shareColor(share, band) {
  if (share === null) return missingColor;
  return palette[breaksByBand[band].filter(cut=>share*100 >= cut).length];
}

function key(color, label) {
  const item=document.createElement('span'), swatch=document.createElement('i');
  item.className='key'; swatch.className='sw'; swatch.style.backgroundColor=color;
  item.append(swatch, label);
  return item;
}

export function bandKeys(band) {
  const cuts=breaksByBand[band].map(v=>num.format(v));
  const labels=['<'+cuts[0]+' %', ...cuts.slice(0,-1).map((v,i)=>v+'–<'+cuts[i+1]+' %'), cuts.at(-1)+' % o más'];
  return [...labels.map((label,i)=>key(palette[i],label)),key(missingColor,'Sin estimación')];
}

export function initProvinceIncome(map, provinces, incomes) {
  const pane=map.createPane('province-income');
  pane.style.zIndex=406; pane.style.pointerEvents='none';
  const order=provinces.features.map(f=>f.properties.name).sort((a,b)=>incomes[a].median-incomes[b].median);
  const colors=new Map(order.map((name,i)=>[name,i===0?'#c5b7d9':'#74508f']));
  const layer=L.geoJSON(provinces,{pane:'province-income',interactive:false});
  function refresh(active, filter) {
    if (!active) {layer.remove();return;}
    layer.setStyle(({properties:{name}})=>({stroke:false,fillColor:colors.get(name),fillOpacity:filter && filter!==name?0:.8}));
    if (!map.hasLayer(layer)) layer.addTo(map);
    $('legend-title').textContent='Ingreso mensual mediano del hogar';
    const source=document.createElement('small'); source.className='sector-legend-area';
    source.textContent='Medianas provinciales ponderadas · ENIGHUR 2024–2025';
    const keys=order.filter(name=>!filter || name===filter).map(name=>{
      const {median,n}=incomes[name];
      return key(colors.get(name),name+' · '+usd.format(median)+' · '+num.format(n)+' hogares encuestados');
    });
    $('legend').replaceChildren(source,...keys);
  }
  return {refresh};
}

export function initProvinceCampaign(map, provinces) {
  const pane=map.createPane('province-campaign');
  pane.style.zIndex=406; pane.style.pointerEvents='none';
  const layer=L.geoJSON(provinces,{pane:'province-campaign',interactive:false});
  const names=provinces.features.map(f=>f.properties.name);
  const rankColors=['#713452','#d99270'], outside='#ddd1c3', missing='#b8bcbf';
  let entries=new Map();
  function refresh(active,filter,result) {
    if (!active) {layer.remove();return;}
    entries=new Map();
    if (result) {
      let previous, rank=0, matched=0;
      for (const row of result.rows) {
        const value=row[result.metric];
        if (!Number.isFinite(value)) {
          entries.set(row.name,{color:missing,label:row.name+' · Sin datos para el criterio'});
        } else {
          const metric=result.metric==='difference'?Math.abs(value):value;
          if (!row.matchesFilters) {
            entries.set(row.name,{color:outside,label:row.name+' · '+result.format(metric)+' · Fuera de los filtros'});
            continue;
          }
          matched++;
          if (metric!==previous) rank=matched;
          previous=metric;
          entries.set(row.name,{color:rankColors[rank-1],label:rank+'. '+row.name+' · '+result.format(metric)});
        }
      }
      for (const name of names) if (!entries.has(name)) entries.set(name,{color:missing,label:name+' · Sin datos para el criterio'});
    }
    layer.setStyle(({properties:{name}})=>({stroke:false,fillColor:entries.get(name)?.color||missing,
      fillOpacity:filter && filter!==name ? 0 : result ? .8 : .25}));
    if (!map.hasLayer(layer)) layer.addTo(map);
    $('legend-title').textContent='Comparación provincial de campaña';
    const summary=document.createElement('small');
    summary.className='sector-legend-area';
    summary.textContent=result?.label||'Aún no hay una comparación calculada.';
    const link=document.createElement('a');
    link.href='#parish-query-form';
    link.textContent=result?'Cambiar criterios':'Elegir criterios de campaña';
    const keys=[...entries].filter(([name])=>!filter||name===filter).map(([,entry])=>key(entry.color,entry.label));
    $('legend').replaceChildren(summary,...keys,link);
  }
  return {refresh,label:name=>entries.get(name)?.label};
}
