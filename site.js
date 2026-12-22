(() => {
  const root = document.documentElement;
  const header = document.querySelector('.site-header');
  const menuToggle = header.querySelector('.menu-toggle');
  const hero = document.querySelector('.hero');
  const stage = hero.querySelector('.hero-pin');
  const controls = hero.querySelector('.hero-content');
  const orbit = hero.querySelector('.orbit');
  const services = document.getElementById('services');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // Read the preference on change, so animation frames cannot consume a pending update.
  let reduceMotion = reducedMotion.matches;
  reducedMotion.addEventListener('change', event => { reduceMotion = event.matches; });
  const canHover = matchMedia('(hover: hover)');

  const clamp = x => Math.max(0, Math.min(1, x));
  function ramp(from, to, value) {
    const t = clamp((value - from) / (to - from));
    return t * t * (3 - 2 * t);
  }

  // Keep the SVG's original width and kerning as each letter rides the scroll wave.
  const surname = document.querySelector('#hero-title text');
  const letters = Array.from(surname.textContent, char => {
    const span = document.createElementNS(surname.namespaceURI, 'tspan');
    span.textContent = char;
    return span;
  });
  surname.replaceChildren(...letters);
  // Safari can apply textLength differently to individually animated tspans.
  // Fit the word to the browser’s actual glyph run, leaving side bearings.
  surname.removeAttribute('textLength');
  function fitSurname() {
    const { x, width } = surname.getBBox();
    if (!width) return;
    const box = [x - 12, 0, width + 24, 150].join(' ');
    for (const layer of document.querySelectorAll('#hero-title svg')) layer.setAttribute('viewBox', box);
  }
  fitSurname();
  document.fonts.ready.then(fitSurname);
  let lastWave = 0;
  function drawSurname(progress) {
    const wave = Math.min(progress / .21, 1);
    if (wave === lastWave) return;
    lastWave = wave;
    stage.style.setProperty('--wave-offset', Math.sin(wave * Math.PI) * 2.8 + 'vw');
    let previous = 0;
    letters.forEach((letter, i) => {
      const local = ramp(.32 * i / (letters.length - 1), .68 + .32 * i / (letters.length - 1), wave);
      const y = 44 * Math.sin(Math.PI * local) - 74 * local * local;
      letter.setAttribute('dy', (y - previous).toFixed(2));
      letter.style.opacity = 1 - ramp(.32, 1, local);
      previous = y;
    });
  }

  let progress = 0;
  let targetProgress = 0;
  let scrollFrame = 0;
  let scrollTime = 0;
  function updateHeader() {
    const rect = orbit.getBoundingClientRect();
    ringVisible = rect.bottom > header.offsetHeight + rect.height * .12 && rect.top < innerHeight;
    const solid = services.getBoundingClientRect().top <= header.offsetHeight + 2;
    // У конца закреплённой сцены оставляем пол-экрана для готового кольца.
    const distance = hero.offsetHeight - stage.offsetHeight * 1.5;
    targetProgress = reduceMotion ? 0 : clamp(-hero.getBoundingClientRect().top / distance);
    header.classList.toggle('is-scrolled', scrollY > 48);
    header.classList.toggle('is-solid', solid);
    if (!scrollFrame) scrollFrame = requestAnimationFrame(drawScene);
  }

  function drawScene(now) {
    const dt = Math.min(64, now - scrollTime);
    scrollTime = now;
    progress += (targetProgress - progress) * (1 - Math.exp(-dt / 145));
    if (reduceMotion || Math.abs(targetProgress - progress) < .0005) progress = targetProgress;
    scrollFrame = progress === targetProgress ? 0 : requestAnimationFrame(drawScene);
    const rendered = hero.classList.contains('has-webgl');
    const darkness = rendered ? ramp(.06, .4, progress) * (1 - ramp(.73, 1, progress)) : 0;
    const gallery = rendered ? ramp(.76, 1, progress) : ramp(.36, .72, progress);
    const hud = rendered ? ramp(.01, .15, progress) : gallery;
    indexButton.classList.toggle('is-visible', reduceMotion || gallery > .9);
    header.classList.toggle('is-void', darkness > .51);
    stage.style.setProperty('--void', darkness);
    stage.style.setProperty('--hud', 1 - hud);
    drawSurname(rendered ? progress : .21 * gallery);
    stage.style.setProperty('--photo', rendered ? 1 - ramp(.06, .52, progress) : 1 - gallery);
    stage.style.setProperty('--gallery', gallery);
    stage.style.setProperty('--orbit-scale', .76 + .24 * gallery);
    if (controls.inert !== (hud >= .99)) {
      controls.inert = hud >= .99;
      cycleCases();
    }
    orbit.inert = !reduceMotion && gallery < .6;
    window.hero3D?.setScroll(progress, darkness);
    scheduleOrbit();
  }

  function showMenu(open) {
    menuToggle.setAttribute('aria-expanded', String(open));
    header.classList.toggle('menu-open', open);
  }
  menuToggle.addEventListener('click', () => {
    const open = !header.classList.contains('menu-open');
    showMenu(open);
    if (open) header.querySelector('nav a').focus({ preventScroll: true });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && header.classList.contains('menu-open')) {
      showMenu(false);
      menuToggle.focus();
    }
  });
  document.addEventListener('focusin', event => {
    if (!header.contains(event.target)) showMenu(false);
  });

  // Открываем раздел до перехода по ссылке, в том числе по прежнему #approach.
  function openPanel(hash) {
    if (hash === '#side-b' || hash === '#side-a') {
      chooseSide(hash === '#side-b' ? 1 : 0);
      hash = '#side-a';
    }
    const target = document.getElementById(hash.slice(1));
    const panel = target?.closest('.panel');
    if (panel?.id === 'projects') {
      const preview = target.querySelector('.case-media:not([hidden]) video');
      if (preview) showPoster(preview);
    }
    if (panel) panel.open = true;
    if (target?.matches('.more-projects details')) target.open = true;
    return target;
  }
  document.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const link = event.target.closest('a[href^="#"]');
    if (link || !header.contains(event.target)) showMenu(false);
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (link.hash === '#side-b') {
      event.preventDefault();
      navigateTo(link.hash);
    } else openPanel(link.hash);
  });
  function navigateTo(hash) {
    const target = openPanel(hash);
    if (!target) return;
    if (location.hash !== hash) history.pushState(null, '', hash);
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView();
  }
  function followHash() {
    const target = openPanel(location.hash);
    if (target) target.scrollIntoView({ behavior: 'instant' });
  }
  window.addEventListener('hashchange', () => openPanel(location.hash));
  window.addEventListener('popstate', () => openPanel(location.hash));

  for (const summary of document.querySelectorAll('.panel > summary')) {
    summary.addEventListener('click', () => {
      const panel = summary.parentElement;
      if (!panel.open) {
        requestAnimationFrame(() => panel.scrollIntoView());
      } else if (panel.contains(document.getElementById(location.hash === '#side-b' ? 'side-a' : location.hash.slice(1)))) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    });
  }

  const theme = document.getElementById('toggle-theme');
  const phone = matchMedia('(max-width: 44rem), (max-height: 580px) and (pointer: coarse)');
  function placeMenu() {
    showMenu(false);
    if (phone.matches) {
      header.querySelector('#toggle-language').before(menuToggle);
    } else {
      header.querySelector('.nav-cta').after(menuToggle);
      fitSurname();
    }
  }
  placeMenu();
  phone.addEventListener('change', placeMenu);
  theme.addEventListener('click', () => {
    const enabled = theme.getAttribute('aria-pressed') !== 'true';
    theme.setAttribute('aria-pressed', String(enabled));
    root.classList.toggle('is-dark', enabled);
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
    window.hero3D?.setDarkMode(enabled);
  });

  // Воспроизводим только видимые ролики. При reduced motion остаются постеры.
  const previews = document.querySelectorAll('.case-media video');
  const visible = new Set();
  function syncPlayback() {
    for (const video of previews) {
      const animate = visible.has(video) && !document.hidden && !reduceMotion;
      if (video.error) {
        if (video.closest('#trading, #resume')) continue; // Остаётся статичный постер.
        // Некоторые серверы превью отдают только изображения.
        const fallback = video.nextElementSibling || new Image();
        const src = animate ? video.poster.replace('.webp', '-motion.webp') : video.poster;
        if (fallback.src !== src) fallback.src = src;
        if (!fallback.isConnected) {
          fallback.alt = '';
          video.after(fallback);
          video.hidden = true;
        }
      } else if (animate) {
        video.play().catch(() => {}); // При запрете автозапуска остаётся постер.
      } else {
        video.pause();
      }
    }
  }

  function showPoster(video) {
    if (!video.dataset.poster || video.poster) return;
    video.poster = video.dataset.poster;
    video.hidden = false;
  }

  if ('IntersectionObserver' in window) {
    // Подготовить обложку до прокрутки к карточке. Видео запускает только наблюдатель видимости.
    const posters = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        showPoster(entry.target.querySelector('video'));
        posters.unobserve(entry.target);
      }
    }, { rootMargin: '1200px 0px' });
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const video = entry.target.querySelector('video');
        if (entry.isIntersecting) {
          showPoster(video);
          visible.add(video);
        } else {
          visible.delete(video);
        }
      }
      syncPlayback();
    });
    previews.forEach(video => {
      video.addEventListener('error', syncPlayback);
      posters.observe(video.parentElement);
      observer.observe(video.parentElement);
    });
    reducedMotion.addEventListener('change', syncPlayback);
    document.addEventListener('visibilitychange', syncPlayback);
  } else {
    previews.forEach(showPoster);
  }

  const sideSwitch = document.querySelector('.side-switch');
  const sides = document.querySelectorAll('.side-preview .case-media');
  const buttons = sideSwitch.querySelectorAll('button');
  function chooseSide(index) {
    document.querySelector('#side-a .case-title a').href = sides[index].href;
    sides.forEach((side, i) => {
      side.hidden = i !== index;
      buttons[i].setAttribute('aria-pressed', String(i === index));
    });
  }
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => {
      chooseSide(index);
      if (location.hash === '#side-a' || location.hash === '#side-b') {
        history.replaceState(null, '', index ? '#side-b' : '#side-a');
      }
    });
  });
  sideSwitch.hidden = false;

  const showcase = document.querySelector('.hero-widget');
  const cases = [
    ['karat', 'Construction company website', 'Сайт строительной компании', 'karat-plus-loop', 'karat'],
    ['assistant', 'AI assistant', 'ИИ-помощник', 'rag-smooth', 'assistant'],
    ['side-a', 'Landing pages', 'Лендинги', 'side-a-smooth', 'side-b-smooth'],
    ['chatbot', 'Telegram Bot', null, 'orbit-0'],
    ['videobot', 'Video bot', 'Видеобот', 'orbit-1'],
    ['trading', 'TradingView', null, 'orbit-2'],
    ['vpn', 'VPN', null, 'orbit-3'],
    ['resume', 'Interactive web résumé', 'Интерактивное веб-резюме', 'resume'],
  ].map(([id, en, ru, first, second = first]) => ({
    id, en, ru: ru || en, covers: [first, second],
  }));
  function project(index, row = 0) {
    const item = cases[index];
    const variant = item.id === 'side-a' ? ['A', 'B'][row] : '';
    return {
      hash: variant === 'B' ? '#side-b' : '#' + item.id,
      name: item[root.lang] + (variant ? ' · ' + variant : ''),
      src: './assets/' + item.covers[row] + '.webp',
    };
  }
  let active = 0;
  let timer = 0;
  let showcaseVisible = false;

  const artwork = showcase.querySelector('.case-art');
  function drawCase() {
    if (artwork.dataset.case === String(active)) return;
    artwork.dataset.case = active;
    // Repeated cross sections form a different drawing for each case.
    const svg = document.createElementNS(surname.namespaceURI, 'svg');
    svg.setAttribute('viewBox', '-136 -68 272 136');
    const outline = [
      'M-44 42V-10L0-44 44-10V42Z',
      'M-46-46H46Q75-46 75-17V6Q75 35 46 35H-9L-43 55V35H-46Q-75 35-75 6V-17Q-75-46-46-46Z',
      'M-48-32H48V32H-48Z',
      'M0-51Q0 0 51 0Q0 0 0 51Q0 0-51 0Q0 0 0-51Z',
      'M-34-46L47 0-34 46Z',
      'M-53 34L-19-3 2 12 49-36',
      'M0-48L42-32Q42 22 0 48Q-42 22-42-32Z',
      'M-32-45H12L32-25V45H-32ZM12-45V-25H32',
    ][active];
    const dialog = cases[active].id === 'assistant';
    const twist = [0, 0, 2, 3.6, 1, 0, 0, .8][active];
    const rise = [1, 0, 0, 0, 0, 1.65, 0, .6][active];
    for (let i = -12; i <= 12; i++) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', outline);
      path.setAttribute('transform', dialog
        ? `translate(${i * 1.6} ${-i * .8}) scale(${.82 + i * .015})`
        : `translate(${i * 4} ${-i * rise}) rotate(${i * twist})`);
      svg.append(path);
    }
    if (dialog) {
      for (const x of [-30, -10, 10]) {
        const dot = document.createElementNS(svg.namespaceURI, 'circle');
        dot.setAttribute('cx', x);
        dot.setAttribute('cy', 0);
        dot.setAttribute('r', 5);
        svg.append(dot);
      }
    }
    artwork.replaceChildren(svg);
  }

  function displayCase() {
    const { id } = cases[active];
    showcase.href = '#' + id;
    drawCase();
    document.getElementById('showcase-title').textContent = cases[active][root.lang];
  }
  function cycleCases() {
    clearInterval(timer);
    if (showcase.matches(':focus') || (canHover.matches && showcase.matches(':hover')) ||
        controls.inert || !showcaseVisible || reduceMotion || document.hidden) return;
    timer = setInterval(() => {
      active = (active + 1) % cases.length;
      displayCase();
    }, 4200);
  }
  displayCase();
  for (const event of ['focus', 'blur', 'pointerenter', 'pointerleave']) {
    showcase.addEventListener(event, cycleCases);
  }
  new IntersectionObserver(([entry]) => {
    showcaseVisible = entry.isIntersecting;
    cycleCases();
  }).observe(showcase);
  document.addEventListener('visibilitychange', cycleCases);
  reducedMotion.addEventListener('change', () => {
    updateHeader();
    cycleCases();
  });

  const track = orbit.querySelector('.orbit-track');
  const title = orbit.querySelector('.orbit-title');
  const counter = orbit.querySelector('.orbit-count span');
  const compact = matchMedia('(max-width: 44rem)');
  const tau = 2 * Math.PI;
  let shots = [];
  let angle = 0;
  let step = 0;
  let radiusX, radiusY;
  let selected = null;
  let featured = null;
  let frame = 0;
  let lastTime = 0;
  let ringVisible = false;
  const band = orbit.querySelector('.orbit-band ellipse');
  const coastDuration = 1000;
  let coast = null;
  let drag = null;
  let suppressClick = false;

  const picker = document.getElementById('picker');
  const indexButton = hero.querySelector('.project-index');
  indexButton.hidden = false;
  function populatePicker() {
    const list = picker.querySelector('ol');
    cases.forEach((item, index) => {
      const row = list.children[index] || document.createElement('li');
      for (const variant of item.id === 'side-a' ? [0, 1] : [0]) {
        const link = row.children[variant] || document.createElement('a');
        const { hash, name } = project(index, variant);
        link.href = hash;
        link.textContent = variant ? 'B' : name;
        link.setAttribute('aria-label', name);
        if (!link.isConnected) row.append(link);
      }
      if (!row.isConnected) list.append(row);
    });
  }
  populatePicker();
  indexButton.addEventListener('click', () => { cancelSpin(); picker.showModal(); });
  picker.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      picker.close();
      navigateTo(link.hash);
    } else if (event.target.closest('button')) picker.close();
  });
  picker.addEventListener('close', scheduleOrbit);

  // The static Russian page stores the original English values in data-en.
  // Keep SVG icons, live counters and keyboard focus when switching languages.
  const translations = [];
  for (const element of document.querySelectorAll('[data-ru]')) {
    const node = element.firstChild;
    const english = element.dataset.en ?? node.data;
    const russian = english.replace(english.trim(), element.dataset.ru);
    translations.push(ru => { node.data = ru ? russian : english; });
  }
  for (const attr of ['aria-label', 'title', 'alt', 'content']) {
    for (const element of document.querySelectorAll('[data-ru-' + attr + ']')) {
      const english = element.getAttribute('data-en-' + attr) ?? element.getAttribute(attr);
      const russian = element.getAttribute('data-ru-' + attr);
      translations.push(ru => element.setAttribute(attr, ru ? russian : english));
    }
  }
  const languages = {};
  for (const link of document.querySelectorAll('link[hreflang]')) {
    languages[link.hreflang] = new URL(link.href);
    link.setAttribute('href', languages[link.hreflang].href);
  }
  const staticPages = languages.ru.pathname !== languages.en.pathname;
  const shareImage = document.querySelector('[property="og:image"]');
  shareImage.content = new URL(shareImage.content, document.baseURI).href;
  function setLanguage(ru) {
    const previous = root.lang;
    root.lang = ru ? 'ru' : 'en';
    const canonical = languages[root.lang].href;
    document.querySelector('link[rel=canonical]').href = canonical;
    document.querySelector('[property="og:url"]').content = canonical;
    if (previous === root.lang) return;
    for (const translate of translations) translate(ru);
    displayCase();
    populatePicker();
    for (const shot of shots) {
      shot.firstChild.alt = project(shot.index, shot.row).name;
    }
    if (featured) title.textContent = featured.firstChild.alt;
    const status = header.querySelector('.tilt-status');
    if (status.textContent) status.textContent = status.dataset[root.lang + status.dataset.reason];
    updateHeader();
  }
  const russianURL = () => (staticPages && (location.pathname.endsWith('/ru.html') || location.pathname.endsWith('/ru'))) ||
    new URL(location.href).searchParams.get('lang') === 'ru';
  setLanguage(russianURL());
  document.getElementById('toggle-language').addEventListener('click', () => {
    const ru = root.lang === 'en';
    const url = new URL(location.href);
    if (staticPages) url.pathname = new URL(ru ? './ru.html' : './', url).pathname;
    if (ru && !staticPages) url.searchParams.set('lang', 'ru');
    else url.searchParams.delete('lang');
    history.replaceState(null, '', url);
    setLanguage(ru);
  });
  window.addEventListener('popstate', () => setLanguage(russianURL()));

  async function loadCovers() {
    const batch = shots;
    // Первая карточка использует тот же файл, что и миниатюры кольца.
    showPoster(previews[0]);
    await Promise.allSettled(batch.map(shot => {
      const image = shot.firstChild;
      image.src = image.dataset.src;
      return image.decode();
    }));
    if (batch === shots) window.dispatchEvent(new Event('covers-ready'));
  }

  function layoutOrbit() {
    const w = orbit.clientWidth;
    const h = orbit.clientHeight;
    radiusX = Math.min(w * (compact.matches ? .387 : .365), h * .69);
    radiusY = Math.min(h * .305, radiusX * .67);
    band.setAttribute('rx', radiusX);
    band.setAttribute('ry', radiusY);
    cancelSpin();
    window.hero3D?.setOrbit(2 * radiusX / w, 2 * radiusY / h, 1 - 2 * track.offsetTop / h);
    const width = Math.min(w * (compact.matches ? .171 : .092), h * .16);
    track.style.setProperty('--shot-width', width + 'px');
    const count = cases.length * (compact.matches ? 8 : 16);
    if (shots.length !== count) {
      selected = null;
      step = tau / count;
      shots = Array.from({ length: count }, (_, i) => {
        const id = i % cases.length;
        const row = Math.floor(i / cases.length) % 2;
        const { hash, name, src } = project(id, row);
        const shot = document.createElement('span');
        Object.assign(shot, { index: id, row, hash, className: 'orbit-shot' });
        const img = new Image();
        img.alt = name;
        img.draggable = false;
        img.decoding = 'async';
        img.fetchPriority = 'low';
        img.dataset.src = src;
        shot.append(img);
        shot.addEventListener('pointerenter', e => {
          if (e.pointerType === 'mouse' && !drag && !orbit.inert && !phone.matches) selectShot(shot);
        });
        shot.addEventListener('pointerleave', () => {
          if (selected === shot && !shot.matches(':focus-visible')) selectShot(null);
        });
        return shot;
      });
      track.replaceChildren(...shots);
      if (document.readyState === 'complete') loadCovers();
    }
    scheduleOrbit();
  }

  function selectShot(shot) {
    selected?.classList.remove('is-active');
    selected = shot;
    selected?.classList.add('is-active');
    scheduleOrbit();
  }

  function scheduleOrbit() {
    if (!ringVisible || orbit.inert || document.hidden || preview.open || picker.open) cancelSpin();
    if (frame || !ringVisible || document.hidden || orbit.hidden || (!reduceMotion && progress <= .35)) return;
    frame = requestAnimationFrame(drawOrbit);
  }

  function drawOrbit(now) {
    frame = 0;
    if (preview.open || picker.open || !ringVisible) return;
    const dt = Math.min(.05, (now - lastTime) / 1000);
    lastTime = now;
    const locked = title.matches(':focus') || (canHover.matches && title.matches(':hover'));
    const playing = !drag && !selected && !locked && !reduceMotion;
    if (coast && playing) {
      // Integral of a quadratic slowdown, independent of the display refresh rate.
      const t = clamp((now - coast.time) / coastDuration);
      angle = coast.start + coast.speed * coastDuration * (1 - (1 - t) ** 3) / 3;
      if (t === 1) coast = null;
    } else if (playing) angle += dt * tau / (compact.matches ? 150 : 300);
    let front = 0;
    let nearest = -Infinity;
    shots.forEach((shot, i) => {
      // Ортографическая проекция. Глубина определяет размер и порядок перекрытия.
      const a = angle - i * step + Math.PI / 2;
      const depth = Math.sin(a);
      if (depth > nearest) { nearest = depth; front = i; }
      const x = radiusX * Math.cos(a);
      const y = radiusY * depth;
      const distance = (1 + depth) / 2;
      const scale = .74 + .32 * distance;
      // Радиальные плоскости сходятся к ребру без скачка наклона.
      const face = Math.cos(a);
      const span = Math.hypot(.105, face);
      const skew = depth * .34 * face / span;
      const open = selected === shot;
      const plane = open ? 'scale(1)' : 'matrix(' + [span * scale, skew, 0, scale, 0, 0] + ')';
      shot.style.transform = 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px) ' + plane;
      shot.style.zIndex = open ? 10001 : Math.round(distance * 10000);
      shot.style.opacity = open ? 1 : .38 + .62 * distance;
    });
    const choice = selected || shots[front];
    if (!locked && featured !== choice) {
      featured = choice;
      title.href = choice.hash;
      title.textContent = choice.firstChild.alt;
      counter.textContent = ' · 0' + (choice.index + 1) + ' / ' + String(cases.length).padStart(2, '0');
      if (!reduceMotion && !drag && !coast) title.animate([{opacity: .3, transform: 'translateY(4px)'}, {opacity: 1, transform: 'none'}], {duration: 260});
    }
    if (playing) scheduleOrbit();
  }

  const center = orbit.querySelector('.orbit-center');
  title.addEventListener('pointerleave', scheduleOrbit);
  center.addEventListener('focusout', scheduleOrbit);
  function cancelSpin() {
    drag = null;
    coast = null;
  }

  function pointerAngle(e) {
    // Undo the projection before measuring the angle around the track.
    const x = (e.clientX - drag.cx) / radiusX;
    const y = (e.clientY - drag.cy) / radiusY;
    return x * x + y * y < .06 ? null : Math.atan2(y, x);
  }

  orbit.addEventListener('pointerdown', e => {
    if (!e.isPrimary) {
      cancelSpin();
      return;
    }
    if (e.button !== 0) return;
    suppressClick = false;
    coast = null;
    if (!e.target.closest('.orbit-shot, .orbit-band')) return;
    const { left, top } = track.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, cx: left, cy: top, id: e.pointerId,
      time: e.timeStamp, speed: 0 };
    drag.last = pointerAngle(e);
  });

  window.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    if (!suppressClick) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      suppressClick = true;
      orbit.setPointerCapture(e.pointerId);
      selectShot(null);
    }
    const current = pointerAngle(e);
    const dt = e.timeStamp - drag.time;
    if (current === null || drag.last === null) {
      drag.speed = 0;
    } else {
      const diff = current - drag.last;
      const change = Math.atan2(Math.sin(diff), Math.cos(diff));
      angle += change;
      if (dt > 0) drag.speed += (change / dt - drag.speed) * (1 - Math.exp(-dt / 42));
    }
    drag.time = e.timeStamp;
    drag.last = current;
    scheduleOrbit();
  });

  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    window.addEventListener(event, e => {
      if (drag?.id !== e.pointerId) return;
      if (event === 'lostpointercapture' && e.target !== orbit) return;
      const pause = e.timeStamp - drag.time;
      if (event === 'pointerup' && suppressClick && !reduceMotion && pause < 100) {
        const speed = Math.max(-.008, Math.min(.008, drag.speed)) * clamp((100 - pause) / 60);
        if (Math.abs(speed) > .0001) coast = { start: angle, speed, time: e.timeStamp };
      }
      drag = null;
      scheduleOrbit();
    });
  }
  reducedMotion.addEventListener('change', cancelSpin);
  const preview = document.querySelector('.project-preview');
  const cover = preview.querySelector('img');
  const previewLink = preview.querySelector('a');
  const panel = preview.querySelector('.preview-panel');
  let source = null;
  let flight = [];
  let returning = false;

  function stopFlight() {
    for (const animation of flight) animation.cancel();
    flight = [];
    if (returning) preview.close();
  }

  function flyCover() {
    if (reduceMotion || !source.isConnected || !cover.naturalWidth) return;
    const rect = source.firstChild.getBoundingClientRect();
    const dest = cover.getBoundingClientRect();
    if (!rect.width || !dest.width) return;
    const dx = rect.x + rect.width / 2 - dest.x - dest.width / 2;
    const dy = rect.y + rect.height / 2 - dest.y - dest.height / 2;
    // The projected plane has no X shear. Recover its height and the crop
    // of the thumbnail from its bounding box and the slope of its top edge.
    const plane = new DOMMatrix(getComputedStyle(source).transform);
    const slope = plane.b / plane.a;
    const height = rect.height - Math.abs(slope) * rect.width;
    const scale = height / dest.height;
    const face = rect.width / (scale * dest.height * 1.48);
    const crop = Math.max(0, (1 - 1.48 * dest.height / dest.width) * 50);
    const side = Math.sign(dx || slope || 1);
    const alpha = Number(getComputedStyle(source).opacity) * Number(getComputedStyle(orbit).opacity);
    const frames = [];
    // First pull the spine clear of the ring, then turn the page towards
    // the viewer. Sample the curve once so the compositor can retrace it.
    for (let i = 0; i <= 48; i++) {
      const t = i / 48;
      const lift = ramp(0, .48, t);
      const turn = ramp(.16, .91, t);
      const zoom = ramp(.20, 1, t);
      const arc = Math.sin(Math.PI * ramp(0, 1, t));
      const x = dx * (1 - .34 * lift - .66 * zoom) + side * 12 * arc;
      const y = dy * (1 - .48 * lift - .52 * zoom) - 18 * arc;
      const size = scale + (1 - scale) * (.135 * lift + .865 * zoom);
      const width = face + (1 - face) * turn;
      const tilt = Math.atan(slope * (1 - turn) * face / width);
      frames.push({
        transform: 'translate(' + x + 'px,' + y + 'px) perspective(760px) rotateY(' +
          (-side * 38 * arc) + 'deg) skewY(' + tilt + 'rad) scale(' + width * size + ',' + size + ')',
        clipPath: 'inset(0 ' + crop * (1 - turn) + '% round ' + 8 * turn + 'px)',
        opacity: alpha + (1 - alpha) * lift,
      });
    }
    const timing = { duration: 1420, fill: 'both' };
    const fade = [{opacity: 0}, {opacity: 0, offset: .62}, {opacity: 1, offset: .96}, {opacity: 1}];
    const paper = getComputedStyle(panel).backgroundColor;
    flight = [
      cover.animate(frames, timing),
      preview.animate([{backgroundColor: 'transparent'}, {backgroundColor: getComputedStyle(preview).backgroundColor, offset: .8}], timing),
      panel.animate([{backgroundColor: 'transparent'}, {backgroundColor: 'transparent', offset: .62}, {backgroundColor: paper, offset: .96}], timing),
      panel.firstElementChild.animate(fade, timing),
      previewLink.animate(fade, timing),
    ];
  }

  function showPreview(shot, keyboard = false) {
    if (preview.open) return;
    cancelSpin();
    if (source) resetPreview();
    source = shot === title ? (featured?.hash === title.hash && featured.isConnected
      ? featured : shots.find(item => item.hash === title.hash)) : shot;
    if (!source) return;
    const image = source.firstChild;
    preview.querySelector('h2').textContent = image.alt;
    previewLink.setAttribute('href', shot.hash);
    cover.src = image.currentSrc || image.dataset.src;
    cover.style.aspectRatio = image.naturalWidth ? image.naturalWidth + ' / ' + image.naturalHeight : 'auto';
    // Native dialog restores the focused element. Touch should not leave
    // keyboard focus on the title (or on one of the repeated covers).
    preview.classList.toggle('touch-preview', !keyboard);
    if (keyboard) shot.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    preview.showModal();
    source.firstChild.style.visibility = 'hidden';
    if (cover.complete) flyCover();
    else cover.onload = flyCover;
  }

  function dismiss() {
    if (returning) return;
    if (!flight.length) return preview.close();
    returning = true;
    flight[0].onfinish = () => preview.close();
    for (const animation of flight) {
      animation.playbackRate = -1.55;
      animation.play();
    }
  }
  preview.addEventListener('keydown', () => preview.classList.remove('touch-preview'));
  preview.querySelector('button').addEventListener('click', dismiss);
  previewLink.addEventListener('click', () => preview.close());
  preview.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  preview.addEventListener('click', event => {
    if (event.target === preview) dismiss();
  });
  function resetPreview() {
    if (preview.open || !source) return;
    returning = false;
    cover.onload = null;
    stopFlight();
    source.firstChild.style.visibility = '';
    source = null;
    scheduleOrbit();
  }
  preview.addEventListener('close', resetPreview);
  reducedMotion.addEventListener('change', stopFlight);
  window.addEventListener('resize', stopFlight);
  window.addEventListener('hashchange', () => { if (preview.open) preview.close(); });
  // A browser can omit click immediately after a swipe. Handle only a single
  // stationary touch, leaving scrolling, rotation and pinch zoom to their owners.
  let tap = null;
  orbit.addEventListener('touchstart', event => {
    const shot = event.target.closest('.orbit-shot, .orbit-title');
    const finger = event.touches[0];
    tap = shot && event.touches.length === 1 ? { shot, x: finger.clientX, y: finger.clientY } : null;
  }, { passive: true });
  orbit.addEventListener('touchmove', event => {
    const finger = event.touches[0];
    if (tap && (event.touches.length !== 1 ||
        Math.hypot(finger.clientX - tap.x, finger.clientY - tap.y) >= 7)) tap = null;
  }, { passive: true });
  orbit.addEventListener('touchcancel', () => { tap = null; });
  orbit.addEventListener('touchend', event => {
    const candidate = tap;
    tap = null;
    if (!candidate || event.touches.length || !event.cancelable || preview.open) return;
    event.preventDefault();
    showPreview(candidate.shot);
  }, { passive: false });

  orbit.addEventListener('click', event => {
    const shot = event.target.closest('.orbit-shot, .orbit-title');
    if (suppressClick && event.detail && !center.contains(event.target)) event.preventDefault();
    else if (shot && (phone.matches || event.pointerType === 'touch') &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      showPreview(shot, event.detail === 0);
    }
    else if (shot && shot !== title) navigateTo(shot.hash);
    suppressClick = false;
  }, true);
  orbit.hidden = false;
  hero.classList.add('has-orbit');
  layoutOrbit();
  // Сначала даём загрузиться портрету и стилям, затем готовим текущее кольцо под AG.
  if (document.readyState !== 'complete') window.addEventListener('load', loadCovers, { once: true });
  new ResizeObserver(layoutOrbit).observe(orbit);
  document.addEventListener('visibilitychange', scheduleOrbit);
  window.addEventListener('hero-fallback', updateHeader);
  window.addEventListener('hero-ready', () => { layoutOrbit(); updateHeader(); });
  window.addEventListener('scroll', updateHeader, { passive: true });
  window.addEventListener('resize', updateHeader);
  updateHeader();
  if (location.hash) followHash();
  // Decorative canvas setup can run after the navigation is ready.
  setTimeout(initPhotons, 0);

  // Один прозрачный слой для коротких вспышек и сборки заголовков.
  function initPhotons() {
    const field = document.createElement('canvas');
    field.className = 'photon-field';
    field.setAttribute('aria-hidden', 'true');
    const ctx = field.getContext('2d');
    const sample = document.createElement('canvas');
    const mask = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx || !mask) return;
    document.body.append(field);
    let groups = [];
    let raf = 0;
    function resize() {
      const ratio = Math.min(devicePixelRatio, 1.5);
      field.width = Math.round(innerWidth * ratio);
      field.height = Math.round(innerHeight * ratio);
      field.style.width = innerWidth + 'px';
      field.style.height = innerHeight + 'px';
      ctx.scale(ratio, ratio);
    }
    resize();
    window.addEventListener('resize', resize);

    // У букв своя волна проявления. Точки сходятся к штрихам перед её фронтом.
    function assembleTitle(element, delay, reveal = true) {
      if (reduceMotion || groups.some(g => g.element === element)) return;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const style = getComputedStyle(element);
      const baseline = document.createElement('span');
      baseline.style.display = 'inline-block';
      element.append(baseline);
      const y0 = baseline.getBoundingClientRect().top - rect.top;
      baseline.remove();
      sample.width = Math.ceil(rect.width);
      sample.height = Math.ceil(rect.height);
      mask.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
      mask.letterSpacing = style.letterSpacing;
      const text = element.textContent.toUpperCase();
      mask.scale(rect.width / mask.measureText(text).width, 1);
      mask.fillText(text, 0, y0);
      const pixels = mask.getImageData(0, 0, sample.width, sample.height).data;
      const gap = Math.max(1.7, rect.height / 26);
      const dots = [];
      for (let y = .5; y < rect.height; y += gap) {
        for (let x = .5; x < rect.width; x += gap) {
          if (pixels[4 * (Math.floor(y) * sample.width + Math.floor(x)) + 3] < 110) continue;
          const dx = rect.height * (.13 + Math.random() * .75);
          const dy = rect.height * (Math.random() - .5) * .55;
          dots.push([x, y, dx, dy, gap * (.16 + Math.random() * .3)]);
        }
      }
      const ink = style.getPropertyValue(element.closest('footer') ? '--color-photon' : '--color-accent-ink');
      if (reveal) element.classList.add('assembling');
      groups.push({element, dots, ink, assemble: true, reveal, start: performance.now() + delay, duration: reveal ? 1360 : 940});
      if (!raf) raf = requestAnimationFrame(paint);
    }

    function paint(now) {
      raf = 0;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      groups = groups.filter(group => {
        if (!reduceMotion && now - group.start < group.duration) return true;
        if (group.reveal) {
          group.element.classList.remove('assembling');
          group.element.style.removeProperty('--front');
        }
        return false;
      });
      for (const {element, dots, start, duration, ink, assemble, reveal} of groups) {
        const rect = element.getBoundingClientRect();
        if (!rect.width || rect.top > innerHeight || rect.bottom < 0) continue;
        const t = clamp((now - start) / duration);
        const front = ramp(0, 1, t);
        if (reveal) element.style.setProperty('--front', 100 * (1 - front) + '%');
        ctx.fillStyle = ink;
        for (const [x, y, dx, dy, size] of dots) {
          const offset = x / rect.width - (1.5 * front - .25);
          const travel = assemble ? ramp(0, .45, offset) : 1 - (1 - t) ** 3;
          const opacity = assemble
            ? ramp(0, .19, t) * ramp(-.14, .04, offset) * (1 - ramp(.1, .52, offset)) * .9
            : (1 - t) ** 1.4;
          if (opacity < .01) continue;
          const px = rect.left + x + dx * travel;
          const py = rect.top + y + dy * travel;
          ctx.globalAlpha = opacity * (assemble ? .09 : .15);
          ctx.beginPath();
          ctx.arc(px, py, size * 2.8, 0, tau);
          ctx.fill();
          ctx.globalAlpha = opacity;
          ctx.beginPath();
          ctx.arc(px, py, size, 0, tau);
          ctx.fill();
        }
      }
      if (groups.length) raf = requestAnimationFrame(paint);
    }

    function emit(element, pointer) {
      if (reduceMotion) return;
      const heading = element.querySelector('h2');
      if (heading) return assembleTitle(heading, 0, false);
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const style = getComputedStyle(element);
      const dark = root.classList.contains('is-dark') || element.closest('footer');
      const ink = style.getPropertyValue(dark ? '--color-photon' : '--color-accent-ink');
      const dots = [];
      function dot(x, y, range) {
        const a = Math.random() * tau;
        const d = range * (.12 + Math.random());
        dots.push([x, y, d * Math.cos(a), d * Math.sin(a), .6 + Math.random() * 1.5]);
      }
      const x = pointer ? pointer.clientX - rect.left : rect.width * .78;
      const y = pointer ? pointer.clientY - rect.top : rect.height * .5;
      for (let i = 0; i < 24; i++) dot(x, y, 42);
      groups = groups.filter((g, i) => g.assemble || i >= groups.length - 5);
      groups.push({element, dots, ink, start: performance.now(), duration: 640});
      if (!raf) raf = requestAnimationFrame(paint);
    }

    const observer = new IntersectionObserver(entries => {
      let delay = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting || reduceMotion) continue;
        const element = entry.target;
        if (element.matches('h2')) {
          assembleTitle(element, delay);
          delay += 95;
          continue;
        }
        element.animate([
          { opacity: .25, transform: 'translateY(16px)' },
          { opacity: 1, transform: 'none' },
        ], { duration: 530, easing: 'cubic-bezier(.22,.7,.25,1)' });
      }
    }, {threshold: .08});
    document.querySelectorAll('h2:not(#preview-title,#picker-heading), .services-grid > div, .about-content, .case-copy, .case-media, .footer-top > div')
      .forEach(element => { observer.observe(element); });
    for (const el of document.querySelectorAll('summary, .hero-widget, .orbit-shot, .text-link, .case-media, .site-footer a, .side-switch button')) {
      el.addEventListener('pointerenter', e => {
        if (e.pointerType === 'mouse') emit(el, e);
      });
      el.addEventListener('focus', () => {
        if (el.matches(':focus-visible')) emit(el);
      });
      el.addEventListener('click', e => {
        if (e.detail) emit(el, e);
      });
    }
  }
})();
