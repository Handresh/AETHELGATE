(() => {
  'use strict';
  if (location.hostname === 'appassets.androidplatform.net' ||
      document.documentElement.classList.contains('landscape-host')) return;
  const install = document.getElementById('pwa-install');
  const update = document.getElementById('pwa-update');
  const status = document.getElementById('pwa-status');
  let prompt = null, registration = null, applyingUpdate = false, installedUpdate = null, checking = false, lastCheck = 0;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  let startupSafe = true;
  const markInteraction = event => {
    if (!event.target.closest?.('.pwa-actions')) startupSafe = false;
  };
  document.addEventListener('pointerdown', markInteraction, { capture: true });
  document.addEventListener('keydown', markInteraction, { capture: true });
  function applyAvailableUpdate() {
    const worker = registration?.waiting || installedUpdate;
    if (!worker || worker.state !== 'installed' || applyingUpdate) return;
    applyingUpdate = true; update.disabled = true;
    status.textContent = 'Aplicando actualización…';
    worker.postMessage({ type: 'APPLY_UPDATE' });
  }
  let installWindow = window;
  try {
    if (window.parent.document.documentElement.classList.contains('landscape-host')) installWindow = window.parent;
  } catch {}
  installWindow.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); prompt = event; install.hidden = standalone();
  });
  installWindow.addEventListener('appinstalled', () => { prompt = null; install.hidden = true; });
  install.addEventListener('click', async () => {
    if (!prompt) return;
    const pending = prompt; prompt = null; install.hidden = true;
    await pending.prompt(); await pending.userChoice;
  });
  update.addEventListener('click', applyAvailableUpdate);
  if (!('serviceWorker' in navigator) || !window.isSecureContext || location.protocol === 'file:') {
    status.textContent = 'Para instalar: abre Iniciar AETHELGATE.cmd.';
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applyingUpdate) installWindow.location.reload();
  });
  const showUpdate = () => {
    if (!navigator.serviceWorker.controller || !(registration?.waiting || installedUpdate)) return false;
    update.hidden = false; status.textContent = 'Nueva versión lista. Aplicarla reiniciará la partida actual.';
    if (startupSafe && !document.body.classList.contains('in-match') && !document.body.classList.contains('in-deck-manager')) applyAvailableUpdate();
    return true;
  };
  const observed = new WeakSet();
  function watchWorker(worker) {
    if (!worker || observed.has(worker)) return;
    observed.add(worker);
    const changed = () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        // En statechange, registration.waiting puede no estar asignado todavía.
        installedUpdate = worker; showUpdate();
      } else if (worker.state === 'redundant') {
        if (installedUpdate === worker) installedUpdate = null;
        status.textContent = 'No se pudo descargar la actualización. Abre el juego desde el acceso directo para volver a intentarlo.';
      } else if (worker.state === 'installing') {
        status.textContent = 'Descargando juego y cartas para usar sin conexión…';
      }
    };
    worker.addEventListener('statechange', changed); changed();
  }
  async function checkForUpdate() {
    if (checking || applyingUpdate || !registration) return;
    checking = true; lastCheck = Date.now();
    status.textContent = 'Buscando actualización…';
    try {
      await registration.update();
      watchWorker(registration.installing);
      if (!showUpdate() && !registration.installing) status.textContent = 'El juego está actualizado · disponible sin conexión';
    } catch {
      if (!showUpdate()) status.textContent = 'Modo sin conexión: abre Iniciar AETHELGATE.cmd para recibir las últimas actualizaciones.';
    } finally {
      checking = false; }
  }
  const checkAfterReturn = () => {
    if (Date.now() - lastCheck > 15000) checkForUpdate();
  };
  installWindow.addEventListener('focus', checkAfterReturn);
  installWindow.addEventListener('pageshow', checkAfterReturn);
  installWindow.document.addEventListener('visibilitychange', () => {
    if (!installWindow.document.hidden) checkAfterReturn();
  });
  window.addEventListener('load', async () => {
    try {
      status.textContent = 'Preparando juego sin conexión…';
      registration = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      showUpdate();
      registration.addEventListener('updatefound', () => {
        watchWorker(registration.installing);
      });
      watchWorker(registration.installing);
      await navigator.serviceWorker.ready;
      if (!showUpdate()) status.textContent = standalone() ? 'Aplicación instalada · disponible sin conexión' : 'Juego listo para usar sin conexión';
      await checkForUpdate();
    } catch (error) {
      status.textContent = 'No se pudo preparar el modo sin conexión. Recarga con el servidor abierto.';
      console.error('PWA AETHELGATE:', error);
    }
  });
})();
