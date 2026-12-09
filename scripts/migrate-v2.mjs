/**
 * Migración de datos v1 -> v2
 * - Agrega IDs estables a los jugadores.
 * - Crea data/jugadores.json.
 * - Convierte fechas de eventos a ISO.
 * - Prepara data/torneos/index.json y data/torneo.json v2.
 *
 * Uso: node scripts/migrate-v2.mjs
 * Es idempotente: se puede ejecutar más de una vez.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LigaCore = require('../js/core.js');

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(raiz, 'data');
const torneosDir = path.join(dataDir, 'torneos');

const MESES = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

async function leerJSON(ruta, defecto) {
  try {
    return JSON.parse(await readFile(ruta, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && defecto !== undefined) return defecto;
    throw error;
  }
}

async function escribirJSON(ruta, objeto) {
  await mkdir(path.dirname(ruta), { recursive: true });
  await writeFile(ruta, `${JSON.stringify(objeto, null, 2)}\n`, 'utf8');
}

function fechaEspanolAISO(texto, anioPorDefecto = new Date().getFullYear()) {
  const limpio = LigaCore.normalizarTexto(texto);
  const coincidencia = /(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?/.exec(limpio);
  if (!coincidencia) return '';
  const dia = Number(coincidencia[1]);
  const mes = MESES[coincidencia[2]];
  const anio = Number(coincidencia[3]) || anioPorDefecto;
  if (!mes || dia < 1 || dia > 31) return '';
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

async function migrarRankingYJugadores() {
  const rankingRuta = path.join(dataDir, 'ranking.json');
  const jugadoresRuta = path.join(dataDir, 'jugadores.json');
  const ranking = await leerJSON(rankingRuta);
  const registroPrevio = await leerJSON(jugadoresRuta, { version: 2, jugadores: [] });

  const listaRanking = Array.isArray(ranking) ? ranking : ranking.jugadores || [];
  const registro = Array.isArray(registroPrevio) ? registroPrevio : registroPrevio.jugadores || [];

  const ids = [];
  const porNombre = new Map();
  registro.forEach((j) => {
    if (j.id) ids.push(j.id);
    if (j.nombre) porNombre.set(LigaCore.normalizarTexto(j.nombre), j);
  });

  const jugadoresMigrados = listaRanking.map((j) => {
    const existente = j.id
      ? registro.find((r) => r.id === j.id)
      : porNombre.get(LigaCore.normalizarTexto(j.nombre));

    let id = j.id || (existente && existente.id);
    if (!id) {
      id = LigaCore.generarIdJugador(j.nombre, ids);
      ids.push(id);
    }

    const actual = registro.find((r) => r.id === id) || existente || {};
    return {
      id,
      nombre: String(j.nombre || actual.nombre || '').trim(),
      deckActual: String(actual.deckActual || j.deck || 'Sin especificar').trim(),
      activo: actual.activo !== false,
      creadoEn: actual.creadoEn || LigaCore.obtenerFechaHoyISO(),
    };
  });

  // Conservar jugadores del registro que ya no están en el ranking (inactivos o históricos).
  const idsMigrados = new Set(jugadoresMigrados.map((j) => j.id));
  registro.forEach((j) => {
    if (!j.id || idsMigrados.has(j.id)) return;
    jugadoresMigrados.push({
      id: j.id,
      nombre: String(j.nombre || '').trim(),
      deckActual: String(j.deckActual || 'Sin especificar').trim(),
      activo: j.activo !== false,
      creadoEn: j.creadoEn || LigaCore.obtenerFechaHoyISO(),
    });
  });

  const rankingMigrado = {
    version: 2,
    temporada: '2026-2027',
    ultimaActualizacion: ranking.ultimaActualizacion || LigaCore.formatearFechaHoy(),
    corteTop: Number(ranking.corteTop) || 3,
    jugadores: jugadoresMigrados.slice(0, listaRanking.length).map((j, indice) => {
      const original = listaRanking[indice] || {};
      return {
        id: j.id,
        posicion: Number(original.posicion) || indice + 1,
        nombre: j.nombre,
        puntos: Math.max(0, Number(original.puntos) || 0),
        deck: j.deckActual,
      };
    }),
  };

  await escribirJSON(rankingRuta, rankingMigrado);
  await escribirJSON(jugadoresRuta, { version: 2, jugadores: jugadoresMigrados });

  return { rankingMigrado, jugadoresMigrados };
}

async function migrarEventos() {
  const ruta = path.join(dataDir, 'eventos.json');
  const datos = await leerJSON(ruta, { version: 2, eventos: [] });
  const lista = Array.isArray(datos) ? datos : datos.eventos || [];

  const eventos = lista.map((evento, indice) => {
    const fechaISO =
      evento.fechaISO ||
      fechaEspanolAISO(evento.fecha || '', new Date().getFullYear()) ||
      '';

    return {
      id: evento.id || `${LigaCore.slugify(evento.titulo || `evento-${indice + 1}`)}`,
      titulo: String(evento.titulo || '').trim(),
      fechaISO,
      horario: String(evento.horario || '').trim(),
      lugar: String(evento.lugar || '').trim(),
      formato: String(evento.formato || 'Fecha de Liga').trim(),
      estado: String(evento.estado || 'Coordinando día y hora').trim(),
      detalle: String(evento.detalle || '').trim(),
    };
  });

  await escribirJSON(ruta, { version: 2, eventos });
  return eventos;
}

async function migrarTorneo(jugadores) {
  const ruta = path.join(dataDir, 'torneo.json');
  const datos = await leerJSON(ruta, LigaCore.crearTorneoVacio());

  const porNombre = new Map();
  jugadores.forEach((j) => porNombre.set(LigaCore.normalizarTexto(j.nombre), j));

  const participantes = (datos.participantes || []).map((p) => {
    const registro = porNombre.get(LigaCore.normalizarTexto(p.nombre));
    return {
      jugadorId: p.jugadorId || (registro && registro.id) || '',
      nombre: String(p.nombre || '').trim(),
      deck: String(p.deck || (registro && registro.deckActual) || '').trim(),
      puntos: Number(p.puntos) || 0,
      victorias: Number(p.victorias) || 0,
      derrotas: Number(p.derrotas) || 0,
    };
  });

  const rondas = (datos.rondas || []).map((ronda, indice) => ({
    numero: Number(ronda.numero) || indice + 1,
    mesas: (ronda.mesas || []).map((mesa, mesaIndice) => {
      const j1 = porNombre.get(LigaCore.normalizarTexto(mesa.j1 || ''));
      const j2 = porNombre.get(LigaCore.normalizarTexto(mesa.j2 || ''));
      return {
        mesa: Number(mesa.mesa) || mesaIndice + 1,
        j1Id: mesa.j1Id || (j1 && j1.id) || '',
        j2Id: mesa.j2Id || (j2 && j2.id) || null,
        resultado: mesa.resultado || null,
      };
    }),
  }));

  const migrado = {
    version: 2,
    torneoActivo: Boolean(datos.torneoActivo),
    id: datos.id || '',
    titulo: String(datos.titulo || ''),
    fecha: datos.fecha || '',
    creadoEn: datos.creadoEn || '',
    guardadoEn: datos.guardadoEn || '',
    rondaActual: rondas.length,
    maxRondas: Boolean(datos.torneoActivo)
      ? Number(datos.maxRondas) || LigaCore.calcularMaxRondasSuizas(participantes.length)
      : 0,
    participantes,
    rondas,
    excepcionesDeck: Array.isArray(datos.excepcionesDeck) ? datos.excepcionesDeck : [],
  };

  await escribirJSON(ruta, migrado);
}

async function migrarHistorial() {
  const ruta = path.join(torneosDir, 'index.json');
  const datos = await leerJSON(ruta, { version: 2, torneos: [] });
  const torneos = Array.isArray(datos) ? datos : datos.torneos || [];
  await escribirJSON(ruta, { version: 2, torneos });
}

const { jugadoresMigrados } = await migrarRankingYJugadores();
await migrarEventos();
await migrarTorneo(jugadoresMigrados);
await migrarHistorial();

console.log('Migración v2 completada.');
console.log(`Jugadores: ${jugadoresMigrados.length}`);
