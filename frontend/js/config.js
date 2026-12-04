// Configurazione del frontend SACE Route.
// Quando i moduli B, C e il motore di routing saranno pronti basta cambiare
// gli URL qui sotto: il resto del codice non va toccato.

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

  // Sorgenti dati (GeoJSON nel formato comune, vedi README principale).
  // I percorsi relativi partono da /frontend/index.html.
  sources: {
    meteo: "../data/mock/meteo.geojson",
    incidenti: "../data/mock/incidenti.geojson",
  },

  // Motore di routing. Finché è null il frontend usa i percorsi di esempio
  // (../data/mock/percorsi.geojson) e ricalcola la CO2 con i fattori qui sotto.
  // Quando sarà pronto: es. "http://localhost:5000/route"
  // (vedi frontend/README.md per i parametri inviati e la risposta attesa).
  routingEndpoint: null,
  mockRoutes: "../data/mock/percorsi.geojson",

  // Distanza (km) entro cui un incidente puntuale o lineare
  // viene considerato "sul percorso".
  incidentBufferKm: 1.5,
};

// Tipi di veicolo. kgCo2PerKm sono valori INDICATIVI (diesel Euro VI, carico medio)
// usati solo in modalità dati di esempio: i fattori ufficiali (ISPRA / EEA)
// li applicherà il motore di routing.
export const VEICOLI = {
  furgone: { label: "Furgone (< 3,5 t)", kgCo2PerKm: 0.25 },
  rigido_medio: { label: "Camion rigido 7,5-12 t", kgCo2PerKm: 0.55 },
  rigido_pesante: { label: "Camion rigido > 12 t", kgCo2PerKm: 0.75 },
  autoarticolato: { label: "Autoarticolato 40 t", kgCo2PerKm: 0.93 },
};

// Veicolo a cui si riferiscono i valori co2_kg dei percorsi di esempio.
export const VEICOLO_MOCK = "autoarticolato";

export const CARICHI = {
  generico: { label: "Merce generica", co2Extra: 0 },
  deperibile: { label: "Deperibile (refrigerato)", co2Extra: 0.12 },
  pericoloso: { label: "Merce pericolosa (ADR)", co2Extra: 0 },
  fragile: { label: "Fragile / alto valore", co2Extra: 0 },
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
