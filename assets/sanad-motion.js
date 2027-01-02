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
