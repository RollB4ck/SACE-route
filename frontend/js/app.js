import { CONFIG, VEICOLI, CARICHI, GRAVITA, TIPI_INCIDENTE, TIPI_METEO } from "./config.js";
import { loadRisks, loadRoutes, valutaPercorsi } from "./data.js";

/* ---------- utilità ---------- */

const $ = (sel) => document.querySelector(sel);

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function fmtData(iso) {
  if (!iso) return "n.d.";
  const d = new Date(iso);
  return isNaN(d) ? esc(iso) : d.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
}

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

const COLORE_CONSIGLIATO = "#1971c2";
const COLORE_ALTERNATIVA = "#868e96";

/* ---------- stato ---------- */

const stato = {
  rischi: { meteo: [], incidenti: [] },
  percorsi: [],
  selezionato: null,
  filtri: {
    alternative: true,
    meteo: true,
    incidenti: true,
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

function popupRischio(p) {
  return `
    <div class="popup">
      <div class="popup-head">
        <span class="badge" style="--c:${colore(p.gravita)}">${esc(GRAVITA[p.gravita]?.label ?? p.gravita)}</span>
        <strong>${esc(nomeTipo(p))}</strong>
      </div>
      <p>${esc(p.descrizione)}</p>
      <dl>
        <dt>Categoria</dt><dd>${esc(p.categoria)}</dd>
        <dt>Fonte</dt><dd>${esc(nomeFonte(p.fonte))}</dd>
        <dt>Dal</dt><dd>${fmtData(p.inizio)}</dd>
        <dt>Al</dt><dd>${fmtData(p.fine)}</dd>
      </dl>
    </div>`;
}

function iconaEvento(p) {
  const tipo = TIPI_INCIDENTE[p.tipo] ?? TIPI_INCIDENTE.altro;
  return L.divIcon({
    className: "",
    html: `<div class="evento" style="--c:${colore(p.gravita)}" title="${esc(tipo.label)}">${tipo.icon}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -12],
  });
}

function visibile(f) {
  return stato.filtri.gravita[f.properties.gravita] !== false;
}

function disegnaMeteo() {
  layerMeteo.clearLayers();
  if (!stato.filtri.meteo) return;
  const features = stato.rischi.meteo.filter(visibile);
  L.geoJSON(features, {
    pane: "zone",
    style: (f) => ({
      color: colore(f.properties.gravita),
      weight: 1.5,
      fillColor: colore(f.properties.gravita),
      fillOpacity: 0.28,
    }),
    // eventuali meteo puntuali
    pointToLayer: (f, latlng) =>
      L.circleMarker(latlng, { pane: "zone", radius: 8, color: colore(f.properties.gravita), fillOpacity: 0.6 }),
    onEachFeature: (f, layer) => layer.bindPopup(popupRischio(f.properties)),
  }).addTo(layerMeteo);
}

function disegnaIncidenti() {
  layerIncidenti.clearLayers();
  if (!stato.filtri.incidenti) return;
  for (const f of stato.rischi.incidenti.filter(visibile)) {
    const p = f.properties;
    const g = f.geometry;
    if (!g) continue;
    if (g.type === "Point") {
      L.marker([g.coordinates[1], g.coordinates[0]], { icon: iconaEvento(p) })
        .bindPopup(popupRischio(p))
        .addTo(layerIncidenti);
    } else {
      // LineString / Polygon: tratto colorato + icona al centro per renderlo cliccabile
      const shape = L.geoJSON(f, {
        pane: "eventi",
        style: { color: colore(p.gravita), weight: 7, opacity: 0.9, lineCap: "round" },
      }).bindPopup(popupRischio(p));
      shape.addTo(layerIncidenti);
      L.marker(shape.getBounds().getCenter(), { icon: iconaEvento(p) })
        .bindPopup(popupRischio(p))
        .addTo(layerIncidenti);
    }
  }
}

function disegnaPercorsi() {
  layerAlternative.clearLayers();
  layerConsigliato.clearLayers();
  for (const r of stato.percorsi) {
    const sel = stato.selezionato === r.properties.id;
    const opts = r.consigliato
      ? { color: COLORE_CONSIGLIATO, weight: sel ? 8 : 6, opacity: 0.95 }
      : { color: sel ? "#495057" : COLORE_ALTERNATIVA, weight: sel ? 6 : 4, opacity: sel ? 0.95 : 0.75, dashArray: "8 8" };
    const popup = `
      <div class="popup">
        <div class="popup-head"><strong>${esc(r.properties.nome ?? r.properties.id)}</strong></div>
        <p class="${r.consigliato ? "ok" : "ko"}">${r.consigliato ? "Percorso consigliato" : "Alternativa scartata"}</p>
        <p>${esc(r.motivo)}</p>
      </div>`;
    const layer = L.geoJSON(r, { pane: "percorsi", style: opts }).bindPopup(popup);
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

/* ---------- pannello risultati ---------- */

function chipsRischi(r) {
  if (!r.rischi.length) return `<p class="muted">Nessun rischio lungo il percorso.</p>`;
  return `<ul class="rischi">${r.rischi
    .map(
      (x) => `<li data-rischio="${esc(x.id)}">
        <span class="dot" style="--c:${colore(x.properties.gravita)}"></span>
        <span><strong>${esc(nomeTipo(x.properties))}</strong> · ${esc(x.properties.descrizione)}</span>
      </li>`
    )
    .join("")}</ul>`;
}

function cardPercorso(r) {
  const p = r.properties;
  const nRischi = r.rischi.length;
  const gravi = r.conteggio.alta + r.conteggio.blocco;
  return `
    <article class="card ${r.consigliato ? "consigliato" : "scartato"} ${stato.selezionato === p.id ? "sel" : ""}" data-id="${esc(p.id)}" tabindex="0">
      <header>
        <span class="tag">${r.consigliato ? "Consigliato" : "Scartato"}</span>
        <h3>${esc(p.nome ?? p.id)}</h3>
      </header>
      <div class="stats">
        <div><span class="v">${fmtNum(p.km)}</span><span class="l">km</span></div>
        <div><span class="v">${fmtDurata(p.durata_min)}</span><span class="l">tempo stimato</span></div>
        <div><span class="v">${fmtNum(p.co2_kg)}</span><span class="l">kg CO2</span></div>
        <div class="${gravi ? "warn" : ""}"><span class="v">${nRischi}</span><span class="l">rischi</span></div>
      </div>
      <p class="motivo">${esc(r.motivo)}</p>
      <details ${r.consigliato ? "open" : ""}>
        <summary>Rischi incontrati (${nRischi})</summary>
        ${chipsRischi(r)}
      </details>
    </article>`;
}

function disegnaRisultati() {
  const box = $("#risultati");
  if (!stato.percorsi.length) {
    box.innerHTML = "";
    return;
  }
  const [best, ...altri] = stato.percorsi;
  box.innerHTML = `
    <h2>Percorso consigliato</h2>
    ${cardPercorso(best)}
    ${altri.length ? `<h2>Alternative scartate</h2>${altri.map(cardPercorso).join("")}` : ""}
    <p class="nota">La CO2 è una stima basata su fattori medi per tipo di veicolo, non una misura reale.</p>`;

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
  const f = [...stato.rischi.meteo, ...stato.rischi.incidenti].find((x) => String(x.id) === id);
  if (!f) return;
  const layer = L.geoJSON(f);
  const b = layer.getBounds();
  const centro = b.getCenter();
  if (f.geometry.type === "Point") map.setView(centro, Math.max(map.getZoom(), 10));
  else map.fitBounds(b, { padding: [60, 60], maxZoom: 10 });
  L.popup().setLatLng(centro).setContent(popupRischio(f.properties)).openOn(map);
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
        <h4>Percorsi</h4>
        <span class="riga"><span class="linea" style="--c:${COLORE_CONSIGLIATO}"></span>Consigliato</span>
        <span class="riga"><span class="linea tratteggio" style="--c:${COLORE_ALTERNATIVA}"></span>Alternativa scartata</span>
        <h4>Gravità</h4>
        ${gravita}
        <h4>Eventi di traffico</h4>
        <div class="icone">${icone}</div>
      </div>`;

    div.querySelector(".toggle").addEventListener("click", (e) => {
      const aperto = div.classList.toggle("chiuso");
      e.currentTarget.setAttribute("aria-expanded", String(!aperto));
    });
    div.querySelectorAll("input[data-layer]").forEach((cb) =>
      cb.addEventListener("change", () => {
        stato.filtri[cb.dataset.layer] = cb.checked;
        ridisegnaTutto();
      })
    );
    div.querySelectorAll("input[data-gravita]").forEach((cb) =>
      cb.addEventListener("change", () => {
        stato.filtri.gravita[cb.dataset.gravita] = cb.checked;
        ridisegnaTutto();
      })
    );
    return div;
  };
  return ctl;
}

function ridisegnaTutto() {
  disegnaMeteo();
  disegnaIncidenti();
  disegnaPercorsi();
}

/* ---------- form ---------- */

function popolaSelect(sel, opzioni, predefinito) {
  sel.innerHTML = Object.entries(opzioni)
    .map(([k, o]) => `<option value="${k}" ${k === predefinito ? "selected" : ""}>${esc(o.label)}</option>`)
    .join("");
}

function avviso(msg, tipo = "info") {
  const box = $("#avvisi");
  if (!msg) {
    box.innerHTML = "";
    return;
  }
  box.insertAdjacentHTML("beforeend", `<div class="avviso ${tipo}">${esc(msg)}</div>`);
}

function oraLocaleISO(d = new Date()) {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d - off).toISOString().slice(0, 16);
}

async function calcola(e) {
  e?.preventDefault();
  const form = $("#form-percorso");
  const dati = Object.fromEntries(new FormData(form));
  const richiesta = {
    partenza: dati.partenza.trim(),
    destinazione: dati.destinazione.trim(),
    veicolo: dati.veicolo,
    carico: dati.carico,
    ora_partenza: dati.ora_partenza ? new Date(dati.ora_partenza).toISOString() : null,
  };

  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Calcolo in corso…";
  avviso(null);
  try {
    const { features, mock } = await loadRoutes(richiesta);
    if (mock) {
      document.body.classList.add("mock");
      const standard = /milano/i.test(richiesta.partenza) && /roma/i.test(richiesta.destinazione);
      if (!standard) {
        avviso("Motore di routing non ancora collegato: viene mostrato il percorso di esempio Milano → Roma.", "warn");
      }
    }
    const rischi = [...stato.rischi.meteo, ...stato.rischi.incidenti];
    stato.percorsi = valutaPercorsi(features, rischi);
    stato.selezionato = stato.percorsi[0]?.properties.id ?? null;
    disegnaPercorsi();
    disegnaRisultati();
    if (stato.percorsi.length) {
      const tutti = L.featureGroup(stato.percorsi.map((r) => L.geoJSON(r)));
      map.fitBounds(tutti.getBounds(), { padding: [30, 30] });
    } else {
      avviso("Nessun percorso trovato.", "warn");
    }
  } catch (err) {
    avviso(`Errore nel calcolo del percorso: ${err.message}`, "errore");
  } finally {
    btn.disabled = false;
    btn.textContent = "Calcola percorso";
  }
}

/* ---------- avvio ---------- */

async function avvio() {
  popolaSelect($("#veicolo"), VEICOLI, "autoarticolato");
  popolaSelect($("#carico"), CARICHI, "generico");
  $("#ora_partenza").value = oraLocaleISO();
  $("#form-percorso").addEventListener("submit", calcola);
  controlloLegenda().addTo(map);

  const [meteo, incidenti] = await Promise.all([loadRisks("meteo"), loadRisks("incidenti")]);
  stato.rischi.meteo = meteo.features;
  stato.rischi.incidenti = incidenti.features;
  disegnaMeteo();
  disegnaIncidenti();
  [meteo.error, incidenti.error].filter(Boolean).forEach((m) => avviso(m, "errore"));
  const errori = $("#avvisi").innerHTML;

  await calcola();
  if (errori) $("#avvisi").insertAdjacentHTML("afterbegin", errori);
}

avvio();
