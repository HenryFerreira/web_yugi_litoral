# Liga Yu-Gi-Oh! Paysandú — Comunidad RescueRiboh

Sitio público y panel de administración de la liga. Es 100 % estático: HTML, CSS y JavaScript
vanilla, sin backend. Los datos viven en archivos JSON dentro del repositorio, GitHub se usa como
almacenamiento y GitHub Pages como hosting.

## Estructura

```
index.html               Web pública (eventos, ranking, resumen de historial)
historial.html           Historial completo de torneos
gestion-rescueriboh.html Panel de administración (requiere token de GitHub)
css/styles.css           Estilos del sitio público
css/admin.css            Estilos del panel
js/config.js             Configuración de comunidad, liga y enlaces
js/core.js               Lógica de dominio compartida (navegador y Node)
js/app.js                Lógica del sitio público
js/historial.js          Lógica del historial público
js/admin.js              Lógica del panel
data/ranking.json        Ranking general de la temporada
data/jugadores.json      Registro de jugadores y deck actual
data/eventos.json        Próximas fechas y reuniones
data/torneo.json         Torneo activo (autosave)
data/torneos/index.json  Índice del historial
data/torneos/<id>.json   Historial inmutable de cada torneo cerrado
scripts/migrate-v2.mjs   Migración de datos v1 → v2 (idempotente)
scripts/validate-data.mjs Validación de datos para CI
tests/core.test.mjs      Tests de la lógica de dominio
```

## Uso local

Abrir los HTML con `file://` impide leer los JSON por CORS. Usá un servidor local:

```bash
python -m http.server 8080
# o
npx serve .
```

Luego abrí `http://localhost:8080`.

## Panel de administración

Entrá a `gestion-rescueriboh.html` y completá:

- **Repositorio**: `usuario/repositorio` (por ejemplo `HenryFerreira/web_yugi_litoral`).
- **Rama**: `main` en producción o `develop` para probar cambios.
- **Token**: un *fine-grained personal access token* de GitHub con permiso
  **Contents: Read and write** únicamente sobre ese repositorio.

El token **no se guarda en disco**: se conserva en `sessionStorage` mientras la pestaña esté
abierta. La opción «Recordar» solo guarda el repositorio y la rama en `localStorage`.

### Pestañas

1. **Ranking y Jugadores**: carga manual de resultados, ajuste de puntos, edición de nombres y
   decks, alta de jugadores. Guarda `data/ranking.json` + `data/jugadores.json`.
2. **Próximos Eventos**: alta, edición, orden y borrado de fechas. Fechas en formato ISO.
3. **Torneo / Suizas**: check-in con deck por jugador, generación de rondas suizas sin revanchas,
   carga de resultados y cierre transaccional.
4. **Jugadores y Decks**: registro permanente, deck actual, última participación, restricción
   TOP 3 e historial de decks por jugador.
5. **Historial**: consulta y descarga de cada torneo cerrado.

### Torneo activo

- El torneo se guarda automáticamente en `data/torneo.json` y en una copia local de emergencia.
- Si se cierra el navegador de golpe, al reconectar el panel ofrece recuperar la copia local.
- Los puntos se recalculan siempre desde todas las rondas, por lo que corregir un resultado no
  deja descuadres.

### Cierre de torneo (atómico)

Al cerrar el torneo se escribe **un único commit** con:

- `data/ranking.json` con los puntos transferidos,
- `data/jugadores.json` con los decks actualizados,
- `data/torneos/<id>.json` con el historial completo,
- `data/torneos/index.json` con el resumen,
- `data/torneo.json` vacío.

Se usa la Git Data API (blobs → tree → commit → ref). Si un paso falla, la rama no cambia y los
puntos no se transfieren. Un torneo ya presente en el índice no se puede cerrar dos veces.

## Reglas implementadas

- **Puntos**: 2-0 (+2/0), 2-1 (+2/+1), doble derrota/empate (0/0), 1-2 (+1/+2), 0-2 (0/+2), BYE +2.
- **Rondas suizas**: 2 jugadores → 1; 3 → 2; 4-8 → 3; 9-16 → 4; 17-32 → 5; 33-64 → 6; más → `ceil(log2(n))`.
- **Emparejamiento**: por puntos, sin repetir rivales; BYE para quien no haya descansado aún.
- **Desempate**: puntos → victorias → enfrentamiento directo → derrotas → nombre. Si hay empate en
  el corte del TOP, el panel avisa y pide confirmación.
- **TOP 3 no repite deck**: se mira la **última participación** del jugador en el historial. Si
  quedó en el TOP 3, su deck en la próxima fecha debe ser distinto (comparación normalizada, sin
  tildes ni mayúsculas). El panel avisa en el check-in y permite registrar una excepción con motivo,
  que queda guardada en el torneo.

## Datos

### `data/jugadores.json`

```json
{
  "version": 2,
  "jugadores": [
    {
      "id": "jug-frank",
      "nombre": "Frank",
      "deckActual": "Sky Striker",
      "activo": true,
      "creadoEn": "2026-12-09"
    }
  ]
}
```

El `id` es estable y no cambia aunque se edite el nombre. Los jugadores con historial no se borran:
se marcan `activo: false`.

### `data/torneo.json`

Torneo activo. Incluye `participantes` con `jugadorId`, `nombre`, `deck`, `puntos`, `victorias` y
`derrotas`, más `rondas[].mesas[]` con `j1Id`, `j2Id` y `resultado`.

### `data/torneos/<id>.json`

Registro inmutable de un torneo cerrado: metadatos, participantes con posición final, todas las
rondas, `top3`, `resolucionTop3`, `excepcionesDeck` y `puntosTransferidos: true`.

### `data/torneos/index.json`

Resumen liviano para la web pública y para calcular la regla TOP 3 sin descargar todos los torneos.

## Migración

`scripts/migrate-v2.mjs` convierte los datos v1 al esquema v2: agrega IDs estables, crea
`data/jugadores.json`, normaliza fechas de eventos a ISO y prepara el índice de historial. Es
idempotente y se puede volver a ejecutar sin duplicar datos.

```bash
npm run migrate
```

## Tests y validación

```bash
npm test        # tests de js/core.js con node:test
npm run validate # valida esquema y consistencia de los JSON
npm run check   # ambos
```

El workflow `.github/workflows/ci.yml` ejecuta tests y validación en cada push a `main`/`develop`
y en cada pull request.

## Publicación

GitHub Pages sirve la rama `main`. Para cambios grandes:

```bash
git checkout develop
# trabajar y probar
git add .
git commit -m "feat: ..."
git push origin develop
# probar el panel apuntando a la rama develop
# luego merge a main para publicar
```
