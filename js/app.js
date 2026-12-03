/* ==========================================================================
   app.js — 부트스트랩 · 스타팅 선택 · HUD · 최신 패치 적용 · 오프라인 정산
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;

  let __eggNotified = 0;

  /* ---------------- 레벨업 효과음 연결 ---------------- */
  (function patchLevelUp() {
    const St = global.State;
    if (!St || !St.addExp || St.__sfxPatched) return;
    const orig = St.addExp;
    St.addExp = function (c, amount) {
      const r = orig.call(this, c, amount);
      if (r && r.levels > 0 && global.SFX) global.SFX.levelUp(r.levels);
      return r;
    };
    St.__sfxPatched = true;
  })();

  /* ---------------- 트레이너 레벨업 축하 + 보상 알림 ---------------- */
  (function patchTrainerLevel() {
    const St = global.State;
    if (!St || !St.addTrainerExp || St.__trainerPatched) return;
    const orig = St.addTrainerExp;
    St.addTrainerExp = function (n) {
      const r = orig.call(this, n);
      if (r && r.levels > 0) {
        const rewards = (r.rewards || []).map(x =>
          `코인 ${x.coins}` + (x.items && x.items.length ? ' · ' + x.items.map(it => `${global.Data ? Data.itemName(it[0]) : it[0]}×${it[1]}`).join(' ') : '')
        ).join(' / ');
        if (global.UI) global.UI.toast(`🎉 트레이너 Lv.${r.level} 달성! 보상 ${rewards}`, 'good', 4200);
        if (global.SFX) global.SFX.levelUp(r.levels);
        if (global.UI && global.UI.syncHud) global.UI.syncHud();
      }
      return r;
    };
    St.__trainerPatched = true;
  })();

  /* ---------------- iOS 더블탭 확대·제스처 줌 방지 ---------------- */
  function guardZoom() {
    const INTERACTIVE = 'button, a, input, textarea, select, label, [data-act], [data-move], [data-tool], [role="button"], .switch, .tab, .dex-cell, .box-card, .field';
    let lastTouchEnd = 0;
    document.addEventListener('touchend', (e) => {
      const now = Date.now();
      const t = e.target;
      const onControl = !!(t && t.closest && t.closest(INTERACTIVE));
      if (now - lastTouchEnd <= 320 && !onControl) e.preventDefault();
      lastTouchEnd = now;
    }, { passive: false });
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => {
      document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    });
    document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  }

  /* ---------------- 별 배경 ---------------- */
  function makeStars() {
    const host = document.getElementById('stars');
    if (!host || host.childElementCount) return;
    let html = '';
    for (let i = 0; i < 46; i++) {
      const x = Math.random() * 100, y = Math.random() * 78;
      const d = (2.5 + Math.random() * 4).toFixed(1);
      const dl = (Math.random() * -6).toFixed(1);
      const sz = Math.random() < 0.2 ? 3 : 2;
      html += `<i style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;--d:${d}s;--dl:${dl}s;width:${sz}px;height:${sz}px"></i>`;
    }
    host.innerHTML = html;
  }

  /* ---------------- HUD ---------------- */
  function syncHud() {
    const s = S().s;
    if (!s) return;
    const lv = document.getElementById('trainerLv');
    const nm = document.getElementById('trainerName');
    const coin = document.getElementById('coinAmount');
    if (lv) lv.textContent = 'Lv.' + s.trainer.level;
    if (nm) nm.textContent = s.trainer.name || '트레이너';
    if (coin) {
      /* 7차 패치 — 코인이 1억 이상이면 '1.2억' 처럼 줄여 표시 (정확한 값은 title·롱프레스 안내) */
      const n = Math.max(0, s.trainer.coins || 0);
      const full = n.toLocaleString('ko-KR');
      if (n >= 100000000) {
        const eok = n / 100000000;
        coin.textContent = (eok >= 100 ? Math.round(eok) : Math.round(eok * 10) / 10) + '억';
        coin.title = full + ' 코인';
        coin.setAttribute('data-full', full);
      } else {
        coin.textContent = full;
        coin.title = '';
        coin.removeAttribute('data-full');
      }
    }
    const dot = document.getElementById('raidDot');
    if (dot) {
      const pass = S().raidPassState();
      dot.classList.toggle('hidden', !pass.can);
    }
    const bagDot = document.getElementById('bagDot');
    if (bagDot) {
      const n = Object.keys(s.bag || {}).filter(k => s.bag[k] > 0).length;
      bagDot.classList.toggle('hidden', n === 0);
    }
    const qDot = document.getElementById('questDot');
    if (qDot) {
      const ready = S().questReady();
      qDot.classList.toggle('hidden', ready === 0);
      qDot.textContent = ready > 9 ? '9+' : String(ready);
    }
    const gDot = document.getElementById('gachaDot');
    if (gDot) {
      const readyEgg = S().hatchReadyCount();
      gDot.classList.toggle('hidden', readyEgg === 0);
      gDot.textContent = readyEgg > 9 ? '9+' : String(readyEgg);
    }
    /* 7차 패치 — 빛나는 부적 버프 남은 시간 표시 (홈/상단) */
    paintShinyBuff();
  }

  /** 이로치 확률 버프 칩 — 남은 시간을 mm:ss / h:mm:ss 로 */
  function paintShinyBuff() {
    const host = document.getElementById('hudBuff');
    if (!host) return;
    const b = S().shinyBuff ? S().shinyBuff() : { mul: 1, left: 0 };
    if (!b.left) { host.classList.add('hidden'); host.innerHTML = ''; return; }
    const sec = Math.max(0, Math.floor(b.left / 1000));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s2 = sec % 60;
    const txt = h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}`
      : `${m}:${String(s2).padStart(2, '0')}`;
    host.classList.remove('hidden');
    host.innerHTML = `<span class="hb-ico">✦</span><b>×${b.mul}</b><em>${txt}</em>`;
  }
  global.UI.paintShinyBuff = paintShinyBuff;
  global.UI.syncHud = syncHud;

  /* ---------------- 스타팅 ---------------- */
  const STARTER_LINES = {
    1: '온화하고 성실한 풀 타입',
    4: '열정 가득한 불꽃 타입',
    7: '느긋하고 든든한 물 타입',
    25: '장난기 많은 전기 타입',
    133: '무한한 가능성의 노말 타입'
  };

  function renderStarters() {
    const grid = document.getElementById('starterGrid');
    if (!grid) return;
    grid.innerHTML = GameData.STARTERS.map(id => {
      const m = Data.mon(id);
      const color = PType.color(m.types[0]);
      return `<button class="starter" data-starter="${id}" style="--t1:${PType.rgba(color, .8)}">
        <div class="halo"></div>
        ${global.UI.imgArt(id, false)}
        <div class="s-name">${m.name}</div>
        <div class="s-tag">${m.types.map(t => PType.ko(t)).join(' · ')}</div>
        <div class="s-pick">${STARTER_LINES[id] || ''}</div>
      </button>`;
    }).join('');
    grid.querySelectorAll('[data-starter]').forEach(n => {
      n.onclick = () => pickStarter(+n.dataset.starter, n);
    });
  }

  async function pickStarter(id, node) {
    const s = S().s;
    const m = Data.mon(id);
    const ok = await global.UI.confirmBox(`${m.name}을(를) 첫 파트너로 맞이할까요?\n개체값(IV)과 이로치 운명이 함께 정해집니다.`, '함께하기');
    if (!ok) return;
    const c = S().creature(id, { level: 5, origin: 'starter' });
    s.partner = c;
    s.flags.started = true;
    S().caught(id);
    S().save();
    global.UI.FX.burstEl(node, 'star', 26);
    await new Promise(r => setTimeout(r, 700));
    enterApp(true);
  }

  /* ---------------- 앱 진입 ---------------- */
  function enterApp(fresh) {
    document.getElementById('boot').classList.add('gone');
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('tabs').classList.remove('hidden');
    document.getElementById('scr-onboard').classList.remove('active');
    document.getElementById('scr-home').classList.add('active');
    global.UI.Tabs.current = 'home';
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'home'));
    global.Screens.home();
    syncHud();
    S().ensureQuests();
    const gift = S().syncDayGift();
    if (gift) {
      global.UI.toast(`🎟️ 화요일 이벤트! 3성 레이드 패스 ${gift}장을 받았어요`, 'good', 3600);
      syncHud();
    }

    if (fresh) {
      global.UI.toast(`${Data.name(S().s.partner.id)}와(과)의 생활이 시작됐어요!`, 'good', 3000);
    } else {
      S().rolloverMega();       // 15차 패치 — 날짜가 바뀌었으면 어제의 메가 진화를 풀어 둔다
      const settle = S().settleOffline();
      if (settle && settle.hours >= 0.5) {
        const h = settle.hours >= 24 ? `${Math.floor(settle.hours / 24)}일` : `${Math.round(settle.hours)}시간`;
        const lost = ['full', 'mood', 'clean', 'hp'].filter(k => settle.after[k] - settle.before[k] < -12)
          .map(k => global.NEED_META[k].label);
        const careMsg = settle.careExp > 0 ? ` 돌보기 보상 +${settle.careExp} EXP${settle.careLevels ? ' · Lv.' + settle.lvAfter : ''}` : '';
        global.UI.toast(`${h} 만에 돌아왔네요!${lost.length ? ' ' + lost.join('·') + '이(가) 떨어졌어요.' : ''}${careMsg}`, 'warn', 4600);
      }
      /* 15차 패치 — 앱을 다시 켰을 때도 비운 시간만큼 코인을 정산한다 (앱이 종료된 경우) */
      settleBgFarm();
      S().bgFarmStop();          // 다시 켠 순간부터는 새로 잰다 (켜자마자 자동 전투를 켜지는 않는다)
      if (S().s.partner) S().see(S().s.partner.id);
      S().save();
    }
    setTimeout(() => global.UI.syncHud(), 400);
  }

  /* ---------------- 15차 패치 — 백그라운드 코인 파밍 정산 ---------------- */
  /** 비운 시간(1분 단위)만큼 시간당 5만 코인을 지급한다 (경험치 없음). 결과를 토스트로 보여 준다. */
  function settleBgFarm() {
    const r = S().bgFarmSettle();
    if (!r || r.mins <= 0 || r.coins <= 0) return r;
    const mins = r.mins;
    const hours = Math.floor(mins / 60);
    const span = hours ? (mins % 60 ? `${hours}시간 ${mins % 60}분` : `${hours}시간`) : `${mins}분`;
    const capTxt = r.capped ? ' (최대 12시간)' : '';
    global.UI.toast(`💤 백그라운드 파밍 ${span} · +${r.coins.toLocaleString('ko-KR')}코인${capTxt}`, 'good', 4400);
    if (global.UI.syncHud) global.UI.syncHud();
    return r;
  }

  /* ---------------- 최신 패치 적용 (16차 패치) ----------------
     상단 우측 새로고침 버튼 — 세이브를 먼저 저장하고, 서비스 워커 캐시를 모두 비운 뒤
     캐시를 우회한 새 주소로 다시 열어 앱을 껐다 켜지 않아도 최신 버전이 뜨게 한다. */
  let __patching = false;
  async function applyPatch(btn) {
    if (__patching) return false;
    __patching = true;
    if (btn) { btn.classList.add('busy'); btn.setAttribute('aria-busy', 'true'); }
    try {
      S().save();                                     // ① 지금 세이브를 먼저 저장
      if (global.UI) global.UI.toast('최신 패치를 불러오는 중…', undefined, 2200);
      if (global.caches && caches.keys) {              // ② SW 캐시를 전부 비운다
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k).catch(() => false)));
      }
      if (global.navigator && navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();   // 새 sw.js 확인
        await Promise.all(regs.map(r => {
          try { return Promise.resolve(r.update()).catch(() => null); } catch (e) { return null; }
        }));
      }
      await new Promise(r => setTimeout(r, 320));      // 토스트가 한 번 보이게
      /* ③ 대기 중인 새 서비스 워커가 있으면 바로 활성화시킨다 */
      if (global.navigator && navigator.serviceWorker && navigator.serviceWorker.controller) {
        try { navigator.serviceWorker.controller.postMessage('skipWaiting'); } catch (e) { /* 무시 */ }
      }
      const next = (global.location.pathname || '/') + '?v=' + Date.now();
      /* ④ 캐시 없는 새 주소로 다시 열기 (테스트에서는 __patchReload 로 주소만 확인) */
      applyPatch.__reloading = true;
      if (typeof global.__patchReload === 'function') global.__patchReload(next);
      else global.location.replace(next);
      return true;
    } catch (err) {
      __patching = false;
      if (btn) { btn.classList.remove('busy'); btn.removeAttribute('aria-busy'); }
      S().save();
      if (global.UI) global.UI.toast('새로고침하지 못했어요. 잠시 뒤 다시 눌러 주세요.', 'bad', 2600);
      return false;
    }
  }
  global.__applyPatch = applyPatch;

  /* ---------------- 이벤트 바인딩 ---------------- */
  function bindGlobal() {
    document.querySelectorAll('.tab').forEach(tab => {
      tab.onclick = () => {
        global.UI.Tabs.go(tab.dataset.tab);
        syncHud();
      };
    });
    const bag = document.getElementById('btnBag');
    if (bag) bag.onclick = () => { global.UI.Tabs.go('bag'); syncHud(); };

    const gear = document.getElementById('btnSettings');
    if (gear) gear.onclick = () => global.UI.openSettings();

    const questBtn = document.getElementById('btnQuests');
    if (questBtn) questBtn.onclick = () => { if (global.Screens && Screens.openQuests) Screens.openQuests(); };

    // 상단 트레이너 닉네임 탭 → 이름 수정
    const badge = document.getElementById('trainerBadge');
    if (badge) {
      badge.style.cursor = 'pointer';
      badge.setAttribute('role', 'button');
      badge.setAttribute('aria-label', '트레이너 닉네임 수정');
      badge.onclick = () => global.UI.openNickname();
    }

    /* 16차 패치 — 상단 우측 '원터치 최신 패치 적용(새로고침)'
       ① 지금 세이브를 먼저 저장 ② 서비스 워커 캐시를 모두 비우고 sw.js 갱신 확인
       ③ 캐시를 우회한 새 주소(?v=시각)로 다시 열기 — 앱을 껐다 켜지 않아도 최신 버전 */
    const refresh = document.getElementById('btnRefresh');
    if (refresh) refresh.onclick = () => applyPatch(refresh);

    // 화면 전환 시 타이머 정리
    const origGo = global.UI.Tabs.go;
    global.UI.Tabs.go = function (name) {
      document.querySelectorAll('#scr-' + name + ' [data-cd]');
      origGo.call(global.UI.Tabs, name);
      syncHud();
      if (name === 'home') global.Screens.home();
    };

    // 1분마다 욕구 정산 + 저장 (백그라운드에서는 건너뛴다)
    setInterval(() => {
      if (document.hidden) return;
      const s = S().s;
      if (!s || !s.partner) return;
      S().tickNeeds(s.partner, Date.now());
      S().ensureQuests();
      S().syncDayGift();
      S().save();
      /* 15차 패치 — 앱을 켜 둔 채 자정을 넘겨도 오늘의 메가 상태가 어제로 남지 않게 */
      if (S().rolloverMega()) {
        const tab = global.UI.Tabs.current;
        if (global.Screens && Screens[tab] && !document.querySelector('#modalLayer:not(.hidden)')
            && !document.querySelector('#battleLayer:not(.hidden)')) {
          try { Screens[tab](); } catch (e) { /* 무시 */ }
        }
        global.UI.toast('🌙 날짜가 바뀌었어요 — 어제의 메가 진화가 풀렸습니다', 'warn', 3200);
      }
      syncHud();
    }, 60000);

    /* 19차 패치 — 앱이 다시 보일 때의 복귀 처리(정산 → 자동 연속 재개)를 한 곳으로 모은다.
       visibilitychange 와 pageshow(iOS bfcache 복귀) 가 겹쳐 불러도 한 번만 처리한다. */
    let __lastVisibleAt = 0;
    function onAppVisible() {
      const t = Date.now();
      if (t - __lastVisibleAt < 600) return false;
      __lastVisibleAt = t;
      const s = S().s;
      if (s && s.partner) {
        /* 15차 패치 — 다시 열었을 때 날짜가 바뀌었으면 어제의 메가를 먼저 풀어 둔다 */
        S().rolloverMega();
        const st = S().settleOffline();
        if (st && st.hours > 0.05) {
          const careMsg = st.careExp > 0 ? ` 돌보기 보상 +${st.careExp} EXP${st.careLevels ? ' (Lv.' + st.lvAfter + ')' : ''}` : '';
          global.UI.toast(`파트너가 기다리고 있었어요${careMsg}`, 'good', 3000);
        }
        /* 15차 패치 — 비운 시간만큼 코인 정산 → 돌고 있던 자동 전투는 이어 간다 */
        settleBgFarm();
        S().bgFarmStop();        // 화면을 보고 있는 동안에는 코인이 쌓이지 않는다
        /* 19차 패치 — farmResume 은 '지금도 걸려 있는' 연속 도전만 이어 간다 (중지된 연쇄는 되살리지 않음) */
        if (global.Screens && Screens.farmResume) Screens.farmResume();
        if (global.UI.Tabs.current === 'home') global.Screens.home();
      }
      // 부화가 끝난 알 알림 (돌아올 때마다 반복하지 않고 새로 준비된 것만)
      const readyEgg = S().hatchReadyCount();
      if (readyEgg > __eggNotified && global.UI.Tabs.current !== 'gacha') {
        global.UI.toast(`🥚 알 ${readyEgg}개가 부화할 준비가 되었어요! 가챠 탭에서 확인하세요`, 'good', 3200);
      }
      __eggNotified = readyEgg;
      syncHud();
      return true;
    }

    window.addEventListener('visibilitychange', () => {
      const visible = document.visibilityState === 'visible';
      document.body.classList.toggle('app-hidden', !visible);
      if (visible) {
        onAppVisible();
      } else {
        /* 15차 패치 — 화면을 내리면 그 순간부터 백그라운드 코인 파밍 시간을 잰다 */
        if (global.Screens && Screens.farmPause) Screens.farmPause();
        S().save();
        if (global.UI && global.UI.FX) global.UI.FX.stopLoop();
      }
    });

    /* 19차 패치 — iOS 가 bfcache 로 되살릴 때는 visibilitychange 가 오지 않을 수 있다.
       이때도 정산만 하고, 자동 전투는 걸려 있는 연쇄가 있을 때만 이어진다. */
    window.addEventListener('pageshow', (e) => {
      if (!e || !e.persisted) return;
      if (document.visibilityState !== 'visible') return;
      document.body.classList.remove('app-hidden');
      onAppVisible();
    });

    /* 15차 패치 — iOS 가 앱을 닫을 때는 visibilitychange 가 오지 않을 수 있다 */
    window.addEventListener('pagehide', () => {
      if (global.Screens && Screens.farmPause) Screens.farmPause();
      S().save();
    });

    window.addEventListener('appinstalled', () => {
      global.UI.toast('홈 화면에 추가되었습니다!', 'good');
    });
  }

  /* ---------------- 부트 ---------------- */
  async function boot() {
    makeStars();
    guardZoom();
    bindGlobal();
    try {
      await Data.load();
    } catch (err) {
      document.getElementById('boot').innerHTML = `<div style="text-align:center;padding:24px;line-height:1.7">
        <p style="font-size:16px;font-weight:800">도감 데이터를 열 수 없습니다</p>
        <p style="font-size:12.5px;color:#a7aecb;margin-top:8px">${err.message}<br>로컬 서버로 실행했는지 확인해 주세요.</p></div>`;
      console.error(err);
      return;
    }
    S().load();
    Data.setArtMode((S().s.settings && S().s.settings.artMode) || 'showdown');
    global.UI.applyBgfx(!!(S().s.settings && S().s.settings.bgfx));
    /* 9차 패치 — 발열 절감(저전력 연출) 기본 켜짐
       13차 패치 — 기본 절전 / ❄️ 초절전 2단계 (세이브의 ecoMode, 예전 lowPower 호환) */
    global.UI.applyEcoMode(S().ecoMode());
    if (global.SFX) global.SFX.init();
    if (global.BGM) global.BGM.init();
    global.UI.FX.init();

    if (S().s.flags.started && S().s.partner) {
      enterApp(false);
    } else {
      document.getElementById('boot').classList.add('gone');
      document.getElementById('scr-onboard').classList.add('active');
      renderStarters();
    }

    // 서비스 워커 — 18차 패치: updateViaCache 'none' + 즉시 update 로 새 sw.js 를 바로 확인한다.
    // (sw.js 가 셸 파일을 Network-First 로 받으므로, 등록만 갱신돼도 새 JS 가 바로 실행된다)
    if ('serviceWorker' in navigator) {
      try {
        const hadController = !!navigator.serviceWorker.controller;
        const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
        try { await reg.update(); } catch (e) { /* 오프라인이면 다음에 */ }
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController || applyPatch.__reloading) return;
          if (global.UI) global.UI.toast('새 패치가 준비됐어요 — 상단 ↻ 를 누르면 바로 적용됩니다', 'good', 3200);
        });
        if (reg.waiting) {
          try { reg.waiting.postMessage('skipWaiting'); } catch (e) { /* 무시 */ }
        }
      } catch (e) {
        console.warn('SW 등록 실패 (http:// 로 실행하면 정상 동작합니다)', e);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
  document.addEventListener('contextmenu', (e) => { if (e.target.tagName === 'IMG') e.preventDefault(); });
})(window);
