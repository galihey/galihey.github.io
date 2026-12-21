(function () {
  const siteRoot = new URL('.', document.currentScript.src).pathname;
  if (window.__karatFilm || location.pathname !== siteRoot || !window.matchMedia || !matchMedia('(max-width: 767px)').matches) return;
  var film = { progress: 0 };
  window.__karatFilm = film;
  // Пока ролик грузится, картинки скрытых слоёв колоды ждут (film-loader.css), чтобы не делить с ним канал.
  var root = document.documentElement;
  root.setAttribute('data-film-busy', '');
  var release = setTimeout(function () { root.removeAttribute('data-film-busy'); }, 20000);
  function emit() {
    if (film.full || film.failed) { clearTimeout(release); root.removeAttribute('data-film-busy'); }
    dispatchEvent(new Event('karat-film'));
  }
  function load(url, onProgress) {
    return fetch(url, { priority: 'high' }).then(function (response) {
      if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);
      var total = Number(response.headers.get('Content-Length')) || 0;
      var reader = response.body.getReader();
      var chunks = [];
      var received = 0;
      function pump() {
        return reader.read().then(function (part) {
          if (part.done) return URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
          chunks.push(part.value);
          received += part.value.length;
          if (total && onProgress) onProgress(received / total);
          return pump();
        });
      }
      return pump();
    });
  }
  const ready = window.roofFilmSprites?.firstReady ?? new Promise(resolve => {
    const script = document.createElement('script');
    script.src = siteRoot + 'film-sprites.js';
    script.onload = () => resolve(window.roofFilmSprites?.firstReady);
    script.onerror = resolve;
    document.head.append(script);
  });
  // Тот же ролик 720p в HEVC занимает меньше места. H.264 — запасной вариант.
  var hevc = document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.90"') === 'probably';
  ready.catch(() => {}).then(() => load(hevc ? siteRoot + 'roof-film/mobile-scrub-hevc.mp4' : siteRoot + 'roof-film/mobile-scrub.mp4', share => {
    film.progress = share;
    emit();
  })).then(url => {
    film.full = url;
    film.progress = 1;
    emit();
  }).catch(() => { film.failed = true; emit(); });
})();
