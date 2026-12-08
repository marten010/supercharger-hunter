// Bouwt een verse masterlijst vanaf supercharge.info (publieke community-database):
//   - data.js voor de app (alle OPEN locaties in Europa)
//   - "Hunter masterlist NIEUW.xlsx" als nieuwe Excel-masterlijst
// data.js is openbaar en bevat sinds 18-10-2026 GEEN bezocht-status meer (de stand is privé, in
// Supabase). Welke palen bezocht zijn, leest dit script uit _prive/bezocht.json (gitignored; maken
// met: node _prive/sync-naar-bezocht.js "<sync-link>"). Alleen gebruikt om gesloten maar bezochte
// palen in de lijst te houden (anders verdwijnt hun vinkje uit de stand) en voor de Excel.
// Gebruik: node build-master.js
const path = require('path');
const fs = require('fs');
// xlsx is alleen nodig voor de Excel-export, niet voor data.js (het bestand waar
// de app op draait). Het zat eerder vast aan een sessie-specifieke scratchpad-map
// die telkens verdween; nu optioneel: ontbreekt het, dan slaan we alleen de Excel
// over en werkt de rest gewoon. Installeren kan met: npm install xlsx
let XLSX = null;
for (const kandidaat of ['xlsx', path.join(__dirname, 'node_modules', 'xlsx')]) {
  try { XLSX = require(kandidaat); break; } catch (e) { /* volgende proberen */ }
}

const URL = 'https://supercharge.info/service/supercharge/allSites';
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const R = 6371;
const hav = (a, b) => {
  const dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const x = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180) * Math.cos(b.lat*Math.PI/180) * Math.sin(dLng/2)**2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

(async () => {
  // 1. bezochte locaties uit de privélijst (niet uit data.js: dat is openbaar)
  let oldVisited = [];
  try {
    oldVisited = JSON.parse(fs.readFileSync(path.join(__dirname, '_prive', 'bezocht.json'), 'utf8'));
    console.log('Bezocht volgens _prive/bezocht.json:', oldVisited.length);
  } catch (e) {
    console.log('LET OP: geen _prive/bezocht.json. Gesloten maar bezochte palen kunnen nu uit de lijst vallen');
    console.log('en daarmee uit je stand. Maak hem eerst: node _prive/sync-naar-bezocht.js "<sync-link>"');
  }
  const visitedNames = new Set(oldVisited.map(s => norm(s.name)));
  // Let op: Tesla gebruikt soms andere namen dan de community-database
  // (bijv. Tesla "Poitiers Sud" = database "Croutelle, France";
  //  Tesla "Nîmes - Carré Sud" = database "Nîmes, France - Rue Jean Lauret").

  // 2. verse lijst ophalen
  console.log('Ophalen van supercharge.info…');
  const res = await fetch(URL, { headers: { 'User-Agent': 'personal-supercharger-tracker' } });
  if (!res.ok) throw new Error('Ophalen mislukt: HTTP ' + res.status);
  const all = await res.json();
  // OPEN + EXPANDING (bestaande palen werken, er komen alleen bij) tellen als bruikbaar.
  // Een eerder bezochte locatie nooit laten verdwijnen door een statuswissel
  // (bijv. tijdelijk CLOSED_TEMP) — anders verliest die zijn vinkje stilzwijgend.
  // EMEA zoals Tesla het indeelt: supercharge.info zet het Midden-Oosten onder "Asia Pacific",
  // dus die landen expliciet erbij (Afrika valt al onder "Europe", zoals Marokko).
  const EMEA_EXTRA = new Set(['Israel', 'United Arab Emirates', 'Saudi Arabia', 'Jordan', 'Qatar',
    'Bahrain', 'Kuwait', 'Oman', 'Lebanon', 'Egypt']);
  const emea = s => s.address.region === 'Europe' || EMEA_EXTRA.has((s.address.country || '').trim());
  const open = all.filter(s => emea(s) &&
    (s.status === 'OPEN' || s.status === 'EXPANDING' || visitedNames.has(norm(s.name))));
  console.log(`Ontvangen: ${all.length} wereldwijd, ${open.length} bruikbaar/bezocht in EMEA`);

  // 3. nieuwe lijst opbouwen met bezocht-status
  const sites = open.map((s, i) => ({
    id: i,
    name: s.name.trim(),
    address: (s.address.street || '').trim(),
    city: (s.address.city || '').trim(),
    state: (s.address.state || '').trim(),
    zip: (s.address.zip || '').trim(),
    country: (s.address.country || '').trim(),
    lat: s.gps.latitude,
    lng: s.gps.longitude,
    stalls: s.stallCount || null,
    version: s.stalls ? Object.keys(s.stalls).sort().pop().toUpperCase() : '',
    kw: s.powerKilowatt || null,
    opened: s.dateOpened || '',
    visited: visitedNames.has(norm(s.name)),
  }));

  // GPS-fallback voor bezochte locaties waarvan de naam niet matchte
  const matchedNames = new Set(sites.filter(s => s.visited).map(s => norm(s.name)));
  let gpsMatched = 0;
  const stillMissing = [];
  for (const oldSite of oldVisited) {
    if (matchedNames.has(norm(oldSite.name))) continue;
    let best = null, bd = Infinity;
    for (const s of sites) { const d = hav(oldSite, s); if (d < bd) { bd = d; best = s; } }
    if (best && bd < 0.7) { if (!best.visited) { best.visited = true; gpsMatched++; } }
    else stillMissing.push(oldSite.name + ` (dichtstbij: ${best.name}, ${bd.toFixed(1)} km)`);
  }
  if (gpsMatched) console.log('Via GPS alsnog gematcht:', gpsMatched);
  if (stillMissing.length) console.log('NIET teruggevonden in nieuwe lijst:\n  ' + stillMissing.join('\n  '));

  // 4. wegschrijven: data.js (openbaar bestand: bezocht-status er altijd uit)
  fs.writeFileSync(path.join(__dirname, 'data.js'), 'const SITES = ' + JSON.stringify(sites.map(s => ({ ...s, visited: false }))) + ';\n');
  // versienummer achter data.js in de pagina's bijwerken, zodat browsers (en de iPad/telefoon) het
  // nieuwe bestand meteen ophalen in plaats van een oude kopie uit hun geheugen te tonen
  const versie = new Date().toISOString().replace(/\D/g, "").slice(0, 12);
  for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith(".html"))) {
    const p = path.join(__dirname, f), h = fs.readFileSync(p, "utf8");
    const n = h.replace(/<script src="data\.js(\?v=\d+)?"><\/script>/g, `<script src="data.js?v=${versie}"></script>`);
    if (n !== h) fs.writeFileSync(p, n);
  }
  console.log(`data.js geschreven: ${sites.length} locaties, zonder bezocht-status (${sites.filter(s => s.visited).length} bezocht, alleen privé bekend)`);

  // 5. wegschrijven: nieuwe Excel-masterlijst (optioneel — app draait op data.js)
  if (!XLSX) {
    console.log('Excel overgeslagen: xlsx-package niet gevonden (npm install xlsx om het aan te zetten).');
    return;
  }
  const rows = sites.map(s => ({
    'Site Name': s.name, 'Street Address': s.address, 'City': s.city, 'State': s.state,
    'Zip': s.zip, 'Country': s.country, 'GPS': `${s.lat}, ${s.lng}`,
    'Stalls': s.stalls, 'Type': s.version, 'kW': s.kw, 'Opened': s.opened,
    'Visited': s.visited ? 'Yes' : 'No',
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Superchargers');
  const xlsxPath = path.join(__dirname, 'Hunter masterlist NIEUW.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  console.log('Excel geschreven:', xlsxPath);
})();
