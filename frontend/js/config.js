// Configurazione del frontend SACE Route.
// Quando i moduli B, C e il motore di routing saranno pronti basta cambiare
// i valori qui sotto: il resto del codice non va toccato.

export const CONFIG = {
  // Sfondo della mappa. I tile pubblici di OpenStreetMap vanno bene per un
  // prototipo (poco traffico, attribuzione visibile). Se si avvia il tile
  // server locale (vedi /openstreetmap_tile_server) usare:
  //   url: "http://localhost:8080/tile/{z}/{x}/{y}.png"
  tiles: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },

  // Vista iniziale: Italia
  center: [42.5, 12.5],
  zoom: 6,

  // Sorgenti dei rischi (GeoJSON nel formato comune, vedi README principale).
  // I percorsi relativi partono da /frontend/index.html.
  // data/live/ è scritta dagli script dei moduli B (meteo/genera_meteo.py) e
  // C (incidenti/genera_incidenti.py): in locale li lancia avvia_server.py, su
  // GitHub Pages il workflow ogni 3 ore. data/mock/ resta per i test.
  sources: {
    meteo: "../data/live/meteo.geojson",
    incidenti: "../data/live/incidenti.geojson",
  },

  // true finché B e C producono dati simulati: la pagina lo dichiara con un
  // bollino e nel report. Mettere false quando leggeranno le fonti vere.
  datiSimulati: true,
  // Oltre quest'età (dal campo generato_il dei file) i dati sono segnalati
  // come vecchi: vuol dire che gli script di B e C non stanno girando.
  datiVecchiOre: 12,

  // Ogni quanti minuti rileggere meteo e incidenti.
  aggiornamentoMinuti: 5,

  routing: {
    // Modalità proposta all'apertura: "osrm" | "esempio" | "progetto"
    modalita: "osrm",
    // OSRM: servizio pubblico gratuito, senza chiave. Calcola strade reali tra
    // due punti qualsiasi, ma con il profilo AUTO e senza evitare zone: è un
    // motore provvisorio finché non è pronto quello del progetto.
    osrmUrl: "https://router.project-osrm.org/route/v1/driving",
    alternative: 3,
    // Motore di routing del progetto (openrouteservice / GraphHopper + CO2).
    // Quando sarà pronto: es. "http://localhost:5000/route". Vedi frontend/README.md.
    progettoUrl: null,
    // Scenario di esempio Milano -> Roma, utilizzabile anche offline.
    esempio: "../data/mock/percorsi.geojson",
  },

  // Geocoding: da nome di città / indirizzo a coordinate (Nominatim, OpenStreetMap).
  // Regole d'uso: al massimo 1 richiesta al secondo, niente ricerche "mentre si scrive".
  geocoding: {
    url: "https://nominatim.openstreetmap.org/search",
    paese: "it",
    intervalloMs: 1100,
  },

  // Distanza (km) entro cui un incidente puntuale o lineare
  // viene considerato "sul percorso".
  incidentBufferKm: 1.5,
};

// Tipi di veicolo.
// - kgCo2PerKm: valori INDICATIVI (diesel Euro VI, carico medio). I fattori
//   ufficiali (ISPRA / EEA) li applicherà il motore di routing del progetto.
// - velocitaMediaKmh: OSRM dà i tempi di un'auto; per i mezzi pesanti (limite
//   80 km/h in autostrada) il tempo di guida è almeno km / velocità media.
// - tempiGuida: si applicano le soste obbligatorie del Reg. CE 561/2006.
export const VEICOLI = {
  furgone: { label: "Furgone (< 3,5 t)", kgCo2PerKm: 0.25, velocitaMediaKmh: null, tempiGuida: false },
  rigido_medio: { label: "Camion rigido 7,5-12 t", kgCo2PerKm: 0.55, velocitaMediaKmh: 75, tempiGuida: true },
  rigido_pesante: { label: "Camion rigido > 12 t", kgCo2PerKm: 0.75, velocitaMediaKmh: 72, tempiGuida: true },
  autoarticolato: { label: "Autoarticolato 40 t", kgCo2PerKm: 0.93, velocitaMediaKmh: 70, tempiGuida: true },
};

// Veicolo a cui si riferiscono i valori co2_kg dei percorsi di esempio.
export const VEICOLO_MOCK = "autoarticolato";

export const CARICHI = {
  generico: { label: "Merce generica", co2Extra: 0 },
  deperibile: { label: "Deperibile (refrigerato)", co2Extra: 0.12 },
  pericoloso: { label: "Merce pericolosa (ADR)", co2Extra: 0 },
  fragile: { label: "Fragile / alto valore", co2Extra: 0 },
};

// Soste obbligatorie dell'autista (Reg. CE 561/2006, versione semplificata).
export const TEMPI_GUIDA = {
  guidaContinuaMin: 270, // 4 h 30 di guida...
  pausaMin: 45, // ...poi 45 minuti di pausa
  guidaGiornalieraMin: 600, // 9 h di guida al giorno, estendibili a 10 h due volte a settimana...
  riposoGiornalieroMin: 660, // ...poi 11 ore di riposo
};

// Gravità: ordine e colori (usati per zone, icone e legenda).
export const GRAVITA = {
  bassa: { rank: 1, label: "Bassa", color: "#e6b800" },
  media: { rank: 2, label: "Media", color: "#f08c00" },
  alta: { rank: 3, label: "Alta", color: "#d9480f" },
  blocco: { rank: 4, label: "Blocco", color: "#7a0c2e" },
};

// Icone per i tipi di evento di traffico (modulo C).
export const TIPI_INCIDENTE = {
  incidente: { label: "Incidente", icon: "!" },
  chiusura: { label: "Chiusura", icon: "✕" },
  cantiere: { label: "Cantiere", icon: "⚒" },
  coda: { label: "Coda", icon: "≡" },
  rallentamento: { label: "Rallentamento", icon: "≈" },
  altro: { label: "Altro evento", icon: "?" },
};

// Nomi leggibili per i tipi meteo (modulo B). Tipi sconosciuti vengono
// mostrati così come arrivano.
export const TIPI_METEO = {
  allerta_idrogeologica: "Allerta idrogeologica",
  allerta_idraulica: "Allerta idraulica",
  neve_ghiaccio: "Neve e ghiaccio",
  nebbia: "Nebbia",
  vento_forte: "Vento forte",
  pioggia_intensa: "Pioggia intensa",
  temporale: "Temporale",
};

export const MODALITA = {
  osrm: "Strade reali, qualsiasi località (OSRM)",
  esempio: "Scenario dimostrativo Milano → Roma",
  progetto: "Motore di routing SACE Route",
};
