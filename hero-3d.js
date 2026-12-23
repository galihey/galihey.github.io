(() => {
  // Share one deterministic particle builder between the worker and fallback.
  if (typeof document === 'undefined') {
    self.onmessage = async ({ data }) => {
      try {
        const images = await Promise.all(data.map(async url => {
          const response = await fetch(url);
          if (!response.ok) throw new Error(response.statusText);
          return createImageBitmap(await response.blob());
        }));
        const result = buildParticleBuffers(...images);
        const [, depth, front] = images;
        function pixels(image) {
          const buffer = new OffscreenCanvas(image.width, image.height);
          const ctx = buffer.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, image.width, image.height);
        }
        result.photoTexture = pixels(front);
        result.depthTexture = pixels(depth);
        for (const image of images) image.close();
        self.postMessage(result, [result.pos.buffer, result.col.buffer, result.meta.buffer, result.depth.buffer,
          result.photoTexture.data.buffer, result.depthTexture.data.buffer]);
      } catch {
        self.postMessage(null);
      }
    };
    return;
  }
  const scriptURL = document.currentScript?.src;
  const hero = document.querySelector('.hero');
  const canvas = document.getElementById('hero-gl');
  const intro = document.getElementById('intro-ag');
  if (!hero || !canvas) return;

  let gl;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Read the preference on change, so animation frames cannot consume a pending update.
  let reduceMotion = reducedMotion.matches;
  reducedMotion.addEventListener('change', event => { reduceMotion = event.matches; });

  // Состояние сцены, доступное из site.js
  const state = {
    pointerX: 0.54,
    pointerY: 0.42,
    targetX: 0.54,
    targetY: 0.42,
    hovering: false,
    hover: 0,
    vx: 0,
    vy: 0,
    progress: 0,
    void: 0,
    particleMix: 0,
    darkMode: 0,
    darkMix: 0,
    width: 1280,
    height: 800,
    dpr: 1,
    rafId: 0,
    lastTime: 0,
  };

  // Координаты света независимы от углов камеры и наклона телефона.
  const random = (lo, hi) => lerp(lo, hi, Math.random());
  const lobes = Array.from({ length: 6 }, (_, i) => ({
    x: .54, y: .42,
    angle: i * 2.4 + random(-.65, .65),
    speed: random(.24, .52) * (i % 2 ? 1 : -1),
    phase: random(0, Math.PI * 2),
    reach: random(.19, .34),
    radius: i ? random(.115, .205) : .24,
  }));
  const trail = new Float32Array(lobes.length * 4);
  const bounds = new Float32Array(4);
  const spring = { x: .54, y: .42, vx: 0, vy: 0 };
  let lightX = .54, lightY = .42;
  const phone = matchMedia('(max-width: 44rem), (max-height: 580px) and (pointer: coarse)');
  const desktopIdle = () => mouseLight && !phone.matches;
  let idleSince = performance.now(), drift = null;
  let desktopCycle = null, desktopPassCount = 0, lastRandomKind = -1;

  // The desktop trail follows the December 12 prototype (d478edf).
  const mask = document.createElement('canvas');
  mask.width = mask.height = 256;
  const brush = mask.getContext('2d', { alpha: false });
  const stamps = [];
  let mouseLight = matchMedia('(hover: hover) and (pointer: fine)').matches;
  let fading = 0;
  let maskCleared = false;
  function stamp(x, y) {
    stamps.push({ x, y, life: 1 });
    if (stamps.length > 48) stamps.shift();
  }
  function clearTrail() {
    if (!fading && !stamps.length && !tension) return;
    if (fading) {
      brush.clearRect(0, 0, mask.width, mask.height);
      maskCleared = true;
    }
    stamps.length = fading = tension = 0;
    bendText?.(0);
  }
  function paintTrail(dt) {
    const driftActive = !!drift?.active;
    if (!brush || (!mouseLight && !driftActive) || reduceMotion || (state.hover < .001 && !driftActive)) {
      clearTrail();
      return false;
    }
    if (driftActive) return paintDrift();
    if (!stamps.length && !fading) return false;
    const steps = dt * 60;
    brush.globalCompositeOperation = 'source-over';
    brush.fillStyle = 'rgba(0,0,0,' + (1 - .92 ** steps) + ')';
    brush.fillRect(0, 0, 256, 256);
    brush.globalCompositeOperation = 'lighter';
    for (let i = stamps.length - 1; i >= 0; i--) {
      const pt = stamps[i];
      pt.life -= dt * 1.44;
      if (pt.life <= 0) {
        stamps.splice(i, 1);
        continue;
      }
      const x = pt.x * 256, y = pt.y * 256;
      const radius = 256 * (.075 + (1 - pt.life) * .035);
      const grad = brush.createRadialGradient(x, y, 0, x, y, radius);
      const alpha = pt.life * .38 * steps;
      grad.addColorStop(0, 'rgba(240,240,240,' + alpha + ')');
      grad.addColorStop(.55, 'rgba(180,180,180,' + alpha * .45 + ')');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      brush.fillStyle = grad;
      brush.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }
    fading = stamps.length ? 1 : Math.max(0, fading - dt);
    if (!fading) brush.clearRect(0, 0, 256, 256);
    return true;
  }

  // One small displacement map for the live type. Red and green encode
  // horizontal and vertical refraction, neutral grey leaves pixels in place.
  function createTextLens() {
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'svg');
    defs.setAttribute('width', 0);
    defs.setAttribute('height', 0);
    defs.setAttribute('aria-hidden', 'true');
    defs.style.position = 'absolute';
    const map = document.createElement('canvas');
    map.width = map.height = 96;
    const ctx = map.getContext('2d');
    const pixels = ctx.createImageData(96, 96);
    for (let i = 0; i < 96 * 96; i++) {
      const x = (i % 96 - 47.5) / 48, y = (Math.floor(i / 96) - 47.5) / 48;
      const weight = Math.max(0, 1 - x * x - y * y) ** 2;
      pixels.data.set([128 - 245 * x * weight, 128 + (58 - 195 * y) * weight, 0, 255], i * 4);
    }
    ctx.putImageData(pixels, 0, 0);
    const url = map.toDataURL();
    const nodes = hero.querySelectorAll('#hero-title, .byline span, .intro p, .intro a span, .case-art, .widget-status, .widget-foot span');
    const lenses = Array.from(nodes, (node, i) => {
      const filter = document.createElementNS(ns, 'filter');
      filter.id = 'text-lens-' + i;
      filter.setAttribute('color-interpolation-filters', 'sRGB');
      filter.setAttribute('y', '-60%');
      filter.setAttribute('height', '220%');
      filter.innerHTML = `
        <feFlood flood-color="#808080" result="base"/>
        <feImage preserveAspectRatio="none" result="lens"/>
        <feMerge result="field"><feMergeNode in="base"/><feMergeNode in="lens"/></feMerge>
        <feDisplacementMap in="SourceGraphic" in2="field" xChannelSelector="R" yChannelSelector="G"/>
        <feGaussianBlur stdDeviation=".38"/>`;
      defs.append(filter);
      const image = filter.querySelector('feImage');
      image.setAttribute('href', url);
      return { node, image, warp: filter.querySelector('feDisplacementMap'), id: filter.id };
    });
    hero.append(defs);
    return strength => {
      const w = state.width / state.dpr, h = state.height / state.dpr;
      const rx = w * .112, ry = h * .117;
      const rects = strength ? lenses.map(({node}) => node.getBoundingClientRect()) : [];
      lenses.forEach(({node, image, warp, id}, i) => {
        const r = rects[i];
        const x = r && lightX * w - r.left, y = r && lightY * h - r.top;
        if (!strength || !r.width || x < -rx || y < -ry || x > r.width + rx || y > r.height + ry) {
          if (node.style.filter) node.style.removeProperty('filter');
          return;
        }
        image.setAttribute('x', x - rx);
        image.setAttribute('y', y - ry);
        image.setAttribute('width', 2 * rx);
        image.setAttribute('height', 2 * ry);
        warp.setAttribute('scale', Math.min(33, ry * .33, r.height * .57) * strength);
        if (!node.style.filter) node.style.filter = 'url(#' + id + ')';
      });
    };
  }

  let bendText = null;
  let tension = 0;
  function updateText(dt) {
    const active = mouseLight && !reduceMotion && state.progress < .21 && state.width / state.dpr > 704;
    const life = stamps.at(-1)?.life || 0;
    const target = Math.min(1, life * 3) * state.hover;
    if ((!active || !target) && !tension) return;
    tension = active ? lerp(tension, target, 1 - Math.exp(-dt * 10)) : 0;
    if (tension < .005) {
      bendText?.(0);
      tension = 0;
      return;
    }
    bendText ??= createTextLens();
    bendText(tension);
  }

  function resetLight(x, y) {
    lightX = spring.x = x;
    lightY = spring.y = y;
    spring.vx = spring.vy = 0;
    for (const lobe of lobes) {
      lobe.x = x;
      lobe.y = y;
    }
  }

  // Idle motion in portrait coordinates. Each row gives time in seconds,
  // horizontal offset from centre, height and vertical radius of the stroke.
  // Leave the return through the chin separate from the descending wireframe.
  const passes = [
    [
      [0,-145,71,5], [.22,-35,82,8], [.36,28,99,10], [.51,-40,124,11],
      [.68,-112,128,12], [.94,1,145,27], [1.12,117,129,15],
      [1.34,61,163,13], [1.55,-73,155,15], [1.7,-118,180,10],
      [1.94,-8,179,12], [2.12,124,200,11], [2.29,62,220,18],
      [2.53,-10,219,32], [2.84,-129,229,19], [3.19,-195,207,6],
    ],
    [
      [3.94,-167,235,5], [4.23,-48,230,8], [4.37,58,214,11],
      [4.51,106,225,12], [4.74,28,244,20], [4.96,-99,214,22],
      [5.12,-61,195,14], [5.33,55,159,28], [5.51,104,144,14],
      [5.68,7,166,10], [5.87,-75,158,13], [6.04,-128,135,9],
      [6.25,28,103,23], [6.39,86,99,20], [6.64,-11,78,24],
      [6.89,-96,77,11], [7.23,-187,95,5],
    ],
  ];
  // Bake the smooth paths once. Draw by age, independent of display frame rate.
  function bakePaths(pathList) {
    const baked = [];
    for (const path of pathList) {
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i - 1] || path[i], b = path[i], c = path[i + 1], d = path[i + 2] || c;
        const count = Math.max(4, Math.ceil((c[0] - b[0]) * 60));
        for (let k = 0; k < count; k++) {
          const f = k / count;
          const curve = j => lerp(b[j], c[j], f * f * (3 - 2 * f)) +
            .5 * f * (1 - f) * ((c[j] - a[j]) * (1 - f) - (d[j] - b[j]) * f);
          baked.push({ time: lerp(b[0], c[0], f), x: curve(1), y: curve(2), radius: curve(3) });
        }
      }
    }
    return baked;
  }

  const DESKTOP_SPEED = .5;
  const TAIL_LIFE = 1.16;
  let mobileSamples = null;
  let firstDesktopSamples = null;

  function assignPassTimes(nodes) {
    const timed = [[0, ...nodes[0]]];
    let total = 0;
    for (let i = 1; i < nodes.length; i++) {
      const prev = nodes[i - 1], cur = nodes[i];
      total += Math.max(.18, Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) / 430) * random(.88, 1.14);
      timed.push([total, ...cur]);
    }
    const k = total > 0 ? clamp(total, 2.3, 3.6) / total : 1;
    for (const row of timed) row[0] *= k;
    return timed;
  }

  // Со второго пролёта на ПК строим более случайную траекторию в координатах портрета.
  function buildRandomDesktopPass() {
    const kinds = [0, 1, 2, 3].filter(id => id !== lastRandomKind);
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    lastRandomKind = kind;
    const flip = Math.random() < .5 ? 1 : -1;
    const vDir = Math.random() < .5 ? 1 : -1;
    const nodes = [];
    const add = (x, y, r) => nodes.push([clamp(x, -195, 175), clamp(y, 70, 246), clamp(r, 5, 31)]);

    if (kind === 0) {
      // Волнообразная змейка снизу вверх (или сверху вниз) с переменными размахами.
      const y0 = vDir > 0 ? random(224, 242) : random(72, 86);
      const y1 = vDir > 0 ? random(74, 92) : random(220, 240);
      const swings = Math.random() < .5 ? 4 : 5;
      add(flip * random(-190, -145), y0 + random(-8, 8), random(5, 7));
      for (let i = 1; i < swings * 2; i++) {
        const x = flip * (i % 2 ? 1 : -1) * random(58, 128) + random(-24, 24);
        add(x, lerp(y0, y1, i / (swings * 2)) + random(-14, 14), random(11, 28));
      }
      add(flip * random(-195, -145) * (swings % 2 ? 1 : -1), y1 + random(-8, 10), random(5, 7));
    } else if (kind === 1) {
      // Диагональный перекат через очки и щёки с асимметричными изгибами.
      const x0 = flip * random(-185, -145), x1 = -flip * random(-175, -135);
      const y0 = vDir > 0 ? random(76, 104) : random(214, 242);
      const y1 = vDir > 0 ? random(212, 240) : random(76, 104);
      const freq = random(3.0, 4.2), shift = random(-.5, .5);
      add(x0, y0, random(5, 7));
      for (let i = 1; i < 11; i++) {
        const u = i / 11, wave = Math.sin(u * Math.PI * freq + shift);
        add(lerp(x0, x1, u) + wave * random(64, 112), lerp(y0, y1, u) - wave * random(18, 38), random(12, 28));
      }
      add(x1, y1, random(5, 7));
    } else if (kind === 2) {
      // Плавная петля / восьмёрка через центр лица и линзы.
      const rx = random(82, 124), ry = random(52, 74), cy = random(146, 168), p0 = random(-.4, .4);
      add(flip * random(-188, -148), cy + vDir * random(-48, 48), random(5, 7));
      for (let i = 0; i <= 11; i++) {
        const a = (i / 11) * Math.PI * 2 + p0;
        add(flip * Math.sin(a) * rx + random(-14, 14), cy + vDir * Math.sin(a * 1.5) * ry + random(-10, 10), random(11, 29));
      }
      add(-flip * random(-180, -140), cy - vDir * random(-45, 45), random(5, 7));
    } else {
      // Каскад с разворотом через лоб/висок, спуск по одной стороне и выход через другую.
      const topY = vDir > 0 ? random(76, 100) : random(216, 240);
      const botY = vDir > 0 ? random(218, 242) : random(76, 100);
      const midY = random(138, 174);
      add(flip * random(-182, -140), topY + random(-6, 10), random(5, 7));
      add(flip * random(-45, 25), lerp(topY, midY, .45), random(12, 22));
      add(flip * random(65, 122), lerp(topY, midY, .85), random(14, 26));
      add(flip * random(35, 95), lerp(midY, botY, .42), random(15, 28));
      add(flip * random(-15, 45), botY + random(-14, 4), random(18, 30));
      add(flip * random(-118, -68), lerp(midY, botY, .55), random(14, 24));
      add(flip * random(-95, -35), midY + random(-16, 14), random(16, 28));
      add(flip * random(10, 88), lerp(topY, midY, .52), random(13, 24));
      add(flip * random(135, 175), topY + random(-10, 22), random(5, 7));
    }
    return assignPassTimes(nodes);
  }

  function createDesktopCycle(index, now) {
    if (index === 0 && !firstDesktopSamples) firstDesktopSamples = bakePaths([passes[0]]);
    const passSamples = index === 0 ? firstDesktopSamples : bakePaths([buildRandomDesktopPass()]);
    const lastTime = passSamples.at(-1)?.time || 3.19;
    return {
      samples: passSamples,
      lastTime,
      endPhase: lastTime + TAIL_LIFE,
      restSec: random(9.8, 11.2),
      startedAt: now,
    };
  }

  function paintDrift() {
    const { phase, cx, cy, sx, sy, samples: pts } = drift;
    brush.save();
    brush.globalCompositeOperation = 'source-over';
    brush.clearRect(0, 0, mask.width, mask.height);
    brush.setTransform(sx * mask.width, 0, 0, sy * mask.height, cx * mask.width, cy * mask.height);
    brush.fillStyle = '#fff';
    brush.beginPath();
    for (const point of pts) {
      const age = phase - point.time;
      if (age < 0) break;
      if (age > TAIL_LIFE) continue;
      const swell = Math.min(1, age * 10) * Math.max(0, 1 - (age / TAIL_LIFE) ** 2);
      const ripple = point.x * .046 + point.y * .083;
      const y = point.y + age * (7 * Math.sin(ripple + phase * 3) + 4 * Math.cos(point.x * .09 - phase * 4));
      const width = 1 + .26 * Math.sin(ripple - age * 5) + .17 * Math.cos(point.x * .11 + phase * 3);
      const rx = (14 + point.radius * .74) * swell;
      const ry = point.radius * width * swell;
      brush.moveTo(point.x + rx, y);
      brush.ellipse(point.x, y, rx, ry, 0, 0, 2 * Math.PI);
    }
    brush.fill();
    brush.restore();
    fading = 1;
    return true;
  }

  function updateDrift(now, faceX, faceY, scale, aspect) {
    if (reduceMotion || state.progress > .02 || (state.hovering && !mouseLight) || (intro && !intro.hidden)) {
      idleSince = now;
      if (drift) clearTrail();
      drift = null;
      desktopCycle = null;
      return;
    }
    if (!brush) return;
    const sx = scale / (480 * aspect), sy = scale / 480;
    const cx = (1 + faceX) / 2, cy = (1 - faceY) / 2 - 156 * sy;

    if (desktopIdle()) {
      if (!desktopCycle) {
        if (now - idleSince < 5000) return;
        desktopCycle = createDesktopCycle(desktopPassCount++, now);
      }
      let elapsedSec = (now - desktopCycle.startedAt) / 1000;
      const moveAndTailSec = desktopCycle.endPhase / DESKTOP_SPEED;
      if (elapsedSec >= moveAndTailSec + desktopCycle.restSec) {
        desktopCycle = createDesktopCycle(desktopPassCount++, now);
        elapsedSec = 0;
      }
      const phase = elapsedSec * DESKTOP_SPEED;
      if (phase <= desktopCycle.endPhase) {
        const power = smoothstep(0, .24, phase) * (1 - smoothstep(desktopCycle.lastTime + .35, desktopCycle.endPhase, phase));
        drift = { active: true, phase, cx, cy, sx, sy, samples: desktopCycle.samples, power };
        const tip = desktopCycle.samples.find(point => point.time >= phase);
        if (tip && tip.time - phase < .05) {
          lightX = cx + tip.x * sx;
          lightY = cy + tip.y * sy;
        }
      } else {
        if (drift?.active) clearTrail();
        drift = { active: false, phase, cx, cy, sx, sy, samples: desktopCycle.samples, power: 0 };
      }
      return;
    }

    if (desktopCycle) {
      desktopCycle = null;
      if (drift) clearTrail();
      drift = null;
      idleSince = now;
      return;
    }
    const elapsed = now - idleSince - 3500;
    if (elapsed < 0) return;
    if (!mobileSamples) mobileSamples = bakePaths(passes);
    const pts = mobileSamples;
    const phase = (elapsed / 1000) % 9.6;
    drift = { active: true, phase, cx, cy, sx, sy, samples: pts, power: 1 };
    const tip = pts.find(point => point.time >= phase);
    if (tip && tip.time - phase < .05) {
      lightX = cx + tip.x * sx;
      lightY = cy + tip.y * sy;
    }
  }

  function updateTrail(t, dt, aspect) {
    if (state.hover < .001) return;
    const scale = 1 / Math.min(1, aspect * 1.55);
    if (!drift && state.hovering) {
      const follow = 1 - Math.exp(-dt * 12);
      lightX = lerp(lightX, state.targetX, follow);
      lightY = lerp(lightY, state.targetY, follow);
    }

    // Запаздывающая точка притяжения возвращается с небольшим перелётом.
    spring.vx += ((lightX - spring.x) * 112 - 13 * spring.vx) * dt;
    spring.vy += ((lightY - spring.y) * 112 - 13 * spring.vy) * dt;
    spring.x += spring.vx * dt;
    spring.y += spring.vy * dt;

    if ((mouseLight || drift?.active) && brush) return;
    bounds[0] = bounds[1] = Infinity;
    bounds[2] = bounds[3] = -Infinity;
    for (let i = 0; i < lobes.length; ++i) {
      const l = lobes[i];
      const phase = l.phase + t * l.speed;
      const angle = l.angle + phase * .74 + .78 * Math.sin(phase * 1.31);
      const distance = i ? l.reach * (.69 + .44 * Math.sin(phase * 1.35)) : 0;
      const follow = i ? 1 - Math.exp(-dt * (11 - i * 1.1)) : 1;
      l.x = lerp(l.x, lightX, follow);
      l.y = lerp(l.y, lightY, follow);
      const x = l.x * aspect * scale + distance * Math.cos(angle);
      const y = l.y * scale + distance * Math.sin(angle);
      const radius = l.radius * (1 + .15 * Math.cos(phase * 1.75));
      trail[i * 4] = x;
      trail[i * 4 + 1] = y;
      trail[i * 4 + 2] = 1 / (radius * radius);
      trail[i * 4 + 3] = i ? .8 : 1.25;
      bounds[0] = Math.min(bounds[0], x - radius);
      bounds[1] = Math.min(bounds[1], y - radius);
      bounds[2] = Math.max(bounds[2], x + radius);
      bounds[3] = Math.max(bounds[3], y + radius);
    }
  }

  function bindTrail(u) {
    gl.uniform1i(u.u_mask, 2);
    const useMask = !!((mouseLight || drift?.active) && brush);
    gl.uniform1i(u.u_mouse, useMask);
    gl.uniform1f(u.u_light, state.hover);
    if (state.hover < .001 || useMask) return;
    gl.uniform4fv(u.u_bounds, bounds);
    gl.uniform4fv(u.u_trail, trail);
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, x) {
    const u = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return u * u * (3 - 2 * u);
  }

  // Загрузка изображений для WebGL и сэмплирования частиц
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function compileShader(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    return sh;
  }

  function createProgram(vsSource, fsSource) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  function createTextureFromImage(img, clampEdge = true) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, clampEdge ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, clampEdge ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (img instanceof ImageData) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE,
        new Uint8Array(img.data.buffer));
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    }
    return tex;
  }

  // Шейдер 1: фон с живыми топографическими линиями и флюид-подсветкой
  const bgVS = `#version 300 es
  layout(location = 0) in vec2 a_pos;
  out vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }`;

  // Smooth the accumulated mask separately from the brush physics. Two
  // passes at mask resolution keep the wide pastel edge off the pixel grid.
  const blurFS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  uniform sampler2D u_source;
  uniform vec2 u_step;
  out vec4 outColor;
  void main() {
    float sum = 0., norm = 0.;
    for (int i = -12; i <= 12; ++i) {
      float w = exp(-float(i * i) / 46.);
      sum += w * texture(u_source, v_uv + float(i) * u_step).r;
      norm += w;
    }
    outColor = vec4(vec3(sum / norm), 1.);
  }`;

  function createMaskPass(program, quad) {
    const input = gl.getUniformLocation(program, 'u_source');
    const step = gl.getUniformLocation(program, 'u_step');
    const size = mask.width;
    gl.activeTexture(gl.TEXTURE2);
    const scratch = createTextureFromImage(mask);
    const texture = createTextureFromImage(mask);
    gl.activeTexture(gl.TEXTURE0);
    const buffer = gl.createFramebuffer();
    function pass(from, to, dx, dy) {
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
      gl.uniform2f(step, dx / size, dy / size);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    return () => {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask);
      gl.useProgram(program);
      gl.bindVertexArray(quad);
      gl.uniform1i(input, 2);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.viewport(0, 0, size, size);
      const tight = !!drift?.active;
      pass(texture, scratch, tight ? .68 : 1, 0);
      pass(scratch, texture, 0, tight ? .42 : 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, state.width, state.height);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.activeTexture(gl.TEXTURE0);
    };
  }

  // Continuous field in screen coordinates, shared by the paper, particles and portrait.
  const cursorField = `
  uniform sampler2D u_mask;
  uniform bool u_mouse;
  uniform float u_light;
  uniform vec4 u_bounds;
  uniform vec4 u_trail[${lobes.length}];
  float flow(vec2 uv) {
    if (u_light < .001) return 0.;
    if (u_mouse) return texture(u_mask, uv).r * u_light;
    vec2 p = uv * vec2(u_aspect, 1.) / min(1., u_aspect * 1.55);
    if (any(lessThan(p, u_bounds.xy)) || any(greaterThan(p, u_bounds.zw))) return 0.;
    // Each contribution reaches zero with zero slope, including at a split.
    float field = 0.;
    for (int i = 0; i < ${lobes.length}; ++i) {
      vec4 lobe = u_trail[i];
      vec2 d = p - lobe.xy;
      float w = max(0., 1. - dot(d, d) * lobe.z);
      field += w * w * w * lobe.w;
    }
    return smoothstep(.018, .86, field) * u_light;
  }
  vec3 pastel(float f) {
    vec3 peach = vec3(1., .77, .70);
    vec3 mint = vec3(.79, .96, .84);
    vec3 lilac = vec3(.80, .75, 1.);
    return mix(mix(peach, mint, smoothstep(.04, .36, f)), lilac, smoothstep(.30, .67, f));
  }`;

  const bgFS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  uniform float u_time;
  uniform float u_aspect;
  uniform float u_dark;
  uniform vec4 u_lens;
  ${cursorField}
  out vec4 outColor;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = p * 2.02 + vec2(17.3, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = v_uv;
    vec2 p = vec2((uv.x - 0.5) * u_aspect, uv.y - 0.5);
    float t = u_time * 0.08;

    vec2 maskUv = vec2(uv.x, 1.0 - uv.y);
    vec2 metric = vec2(u_aspect, -1.);
    vec2 d = (maskUv - u_lens.xy) * metric;
    vec2 lag = (u_lens.xy - u_lens.zw) * metric;
    float pull = u_light * exp(-dot(d, d) * 9.);
    vec2 sheet = p - pull * (.72 * d + .28 * lag / (1. + 3. * length(lag)));
    float n = fbm(sheet * 1.65 + vec2(t, -t * .6)) * 7.;
    float contour = abs(fract(n) - .5);
    float width = clamp(fwidth(n), .004, .09);
    float line = 1. - smoothstep(.0, width * 1.22, contour);
    float trail = flow(maskUv);

    // Прозрачная подложка оставляет видимым наборный заголовок под сценой.
    vec3 ink = mix(vec3(.30, .34, .24), vec3(.67, .72, .56), u_dark);
    vec3 glow = mix(pastel(trail), ink, line * .19);
    float halo = exp(-dot(p, p) * 5.);
    outColor = vec4(mix(ink, glow, smoothstep(0., .35, trail)), line * (.038 + .095 * pull) + trail * .26 + halo * .045);
  }`;

  // Шейдер 2: поток 3D-частиц (задний план + 3D-оболочка портрета)
  const projection = `
  uniform float u_aspect, u_yaw, u_pitch, u_portraitScale;
  uniform vec2 u_center;
  vec2 projectFace(vec3 p) {
    vec3 local = vec3(p.x * .75, p.y - .35, p.z - .15);
    float x = local.x * cos(u_yaw) + local.z * sin(u_yaw);
    float z = local.z * cos(u_yaw) - local.x * sin(u_yaw);
    float y = local.y * cos(u_pitch) - z * sin(u_pitch);
    float perspective = 4. / (4. - z * .4);
    return vec2(x / u_aspect, y) * u_portraitScale * perspective + u_center;
  }`;

  const ptVS = `#version 300 es
  precision highp float;
  in vec3 a_pos;      // x, y в пространстве портрета (-1..1), z глубина
  in vec4 a_col;      // rgb, alpha
  in vec3 a_meta;     // size, seed, тип (0 = портрет, 1 = фон, 2 = фотоны)

  uniform float u_time;
  ${projection}
  uniform float u_dark, u_scale;
  uniform float u_particleMix, u_dispersion;
  uniform vec2 u_fade;
  uniform vec3 u_orbit;
  uniform vec2 u_pointerNdc;
  uniform vec2 u_velocity;
  ${cursorField}

  out vec4 v_col;
  out float v_flow;

  void main() {
    float seed = a_meta.y;
    vec3 p = a_pos;

    if (a_meta.z == 1.) {
      // Непрерывный поток слева направо через весь экран на заднем плане
      float speed = 0.055 + seed * 0.085;
      float span = u_aspect * 2.4;
      float xFlow = mod(p.x * u_aspect * 1.2 + u_time * speed + seed * 4.0, span) - span * 0.5;
      float yFlow = p.y + sin(xFlow * 2.4 + u_time * (0.45 + seed * 0.4) + seed * 19.0) * 0.085;

      // Обтекание силуэта портрета и реакция на курсор
      vec2 toPtr = vec2(xFlow, yFlow) - u_pointerNdc;
      float ptrDist = length(toPtr);
      float ptrPush = u_light * exp(-ptrDist * ptrDist * 14.0);
      vec2 wake = normalize(toPtr + vec2(0.001)) * ptrPush * 0.09 + u_velocity * ptrPush * 0.18;

      vec2 clipPos = vec2((xFlow + wake.x) / u_aspect, yFlow + wake.y);
      gl_Position = vec4(clipPos, 0.35 + p.z * 0.2, 1.0);

      float twinkle = 0.65 + 0.35 * sin(u_time * (1.2 + seed * 1.8) + seed * 31.0);
      gl_PointSize = max(1.3, a_meta.x * u_scale * (0.85 + ptrPush * 0.7));

      // На светлом фоне: оливково-графитовые и лаймовые частицы; на тёмном: светящиеся пастельные и лаймовые
      vec3 flowLight = mix(vec3(0.28, 0.31, 0.22), vec3(0.56, 0.68, 0.08), step(0.76, seed));
      vec3 flowDark = mix(vec3(0.88, 0.85, 0.78), vec3(0.82, 1.0, 0.0), step(0.72, seed));
      vec3 rgb = mix(flowLight, flowDark, u_dark);
      v_col = vec4(rgb, a_col.a * twinkle * (0.77 + u_particleMix * 0.18));
      v_flow = 1.0;
    } else {
      bool photon = a_meta.z > 1.5;
      float phase = seed * 62.83;
      float time = u_time * (.75 + seed * .55);
      float gust = sin(p.y * 14. + p.x * 8. - u_time * 1.8);
      vec2 drift = vec2(sin(time + phase), cos(time * 1.3 + phase));
      vec2 wind = vec2(gust, cos(p.x * 13. + u_time * 1.4));
      float fade = 1.;
      float spark = 0.;
      if (photon) {
        // Начало полёта привязано к поверхности. Разный возраст исключает общий всплеск.
        float age = fract(u_time * (.32 + .38 * seed) + phase);
        float travel = age * (1.7 - .7 * age);
        vec2 normal = a_col.xy;
        vec2 tangent = vec2(-normal.y, normal.x);
        float burst = .5 + .5 * sin(29. * p.y + 16. * p.x - u_time * 2.2);
        vec2 jet = normal * a_col.z + tangent * (.087 * gust + .024 * sin(phase));
        p.xy += travel * (jet + vec2(.015, .075) + .023 * drift);
        p.z += travel * (.08 + .24 * seed);
        fade = smoothstep(0., .08, age) * (1. - smoothstep(.32, 1., age));
        fade *= mix(1., .38 + .62 * burst, a_col.w);
        spark = .65 + .35 * sin(time * 4. + phase);
      } else {
        // Часть точек свободно плывёт над плотным слоем, сохраняющим черты лица.
        float freedom = smoothstep(.62, 1., seed) * (1. - .78 * a_col.b);
        p.xy += (.0012 + .012 * freedom) * drift + (.002 + .008 * freedom) * wind;
        p.z += .048 * freedom * sin(time + phase);
      }

      vec2 ndc = projectFace(p);
      vec2 aspect = vec2(u_aspect, 1.);
      vec2 delta = ndc * aspect - u_pointerNdc;
      float radius = length(delta);
      float nearPtr = u_light * exp(-radius * radius * 34.);
      vec2 radial = delta / max(radius, .025);
      vec2 swirl = vec2(-radial.y, radial.x);
      float wave = sin(radius * 39. - u_time * 5.);
      float mobility = photon ? 1.7 : (.10 + seed * .29) * (1. - a_col.b * .8);
      vec2 push = radial * (.014 + .017 * wave) + swirl * .029 + .12 * u_velocity;
      ndc += nearPtr * mobility * (push + drift * .018) / aspect;
      // Волна от волос к плечам. Смещение обратимо и закреплено за каждой точкой.
      float start = .14 * (1. - a_pos.y) + .18 * seed;
      float flight = smoothstep(start, start + .68, u_dispersion);
      float angle = phase + .82 * flight - .035 * u_time;
      vec2 orbit = u_orbit.xy * vec2(cos(angle), sin(angle)) + vec2(0., u_orbit.z);
      float haze = sin(3.14159 * flight);
      ndc = mix(ndc, orbit, flight) + haze * (.22 * drift + .14 * wind) / aspect;
      gl_Position = vec4(ndc, 0., 1.);
      float edge = 1. - smoothstep(u_fade.x, u_fade.y, .5 - .5 * ndc.y);
      edge = mix(edge, 1., smoothstep(0., .45, u_dispersion));
      float release = .08 + .61 * fract(seed * 27.);
      float density = 1. - smoothstep(release, release + .24, u_dispersion);
      if (density <= 0.) {
        gl_Position.x = 3.;
        gl_PointSize = 1.;
        v_col = vec4(0.);
        v_flow = 0.;
        return;
      }

      if (photon) {
        vec3 warm = vec3(1., .59, .32);
        vec3 cool = vec3(.69, .60, 1.);
        vec3 tint = mix(warm, cool, smoothstep(-.25, .25, a_pos.x));
        float energy = clamp(.04 + u_particleMix + nearPtr * 1.3, 0., 1.);
        gl_PointSize = max(5., a_meta.x * u_scale * (.75 + .4 * spark + nearPtr * .45));
        v_col = vec4(tint, edge * fade * energy * (.48 + .52 * spark) * density * (1. - u_dispersion));
        v_flow = 2.;
        return;
      }
      gl_PointSize = max(1.2, a_meta.x * u_scale * (1. + nearPtr * .18));
      vec3 pastel = mix(vec3(1.,.63,.47), vec3(.76,.68,1.), smoothstep(.3,.72,a_col.g));
      float value = a_col.r;
      vec3 luminous = mix(pastel, vec3(1.,.97,.91), value * .76);
      vec3 pigment = mix(vec3(.11,.055,.13), pastel, smoothstep(.18,.96,value));
      float intensity = mix(1. - smoothstep(.14,1.1,value) * .92, pow(value,1.55), u_dark);
      if (a_col.b > .5) {
        intensity = .95;
        pigment = vec3(.30,.17,.34);
      }
      float pulse = .86 + .14 * sin(u_time * 2. + seed * 40.);
      v_col = vec4(mix(pigment, luminous, u_dark), intensity * pulse);
      // Пока видна фотография, у контура остаётся лишь тёплая полупрозрачная пыль.
      float reflected = flow(vec2(.5 + .5 * ndc.x, .5 - .5 * ndc.y));
      float surface = max(smoothstep(0., .3, u_particleMix), max(nearPtr, smoothstep(.08, .85, reflected)));
      v_col.rgb = mix(vec3(.64, .52, .40), v_col.rgb, surface);
      v_col.a *= mix(.065 * a_col.a, 1., surface);
      if (flight > 0.) {
        float shine = .5 + .5 * sin(phase + u_time * 4.);
        gl_PointSize *= 1. + haze * (.35 + .9 * shine);
        v_col.rgb = mix(v_col.rgb, mix(vec3(.81,1.,.36),vec3(1.,.97,.86),shine), flight);
        v_col.a = mix(v_col.a, .14 + shine * .32, flight) * (1. - smoothstep(.67,1.,u_dispersion));
      }
      v_col.a *= edge * density * (1. - .64 * haze);
      v_flow = 0.0;
    }
  }`;

  const ptFS = `#version 300 es
  precision highp float;
  in vec4 v_col;
  in float v_flow;
  uniform float u_dark;
  out vec4 outColor;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    if (r > 1.0) discard;
    if (v_flow > 1.5) {
      float core = exp(-r * r * 68.);
      float halo = exp(-r * r * 4.8);
      vec3 tint = mix(v_col.rgb * .87, v_col.rgb, u_dark);
      vec3 light = mix(tint, vec3(1.), smoothstep(.27, .94, core));
      float energy = v_col.a * (core + halo * .28);
      outColor = vec4(light * energy, energy * (1. - u_dark));
      return;
    }
    float soft = exp(-r * r * (v_flow > 0.5 ? 3.2 : 1.65));
    outColor = vec4(v_col.rgb, v_col.a * soft * (1. - smoothstep(.72, 1., r)));
  }`;

  // Шейдер 3: лёгкая 2.5D/3D-модель портрета на переднем плане с картой глубины и флюид-маской
  const meshVS = `#version 300 es
  precision highp float;
  in vec2 a_uv;
  uniform sampler2D u_depth;
  ${projection}
  uniform float u_depthScale;
  out vec2 v_uv;
  out vec2 v_screenUv;
  out float v_depth;

  void main() {
    v_uv = a_uv;
    float d = texture(u_depth, a_uv).r;
    v_depth = d;

    // Координаты модели (ширина 3:4)
    float lx = (a_uv.x - 0.5) * 2.0;
    float ly = (0.5 - a_uv.y) * 2.0;
    float lz = d * u_depthScale;

    vec2 ndc = projectFace(vec3(lx, ly, lz));
    v_screenUv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    gl_Position = vec4(ndc, 0., 1.0);
  }`;

  const meshFS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  in vec2 v_screenUv;
  in float v_depth;

  uniform sampler2D u_photo;
  uniform vec2 u_fade;
  uniform sampler2D u_depth;
  uniform float u_aspect, u_time;
  uniform float u_particleMix;
  uniform float u_dark;
  uniform vec2 u_pointer;
  ${cursorField}

  out vec4 outColor;

  void main() {
    vec4 tex = texture(u_photo, v_uv);
    if (tex.a < 0.04) discard;

    // Нормаль по карте глубины для живого 3D-освещения и ободка света (сглаженный шаг без ступенек)
    vec2 px = vec2(2.8 / 525.0, 2.8 / 700.0);
    float dL = texture(u_depth, v_uv - vec2(px.x, 0.0)).r;
    float dR = texture(u_depth, v_uv + vec2(px.x, 0.0)).r;
    float dU = texture(u_depth, v_uv - vec2(0.0, px.y)).r;
    float dD = texture(u_depth, v_uv + vec2(0.0, px.y)).r;
    vec3 normal = normalize(vec3((dL - dR) * 1.9, (dD - dU) * 1.9, 0.45));

    vec3 lightDir = normalize(vec3((u_pointer.x - 0.5) * 1.4, (0.45 - u_pointer.y) * 1.4, 1.0));
    float ndl = max(dot(normal, lightDir), 0.0);
    float rim = max(1.0 - max(normal.z, 0.0), 0.0);
    float fresnel = rim * rim;

    vec3 color = tex.rgb * (0.93 + ndl * 0.14);
    vec3 rimCol = mix(vec3(0.84, 0.92, 0.45), vec3(0.82, 1.0, 0.0), u_dark);
    color += rimCol * fresnel * 0.14;

    // Маска света и деликатное проявление светового слоя
    float maskVal = flow(v_screenUv);
    float sweep = smoothstep(v_uv.y - .28, v_uv.y + .28, u_particleMix * 1.42 - .21);
    float band = smoothstep(.0, .21, maskVal) * (1. - smoothstep(.55, 1., maskVal));
    color = mix(color, pastel(maskVal), band * .52 * (1. - u_particleMix));
    float maskFade = max(smoothstep(.06, .94, sweep), .98 * smoothstep(.28, .96, maskVal));
    float edge = 1. - smoothstep(u_fade.x, u_fade.y, v_screenUv.y);
    float finalAlpha = tex.a * (1.0 - maskFade) * edge;
    if (finalAlpha < 0.015) discard;

    outColor = vec4(color, finalAlpha);
  }`;

  // Генерация вершин 2.5D-сетки (180 x 240 треугольников)
  function buildMeshGeometry(cols, rows) {
    const uvs = [];
    const indices = [];
    for (let y = 0; y <= rows; y++) {
      for (let x = 0; x <= cols; x++) {
        uvs.push(x / cols, y / rows);
      }
    }
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * (cols + 1) + x;
        indices.push(i, i + 1, i + cols + 1);
        indices.push(i + 1, i + cols + 2, i + cols + 1);
      }
    }
    return {
      uvs: new Float32Array(uvs),
      indices: new Uint16Array(indices),
    };
  }

  // Сэмплирование портрета, карты глубины и светового потока
  async function prepareParticles() {
    const urls = ['particles-dark.webp', 'portrait-depth.png', 'portrait-front.webp']
      .map(file => new URL('./assets/' + file, document.baseURI).href);
    if (scriptURL && window.Worker && window.createImageBitmap && window.OffscreenCanvas) {
      let worker;
      try {
        worker = new Worker(scriptURL);
        const result = await new Promise((resolve, reject) => {
          worker.onmessage = e => resolve(e.data);
          worker.onerror = worker.onmessageerror = reject;
          worker.postMessage(urls);
        });
        if (result) return result;
      } catch {
        // Fall back to the same algorithm when worker canvas is unavailable.
      } finally {
        worker?.terminate();
      }
    }
    const images = await Promise.all(urls.map(loadImage));
    return { ...buildParticleBuffers(...images), depthTexture: images[1], photoTexture: images[2] };
  }

  function buildParticleBuffers(particlesImg, depthImg, frontImg) {
    const sw = 720;
    const sh = 960;
    const makeCanvas = () => typeof document === 'undefined'
      ? new OffscreenCanvas(sw, sh) : document.createElement('canvas');
    const c1 = makeCanvas();
    c1.width = sw;
    c1.height = sh;
    const ctx1 = c1.getContext('2d', { willReadFrequently: true });
    ctx1.drawImage(particlesImg, 0, 0, sw, sh);
    const pData = ctx1.getImageData(0, 0, sw, sh).data;

    const c2 = makeCanvas();
    c2.width = sw;
    c2.height = sh;
    const ctx2 = c2.getContext('2d', { willReadFrequently: true });
    ctx2.drawImage(depthImg, 0, 0, sw, sh);
    const dData = ctx2.getImageData(0, 0, sw, sh).data;

    let seed = 421973;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const pos = [];
    const col = [];
    const meta = [];

    // 1. Фоновый поток частиц (1 900 частиц по всей сцене)
    for (let i = 0; i < 1900; i++) {
      const fx = rand() * 2.0 - 1.0;
      const fy = rand() * 2.0 - 1.0;
      const fz = rand() * 2.0 - 1.0;
      pos.push(fx, fy, fz);
      col.push(1.0, 1.0, 1.0, 0.25 + rand() * 0.55);
      meta.push(1.4 + rand() * 2.4, rand(), 1.0);
    }

    const backgroundCount = pos.length / 3;
    // Register the light study to the original hairline, glasses and chin.
    ctx1.clearRect(0, 0, sw, sh);
    ctx1.drawImage(frontImg, 0, 0, sw, sh);
    const face = ctx1.getImageData(0, 0, sw, sh).data;
    // Тень у переносицы в правой линзе такая же тёмная, как сама оправа.
    // Ограничиваем подсветку узким контуром в координатах фотографии 720 × 960.
    ctx1.clearRect(0, 0, sw, sh);
    const rightRim = new Path2D(
      'M360 280 L393 277 Q434 274 465 278 Q482 281 482 302 ' +
      'C481 335 472 357 453 360 Q429 364 403 359 ' +
      'C387 357 374 309 375 294 Q376 283 393 277 M360 293 Q370 290 375 298'
    );
    ctx1.lineWidth = 5;
    ctx1.stroke(rightRim);
    // Recover only washed-out parts of the left rim, using the existing face samples.
    // Keep the density and random sequence identical everywhere else.
    ctx1.lineWidth = 4;
    ctx1.stroke(new Path2D(
      'M236 301 Q236 293 253 279 Q258 276 326 277 ' +
      'M236 301 C244 350 248 361 281 361 Q319 364 325 355 Q336 344 347 303'
    ));
    const frameMask = ctx1.getImageData(0, 0, sw, sh).data;
    // У перемычки блик слева и тень справа. Берём весь силуэт между линзами
    // независимо от яркости фото, сохраняя исходную выборку точек портрета.
    const bridge = new Path2D(
      'M329 277 Q361 279 391 277 L391 280 ' +
      'Q379 282 377 297 L371 299 Q369 293 365 293 L356 293 ' +
      'Q352 293 351 300 L346 300 Q345 282 329 280 Z'
    );
    const rimDensity = .69;
    const faceDensity = .54;
    // У реже расставленных точек внутри перемычки выравниваем площадь покрытия.
    const bridgeScale = Math.sqrt(rimDensity / faceDensity);
    for (let y = 0; y < sh; y++) {
      const sy = Math.round(y * 1.194);
      if (sy >= sh) break;
      for (let x = 0; x < sw; x++) {
        const idx = (y * sw + x) * 4;
        if (face[idx + 3] < 100) continue;
        const sx = clamp(Math.round(sw * .5 + (x - sw * .5) * 1.095), 0, sw - 1);
        const src = (sy * sw + sx) * 4;
        const tone = (face[idx] + 2 * face[idx + 1] + face[idx + 2]) / 1020;
        const light = (pData[src] + pData[src + 1] + pData[src + 2]) / 765;
        const lensX = Math.abs(x - 360);
        const onFrame = x >= 360 && x < 485
          ? frameMask[idx + 3] > 100
          : y < 296 || y > 339 || lensX < 39 || lensX > 107;
        const darkRim = y > 271 && y < 366 && tone < .22 && onFrame;
        if (rand() > (darkRim ? rimDensity : faceDensity)) continue;
        const bridgeFill = !darkRim && y >= 277 && y < 300 && x >= 329 && x < 391 &&
          ctx1.isPointInPath(bridge, x + .5, y + .5);
        const leftHighlight = x < 348 && y > 273 && y < 365 && frameMask[idx + 3] > 115;
        const rim = darkRim || bridgeFill || leftHighlight;
        const value = rim ? .98 : clamp(.41 * light + .92 * tone - .065, .04, 1);
        const px = (x + rand() - .5) / sw;
        const py = (y + rand() - .5) / sh;
        pos.push(px * 2 - 1, 1 - py * 2, dData[idx] / 850 + rand() * .009);
        col.push(value, px, rim ? 1 : 0, face[idx + 3] / 255);
        const size = (rim ? 1.4 : 1.74) + rand() * 1.05;
        meta.push(bridgeFill ? size * bridgeScale : size, rand(), 0);
      }
    }

    // Светящиеся точки разлетаются по нормали к альфа-контуру исходного портрета.
    const surfaceCount = pos.length / 3;
    const alpha = (x, y) => face[(y * sw + x) * 4 + 3];
    for (let y = 5; y < sh - 5; y += 2) {
      for (let x = 5; x < sw - 5; x += 2) {
        if (alpha(x, y) < 128) continue;
        const dx = alpha(x - 5, y) - alpha(x + 5, y);
        const dy = alpha(x, y + 5) - alpha(x, y - 5);
        const length = Math.hypot(dx, dy);
        const edge = length > 110;
        if (!edge && rand() > .065) continue;
        const index = (y * sw + x) * 4;
        const copies = edge ? 2 : 1;
        for (let i = 0; i < copies; i++) {
          const angle = rand() * Math.PI * 2;
          const nx = edge ? dx / length : Math.cos(angle);
          const ny = edge ? dy / length : Math.sin(angle);
          const distance = edge ? .035 + .34 * rand() ** 2 : .025 + .05 * rand();
          pos.push(x / sw * 2 - 1, 1 - y / sh * 2, dData[index] / 850);
          col.push(nx, ny, distance, edge ? 1 : 0);
          meta.push((edge ? 7 : 6) + 12 * rand() ** 3, rand(), 2);
        }
      }
    }

    // Sample the same alpha boundary used to place the particles. Exclude
    // the neck below the ears, where the jaw has no transparent background.
    const edges = [];
    for (let y = 90; y < 400; y += 2) {
      let left = 185, right = 535;
      while (left < right && alpha(left, y) < 128) left++;
      while (right > left && alpha(right, y) < 128) right--;
      if (right - left > 12) edges.push([left, right, y]);
    }
    return {
      backgroundCount, surfaceCount, edges,
      depth: dData,
      pos: new Float32Array(pos),
      col: new Float32Array(col),
      meta: new Float32Array(meta),
      count: pos.length / 3,
    };
  }

  // Coordinates in the 360 x 480 frontal portrait, with depth sampled from the mesh.
  async function buildDraft(depth, edges) {
    let slice = performance.now();
    const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const nodes = [];
    function vertex(x, y, z) {
      const index = 4 * (Math.round(y * 2) * 720 + Math.round(x * 2));
      return [x / 180 - 1, 1 - y / 240, z ?? depth[index] / 850];
    }
    function line(a, b, weight) {
      nodes.push(...a, weight, ...b, weight);
    }
    async function trace(path, weight = 1, scale = 1) {
      guide.setAttribute('d', path);
      const length = guide.getTotalLength();
      const segments = Math.ceil(length * scale / 2);
      let prev;
      for (let i = 0; i <= segments; i++) {
        if (i % 16 === 0 && performance.now() - slice > 8) {
          await yieldTask();
          slice = performance.now();
        }
        const { x, y } = guide.getPointAtLength(length * i / segments);
        const point = vertex(x * scale, y * scale);
        if (prev) line(prev, point, weight);
        prev = point;
      }
    }
    // Smooth stray hairs along the edge without rounding off the ears.
    const [leftEar, rightEar, earY] = edges[edges.length - 1];
    const crown = (edges[0][0] + edges[0][1]) / 4;
    const top = (edges[0][2] - 1) / 2;
    const sections = [[crown, crown, top]];
    for (let i = 0; i < edges.length; i++) {
      const radius = Math.min(edges[i][2] < 240 ? 5 : 2, i, edges.length - 1 - i);
      const row = [0, 0, edges[i][2] / 2];
      for (let k = -radius; k <= radius; k++) {
        row[0] += edges[i + k][0] / (4 * radius + 2);
        row[1] += edges[i + k][1] / (4 * radius + 2);
      }
      const prev = sections.at(-1);
      for (const side of [0, 1]) line(vertex(prev[side], prev[2]), vertex(row[side], row[2]), 1.4);
      sections.push(row);
    }

    // Cross sections follow the alpha silhouette, then the jaw below the ears.
    // The front samples the relief. The dimmer rear arcs turn behind the temples.
    const rings = sections.filter((_row, i) => i && (i % 7 === 1 || i === sections.length - 1));
    rings.push([120,242,207], [122,240,215], [125,237,223], [129,233,231],
      [134,228,239], [141,222,247], [148,215,254], [158,204,261], [169,193,266], [181,181,267]);
    const cols = 26;
    let previous = [vertex(crown, top)];
    for (const [left, right, y] of rings) {
      const row = [];
      const width = (right - left) / 2;
      for (let i = 0; i <= cols; i++) {
        const angle = Math.PI * i / cols;
        const x = left + width * (1 - Math.cos(angle));
        const bow = Math.sin(angle) * width / 74;
        const point = vertex(x, y + bow * (y - 156) * .065);
        row.push(point);
        if (i) line(row[i - 1], point, .46);
        line(previous[i] || previous[0], point, .42);
        if (i && previous.length > 1) {
          if (i <= cols / 2) line(previous[i - 1], point, .32);
          else line(previous[i], row[i - 1], .32);
        }
      }
      let back = row[cols];
      for (let i = 1; i < cols; i++) {
        const angle = Math.PI * i / cols;
        const sin = Math.sin(angle);
        const z = lerp(row[cols][2], row[0][2], i / cols) - .38 * sin * width / 74;
        const point = vertex(left + width * (1 + Math.cos(angle)), y - 5 * sin, z);
        row.push(point);
        line(back, point, .20);
        if (previous.length > 1) line(previous[cols + i], point, .16);
        back = point;
      }
      line(back, row[0], .20);
      previous = row;
    }
    await trace(`M${leftEar/2} ${earY/2} L119 199 C121 222 127 239 147 254 Q165 269 181 267 Q199 269 216 254 C236 238 242 222 243 201 Q247 203 ${rightEar/2} ${earY/2}`, 1.45);
    await trace('M109 159 Q114 152 116 165 L118 192 Q116 183 111 180', .68);
    await trace('M253 159 Q247 154 246 167 L245 192 Q248 183 251 180', .68);
    await trace('M109 149 Q113 110 139 87 C165 90 207 87 231 110 Q249 119 251 147', .75);
    await trace('M116 147 Q121 138 130 138 L166 138 Q178 138 174 152 L166 172 Q162 182 151 181 L134 180 Q119 179 116 147 Z', 1.38);
    await trace('M188 141 Q196 137 232 139 Q243 140 241 151 C239 175 235 181 222 181 L205 180 Q194 180 188 151 Z', 1.38);
    await trace('M165 139 L196 139', 1.25);
    await trace('M174 149 Q181 143 188 149', 1.25);
    await trace('M172 162 Q171 179 162 193 Q158 201 171 201 Q180 207 189 201 Q201 201 196 193 L189 163', .9);
    return new Float32Array(nodes);
  }

  const draftVS = `#version 300 es
  precision highp float;
  in vec3 a_pos;
  in float a_weight;
  uniform float u_visibility;
  out float v_weight, v_height;
  ${projection}
  ${cursorField}
  void main() {
    vec2 ndc = projectFace(a_pos);
    float lit = flow(vec2(.5 + .5 * ndc.x, .5 - .5 * ndc.y));
    v_weight = a_weight * u_visibility * (1. - smoothstep(.12, .88, lit));
    v_height = (.8 - a_pos.y) / .92;
    gl_Position = vec4(ndc, 0., 1.);
  }`;
  const draftFS = `#version 300 es
  precision highp float;
  in float v_weight, v_height;
  uniform float u_dark, u_time;
  out vec4 outColor;
  void main() {
    // All edges share one descending front, irrespective of vertex order.
    float age = u_time - .75 * v_height;
    float head = smoothstep(0., .028, age);
    float tail = 1. - smoothstep(.075, .26, age);
    float ghost = .18 * (1. - smoothstep(.35, .97, u_time));
    vec3 ink = mix(vec3(.12,.14,.16), vec3(.87,.91,.94), u_dark);
    outColor = vec4(ink, 0.5 * min(.82, v_weight * head * (.64 * tail + ghost)));
  }`;

  function setupTilt(signal) {
    const tilt = { x: 0, y: 0, enabled: false, ready: false };
    const sensor = window.DeviceOrientationEvent;
    if (!navigator.maxTouchPoints) return tilt;

    const button = document.getElementById('toggle-tilt');
    const status = document.querySelector('.tilt-status');
    const rad = Math.PI / 180;
    let origin, timeout, messageTimer, automatic = false;
    function orient({ alpha, beta, gamma }) {
      if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      const screenAngle = (screen.orientation?.angle ?? window.orientation ?? 0) * rad;
      const b = beta * rad, g = gamma * rad;
      const a = Number.isFinite(alpha) ? alpha * rad : 0;
      if (!origin || origin.screenAngle !== screenAngle) {
        clearTimeout(timeout);
        if (automatic) {
          tilt.enabled = true;
          button.setAttribute('aria-pressed', 'true');
        }
        tilt.ready = true;
        origin = { a, b, g, screenAngle };
        tilt.x = tilt.y = 0;
        return;
      }

      // Project the screen normal onto the initial phone axes, even across 0°/360°.
      const da = a - origin.a;
      const x = Math.cos(da) * Math.sin(g) + Math.sin(da) * Math.sin(b) * Math.cos(g);
      const y = Math.sin(da) * Math.sin(g) - Math.cos(da) * Math.sin(b) * Math.cos(g);
      const z = Math.cos(b) * Math.cos(g);
      const dx = x * Math.cos(origin.g) + (y * Math.sin(origin.b) - z * Math.cos(origin.b)) * Math.sin(origin.g);
      const dy = y * Math.cos(origin.b) + z * Math.sin(origin.b);
      tilt.x = Math.tanh(4.5 * (dx * Math.cos(screenAngle) - dy * Math.sin(screenAngle)));
      tilt.y = -Math.tanh(4.5 * (dx * Math.sin(screenAngle) + dy * Math.cos(screenAngle)));
    }

    function listen() {
      window.removeEventListener('deviceorientation', orient);
      clearTimeout(timeout);
      origin = null;
      tilt.ready = false;
      tilt.x = tilt.y = 0;
      if ((automatic || tilt.enabled) && !document.hidden && hero.classList.contains('has-webgl')) {
        window.addEventListener('deviceorientation', orient);
        timeout = setTimeout(() => {
          if (!automatic) return unavailable();
          automatic = false;
          enable(false);
        }, 3000);
      }
    }

    function enable(on) {
      tilt.enabled = on;
      button.setAttribute('aria-pressed', String(on));
      listen();
    }

    function unavailable(reason = 'Message') {
      if (signal.aborted) return;
      enable(false);
      status.dataset.reason = reason;
      status.textContent = status.dataset[document.documentElement.lang + reason];
      messageTimer = setTimeout(() => { status.textContent = ''; }, 4000);
    }

    // Never open a permission prompt on load. A missing sensor falls back silently.
    function autoTilt() {
      if (phone.matches && window.isSecureContext && sensor && !reduceMotion) {
        automatic = true;
        listen();
      }
    }
    window.addEventListener('hero-ready', autoTilt, { once: true, signal });

    async function toggleTilt() {
      automatic = false;
      const wasEnabled = tilt.enabled;
      enable(false);
      clearTimeout(messageTimer);
      status.textContent = '';
      const menu = document.querySelector('.menu-toggle');
      if (menu.getAttribute('aria-expanded') === 'true') {
        menu.click();
        menu.focus({ preventScroll: true });
      }
      if (wasEnabled) return;
      if (!window.isSecureContext) return unavailable('Https');
      if (!sensor) return unavailable();
      button.disabled = true;
      try {
        if (sensor.requestPermission && await sensor.requestPermission() !== 'granted') return unavailable('Denied');
        if (!signal.aborted && !reduceMotion && !gl.isContextLost()) enable(true);
      } catch {
        unavailable();
      } finally {
        button.disabled = false;
      }
    }
    button.addEventListener('click', toggleTilt, { signal });
    function syncMotion() {
      button.hidden = reduceMotion;
      if (button.hidden) {
        automatic = false;
        enable(false);
      } else if (hero.classList.contains('has-webgl')) autoTilt();
    }
    syncMotion();
    reducedMotion.addEventListener('change', syncMotion, { signal });
    document.addEventListener('visibilitychange', listen, { signal });
    signal.addEventListener('abort', () => {
      automatic = false;
      enable(false);
      button.hidden = true;
      clearTimeout(messageTimer);
      status.textContent = '';
    }, { once: true });
    return tilt;
  }

  function yieldTask() {
    return window.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
  }

  async function init() {
    try {
      const particles = prepareParticles().catch(() => null);
      const parallel = gl.getExtension('KHR_parallel_shader_compile');
      const bgProg = createProgram(bgVS, bgFS);
      await yieldTask();
      const ptProg = createProgram(ptVS, ptFS);
      await yieldTask();
      const meshProg = createProgram(meshVS, meshFS);

      await yieldTask();
      const draftProg = createProgram(draftVS, draftFS);
      await yieldTask();
      const blurProg = createProgram(bgVS, blurFS);
      const programs = [bgProg, ptProg, meshProg, draftProg, blurProg];
      if (parallel) {
        while (!gl.isContextLost() && programs.some(p => !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) {
          await new Promise(requestAnimationFrame);
        }
      }
      for (const program of programs) {
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(program) || 'Program link error');
        }
      }

      // Текстуры
      const ptData = await particles;
      if (!ptData) throw new Error('Portrait texture unavailable');
      await yieldTask();
      const photoTex = createTextureFromImage(ptData.photoTexture);
      await yieldTask();
      const depthTex = createTextureFromImage(ptData.depthTexture);


      // Буфер фона
      const bgVao = gl.createVertexArray();
      gl.bindVertexArray(bgVao);
      const bgBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const bgPosLoc = gl.getAttribLocation(bgProg, 'a_pos');
      gl.enableVertexAttribArray(bgPosLoc);
      gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 0, 0);

      // Буферы частиц
      const draft = await buildDraft(ptData.depth, ptData.edges);
      const { count, surfaceCount, backgroundCount } = ptData;
      const draftCount = draft.length / 4;
      await yieldTask();
      const ptVao = gl.createVertexArray();
      gl.bindVertexArray(ptVao);

      const bindVecBuf = (prog, attrName, data, size) => {
        const loc = gl.getAttribLocation(prog, attrName);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      bindVecBuf(ptProg, 'a_pos', ptData.pos, 3);
      await yieldTask();
      bindVecBuf(ptProg, 'a_col', ptData.col, 4);
      await yieldTask();
      bindVecBuf(ptProg, 'a_meta', ptData.meta, 3);

      // Объёмный чертёж портрета
      await yieldTask();
      const draftVao = gl.createVertexArray();
      gl.bindVertexArray(draftVao);
      const draftBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, draftBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, draft, gl.STATIC_DRAW);
      for (const [attr, offset] of [['a_pos', 0], ['a_weight', 12]]) {
        const location = gl.getAttribLocation(draftProg, attr);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, offset ? 1 : 3, gl.FLOAT, false, 16, offset);
      }

      // Mesh
      await yieldTask();
      const meshGeo = buildMeshGeometry(180, 240);
      const meshVao = gl.createVertexArray();
      gl.bindVertexArray(meshVao);
      bindVecBuf(meshProg, 'a_uv', meshGeo.uvs, 2);
      const meshIdxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, meshGeo.indices, gl.STATIC_DRAW);

      // Uniforms
      const getU = (prog, names) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(prog, n)]));
      const uploadMask = createMaskPass(blurProg, bgVao);
      const lightUniforms = ['u_mouse', 'u_mask', 'u_light', 'u_bounds', 'u_trail'];
      const bgU = getU(bgProg, ['u_time', 'u_aspect', 'u_dark', 'u_lens', ...lightUniforms]);
      const ptU = getU(ptProg, [
        'u_time', 'u_aspect', 'u_yaw', 'u_pitch', 'u_dark',
        'u_scale', 'u_center', 'u_portraitScale', 'u_particleMix',
        'u_pointerNdc', 'u_velocity', ...lightUniforms, 'u_dispersion', 'u_fade', 'u_orbit',
      ]);
      const draftU = getU(draftProg, ['u_time','u_aspect','u_yaw','u_pitch', ...lightUniforms,
        'u_center','u_portraitScale','u_dark','u_visibility']);
      const meshU = getU(meshProg, [
        'u_photo', 'u_depth', 'u_time', ...lightUniforms, 'u_aspect', 'u_yaw', 'u_pitch',
        'u_depthScale', 'u_center', 'u_portraitScale', 'u_particleMix',
        'u_dark', 'u_pointer', 'u_fade',
      ]);

      const stage = hero.querySelector('.hero-stage');
      let visible = true;
      const fallback = hero.querySelector('.hero-fallback');
      let fadeStart, fadeEnd;
      let orbit = [.74, .47, -.04];
      let centerY = 0;
      let portraitScale = 1;
      function resize() {
        const width = stage.clientWidth || 1;
        const height = stage.clientHeight || 1;
        // Проецируем центр модели (32,5% высоты фото) в координаты WebGL без влияния transform: scale.
        const style = getComputedStyle(stage);
        fadeStart = Number(style.getPropertyValue('--fade-start')) || 1;
        fadeEnd = Number(style.getPropertyValue('--fade-end')) || 1.1;
        portraitScale = fallback.offsetHeight / height;
        centerY = 1 - 2 * fallback.offsetTop / height - .65 * portraitScale;
        state.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
        state.width = Math.max(1, Math.round(width * state.dpr));
        state.height = Math.max(1, Math.round(height * state.dpr));
        if (canvas.width === state.width && canvas.height === state.height) return wake();
        canvas.width = state.width;
        canvas.height = state.height;
        gl.viewport(0, 0, state.width, state.height);
        wake();
      }

      const observer = new ResizeObserver(resize);
      observer.observe(stage);
      const visibility = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting && entry.intersectionRatio >= .26;
        if (visible) wake();
        else clearTrail();
      }, { threshold: .26 });
      visibility.observe(stage);
      resize();

      let ready = false;
      const lifetime = new AbortController();
      const { signal } = lifetime;
      const tilt = setupTilt(signal);
      let viewX = 0, viewY = 0, sweepStart;

      function render(now) {
        state.rafId = 0;
        const dt = state.lastTime ? Math.min((now - state.lastTime) * 0.001, 0.05) : 0.016;
        if (!state.lastTime) sweepStart = idleSince = now;
        state.lastTime = now;
        const t = reduceMotion ? 0 : now * 0.001;

        const smooth = reduceMotion ? 1 : 1 - Math.exp(-dt * 11);
        state.pointerX = lerp(state.pointerX, state.targetX, smooth);
        state.pointerY = lerp(state.pointerY, state.targetY, smooth);
        const aspect = state.width / state.height;
        const drag = Math.exp(-dt * 6);
        state.vx *= drag;
        state.vy *= drag;
        const progress = reduceMotion ? 0 : state.progress;
        const phase = clamp((progress - .025) / .395, 0, 1);
        const sweep = phase * phase * (3 - 2 * phase);
        state.particleMix = Math.max(sweep, lerp(state.particleMix, 0, smooth));
        const darkness = Math.max(state.darkMode, state.void);
        state.darkMix = lerp(state.darkMix, darkness, smooth);

        const floatY = reduceMotion ? 0 : .012 * Math.sin(t * 1.08) * (1 - progress);

        // Keep the photo at its original size. The drawing and light share one projection.
        const lightScale = portraitScale;
        const scale = state.height * portraitScale / 800;
        const ease = reduceMotion ? 1 : 1 - Math.exp(-dt * 8);
        // Move the entire portrait in depth until a real orientation sample arrives.
        const fallback = phone.matches && !tilt.ready && !reduceMotion && !state.hovering;
        const autoX = fallback ? .46 * Math.sin(t * .93) * (1 - progress) : 0;
        const autoY = fallback ? .32 * Math.sin(t * .71) * (1 - progress) : 0;
        viewX = lerp(viewX, tilt.ready ? tilt.x : autoX, ease);
        viewY = lerp(viewY, tilt.ready ? tilt.y : autoY, ease);
        // Keep the photo, drafting strokes and particles together against the fixed lettering.
        const turn = (state.pointerX - .5) * .18;
        const nod = (state.pointerY - .42) * .09;
        const yaw = reduceMotion ? 0 : viewX * .14 + (tilt.ready ? 0 : turn + Math.sin(progress * Math.PI * 2) * .06);
        const pitch = reduceMotion ? 0 : viewY * .105 + (tilt.ready ? 0 : nod);
        const faceX = viewX * Math.min(.072, .04 / aspect);
        const faceY = centerY + floatY - viewY * .024;
        updateDrift(now, faceX, faceY, lightScale, aspect);
        const pointerActive = state.hovering && (!desktopIdle() || now - idleSince < 1200);
        const hover = reduceMotion ? 0 : drift ? drift.power : pointerActive ? 1 : 0;
        const fade = drift && !drift.active ? 2.5 : pointerActive ? 7 : 3.2;
        state.hover = lerp(state.hover, hover, reduceMotion ? 1 : 1 - Math.exp(-dt * fade));
        updateTrail(t, dt, aspect);
        if (paintTrail(dt) || maskCleared) {
          maskCleared = false;
          uploadMask();
        }
        updateText(dt);
        const ptrNdcX = (lightX * 2.0 - 1.0) * aspect;
        const ptrNdcY = 1.0 - lightY * 2.0;

        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        // 1. Фон с топографическими линиями
        gl.useProgram(bgProg);
        gl.bindVertexArray(bgVao);
        gl.uniform1f(bgU.u_time, t);
        gl.uniform1f(bgU.u_aspect, aspect);
        gl.uniform1f(bgU.u_dark, state.darkMix);
        gl.uniform4f(bgU.u_lens, lightX, lightY, spring.x, spring.y);
        bindTrail(bgU);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // 2. Поток 3D-частиц (фон + портретная оболочка)
        gl.useProgram(ptProg);
        gl.bindVertexArray(ptVao);
        gl.uniform1f(ptU.u_time, t);
        gl.uniform1f(ptU.u_aspect, aspect);
        gl.uniform1f(ptU.u_yaw, yaw);
        gl.uniform1f(ptU.u_pitch, pitch);
        gl.uniform1f(ptU.u_dark, state.darkMix);
        gl.uniform1f(ptU.u_scale, scale);
        gl.uniform2f(ptU.u_center, faceX, faceY);
        gl.uniform1f(ptU.u_portraitScale, lightScale);
        gl.uniform1f(ptU.u_particleMix, state.particleMix);
        gl.uniform2f(ptU.u_pointerNdc, ptrNdcX, ptrNdcY);
        gl.uniform2f(ptU.u_velocity, state.vx, state.vy);
        gl.uniform2f(ptU.u_fade, fadeStart, fadeEnd);
        gl.uniform3fv(ptU.u_orbit, orbit);
        bindTrail(ptU);
        gl.uniform1f(ptU.u_dispersion, clamp((progress - .34) / .66, 0, 1));
        gl.drawArrays(gl.POINTS, 0, progress >= 1 ? backgroundCount : surfaceCount);
        if (progress < 1 && !reduceMotion && (state.particleMix > .001 || state.hover > .001)) {
          // На светлой бумаге нужен цветной ореол, в темноте свет суммируется.
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.drawArrays(gl.POINTS, surfaceCount, count - surfaceCount);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }

        // 3. Передний 2.5D-меш портрета
        if (state.particleMix < 0.99) {
          gl.useProgram(meshProg);
          gl.bindVertexArray(meshVao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, photoTex);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, depthTex);
          gl.uniform2f(meshU.u_fade, fadeStart, fadeEnd);
          gl.uniform1f(meshU.u_time, t);
          gl.uniform1i(meshU.u_photo, 0);
          gl.uniform1i(meshU.u_depth, 1);
          bindTrail(meshU);
          gl.uniform1f(meshU.u_aspect, aspect);
          gl.uniform1f(meshU.u_yaw, yaw);
          gl.uniform1f(meshU.u_pitch, pitch);
          gl.uniform1f(meshU.u_depthScale, 0.30);
          gl.uniform2f(meshU.u_center, faceX, faceY);
          gl.uniform1f(meshU.u_portraitScale, portraitScale);
          gl.uniform1f(meshU.u_particleMix, state.particleMix);
          gl.uniform1f(meshU.u_dark, state.darkMix);
          gl.uniform2f(meshU.u_pointer, state.pointerX, state.pointerY);

          gl.drawElements(gl.TRIANGLES, meshGeo.indices.length, gl.UNSIGNED_SHORT, 0);
        }

        if (!reduceMotion && state.particleMix < .999) {
          gl.useProgram(draftProg);
          gl.bindVertexArray(draftVao);
          gl.uniform1f(draftU.u_time, ((now - sweepStart) % 2000) / 2000);
          gl.uniform1f(draftU.u_aspect, aspect);
          gl.uniform1f(draftU.u_yaw, yaw);
          gl.uniform1f(draftU.u_pitch, pitch);
          gl.uniform2f(draftU.u_center, faceX, faceY);
          gl.uniform1f(draftU.u_portraitScale, lightScale);
          bindTrail(draftU);
          gl.uniform1f(draftU.u_dark, state.darkMix);
          gl.uniform1f(draftU.u_visibility, 1 - state.particleMix);
          gl.drawArrays(gl.LINES, 0, draftCount);
        }

        if (!ready && !gl.isContextLost()) {
          ready = true;
          hero.classList.add('has-webgl');
          hero.dataset.renderer = 'webgl2';
          window.dispatchEvent(new Event('hero-ready'));
        }
        if (visible && !document.hidden && !reduceMotion && !gl.isContextLost()) {
          state.rafId = requestAnimationFrame(render);
        }
      }

      function wake() {
        if (visible && !state.rafId && !document.hidden && !gl.isContextLost()) {
          state.rafId = requestAnimationFrame(render);
        }
      }

      const touchEvents = 'ontouchstart' in window;
      function disturb(e) {
        if (touchEvents && e.pointerType === 'touch') return;
        if (reduceMotion || (intro && !intro.hidden) || e.target.closest('.hero-controls')) return;

        const rect = stage.getBoundingClientRect();
        const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
        state.vx = clamp((nx - state.targetX) * 6.0, -0.5, 0.5);
        state.vy = clamp((state.targetY - ny) * 6.0, -0.5, 0.5);
        mouseLight = e.pointerType === 'mouse';
        if (drift) {
          clearTrail();
          resetLight(nx, ny);
        }
        desktopCycle = null;
        if (mouseLight && brush) stamp(nx, ny);
        idleSince = performance.now();
        if ((!drift && !state.hovering) || state.hover < .05) {
          resetLight(nx, ny);
          state.hover = 0;
        }
        drift = null;
        state.hovering = true;
        state.targetX = nx;
        state.targetY = ny;
        wake();
      }

      let contact = null;
      function settle() {
        contact = null;
        if (drift) clearTrail();
        drift = null;
        desktopCycle = null;
        idleSince = performance.now();
        state.hovering = false;
        state.targetX = 0.54;
        state.targetY = 0.42;
      }
      hero.addEventListener('pointermove', disturb, { passive: true, signal });
      hero.addEventListener('pointerdown', disturb, { passive: true, signal });
      // Native scrolling cancels Pointer Events. Passive Touch Events keep
      // tracking the original finger without claiming scroll, links or zoom.
      if (touchEvents) {
        hero.addEventListener('touchstart', e => {
          if (e.touches.length !== 1) return settle();
          const finger = e.touches[0];
          contact = finger.identifier;
          disturb(finger);
        }, { passive: true, signal });
        hero.addEventListener('touchmove', e => {
          if (e.touches.length !== 1) return settle();
          if (e.touches[0].identifier === contact) disturb(e.touches[0]);
        }, { passive: true, signal });
        hero.addEventListener('touchend', settle, { passive: true, signal });
        hero.addEventListener('touchcancel', settle, { passive: true, signal });
      }
      hero.addEventListener('pointerup', e => {
        if (!touchEvents && e.pointerType === 'touch') settle();
      }, { signal });
      function leave(e) {
        if (e.pointerType !== 'touch' || !touchEvents) settle();
      }
      hero.addEventListener('pointercancel', leave, { signal });
      hero.addEventListener('pointerleave', leave, { signal });
      window.addEventListener('blur', settle, { signal });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          settle();
          clearTrail();
          state.hover = 0;
          cancelAnimationFrame(state.rafId);
          state.rafId = 0;
          state.lastTime = 0;
        } else {
          idleSince = performance.now();
          desktopCycle = null;
          desktopPassCount = 0;
          lastRandomKind = -1;
          wake();
        }
      }, { signal });

      reducedMotion.addEventListener('change', () => {
        if (reduceMotion) {
          settle();
          if (state.rafId) cancelAnimationFrame(state.rafId);
          state.rafId = 0;
          render(performance.now());
        } else {
          idleSince = performance.now();
          desktopCycle = null;
          desktopPassCount = 0;
          lastRandomKind = -1;
          wake();
        }
      }, { signal });

      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        lifetime.abort();
        observer.disconnect();
        visibility.disconnect();
        delete window.hero3D;
        delete hero.dataset.renderer;
        settle();
        clearTrail();
        state.lastTime = state.hover = state.particleMix = 0;
        canvas.addEventListener('webglcontextrestored', init, { once: true });
        if (state.rafId) cancelAnimationFrame(state.rafId);
        state.rafId = 0;
        hero.classList.remove('has-webgl');
        window.dispatchEvent(new Event('hero-fallback'));
      }, { once: true });

      // Экспорт управления в site.js
      window.hero3D = {
        setOrbit(x, y, center) {
          orbit = [x, y, center];
        },
        setScroll(progress, darkness) {
          state.progress = progress;
          state.void = darkness;
          wake();
        },
        setDarkMode(enabled) {
          state.darkMode = enabled ? 1 : 0;
          wake();
        },
      };

      state.darkMix = state.darkMode = Number(document.documentElement.classList.contains('is-dark'));
      wake();
    } catch (err) {
      console.warn('WebGL2 fallback active:', err);
      window.dispatchEvent(new Event('hero-fallback'));
      hero.classList.remove('has-webgl');
    }
  }

  async function start() {
    if (reducedMotion.matches) {
      window.dispatchEvent(new Event('hero-fallback'));
      return;
    }
    reducedMotion.removeEventListener('change', start);
    // Отделяем создание контекста от разбора скрипта и настройки событий.
    await yieldTask();
    gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      window.dispatchEvent(new Event('hero-fallback'));
      return;
    }
    await yieldTask();
    init();
  }
  reducedMotion.addEventListener('change', start);
  start();
})();
