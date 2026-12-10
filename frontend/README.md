# Frontend della mappa (A)

Pagina web che calcola e mostra il percorso più sicuro e meno inquinante tra due località italiane qualsiasi. Sulla mappa ci sono il percorso consigliato, le alternative scartate (con il motivo), le zone di rischio meteo e gli eventi di traffico.

Usa [Leaflet](https://leafletjs.com/) (già incluso in `lib/leaflet`, non serve installare nulla), lo sfondo di OpenStreetMap, [Nominatim](https://nominatim.org/) per trovare le località e [OSRM](https://project-osrm.org/) per calcolare le strade.

## Come avviarla

**Online** non serve nulla: https://rollb4ck.github.io/SACE-route/ (pubblicata da GitHub Actions, vedi il README principale).

In locale la pagina legge file GeoJSON con `fetch`, quindi va aperta tramite un piccolo server web e non con doppio clic su `index.html`. Dalla cartella principale del repository:

```bash
python3 frontend/avvia_server.py
```

Su Windows il comando può essere `python` o `py` al posto di `python3`.

Lo script apre da solo il browser su <http://localhost:8000/frontend/>; per fermarlo si preme `Ctrl+C`. Rispetto a `python3 -m http.server`:
- **genera i dati di meteo e traffico** in `data/live/` con gli script dei moduli B e C, all'avvio e poi ogni 30 minuti se hanno più di 3 ore (la prima volta servono una ventina di secondi per scaricare i tracciati delle autostrade);
- dice al browser di **non tenere in cache** i file, quindi dopo ogni aggiornamento del codice basta ricaricare la pagina;
- serve sempre la cartella giusta, da qualunque cartella venga lanciato;
- se la porta 8000 è occupata usa la successiva.

Opzioni: `--porta 8001` per scegliere la porta, `--no-browser` per non aprire il browser, `--no-dati` per non generare meteo e traffico.

Se una volta si è aperta la pagina con un altro server, il browser può avere ancora in cache i file vecchi. In quel caso serve un'ultima ricarica forzata (`Ctrl+F5`, su Mac `Cmd+Shift+R`) oppure una finestra in incognito.

In alternativa funzionano anche `python3 -m http.server 8000` dalla cartella principale o l'estensione *Live Server* di VS Code, ma con il problema della cache e lanciando prima a mano `python3 meteo/genera_meteo.py` e `python3 incidenti/genera_incidenti.py`.

## Serve scaricare OpenStreetMap?

**No.** Lo sfondo arriva come immagini (tile) da `tile.openstreetmap.org`, le località da Nominatim e i percorsi da OSRM: sono tutti servizi pubblici gratuiti e senza chiave. Vanno bene per un prototipo a basso traffico, purché resti visibile l'attribuzione (già presente in basso a destra).

Il file `italy-latest.osm.pbf` e il tile server descritti in `/openstreetmap_tile_server` servono solo per uno sfondo ospitato in locale (demo offline o tanto traffico: basta cambiare `tiles.url` in `js/config.js`) oppure per il motore di routing del progetto.

## Come si usa

1. Scrivi **partenza** e **destinazione**: una città, un indirizzo ("Via Roma 1, Torino") o delle coordinate ("45.46, 9.19"). Sotto il campo compare la località trovata.
2. Scegli **data e ora di partenza**, **veicolo** e **tipo di carico**.
3. **Calcolo del percorso**:
   - *Strade reali (OSRM)*: percorsi veri tra due punti qualsiasi d'Italia, con fino a 3 alternative;
   - *Scenario dimostrativo Milano → Roma*: tre percorsi preparati a mano, funziona anche senza OSRM. È utile per mostrare le priorità.
4. Premi **Calcola percorso**.

Puoi anche scegliere i punti **con il tasto destro sulla mappa** (pressione lunga su telefono) e **trascinare i segnaposto A e B**.

Dai risultati puoi stampare un **report PDF** (pulsante "Report PDF", poi "Salva come PDF" nella finestra di stampa) o scaricare i dati in **JSON**: servono come documentazione delle emissioni ai fini ESG.

## Cosa mostra

- Percorso consigliato in blu, alternative tratteggiate in grigio. Cliccando una linea o una scheda compare il motivo della scelta o dello scarto.
- Zone meteo colorate per gravità. Incidenti, code, cantieri e chiusure sono icone cliccabili; i tratti lineari sono disegnati anche come linea colorata.
- I rischi **non attivi durante il viaggio** (già scaduti o non ancora iniziati) sono disegnati tenui e tratteggiati.
- Una scheda per percorso con km, tempo stimato, CO2 stimata, numero di rischi e l'elenco dei rischi con l'**ora di passaggio prevista** (cliccando un rischio la mappa ci si sposta).
- Legenda e filtri: zone meteo, eventi di traffico, alternative, rischi non attivi e singoli livelli di gravità. Sul telefono la legenda parte chiusa.
- I rischi vengono **riletti ogni 5 minuti**. Se cambia il percorso consigliato compare un avviso. Se una fonte non risponde restano i dati precedenti, con un avviso che non sparisce finché la fonte non torna.

## Come viene scelto il percorso

Se il motore di routing non indica il consigliato, lo calcola la pagina (`valutaPercorsi` in `js/data.js`):

1. **Quali rischi tocca ogni percorso**: una zona meteo conta se il percorso la attraversa, un evento di traffico se è entro 1,5 km (`incidentBufferKm`).
2. **Finestra temporale**: per ogni rischio si stima l'ora in cui il mezzo passa da lì: partenza + tempo di guida fino a quel punto + pause e riposi già fatti (`minutiAllaFrazione`). Il rischio conta solo se in quel momento è attivo (`inizio` ≤ passaggio ≤ `fine`).
3. **Ordine**: meno blocchi, poi meno rischi `alta`, poi meno rischi `media` (i rischi `bassa` sono solo informativi), poi meno CO2, poi meno tempo, poi meno km.
4. Il primo è il consigliato. Per gli altri il motivo dello scarto è il primo criterio su cui perdono.

### Tempi e CO2 con OSRM

Il server pubblico di OSRM calcola i tempi per un'**auto**. Per i mezzi pesanti la pagina li corregge:
- tempo di guida almeno pari a km ÷ velocità media del veicolo (70-75 km/h, vedi `VEICOLI` in `config.js`);
- soste obbligatorie dell'autista (Reg. CE 561/2006, semplificato): 45' ogni 4h30 di guida, 11 h di riposo dopo 10 h di guida.

CO2 = km × fattore del veicolo × (1 + extra del carico). I fattori sono **indicativi**: quelli ufficiali (ISPRA / EEA) li applicherà il motore di routing del progetto.

**Limiti di OSRM** (motivo per cui resta un motore provvisorio): non conosce i divieti per i mezzi pesanti (altezza, peso, ZTL, divieti festivi), non sa evitare le zone di rischio e per tragitti lunghi spesso dà solo 1 o 2 alternative.

## Dati di meteo e traffico

La pagina legge `data/live/meteo.geojson` e `data/live/incidenti.geojson`, prodotti dagli script dei moduli B e C ([meteo/](../meteo/README.md), [incidenti/](../incidenti/README.md)). Per ora sono **dati simulati** con orari relativi al momento della generazione, quindi la data di partenza proposta è adesso. Finché `datiSimulati` è `true` in `config.js` (o un file contiene `"simulato": true`) la pagina mostra il bollino «Dati simulati» e il report lo dichiara.

Sotto la legenda la pagina indica quando i dati sono stati generati. Se hanno più di 12 ore (`datiVecchiOre`) compare un avviso: vuol dire che gli script non stanno girando.

Nei dati simulati la neve sul valico appenninico della A1 è sempre attiva: lo «Scenario dimostrativo Milano → Roma» scarta quindi sempre la A1 e consiglia la Tirrenica. Un test controlla questa storia sui dati appena generati, e il simulatore è stato provato su 400 turni diversi.

### Dati fissi di `data/mock/`

Restano per i test automatici e per lo scenario dimostrativo (`percorsi.geojson`). I rischi di `data/mock/` valgono tra il 4 e il 6 dicembre 2026 e mostrano l'effetto della finestra temporale:

| Partenza | A1 | Tirrenica | Adriatica |
|---|---|---|---|
| 4/12 ore 8:00 | scartata: neve sul valico (alta) | **consigliata** | scartata: +70 kg CO2 |
| 6/12 ore 8:00 | scartata: si passa sul valico verso le 11:10, l'allerta finisce alle 12 | **consigliata** | scartata: CO2 |
| 6/12 ore 10:00 | **consigliata**: si passa sul valico verso le 13:10, l'allerta è finita | scartata: CO2 | scartata: CO2 |

`percorsi.geojson` è scritto a mano: non lo genera nessun programma. Le geometrie sono pochi punti lungo le autostrade, quindi con le strade reali di OSRM alcuni incidenti di esempio possono risultare a più di 1,5 km dalla strada. Km e CO2 sono stime plausibili.

Per ogni percorso il file contiene anche `durata_auto_min`, il tempo di un'auto (quello che darebbe OSRM). Da questo la pagina ricalcola tempi e soste per il veicolo scelto con le stesse regole usate per OSRM. I valori `durata_min`, `guida_min`, `soste_min` e `co2_kg` scritti nel file sono quelli dell'autoarticolato. Con un autoarticolato l'Adriatica (10h15' di guida) richiede un riposo notturno di 11 ore.

## Struttura

```
frontend/
  index.html          pagina: form, pannello risultati, mappa, report di stampa
  css/style.css       stile (anche quello di stampa del report)
  js/config.js        tutte le impostazioni: sorgenti, servizi, veicoli, colori
  js/geo.js           geometria: quali rischi tocca un percorso e in che punto
  js/data.js          dati, geocoding, routing, tempi, CO2, scelta del consigliato
  js/app.js           disegno della mappa, schede, legenda, filtri, form, report
  lib/leaflet/        Leaflet 1.9.4 (licenza BSD-2)
  tests/              test automatici della logica
  package.json        serve solo per lanciare i test
  avvia_server.py     server locale senza cache per provare la pagina
data/mock/
  meteo.geojson       zone meteo fisse per i test (formato del modulo B)
  incidenti.geojson   eventi di traffico fissi per i test (formato del modulo C)
  percorsi.geojson    tre percorsi Milano → Roma (formato proposto per il routing)
data/live/            meteo e traffico generati da B e C (non salvati nel repository)
```

## Test

Servono solo Node.js 20 o successivo, nessuna installazione. Dalla cartella `frontend`:

```bash
npm test
```

I test controllano la geometria, la validazione dei dati, la scelta del percorso nello scenario dimostrativo (anche con la finestra temporale), tempi, CO2 e la conversione della risposta di OSRM. `tests/dati_live.test.js` controlla anche i file di `data/live/`, se ci sono: formato comune e storia della demo. Rilanciateli ogni volta che cambiate la logica o il formato dei dati. Su GitHub li lancia il workflow prima di ogni pubblicazione.

## Collegare i dati veri

Tutto si fa in `js/config.js`:

| Cosa | Chiave | Ora |
|------|--------|-----|
| Meteo (B) | `sources.meteo` | `../data/live/meteo.geojson` |
| Incidenti (C) | `sources.incidenti` | `../data/live/incidenti.geojson` |
| Dati veri | `datiSimulati` | `true`: mettere `false` quando B e C leggono le fonti vere |
| Routing del progetto | `routing.progettoUrl` | `null`: quando c'è, compare la voce nel form |
| Modalità iniziale | `routing.modalita` | `"osrm"` |

Gli elementi dei GeoJSON con gravità sconosciuta, geometria mancante, coordinate fuori dall'Italia (di solito latitudine e longitudine invertite) o date non valide vengono scartati con un avviso (i dettagli sono nella console del browser).

### Formato proposto per il motore di routing del progetto

Da concordare con chi farà il routing. Il frontend invia una `POST` JSON:

```json
{
  "partenza": { "testo": "Milano", "nome": "Milano, Lombardia, Italia", "lat": 45.4642, "lon": 9.19 },
  "destinazione": { "testo": "Roma", "nome": "Roma, Roma Capitale, Lazio, Italia", "lat": 41.8933, "lon": 12.4829 },
  "veicolo": "autoarticolato",
  "carico": "generico",
  "ora_partenza": "2026-12-04T07:00:00.000Z"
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
    "inquinanti": { "NOx": 1.2, "PM10": 0.04 },
    "consigliato": true,
    "motivo": "Testo opzionale mostrato all'utente"
  }
}
```

Sono facoltativi:
- `inquinanti` (in kg, mostrati nella scheda);
- `guida_min` / `soste_min`;
- `consigliato` e `motivo`: se mancano li calcola il frontend.
