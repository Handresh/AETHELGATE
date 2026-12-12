# Reglas del proyecto AETHELGATE

## Arquitectura y código

- Mantén el enfoque *zero-dependency* en JS/CSS vanilla sin *bundler*.
- Organiza la lógica en módulos UMD ligeros bajo `src/` (`globalThis.Aethelgate` en navegador + `module.exports` en Node.js), manteniendo compatibilidad con la PWA (`http://localhost:8000`), el WebView de Android (`appassets.androidplatform.net`), la apertura directa de `index.html` (`file://`) y `require()` nativo en Node.js.
- Reutiliza la lógica existente (`src/data/catalog.js`, `src/engine/`, `src/factions/`, `src/ai/`) antes de duplicar reglas o efectos entre facciones.

## Diseño y reglas del juego

- Toma [reglamento-consolidado.md](reglamento-consolidado.md) y [reglas-confirmadas.md](reglas-confirmadas.md) como fuente de verdad para mecánicas, duraciones, cadenas LIFO y restricciones de mazo.
- Si durante una tarea surge una decisión de diseño, reglas o balance que no esté cerrada en el reglamento, consulta al usuario con la evidencia encontrada antes de improvisar mecánicas.

## Recursos e imágenes

- Las cartas, ilustraciones y reverso utilizan formato `.webp` en `assets/` (generados con `tools/optimize-assets.cjs` sin dependencias externas).
- Conserva intactos los iconos PNG, `.ico` y `.svg` de `assets/icons/` para el manifiesto PWA y la compilación de Android.

## Verificación y pruebas

- Ejecuta los scripts `verify-*.cjs` pertinentes de forma **secuencial** (no concurrente) para evitar colisiones en los puertos locales de prueba (`18765` / `18766`).
- Mantén el código de producción intacto durante las pruebas y distingue claramente al informar entre pruebas unitarias en Node.js, navegador headless (Edge) y dispositivo físico.
- Repite las comprobaciones pertinentes tras el último cambio antes de dar una tarea por terminada.

## Empaquetado PWA, Android y entregas

- Cuando cambien archivos servidos por la aplicación web (`index.html`, estilos, scripts raíz, `src/`, `assets/`), actualiza `WORKER_RELEASE` en `sw.js` si corresponde y regenera `precache-manifest.js` ejecutando `node prepare-pwa.cjs`.
- Para generar o actualizar el APK local de Android, ejecuta `powershell -ExecutionPolicy Bypass -File android/build.ps1` y verifica la firma y el contenido actualizado del paquete.
- Al completar y verificar cambios solicitados, publícalos en el repositorio oficial `Handresh/AETHELGATE`. El usuario dio autorización permanente para realizar los commits y el push necesarios. Actualiza GitHub Pages cuando cambien los recursos de la edición web y verifica el resultado público. Respeta cualquier indicación posterior de mantener un cambio local.
- Empaqueta y verifica el APK local por separado. La publicación del código y de GitHub Pages no incluye subir el APK.

## Trabajo con subagentes

- Delega un bloque acotado en subagentes solo cuando sea independiente y su beneficio justifique la coordinación; resuelve directamente cambios pequeños o acoplados.
- Asigna un único escritor por archivo y evita que agentes o procesos concurrentes compitan por puertos o archivos de salida.
- El agente principal decide el alcance, la arquitectura, las comprobaciones finales y el cierre; los subagentes no lanzan commits, push ni despliegues por iniciativa propia.
