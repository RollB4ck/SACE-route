# SACE Route

**Prototipo funzionante di un servizio di navigazione per il trasporto merci su strada.** Prima della partenza calcola il percorso **più sicuro per il carico**, evitando allerte meteo, incidenti e chiusure attivi quando il camion passerà. Tra i percorsi sicuri sceglie quello con **meno CO2**, e documenta la scelta in un report.

> Prototipo di studenti per la **SACE Export Challenge 2026**. Non è un servizio di SACE né è approvato da SACE: il nome indica solo la challenge per cui è stato sviluppato.

### ▶ Provalo online: https://rollb4ck.github.io/SACE-route/frontend/

Funziona in qualsiasi browser, senza installare nulla.

## Il problema

Un camion che porta merce destinata all'export attraversa neve, alluvioni, nebbia, incidenti e chiusure. Il rischio conta nelle ore in cui il mezzo passa da un certo punto. Le conseguenze sono merce danneggiata o deperita, imbarchi persi, penali e sinistri. In più i clienti esteri chiedono sempre più spesso le emissioni del trasporto.

SACE Route porta questi rischi dentro la scelta del percorso. Si rivolge alle imprese che esportano e a chi organizza i loro trasporti. Permette a SACE di offrire un servizio di prevenzione e di ottenere dati sul rischio di ogni viaggio.

## Cosa si può fare

1. **Scegliere il viaggio**: partenza e destinazione (qualsiasi località italiana, indirizzo o coordinate), data e ora di partenza, veicolo (dal furgone all'autoarticolato) e tipo di carico (generico, deperibile, pericoloso, fragile). I punti si possono anche scegliere con il tasto destro sulla mappa e trascinare.
2. **Vedere i percorsi alternativi su strade reali**:
   - il consigliato è in blu, gli altri tratteggiati;
   - per ogni percorso: km, tempo stimato con le soste obbligatorie dell'autista, CO2 stimata e rischi incontrati.
3. **Capire la scelta**: ogni percorso scartato ha il suo motivo, per esempio «strada bloccata lungo il percorso» o «+70 kg di CO2 a parità di sicurezza».
4. **Esplorare i rischi**:
   - zone meteo colorate per gravità;
   - incidenti, code, cantieri e chiusure come icone cliccabili;
   - per ogni rischio, l'ora prevista di passaggio del camion.
5. **Scaricare il report** in PDF o in JSON con richiesta, percorsi valutati, rischi ed emissioni: documenta la prevenzione per l'assicurazione e la CO2 per l'ESG.

La voce **«Scenario dimostrativo Milano → Roma»** mostra la logica con tre percorsi preparati. La A1 viene scartata per la neve sul valico appenninico. Tra le due alternative sicure, la Tirrenica è consigliata perché emette 70 kg di CO2 in meno dell'Adriatica.

## Come sceglie il percorso

1. **Sicurezza del carico.** Per ogni rischio il sistema stima l'ora in cui il camion ci passa, contando le pause e il riposo dell'autista. Il rischio conta solo se in quel momento è attivo. Vince il percorso con meno blocchi, poi con meno rischi alti, poi con meno rischi medi.
2. **Emissioni.** A parità di sicurezza vince il percorso con meno CO2, stimata da km, veicolo e carico.
3. **Tempo e distanza.** Decidono solo a parità dei criteri precedenti.

## Come funziona

```
 meteo/genera_meteo.py ─────────► data/live/meteo.geojson ─────┐
                                                               ├─► frontend: percorsi (OSRM) + valutazione dei rischi ─► mappa e report
 incidenti/genera_incidenti.py ─► data/live/incidenti.geojson ─┘
```

- **Rischi meteo** (`meteo/`): zone di allerta per neve e ghiaccio, nebbia, vento, piogge intense, temporali e rischio idrogeologico, con inizio, fine e gravità.
- **Eventi di traffico** (`incidenti/`): segnalazioni da due fonti. Il sistema le classifica per gravità (strada chiusa = blocco, incidente con corsie chiuse = alta, coda = media…) e unisce lo stesso evento segnalato da entrambe.
- **Frontend** (`frontend/`): trova le località (Nominatim, OpenStreetMap), calcola le strade reali (OSRM), stima tempi e CO2, valuta i rischi e mostra tutto sulla mappa.
- **Aggiornamento automatico**: un workflow di GitHub Actions rigenera meteo e traffico ogni 3 ore, lancia i test e ripubblica il sito.

Meteo e traffico viaggiano in un formato comune GeoJSON. Una nuova fonte si collega senza toccare il resto:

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

- `categoria`: `meteo` oppure `incidente`;
- `gravita`: `bassa` | `media` | `alta` | `blocco`;
- la geometria è un poligono per le zone meteo, un punto o una linea per gli eventi di traffico.

## Stato del prototipo

| Parte | Stato |
|---|---|
| Mappa, scelta del percorso, report PDF e JSON | funzionante |
| Ricerca delle località | reale (Nominatim, OpenStreetMap) |
| Percorsi stradali | reali (OSRM) |
| Tempi del camion e soste dell'autista | stima (regole UE semplificate su guida e riposi) |
| CO2 | stima con fattori medi per veicolo e carico |
| Allerte meteo | **simulate**, su aree reali d'Italia e con orari realistici |
| Incidenti, code, cantieri, chiusure | **simulati**, su tracciati autostradali reali, con classificazione e deduplica |

I dati di meteo e traffico sono simulati ma hanno già il formato definitivo. Per collegare le fonti reali si sostituisce solo la parte che li raccoglie, come spiegato in [meteo/](meteo/README.md) e [incidenti/](incidenti/README.md). Le fonti previste sono:
- per il meteo: Protezione Civile, Meteoalarm, Open-Meteo;
- per il traffico: CCISS / Viabilità Italia, Autostrade per l'Italia, TomTom o HERE.

La pagina segnala i dati simulati con un bollino giallo, e lo dichiara anche nel report.

## Provarlo sul proprio computer

Serve solo [Python 3](https://www.python.org/downloads/), nient'altro da installare.

1. In questa pagina di GitHub: **Code → Download ZIP**, poi estrarre lo ZIP.
2. Aprire un terminale nella cartella estratta e lanciare:

   ```bash
   python3 frontend/avvia_server.py
   ```

   Su Windows il comando può essere `python` o `py` al posto di `python3`.

Lo script genera i dati di meteo e traffico, avvia un server locale e apre il browser. Per fermarlo si preme `Ctrl+C`. Dettagli in [frontend/README.md](frontend/README.md).

## Struttura del repository

```
frontend/            pagina web: mappa, form, scelta del percorso, report
meteo/               generatore delle zone di rischio meteo
incidenti/           generatore degli eventi di traffico (classificazione e deduplica)
data/mock/           dati fissi per i test e lo scenario dimostrativo
data/live/           dati generati (non salvati nel repository)
.github/workflows/   aggiornamento dei dati e pubblicazione su GitHub Pages
```

## Test

```bash
python3 -m unittest discover -s meteo
```

```bash
python3 -m unittest discover -s incidenti
```

```bash
cd frontend && npm test
```

I test coprono la geometria, la validazione dei dati, la scelta del percorso con la finestra temporale, tempi, CO2, classificazione e deduplica degli eventi. Controllano anche che i dati generati rispettino il formato comune. Su GitHub girano prima di ogni pubblicazione: se uno fallisce il sito non viene aggiornato.

## Limiti e sviluppi

- Per ora copre solo il **trasporto su strada in Italia**, con rischi **meteo e incidenti**. Furti e criminalità sono fuori perimetro.
- OSRM calcola le strade per le auto: il prototipo corregge tempi e soste per i mezzi pesanti, ma non conosce limiti di altezza e peso o divieti di circolazione.
- La CO2 è una stima con fattori medi indicativi, non ancora quelli ufficiali ISPRA / EEA.

Sviluppi previsti:
- collegare le fonti ufficiali di meteo e traffico;
- usare un motore di routing per mezzi pesanti che eviti direttamente le zone a rischio;
- adottare i fattori di emissione ufficiali;
- validare il servizio con imprese esportatrici e con i dati sui sinistri.

## Pubblicazione

Il sito è pubblicato dal workflow [pages.yml](.github/workflows/pages.yml) a ogni push su `main` e ogni 3 ore. Nelle impostazioni del repository deve essere attiva l'opzione **Settings → Pages → Source: «GitHub Actions»**.
