// Caricamento dati, geocoding, routing e scelta del percorso consigliato.
// Nessuna funzione qui tocca la pagina: per questo si possono testare con Node
// (vedi frontend/tests).

import { CONFIG, VEICOLI, VEICOLO_MOCK, CARICHI, GRAVITA, TEMPI_GUIDA } from "./config.js";
import { preparaPercorso, riskSpanOnRoute, routeCoords } from "./geo.js";

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let dettaglio = "";
    try {
      const body = await res.json();
      dettaglio = body.message || body.error || "";
    } catch { /* risposta non JSON */ }
    throw new Error(`HTTP ${res.status}${dettaglio ? `: ${dettaglio}` : ""}`);
  }
  return res.json();
}

/* ---------- rischi (meteo e traffico) ---------- */

const GEOMETRIE = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"]);

// Riquadro largo attorno all'Italia ([lon, lat] come in GeoJSON). Serve a
// scoprire l'errore più comune nei dati: latitudine e longitudine invertite.
const ITALIA = { lonMin: 5, lonMax: 20, latMin: 35, latMax: 48 };

function* posizioni(c) {
  if (typeof c?.[0] === "number") yield c;
  else if (Array.isArray(c)) for (const x of c) yield* posizioni(x);
}

function fuoriItalia(coordinates) {
  for (const [lon, lat] of posizioni(coordinates)) {
    if (!(lon >= ITALIA.lonMin && lon <= ITALIA.lonMax && lat >= ITALIA.latMin && lat <= ITALIA.latMax)) return true;
  }
  return false;
}

// Controlla ogni elemento del GeoJSON: quelli non validi vengono scartati
// (con il motivo) invece di rompere la mappa.
export function validaRischi(data, kind) {
  const features = [];
  const scartati = [];
  (data?.features ?? []).forEach((f, i) => {
    const p = f?.properties ?? {};
    const g = f?.geometry;
    let errore = null;
    if (!g || !GEOMETRIE.has(g.type) || !Array.isArray(g.coordinates)) errore = "geometria mancante o non valida";
    else if (fuoriItalia(g.coordinates)) errore = "coordinate fuori dall'Italia (latitudine e longitudine invertite?)";
    else if (!Object.hasOwn(GRAVITA, String(p.gravita))) errore = `gravità "${p.gravita}" non valida`;
    else if (p.inizio && isNaN(Date.parse(p.inizio))) errore = `data di inizio "${p.inizio}" non valida`;
    else if (p.fine && isNaN(Date.parse(p.fine))) errore = `data di fine "${p.fine}" non valida`;
    if (errore) {
      scartati.push(`elemento ${i + 1}: ${errore}`);
      return;
    }
    features.push({
      ...f,
      id: String(f.id ?? `${kind}-${i}`),
      properties: { ...p, categoria: p.categoria ?? (kind === "meteo" ? "meteo" : "incidente") },
    });
  });
  return { features, scartati };
}

// Carica un GeoJSON di rischi. Se la sorgente non risponde restituisce un
// errore ma non blocca la pagina.
export async function loadRisks(kind) {
  try {
    const data = await fetchJson(CONFIG.sources[kind], { cache: "no-store" });
    if (data?.type !== "FeatureCollection") throw new Error("il file non è una FeatureCollection GeoJSON");
    const { features, scartati } = validaRischi(data, kind);
    if (scartati.length) console.warn(`Elementi scartati dai dati ${kind}:`, scartati);
    const generatoIl = Date.parse(data.generato_il) ? data.generato_il : null;
    return {
      features,
      error: null,
      avviso: scartati.length
        ? `${scartati.length} elementi dei dati ${kind} scartati perché non validi (dettagli nella console del browser)`
        : null,
      generatoIl,
      simulato: data.simulato === true,
    };
  } catch (err) {
    return { features: [], error: `Dati ${kind} non disponibili (${err.message})`, avviso: null, generatoIl: null, simulato: false };
  }
}

/* ---------- geocoding (Nominatim) ---------- */

const COORD_RE = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

// "45.46, 9.19" -> { lat, lon }. Restituisce null se il testo non sono coordinate.
export function parseCoordinate(testo) {
  const m = COORD_RE.exec(testo);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, nome: `${lat.toFixed(5)}, ${lon.toFixed(5)}` };
}

const cacheGeo = new Map();
let codaNominatim = Promise.resolve();

function leggiCache(chiave) {
  if (cacheGeo.has(chiave)) return cacheGeo.get(chiave);
  try {
    const v = JSON.parse(localStorage.getItem(`sace-route:geo:${chiave}`));
    if (v) cacheGeo.set(chiave, v);
    return v;
  } catch {
    return null;
  }
}

function scriviCache(chiave, v) {
  cacheGeo.set(chiave, v);
  try {
    localStorage.setItem(`sace-route:geo:${chiave}`, JSON.stringify(v));
  } catch { /* localStorage non disponibile */ }
}

// Da "Bari" / "Via Roma 1, Torino" / "45.46, 9.19" a { lat, lon, nome }.
// Le richieste a Nominatim passano in fila, distanziate di almeno
// CONFIG.geocoding.intervalloMs (regola d'uso: max 1 al secondo), e i
// risultati restano in memoria nel browser per non ripeterle.
export async function geocodifica(testo) {
  const coord = parseCoordinate(testo);
  if (coord) return coord;
  const chiave = testo.trim().toLowerCase();
  if (!chiave) throw new Error("località vuota");
  const inCache = leggiCache(chiave);
  if (inCache) return inCache;

  const url = new URL(CONFIG.geocoding.url);
  url.search = new URLSearchParams({
    q: testo.trim(),
    format: "jsonv2",
    limit: "1",
    countrycodes: CONFIG.geocoding.paese,
    "accept-language": "it",
  });
  // aspetta il proprio turno; la richiesta successiva partirà dopo l'intervallo
  const turno = codaNominatim.then(() => fetchJson(url));
  codaNominatim = turno
    .catch(() => {})
    .then(() => new Promise((r) => setTimeout(r, CONFIG.geocoding.intervalloMs)));
  const risultati = await turno;
  if (!Array.isArray(risultati) || !risultati.length) throw new Error(`località non trovata: "${testo.trim()}"`);
  const r = risultati[0];
  const v = { lat: Number(r.lat), lon: Number(r.lon), nome: r.display_name };
  scriviCache(chiave, v);
  return v;
}

/* ---------- tempi e CO2 ---------- */

export function stimaCo2(km, veicolo, carico) {
  return Math.round(km * VEICOLI[veicolo].kgCo2PerKm * (1 + CARICHI[carico].co2Extra));
}

// Tempo per un mezzo pesante a partire dal tempo di un'auto:
// - la guida non può essere più veloce di km / velocità media del veicolo;
// - la guida si divide in giornate (max 10 h) separate da 11 h di riposo;
// - in ogni giornata, pausa di 45' ogni 4h30 di guida.
export function stimaTempi(km, durataAutoMin, veicolo) {
  const v = VEICOLI[veicolo];
  let guida = durataAutoMin;
  if (v.velocitaMediaKmh) guida = Math.max(guida, (km / v.velocitaMediaKmh) * 60);
  if (!v.tempiGuida) return { durata: guida, guida, soste: 0 };
  const T = TEMPI_GUIDA;
  let soste = 0;
  let restante = guida;
  while (restante > 0) {
    const giornata = Math.min(restante, T.guidaGiornalieraMin);
    soste += (Math.ceil(giornata / T.guidaContinuaMin) - 1) * T.pausaMin;
    restante -= giornata;
    if (restante > 0) soste += T.riposoGiornalieroMin;
  }
  return { durata: guida + soste, guida, soste };
}

// Minuti trascorsi dalla partenza quando il mezzo ha percorso la frazione f
// (0 = partenza, 1 = arrivo) del percorso. Se si conoscono guida e soste,
// conta le pause e i riposi già fatti a quel punto; altrimenti distribuisce
// la durata in modo uniforme.
export function minutiAllaFrazione(f, p) {
  if (!p.guida_min || !p.soste_min) return f * (p.durata_min || 0);
  const T = TEMPI_GUIDA;
  const guida = f * p.guida_min;
  let soste = 0;
  for (let inizio = 0; inizio < guida; inizio += T.guidaGiornalieraMin) {
    const fineGiornata = Math.min(inizio + T.guidaGiornalieraMin, p.guida_min);
    for (let t = inizio + T.guidaContinuaMin; t < fineGiornata && t < guida; t += T.guidaContinuaMin) {
      soste += T.pausaMin;
    }
    if (inizio + T.guidaGiornalieraMin < guida) soste += T.riposoGiornalieroMin;
  }
  return guida + soste;
}

/* ---------- percorsi ---------- */

// Converte la risposta di OSRM nel formato dei percorsi usato dal frontend.
export function osrmToFeatures(data, richiesta) {
  const nomiUsati = new Set();
  return (data.routes ?? []).map((r, i) => {
    const km = r.distance / 1000;
    const tempi = stimaTempi(km, r.duration / 60, richiesta.veicolo);
    const strade = (r.legs ?? []).map((l) => l.summary).filter(Boolean).join(", ");
    let nome = strade ? `Via ${strade}` : `Percorso ${i + 1}`;
    if (nomiUsati.has(nome)) nome += ` (alternativa ${i + 1})`;
    nomiUsati.add(nome);
    return {
      type: "Feature",
      geometry: r.geometry,
      properties: {
        id: `osrm-${i}`,
        nome,
        km: Math.round(km),
        durata_min: Math.round(tempi.durata),
        guida_min: Math.round(tempi.guida),
        soste_min: Math.round(tempi.soste),
        co2_kg: stimaCo2(km, richiesta.veicolo, richiesta.carico),
      },
    };
  });
}

// Chiede i percorsi secondo la modalità scelta.
// richiesta = { partenza: {testo, lat, lon}, destinazione: {...}, veicolo, carico, ora_partenza }
export async function loadRoutes(richiesta, modalita) {
  if (modalita === "progetto") {
    if (!CONFIG.routing.progettoUrl) throw new Error("motore di routing del progetto non configurato");
    const data = await fetchJson(CONFIG.routing.progettoUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(richiesta),
    });
    return data.features ?? [];
  }

  if (modalita === "osrm") {
    const { partenza: a, destinazione: b } = richiesta;
    const url =
      `${CONFIG.routing.osrmUrl}/${a.lon},${a.lat};${b.lon},${b.lat}` +
      `?alternatives=${CONFIG.routing.alternative}&overview=full&geometries=geojson&steps=false`;
    const data = await fetchJson(url);
    if (data.code !== "Ok") throw new Error(data.message || data.code);
    return osrmToFeatures(data, richiesta);
  }

  const data = await fetchJson(CONFIG.routing.esempio);
  return percorsiEsempio(data, richiesta);
}

// Scenario dimostrativo: i valori del file sono per un autoarticolato.
// Tempi e CO2 vengono ricalcolati per il veicolo e il carico scelti: i tempi
// dal tempo di un'auto (durata_auto_min), come per OSRM.
export function percorsiEsempio(data, richiesta) {
  const fattore =
    (VEICOLI[richiesta.veicolo].kgCo2PerKm / VEICOLI[VEICOLO_MOCK].kgCo2PerKm) *
    (1 + CARICHI[richiesta.carico].co2Extra);
  return data.features.map((f) => {
    const p = { ...f.properties, co2_kg: Math.round(f.properties.co2_kg * fattore) };
    if (p.durata_auto_min) {
      const tempi = stimaTempi(p.km, p.durata_auto_min, richiesta.veicolo);
      p.durata_min = Math.round(tempi.durata);
      p.guida_min = Math.round(tempi.guida);
      p.soste_min = Math.round(tempi.soste);
    }
    return { ...f, properties: p };
  });
}

/* ---------- valutazione e scelta ---------- */

const rank = (g) => GRAVITA[g]?.rank ?? 0;

// Il rischio è attivo in almeno un momento della finestra {da, a} (millisecondi)?
// Senza finestra, o senza date sul rischio, si considera sempre attivo.
export function attivoDurante(rischio, finestra) {
  if (!finestra) return true;
  const p = rischio.properties;
  const inizio = p.inizio ? Date.parse(p.inizio) : -Infinity;
  const fine = p.fine ? Date.parse(p.fine) : Infinity;
  return inizio <= finestra.a && fine >= finestra.da;
}

function riepilogoRischi(rischi) {
  const conteggio = { bassa: 0, media: 0, alta: 0, blocco: 0 };
  for (const r of rischi) {
    if (r.properties.gravita in conteggio) conteggio[r.properties.gravita]++;
  }
  return conteggio;
}

// Priorità del README, in ordine: sicurezza del carico (blocchi, rischi alti,
// rischi medi), CO2, tempo, distanza. I rischi bassi sono solo informativi.
const CRITERI = [
  ["blocco", (x) => x.conteggio.blocco],
  ["alta", (x) => x.conteggio.alta],
  ["media", (x) => x.conteggio.media],
  ["co2", (x) => x.properties.co2_kg],
  ["durata", (x) => x.properties.durata_min],
  ["km", (x) => x.properties.km],
];

function confronta(a, b) {
  for (const [, valore] of CRITERI) {
    const d = valore(a) - valore(b);
    if (d) return d; // diverso da 0 (e non NaN): questo criterio decide
  }
  return 0;
}

// Su quale criterio "a" perde contro "b"? null se sono equivalenti,
// "migliore" se in realtà "a" è migliore (succede se l'ordine lo ha deciso
// il motore di routing).
function criterioDecisivo(a, b) {
  for (const [nome, valore] of CRITERI) {
    const d = valore(a) - valore(b);
    if (d > 0) return nome;
    if (d < 0) return "migliore";
  }
  return null;
}

const plurale = (n, singolare, plur) => `${n} ${n === 1 ? singolare : plur}`;

function descriviRischi(rischi, minRank) {
  return rischi
    .filter((r) => rank(r.properties.gravita) >= minRank)
    .map((r) => r.properties.descrizione || r.properties.tipo)
    .join("; ");
}

function motivoScarto(r, best) {
  const c = r.conteggio;
  const b = best.conteggio;
  switch (criterioDecisivo(r, best)) {
    case "blocco":
      return `Sicurezza: strada bloccata lungo il percorso (${descriviRischi(r.rischi, 4)})`;
    case "alta":
      return `Sicurezza: rischio alto lungo il percorso (${descriviRischi(r.rischi, 3)})`;
    case "media":
      return `Sicurezza: ${plurale(c.media, "rischio", "rischi")} di gravità media contro ${b.media} del consigliato (${descriviRischi(r.rischi, 2)})`;
    case "co2": {
      const d = r.properties.co2_kg - best.properties.co2_kg;
      const perc = Math.round((d / best.properties.co2_kg) * 100);
      return `Emissioni: +${d} kg di CO2 (+${perc}%) rispetto al consigliato, a parità di sicurezza`;
    }
    case "durata":
      return `Tempo: ${r.properties.durata_min - best.properties.durata_min} minuti in più, a parità di sicurezza ed emissioni`;
    case "km":
      return `Distanza: ${r.properties.km - best.properties.km} km in più, a parità degli altri criteri`;
    case "migliore":
      return "Scartato dal motore di routing";
    default:
      return "Equivalente al consigliato";
  }
}

function spiegaConsigliato(best, altri) {
  const c = best.conteggio;
  if (c.blocco || c.alta) {
    return "Attenzione: tutti i percorsi attraversano zone ad alto rischio o strade bloccate. Questo è il meno esposto: valutare di rinviare la partenza.";
  }
  const parti = [];
  if (c.media) parti.push(`${plurale(c.media, "rischio", "rischi")} di gravità media`);
  if (c.bassa) parti.push(`${plurale(c.bassa, "rischio", "rischi")} di gravità bassa`);
  const testo = parti.length
    ? `Nessun rischio alto o blocco lungo il percorso (solo ${parti.join(" e ")}).`
    : "Nessun rischio segnalato lungo il percorso.";
  if (!altri.length) return `${testo} È l'unico percorso trovato.`;
  const perche = {
    blocco: "Le alternative attraversano strade bloccate.",
    alta: "Le alternative attraversano zone ad alto rischio.",
    media: "Le alternative hanno più rischi di gravità media.",
    co2: "Tra i percorsi ugualmente sicuri è quello con meno CO2.",
    durata: "A parità di sicurezza ed emissioni è il più veloce.",
    km: "A parità degli altri criteri è il più corto.",
  }[criterioDecisivo(altri[0], best)];
  return perche ? `${testo} ${perche}` : testo;
}

// Arricchisce ogni percorso con i rischi incontrati e decide il consigliato.
// oraPartenza (ISO) serve per la finestra temporale: un rischio conta solo se
// è attivo nel momento stimato in cui il mezzo passa da lì.
// Se il motore di routing ha già indicato "consigliato" e "motivo", li rispetta.
export function valutaPercorsi(percorsi, rischiTutti, oraPartenza = null) {
  const t0 = oraPartenza ? Date.parse(oraPartenza) : null;
  const valutati = percorsi.map((p, i) => {
    const properties = { ...p.properties, id: p.properties?.id ?? `percorso-${i + 1}` };
    const percorso = preparaPercorso(routeCoords(p.geometry));
    const rischi = [];
    const nonAttivi = [];
    for (const r of rischiTutti) {
      const tratto = riskSpanOnRoute(r.geometry, percorso, CONFIG.incidentBufferKm);
      if (!tratto) continue;
      // ora di passaggio stimata, tenendo conto delle soste già fatte
      const passaggio = t0 === null || isNaN(t0)
        ? null
        : {
            da: t0 + minutiAllaFrazione(tratto.da, properties) * 60000,
            a: t0 + minutiAllaFrazione(tratto.a, properties) * 60000,
          };
      const voce = { ...r, passaggio };
      (attivoDurante(r, passaggio) ? rischi : nonAttivi).push(voce);
    }
    return { ...p, properties, rischi, nonAttivi, conteggio: riepilogoRischi(rischi) };
  });

  const giaClassificati = valutati.some((p) => p.properties.consigliato === true);
  const ordinati = giaClassificati
    ? [...valutati].sort((a, b) => (b.properties.consigliato === true) - (a.properties.consigliato === true))
    : [...valutati].sort(confronta);

  const [best, ...altri] = ordinati;
  if (!best) return [];
  best.consigliato = true;
  best.motivo = best.properties.motivo || spiegaConsigliato(best, altri);
  for (const a of altri) {
    a.consigliato = false;
    a.motivo = a.properties.motivo || motivoScarto(a, best);
  }
  return ordinati;
}
