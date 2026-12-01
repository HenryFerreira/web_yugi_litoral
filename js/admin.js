/**
 * Panel de Administración — Liga Yu-Gi-Oh! Litoral (js/admin.js)
 * - Autenticación en cliente contra la API oficial de GitHub (Contents API) usando Fine-grained PAT
 * - Cero credenciales guardadas en el repositorio
 * - Sistema de puntos oficial Liga Litoral:
 *   * Ganar match 2-0 -> +2 pts ganador / 0 pts perdedor
 *   * Ganar match 2-1 -> +2 pts ganador / +1 pt perdedor (1 single ganado)
 *   * Empate -> Doble derrota: 0 pts para ambos jugadores
 */

const STORAGE_KEY_SESION = 'yugi_litoral_admin_session';
const STORAGE_KEY_LOCAL = 'yugi_litoral_admin_remember';

const estado = {
  modo: 'github', // 'github' | 'local'
  repo: '',
  branch: 'main',
  token: '',

  // Metadatos y SHA de GitHub para evitar conflictos al hacer commit
  shaRanking: null,
  shaEventos: null,

  // Datos editables en memoria
  temporada: 'Temporada Oficial — Liga Litoral',
  ultimaActualizacion: '',
  corteTop: 8,
  jugadores: [],
  eventos: [],

  // Control de cambios y sesión
  rankingModificado: false,
  eventosModificados: false,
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

  // Si está alojado en https://usuario.github.io/nombre-repo/admin.html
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

    estado.modo = 'github';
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
    activarVistaPanel(`Conectado a ${repo} (${branch})`, false);
    mostrarAlerta('Conexión establecida con GitHub. Ya podés editar jugadores y eventos.', 'success');
  } catch (error) {
    mostrarAlerta(error.message || 'Error al conectar con GitHub.', 'error');
  } finally {
    btnConectar.disabled = false;
    btnConectar.textContent = 'Conectar y Abrir Panel';
  }
}

async function iniciarModoLocal() {
  try {
    ocultarAlerta();
    estado.modo = 'local';
    estado.token = '';
    await cargarTodosLosDatos();
    activarVistaPanel('Modo Local (Descarga manual)', true);
    mostrarAlerta(
      'Modo de prueba local activo: podés probar todas las funciones y descargar los archivos JSON actualizados.',
      'info'
    );
  } catch (error) {
    mostrarAlerta(error.message || 'No se pudieron leer los JSON locales.', 'error');
  }
}

function activarVistaPanel(textoConexion, esLocal) {
  document.getElementById('vista-login').classList.add('hidden');
  document.getElementById('vista-panel').classList.remove('hidden');
  document.getElementById('btn-cerrar-sesion').classList.remove('hidden');

  const badge = document.getElementById('modo-conexion-badge');
  badge.textContent = textoConexion;
  badge.classList.remove('hidden');
  badge.classList.toggle('local-mode', esLocal);

  // En modo local sin token deshabilitamos el guardado directo a GitHub
  document.getElementById('btn-guardar-ranking').disabled = esLocal;
  document.getElementById('btn-guardar-eventos').disabled = esLocal;
}

function cerrarSesion() {
  if (
    (estado.rankingModificado || estado.eventosModificados) &&
    !window.confirm('Tenés cambios sin guardar. ¿Seguro que querés cerrar la sesión?')
  ) {
    return;
  }

  sessionStorage.removeItem(STORAGE_KEY_SESION);
  localStorage.removeItem(STORAGE_KEY_LOCAL);
  estado.token = '';
  estado.rankingModificado = false;
  estado.eventosModificados = false;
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
  if (estado.modo === 'github') {
    const url = `https://api.github.com/repos/${estado.repo}/contents/${rutaRelativa}?ref=${encodeURIComponent(estado.branch)}`;
    const resp = await fetch(url, {
      headers: armarHeadersGitHub(estado.token),
      cache: 'no-store',
    });

    if (!resp.ok) {
      throw new Error(`No se pudo leer ${rutaRelativa} en GitHub (HTTP ${resp.status}).`);
    }

    const cuerpo = await resp.json();
    const textoJSON = decodificarBase64UTF8(cuerpo.content);
    return { datos: JSON.parse(textoJSON), sha: cuerpo.sha };
  }

  // Modo local
  if (window.location.protocol === 'file:') {
    throw new Error(
      'Para usar el Modo Local abrí el proyecto con un servidor local (ej. Live Server o "python -m http.server"), o conectate directo con tu Token de GitHub.'
    );
  }
  const resp = await fetch(`./${rutaRelativa}?t=${Date.now()}`, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`No se pudo cargar ./${rutaRelativa} (HTTP ${resp.status}).`);
  }
  return { datos: await resp.json(), sha: null };
}

async function guardarArchivoEnGitHub(rutaRelativa, objetoJSON, shaActual, mensajeCommit) {
  const textoFormateado = `${JSON.stringify(objetoJSON, null, 2)}\n`;
  const url = `https://api.github.com/repos/${estado.repo}/contents/${rutaRelativa}`;

  const resp = await fetch(url, {
    method: 'PUT',
    headers: {
      ...armarHeadersGitHub(estado.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: mensajeCommit,
      content: codificarUTF8Base64(textoFormateado),
      sha: shaActual,
      branch: estado.branch,
    }),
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

function descargarObjetoComoJSON(nombreArchivo, objetoJSON) {
  const contenido = `${JSON.stringify(objetoJSON, null, 2)}\n`;
  const blob = new Blob([contenido], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombreArchivo;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}

async function cargarTodosLosDatos() {
  const [resRanking, resEventos] = await Promise.all([
    obtenerArchivoJSON('data/ranking.json'),
    obtenerArchivoJSON('data/eventos.json'),
  ]);

  // Hidratar estado de Ranking
  estado.shaRanking = resRanking.sha;
  const rData = resRanking.datos;
  const listaJugadores = Array.isArray(rData) ? rData : (rData.jugadores || []);

  estado.temporada = rData.temporada || 'Temporada Oficial — Liga Litoral';
  estado.ultimaActualizacion = rData.ultimaActualizacion || obtenerFechaHoy();
  estado.corteTop = Number(rData.corteTop) || 8;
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
    formato: ev.formato || 'Avanzado',
    estado: ev.estado || 'Inscripciones abiertas',
    detalle: ev.detalle || '',
  }));

  estado.historialMatches = [];
  actualizarEstadoCambios('ranking', false);
  actualizarEstadoCambios('eventos', false);

  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
  renderizarListaAdminEventos();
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
  if (seccion === 'ranking') {
    estado.rankingModificado = modificado;
    const badge = document.getElementById('estado-cambios-ranking');
    badge.textContent = modificado ? '● Cambios sin guardar' : 'Sin cambios pendientes';
    badge.classList.toggle('unsaved', modificado);
  } else {
    estado.eventosModificados = modificado;
    const badge = document.getElementById('estado-cambios-eventos');
    badge.textContent = modificado ? '● Cambios sin guardar' : 'Sin cambios pendientes';
    badge.classList.toggle('unsaved', modificado);
  }
}

function construirJSONRanking() {
  ordenarJugadoresEnMemoria();
  return {
    temporada: document.getElementById('rank-temporada').value.trim() || 'Temporada Oficial — Liga Litoral',
    ultimaActualizacion: document.getElementById('rank-fecha').value.trim() || obtenerFechaHoy(),
    corteTop: Math.max(2, Number(document.getElementById('rank-corte').value) || 8),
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
  if (!selectJ1 || !selectJ2) return;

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

  const mapaPuntos = {
    '2-0': { pts1: 2, pts2: 0, texto: `${jugador1.nombre} 2-0 ${jugador2.nombre} (+2 / 0)` },
    '2-1': { pts1: 2, pts2: 1, texto: `${jugador1.nombre} 2-1 ${jugador2.nombre} (+2 / +1)` },
    empate: { pts1: 0, pts2: 0, texto: `${jugador1.nombre} vs ${jugador2.nombre}: Empate (0 / 0)` },
    '1-2': { pts1: 1, pts2: 2, texto: `${jugador1.nombre} 1-2 ${jugador2.nombre} (+1 / +2)` },
    '0-2': { pts1: 0, pts2: 2, texto: `${jugador1.nombre} 0-2 ${jugador2.nombre} (0 / +2)` },
  };

  const regla = mapaPuntos[codigoResultado];
  if (!regla) return;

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
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="empty-state">No hay duelistas que coincidan con el filtro actual.</td>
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
  document.getElementById('ev-estado').value = 'Inscripciones abiertas';
}

function cargarEventoEnFormulario(indice) {
  const ev = estado.eventos[indice];
  if (!ev) return;

  document.getElementById('evento-indice-edicion').value = String(indice);
  document.getElementById('titulo-form-evento').textContent = 'Editando Evento Seleccionado';
  document.getElementById('btn-submit-evento').textContent = 'Aplicar Cambios al Evento';
  document.getElementById('btn-cancelar-edicion').classList.remove('hidden');

  document.getElementById('ev-titulo').value = ev.titulo;
  document.getElementById('ev-formato').value = ['Avanzado', 'Time Wizard'].includes(ev.formato)
    ? ev.formato
    : 'Especial / Otro';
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
              normalizarTexto(ev.formato).includes('avanzado')
                ? 'format-avanzado'
                : normalizarTexto(ev.formato).includes('time wizard')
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

  // Modo prueba local
  document.getElementById('btn-modo-local').addEventListener('click', iniciarModoLocal);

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
    });
  });

  // Recargar datos desde origen
  document.getElementById('btn-recargar-datos').addEventListener('click', async () => {
    if (
      (estado.rankingModificado || estado.eventosModificados) &&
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

  // Botones de resultado de Match (2-0, 2-1, empate, 1-2, 0-2)
  document.querySelectorAll('.score-btn').forEach((boton) => {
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

  // Guardar y descargar Ranking
  document.getElementById('btn-descargar-ranking').addEventListener('click', () => {
    descargarObjetoComoJSON('ranking.json', construirJSONRanking());
  });

  document.getElementById('btn-guardar-ranking').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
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
      mostrarAlerta('¡Ranking guardado en GitHub! En ~1 minuto se verá reflejado en la web pública.', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = estado.modo === 'local';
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
      estado: document.getElementById('ev-estado').value.trim() || 'Inscripciones abiertas',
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

  // Guardar y descargar Eventos
  document.getElementById('btn-descargar-eventos').addEventListener('click', () => {
    descargarObjetoComoJSON('eventos.json', construirJSONEventos());
  });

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
      boton.disabled = estado.modo === 'local';
      boton.textContent = 'Guardar Eventos en GitHub';
    }
  });

  // Advertencia al cerrar pestaña con cambios sin guardar
  window.addEventListener('beforeunload', (e) => {
    if (estado.rankingModificado || estado.eventosModificados) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
