# Eventi di traffico: incidenti, code, cantieri e chiusure

`genera_incidenti.py` produce `data/live/incidenti.geojson`: gli eventi di traffico che rendono una strada pericolosa o bloccata. Usa il formato comune del progetto (vedi il README principale).

**Per ora gli eventi sono simulati, ma il percorso dei dati è quello vero.** Lo script fa gli stessi passi che farà con le fonti reali:

1. **Raccolta.** Due fonti simulate («gestore stradale» e «app di navigazione») segnalano incidenti, code, rallentamenti, cantieri e chiusure su 14 tratti autostradali reali. Le categorie sono quelle delle API di traffico, per esempio TomTom: `ACCIDENT`, `JAM`, `SLOW_TRAFFIC`, `ROADWORKS`, `ROAD_CLOSED`. Circa 3 segnalazioni su 10 arrivano da entrambe le fonti, con posizione e orari leggermente diversi.
2. **Classificazione.** Ogni segnalazione riceve tipo e gravità con le regole del progetto (tabella sotto).
3. **Deduplica.** Lo stesso evento segnalato da più fonti diventa uno solo. Vengono uniti gli eventi dello stesso tipo, a meno di 500 m l'uno dall'altro e con orari sovrapposti. Dell'evento unito si tengono tutte le fonti e la gravità più alta.
4. **Scrittura** nel formato comune. Gli eventi già finiti vengono scartati.

Ogni file lo dichiara con `"simulato": true`, e la pagina mostra il bollino «Dati simulati».

## Come si usa

Serve solo Python 3.8 o successivo, senza librerie da installare. Dalla cartella principale del repository:

```bash
python3 incidenti/genera_incidenti.py
```

Altre opzioni:

- `--senza-rete` usa solo i tracciati approssimati (vedi sotto);
- `--ogni 30` rigenera il file ogni 30 minuti invece di uscire;
- `--ora 2026-12-10T09:00:00Z --seme 1` fissa ora e seme casuale: a parità di valori i dati sono sempre identici;
- `--uscita percorso/file.geojson` scrive in un altro file.

Di solito non serve lanciarlo a mano:
- in locale lo lancia `frontend/avvia_server.py`;
- online lo lancia il workflow di GitHub Pages ogni 3 ore.

### Tracciati delle autostrade

Perché gli eventi cadano davvero sulla carreggiata, lo script chiede a OSRM (servizio pubblico, senza chiave) il tracciato di ogni tratto: una richiesta al secondo, la prima volta circa 15 secondi. I tracciati restano in `data/live/tracciati_cache.json` per 7 giorni. Su GitHub la copia è conservata tra un'esecuzione e l'altra.

Se OSRM non risponde, lo script usa un tracciato approssimato scritto a mano, fatto di pochi punti lungo l'autostrada. Il file indica quanti tracciati sono reali in `statistiche.tratti_con_tracciato_reale`.

## Regole di gravità

| Evento (categoria della fonte) | `tipo` | `gravita` |
|---|---|---|
| Strada chiusa (`ROAD_CLOSED`) | `chiusura` | `blocco` |
| Incidente con corsie chiuse (`ACCIDENT`) | `incidente` | `alta` |
| Incidente senza corsie chiuse | `incidente` | `media` |
| Coda (`JAM`) | `coda` | `media` |
| Rallentamento (`SLOW_TRAFFIC`) | `rallentamento` | `bassa` |
| Cantiere (`ROADWORKS`) | `cantiere` | `bassa` |
| Cantiere con carreggiata chiusa (chiusura notturna programmata) | `cantiere` | `blocco` |

Sono in `classifica()`. Quando arriveranno le fonti vere si possono raffinare, per esempio con la lunghezza della coda o con il ritardo stimato dalla fonte.

## Come funziona la simulazione

- I dati cambiano a **turni di 3 ore**: due esecuzioni nello stesso turno producono gli stessi eventi.
- Orari plausibili: un incidente dura 1-4 ore, una coda 1-3 ore, una chiusura 2-12 ore, un cantiere da giorni a settimane. Le chiusure notturne programmate vanno dalle 21 alle 6.
- I tratti sono lontani dai percorsi dello scenario dimostrativo Milano → Roma, tranne la A1 tra Arezzo e Orvieto.
- **Eventi fissi** dello scenario dimostrativo:
  - un cantiere sulla A12 tra Pisa e Livorno (gravità `bassa`, solo informativo);
  - una coda sulla A1 a Incisa.

## Uscita

```json
{
  "type": "FeatureCollection",
  "simulato": true,
  "generato_il": "2026-12-10T09:00:00+00:00",
  "statistiche": { "segnalazioni_ricevute": 26, "eventi_dopo_deduplica": 18, "eventi_in_corso_o_futuri": 9, "tratti_con_tracciato_reale": "14 su 14" },
  "features": [{
    "type": "Feature",
    "id": "incidente-a22-verona-bolzano-63",
    "geometry": { "type": "LineString", "coordinates": [[11.04, 45.89], "..."] },
    "properties": {
      "fonte": "simulazione: app di navigazione + gestore stradale",
      "categoria": "incidente",
      "tipo": "coda",
      "gravita": "media",
      "inizio": "2026-12-10T08:10:00+00:00",
      "fine": "2026-12-10T10:40:00+00:00",
      "descrizione": "A22 del Brennero, a 63 km da Verona in direzione Bolzano: coda di 5 km"
    }
  }]
}
```

Le geometrie sono `Point` per incidenti e rallentamenti e `LineString` per code, cantieri e chiusure. Il file viene scritto prima in un file temporaneo e poi rinominato.

## Passare ai dati veri

Si sostituisce solo la **raccolta**, cioè la parte di `genera()` che crea le `segnalazioni`. Ogni segnalazione deve avere `fonte`, `categoria_fonte`, `geometria`, `testo`, `inizio` e `fine`. Classificazione, deduplica e scrittura restano uguali. Fonti candidate:

| Fonte | Note |
|---|---|
| **TomTom Traffic Incidents API** | piano gratuito con chiave. Le categorie (`iconCategory`) corrispondono quasi una a una a quelle usate qui. Si interroga un riquadro attorno all'Italia o attorno al percorso. |
| **HERE Traffic API** | piano gratuito con chiave, dati simili a TomTom. |
| **CCISS / Viabilità Italia** | informazioni ufficiali su chiusure e cantieri, da verificare come renderle accessibili in modo automatico. |
| **Autostrade per l'Italia** | incidenti e cantieri sulla propria rete. |

Con due fonti vere la deduplica serve davvero: è la parte già pronta e testata.

Le chiavi delle API vanno in una variabile d'ambiente, per esempio `TOMTOM_API_KEY`, letta con `os.environ`, oppure in un file `.env`, già escluso da git: **mai nel codice**. Su GitHub vanno nei *Secrets* del repository (Settings → Secrets and variables → Actions) e il workflow le passa allo script con `env:`.

## Test

```bash
python3 -m unittest discover -s incidenti -v
```

I test non usano la rete. Controllano:
- le regole di gravità;
- la deduplica: lo stesso evento da due fonti diventa uno, eventi diversi restano separati;
- la geometria lungo i tratti;
- il formato comune, le coordinate in Italia e gli eventi dello scenario;
- l'uso dei tracciati approssimati senza rete e della copia locale dei tracciati.
