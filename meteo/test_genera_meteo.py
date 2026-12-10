"""Test del generatore dei rischi meteo. Dalla cartella principale: python3 -m unittest discover -s meteo"""

import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

import genera_meteo as gm

ORA = datetime(2026, 12, 10, 9, 30, tzinfo=timezone.utc)
GRAVITA = {"bassa", "media", "alta", "blocco"}


class TestGeneraMeteo(unittest.TestCase):
    def setUp(self):
        self.dati = gm.genera(ORA)

    def test_formato_comune(self):
        self.assertEqual(self.dati["type"], "FeatureCollection")
        self.assertTrue(self.dati["simulato"])
        for f in self.dati["features"]:
            p = f["properties"]
            self.assertEqual(f["geometry"]["type"], "Polygon")
            self.assertEqual(p["categoria"], "meteo")
            self.assertIn(p["gravita"], GRAVITA)
            self.assertTrue(p["descrizione"])
            self.assertLess(p["inizio"], p["fine"])

    def test_coordinate_in_italia_e_poligoni_chiusi(self):
        for f in self.dati["features"]:
            anello = f["geometry"]["coordinates"][0]
            self.assertEqual(anello[0], anello[-1], f["id"])
            for lon, lat in anello:
                self.assertTrue(6 <= lon <= 19 and 36 <= lat <= 47.5, f"{f['id']}: {lon}, {lat}")

    def test_nessuna_allerta_gia_finita(self):
        for f in self.dati["features"]:
            fine = datetime.fromisoformat(f["properties"]["fine"])
            self.assertGreater(fine, ORA, f["id"])

    def test_zona_dello_scenario_sempre_presente_e_attiva(self):
        valico = next(f for f in self.dati["features"] if f["id"] == "meteo-appennino-a1")
        self.assertEqual(valico["properties"]["gravita"], "alta")
        self.assertLessEqual(datetime.fromisoformat(valico["properties"]["inizio"]), ORA)

    def test_stesso_turno_stessi_dati(self):
        piu_tardi = gm.genera(ORA.replace(hour=10, minute=50))  # turno 09:00-12:00
        self.assertEqual(self.dati["features"], piu_tardi["features"])
        turno_dopo = gm.genera(ORA.replace(hour=12, minute=10))
        self.assertNotEqual(self.dati["features"], turno_dopo["features"])

    def test_id_unici(self):
        ids = [f["id"] for f in self.dati["features"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_scrittura(self):
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / "sotto" / "meteo.geojson"
            gm.scrivi_geojson(self.dati, file)
            self.assertEqual(json.loads(file.read_text(encoding="utf-8")), self.dati)
            self.assertEqual([p.name for p in file.parent.iterdir()], ["meteo.geojson"])  # niente file temporanei


if __name__ == "__main__":
    unittest.main()
