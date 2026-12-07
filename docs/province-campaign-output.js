import {initBasemap, osmCredit} from './basemaps.js';

const csvHeader = [
  'codigo_provincia', 'provincia', 'codigo_sector', 'localidad', 'latitud_interior', 'longitud_interior',
  'puesto_aptitud', 'puntaje_aptitud', 'residentes_censo_2022',
  'criterio_subseleccion', 'ingreso_mensual_minimo_usd', 'limite_subseleccion', 'valor_criterio_subseleccion',
  'hogares_estimados_sobre_umbral', 'hogares_con_edad_conocida', 'proporcion_estimada_sobre_umbral',
  'puesto_publico', 'seleccionado', 'radio_servicios_km', 'red_hospitalaria', 'distancia_maxima_vias_km',
  'peso_escuelas', 'peso_hospitales', 'peso_vias', 'peso_comercios', 'peso_centros_urbanos', 'peso_turismo',
  'fuente_aptitud', 'fuente_ingreso'
];

export function provinceCampaignCsv(plan) {
  const selectedCodes = new Set(plan.selected.map(row => row.code));
  const {scenario, metric} = plan;
  const householdMetric = metric === 'households';
  const criterion = householdMetric ? 'hogares_ingreso' : metric === 'residents' ? 'residentes' : '';
  const weights = Array.from({length:6}, (_, i) => scenario.weights[i] ?? 0);
  const incomeSource = 'Estimación de hogares con ingreso monetario mensual mayor o igual al umbral. Censo 2022 y ENIGHUR provincial 2024–2025, según edad del representante del hogar.';
  const lines = plan.shortlist.map(row => [
    plan.provinceCode, plan.provinceName, row.code, row.locality, row.lat, row.lon,
    row.suitabilityRank, row.score, row.residents,
    criterion, householdMetric ? plan.threshold : null, metric ? plan.limit : null, metric ? row.audience : null,
    householdMetric ? row.income?.estimated : null, householdMetric ? row.income?.eligible : null,
    householdMetric ? row.income?.share : null, metric ? row.audienceRank : null,
    metric ? (selectedCodes.has(row.code) ? 'Sí' : 'No') : '',
    scenario.radius, scenario.scope, scenario.limit, ...weights,
    'Malla de servicios de 500 m evaluada en el punto interior censal, con cobertura hasta 850 m.',
    householdMetric ? incomeSource : ''
  ]);
  return [csvHeader, ...lines];
}

const scoreText = new Intl.NumberFormat('es-EC', {maximumFractionDigits:2});

export function initProvinceCampaignMap({cantons, readZone}) {
  const panel = document.getElementById('province-campaign-map-panel');
  const container = document.getElementById('province-campaign-map-canvas');
  const note = document.getElementById('province-campaign-map-note');
  let plan, map, sectorLayer, provinceLayer, currentProvince, sectorBounds, fittedShortlist, revision = 0;

  function fit(bounds) {
    if (bounds?.isValid()) map.fitBounds(bounds, {padding:[23, 30], maxZoom:16, animate:false});
  }

  function prepareMap(provinceCode) {
    if (!map) {
      map = L.map(container, {scrollWheelZoom:false, attributionControl:false, zoomControl:false});
      L.control.zoom({position:'topright', zoomInTitle:'Acercar', zoomOutTitle:'Alejar'}).addTo(map);
      L.control.attribution({prefix:false}).addTo(map).addAttribution(osmCredit).addAttribution('Límites censales: INEC');
      L.control.scale({imperial:false}).addTo(map);
      map.createPane('province-context').style.zIndex = '390';
      provinceLayer = L.geoJSON(null, {pane:'province-context', interactive:false,
        style:{color:'#67817b', weight:1, fillColor:'#a1c7bb', fillOpacity:.10}}).addTo(map);
      sectorLayer = L.layerGroup().addTo(map);
      initBasemap(map, container);
      const views = L.control({position:'topleft'});
      views.onAdd = () => {
        const group = L.DomUtil.create('div', 'campaign-map-views');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Encuadre del mapa provincial');
        for (const [label, bounds] of [['Ver sectores', () => sectorBounds], ['Ver provincia', () => provinceLayer.getBounds()]]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.onclick = () => fit(bounds());
          group.append(button);
        }
        L.DomEvent.disableClickPropagation(group);
        return group;
      };
      views.addTo(map);
      if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize({pan:false})).observe(container);
    }
    map.invalidateSize({pan:false});
    if (currentProvince !== provinceCode) {
      provinceLayer.clearLayers();
      provinceLayer.addData(cantons.filter(feature => feature.properties.code.startsWith(provinceCode)));
      currentProvince = provinceCode;
    }
  }

  async function draw() {
    const ticket = ++revision;
    if (!plan || !panel.open || !plan.shortlist.length) return;
    const {shortlist, selected, metric, provinceCode} = plan;
    prepareMap(provinceCode);
    sectorLayer.clearLayers();
    const shortlistKey = provinceCode + ':' + shortlist.map(row => row.code).join(',');
    const changedShortlist = fittedShortlist !== shortlistKey;
    sectorBounds = L.latLngBounds(shortlist.map(row => [row.lat, row.lon]));
    if (changedShortlist) fit(sectorBounds);
    const selectedCodes = new Set(selected.map(row => row.code));
    const labels = new Map();
    for (const row of shortlist) {
      const final = selectedCodes.has(row.code);
      const label = document.createElement('span');
      label.textContent = [row.locality, 'Sector INEC '+row.code,
        'Aptitud '+row.suitabilityRank+' ('+scoreText.format(row.score)+'/100)',
        final ? 'Selección final '+row.audienceRank : ''].filter(Boolean).join(' · ');
      labels.set(row.code, label);
      const icon = L.divIcon({className:'province-campaign-pin'+(final?' province-final':''),
        html:String(row.suitabilityRank), iconSize:[26,26], iconAnchor:[13,13]});
      const marker = L.marker([row.lat,row.lon], {icon, title:label.textContent, zIndexOffset:final?100:0})
        .bindPopup(label).addTo(sectorLayer);
      marker.getElement().setAttribute('aria-label', label.textContent);
      marker.getElement().dataset.code = row.code;
    }
    note.textContent = 'Cargando límites censales…';
    // readZone caches the provincial file; ask once per needed zone in this draw.
    const zones = [...new Set(shortlist.map(row => row.code.slice(0,9)))];
    const pending = await Promise.allSettled(zones.map(async code => [code, await readZone?.(code)]));
    if (ticket !== revision || !panel.open) return;
    const geometries = new Map();
    for (const result of pending) {
      if (result.status !== 'fulfilled') continue;
      const [zone, records] = result.value;
      for (const [part, , rings] of records || []) geometries.set(zone+part, rings);
    }
    let mapped = 0;
    for (const row of shortlist) {
      const rings = geometries.get(row.code);
      if (!rings?.length) continue;
      const final = selectedCodes.has(row.code);
      const polygon = L.polygon(rings, {className:'province-campaign-shape'+(final?' province-final':''),
        color:final?'#00594e':'#334e69', weight:final?3:2, dashArray:final?null:'5 3',
        fillColor:final?'#007963':'#83a5bd', fillOpacity:final ? 0.46 : 0.30})
        .bindTooltip(labels.get(row.code).cloneNode(true)).addTo(sectorLayer);
      polygon.getElement().dataset.code = row.code;
      sectorBounds.extend(polygon.getBounds());
      mapped++;
    }
    if (changedShortlist) fit(sectorBounds);
    fittedShortlist = shortlistKey;
    note.textContent = 'Los números indican el puesto por aptitud.'+
      (metric ? ' Los círculos verdes identifican la selección final.' : '')+
      (mapped < shortlist.length ? ' Faltan límites censales. Las marcas ubican los puntos interiores de los sectores.' : '');
  }

  panel.addEventListener('toggle', draw);
  return next => {
    plan = next;
    if (!next?.shortlist.length) {
      revision++;
      sectorLayer?.clearLayers();
      sectorBounds = null;
      fittedShortlist = null;
      note.textContent = '';
    } else if (panel.open) draw();
  };
}
