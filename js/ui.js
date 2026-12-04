/* ==========================================================================
   ui.js — 아이콘 · 토스트 · 모달 · 파티클 · 탭 · 홈(돌보기)
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;

  /* ---------------- 아트워크 폴백 체인 ---------------- */
  const ART_CACHE = 'ptm-art-v1.0.10';   // sw.js의 ART 캐시와 동일한 이름
  const PMG = {
    _cached: {},
    _puts: 0,

    /** 성공적으로 표시된 아트워크를 Cache API에 저장 → 오프라인에서도 표시 */
    cacheArt(el) {
      try {
        const url = el.currentSrc || el.src;
        if (!url || url.indexOf('data:') === 0) return;
        if (!/cdn\.jsdelivr\.net|raw\.githubusercontent\.com/.test(url)) return;
        if (!('caches' in window)) return;
        if (this._cached[url]) return;
        this._cached[url] = 1;
        caches.open(ART_CACHE).then(async (c) => {
          const hit = await c.match(url);
          if (hit) return;
          const res = await fetch(url);
          if (res && res.ok) {
            await c.put(url, res);
            this._puts++;
            if (this._puts % 40 === 0) {
              const keys = await c.keys();
              for (let i = 0; i < keys.length - 700; i++) await c.delete(keys[i]);
            }
          }
        }).catch(() => {});
      } catch (e) { /* 캐시 실패는 무시 */ }
    },

    imgError(img) {
      const id = Number(img.dataset.id || img.dataset.art || 0);
      const shiny = img.dataset.shiny === '1';
      if (!id) { img.onerror = null; return; }
      const chain = img.dataset.chain === 'back' ? Data.backChain(id, shiny) : Data.artChain(id, shiny);
      let i = Number(img.dataset.step || -1);
      i += 1;
      if (i < chain.length) {
        img.dataset.step = String(i);
        img.src = chain[i];
        return;
      }
      // 메가 폼 스프라이트가 없으면 원래 모습으로 폴백 (메가 오라는 그대로)
      const base = Number(img.dataset.megaBase || 0);
      if (base && !img.dataset.megaFallback) {
        img.dataset.megaFallback = '1';
        delete img.dataset.step;
        img.dataset.id = String(base);
        img.src = Data.art(base, shiny);
        return;
      }
      img.onerror = null;
      img.dataset.step = 'svg';
      img.src = Data.fallback(id);
    },
    bind(img, id, shiny) {
      if (!img) return;
      img.dataset.id = id;
      img.dataset.shiny = shiny ? 1 : 0;
      delete img.dataset.step;
      img.onerror = () => PMG.imgError(img);
    }
  };

  const ICONS = {
    food: '<path d="M4 12h16c0 4.4-3.6 8-8 8s-8-3.6-8-8Z"/><path d="M7 8c0-2 1.4-3.5 3-3.5"/>',
    heart: '<path d="M12 20s-7-4.4-7-9.2A4 4 0 0 1 12 7.6 4 4 0 0 1 19 10.8C19 15.6 12 20 12 20Z"/>',
    drop: '<path d="M12 3.5c3 3.6 5.5 6.6 5.5 9.4a5.5 5.5 0 0 1-11 0C6.5 10.1 9 7.1 12 3.5Z"/>',
    bolt: '<path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12L13 3Z"/>',
    star: '<path d="M12 4.2 14.4 9l5.3.8-3.8 3.7.9 5.3-4.8-2.5-4.8 2.5.9-5.3L4.3 9.8 9.6 9 12 4.2Z"/>',
    ball: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><circle cx="12" cy="12" r="2.8"/>',
    bed: '<path d="M3.5 18v-9"/><path d="M3.5 13.5h17V18"/><path d="M20.5 13.5V11a2.5 2.5 0 0 0-2.5-2.5H9v5"/><circle cx="6.5" cy="10.5" r="1.6"/>',
    broom: '<path d="M14 4l-4 4"/><path d="M13.5 8.5 9 13l-4.5 6.5 6.5-4.5 4.5-4.5"/><path d="M7.5 15.5 10.5 18"/>',
    hand: '<path d="M8 12V6.5a1.6 1.6 0 0 1 3.2 0V11"/><path d="M11.2 11V5.2a1.6 1.6 0 0 1 3.2 0V11"/><path d="M14.4 11V6.8a1.6 1.6 0 0 1 3.2 0v6.4c0 4-2.4 6.8-6 6.8s-5.4-2.2-6.4-4.6L4 13.4a1.7 1.7 0 0 1 2.8-1.8L8 13.4"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="M10 8.8l5.2 3.2L10 15.2V8.8Z"/>',
    wash: '<path d="M4 20V9.5c0-1 .8-1.8 1.8-1.8h3L10 6h4l1.2 1.7h3c1 0 1.8.8 1.8 1.8V20"/><circle cx="12" cy="14" r="3"/>',
    moon: '<path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    sparkle: '<path d="M12 3.5l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8 1.8-5Z"/>',
    crown: '<path d="M4 8.5l3.5 3L12 5l4.5 6.5L20 8.5 18.5 18h-13L4 8.5Z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3.5 2"/>',
    trash: '<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M6.5 7l1 12.5h9l1-12.5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    cart: '<circle cx="9" cy="19" r="1.4"/><circle cx="17" cy="19" r="1.4"/><path d="M3 4h2l2.5 11h11L21 7H6"/>',
    map: '<path d="M9 4 4 6v14l5-2 6 2 5-2V4l-5 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3"/><path d="M12 13v3M9 20h6M10 20v-2h4v2"/>',
    shield: '<path d="M12 3.5 19 6v6c0 4-3 7-7 8.5C8 19 5 16 5 12V6l7-2.5Z"/>',
    fire: '<path d="M12 3.5c3 4 5 6 5 9a5 5 0 0 1-10 0c0-1.6.8-3 2-4.5.4 2 1.6 3 2.5 3 .5-3 0-5 .5-7.5Z"/>'
  };

  function icon(name, cls) {
    return `<svg viewBox="0 0 24 24" class="ico ${cls || ''}">${ICONS[name] || ''}</svg>`;
  }

  /* ---------------- 9차 패치 — 금색 코인 문양 (상단 HUD와 같은 아이콘) ---------------- */
  /* 예전에는 🪙 이모지를 썼는데 기기에 따라 '달'처럼 보였다. 앱 어디서나 상단 코인과
     똑같은 금색 동전 SVG를 쓴다. 크기를 넘기면 그 크기(px)로, 없으면 1em(글자 크기)로 그린다. */
  function coin(size) {
    const st = size ? ` style="width:${size}px;height:${size}px"` : '';
    return `<svg viewBox="0 0 24 24" class="ico coin-ico"${st} aria-hidden="true">` +
      '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5h5M9.5 14.5h5"/></svg>';
  }

  /* ---------------- 파티클 (필요할 때만 rAF · 백그라운드 정지) ---------------- */
  const FX = {
    cv: null, ctx: null, parts: [], raf: 0, dpr: 1, lowPower: false, ultraPower: false,
    /** 9차 패치 — 파티클을 모두 지우고 rAF 루프를 멈춘다 (절전/저전력) */
    clear() {
      this.parts.length = 0;
      this.stopLoop();
      try { if (this.ctx && this.cv) this.ctx.clearRect(0, 0, this.cv.width, this.cv.height); } catch (e) { /* 무시 */ }
    },
    /** 7차 패치 — 화면 전체가 아주 짧게 밝아지는 플래시 (진화 완성 · 포획 성공) */
    screenFlash(kind) {
      if (document.documentElement.classList.contains('no-fx')) return null;
      const el = document.createElement('div');
      el.className = 'battle-flash ' + (kind || 'good');
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 480);
      return el;
    },
    init() {
      this.cv = document.getElementById('fx');
      if (!this.cv) return;
      this.ctx = this.cv.getContext('2d');
      this.resize();
      window.addEventListener('resize', () => this.resize());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') { if (this.parts.length) this.start(); }
        else this.stopLoop();
      });
    },
    resize() {
      if (!this.cv) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.cv.width = this.cv.clientWidth * this.dpr;
      this.cv.height = this.cv.clientHeight * this.dpr;
    },
    stopLoop() {
      if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    },
    start() {
      if (this.raf || !this.ctx) return;
      /* 13차 패치 — ❄️ 초절전에서는 rAF 루프 자체를 돌리지 않는다 (리드로우·GPU 부하 0) */
      if (this.ultraPower) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.raf = requestAnimationFrame(() => this.loop());
    },
    spawn(x, y, type, count) {
      if (!this.ctx) return;
      if (S().s && S().s.settings && S().s.settings.particles === false) return;
      /* 13차 패치 — ❄️ 초절전에서는 파티클을 만들지 않는다(생성·그리기·rAF 모두 정지) */
      if (this.ultraPower) return;
      /* 9차 패치 — 절전(OLED) 화면 동안은 이펙트를 아예 만들지 않는다.
         발열 절감 모드에서는 개수를 40%로 줄여 GPU 부담을 낮춘다. */
      try { if (document.body.classList.contains('saver-mode')) return; } catch (e) { /* 무시 */ }
      count = count || 1;
      if (this.lowPower) count = Math.max(1, Math.round(count * 0.4));
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 0.6 + Math.random() * 2.4;
        this.parts.push({
          x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.4,
          life: 1, decay: 0.012 + Math.random() * 0.014,
          type: type || 'heart', size: 8 + Math.random() * 10,
          rot: Math.random() * Math.PI, vr: (Math.random() - .5) * .08
        });
      }
      if (this.parts.length > 260) this.parts.splice(0, this.parts.length - 260);
      this.start();
    },
    burstEl(el, type, count) {
      if (!el) return;
      const r = el.getBoundingClientRect();
      this.spawn(r.left + r.width / 2, r.top + r.height / 2, type, count || 10);
    },
    loop() {
      this.raf = 0;
      const c = this.ctx;
      if (!c) return;
      if (this.ultraPower) { this.parts.length = 0; try { c.clearRect(0, 0, this.cv.width, this.cv.height); } catch (e) { /* 무시 */ } return; }
      if (typeof document !== 'undefined' && document.hidden) { this.parts.length = 0; c.clearRect(0, 0, this.cv.width, this.cv.height); return; }
      const w = this.cv.width, h = this.cv.height;
      c.clearRect(0, 0, w, h);
      if (!this.parts.length) return;          // 파티클이 없으면 루프를 멈춘다(발열·배터리 절약)
      const d = this.dpr;
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i];
        p.x += p.vx * d; p.y += p.vy * d;
        p.vy += 0.035 * d; p.vx *= 0.995;
        p.life -= p.decay; p.rot += p.vr;
        if (p.life <= 0) { this.parts.splice(i, 1); continue; }
        c.save();
        c.globalAlpha = Math.max(0, p.life);
        c.translate(p.x, p.y); c.rotate(p.rot);
        const s = p.size * d * (0.6 + p.life * 0.5);
        this.draw(c, p.type, s);
        c.restore();
      }
      if (this.parts.length) this.raf = requestAnimationFrame(() => this.loop());
    },
    draw(c, type, s) {
      if (type === 'heart') {
        c.fillStyle = '#ff8fc4';
        c.shadowColor = '#ff8fc4'; c.shadowBlur = s * 0.8;
        c.beginPath();
        c.moveTo(0, s * 0.32);
        c.bezierCurveTo(-s * 0.6, -s * 0.15, -s * 0.32, -s * 0.55, 0, -s * 0.22);
        c.bezierCurveTo(s * 0.32, -s * 0.55, s * 0.6, -s * 0.15, 0, s * 0.32);
        c.fill();
      } else if (type === 'bubble') {
        c.strokeStyle = 'rgba(150,225,255,.9)'; c.lineWidth = 1.6;
        c.shadowColor = 'rgba(120,210,255,.9)'; c.shadowBlur = s * 0.6;
        c.beginPath(); c.arc(0, 0, s * 0.34, 0, Math.PI * 2); c.stroke();
        c.fillStyle = 'rgba(255,255,255,.16)'; c.fill();
      } else if (type === 'note') {
        c.fillStyle = '#c3a6ff'; c.shadowColor = '#c3a6ff'; c.shadowBlur = s * 0.7;
        c.beginPath(); c.arc(0, 0, s * 0.2, 0, Math.PI * 2); c.fill();
        c.fillRect(s * 0.14, -s * 0.55, s * 0.09, s * 0.6);
      } else if (type === 'star') {
        c.fillStyle = '#ffe58a'; c.shadowColor = '#ffe58a'; c.shadowBlur = s;
        c.beginPath();
        for (let i = 0; i < 5; i++) {
          const a1 = -Math.PI / 2 + i * Math.PI * 2 / 5;
          const a2 = a1 + Math.PI / 5;
          c.lineTo(Math.cos(a1) * s * 0.4, Math.sin(a1) * s * 0.4);
          c.lineTo(Math.cos(a2) * s * 0.17, Math.sin(a2) * s * 0.17);
        }
        c.closePath(); c.fill();
      } else if (type === 'spark') {
        c.fillStyle = '#fff'; c.shadowColor = '#bcd4ff'; c.shadowBlur = s * 0.8;
        c.beginPath(); c.arc(0, 0, s * 0.12, 0, Math.PI * 2); c.fill();
      }
    }
  };

  /* ---------------- 토스트 ---------------- */
  /**
   * toast(text, kind, ms, opts)
   *  8차 패치 — opts.onClick 이 있으면 토스트 전체가 "누를 수 있는 안내"가 된다.
   *  예) 자고 있는 파트너 안내를 눌러 바로 깨우고 출발.
   *   opts.action: 오른쪽에 붙는 동작 문구("깨우고 출발" 등)
   */
  function toast(text, kind, ms, opts) {
    const box = document.getElementById('toasts');
    if (!box) return null;
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    const clickable = !!(opts && typeof opts.onClick === 'function');
    if (!clickable) {
      el.textContent = text;
    } else {
      el.classList.add('tappable');
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.setAttribute('aria-label', text + ' — ' + (opts.action || '누르기'));
      const t = document.createElement('span');
      t.className = 'toast-t';
      t.textContent = text;
      const act = document.createElement('b');
      act.className = 'toast-act';
      act.textContent = opts.action || '누르기';
      el.appendChild(t);
      el.appendChild(act);
      let fired = false;
      const fire = () => {
        if (fired) return;
        fired = true;
        el.remove();
        try { opts.onClick(); } catch (e) { /* 무시 */ }
      };
      el.addEventListener('click', fire);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); }
      });
    }
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 400);
    }, ms || (clickable ? 4600 : 2200));
    return el;
  }

  /* ---------------- 모달 ---------------- */
  let modalResolve = null;

  /** 시트 안에서 '비어 있는 곳'을 눌렀을 때 닫지 않아야 하는 인터랙티브 요소 */
  const MODAL_KEEP_OPEN = 'button, a, input, textarea, select, label, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [contenteditable="true"],' +
    '[data-nav], [data-acc], [data-adj], [data-feed], [data-enh], [data-q], [data-rp], [data-cp], [data-ch-info], [data-ch-go], [data-ch-pick],' +
    '[data-go], [data-pick], [data-buy], [data-ball], [data-item], [data-sw], [data-sort], [data-dayev], [data-fav]';

  /** 시트·상세의 빈 공간 터치로 닫기 (7차 패치) */
  function bindSheetClose(layer, opts) {
    let dx = 0, dy = 0, dt = 0;
    layer.addEventListener('pointerdown', (e) => {
      dx = e.clientX || 0; dy = e.clientY || 0; dt = Date.now();
    }, { passive: true });
    layer.addEventListener('click', (e) => {
      if (opts.locked) return;
      const fire = () => { if (typeof opts.onEmpty === 'function') opts.onEmpty(); else closeModal(null); };
      if (e.target === layer) { fire(); return; }
      if (opts.closeOnEmpty === false) return;
      const sheet = layer.querySelector('.sheet');
      if (!sheet || !sheet.contains(e.target)) return;
      if (e.target.closest && e.target.closest(MODAL_KEEP_OPEN)) return;   // 버튼·조작 요소는 그대로
      const moved = Math.abs((e.clientX || 0) - dx) + Math.abs((e.clientY || 0) - dy);
      if (moved > 14) return;               // 스크롤·스와이프 중이면 닫지 않는다
      if (dt && Date.now() - dt > 700) return;
      fire();
    });
  }

  function modal(html, bind, opts) {
    opts = opts || {};
    const layer = document.getElementById('modalLayer');
    layer.classList.remove('hidden');
    layer.innerHTML = `<div class="sheet ${opts.tall ? 'tall' : ''}">${html}</div>`;
    const root = layer.querySelector('.sheet');
    /* 7차 패치 — 위가 잘리지 않도록 스크롤을 항상 맨 위에서 시작 */
    layer.scrollTop = 0;
    if (root) root.scrollTop = 0;
    bindSheetClose(layer, opts);
    if (bind) bind(root);
    return new Promise(res => { modalResolve = res; });
  }
  function closeModal(val) {
    const layer = document.getElementById('modalLayer');
    if (!layer) return;
    layer.classList.add('hidden');
    layer.innerHTML = '';
    if (modalResolve) { const r = modalResolve; modalResolve = null; r(val); }
  }
  function confirmBox(text, okLabel, cancelLabel) {
    return new Promise(res => {
      let answered = false;
      const done = (v) => { if (answered) return; answered = true; res(v); };
      modal(`<div class="sheet-grip"></div>
        <h3>확인</h3>
        <p class="sheet-sub" style="white-space:pre-line">${text}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px">
          <button class="btn ghost" id="cfNo">${cancelLabel || '취소'}</button>
          <button class="btn primary" id="cfYes">${okLabel || '확인'}</button>
        </div>`, (root) => {
        root.querySelector('#cfNo').onclick = () => { closeModal(false); done(false); };
        root.querySelector('#cfYes').onclick = () => { closeModal(true); done(true); };
      }, { onEmpty: () => { closeModal(false); done(false); } });   // 빈 공간·바깥 터치 = 취소
    });
  }

  /* ---------------- 탭 ---------------- */
  const Tabs = {
    current: 'home',
    go(name) {
      if (global.BGM) global.BGM.play(global.BGM.screenTrack(name));
      if (this.current === name) return;
      /* 7차 패치 — 박스를 떠나면 새 포켓몬 N 배지를 지운다 (머무는 동안에는 보임) */
      if (this.current === 'box' && name !== 'box') {
        if (global.State && global.State.markBoxSeen) global.State.markBoxSeen();
        /* 10차 패치 — 박스를 떠나면 검색어도 비운다 (다시 들어왔을 때 예전 검색어가 남지 않게) */
        if (global.Screens && Screens.resetBoxSearch) Screens.resetBoxSearch();
      }
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
      const el = document.getElementById('scr-' + name);
      if (el) el.classList.add('active');
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
      this.current = name;
      if (global.Screens && Screens[name]) Screens[name]();
      const el2 = document.getElementById('scr-' + name);
      if (el2) el2.scrollTop = 0;
    }
  };

  /* ---------------- 공용 렌더 조각 ---------------- */
  function typeChips(types, small) {
    return types.map(t => `<span class="chip type" style="background:${PType.color(t)}${small ? ';font-size:9.5px;padding:3px 7px' : ''}">${PType.ko(t)}</span>`).join('');
  }
  function ivBadge(iv, small) {
    const g = S().grade(iv);
    return `<span class="iv-badge rarity-${g.g}" ${small ? 'style="font-size:10px;padding:3px 7px"' : ''}><b>${g.g}</b>${small ? '' : `<span style="font-weight:800;opacity:.75">IV ${g.total}</span>`}</span>`;
  }
  function ivBars(iv) {
    return `<div class="iv-stats">${iv.map(v => `<span style="color:${v >= 26 ? '#7dffb0' : v >= 16 ? '#ffd76a' : '#ff8b9a'}"><i style="width:${Math.round(v / 31 * 100)}%"></i></span>`).join('')}</div>`;
  }
  function imgArt(id, shiny, megaBase) {
    const base = megaBase ? ` data-mega-base="${megaBase}"` : '';
    return `<img src="${Data.art(id, shiny)}" data-art="${id}" data-id="${id}"${base} data-shiny="${shiny ? 1 : 0}" alt="" loading="lazy" onerror="PMG.imgError(this)" onload="PMG.cacheArt(this)">`;
  }

  function partnerBubble(c) {
    if (!c) return '친구를 기다리고 있어요.';
    if (c.asleep) return '쿨쿨… 꿈속에서 놀고 있어요.';
    const n = c.needs;
    const low = NEEDS.map(k => ({ k, v: n[k] })).sort((a, b) => a.v - b.v)[0];
    if (low.v < 20) return {
      full: '배고파… 뭐 좀 먹을 수 있을까?',
      mood: '심심해… 같이 놀아줄래?',
      clean: '몸이 끈적끈적해… 씻고 싶어!',
      hp: '너무 지쳤어… 조금만 쉬고 싶어.',
      love: '요즘 너무 바빠 보여… 나랑 놀아줘.'
    }[low.k];
    if (low.v < 45) return {
      full: '슬슬 배가 고파지려고 해.',
      mood: '살짝 심심한 기분이야.',
      clean: '머리가 조금 지저분해.',
      hp: '조금 피곤한 것 같아.',
      love: '조금 더 가까워지고 싶어.'
    }[low.k];
    if (c.needs.love > 80) return '너랑 있으면 정말 행복해!';
    if (isNightNow() && !c.asleep) return '밤이 깊었어… 불 끄고 자면 좋을 텐데.';
    return '오늘도 함께해 줘서 고마워!';
  }
  function isNightNow() { return S().isNight(); }

  /* ---------------- 홈 ---------------- */
  const ACTIONS = [
    { id: 'meal',   label: '밥',     icon: 'food',  cd: 0,   color: '#ffb347' },
    { id: 'berry',  label: '열매',   icon: 'star',  cd: 0,   color: '#ff8fc4' },
    { id: 'pet',    label: '쓰다듬', icon: 'hand',  cd: 5,   color: '#ff9ad5' },
    { id: 'play',   label: '놀아주기', icon: 'play', cd: 40,  color: '#a3b8ff' },
    { id: 'wash',   label: '씻기기', icon: 'wash',  cd: 150, color: '#5fd0ff' },
    { id: 'clean',  label: '청소',   icon: 'broom', cd: 240, color: '#7dffb0' },
    { id: 'sleep',  label: '재우기', icon: 'moon',  cd: 0,   color: '#b9a6ff' },
    { id: 'evolve', label: '진화',   icon: 'sparkle', cd: 0, color: '#ffe06a' }
  ];

  const Screens = {};

  Screens.home = function () {
    const s = S().s;
    const c = s.partner;
    const el = document.getElementById('scr-home');
    if (!c) {
      el.innerHTML = `<div class="wrap"><div class="empty-state">${icon('ball')}<p>파트너가 없습니다.<br>스타팅을 다시 선택해 주세요.</p></div></div>`;
      return;
    }
    S().tickNeeds(c, Date.now());
    const mon = Data.mon(c.id);
    const g = S().grade(c.iv);
    const nextExp = S().expNext(c.lv);
    const evoReady = S().evoCandidates(c).length > 0;
    const care = S().careState(c);
    const cpv = S().cpOf(c);
    const night = isNightNow();
    const accent = PType.color(mon.types[0]);
    const accent2 = PType.color(mon.types[1] || mon.types[0]);
    const ev = S().dayEvent();
    const qi = S().ensureQuests();
    const questReady = S().questReady();
    const questDoneN = qi.items.filter(it => S().questDone(it)).length;
    const att = S().attendInfo();
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-rgb', hexToRgb(accent));
    document.documentElement.style.setProperty('--accent-2', accent2);
    document.getElementById('app').classList.toggle('night', night);
    const accParts = c.acc && global.Gacha ? global.Gacha.accParts(c.acc, c.accAdj) : { back: '', front: '' };
    const eggReady = S().hatchReadyCount();
    const eggBusy = S().hatchery().list.length;
    const eggStock = S().eggCount();

    el.innerHTML = `
    <div class="wrap home-wrap">
      <button class="day-badge" id="dayBadge" aria-label="오늘의 요일 이벤트 자세히">
        <span class="db-ico">${ev.icon === 'coin' ? coin(18) : ev.icon}</span>
        <span class="db-body"><b>오늘의 요일 이벤트 · ${ev.day}</b><em>${ev.title}</em></span>
        <span class="db-more">›</span>
      </button>
      <div class="stage" id="stage">
        <div class="floor"></div>
        <div class="ring r3"></div><div class="ring r1"></div><div class="ring r2"></div>
        <div class="partner ${c.shiny ? 'shiny' : ''} ${c.asleep ? 'asleep' : ''} ${c.mega ? 'mega' : ''}" id="partnerBox">
          <div class="shiny-aura"></div><div class="mega-aura"></div>
          <div class="spin-float">
            <div class="spin-3d" id="spinRig">
              <div class="spin-bob">
                <div class="acc-layer acc-layer-back" id="homeAccBack">${accParts.back}</div>
                ${imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}
                <img class="face-back" src="${Data.backArt(Data.artIdFor(c), c.shiny)}" data-chain="back" data-id="${c.id}" data-shiny="${c.shiny ? 1 : 0}" alt="" onerror="PMG.imgError(this)" onload="PMG.cacheArt(this)">
                <div class="acc-layer acc-layer-front" id="homeAccFront">${accParts.front}</div>
              </div>
            </div>
          </div>
          <span class="sleep-zz">z</span>
        </div>
      </div>
      <div class="bubble pop" id="bubble">${partnerBubble(c)}</div>

      <div class="p-meta fade-in">
        <div class="p-top">
          <div class="p-name">${c.mega ? '<span class="mega-m">M</span>' : ''}${c.shiny ? '<span class="shiny-mark">✦</span>' : ''}${mon.name}
            ${c.enhance ? `<em class="enh-badge lg">★+${c.enhance}</em>` : ''}
            ${c.mega ? `<span class="mega-chip" title="메가 진화 중">✦ ${Data.megaName(c.megaForm) || 'MEGA'}</span>` : ''}
            ${c.origin === 'raid' ? '<span class="chip" style="font-size:9px;background:rgba(255,215,106,.2);color:#ffe7a3">레이드</span>' : ''}
          </div>
          <div class="p-lv">Lv.${c.lv}</div>
        </div>
        <div class="p-sub">
          ${typeChips(mon.types, true)}
          <span class="cp-chip" title="종족값·개체값·레벨·★강화·메가를 종합한 전투력"><b>CP</b> ${cpv.cp.toLocaleString('ko-KR')}</span>
          <span class="iv-badge rarity-${g.g}" style="font-size:10px;padding:3px 8px"><b>${g.g}</b><span style="opacity:.8">${g.total}</span></span>
          ${c.asleep ? '<span class="chip" style="font-size:9.5px;background:rgba(185,166,255,.2);color:#d9ccff">수면 중</span>' : ''}
        </div>
        ${care.on
          ? `<div class="care-badge">✨ 컨디션 최상! 시간당 자동 경험치 +${care.expPerHour}${care.dayMul > 1 ? ` (${care.dayMul}배 이벤트)` : ''} · 배틀 경험치 +${Math.round(care.battleBonus * 100)}% 적용 중</div>`
          : `<div class="care-hint">포만감·기분·친밀도를 모두 ${care.threshold} 이상으로 유지하면 매시간 <b>다음 레벨 경험치의 10%</b>가 쌓여요 (Lv.${c.lv} → +${care.basePerHour}/시간)</div>`}
        <div class="exp-row">
          <div class="exp-label"><span>EXP</span><span>${c.exp} / ${nextExp}</span></div>
          <div class="bar"><i style="width:${Math.min(100, c.exp / nextExp * 100)}%"></i></div>
        </div>
        <div class="iv-row">
          ${ivBars(c.iv)}
          <span class="iv-total">${c.iv.reduce((a, b) => a + b, 0)}/186</span>
        </div>
        <div class="needs">
          ${NEEDS.map(k => {
            const meta = NEED_META[k];
            const v = Math.round(c.needs[k]);
            return `<div class="need ${v < 25 ? 'low' : ''}" style="--nc:${meta.color}">
              ${icon(meta.icon)}<span class="n-label">${meta.label}</span>
              <div class="bar"><i style="width:${v}%"></i></div>
              <span class="n-val">${v}</span>
            </div>`;
          }).join('')}
        </div>
      </div>

      ${evoCardHtml(c)}
      <div class="actions">
        ${ACTIONS.map(a => {
          const left = a.cd ? S().cdLeft('act_' + a.id, a.cd) : 0;
          const isEvo = a.id === 'evolve';
          if (isEvo && !evoReady) return '';
          return `<button class="act ${left ? 'off' : ''}" data-act="${a.id}" style="--ac:${a.color}">
            <span class="a-ico" style="background:radial-gradient(circle at 35% 30%, ${PType.rgba(a.color, .55)}, rgba(255,255,255,.05))">${icon(a.icon)}</span>
            <span class="a-label">${a.label}</span>
            ${left ? `<span class="a-cd" data-cd="${a.id}">${fmtSec(left)}</span>` : ''}
          </button>`;
        }).join('')}
      </div>
      <p class="hint" style="margin-top:14px">${night ? '🌙 밤에는 잠들면 체력이 빨리 회복돼요.' : '☀️ 낮에는 놀아주기로 기분을 올려 주세요.'}<br><span style="opacity:.8">↔ 파트너를 좌우로 밀면 빙글빙글 돌아요</span></p>
      <div class="home-tiles">
        <button class="h-tile ${questReady ? 'hot' : ''}" id="homeQuest">
          <span class="ht-ico">📋</span>
          <span class="ht-t"><b>일일 퀘스트</b><em>${questDoneN}/${qi.items.length} 완료${questReady ? ' · 받을 보상 ' + questReady : ''}</em></span>
          ${questReady ? `<span class="ht-dot">${questReady}</span>` : ''}
        </button>
        <button class="h-tile ${att.can ? 'hot' : ''}" id="homeAttend">
          <span class="ht-ico">📅</span>
          <span class="ht-t"><b>${att.mi + 1}월 출석부</b><em>${att.n}일째${att.can ? ' · 오늘 보상 받기' : att.monthDone ? ' · 완주!' : ' · 오늘 완료'}</em></span>
          ${att.can ? '<span class="ht-dot">!</span>' : ''}
        </button>
        <button class="h-tile ${eggReady ? 'hot' : ''}" id="homeEgg" style="grid-column:1/-1">
          <span class="ht-ico">🥚</span>
          <span class="ht-t"><b>알 부화장치</b><em>${eggReady ? `부화할 준비가 된 알 ${eggReady}개!` : eggBusy ? `부화 중 ${eggBusy}개 · 남은 알 ${eggStock}개` : eggStock ? `알 보관함에 ${eggStock}개 · 부화장치로 옮겨 주세요` : '가챠에서 알을 뽑아 부화시켜 보세요'}</em></span>
          ${eggReady ? `<span class="ht-dot">${eggReady}</span>` : ''}
        </button>
      </div>
    </div>`;

    const box = el.querySelector('#partnerBox');
    bindPartner(box, c, el);

    const dayBtn = el.querySelector('#dayBadge');
    if (dayBtn) dayBtn.onclick = () => Screens.openDayEvent();
    const qBtn = el.querySelector('#homeQuest');
    if (qBtn) qBtn.onclick = () => Screens.openQuests();
    const aBtn = el.querySelector('#homeAttend');
    if (aBtn) aBtn.onclick = () => Screens.openAttendance();
    const eBtn = el.querySelector('#homeEgg');
    if (eBtn) eBtn.onclick = () => Tabs.go('gacha');

    el.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = () => doAction(btn.dataset.act, c, el);
    });
    const hEvo = el.querySelector('#homeEvolve');
    if (hEvo && !hEvo.disabled) hEvo.onclick = () => evolveFlow(c, el);
    startHomeTicker(el);
  };

  let homeTimer = 0;

  /* ---------------- 파트너 3D 회전 (스와이프 · 관성 · 탄성 복귀) ----------------
     · 터치/마우스 드래그 이동량만큼 rotateY로 빙글빙글
     · 손을 떼면 관성으로 더 돌다가 가장 가까운 정면(360° 배수)으로 스프링 복귀
     · 뒷면(90°~270°)에서는 Showdown 뒷모습 스프라이트로 자연스럽게 넘어감
  ------------------------------------------------------------------------- */
  function bindPartner(box, c, el) {
    if (!box) return;
    const stage = el.querySelector('.stage');
    const rig = el.querySelector('#spinRig');
    const faceFront = rig ? rig.querySelector('img:not(.face-back)') : null;
    const faceBack = rig ? rig.querySelector('img.face-back') : null;
    const nowMs = () => (global.performance && performance.now ? performance.now() : Date.now());

    let angle = 0, vel = 0, dragging = false, pid = null;
    let lastX = 0, lastY = 0, lastT = 0, lastDir = 1;
    let movedX = 0, movedY = 0, spun = 0, raf = 0, tPrev = 0, fxAt = 0, startedAt = 0;
    let suppressUntil = 0;

    function apply() {
      if (!rig) return;
      // 정확히 90°/270°에서 스프라이트가 사라지지 않도록 최소 폭을 확보(종이 두께 느낌)
      const cs = Math.abs(Math.cos(angle * Math.PI / 180));
      const k = cs < 0.2 ? Math.min(6, 0.2 / Math.max(0.015, cs)) : 1;
      rig.style.transform = 'rotateY(' + angle.toFixed(2) + 'deg) scaleX(' + k.toFixed(3) + ')';
      // backface-visibility가 무시되는 브라우저(iOS 구버전)에서도 한쪽 면만 보이도록
      const cosA = Math.cos(angle * Math.PI / 180);
      if (faceFront) faceFront.style.opacity = cosA < -0.0001 ? '0' : '1';
      if (faceBack) faceBack.style.opacity = cosA > 0.0001 ? '0' : '1';
    }

    function sparkle() {
      const t = Date.now();
      if (t - fxAt < 120) return;
      fxAt = t;
      const phase = Math.abs(angle % 720) / 720;
      FX.burstEl(box, phase > 0.5 ? 'spark' : 'heart', 2);
    }

    function react() {
      const s = S().s;
      const cc = s && s.partner;
      if (!cc) return;
      if (S().cdLeft('spin_play', 15)) return;
      S().cdSet('spin_play');
      cc.needs.mood = S().clamp(cc.needs.mood + 2.4, 0, 100);
      cc.needs.love = S().clamp(cc.needs.love + 1.6, 0, 100);
      S().addExp(cc, careGain(2));
      S().save();
      const bubble = el.querySelector('#bubble');
      if (bubble) {
        const lines = ['빙글빙글~ 어지러워!', '한 바퀴 돌았어! 신난다!', '휘잉~ 눈이 핑핑 돌아!', '한 번 더 돌려 줘!'];
        bubble.textContent = lines[Math.floor(Math.random() * lines.length)];
        bubble.classList.remove('pop'); void bubble.offsetWidth; bubble.classList.add('pop');
      }
      FX.burstEl(box, 'star', 12);
      if (global.SFX) global.SFX.spinJoy();
      if (global.UI.syncHud) global.UI.syncHud();
    }

    function step(ts) {
      raf = 0;
      if (!box.isConnected) return;                     // 화면이 다시 그려졌으면 중단
      if (dragging) { tPrev = 0; return; }
      if (!tPrev) tPrev = ts;
      const dt = Math.max(6, Math.min(40, ts - tPrev));
      tPrev = ts;
      const target = Math.round(angle / 360) * 360;      // 가장 가까운 정면
      const slow = Math.abs(vel) < 0.3 || (ts - startedAt) > 4200;
      if (slow) {
        // 임계 감쇠 스프링(목표 각도로 탄성 복귀)
        const w = 9.5;
        const vSec = vel * 1000;
        const acc = (target - angle) * w * w - 2 * w * vSec;
        vel += acc * dt / 1000000;
      } else {
        vel *= Math.pow(0.9972, dt);                     // 관성 감쇠
      }
      angle += vel * dt;
      const off = Math.abs(target - angle);
      if (slow && Math.abs(vel) < 0.02 && off < 0.4) {
        angle = 0; vel = 0;
        apply();
        box.classList.remove('spinning');
        if (stage) stage.classList.remove('grabbing');
        tPrev = 0;
        return;
      }
      apply();
      raf = requestAnimationFrame(step);
    }

    function startLoop() {
      if (raf) return;
      startedAt = nowMs();
      tPrev = 0;
      raf = requestAnimationFrame(step);
    }

    function onDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.isPrimary === false) return;
      dragging = true;
      pid = e.pointerId === undefined ? 'touch' : e.pointerId;
      movedX = 0; movedY = 0;
      lastX = e.clientX; lastY = e.clientY; lastT = nowMs();
      vel = 0; tPrev = 0;
      box.classList.add('spinning');
      if (stage) stage.classList.add('grabbing');
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (stage && stage.setPointerCapture && e.pointerId !== undefined) {
        try { stage.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
      }
    }

    function onMove(e) {
      if (!dragging) return;
      if (pid !== null && e.pointerId !== undefined && e.pointerId !== pid) return;
      const now = nowMs();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      const dt = Math.max(8, now - lastT);
      movedX += Math.abs(dx); movedY += Math.abs(dy);
      if (dx) lastDir = dx > 0 ? 1 : -1;
      const w = Math.max(200, box.getBoundingClientRect().width || 220);
      const d = dx * (360 / (w * 1.15));                  // 폭을 한 번 swipe하면 약 한 바퀴
      angle += d;
      spun += Math.abs(d);
      const v = d / dt;
      vel = vel * 0.6 + v * 0.4;
      lastX = e.clientX; lastY = e.clientY; lastT = now;
      apply();
      if (Math.abs(d) > 0.25) {
        if (global.SFX) global.SFX.swish(Math.min(1, Math.abs(v) / 0.7 + 0.2));
        sparkle();
      }
      if (movedX > 8) suppressUntil = Date.now() + 620;
    }

    function endDrag(e, cancel) {
      if (!dragging) return;
      dragging = false;
      pid = null;
      box.classList.remove('spinning');
      if (stage) {
        stage.classList.remove('grabbing');
        if (stage.releasePointerCapture && e && e.pointerId !== undefined) {
          try { stage.releasePointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
        }
      }
      if (!cancel && movedX > 18 && Math.abs(vel) < 0.06) vel = lastDir * 0.24;   // 살짝 튕김
      vel = Math.max(-3.4, Math.min(3.4, vel));
      if (!cancel && spun > 200) react();
      spun = 0;
      startLoop();
    }

    if (global.PointerEvent) {
      if (stage) {
        stage.addEventListener('pointerdown', onDown);
        stage.addEventListener('pointermove', onMove);
        stage.addEventListener('pointerup', (e) => endDrag(e, false));
        stage.addEventListener('pointercancel', (e) => endDrag(e, true));
        stage.addEventListener('lostpointercapture', (e) => endDrag(e, true));
      }
    } else if (stage) {
      // Pointer Events가 없는 구형 iOS 폴백
      const first = (e) => (e.changedTouches && e.changedTouches[0]) || null;
      const fake = (p) => ({ clientX: p.clientX, clientY: p.clientY, pointerId: undefined, pointerType: 'touch' });
      stage.addEventListener('touchstart', (e) => { const p = first(e); if (p) onDown(fake(p)); }, { passive: true });
      stage.addEventListener('touchmove', (e) => { const p = first(e); if (p) onMove(fake(p)); }, { passive: true });
      stage.addEventListener('touchend', (e) => { const p = first(e); endDrag(p ? fake(p) : null, false); }, { passive: true });
      stage.addEventListener('touchcancel', () => endDrag(null, true), { passive: true });
    }

    box.addEventListener('click', () => {
      if (Date.now() < suppressUntil) return;   // 드래그 직후 클릭은 무시
      pet(c, box);
    });

    apply();
  }

  function startHomeTicker(el) {
    clearInterval(homeTimer);
    /* 20차 패치 — 발열 절감: 매초 querySelectorAll 하지 않고,
       ① 처음 한 번만 노드를 찾아 캐시  ② 값이 실제로 바뀰 때만 DOM에 쓴다. */
    let needNodes = null;
    let cdNodes = [];
    homeTimer = setInterval(() => {
      if (document.hidden) return;              // 백그라운드에서는 UI 갱신을 멈춘다
      if (Tabs.current !== 'home') return;
      try { if (document.body.classList.contains('saver-mode')) return; } catch (e) { /* 무시 */ }
      const c = S().s.partner;
      if (!c) return;
      if (!needNodes) {
        needNodes = Array.from(el.querySelectorAll('.need')).map(n => ({
          node: n, bar: n.querySelector('.bar > i'), val: n.querySelector('.n-val'), last: -1
        }));
        cdNodes = Array.from(el.querySelectorAll('[data-cd]'));
      }
      // 표시 중인 수치만 (바뀐 값만) 부드럽게 갱신
      NEEDS.forEach((k, i) => {
        const st = needNodes[i];
        if (!st) return;
        const v = Math.round(c.needs[k]);
        if (v === st.last) return;
        st.last = v;
        if (st.bar) st.bar.style.width = v + '%';
        if (st.val) st.val.textContent = v;
        st.node.classList.toggle('low', v < 25);
      });
      cdNodes.forEach(n => {
        if (!n.parentNode) return;
        const a = ACTIONS.find(x => x.id === n.dataset.cd);
        if (!a) return;
        const left = S().cdLeft('act_' + a.id, a.cd);
        if (!left) { n.parentElement.classList.remove('off'); n.remove(); }
        else n.textContent = fmtSec(left);
      });
    }, 1000);
  }

  function fmtSec(sec) {
    if (sec >= 60) return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    return sec + '초';
  }

  /** 20차 패치 — 돌보기 경험치도 월요일 '모든 콘텐츠 경험치 2배'를 적용한다 */
  function careGain(n) {
    let mul = 1;
    try { mul = (S().dayEff && S().dayEff().expMul) || 1; } catch (e) { mul = 1; }
    return Math.max(1, Math.round(n * mul));
  }

  function hexToRgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
  }

  function pet(c, box) {
    box.classList.remove('petting'); void box.offsetWidth; box.classList.add('petting');
    FX.burstEl(box, 'heart', 5);
    if (global.SFX) global.SFX.cry(c.id, c.shiny);
    const left = S().cdLeft('tap_pet', 4);
    if (!left) {
      c.needs.love = S().clamp(c.needs.love + 1, 0, 100);
      c.needs.mood = S().clamp(c.needs.mood + 0.8, 0, 100);
      S().addExp(c, careGain(1));
      S().cdSet('tap_pet');
      S().save();
    }
  }

  function refreshHome() { if (Tabs.current === 'home') Screens.home(); }

  async function doAction(id, c, el) {
    const s = S().s;
    const act = ACTIONS.find(a => a.id === id);
    if (!act) return;
    if (act.cd && S().cdLeft('act_' + id, act.cd)) { toast('조금만 기다려 주세요'); return; }
    const box = el.querySelector('#partnerBox');
    const bubble = el.querySelector('#bubble');
    let msg = '', fx = 'heart', kind = 'good';

    if (id === 'meal') {
      if (c.needs.full >= 98) { toast('이미 배가 부른 것 같아요'); return; }
      c.needs.full = S().clamp(c.needs.full + 24, 0, 100);
      c.needs.hp = S().clamp(c.needs.hp + 5, 0, 100);
      S().addExp(c, careGain(9));
      msg = '냠냠! 맛있어!'; fx = 'star';
    } else if (id === 'berry') {
      const has = S().itemCount('oran-berry') > 0;
      if (c.needs.full >= 96 && c.needs.mood >= 96) { toast('지금은 열매를 먹지 않아요'); return; }
      if (has) {
        S().consume('oran-berry', 1);
        c.needs.full = S().clamp(c.needs.full + 20, 0, 100);
        c.needs.hp = S().clamp(c.needs.hp + 12, 0, 100);
        c.needs.mood = S().clamp(c.needs.mood + 4, 0, 100);
        S().addExp(c, careGain(12));
        msg = '달콤한 나무열매! 기운이 나!';
      } else {
        c.needs.full = S().clamp(c.needs.full + 11, 0, 100);
        c.needs.mood = S().clamp(c.needs.mood + 5, 0, 100);
        S().addExp(c, careGain(5));
        msg = '들풀에서 찾은 열매… 맛은 그럭저럭!';
      }
      fx = 'star';
    } else if (id === 'pet') {
      c.needs.love = S().clamp(c.needs.love + 7, 0, 100);
      c.needs.mood = S().clamp(c.needs.mood + 6, 0, 100);
      c.needs.clean = S().clamp(c.needs.clean - 1, 0, 100);
      S().addExp(c, careGain(5));
      msg = '기분이 좋아! 조금 더 가까워진 것 같아.';
    } else if (id === 'play') {
      c.needs.mood = S().clamp(c.needs.mood + 17, 0, 100);
      c.needs.love = S().clamp(c.needs.love + 8, 0, 100);
      c.needs.hp = S().clamp(c.needs.hp - 4, 0, 100);
      c.needs.full = S().clamp(c.needs.full - 4, 0, 100);
      S().addExp(c, careGain(14));
      msg = '정말 재밌었어! 다음에 또 놀자!'; fx = 'note';
    } else if (id === 'wash') {
      c.needs.clean = S().clamp(c.needs.clean + 50, 0, 100);
      c.needs.mood = S().clamp(c.needs.mood + 3, 0, 100);
      S().addExp(c, careGain(7));
      msg = '뽀득뽀득! 기분까지 상쾌해졌어.'; fx = 'bubble';
    } else if (id === 'clean') {
      if (c.needs.clean >= 100) { toast('이미 깨끗해요'); return; }
      c.needs.clean = S().clamp(c.needs.clean + 50, 0, 100);
      c.needs.mood = S().clamp(c.needs.mood + 5, 0, 100);
      c.needs.love = S().clamp(c.needs.love + 2, 0, 100);
      S().addExp(c, careGain(6));
      msg = '우리 집이 반짝반짝해졌어!'; fx = 'spark';
    } else if (id === 'sleep') {
      c.asleep = !c.asleep;
      if (c.asleep) {
        c.needs.mood = S().clamp(c.needs.mood + 6, 0, 100);
        msg = isNightNow() ? '불을 꺼 줄게… 잘 자.' : '낮잠도 좋아… 스르륵.';
        fx = 'spark';
      } else {
        c.needs.hp = S().clamp(c.needs.hp + 12, 0, 100);
        msg = '잘 잤어! 개운해!';
      }
      S().addExp(c, careGain(4));
    } else if (id === 'evolve') {
      return evolveFlow(c, el);
    }

    if (act.cd) S().cdSet('act_' + id);
    s.stats.care = (s.stats.care || 0) + 1;
    S().questAdd('care', 1);
    const METRIC_BY_ACT = { meal: 'feed', berry: 'feed', play: 'play', pet: 'pet', wash: 'clean', clean: 'clean' };
    if (METRIC_BY_ACT[id]) S().questAdd(METRIC_BY_ACT[id], 1);
    S().save();
    if (global.SFX) global.SFX.care(id === 'sleep' && !c.asleep ? 'wake' : id);
    if (fx) FX.burstEl(box, fx, id === 'wash' ? 16 : 9);
    if (bubble) {
      bubble.textContent = msg;
      bubble.classList.remove('pop'); void bubble.offsetWidth; bubble.classList.add('pop');
    }
    if (id === 'sleep') {
      box.classList.toggle('asleep', c.asleep);
    }
    // 레벨업 / 진화 확인
    const before = c.lv;
    await null;
    refreshHome();
    checkGrowth(c);
  }

  function checkGrowth(c) {
    const g = S().grade(c.iv);
    if (S().evoCandidates(c).length) {
      toast('진화할 수 있어요! 홈의 진화 버튼을 눌러 주세요.', 'good', 3200);
    }
  }

  /** 홈 파트너 정보 — 진화 조건·대상·진화 버튼 */
  function evoCardHtml(c) {
    const plan = S().evoPlan(c);
    const mon = Data.mon(c.id);
    if (plan.final) {
      return `<div class="evo-card final">
        <span class="ec-badge">최종 진화</span>
        <span class="ec-t">${mon.name}은(는) 여기서 완성! 더 진화하지 않아요.</span>
      </div>`;
    }
    const opt = plan.best || plan.options[0];
    if (!opt) return '';
    const others = plan.options.length - 1;
    return `<div class="evo-card ${plan.canEvolve ? 'ready' : ''}">
      <div class="ec-art">${imgArt(opt.to, c.shiny)}</div>
      <div class="ec-body">
        <div class="ec-head"><b>${opt.toName}(으)로 진화</b>${plan.canEvolve ? '<span class="ec-ok">조건 충족!</span>' : '<span class="ec-no">조건 미충족</span>'}</div>
        <div class="ec-cond">${opt.met ? '진화 준비 완료' : (opt.why || opt.cond)}${opt.item ? ` · ${opt.itemName} 보유 ${opt.have}` : ''}${others > 0 ? ` · 외 ${others}종` : ''}</div>
      </div>
      <button class="btn sm ${plan.canEvolve ? 'primary' : 'ghost'}" id="homeEvolve" ${plan.canEvolve ? '' : 'disabled'}>진화하기</button>
    </div>`;
  }

  /** 7차 패치 — 분기 진화가 여러 개면 대상을 고르는 시트를 띄운다 */
  function pickEvolveTarget(plan, c) {
    const met = plan.options.filter(o => o.met);
    return new Promise((resolve) => {
      const html = `<div class="sheet-grip"></div>
        <h3>진화 대상 선택</h3>
        <p class="sheet-sub">${Data.name(c.id)}이(가) 진화할 수 있는 대상이 ${met.length}개예요. 원하는 진화를 골라 주세요.</p>
        <div class="evo-box" style="margin-top:10px">
          ${met.map((o) => `<div class="evo-row on">
            <div class="evo-art">${imgArt(o.to, c.shiny)}</div>
            <div class="grow">
              <div class="evo-n">${o.toName}</div>
              <div class="evo-c">${o.cond}${o.item ? ` · ${o.itemName} 보유 ${o.have}` : ''}</div>
              <div class="evo-s ok">✓ 진화 가능</div>
              <button class="btn sm primary evo-pick" data-evopick="${o.to}" type="button">${o.toName}(으)로 진화</button>
            </div></div>`).join('')}
        </div>
        <button class="btn ghost wide" id="evoPickClose" style="margin-top:10px">취소</button>`;
      modal(html, (root) => {
        root.querySelectorAll('[data-evopick]').forEach((n) => {
          n.onclick = () => { closeModal(); resolve(Number(n.dataset.evopick)); };
        });
        root.querySelector('#evoPickClose').onclick = () => { closeModal(); resolve(0); };
      }, { tall: true });
    });
  }

  async function evolveFlow(c, el) {
    const plan = S().evoPlan(c);
    let target = plan.best;
    if (!plan.canEvolve || !target) {
      return toast(plan.final ? '최종 진화라 더 진화할 수 없어요.' : '아직 진화 조건을 채우지 못했어요.', 'warn');
    }
    const metList = plan.options.filter(o => o.met);
    if (metList.length > 1) {
      const picked = await pickEvolveTarget(plan, c);
      if (!picked) return;
      target = metList.find(o => o.to === picked) || target;
    }
    const ok = await confirmBox(
      `${Data.name(c.id)}이(가) ${target.toName}(으)로 진화합니다.\n` +
      (target.item ? `${target.itemName} 1개를 사용합니다.\n` : '') +
      '계속할까요?', '진화!');
    if (!ok) return;
    const res = await playEvolveFx({
      fromId: c.id, toId: target.to, shiny: c.shiny,
      apply: () => S().evolveTo(c, target.to),
      el: el || document.getElementById('scr-home')
    });
    if (!res || !res.ok) return toast((res && res.msg) || '진화하지 못했어요', 'warn');
    toast(`축하합니다! ${res.toName}(으)로 진화했어요!`, 'good', 3000);
    refreshHome();
    if (global.UI && global.UI.syncHud) global.UI.syncHud();
    if (global.UI && global.UI.checkQuestToast) global.UI.checkQuestToast();
  }

  /* ---------------- 진화 연출 (5차 패치) ----------------
     · 플래시 → 실루엣 변환 → 파티클 → 새 모습 + 축하 오버레이
     · 홈 · 박스 상세 · 가방 어디서 호출해도 같은 연출을 재생한다.
     · opts.apply() 는 실루엣 단계에서 호출되어 실제 진화를 수행한다.
  ------------------------------------------------------------------------- */
  /* ======================================================================
     7차 패치 — 자동 연속 도전 'OLED 배터리 절전 모드'
     · 순수 검정 배경 + 진행 현황만 표시 (무거운 연출·파티클 생략)
     ====================================================================== */
  /* 7차 패치 — 절전 모드 수면 이미지 후보 (1~9세대 스타팅 27종 + 피카츄·이브이, 1장 = 1마리) */
  const SLEEP_IDS = [
    1, 4, 7, 152, 155, 158, 252, 255, 258, 387, 390, 393, 495, 498, 501,
    650, 653, 656, 722, 725, 728, 810, 813, 816, 906, 909, 912, 25, 133
  ];
  /** 진짜 자고 있는 포즈(Pokémon Sleep) 자산이 있는 도감번호 */
  const SLEEP_POSE = [1, 4, 7, 152, 155, 158, 252, 255, 258, 387, 390, 393, 906, 909, 912, 25, 133];
  function pickSleepId(exclude) {
    const pool = SLEEP_IDS.filter(id => id !== exclude);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  const Saver = {
    on: false, node: null, timer: 0, base: null, wins: 0, exp: 0, sleepId: 0,
    ultra: false, cache: {},
    start() {
      if (this.on) return;
      this.on = true;
      document.body.classList.add('saver-mode');
      document.body.classList.add('saver-on');    // 20차 패치 — 배경 무한 애니메이션 정지용
      /* 13차 패치 — ❄️ 초절전이면 절전 화면도 애니메이션·자장가·잦은 갱신 없이 간다 */
      this.ultra = document.body.classList.contains('ultra-power');
      this.cache = {};
      const s = S().s;
      this.base = {
        battles: (s.stats && s.stats.battles) || 0,
        catches: (s.stats && s.stats.catches) || 0,
        coins: s.trainer.coins || 0
      };
      this.wins = 0;
      this.exp = 0;
      const c = s.partner;
      const sid = pickSleepId();
      this.sleepId = sid;
      const sleepName = Data.name(sid);
      const sleepSrc = `assets/sleep/${sid}.png`;
      const art = `<img src="${sleepSrc}" alt="${sleepName}가 자고 있어요" onerror="this.style.display='none'">`;
      const node = document.createElement('div');
      node.id = 'saverLayer';
      node.className = 'saver-layer';
      node.setAttribute('role', 'dialog');
      node.setAttribute('aria-label', '절전 모드 자동 연속 도전');
      node.innerHTML = `
        <div class="sv-top"><b>절전 모드</b><em>자동 연속 도전 중</em></div>
        <div class="sv-mid">
          <div class="sv-pet sleep" data-sleep="${sid}">${art}<span class="sv-zzz">z<small>z</small><i>Z</i></span></div>
          <div class="sv-name">💤 ${sleepName}가 새근새근 자고 있어요</div>
          <div class="sv-sleepbgm">${this.ultra ? '❄️ 초절전 — 연출·소리를 껐습니다'
            : (s.settings && s.settings.bgm === false) ? '배경음악 꺼짐'
            : (S().ecoBattleSfx && !S().ecoBattleSfx()) ? '🎵 포근한 자장가가 흐릅니다 · 전투음 꺼짐'
            : '🎵 포근한 자장가가 흐릅니다'}</div>
          <div class="sv-stats">
            <div class="sv-cell"><b id="svRuns">0</b><span>도전</span></div>
            <div class="sv-cell"><b id="svWins">0</b><span>승리</span></div>
            <div class="sv-cell"><b id="svCoins">0</b><span>누적 코인</span></div>
            <div class="sv-cell"><b id="svExp">0</b><span>누적 경험치</span></div>
            <div class="sv-cell"><b id="svCatch">0</b><span>포획</span></div>
          </div>
        </div>
        <div class="sv-btns">
          <button class="btn ghost wide" id="svWake">절전 해제</button>
          <button class="btn wide sv-stop" id="svStop">자동 연속 중지</button>
        </div>`;
      document.body.appendChild(node);
      this.node = node;
      /* 9차 패치 — 절전 화면이 켜지면 배후의 입자를 모두 지우고 rAF 루프도 멈춘다.
         (CSS 무한 애니메이션은 body.saver-mode 규칙이 animation-play-state:paused 로 세운다)
         13차 패치 — ❄️ 초절전에서는 자장가도 켜지 않고 BGM·효과음을 모두 멈춘다. */
      try { FX.clear(); } catch (e) { /* 무시 */ }
      if (this.ultra) {
        try { if (global.BGM && global.BGM.pause) global.BGM.pause(); } catch (e) { /* 무시 */ }
      } else {
        /* 9차 패치 — 배틀/탐험 BGM 대신 포근한 자장가로 전환 */
        try { if (global.BGM && global.BGM.saverMode) global.BGM.saverMode(true); } catch (e) { /* 무시 */ }
      }
      node.querySelector('#svWake').onclick = () => { this.stop(); toast('일반 화면으로 돌아왔어요'); };
      node.querySelector('#svStop').onclick = () => {
        this.stop();
        if (global.BattleView && global.BattleView._autoStop !== undefined) global.BattleView._autoStop = true;
        /* 19차 패치 — 절전 화면을 내리면 연속 도전 자체를 끝낸다.
           (예전에는 배틀 화면만 닫혀, 나중에 앱을 내렸다 올리면 자동 연속이 다시 시작됐다) */
        if (global.Screens && global.Screens.chainStop) global.Screens.chainStop();
        if (global.BattleView && global.BattleView.close) global.BattleView.close();
        if (global.Screens && global.Screens.explore) { if (global.UI.Tabs) global.UI.Tabs.go('explore'); }
        toast('자동 연속 도전을 멈췄어요');
      };
      this.refresh();
      /* 13차 패치 — 초절전 절전 화면은 2초에 한 번, 바뀐 값만 갱신한다 */
      this.timer = setInterval(() => this.refresh(), this.ultra ? 2000 : 1000);
    },
    stop() {
      if (!this.on) return;
      this.on = false;
      this.ultra = false;
      this.cache = {};
      document.body.classList.remove('saver-mode');
      document.body.classList.remove('saver-on');
      if (this.timer) { clearInterval(this.timer); this.timer = 0; }
      if (this.node && this.node.parentNode) this.node.parentNode.removeChild(this.node);
      this.node = null;
      /* 9차 패치 — 절전 화면을 끄면 원래 배경음악으로 복귀 */
      try { if (global.BGM && global.BGM.saverMode) global.BGM.saverMode(false); } catch (e) { /* 무시 */ }
    },
    /**
     * 승리 수·보상은 배틀 결과에서 직접 알려 준다.
     * 8차 패치 — 코인·경험치가 실제 세이브에 반영된 "직후" 값으로 바로 갱신되도록
     *  bump('win', { coins, exp }) 형태로 보상액을 함께 받아 즉시 refresh 한다.
     */
    bump(kind, reward) {
      if (reward) {
        if (reward.exp) this.exp = (this.exp || 0) + reward.exp;
      }
      if (kind === 'win') {
        this.wins += 1;
        if (this.on && this.wins % 5 === 0) this.swapSleep();
      }
      if (this.on) this.refresh();
    },
    /** 잠든 친구를 가끔 바꿔 준다 (1장 = 1마리). 초절전에서는 그림 교체(DOM·디코딩)도 하지 않는다 */
    swapSleep() {
      if (!this.node || this.ultra) return;
      const sid = pickSleepId(this.sleepId);
      this.sleepId = sid;
      const name = Data.name(sid);
      const img = this.node.querySelector('.sv-pet img');
      if (img) { img.src = `assets/sleep/${sid}.png`; img.alt = `${name}가 자고 있어요`; }
      const pet = this.node.querySelector('.sv-pet');
      if (pet) pet.setAttribute('data-sleep', sid);
      const nm = this.node.querySelector('.sv-name');
      if (nm) nm.textContent = `💤 ${name}가 새근새근 자고 있어요`;
    },
    refresh() {
      if (!this.on || !this.node || !this.base) return;
      const s = S().s;
      const b = this.base;
      /* 13차 패치 — 칸의 값이 실제로 바뀰 때만 텍스트를 건드린다(1초마다 DOM·레이아웃 재계산 금지) */
      const set = (id, v) => {
        if (this.cache[id] === v) return;
        const n = this.node.querySelector('#' + id);
        if (!n) return;
        this.cache[id] = v;
        n.textContent = v;
      };
      /* 코인은 세이브의 실제 값(차이)을 그대로 보여 준다 — 화면과 저장이 어긋나지 않게 */
      const coinDelta = Math.max(0, (s.trainer.coins || 0) - b.coins);
      const exp = Math.max(0, this.exp || 0);
      set('svRuns', Math.max(0, ((s.stats && s.stats.battles) || 0) - b.battles));
      set('svWins', this.wins);
      set('svCoins', '+' + coinDelta.toLocaleString('ko-KR'));
      set('svExp', '+' + exp.toLocaleString('ko-KR'));
      set('svCatch', Math.max(0, ((s.stats && s.stats.catches) || 0) - b.catches));
    }
  };

  async function playEvolveFx(opts) {
    const o = opts || {};
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const fromArt = o.fromId ? imgArt(o.fromId, o.shiny) : '';
    const layer = document.createElement('div');
    layer.className = 'evo-fx';
    layer.innerHTML = `<div class="efx-flash"></div>
      <div class="efx-rays"></div>
      <div class="efx-rings"><i></i><i></i><i></i></div>
      <div class="efx-core" id="efxCore"><div class="efx-art">${fromArt}</div><div class="efx-sil">${fromArt}</div></div>
      <div class="efx-label" id="efxLabel"><span>진화 중…</span></div>`;
    document.body.appendChild(layer);
    if (global.SFX) global.SFX.evolve();
    const core = layer.querySelector('#efxCore');
    if (core) FX.burstEl(core, 'star', 24);
    await wait(140);
    layer.classList.add('charging');          // 플래시 + 실루엣으로 서서히 변함
    await wait(780);
    let res = null;
    try { res = o.apply ? o.apply() : null; } catch (e) { res = { ok: false, msg: (e && e.message) || '진화 실패' }; }
    if (!res || res.ok === false) {
      layer.classList.add('out');
      await wait(360);
      layer.remove();
      return res || { ok: false, msg: '진화하지 못했어요' };
    }
    const toId = res.to || o.toId || o.fromId;
    if (core) {
      const art = imgArt(toId, o.shiny);
      core.querySelector('.efx-art').innerHTML = art;
      core.querySelector('.efx-sil').innerHTML = art;
      core.classList.add('pop');
      FX.burstEl(core, 'star', 38);
    }
    if (global.SFX) global.SFX.levelUp(1);
    /* 7차 패치 — 진화 완성 순간의 짧은 화면 임팩트 (과하지 않게 1회) */
    layer.classList.add('evo-impact');
    FX.screenFlash && FX.screenFlash('evolve');
    setTimeout(() => layer.classList.remove('evo-impact'), 420);
    const label = layer.querySelector('#efxLabel');
    if (label) label.innerHTML = `<span class="evx-done">✦ 축하합니다! ✦</span><b>${res.toName || Data.name(toId)}(으)로 진화!</b>`;
    // 실루엣은 걷히고 새 모습이 드러난다
    layer.classList.remove('charging');
    layer.classList.add('reveal');
    await wait(1300);
    layer.classList.add('out');
    await wait(420);
    layer.remove();
    return res;
  }


  /* ---------------- 메가 진화 연출 ---------------- */
  function megaDnaHtml() {
    let out = '';
    const n = 26;
    for (let i = 0; i < n; i++) {
      const top = (i / (n - 1)) * 100;
      const phase = i % 2 ? 1 : -1;
      out += `<i style="--y:${top.toFixed(1)}%;--ph:${phase};--d:${(i * 0.045).toFixed(2)}s"></i>`;
    }
    return out;
  }

  /** 무지개 · DNA 메가 진화 연출 (약 2.9초) */
  async function playMegaFx(c) {
    const artId = Data.artIdFor(c);
    const layer = document.createElement('div');
    layer.className = 'mega-fx';
    layer.innerHTML = `
      <div class="mf-rainbow"></div>
      <div class="mf-rays"></div>
      <div class="mf-dna">${megaDnaHtml()}</div>
      <div class="mf-core"><img src="${Data.art(artId, c.shiny)}" data-id="${artId}" data-mega-base="${c.id}" data-shiny="${c.shiny ? 1 : 0}" onerror="PMG.imgError(this)" alt=""></div>
      <div class="mf-label"><span>MEGA</span><b>EVOLUTION</b></div>`;
    document.body.appendChild(layer);
    if (global.SFX) {
      global.SFX.mega();
      setTimeout(() => { if (artId !== c.id && global.SFX) global.SFX.cry(artId, c.shiny); }, 1250);
    }
    FX.burstEl(layer.querySelector('.mf-core'), 'star', 30);
    await new Promise(r => setTimeout(r, 2500));
    FX.burstEl(layer.querySelector('.mf-core'), 'star', 26);
    layer.classList.add('out');
    await new Promise(r => setTimeout(r, 520));
    layer.remove();
  }

  /* ---------------- ★강화 연출 ---------------- */
  async function playEnhanceFx(el, level) {
    const layer = document.createElement('div');
    layer.className = 'enh-fx';
    layer.innerHTML = `<div class="ef-rings"><i></i><i></i><i></i></div>
      <div class="ef-core"><span>★+${level || 1}</span></div>`;
    document.body.appendChild(layer);
    if (el) FX.burstEl(el, 'star', 30);
    if (global.SFX) global.SFX.enhance();
    await new Promise(r => setTimeout(r, 1150));
    layer.classList.add('out');
    await new Promise(r => setTimeout(r, 380));
    layer.remove();
  }

  /* ---------------- 퀘스트 알림 (완료 시 토스트 + HUD 갱신) ---------------- */
  function checkQuestToast() {
    if (!S().s) return;
    const ready = S().questReady();
    const seen = global.__questSeen === undefined ? 0 : global.__questSeen;
    if (ready > seen) toast(`일일 퀘스트 보상 ${ready}개를 받을 수 있어요!`, 'good', 2600);
    global.__questSeen = ready;
    if (global.UI && global.UI.syncHud) global.UI.syncHud();
  }

  /* ---------------- 트레이너 닉네임 ---------------- */
  function openNickname() {
    const name = (S().s.trainer.name || '').replace(/"/g, '&quot;');
    const html = `<div class="sheet-grip"></div>
      <h3>트레이너 닉네임</h3>
      <p class="sheet-sub">상단에 표시될 이름이에요. 최대 12자.</p>
      <input id="nickInput" class="nick-input" maxlength="12" value="${name}" placeholder="트레이너 이름" autocomplete="off" enterkeyhint="done">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px">
        <button class="btn ghost" id="nickNo">취소</button>
        <button class="btn primary" id="nickYes">저장</button>
      </div>`;
    modal(html, (root) => {
      const input = root.querySelector('#nickInput');
      const save = () => {
        const v = S().setTrainerName(input.value);
        if (!v) { toast('이름을 입력해 주세요', 'warn'); input.focus(); return; }
        closeModal();
        if (global.UI.syncHud) global.UI.syncHud();
        toast(`닉네임을 '${v}'(으)로 바꿨어요!`, 'good');
      };
      root.querySelector('#nickYes').onclick = save;
      root.querySelector('#nickNo').onclick = () => closeModal();
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
      setTimeout(() => { try { input.focus(); input.select(); } catch (e) { /* 무시 */ } }, 140);
    });
  }

  /** 배경 애니메이션 on/off (기본 OFF — iOS 발열·배터리 절약) */
  function applyBgfx(on) {
    try { document.body.classList.toggle('no-bgfx', !on); } catch (e) { /* 무시 */ }
  }

  /** 9차 패치 — 발열 절감(저전력 연출): 무거운 CSS 애니메이션·블러·파티클을 가볍게. 기본 켜짐
   *  13차 패치 — 2단계(기본 절전 / ❄️ 초절전)로 확장. applyLowPower 는 예전 이름의 호환용이다. */
  function applyEcoMode(mode) {
    const m = (mode === 'ultra' || mode === 'off') ? mode : 'basic';
    try {
      const b = document.body.classList;
      b.toggle('low-power', m === 'basic');
      b.toggle('ultra-power', m === 'ultra');
    } catch (e) { /* 무시 */ }
    if (typeof FX !== 'undefined' && FX) {
      FX.lowPower = m !== 'off';
      FX.ultraPower = m === 'ultra';
      /* 초절전으로 들어가면 쌓여 있던 파티클과 rAF 루프를 바로 정리 */
      if (FX.ultraPower) { try { FX.clear(); } catch (e) { /* 무시 */ } }
    }
    return m;
  }
  function applyLowPower(on) {
    return applyEcoMode(on === false ? 'off' : 'basic') !== 'off';
  }

  /* ---------------- 설정 ---------------- */
  function openSettings() {
    const s = S().s;
    const sample = s.partner ? s.partner.id : 6;
    const shiny = s.partner ? s.partner.shiny : false;
    const mode = Data.artMode;
    const eco = S().ecoMode();
    const html = `<div class="sheet-grip"></div>
      <h3>설정</h3>
      <p class="sheet-sub">그래픽 스타일을 언제든 바꿀 수 있어요.</p>
      <div class="sec-head" style="margin:16px 2px 8px"><div><h2 style="font-size:14px">그래픽 스타일</h2></div></div>
      <div class="art-mode-grid">
        <button class="art-mode ${mode === 'showdown' ? 'on' : ''}" data-mode="showdown">
          <div class="am-preview"><img src="${Data.showdown(sample, shiny)}" data-id="${sample}" data-shiny="${shiny ? 1 : 0}" onerror="PMG.imgError(this)" alt=""></div>
          <b>3D 움직이는 그래픽</b><span>배틀 애니메이션 · 기본</span>
        </button>
        <button class="art-mode ${mode === 'artwork' ? 'on' : ''}" data-mode="artwork">
          <div class="am-preview"><img src="${Data.artwork(sample, shiny)}" data-id="${sample}" data-shiny="${shiny ? 1 : 0}" onerror="PMG.imgError(this)" alt=""></div>
          <b>고해상도 일러스트</b><span>공식 아트워크</span>
        </button>
      </div>
      <div class="set-list">
        <div class="set-row"><div><div class="sr-t">효과음</div><div class="sr-d">버튼 · 돌보기 · 배틀 · 울음소리</div></div>
          <button class="switch ${s.settings.sound !== false ? 'on' : ''}" data-toggle="sound"><i></i></button></div>
        <div class="set-row"><div><div class="sr-t">배경음악(BGM)</div><div class="sr-d">화면마다 다른 칩튠 멜로디</div></div>
          <button class="switch ${s.settings.bgm !== false ? 'on' : ''}" data-toggle="bgm"><i></i></button></div>
        <div class="set-row"><div><div class="sr-t">파티클 효과</div><div class="sr-d">하트·별·물방울 연출</div></div>
          <button class="switch ${s.settings.particles !== false ? 'on' : ''}" data-toggle="particles"><i></i></button></div>
        <div class="set-row"><div><div class="sr-t">배경 애니메이션</div><div class="sr-d">오로라·별·링 움직임 · 끄면 발열·배터리 절약</div></div>
          <button class="switch ${s.settings.bgfx === true ? 'on' : ''}" data-toggle="bgfx"><i></i></button></div>
        <div class="set-row block">
          <div><div class="sr-t">발열 · 절전 단계</div><div class="sr-d">아이폰 발열을 줄여요 · 3D 움직이는 포켓몬은 어느 단계에서도 그대로 움직입니다</div></div>
          <div class="eco-seg" role="radiogroup" aria-label="절전 단계">
            <button class="eco-opt ${eco === 'basic' ? 'on' : ''}" data-eco="basic" role="radio" aria-checked="${eco === 'basic'}">
              <b>기본 절전</b><span>무한 애니메이션 · 큰 그림자 · 파티클을 줄여요</span>
            </button>
            <button class="eco-opt ${eco === 'ultra' ? 'on' : ''}" data-eco="ultra" role="radio" aria-checked="${eco === 'ultra'}">
              <b>❄️ 초절전</b><span>블러 · 파티클 · 모든 연출을 멈춰 발열 최소</span>
            </button>
            <button class="eco-opt ${eco === 'off' ? 'on' : ''}" data-eco="off" role="radio" aria-checked="${eco === 'off'}">
              <b>절전 끄기</b><span>모든 화려한 연출 사용 (발열 높음)</span>
            </button>
          </div>
        </div>
        <div class="set-row"><div><div class="sr-t">절전 모드 전투 효과음</div><div class="sr-d">절전 화면·❄️ 초절전에서도 공격·피격·포획 소리를 냅니다 · 끄면 BGM만</div></div>
          <button class="switch ${s.settings.ecoBattleSfx === true ? 'on' : ''}" data-toggle="ecoBattleSfx"><i></i></button></div>
        <div class="set-row"><div><div class="sr-t">트레이너 닉네임</div><div class="sr-d">상단에 표시되는 이름</div></div>
          <button class="btn sm ghost" id="setNick">'${s.trainer.name || '트레이너'}' 수정</button></div>
        <div class="set-row"><div><div class="sr-t">야생 포획률 보너스</div><div class="sr-d">트레이너 레벨당 +0.2% · 최대 +10%</div></div>
          <span class="chip" style="font-size:10px;color:#ffe7a3">Lv.${s.trainer.level} · +${Math.round(S().catchBonus() * 100)}%</span></div>
        <div class="set-row"><div><div class="sr-t">메가 진화</div><div class="sr-d">하루 1마리 · 파트너·박스 상세에서 발동</div></div>
          <span class="chip" style="font-size:10px">${S().megaAvailable() ? '오늘 사용 가능' : '오늘 사용함' + (S().megaTodayName() ? ' · ' + S().megaTodayName() : '')}</span></div>
        <div class="set-row block"><div><div class="sr-t">세이브 복사 · 파일 저장 (내보내기)</div><div class="sr-d">카톡은 10만 자가 넘으면 잘리니 파일 저장(.json)이 가장 안전해요</div></div>
          <div class="save-row">
            <button class="btn sm primary" id="setExport">세이브 복사</button>
            <button class="btn sm ghost" id="setExportFile">파일로 저장</button>
            <button class="btn sm ghost" id="setSelectAll" hidden>전체 선택</button>
          </div>
          <textarea id="saveOut" class="save-code" rows="4" hidden readonly placeholder="여기에 세이브 코드가 표시돼요"></textarea>
        </div>
        <div class="set-row block"><div><div class="sr-t">세이브 불러오기 (붙여넣기 · 파일)</div><div class="sr-d">세이브 파일(.json/.txt)을 고르거나 코드를 붙여넣으세요</div></div>
          <textarea id="setImportText" class="save-code" rows="3" placeholder="세이브 코드를 붙여넣어 주세요"></textarea>
          <div class="save-row">
            <button class="btn sm ghost" id="setImport">코드 불러오기</button>
            <button class="btn sm primary" id="setImportFileBtn">파일에서 불러오기</button>
            <input type="file" id="setImportFile" accept=".json,.txt,application/json,text/plain" hidden>
          </div>
        </div>
        <div class="set-row"><div><div class="sr-t">저장 데이터 초기화</div><div class="sr-d">모든 친구와 진행 상황이 사라집니다</div></div>
          <button class="btn sm ghost" id="setReset" style="color:#ff9ab0">초기화</button></div>
      </div>
      <p class="hint" style="text-align:left;margin-top:14px">수록 포켓몬 1,025마리 · 1~9세대<br>일부 최신 포켓몬은 애니메이션 대신 일러스트로 표시됩니다.</p>
      <button class="btn ghost wide" id="setClose" style="margin-top:12px">닫기</button>`;

    modal(html, (root) => {
      root.querySelectorAll('[data-mode]').forEach(btn => {
        btn.onclick = () => {
          const m = btn.dataset.mode;
          Data.setArtMode(m);
          if (!S().s.settings) S().s.settings = {};
          S().s.settings.artMode = m;
          S().save();
          root.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
          toast(m === 'showdown' ? '움직이는 그래픽으로 전환했어요' : '고해상도 일러스트로 전환했어요', 'good');
          setTimeout(() => {
            const cur = Tabs.current;
            if (Screens[cur]) Screens[cur]();
            if (cur !== 'home' && Screens.home) Screens.home();
          }, 220);
        };
      });
      const snd = root.querySelector('[data-toggle="sound"]');
      if (snd) snd.onclick = () => {
        const on = !(S().s.settings.sound !== false);
        S().s.settings.sound = on;
        S().save();
        snd.classList.toggle('on', on);
        if (global.SFX) global.SFX.setEnabled(on);
        toast(on ? '효과음 켜짐' : '효과음 꺼짐');
      };
      const tg = root.querySelector('[data-toggle="particles"]');
      if (tg) tg.onclick = () => {
        const on = !(S().s.settings.particles !== false);
        S().s.settings.particles = on;
        S().save();
        tg.classList.toggle('on', on);
        toast(on ? '파티클 효과 켜짐' : '파티클 효과 꺼짐');
      };
      const bgmSw = root.querySelector('[data-toggle="bgm"]');
      if (bgmSw) bgmSw.onclick = () => {
        const on = !(S().s.settings.bgm !== false);
        S().s.settings.bgm = on;
        S().save();
        bgmSw.classList.toggle('on', on);
        if (global.BGM) global.BGM.setEnabled(on);
        toast(on ? '배경음악 켜짐' : '배경음악 꺼짐');
      };
      const bgfxSw = root.querySelector('[data-toggle="bgfx"]');
      if (bgfxSw) bgfxSw.onclick = () => {
        const on = !(S().s.settings.bgfx === true);
        S().s.settings.bgfx = on;
        S().save();
        bgfxSw.classList.toggle('on', on);
        applyBgfx(on);
        toast(on ? '배경 애니메이션 켜짐 (발열 증가)' : '배경 애니메이션 꺼짐 (발열·배터리 절약)');
      };
      /* 14차 패치 — 절전 모드(절전 화면·❄️ 초절전) 전투 효과음 온오프 */
      const ecoSfxSw = root.querySelector('[data-toggle="ecoBattleSfx"]');
      if (ecoSfxSw) ecoSfxSw.onclick = () => {
        const on = S().setEcoBattleSfx(!S().ecoBattleSfx());
        ecoSfxSw.classList.toggle('on', on);
        if (on && global.SFX) global.SFX.hit(1, false);   // 켠 순간 한 번 들려 준다
        toast(on ? '절전 모드에서도 전투 효과음이 납니다' : '절전 모드에서는 배경음악(BGM)만 나옵니다', 'good', 2400);
      };
      /* 13차 패치 — 발열 · 절전 단계 (기본 절전 / ❄️ 초절전 / 끄기) */
      root.querySelectorAll('[data-eco]').forEach(btn => {
        btn.onclick = () => {
          const m = S().setEcoMode(btn.dataset.eco);
          applyEcoMode(m);
          root.querySelectorAll('[data-eco]').forEach(b => {
            const on = b.dataset.eco === m;
            b.classList.toggle('on', on);
            b.setAttribute('aria-checked', on ? 'true' : 'false');
          });
          if (global.UI && global.UI.syncHud) global.UI.syncHud();
          toast(m === 'ultra'
            ? '❄️ 초절전 — 블러·연출·파티클을 모두 멈췄어요 (3D는 그대로)'
            : m === 'basic'
              ? '기본 절전 — 무한 애니메이션과 큰 그림자를 줄였어요'
              : '절전 끄기 — 화려한 연출을 모두 사용해요 (발열 높음)', 'good', 3000);
        };
      });
      // ---- 세이브 코드 내보내기 / 불러오기 (iOS 사파리 ↔ 홈 화면 앱) ----
      const exBtn = root.querySelector('#setExport');
      const outBox = root.querySelector('#saveOut');
      const selAll = root.querySelector('#setSelectAll');
      if (exBtn) exBtn.onclick = async () => {
        let code = '';
        try { code = S().exportSave(); } catch (e) { return toast('세이브를 만들지 못했어요', 'warn'); }
        if (outBox) {
          outBox.hidden = false;
          outBox.value = code;
          try { outBox.focus(); outBox.select(); } catch (e) { /* 무시 */ }
        }
        if (selAll) selAll.hidden = false;
        let copied = false;
        try {
          if (global.navigator && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(code);
            copied = true;
          }
        } catch (e) { copied = false; }
        if (!copied && outBox) { try { outBox.select(); document.execCommand && document.execCommand('copy'); copied = true; } catch (e) { /* 무시 */ } }
        toast(copied ? '세이브 코드를 클립보드에 복사했어요' : '세이브 코드를 만들었어요 — 길게 눌러 전체 복사해 주세요', 'good', 3400);
      };
      if (selAll) selAll.onclick = () => {
        if (!outBox) return;
        try { outBox.focus(); outBox.select(); } catch (e) { /* 무시 */ }
        toast('전체 선택했어요 — 복사해 주세요', 'good', 1800);
      };
      const exFileBtn = root.querySelector('#setExportFile');
      if (exFileBtn) exFileBtn.onclick = () => {
        let code = '';
        try { code = S().exportSave(); } catch (e) { return toast('세이브를 만들지 못했어요', 'warn'); }
        try {
          const blob = new Blob([code], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const d = new Date();
          const tag = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
          a.href = url;
          a.download = `pokemon_save_${tag}.json`;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 400);
          toast('세이브 파일(.json)로 저장했어요', 'good', 2600);
        } catch (e) {
          toast('파일 저장에 실패했어요 — 세이브 복사를 이용해 주세요', 'warn', 3000);
        }
      };
      const applyImportedCode = async (rawCode) => {
        const code = String(rawCode || '');
        if (!code.trim()) return toast('세이브 코드를 붙여넣어 주세요', 'warn');
        const yes = await confirmBox(
          '지금 저장된 데이터를 선택한 세이브로 바꿀까요?\n' +
          '현재 진행 상황은 덮어써집니다. (먼저 "세이브 복사"로 백업할 수 있어요)', '불러오기');
        if (!yes) return;
        const res = S().importSave(code);
        if (!res.ok) return toast(res.msg || '세이브를 불러오지 못했어요', 'warn', 3400);
        toast(`세이브를 불러왔어요 — ${res.summary.partner} · 코인 ${res.summary.coins}`, 'good', 3200);
        closeModal();
        setTimeout(() => { try { location.reload(); } catch (e) { /* 무시 */ } }, 700);
      };
      const impBtn = root.querySelector('#setImport');
      const impBox = root.querySelector('#setImportText');
      if (impBtn) impBtn.onclick = () => applyImportedCode(impBox ? impBox.value : '');
      const impFileBtn = root.querySelector('#setImportFileBtn');
      const impFile = root.querySelector('#setImportFile');
      if (impFileBtn && impFile) {
        impFileBtn.onclick = () => impFile.click();
        impFile.onchange = () => {
          const f = impFile.files && impFile.files[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = () => { applyImportedCode(String(reader.result || '')); };
          reader.onerror = () => { toast('파일을 읽지 못했어요', 'warn'); };
          reader.readAsText(f, 'utf-8');
          impFile.value = '';
        };
      }
      const nickBtn = root.querySelector('#setNick');
      if (nickBtn) nickBtn.onclick = () => { closeModal(); setTimeout(() => openNickname(), 120); };
      const rs = root.querySelector('#setReset');
      if (rs) rs.onclick = async () => {
        const yes = await confirmBox('정말 모든 데이터를 초기화할까요?\n친구와 진행 상황이 모두 사라집니다.', '초기화');
        if (!yes) return;
        S().reset();
        closeModal();
        location.reload();
      };
      root.querySelector('#setClose').onclick = () => closeModal();
    }, { tall: true });
  }

  global.PMG = PMG;

  global.UI = {
    ICONS, icon, FX, toast, modal, closeModal, confirmBox, Tabs, Screens, openSettings, openNickname, applyBgfx, applyLowPower,
    applyEcoMode,
    typeChips, ivBadge, ivBars, imgArt, refreshHome, partnerBubble, hexToRgb, fmtSec,
    evolveFlow, pickEvolveTarget, checkGrowth, playMegaFx, megaDnaHtml, playEnhanceFx, playEvolveFx, checkQuestToast, Saver, coin, COIN: coin
  };
  global.Screens = Screens;
})(window);
