# SACE Route

**SACE Route** è un prototipo di servizio di navigazione su strada pensato per SACE. Calcola il percorso **più sicuro** per un carico merci e, tra i percorsi sicuri, sceglie quello con **meno emissioni di CO2 e di altri inquinanti**.

## Il problema

SACE assicura le imprese italiane che esportano. Se la merce si danneggia per strada, il danno ricade anche sull'impresa assicurata e quindi, indirettamente, su SACE. Oggi SACE valuta il rischio climatico dei Paesi e dei beni fissi delle imprese, ma non ha uno strumento che aiuti a **evitare i rischi durante il trasporto**.

SACE Route vuole colmare questo vuoto. Avvisa l'impresa prima che il carico parta, così può:
- **evitare** le strade con allerte meteo o incidenti;
- **ridurre** le emissioni del trasporto e misurarle in modo documentabile, utile ai fini ESG.

## Priorità nella scelta del percorso

I criteri vengono applicati in quest'ordine:

1. **Sicurezza del carico**: si escludono o si penalizzano fortemente le strade con allerte meteo attive o con incidenti, chiusure e cantieri.
2. **Sicurezza ambientale**: tra i percorsi sicuri si sceglie quello con meno CO2 stimata.
3. **Distanza e tempo**: decidono solo a parità dei criteri precedenti.

## Come funziona

```
 [Fonti meteo]  ──► Modulo B ─┐
                              ├─► zone di rischio (GeoJSON) ─► Motore di routing ─► percorso + CO2 ─► Frontend mappa (A)
 [Fonti traffico] ─► Modulo C ┘
```

1. I moduli **B** e **C** raccolgono i dati e li trasformano in **zone di rischio** con un formato comune (vedi sotto).
2. Il **motore di routing** calcola alcuni percorsi alternativi evitando le zone ad alto rischio. Poi li ordina secondo le priorità e stima la CO2 di ognuno.
3. Il **frontend (A)** mostra sulla mappa il percorso consigliato, le alternative e le zone di rischio, con il motivo della scelta.

## Divisione dei compiti

### A: Frontend della mappa

**Obiettivo:** far capire a colpo d'occhio dove sono i rischi e perché è stato scelto un certo percorso.

Cosa fa concretamente:
- Prepara la mappa interattiva (es. Leaflet o MapLibre su base OpenStreetMap).
- Crea un form con **partenza, destinazione e tipo di carico/veicolo**.
- Disegna sulla mappa:
  - il **percorso consigliato**, evidenziato;
  - le **alternative** scartate, in grigio, con il motivo dello scarto;
  - le **zone di rischio meteo** (dal modulo B), colorate per gravità;
  - gli **incidenti e le chiusure** (dal modulo C), come icone cliccabili con i dettagli.
- Mostra un pannello di riepilogo per ogni percorso: km, tempo stimato, **CO2 stimata**, numero di rischi incontrati.
- Aggiunge una legenda e filtri per mostrare o nascondere i layer meteo e traffico.

**Consegna:** pagina web funzionante che legge i dati in GeoJSON. Finché B e C non sono pronti, lavora su file di esempio (`/data/mock/`).

### B: Acquisizione dati meteo

**Obiettivo:** sapere dove e quando il meteo rende pericolosa una strada.

Cosa fa concretamente:
- Sceglie e integra le fonti. Candidate da verificare:
  - **Protezione Civile**: bollettini di criticità idrogeologica e idraulica, per area di allerta;
  - **Meteoalarm**: allerte meteo ufficiali a livello europeo;
  - **Open-Meteo**: previsioni puntuali di pioggia, vento, neve e ghiaccio lungo il percorso.
- Scrive gli script che scaricano i dati a intervalli regolari e li salvano.
- Traduce i dati in **zone di rischio** con un livello di gravità (es. allerta arancione = alto).
- Tiene conto della **finestra temporale**: conta il meteo nel momento in cui il camion passa da lì, non solo quello di adesso.

**Consegna:** endpoint o file `meteo.geojson` nel formato comune, aggiornato in automatico.

### C: Acquisizione dati sugli incidenti stradali

**Obiettivo:** sapere quali strade sono bloccate o pericolose in questo momento.

Cosa fa concretamente:
- Sceglie e integra le fonti. Candidate da verificare:
  - **CCISS / Viabilità Italia**: informazioni ufficiali sul traffico e sulle chiusure;
  - **Autostrade per l'Italia**: incidenti e cantieri sulla rete autostradale;
  - **API di traffico commerciali** (es. TomTom o HERE Traffic Incidents), se è disponibile un piano gratuito o per studenti.
- Scrive gli script che scaricano incidenti, chiusure e cantieri.
- Classifica ogni evento per gravità (es. strada chiusa = blocco, coda = ritardo, cantiere = bassa).
- Elimina i duplicati, cioè lo stesso incidente segnalato da più fonti.

**Consegna:** endpoint o file `incidenti.geojson` nel formato comune, aggiornato in automatico.

### Da assegnare: motore di routing e calcolo CO2

Questa parte unisce i dati di B e C ed è necessaria al frontend di A. **Va assegnata in modo esplicito.** Opzioni:
- se ne occupa chi tra B e C finisce prima l'acquisizione;
- la sviluppano B e C insieme, visto che conoscono il formato dei dati.

Cosa fa:
- Usa un motore di routing open source che supporti le zone da evitare (es. openrouteservice con `avoid_polygons`, oppure GraphHopper).
- Chiede alcuni percorsi alternativi e li ordina secondo le priorità descritte sopra.
- Stima la CO2 di ogni percorso in base a km, tipo di veicolo e carico, usando fattori di emissione ufficiali (es. ISPRA o EEA).

## Formato comune dei dati (contratto tra B, C e A)

Tutti i rischi viaggiano come **GeoJSON**, con queste proprietà:

```json
{
  "type": "Feature",
  "geometry": { "type": "Polygon", "coordinates": [...] },
  "properties": {
    "fonte": "protezione_civile",
    "categoria": "meteo",
    "tipo": "allerta_idrogeologica",
    "gravita": "alta",
    "inizio": "2026-12-01T12:00:00+01:00",
    "fine": "2026-12-02T00:00:00+01:00",
    "descrizione": "Allerta arancione"
  }
}
```

- `categoria`: `meteo` (B) oppure `incidente` (C)
- `gravita`: `bassa` | `media` | `alta` | `blocco`
- Per gli incidenti la geometria può essere un `Point` o una `LineString`.

**Prima di scrivere codice, A, B e C fissano insieme questo formato.** Così ognuno lavora in parallelo con dati di esempio.

## Struttura del repository

```
/frontend      → A
/meteo         → B
/incidenti     → C
/routing       → motore di routing + calcolo CO2
/data/mock     → dati di esempio condivisi
```

## Limiti del prototipo

- Solo **trasporto su strada**, per ora in **Italia**.
- La "sicurezza" copre **meteo e incidenti**. Furti e zone a rischio criminalità sono fuori dal perimetro di questa versione.
- La CO2 è una **stima** basata su fattori medi, non una misura reale.

