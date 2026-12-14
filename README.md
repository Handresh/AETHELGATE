# AETHELGATE

[Jugar AETHELGATE en el navegador](https://handresh.github.io/AETHELGATE/)

La edición web abre directamente el modo invitado contra la IA y guarda el duelo en el navegador. Las cuentas, la tienda y las salas PvP requieren el servidor Node.js incluido en este repositorio.

**AETHELGATE** es un juego de cartas táctico de duelos 1 contra 1. Puedes jugar contra la IA, instalarlo como aplicación web progresiva (PWA) o compilar la aplicación para Android.

## Facciones incluidas

* **Humanos** *(jugable)*: 5 Resonantes (Astra, Darek, Kaeila, Kaira y Nyra), 8 Artefactos, 11 Protocolos y el Estandarte **Doctrina de Asalto**. Estilo *midrange* centrado en Artefactos vinculados y sinergias tácticas.
* **Ethari** *(jugable)*: 6 Resonantes (Thaelkora, Aethyr, Aethlysiel, Ilyrion, Saevelyn y Vaelthara), 10 Artefactos, 16 Protocolos y el **Estandarte de Desfase Temporal**. Estilo de control basado en **Desfase**, **Legado** y **Convergencia**.
  * Reglas de prueba vigentes: **Desfase** dura hasta el final del turno siguiente al de su aplicación (`N + 1`) e impone un peaje adicional de 1 Ether en la primera acción relevante de cada turno (reaplicarlo renueva duración y peaje pendiente). Controlar Ether cuenta reserva y agotado; Legado cuenta Resonantes Ethari convertidos en Ether.
* **Drkónics** *(jugable en pruebas locales contra la IA)*: facción centrada en Furia, Quemadura y Escarcha. El prototipo local no requiere Estandarte.

## Mecánicas implementadas

* Escuadra inicial de 3 Resonantes elegidos de 5 + selección de Estandarte, piedra/papel/tijeras para decidir turno inicial, mano inicial de 5 cartas y *mulligan* sin reducción de mano.
* Sistema de Ether (reserva disponible y Ether agotado), colocación de 1 recurso por turno y conversión inmediata de Resonantes derrotados en Ether disponible.
* Fases de Inicio, Preparación, Batalla, Recuperación (solo tras Batalla; en el primer turno de la partida se pasa de Preparación a Final) y Final (límite de mano de 7 cartas, Quemaduras y disipación de Escarcha).
* Canales de Protocolo, equipamiento y reemplazo de Artefactos, Descarte, Remoción y motor genérico de **cadena LIFO** (`src/engine/chain.js`) con ventanas de respuesta, cancelaciones sin reembolso de costes y efecto de **Silenciado**.
* Combate con declaración de atacante, disparadores previos a elegir defensor, máximo 2 selecciones voluntarias por defensor, **Provocación**, cálculo de daño simétrico, prevención y contraataque.
* **Guardado automático de partida en curso:** el progreso seguro de la partida se guarda automáticamente en `localStorage` (`aethelgate-match-v1`), mostrando los controles **Reanudar partida** y **Descartar** en la pantalla inicial tras recargar o reabrir la app.
* Gestor de **Tu deck** y **Colección** con validación completa (50 cartas en Memoria de Datos, 5 Resonantes distintos, hasta 3 copias o 1 para Únicas, hasta 3 Estandartes por deck).
* Tablero adaptable sin desplazamiento vertical durante el duelo, animaciones de movimiento/combate y música y efectos procedurales mediante Web Audio API.

## Límites actuales del prototipo

* IA heurística con tres niveles de dificultad (`Fácil`, `Normal`, `Difícil`), orientada a probar mecánicas y no como rival competitivo cerrado.
* El mazo Drkónico está habilitado solo para juego local. No tiene Estandartes y no está disponible en salas PvP.

El reglamento y las aclaraciones de diseño se mantienen junto a los catálogos en [reglamento-consolidado.md](reglamento-consolidado.md) y [reglas-confirmadas.md](reglas-confirmadas.md).

## Abrir y jugar en local

* Abre `index.html` directamente en un navegador moderno, o ejecuta **Iniciar AETHELGATE.cmd** (usa Node.js local y abre `http://localhost:8000` mediante `server.cjs`).
* También puedes ejecutar `Abrir AETHELGATE.vbs` para iniciar el servidor local sin ventana de consola y abrir el juego en modo aplicación.

## Instalar y actualizar como PWA

1. Ejecuta **Iniciar AETHELGATE.cmd** y abre `http://localhost:8000` en Microsoft Edge o Google Chrome.
2. Espera al mensaje **Juego listo para usar sin conexión** (precarga código, tablero, iconos y cartas en WebP).
3. Pulsa **Instalar juego** o usa la opción de instalación del navegador. Tras la primera carga completa, la PWA funciona sin servidor ni conexión.
4. Tras modificar archivos, `server.cjs` (o `node prepare-pwa.cjs`) regenera automáticamente `precache-manifest.js`. Cuando haya cambios disponibles, la pantalla inicial ofrecerá **Aplicar actualización** sin interrumpir partidas activas.

## Instalar en Android

1. Genera el APK en Windows con JDK, Android SDK Platform 36 y Build Tools 36.0.0:
   ```powershell
   powershell -ExecutionPolicy Bypass -File android/build.ps1
   ```
   El script empaqueta automáticamente `index.html`, estilos, scripts de raíz, todos los módulos en `src/` y la carpeta `assets/`.
2. Copia `android/AETHELGATE.apk` al dispositivo e instálalo desde **Archivos** (requiere Android 10 o posterior).

## Arquitectura y herramientas

```text
src/
├── data/catalog.js          # Catálogos de Resonantes, Artefactos, Protocolos, Estandartes, Mazos e imágenes
├── engine/
│   ├── deck-rules.js        # Validación de mazos, límites de copias y equipamiento
│   ├── chain.js             # Motor de pila/cadena LIFO, prioridad, cancelación y Silenciado
│   ├── combat.js            # Declaración de ataque, objetivos, prevención, contadores y daño
│   └── persistence.js       # Serialización y reanudación de partida en localStorage
├── factions/ethari.js       # Reglas y habilidades de la facción Ethari
└── ai/ai.js                 # Evaluación de combate, defensa y turno de la IA
```

* `tools/optimize-assets.cjs`: script reproducible sin dependencias externas que convierte las cartas, ilustraciones y reverso a `.webp` usando Edge headless y `<canvas>`.
* Suite de verificación (`node <script>`):
  * `verify-chain.cjs`: resolución LIFO, retención de canales, costes no reembolsables, derrota y Silenciado.
  * `verify-combat-effects.cjs`: secuencia de triggers de ataque y redirección.
  * `verify-persistence.cjs`: serialización, restauración, `idSequence`, guardas de estado y snapshots corruptos.
  * `verify-thaelkora.cjs`: habilidades Ethari en combate y peaje de Desfase.
  * `verify-pwa.cjs`, `verify-update.cjs`, `verify-card-gallery.cjs`, `verify-collection.cjs`, `verify-deck-manager.cjs`, `verify-sidebar-collection.cjs` y `verify-play-sequence.cjs`: pruebas integradas en Edge headless.
