// Caricamento dati e scelta del percorso consigliato.

import { CONFIG, VEICOLI, VEICOLO_MOCK, CARICHI, GRAVITA } from "./config.js";
import { riskTouchesRoute, routeCoords } from "./geo.js";

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// Carica un GeoJSON di rischi. Se la sorgente non risponde restituisce una
// collezione vuota e un messaggio d'errore, così la mappa resta utilizzabile.
export async function loadRisks(kind) {
  try {
    const data = await fetchJson(CONFIG.sources[kind]);
    const features = (data.features || []).map((f, i) => ({
      ...f,
      id: f.id ?? `${kind}-${i}`,
    }));
    return { features, error: null };
  } catch (err) {
    return { features: [], error: `Dati ${kind} non disponibili (${err.message})` };
  }
}

// Chiede i percorsi al motore di routing; in sua assenza usa i dati di esempio.
// richiesta = { partenza, destinazione, veicolo, carico, ora_partenza }
export async function loadRoutes(richiesta) {
  if (CONFIG.routingEndpoint) {
    const data = await fetchJson(CONFIG.routingEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(richiesta),
    });
    return { features: data.features || [], mock: false };
  }

  const data = await fetchJson(CONFIG.mockRoutes);
  const fattore =
    (VEICOLI[richiesta.veicolo].kgCo2PerKm / VEICOLI[VEICOLO_MOCK].kgCo2PerKm) *
    (1 + CARICHI[richiesta.carico].co2Extra);
  const features = data.features.map((f) => ({
    ...f,
    properties: {
      ...f.properties,
      co2_kg: Math.round(f.properties.co2_kg * fattore),
    },
  }));
  return { features, mock: true };
}

const rank = (g) => GRAVITA[g]?.rank ?? 0;

function riepilogoRischi(rischi) {
  const conteggio = { bassa: 0, media: 0, alta: 0, blocco: 0 };
  for (const r of rischi) {
    if (r.properties.gravita in conteggio) conteggio[r.properties.gravita]++;
  }
  return conteggio;
}

// Confronto secondo le priorità del README:
// 1) sicurezza del carico (blocchi, poi rischi alti, poi medi)
// 2) CO2 stimata  3) tempo  4) distanza
function confronta(a, b) {
  const ca = a.conteggio;
  const cb = b.conteggio;
  return (
    ca.blocco - cb.blocco ||
    ca.alta - cb.alta ||
    ca.media - cb.media ||
    a.properties.co2_kg - b.properties.co2_kg ||
    a.properties.durata_min - b.properties.durata_min ||
    a.properties.km - b.properties.km
  );
}

function descriviRischi(rischi, minRank) {
  return rischi
    .filter((r) => rank(r.properties.gravita) >= minRank)
    .map((r) => r.properties.descrizione || r.properties.tipo)
    .join("; ");
}

function motivoScarto(r, best) {
  const c = r.conteggio;
  const b = best.conteggio;
  if (c.blocco > b.blocco || c.alta > b.alta) {
    const etichetta = c.blocco > b.blocco ? "strada bloccata" : "rischio alto";
    return `Sicurezza: ${etichetta} lungo il percorso (${descriviRischi(r.rischi, 3)})`;
  }
  if (c.media > b.media) {
    return `Sicurezza: ${c.media} rischi di gravità media contro ${b.media} del consigliato (${descriviRischi(r.rischi, 2)})`;
  }
  const dCo2 = r.properties.co2_kg - best.properties.co2_kg;
  if (dCo2 > 0) {
    const perc = Math.round((dCo2 / best.properties.co2_kg) * 100);
    return `Emissioni: +${dCo2} kg di CO2 (+${perc}%) rispetto al consigliato, a parità di sicurezza`;
  }
  const dMin = r.properties.durata_min - best.properties.durata_min;
  if (dMin > 0) return `Tempo: ${dMin} minuti in più, a parità di sicurezza ed emissioni`;
  return "Distanza maggiore a parità degli altri criteri";
}

function spiegaConsigliato(best, altri) {
  const c = best.conteggio;
  if (c.blocco || c.alta) {
    return "Attenzione: tutti i percorsi attraversano zone ad alto rischio. Questo è il meno esposto: valutare di rinviare la partenza.";
  }
  const parti = [];
  if (c.media) parti.push(`${c.media} rischi di gravità media`);
  if (c.bassa) parti.push(`${c.bassa} di gravità bassa`);
  const rischi = parti.length ? `solo ${parti.join(" e ")}` : "nessun rischio segnalato";
  const sicuriAlternativi = altri.filter((a) => !a.conteggio.blocco && !a.conteggio.alta && a.conteggio.media === c.media);
  const co2 = sicuriAlternativi.length
    ? " Tra i percorsi ugualmente sicuri è quello con meno CO2."
    : " È l'unico percorso senza rischi alti o blocchi.";
  return `Nessun rischio alto o blocco lungo il percorso (${rischi}).${co2}`;
}

// Arricchisce ogni percorso con i rischi incontrati e decide il consigliato.
// Se il motore di routing ha già indicato "consigliato" e "motivo", li rispetta.
export function valutaPercorsi(percorsi, rischiTutti) {
  const valutati = percorsi.map((p) => {
    const linea = routeCoords(p.geometry);
    const rischi = rischiTutti.filter((r) => riskTouchesRoute(r.geometry, linea, CONFIG.incidentBufferKm));
    return { ...p, rischi, conteggio: riepilogoRischi(rischi) };
  });

  const giaClassificati = valutati.some((p) => p.properties.consigliato === true);
  let ordinati;
  if (giaClassificati) {
    ordinati = [...valutati].sort((a, b) => (b.properties.consigliato === true) - (a.properties.consigliato === true));
  } else {
    ordinati = [...valutati].sort(confronta);
  }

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
