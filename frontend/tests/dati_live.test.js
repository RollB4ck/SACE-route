// Controlla i file prodotti dai generatori di meteo e traffico (data/live/), se ci sono.
// Su GitHub il workflow li genera prima di lanciare i test; in locale basta
// lanciare frontend/avvia_server.py oppure i due script una volta.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { validaRischi, valutaPercorsi, percorsiEsempio } from "../js/data.js";

const percorso = (file) => new URL(`../../data/${file}`, import.meta.url);
const presenti = existsSync(percorso("live/meteo.geojson")) && existsSync(percorso("live/incidenti.geojson"));
const salta = presenti ? false : "data/live non c'è: lanciare prima meteo/genera_meteo.py e incidenti/genera_incidenti.py";
const leggi = (file) => JSON.parse(readFileSync(percorso(file)));

test("dati live: formato comune, nessun elemento scartato", { skip: salta }, () => {
  for (const kind of ["meteo", "incidenti"]) {
    const data = leggi(`live/${kind}.geojson`);
    assert.equal(data.type, "FeatureCollection");
    assert.ok(Date.parse(data.generato_il), `${kind}: generato_il mancante`);
    const { features, scartati } = validaRischi(data, kind);
    assert.deepEqual(scartati, [], kind);
    assert.ok(features.length > 0, `${kind}: nessun rischio`);
    for (const f of features) {
      for (const campo of ["fonte", "categoria", "tipo", "gravita", "inizio", "fine", "descrizione"]) {
        assert.ok(f.properties[campo], `${kind} ${f.id}: manca ${campo}`);
      }
    }
  }
});

test("dati live: la demo Milano → Roma scarta la A1 per la neve", { skip: salta }, () => {
  const meteo = leggi("live/meteo.geojson");
  const rischi = [
    ...validaRischi(meteo, "meteo").features,
    ...validaRischi(leggi("live/incidenti.geojson"), "incidenti").features,
  ];
  const percorsi = percorsiEsempio(leggi("mock/percorsi.geojson"), { veicolo: "autoarticolato", carico: "generico" });
  const valutati = valutaPercorsi(percorsi, rischi, meteo.generato_il);
  const a1 = valutati.find((p) => p.properties.id === "a1");
  assert.notEqual(valutati[0].properties.id, "a1");
  assert.ok(a1.rischi.some((r) => r.id === "meteo-appennino-a1"), "la neve sulla A1 deve essere attiva al passaggio");
  assert.equal(valutati[0].conteggio.blocco + valutati[0].conteggio.alta, 0, "il consigliato non deve avere rischi alti");
});
