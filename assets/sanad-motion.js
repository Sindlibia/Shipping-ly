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

// Shipment journey on the home screen: pick air or sea, then drag the parcel from China to Libya.
(function () {
  const stages = [
    ['🛒', 'تطلب من المتجر', 'الصق رابط المنتج من تاوباو أو 1688 واطلبه.'],
    ['📦', 'يوصل مخزننا في الصين', 'نستلم طلبك ونجهزه للشحن.'],
    { air: ['✈️', 'في الطريق جوًا', 'شحنتك طايرة لليبيا.'], sea: ['🚢', 'في الطريق بحرًا', 'شحنتك تبحر لليبيا.'] },
    ['✅', 'وصلت ليبيا', 'تستلم طلبك.']
  ];
  let demo = null;

  function draw(trip) {
    const value = Number(trip.querySelector('.trip-range').value);
    const mode = trip.dataset.mode;
    const stage = Math.round(value / 100 * 3);
    trip.style.setProperty('--at', value / 100);
    trip.querySelector('.trip-mover').textContent = stage === 2 ? (mode === 'air' ? '✈️' : '🚢') : '📦';
    trip.querySelectorAll('.trip-dot').forEach((dot, index) => dot.classList.toggle('done', index <= stage));
    if (trip.dataset.shown === mode + stage) return;
    trip.dataset.shown = mode + stage;
    const entry = Array.isArray(stages[stage]) ? stages[stage] : stages[stage][mode];
    trip.querySelector('.trip-icon').textContent = entry[0];
    trip.querySelector('.trip-title').textContent = entry[1];
    trip.querySelector('.trip-text').textContent = entry[2];
    const info = trip.querySelector('.trip-info');
    if (info.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      info.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
    }
  }

  // Moves smoothly to a value: settling on a stage, or previewing the chosen shipping method.
  function glide(trip, target, duration) {
    cancelAnimationFrame(demo);
    const range = trip.querySelector('.trip-range'), from = Number(range.value), began = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) duration = 0;
    (function frame(now) {
      const part = duration ? Math.min(1, (now - began) / duration) : 1;
      range.value = from + (target - from) * (1 - Math.pow(1 - part, 3));
      draw(trip);
      if (part < 1) demo = requestAnimationFrame(frame);
    })(began);
  }

  document.addEventListener('input', (event) => {
    if (!event.target.matches('.trip-range')) return;
    cancelAnimationFrame(demo);
    draw(event.target.closest('.trip'));
  });
  document.addEventListener('change', (event) => {
    if (!event.target.matches('.trip-range')) return;
    const trip = event.target.closest('.trip');
    glide(trip, Math.round(event.target.value / 100 * 3) * 100 / 3, 220);
    if (navigator.vibrate) navigator.vibrate(10);
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.trip-mode');
    if (!button) return;
    const trip = button.closest('.trip');
    trip.dataset.mode = button.dataset.mode;
    trip.querySelectorAll('.trip-mode').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    trip.querySelector('.trip-range').value = 0;
    glide(trip, 200 / 3, 900);
  });
})();

// Every icon reacts to a tap with a movement that matches what it shows.
(function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.documentElement.animate) return;
  const moves = {
    ring: [{ rotate: '0deg' }, { rotate: '25deg' }, { rotate: '-22deg' }, { rotate: '14deg' }, { rotate: '-8deg' }, { rotate: '0deg' }],
    beat: [{ scale: 1 }, { scale: 1.5 }, { scale: 0.9 }, { scale: 1.3 }, { scale: 1 }],
    fly: [{ translate: '0 0', opacity: 1 }, { translate: '-18px -16px', opacity: 0, offset: 0.45 }, { translate: '14px 12px', opacity: 0, offset: 0.5 }, { translate: '0 0', opacity: 1 }],
    drive: [{ translate: '0 0' }, { translate: '-10px 0' }, { translate: '6px -2px' }, { translate: '-3px 0' }, { translate: '0 0' }],
    sail: [{ translate: '0 0', rotate: '0deg' }, { translate: '0 -4px', rotate: '-12deg' }, { translate: '0 2px', rotate: '10deg' }, { translate: '0 0', rotate: '0deg' }],
    spin: [{ rotate: '0deg' }, { rotate: '360deg' }],
    flip: [{ transform: 'perspective(200px) rotateY(0deg)' }, { transform: 'perspective(200px) rotateY(360deg)' }],
    jump: [{ translate: '0 0', scale: '1 1' }, { translate: '0 0', scale: '1.2 .75' }, { translate: '0 -12px', scale: '.9 1.15' }, { translate: '0 0', scale: '1.1 .9' }, { translate: '0 0', scale: '1 1' }],
    pop: [{ scale: 1 }, { scale: 0.7 }, { scale: 1.3 }, { scale: 1 }]
  };
  // First match wins; names are Font Awesome icon names.
  const rules = [
    [/bell/, 'ring'], [/heart|star/, 'beat'], [/plane|paper-plane/, 'fly'], [/truck|cart|basket/, 'drive'], [/ship|water|anchor/, 'sail'],
    [/cog|gear|sync|redo|circle-notch|globe/, 'spin'], [/money|coin|dollar|exchange|credit|wallet|calculator|camera/, 'flip'],
    [/home|box|bag|store|gift|user/, 'jump']
  ];

  function play(icon, delay) {
    if (icon.classList.contains('fa-spin')) return;
    const names = icon.className.toString();
    const rule = rules.find((item) => item[0].test(names));
    const name = rule ? rule[1] : 'pop';
    const shown = getComputedStyle(icon).display;
    if (shown === 'inline') icon.style.display = 'inline-block'; // transforms need a box
    icon.getAnimations().forEach((animation) => { if (animation.id === 'sanad-icon') animation.cancel(); });
    icon.animate(moves[name], { duration: name === 'fly' ? 700 : 560, delay: delay || 0, easing: 'ease-in-out', id: 'sanad-icon' });
  }

  document.addEventListener('pointerdown', (event) => {
    const target = event.target.closest && event.target.closest('button, a, [onclick], [role="button"], .nav-item, i[class*="fa-"]');
    if (!target) return;
    const icon = target.matches('i[class*="fa-"]') ? target : target.querySelector('i[class*="fa-"]');
    if (icon) play(icon, 0);
  }, { passive: true });

  // When a screen opens, its first icons wake up one after another.
  const seen = new MutationObserver((records) => {
    records.forEach((record) => {
      const screen = record.target;
      if (!screen.classList.contains('active') || (record.oldValue || '').split(' ').includes('active')) return;
      Array.from(screen.querySelectorAll('i[class*="fa-"]')).filter((icon) => icon.offsetParent).slice(0, 10)
        .forEach((icon, index) => play(icon, 150 + index * 70));
    });
  });
  document.querySelectorAll('.screen').forEach((screen) => seen.observe(screen, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));
})();
