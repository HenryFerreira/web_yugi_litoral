import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../js/core.js');

const participantesBase = () => [
  { jugadorId: 'jug-a', nombre: 'Ana', deck: 'Sky Striker' },
  { jugadorId: 'jug-b', nombre: 'Bruno', deck: 'Branded' },
  { jugadorId: 'jug-c', nombre: 'Carla', deck: 'Mikanko' },
  { jugadorId: 'jug-d', nombre: 'Diego', deck: 'DoomZ' },
];

test('puntos: 2-0, 2-1, empate, 1-2, 0-2 y BYE', () => {
  const participantes = participantesBase();
  const rondas = [
    {
      numero: 1,
      mesas: [
        { mesa: 1, j1Id: 'jug-a', j2Id: 'jug-b', resultado: '2-0' },
        { mesa: 2, j1Id: 'jug-c', j2Id: 'jug-d', resultado: '1-2' },
      ],
    },
    {
      numero: 2,
      mesas: [
        { mesa: 1, j1Id: 'jug-a', j2Id: 'jug-c', resultado: 'empate' },
        { mesa: 2, j1Id: 'jug-b', j2Id: 'jug-d', resultado: '2-1' },
      ],
    },
    {
      numero: 3,
      mesas: [{ mesa: 1, j1Id: 'jug-a', j2Id: null, resultado: 'BYE' }],
    },
  ];

  const resultado = Core.recalcularPuntosTorneo(participantes, rondas);
  const porId = Object.fromEntries(resultado.map((p) => [p.jugadorId, p]));

  assert.equal(porId['jug-a'].puntos, 2 + 0 + 2);
  assert.equal(porId['jug-b'].puntos, 0 + 2);
  assert.equal(porId['jug-c'].puntos, 1 + 0);
  assert.equal(porId['jug-d'].puntos, 2 + 1);
  assert.equal(porId['jug-a'].victorias, 2);
  assert.equal(porId['jug-c'].derrotas, 2);
});

test('el recálculo es idempotente y corrige puntos previos', () => {
  const participantes = participantesBase().map((p) => ({ ...p, puntos: 99 }));
  const rondas = [
    { numero: 1, mesas: [{ mesa: 1, j1Id: 'jug-a', j2Id: 'jug-b', resultado: '2-1' }] },
  ];
  const unaVez = Core.recalcularPuntosTorneo(participantes, rondas);
  const dosVeces = Core.recalcularPuntosTorneo(unaVez, rondas);
  assert.deepEqual(
    unaVez.map((p) => [p.jugadorId, p.puntos]),
    dosVeces.map((p) => [p.jugadorId, p.puntos])
  );
  assert.equal(unaVez.find((p) => p.jugadorId === 'jug-b').puntos, 1);
});

test('rondas suizas según cantidad de jugadores', () => {
  assert.equal(Core.calcularMaxRondasSuizas(1), 0);
  assert.equal(Core.calcularMaxRondasSuizas(2), 1);
  assert.equal(Core.calcularMaxRondasSuizas(3), 2);
  assert.equal(Core.calcularMaxRondasSuizas(8), 3);
  assert.equal(Core.calcularMaxRondasSuizas(9), 4);
  assert.equal(Core.calcularMaxRondasSuizas(16), 4);
  assert.equal(Core.calcularMaxRondasSuizas(17), 5);
  assert.equal(Core.calcularMaxRondasSuizas(33), 6);
});

test('standings ordena por puntos y desempata por victorias y duelo directo', () => {
  const participantes = participantesBase();
  const rondas = [
    {
      numero: 1,
      mesas: [
        { mesa: 1, j1Id: 'jug-a', j2Id: 'jug-b', resultado: '2-0' },
        { mesa: 2, j1Id: 'jug-c', j2Id: 'jug-d', resultado: '2-0' },
      ],
    },
    {
      numero: 2,
      mesas: [
        { mesa: 1, j1Id: 'jug-a', j2Id: 'jug-c', resultado: '0-2' },
        { mesa: 2, j1Id: 'jug-b', j2Id: 'jug-d', resultado: '2-1' },
      ],
    },
  ];

  const standings = Core.calcularStandings(participantes, rondas);
  assert.deepEqual(
    standings.map((p) => p.jugadorId),
    ['jug-c', 'jug-a', 'jug-b', 'jug-d']
  );
  assert.deepEqual(
    standings.map((p) => p.posicionFinal),
    [1, 2, 3, 4]
  );
});

test('TOP 3 devuelve ids y detecta empate en el corte', () => {
  const standings = [
    { jugadorId: '1', nombre: 'A', puntos: 6, victorias: 3 },
    { jugadorId: '2', nombre: 'B', puntos: 5, victorias: 2 },
    { jugadorId: '3', nombre: 'C', puntos: 4, victorias: 2 },
    { jugadorId: '4', nombre: 'D', puntos: 4, victorias: 2 },
  ];
  const top = Core.calcularTop3(standings, 3);
  assert.deepEqual(top.top3, ['1', '2', '3']);
  assert.equal(top.empateEnCorte, true);
  assert.equal(top.empatados.length, 2);
});

test('regla TOP 3: solo restringe si la última participación fue TOP 3 y repite deck', () => {
  const torneos = [
    {
      id: 't1',
      fecha: '2026-01-10',
      cerradoEn: '2026-01-10T20:00:00Z',
      top3: ['jug-a'],
      participantes: [{ jugadorId: 'jug-a', nombre: 'Ana', deck: 'Sky Striker' }],
    },
    {
      id: 't2',
      fecha: '2026-02-10',
      cerradoEn: '2026-02-10T20:00:00Z',
      top3: ['jug-b'],
      participantes: [{ jugadorId: 'jug-a', nombre: 'Ana', deck: 'Branded' }],
    },
  ];

  const repite = Core.evaluarRestriccionDeck('jug-a', '  branded ', torneos);
  assert.equal(repite.requiere, false, 'la última participación no fue TOP 3');

  const soloPrimera = [torneos[0]];
  const restringido = Core.evaluarRestriccionDeck('jug-a', 'sky striker', soloPrimera);
  assert.equal(restringido.requiere, true);
  assert.equal(restringido.deckUsado, 'Sky Striker');

  const deckNuevo = Core.evaluarRestriccionDeck('jug-a', 'Mikanko', soloPrimera);
  assert.equal(deckNuevo.requiere, false);
});

test('normalización de deck ignora tildes, mayúsculas y signos', () => {
  assert.equal(Core.normalizarDeck('Azamina White Forest'), Core.normalizarDeck('azamina-white forest!'));
  assert.equal(Core.normalizarDeck('Mitsurugi'), Core.normalizarDeck('  MITSURUGI '));
});

test('IDs de jugador y torneo son estables y únicos', () => {
  assert.equal(Core.generarIdJugador('José Pérez', []), 'jug-jose-perez');
  assert.equal(
    Core.generarIdJugador('José Pérez', ['jug-jose-perez']),
    'jug-jose-perez-2'
  );

  const id = Core.generarIdTorneo('2026-12-20', 'Fecha Diciembre', []);
  assert.equal(id, '2026-12-20-fecha-diciembre');
  assert.equal(
    Core.generarIdTorneo('2026-12-20', 'Fecha Diciembre', [id]),
    '2026-12-20-fecha-diciembre-2'
  );
});

test('formato de fechas ISO en español', () => {
  assert.equal(Core.formatearFechaISO('2026-12-20'), 'Domingo 20 de diciembre de 2026');
  assert.equal(Core.formatearFechaISO('2026-01-05'), 'Lunes 5 de enero de 2026');
  assert.equal(Core.formatearFechaISO('texto libre'), 'texto libre');
});

test('emparejamiento suizo evita revanchas y asigna BYE', () => {
  const participantes = [
    { jugadorId: 'a', nombre: 'A', puntos: 3 },
    { jugadorId: 'b', nombre: 'B', puntos: 2 },
    { jugadorId: 'c', nombre: 'C', puntos: 1 },
  ];
  const rivales = new Map([
    ['a', new Set(['b'])],
    ['b', new Set(['a'])],
  ]);
  const armado = Core.armarEmparejamientosSuizos(participantes, rivales, new Set());
  assert.ok(armado);
  assert.equal(armado.parejas.length, 1);
  assert.ok(armado.jugadorBye);
  const enfrentados = armado.parejas.map((p) => [p.j1, p.j2].sort().join('|'));
  assert.ok(!enfrentados.includes('a|b'));
});

test('contar mesas pendientes ignora mesas con resultado', () => {
  const ronda = {
    mesas: [
      { mesa: 1, j1Id: 'a', j2Id: 'b', resultado: '2-0' },
      { mesa: 2, j1Id: 'c', j2Id: null, resultado: 'BYE' },
      { mesa: 3, j1Id: 'd', j2Id: 'e', resultado: null },
    ],
  };
  assert.equal(Core.contarMesasPendientes(ronda), 1);
  assert.equal(Core.contarMesasPendientes(null), 0);
});
