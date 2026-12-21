// Shared by the isolated test page and the mobile home page.
(() => {
  const siteRoot = new URL('.', document.currentScript.src).pathname;
  if (window.roofFilmSprites) return;
  const base = siteRoot + 'roof-film/sprites/';
  const sheets = [];
  let manifest;
  function image(file) {
    const img = new Image();
    img.src = base + file;
    return img.decode().then(() => img);
  }
  // На главной сцены 3–6 делят канал с MP4, только когда человек начал листать.
  const laterScenes = (() => {
    if (location.pathname !== siteRoot || !document.documentElement.hasAttribute('data-film-busy') || location.hash) {
      return Promise.resolve();
    }
    const events = new AbortController();
    const options = { signal: events.signal, capture: true, passive: true };
    return new Promise(resolve => {
      function resume() {
        events.abort();
        resolve();
      }
      for (const type of ['touchstart', 'pointerdown', 'keydown', 'wheel', 'scroll']) {
        addEventListener(type, resume, options);
      }
      addEventListener('karat-film', () => {
        if (window.__karatFilm?.full || window.__karatFilm?.failed) resume();
      }, options);
    });
  })();
  let finishFirstScene;
  const firstReady = new Promise(resolve => { finishFirstScene = resolve; });
  async function load() {
    // Start scene one without a second network round trip for its filename.
    const first = image('scene-1.avif').catch(() => null);
    manifest = await (await fetch(base + 'manifest.json')).json();
    async function loadSheet(scene, index) {
      sheets[index] = index === 0 ? await first : await image(scene.file).catch(() => null);
      if (index === 0) finishFirstScene();
      dispatchEvent(new Event('roof-film-sheet'));
    }
    for (const [index, scene] of manifest.scenes.entries()) {
      if (index === 2) await laterScenes;
      await loadSheet(scene, index);
    }
  }
  function draw(canvas, time) {
    if (!manifest || !canvas) return false;
    const {width, height, columns, fps, scenes} = manifest;
    const pos = Math.max(0, time * fps);
    const frame = Math.floor(pos);
    const i = scenes.findLastIndex(scene => scene.first <= frame);
    const ctx = canvas.getContext('2d');
    if (!sheets[i] || !ctx) return false;
    function tile(n, index) {
      const cell = Math.min(n - scenes[index].first, scenes[index].count - 1);
      ctx.drawImage(sheets[index], cell % columns * width, Math.floor(cell / columns) * height,
        width, height, 0, 0, canvas.width, canvas.height);
    }
    tile(frame, i);
    const next = scenes[i+1]?.first === frame+1 ? i+1 : i;
    if (pos > frame && sheets[next]) {
      ctx.globalAlpha = pos - frame;
      tile(frame+1, next);
      ctx.globalAlpha = 1;
    }
    return true;
  }
  const loaded = load();
  loaded.catch(finishFirstScene);
  window.roofFilmSprites = {draw, firstReady, loaded};
})();
