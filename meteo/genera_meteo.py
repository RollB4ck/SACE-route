#!/usr/bin/env python3
"""Modulo B (meteo) di SACE Route: genera le zone di rischio meteo.

PROTOTIPO: i dati sono SIMULATI. Lo script produce zone di allerta realistiche
(neve, ghiaccio, nebbia, vento, piogge, allerte idrogeologiche) su aree reali
d'Italia, con orari relativi al momento in cui viene eseguito, nel formato
comune del progetto (vedi README principale). Per passare a dati veri basta
sostituire la funzione `genera` con la lettura delle fonti (Protezione Civile,
Open-Meteo...): il formato di uscita resta lo stesso. Vedi meteo/README.md.

Uso:
    python3 meteo/genera_meteo.py                 # scrive data/live/meteo.geojson
    python3 meteo/genera_meteo.py --ogni 180      # rigenera ogni 180 minuti
    python3 meteo/genera_meteo.py --ora 2026-12-10T09:00:00+00:00 --seme 1

Solo libreria standard di Python (3.8 o successivo).
"""

import argparse
import json
import os
import random
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

RADICE = Path(__file__).resolve().parent.parent
USCITA = RADICE / "data" / "live" / "meteo.geojson"

# I dati cambiano a "turni" di 3 ore: due esecuzioni nello stesso turno danno
# gli stessi rischi (cambia solo l'ora di generazione).
ORE_PER_TURNO = 3

# Zona sempre presente: è quella dello scenario dimostrativo Milano -> Roma
# (taglia la A1 sul valico appenninico). Orari relativi all'inizio del turno.
ZONE_FISSE = [
    {
        "id": "appennino-a1",
        "area": "Appennino tosco-emiliano, valico della A1",
        "poligono": [[10.95, 44.28], [11.55, 44.30], [11.62, 44.05], [11.45, 43.93], [11.02, 43.95], [10.92, 44.12], [10.95, 44.28]],
        "tipo": "neve_ghiaccio",
        "gravita": "alta",
        "da_ore": -3,
        "a_ore": 27,
    },
]

# Aree in cui il simulatore può accendere un'allerta, con i rischi tipici di
# dicembre. Sono lontane dai percorsi dello scenario dimostrativo, così la
# storia della demo resta sempre la stessa.
AREE = [
    {"id": "valle-aosta", "area": "Valle d'Aosta e A5",
     "poligono": [[6.85, 45.60], [7.90, 45.55], [7.95, 45.85], [7.55, 45.98], [6.95, 45.92], [6.85, 45.60]],
     "rischi": [("neve_ghiaccio", ["media", "alta", "blocco"])]},
    {"id": "brennero", "area": "Alto Adige, asse del Brennero (A22)",
     "poligono": [[10.90, 46.40], [11.80, 46.35], [12.20, 46.65], [11.60, 47.05], [11.00, 46.90], [10.90, 46.40]],
     "rischi": [("neve_ghiaccio", ["media", "alta", "blocco"])]},
    {"id": "valtellina", "area": "Valtellina e Alpi lombarde",
     "poligono": [[9.20, 46.10], [10.40, 46.10], [10.50, 46.45], [9.40, 46.50], [9.20, 46.10]],
     "rischi": [("neve_ghiaccio", ["media", "alta"])]},
    {"id": "trieste", "area": "Trieste e Carso (A4)",
     "poligono": [[13.20, 45.60], [13.95, 45.55], [13.95, 45.85], [13.40, 45.95], [13.20, 45.60]],
     "rischi": [("vento_forte", ["media", "alta", "blocco"])]},
    {"id": "pianura-veneta", "area": "pianura veneta tra Vicenza e Venezia",
     "poligono": [[11.30, 45.25], [12.40, 45.25], [12.50, 45.60], [11.40, 45.60], [11.30, 45.25]],
     "rischi": [("nebbia", ["bassa", "media", "alta"])]},
    {"id": "bassa-lombarda", "area": "bassa pianura tra Cremona e Mantova",
     "poligono": [[10.05, 44.98], [11.05, 44.98], [11.10, 45.22], [10.10, 45.25], [10.05, 44.98]],
     "rischi": [("nebbia", ["bassa", "media", "alta"])]},
    {"id": "langhe", "area": "Piemonte meridionale e A6",
     "poligono": [[7.40, 44.30], [8.20, 44.35], [8.25, 44.65], [7.60, 44.70], [7.40, 44.30]],
     "rischi": [("neve_ghiaccio", ["bassa", "media", "alta"])]},
    {"id": "ponente-ligure", "area": "Liguria di Ponente (A10)",
     "poligono": [[7.50, 43.78], [8.25, 43.95], [8.60, 44.25], [8.45, 44.42], [7.95, 44.20], [7.50, 43.95], [7.50, 43.78]],
     "rischi": [("allerta_idrogeologica", ["media", "alta", "blocco"]), ("pioggia_intensa", ["media", "alta"])]},
    {"id": "lunigiana", "area": "Lunigiana e Garfagnana",
     "poligono": [[10.00, 44.20], [10.55, 44.22], [10.60, 44.42], [10.20, 44.48], [9.95, 44.38], [10.00, 44.20]],
     "rischi": [("allerta_idrogeologica", ["media", "alta"])]},
    {"id": "campania", "area": "area vesuviana e salernitana",
     "poligono": [[14.20, 40.62], [14.85, 40.60], [14.90, 40.95], [14.35, 41.02], [14.15, 40.85], [14.20, 40.62]],
     "rischi": [("allerta_idrogeologica", ["media", "alta", "blocco"]), ("temporale", ["media", "alta"])]},
    {"id": "molise", "area": "Molise e Sannio",
     "poligono": [[14.20, 41.30], [14.90, 41.30], [15.00, 41.70], [14.30, 41.75], [14.20, 41.30]],
     "rischi": [("neve_ghiaccio", ["bassa", "media", "alta"])]},
    {"id": "sulmona", "area": "conca di Sulmona",
     "poligono": [[13.95, 41.90], [14.40, 41.92], [14.45, 42.15], [14.05, 42.20], [13.95, 41.90]],
     "rischi": [("vento_forte", ["bassa", "media"]), ("neve_ghiaccio", ["media", "alta"])]},
    {"id": "puglia", "area": "Tavoliere e Murge (A14, A16)",
     "poligono": [[15.40, 41.10], [16.90, 40.95], [17.00, 41.25], [15.80, 41.60], [15.40, 41.10]],
     "rischi": [("vento_forte", ["bassa", "media", "alta"])]},
    {"id": "lucania", "area": "Appennino lucano, raccordo Sicignano-Potenza",
     "poligono": [[15.50, 40.40], [16.20, 40.42], [16.25, 40.85], [15.60, 40.85], [15.50, 40.40]],
     "rischi": [("neve_ghiaccio", ["media", "alta", "blocco"])]},
    {"id": "calabria", "area": "Calabria tirrenica (A2)",
     "poligono": [[15.75, 38.65], [16.30, 38.60], [16.40, 39.30], [16.00, 39.45], [15.75, 39.00], [15.75, 38.65]],
     "rischi": [("pioggia_intensa", ["media", "alta"]), ("allerta_idrogeologica", ["media", "alta", "blocco"])]},
    {"id": "sicilia-est", "area": "Sicilia orientale tra Messina e Catania (A18)",
     "poligono": [[14.90, 37.35], [15.35, 37.40], [15.65, 38.25], [15.40, 38.30], [14.95, 37.80], [14.90, 37.35]],
     "rischi": [("temporale", ["media", "alta"]), ("allerta_idrogeologica", ["media", "alta"])]},
    {"id": "sicilia-ovest", "area": "Sicilia occidentale tra Palermo e Trapani",
     "poligono": [[12.40, 37.70], [13.50, 37.85], [13.55, 38.25], [12.60, 38.20], [12.40, 37.70]],
     "rischi": [("vento_forte", ["bassa", "media", "alta"])]},
    {"id": "sardegna", "area": "Sardegna meridionale (SS131)",
     "poligono": [[8.40, 39.00], [9.70, 39.05], [9.60, 39.90], [8.50, 39.85], [8.40, 39.00]],
     "rischi": [("vento_forte", ["media", "alta"]), ("pioggia_intensa", ["media", "alta"])]},
]

# Peso di ogni gravità quando il simulatore ne sceglie una tra quelle possibili.
PESI_GRAVITA = {"bassa": 2, "media": 4, "alta": 3, "blocco": 1}

COLORE_ALLERTA = {"bassa": "verde", "media": "gialla", "alta": "arancione", "blocco": "rossa"}
RAFFICHE_KMH = {"bassa": 60, "media": 75, "alta": 90, "blocco": 110}
PIOGGIA_MMH = {"bassa": 8, "media": 15, "alta": 30, "blocco": 50}
NOTA_NEVE = {
    "bassa": "fondo stradale umido, possibili gelate",
    "media": "possibile obbligo di catene",
    "alta": "transito sconsigliato ai mezzi pesanti",
    "blocco": "divieto di transito per i mezzi pesanti",
}
VISIBILITA_M = {"bassa": 200, "media": 100, "alta": 50, "blocco": 30}


def descrizione(tipo, gravita, area):
    """Testo leggibile dell'allerta, come lo scriverebbe un bollettino."""
    if tipo == "neve_ghiaccio":
        return f"Neve e ghiaccio: {area} ({NOTA_NEVE[gravita]})"
    if tipo == "nebbia":
        return f"Nebbia fitta, visibilità sotto i {VISIBILITA_M[gravita]} m: {area}"
    if tipo == "vento_forte":
        return f"Raffiche di vento fino a {RAFFICHE_KMH[gravita]} km/h: {area}"
    if tipo == "pioggia_intensa":
        return f"Piogge intense, fino a {PIOGGIA_MMH[gravita]} mm/h: {area}"
    if tipo == "temporale":
        return f"Temporali forti con possibili grandinate: {area}"
    if tipo == "allerta_idrogeologica":
        return f"Allerta {COLORE_ALLERTA[gravita]} per rischio idrogeologico: {area}"
    return f"{tipo}: {area}"


def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def inizio_turno(ora):
    secondi = ORE_PER_TURNO * 3600
    return datetime.fromtimestamp(int(ora.timestamp() // secondi) * secondi, tz=timezone.utc)


def scegli_gravita(rng, possibili):
    return rng.choices(possibili, weights=[PESI_GRAVITA[g] for g in possibili])[0]


def zona(id_, poligono, tipo, gravita, area, inizio, fine):
    return {
        "type": "Feature",
        "id": id_,
        "geometry": {"type": "Polygon", "coordinates": [poligono]},
        "properties": {
            "fonte": "simulazione",
            "categoria": "meteo",
            "tipo": tipo,
            "gravita": gravita,
            "inizio": iso(inizio),
            "fine": iso(fine),
            "descrizione": descrizione(tipo, gravita, area),
        },
    }


def genera(ora=None, seme=None):
    """Restituisce la FeatureCollection delle zone di rischio meteo."""
    ora = ora or datetime.now(timezone.utc)
    base = inizio_turno(ora)
    rng = random.Random(seme if seme is not None else f"meteo-{int(base.timestamp())}")
    features = []

    for z in ZONE_FISSE:
        features.append(zona(
            f"meteo-{z['id']}", z["poligono"], z["tipo"], z["gravita"], z["area"],
            base + timedelta(hours=z["da_ore"]), base + timedelta(hours=z["a_ore"]),
        ))

    for a in rng.sample(AREE, rng.randint(6, 10)):
        tipo, possibili = rng.choice(a["rischi"])
        gravita = scegli_gravita(rng, possibili)
        inizio = base + timedelta(hours=rng.randint(-8, 30))
        fine = inizio + timedelta(hours=rng.randint(6, 30))
        if fine <= ora:  # un'allerta già finita non serve: la si prolunga
            fine = ora + timedelta(hours=rng.randint(2, 12))
        features.append(zona(f"meteo-{a['id']}", a["poligono"], tipo, gravita, a["area"], inizio, fine))

    return {
        "type": "FeatureCollection",
        "name": "meteo",
        "simulato": True,
        "generato_il": iso(ora),
        "note": "Dati SIMULATI per il prototipo SACE Route: non sono allerte reali.",
        "features": features,
    }


def scrivi_geojson(dati, percorso):
    """Scrive prima un file temporaneo e poi lo rinomina: chi legge non vede
    mai un file scritto a metà."""
    percorso = Path(percorso)
    percorso.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=percorso.parent, prefix=".meteo-", suffix=".tmp")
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
    parser = argparse.ArgumentParser(description="Genera le zone di rischio meteo (simulate) di SACE Route.")
    parser.add_argument("--uscita", default=str(USCITA), help=f"file da scrivere (predefinito: {USCITA})")
    parser.add_argument("--ora", help="ora di generazione ISO 8601 (predefinita: adesso)")
    parser.add_argument("--seme", help="seme casuale, per avere sempre gli stessi dati")
    parser.add_argument("--ogni", type=float, help="rigenera ogni N minuti invece di uscire")
    args = parser.parse_args()

    while True:
        ora = leggi_ora(args.ora) if args.ora else None
        dati = genera(ora, args.seme)
        scrivi_geojson(dati, args.uscita)
        print(f"[meteo] {len(dati['features'])} zone scritte in {args.uscita} ({dati['generato_il']})")
        if not args.ogni:
            break
        time.sleep(args.ogni * 60)


if __name__ == "__main__":
    main()
