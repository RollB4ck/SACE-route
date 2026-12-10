# Modulo B: rischi meteo

`genera_meteo.py` produce `data/live/meteo.geojson`: le zone d'Italia in cui il meteo rende pericolosa la strada, nel formato comune del progetto (vedi il README principale).

**Per ora i dati sono simulati.** Le aree sono reali (valichi, pianure con nebbia, coste ventose, zone a rischio idrogeologico) e i rischi sono quelli tipici di dicembre. Le allerte, però, sono inventate. Ogni file lo dichiara con `"simulato": true`, e la pagina mostra il bollino «Dati simulati».

## Come si usa

Serve solo Python 3.8 o successivo, senza librerie da installare. Dalla cartella principale del repository:

```bash
python3 meteo/genera_meteo.py
```

Altre opzioni:

```bash
python3 meteo/genera_meteo.py --ogni 180
```

```bash
python3 meteo/genera_meteo.py --ora 2026-12-10T09:00:00Z --seme 1
```

- `--ogni 180` rigenera il file ogni 180 minuti invece di uscire;
- `--ora` e `--seme` fissano l'ora e il seme casuale: a parità di valori i dati sono sempre identici, utile per i test e le prove;
- `--uscita percorso/file.geojson` scrive in un altro file.

Di solito non serve lanciarlo a mano:
- in locale lo lancia `frontend/avvia_server.py`;
- online lo lancia il workflow di GitHub Pages ogni 3 ore.

## Come funziona la simulazione

- I dati cambiano a **turni di 3 ore**: due esecuzioni nello stesso turno producono le stesse zone, cambia solo `generato_il`. Così la mappa non "salta" a ogni ricarica.
- **Zona fissa**: la neve sul valico appenninico della A1 (gravità `alta`) è sempre attiva da 3 ore prima a 27 ore dopo l'inizio del turno. È la zona dello scenario dimostrativo Milano → Roma, che così scarta sempre la A1.
- **Zone casuali**: a ogni turno si accendono da 6 a 10 allerte scelte tra 18 aree. Ogni area ha i suoi rischi tipici: neve in Valle d'Aosta e al Brennero, nebbia in pianura padana, vento a Trieste e in Puglia, allerte idrogeologiche in Liguria, Campania e Calabria. Le aree sono lontane dai tre percorsi dello scenario dimostrativo.
- Gravità più frequente `media`, poi `alta`, `bassa` e raramente `blocco`.
- Orari realistici: le allerte iniziano tra 8 ore fa e 30 ore da adesso e durano tra 6 e 30 ore. Così la **finestra temporale** del frontend ha effetto: una zona può non essere ancora attiva quando il camion ci passa.
- La descrizione è scritta come in un bollettino, per esempio "Allerta arancione per rischio idrogeologico: Liguria di Ponente (A10)" oppure "Neve e ghiaccio: … (transito sconsigliato ai mezzi pesanti)".

## Uscita

```json
{
  "type": "FeatureCollection",
  "simulato": true,
  "generato_il": "2026-12-10T09:00:00+00:00",
  "features": [{
    "type": "Feature",
    "id": "meteo-appennino-a1",
    "geometry": { "type": "Polygon", "coordinates": [[[10.95, 44.28], "..."]] },
    "properties": {
      "fonte": "simulazione",
      "categoria": "meteo",
      "tipo": "neve_ghiaccio",
      "gravita": "alta",
      "inizio": "2026-12-10T06:00:00+00:00",
      "fine": "2026-12-11T12:00:00+00:00",
      "descrizione": "Neve e ghiaccio: Appennino tosco-emiliano, valico della A1 (transito sconsigliato ai mezzi pesanti)"
    }
  }]
}
```

`tipo` può essere: `neve_ghiaccio`, `nebbia`, `vento_forte`, `pioggia_intensa`, `temporale`, `allerta_idrogeologica`.

Il file viene scritto prima in un file temporaneo e poi rinominato, così la pagina non legge mai un file scritto a metà.

## Passare ai dati veri

Basta sostituire la funzione `genera()` con una che legge le fonti e restituisce la stessa `FeatureCollection` (senza `"simulato": true`). Il resto non cambia: scrittura, frontend e workflow. Fonti candidate:

| Fonte | Cosa dà | Come tradurla |
|---|---|---|
| **Protezione Civile**: bollettino di criticità idrogeologica e idraulica (dati aperti, GeoJSON delle zone di allerta) | allerta gialla / arancione / rossa per zona, oggi e domani | gialla = `media`, arancione = `alta`, rossa = `blocco` |
| **Meteoalarm** (feed CAP/Atom per l'Italia) | allerte ufficiali per neve, ghiaccio, vento, nebbia, temporali per provincia | livello 2 = `media`, 3 = `alta`, 4 = `blocco` |
| **Open-Meteo** (gratuita, senza chiave) | previsioni orarie di neve, raffiche, visibilità, precipitazioni in un punto | soglie, per esempio raffiche > 90 km/h = `alta`, visibilità < 100 m = `media` |

Con Open-Meteo conviene interrogare dei punti lungo le autostrade principali, oppure lungo il percorso richiesto, e creare una zona attorno ai punti sopra soglia.

Le chiavi di eventuali API vanno in una variabile d'ambiente o in un file `.env`, che è già escluso da git: **mai nel codice**. Su GitHub vanno nei *Secrets* del repository (Settings → Secrets and variables → Actions).

## Test

```bash
python3 -m unittest discover -s meteo -v
```

I test controllano il formato comune, la ripetibilità nello stesso turno, la zona fissa della demo e che nessuna allerta sia già finita.
