// Slaapplekken langs de route: camperplaatsen en campings uit OpenStreetMap (Overpass)
// als aan/uit-laag op de kaart, plus een park4night-link per overnachting.
//
// park4night heeft geen officiële API en staat bulk-gebruik van zijn data niet toe.
// Daarom halen we geen park4night-data op: we linken alleen naar hun kaart op de
// juiste plek. De laag zelf komt uit OpenStreetMap (open data).
//
// Dit bestand wordt na het hoofdscript van index.html geladen en gebruikt de globale
// `map` en `plannedDays` daaruit.

const SLAAP_MIN_ZOOM = 9;                 // verder uitgezoomd is het gebied te groot voor Overpass
const SLAAP_ENDPOINT = 'https://overpass-api.de/api/interpreter';
let slaapAan = false;
let slaapLaag = null;
let slaapTimer = null;
let slaapGehaald = null;                  // bounds van de laatste geslaagde ophaalactie
let slaapBezig = 0;

const slaapEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// park4night-kaart gecentreerd op een punt
function park4nightUrl(lat, lng, zoom = 13) {
  return `https://park4night.com/en/search?lat=${(+lat).toFixed(5)}&lng=${(+lng).toFixed(5)}&z=${zoom}`;
}

// de overnachtingsplek van een dag: eigen overnachting, anders de laatste stop;
// een dag die terugkeert naar huis heeft er geen
function slaapPunt(day) {
  if (!day || day.back) return null;
  if (day.endPoint) return { lat: +day.endPoint.lat, lng: +day.endPoint.lng, naam: day.endPoint.name || 'overnight point' };
  const s = day.stops && day.stops[day.stops.length - 1];
  return s ? { lat: +s.lat, lng: +s.lng, naam: s.name } : null;
}

function slaapType(t) {
  if (t.tourism === 'caravan_site') return 'Motorhome / caravan site';
  if (t.tourism === 'camp_site') return 'Campsite';
  return 'Motorhome parking';
}

function slaapPopup(el) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
  const info = [];
  if (t.fee) info.push(t.fee === 'yes' ? 'paid' : t.fee === 'no' ? 'free' : `fee: ${t.fee}`);
  if (t.drinking_water === 'yes') info.push('water');
  if (t.power_supply === 'yes' || t.electricity === 'yes') info.push('electricity');
  if (t.sanitary_dump_station === 'yes') info.push('dump station');
  if (t.capacity) info.push(`${t.capacity} places`);
  const web = (t.website || t['contact:website'] || '');
  const webLink = /^https?:\/\//i.test(web) ? `<br><a href="${slaapEsc(web)}" target="_blank" rel="noopener">Website</a>` : '';
  return `<b>${slaapEsc(t.name || slaapType(t))}</b><br>${slaapEsc(slaapType(t))}${info.length ? ' · ' + slaapEsc(info.join(', ')) : ''}${webLink}
    <br><a href="${park4nightUrl(lat, lng, 15)}" target="_blank" rel="noopener">Look up on park4night</a>
    · <a href="https://www.google.com/maps/search/?api=1&query=${lat},${lng}" target="_blank" rel="noopener">Google Maps</a>
    <div class="muted" style="margin-top:4px">Source: OpenStreetMap, may be incomplete</div>`;
}

const SLAAP_KLEUR = { caravan_site: '#8e44ad', camp_site: '#2980b9', parking: '#16a085' };

async function slaapVerversen() {
  if (!slaapAan) return;
  const status = document.getElementById('slaap-status');
  if (map.getZoom() < SLAAP_MIN_ZOOM) {
    if (status) status.textContent = `Zoom in a bit more (level ${SLAAP_MIN_ZOOM}+) to load sleeping spots.`;
    return;
  }
  const b = map.getBounds();
  if (slaapGehaald && slaapGehaald.contains(b)) return;   // dit beeld is al geladen
  const ruim = b.pad(0.2);                                // iets ruimer, scheelt herladen bij schuiven
  const bbox = `${ruim.getSouth()},${ruim.getWest()},${ruim.getNorth()},${ruim.getEast()}`;
  const q = `[out:json][timeout:25];(nwr["tourism"="caravan_site"](${bbox});nwr["tourism"="camp_site"](${bbox});nwr["amenity"="parking"]["motorhome"="yes"](${bbox}););out center tags 400;`;
  const mijn = ++slaapBezig;
  if (status) status.textContent = 'Loading sleeping spots…';
  try {
    const res = await fetch(SLAAP_ENDPOINT, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (mijn !== slaapBezig || !slaapAan) return;         // er is een nieuwere ophaalactie of de laag staat uit
    if (slaapLaag) map.removeLayer(slaapLaag);
    slaapLaag = L.layerGroup();
    for (const el of data.elements || []) {
      const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
      if (lat == null || lng == null) continue;
      const t = el.tags || {};
      const kleur = SLAAP_KLEUR[t.tourism] || SLAAP_KLEUR.parking;
      L.circleMarker([lat, lng], { radius: 6, color: '#fff', weight: 1.5, fillColor: kleur, fillOpacity: 0.95 })
        .bindPopup(() => slaapPopup(el), { autoPan: false, maxWidth: 260 })
        .addTo(slaapLaag);
    }
    slaapLaag.addTo(map);
    slaapGehaald = ruim;
    const n = (data.elements || []).length;
    if (status) status.textContent = n >= 400 ? '400+ spots here, zoom in to see them all.' : `${n} spots in view.`;
  } catch (e) {
    if (status && mijn === slaapBezig) status.textContent = 'Could not load sleeping spots (OpenStreetMap server busy). Move the map to retry.';
    slaapGehaald = null;
  }
}

function slaapPlan() {
  clearTimeout(slaapTimer);
  slaapTimer = setTimeout(slaapVerversen, 700);
}

function slaapZet(aan) {
  slaapAan = aan;
  const cb = document.getElementById('slaap-aan');
  if (cb) cb.checked = aan;
  const status = document.getElementById('slaap-status');
  if (!aan) {
    slaapBezig++;
    if (slaapLaag) { map.removeLayer(slaapLaag); slaapLaag = null; }
    slaapGehaald = null;
    if (status) status.textContent = '';
    return;
  }
  slaapVerversen();
}

// knop in de dagenlijst: kaart naar de overnachtingsplek en de laag aan
function slaapNaarDag(i) {
  const p = slaapPunt(plannedDays[i]);
  if (!p) return;
  map.setView([p.lat, p.lng], 11);
  slaapZet(true);
}

// schakelaar in het routeplanner-paneel, vlak boven de "Plan route"-knop
(function () {
  const plan = document.getElementById('p-plan');
  if (!plan) return;
  const box = document.createElement('div');
  box.style.margin = '8px 0';
  box.innerHTML = `<label><input type="checkbox" id="slaap-aan"> Show sleeping spots on map (OpenStreetMap)</label>
    <div class="muted" id="slaap-status"></div>`;
  plan.parentNode.insertBefore(box, plan);
  document.getElementById('slaap-aan').onchange = e => slaapZet(e.target.checked);
  map.on('moveend', () => { if (slaapAan) slaapPlan(); });
})();
