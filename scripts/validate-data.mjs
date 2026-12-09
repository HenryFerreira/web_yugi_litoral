/**
 * Validación de los datos JSON del sitio.
 * Uso: node scripts/validate-data.mjs
 * Sale con código 1 si encuentra errores (pensado para CI).
 */
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LigaCore = require('../js/core.js');

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(raiz, 'data');
const torneosDir = path.join(dataDir, 'torneos');

const errores = [];
const advertencias = [];

function error(mensaje) {
  errores.push(mensaje);
}

function advertencia(mensaje) {
  advertencias.push(mensaje);
}

async function leerJSON(ruta) {
  const texto = await readFile(ruta, 'utf8');
  try {
    return JSON.parse(texto);
  } catch (e) {
    error(`${path.relative(raiz, ruta)}: JSON inválido (${e.message})`);
    return null;
  }
}

function esFechaISO(valor) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(valor || ''));
}

function listaDe(datos, clave) {
  if (Array.isArray(datos)) return datos;
  if (datos && Array.isArray(datos[clave])) return datos[clave];
  return null;
}

/* ---------------- ranking.json ---------------- */

async function validarRanking() {
  const ruta = path.join(dataDir, 'ranking.json');
  if (!existsSync(ruta)) return error('Falta data/ranking.json');
  const datos = await leerJSON(ruta);
  if (!datos) return;

  const jugadores = listaDe(datos, 'jugadores');
  if (!jugadores) return error('ranking.json: falta el array "jugadores"');

  const ids = new Set();
  const nombres = new Set();
  jugadores.forEach((j, i) => {
    const etiqueta = `ranking.json jugador #${i + 1}`;
    if (!j.id) error(`${etiqueta}: falta "id"`);
    else if (ids.has(j.id)) error(`${etiqueta}: id duplicado "${j.id}"`);
    else ids.add(j.id);

    if (!j.nombre || !String(j.nombre).trim()) error(`${etiqueta}: falta "nombre"`);
    const nombreNorm = LigaCore.normalizarTexto(j.nombre);
    if (nombres.has(nombreNorm)) error(`${etiqueta}: nombre duplicado "${j.nombre}"`);
    nombres.add(nombreNorm);

    if (!Number.isFinite(Number(j.puntos)) || Number(j.puntos) < 0) {
      error(`${etiqueta}: puntos inválidos`);
    }
    if (!Number.isInteger(Number(j.posicion)) || Number(j.posicion) < 1) {
      error(`${etiqueta}: posición inválida`);
    }
  });

  if (datos.corteTop !== undefined && (!Number.isInteger(Number(datos.corteTop)) || Number(datos.corteTop) < 1)) {
    error('ranking.json: corteTop inválido');
  }

  return ids;
}

/* ---------------- jugadores.json ---------------- */

async function validarJugadores(idsRanking) {
  const ruta = path.join(dataDir, 'jugadores.json');
  if (!existsSync(ruta)) return error('Falta data/jugadores.json');
  const datos = await leerJSON(ruta);
  if (!datos) return;

  const jugadores = listaDe(datos, 'jugadores');
  if (!jugadores) return error('jugadores.json: falta el array "jugadores"');

  const ids = new Set();
  jugadores.forEach((j, i) => {
    const etiqueta = `jugadores.json jugador #${i + 1}`;
    if (!j.id) error(`${etiqueta}: falta "id"`);
    else if (ids.has(j.id)) error(`${etiqueta}: id duplicado "${j.id}"`);
    else ids.add(j.id);

    if (!j.nombre || !String(j.nombre).trim()) error(`${etiqueta}: falta "nombre"`);
    if (j.deckActual !== undefined && !String(j.deckActual).trim()) {
      advertencia(`${etiqueta}: deckActual vacío`);
    }
    if (typeof j.activo !== 'boolean') advertencia(`${etiqueta}: "activo" no es booleano`);
  });

  if (idsRanking) {
    idsRanking.forEach((id) => {
      if (!ids.has(id)) error(`jugadores.json: el jugador del ranking "${id}" no está registrado`);
    });
  }
}

/* ---------------- eventos.json ---------------- */

async function validarEventos() {
  const ruta = path.join(dataDir, 'eventos.json');
  if (!existsSync(ruta)) return error('Falta data/eventos.json');
  const datos = await leerJSON(ruta);
  if (!datos) return;

  const eventos = listaDe(datos, 'eventos');
  if (!eventos) return error('eventos.json: falta el array "eventos"');

  const ids = new Set();
  eventos.forEach((e, i) => {
    const etiqueta = `eventos.json evento #${i + 1}`;
    if (!e.id) error(`${etiqueta}: falta "id"`);
    else if (ids.has(e.id)) error(`${etiqueta}: id duplicado "${e.id}"`);
    else ids.add(e.id);

    if (!e.titulo || !String(e.titulo).trim()) error(`${etiqueta}: falta "titulo"`);
    if (!esFechaISO(e.fechaISO)) error(`${etiqueta}: "fechaISO" debe ser YYYY-MM-DD`);
    if (!e.horario || !String(e.horario).trim()) advertencia(`${etiqueta}: horario vacío`);
  });
}

/* ---------------- torneo activo ---------------- */

async function validarTorneoActivo() {
  const ruta = path.join(dataDir, 'torneo.json');
  if (!existsSync(ruta)) return error('Falta data/torneo.json');
  const datos = await leerJSON(ruta);
  if (!datos) return;

  if (typeof datos.torneoActivo !== 'boolean') error('torneo.json: "torneoActivo" debe ser booleano');
  if (!Array.isArray(datos.participantes)) error('torneo.json: falta el array "participantes"');
  if (!Array.isArray(datos.rondas)) error('torneo.json: falta el array "rondas"');

  const participantes = datos.participantes || [];
  const ids = new Set();
  participantes.forEach((p, i) => {
    const etiqueta = `torneo.json participante #${i + 1}`;
    if (!p.jugadorId) error(`${etiqueta}: falta "jugadorId"`);
    else if (ids.has(p.jugadorId)) error(`${etiqueta}: jugadorId duplicado "${p.jugadorId}"`);
    else ids.add(p.jugadorId);
    if (!p.nombre) error(`${etiqueta}: falta "nombre"`);
  });

  if (datos.torneoActivo) {
    if (!datos.id) error('torneo.json activo: falta "id"');
    if (!esFechaISO(datos.fechaISO || datos.fecha)) {
      advertencia('torneo.json activo: la fecha no está en formato ISO');
    }
  }

  (datos.rondas || []).forEach((ronda, i) => {
    const etiqueta = `torneo.json ronda #${i + 1}`;
    if (!Array.isArray(ronda.mesas)) return error(`${etiqueta}: falta el array "mesas"`);
    ronda.mesas.forEach((mesa, j) => {
      const ref = `${etiqueta} mesa #${j + 1}`;
      if (mesa.j1Id && !ids.has(mesa.j1Id)) error(`${ref}: j1Id inexistente "${mesa.j1Id}"`);
      if (mesa.j2Id && !ids.has(mesa.j2Id)) error(`${ref}: j2Id inexistente "${mesa.j2Id}"`);
      if (mesa.resultado && mesa.resultado !== 'BYE' && !LigaCore.PUNTOS_RESULTADO[mesa.resultado]) {
        error(`${ref}: resultado inválido "${mesa.resultado}"`);
      }
    });
  });
}

/* ---------------- historial ---------------- */

async function validarHistorial(idsJugadores) {
  const ruta = path.join(torneosDir, 'index.json');
  if (!existsSync(ruta)) return error('Falta data/torneos/index.json');
  const datos = await leerJSON(ruta);
  if (!datos) return;

  const torneos = listaDe(datos, 'torneos');
  if (!torneos) return error('torneos/index.json: falta el array "torneos"');

  const ids = new Set();
  for (const [i, t] of torneos.entries()) {
    const etiqueta = `torneos/index.json torneo #${i + 1}`;
    if (!t.id) error(`${etiqueta}: falta "id"`);
    else if (ids.has(t.id)) error(`${etiqueta}: id duplicado "${t.id}"`);
    else ids.add(t.id);

    if (!esFechaISO(t.fecha)) error(`${etiqueta}: fecha inválida "${t.fecha}"`);
    if (!Array.isArray(t.top3)) error(`${etiqueta}: falta el array "top3"`);
    if (!Array.isArray(t.participantes)) error(`${etiqueta}: falta el array "participantes"`);

    (t.top3 || []).forEach((id) => {
      const enTorneo = (t.participantes || []).some((p) => p.jugadorId === id);
      if (!enTorneo) error(`${etiqueta}: top3 incluye a "${id}" que no participó`);
    });

    const archivo = t.archivo ? path.join(raiz, t.archivo) : path.join(torneosDir, `${t.id}.json`);
    if (!existsSync(archivo)) {
      error(`${etiqueta}: no existe el archivo ${path.relative(raiz, archivo)}`);
      continue;
    }

    // Validación del archivo de torneo completo.
    const registro = await leerJSON(archivo);
    if (!registro) continue;
    if (registro.id !== t.id) error(`${etiqueta}: el archivo tiene id "${registro.id}"`);
    if (!registro.puntosTransferidos) {
      advertencia(`${etiqueta}: el torneo no marca "puntosTransferidos"`);
    }
    const archivoIds = new Set((registro.participantes || []).map((p) => p.jugadorId));
    if (archivoIds.size !== new Set(t.participantes.map((p) => p.jugadorId)).size) {
      advertencia(`${etiqueta}: el resumen y el archivo difieren en cantidad de participantes`);
    }
    (idsJugadores ? [...archivoIds] : []).forEach((id) => {
      if (!idsJugadores.has(id)) {
        advertencia(`${etiqueta}: participante "${id}" no está en jugadores.json`);
      }
    });
  }
}

/* ---------------- ejecución ---------------- */

const idsRanking = await validarRanking();
const idsJugadores = await (async () => {
  const ruta = path.join(dataDir, 'jugadores.json');
  if (!existsSync(ruta)) return null;
  const datos = await leerJSON(ruta);
  const lista = datos ? listaDe(datos, 'jugadores') : null;
  return lista ? new Set(lista.map((j) => j.id)) : null;
})();

await validarJugadores(idsRanking);
await validarEventos();
await validarTorneoActivo();
await validarHistorial(idsJugadores);

// Archivos sueltos en data/torneos que no figuran en el índice.
const indiceRuta = path.join(torneosDir, 'index.json');
if (existsSync(indiceRuta)) {
  const datos = await leerJSON(indiceRuta);
  const torneos = datos ? listaDe(datos, 'torneos') || [] : [];
  const referenciados = new Set(
    torneos.flatMap((t) => [t.archivo, `data/torneos/${t.id}.json`].filter(Boolean))
  );
  const archivos = await readdir(torneosDir).catch(() => []);
  archivos
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .forEach((f) => {
      if (!referenciados.has(`data/torneos/${f}`)) {
        advertencia(`data/torneos/${f} no figura en index.json`);
      }
    });
}

advertencias.forEach((m) => console.warn(`⚠️  ${m}`));

if (errores.length) {
  errores.forEach((m) => console.error(`❌ ${m}`));
  console.error(`\nValidación fallida: ${errores.length} error(es).`);
  process.exit(1);
}

console.log('✅ Datos válidos.');
if (advertencias.length) console.log(`(${advertencias.length} advertencia/s)`);
