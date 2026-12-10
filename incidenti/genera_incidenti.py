#!/usr/bin/env python3
"""SACE Route, eventi di traffico: genera incidenti, code, cantieri e chiusure.

PROTOTIPO: i dati sono SIMULATI, ma il percorso dei dati è quello vero:
  1. raccolta: due "fonti" simulate segnalano incidenti, code, cantieri e
     chiusure lungo autostrade reali (a volte segnalano lo stesso evento);
  2. classificazione: ogni segnalazione riceve tipo e gravità;
  3. deduplica: lo stesso evento segnalato da più fonti diventa uno solo;
  4. scrittura nel formato comune del progetto (vedi README principale).
Per passare a dati veri si sostituisce solo la raccolta (es. TomTom Traffic
Incidents): classificazione, deduplica e scrittura restano. Vedi incidenti/README.md.

Le autostrade vengono scaricate da OSRM (servizio pubblico, una richiesta per
tratto, con copia locale per 7 giorni). Se OSRM non risponde si usa un
tracciato approssimato scritto a mano.

Uso:
    python3 incidenti/genera_incidenti.py               # scrive data/live/incidenti.geojson
    python3 incidenti/genera_incidenti.py --ogni 30     # rigenera ogni 30 minuti
    python3 incidenti/genera_incidenti.py --senza-rete  # usa solo i tracciati approssimati

Solo libreria standard di Python (3.8 o successivo).
"""

import argparse
import json
import math
import os
import random
import tempfile
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

RADICE = Path(__file__).resolve().parent.parent
USCITA = RADICE / "data" / "live" / "incidenti.geojson"
CACHE_TRACCIATI = RADICE / "data" / "live" / "tracciati_cache.json"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
USER_AGENT = "SACE-Route-prototipo/1.0 (simulatore incidenti)"
ORE_PER_TURNO = 3

# Tratti autostradali su cui il simulatore mette gli eventi: (nome, partenza,
# arrivo, tracciato approssimato di riserva). Sono lontani dai percorsi dello
# scenario dimostrativo Milano -> Roma, tranne la A1 tra Arezzo e Orvieto.
TRATTI = [
    {"id": "a4-torino-milano", "strada": "A4 Torino-Milano", "da": "Torino", "a": "Milano",
     "punti": [[7.686, 45.070], [7.89, 45.19], [8.17, 45.37], [8.62, 45.45], [8.87, 45.49], [9.04, 45.53]]},
    {"id": "a4-brescia-padova", "strada": "A4 Brescia-Padova", "da": "Brescia", "a": "Padova",
     "punti": [[10.21, 45.54], [10.54, 45.46], [10.69, 45.44], [10.99, 45.42], [11.25, 45.42], [11.53, 45.53], [11.88, 45.41]]},
    {"id": "a4-venezia-trieste", "strada": "A4 Venezia-Trieste", "da": "Venezia", "a": "Trieste",
     "punti": [[12.24, 45.49], [12.57, 45.63], [12.84, 45.77], [13.03, 45.78], [13.31, 45.88], [13.53, 45.81], [13.77, 45.65]]},
    {"id": "a22-verona-bolzano", "strada": "A22 del Brennero", "da": "Verona", "a": "Bolzano",
     "punti": [[10.99, 45.44], [10.78, 45.55], [11.00, 45.76], [11.04, 45.89], [11.12, 46.07], [11.13, 46.19], [11.27, 46.32], [11.35, 46.50]]},
    {"id": "a13-ferrara-padova", "strada": "A13 Bologna-Padova", "da": "Ferrara", "a": "Padova",
     "punti": [[11.62, 44.84], [11.58, 44.92], [11.79, 45.07], [11.75, 45.24], [11.88, 45.41]]},
    {"id": "a10-savona-ventimiglia", "strada": "A10 dei Fiori", "da": "Savona", "a": "Ventimiglia",
     "punti": [[8.48, 44.31], [8.34, 44.17], [8.21, 44.05], [8.03, 43.89], [7.78, 43.82], [7.61, 43.79]]},
    {"id": "a1-valmontone-caserta", "strada": "A1 Roma-Napoli", "da": "Valmontone", "a": "Caserta",
     "punti": [[12.92, 41.78], [13.15, 41.74], [13.35, 41.64], [13.83, 41.49], [14.21, 41.11], [14.33, 41.07]]},
    {"id": "a16-avellino-bari", "strada": "A16 Napoli-Canosa", "da": "Avellino", "a": "Bari",
     "punti": [[14.79, 40.91], [15.05, 41.07], [15.52, 41.13], [15.90, 41.26], [16.07, 41.22], [16.87, 41.12]]},
    {"id": "a14-pescara-foggia", "strada": "A14 Adriatica", "da": "Pescara", "a": "Foggia",
     "punti": [[14.21, 42.46], [14.40, 42.35], [14.70, 42.11], [15.00, 41.99], [15.38, 41.69], [15.55, 41.46]]},
    {"id": "a2-salerno-cosenza", "strada": "A2 del Mediterraneo", "da": "Salerno", "a": "Cosenza",
     "punti": [[14.77, 40.68], [14.98, 40.61], [15.30, 40.56], [15.76, 40.12], [16.20, 39.81], [16.25, 39.30]]},
    {"id": "a18-messina-catania", "strada": "A18 Messina-Catania", "da": "Messina", "a": "Catania",
     "punti": [[15.55, 38.19], [15.28, 37.85], [15.18, 37.72], [15.16, 37.61], [15.08, 37.50]]},
    {"id": "a19-palermo-catania", "strada": "A19 Palermo-Catania", "da": "Palermo", "a": "Catania",
     "punti": [[13.36, 38.12], [13.70, 37.98], [14.07, 37.57], [14.28, 37.56], [14.69, 37.57], [15.08, 37.50]]},
    {"id": "ss131-cagliari-oristano", "strada": "SS131 Carlo Felice", "da": "Cagliari", "a": "Oristano",
     "punti": [[9.11, 39.22], [9.05, 39.38], [8.90, 39.56], [8.70, 39.70], [8.59, 39.90]]},
    {"id": "a1-arezzo-orvieto", "strada": "A1 Firenze-Roma", "da": "Arezzo", "a": "Orvieto",
     "punti": [[11.82, 43.45], [11.75, 43.30], [11.94, 43.02], [12.01, 42.86], [12.10, 42.72]]},
]

# Eventi sempre presenti: quelli dello scenario dimostrativo Milano -> Roma.
EVENTI_FISSI = [
    {"id": "a12-cantiere-pisa", "categoria_fonte": "ROADWORKS", "carreggiata_chiusa": False,
     "geometria": {"type": "LineString", "coordinates": [[10.385, 43.66], [10.37, 43.62], [10.355, 43.58]]},
     "testo": "A12 tra Pisa e Livorno: cantiere con restringimento di carreggiata",
     "da_ore": -240, "a_ore": 240},
    {"id": "a1-coda-incisa", "categoria_fonte": "JAM",
     "geometria": {"type": "Point", "coordinates": [11.50, 43.625]},
     "testo": "A1 tra Incisa e Valdarno: coda di 6 km per veicolo in panne",
     "da_ore": -1, "a_ore": 3},
]

FONTI = ["gestore stradale", "app di navigazione"]

# Categorie come le chiamano le API di traffico (es. TomTom) e loro frequenza.
CATEGORIE = {"ACCIDENT": 20, "JAM": 30, "SLOW_TRAFFIC": 20, "ROADWORKS": 20, "ROAD_CLOSED": 10}
MOTIVI_CHIUSURA = ["incidente con mezzi pesanti", "veicolo in fiamme", "verifiche su un viadotto", "allagamento della sede stradale"]
ORDINE_GRAVITA = {"bassa": 1, "media": 2, "alta": 3, "blocco": 4}



# ---------------------------------------------------------------- geometria

def distanza_km(a, b):
    """Distanza in km tra due punti [lon, lat] (formula dell'emisenoverso)."""
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def km_progressivi(punti):
    cum = [0.0]
    for i in range(1, len(punti)):
        cum.append(cum[-1] + distanza_km(punti[i - 1], punti[i]))
    return cum


def punto_al_km(punti, cum, km):
    km = max(0.0, min(km, cum[-1]))
    for i in range(1, len(punti)):
        if cum[i] >= km:
            tratto = cum[i] - cum[i - 1]
            t = 0.0 if tratto == 0 else (km - cum[i - 1]) / tratto
            a, b = punti[i - 1], punti[i]
            return [round(a[0] + t * (b[0] - a[0]), 6), round(a[1] + t * (b[1] - a[1]), 6)]
    return list(punti[-1])


def tratto_tra_km(punti, cum, km_da, km_a):
    """Pezzo di tracciato tra due progressive chilometriche."""
    linea = [punto_al_km(punti, cum, km_da)]
    linea += [list(p) for p, k in zip(punti, cum) if km_da < k < km_a]
    linea.append(punto_al_km(punti, cum, km_a))
    return linea


def punto_rappresentativo(geometria):
    c = geometria["coordinates"]
    return c if geometria["type"] == "Point" else c[len(c) // 2]


# ------------------------------------------------------------------ tracciati

def scarica_tracciato(tratto):
    """Tracciato reale del tratto da OSRM (lista di [lon, lat])."""
    a, b = tratto["punti"][0], tratto["punti"][-1]
    url = f"{OSRM_URL}/{a[0]},{a[1]};{b[0]},{b[1]}?overview=full&geometries=geojson&steps=false"
    richiesta = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(richiesta, timeout=20) as r:
        dati = json.load(r)
    if dati.get("code") != "Ok" or not dati.get("routes"):
        raise ValueError(dati.get("message") or dati.get("code"))
    return dati["routes"][0]["geometry"]["coordinates"]


def carica_tracciati(usa_rete=True, cache=CACHE_TRACCIATI, scarica=scarica_tracciato):
    """Restituisce {id tratto: punti} e quanti tracciati sono reali."""
    try:
        memoria = json.loads(Path(cache).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        memoria = {}
    adesso = time.time()
    tracciati, reali, cambiata = {}, 0, False
    for t in TRATTI:
        voce = memoria.get(t["id"])
        if voce and adesso - voce.get("salvato", 0) < 7 * 86400:
            tracciati[t["id"]] = voce["punti"]
            reali += 1
            continue
        if usa_rete:
            try:
                punti = scarica(t)
                tracciati[t["id"]] = punti
                memoria[t["id"]] = {"punti": punti, "salvato": adesso}
                reali += 1
                cambiata = True
                time.sleep(1)  # un tratto al secondo: regola d'uso del server pubblico
                continue
            except Exception as e:  # rete assente, server occupato...
                print(f"[incidenti] tracciato di {t['strada']} non disponibile ({e}): uso quello approssimato")
                usa_rete = False  # se un tratto fallisce, non insistere con gli altri
        tracciati[t["id"]] = t["punti"]
    if cambiata:
        try:
            Path(cache).parent.mkdir(parents=True, exist_ok=True)
            Path(cache).write_text(json.dumps(memoria), encoding="utf-8")
        except OSError:
            pass
    return tracciati, reali


# ------------------------------------------------------------------- raccolta

def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def inizio_turno(ora):
    secondi = ORE_PER_TURNO * 3600
    return datetime.fromtimestamp(int(ora.timestamp() // secondi) * secondi, tz=timezone.utc)


def orari(rng, categoria, base, carreggiata_chiusa):
    """Inizio e fine plausibili per ogni tipo di evento."""
    ore = lambda a, b: timedelta(hours=rng.uniform(a, b))
    if categoria == "ROADWORKS" and carreggiata_chiusa:
        # chiusura notturna programmata: dalle 21 alle 6 (ora italiana)
        notte = base.replace(hour=20, minute=0, second=0)  # 20 UTC = 21 in Italia
        return notte, notte + timedelta(hours=9)
    if categoria == "ROADWORKS":
        return base - timedelta(days=rng.randint(1, 20)), base + timedelta(days=rng.randint(1, 30))
    durate = {"ACCIDENT": (1, 4), "JAM": (1, 3), "SLOW_TRAFFIC": (0.5, 2), "ROAD_CLOSED": (2, 12)}
    inizio = base - ore(0, 1.5)
    return inizio, inizio + ore(*durate[categoria])


def segnalazione(rng, tratto, punti, base):
    """Una segnalazione grezza, come arriverebbe da un'API di traffico."""
    categoria = rng.choices(list(CATEGORIE), weights=list(CATEGORIE.values()))[0]
    cum = km_progressivi(punti)
    km = rng.uniform(0.12, 0.88) * cum[-1]
    lunghezza = {"JAM": rng.uniform(2, 8), "ROADWORKS": rng.uniform(1, 5), "ROAD_CLOSED": rng.uniform(5, 15)}.get(categoria)
    if lunghezza:
        geometria = {"type": "LineString", "coordinates": tratto_tra_km(punti, cum, km, min(km + lunghezza, cum[-1]))}
    else:
        geometria = {"type": "Point", "coordinates": punto_al_km(punti, cum, km)}
    carreggiata_chiusa = categoria == "ROADWORKS" and rng.random() < 0.2
    inizio, fine = orari(rng, categoria, base, carreggiata_chiusa)
    direzione = rng.choice([tratto["a"], tratto["da"]])
    return {
        "id": f"{tratto['id']}-{int(km)}",
        "fonte": rng.choice(FONTI),
        "categoria_fonte": categoria,
        "corsie_chiuse": categoria == "ACCIDENT" and rng.random() < 0.6,
        "carreggiata_chiusa": carreggiata_chiusa,
        "geometria": geometria,
        "testo": testo_evento(categoria, tratto, km, direzione, lunghezza, rng),
        "inizio": inizio,
        "fine": fine,
    }


def testo_evento(categoria, tratto, km, direzione, lunghezza, rng):
    dove = f"{tratto['strada']}, a {int(km)} km da {tratto['da']} in direzione {direzione}"
    if categoria == "ACCIDENT":
        return f"{dove}: incidente"
    if categoria == "JAM":
        return f"{dove}: coda di {round(lunghezza)} km"
    if categoria == "SLOW_TRAFFIC":
        return f"{dove}: rallentamenti per traffico intenso"
    if categoria == "ROADWORKS":
        return f"{dove}: cantiere per {round(lunghezza)} km"
    return f"{dove}: tratto chiuso per {rng.choice(MOTIVI_CHIUSURA)}"


def duplicato(rng, s):
    """La stessa segnalazione vista dall'altra fonte: posizione e orari leggermente diversi."""
    sposta = lambda p: [round(p[0] + rng.uniform(-0.002, 0.002), 6), round(p[1] + rng.uniform(-0.0015, 0.0015), 6)]
    g = s["geometria"]
    coords = sposta(g["coordinates"]) if g["type"] == "Point" else [sposta(p) for p in g["coordinates"]]
    altra = FONTI[1] if s["fonte"] == FONTI[0] else FONTI[0]
    return {**s, "fonte": altra, "geometria": {"type": g["type"], "coordinates": coords},
            "inizio": s["inizio"] + timedelta(minutes=rng.randint(-10, 10)),
            "fine": s["fine"] + timedelta(minutes=rng.randint(-10, 10))}


# ------------------------------------------------------------ classificazione

def classifica(s):
    """Tipo e gravità secondo le regole del progetto:
    strada chiusa = blocco, incidente = alta (media se non chiude corsie),
    coda = media, rallentamento = bassa, cantiere = bassa (blocco se chiude la carreggiata)."""
    c = s["categoria_fonte"]
    if c == "ROAD_CLOSED":
        return "chiusura", "blocco"
    if c == "ACCIDENT":
        return "incidente", "alta" if s.get("corsie_chiuse") else "media"
    if c == "JAM":
        return "coda", "media"
    if c == "SLOW_TRAFFIC":
        return "rallentamento", "bassa"
    if c == "ROADWORKS":
        return "cantiere", "blocco" if s.get("carreggiata_chiusa") else "bassa"
    return "altro", "bassa"


# ------------------------------------------------------------------- deduplica

def deduplica(eventi, soglia_km=0.5):
    """Unisce gli eventi dello stesso tipo, a meno di soglia_km l'uno dall'altro
    e con orari sovrapposti: sono lo stesso evento segnalato da più fonti.
    Dell'evento unito si tengono la gravità più alta e tutte le fonti."""
    tenuti = []
    for e in eventi:
        for t in tenuti:
            stesso = (
                t["tipo"] == e["tipo"]
                and distanza_km(punto_rappresentativo(t["geometria"]), punto_rappresentativo(e["geometria"])) <= soglia_km
                and t["inizio"] <= e["fine"] and e["inizio"] <= t["fine"]
            )
            if stesso:
                t["fonti"] = sorted(set(t["fonti"]) | set(e["fonti"]))
                t["inizio"] = min(t["inizio"], e["inizio"])
                t["fine"] = max(t["fine"], e["fine"])
                if ORDINE_GRAVITA[e["gravita"]] > ORDINE_GRAVITA[t["gravita"]]:
                    t["gravita"] = e["gravita"]
                break
        else:
            tenuti.append({**e, "fonti": list(e["fonti"])})
    return tenuti


# ------------------------------------------------------------------ pipeline

def genera(ora=None, seme=None, usa_rete=True, tracciati=None):
    """Restituisce la FeatureCollection degli eventi di traffico."""
    ora = ora or datetime.now(timezone.utc)
    base = inizio_turno(ora)
    rng = random.Random(seme if seme is not None else f"incidenti-{int(base.timestamp())}")
    if tracciati is None:
        tracciati, reali = carica_tracciati(usa_rete)
    else:
        reali = len(tracciati)

    # 1. raccolta
    segnalazioni = []
    for f in EVENTI_FISSI:
        segnalazioni.append({
            "id": f["id"], "fonte": FONTI[0], "categoria_fonte": f["categoria_fonte"],
            "carreggiata_chiusa": f.get("carreggiata_chiusa", False), "geometria": f["geometria"], "testo": f["testo"],
            "inizio": base + timedelta(hours=f["da_ore"]), "fine": base + timedelta(hours=f["a_ore"]),
        })
    pesi = [km_progressivi(tracciati[t["id"]])[-1] for t in TRATTI]  # tratti lunghi, più eventi
    for _ in range(rng.randint(14, 22)):
        tratto = rng.choices(TRATTI, weights=pesi)[0]
        s = segnalazione(rng, tratto, tracciati[tratto["id"]], base)
        segnalazioni.append(s)
        if rng.random() < 0.3:  # la stessa cosa segnalata anche dall'altra fonte
            segnalazioni.append(duplicato(rng, s))

    # 2. classificazione
    eventi = []
    for s in segnalazioni:
        tipo, gravita = classifica(s)
        eventi.append({**s, "tipo": tipo, "gravita": gravita, "fonti": [s["fonte"]]})

    # 3. deduplica
    unici = deduplica(eventi)

    # 4. formato comune
    features = []
    visti = set()
    for e in unici:
        if e["fine"] <= ora:
            continue  # già finito
        id_ = e["id"]
        while id_ in visti:
            id_ += "b"
        visti.add(id_)
        features.append({
            "type": "Feature",
            "id": f"incidente-{id_}",
            "geometry": e["geometria"],
            "properties": {
                "fonte": "simulazione: " + " + ".join(e["fonti"]),
                "categoria": "incidente",
                "tipo": e["tipo"],
                "gravita": e["gravita"],
                "inizio": iso(e["inizio"]),
                "fine": iso(e["fine"]),
                "descrizione": e["testo"],
            },
        })

    return {
        "type": "FeatureCollection",
        "name": "incidenti",
        "simulato": True,
        "generato_il": iso(ora),
        "note": "Dati SIMULATI per il prototipo SACE Route: non sono eventi reali.",
        "statistiche": {
            "segnalazioni_ricevute": len(segnalazioni),
            "eventi_dopo_deduplica": len(unici),
            "eventi_in_corso_o_futuri": len(features),
            "tratti_con_tracciato_reale": f"{reali} su {len(TRATTI)}",
        },
        "features": features,
    }


def scrivi_geojson(dati, percorso):
    """Scrive prima un file temporaneo e poi lo rinomina."""
    percorso = Path(percorso)
    percorso.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=percorso.parent, prefix=".incidenti-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(dati, f, ensure_ascii=False, indent=1)
        os.replace(tmp, percorso)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def leggi_ora(testo):
    dt = datetime.fromisoformat(testo.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def main():
    parser = argparse.ArgumentParser(description="Genera gli eventi di traffico (simulati) di SACE Route.")
    parser.add_argument("--uscita", default=str(USCITA), help=f"file da scrivere (predefinito: {USCITA})")
    parser.add_argument("--ora", help="ora di generazione ISO 8601 (predefinita: adesso)")
    parser.add_argument("--seme", help="seme casuale, per avere sempre gli stessi dati")
    parser.add_argument("--senza-rete", action="store_true", help="non scaricare i tracciati da OSRM")
    parser.add_argument("--ogni", type=float, help="rigenera ogni N minuti invece di uscire")
    args = parser.parse_args()

    while True:
        ora = leggi_ora(args.ora) if args.ora else None
        dati = genera(ora, args.seme, usa_rete=not args.senza_rete)
        scrivi_geojson(dati, args.uscita)
        st = dati["statistiche"]
        print(f"[incidenti] {st['eventi_in_corso_o_futuri']} eventi scritti in {args.uscita} "
              f"({st['segnalazioni_ricevute']} segnalazioni, {st['eventi_dopo_deduplica']} dopo la deduplica, "
              f"tracciati reali: {st['tratti_con_tracciato_reale']})")
        if not args.ogni:
            break
        time.sleep(args.ogni * 60)


if __name__ == "__main__":
    main()
