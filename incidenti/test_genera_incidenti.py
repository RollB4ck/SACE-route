"""Test del generatore degli eventi di traffico. Dalla cartella principale: python3 -m unittest discover -s incidenti
I test non usano la rete: i tracciati sono quelli approssimati."""

import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import genera_incidenti as gi

ORA = datetime(2026, 12, 10, 9, 30, tzinfo=timezone.utc)
TRACCIATI = {t["id"]: t["punti"] for t in gi.TRATTI}
GRAVITA = {"bassa", "media", "alta", "blocco"}


def evento(tipo="coda", gravita="media", punto=(12.0, 42.0), ore=(0, 2), fonte="gestore stradale"):
    return {
        "tipo": tipo, "gravita": gravita, "fonti": [fonte],
        "geometria": {"type": "Point", "coordinates": list(punto)},
        "inizio": ORA + timedelta(hours=ore[0]), "fine": ORA + timedelta(hours=ore[1]),
    }


class TestClassificazione(unittest.TestCase):
    def test_regole(self):
        casi = [
            ({"categoria_fonte": "ROAD_CLOSED"}, ("chiusura", "blocco")),
            ({"categoria_fonte": "ACCIDENT", "corsie_chiuse": True}, ("incidente", "alta")),
            ({"categoria_fonte": "ACCIDENT", "corsie_chiuse": False}, ("incidente", "media")),
            ({"categoria_fonte": "JAM"}, ("coda", "media")),
            ({"categoria_fonte": "SLOW_TRAFFIC"}, ("rallentamento", "bassa")),
            ({"categoria_fonte": "ROADWORKS"}, ("cantiere", "bassa")),
            ({"categoria_fonte": "ROADWORKS", "carreggiata_chiusa": True}, ("cantiere", "blocco")),
            ({"categoria_fonte": "QUALCOSA"}, ("altro", "bassa")),
        ]
        for segnalazione, atteso in casi:
            self.assertEqual(gi.classifica(segnalazione), atteso, segnalazione)


class TestDeduplica(unittest.TestCase):
    def test_stesso_evento_da_due_fonti(self):
        a = evento(fonte="gestore stradale")
        b = evento(punto=(12.002, 42.001), ore=(0.2, 2.5), gravita="alta", fonte="app di navigazione")
        unici = gi.deduplica([a, b])
        self.assertEqual(len(unici), 1)
        self.assertEqual(unici[0]["fonti"], ["app di navigazione", "gestore stradale"])
        self.assertEqual(unici[0]["gravita"], "alta")  # si tiene la più grave
        self.assertEqual(unici[0]["fine"], ORA + timedelta(hours=2.5))

    def test_eventi_diversi_restano_separati(self):
        lontano = evento(punto=(12.02, 42.0))  # circa 1,7 km
        altro_tipo = evento(tipo="incidente")
        altro_orario = evento(ore=(3, 4))
        self.assertEqual(len(gi.deduplica([evento(), lontano, altro_tipo, altro_orario])), 4)


class TestGeometria(unittest.TestCase):
    def test_distanza(self):
        self.assertAlmostEqual(gi.distanza_km([12.0, 42.0], [12.0, 43.0]), 111.2, delta=0.2)

    def test_tratto_tra_km(self):
        punti = [[12.0, 42.0], [12.0, 42.1], [12.0, 42.2]]
        cum = gi.km_progressivi(punti)
        linea = gi.tratto_tra_km(punti, cum, 5, 15)
        self.assertEqual(len(linea), 3)  # inizio, punto intermedio, fine
        self.assertAlmostEqual(gi.km_progressivi(linea)[-1], 10, delta=0.01)


class TestGenera(unittest.TestCase):
    def setUp(self):
        self.dati = gi.genera(ORA, tracciati=TRACCIATI)

    def test_formato_comune(self):
        self.assertEqual(self.dati["type"], "FeatureCollection")
        for f in self.dati["features"]:
            p = f["properties"]
            self.assertIn(f["geometry"]["type"], {"Point", "LineString"})
            self.assertEqual(p["categoria"], "incidente")
            self.assertIn(p["gravita"], GRAVITA)
            self.assertLess(p["inizio"], p["fine"])
            self.assertGreater(datetime.fromisoformat(p["fine"]), ORA)

    def test_coordinate_in_italia(self):
        for f in self.dati["features"]:
            g = f["geometry"]
            punti = [g["coordinates"]] if g["type"] == "Point" else g["coordinates"]
            for lon, lat in punti:
                self.assertTrue(6 <= lon <= 19 and 36 <= lat <= 47.5, f"{f['id']}: {lon}, {lat}")

    def test_eventi_dello_scenario_presenti(self):
        ids = {f["id"] for f in self.dati["features"]}
        self.assertIn("incidente-a12-cantiere-pisa", ids)
        self.assertIn("incidente-a1-coda-incisa", ids)

    def test_deduplica_applicata_e_id_unici(self):
        st = self.dati["statistiche"]
        self.assertLessEqual(st["eventi_dopo_deduplica"], st["segnalazioni_ricevute"])
        ids = [f["id"] for f in self.dati["features"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_senza_rete_usa_i_tracciati_approssimati(self):
        def rete_assente(_):
            raise OSError("rete assente")
        with tempfile.TemporaryDirectory() as d:
            tracciati, reali = gi.carica_tracciati(True, cache=Path(d) / "cache.json", scarica=rete_assente)
        self.assertEqual(reali, 0)
        self.assertEqual(tracciati, TRACCIATI)

    def test_tracciati_scaricati_finiscono_in_cache(self):
        chiamate = []

        def finta_osrm(tratto):
            chiamate.append(tratto["id"])
            return tratto["punti"]

        gi_sleep = gi.time.sleep
        gi.time.sleep = lambda s: None
        try:
            with tempfile.TemporaryDirectory() as d:
                cache = Path(d) / "cache.json"
                _, reali = gi.carica_tracciati(True, cache=cache, scarica=finta_osrm)
                _, reali2 = gi.carica_tracciati(True, cache=cache, scarica=finta_osrm)
        finally:
            gi.time.sleep = gi_sleep
        self.assertEqual(reali, len(gi.TRATTI))
        self.assertEqual(reali2, len(gi.TRATTI))
        self.assertEqual(len(chiamate), len(gi.TRATTI))  # la seconda volta legge la cache


if __name__ == "__main__":
    unittest.main()
