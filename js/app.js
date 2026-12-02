/**
 * Liga Yu-Gi-Oh! Paysandú (Comunidad RescueRiboh) — Lógica Principal (Vanilla JS)
 * - Inicializa el carrusel responsivo con Swiper.js
 * - Carga e inyecta dinámicamente data/eventos.json y data/ranking.json
 * - Incluye filtros de encuentros y buscador de jugadores/decks sin tildes
 */

document.addEventListener('DOMContentLoaded', () => {
  aplicarConfiguracion();
  ajustarBasesCompactasMovil();
  inicializarCarrusel();
  cargarTorneoVivo();
  cargarEventos();
  cargarRanking();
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

/**
 * Escapa caracteres especiales HTML para inyectar texto de forma segura.
 * @param {string | number} valor
 * @returns {string}
 */
function escaparHTML(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Normaliza texto a minúsculas y sin tildes para búsquedas flexibles en español.
 * @param {string} texto
 * @returns {string}
 */
function normalizarTexto(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Genera un mensaje claro cuando falla la lectura de un archivo JSON.
 * @param {Error} error
 * @param {string} rutaArchivo
 * @returns {string}
 */
function obtenerMensajeError(error, rutaArchivo) {
  if (window.location.protocol === 'file:') {
    return `No se pudo leer ${rutaArchivo} abriendo el HTML directamente (file://). Usá GitHub Pages o un servidor local (ej. Live Server en VS Code o "python -m http.server").`;
  }
  if (error instanceof SyntaxError) {
    return `Error de formato en ${rutaArchivo}. Revisá que no falte ni sobre ninguna coma o comilla en el archivo JSON.`;
  }
  return `No se pudo cargar ${rutaArchivo} en este momento. Intentá recargar la página.`;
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

/* ================= 2. TORNEO EN VIVO (data/torneo.json) ================= */

const INTERVALO_TORNEO_MS = 60000;
let temporizadorTorneo = null;

async function cargarTorneoVivo() {
  const seccion = document.getElementById('torneo-en-vivo');
  if (!seccion) return;

  try {
    const respuesta = await fetch(`./data/torneo.json?t=${Date.now()}`, { cache: 'no-cache' });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
    const torneo = await respuesta.json();

    if (!torneo || !torneo.torneoActivo) {
      seccion.classList.add('hidden');
      detenerRefrescoTorneo();
      return;
    }

    renderizarTorneoVivo(torneo);
    seccion.classList.remove('hidden');

    // Mientras haya torneo activo, refresca solo cada minuto
    if (!temporizadorTorneo) {
      temporizadorTorneo = setInterval(cargarTorneoVivo, INTERVALO_TORNEO_MS);
    }
  } catch (error) {
    // Sin torneo.json o con error: la sección simplemente no se muestra
    console.warn('Torneo en vivo no disponible:', error);
    seccion.classList.add('hidden');
    detenerRefrescoTorneo();
  }
}

function detenerRefrescoTorneo() {
  if (temporizadorTorneo) {
    clearInterval(temporizadorTorneo);
    temporizadorTorneo = null;
  }
}

function calcularMaxRondasPublico(cantidadJugadores) {
  const n = Number(cantidadJugadores) || 0;
  if (n < 2) return 0;
  if (n === 2) return 1;
  if (n === 3) return 2;
  if (n <= 8) return 3;
  return Math.ceil(Math.log2(n));
}

function renderizarTorneoVivo(torneo) {
  const rondas = Array.isArray(torneo.rondas) ? torneo.rondas : [];
  const ronda = rondas.length ? rondas[rondas.length - 1] : null;
  const totalParticipantes = Array.isArray(torneo.participantes) ? torneo.participantes.length : 0;
  const maxRondas = Number(torneo.maxRondas) || calcularMaxRondasPublico(totalParticipantes);
  const contenedor = document.getElementById('torneo-vivo-mesas');

  document.getElementById('torneo-vivo-titulo').textContent = torneo.titulo || '';
  document.getElementById('torneo-vivo-ronda').textContent = ronda
    ? maxRondas
      ? `Ronda ${ronda.numero} de ${maxRondas}`
      : `Ronda ${ronda.numero}`
    : 'Check-in';

  if (!ronda || !Array.isArray(ronda.mesas) || !ronda.mesas.length) {
    contenedor.innerHTML =
      '<div class="empty-state">Check-in cerrado. En breve se publican los emparejamientos de la Ronda 1.</div>';
    return;
  }

  contenedor.innerHTML = ronda.mesas
    .map((m) => {
      const numMesa = String(m.mesa).padStart(2, '0');
      if (!m.j2) {
        return `
          <article class="mesa-item terminada">
            <div class="mesa-item-top">
              <span class="mesa-item-numero">Mesa ${escaparHTML(numMesa)}</span>
              <span class="mesa-status terminada">Bye (+2)</span>
            </div>
            <p class="mesa-item-jugadores"><strong>${escaparHTML(m.j1)}</strong> avanza con descanso esta ronda</p>
          </article>
        `;
      }

      const terminada = Boolean(m.resultado);
      const ganaJ1 = m.resultado === '2-0' || m.resultado === '2-1';
      const ganaJ2 = m.resultado === '1-2' || m.resultado === '0-2';

      const textoEstado = !terminada
        ? 'En duelo'
        : m.resultado === 'empate'
        ? 'Doble Derrota'
        : 'Finalizada';

      const marcadorCentro = !terminada
        ? 'VS'
        : m.resultado === 'empate'
        ? '0 - 0'
        : escaparHTML(m.resultado.replace('-', ' : '));

      const claseIzq = terminada ? (ganaJ1 ? 'winner' : 'loser') : '';
      const claseDer = terminada ? (ganaJ2 ? 'winner' : 'loser') : '';

      return `
        <article class="mesa-item ${terminada ? 'terminada' : ''}">
          <div class="mesa-item-top">
            <span class="mesa-item-numero">Mesa ${escaparHTML(numMesa)}</span>
            <span class="mesa-status ${terminada ? 'terminada' : 'en-curso'}">${textoEstado}</span>
          </div>
          <div class="playmat-duel">
            <div class="duelist-side side-left ${claseIzq}">
              <span class="duelist-name">${escaparHTML(m.j1)}</span>
            </div>
            <span class="duel-clash-badge">${marcadorCentro}</span>
            <div class="duelist-side side-right ${claseDer}">
              <span class="duelist-name">${escaparHTML(m.j2)}</span>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ================= 3. PRÓXIMOS EVENTOS (data/eventos.json) ================= */

async function cargarEventos() {
  const contenedor = document.getElementById('eventos-contenedor');
  const botonesFiltro = document.querySelectorAll('.filter-btn');
  if (!contenedor) return;

  try {
    const respuesta = await fetch('./data/eventos.json', { cache: 'no-cache' });
    if (!respuesta.ok) {
      throw new Error(`HTTP ${respuesta.status}`);
    }

    const datos = await respuesta.json();
    const listaEventos = Array.isArray(datos) ? datos : (datos.eventos || []);

    renderizarEventos(listaEventos, contenedor, false);

    // Activar filtrado interactivo por tipo de encuentro
    botonesFiltro.forEach((boton) => {
      boton.addEventListener('click', () => {
        botonesFiltro.forEach((b) => b.classList.remove('active'));
        boton.classList.add('active');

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
    contenedor.innerHTML = `<div class="error-state">${escaparHTML(obtenerMensajeError(error, 'data/eventos.json'))}</div>`;
  }
}

function obtenerClaseFormato(formato) {
  const texto = normalizarTexto(formato);
  if (texto.includes('liga') || texto.includes('avanzado') || texto.includes('oficial')) {
    return 'format-avanzado';
  }
  if (texto.includes('reunion') || texto.includes('time wizard')) {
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
                <span><strong>Fecha:</strong> ${escaparHTML(evento.fecha)}</span>
              </li>
              <li>
                <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
                <span><strong>Horario:</strong> ${escaparHTML(evento.horario)}</span>
              </li>
              <li>
                <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                  <circle cx="12" cy="10" r="3"></circle>
                </svg>
                <span><strong>Lugar:</strong> ${escaparHTML(evento.lugar)}</span>
              </li>
            </ul>
          </div>
          ${detalleHTML}
        </article>
      `;
    })
    .join('');
}

/* ================= 4. RANKING DE LA LIGA (data/ranking.json) ================= */

async function cargarRanking() {
  const tbody = document.getElementById('ranking-tbody');
  const etiquetaTemporada = document.getElementById('ranking-temporada');
  const etiquetaActualizacion = document.getElementById('ranking-actualizacion');
  const etiquetaCorte = document.getElementById('ranking-corte');
  const inputBuscador = document.getElementById('buscar-jugador');

  if (!tbody) return;

  try {
    const respuesta = await fetch('./data/ranking.json', { cache: 'no-cache' });
    if (!respuesta.ok) {
      throw new Error(`HTTP ${respuesta.status}`);
    }

    const datos = await respuesta.json();
    const jugadoresCrudos = Array.isArray(datos) ? datos : (datos.jugadores || []);
    const corteTop = Number(datos.corteTop) || 3;

    if (!Array.isArray(datos)) {
      if (datos.temporada && etiquetaTemporada) {
        etiquetaTemporada.textContent = datos.temporada;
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

    // Ordenar automáticamente por puntos descendentes (desempatando por posición declarada)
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

    // Buscador instantáneo por nombre de duelista o deck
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
        <tr class="${claseFilaPodio} ${claseCorte}">
          <td class="cell-pos">
            <span class="pos-badge ${clasePodio}">${pos}</span>
          </td>
          <td>
            <span class="player-name">${escaparHTML(jugador.nombre)}</span>
          </td>
          <td>
            <span class="deck-pill">${escaparHTML(jugador.deck)}</span>
          </td>
          <td class="cell-pts">
            <span class="pts-value">${escaparHTML(jugador.puntos)}</span>
          </td>
        </tr>
      `;
    })
    .join('');
}
