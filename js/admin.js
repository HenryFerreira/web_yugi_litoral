/**
 * Panel de Administración — Liga Yu-Gi-Oh! Paysandú • RescueRiboh (js/admin.js)
 * - Autenticación en cliente contra la API oficial de GitHub (Contents API) usando Fine-grained PAT
 * - Cero credenciales guardadas en el repositorio
 * - Sistema de puntos por duelo ganado (Bases Liga Paysandú):
 *   * Ganar match 2-0 -> +2 pts ganador / 0 pts perdedor
 *   * Ganar match 2-1 -> +2 pts ganador / +1 pt perdedor (1 duelo ganado)
 *   * Sin ganador a los 50 min -> Doble derrota: 0 pts para ambos jugadores
 * - Gestión de torneo en curso (Rondas Suizas) persistido en data/torneo.json
 */

const STORAGE_KEY_SESION = 'yugi_litoral_admin_session';
const STORAGE_KEY_LOCAL = 'yugi_litoral_admin_remember';

// Regla única de puntos por resultado (compartida por Ranking y Torneo)
const PUNTOS_RESULTADO = {
  '2-0': { pts1: 2, pts2: 0 },
  '2-1': { pts1: 2, pts2: 1 },
  empate: { pts1: 0, pts2: 0 },
  '1-2': { pts1: 1, pts2: 2 },
  '0-2': { pts1: 0, pts2: 2 },
};
const PUNTOS_BYE = 2;

const TEMPORADA_POR_DEFECTO =
  typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual && APP_CONFIG.ligaNombre
    ? `Temporada ${APP_CONFIG.temporadaActual} — ${APP_CONFIG.ligaNombre}`
    : 'Temporada Activa — Liga Paysandú';

const estado = {
  repo: '',
  branch: 'main',
  token: '',

  // Metadatos y SHA de GitHub para evitar conflictos al hacer commit
  shaRanking: null,
  shaEventos: null,
  shaTorneo: null,

  // Datos editables en memoria
  temporada: TEMPORADA_POR_DEFECTO,
  ultimaActualizacion: '',
  corteTop: 3,
  jugadores: [],
  eventos: [],
  torneo: crearTorneoVacio(),

  // Control de cambios y sesión
  rankingModificado: false,
  eventosModificados: false,
  torneoModificado: false,
  historialMatches: [],
  filtroBusqueda: '',
};

let contadorUid = 1;

document.addEventListener('DOMContentLoaded', () => {
  configurarEventosUI();
  autocompletarRepositorioPorURL();
  restaurarSesionGuardada();
});

/* ================= UTILIDADES Y CODIFICACIÓN UTF-8 / BASE64 ================= */

function escaparHTML(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizarTexto(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function obtenerFechaHoy() {
  const hoy = new Date();
  const dia = String(hoy.getDate()).padStart(2, '0');
  const mes = String(hoy.getMonth() + 1).padStart(2, '0');
  const anio = hoy.getFullYear();
  return `${dia}/${mes}/${anio}`;
}

function limpiarRutaRepo(entrada) {
  return String(entrada ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

/**
 * Decodifica Base64 de la API de GitHub preservando tildes y eñes (UTF-8).
 */
function decodificarBase64UTF8(base64) {
  const limpio = base64.replace(/\s/g, '');
  const binario = atob(limpio);
  const bytes = Uint8Array.from(binario, (caracter) => caracter.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Codifica texto UTF-8 a Base64 válido para PUT /repos/.../contents/...
 */
function codificarUTF8Base64(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  bytes.forEach((byte) => {
    binario += String.fromCharCode(byte);
  });
  return btoa(binario);
}

function mostrarAlerta(mensaje, tipo = 'info') {
  const alerta = document.getElementById('admin-alerta');
  if (!alerta) return;
  alerta.textContent = mensaje;
  alerta.className = `admin-alert ${tipo}`;
  alerta.classList.remove('hidden');

  clearTimeout(mostrarAlerta.timer);
  if (tipo === 'success' || tipo === 'info') {
    mostrarAlerta.timer = setTimeout(() => {
      alerta.classList.add('hidden');
    }, 6500);
  }
}

function ocultarAlerta() {
  const alerta = document.getElementById('admin-alerta');
  if (alerta) alerta.classList.add('hidden');
}

/* ================= DETECCIÓN DE REPO Y SESIÓN ================= */

function autocompletarRepositorioPorURL() {
  const inputRepo = document.getElementById('input-repo');
  if (!inputRepo || inputRepo.value) return;

  // Si está alojado en https://usuario.github.io/nombre-repo/gestion-rescueriboh.html
  if (window.location.hostname.endsWith('.github.io')) {
    const owner = window.location.hostname.replace(/\.github\.io$/i, '');
    const segmentos = window.location.pathname.split('/').filter(Boolean);
    if (owner && segmentos.length >= 2) {
      inputRepo.value = `${owner}/${segmentos[0]}`;
    }
  }
}

function restaurarSesionGuardada() {
  const guardadoLocal = localStorage.getItem(STORAGE_KEY_LOCAL);
  const guardadoSesion = sessionStorage.getItem(STORAGE_KEY_SESION);
  const bruto = guardadoSesion || guardadoLocal;
  if (!bruto) return;

  try {
    const datos = JSON.parse(bruto);
    if (datos.repo) document.getElementById('input-repo').value = datos.repo;
    if (datos.branch) document.getElementById('input-branch').value = datos.branch;
    if (datos.token) {
      document.getElementById('input-token').value = datos.token;
      document.getElementById('check-recordar').checked = Boolean(guardadoLocal);
      iniciarConexionGitHub(datos.repo, datos.branch || 'main', datos.token, Boolean(guardadoLocal));
    }
  } catch {
    sessionStorage.removeItem(STORAGE_KEY_SESION);
    localStorage.removeItem(STORAGE_KEY_LOCAL);
  }
}

/* ================= CONEXIÓN CON API DE GITHUB / MODO LOCAL ================= */

function armarHeadersGitHub(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function iniciarConexionGitHub(repoCrudo, branchCrudo, tokenCrudo, recordar) {
  const repo = limpiarRutaRepo(repoCrudo);
  const branch = branchCrudo.trim() || 'main';
  const token = tokenCrudo.trim();
  const btnConectar = document.getElementById('btn-conectar');

  if (!repo.includes('/')) {
    mostrarAlerta('El repositorio debe tener el formato "usuario/nombre-repositorio".', 'error');
    return;
  }

  try {
    btnConectar.disabled = true;
    btnConectar.textContent = 'Verificando acceso en GitHub...';
    ocultarAlerta();

    // 1. Verificar acceso al repositorio y permisos de escritura
    const respRepo = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: armarHeadersGitHub(token),
      cache: 'no-store',
    });

    if (respRepo.status === 401) {
      throw new Error('Token inválido o vencido. Verificá que hayas copiado bien tu Fine-grained PAT.');
    }
    if (respRepo.status === 404) {
      throw new Error(`No se encontró el repositorio "${repo}" o el token no tiene acceso a él.`);
    }
    if (!respRepo.ok) {
      throw new Error(`GitHub respondió con código HTTP ${respRepo.status}.`);
    }

    const infoRepo = await respRepo.json();
    if (infoRepo.permissions && infoRepo.permissions.push === false) {
      throw new Error('Tu token solo tiene permiso de lectura. Activa "Contents: Read and write" en GitHub.');
    }

    estado.repo = repo;
    estado.branch = branch;
    estado.token = token;

    const payloadSesion = JSON.stringify({ repo, branch, token });
    sessionStorage.setItem(STORAGE_KEY_SESION, payloadSesion);
    if (recordar) {
      localStorage.setItem(STORAGE_KEY_LOCAL, payloadSesion);
    } else {
      localStorage.removeItem(STORAGE_KEY_LOCAL);
    }

    await cargarTodosLosDatos();
    activarVistaPanel(`Conectado a ${repo} (${branch})`);
    mostrarAlerta('Conexión establecida con GitHub. Ya podés editar jugadores y eventos.', 'success');
  } catch (error) {
    mostrarAlerta(error.message || 'Error al conectar con GitHub.', 'error');
  } finally {
    btnConectar.disabled = false;
    btnConectar.textContent = 'Conectar y Abrir Panel';
  }
}

function activarVistaPanel(textoConexion) {
  document.getElementById('vista-login').classList.add('hidden');
  document.getElementById('vista-panel').classList.remove('hidden');
  document.getElementById('btn-cerrar-sesion').classList.remove('hidden');

  const badge = document.getElementById('modo-conexion-badge');
  badge.textContent = textoConexion;
  badge.classList.remove('hidden');
}

function cerrarSesion() {
  if (
    hayCambiosSinGuardar() &&
    !window.confirm('Tenés cambios sin guardar. ¿Seguro que querés cerrar la sesión?')
  ) {
    return;
  }

  sessionStorage.removeItem(STORAGE_KEY_SESION);
  localStorage.removeItem(STORAGE_KEY_LOCAL);
  estado.token = '';
  estado.rankingModificado = false;
  estado.eventosModificados = false;
  estado.torneoModificado = false;
  estado.historialMatches = [];

  document.getElementById('input-token').value = '';
  document.getElementById('vista-panel').classList.add('hidden');
  document.getElementById('vista-login').classList.remove('hidden');
  document.getElementById('btn-cerrar-sesion').classList.add('hidden');
  document.getElementById('modo-conexion-badge').classList.add('hidden');
  ocultarAlerta();
}

/* ================= LECTURA Y ESCRITURA DE ARCHIVOS JSON ================= */

async function obtenerArchivoJSON(rutaRelativa) {
  const url = `https://api.github.com/repos/${estado.repo}/contents/${rutaRelativa}?ref=${encodeURIComponent(estado.branch)}`;
  const resp = await fetch(url, {
    headers: armarHeadersGitHub(estado.token),
    cache: 'no-store',
  });

  if (!resp.ok) {
    const error = new Error(`No se pudo leer ${rutaRelativa} en GitHub (HTTP ${resp.status}).`);
    error.status = resp.status;
    throw error;
  }

  const cuerpo = await resp.json();
  const textoJSON = decodificarBase64UTF8(cuerpo.content);
  return { datos: JSON.parse(textoJSON), sha: cuerpo.sha };
}

/**
 * Igual que obtenerArchivoJSON, pero si el archivo todavía no existe en el repo (404)
 * devuelve un valor por defecto. Al guardar sin SHA, GitHub crea el archivo.
 */
async function obtenerArchivoJSONOpcional(rutaRelativa, valorPorDefecto) {
  try {
    return await obtenerArchivoJSON(rutaRelativa);
  } catch (error) {
    if (error.status === 404) {
      return { datos: valorPorDefecto, sha: null };
    }
    throw error;
  }
}

async function guardarArchivoEnGitHub(rutaRelativa, objetoJSON, shaActual, mensajeCommit) {
  const textoFormateado = `${JSON.stringify(objetoJSON, null, 2)}\n`;
  const url = `https://api.github.com/repos/${estado.repo}/contents/${rutaRelativa}`;

  const cuerpoPeticion = {
    message: mensajeCommit,
    content: codificarUTF8Base64(textoFormateado),
    branch: estado.branch,
  };
  // Sin SHA => creación de archivo nuevo
  if (shaActual) {
    cuerpoPeticion.sha = shaActual;
  }

  const resp = await fetch(url, {
    method: 'PUT',
    headers: {
      ...armarHeadersGitHub(estado.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cuerpoPeticion),
  });

  if (resp.status === 409) {
    throw new Error(
      `El archivo ${rutaRelativa} fue modificado recientemente en GitHub. Tocá "Recargar datos actuales" e intentá de nuevo.`
    );
  }

  if (!resp.ok) {
    const detalle = await resp.json().catch(() => ({}));
    throw new Error(detalle.message || `Error al guardar en GitHub (HTTP ${resp.status}).`);
  }

  const resultado = await resp.json();
  return resultado.content.sha;
}

async function cargarTodosLosDatos() {
  const [resRanking, resEventos, resTorneo] = await Promise.all([
    obtenerArchivoJSON('data/ranking.json'),
    obtenerArchivoJSON('data/eventos.json'),
    obtenerArchivoJSONOpcional('data/torneo.json', crearTorneoVacio()),
  ]);

  // Hidratar estado de Ranking
  estado.shaRanking = resRanking.sha;
  const rData = resRanking.datos;
  const listaJugadores = Array.isArray(rData) ? rData : (rData.jugadores || []);

  estado.temporada = rData.temporada || TEMPORADA_POR_DEFECTO;
  estado.ultimaActualizacion = rData.ultimaActualizacion || obtenerFechaHoy();
  estado.corteTop = Number(rData.corteTop) || 3;
  estado.jugadores = listaJugadores.map((j) => ({
    uid: `jug-${contadorUid++}`,
    nombre: j.nombre || '',
    deck: j.deck || '',
    puntos: Number(j.puntos) || 0,
    puntosBase: Number(j.puntos) || 0,
    posicionOriginal: Number(j.posicion) || 999,
  }));
  ordenarJugadoresEnMemoria();

  document.getElementById('rank-temporada').value = estado.temporada;
  document.getElementById('rank-fecha').value = estado.ultimaActualizacion;
  document.getElementById('rank-corte').value = estado.corteTop;

  // Hidratar estado de Eventos
  estado.shaEventos = resEventos.sha;
  const eData = resEventos.datos;
  estado.eventos = (Array.isArray(eData) ? eData : (eData.eventos || [])).map((ev) => ({
    id: ev.id || generarIdEvento(ev.titulo),
    titulo: ev.titulo || '',
    fecha: ev.fecha || '',
    horario: ev.horario || '',
    lugar: ev.lugar || '',
    formato: ev.formato || 'Fecha de Liga',
    estado: ev.estado || 'Coordinando día y hora',
    detalle: ev.detalle || '',
  }));

  // Hidratar estado del Torneo en curso
  estado.shaTorneo = resTorneo.sha;
  estado.torneo = normalizarTorneo(resTorneo.datos);

  estado.historialMatches = [];
  actualizarEstadoCambios('ranking', false);
  actualizarEstadoCambios('eventos', false);
  actualizarEstadoCambios('torneo', false);

  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
  renderizarListaAdminEventos();
  renderizarTorneo();
}

/* ================= LÓGICA DE RANKING Y PUNTOS POR SINGLE/MATCH ================= */

function ordenarJugadoresEnMemoria() {
  estado.jugadores.sort((a, b) => {
    const dif = (Number(b.puntos) || 0) - (Number(a.puntos) || 0);
    if (dif !== 0) return dif;
    return (a.posicionOriginal || 999) - (b.posicionOriginal || 999);
  });
}

function marcarRankingModificado(actualizarFecha = true) {
  if (actualizarFecha) {
    estado.ultimaActualizacion = obtenerFechaHoy();
    document.getElementById('rank-fecha').value = estado.ultimaActualizacion;
  }
  actualizarEstadoCambios('ranking', true);
}

function actualizarEstadoCambios(seccion, modificado) {
  const config = {
    ranking: { flag: 'rankingModificado', badgeId: 'estado-cambios-ranking' },
    eventos: { flag: 'eventosModificados', badgeId: 'estado-cambios-eventos' },
    torneo: { flag: 'torneoModificado', badgeId: 'estado-cambios-torneo' },
  }[seccion];
  if (!config) return;

  estado[config.flag] = modificado;
  const badge = document.getElementById(config.badgeId);
  badge.textContent = modificado ? '● Cambios sin guardar' : 'Sin cambios pendientes';
  badge.classList.toggle('unsaved', modificado);
}

function hayCambiosSinGuardar() {
  return estado.rankingModificado || estado.eventosModificados || estado.torneoModificado;
}

function construirJSONRanking() {
  ordenarJugadoresEnMemoria();
  return {
    temporada: document.getElementById('rank-temporada').value.trim() || TEMPORADA_POR_DEFECTO,
    ultimaActualizacion: document.getElementById('rank-fecha').value.trim() || obtenerFechaHoy(),
    corteTop: Math.max(1, Number(document.getElementById('rank-corte').value) || 3),
    jugadores: estado.jugadores.map((j, idx) => ({
      posicion: idx + 1,
      nombre: j.nombre.trim(),
      puntos: Math.max(0, Number(j.puntos) || 0),
      deck: j.deck.trim() || 'Sin especificar',
    })),
  };
}

function renderizarSelectoresMatch() {
  const selectJ1 = document.getElementById('match-j1');
  const selectJ2 = document.getElementById('match-j2');
  // Solo los botones del cargador del Ranking (los de las mesas del torneo son independientes)
  const botonesScore = document.querySelectorAll('#tab-ranking .score-btn');
  if (!selectJ1 || !selectJ2) return;

  const suficientes = estado.jugadores.length >= 2;
  botonesScore.forEach((btn) => {
    btn.disabled = !suficientes;
  });

  if (!suficientes) {
    const msg = '<option value="">Agregá al menos 2 duelistas primero</option>';
    selectJ1.innerHTML = msg;
    selectJ2.innerHTML = msg;
    selectJ1.disabled = true;
    selectJ2.disabled = true;
    return;
  }

  selectJ1.disabled = false;
  selectJ2.disabled = false;

  const valorPrevio1 = selectJ1.value;
  const valorPrevio2 = selectJ2.value;

  const opciones = estado.jugadores
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map((j) => `<option value="${j.uid}">${escaparHTML(j.nombre)} (${j.puntos} pts)</option>`)
    .join('');

  selectJ1.innerHTML = opciones;
  selectJ2.innerHTML = opciones;

  if (valorPrevio1 && estado.jugadores.some((j) => j.uid === valorPrevio1)) {
    selectJ1.value = valorPrevio1;
  }
  if (valorPrevio2 && estado.jugadores.some((j) => j.uid === valorPrevio2)) {
    selectJ2.value = valorPrevio2;
  } else if (selectJ2.options.length > 1 && selectJ1.value === selectJ2.value) {
    selectJ2.selectedIndex = 1;
  }
}

/**
 * Aplica la regla exacta de puntos de la Liga Litoral:
 * - "2-0": +2 pts J1, 0 pts J2
 * - "2-1": +2 pts J1, +1 pt J2
 * - "empate": 0 pts J1, 0 pts J2 (doble derrota)
 * - "1-2": +1 pt J1, +2 pts J2
 * - "0-2": 0 pts J1, +2 pts J2
 */
function registrarResultadoMatch(codigoResultado) {
  const uid1 = document.getElementById('match-j1').value;
  const uid2 = document.getElementById('match-j2').value;

  if (!uid1 || !uid2) {
    mostrarAlerta('Necesitás al menos dos jugadores en el ranking para registrar un match.', 'error');
    return;
  }
  if (uid1 === uid2) {
    mostrarAlerta('Seleccioná dos duelistas distintos para registrar el resultado del match.', 'error');
    return;
  }

  const jugador1 = estado.jugadores.find((j) => j.uid === uid1);
  const jugador2 = estado.jugadores.find((j) => j.uid === uid2);
  if (!jugador1 || !jugador2) return;

  const textos = {
    '2-0': `${jugador1.nombre} 2-0 ${jugador2.nombre} (+2 / 0)`,
    '2-1': `${jugador1.nombre} 2-1 ${jugador2.nombre} (+2 / +1)`,
    empate: `${jugador1.nombre} vs ${jugador2.nombre}: Doble Derrota (0 / 0)`,
    '1-2': `${jugador1.nombre} 1-2 ${jugador2.nombre} (+1 / +2)`,
    '0-2': `${jugador1.nombre} 0-2 ${jugador2.nombre} (0 / +2)`,
  };

  const puntos = PUNTOS_RESULTADO[codigoResultado];
  if (!puntos) return;
  const regla = { ...puntos, texto: textos[codigoResultado] };

  jugador1.puntos += regla.pts1;
  jugador2.puntos += regla.pts2;

  estado.historialMatches.push({
    uid1,
    uid2,
    pts1: regla.pts1,
    pts2: regla.pts2,
    texto: regla.texto,
  });

  ordenarJugadoresEnMemoria();
  marcarRankingModificado(true);
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
}

function deshacerUltimoMatch() {
  const ultimo = estado.historialMatches.pop();
  if (!ultimo) return;

  const jugador1 = estado.jugadores.find((j) => j.uid === ultimo.uid1);
  const jugador2 = estado.jugadores.find((j) => j.uid === ultimo.uid2);

  if (jugador1) jugador1.puntos = Math.max(0, jugador1.puntos - ultimo.pts1);
  if (jugador2) jugador2.puntos = Math.max(0, jugador2.puntos - ultimo.pts2);

  ordenarJugadoresEnMemoria();
  marcarRankingModificado(true);
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
}

function renderizarHistorialMatches() {
  const contenedor = document.getElementById('historial-matches');
  const btnDeshacer = document.getElementById('btn-deshacer-match');
  btnDeshacer.disabled = estado.historialMatches.length === 0;

  if (!estado.historialMatches.length) {
    contenedor.classList.add('hidden');
    contenedor.innerHTML = '';
    return;
  }

  contenedor.classList.remove('hidden');
  contenedor.innerHTML = estado.historialMatches
    .map((m, idx) => `<span class="match-log-pill">#${idx + 1}: ${escaparHTML(m.texto)}</span>`)
    .join('');
}

function renderizarTablaAdminRanking() {
  const tbody = document.getElementById('admin-ranking-tbody');
  const contador = document.getElementById('total-jugadores');
  contador.textContent = String(estado.jugadores.length);

  const termino = normalizarTexto(estado.filtroBusqueda);
  const filasVisibles = estado.jugadores
    .map((j, idx) => ({ ...j, posicionActual: idx + 1 }))
    .filter(
      (j) =>
        !termino ||
        normalizarTexto(j.nombre).includes(termino) ||
        normalizarTexto(j.deck).includes(termino)
    );

  if (!filasVisibles.length) {
    const textoVacio = estado.jugadores.length
      ? 'No hay duelistas que coincidan con el filtro actual.'
      : 'Todavía no hay duelistas registrados. Usá el formulario «Añadir Nuevo Jugador» para cargar a los participantes.';
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="empty-state">${textoVacio}</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filasVisibles
    .map((j) => {
      const pos = j.posicionActual;
      const clasePodio = pos <= 3 ? `pos-${pos}` : '';
      const delta = j.puntos - j.puntosBase;
      const badgeDelta =
        delta !== 0
          ? `<span class="delta-badge ${delta < 0 ? 'negative' : ''}">${delta > 0 ? `+${delta}` : delta} hoy</span>`
          : '';

      return `
        <tr data-uid="${j.uid}">
          <td><span class="pos-badge ${clasePodio}">${pos}</span></td>
          <td>
            <input
              type="text"
              class="table-input input-editar-nombre"
              value="${escaparHTML(j.nombre)}"
              aria-label="Nombre de ${escaparHTML(j.nombre)}"
            />
          </td>
          <td>
            <input
              type="text"
              class="table-input input-editar-deck"
              value="${escaparHTML(j.deck)}"
              aria-label="Deck de ${escaparHTML(j.nombre)}"
            />
          </td>
          <td>
            <div class="quick-pts-group">
              <button type="button" class="pts-step-btn minus-one" data-delta="-1" title="Restar 1 punto">-1</button>
              <button type="button" class="pts-step-btn plus-one" data-delta="1" title="Sumar +1 pt (1 single ganado)">+1</button>
              <button type="button" class="pts-step-btn plus-two" data-delta="2" title="Sumar +2 pts (Match ganado)">+2</button>
            </div>
          </td>
          <td>
            <div class="pts-total-cell">
              <input
                type="number"
                min="0"
                class="table-input pts-input input-editar-puntos"
                value="${j.puntos}"
                aria-label="Puntos totales de ${escaparHTML(j.nombre)}"
              />
              ${badgeDelta}
            </div>
          </td>
          <td>
            <button type="button" class="btn-outline-danger btn-eliminar-jugador" title="Eliminar jugador">
              Quitar
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

/* ================= LÓGICA DE PRÓXIMOS EVENTOS ================= */

function generarIdEvento(titulo) {
  const base = normalizarTexto(titulo)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `evento-${Date.now()}`;
}

function construirJSONEventos() {
  return {
    eventos: estado.eventos.map((ev) => ({
      id: ev.id || generarIdEvento(ev.titulo),
      titulo: ev.titulo.trim(),
      fecha: ev.fecha.trim(),
      horario: ev.horario.trim(),
      lugar: ev.lugar.trim(),
      formato: ev.formato.trim(),
      estado: ev.estado.trim(),
      detalle: ev.detalle.trim(),
    })),
  };
}

function limpiarFormularioEvento() {
  document.getElementById('evento-indice-edicion').value = '-1';
  document.getElementById('titulo-form-evento').textContent = 'Crear Nuevo Evento';
  document.getElementById('btn-submit-evento').textContent = '+ Añadir Evento a la Lista';
  document.getElementById('btn-cancelar-edicion').classList.add('hidden');
  document.getElementById('form-evento').reset();
  document.getElementById('ev-estado').value = 'Coordinando día y hora';
}

function cargarEventoEnFormulario(indice) {
  const ev = estado.eventos[indice];
  if (!ev) return;

  document.getElementById('evento-indice-edicion').value = String(indice);
  document.getElementById('titulo-form-evento').textContent = 'Editando Evento Seleccionado';
  document.getElementById('btn-submit-evento').textContent = 'Aplicar Cambios al Evento';
  document.getElementById('btn-cancelar-edicion').classList.remove('hidden');

  document.getElementById('ev-titulo').value = ev.titulo;
  document.getElementById('ev-formato').value = [
    'Fecha de Liga',
    'Reunión RescueRiboh',
    'Especial / Cierre de Temporada',
  ].includes(ev.formato)
    ? ev.formato
    : 'Especial / Cierre de Temporada';
  document.getElementById('ev-estado').value = ev.estado;
  document.getElementById('ev-fecha').value = ev.fecha;
  document.getElementById('ev-horario').value = ev.horario;
  document.getElementById('ev-lugar').value = ev.lugar;
  document.getElementById('ev-detalle').value = ev.detalle;

  document.getElementById('form-evento').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderizarListaAdminEventos() {
  const contenedor = document.getElementById('admin-eventos-lista');
  const contador = document.getElementById('total-eventos');
  contador.textContent = String(estado.eventos.length);

  if (!estado.eventos.length) {
    contenedor.innerHTML = '<div class="empty-state">No hay próximos eventos cargados.</div>';
    return;
  }

  contenedor.innerHTML = estado.eventos
    .map(
      (ev, idx) => `
      <article class="admin-event-item" data-index="${idx}">
        <div class="admin-event-item-top">
          <div>
            <span class="format-badge ${
              normalizarTexto(ev.formato).includes('liga') || normalizarTexto(ev.formato).includes('avanzado')
                ? 'format-avanzado'
                : normalizarTexto(ev.formato).includes('reunion')
                ? 'format-time-wizard'
                : 'format-default'
            }">${escaparHTML(ev.formato)}</span>
            <h4 class="admin-event-title">${escaparHTML(ev.titulo)}</h4>
            <p class="admin-event-sub">${escaparHTML(ev.fecha)} • ${escaparHTML(ev.horario)}</p>
            <p class="admin-event-sub">${escaparHTML(ev.lugar)}</p>
          </div>
        </div>

        <div class="admin-event-actions">
          <button type="button" class="btn-ghost-sm btn-editar-ev">Editar</button>
          <button type="button" class="btn-ghost-sm btn-subir-ev" ${idx === 0 ? 'disabled' : ''}>↑ Subir</button>
          <button type="button" class="btn-ghost-sm btn-bajar-ev" ${
            idx === estado.eventos.length - 1 ? 'disabled' : ''
          }>↓ Bajar</button>
          <button type="button" class="btn-outline-danger btn-borrar-ev">Eliminar</button>
        </div>
      </article>
    `
    )
    .join('');
}

/* ================= TORNEO EN CURSO / RONDAS SUIZAS (data/torneo.json) ================= */

function crearTorneoVacio() {
  return {
    torneoActivo: false,
    titulo: '',
    rondaActual: 0,
    maxRondas: 0,
    participantes: [],
    rondas: [],
  };
}

/**
 * Calcula el límite oficial de rondas suizas según la cantidad de duelistas:
 * - 2 jugadores: 1 ronda
 * - 3 jugadores: 2 rondas
 * - 4 a 8 jugadores: 3 rondas
 * - 9 a 16 jugadores: 4 rondas
 * - 17 a 32 jugadores: 5 rondas
 * - 33 a 64 jugadores: 6 rondas
 * - 65+ jugadores: ceil(log2(n))
 */
function calcularMaxRondasSuizas(cantidadJugadores) {
  const n = Number(cantidadJugadores) || 0;
  if (n < 2) return 0;
  if (n === 2) return 1;
  if (n === 3) return 2;
  if (n <= 8) return 3;
  return Math.ceil(Math.log2(n));
}

/** Sanea lo leído de torneo.json para trabajar siempre con la misma forma. */
function normalizarTorneo(datos) {
  if (!datos || typeof datos !== 'object') return crearTorneoVacio();

  const participantes = Array.isArray(datos.participantes)
    ? datos.participantes
        .map((p) => ({
          nombre: String(p.nombre || '').trim(),
          deck: String(p.deck || ''),
          puntos: Number(p.puntos) || 0,
          victorias: Number(p.victorias) || 0,
          derrotas: Number(p.derrotas) || 0,
        }))
        .filter((p) => p.nombre)
    : [];

  const rondas = Array.isArray(datos.rondas)
    ? datos.rondas.map((r, i) => ({
        numero: Number(r.numero) || i + 1,
        mesas: Array.isArray(r.mesas)
          ? r.mesas.map((m, j) => ({
              mesa: Number(m.mesa) || j + 1,
              j1: String(m.j1 || ''),
              j2: m.j2 ? String(m.j2) : null,
              resultado: m.resultado || null,
            }))
          : [],
      }))
    : [];

  const maxCalculado = calcularMaxRondasSuizas(participantes.length);

  return {
    torneoActivo: Boolean(datos.torneoActivo),
    titulo: String(datos.titulo || ''),
    rondaActual: rondas.length,
    maxRondas: Boolean(datos.torneoActivo) ? Number(datos.maxRondas) || maxCalculado : 0,
    participantes,
    rondas,
  };
}

function construirJSONTorneo() {
  const t = estado.torneo;
  return {
    torneoActivo: t.torneoActivo,
    titulo: t.titulo,
    rondaActual: t.rondaActual,
    maxRondas: t.torneoActivo ? t.maxRondas || calcularMaxRondasSuizas(t.participantes.length) : 0,
    participantes: t.participantes,
    rondas: t.rondas,
  };
}

function obtenerRondaEnCurso() {
  const rondas = estado.torneo.rondas;
  return rondas.length ? rondas[rondas.length - 1] : null;
}

function contarMesasPendientes(ronda) {
  return ronda ? ronda.mesas.filter((m) => !m.resultado).length : 0;
}

/**
 * Recalcula puntos y récord de cada participante a partir de TODAS las rondas.
 * Derivar en vez de sumar/restar permite corregir resultados sin descuadres.
 */
function recalcularPuntosTorneo() {
  const porNombre = new Map();
  estado.torneo.participantes.forEach((p) => {
    p.puntos = 0;
    p.victorias = 0;
    p.derrotas = 0;
    porNombre.set(p.nombre, p);
  });

  estado.torneo.rondas.forEach((ronda) => {
    ronda.mesas.forEach((m) => {
      const p1 = porNombre.get(m.j1);
      const p2 = m.j2 ? porNombre.get(m.j2) : null;

      if (m.resultado === 'BYE') {
        if (p1) {
          p1.puntos += PUNTOS_BYE;
          p1.victorias += 1;
        }
        return;
      }

      const regla = PUNTOS_RESULTADO[m.resultado];
      if (!regla) return;

      const ganaJ1 = m.resultado === '2-0' || m.resultado === '2-1';
      const ganaJ2 = m.resultado === '1-2' || m.resultado === '0-2';

      if (p1) {
        p1.puntos += regla.pts1;
        if (ganaJ1) p1.victorias += 1;
        else p1.derrotas += 1; // Incluye Doble Derrota
      }
      if (p2) {
        p2.puntos += regla.pts2;
        if (ganaJ2) p2.victorias += 1;
        else p2.derrotas += 1;
      }
    });
  });
}

function obtenerHistorialTorneo() {
  const rivales = new Map();
  const conBye = new Set();

  estado.torneo.rondas.forEach((ronda) => {
    ronda.mesas.forEach((m) => {
      if (!m.j2) {
        conBye.add(m.j1);
        return;
      }
      if (!rivales.has(m.j1)) rivales.set(m.j1, new Set());
      if (!rivales.has(m.j2)) rivales.set(m.j2, new Set());
      rivales.get(m.j1).add(m.j2);
      rivales.get(m.j2).add(m.j1);
    });
  });

  return { rivales, conBye };
}

function barajar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function iniciarTorneo() {
  const seleccionados = [...document.querySelectorAll('#checkin-lista input[type="checkbox"]:checked')].map(
    (cb) => cb.value
  );

  if (seleccionados.length < 2) {
    mostrarAlerta('Seleccioná al menos 2 duelistas presentes para iniciar el torneo.', 'error');
    return;
  }

  const titulo = document.getElementById('torneo-titulo').value.trim() || `Fecha del ${obtenerFechaHoy()}`;
  const maxRondas = calcularMaxRondasSuizas(seleccionados.length);

  estado.torneo = {
    torneoActivo: true,
    titulo,
    rondaActual: 0,
    maxRondas,
    participantes: seleccionados.map((nombre) => {
      const jugador = estado.jugadores.find((j) => j.nombre.trim() === nombre);
      return { nombre, deck: jugador ? jugador.deck : '', puntos: 0, victorias: 0, derrotas: 0 };
    }),
    rondas: [],
  };

  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
  mostrarAlerta(
    `Torneo "${titulo}" iniciado con ${seleccionados.length} duelistas (${maxRondas} ronda/s suiza/s). Generá la Ronda 1 para armar las mesas.`,
    'info'
  );
}

/**
 * Busca recursivamente (backtracking) un emparejamiento válido donde NINGÚN par de jugadores
 * haya jugado entre sí en rondas previas, priorizando cercanía de puntaje.
 */
function buscarParejasSinRepetir(listaNombres, rivales) {
  if (listaNombres.length === 0) return [];

  const primero = listaNombres[0];
  const yaEnfrentados = rivales.get(primero) || new Set();

  for (let i = 1; i < listaNombres.length; i += 1) {
    const candidato = listaNombres[i];
    if (yaEnfrentados.has(candidato)) continue;

    const restantes = listaNombres.slice(1, i).concat(listaNombres.slice(i + 1));
    const restoMesas = buscarParejasSinRepetir(restantes, rivales);
    if (restoMesas !== null) {
      return [{ j1: primero, j2: candidato }, ...restoMesas];
    }
  }

  return null;
}

/**
 * Arma las mesas de la ronda suiza garantizando cero enfrentamientos repetidos.
 * Si hay cantidad impar, asigna Bye al jugador de menor puntaje sin Bye previo
 * cuyo resto de jugadores admita emparejamiento completo sin revanchas.
 */
function armarEmparejamientosSuizos(participantes, rivales, conBye) {
  const ordenados = barajar(participantes)
    .sort((a, b) => b.puntos - a.puntos)
    .map((p) => p.nombre);

  if (ordenados.length % 2 === 0) {
    const parejas = buscarParejasSinRepetir(ordenados, rivales);
    return parejas ? { parejas, jugadorBye: null } : null;
  }

  // Candidatos a Bye: de menor a mayor puntaje, priorizando quienes aún no tuvieron Bye
  const sinByePrevio = [...ordenados].reverse().filter((nombre) => !conBye.has(nombre));
  const conByePrevio = [...ordenados].reverse().filter((nombre) => conBye.has(nombre));
  const candidatosBye = [...sinByePrevio, ...conByePrevio];

  for (const candidatoBye of candidatosBye) {
    const restantes = ordenados.filter((nombre) => nombre !== candidatoBye);
    const parejas = buscarParejasSinRepetir(restantes, rivales);
    if (parejas !== null) {
      return { parejas, jugadorBye: candidatoBye };
    }
  }

  return null;
}

/**
 * Emparejamiento suizo con límite de rondas según cantidad de jugadores y prohibición
 * estricta de repetir enfrentamientos previos.
 */
function generarSiguienteRonda() {
  const torneo = estado.torneo;
  if (!torneo.torneoActivo) {
    mostrarAlerta('Primero iniciá un torneo desde el Check-in.', 'error');
    return;
  }

  const enCurso = obtenerRondaEnCurso();
  const pendientes = contarMesasPendientes(enCurso);
  if (pendientes > 0) {
    mostrarAlerta(
      `Faltan ${pendientes} resultado(s) en la Ronda ${enCurso.numero}. Cargalos antes de generar la siguiente.`,
      'error'
    );
    return;
  }

  const maxRondas = torneo.maxRondas || calcularMaxRondasSuizas(torneo.participantes.length);
  torneo.maxRondas = maxRondas;

  if (torneo.rondas.length >= maxRondas) {
    mostrarAlerta(
      `Ya se alcanzó el límite de ${maxRondas} ronda(s) suiza(s) para ${torneo.participantes.length} duelistas. Cerrá el torneo para transferir los puntos.`,
      'error'
    );
    return;
  }

  recalcularPuntosTorneo();
  const { rivales, conBye } = obtenerHistorialTorneo();
  const resultadoArmado = armarEmparejamientosSuizos(torneo.participantes, rivales, conBye);

  if (!resultadoArmado) {
    mostrarAlerta(
      'No es posible armar otra ronda sin repetir enfrentamientos previos entre los participantes.',
      'error'
    );
    return;
  }

  const mesas = resultadoArmado.parejas.map((par, idx) => ({
    mesa: idx + 1,
    j1: par.j1,
    j2: par.j2,
    resultado: null,
  }));

  if (resultadoArmado.jugadorBye) {
    mesas.push({
      mesa: mesas.length + 1,
      j1: resultadoArmado.jugadorBye,
      j2: null,
      resultado: 'BYE',
    });
  }

  torneo.rondas.push({ numero: torneo.rondas.length + 1, mesas });
  torneo.rondaActual = torneo.rondas.length;

  recalcularPuntosTorneo();
  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
  mostrarAlerta(
    `Ronda ${torneo.rondaActual} de ${maxRondas} generada (${mesas.length} mesa/s). Guardá el torneo para publicarla en la web.`,
    'info'
  );
}

/** Registra (o borra si se repite) el resultado de una mesa de la ronda en curso. */
function registrarResultadoTorneo(indiceMesa, codigoResultado) {
  const ronda = obtenerRondaEnCurso();
  const mesa = ronda ? ronda.mesas[indiceMesa] : null;
  if (!mesa || !mesa.j2 || !PUNTOS_RESULTADO[codigoResultado]) return;

  mesa.resultado = mesa.resultado === codigoResultado ? null : codigoResultado;

  recalcularPuntosTorneo();
  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
}

async function guardarTorneoEnGitHub() {
  estado.shaTorneo = await guardarArchivoEnGitHub(
    'data/torneo.json',
    construirJSONTorneo(),
    estado.shaTorneo,
    estado.torneo.torneoActivo
      ? `chore(torneo): ${estado.torneo.titulo} — ronda ${estado.torneo.rondaActual}`
      : 'chore(torneo): cerrar torneo en curso'
  );
  actualizarEstadoCambios('torneo', false);
}

/**
 * Suma los puntos del torneo al ranking general, limpia torneo.json y guarda ambos archivos.
 * Se guarda primero el ranking: si luego falla torneo.json, el panel ya quedó limpio en memoria
 * y basta con volver a tocar "Guardar Torneo en GitHub".
 */
async function finalizarTorneo() {
  const torneo = estado.torneo;
  if (!torneo.torneoActivo) return;

  const pendientes = contarMesasPendientes(obtenerRondaEnCurso());
  if (
    pendientes > 0 &&
    !window.confirm(`Hay ${pendientes} mesa(s) sin resultado en la ronda actual; no sumarán puntos. ¿Cerrar igual?`)
  ) {
    return;
  }

  recalcularPuntosTorneo();
  const resumen = [...torneo.participantes]
    .sort((a, b) => b.puntos - a.puntos)
    .map((p) => `• ${p.nombre}: +${p.puntos}`)
    .join('\n');

  if (!window.confirm(`Se sumarán estos puntos al Ranking general:\n\n${resumen}\n\n¿Confirmás el cierre del torneo?`)) {
    return;
  }

  // 1. Transferir puntos al ranking en memoria
  torneo.participantes.forEach((p) => {
    const jugador = estado.jugadores.find((j) => normalizarTexto(j.nombre) === normalizarTexto(p.nombre));
    if (jugador) {
      jugador.puntos += p.puntos;
    } else {
      // El jugador fue quitado del ranking durante el torneo: se lo vuelve a dar de alta
      estado.jugadores.push({
        uid: `jug-${contadorUid++}`,
        nombre: p.nombre,
        deck: p.deck,
        puntos: p.puntos,
        puntosBase: 0,
        posicionOriginal: estado.jugadores.length + 1,
      });
    }
  });

  ordenarJugadoresEnMemoria();
  marcarRankingModificado(true);

  // 2. Limpiar el torneo
  estado.torneo = crearTorneoVacio();
  actualizarEstadoCambios('torneo', true);

  renderizarSelectoresMatch();
  renderizarTablaAdminRanking();
  renderizarTorneo();

  // 3. Persistir ambos archivos
  const botones = ['btn-finalizar-torneo', 'btn-guardar-torneo', 'btn-guardar-ranking'].map((id) =>
    document.getElementById(id)
  );
  botones.forEach((b) => {
    b.disabled = true;
  });

  try {
    mostrarAlerta('Guardando ranking y cerrando torneo en GitHub...', 'info');
    await guardarRankingEnGitHub();
    await guardarTorneoEnGitHub();
    mostrarAlerta('¡Torneo cerrado! Los puntos ya están en el Ranking general y se verán en la web en ~1 minuto.', 'success');
  } catch (error) {
    mostrarAlerta(
      `Los puntos se transfirieron en el panel, pero falló el guardado: ${error.message} Usá los botones "Guardar" de Ranking y Torneo para reintentar.`,
      'error'
    );
  } finally {
    botones.forEach((b) => {
      b.disabled = false;
    });
  }
}

/* ----- Render del Torneo ----- */

function renderizarTorneo() {
  const torneo = estado.torneo;
  document.getElementById('torneo-checkin').classList.toggle('hidden', torneo.torneoActivo);
  document.getElementById('torneo-gestion').classList.toggle('hidden', !torneo.torneoActivo);

  if (!torneo.torneoActivo) {
    renderizarCheckin();
    return;
  }

  recalcularPuntosTorneo();
  const enCurso = obtenerRondaEnCurso();
  const pendientes = contarMesasPendientes(enCurso);
  const maxRondas = torneo.maxRondas || calcularMaxRondasSuizas(torneo.participantes.length);
  const limiteAlcanzado = Boolean(enCurso) && enCurso.numero >= maxRondas;

  document.getElementById('torneo-titulo-activo').textContent = torneo.titulo;
  if (!enCurso) {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Máximo ${maxRondas} ronda(s) suiza(s) • Listo para generar la Ronda 1`;
  } else if (limiteAlcanzado && pendientes === 0) {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Rondas completadas (${enCurso.numero} de ${maxRondas}) • Listo para cerrar el torneo`;
  } else {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Ronda ${enCurso.numero} de ${maxRondas} ${
      pendientes ? `en juego (${pendientes} mesa/s pendiente/s)` : 'completa'
    }`;
  }

  const btnGenerar = document.getElementById('btn-generar-ronda');
  btnGenerar.disabled = pendientes > 0 || limiteAlcanzado;
  btnGenerar.textContent = limiteAlcanzado
    ? `Rondas Completadas (${enCurso.numero}/${maxRondas})`
    : `Generar Ronda ${enCurso ? enCurso.numero + 1 : 1} de ${maxRondas}`;

  document.getElementById('torneo-titulo-mesas').textContent = enCurso
    ? `Mesas — Ronda ${enCurso.numero} de ${maxRondas}`
    : 'Mesas';

  renderizarMesasTorneo(enCurso);
  renderizarRondasAnteriores();
  renderizarPosicionesTorneo();
}

function renderizarCheckin() {
  const contenedor = document.getElementById('checkin-lista');
  const marcados = new Set(
    [...contenedor.querySelectorAll('input[type="checkbox"]:checked')].map((cb) => cb.value)
  );

  const jugadores = estado.jugadores
    .filter((j) => j.nombre.trim())
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  if (!jugadores.length) {
    contenedor.innerHTML =
      '<div class="empty-state">No hay duelistas en el ranking. Agregalos desde la pestaña «Ranking y Jugadores».</div>';
  } else {
    contenedor.innerHTML = jugadores
      .map((j) => {
        const nombre = j.nombre.trim();
        return `
          <label class="checkin-item">
            <input type="checkbox" value="${escaparHTML(nombre)}" ${marcados.has(nombre) ? 'checked' : ''} />
            <span class="checkin-nombre">${escaparHTML(nombre)}</span>
            <span class="checkin-deck">${escaparHTML(j.deck || 'Sin deck')}</span>
          </label>
        `;
      })
      .join('');
  }

  actualizarContadorCheckin();
}

function actualizarContadorCheckin() {
  const total = document.querySelectorAll('#checkin-lista input[type="checkbox"]:checked').length;
  const maxRondas = calcularMaxRondasSuizas(total);
  const detalleRondas = total >= 2 ? ` • ${maxRondas} ronda${maxRondas === 1 ? '' : 's'} suiza${maxRondas === 1 ? '' : 's'}` : '';
  document.getElementById('checkin-contador').textContent = `${total} seleccionado${total === 1 ? '' : 's'}${detalleRondas}`;
  document.getElementById('btn-iniciar-torneo').disabled = total < 2;
}

function obtenerPuntosParticipante(nombre) {
  const p = estado.torneo.participantes.find((x) => x.nombre === nombre);
  return p ? p.puntos : 0;
}

function renderizarMesasTorneo(ronda) {
  const contenedor = document.getElementById('torneo-mesas');

  if (!ronda) {
    contenedor.innerHTML =
      '<div class="empty-state">Todavía no hay mesas. Tocá «Generar Ronda 1» para armar los emparejamientos.</div>';
    return;
  }

  const botones = [
    { res: '2-0', titulo: '2 - 0', detalle: '+2 / 0', clase: 'win-left' },
    { res: '2-1', titulo: '2 - 1', detalle: '+2 / +1', clase: 'win-left' },
    { res: 'empate', titulo: 'Doble Derrota', detalle: '0 / 0', clase: 'draw-both' },
    { res: '1-2', titulo: '1 - 2', detalle: '+1 / +2', clase: 'win-right' },
    { res: '0-2', titulo: '0 - 2', detalle: '0 / +2', clase: 'win-right' },
  ];

  contenedor.innerHTML = ronda.mesas
    .map((m, indice) => {
      if (!m.j2) {
        return `
          <article class="mesa-card terminada">
            <div class="mesa-card-top">
              <span class="mesa-numero">Mesa ${m.mesa}</span>
              <span class="mesa-estado-badge terminada">Bye (+${PUNTOS_BYE})</span>
            </div>
            <p class="mesa-bye-texto"><strong>${escaparHTML(m.j1)}</strong> descansa esta ronda y suma victoria automática.</p>
          </article>
        `;
      }

      const terminada = Boolean(m.resultado);
      const textoEstado = terminada
        ? m.resultado === 'empate'
          ? 'Doble Derrota'
          : `Resultado ${m.resultado}`
        : 'En juego';

      return `
        <article class="mesa-card ${terminada ? 'terminada' : ''}">
          <div class="mesa-card-top">
            <span class="mesa-numero">Mesa ${m.mesa}</span>
            <span class="mesa-estado-badge ${terminada ? 'terminada' : 'en-juego'}">${textoEstado}</span>
          </div>
          <div class="mesa-jugadores">
            <span class="mesa-jugador">${escaparHTML(m.j1)} <small>${obtenerPuntosParticipante(m.j1)} pts</small></span>
            <span class="mesa-vs">VS</span>
            <span class="mesa-jugador derecha">${escaparHTML(m.j2)} <small>${obtenerPuntosParticipante(m.j2)} pts</small></span>
          </div>
          <div class="match-score-buttons" role="group" aria-label="Resultado de la Mesa ${m.mesa}">
            ${botones
              .map(
                (b) => `
              <button type="button" class="score-btn ${b.clase} ${m.resultado === b.res ? 'selected' : ''}"
                data-mesa="${indice}" data-res="${b.res}">
                <strong>${b.titulo}</strong>
                <span>${b.detalle}</span>
              </button>`
              )
              .join('')}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderizarRondasAnteriores() {
  const contenedor = document.getElementById('torneo-rondas-anteriores');
  const anteriores = estado.torneo.rondas.slice(0, -1);

  if (!anteriores.length) {
    contenedor.innerHTML = '';
    return;
  }

  contenedor.innerHTML = anteriores
    .slice()
    .reverse()
    .map(
      (ronda) => `
      <details class="token-guide">
        <summary>Ronda ${ronda.numero} (finalizada)</summary>
        <ul class="ronda-historial">
          ${ronda.mesas
            .map((m) =>
              m.j2
                ? `<li>Mesa ${m.mesa}: ${escaparHTML(m.j1)} <strong>${
                    m.resultado === 'empate' ? 'Doble Derrota' : escaparHTML(m.resultado || '—')
                  }</strong> ${escaparHTML(m.j2)}</li>`
                : `<li>Mesa ${m.mesa}: ${escaparHTML(m.j1)} — <strong>Bye</strong></li>`
            )
            .join('')}
        </ul>
      </details>
    `
    )
    .join('');
}

function renderizarPosicionesTorneo() {
  const tbody = document.getElementById('torneo-posiciones');
  const ordenados = [...estado.torneo.participantes].sort(
    (a, b) => b.puntos - a.puntos || b.victorias - a.victorias || a.nombre.localeCompare(b.nombre, 'es')
  );

  tbody.innerHTML = ordenados
    .map((p, i) => {
      const pos = i + 1;
      return `
        <tr>
          <td><span class="pos-badge ${pos <= 3 ? `pos-${pos}` : ''}">${pos}</span></td>
          <td><span class="player-name">${escaparHTML(p.nombre)}</span></td>
          <td>${p.victorias}-${p.derrotas}</td>
          <td><span class="pts-value">${p.puntos}</span></td>
        </tr>
      `;
    })
    .join('');
}

/* ================= GUARDADO DEL RANKING (reutilizable) ================= */

async function guardarRankingEnGitHub() {
  const objeto = construirJSONRanking();
  estado.shaRanking = await guardarArchivoEnGitHub(
    'data/ranking.json',
    objeto,
    estado.shaRanking,
    `chore(ranking): actualizar posiciones (${objeto.ultimaActualizacion})`
  );

  // Reiniciar puntos base tras guardado exitoso
  estado.jugadores.forEach((j) => {
    j.puntosBase = j.puntos;
  });
  estado.historialMatches = [];
  actualizarEstadoCambios('ranking', false);
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
}

/* ================= REGISTRO DE EVENTOS DOM ================= */

function configurarEventosUI() {
  // Mostrar/ocultar token
  document.getElementById('btn-toggle-token').addEventListener('click', (e) => {
    const input = document.getElementById('input-token');
    const esPassword = input.type === 'password';
    input.type = esPassword ? 'text' : 'password';
    e.currentTarget.textContent = esPassword ? 'Ocultar' : 'Mostrar';
  });

  // Login con GitHub
  document.getElementById('form-login').addEventListener('submit', (e) => {
    e.preventDefault();
    iniciarConexionGitHub(
      document.getElementById('input-repo').value,
      document.getElementById('input-branch').value,
      document.getElementById('input-token').value,
      document.getElementById('check-recordar').checked
    );
  });

  // Cerrar sesión
  document.getElementById('btn-cerrar-sesion').addEventListener('click', cerrarSesion);

  // Cambio de pestañas (Ranking / Eventos)
  document.querySelectorAll('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');

      const destino = tab.dataset.tab;
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('hidden', panel.id !== destino);
      });

      // Refresca el check-in con los jugadores que se hayan agregado en el Ranking
      if (destino === 'tab-torneo') {
        renderizarTorneo();
      }
    });
  });

  // Recargar datos desde origen
  document.getElementById('btn-recargar-datos').addEventListener('click', async () => {
    if (
      hayCambiosSinGuardar() &&
      !window.confirm('Se descartarán los cambios no guardados. ¿Recargar datos actuales?')
    ) {
      return;
    }
    try {
      await cargarTodosLosDatos();
      mostrarAlerta('Datos recargados correctamente.', 'info');
    } catch (err) {
      mostrarAlerta(err.message, 'error');
    }
  });

  // Metadatos del ranking
  ['rank-temporada', 'rank-fecha', 'rank-corte'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      marcarRankingModificado(false);
    });
  });

  document.getElementById('btn-fecha-hoy').addEventListener('click', () => {
    document.getElementById('rank-fecha').value = obtenerFechaHoy();
    marcarRankingModificado(false);
  });

  // Alta de nuevo jugador
  document.getElementById('form-nuevo-jugador').addEventListener('submit', (e) => {
    e.preventDefault();
    const inputNombre = document.getElementById('nuevo-nombre');
    const inputDeck = document.getElementById('nuevo-deck');
    const inputPuntos = document.getElementById('nuevo-puntos');

    const nombre = inputNombre.value.trim();
    const deck = inputDeck.value.trim();
    const puntos = Math.max(0, Number(inputPuntos.value) || 0);

    if (!nombre) return;

    if (estado.jugadores.some((j) => normalizarTexto(j.nombre) === normalizarTexto(nombre))) {
      mostrarAlerta(`Ya existe un duelista llamado "${nombre}" en la tabla.`, 'error');
      return;
    }

    estado.jugadores.push({
      uid: `jug-${contadorUid++}`,
      nombre,
      deck,
      puntos,
      puntosBase: puntos,
      posicionOriginal: estado.jugadores.length + 1,
    });

    ordenarJugadoresEnMemoria();
    marcarRankingModificado(true);
    renderizarSelectoresMatch();
    renderizarTablaAdminRanking();

    inputNombre.value = '';
    inputDeck.value = '';
    inputPuntos.value = '0';
    mostrarAlerta(`Jugador "${nombre}" añadido al ranking. Recordá guardar los cambios.`, 'info');
  });

  // Botones de resultado del cargador rápido del Ranking (2-0, 2-1, empate, 1-2, 0-2)
  document.querySelectorAll('#tab-ranking .score-btn').forEach((boton) => {
    boton.addEventListener('click', () => {
      registrarResultadoMatch(boton.dataset.res);
    });
  });

  document.getElementById('btn-deshacer-match').addEventListener('click', deshacerUltimoMatch);

  // Buscador dentro de tabla admin
  document.getElementById('admin-buscar-jugador').addEventListener('input', (e) => {
    estado.filtroBusqueda = e.target.value;
    renderizarTablaAdminRanking();
  });

  // Delegación de eventos en la tabla editable de jugadores
  const tbody = document.getElementById('admin-ranking-tbody');

  tbody.addEventListener('input', (e) => {
    const fila = e.target.closest('tr[data-uid]');
    if (!fila) return;
    const jugador = estado.jugadores.find((j) => j.uid === fila.dataset.uid);
    if (!jugador) return;

    // Actualizar texto en memoria sin destruir el foco del input
    if (e.target.classList.contains('input-editar-nombre')) {
      jugador.nombre = e.target.value;
      marcarRankingModificado(false);
    } else if (e.target.classList.contains('input-editar-deck')) {
      jugador.deck = e.target.value;
      marcarRankingModificado(false);
    }
  });

  tbody.addEventListener('change', (e) => {
    const fila = e.target.closest('tr[data-uid]');
    if (!fila) return;
    const jugador = estado.jugadores.find((j) => j.uid === fila.dataset.uid);
    if (!jugador) return;

    if (e.target.classList.contains('input-editar-nombre')) {
      renderizarSelectoresMatch();
    } else if (e.target.classList.contains('input-editar-puntos')) {
      jugador.puntos = Math.max(0, Number(e.target.value) || 0);
      ordenarJugadoresEnMemoria();
      marcarRankingModificado(true);
      renderizarSelectoresMatch();
      renderizarTablaAdminRanking();
    }
  });

  tbody.addEventListener('click', (e) => {
    const fila = e.target.closest('tr[data-uid]');
    if (!fila) return;
    const jugador = estado.jugadores.find((j) => j.uid === fila.dataset.uid);
    if (!jugador) return;

    const btnPaso = e.target.closest('.pts-step-btn');
    if (btnPaso) {
      const delta = Number(btnPaso.dataset.delta) || 0;
      jugador.puntos = Math.max(0, jugador.puntos + delta);
      ordenarJugadoresEnMemoria();
      marcarRankingModificado(true);
      renderizarSelectoresMatch();
      renderizarTablaAdminRanking();
      return;
    }

    if (e.target.closest('.btn-eliminar-jugador')) {
      if (window.confirm(`¿Eliminar a "${jugador.nombre}" del ranking?`)) {
        estado.jugadores = estado.jugadores.filter((j) => j.uid !== jugador.uid);
        marcarRankingModificado(true);
        renderizarSelectoresMatch();
        renderizarTablaAdminRanking();
      }
    }
  });

  // Guardar Ranking en GitHub
  document.getElementById('btn-guardar-ranking').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      await guardarRankingEnGitHub();
      mostrarAlerta('¡Ranking guardado en GitHub! En ~1 minuto se verá reflejado en la web pública.', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Ranking en GitHub';
    }
  });

  // Formulario Crear / Editar Evento
  document.getElementById('form-evento').addEventListener('submit', (e) => {
    e.preventDefault();
    const indiceEdicion = Number(document.getElementById('evento-indice-edicion').value);
    const titulo = document.getElementById('ev-titulo').value.trim();

    const nuevoObjeto = {
      id:
        indiceEdicion >= 0 && estado.eventos[indiceEdicion]
          ? estado.eventos[indiceEdicion].id
          : generarIdEvento(titulo),
      titulo,
      formato: document.getElementById('ev-formato').value,
      estado: document.getElementById('ev-estado').value.trim() || 'Coordinando día y hora',
      fecha: document.getElementById('ev-fecha').value.trim(),
      horario: document.getElementById('ev-horario').value.trim(),
      lugar: document.getElementById('ev-lugar').value.trim(),
      detalle: document.getElementById('ev-detalle').value.trim(),
    };

    if (indiceEdicion >= 0 && estado.eventos[indiceEdicion]) {
      estado.eventos[indiceEdicion] = nuevoObjeto;
      mostrarAlerta(`Evento "${titulo}" actualizado. Recordá guardar en GitHub.`, 'info');
    } else {
      estado.eventos.push(nuevoObjeto);
      mostrarAlerta(`Evento "${titulo}" añadido a la lista. Recordá guardar en GitHub.`, 'info');
    }

    limpiarFormularioEvento();
    actualizarEstadoCambios('eventos', true);
    renderizarListaAdminEventos();
  });

  document.getElementById('btn-cancelar-edicion').addEventListener('click', limpiarFormularioEvento);

  // Acciones sobre la lista de eventos (Editar, Subir, Bajar, Eliminar)
  document.getElementById('admin-eventos-lista').addEventListener('click', (e) => {
    const item = e.target.closest('.admin-event-item');
    if (!item) return;
    const idx = Number(item.dataset.index);

    if (e.target.closest('.btn-editar-ev')) {
      cargarEventoEnFormulario(idx);
    } else if (e.target.closest('.btn-subir-ev') && idx > 0) {
      [estado.eventos[idx - 1], estado.eventos[idx]] = [estado.eventos[idx], estado.eventos[idx - 1]];
      actualizarEstadoCambios('eventos', true);
      renderizarListaAdminEventos();
    } else if (e.target.closest('.btn-bajar-ev') && idx < estado.eventos.length - 1) {
      [estado.eventos[idx + 1], estado.eventos[idx]] = [estado.eventos[idx], estado.eventos[idx + 1]];
      actualizarEstadoCambios('eventos', true);
      renderizarListaAdminEventos();
    } else if (e.target.closest('.btn-borrar-ev')) {
      const ev = estado.eventos[idx];
      if (ev && window.confirm(`¿Eliminar el evento "${ev.titulo}"?`)) {
        estado.eventos.splice(idx, 1);
        limpiarFormularioEvento();
        actualizarEstadoCambios('eventos', true);
        renderizarListaAdminEventos();
      }
    }
  });

  // Guardar Eventos en GitHub
  document.getElementById('btn-guardar-eventos').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      const objeto = construirJSONEventos();
      estado.shaEventos = await guardarArchivoEnGitHub(
        'data/eventos.json',
        objeto,
        estado.shaEventos,
        'chore(eventos): actualizar calendario de próximos eventos'
      );
      actualizarEstadoCambios('eventos', false);
      mostrarAlerta('¡Eventos guardados en GitHub! En ~1 minuto se verán en la web pública.', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Eventos en GitHub';
    }
  });

  // ----- Torneo / Rondas Suizas -----
  document.getElementById('checkin-lista').addEventListener('change', actualizarContadorCheckin);

  document.getElementById('btn-checkin-todos').addEventListener('click', () => {
    document.querySelectorAll('#checkin-lista input[type="checkbox"]').forEach((cb) => {
      cb.checked = true;
    });
    actualizarContadorCheckin();
  });

  document.getElementById('btn-checkin-ninguno').addEventListener('click', () => {
    document.querySelectorAll('#checkin-lista input[type="checkbox"]').forEach((cb) => {
      cb.checked = false;
    });
    actualizarContadorCheckin();
  });

  document.getElementById('btn-iniciar-torneo').addEventListener('click', () => {
    if (
      estado.torneo.torneoActivo &&
      !window.confirm('Ya hay un torneo activo. ¿Reemplazarlo por uno nuevo?')
    ) {
      return;
    }
    iniciarTorneo();
  });

  document.getElementById('btn-generar-ronda').addEventListener('click', generarSiguienteRonda);
  document.getElementById('btn-finalizar-torneo').addEventListener('click', finalizarTorneo);

  // Delegación: botones de resultado de cada mesa (se regeneran en cada render)
  document.getElementById('torneo-mesas').addEventListener('click', (e) => {
    const boton = e.target.closest('.score-btn[data-mesa]');
    if (!boton) return;
    registrarResultadoTorneo(Number(boton.dataset.mesa), boton.dataset.res);
  });

  document.getElementById('btn-guardar-torneo').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      await guardarTorneoEnGitHub();
      mostrarAlerta('¡Torneo guardado en GitHub! Las mesas se verán en la web pública en ~1 minuto.', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Torneo en GitHub';
    }
  });

  // Advertencia al cerrar pestaña con cambios sin guardar
  window.addEventListener('beforeunload', (e) => {
    if (hayCambiosSinGuardar()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
