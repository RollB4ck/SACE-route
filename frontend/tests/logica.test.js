// Test della logica del frontend (nessuna installazione richiesta).
// Dalla cartella frontend:  npm test   oppure   node --test "tests/*.test.js"

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { pointLineKm, preparaPercorso, riskSpanOnRoute } from "../js/geo.js";
import {
  validaRischi,
  valutaPercorsi,
  stimaTempi,
  stimaCo2,
  osrmToFeatures,
  parseCoordinate,
  attivoDurante,
  minutiAllaFrazione,
  percorsiEsempio,
} from "../js/data.js";

const mock = (file) => JSON.parse(readFileSync(new URL(`../../data/mock/${file}`, import.meta.url)));
const rischiMock = () => [
  ...validaRischi(mock("meteo.geojson"), "meteo").features,
  ...validaRischi(mock("incidenti.geojson"), "incidenti").features,
];
const percorsiMock = () => percorsiEsempio(mock("percorsi.geojson"), { veicolo: "autoarticolato", carico: "generico" });
const ordine = (valutati) => valutati.map((p) => p.properties.id);

/* ---------- geometria ---------- */

test("distanza punto-linea: 1 km a nord di un segmento", () => {
  const d = pointLineKm([12.5, 42 + 1 / 111.32], [[12.4, 42], [12.6, 42]]);
  assert.ok(Math.abs(d - 1) < 0.01, `distanza ${d}`);
});

test("zona attraversata a metà percorso: tratto giusto", () => {
  const percorso = preparaPercorso([[0, 0], [0.5, 0], [1, 0], [1.5, 0], [2, 0]]);
  const zona = { type: "Polygon", coordinates: [[[0.9, -0.1], [1.1, -0.1], [1.1, 0.1], [0.9, 0.1], [0.9, -0.1]]] };
  const tratto = riskSpanOnRoute(zona, percorso, 1.5);
  assert.ok(tratto, "la zona deve toccare il percorso");
  assert.ok(Math.abs(tratto.da - 0.25) < 1e-9 && Math.abs(tratto.a - 0.75) < 1e-9, JSON.stringify(tratto));
});

test("zona attraversata senza punti del percorso al suo interno", () => {
  const percorso = preparaPercorso([[0, 0], [2, 0]]);
  const zona = { type: "Polygon", coordinates: [[[0.9, -0.1], [1.1, -0.1], [1.1, 0.1], [0.9, 0.1], [0.9, -0.1]]] };
  assert.ok(riskSpanOnRoute(zona, percorso, 1.5));
});

test("incidente lontano: non tocca il percorso", () => {
  const percorso = preparaPercorso([[9.19, 45.46], [9.5, 45.31]]);
  assert.equal(riskSpanOnRoute({ type: "Point", coordinates: [9.27, 45.52] }, percorso, 1.5), null);
});

/* ---------- validazione ---------- */

test("validazione: scarta gli elementi non validi", () => {
  const data = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", geometry: { type: "Point", coordinates: [12, 42] }, properties: { gravita: "alta" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [12, 42] }, properties: { gravita: "altissima" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [12, 42] }, properties: { gravita: "toString" } },
      { type: "Feature", geometry: null, properties: { gravita: "bassa" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [12, 42] }, properties: { gravita: "media", fine: "domani" } },
    ],
  };
  const { features, scartati } = validaRischi(data, "incidenti");
  assert.equal(features.length, 1);
  assert.equal(scartati.length, 4);
  assert.equal(features[0].properties.categoria, "incidente");
});

test("validazione: scarta le coordinate fuori dall'Italia (lat e lon invertite)", () => {
  const punto = (coordinates) => ({ type: "Feature", geometry: { type: "Point", coordinates }, properties: { gravita: "media" } });
  const linea = { type: "Feature", geometry: { type: "LineString", coordinates: [[9.19, 45.46], [45.9, 9.3]] }, properties: { gravita: "alta" } };
  const { features, scartati } = validaRischi({ features: [punto([9.19, 45.46]), punto([45.46, 9.19]), linea] }, "incidenti");
  assert.equal(features.length, 1);
  assert.equal(scartati.length, 2);
  assert.match(scartati[0], /fuori dall'Italia/);
});

test("i dati di esempio sono tutti validi", () => {
  assert.equal(validaRischi(mock("meteo.geojson"), "meteo").scartati.length, 0);
  assert.equal(validaRischi(mock("incidenti.geojson"), "incidenti").scartati.length, 0);
});

/* ---------- scelta del percorso (scenario Milano -> Roma) ---------- */

test("senza ora di partenza: Tirrenica, poi Adriatica (CO2), A1 scartata per sicurezza", () => {
  const v = valutaPercorsi(percorsiMock(), rischiMock());
  assert.deepEqual(ordine(v), ["tirrenica", "adriatica", "a1"]);
  assert.match(v[1].motivo, /^Emissioni: \+70 kg/);
  assert.match(v[2].motivo, /^Sicurezza: rischio alto/);
});

test("partenza 4/12 ore 8: la neve sul valico è attiva al passaggio", () => {
  const v = valutaPercorsi(percorsiMock(), rischiMock(), "2026-12-04T08:00:00+01:00");
  assert.equal(v[0].properties.id, "tirrenica");
  const a1 = v.find((p) => p.properties.id === "a1");
  assert.ok(a1.rischi.some((r) => r.properties.tipo === "neve_ghiaccio"));
});

test("partenza 6/12 ore 10: al passaggio l'allerta neve è finita, vince la A1", () => {
  const v = valutaPercorsi(percorsiMock(), rischiMock(), "2026-12-06T10:00:00+01:00");
  assert.equal(v[0].properties.id, "a1");
  assert.equal(v[0].rischi.length, 0);
  assert.equal(v[0].nonAttivi.length, 2);
});

test("partenza 6/12 ore 8: si passa sul valico prima delle 12, A1 ancora scartata", () => {
  const v = valutaPercorsi(percorsiMock(), rischiMock(), "2026-12-06T08:00:00+01:00");
  assert.equal(v.at(-1).properties.id, "a1");
});

test("se il routing indica il consigliato, viene rispettato", () => {
  const percorsi = percorsiMock().map((f) => ({
    ...f,
    properties: { ...f.properties, consigliato: f.properties.id === "adriatica" },
  }));
  const v = valutaPercorsi(percorsi, rischiMock());
  assert.equal(v[0].properties.id, "adriatica");
});

test("finestra temporale: rischio senza date sempre attivo", () => {
  assert.ok(attivoDurante({ properties: {} }, { da: 0, a: 1 }));
  assert.ok(!attivoDurante({ properties: { fine: "2026-01-01T00:00:00Z" } }, { da: Date.parse("2026-02-01"), a: Date.parse("2026-02-02") }));
});

/* ---------- tempi, CO2, OSRM, coordinate ---------- */

test("tempi: autoarticolato più lento dell'auto e con pausa di 45'", () => {
  const t = stimaTempi(575, 345, "autoarticolato");
  assert.equal(Math.round(t.guida), 493); // 575 km / 70 km/h
  assert.equal(t.soste, 45);
  const furgone = stimaTempi(575, 345, "furgone");
  assert.deepEqual(furgone, { durata: 345, guida: 345, soste: 0 });
});

test("tempi: 9h20' di guida, due pause e nessun riposo giornaliero", () => {
  const t = stimaTempi(652, 400, "autoarticolato"); // ~9,3 h di guida
  assert.equal(t.soste, 2 * 45);
});

test("tempi: oltre 10 ore di guida serve il riposo giornaliero", () => {
  const t = stimaTempi(1300, 780, "autoarticolato"); // ~18,6 h: giornate da 10 h e 8,6 h
  assert.equal(t.soste, 2 * 45 + 660 + 1 * 45);
});

test("CO2: km x fattore veicolo x carico", () => {
  assert.equal(stimaCo2(100, "autoarticolato", "generico"), 93);
  assert.equal(stimaCo2(100, "autoarticolato", "deperibile"), 104);
});

test("conversione della risposta OSRM", () => {
  const risposta = {
    code: "Ok",
    routes: [
      { distance: 575000, duration: 20700, legs: [{ summary: "A1, A1dir" }], geometry: { type: "LineString", coordinates: [[9.19, 45.46], [12.5, 41.9]] } },
      { distance: 600000, duration: 21600, legs: [{ summary: "A1, A1dir" }], geometry: { type: "LineString", coordinates: [[9.19, 45.46], [12.5, 41.9]] } },
    ],
  };
  const [p1, p2] = osrmToFeatures(risposta, { veicolo: "autoarticolato", carico: "generico" });
  assert.equal(p1.properties.nome, "Via A1, A1dir");
  assert.equal(p2.properties.nome, "Via A1, A1dir (alternativa 2)");
  assert.equal(p1.properties.km, 575);
  assert.equal(p1.properties.co2_kg, 535);
  assert.equal(p1.properties.durata_min, 538);
});

test("coordinate scritte a mano", () => {
  assert.deepEqual(parseCoordinate("45.46, 9.19"), { lat: 45.46, lon: 9.19, nome: "45.46000, 9.19000" });
  assert.equal(parseCoordinate("Milano"), null);
  assert.equal(parseCoordinate("95, 9"), null);
});

/* ---------- scenario di esempio e ora di passaggio ---------- */

test("scenario di esempio: tempi coerenti con il modello del camion", () => {
  const file = mock("percorsi.geojson").features;
  const ricalcolati = percorsiMock();
  for (let i = 0; i < file.length; i++) {
    for (const campo of ["durata_min", "guida_min", "soste_min", "co2_kg"]) {
      assert.equal(ricalcolati[i].properties[campo], file[i].properties[campo], `${file[i].properties.id}.${campo}`);
    }
  }
});

test("scenario di esempio: il furgone va alla velocità dell'auto e senza soste", () => {
  const furgone = percorsiEsempio(mock("percorsi.geojson"), { veicolo: "furgone", carico: "generico" });
  assert.deepEqual(furgone.map((p) => p.properties.durata_min), [345, 400, 430]);
  assert.ok(furgone.every((p) => p.properties.soste_min === 0));
});

test("ora di passaggio: conta le pause e il riposo già fatti", () => {
  const p = { durata_min: 1365, guida_min: 615, soste_min: 750 }; // Adriatica: 2 pause + 1 riposo
  assert.equal(minutiAllaFrazione(0, p), 0);
  assert.equal(minutiAllaFrazione(1, p), 1365);
  assert.equal(minutiAllaFrazione(0.4, p), 246); // prima della prima pausa
  assert.equal(minutiAllaFrazione(0.5, p), 307.5 + 45); // dopo una pausa
  assert.equal(Math.round(minutiAllaFrazione(0.99, p)), Math.round(0.99 * 615 + 90 + 660)); // dopo il riposo notturno
  assert.equal(minutiAllaFrazione(0.5, { durata_min: 600 }), 300); // senza dati di guida: uniforme
});
