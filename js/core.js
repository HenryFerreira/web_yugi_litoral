/**
 * Liga Yu-Gi-Oh! Paysandú — Lógica de dominio compartida (js/core.js)
 * Se puede usar en el navegador (window.LigaCore) y en Node (module.exports)
 * para tests y scripts de migración/validación.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LigaCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PUNTOS_RESULTADO = {
    '2-0': { pts1: 2, pts2: 0 },
    '2-1': { pts1: 2, pts2: 1 },
    empate: { pts1: 0, pts2: 0 },
    '1-2': { pts1: 1, pts2: 2 },
    '0-2': { pts1: 0, pts2: 2 },
  };
  const PUNTOS_BYE = 2;
  const CORTE_TOP_POR_DEFECTO = 3;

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

  /** Normaliza un nombre de deck para comparar variantes de tipeo. */
  function normalizarDeck(deck) {
    return normalizarTexto(deck)
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function slugify(texto) {
    return normalizarTexto(texto)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function generarIdJugador(nombre, idsExistentes) {
    const base = `jug-${slugify(nombre) || 'jugador'}`;
    const usados = new Set(Array.isArray(idsExistentes) ? idsExistentes : []);
    if (!usados.has(base)) return base;
    let n = 2;
    while (usados.has(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  }

  function generarIdTorneo(fechaISO, titulo, idsExistentes) {
    const base = `${fechaISO || obtenerFechaHoyISO()}-${slugify(titulo) || 'fecha'}`;
    const usados = new Set(Array.isArray(idsExistentes) ? idsExistentes : []);
    if (!usados.has(base)) return base;
    let n = 2;
    while (usados.has(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  }

  function obtenerFechaHoyISO() {
    const hoy = new Date();
    const dia = String(hoy.getDate()).padStart(2, '0');
    const mes = String(hoy.getMonth() + 1).padStart(2, '0');
    return `${hoy.getFullYear()}-${mes}-${dia}`;
  }

  function formatearFechaHoy() {
    return formatearFechaISO(obtenerFechaHoyISO());
  }

  const MESES = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

  /** Formatea YYYY-MM-DD como "Domingo 20 de diciembre de 2026". */
  function formatearFechaISO(fechaISO) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fechaISO || ''));
    if (!match) return String(fechaISO || '');
    const anio = Number(match[1]);
    const mes = Number(match[2]);
    const dia = Number(match[3]);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return String(fechaISO);
    const fecha = new Date(anio, mes - 1, dia, 12, 0, 0);
    const diaSemana = DIAS[fecha.getDay()];
    return `${diaSemana} ${dia} de ${MESES[mes - 1]} de ${anio}`;
  }

  /**
   * Reglas oficiales de la liga para cantidad de rondas suizas:
   * 2 jugadores: 1; 3: 2; 4-8: 3; 9-16: 4; 17-32: 5; 33-64: 6; 65+: ceil(log2(n)).
   */
  function calcularMaxRondasSuizas(cantidadJugadores) {
    const n = Number(cantidadJugadores) || 0;
    if (n < 2) return 0;
    if (n === 2) return 1;
    if (n === 3) return 2;
    if (n <= 8) return 3;
    return Math.ceil(Math.log2(n));
  }

  function claveJugador(participante) {
    return participante && (participante.jugadorId || participante.id || participante.nombre);
  }

  function crearTorneoVacio() {
    return {
      version: 2,
      torneoActivo: false,
      id: '',
      titulo: '',
      fecha: '',
      creadoEn: '',
      guardadoEn: '',
      rondaActual: 0,
      maxRondas: 0,
      participantes: [],
      rondas: [],
      excepcionesDeck: [],
      temporizador: {
        activo: false,
        pausado: true,
        segundosRestantes: 50 * 60,
        minutosConfig: 50,
        instanteInicio: null,
        tiempoPausadoEn: null,
      },
    };
  }

  function crearJugadorVacio(nombre, deck) {
    return {
      id: '',
      nombre: String(nombre || '').trim(),
      deckActual: String(deck || '').trim(),
      activo: true,
      creadoEn: obtenerFechaHoyISO(),
    };
  }

  /**
   * Recalcula puntos y récord de cada participante desde TODAS las rondas.
   * Es idempotente: corrige resultados sin descuadres.
   */
  function recalcularPuntosTorneo(participantes, rondas) {
    const recalculados = (Array.isArray(participantes) ? participantes : []).map((p) => ({
      ...p,
      puntos: 0,
      victorias: 0,
      derrotas: 0,
    }));

    const porId = new Map();
    const porNombre = new Map();
    recalculados.forEach((p) => {
      if (p.jugadorId) porId.set(p.jugadorId, p);
      if (p.id) porId.set(p.id, p);
      if (p.nombre) porNombre.set(normalizarTexto(p.nombre), p);
    });

    const buscar = (idONombre) => {
      if (!idONombre) return null;
      return porId.get(idONombre) || porNombre.get(normalizarTexto(idONombre)) || null;
    };

    (Array.isArray(rondas) ? rondas : []).forEach((ronda) => {
      (ronda.mesas || []).forEach((mesa) => {
        const p1 = buscar(mesa.j1Id || mesa.j1);
        const p2 = buscar(mesa.j2Id || mesa.j2);

        if (mesa.resultado === 'BYE' || !p2) {
          if (p1) {
            p1.puntos += PUNTOS_BYE;
            p1.victorias += 1;
          }
          return;
        }

        const regla = PUNTOS_RESULTADO[mesa.resultado];
        if (!regla) return;

        const ganaJ1 = mesa.resultado === '2-0' || mesa.resultado === '2-1';
        const ganaJ2 = mesa.resultado === '1-2' || mesa.resultado === '0-2';

        if (p1) {
          p1.puntos += regla.pts1;
          if (ganaJ1) p1.victorias += 1;
          else p1.derrotas += 1;
        }
        if (p2) {
          p2.puntos += regla.pts2;
          if (ganaJ2) p2.victorias += 1;
          else p2.derrotas += 1;
        }
      });
    });

    return recalculados;
  }

  function resultadoGanador(codigo) {
    if (codigo === '2-0' || codigo === '2-1') return 'j1';
    if (codigo === '1-2' || codigo === '0-2') return 'j2';
    if (codigo === 'empate') return 'empate';
    if (codigo === 'BYE') return 'j1';
    return null;
  }

  /** Arma el historial de enfrentamientos directos (para desempate). */
  function construirDuelosDirectos(participantes, rondas) {
    const porId = new Map();
    const porNombre = new Map();
    (participantes || []).forEach((p) => {
      if (p.jugadorId) porId.set(p.jugadorId, p);
      if (p.id) porId.set(p.id, p);
      if (p.nombre) porNombre.set(normalizarTexto(p.nombre), p);
    });
    const buscar = (v) => (v ? porId.get(v) || porNombre.get(normalizarTexto(v)) : null);
    const duelos = new Map();
    const clave = (a, b) => [a, b].sort().join('|');

    (rondas || []).forEach((ronda) => {
      (ronda.mesas || []).forEach((mesa) => {
        const j1 = buscar(mesa.j1Id || mesa.j1);
        const j2 = buscar(mesa.j2Id || mesa.j2);
        if (!j1 || !j2) return;
        const k = clave(claveJugador(j1), claveJugador(j2));
        if (!duelos.has(k)) duelos.set(k, {});
        const registro = duelos.get(k);
        const ganador = resultadoGanador(mesa.resultado);
        if (ganador === 'j1') registro[claveJugador(j1)] = (registro[claveJugador(j1)] || 0) + 1;
        if (ganador === 'j2') registro[claveJugador(j2)] = (registro[claveJugador(j2)] || 0) + 1;
      });
    });

    return { duelos, clave };
  }

  /**
   * Ordena posiciones: puntos, victorias, enfrentamiento directo, derrotas y nombre.
   * Devuelve una copia con posicionFinal asignada.
   */
  function calcularStandings(participantes, rondas, corte) {
    const recalculados = recalcularPuntosTorneo(participantes, rondas);
    const { duelos, clave } = construirDuelosDirectos(recalculados, rondas);

    const ordenados = [...recalculados].sort((a, b) => {
      const porPuntos = (Number(b.puntos) || 0) - (Number(a.puntos) || 0);
      if (porPuntos !== 0) return porPuntos;

      const porVictorias = (Number(b.victorias) || 0) - (Number(a.victorias) || 0);
      if (porVictorias !== 0) return porVictorias;

      const k = clave(claveJugador(a), claveJugador(b));
      const registro = duelos.get(k);
      if (registro) {
        const ventajaA = registro[claveJugador(a)] || 0;
        const ventajaB = registro[claveJugador(b)] || 0;
        if (ventajaA !== ventajaB) return ventajaB - ventajaA;
      }

      const porDerrotas = (Number(a.derrotas) || 0) - (Number(b.derrotas) || 0);
      if (porDerrotas !== 0) return porDerrotas;

      return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });

    return ordenados.map((p, index) => ({ ...p, posicionFinal: index + 1 }));
  }

  /**
   * Calcula el TOP de corte y detecta si hay empate en el borde.
   * El orden de desempate ya viene resuelto por calcularStandings; si hay empate
   * el organizador debe confirmarlo o resolverlo manualmente.
   */
  function calcularTop3(standings, corte) {
    const cantidad = Math.max(1, Number(corte) || CORTE_TOP_POR_DEFECTO);
    const posiciones = Array.isArray(standings) ? standings : [];
    const top = posiciones.slice(0, cantidad);
    const borde = posiciones[cantidad - 1];
    let empateEnCorte = false;
    let empatados = [];

    if (borde) {
      const clave = `${Number(borde.puntos) || 0}|${Number(borde.victorias) || 0}`;
      empatados = posiciones.filter(
        (p) => `${Number(p.puntos) || 0}|${Number(p.victorias) || 0}` === clave
      );
      const dentroDelCorte = top.filter(
        (p) => `${Number(p.puntos) || 0}|${Number(p.victorias) || 0}` === clave
      ).length;
      empateEnCorte = empatados.length > dentroDelCorte;
    }

    return {
      corte: cantidad,
      top3: top.map((p) => claveJugador(p)),
      empateEnCorte,
      empatados: empatados.map((p) => ({
        jugadorId: claveJugador(p),
        nombre: p.nombre,
        puntos: p.puntos,
        victorias: p.victorias,
      })),
    };
  }

  /**
   * Regla TOP 3: un jugador que entró al TOP de su última participación debe
   * usar un deck distinto en la próxima fecha en la que participe.
   * El historial se ordena por fecha y cierre descendente.
   */
  function evaluarRestriccionDeck(jugadorId, deck, torneos) {
    if (!jugadorId) return { requiere: false };
    const ordenados = [...(Array.isArray(torneos) ? torneos : [])].sort((a, b) => {
      const f = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (f !== 0) return f;
      return String(b.cerradoEn || '').localeCompare(String(a.cerradoEn || ''));
    });

    for (const torneo of ordenados) {
      const participante = (torneo.participantes || []).find(
        (p) => p.jugadorId === jugadorId || p.id === jugadorId
      );
      if (!participante) continue;

      const top3 = Array.isArray(torneo.top3) ? torneo.top3 : [];
      const estuvoTop3 = top3.some((id) => id === jugadorId || id === participante.nombre);
      if (!estuvoTop3) return { requiere: false, ultimaParticipacion: torneo };

      const mismoDeck = normalizarDeck(deck) === normalizarDeck(participante.deck);
      return {
        requiere: mismoDeck,
        ultimaParticipacion: torneo,
        torneoId: torneo.id,
        fecha: torneo.fecha,
        deckUsado: participante.deck,
        posicion: participante.posicion,
      };
    }

    return { requiere: false };
  }

  function barajar(lista) {
    const copia = [...lista];
    for (let i = copia.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
  }

  /** Backtracking: busca emparejar a todos sin repetir rivales previos. */
  function buscarParejasSinRepetir(listaIds, rivales) {
    if (listaIds.length === 0) return [];
    const primero = listaIds[0];
    const yaEnfrentados = rivales.get(primero) || new Set();

    for (let i = 1; i < listaIds.length; i += 1) {
      const candidato = listaIds[i];
      if (yaEnfrentados.has(candidato)) continue;
      const restantes = listaIds.slice(1, i).concat(listaIds.slice(i + 1));
      const resto = buscarParejasSinRepetir(restantes, rivales);
      if (resto !== null) return [{ j1: primero, j2: candidato }, ...resto];
    }
    return null;
  }

  /**
   * Emparejamiento suizo con prohibición de revanchas.
   * Devuelve { parejas: [{j1, j2}], jugadorBye } o null.
   */
  function armarEmparejamientosSuizos(participantes, rivales, conBye) {
    const ordenados = barajar(participantes)
      .sort((a, b) => (Number(b.puntos) || 0) - (Number(a.puntos) || 0))
      .map(claveJugador);

    if (ordenados.length % 2 === 0) {
      const parejas = buscarParejasSinRepetir(ordenados, rivales);
      return parejas ? { parejas, jugadorBye: null } : null;
    }

    const sinByePrevio = [...ordenados].reverse().filter((id) => !conBye.has(id));
    const conByePrevio = [...ordenados].reverse().filter((id) => conBye.has(id));
    const candidatosBye = [...sinByePrevio, ...conByePrevio];

    for (const candidatoBye of candidatosBye) {
      const restantes = ordenados.filter((id) => id !== candidatoBye);
      const parejas = buscarParejasSinRepetir(restantes, rivales);
      if (parejas !== null) return { parejas, jugadorBye: candidatoBye };
    }
    return null;
  }

  function contarMesasPendientes(ronda) {
    return ronda ? (ronda.mesas || []).filter((m) => !m.resultado).length : 0;
  }

  return {
    PUNTOS_RESULTADO,
    PUNTOS_BYE,
    CORTE_TOP_POR_DEFECTO,
    escaparHTML,
    normalizarTexto,
    normalizarDeck,
    slugify,
    generarIdJugador,
    generarIdTorneo,
    obtenerFechaHoyISO,
    formatearFechaHoy,
    formatearFechaISO,
    calcularMaxRondasSuizas,
    claveJugador,
    crearTorneoVacio,
    crearJugadorVacio,
    recalcularPuntosTorneo,
    resultadoGanador,
    construirDuelosDirectos,
    calcularStandings,
    calcularTop3,
    evaluarRestriccionDeck,
    barajar,
    buscarParejasSinRepetir,
    armarEmparejamientosSuizos,
    contarMesasPendientes,
  };
});
