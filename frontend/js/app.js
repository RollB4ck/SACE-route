import { CONFIG, VEICOLI, CARICHI, GRAVITA, TIPI_INCIDENTE, TIPI_METEO, MODALITA } from "./config.js";
import { loadRisks, loadRoutes, valutaPercorsi, geocodifica, attivoDurante } from "./data.js";

/* ---------- utilità ---------- */

const $ = (sel) => document.querySelector(sel);

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Accetta una data ISO o un numero di millisecondi.
function fmtData(valore) {
  if (valore === null || valore === undefined || valore === "") return "n.d.";
  const d = new Date(valore);
  return isNaN(d) ? esc(valore) : d.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
}

const fmtOra = (d) => d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

function fmtDurata(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}'` : `${m}'`;
}

const fmtNum = (n) => Number(n).toLocaleString("it-IT");
const colore = (g) => GRAVITA[g]?.color ?? "#868e96";
const nomeTipo = (p) =>
  p.categoria === "meteo" ? TIPI_METEO[p.tipo] ?? p.tipo : TIPI_INCIDENTE[p.tipo]?.label ?? p.tipo;
const nomeFonte = (f) => String(f ?? "n.d.").replace(/_/g, " ");
// "Milano, Lombardia, Italia" -> prime tre parti del nome restituito da Nominatim
const nomeBreve = (nome) => String(nome ?? "").split(", ").slice(0, 3).join(", ");

const COLORE_CONSIGLIATO = "#1971c2";
const COLORE_ALTERNATIVA = "#868e96";

/* ---------- stato ---------- */

const stato = {
  rischi: { meteo: [], incidenti: [] },
  aggiornatoAlle: null, // ultima lettura dei file
  generati: { meteo: null, incidenti: null }, // campo generato_il dei file
  simulati: false, // almeno un file dichiara "simulato": true
  percorsiGrezzi: [], // percorsi come arrivano dal routing (servono per rivalutarli)
  percorsi: [], // percorsi valutati e ordinati: il primo è il consigliato
  richiesta: null,
  modalita: null,
  finestra: null, // {da, a}: dalla partenza all'arrivo del percorso più lungo
  selezionato: null,
  avvisoPendente: null,
  filtri: {
    alternative: true,
    meteo: true,
    incidenti: true,
    inattivi: true,
    gravita: { bassa: true, media: true, alta: true, blocco: true },
  },
};

/* ---------- mappa ---------- */

const map = L.map("map", { zoomControl: false }).setView(CONFIG.center, CONFIG.zoom);
L.control.zoom({ position: "topleft" }).addTo(map);
L.tileLayer(CONFIG.tiles.url, {
  attribution: CONFIG.tiles.attribution,
  maxZoom: CONFIG.tiles.maxZoom,
}).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

// Livelli sovrapposti nell'ordine giusto: zone meteo sotto, percorsi in mezzo, eventi sopra.
map.createPane("zone").style.zIndex = 410;
map.createPane("percorsi").style.zIndex = 420;
map.createPane("eventi").style.zIndex = 430;

const layerMeteo = L.layerGroup().addTo(map);
const layerIncidenti = L.layerGroup().addTo(map);
const layerAlternative = L.layerGroup().addTo(map);
const layerConsigliato = L.layerGroup().addTo(map);
const layerPunti = L.layerGroup().addTo(map);

const isAttivo = (f) => attivoDurante(f, stato.finestra);

function popupRischio(p, attivo = true) {
  return `
    <div class="popup">
      <div class="popup-head">
        <span class="badge" style="--c:${colore(p.gravita)}">${esc(GRAVITA[p.gravita]?.label ?? p.gravita)}</span>
        <strong>${esc(nomeTipo(p))}</strong>
      </div>
      <p>${esc(p.descrizione)}</p>
      ${attivo ? "" : `<p class="nota-inattivo">Non attivo durante il viaggio</p>`}
      <dl>
        <dt>Categoria</dt><dd>${esc(p.categoria)}</dd>
        <dt>Fonte</dt><dd>${esc(nomeFonte(p.fonte))}</dd>
        <dt>Dal</dt><dd>${fmtData(p.inizio)}</dd>
        <dt>Al</dt><dd>${fmtData(p.fine)}</dd>
      </dl>
    </div>`;
}

function iconaEvento(p, attivo) {
  const tipo = TIPI_INCIDENTE[p.tipo] ?? TIPI_INCIDENTE.altro;
  return L.divIcon({
    className: "",
    html: `<div class="evento ${attivo ? "" : "inattivo"}" style="--c:${colore(p.gravita)}" title="${esc(tipo.label)}">${tipo.icon}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -12],
  });
}

function visibile(f) {
  if (stato.filtri.gravita[f.properties.gravita] === false) return false;
  return stato.filtri.inattivi || isAttivo(f);
}

function disegnaMeteo() {
  layerMeteo.clearLayers();
  if (!stato.filtri.meteo) return;
  L.geoJSON(stato.rischi.meteo.filter(visibile), {
    pane: "zone",
    style: (f) => {
      const attivo = isAttivo(f);
      return {
        color: colore(f.properties.gravita),
        weight: 1.5,
        opacity: attivo ? 1 : 0.5,
        dashArray: attivo ? null : "4 4",
        fillColor: colore(f.properties.gravita),
        fillOpacity: attivo ? 0.28 : 0.06,
      };
    },
    // eventuali dati meteo puntuali
    pointToLayer: (f, latlng) =>
      L.circleMarker(latlng, { pane: "zone", radius: 8, color: colore(f.properties.gravita), fillOpacity: 0.6 }),
    onEachFeature: (f, layer) => layer.bindPopup(popupRischio(f.properties, isAttivo(f))),
  }).addTo(layerMeteo);
}

function disegnaIncidenti() {
  layerIncidenti.clearLayers();
  if (!stato.filtri.incidenti) return;
  for (const f of stato.rischi.incidenti.filter(visibile)) {
    const p = f.properties;
    const g = f.geometry;
    const attivo = isAttivo(f);
    if (g.type === "Point") {
      L.marker([g.coordinates[1], g.coordinates[0]], { icon: iconaEvento(p, attivo) })
        .bindPopup(popupRischio(p, attivo))
        .addTo(layerIncidenti);
    } else {
      // LineString / Polygon: tratto colorato + icona al centro per renderlo cliccabile
      const shape = L.geoJSON(f, {
        pane: "eventi",
        style: { color: colore(p.gravita), weight: 7, opacity: attivo ? 0.9 : 0.35, lineCap: "round" },
      }).bindPopup(popupRischio(p, attivo));
      shape.addTo(layerIncidenti);
      L.marker(shape.getBounds().getCenter(), { icon: iconaEvento(p, attivo) })
        .bindPopup(popupRischio(p, attivo))
        .addTo(layerIncidenti);
    }
  }
}

function disegnaPercorsi() {
  layerAlternative.clearLayers();
  layerConsigliato.clearLayers();
  for (const r of stato.percorsi) {
    const sel = stato.selezionato === r.properties.id;
    const stile = r.consigliato
      ? { color: COLORE_CONSIGLIATO, weight: sel ? 8 : 6, opacity: 0.95 }
      : { color: sel ? "#495057" : COLORE_ALTERNATIVA, weight: sel ? 6 : 4, opacity: sel ? 0.95 : 0.75, dashArray: "8 8" };
    const popup = `
      <div class="popup">
        <div class="popup-head"><strong>${esc(r.properties.nome ?? r.properties.id)}</strong></div>
        <p class="${r.consigliato ? "ok" : "ko"}">${r.consigliato ? "Percorso consigliato" : "Alternativa scartata"}</p>
        <p>${esc(r.motivo)}</p>
      </div>`;
    const layer = L.geoJSON(r, { pane: "percorsi", style: stile }).bindPopup(popup);
    layer.on("click", () => seleziona(r.properties.id, false));
    if (r.consigliato) {
      // bordo bianco sotto la linea per farla risaltare sulla mappa
      L.geoJSON(r, { pane: "percorsi", interactive: false, style: { color: "#fff", weight: (sel ? 8 : 6) + 4, opacity: 0.9 } }).addTo(layerConsigliato);
      layer.addTo(layerConsigliato);
    } else if (stato.filtri.alternative) {
      layer.addTo(layerAlternative);
    }
  }
}

/* ---------- punti di partenza e arrivo ---------- */

function iconaPunto(lettera) {
  return L.divIcon({ className: "", html: `<div class="punto">${lettera}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
}

// Imposta partenza o destinazione da un punto della mappa e ricalcola.
function impostaPunto(campo, latlng) {
  $(`#${campo}`).value = `${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}`;
  if ($("#modalita").value === "esempio") {
    $("#modalita").value = "osrm";
    stato.avvisoPendente = "Per usare un punto scelto sulla mappa si passa alle strade reali (OSRM).";
  }
  calcola();
}

function disegnaPunti() {
  layerPunti.clearLayers();
  const r = stato.richiesta;
  let a = r?.partenza;
  let b = r?.destinazione;
  if (stato.modalita === "esempio" && stato.percorsi.length) {
    // nello scenario dimostrativo i punti sono gli estremi del percorso
    const c = stato.percorsi[0].geometry.coordinates;
    a = { lat: c[0][1], lon: c[0][0], nome: r.partenza.testo };
    b = { lat: c[c.length - 1][1], lon: c[c.length - 1][0], nome: r.destinazione.testo };
  }
  const trascinabile = stato.modalita !== "esempio";
  for (const [campo, punto, lettera] of [["partenza", a, "A"], ["destinazione", b, "B"]]) {
    if (!punto || punto.lat === undefined) continue;
    const m = L.marker([punto.lat, punto.lon], { icon: iconaPunto(lettera), draggable: trascinabile, zIndexOffset: 1000 })
      .bindTooltip(`${campo === "partenza" ? "Partenza" : "Destinazione"}: ${esc(nomeBreve(punto.nome))}${trascinabile ? "<br><small>Trascina per spostare</small>" : ""}`)
      .addTo(layerPunti);
    m.on("dragend", () => impostaPunto(campo, m.getLatLng()));
  }
}

// Tasto destro (o pressione lunga su telefono): scegli partenza o arrivo sulla mappa.
map.on("contextmenu", (e) => {
  const div = document.createElement("div");
  div.className = "menu-punto";
  div.innerHTML = `<button type="button" data-campo="partenza">Parti da qui</button>
    <button type="button" data-campo="destinazione">Arriva qui</button>`;
  div.querySelectorAll("button").forEach((btn) =>
    btn.addEventListener("click", () => {
      map.closePopup();
      impostaPunto(btn.dataset.campo, e.latlng);
    })
  );
  L.popup().setLatLng(e.latlng).setContent(div).openOn(map);
});

/* ---------- pannello risultati ---------- */

function voceRischio(x) {
  const quando = x.passaggio ? `<span class="quando">passaggio previsto ${fmtData(x.passaggio.da)}</span>` : "";
  return `<li data-rischio="${esc(x.id)}">
      <span class="dot" style="--c:${colore(x.properties.gravita)}"></span>
      <span><strong>${esc(nomeTipo(x.properties))}</strong> · ${esc(x.properties.descrizione)}${quando}</span>
    </li>`;
}

function elencoRischi(r) {
  const attivi = r.rischi.length
    ? `<ul class="rischi">${r.rischi.map(voceRischio).join("")}</ul>`
    : `<p class="muted">Nessun rischio attivo al passaggio.</p>`;
  const inattivi = r.nonAttivi.length
    ? `<p class="muted">Lungo il percorso ma non attivi al passaggio (${r.nonAttivi.length}):</p>
       <ul class="rischi inattivi">${r.nonAttivi.map(voceRischio).join("")}</ul>`
    : "";
  return attivi + inattivi;
}

function cardPercorso(r) {
  const p = r.properties;
  const nRischi = r.rischi.length;
  const gravi = r.conteggio.alta + r.conteggio.blocco;
  const dettagli = [];
  if (p.soste_min) {
    dettagli.push(`Guida ${fmtDurata(p.guida_min)} + soste obbligatorie dell'autista ${fmtDurata(p.soste_min)}`);
  }
  if (p.inquinanti && typeof p.inquinanti === "object") {
    dettagli.push(`Altri inquinanti: ${Object.entries(p.inquinanti).map(([k, v]) => `${esc(k)} ${fmtNum(v)} kg`).join(" · ")}`);
  }
  return `
    <article class="card ${r.consigliato ? "consigliato" : "scartato"} ${stato.selezionato === p.id ? "sel" : ""}" data-id="${esc(p.id)}" tabindex="0">
      <header>
        <span class="tag">${r.consigliato ? "Consigliato" : "Scartato"}</span>
        <h3>${esc(p.nome ?? p.id)}</h3>
      </header>
      <div class="stats">
        <div><span class="v">${fmtNum(p.km)}</span><span class="l">km</span></div>
        <div><span class="v">${p.durata_min !== undefined ? fmtDurata(p.durata_min) : "n.d."}</span><span class="l">tempo stimato</span></div>
        <div><span class="v">${p.co2_kg !== undefined ? fmtNum(p.co2_kg) : "n.d."}</span><span class="l">kg CO2</span></div>
        <div class="${gravi ? "warn" : ""}"><span class="v">${nRischi}</span><span class="l">rischi</span></div>
      </div>
      <p class="motivo">${esc(r.motivo)}</p>
      ${dettagli.map((d) => `<p class="dettaglio">${d}</p>`).join("")}
      <details ${r.consigliato ? "open" : ""}>
        <summary>Rischi incontrati (${nRischi})</summary>
        ${elencoRischi(r)}
      </details>
    </article>`;
}

function notaMetodo() {
  const parti = ["La CO2 è una stima basata su fattori medi per tipo di veicolo, non una misura reale."];
  if (stato.modalita === "osrm") {
    parti.push("Percorsi calcolati con OSRM (profilo auto): non tiene conto di divieti per mezzi pesanti e non evita le zone di rischio. I tempi sono corretti per la velocità del mezzo e le soste obbligatorie.");
  }
  if (stato.richiesta?.ora_partenza) {
    parti.push("Un rischio conta solo se è attivo nel momento stimato in cui il mezzo passa da lì.");
  }
  return parti.join(" ");
}

function disegnaRisultati() {
  const box = $("#risultati");
  if (!stato.percorsi.length) {
    box.innerHTML = "";
    return;
  }
  const [best, ...altri] = stato.percorsi;
  box.innerHTML = `
    <div class="titolo-risultati">
      <h2>Percorso consigliato</h2>
      <div class="azioni">
        <button type="button" id="btn-stampa" title="Stampa o salva in PDF un report del calcolo">Report PDF</button>
        <button type="button" id="btn-json" title="Scarica i risultati in formato JSON">JSON</button>
      </div>
    </div>
    ${cardPercorso(best)}
    ${altri.length ? `<h2>Alternative scartate</h2>${altri.map(cardPercorso).join("")}` : ""}
    <p class="nota">${esc(notaMetodo())}</p>`;

  $("#btn-stampa").addEventListener("click", stampaReport);
  $("#btn-json").addEventListener("click", scaricaJson);
  box.querySelectorAll(".card").forEach((el) => {
    const id = el.dataset.id;
    el.addEventListener("click", (e) => {
      if (e.target.closest("summary, li")) return;
      seleziona(id, true);
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") seleziona(id, true);
    });
  });
  box.querySelectorAll("li[data-rischio]").forEach((li) => {
    li.addEventListener("click", () => mostraRischio(li.dataset.rischio));
  });
}

function seleziona(id, zoom) {
  stato.selezionato = id;
  disegnaPercorsi();
  disegnaRisultati();
  const r = stato.percorsi.find((x) => x.properties.id === id);
  if (r && zoom) map.fitBounds(L.geoJSON(r).getBounds(), { padding: [40, 40] });
  document.querySelector(`.card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function mostraRischio(id) {
  const f = [...stato.rischi.meteo, ...stato.rischi.incidenti].find((x) => x.id === id);
  if (!f) return;
  const b = L.geoJSON(f).getBounds();
  const centro = b.getCenter();
  if (f.geometry.type === "Point") map.setView(centro, Math.max(map.getZoom(), 10));
  else map.fitBounds(b, { padding: [60, 60], maxZoom: 10 });
  L.popup().setLatLng(centro).setContent(popupRischio(f.properties, isAttivo(f))).openOn(map);
}

/* ---------- report (stampa / PDF) e JSON ---------- */

const descriviRischio = (x) => ({
  categoria: x.properties.categoria,
  tipo: x.properties.tipo,
  gravita: x.properties.gravita,
  descrizione: x.properties.descrizione,
  fonte: x.properties.fonte,
  inizio: x.properties.inizio ?? null,
  fine: x.properties.fine ?? null,
  passaggio_previsto: x.passaggio ? new Date(x.passaggio.da).toISOString() : null,
});

function datiReport() {
  const r = stato.richiesta;
  return {
    generato_il: new Date().toISOString(),
    richiesta: {
      partenza: { testo: r.partenza.testo, nome: r.partenza.nome ?? null, lat: r.partenza.lat ?? null, lon: r.partenza.lon ?? null },
      destinazione: { testo: r.destinazione.testo, nome: r.destinazione.nome ?? null, lat: r.destinazione.lat ?? null, lon: r.destinazione.lon ?? null },
      ora_partenza: r.ora_partenza,
      veicolo: VEICOLI[r.veicolo].label,
      carico: CARICHI[r.carico].label,
    },
    calcolo_percorsi: MODALITA[stato.modalita],
    dati_simulati: datiSimulati(),
    rischi_aggiornati_il: stato.aggiornatoAlle?.toISOString() ?? null,
    meteo_generato_il: stato.generati.meteo,
    incidenti_generati_il: stato.generati.incidenti,
    criteri: ["sicurezza del carico: blocchi, poi rischi alti, poi rischi medi", "CO2 stimata", "tempo", "distanza"],
    nota: notaMetodo(),
    percorsi: stato.percorsi.map((p) => ({
      nome: p.properties.nome,
      consigliato: p.consigliato,
      motivo: p.motivo,
      km: p.properties.km,
      durata_min: p.properties.durata_min,
      guida_min: p.properties.guida_min ?? null,
      soste_min: p.properties.soste_min ?? null,
      co2_kg: p.properties.co2_kg,
      inquinanti_kg: p.properties.inquinanti ?? null,
      rischi: p.rischi.map(descriviRischio),
      rischi_non_attivi_al_passaggio: p.nonAttivi.map(descriviRischio),
    })),
  };
}

function htmlReport(d) {
  const righe = d.percorsi
    .map(
      (p) => `<tr class="${p.consigliato ? "consigliato" : ""}">
        <td><strong>${esc(p.nome)}</strong><br>${p.consigliato ? "Consigliato" : "Scartato"}</td>
        <td>${fmtNum(p.km)}</td><td>${fmtDurata(p.durata_min)}</td><td>${fmtNum(p.co2_kg)}</td>
        <td>${p.rischi.length}</td><td>${esc(p.motivo)}</td></tr>`
    )
    .join("");
  const best = d.percorsi[0];
  const rischiBest = best.rischi.length
    ? `<table><thead><tr><th>Rischio</th><th>Gravità</th><th>Fonte</th><th>Validità</th><th>Passaggio previsto</th></tr></thead><tbody>
        ${best.rischi
          .map(
            (x) => `<tr><td>${esc(x.descrizione)}</td><td>${esc(x.gravita)}</td><td>${esc(nomeFonte(x.fonte))}</td>
              <td>${fmtData(x.inizio)} – ${fmtData(x.fine)}</td><td>${fmtData(x.passaggio_previsto)}</td></tr>`
          )
          .join("")}</tbody></table>`
    : "<p>Nessun rischio attivo lungo il percorso consigliato.</p>";
  return `
    <h1>SACE Route · Report del percorso</h1>
    <p class="meta">Generato il ${fmtData(d.generato_il)}${d.dati_simulati ? " · <strong>meteo e traffico simulati, non sono dati reali</strong>" : ""}</p>
    <table class="kv">
      <tr><th>Partenza</th><td>${esc(d.richiesta.partenza.nome ? nomeBreve(d.richiesta.partenza.nome) : d.richiesta.partenza.testo)}</td></tr>
      <tr><th>Destinazione</th><td>${esc(d.richiesta.destinazione.nome ? nomeBreve(d.richiesta.destinazione.nome) : d.richiesta.destinazione.testo)}</td></tr>
      <tr><th>Partenza prevista</th><td>${fmtData(d.richiesta.ora_partenza)}</td></tr>
      <tr><th>Veicolo · carico</th><td>${esc(d.richiesta.veicolo)} · ${esc(d.richiesta.carico)}</td></tr>
      <tr><th>Calcolo percorsi</th><td>${esc(d.calcolo_percorsi)}</td></tr>
      <tr><th>Dati meteo generati il</th><td>${fmtData(d.meteo_generato_il)}</td></tr>
      <tr><th>Dati traffico generati il</th><td>${fmtData(d.incidenti_generati_il)}</td></tr>
    </table>
    <h2>Percorsi valutati</h2>
    <table><thead><tr><th>Percorso</th><th>km</th><th>Tempo</th><th>kg CO2</th><th>Rischi</th><th>Motivo</th></tr></thead>
      <tbody>${righe}</tbody></table>
    <h2>Rischi lungo il percorso consigliato</h2>
    ${rischiBest}
    <h2>Metodo</h2>
    <p>Criteri in ordine di priorità: ${d.criteri.map(esc).join("; ")}.</p>
    <p>${esc(d.nota)}</p>
    <p class="meta">Prototipo di studenti per la SACE Export Challenge 2026. Non è un servizio SACE né è approvato da SACE.</p>`;
}

function stampaReport() {
  if (!stato.percorsi.length) return;
  $("#report").innerHTML = htmlReport(datiReport());
  window.print();
}

function scaricaJson() {
  if (!stato.percorsi.length) return;
  const blob = new Blob([JSON.stringify(datiReport(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `sace-route-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- legenda e filtri ---------- */

function controlloLegenda() {
  const ctl = L.control({ position: "bottomright" });
  ctl.onAdd = () => {
    const div = L.DomUtil.create("div", "panel legenda");
    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    const gravita = Object.entries(GRAVITA)
      .map(
        ([k, g]) => `<label class="riga">
          <input type="checkbox" data-gravita="${k}" checked>
          <span class="swatch" style="--c:${g.color}"></span>${g.label}</label>`
      )
      .join("");
    const icone = Object.entries(TIPI_INCIDENTE)
      .filter(([k]) => k !== "altro")
      .map(([, t]) => `<span class="riga"><span class="evento mini" style="--c:#495057">${t.icon}</span>${t.label}</span>`)
      .join("");
    div.innerHTML = `
      <button class="toggle" type="button" aria-expanded="true">Legenda e filtri</button>
      <div class="contenuto">
        <h4>Livelli</h4>
        <label class="riga"><input type="checkbox" data-layer="meteo" checked> Zone di rischio meteo</label>
        <label class="riga"><input type="checkbox" data-layer="incidenti" checked> Incidenti e chiusure</label>
        <label class="riga"><input type="checkbox" data-layer="alternative" checked> Alternative scartate</label>
        <label class="riga"><input type="checkbox" data-layer="inattivi" checked><span class="swatch tenue"></span>Non attivi durante il viaggio</label>
        <h4>Percorsi</h4>
        <span class="riga"><span class="linea" style="--c:${COLORE_CONSIGLIATO}"></span>Consigliato</span>
        <span class="riga"><span class="linea tratteggio" style="--c:${COLORE_ALTERNATIVA}"></span>Alternativa scartata</span>
        <span class="riga"><span class="punto mini">A</span><span class="punto mini">B</span>Partenza e arrivo</span>
        <h4>Gravità</h4>
        ${gravita}
        <h4>Eventi di traffico</h4>
        <div class="icone">${icone}</div>
        <p class="suggerimento">Tasto destro sulla mappa (o pressione lunga) per scegliere partenza o arrivo.</p>
      </div>`;

    const toggle = div.querySelector(".toggle");
    const imposta = (chiuso) => {
      div.classList.toggle("chiuso", chiuso);
      toggle.setAttribute("aria-expanded", String(!chiuso));
    };
    // sui telefoni la legenda parte chiusa per non coprire la mappa
    imposta(window.matchMedia("(max-width: 800px)").matches);
    toggle.addEventListener("click", () => imposta(!div.classList.contains("chiuso")));
    div.querySelectorAll("input[data-layer]").forEach((cb) =>
      cb.addEventListener("change", () => {
        stato.filtri[cb.dataset.layer] = cb.checked;
        ridisegnaMappa();
      })
    );
    div.querySelectorAll("input[data-gravita]").forEach((cb) =>
      cb.addEventListener("change", () => {
        stato.filtri.gravita[cb.dataset.gravita] = cb.checked;
        ridisegnaMappa();
      })
    );
    return div;
  };
  return ctl;
}

function ridisegnaMappa() {
  disegnaMeteo();
  disegnaIncidenti();
  disegnaPercorsi();
  disegnaPunti();
}

/* ---------- avvisi ---------- */

// Avvisi del calcolo (spariscono al calcolo successivo).
function avviso(msg, tipo = "info") {
  $("#avvisi").insertAdjacentHTML("beforeend", `<div class="avviso ${tipo}">${esc(msg)}</div>`);
}

const datiSimulati = () => CONFIG.datiSimulati || stato.simulati;

// Stato delle sorgenti dati (restano finché non arriva un aggiornamento).
function mostraStatoDati(messaggi) {
  $("#avvisi-dati").innerHTML = messaggi.map(([m, tipo]) => `<div class="avviso ${tipo}">${esc(m)}</div>`).join("");
  document.body.classList.toggle("dati-simulati", datiSimulati());
  const date = Object.values(stato.generati).filter(Boolean).map(Date.parse);
  const generati = date.length ? `generati il ${fmtData(Math.min(...date))}` : "senza data di generazione";
  const letti = stato.aggiornatoAlle ? fmtOra(stato.aggiornatoAlle) : "n.d.";
  $("#stato-dati").textContent =
    `Dati meteo e traffico${datiSimulati() ? " simulati" : ""} ${generati} · ricontrollati alle ${letti}, ` +
    `poi ogni ${CONFIG.aggiornamentoMinuti} minuti`;
}

/* ---------- dati e calcolo ---------- */

async function caricaRischi() {
  const [meteo, incidenti] = await Promise.all([loadRisks("meteo"), loadRisks("incidenti")]);
  const messaggi = [];
  for (const [kind, res] of [["meteo", meteo], ["incidenti", incidenti]]) {
    if (res.error) {
      // se l'aggiornamento fallisce si tengono i dati precedenti
      const vecchi = stato.rischi[kind].length ? " Restano i dati precedenti." : "";
      messaggi.push([res.error + vecchi, "errore"]);
    } else {
      stato.rischi[kind] = res.features;
      stato.generati[kind] = res.generatoIl;
      if (res.simulato) stato.simulati = true;
      const ore = res.generatoIl ? (Date.now() - Date.parse(res.generatoIl)) / 3600000 : 0;
      if (ore > CONFIG.datiVecchiOre) {
        messaggi.push([
          `I dati ${kind} sono di ${Math.floor(ore)} ore fa: lo script che li aggiorna non sta girando.`,
          "warn",
        ]);
      }
    }
    if (res.avviso) messaggi.push([res.avviso, "warn"]);
  }
  stato.aggiornatoAlle = new Date();
  mostraStatoDati(messaggi);
}

// Valuta i percorsi con i rischi attuali e ridisegna tutto.
function valutaEDisegna() {
  const t0 = stato.richiesta?.ora_partenza ?? null;
  stato.percorsi = valutaPercorsi(stato.percorsiGrezzi, [...stato.rischi.meteo, ...stato.rischi.incidenti], t0);
  const durataMax = Math.max(0, ...stato.percorsi.map((p) => p.properties.durata_min || 0));
  stato.finestra = t0 ? { da: Date.parse(t0), a: Date.parse(t0) + durataMax * 60000 } : null;
  if (!stato.percorsi.some((p) => p.properties.id === stato.selezionato)) {
    stato.selezionato = stato.percorsi[0]?.properties.id ?? null;
  }
  ridisegnaMappa();
  disegnaRisultati();
}

async function aggiornamentoPeriodico() {
  const prima = stato.percorsi[0]?.properties.id;
  await caricaRischi();
  if (!stato.percorsiGrezzi.length) {
    ridisegnaMappa();
    return;
  }
  valutaEDisegna();
  const nuovo = stato.percorsi[0];
  if (prima && nuovo && nuovo.properties.id !== prima) {
    avviso(`Dati aggiornati: ora il percorso consigliato è "${nuovo.properties.nome}".`, "warn");
  }
}

function popolaSelect(sel, opzioni, predefinito) {
  sel.innerHTML = Object.entries(opzioni)
    .map(([k, o]) => `<option value="${k}" ${k === predefinito ? "selected" : ""}>${esc(typeof o === "string" ? o : o.label)}</option>`)
    .join("");
}

function oraLocaleISO(d = new Date()) {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d - off).toISOString().slice(0, 16);
}

function mostraTrovato(campo, punto) {
  $(`#trovato-${campo}`).textContent = punto?.nome ? `→ ${nomeBreve(punto.nome)}` : "";
}

async function calcola(e) {
  e?.preventDefault();
  const form = $("#form-percorso");
  const dati = Object.fromEntries(new FormData(form));
  const modalita = dati.modalita;
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  $("#avvisi").innerHTML = "";
  if (stato.avvisoPendente) {
    avviso(stato.avvisoPendente, "info");
    stato.avvisoPendente = null;
  }
  document.body.classList.toggle("percorsi-esempio", modalita === "esempio");

  try {
    const partenza = { testo: dati.partenza.trim() };
    const destinazione = { testo: dati.destinazione.trim() };
    if (modalita === "esempio") {
      mostraTrovato("partenza", null);
      mostraTrovato("destinazione", null);
    } else {
      btn.textContent = "Cerco le località…";
      Object.assign(partenza, await geocodifica(partenza.testo));
      mostraTrovato("partenza", partenza);
      Object.assign(destinazione, await geocodifica(destinazione.testo));
      mostraTrovato("destinazione", destinazione);
    }

    const richiesta = {
      partenza,
      destinazione,
      veicolo: dati.veicolo,
      carico: dati.carico,
      ora_partenza: dati.ora_partenza ? new Date(dati.ora_partenza).toISOString() : null,
    };
    btn.textContent = "Calcolo del percorso…";
    const features = await loadRoutes(richiesta, modalita);

    if (modalita === "esempio" && !(/milano/i.test(partenza.testo) && /roma/i.test(destinazione.testo))) {
      avviso("Lo scenario dimostrativo ha solo il percorso Milano → Roma. Per altre località scegli «Strade reali».", "warn");
    }

    stato.richiesta = richiesta;
    stato.modalita = modalita;
    stato.percorsiGrezzi = features;
    stato.selezionato = null;
    valutaEDisegna();

    if (stato.percorsi.length) {
      const tutti = L.featureGroup(stato.percorsi.map((r) => L.geoJSON(r)));
      map.fitBounds(tutti.getBounds(), { padding: [30, 30] });
    } else {
      avviso("Nessun percorso trovato.", "warn");
    }
  } catch (err) {
    const rete = err instanceof TypeError; // fetch fallita: servizio non raggiungibile
    const msg = rete
      ? "servizio non raggiungibile (controlla la connessione internet). Puoi usare lo «Scenario dimostrativo», che funziona anche offline."
      : err.message;
    avviso(`Errore nel calcolo del percorso: ${msg}`, "errore");
  } finally {
    btn.disabled = false;
    btn.textContent = "Calcola percorso";
  }
}

/* ---------- avvio ---------- */

async function avvio() {
  popolaSelect($("#veicolo"), VEICOLI, "autoarticolato");
  popolaSelect($("#carico"), CARICHI, "generico");
  const modalita = { ...MODALITA };
  if (!CONFIG.routing.progettoUrl) delete modalita.progetto;
  const predefinita = modalita[CONFIG.routing.modalita] ? CONFIG.routing.modalita : "osrm";
  popolaSelect($("#modalita"), modalita, predefinita);

  $("#ora_partenza").value = oraLocaleISO();
  if (CONFIG.datiSimulati) {
    document.body.classList.add("dati-simulati");
    $("#nota-data").textContent =
      "Le allerte simulate coprono all'incirca le prossime 24 ore: con partenze più lontane i rischi risultano scaduti.";
  }

  $("#form-percorso").addEventListener("submit", calcola);
  controlloLegenda().addTo(map);
  map.attributionControl.addAttribution(
    'Percorsi <a href="https://project-osrm.org/">OSRM</a> · Ricerca <a href="https://nominatim.org/">Nominatim</a>'
  );

  await caricaRischi();
  ridisegnaMappa();
  await calcola();
  setInterval(aggiornamentoPeriodico, CONFIG.aggiornamentoMinuti * 60000);
}

avvio();
