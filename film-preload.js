(function () {
  if (window.__karatFilm || location.pathname !== '/' || !window.matchMedia || !matchMedia('(max-width: 767px)').matches) return;
  var film = { progress: 0 };
  window.__karatFilm = film;
  function emit() { dispatchEvent(new Event('karat-film')); }
  function load(url, onProgress) {
    return fetch(url, { priority: 'low' }).then(function (response) {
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
    script.src = '/film-sprites.js';
    script.onload = () => resolve(window.roofFilmSprites?.firstReady);
    script.onerror = resolve;
    document.head.append(script);
  });
  ready.catch(() => {}).then(() => load('/roof-film/mobile-scrub.mp4', share => {
    film.progress = share;
    emit();
  })).then(url => {
    film.full = url;
    film.progress = 1;
    emit();
  }).catch(() => { film.failed = true; emit(); });
})();
