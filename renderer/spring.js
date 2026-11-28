// Koi's springs, tuned like Lumen's (ui/spring.js: jelly = stiffness 300, damping 22), asleep when nothing moves:
// the rAF loop stops the moment every spring has settled. Springs only drive transform and opacity.
(function () {
  const live = new Set(); let raf = 0, last = 0;
  function loop(now) {
    raf = 0; const dt = Math.min(.033, Math.max(.004, (now - last) / 1000)); last = now;
    for (const s of live) {
      s.v += ((s.t - s.x) * s.k - s.v * s.c) * dt; s.x += s.v * dt;
      if (Math.abs(s.v) < .03 && Math.abs(s.t - s.x) < .004) { s.x = s.t; s.v = 0; live.delete(s); }
      s.cb && s.cb(s);
    }
    if (live.size) raf = requestAnimationFrame(loop);
  }
  const wake = s => { live.add(s); if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  class Sp {
    constructor(x, k = 300, c = 22, cb) { this.x = x; this.v = 0; this.t = x; this.k = k; this.c = c; this.cb = cb; }
    set(t) { this.t = t; wake(this); return this; }
    kick(v) { this.v += v; wake(this); return this; }
    jump(x) { this.x = this.t = x; this.v = 0; live.delete(this); this.cb && this.cb(this); return this; }
  }
  // Lumen's Jelly, toned down for Maison: no hover lift (the flow hover owns hover), presses squish to ~0.97
  function jelly(el) {
    const s = new Sp(1, 300, 22), q = new Sp(0, 380, 21.4);
    const ap = () => { el.style.transform = s.x === 1 && q.x === 0 ? '' : `scale(${s.x * (1 + q.x * .02)},${s.x * (1 - q.x * .02)})`; };
    s.cb = q.cb = ap;
    el.addEventListener('pointerleave', () => s.set(1));
    el.addEventListener('pointerdown', () => { s.set(.97); q.kick(-2.5); });
    el.addEventListener('pointerup', () => { s.set(1); q.kick(3); });
  }
  window.KoiSpring = { Sp, jelly, busy: () => live.size };
})();
// the Koi mark: five petals on a hub. Maison (2.2): one colour. Ink petals with an emerald pearl by default (the
// accent is the only colour), a line drawing for watermarks, and a single-colour version that follows currentColor.
window.KoiMark = (sz, line = false, white = false) => {
  const P = 'M60 92 C47 72 47 40 60 18 C73 40 73 72 60 92Z', A = [-64, -32, 0, 32, 64];
  if (line) return `<svg width="${sz}" height="${sz}" viewBox="0 0 120 120">${A.map(a => `<path d="${P}" transform="rotate(${a} 60 92)"/>`).join('')}<circle cx="60" cy="92" r="10"/></svg>`;
  if (white) return `<svg width="${sz}" height="${sz}" viewBox="0 0 120 120" fill="currentColor">${A.map((a, i) => `<path d="${P}" transform="rotate(${a} 60 92)" opacity="${[.55, .8, 1, .8, .55][i]}"/>`).join('')}<circle cx="60" cy="92" r="11"/></svg>`;
  return `<svg width="${sz}" height="${sz}" viewBox="0 0 120 120">${A.map((a, i) => `<path d="${P}" transform="rotate(${a} 60 92)" fill="currentColor" opacity="${[.5, .75, 1, .75, .5][i]}"/>`).join('')}<circle cx="60" cy="92" r="11" fill="#1f6b52"/><circle cx="60" cy="92" r="4.5" fill="#f6f3ed"/></svg>`;
};
// The page header: a noir cover with one faint line glyph that drifts in once. No pools, no dots, no loops.
(function () {
  window.KoiHero = (el, glyph) => {
    const b = document.createElement('span'); b.className = 'hb'; b.setAttribute('aria-hidden', 'true');
    b.innerHTML = `<span class="art">${glyph}</span>`;
    el.prepend(b); el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  };
  window.KoiGlyph = { mark: () => KoiMark('100%', true) };
  // the flow hover: the fill grows from where the pointer came in and leaves where it went out (koi.css draws it)
  const FLOW = '.btn,.res,.seg button,.nav a,.rec,.x,.lnk,.chip-b,.go,.flow';
  const flowAt = e => {
    const t = e.target && e.target.closest ? e.target.closest(FLOW) : null;
    if (!t || (e.relatedTarget && t.contains(e.relatedTarget))) return;
    const r = t.getBoundingClientRect();
    t.style.setProperty('--fx', Math.round(e.clientX - r.left) + 'px'); t.style.setProperty('--fy', Math.round(e.clientY - r.top) + 'px');
  };
  document.addEventListener('pointerover', flowAt, { passive: true });
  document.addEventListener('pointerout', flowAt, { passive: true });
  window.KoiFlow = FLOW;
})();
