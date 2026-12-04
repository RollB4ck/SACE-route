# Frontend della mappa (A)

Pagina web che mostra il percorso consigliato, le alternative scartate (con il motivo), le zone di rischio meteo e gli eventi di traffico. Usa [Leaflet](https://leafletjs.com/) (già incluso in `lib/leaflet`, non serve installare nulla) e lo sfondo di OpenStreetMap.

## Come avviarla

La pagina legge file GeoJSON con `fetch`, quindi va aperta tramite un piccolo server web e non con doppio clic su `index.html`. Dalla **cartella principale del repository** (non da `frontend/`, altrimenti `../data/mock` non è raggiungibile):

```bash
python3 -m http.server 8000
```

Poi aprire <http://localhost:8000/frontend/>.

In alternativa, in VS Code: estensione *Live Server* avviata dalla cartella principale.

## Serve scaricare OpenStreetMap?

**No.** Per il frontend basta usare i tile pubblici `tile.openstreetmap.org`, che vanno bene per un prototipo a basso traffico purché resti visibile l'attribuzione (già presente in basso a destra).

Il file `italy-latest.osm.pbf` e il tile server descritti in `/openstreetmap_tile_server` servono solo se:
- si vuole uno sfondo mappa ospitato in locale (demo offline o tanto traffico). In quel caso basta cambiare `tiles.url` in `js/config.js` in `http://localhost:8080/tile/{z}/{x}/{y}.png`;
- il motore di routing (openrouteservice / GraphHopper in locale) ha bisogno del grafo stradale. Questo però riguarda chi fa il routing, non A.

## Struttura

```
frontend/
  index.html       pagina: form, pannello risultati, mappa
  css/style.css    stile
  js/config.js     URL delle sorgenti, sfondo mappa, veicoli, colori della gravità
  js/data.js       caricamento dati, percorsi di esempio, scelta del consigliato
  js/geo.js        geometria: quali rischi tocca un percorso
  js/app.js        disegno della mappa, legenda, filtri, form
  lib/leaflet/     Leaflet 1.9.4 (licenza BSD-2)
data/mock/
  meteo.geojson      zone meteo di esempio (formato del modulo B)
  incidenti.geojson  eventi di traffico di esempio (formato del modulo C)
  percorsi.geojson   tre percorsi Milano → Roma (formato proposto per il routing)
```

## Cosa fa

- Form con partenza, destinazione, data e ora, tipo di veicolo e tipo di carico.
- Percorso consigliato in blu, alternative tratteggiate in grigio. Cliccando una linea o una scheda compare il motivo della scelta o dello scarto.
- Zone meteo colorate per gravità; incidenti, code, cantieri e chiusure come icone cliccabili (i tratti lineari sono disegnati anche come linea colorata).
- Una scheda per percorso con km, tempo stimato, CO2 stimata, numero di rischi e l'elenco dei rischi (cliccando un rischio la mappa ci si sposta).
- Legenda e filtri: mostrare o nascondere zone meteo, eventi di traffico, alternative e singoli livelli di gravità.

### Scelta del percorso

Se il motore di routing non indica il consigliato, la pagina lo calcola da sola con le priorità del README principale:

1. meno blocchi, poi meno rischi `alta`, poi meno rischi `media` (i rischi `bassa` sono solo informativi);
2. meno CO2;
3. meno tempo, poi meno km.

Un rischio "tocca" un percorso se la zona meteo lo interseca, oppure se l'evento di traffico è entro 1,5 km (`incidentBufferKm` in `config.js`).

## Collegare i dati veri

Tutto si fa in `js/config.js`:

| Cosa | Chiave | Ora |
|------|--------|-----|
| Meteo (B) | `sources.meteo` | `../data/mock/meteo.geojson` |
| Incidenti (C) | `sources.incidenti` | `../data/mock/incidenti.geojson` |
| Routing | `routingEndpoint` | `null` = usa `data/mock/percorsi.geojson` |

Se una sorgente non risponde la pagina mostra un avviso e continua a funzionare con le altre.

### Formato proposto per il motore di routing

Da concordare con chi farà il routing. Il frontend invia una `POST` JSON:

```json
{
  "partenza": "Milano",
  "destinazione": "Roma",
  "veicolo": "autoarticolato",
  "carico": "generico",
  "ora_partenza": "2026-12-04T08:00:00.000Z"
}
```

`veicolo`: `furgone` | `rigido_medio` | `rigido_pesante` | `autoarticolato`
`carico`: `generico` | `deperibile` | `pericoloso` | `fragile`

E si aspetta una `FeatureCollection` di `LineString`, una per percorso:

```json
{
  "type": "Feature",
  "geometry": { "type": "LineString", "coordinates": [[9.19, 45.46], [12.50, 41.90]] },
  "properties": {
    "id": "tirrenica",
    "nome": "A7 / A12 / Aurelia",
    "km": 652,
    "durata_min": 455,
    "co2_kg": 595,
    "consigliato": true,
    "motivo": "Testo opzionale mostrato all'utente"
  }
}
```

`consigliato` e `motivo` sono facoltativi: se mancano li calcola il frontend.

In modalità esempio la CO2 dei percorsi viene riscalata in base al veicolo e al carico con fattori **indicativi** (`VEICOLI` e `CARICHI` in `config.js`). I fattori ufficiali (ISPRA / EEA) li applicherà il motore di routing.

## Dati di esempio

Lo scenario Milano → Roma mostra le priorità in azione:

- **A1**: la più corta e con meno CO2, ma attraversa l'allerta neve e ghiaccio (gravità alta) sull'Appennino, quindi viene **scartata per sicurezza**;
- **Tirrenica**: solo un cantiere a gravità bassa, quindi è il **percorso consigliato**;
- **Adriatica**: sicura quanto la Tirrenica ma con più CO2, quindi viene **scartata per emissioni**.

Le geometrie sono approssimate (pochi punti lungo le autostrade) e le date sono di dicembre 2026.
