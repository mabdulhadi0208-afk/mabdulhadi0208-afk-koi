// Koi 2.2.1: interface sounds, the family spec (the same in Lumen, Drop, Surge, Grab and the site). A soft tick when the
// pointer enters a control with the flow hover, a warm tock when you press a button, chip, tab, menu item or toggle, and
// a two-note "done" when a switch turns on (rising) or off (falling). Synthesised with Web Audio, no files.
// Idle rule: no AudioContext exists before the first pointer or key gesture, nodes are built per sound and dropped,
// and the context is suspended 1.5 s after the last sound, so nothing runs while Koi sits closed or quiet.
// The setting is "Interface sounds" in the menu-bar panel (uiSounds, on by default).
(function () {
  if (/mode=overlay/.test(location.search)) return;   // the fan has its own Glass sounds
  const api = window.koiAPI && window.koiAPI.ui;
  const CONTROL = '.btn,.res,.seg button,.nav a,.rec,.x,.lnk,.chip-b,.go,.flow,.tg,button,[data-a],.btns button,#skip,.dl-btn';
  const HOVER = () => window.KoiFlow || CONTROL;
  let on = true, armed = false, ac = null, out = null, lastHover = 0, lastWheel = 0, sleepT = 0;
  const n = { hover: 0, click: 0, done: 0, ctx: 0 };
  if (api) { api.get().then(v => { on = v !== false; }).catch(() => {}); api.onChanged(v => { on = v !== false; }); }
  function ctx() {
    if (!armed) return null;
    try {
      if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ac = new C(); n.ctx++; out = ac.createGain(); out.gain.value = 1; out.connect(ac.destination); }
      if (ac.state === 'suspended') ac.resume();
      clearTimeout(sleepT); sleepT = setTimeout(() => { try { if (ac && ac.state === 'running') ac.suspend(); } catch (e) {} }, 1500);
      return ac;
    } catch (e) { return null; }
  }
  function tone(type, f0, f1, peak, decay, at = 0) {
    const a = ctx(); if (!a) return; const t = a.currentTime + at, o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(peak, t + .002); g.gain.exponentialRampToValueAtTime(.0001, t + decay);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + decay + .02); o.onended = () => { o.disconnect(); g.disconnect(); };
  }
  function noise(peak, dur) {
    const a = ctx(); if (!a) return; const len = Math.ceil(a.sampleRate * dur), b = a.createBuffer(1, len, a.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(); s.buffer = b; f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = .8; g.gain.value = peak;
    s.connect(f); f.connect(g); g.connect(out); s.start(); s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
  }
  const S = {
    hover(el) {
      if (!on || !armed) return; const t = performance.now(); if (t - lastHover < 45 || t - lastWheel < 150) return; lastHover = t;
      const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 120 }, w = Math.max(24, Math.min(320, r.width || 120));
      n.hover++; tone('sine', 2400 - (w - 24) * 1.9, 2400 - (w - 24) * 1.9, .03, .035);
    },
    click() { if (!on || !armed) return; n.click++; const f = 520 + Math.random() * 40; tone('triangle', f + 120, (f + 120) * .8, .06, .07); noise(.02, .006); },
    done(up) { if (!on || !armed) return; n.done++; const a = up ? [880, 1175] : [1175, 880]; tone('sine', a[0], a[0], .04, .09); tone('sine', a[1], a[1], .04, .14, .07); },
    set(v) { on = !!v; }, on: () => on, stats: () => ({ ...n, armed, ctx: n.ctx })
  };
  window.KoiSound = S;
  const typing = e => e && e.closest && e.closest('input,textarea,select,[contenteditable]');
  addEventListener('pointerover', e => {
    const t = e.target && e.target.closest ? e.target.closest(HOVER()) : null;
    if (!t || (e.relatedTarget && t.contains(e.relatedTarget)) || typing(e.target)) return; S.hover(t);
  }, { passive: true, capture: true });
  addEventListener('pointerdown', e => {
    if (!e.isTrusted) return; armed = true; if (typing(e.target)) return;
    const t = e.target.closest && e.target.closest(CONTROL); if (!t) return;
    const tg = t.matches('.tg') ? t : t.querySelector(':scope > .tg');
    if (tg) S.done(!tg.classList.contains('on')); else S.click();
  }, { passive: true, capture: true });
  addEventListener('keydown', e => {
    if (!e.isTrusted) return; armed = true; if ((e.key !== 'Enter' && e.key !== ' ') || typing(e.target)) return;
    const t = document.activeElement && document.activeElement.closest && document.activeElement.closest(CONTROL); if (t && t !== document.body) S.click();
  }, { capture: true });
  addEventListener('wheel', () => { lastWheel = performance.now(); }, { passive: true, capture: true });
})();
