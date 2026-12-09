/**
 * Historial público de torneos — Liga Yu-Gi-Oh! Paysandú (js/historial.js)
 * - Lee data/torneos/index.json (resumen) y carga cada torneo bajo demanda.
 * - No requiere backend: todo es estático y se puede abrir en GitHub Pages.
 */

const LigaCore = window.LigaCore;

const estadoHistorial = {
  torneos: [],
  filtro: '',
  detalleCache: new Map(),
  expandidos: new Set(),
};

document.addEventListener('DOMContentLoaded', () => {
  aplicarConfiguracionHistorial();
  configurarEventosHistorial();
  cargarHistorial();
});

/* ================= CONFIGURACIÓN GLOBAL ================= */

function aplicarConfiguracionHistorial() {
  if (typeof APP_CONFIG === 'undefined') return;

  const { comunidadNombre, ligaNombre, enlaces = {}, temporadaActual } = APP_CONFIG;

  const setTexto = (id, texto) => {
    const el = document.getElementById(id);
    if (el && texto) el.textContent = texto;
  };

  if (comunidadNombre) {
    setTexto('config-comunidad-kicker', `Comunidad ${comunidadNombre} • Paysandú`);
    setTexto('config-nav-cta', `Comunidad ${comunidadNombre}`);
  }
  if (ligaNombre) setTexto('config-liga-titulo', ligaNombre);

  const configurarEnlace = (idLink, url) => {
    const link = document.getElementById(idLink);
    if (!link) return;
    if (url && url.trim()) link.href = url.trim();
    else link.classList.add('hidden');
  };
  configurarEnlace('link-whatsapp', enlaces.whatsapp);
  configurarEnlace('link-instagram', enlaces.instagram);
  configurarEnlace('link-discord', enlaces.discord);

  setTexto(
    'config-copyright',
    `© ${temporadaActual || '2026'} ${ligaNombre || 'Liga Yu-Gi-Oh! Paysandú'} • Comunidad ${
      comunidadNombre || 'RescueRiboh'
    }.`
  );
}

/* ================= UTILIDADES ================= */

function escaparHTML(valor) {
  return LigaCore.escaparHTML(valor);
}

function normalizarTexto(texto) {
  return LigaCore.normalizarTexto(texto);
}

function formatearFecha(fechaISO) {
  return LigaCore.formatearFechaISO(fechaISO) || 'Fecha a confirmar';
}

function obtenerMensajeError(error, rutaArchivo) {
  if (window.location.protocol === 'file:') {
    return `No se pudo leer ${rutaArchivo} abriendo el HTML directamente (file://). Usá GitHub Pages o un servidor local.`;
  }
  if (error instanceof SyntaxError) {
    return `Error de formato en ${rutaArchivo}. Revisá comas y comillas del JSON.`;
  }
  return `No se pudo cargar ${rutaArchivo} en este momento. Intentá recargar la página.`;
}

async function obtenerJSON(ruta) {
  const respuesta = await fetch(ruta, { cache: 'no-cache' });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return respuesta.json();
}

/* ================= EVENTOS ================= */

function configurarEventosHistorial() {
  const buscador = document.getElementById('historial-buscador');
  if (buscador) {
    buscador.addEventListener('input', (e) => {
      estadoHistorial.filtro = e.target.value;
      renderizarHistorial();
    });
  }

  const btnExpandir = document.getElementById('historial-expandir');
  if (btnExpandir) {
    btnExpandir.addEventListener('click', () => {
      estadoHistorial.torneos.forEach((t) => estadoHistorial.expandidos.add(t.id));
      renderizarHistorial();
      document.querySelectorAll('.history-card-body.hidden').forEach((cuerpo) => {
        const id = cuerpo.closest('.history-card')?.dataset.torneoId;
        if (id) cargarDetalleTorneo(id);
      });
    });
  }

  const btnContraer = document.getElementById('historial-contraer');
  if (btnContraer) {
    btnContraer.addEventListener('click', () => {
      estadoHistorial.expandidos.clear();
      renderizarHistorial();
    });
  }

  const lista = document.getElementById('historial-lista');
  if (lista) {
    lista.addEventListener('click', (e) => {
      const boton = e.target.closest('.btn-ver-rondas');
      if (!boton) return;
      const tarjeta = boton.closest('.history-card');
      if (!tarjeta) return;

      const id = tarjeta.dataset.torneoId;
      if (estadoHistorial.expandidos.has(id)) {
        estadoHistorial.expandidos.delete(id);
        renderizarHistorial();
      } else {
        estadoHistorial.expandidos.add(id);
        renderizarHistorial();
        cargarDetalleTorneo(id);
      }
    });
  }
}

/* ================= CARGA PRINCIPAL ================= */

async function cargarHistorial() {
  const contenedor = document.getElementById('historial-lista');
  if (!contenedor) return;

  try {
    const datos = await obtenerJSON('./data/torneos/index.json');
    const lista = Array.isArray(datos) ? datos : datos.torneos || [];

    estadoHistorial.torneos = lista
      .slice()
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

    actualizarKPIs();
    renderizarHistorial();
  } catch (error) {
    console.error('Error al cargar el historial:', error);
    contenedor.innerHTML = `<div class="error-state">${escaparHTML(
      obtenerMensajeError(error, 'data/torneos/index.json')
    )}</div>`;
  }
}

function actualizarKPIs() {
  const torneos = estadoHistorial.torneos;
  const jugadores = new Set();
  let rondas = 0;

  torneos.forEach((t) => {
    rondas += Number(t.rondas) || 0;
    (t.participantes || []).forEach((p) => {
      if (p.jugadorId) jugadores.add(p.jugadorId);
      else if (p.nombre) jugadores.add(normalizarTexto(p.nombre));
    });
  });

  const setTexto = (id, valor) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(valor);
  };

  setTexto('kpi-torneos', torneos.length);
  setTexto('kpi-jugadores', jugadores.size);
  setTexto('kpi-rondas', rondas);
}

/* ================= RENDER ================= */

function textoBuscable(torneo) {
  return normalizarTexto(
    [
      torneo.titulo,
      torneo.fecha,
      ...(torneo.participantes || []).map((p) => `${p.nombre} ${p.deck}`),
    ].join(' ')
  );
}

function renderizarHistorial() {
  const contenedor = document.getElementById('historial-lista');
  if (!contenedor) return;

  const termino = normalizarTexto(estadoHistorial.filtro);
  const lista = estadoHistorial.torneos.filter(
    (t) => !termino || textoBuscable(t).includes(termino)
  );

  if (!lista.length) {
    contenedor.innerHTML = estadoHistorial.torneos.length
      ? '<div class="history-empty">No hay torneos que coincidan con la búsqueda.</div>'
      : '<div class="history-empty">Todavía no hay torneos cerrados. El historial comenzará con la próxima fecha.</div>';
    return;
  }

  contenedor.innerHTML = lista.map((torneo) => tarjetaTorneoHTML(torneo)).join('');
  estadoHistorial.expandidos.forEach((id) => cargarDetalleTorneo(id));
}

function tarjetaTorneoHTML(torneo) {
  const expandido = estadoHistorial.expandidos.has(torneo.id);
  const participantes = (torneo.participantes || [])
    .slice()
    .sort((a, b) => (Number(a.posicion) || 999) - (Number(b.posicion) || 999));

  const top3Ids = torneo.top3 || [];
  const filas = participantes
    .map((p) => {
      const pos = Number(p.posicion) || 0;
      const esTop = top3Ids.includes(p.jugadorId);
      return `
        <tr class="${esTop ? 'top3-row' : ''}">
          <td>${pos || '—'}</td>
          <td>${escaparHTML(p.nombre)}</td>
          <td><span class="deck-pill">${escaparHTML(p.deck || 'Sin deck')}</span></td>
          <td><span class="pts-value">${Number(p.puntos) || 0}</span></td>
          <td>${esTop ? '<span class="top3-tag">TOP 3</span>' : ''}</td>
        </tr>
      `;
    })
    .join('');

  const detalles = estadoHistorial.detalleCache.get(torneo.id);
  const cuerpo = expandido
    ? `<div class="history-card-body" id="detalle-${escaparHTML(torneo.id)}">
        <div class="table-responsive">
          <table class="history-standings-table">
            <thead>
              <tr><th>Pos</th><th>Jugador</th><th>Deck</th><th>Pts</th><th></th></tr>
            </thead>
            <tbody>${filas}</tbody>
          </table>
        </div>
        ${
          detalles
            ? renderizarRondas(detalles)
            : '<div class="loading-state">Cargando rondas...</div>'
        }
      </div>`
    : '';

  const campeon = participantes.find((p) => Number(p.posicion) === 1);

  return `
    <article class="history-card" data-torneo-id="${escaparHTML(torneo.id)}">
      <header class="history-card-header">
        <div>
          <span class="section-eyebrow">${escaparHTML(formatearFecha(torneo.fecha))}</span>
          <h2>${escaparHTML(torneo.titulo)}</h2>
          <p class="history-card-meta">
            ${torneo.participantesCount || participantes.length} duelistas •
            ${torneo.rondas || 0} rondas
            ${campeon ? ` • Campeón: <strong>${escaparHTML(campeon.nombre)}</strong>` : ''}
          </p>
        </div>
        <div class="history-card-actions">
          <button type="button" class="btn-ghost-sm btn-ver-rondas">
            ${expandido ? 'Ocultar detalle' : 'Ver rondas y posiciones'}
          </button>
        </div>
      </header>
      ${cuerpo}
    </article>
  `;
}

function renderizarRondas(registro) {
  const nombres = new Map(
    (registro.participantes || []).map((p) => [p.jugadorId, p.nombre])
  );

  if (!registro.rondas || !registro.rondas.length) {
    return '<p class="empty-state">Este torneo no tiene rondas registradas.</p>';
  }

  return `
    <div class="history-rounds">
      ${registro.rondas
        .map(
          (ronda) => `
          <details>
            <summary>Ronda ${ronda.numero}</summary>
            <ul>
              ${(ronda.mesas || [])
                .map((mesa) => {
                  const j1 = nombres.get(mesa.j1Id) || mesa.j1Id || 'Jugador';
                  const j2 = nombres.get(mesa.j2Id) || mesa.j2Id || '';
                  return mesa.j2Id
                    ? `<li>Mesa ${mesa.mesa}: ${escaparHTML(j1)} <strong>${
                        mesa.resultado === 'empate'
                          ? 'Doble Derrota'
                          : escaparHTML(mesa.resultado || 'Sin resultado')
                      }</strong> ${escaparHTML(j2)}</li>`
                    : `<li>Mesa ${mesa.mesa}: ${escaparHTML(j1)} — <strong>Bye</strong></li>`;
                })
                .join('')}
            </ul>
          </details>
        `
        )
        .join('')}
    </div>
  `;
}

async function cargarDetalleTorneo(id) {
  if (!id || estadoHistorial.detalleCache.has(id)) return;

  const torneo = estadoHistorial.torneos.find((t) => t.id === id);
  const ruta = (torneo && torneo.archivo) || `data/torneos/${id}.json`;

  try {
    const registro = await obtenerJSON(`./${ruta.replace(/^\.?\//, '')}`);
    estadoHistorial.detalleCache.set(id, registro);
    if (estadoHistorial.expandidos.has(id)) renderizarHistorial();
  } catch (error) {
    console.error(`Error al cargar ${ruta}:`, error);
    const contenedor = document.getElementById(`detalle-${id}`);
    if (contenedor) {
      contenedor.innerHTML = `<div class="error-state">${escaparHTML(
        obtenerMensajeError(error, ruta)
      )}</div>`;
    }
  }
}
