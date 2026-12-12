/**
 * Panel de Administración — Liga Yu-Gi-Oh! Paysandú • RescueRiboh (js/admin.js)
 * - Autenticación contra la API de GitHub (Contents API + Git Data API)
 * - Cero credenciales guardadas en el repositorio
 * - Torneo activo persistente, con autosave y copia local de emergencia
 * - Cierre transaccional: ranking + jugadores + historial + torneo en un solo commit
 * - Registro de jugadores/decks y regla TOP 3 sin repetir deck
 */

const LigaCore = window.LigaCore;

const STORAGE_KEY_SESION = 'yugi_litoral_admin_session_v2';
const STORAGE_KEY_REMEMBER = 'yugi_litoral_admin_remember_v2';
const STORAGE_KEY_BACKUP_TORNEO = 'yugi_litoral_torneo_backup_v2';

const TEMPORADA_POR_DEFECTO =
  typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual && APP_CONFIG.ligaNombre
    ? `Temporada ${APP_CONFIG.temporadaActual} — ${APP_CONFIG.ligaNombre}`
    : 'Temporada Activa — Liga Paysandú';

const estado = {
  repo: '',
  branch: 'main',
  token: '',
  operador: '',

  shaRanking: null,
  shaEventos: null,
  shaTorneo: null,
  shaJugadores: null,
  shaHistorial: null,

  temporada: TEMPORADA_POR_DEFECTO,
  ultimaActualizacion: '',
  corteTop: 3,

  ranking: [],
  jugadores: [],
  eventos: [],
  torneo: LigaCore.crearTorneoVacio(),
  historialIndex: { version: 2, torneos: [] },

  rankingModificado: false,
  eventosModificados: false,
  torneoModificado: false,
  jugadoresModificado: false,

  historialMatches: [],
  historialCache: new Map(),
  filtroBusqueda: '',
  filtroRegistro: '',
  filtroHistorial: '',
  jugadorHistorialSeleccionado: '',
  torneoSaveTimer: null,
  guardandoTorneo: false,
  cerrandoTorneo: false,

  // Temporizador de ronda
  temporizador: {
    activo: false,      // está contando
    pausado: true,      // pausado por defecto
    segundosRestantes: 50 * 60,
    minutosConfig: 50,
    instanteInicio: null,   // timestamp cuando se inició/reanudó
    tiempoPausadoEn: null,  // cuánto se había avanzado al pausar
  },
};

document.addEventListener('DOMContentLoaded', () => {
  configurarEventosUI();
  autocompletarRepositorioPorURL();
  restaurarSesionGuardada();
});

/* ================= UTILIDADES ================= */

function escaparHTML(valor) {
  return LigaCore.escaparHTML(valor);
}

function normalizarTexto(texto) {
  return LigaCore.normalizarTexto(texto);
}

function normalizarDeck(deck) {
  return LigaCore.normalizarDeck(deck);
}

function obtenerFechaHoy() {
  return LigaCore.formatearFechaHoy();
}

function limpiarRutaRepo(entrada) {
  return String(entrada ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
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
    }, 7000);
  }
}

function ocultarAlerta() {
  const alerta = document.getElementById('admin-alerta');
  if (alerta) alerta.classList.add('hidden');
}

function textoJSON(objeto) {
  return `${JSON.stringify(objeto, null, 2)}\n`;
}

function idUnicoJugador(nombre) {
  const ids = [
    ...estado.jugadores.map((j) => j.id),
    ...estado.ranking.map((j) => j.id),
  ];
  return LigaCore.generarIdJugador(nombre, ids);
}

function idUnicoTorneo(fechaISO, titulo) {
  const ids = estado.historialIndex.torneos.map((t) => t.id);
  if (estado.torneo.id) ids.push(estado.torneo.id);
  return LigaCore.generarIdTorneo(fechaISO, titulo, ids);
}

function buscarJugadorRanking(id) {
  return estado.ranking.find((j) => j.id === id) || null;
}

function buscarJugadorRegistro(id) {
  return estado.jugadores.find((j) => j.id === id) || null;
}

function buscarJugadorRegistroPorNombre(nombre) {
  const buscado = normalizarTexto(nombre);
  return estado.jugadores.find((j) => normalizarTexto(j.nombre) === buscado) || null;
}

function buscarParticipante(id) {
  return estado.torneo.participantes.find((p) => p.jugadorId === id) || null;
}

/* ================= API DE GITHUB ================= */

function armarHeadersGitHub(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function codificarRuta(ruta) {
  return String(ruta)
    .split('/')
    .filter(Boolean)
    .map((segmento) => encodeURIComponent(segmento))
    .join('/');
}

async function apiGitHub(ruta, opciones = {}) {
  const respuesta = await fetch(`https://api.github.com/repos/${estado.repo}${ruta}`, {
    ...opciones,
    headers: {
      ...armarHeadersGitHub(estado.token),
      ...(opciones.headers || {}),
    },
    cache: 'no-store',
  });

  if (!respuesta.ok) {
    const detalle = await respuesta.json().catch(() => ({}));
    const error = new Error(detalle.message || `GitHub respondió HTTP ${respuesta.status}.`);
    error.status = respuesta.status;
    throw error;
  }

  if (respuesta.status === 204) return null;
  return respuesta.json();
}

async function obtenerArchivoJSON(rutaRelativa) {
  const url = `https://api.github.com/repos/${estado.repo}/contents/${codificarRuta(
    rutaRelativa
  )}?ref=${encodeURIComponent(estado.branch)}`;

  const respuesta = await fetch(url, {
    headers: armarHeadersGitHub(estado.token),
    cache: 'no-store',
  });

  if (!respuesta.ok) {
    const detalle = await respuesta.json().catch(() => ({}));
    const error = new Error(
      detalle.message || `No se pudo leer ${rutaRelativa} en GitHub (HTTP ${respuesta.status}).`
    );
    error.status = respuesta.status;
    throw error;
  }

  const cuerpo = await respuesta.json();
  const texto = decodificarBase64UTF8(cuerpo.content || '');
  try {
    return { datos: JSON.parse(texto), sha: cuerpo.sha };
  } catch {
    const error = new SyntaxError(`JSON inválido en ${rutaRelativa}.`);
    error.ruta = rutaRelativa;
    throw error;
  }
}

async function obtenerArchivoJSONOpcional(rutaRelativa, valorPorDefecto) {
  try {
    return await obtenerArchivoJSON(rutaRelativa);
  } catch (error) {
    if (error.status === 404) return { datos: valorPorDefecto, sha: null };
    throw error;
  }
}

function decodificarBase64UTF8(base64) {
  const limpio = String(base64 || '').replace(/\s/g, '');
  const binario = atob(limpio);
  const bytes = Uint8Array.from(binario, (caracter) => caracter.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

function codificarUTF8Base64(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  bytes.forEach((byte) => {
    binario += String.fromCharCode(byte);
  });
  return btoa(binario);
}

async function guardarArchivoEnGitHub(rutaRelativa, objetoJSON, shaActual, mensajeCommit) {
  return guardarTextoEnGitHub(
    rutaRelativa,
    textoJSON(objetoJSON),
    shaActual,
    mensajeCommit
  );
}

async function guardarTextoEnGitHub(rutaRelativa, texto, shaActual, mensajeCommit) {
  const url = `https://api.github.com/repos/${estado.repo}/contents/${codificarRuta(
    rutaRelativa
  )}`;

  const cuerpoPeticion = {
    message: mensajeCommit,
    content: codificarUTF8Base64(texto),
    branch: estado.branch,
  };
  if (shaActual) cuerpoPeticion.sha = shaActual;

  const respuesta = await fetch(url, {
    method: 'PUT',
    headers: {
      ...armarHeadersGitHub(estado.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cuerpoPeticion),
  });

  if (respuesta.status === 409) {
    throw new Error(
      `El archivo ${rutaRelativa} fue modificado recientemente en GitHub. Recargá los datos e intentá de nuevo.`
    );
  }

  if (!respuesta.ok) {
    const detalle = await respuesta.json().catch(() => ({}));
    throw new Error(detalle.message || `Error al guardar ${rutaRelativa} (HTTP ${respuesta.status}).`);
  }

  const resultado = await respuesta.json();
  return resultado.content.sha;
}

/**
 * Guarda varios archivos en un único commit usando la Git Data API.
 * Si algo falla antes de actualizar la referencia, la rama no cambia.
 */
async function guardarArchivosAtomicos(archivos, mensajeCommit) {
  const refRama = estado.branch
    .split('/')
    .filter(Boolean)
    .map((segmento) => encodeURIComponent(segmento))
    .join('/');

  const ref = await apiGitHub(`/git/ref/heads/${refRama}`);
  const headSha = ref.object.sha;
  const commitBase = await apiGitHub(`/git/commits/${headSha}`);
  const baseTree = commitBase.tree.sha;

  const entradas = [];
  for (const archivo of archivos) {
    const blob = await apiGitHub('/git/blobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: archivo.contenido, encoding: 'utf-8' }),
    });
    entradas.push({
      path: archivo.ruta,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  const arbol = await apiGitHub('/git/trees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_tree: baseTree, tree: entradas }),
  });

  const nuevoCommit = await apiGitHub('/git/commits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: mensajeCommit,
      tree: arbol.sha,
      parents: [headSha],
    }),
  });

  await apiGitHub(`/git/refs/heads/${refRama}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: nuevoCommit.sha, force: false }),
  });

  const shas = {};
  (arbol.tree || []).forEach((entrada) => {
    shas[entrada.path] = entrada.sha;
  });
  return { commitSha: nuevoCommit.sha, shas };
}

/* ================= DETECCIÓN DE REPO Y SESIÓN ================= */

function autocompletarRepositorioPorURL() {
  const inputRepo = document.getElementById('input-repo');
  if (!inputRepo || inputRepo.value) return;

  if (window.location.hostname.endsWith('.github.io')) {
    const owner = window.location.hostname.replace(/\.github\.io$/i, '');
    const segmentos = window.location.pathname.split('/').filter(Boolean);
    if (owner && segmentos.length >= 2) {
      inputRepo.value = `${owner}/${segmentos[0]}`;
    }
  }
}

function restaurarSesionGuardada() {
  const recordado = localStorage.getItem(STORAGE_KEY_REMEMBER);
  if (recordado) {
    try {
      const datos = JSON.parse(recordado);
      if (datos.repo) document.getElementById('input-repo').value = datos.repo;
      if (datos.branch) document.getElementById('input-branch').value = datos.branch;
      document.getElementById('check-recordar').checked = true;
    } catch {
      localStorage.removeItem(STORAGE_KEY_REMEMBER);
    }
  }

  const sesion = sessionStorage.getItem(STORAGE_KEY_SESION);
  if (!sesion) return;

  try {
    const datos = JSON.parse(sesion);
    if (!datos.token) return;
    if (datos.repo) document.getElementById('input-repo').value = datos.repo;
    if (datos.branch) document.getElementById('input-branch').value = datos.branch;
    document.getElementById('input-token').value = datos.token;
    iniciarConexionGitHub(
      datos.repo,
      datos.branch || 'main',
      datos.token,
      Boolean(recordado)
    );
  } catch {
    sessionStorage.removeItem(STORAGE_KEY_SESION);
  }
}

async function iniciarConexionGitHub(repoCrudo, branchCrudo, tokenCrudo, recordar) {
  const repo = limpiarRutaRepo(repoCrudo);
  const branch = String(branchCrudo || 'main').trim() || 'main';
  const token = String(tokenCrudo || '').trim();
  const btnConectar = document.getElementById('btn-conectar');

  if (!repo.includes('/')) {
    mostrarAlerta('El repositorio debe tener el formato "usuario/nombre-repositorio".', 'error');
    return;
  }

  try {
    btnConectar.disabled = true;
    btnConectar.textContent = 'Verificando acceso en GitHub...';
    ocultarAlerta();

    const respRepo = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: armarHeadersGitHub(token),
      cache: 'no-store',
    });

    if (respRepo.status === 401) {
      throw new Error('Token inválido o vencido. Verificá tu Fine-grained PAT.');
    }
    if (respRepo.status === 404) {
      throw new Error(`No se encontró el repositorio "${repo}" o el token no tiene acceso.`);
    }
    if (!respRepo.ok) {
      throw new Error(`GitHub respondió con código HTTP ${respRepo.status}.`);
    }

    const infoRepo = await respRepo.json();
    if (infoRepo.permissions && infoRepo.permissions.push === false) {
      throw new Error('Tu token solo tiene permiso de lectura. Activa "Contents: Read and write".');
    }

    const respUsuario = await fetch('https://api.github.com/user', {
      headers: armarHeadersGitHub(token),
      cache: 'no-store',
    });
    const usuario = respUsuario.ok ? await respUsuario.json() : null;

    estado.repo = repo;
    estado.branch = branch;
    estado.token = token;
    estado.operador = usuario ? usuario.login : '';

    const sesion = JSON.stringify({ repo, branch, token, operador: estado.operador });
    sessionStorage.setItem(STORAGE_KEY_SESION, sesion);

    if (recordar) {
      localStorage.setItem(STORAGE_KEY_REMEMBER, JSON.stringify({ repo, branch }));
    } else {
      localStorage.removeItem(STORAGE_KEY_REMEMBER);
    }

    await cargarTodosLosDatos();
    revisarBackupLocalTorneo();
    activarVistaPanel(`Conectado a ${repo} (${branch})`);
    mostrarAlerta('Conexión establecida con GitHub. Panel listo.', 'success');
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
  estado.token = '';
  estado.operador = '';
  estado.rankingModificado = false;
  estado.eventosModificados = false;
  estado.torneoModificado = false;
  estado.jugadoresModificado = false;
  estado.historialMatches = [];
  estado.historialCache.clear();
  clearTimeout(estado.torneoSaveTimer);

  document.getElementById('input-token').value = '';
  document.getElementById('vista-panel').classList.add('hidden');
  document.getElementById('vista-login').classList.remove('hidden');
  document.getElementById('btn-cerrar-sesion').classList.add('hidden');
  document.getElementById('modo-conexion-badge').classList.add('hidden');
  ocultarAlerta();
}

/* ================= CARGA Y NORMALIZACIÓN DE DATOS ================= */

async function cargarTodosLosDatos() {
  const [resRanking, resEventos, resTorneo, resJugadores, resHistorial] = await Promise.all([
    obtenerArchivoJSON('data/ranking.json'),
    obtenerArchivoJSON('data/eventos.json'),
    obtenerArchivoJSONOpcional('data/torneo.json', LigaCore.crearTorneoVacio()),
    obtenerArchivoJSONOpcional('data/jugadores.json', { version: 2, jugadores: [] }),
    obtenerArchivoJSONOpcional('data/torneos/index.json', { version: 2, torneos: [] }),
  ]);

  estado.shaRanking = resRanking.sha;
  estado.shaEventos = resEventos.sha;
  estado.shaTorneo = resTorneo.sha;
  estado.shaJugadores = resJugadores.sha;
  estado.shaHistorial = resHistorial.sha;

  cargarRankingEnMemoria(resRanking.datos);
  cargarJugadoresEnMemoria(resJugadores.datos);
  sincronizarRegistroConRanking();
  sincronizarDecksRanking();

  estado.eventos = normalizarEventos(resEventos.datos);
  estado.torneo = normalizarTorneo(resTorneo.datos);
  estado.historialIndex = normalizarHistorialIndex(resHistorial.datos);
  estado.historialMatches = [];
  estado.historialCache.clear();

  estado.rankingModificado = false;
  estado.eventosModificados = false;
  estado.torneoModificado = false;
  estado.jugadoresModificado = false;

  // Cargar temporizador persistido si corresponde
  if (estado.torneo.torneoActivo) {
    cargarTemporizadorGuardado();
  }

  document.getElementById('rank-temporada').value = estado.temporada;
  document.getElementById('rank-fecha').value = estado.ultimaActualizacion;
  document.getElementById('rank-corte').value = estado.corteTop;
  document.getElementById('torneo-fecha').value =
    estado.torneo.torneoActivo && estado.torneo.fecha
      ? estado.torneo.fecha
      : LigaCore.obtenerFechaHoyISO();

  renderizarTodo();
}

function cargarRankingEnMemoria(datos) {
  const lista = Array.isArray(datos) ? datos : datos.jugadores || [];
  estado.temporada =
    (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual
      ? `Temporada ${APP_CONFIG.temporadaActual}`
      : datos.temporada) || TEMPORADA_POR_DEFECTO;
  estado.ultimaActualizacion = datos.ultimaActualizacion || obtenerFechaHoy();
  estado.corteTop = Number(datos.corteTop) || 3;

  estado.ranking = lista.map((j) => ({
    id: j.id || '',
    nombre: String(j.nombre || '').trim(),
    deck: String(j.deck || '').trim() || 'Sin especificar',
    puntos: Math.max(0, Number(j.puntos) || 0),
    puntosBase: Math.max(0, Number(j.puntos) || 0),
    posicion: Number(j.posicion) || 999,
  }));
  ordenarRankingEnMemoria();
}

function cargarJugadoresEnMemoria(datos) {
  const lista = Array.isArray(datos) ? datos : datos.jugadores || [];
  estado.jugadores = lista.map((j) => ({
    id: j.id || '',
    nombre: String(j.nombre || '').trim(),
    deckActual: String(j.deckActual || j.deck || '').trim() || 'Sin especificar',
    activo: j.activo !== false,
    creadoEn: j.creadoEn || LigaCore.obtenerFechaHoyISO(),
  }));
}

function normalizarEventos(datos) {
  const lista = Array.isArray(datos) ? datos : datos.eventos || [];
  return lista.map((evento, indice) => ({
    id: evento.id || `evento-${indice + 1}`,
    titulo: String(evento.titulo || '').trim(),
    fechaISO: evento.fechaISO || '',
    horario: String(evento.horario || '').trim(),
    lugar: String(evento.lugar || '').trim(),
    formato: String(evento.formato || 'Fecha de Liga').trim(),
    estado: String(evento.estado || 'Coordinando día y hora').trim(),
    detalle: String(evento.detalle || '').trim(),
  }));
}

function normalizarTorneo(datos) {
  const base = LigaCore.crearTorneoVacio();
  if (!datos || typeof datos !== 'object') return base;

  const participantes = (datos.participantes || []).map((p) => {
    const registro =
      (p.jugadorId && buscarJugadorRegistro(p.jugadorId)) ||
      buscarJugadorRegistroPorNombre(p.nombre) ||
      null;
    return {
      jugadorId:
        p.jugadorId ||
        (registro && registro.id) ||
        idUnicoJugador(p.nombre || 'Jugador'),
      nombre: String(p.nombre || (registro && registro.nombre) || '').trim(),
      deck: String(p.deck || (registro && registro.deckActual) || '').trim(),
      puntos: Number(p.puntos) || 0,
      victorias: Number(p.victorias) || 0,
      derrotas: Number(p.derrotas) || 0,
    };
  });

  const rondas = (datos.rondas || []).map((ronda, indice) => ({
    numero: Number(ronda.numero) || indice + 1,
    mesas: (ronda.mesas || []).map((mesa, mesaIndice) => {
      const porNombre = (nombre) => {
        const encontrado = participantes.find(
          (p) => normalizarTexto(p.nombre) === normalizarTexto(nombre)
        );
        return encontrado ? encontrado.jugadorId : '';
      };
      return {
        mesa: Number(mesa.mesa) || mesaIndice + 1,
        j1Id: mesa.j1Id || porNombre(mesa.j1 || '') || '',
        j2Id: mesa.j2Id || porNombre(mesa.j2 || '') || null,
        resultado: mesa.resultado || null,
      };
    }),
  }));

  return {
    version: 2,
    torneoActivo: Boolean(datos.torneoActivo),
    id: String(datos.id || ''),
    titulo: String(datos.titulo || ''),
    fecha: String(datos.fecha || ''),
    creadoEn: String(datos.creadoEn || ''),
    guardadoEn: String(datos.guardadoEn || ''),
    rondaActual: rondas.length,
    maxRondas: Boolean(datos.torneoActivo)
      ? Number(datos.maxRondas) || LigaCore.calcularMaxRondasSuizas(participantes.length)
      : 0,
    participantes,
    rondas,
    excepcionesDeck: Array.isArray(datos.excepcionesDeck) ? datos.excepcionesDeck : [],
    temporizador: datos.temporizador || {
      activo: false,
      pausado: true,
      segundosRestantes: 50 * 60,
      minutosConfig: 50,
      instanteInicio: null,
      tiempoPausadoEn: null,
    },
  };
}

function normalizarHistorialIndex(datos) {
  const lista = Array.isArray(datos) ? datos : datos.torneos || [];
  return {
    version: 2,
    torneos: lista.map((t) => ({
      id: t.id,
      titulo: t.titulo || '',
      fecha: t.fecha || '',
      cerradoEn: t.cerradoEn || '',
      rondas: Number(t.rondas) || 0,
      participantesCount: Number(t.participantesCount) || (t.participantes || []).length,
      top3: Array.isArray(t.top3) ? t.top3 : [],
      participantes: Array.isArray(t.participantes) ? t.participantes : [],
      archivo: t.archivo || `data/torneos/${t.id}.json`,
    })),
  };
}

function sincronizarRegistroConRanking() {
  const idsRegistro = new Set(estado.jugadores.map((j) => j.id));

  estado.ranking.forEach((j) => {
    if (!j.id) j.id = idUnicoJugador(j.nombre);
    if (!idsRegistro.has(j.id)) {
      estado.jugadores.push({
        id: j.id,
        nombre: j.nombre,
        deckActual: j.deck || 'Sin especificar',
        activo: true,
        creadoEn: LigaCore.obtenerFechaHoyISO(),
      });
      idsRegistro.add(j.id);
    }
  });

  // Corregir IDs duplicados o vacíos del registro.
  const vistos = new Set();
  estado.jugadores = estado.jugadores.map((j) => {
    let id = j.id || idUnicoJugador(j.nombre);
    while (vistos.has(id)) id = `${id}-2`;
    vistos.add(id);
    return { ...j, id };
  });
}

function sincronizarDecksRanking() {
  estado.ranking.forEach((j) => {
    const registro = buscarJugadorRegistro(j.id);
    if (registro) {
      j.deck = registro.deckActual || j.deck;
      if (registro.nombre) j.nombre = registro.nombre;
    }
  });
}

function ordenarRankingEnMemoria() {
  estado.ranking.sort((a, b) => {
    const dif = (Number(b.puntos) || 0) - (Number(a.puntos) || 0);
    if (dif !== 0) return dif;
    return String(a.nombre).localeCompare(String(b.nombre), 'es');
  });
}

/* ================= ESTADO DE CAMBIOS ================= */

function actualizarEstadoCambios(seccion, modificado) {
  const config = {
    ranking: { flag: 'rankingModificado', badgeId: 'estado-cambios-ranking' },
    eventos: { flag: 'eventosModificados', badgeId: 'estado-cambios-eventos' },
    torneo: { flag: 'torneoModificado', badgeId: 'estado-cambios-torneo' },
    jugadores: { flag: 'jugadoresModificado', badgeId: 'estado-cambios-jugadores' },
  }[seccion];
  if (!config) return;

  estado[config.flag] = modificado;
  const badge = document.getElementById(config.badgeId);
  if (badge) {
    badge.textContent = modificado ? '● Cambios sin guardar' : 'Sin cambios pendientes';
    badge.classList.toggle('unsaved', modificado);
  }
}

function hayCambiosSinGuardar() {
  return (
    estado.rankingModificado ||
    estado.eventosModificados ||
    estado.torneoModificado ||
    estado.jugadoresModificado
  );
}

function marcarRankingModificado(actualizarFecha = true) {
  if (actualizarFecha) {
    estado.ultimaActualizacion = obtenerFechaHoy();
    const input = document.getElementById('rank-fecha');
    if (input) input.value = estado.ultimaActualizacion;
  }
  actualizarEstadoCambios('ranking', true);
}

function marcarJugadoresModificado() {
  actualizarEstadoCambios('jugadores', true);
}

/* ================= CONSTRUCCIÓN DE JSON ================= */

function construirJSONRanking() {
  ordenarRankingEnMemoria();
  sincronizarDecksRanking();
  return {
    version: 2,
    temporada:
      (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual) || '2026-2027',
    ultimaActualizacion:
      document.getElementById('rank-fecha').value.trim() || obtenerFechaHoy(),
    corteTop: Math.max(1, Number(document.getElementById('rank-corte').value) || 3),
    jugadores: estado.ranking.map((j, indice) => ({
      id: j.id,
      posicion: indice + 1,
      nombre: j.nombre.trim(),
      puntos: Math.max(0, Number(j.puntos) || 0),
      deck: j.deck.trim() || 'Sin especificar',
    })),
  };
}

function construirJSONJugadores() {
  return {
    version: 2,
    jugadores: estado.jugadores.map((j) => ({
      id: j.id,
      nombre: j.nombre.trim(),
      deckActual: j.deckActual.trim() || 'Sin especificar',
      activo: j.activo !== false,
      creadoEn: j.creadoEn || LigaCore.obtenerFechaHoyISO(),
    })),
  };
}

function construirJSONEventos() {
  return {
    version: 2,
    eventos: estado.eventos.map((evento) => ({
      id: evento.id,
      titulo: evento.titulo.trim(),
      fechaISO: evento.fechaISO,
      horario: evento.horario.trim(),
      lugar: evento.lugar.trim(),
      formato: evento.formato.trim(),
      estado: evento.estado.trim(),
      detalle: evento.detalle.trim(),
    })),
  };
}

function construirJSONTorneo() {
  const t = estado.torneo;
  return {
    version: 2,
    torneoActivo: t.torneoActivo,
    id: t.id,
    titulo: t.titulo,
    fecha: t.fecha,
    creadoEn: t.creadoEn,
    guardadoEn: t.guardadoEn,
    rondaActual: t.rondas.length,
    maxRondas: t.torneoActivo
      ? t.maxRondas || LigaCore.calcularMaxRondasSuizas(t.participantes.length)
      : 0,
    participantes: t.participantes,
    rondas: t.rondas,
    excepcionesDeck: t.excepcionesDeck || [],
  };
}

/* ================= RENDER GENERAL ================= */

function renderizarTodo() {
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
  renderizarListaAdminEventos();
  renderizarJugadores();
  renderizarTorneo();
  renderizarHistorial();
  poblarDatalistDecks();
}

function poblarDatalistDecks() {
  const datalist = document.getElementById('decks-disponibles');
  if (!datalist) return;
  const decks = new Set();
  estado.jugadores.forEach((j) => j.deckActual && decks.add(j.deckActual));
  estado.ranking.forEach((j) => j.deck && decks.add(j.deck));
  estado.historialIndex.torneos.forEach((t) =>
    (t.participantes || []).forEach((p) => p.deck && decks.add(p.deck))
  );
  datalist.innerHTML = [...decks]
    .sort((a, b) => a.localeCompare(b, 'es'))
    .map((deck) => `<option value="${escaparHTML(deck)}"></option>`)
    .join('');
}

/* ================= RANKING / CARGADOR DE MATCHES ================= */

function renderizarSelectoresMatch() {
  const selectJ1 = document.getElementById('match-j1');
  const selectJ2 = document.getElementById('match-j2');
  const botonesScore = document.querySelectorAll('#tab-ranking .score-btn');
  if (!selectJ1 || !selectJ2) return;

  const suficientes = estado.ranking.length >= 2;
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

  const opciones = estado.ranking
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map((j) => `<option value="${j.id}">${escaparHTML(j.nombre)} (${j.puntos} pts)</option>`)
    .join('');

  selectJ1.innerHTML = opciones;
  selectJ2.innerHTML = opciones;

  if (valorPrevio1 && estado.ranking.some((j) => j.id === valorPrevio1)) {
    selectJ1.value = valorPrevio1;
  }
  if (valorPrevio2 && estado.ranking.some((j) => j.id === valorPrevio2)) {
    selectJ2.value = valorPrevio2;
  } else if (selectJ2.options.length > 1 && selectJ1.value === selectJ2.value) {
    selectJ2.selectedIndex = 1;
  }
}

function registrarResultadoMatch(codigoResultado) {
  const id1 = document.getElementById('match-j1').value;
  const id2 = document.getElementById('match-j2').value;

  if (!id1 || !id2) {
    mostrarAlerta('Necesitás al menos dos jugadores para registrar un match.', 'error');
    return;
  }
  if (id1 === id2) {
    mostrarAlerta('Seleccioná dos duelistas distintos.', 'error');
    return;
  }

  const jugador1 = buscarJugadorRanking(id1);
  const jugador2 = buscarJugadorRanking(id2);
  if (!jugador1 || !jugador2) return;

  const puntos = LigaCore.PUNTOS_RESULTADO[codigoResultado];
  if (!puntos) return;

  const textos = {
    '2-0': `${jugador1.nombre} 2-0 ${jugador2.nombre} (+2 / 0)`,
    '2-1': `${jugador1.nombre} 2-1 ${jugador2.nombre} (+2 / +1)`,
    empate: `${jugador1.nombre} vs ${jugador2.nombre}: Doble Derrota (0 / 0)`,
    '1-2': `${jugador1.nombre} 1-2 ${jugador2.nombre} (+1 / +2)`,
    '0-2': `${jugador1.nombre} 0-2 ${jugador2.nombre} (0 / +2)`,
  };

  jugador1.puntos += puntos.pts1;
  jugador2.puntos += puntos.pts2;
  estado.historialMatches.push({
    id1,
    id2,
    pts1: puntos.pts1,
    pts2: puntos.pts2,
    texto: textos[codigoResultado],
  });

  ordenarRankingEnMemoria();
  marcarRankingModificado(true);
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
}

function deshacerUltimoMatch() {
  const ultimo = estado.historialMatches.pop();
  if (!ultimo) return;
  const jugador1 = buscarJugadorRanking(ultimo.id1);
  const jugador2 = buscarJugadorRanking(ultimo.id2);
  if (jugador1) jugador1.puntos = Math.max(0, jugador1.puntos - ultimo.pts1);
  if (jugador2) jugador2.puntos = Math.max(0, jugador2.puntos - ultimo.pts2);

  ordenarRankingEnMemoria();
  marcarRankingModificado(true);
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
}

function renderizarHistorialMatches() {
  const contenedor = document.getElementById('historial-matches');
  const btnDeshacer = document.getElementById('btn-deshacer-match');
  if (!contenedor || !btnDeshacer) return;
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
  if (!tbody || !contador) return;
  contador.textContent = String(estado.ranking.length);

  const termino = normalizarTexto(estado.filtroBusqueda);
  const filas = estado.ranking
    .map((j, idx) => ({ ...j, posicionActual: idx + 1 }))
    .filter(
      (j) =>
        !termino ||
        normalizarTexto(j.nombre).includes(termino) ||
        normalizarTexto(j.deck).includes(termino)
    );

  if (!filas.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="empty-state">${
          estado.ranking.length
            ? 'No hay duelistas que coincidan con el filtro.'
            : 'Todavía no hay duelistas registrados.'
        }</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filas
    .map((j) => {
      const pos = j.posicionActual;
      const clasePodio = pos <= 3 ? `pos-${pos}` : '';
      const delta = j.puntos - j.puntosBase;
      const badgeDelta =
        delta !== 0
          ? `<span class="delta-badge ${delta < 0 ? 'negative' : ''}">${
              delta > 0 ? `+${delta}` : delta
            } hoy</span>`
          : '';

      return `
        <tr data-jugador-id="${escaparHTML(j.id)}">
          <td><span class="pos-badge ${clasePodio}">${pos}</span></td>
          <td>
            <input type="text" class="table-input input-editar-nombre" value="${escaparHTML(
              j.nombre
            )}" aria-label="Nombre de ${escaparHTML(j.nombre)}" />
          </td>
          <td>
            <input type="text" class="table-input input-editar-deck" value="${escaparHTML(
              j.deck
            )}" aria-label="Deck de ${escaparHTML(j.nombre)}" />
          </td>
          <td>
            <div class="quick-pts-group">
              <button type="button" class="pts-step-btn minus-one" data-delta="-1" title="Restar 1 punto">-1</button>
              <button type="button" class="pts-step-btn plus-one" data-delta="1" title="Sumar +1 pt">+1</button>
              <button type="button" class="pts-step-btn plus-two" data-delta="2" title="Sumar +2 pts">+2</button>
            </div>
          </td>
          <td>
            <div class="pts-total-cell">
              <input type="number" min="0" class="table-input pts-input input-editar-puntos" value="${
                j.puntos
              }" aria-label="Puntos totales de ${escaparHTML(j.nombre)}" />
              ${badgeDelta}
            </div>
          </td>
          <td>
            <button type="button" class="btn-outline-danger btn-eliminar-jugador" title="Eliminar jugador">Quitar</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

/* ================= JUGADORES Y DECKS ================= */

function participacionesDeJugador(id) {
  return estado.historialIndex.torneos
    .slice()
    .sort((a, b) => {
      const f = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (f !== 0) return f;
      return String(b.cerradoEn || '').localeCompare(String(a.cerradoEn || ''));
    })
    .map((torneo) => {
      const participante = (torneo.participantes || []).find(
        (p) => p.jugadorId === id || p.id === id
      );
      return participante ? { torneo, participante } : null;
    })
    .filter(Boolean);
}

function renderizarJugadores() {
  const tbody = document.getElementById('jugadores-tbody');
  if (!tbody) return;

  const termino = normalizarTexto(estado.filtroRegistro);
  const filas = estado.jugadores
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .filter(
      (j) =>
        !termino ||
        normalizarTexto(j.nombre).includes(termino) ||
        normalizarTexto(j.deckActual).includes(termino)
    );

  document.getElementById('total-jugadores-registro').textContent = String(estado.jugadores.length);

  const restricciones = estado.jugadores.filter((j) =>
    LigaCore.evaluarRestriccionDeck(j.id, j.deckActual, estado.historialIndex.torneos).requiere
  ).length;
  const resumen = document.getElementById('registro-resumen');
  if (resumen) {
    resumen.textContent = `${estado.jugadores.filter((j) => j.activo !== false).length} activos • ${
      estado.historialIndex.torneos.length
    } torneos en historial • ${restricciones} jugador(es) con cambio de deck pendiente.`;
  }

  if (!filas.length) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="empty-state">No hay jugadores que coincidan con el filtro.</td></tr>';
    return;
  }

  tbody.innerHTML = filas
    .map((j) => {
      const participaciones = participacionesDeJugador(j.id);
      const ultima = participaciones[0] || null;
      const restriccion = LigaCore.evaluarRestriccionDeck(
        j.id,
        j.deckActual,
        estado.historialIndex.torneos
      );

      const ultimaTexto = ultima
        ? `${escaparHTML(LigaCore.formatearFechaISO(ultima.torneo.fecha))} • ${escaparHTML(
            ultima.participante.deck || 'Sin deck'
          )}`
        : '<span class="muted">Sin participaciones</span>';

      const restriccionTexto = restriccion.requiere
        ? `<span class="deck-warning">Debe cambiar deck (usó ${escaparHTML(
            restriccion.deckUsado
          )} el ${escaparHTML(LigaCore.formatearFechaISO(restriccion.fecha))})</span>`
        : '<span class="deck-ok">Sin restricción</span>';

      return `
        <tr data-jugador-id="${escaparHTML(j.id)}">
          <td>
            <input type="text" class="table-input input-registro-nombre" value="${escaparHTML(
              j.nombre
            )}" aria-label="Nombre de ${escaparHTML(j.nombre)}" />
          </td>
          <td>
            <input type="text" class="table-input input-registro-deck" list="decks-disponibles" value="${escaparHTML(
              j.deckActual
            )}" aria-label="Deck actual de ${escaparHTML(j.nombre)}" />
          </td>
          <td>${ultimaTexto}</td>
          <td>${restriccionTexto}</td>
          <td>
            <button type="button" class="btn-ghost-sm btn-ver-historial">Ver historial</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderizarHistorialJugador(id) {
  const contenedor = document.getElementById('jugador-historial');
  if (!contenedor) return;
  const jugador = buscarJugadorRegistro(id);
  if (!jugador) return;

  estado.jugadorHistorialSeleccionado = id;
  const participaciones = participacionesDeJugador(id);

  contenedor.classList.remove('hidden');
  contenedor.innerHTML = `
    <div class="deck-history-header">
      <div>
        <span class="section-eyebrow">Historial de decks</span>
        <h3>${escaparHTML(jugador.nombre)}</h3>
      </div>
      <button type="button" class="btn-ghost-sm" id="btn-cerrar-historial-jugador">Cerrar</button>
    </div>
    ${
      participaciones.length
        ? `<ul class="deck-history-list">
            ${participaciones
              .map(
                ({ torneo, participante }) => `
                <li>
                  <span class="deck-history-date">${escaparHTML(
                    LigaCore.formatearFechaISO(torneo.fecha)
                  )}</span>
                  <span class="deck-history-torneo">${escaparHTML(torneo.titulo)}</span>
                  <span class="deck-pill">${escaparHTML(participante.deck || 'Sin deck')}</span>
                  <span class="deck-history-pos">${
                    participante.posicion ? `Pos. ${participante.posicion}` : ''
                  }${(torneo.top3 || []).includes(id) ? ' • TOP 3' : ''}</span>
                </li>
              `
              )
              .join('')}
          </ul>`
        : '<p class="empty-state">Este jugador todavía no tiene participaciones registradas.</p>'
    }
  `;
}

/* ================= EVENTOS ================= */

function generarIdEvento(titulo) {
  const base = LigaCore.slugify(titulo) || `evento-${Date.now()}`;
  const usados = new Set(estado.eventos.map((e) => e.id));
  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function limpiarFormularioEvento() {
  document.getElementById('evento-id-edicion').value = '';
  document.getElementById('titulo-form-evento').textContent = 'Crear Nuevo Evento';
  document.getElementById('btn-submit-evento').textContent = '+ Añadir Evento a la Lista';
  document.getElementById('btn-cancelar-edicion').classList.add('hidden');
  document.getElementById('form-evento').reset();
  document.getElementById('ev-estado').value = 'Coordinando día y hora';
}

function cargarEventoEnFormulario(id) {
  const evento = estado.eventos.find((e) => e.id === id);
  if (!evento) return;

  document.getElementById('evento-id-edicion').value = id;
  document.getElementById('titulo-form-evento').textContent = 'Editando Evento Seleccionado';
  document.getElementById('btn-submit-evento').textContent = 'Aplicar Cambios al Evento';
  document.getElementById('btn-cancelar-edicion').classList.remove('hidden');

  document.getElementById('ev-titulo').value = evento.titulo;
  document.getElementById('ev-formato').value = [
    'Fecha de Liga',
    'Reunión RescueRiboh',
    'Especial / Cierre de Temporada',
  ].includes(evento.formato)
    ? evento.formato
    : 'Especial / Cierre de Temporada';
  document.getElementById('ev-estado').value = evento.estado;
  document.getElementById('ev-fecha').value = evento.fechaISO;
  document.getElementById('ev-horario').value = evento.horario;
  document.getElementById('ev-lugar').value = evento.lugar;
  document.getElementById('ev-detalle').value = evento.detalle;

  document.getElementById('form-evento').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderizarListaAdminEventos() {
  const contenedor = document.getElementById('admin-eventos-lista');
  const contador = document.getElementById('total-eventos');
  if (!contenedor || !contador) return;
  contador.textContent = String(estado.eventos.length);

  if (!estado.eventos.length) {
    contenedor.innerHTML = '<div class="empty-state">No hay próximos eventos cargados.</div>';
    return;
  }

  contenedor.innerHTML = estado.eventos
    .map((evento) => {
      const formato = normalizarTexto(evento.formato);
      const claseFormato =
        formato.includes('liga') || formato.includes('avanzado')
          ? 'format-avanzado'
          : formato.includes('reunion')
          ? 'format-time-wizard'
          : 'format-default';

      return `
        <article class="admin-event-item" data-evento-id="${escaparHTML(evento.id)}">
          <div class="admin-event-item-top">
            <div>
              <span class="format-badge ${claseFormato}">${escaparHTML(evento.formato)}</span>
              <h4 class="admin-event-title">${escaparHTML(evento.titulo)}</h4>
              <p class="admin-event-sub">${escaparHTML(
                LigaCore.formatearFechaISO(evento.fechaISO)
              )} • ${escaparHTML(evento.horario)}</p>
              <p class="admin-event-sub">${escaparHTML(evento.lugar)}</p>
            </div>
          </div>

          <div class="admin-event-actions">
            <button type="button" class="btn-ghost-sm btn-editar-ev">Editar</button>
            <button type="button" class="btn-ghost-sm btn-subir-ev">↑ Subir</button>
            <button type="button" class="btn-ghost-sm btn-bajar-ev">↓ Bajar</button>
            <button type="button" class="btn-outline-danger btn-borrar-ev">Eliminar</button>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ================= TORNEO ACTIVO ================= */

function renderizarTorneo() {
  const torneo = estado.torneo;
  document.getElementById('torneo-checkin').classList.toggle('hidden', torneo.torneoActivo);
  document.getElementById('torneo-gestion').classList.toggle('hidden', !torneo.torneoActivo);

  const btnCerrar = document.getElementById('btn-finalizar-torneo');
  if (btnCerrar) btnCerrar.disabled = !torneo.torneoActivo;
  const btnGuardar = document.getElementById('btn-guardar-torneo');
  if (btnGuardar) btnGuardar.disabled = !torneo.torneoActivo;

  if (!torneo.torneoActivo) {
    renderizarCheckin();
    return;
  }

  sincronizarPuntosTorneo();
  const enCurso = obtenerRondaEnCurso();
  const pendientes = LigaCore.contarMesasPendientes(enCurso);
  const maxRondas =
    torneo.maxRondas || LigaCore.calcularMaxRondasSuizas(torneo.participantes.length);
  const limiteAlcanzado = Boolean(enCurso) && enCurso.numero >= maxRondas;

  document.getElementById('torneo-titulo-activo').textContent = torneo.titulo;
  if (!enCurso) {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Máximo ${maxRondas} ronda(s) • Listo para generar la Ronda 1`;
  } else if (limiteAlcanzado && pendientes === 0) {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Rondas completadas (${enCurso.numero} de ${maxRondas}) • Listo para cerrar`;
  } else {
    document.getElementById('torneo-resumen').textContent = `${torneo.participantes.length} duelistas • Ronda ${enCurso.numero} de ${maxRondas} ${
      pendientes ? `en juego (${pendientes} mesa/s pendiente/s)` : 'completa'
    } • Guardado ${torneo.guardadoEn ? 'reciente' : 'pendiente'}`;
  }

  const btnGenerar = document.getElementById('btn-generar-ronda');
  btnGenerar.disabled = pendientes > 0 || limiteAlcanzado;
  btnGenerar.textContent = limiteAlcanzado
    ? `Rondas Completadas (${enCurso.numero}/${maxRondas})`
    : `Generar Ronda ${enCurso ? enCurso.numero + 1 : 1} de ${maxRondas}`;

  document.getElementById('torneo-titulo-mesas').textContent = enCurso
    ? `Mesas — Ronda ${enCurso.numero} de ${maxRondas}`
    : 'Mesas';

  // Mostrar u ocultar temporizador según si hay ronda en curso
  const temporizadorEl = document.getElementById('temporizador-ronda');
  const subTiempo = document.getElementById('temporizador-sub');

  if (temporizadorEl) {
    if (enCurso) {
      temporizadorEl.classList.remove('hidden');
      const t = estado.torneo.temporizador;

      // Si hay mesas pendientes y el temporizador no está activo, ofrecer iniciar
      const pendientes = LigaCore.contarMesasPendientes(enCurso);
      if (pendientes > 0 && !t.activo) {
        if (subTiempo) subTiempo.textContent = 'Listo para iniciar';
      }

      // Auto-pausar si se acabaron las mesas y el temporizador seguía corriendo
      if (pendientes === 0 && t.activo && !t.pausado) {
        pausarTemporizador();
      }
    } else {
      temporizadorEl.classList.add('hidden');
    }
  }

  renderizarMesasTorneo(enCurso);
  renderizarRondasAnteriores();
  renderizarPosicionesTorneo();
}

function renderizarCheckin() {
  const contenedor = document.getElementById('checkin-lista');
  if (!contenedor) return;

  const previos = new Map();
  contenedor.querySelectorAll('.checkin-item').forEach((item) => {
    const id = item.dataset.jugadorId;
    const check = item.querySelector('input[type="checkbox"]');
    const deck = item.querySelector('.checkin-deck-input');
    previos.set(id, { marcado: Boolean(check && check.checked), deck: deck ? deck.value : '' });
  });

  const jugadores = estado.ranking
    .filter((j) => j.nombre.trim())
    .slice()
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  if (!jugadores.length) {
    contenedor.innerHTML =
      '<div class="empty-state">No hay duelistas en el ranking. Agregalos desde la pestaña «Ranking y Jugadores».</div>';
    actualizarContadorCheckin();
    return;
  }

  contenedor.innerHTML = jugadores
    .map((j) => {
      const registro = buscarJugadorRegistro(j.id);
      const previo = previos.get(j.id);
      const deck = previo && previo.deck ? previo.deck : (registro && registro.deckActual) || j.deck || '';
      return `
        <div class="checkin-item" data-jugador-id="${escaparHTML(j.id)}">
          <label class="checkin-check">
            <input type="checkbox" value="${escaparHTML(j.id)}" ${
              previo && previo.marcado ? 'checked' : ''
            } />
            <span class="checkin-nombre">${escaparHTML(j.nombre)}</span>
          </label>
          <input type="text" class="checkin-deck-input" list="decks-disponibles"
            value="${escaparHTML(deck)}" placeholder="Deck para esta fecha"
            aria-label="Deck de ${escaparHTML(j.nombre)} para esta fecha" />
          <span class="checkin-restriccion" data-restriccion="${escaparHTML(j.id)}"></span>
        </div>
      `;
    })
    .join('');

  actualizarContadorCheckin();
  actualizarAvisosCheckin();
}

function actualizarContadorCheckin() {
  const total = document.querySelectorAll('#checkin-lista input[type="checkbox"]:checked').length;
  const maxRondas = LigaCore.calcularMaxRondasSuizas(total);
  const detalleRondas =
    total >= 2
      ? ` • ${maxRondas} ronda${maxRondas === 1 ? '' : 's'} suiza${maxRondas === 1 ? '' : 's'}`
      : '';
  const contador = document.getElementById('checkin-contador');
  if (contador) contador.textContent = `${total} seleccionado${total === 1 ? '' : 's'}${detalleRondas}`;
  const btn = document.getElementById('btn-iniciar-torneo');
  if (btn) btn.disabled = total < 2;
}

function actualizarAvisosCheckin() {
  document.querySelectorAll('#checkin-lista .checkin-item').forEach((item) => {
    const id = item.dataset.jugadorId;
    const deckInput = item.querySelector('.checkin-deck-input');
    const aviso = item.querySelector('.checkin-restriccion');
    if (!aviso || !deckInput) return;
    const deck = deckInput.value.trim();
    const check = item.querySelector('input[type="checkbox"]');
    const seleccionado = Boolean(check && check.checked);

    if (!seleccionado) {
      aviso.textContent = '';
      aviso.className = 'checkin-restriccion';
      return;
    }

    if (!deck) {
      aviso.textContent = 'Deck requerido';
      aviso.className = 'checkin-restriccion deck-warning';
      return;
    }

    const restriccion = LigaCore.evaluarRestriccionDeck(
      id,
      deck,
      estado.historialIndex.torneos
    );

    if (restriccion.requiere) {
      aviso.textContent = `Repite deck del ${LigaCore.formatearFechaISO(restriccion.fecha)} (TOP 3)`;
      aviso.className = 'checkin-restriccion deck-warning';
    } else {
      aviso.textContent = 'OK';
      aviso.className = 'checkin-restriccion deck-ok';
    }
  });
}

function obtenerRondaEnCurso() {
  const rondas = estado.torneo.rondas;
  return rondas.length ? rondas[rondas.length - 1] : null;
}

function sincronizarPuntosTorneo() {
  if (!estado.torneo.torneoActivo && !estado.torneo.participantes.length) return;
  estado.torneo.participantes = LigaCore.recalcularPuntosTorneo(
    estado.torneo.participantes,
    estado.torneo.rondas
  );
}

async function iniciarTorneo() {
  const seleccionados = [
    ...document.querySelectorAll('#checkin-lista input[type="checkbox"]:checked'),
  ].map((check) => {
    const item = check.closest('.checkin-item');
    return {
      jugadorId: check.value,
      deck: item.querySelector('.checkin-deck-input').value.trim(),
    };
  });

  if (seleccionados.length < 2) {
    mostrarAlerta('Seleccioná al menos 2 duelistas presentes para iniciar el torneo.', 'error');
    return;
  }

  const sinDeck = seleccionados.filter((s) => !s.deck);
  if (sinDeck.length) {
    const nombres = sinDeck
      .map((s) => {
        const jugador = buscarJugadorRanking(s.jugadorId);
        return jugador ? jugador.nombre : s.jugadorId;
      })
      .join(', ');
    mostrarAlerta(`Cargá el deck de: ${nombres}.`, 'error');
    return;
  }

  const conflictos = seleccionados
    .map((s) => {
      const restriccion = LigaCore.evaluarRestriccionDeck(
        s.jugadorId,
        s.deck,
        estado.historialIndex.torneos
      );
      if (!restriccion.requiere) return null;
      const jugador = buscarJugadorRanking(s.jugadorId);
      return {
        jugadorId: s.jugadorId,
        nombre: jugador ? jugador.nombre : s.jugadorId,
        deck: s.deck,
        deckAnterior: restriccion.deckUsado,
        fecha: restriccion.fecha,
        torneoId: restriccion.torneoId,
      };
    })
    .filter(Boolean);

  const excepcionesDeck = [];
  if (conflictos.length) {
    const detalle = conflictos
      .map(
        (c) =>
          `• ${c.nombre}: repite "${c.deck}" del ${LigaCore.formatearFechaISO(c.fecha)}`
      )
      .join('\n');
    const continuar = window.confirm(
      `La regla TOP 3 indica que estos jugadores deben cambiar de deck:\n\n${detalle}\n\n¿Registrar una excepción y continuar igualmente?`
    );
    if (!continuar) return;
    const motivo = window.prompt(
      'Motivo de la excepción (queda registrado en el historial del torneo):',
      'Excepción autorizada por el organizador'
    );
    if (motivo === null) return;
    conflictos.forEach((c) => {
      excepcionesDeck.push({
        jugadorId: c.jugadorId,
        nombre: c.nombre,
        deckRepetido: c.deck,
        deckAnterior: c.deckAnterior,
        torneoAnteriorId: c.torneoId,
        fechaAnterior: c.fecha,
        motivo: motivo.trim() || 'Sin motivo especificado',
        autorizadoEn: new Date().toISOString(),
        operador: estado.operador,
      });
    });
  }

  const titulo =
    document.getElementById('torneo-titulo').value.trim() ||
    `Fecha del ${LigaCore.formatearFechaISO(LigaCore.obtenerFechaHoyISO())}`;
  const fecha =
    document.getElementById('torneo-fecha').value || LigaCore.obtenerFechaHoyISO();
  const maxRondas = LigaCore.calcularMaxRondasSuizas(seleccionados.length);

  // Resetear temporizador para el nuevo torneo
  limpiarTemporizadorGuardado();
  estado.torneo.temporizador.activo = false;
  estado.torneo.temporizador.pausado = true;
  estado.torneo.temporizador.segundosRestantes = 0;
  estado.torneo.temporizador.minutosConfig = 50;
  estado.torneo.temporizador.instanteInicio = null;
  estado.torneo.temporizador.tiempoPausadoEn = null;

  estado.torneo = {
    version: 2,
    torneoActivo: true,
    id: idUnicoTorneo(fecha, titulo),
    titulo,
    fecha,
    creadoEn: new Date().toISOString(),
    guardadoEn: '',
    rondaActual: 0,
    maxRondas,
    participantes: seleccionados.map((s) => {
      const jugador = buscarJugadorRanking(s.jugadorId);
      return {
        jugadorId: s.jugadorId,
        nombre: jugador ? jugador.nombre : s.jugadorId,
        deck: s.deck,
        puntos: 0,
        victorias: 0,
        derrotas: 0,
      };
    }),
    rondas: [],
    excepcionesDeck,
    temporizador: {
      activo: false,
      pausado: true,
      segundosRestantes: 50 * 60,
      minutosConfig: 50,
      instanteInicio: null,
      tiempoPausadoEn: null,
    },
  };

  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
  guardarBackupLocalTorneo();
  await guardarTorneoActivo(true);
  mostrarAlerta(
    `Torneo "${titulo}" iniciado con ${seleccionados.length} duelistas (${maxRondas} ronda/s). Generá la Ronda 1.`,
    'info'
  );
}

function generarSiguienteRonda() {
  const torneo = estado.torneo;
  if (!torneo.torneoActivo) {
    mostrarAlerta('Primero iniciá un torneo desde el Check-in.', 'error');
    return;
  }

  const enCurso = obtenerRondaEnCurso();
  const pendientes = LigaCore.contarMesasPendientes(enCurso);
  if (pendientes > 0) {
    mostrarAlerta(
      `Faltan ${pendientes} resultado(s) en la Ronda ${enCurso.numero}. Cargalos antes de generar la siguiente.`,
      'error'
    );
    return;
  }

  const maxRondas =
    torneo.maxRondas || LigaCore.calcularMaxRondasSuizas(torneo.participantes.length);
  torneo.maxRondas = maxRondas;

  if (torneo.rondas.length >= maxRondas) {
    mostrarAlerta(
      `Ya se alcanzó el límite de ${maxRondas} ronda(s) para ${torneo.participantes.length} duelistas. Cerrá el torneo para transferir los puntos.`,
      'error'
    );
    return;
  }

  sincronizarPuntosTorneo();
  const rivales = new Map();
  const conBye = new Set();
  torneo.rondas.forEach((ronda) => {
    (ronda.mesas || []).forEach((mesa) => {
      if (!mesa.j2Id || mesa.resultado === 'BYE') {
        if (mesa.j1Id) conBye.add(mesa.j1Id);
        return;
      }
      if (!rivales.has(mesa.j1Id)) rivales.set(mesa.j1Id, new Set());
      if (!rivales.has(mesa.j2Id)) rivales.set(mesa.j2Id, new Set());
      rivales.get(mesa.j1Id).add(mesa.j2Id);
      rivales.get(mesa.j2Id).add(mesa.j1Id);
    });
  });

  const armado = LigaCore.armarEmparejamientosSuizos(
    torneo.participantes,
    rivales,
    conBye
  );

  if (!armado) {
    mostrarAlerta(
      'No es posible armar otra ronda sin repetir enfrentamientos previos entre los participantes.',
      'error'
    );
    return;
  }

  const mesas = armado.parejas.map((par, indice) => ({
    mesa: indice + 1,
    j1Id: par.j1,
    j2Id: par.j2,
    resultado: null,
  }));

  if (armado.jugadorBye) {
    mesas.push({
      mesa: mesas.length + 1,
      j1Id: armado.jugadorBye,
      j2Id: null,
      resultado: 'BYE',
    });
  }

  torneo.rondas.push({ numero: torneo.rondas.length + 1, mesas });
  torneo.rondaActual = torneo.rondas.length;
  sincronizarPuntosTorneo();
  actualizarEstadoCambios('torneo', true);

  // Preparar temporizador con los minutos configurados pero no iniciarlo aún.
  // El organizador lo inicia con Play cuando dé comienzo la ronda.
  const t = estado.torneo.temporizador;
  t.segundosRestantes = t.minutosConfig * 60;
  t.activo = false;
  t.pausado = true;
  t.instanteInicio = null;
  t.tiempoPausadoEn = null;
  guardarTemporizador();

  renderizarTorneo();
  guardarBackupLocalTorneo();
  programarAutosaveTorneo();
  mostrarAlerta(
    `Ronda ${torneo.rondaActual} de ${maxRondas} generada (${mesas.length} mesa/s).`,
    'info'
  );
}

function registrarResultadoTorneo(indiceMesa, codigoResultado) {
  const ronda = obtenerRondaEnCurso();
  const mesa = ronda ? ronda.mesas[indiceMesa] : null;
  if (!mesa || !mesa.j2Id || !LigaCore.PUNTOS_RESULTADO[codigoResultado]) return;

  mesa.resultado = mesa.resultado === codigoResultado ? null : codigoResultado;
  sincronizarPuntosTorneo();
  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
  guardarBackupLocalTorneo();
  programarAutosaveTorneo();
}

function renderizarMesasTorneo(ronda) {
  const contenedor = document.getElementById('torneo-mesas');
  if (!contenedor) return;

  if (!ronda) {
    contenedor.innerHTML =
      '<div class="empty-state">Todavía no hay mesas. Tocá «Generar Ronda 1» para armar los emparejamientos.</div>';
    return;
  }

  const participantes = new Map(
    estado.torneo.participantes.map((p) => [p.jugadorId, p])
  );
  const botones = [
    { res: '2-0', titulo: '2 - 0', detalle: '+2 / 0', clase: 'win-left' },
    { res: '2-1', titulo: '2 - 1', detalle: '+2 / +1', clase: 'win-left' },
    { res: 'empate', titulo: 'Doble Derrota', detalle: '0 / 0', clase: 'draw-both' },
    { res: '1-2', titulo: '1 - 2', detalle: '+1 / +2', clase: 'win-right' },
    { res: '0-2', titulo: '0 - 2', detalle: '0 / +2', clase: 'win-right' },
  ];

  contenedor.innerHTML = ronda.mesas
    .map((mesa, indice) => {
      const j1 = participantes.get(mesa.j1Id);
      const j2 = participantes.get(mesa.j2Id);

      if (!j2) {
        return `
          <article class="mesa-card terminada">
            <div class="mesa-card-top">
              <span class="mesa-numero">Mesa ${mesa.mesa}</span>
              <span class="mesa-estado-badge terminada">Bye (+${LigaCore.PUNTOS_BYE})</span>
            </div>
            <p class="mesa-bye-texto"><strong>${escaparHTML(
              j1 ? j1.nombre : mesa.j1Id
            )}</strong> descansa esta ronda y suma victoria automática.</p>
          </article>
        `;
      }

      const terminada = Boolean(mesa.resultado);
      const textoEstado = terminada
        ? mesa.resultado === 'empate'
          ? 'Doble Derrota'
          : `Resultado ${mesa.resultado}`
        : 'En juego';

      return `
        <article class="mesa-card ${terminada ? 'terminada' : ''}">
          <div class="mesa-card-top">
            <span class="mesa-numero">Mesa ${mesa.mesa}</span>
            <span class="mesa-estado-badge ${terminada ? 'terminada' : 'en-juego'}">${textoEstado}</span>
          </div>
          <div class="mesa-jugadores">
            <span class="mesa-jugador">${escaparHTML(j1 ? j1.nombre : mesa.j1Id)} <small>${
              j1 ? j1.puntos : 0
            } pts</small></span>
            <span class="mesa-vs">VS</span>
            <span class="mesa-jugador derecha">${escaparHTML(j2 ? j2.nombre : mesa.j2Id)} <small>${
              j2 ? j2.puntos : 0
            } pts</small></span>
          </div>
          <div class="match-score-buttons" role="group" aria-label="Resultado de la Mesa ${mesa.mesa}">
            ${botones
              .map(
                (b) => `
              <button type="button" class="score-btn ${b.clase} ${
                  mesa.resultado === b.res ? 'selected' : ''
                }" data-mesa="${indice}" data-res="${b.res}">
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
  if (!contenedor) return;
  const anteriores = estado.torneo.rondas.slice(0, -1);
  const participantes = new Map(
    estado.torneo.participantes.map((p) => [p.jugadorId, p])
  );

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
            .map((mesa) => {
              const j1 = participantes.get(mesa.j1Id);
              const j2 = participantes.get(mesa.j2Id);
              return mesa.j2Id
                ? `<li>Mesa ${mesa.mesa}: ${escaparHTML(j1 ? j1.nombre : mesa.j1Id)} <strong>${
                    mesa.resultado === 'empate' ? 'Doble Derrota' : escaparHTML(mesa.resultado || '—')
                  }</strong> ${escaparHTML(j2 ? j2.nombre : mesa.j2Id)}</li>`
                : `<li>Mesa ${mesa.mesa}: ${escaparHTML(
                    j1 ? j1.nombre : mesa.j1Id
                  )} — <strong>Bye</strong></li>`;
            })
            .join('')}
        </ul>
      </details>
    `
    )
    .join('');
}

function renderizarPosicionesTorneo() {
  const tbody = document.getElementById('torneo-posiciones');
  if (!tbody) return;

  const ordenados = LigaCore.calcularStandings(
    estado.torneo.participantes,
    estado.torneo.rondas
  );

  tbody.innerHTML = ordenados
    .map((p, indice) => {
      const pos = indice + 1;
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

/* ================= TEMPORIZADOR DE RONDAS ================= */

const STORAGE_KEY_TEMPORIZADOR = 'yugi_litoral_temporizador_v2';

function formatearTemporizador(segundos) {
  const m = Math.floor(segundos / 60);
  const s = segundos % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function cargarTemporizadorGuardado() {
  try {
    const bruto = localStorage.getItem(STORAGE_KEY_TEMPORIZADOR);
    if (!bruto) return;
    const datos = JSON.parse(bruto);
    if (!datos || typeof datos !== 'object') return;
    if (typeof datos.minutosConfig === 'number') estado.torneo.temporizador.minutosConfig = datos.minutosConfig;
    if (typeof datos.segundosRestantes === 'number') estado.torneo.temporizador.segundosRestantes = datos.segundosRestantes;
    estado.torneo.temporizador.pausado = datos.pausado !== false;
    estado.torneo.temporizador.activo = datos.activo === true;
    estado.torneo.temporizador.instanteInicio = datos.instanteInicio || null;
    estado.torneo.temporizador.tiempoPausadoEn = datos.tiempoPausadoEn || null;
  } catch {
    /* ignorar si no se puede leer */
  }
}

function guardarTemporizador() {
  try {
    const t = estado.torneo.temporizador;
    localStorage.setItem(STORAGE_KEY_TEMPORIZADOR, JSON.stringify({
      activo: t.activo,
      pausado: t.pausado,
      segundosRestantes: t.segundosRestantes,
      minutosConfig: t.minutosConfig,
      instanteInicio: t.instanteInicio,
      tiempoPausadoEn: t.tiempoPausadoEn,
      guardadoEn: new Date().toISOString(),
    }));
  } catch {
    /* localStorage puede estar bloqueado */
  }
}

function limpiarTemporizadorGuardado() {
  try {
    localStorage.removeItem(STORAGE_KEY_TEMPORIZADOR);
  } catch {
    /* ignorar */
  }
}

function calcularSegundosRestantes() {
  const t = estado.torneo.temporizador;
  if (!t.activo) return t.segundosRestantes;
  if (t.pausado) return t.segundosRestantes;
  if (!t.instanteInicio) return t.segundosRestantes;

  const transcurrido = Math.floor((Date.now() - t.instanteInicio) / 1000);
  let restantes = t.segundosRestantes - transcurrido;
  if (restantes < 0) restantes = 0;
  return restantes;
}

function actualizarTemporizador() {
  if (!estado.torneo.torneoActivo) return;

  const display = document.getElementById('temporizador-display');
  const sub = document.getElementById('temporizador-sub');
  const btnPlay = document.getElementById('btn-temporizador-play');
  const btnPause = document.getElementById('btn-temporizador-pause');
  const btnReset = document.getElementById('btn-temporizador-reset');

  if (!display) return;

  const t = estado.torneo.temporizador;
  const restantes = calcularSegundosRestantes();

  // Sincronizar estado de botones
  if (btnPlay) btnPlay.disabled = t.activo && !t.pausado;
  if (btnPause) btnPause.disabled = !(t.activo && !t.pausado);
  if (btnReset) btnReset.disabled = !t.activo;

  // Mostrar tiempo
  display.textContent = formatearTemporizador(restantes);
  display.classList.remove('danger', 'paused');

  if (restantes === 0) {
    display.classList.add('danger');
    if (sub) sub.textContent = 'Tiempo agotado';
    if (t.activo && !t.pausado) {
      pausarTemporizador();
      mostrarAlerta('Se agotó el tiempo de la ronda.', 'info');
    }
    return;
  }

  if (t.pausado || !t.activo) {
    display.classList.add('paused');
    if (sub) sub.textContent = t.activo ? 'Pausado' : 'No iniciado';
    return;
  }

  if (sub) sub.textContent = 'Ronda en juego';

  // Advertencia visual a 5 min y 1 min
  if (restantes <= 60) {
    display.classList.add('danger');
  } else if (restantes <= 300) {
    display.classList.add('danger');
  }

  // Siguiente frame
  requestAnimationFrame(actualizarTemporizador);
}

function iniciarTemporizador() {
  const t = estado.torneo.temporizador;
  if (t.activo && !t.pausado) return; // ya está corriendo

  const minutos = Number(document.getElementById('temporizador-minutos').value) || 50;
  t.minutosConfig = minutos;

  if (!t.activo) {
    // Primera vez: iniciar desde cero con los minutos configurados
    t.segundosRestantes = minutos * 60;
  }

  t.activo = true;
  t.pausado = false;
  t.instanteInicio = Date.now();
  t.tiempoPausadoEn = null;

  guardarTemporizador();
  actualizarTemporizador();
  mostrarAlerta('Temporizador iniciado.', 'info');
}

function pausarTemporizador() {
  const t = estado.torneo.temporizador;
  if (!t.activo || t.pausado) return;

  const restantes = calcularSegundosRestantes();
  t.segundosRestantes = Math.max(0, restantes);
  t.pausado = true;
  t.instanteInicio = null;
  t.tiempoPausadoEn = Date.now();

  guardarTemporizador();
  actualizarTemporizador();
  mostrarAlerta('Temporizador pausado.', 'info');
}

function reiniciarTemporizador() {
  const t = estado.torneo.temporizador;
  const minutos = Number(document.getElementById('temporizador-minutos').value) || 50;
  t.minutosConfig = minutos;
  t.segundosRestantes = minutos * 60;
  t.activo = false;
  t.pausado = true;
  t.instanteInicio = null;
  t.tiempoPausadoEn = null;

  limpiarTemporizadorGuardado();
  actualizarTemporizador();
  mostrarAlerta('Temporizador reiniciado.', 'info');
}

function configurarEventosTemporizador() {
  const btnPlay = document.getElementById('btn-temporizador-play');
  const btnPause = document.getElementById('btn-temporizador-pause');
  const btnReset = document.getElementById('btn-temporizador-reset');
  const inputMinutos = document.getElementById('temporizador-minutos');

  if (btnPlay) btnPlay.addEventListener('click', iniciarTemporizador);
  if (btnPause) btnPause.addEventListener('click', pausarTemporizador);
  if (btnReset) btnReset.addEventListener('click', reiniciarTemporizador);
  if (inputMinutos) {
    inputMinutos.addEventListener('change', () => {
      const t = estado.torneo.temporizador;
      if (!t.activo) {
        const minutos = Number(inputMinutos.value) || 50;
        t.minutosConfig = minutos;
        t.segundosRestantes = minutos * 60;
        guardarTemporizador();
        actualizarTemporizador();
      }
    });
  }
}

/* ================= GUARDADO DEL TORNEO ACTIVO ================= */

function programarAutosaveTorneo() {
  clearTimeout(estado.torneoSaveTimer);
  estado.torneoSaveTimer = setTimeout(() => {
    guardarTorneoActivo(true);
  }, 2500);
}

async function guardarTorneoActivo(silencioso = false) {
  if (!estado.torneo.torneoActivo) return;
  if (estado.guardandoTorneo) {
    // Si se pidió guardar mientras había otro guardado en curso, reintentar.
    programarAutosaveTorneo();
    return;
  }
  estado.guardandoTorneo = true;
  const btn = document.getElementById('btn-guardar-torneo');
  if (btn && !silencioso) {
    btn.disabled = true;
    btn.textContent = 'Guardando torneo...';
  }

  try {
    estado.torneo.guardadoEn = new Date().toISOString();
    estado.shaTorneo = await guardarArchivoEnGitHub(
      'data/torneo.json',
      construirJSONTorneo(),
      estado.shaTorneo,
      `chore(torneo): ${estado.torneo.titulo} — ronda ${estado.torneo.rondas.length}`
    );
    actualizarEstadoCambios('torneo', false);
    guardarBackupLocalTorneo();
    if (!silencioso) mostrarAlerta('Torneo guardado en GitHub.', 'success');
    renderizarTorneo();
  } catch (error) {
    mostrarAlerta(`No se pudo guardar el torneo: ${error.message}`, 'error');
  } finally {
    estado.guardandoTorneo = false;
    if (btn) {
      btn.disabled = !estado.torneo.torneoActivo;
      btn.textContent = 'Guardar Torneo';
    }
  }
}

function guardarBackupLocalTorneo() {
  try {
    if (estado.torneo.torneoActivo) {
      localStorage.setItem(
        STORAGE_KEY_BACKUP_TORNEO,
        JSON.stringify({ torneo: estado.torneo, respaldadoEn: new Date().toISOString() })
      );
    } else {
      localStorage.removeItem(STORAGE_KEY_BACKUP_TORNEO);
    }
  } catch {
    /* localStorage puede estar bloqueado */
  }
}

function revisarBackupLocalTorneo() {
  let respaldo = null;
  try {
    const bruto = localStorage.getItem(STORAGE_KEY_BACKUP_TORNEO);
    if (bruto) respaldo = JSON.parse(bruto);
  } catch {
    localStorage.removeItem(STORAGE_KEY_BACKUP_TORNEO);
  }
  if (!respaldo || !respaldo.torneo || !respaldo.torneo.torneoActivo) return;

  const remotoActivo = estado.torneo.torneoActivo;
  const remotoGuardado = estado.torneo.guardadoEn || '';
  const localGuardado = respaldo.torneo.guardadoEn || '';
  const localMasNuevo =
    respaldo.torneo.id === estado.torneo.id &&
    String(localGuardado).localeCompare(String(remotoGuardado)) > 0;

  if (remotoActivo && !localMasNuevo) return;

  const restaurar = window.confirm(
    `Se encontró una copia local del torneo "${respaldo.torneo.titulo}".\n\n` +
      `¿Querés recuperarla? (Recomendado si la última sesión se cerró de golpe).`
  );
  if (!restaurar) return;

  estado.torneo = normalizarTorneo(respaldo.torneo);
  actualizarEstadoCambios('torneo', true);
  renderizarTorneo();
  mostrarAlerta('Copia local recuperada. Revisá las rondas y guardá el torneo.', 'info');
}

/* ================= CIERRE TRANSACCIONAL + HISTORIAL ================= */

function construirRegistroTorneo(standings, top3, resolucionTop3) {
  const torneo = estado.torneo;
  return {
    version: 2,
    id: torneo.id,
    titulo: torneo.titulo,
    fecha: torneo.fecha,
    creadoEn: torneo.creadoEn,
    cerradoEn: new Date().toISOString(),
    operador: estado.operador || '',
    maxRondas: torneo.maxRondas || LigaCore.calcularMaxRondasSuizas(torneo.participantes.length),
    participantes: standings.map((p) => ({
      jugadorId: p.jugadorId,
      nombre: p.nombre,
      deck: p.deck || '',
      puntos: p.puntos,
      victorias: p.victorias,
      derrotas: p.derrotas,
      posicionFinal: p.posicionFinal,
    })),
    rondas: torneo.rondas.map((ronda) => ({
      numero: ronda.numero,
      mesas: ronda.mesas.map((mesa) => ({
        mesa: mesa.mesa,
        j1Id: mesa.j1Id,
        j2Id: mesa.j2Id,
        resultado: mesa.resultado,
      })),
    })),
    top3: top3.top3,
    resolucionTop3,
    puntosTransferidos: true,
    excepcionesDeck: torneo.excepcionesDeck || [],
  };
}

function construirResumenTorneo(registro) {
  return {
    id: registro.id,
    titulo: registro.titulo,
    fecha: registro.fecha,
    cerradoEn: registro.cerradoEn,
    rondas: registro.rondas.length,
    participantesCount: registro.participantes.length,
    top3: registro.top3,
    participantes: registro.participantes.map((p) => ({
      jugadorId: p.jugadorId,
      nombre: p.nombre,
      deck: p.deck,
      puntos: p.puntos,
      posicion: p.posicionFinal,
    })),
    archivo: `data/torneos/${registro.id}.json`,
  };
}

async function finalizarTorneo() {
  const torneo = estado.torneo;
  if (!torneo.torneoActivo) return;

  // Detener y limpiar temporizador al finalizar
  limpiarTemporizadorGuardado();
  estado.torneo.temporizador.activo = false;
  estado.torneo.temporizador.pausado = true;
  estado.torneo.temporizador.instanteInicio = null;
  estado.torneo.temporizador.tiempoPausadoEn = null;

  if (estado.historialIndex.torneos.some((t) => t.id === torneo.id)) {
    mostrarAlerta(
      `El torneo "${torneo.titulo}" ya figura en el historial. No se volverán a transferir puntos.`,
      'error'
    );
    return;
  }

  const pendientes = LigaCore.contarMesasPendientes(obtenerRondaEnCurso());
  if (
    pendientes > 0 &&
    !window.confirm(
      `Hay ${pendientes} mesa(s) sin resultado en la ronda actual; no sumarán puntos. ¿Cerrar igual?`
    )
  ) {
    return;
  }

  sincronizarPuntosTorneo();
  const standings = LigaCore.calcularStandings(torneo.participantes, torneo.rondas);
  const top3 = LigaCore.calcularTop3(standings, estado.corteTop);

  let resolucionTop3 = 'auto';
  if (top3.empateEnCorte) {
    const nombres = top3.empatados.map((p) => `${p.nombre} (${p.puntos} pts)`).join(', ');
    const continuar = window.confirm(
      `Hay empate en el corte TOP ${top3.corte}: ${nombres}.\n\n` +
        `El desempate automático usa victorias, enfrentamiento directo y orden alfabético. ` +
        `Si querés definirlo manualmente, cancelá, ajustá los datos y volvé a cerrar.\n\n` +
        `¿Continuar con el desempate automático?`
    );
    if (!continuar) return;
    resolucionTop3 = 'auto-con-desempate';
  }

  const resumenTexto = standings
    .map((p) => `• ${p.nombre}: ${p.puntos} pts (${p.victorias}-${p.derrotas})`)
    .join('\n');

  if (!window.confirm(`Se sumarán estos puntos al Ranking general:\n\n${resumenTexto}\n\n¿Confirmás el cierre del torneo?`)) {
    return;
  }

  // Verificación final contra GitHub para no pisar un cierre hecho desde otro dispositivo.
  let torneosRemotos = estado.historialIndex.torneos;
  try {
    const [resHistorial, resRankingRemoto, resJugadoresRemoto] = await Promise.all([
      obtenerArchivoJSON('data/torneos/index.json'),
      obtenerArchivoJSON('data/ranking.json'),
      obtenerArchivoJSON('data/jugadores.json').catch((error) => {
        if (error.status === 404) return null;
        throw error;
      }),
    ]);

    if (estado.shaRanking && resRankingRemoto.sha !== estado.shaRanking) {
      mostrarAlerta(
        'El ranking cambió en GitHub desde que abriste el panel. Recargá los datos antes de cerrar el torneo (no se transfirieron puntos).',
        'error'
      );
      return;
    }
    if (
      resJugadoresRemoto &&
      estado.shaJugadores &&
      resJugadoresRemoto.sha !== estado.shaJugadores
    ) {
      mostrarAlerta(
        'El registro de jugadores/decks cambió en GitHub desde que abriste el panel. Recargá los datos antes de cerrar el torneo (no se transfirieron puntos).',
        'error'
      );
      return;
    }

    const historialRemoto = normalizarHistorialIndex(resHistorial.datos);
    if (historialRemoto.torneos.some((t) => t.id === torneo.id)) {
      mostrarAlerta(
        `El torneo "${torneo.titulo}" ya fue cerrado en GitHub. No se volverán a transferir puntos.`,
        'error'
      );
      return;
    }
    torneosRemotos = historialRemoto.torneos;
  } catch (error) {
    if (error.status !== 404) {
      mostrarAlerta(
        `No se pudo verificar el historial remoto antes de cerrar: ${error.message}. No se transfirieron puntos.`,
        'error'
      );
      return;
    }
  }

  const actualizarDecks = document.getElementById('check-actualizar-decks').checked;
  const registro = construirRegistroTorneo(standings, top3, resolucionTop3);
  const resumen = construirResumenTorneo(registro);
  const nuevoHistorial = {
    version: 2,
    torneos: [resumen, ...torneosRemotos.filter((t) => t.id !== resumen.id)],
  };

  const nuevoRanking = estado.ranking.map((j) => ({
    ...j,
    puntosBase: j.puntos,
  }));

  standings.forEach((p) => {
    let jugador = nuevoRanking.find((j) => j.id === p.jugadorId);
    if (!jugador) {
      jugador = {
        id: p.jugadorId,
        nombre: p.nombre,
        deck: p.deck,
        puntos: 0,
        puntosBase: 0,
        posicion: 999,
      };
      nuevoRanking.push(jugador);
    }
    jugador.puntos += p.puntos;
    jugador.nombre = p.nombre;
    if (actualizarDecks && p.deck) jugador.deck = p.deck;
  });

  nuevoRanking.sort((a, b) => {
    const dif = (Number(b.puntos) || 0) - (Number(a.puntos) || 0);
    if (dif !== 0) return dif;
    return String(a.nombre).localeCompare(String(b.nombre), 'es');
  });

  const nuevoRegistro = estado.jugadores.map((j) => ({ ...j }));
  standings.forEach((p) => {
    let jugador = nuevoRegistro.find((j) => j.id === p.jugadorId);
    if (!jugador) {
      jugador = {
        id: p.jugadorId,
        nombre: p.nombre,
        deckActual: p.deck || 'Sin especificar',
        activo: true,
        creadoEn: LigaCore.obtenerFechaHoyISO(),
      };
      nuevoRegistro.push(jugador);
    }
    if (actualizarDecks && p.deck) jugador.deckActual = p.deck;
  });

  const torneoVacio = LigaCore.crearTorneoVacio();
  const archivos = [
    { ruta: 'data/ranking.json', contenido: textoJSON(construirJSONRankingBase(nuevoRanking)) },
    { ruta: 'data/jugadores.json', contenido: textoJSON({ version: 2, jugadores: nuevoRegistro }) },
    { ruta: `data/torneos/${registro.id}.json`, contenido: textoJSON(registro) },
    { ruta: 'data/torneos/index.json', contenido: textoJSON(nuevoHistorial) },
    { ruta: 'data/torneo.json', contenido: textoJSON(torneoVacio) },
  ];

  const botones = ['btn-finalizar-torneo', 'btn-guardar-torneo', 'btn-guardar-ranking'].map(
    (id) => document.getElementById(id)
  );
  botones.forEach((b) => {
    if (b) b.disabled = true;
  });

  try {
    mostrarAlerta('Guardando ranking, decks e historial en un único commit...', 'info');
    const resultado = await guardarArchivosAtomicos(
      archivos,
      `feat(historial): cerrar ${registro.titulo} (${registro.fecha})`
    );

    estado.shaRanking = resultado.shas['data/ranking.json'] || estado.shaRanking;
    estado.shaJugadores = resultado.shas['data/jugadores.json'] || estado.shaJugadores;
    estado.shaHistorial = resultado.shas['data/torneos/index.json'] || estado.shaHistorial;
    estado.shaTorneo = resultado.shas['data/torneo.json'] || estado.shaTorneo;

    estado.ranking = nuevoRanking.map((j) => ({ ...j, puntosBase: j.puntos }));
    estado.jugadores = nuevoRegistro;
    estado.historialIndex = nuevoHistorial;
    estado.historialCache.set(registro.id, registro);
    estado.torneo = torneoVacio;
    estado.historialMatches = [];
    actualizarEstadoCambios('ranking', false);
    actualizarEstadoCambios('jugadores', false);
    actualizarEstadoCambios('torneo', false);
    localStorage.removeItem(STORAGE_KEY_BACKUP_TORNEO);
    renderizarTodo();
    mostrarAlerta(
      '¡Torneo cerrado! Ranking, decks e historial se guardaron en un solo commit.',
      'success'
    );
    activarTab('tab-historial');
    renderizarDetalleHistorial(registro.id);
  } catch (error) {
    mostrarAlerta(
      `No se pudo cerrar el torneo: ${error.message}. No se transfirieron puntos. Reintentá cuando se resuelva.`,
      'error'
    );
  } finally {
    botones.forEach((b) => {
      if (!b) return;
      if (b.id === 'btn-finalizar-torneo' || b.id === 'btn-guardar-torneo') {
        b.disabled = !estado.torneo.torneoActivo;
      } else if (b.id === 'btn-guardar-ranking') {
        b.disabled = false;
      }
    });
  }
}

function construirJSONRankingBase(ranking) {
  return {
    version: 2,
    temporada:
      (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.temporadaActual) || '2026-2027',
    ultimaActualizacion: obtenerFechaHoy(),
    corteTop: estado.corteTop,
    jugadores: ranking.map((j, indice) => ({
      id: j.id,
      posicion: indice + 1,
      nombre: j.nombre,
      puntos: j.puntos,
      deck: j.deck,
    })),
  };
}

/* ================= HISTORIAL EN EL PANEL ================= */

function renderizarHistorial() {
  const contenedor = document.getElementById('admin-historial-lista');
  if (!contenedor) return;
  const termino = normalizarTexto(estado.filtroHistorial);
  const lista = estado.historialIndex.torneos
    .slice()
    .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))
    .filter((t) => {
      if (!termino) return true;
      const texto = [
        t.titulo,
        t.fecha,
        ...(t.participantes || []).map((p) => `${p.nombre} ${p.deck}`),
      ]
        .join(' ')
        .toLowerCase();
      return normalizarTexto(texto).includes(termino);
    });

  document.getElementById('total-historial').textContent = String(
    estado.historialIndex.torneos.length
  );

  if (!lista.length) {
    contenedor.innerHTML =
      '<div class="empty-state">Todavía no hay torneos cerrados en el historial.</div>';
    return;
  }

  contenedor.innerHTML = lista
    .map((torneo) => {
      const top3 = (torneo.top3 || [])
        .map((id) => (torneo.participantes || []).find((p) => p.jugadorId === id))
        .filter(Boolean)
        .map(
          (p) =>
            `<li><span>${escaparHTML(p.nombre)}</span><span class="deck-pill">${escaparHTML(
              p.deck || 'Sin deck'
            )}</span></li>`
        )
        .join('');

      return `
        <article class="admin-history-card" data-historial-id="${escaparHTML(torneo.id)}">
          <div class="admin-history-card-header">
            <div>
              <span class="section-eyebrow">${escaparHTML(
                LigaCore.formatearFechaISO(torneo.fecha)
              )}</span>
              <h4>${escaparHTML(torneo.titulo)}</h4>
              <p class="card-helper">${torneo.participantesCount || 0} duelistas • ${
                torneo.rondas || 0
              } rondas</p>
            </div>
            <div class="admin-event-actions">
              <button type="button" class="btn-ghost-sm btn-ver-historial-torneo">Ver detalle</button>
              <button type="button" class="btn-ghost-sm btn-descargar-historial">Descargar JSON</button>
            </div>
          </div>
          <ul class="admin-history-top3">${top3}</ul>
        </article>
      `;
    })
    .join('');
}

async function cargarRegistroHistorico(id) {
  const encontrado = estado.historialIndex.torneos.find((t) => t.id === id);
  if (!encontrado) return null;
  if (estado.historialCache.has(id)) return estado.historialCache.get(id);
  try {
    const res = await obtenerArchivoJSON(encontrado.archivo || `data/torneos/${id}.json`);
    estado.historialCache.set(id, res.datos);
    return res.datos;
  } catch (error) {
    mostrarAlerta(`No se pudo leer el torneo histórico: ${error.message}`, 'error');
    return null;
  }
}

async function renderizarDetalleHistorial(id) {
  const contenedor = document.getElementById('admin-historial-detalle');
  if (!contenedor) return;

  contenedor.classList.remove('hidden');
  contenedor.innerHTML = '<div class="loading-state">Cargando detalle del torneo...</div>';
  const registro = await cargarRegistroHistorico(id);
  if (!registro) {
    contenedor.classList.add('hidden');
    return;
  }

  const participantes = new Map(
    (registro.participantes || []).map((p) => [p.jugadorId, p])
  );
  const filas = (registro.participantes || [])
    .slice()
    .sort((a, b) => (a.posicionFinal || 999) - (b.posicionFinal || 999))
    .map(
      (p) => `
        <tr class="${(registro.top3 || []).includes(p.jugadorId) ? 'top3-row' : ''}">
          <td>${p.posicionFinal || '—'}</td>
          <td>${escaparHTML(p.nombre)}</td>
          <td><span class="deck-pill">${escaparHTML(p.deck || 'Sin deck')}</span></td>
          <td>${p.victorias || 0}-${p.derrotas || 0}</td>
          <td>${p.puntos || 0}</td>
        </tr>
      `
    )
    .join('');

  const rondas = (registro.rondas || [])
    .map(
      (ronda) => `
        <details>
          <summary>Ronda ${ronda.numero}</summary>
          <ul>
            ${(ronda.mesas || [])
              .map((mesa) => {
                const j1 = participantes.get(mesa.j1Id);
                const j2 = participantes.get(mesa.j2Id);
                return mesa.j2Id
                  ? `<li>Mesa ${mesa.mesa}: ${escaparHTML(j1 ? j1.nombre : mesa.j1Id)} <strong>${
                      mesa.resultado === 'empate' ? 'Doble Derrota' : escaparHTML(mesa.resultado || '—')
                    }</strong> ${escaparHTML(j2 ? j2.nombre : mesa.j2Id)}</li>`
                  : `<li>Mesa ${mesa.mesa}: ${escaparHTML(
                      j1 ? j1.nombre : mesa.j1Id
                    )} — <strong>Bye</strong></li>`;
              })
              .join('')}
          </ul>
        </details>
      `
    )
    .join('');

  contenedor.innerHTML = `
    <div class="deck-history-header">
      <div>
        <span class="section-eyebrow">Detalle histórico</span>
        <h3>${escaparHTML(registro.titulo)}</h3>
        <p class="card-helper">${escaparHTML(
          LigaCore.formatearFechaISO(registro.fecha)
        )} • Operador: ${escaparHTML(registro.operador || 'No registrado')}</p>
      </div>
      <button type="button" class="btn-ghost-sm" id="btn-cerrar-detalle-historial">Cerrar</button>
    </div>
    <div class="table-responsive">
      <table class="admin-table history-standings-table">
        <thead>
          <tr><th>Pos</th><th>Jugador</th><th>Deck</th><th>V-D</th><th>Pts</th></tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <div class="history-rounds">${rondas}</div>
  `;
}

function descargarJSON(objeto, nombreArchivo) {
  const blob = new Blob([textoJSON(objeto)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombreArchivo;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}

/* ================= GUARDADO DE RANKING/JUGADORES/EVENTOS ================= */

async function guardarRankingEnGitHub() {
  sincronizarDecksRanking();
  const rankingJSON = construirJSONRanking();
  const jugadoresJSON = construirJSONJugadores();
  const resultado = await guardarArchivosAtomicos(
    [
      { ruta: 'data/ranking.json', contenido: textoJSON(rankingJSON) },
      { ruta: 'data/jugadores.json', contenido: textoJSON(jugadoresJSON) },
    ],
    `chore(ranking): actualizar posiciones y decks (${rankingJSON.ultimaActualizacion})`
  );

  estado.shaRanking = resultado.shas['data/ranking.json'] || estado.shaRanking;
  estado.shaJugadores = resultado.shas['data/jugadores.json'] || estado.shaJugadores;

  estado.ranking.forEach((j) => {
    j.puntosBase = j.puntos;
  });
  estado.historialMatches = [];
  actualizarEstadoCambios('ranking', false);
  actualizarEstadoCambios('jugadores', false);
  renderizarSelectoresMatch();
  renderizarHistorialMatches();
  renderizarTablaAdminRanking();
  renderizarJugadores();
}

async function guardarJugadoresEnGitHub() {
  await guardarRankingEnGitHub();
}

/* ================= TABS ================= */

function activarTab(destino) {
  document.querySelectorAll('.admin-tab').forEach((tab) => {
    const activo = tab.dataset.tab === destino;
    tab.classList.toggle('active', activo);
    tab.setAttribute('aria-selected', activo ? 'true' : 'false');
  });

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== destino);
  });

  if (destino === 'tab-torneo') renderizarTorneo();
  if (destino === 'tab-jugadores') renderizarJugadores();
  if (destino === 'tab-historial') renderizarHistorial();
}

/* ================= EVENTOS DE UI ================= */

function configurarEventosUI() {
  document.getElementById('btn-toggle-token').addEventListener('click', (e) => {
    const input = document.getElementById('input-token');
    const esPassword = input.type === 'password';
    input.type = esPassword ? 'text' : 'password';
    e.currentTarget.textContent = esPassword ? 'Ocultar' : 'Mostrar';
  });

  document.getElementById('form-login').addEventListener('submit', (e) => {
    e.preventDefault();
    iniciarConexionGitHub(
      document.getElementById('input-repo').value,
      document.getElementById('input-branch').value,
      document.getElementById('input-token').value,
      document.getElementById('check-recordar').checked
    );
  });

  document.getElementById('btn-cerrar-sesion').addEventListener('click', cerrarSesion);

  document.querySelectorAll('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => activarTab(tab.dataset.tab));
  });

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

  ['rank-temporada', 'rank-fecha', 'rank-corte'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      marcarRankingModificado(false);
    });
  });

  document.getElementById('btn-fecha-hoy').addEventListener('click', () => {
    document.getElementById('rank-fecha').value = obtenerFechaHoy();
    marcarRankingModificado(false);
  });

  document.getElementById('form-nuevo-jugador').addEventListener('submit', (e) => {
    e.preventDefault();
    agregarJugador(
      document.getElementById('nuevo-nombre').value,
      document.getElementById('nuevo-deck').value,
      document.getElementById('nuevo-puntos').value
    );
    document.getElementById('nuevo-nombre').value = '';
    document.getElementById('nuevo-deck').value = '';
    document.getElementById('nuevo-puntos').value = '0';
  });

  document.getElementById('form-nuevo-jugador-registro').addEventListener('submit', (e) => {
    e.preventDefault();
    agregarJugador(
      document.getElementById('registro-nombre').value,
      document.getElementById('registro-deck').value,
      0
    );
    document.getElementById('registro-nombre').value = '';
    document.getElementById('registro-deck').value = '';
  });

  document.querySelectorAll('#tab-ranking .score-btn').forEach((boton) => {
    boton.addEventListener('click', () => registrarResultadoMatch(boton.dataset.res));
  });

  document.getElementById('btn-deshacer-match').addEventListener('click', deshacerUltimoMatch);

  document.getElementById('admin-buscar-jugador').addEventListener('input', (e) => {
    estado.filtroBusqueda = e.target.value;
    renderizarTablaAdminRanking();
  });

  document.getElementById('admin-buscar-registro').addEventListener('input', (e) => {
    estado.filtroRegistro = e.target.value;
    renderizarJugadores();
  });

  document.getElementById('admin-buscar-historial').addEventListener('input', (e) => {
    estado.filtroHistorial = e.target.value;
    renderizarHistorial();
  });

  const tbody = document.getElementById('admin-ranking-tbody');

  tbody.addEventListener('input', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    const jugador = buscarJugadorRanking(fila.dataset.jugadorId);
    if (!jugador) return;

    if (e.target.classList.contains('input-editar-nombre')) {
      jugador.nombre = e.target.value;
      const registro = buscarJugadorRegistro(jugador.id);
      if (registro) registro.nombre = e.target.value;
      marcarRankingModificado(false);
      marcarJugadoresModificado();
    } else if (e.target.classList.contains('input-editar-deck')) {
      jugador.deck = e.target.value;
      const registro = buscarJugadorRegistro(jugador.id);
      if (registro) registro.deckActual = e.target.value;
      marcarRankingModificado(false);
      marcarJugadoresModificado();
    }
  });

  tbody.addEventListener('change', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    const jugador = buscarJugadorRanking(fila.dataset.jugadorId);
    if (!jugador) return;

    if (e.target.classList.contains('input-editar-nombre')) {
      validarNombreJugador(jugador, e.target.value);
      renderizarSelectoresMatch();
      renderizarJugadores();
    } else if (e.target.classList.contains('input-editar-puntos')) {
      jugador.puntos = Math.max(0, Number(e.target.value) || 0);
      ordenarRankingEnMemoria();
      marcarRankingModificado(true);
      renderizarSelectoresMatch();
      renderizarTablaAdminRanking();
    }
  });

  tbody.addEventListener('click', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    const jugador = buscarJugadorRanking(fila.dataset.jugadorId);
    if (!jugador) return;

    const btnPaso = e.target.closest('.pts-step-btn');
    if (btnPaso) {
      const delta = Number(btnPaso.dataset.delta) || 0;
      jugador.puntos = Math.max(0, jugador.puntos + delta);
      ordenarRankingEnMemoria();
      marcarRankingModificado(true);
      renderizarSelectoresMatch();
      renderizarTablaAdminRanking();
      return;
    }

    if (e.target.closest('.btn-eliminar-jugador')) {
      eliminarJugador(jugador);
    }
  });

  const tbodyJugadores = document.getElementById('jugadores-tbody');

  tbodyJugadores.addEventListener('input', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    const jugador = buscarJugadorRegistro(fila.dataset.jugadorId);
    if (!jugador) return;

    if (e.target.classList.contains('input-registro-nombre')) {
      jugador.nombre = e.target.value;
      const ranking = buscarJugadorRanking(jugador.id);
      if (ranking) ranking.nombre = e.target.value;
      marcarJugadoresModificado();
      marcarRankingModificado(false);
    } else if (e.target.classList.contains('input-registro-deck')) {
      jugador.deckActual = e.target.value;
      const ranking = buscarJugadorRanking(jugador.id);
      if (ranking) ranking.deck = e.target.value;
      marcarJugadoresModificado();
      marcarRankingModificado(false);
    }
  });

  tbodyJugadores.addEventListener('change', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    const jugador = buscarJugadorRegistro(fila.dataset.jugadorId);
    if (!jugador) return;
    if (e.target.classList.contains('input-registro-nombre')) {
      validarNombreJugador(jugador, e.target.value);
      renderizarTablaAdminRanking();
      renderizarJugadores();
    }
    if (e.target.classList.contains('input-registro-deck')) {
      renderizarJugadores();
    }
  });

  tbodyJugadores.addEventListener('click', (e) => {
    const fila = e.target.closest('tr[data-jugador-id]');
    if (!fila) return;
    if (e.target.closest('.btn-ver-historial')) {
      renderizarHistorialJugador(fila.dataset.jugadorId);
    }
  });

  document.getElementById('jugador-historial').addEventListener('click', (e) => {
    if (e.target.closest('#btn-cerrar-historial-jugador')) {
      document.getElementById('jugador-historial').classList.add('hidden');
      estado.jugadorHistorialSeleccionado = '';
    }
  });

  document.getElementById('btn-guardar-ranking').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      await guardarRankingEnGitHub();
      mostrarAlerta('¡Ranking y decks guardados en GitHub!', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Ranking en GitHub';
    }
  });

  document.getElementById('btn-guardar-jugadores').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      await guardarJugadoresEnGitHub();
      mostrarAlerta('¡Jugadores y decks guardados en GitHub!', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Jugadores y Decks en GitHub';
    }
  });

  document.getElementById('form-evento').addEventListener('submit', (e) => {
    e.preventDefault();
    const idEdicion = document.getElementById('evento-id-edicion').value;
    const titulo = document.getElementById('ev-titulo').value.trim();
    const nuevaFecha = document.getElementById('ev-fecha').value;

    if (!titulo || !nuevaFecha) {
      mostrarAlerta('Completá el título y la fecha del evento.', 'error');
      return;
    }

    const nuevoObjeto = {
      id: idEdicion || generarIdEvento(titulo),
      titulo,
      fechaISO: nuevaFecha,
      horario: document.getElementById('ev-horario').value,
      lugar: document.getElementById('ev-lugar').value.trim(),
      formato: document.getElementById('ev-formato').value,
      estado: document.getElementById('ev-estado').value.trim() || 'Coordinando día y hora',
      detalle: document.getElementById('ev-detalle').value.trim(),
    };

    const indice = estado.eventos.findIndex((ev) => ev.id === idEdicion);
    if (indice >= 0) {
      estado.eventos[indice] = nuevoObjeto;
      mostrarAlerta(`Evento "${titulo}" actualizado. Recordá guardar en GitHub.`, 'info');
    } else {
      estado.eventos.push(nuevoObjeto);
      mostrarAlerta(`Evento "${titulo}" añadido. Recordá guardar en GitHub.`, 'info');
    }

    limpiarFormularioEvento();
    actualizarEstadoCambios('eventos', true);
    renderizarListaAdminEventos();
  });

  document.getElementById('btn-cancelar-edicion').addEventListener('click', limpiarFormularioEvento);

  document.getElementById('admin-eventos-lista').addEventListener('click', (e) => {
    const item = e.target.closest('.admin-event-item');
    if (!item) return;
    const id = item.dataset.eventoId;
    const indice = estado.eventos.findIndex((ev) => ev.id === id);
    if (indice < 0) return;

    if (e.target.closest('.btn-editar-ev')) {
      cargarEventoEnFormulario(id);
    } else if (e.target.closest('.btn-subir-ev') && indice > 0) {
      [estado.eventos[indice - 1], estado.eventos[indice]] = [
        estado.eventos[indice],
        estado.eventos[indice - 1],
      ];
      actualizarEstadoCambios('eventos', true);
      renderizarListaAdminEventos();
    } else if (
      e.target.closest('.btn-bajar-ev') &&
      indice < estado.eventos.length - 1
    ) {
      [estado.eventos[indice + 1], estado.eventos[indice]] = [
        estado.eventos[indice],
        estado.eventos[indice + 1],
      ];
      actualizarEstadoCambios('eventos', true);
      renderizarListaAdminEventos();
    } else if (e.target.closest('.btn-borrar-ev')) {
      const evento = estado.eventos[indice];
      if (evento && window.confirm(`¿Eliminar el evento "${evento.titulo}"?`)) {
        estado.eventos.splice(indice, 1);
        limpiarFormularioEvento();
        actualizarEstadoCambios('eventos', true);
        renderizarListaAdminEventos();
      }
    }
  });

  document.getElementById('btn-guardar-eventos').addEventListener('click', async (e) => {
    const boton = e.currentTarget;
    try {
      boton.disabled = true;
      boton.textContent = 'Guardando en GitHub...';
      estado.shaEventos = await guardarArchivoEnGitHub(
        'data/eventos.json',
        construirJSONEventos(),
        estado.shaEventos,
        'chore(eventos): actualizar calendario de próximos eventos'
      );
      actualizarEstadoCambios('eventos', false);
      mostrarAlerta('¡Eventos guardados en GitHub!', 'success');
    } catch (error) {
      mostrarAlerta(error.message, 'error');
    } finally {
      boton.disabled = false;
      boton.textContent = 'Guardar Eventos en GitHub';
    }
  });

  // ----- Torneo -----
  document.getElementById('checkin-lista').addEventListener('change', () => {
    actualizarContadorCheckin();
    actualizarAvisosCheckin();
  });
  document.getElementById('checkin-lista').addEventListener('input', (e) => {
    if (e.target.classList.contains('checkin-deck-input')) actualizarAvisosCheckin();
  });

  document.getElementById('btn-checkin-todos').addEventListener('click', () => {
    document.querySelectorAll('#checkin-lista input[type="checkbox"]').forEach((cb) => {
      cb.checked = true;
    });
    actualizarContadorCheckin();
    actualizarAvisosCheckin();
  });

  document.getElementById('btn-checkin-ninguno').addEventListener('click', () => {
    document.querySelectorAll('#checkin-lista input[type="checkbox"]').forEach((cb) => {
      cb.checked = false;
    });
    actualizarContadorCheckin();
    actualizarAvisosCheckin();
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
  document.getElementById('btn-guardar-torneo').addEventListener('click', () => guardarTorneoActivo(false));

  document.getElementById('torneo-mesas').addEventListener('click', (e) => {
    const boton = e.target.closest('.score-btn[data-mesa]');
    if (!boton) return;
    registrarResultadoTorneo(Number(boton.dataset.mesa), boton.dataset.res);
  });

  document.getElementById('admin-historial-lista').addEventListener('click', async (e) => {
    const tarjeta = e.target.closest('.admin-history-card');
    if (!tarjeta) return;
    const id = tarjeta.dataset.historialId;

    if (e.target.closest('.btn-ver-historial-torneo')) {
      renderizarDetalleHistorial(id);
    } else if (e.target.closest('.btn-descargar-historial')) {
      const registro = await cargarRegistroHistorico(id);
      if (registro) descargarJSON(registro, `${id}.json`);
    }
  });

  document.getElementById('admin-historial-detalle').addEventListener('click', (e) => {
    if (e.target.closest('#btn-cerrar-detalle-historial')) {
      document.getElementById('admin-historial-detalle').classList.add('hidden');
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (hayCambiosSinGuardar()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  configurarEventosTemporizador();
}

/* ================= ALTA / EDICIÓN / BAJA DE JUGADORES ================= */

function agregarJugador(nombreCrudo, deckCrudo, puntosCrudo) {
  const nombre = String(nombreCrudo || '').trim();
  const deck = String(deckCrudo || '').trim() || 'Sin especificar';
  const puntos = Math.max(0, Number(puntosCrudo) || 0);

  if (!nombre) {
    mostrarAlerta('Ingresá el nombre del jugador.', 'error');
    return;
  }

  const duplicado =
    buscarJugadorRegistroPorNombre(nombre) ||
    estado.ranking.find((j) => normalizarTexto(j.nombre) === normalizarTexto(nombre));
  if (duplicado) {
    mostrarAlerta(`Ya existe un duelista llamado "${nombre}".`, 'error');
    return;
  }

  const id = idUnicoJugador(nombre);
  estado.jugadores.push({
    id,
    nombre,
    deckActual: deck,
    activo: true,
    creadoEn: LigaCore.obtenerFechaHoyISO(),
  });
  estado.ranking.push({
    id,
    nombre,
    deck,
    puntos,
    puntosBase: puntos,
    posicion: estado.ranking.length + 1,
  });

  ordenarRankingEnMemoria();
  marcarRankingModificado(true);
  marcarJugadoresModificado();
  renderizarSelectoresMatch();
  renderizarTablaAdminRanking();
  renderizarJugadores();
  poblarDatalistDecks();
  mostrarAlerta(`Jugador "${nombre}" añadido. Recordá guardar los cambios.`, 'info');
}

function validarNombreJugador(jugador, nombreNuevo) {
  const nombre = String(nombreNuevo || '').trim();
  if (!nombre) {
    mostrarAlerta('El nombre no puede quedar vacío.', 'error');
    return false;
  }
  const duplicado = estado.jugadores.find(
    (j) => j.id !== jugador.id && normalizarTexto(j.nombre) === normalizarTexto(nombre)
  );
  if (duplicado) {
    mostrarAlerta(`Ya existe otro jugador llamado "${nombre}".`, 'error');
    return false;
  }
  return true;
}

function eliminarJugador(jugador) {
  if (estado.torneo.torneoActivo) {
    const participa = estado.torneo.participantes.some((p) => p.jugadorId === jugador.id);
    if (participa) {
      mostrarAlerta(
        'No podés quitar a un jugador que está participando del torneo activo.',
        'error'
      );
      return;
    }
  }

  if (!window.confirm(`¿Quitar a "${jugador.nombre}" del ranking?`)) return;

  const tieneHistorial = estado.historialIndex.torneos.some((t) =>
    (t.participantes || []).some((p) => p.jugadorId === jugador.id)
  );

  estado.ranking = estado.ranking.filter((j) => j.id !== jugador.id);
  const registro = buscarJugadorRegistro(jugador.id);
  if (registro) {
    if (tieneHistorial) {
      registro.activo = false;
    } else {
      estado.jugadores = estado.jugadores.filter((j) => j.id !== jugador.id);
    }
  }

  marcarRankingModificado(true);
  marcarJugadoresModificado();
  renderizarSelectoresMatch();
  renderizarTablaAdminRanking();
  renderizarJugadores();
  mostrarAlerta(
    tieneHistorial
      ? `"${jugador.nombre}" fue quitado del ranking pero se conserva en el historial como inactivo.`
      : `"${jugador.nombre}" fue quitado del ranking.`,
    'info'
  );
}
