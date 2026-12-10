#!/usr/bin/env python3
"""Server locale per provare il frontend di SACE Route.

Uso (da qualsiasi cartella):
    python3 frontend/avvia_server.py              # porta 8000, apre il browser
    python3 frontend/avvia_server.py --porta 8001
    python3 frontend/avvia_server.py --no-browser
    python3 frontend/avvia_server.py --no-dati    # non generare meteo e traffico

All'avvio, e poi ogni 30 minuti, controlla i dati di meteo e traffico in
data/live/: se mancano o hanno più di 3 ore li rigenera con gli script dei
moduli B (meteo/genera_meteo.py) e C (incidenti/genera_incidenti.py).

Rispetto a "python3 -m http.server":
- dice al browser di NON tenere in cache i file, quindi dopo ogni modifica
  o aggiornamento del codice basta ricaricare la pagina;
- serve sempre la cartella principale del repository (quella che contiene
  frontend/ e data/), da qualunque cartella venga lanciato;
- dichiara il tipo giusto per i file .js (su alcuni Windows il sistema li
  segnala come testo e il browser si rifiuta di eseguirli);
- se la porta è occupata prova automaticamente le successive.
"""

import argparse
import errno
import functools
import http.server
import json
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime, timezone
from pathlib import Path

RADICE = Path(__file__).resolve().parent.parent  # cartella principale del repository
PERCORSO_PAGINA = "/frontend/"

# Dati simulati di meteo e traffico: file prodotto -> script che lo genera.
GENERATORI = {
    RADICE / "data" / "live" / "meteo.geojson": RADICE / "meteo" / "genera_meteo.py",
    RADICE / "data" / "live" / "incidenti.geojson": RADICE / "incidenti" / "genera_incidenti.py",
}
DATI_VALIDI_ORE = 3
CONTROLLO_DATI_MIN = 30


class GestoreSenzaCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
        ".geojson": "application/geo+json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def crea_server(porta, tentativi=10):
    """Crea il server sulla prima porta libera a partire da `porta`."""
    gestore = functools.partial(GestoreSenzaCache, directory=str(RADICE))
    for p in range(porta, porta + tentativi):
        try:
            return http.server.ThreadingHTTPServer(("", p), gestore)
        except OSError as e:
            occupata = e.errno in (errno.EADDRINUSE, 48, 98, 10048) or getattr(e, "winerror", None) == 10048
            if not occupata:
                raise
            print(f"La porta {p} è occupata, provo la {p + 1}...")
    raise SystemExit(f"Nessuna porta libera tra {porta} e {porta + tentativi - 1}.")


def eta_ore(file):
    """Ore passate dal campo generato_il del file (None se manca o è illeggibile)."""
    try:
        testo = json.loads(Path(file).read_text(encoding="utf-8"))["generato_il"]
        generato = datetime.fromisoformat(testo.replace("Z", "+00:00"))
        return (datetime.now(timezone.utc) - generato).total_seconds() / 3600
    except (OSError, ValueError, KeyError, TypeError):
        return None


def aggiorna_dati(forza=False):
    """Rigenera i file di meteo e traffico mancanti o più vecchi di 3 ore.
    Un errore viene stampato ma non ferma il server."""
    for file, script in GENERATORI.items():
        eta = eta_ore(file)
        if not forza and eta is not None and eta < DATI_VALIDI_ORE:
            continue
        try:
            subprocess.run([sys.executable, str(script)], cwd=RADICE, check=True, timeout=300)
        except (OSError, subprocess.SubprocessError) as e:
            print(f"Non sono riuscito a generare {file.name}: {e}")


def aggiorna_dati_periodicamente():
    while True:
        time.sleep(CONTROLLO_DATI_MIN * 60)
        aggiorna_dati()


def main():
    parser = argparse.ArgumentParser(description="Server locale senza cache per il frontend di SACE Route.")
    parser.add_argument("--porta", type=int, default=8000, help="porta da usare (predefinita: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="non aprire il browser automaticamente")
    parser.add_argument("--no-dati", action="store_true", help="non generare i dati simulati di meteo e traffico")
    args = parser.parse_args()

    if not (RADICE / "frontend" / "index.html").exists():
        raise SystemExit(f"Non trovo frontend/index.html in {RADICE}: lo script deve stare nella cartella frontend.")

    if not args.no_dati:
        print("Controllo i dati simulati di meteo e traffico (la prima volta serve qualche secondo)...")
        aggiorna_dati()
        threading.Thread(target=aggiorna_dati_periodicamente, daemon=True).start()

    server = crea_server(args.porta)
    url = f"http://localhost:{server.server_address[1]}{PERCORSO_PAGINA}"
    print(f"Cartella servita: {RADICE}")
    print(f"Apri {url}")
    print("Per fermare il server premi Ctrl+C.")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer fermato.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
