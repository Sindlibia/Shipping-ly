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
