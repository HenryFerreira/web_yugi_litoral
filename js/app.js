/**
 * Liga Yu-Gi-Oh! Paysandú (Comunidad RescueRiboh) — Lógica principal (Vanilla JS)
 * - Inicializa el carrusel responsivo con Swiper.js
 * - Carga e inyecta dinámicamente data/eventos.json, data/ranking.json y el historial
 * - Incluye filtros de encuentros y buscador de jugadores/decks sin tildes
 */

const LigaCore = window.LigaCore;

document.addEventListener('DOMContentLoaded', () => {
  aplicarConfiguracion();
  ajustarBasesCompactasMovil();
  inicializarCarrusel();
  cargarEventos();
  cargarRanking();
  cargarResumenHistorial();
});

function ajustarBasesCompactasMovil() {
  if (window.matchMedia('(max-width: 720px)').matches) {
    document.querySelectorAll('#bases details.rule-card').forEach((tarjeta) => {
      tarjeta.removeAttribute('open');
    });
  }
}

/* ================= CONFIGURACIÓN GLOBAL (js/config.js) ================= */

function aplicarConfiguracion() {
  if (typeof APP_CONFIG === 'undefined') return;

  const { comunidadNombre, ligaNombre, enlaces = {}, temporadaActual } = APP_CONFIG;

  if (ligaNombre && comunidadNombre) {
    document.title = `${ligaNombre} | Comunidad ${comunidadNombre}`;
  }

  const setTexto = (id, texto) => {
    const el = document.getElementById(id);
    if (el && texto) el.textContent = texto;
  };

  if (comunidadNombre) {
    setTexto('config-comunidad-kicker', `Comunidad ${comunidadNombre} • Paysandú`);
    setTexto('config-nav-cta', `Comunidad ${comunidadNombre}`);
    setTexto('config-whatsapp-label', `Grupo de WhatsApp — ${comunidadNombre}`);
    setTexto('config-coord-comunidad', comunidadNombre);
  }

  if (ligaNombre) {
    setTexto('config-liga-titulo', ligaNombre);
  }

  if (ligaNombre && comunidadNombre) {
    setTexto('config-footer-heading', `${ligaNombre} — ${comunidadNombre}`);
    setTexto(
      'config-copyright',
      `© ${temporadaActual || '2026'} ${ligaNombre} • Comunidad ${comunidadNombre}.`
    );
  }

  if (temporadaActual) {
    setTexto('ranking-temporada', `Temporada ${temporadaActual}`);
  }

  // Enlaces de redes / contacto (oculta automáticamente los que se dejen vacíos "")
  const configurarEnlace = (idLink, idContenedor, url) => {
    const link = document.getElementById(idLink);
    const contenedor = idContenedor ? document.getElementById(idContenedor) : link;
    if (!link) return;

    if (url && url.trim()) {
      link.href = url.trim();
      if (contenedor) contenedor.classList.remove('hidden');
    } else if (contenedor) {
      contenedor.classList.add('hidden');
    }
  };

  configurarEnlace('link-whatsapp', null, enlaces.whatsapp);
  configurarEnlace('link-instagram', 'item-instagram', enlaces.instagram);
  configurarEnlace('link-discord', 'item-discord', enlaces.discord);
}

/* ================= UTILIDADES ================= */

function escaparHTML(valor) {
  return LigaCore.escaparHTML(valor);
}

function normalizarTexto(texto) {
  return LigaCore.normalizarTexto(texto);
}

function obtenerMensajeError(error, rutaArchivo) {
  if (window.location.protocol === 'file:') {
    return `No se pudo leer ${rutaArchivo} abriendo el HTML directamente (file://). Usá GitHub Pages o un servidor local (ej. Live Server en VS Code o "python -m http.server").`;
  }
  if (error instanceof SyntaxError) {
    return `Error de formato en ${rutaArchivo}. Revisá que no falte ni sobre ninguna coma o comilla en el archivo JSON.`;
  }
  return `No se pudo cargar ${rutaArchivo} en este momento. Intentá recargar la página.`;
}

async function obtenerJSON(ruta) {
  const respuesta = await fetch(ruta, { cache: 'no-cache' });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return respuesta.json();
}

/* ================= 1. CARRUSEL (SWIPER.JS) ================= */

function inicializarCarrusel() {
  const contenedorSwiper = document.querySelector('.tournament-swiper');
  if (!contenedorSwiper) return;

  if (typeof Swiper !== 'undefined') {
    new Swiper('.tournament-swiper', {
      loop: true,
      speed: 650,
      grabCursor: true,
      keyboard: {
        enabled: true,
      },
      autoplay: {
        delay: 5000,
        disableOnInteraction: false,
        pauseOnMouseEnter: true,
      },
      pagination: {
        el: '.swiper-pagination',
        clickable: true,
      },
      navigation: {
        nextEl: '.swiper-button-next',
        prevEl: '.swiper-button-prev',
      },
    });
  } else {
    // Respaldo nativo si no hay conexión al CDN de Swiper
    contenedorSwiper.classList.add('swiper-offline');
    const wrapper = contenedorSwiper.querySelector('.swiper-wrapper');
    const btnPrev = contenedorSwiper.querySelector('.swiper-button-prev');
    const btnNext = contenedorSwiper.querySelector('.swiper-button-next');

    if (wrapper && btnPrev && btnNext) {
      btnPrev.addEventListener('click', () => {
        wrapper.scrollBy({ left: -wrapper.clientWidth, behavior: 'smooth' });
      });
      btnNext.addEventListener('click', () => {
        wrapper.scrollBy({ left: wrapper.clientWidth, behavior: 'smooth' });
      });
    }
  }
}

/* ================= 2. PRÓXIMOS EVENTOS (data/eventos.json) ================= */

async function cargarEventos() {
  const contenedor = document.getElementById('eventos-contenedor');
  const botonesFiltro = document.querySelectorAll('.filter-btn');
  if (!contenedor) return;

  try {
    const datos = await obtenerJSON('./data/eventos.json');
    const listaEventos = (Array.isArray(datos) ? datos : datos.eventos || [])
      .map((evento) => ({
        ...evento,
        fechaISO: evento.fechaISO || '',
        fechaLegible: LigaCore.formatearFechaISO(evento.fechaISO) || evento.fecha || '',
      }))
      .sort((a, b) => String(a.fechaISO).localeCompare(String(b.fechaISO)));

    renderizarEventos(listaEventos, contenedor, false);

    botonesFiltro.forEach((boton) => {
      boton.addEventListener('click', () => {
        botonesFiltro.forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-pressed', 'false');
        });
        boton.classList.add('active');
        boton.setAttribute('aria-pressed', 'true');

        const formatoSeleccionado = boton.dataset.formato || 'todos';
        if (formatoSeleccionado === 'todos') {
          renderizarEventos(listaEventos, contenedor, false);
        } else {
          const filtrados = listaEventos.filter((evento) =>
            normalizarTexto(evento.formato).includes(normalizarTexto(formatoSeleccionado))
          );
          renderizarEventos(filtrados, contenedor, true);
        }
      });
    });
  } catch (error) {
    console.error('Error al cargar eventos.json:', error);
    contenedor.innerHTML = `<div class="error-state">${escaparHTML(
      obtenerMensajeError(error, 'data/eventos.json')
    )}</div>`;
  }
}

function obtenerClaseFormato(formato) {
  const texto = normalizarTexto(formato);
  if (texto.includes('liga') || texto.includes('avanzado') || texto.includes('oficial')) {
    return 'format-avanzado';
  }
  if (texto.includes('reunion')) {
    return 'format-time-wizard';
  }
  return 'format-default';
}

function renderizarEventos(eventos, contenedor, esFiltroActivo) {
  if (!eventos.length) {
    const mensaje = esFiltroActivo
      ? 'No hay encuentros publicados en esta categoría por el momento.'
      : 'Próximamente se publicarán las siguientes fechas y reuniones coordinadas junto a la comunidad RescueRiboh.';
    contenedor.innerHTML = `<div class="empty-state">${mensaje}</div>`;
    return;
  }

  contenedor.innerHTML = eventos
    .map((evento) => {
      const claseFormato = obtenerClaseFormato(evento.formato);
      const claseTarjeta = claseFormato === 'format-time-wizard' ? 'card-reunion' : '';
      const detalleHTML = evento.detalle
        ? `<p class="event-description">${escaparHTML(evento.detalle)}</p>`
        : '';

      return `
        <article class="event-card ${claseTarjeta}">
          <div>
            <div class="event-top">
              <span class="format-badge ${claseFormato}">${escaparHTML(evento.formato || 'General')}</span>
              ${evento.estado ? `<span class="event-status">${escaparHTML(evento.estado)}</span>` : ''}
            </div>

            <h3 class="event-title">${escaparHTML(evento.titulo)}</h3>

            <ul class="event-meta">
              <li>
                <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                  <line x1="16" y1="2" x2="16" y2="6"></line>
                  <line x1="8" y1="2" x2="8" y2="6"></line>
                  <line x1="3" y1="10" x2="21" y2="10"></line>
                </svg>
                <span><strong>Fecha:</strong> ${escaparHTML(evento.fechaLegible || 'A confirmar')}</span>
              </li>
              <li>
                <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
                <span><strong>Horario:</strong> ${escaparHTML(evento.horario || 'A confirmar')}</span>
              </li>
              <li>
                <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                  <circle cx="12" cy="10" r="3"></circle>
                </svg>
                <span><strong>Lugar:</strong> ${escaparHTML(evento.lugar || 'A confirmar')}</span>
              </li>
            </ul>
          </div>
          ${detalleHTML}
        </article>
      `;
    })
    .join('');
}

/* ================= 3. RANKING DE LA LIGA (data/ranking.json) ================= */

async function cargarRanking() {
  const tbody = document.getElementById('ranking-tbody');
  const etiquetaTemporada = document.getElementById('ranking-temporada');
  const etiquetaActualizacion = document.getElementById('ranking-actualizacion');
  const etiquetaCorte = document.getElementById('ranking-corte');
  const inputBuscador = document.getElementById('buscar-jugador');

  if (!tbody) return;

  try {
    const datos = await obtenerJSON('./data/ranking.json');
    const jugadoresCrudos = Array.isArray(datos) ? datos : datos.jugadores || [];
    const corteTop = Number(datos.corteTop) || 3;

    if (!Array.isArray(datos)) {
      const temporadaConfigurada =
        typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual;
      if (etiquetaTemporada) {
        etiquetaTemporada.textContent = temporadaConfigurada
          ? `Temporada ${temporadaConfigurada}`
          : datos.temporada || 'Temporada Activa';
      }
      if (datos.ultimaActualizacion && etiquetaActualizacion) {
        const esFecha = /^\d/.test(datos.ultimaActualizacion);
        etiquetaActualizacion.textContent = esFecha
          ? `Act. ${datos.ultimaActualizacion}`
          : datos.ultimaActualizacion;
      }
      if (etiquetaCorte) {
        etiquetaCorte.textContent = String(corteTop);
      }
    }

    const jugadoresOrdenados = [...jugadoresCrudos]
      .sort((a, b) => {
        const difPuntos = (Number(b.puntos) || 0) - (Number(a.puntos) || 0);
        if (difPuntos !== 0) return difPuntos;
        return (Number(a.posicion) || 999) - (Number(b.posicion) || 999);
      })
      .map((jugador, indice) => ({
        ...jugador,
        posicionReal: indice + 1,
      }));

    renderizarTablaRanking(jugadoresOrdenados, tbody, corteTop, false);

    if (inputBuscador) {
      inputBuscador.addEventListener('input', (e) => {
        const termino = normalizarTexto(e.target.value);
        if (!termino) {
          renderizarTablaRanking(jugadoresOrdenados, tbody, corteTop, false);
          return;
        }

        const filtrados = jugadoresOrdenados.filter(
          (j) =>
            normalizarTexto(j.nombre).includes(termino) ||
            normalizarTexto(j.deck).includes(termino)
        );
        renderizarTablaRanking(filtrados, tbody, corteTop, true);
      });
    }
  } catch (error) {
    console.error('Error al cargar ranking.json:', error);
    if (etiquetaActualizacion) {
      etiquetaActualizacion.textContent = 'Sin conexión';
    }
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="error-state">
          ${escaparHTML(obtenerMensajeError(error, 'data/ranking.json'))}
        </td>
      </tr>
    `;
  }
}

function renderizarTablaRanking(jugadores, tbody, corteTop, esBusquedaActiva) {
  if (!jugadores.length) {
    const mensaje = esBusquedaActiva
      ? 'No se encontraron duelistas ni decks con ese criterio.'
      : 'Aún no hay puntajes registrados en esta temporada.';
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="empty-state">${mensaje}</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = jugadores
    .map((jugador) => {
      const pos = jugador.posicionReal;
      const clasePodio = pos <= 3 ? `pos-${pos}` : '';
      const claseFilaPodio = pos <= 3 ? `podium-${pos}` : '';
      const claseCorte = !esBusquedaActiva && pos === corteTop ? 'cutoff-row' : '';

      return `
        <tr class="${claseFilaPodio} ${claseCorte}" data-jugador-id="${escaparHTML(jugador.id || '')}">
          <td class="cell-pos">
            <span class="pos-badge ${clasePodio}">${pos}</span>
          </td>
          <td>
            <span class="player-name">${escaparHTML(jugador.nombre)}</span>
          </td>
          <td>
            <span class="deck-pill">${escaparHTML(jugador.deck || 'Sin especificar')}</span>
          </td>
          <td class="cell-pts">
            <span class="pts-value">${escaparHTML(jugador.puntos)}</span>
          </td>
        </tr>
      `;
    })
    .join('');
}

/* ================= 4. RESUMEN DEL HISTORIAL (data/torneos/index.json) ================= */

async function cargarResumenHistorial() {
  const contenedor = document.getElementById('historial-preview');
  if (!contenedor) return;

  try {
    const datos = await obtenerJSON('./data/torneos/index.json');
    const torneos = (Array.isArray(datos) ? datos : datos.torneos || [])
      .slice()
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))
      .slice(0, 3);

    if (!torneos.length) {
      contenedor.innerHTML =
        '<div class="empty-state">Todavía no hay torneos cerrados. El historial comenzará con la próxima fecha.</div>';
      return;
    }

    contenedor.innerHTML = torneos
      .map((torneo) => {
        const top3 = (torneo.top3 || [])
          .map((id) => (torneo.participantes || []).find((p) => p.jugadorId === id))
          .filter(Boolean)
          .map(
            (p) => `
              <li class="history-top-item">
                <span class="history-top-name">${escaparHTML(p.nombre)}</span>
                <span class="deck-pill">${escaparHTML(p.deck || 'Sin deck')}</span>
              </li>
            `
          )
          .join('');

        const ganador = (torneo.participantes || []).find((p) => p.posicion === 1);

        return `
          <article class="history-preview-card">
            <span class="section-eyebrow">${escaparHTML(LigaCore.formatearFechaISO(torneo.fecha))}</span>
            <h3 class="history-preview-title">${escaparHTML(torneo.titulo)}</h3>
            <p class="history-preview-meta">
              ${torneo.participantesCount || (torneo.participantes || []).length || 0} duelistas • ${torneo.rondas || 0} rondas
              ${ganador ? ` • Campeón: <strong>${escaparHTML(ganador.nombre)}</strong>` : ''}
            </p>
            <ul class="history-top-list">${top3}</ul>
          </article>
        `;
      })
      .join('');
  } catch (error) {
    console.error('Error al cargar el historial:', error);
    contenedor.innerHTML = `<div class="error-state">${escaparHTML(
      obtenerMensajeError(error, 'data/torneos/index.json')
    )}</div>`;
  }
}
