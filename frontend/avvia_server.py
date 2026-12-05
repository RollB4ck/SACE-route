#!/usr/bin/env python3
"""Server locale per provare il frontend di SACE Route.

Uso (da qualsiasi cartella):
    python3 frontend/avvia_server.py              # porta 8000, apre il browser
    python3 frontend/avvia_server.py --porta 8001
    python3 frontend/avvia_server.py --no-browser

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
import webbrowser
from pathlib import Path

RADICE = Path(__file__).resolve().parent.parent  # cartella principale del repository
PERCORSO_PAGINA = "/frontend/"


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


def main():
    parser = argparse.ArgumentParser(description="Server locale senza cache per il frontend di SACE Route.")
    parser.add_argument("--porta", type=int, default=8000, help="porta da usare (predefinita: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="non aprire il browser automaticamente")
    args = parser.parse_args()

    if not (RADICE / "frontend" / "index.html").exists():
        raise SystemExit(f"Non trovo frontend/index.html in {RADICE}: lo script deve stare nella cartella frontend.")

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
