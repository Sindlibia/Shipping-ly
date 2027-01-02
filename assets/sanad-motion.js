// Fly-to-cart motion: a copy of the product picture travels to the cart tab, which then bumps.
window.sanadFlyToCart = function () {
  const source = document.querySelector('#detail-gallery img');
  const target = document.getElementById('nav-cart');
  if (!source || !target || !source.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const from = source.getBoundingClientRect(), to = target.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const size = 96, ghost = source.cloneNode();
  ghost.removeAttribute('id');
  ghost.alt = '';
  ghost.className = 'fly-ghost';
  const startX = from.left + from.width / 2 - size / 2;
  const startY = Math.max(70, Math.min(from.top + from.height / 2 - size / 2, innerHeight - 220));
  ghost.style.left = `${startX}px`;
  ghost.style.top = `${startY}px`;
  document.body.appendChild(ghost);
  const dx = to.left + to.width / 2 - size / 2 - startX, dy = to.top + to.height / 2 - size / 2 - startY;
  const flight = ghost.animate([
    { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
    { transform: `translate(${dx * 0.4}px,${dy * 0.15 - 90}px) scale(.75) rotate(-10deg)`, opacity: 1, offset: 0.45 },
    { transform: `translate(${dx}px,${dy}px) scale(.18) rotate(12deg)`, opacity: 0.4 }
  ], { duration: 580, easing: 'cubic-bezier(.4,0,.2,1)' });
  const land = () => {
    ghost.remove();
    target.classList.remove('cart-bump');
    void target.offsetWidth;
    target.classList.add('cart-bump');
  };
  flight.onfinish = land;
  flight.oncancel = () => ghost.remove();
};

// Every tap answers back: a ripple from the finger, a springy press, and small sparks on the main actions.
(() => {
  const PRESSABLE = 'button,.nav-item,.product-card,.flash-product,[role="button"],.tab';
  const SPARKY = '.btn-primary,.wishlist-btn,.color-card,.size-chip,.nav-item,.sanad-bot-chip';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const place = (className, x, y, frames, options) => {
    const node = document.createElement('span');
    node.className = className;
    node.setAttribute('aria-hidden', 'true');
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    document.body.appendChild(node);
    node.animate(frames, options).onfinish = () => node.remove();
    setTimeout(() => node.remove(), options.duration + 100);
  };
  document.addEventListener('pointerdown', event => {
    const target = event.target.closest?.(PRESSABLE);
    if (!target || target.disabled || still.matches || !target.animate) return;
    const x = event.clientX, y = event.clientY;
    place('tap-ripple', x, y, [{ transform: 'scale(.2)', opacity: 0.55 }, { transform: 'scale(1)', opacity: 0 }], { duration: 480, easing: 'ease-out' });
    target.animate([{ scale: '1' }, { scale: '.94' }, { scale: '1.03' }, { scale: '1' }], { duration: 360, easing: 'ease-out' });
    if (!target.matches(SPARKY)) return;
    for (let index = 0; index < 6; index++) {
      const angle = (Math.PI * 2 * index) / 6;
      place('tap-spark', x, y, [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        { transform: `translate(${Math.cos(angle) * 34}px,${Math.sin(angle) * 34}px) scale(.2)`, opacity: 0 }
      ], { duration: 520, easing: 'cubic-bezier(.2,.8,.4,1)' });
    }
  }, { passive: true });
})();

// Confetti and a drawn check mark once an order is saved.
window.sanadCelebrate = function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.body.animate) return;
  const layer = document.createElement('div');
  layer.className = 'celebrate';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52"/><path d="M36 62l17 17 33-36"/></svg>';
  const colors = ['#c8102e', '#ffd166', '#2ecc71', '#6ec6ff', '#ff7a85'];
  for (let index = 0; index < 42; index++) {
    const piece = document.createElement('i');
    piece.style.background = colors[index % colors.length];
    layer.appendChild(piece);
    const angle = Math.random() * Math.PI * 2, reach = 90 + Math.random() * 170;
    piece.animate([
      { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${Math.cos(angle) * reach}px,${Math.sin(angle) * reach}px) rotate(${Math.random() * 540}deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${Math.cos(angle) * reach * 1.1}px,${Math.sin(angle) * reach + 220}px) rotate(720deg)`, opacity: 0 }
    ], { duration: 1500 + Math.random() * 500, easing: 'cubic-bezier(.15,.7,.4,1)', fill: 'forwards' });
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 2100);
};

// The home journey scene leans a little toward the finger.
(function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  function lean(event) {
    const scene = event.target.closest && event.target.closest('.journey');
    if (!scene) return;
    const box = scene.getBoundingClientRect();
    scene.style.setProperty('--tilt', (((event.clientX - box.left) / box.width) * 2 - 1).toFixed(2));
  }
  document.addEventListener('pointerdown', lean, { passive: true });
  document.addEventListener('pointermove', lean, { passive: true });
})();

// Touching the journey scene: the plane flies to the finger, the sea splashes and the ship hops.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let state = null;

  function toScene(svg, event) {
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    return point.matrixTransform(svg.getScreenCTM().inverse());
  }

  function splash(svg, x, y) {
    for (let index = 0; index < 10; index++) {
      const drop = document.createElementNS(NS, 'circle');
      drop.setAttribute('cx', x);
      drop.setAttribute('cy', y);
      drop.setAttribute('r', 1.5 + Math.random() * 2);
      drop.setAttribute('fill', '#fff');
      drop.setAttribute('class', 'splash-drop');
      svg.appendChild(drop);
      const dx = (Math.random() - 0.5) * 60, up = 14 + Math.random() * 26;
      drop.animate([
        { transform: 'translate(0,0)', opacity: 1 },
        { transform: `translate(${dx * 0.6}px,${-up}px)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px,8px)`, opacity: 0 }
      ], { duration: 650, easing: 'ease-out', fill: 'forwards' });
      setTimeout(() => drop.remove(), 700);
    }
  }

  function step() {
    const s = state;
    if (!s || !s.svg.isConnected) return;
    const goal = s.released ? s.home : s.goal;
    const dx = goal.x - s.x, dy = goal.y - s.y;
    s.x += dx * 0.14;
    s.y += dy * 0.14;
    if (Math.abs(dx) > 2) s.side = dx < 0 ? 1 : -1;
    const pitch = Math.max(-22, Math.min(22, dy * 0.6)) * -s.side;
    s.jet.setAttribute('transform', `translate(${s.x} ${s.y}) rotate(${pitch}) scale(${s.side} 1)`);
    if (s.released && Math.hypot(dx, dy) < 4) return land();
    s.frame = requestAnimationFrame(step);
  }

  function land() {
    if (!state) return;
    cancelAnimationFrame(state.frame);
    state.jet.remove();
    state.flight.style.display = '';
    state = null;
  }

  function aim(event) {
    const point = toScene(state.svg, event);
    state.goal = { x: Math.max(20, Math.min(340, point.x)), y: Math.max(22, Math.min(112, point.y)) };
  }

  document.addEventListener('pointerdown', (event) => {
    const svg = event.target.closest && event.target.closest('svg.journey');
    if (!svg || calm.matches) return;
    const point = toScene(svg, event);
    if (navigator.vibrate) navigator.vibrate(8);
    if (event.target.closest('.boat')) {
      event.target.closest('.boat').firstElementChild.animate(
        [{ transform: 'translateY(0)' }, { transform: 'translateY(-16px) rotate(-6deg)' }, { transform: 'translateY(0)' }],
        { duration: 600, easing: 'cubic-bezier(.3,1.5,.5,1)' });
    }
    if (point.y > 118) return splash(svg, point.x, point.y);
    const flight = svg.querySelector('.flight'), source = flight && flight.querySelector('.jet');
    if (!source) return;
    if (!state) {
      const box = source.getBoundingClientRect();
      const start = toScene(svg, { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
      const jet = source.cloneNode(true);
      jet.classList.add('jet-free');
      svg.appendChild(jet);
      flight.style.display = 'none';
      state = { svg, flight, jet, x: start.x, y: start.y, side: 1 };
      state.frame = requestAnimationFrame(step);
    }
    state.released = false;
    state.home = { x: 180, y: 30 };
    aim(event);
  }, { passive: true });

  document.addEventListener('pointermove', (event) => {
    if (state && !state.released) aim(event);
  }, { passive: true });

  function release() {
    if (!state || state.released) return;
    const current = state;
    setTimeout(() => { if (state === current) current.released = true; }, 900);
  }
  document.addEventListener('pointerup', release, { passive: true });
  document.addEventListener('pointercancel', release, { passive: true });
})();
