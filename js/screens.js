/* ==========================================================================
   screens.js — 탐험 · 배틀 · 레이드 · 도감 · 박스 · 가방/상점
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;
  const icon = (...a) => global.UI.icon(...a);
  const toast = (...a) => global.UI.toast(...a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const Screens = global.Screens;

  let timers = [];
  function clearTimers() { timers.forEach(t => clearInterval(t)); timers = []; }
  function every(ms, fn) { const t = setInterval(fn, ms); timers.push(t); return t; }
  /* 9차 패치 — 화면 어디서든 상단 HUD와 똑같은 금색 코인 문양을 쓴다 (🪙 이모지 대체) */
  function coin(size) { return global.UI && global.UI.coin ? global.UI.coin(size) : '코인'; }
  /* 7차 패치 — 즐겨찾기 탭 이름처럼 사용자가 입력한 글자를 화면에 안전하게 넣기 */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------------- 공용: 배틀 팀 구성 ---------------- */
  function teamFor(max) {
    const s = S().s;
    const list = [];
    if (s.partner) list.push(s.partner);
    (s.box || []).slice().sort((a, b) => b.lv - a.lv).forEach(c => { if (list.length < max) list.push(c); });
    return list.slice(0, max);
  }

  /**
   * 레이드 자동 편성 — 티어별 인원(1/3/5)만큼,
   * "보스 약점을 찌르는 기술 + 보스 공격에 내성 + 전투력(레벨·IV)" 점수 순.
   */
  function raidTeam(tier, bossSpecies) {
    /* 7차 패치 — 편성 로직은 State.bestTeamFor 로 옮겼다 (시뮬레이션·테스트와 같은 기준) */
    return S().raidTeam(tier, bossSpecies);
  }

  function teamMaxLv(team) {
    let lv = 1;
    (team || []).forEach(c => { if (c && c.lv > lv) lv = c.lv; });
    return lv;
  }

  function syncAfterBattle(b) {
    b.player.team.forEach(c => {
      const ref = c.ref;
      if (!ref) return;
      /* 6차 패치 — 배틀이 끝나고도 체력이 깎인 채로 남지 않는다.
         HP·PP 를 바로 만전으로 돌려 주고, 기운(기분·포만감·청결)만 살짝 떨어뜨린다. */
      if (!ref.needs) ref.needs = { full: 60, mood: 60, clean: 60, hp: 100, love: 10 };
      ref.needs.hp = 100;
      (ref.moves || []).forEach((m) => {
        if (m.max == null) m.max = m.pp;
        m.pp = m.max;
      });
      ref.needs.mood = clamp(ref.needs.mood - 3, 0, 100);
      ref.needs.full = clamp(ref.needs.full - 4, 0, 100);
      ref.needs.clean = clamp(ref.needs.clean - 3, 0, 100);
    });
    S().save();
  }

  function grantExp(team, amount) {
    const res = [];
    // 컨디션 최상이면 배틀 경험치 보너스 · 월요일 이벤트는 배틀 경험치 2배
    const lead = S().s.partner;
    const care = lead ? S().careState(lead) : { on: false, battleBonus: 0 };
    const ev = S().dayEff();
    const boost = (1 + (care.on ? care.battleBonus : 0)) * (ev.expMul || 1);
    team.forEach((c, i) => {
      const gain = Math.round(amount * (i === 0 ? 1 : 0.55) * boost);
      const r = S().addExp(c, gain);
      res.push({ c, gain, levels: r.levels });
    });
    S().save();
    return res;
  }

  function rewardChips(chips) {
    return chips.filter(Boolean).map(c => `<span class="chip">${c}</span>`).join('');
  }

  /** 오늘의 요일 이벤트 배지 (홈·탐험·레이드 공통) */
  function dayBadgeHtml() {
    const ev = S().dayEvent();
    return `<button class="day-badge" data-dayev="1" aria-label="오늘의 요일 이벤트 자세히 보기">
      <span class="db-ico">${ev.icon === 'coin' ? coin(18) : ev.icon}</span>
      <span class="db-body"><b>오늘의 요일 이벤트 · ${ev.day}</b><em>${ev.title}</em></span>
      <span class="db-more">›</span>
    </button>`;
  }
  function bindDayBadge(root) {
    if (!root) return;
    root.querySelectorAll('[data-dayev]').forEach(n => { n.onclick = () => Screens.openDayEvent(); });
  }

  function showBattleResult(opts) {
    const layer = document.getElementById('battleLayer');
    const wrap = document.createElement('div');
    wrap.className = 'result';
    wrap.innerHTML = `<div class="result-card">
      <h3>${opts.title}</h3>
      <p class="rc-sub">${opts.sub || ''}</p>
      ${opts.art ? `<div class="rc-art">${global.UI.imgArt(opts.art.id, opts.art.shiny)}</div>` : ''}
      ${opts.badge ? `<div style="margin:2px auto 0;display:flex;justify-content:center;gap:6px">${opts.badge}</div>` : ''}
      ${opts.chips && opts.chips.length ? `<div class="rc-rewards">${rewardChips(opts.chips)}</div>` : ''}
      ${opts.body || ''}
      ${opts.note ? `<p class="rc-auto">${opts.note}</p>` : ''}
      <div class="rc-actions" id="rcActions"></div>
    </div>`;
    layer.appendChild(wrap);
    const actions = wrap.querySelector('#rcActions');
    (opts.buttons || [{ label: '확인', primary: true, onClick: () => { global.BattleView.close(); } }]).forEach(btn => {
      const el = document.createElement('button');
      el.className = 'btn ' + (btn.primary ? 'primary' : 'ghost') + ' wide';
      el.textContent = btn.label;
      el.onclick = () => btn.onClick(el);
      actions.appendChild(el);
    });
    return wrap;
  }

  /* ======================================================================
     연속 도전 — 같은 장소/상대와 즉시 재도전 · 자동 연속 파밍
     ====================================================================== */
  const chain = { mode: null, auto: false, timer: 0, run: null, pausedForBg: false };

  function chainStop() {
    if (chain.timer) { clearTimeout(chain.timer); chain.timer = 0; }
    chain.auto = false;
    chain.pausedForBg = false;
    /* 19차 패치 — 중지한 연쇄를 앱 복귀 때 다시 살리지 않도록 이어갈 판(run)·모드까지 지운다 */
    chain.run = null;
    chain.mode = null;
    const el = document.getElementById('chainCount');
    if (el && el.parentNode) el.remove();
  }

  /* 8차 패치 — 절전(OLED) 화면 카운터: 보상 반영 뒤에 한 번에 갱신 */
  function saverBump(expGain) {
    const sv = global.UI && global.UI.Saver;
    if (!sv || !sv.on) return;
    try { sv.bump('win', { exp: Math.max(0, Math.round(expGain || 0)) }); } catch (e) { /* 무시 */ }
  }
  /** 연속 도전이 끝나면 절전 화면도 내려 결과를 볼 수 있게 한다 */
  function saverStop() {
    const sv = global.UI && global.UI.Saver;
    if (!sv || !sv.on) return false;
    try { sv.stop(); } catch (e) { /* 무시 */ }
    return true;
  }

  /* ======================================================================
     15차 패치 — 백그라운드 코인 파밍
     자동 파밍을 켜 두었든, 그냥 게임을 하다 내려놓았든 상관없이
     화면이 백그라운드로 내려간 시간만큼 돌아왔을 때 코인을 정산한다.
     (document.hidden 동안에는 배틀 루프·다음 판 타이머도 함께 멈춰 발열·중복을 막는다.
      기기·화면이 달라도 결과가 같도록 시간만 본다. 경험치는 주지 않는다.)
     ====================================================================== */
  /** 지금 자동 파밍이 돌고 있는가 — 배틀 중이거나 다음 판 대기 중이면 참 */
  function farmActive() {
    const bv = global.BattleView;
    if (chain.timer) return true;                                  // 다음 판 1.3초 대기
    if (bv && bv.b && !bv.b.over && (bv._autoRunning || bv.b.__autoChain)) return true;
    return false;
  }

  /**
   * 앱이 백그라운드로 내려갈 때 (visibilitychange hidden · pagehide).
   * 게임이 시작된 상태라면 자동 파밍 여부와 상관없이 그 순간부터 시간을 잰다.
   * 반환: 백그라운드 파밍을 시작했는가
   */
  function farmPause() {
    const st = S().s;
    if (!st || !st.partner || !(st.flags && st.flags.started)) return false;
    S().bgFarmStart();
    /* 돌고 있던 자동 전투는 재우고, 다음 판을 여는 1.3초 타이머도 멈춘다 (복귀 때 다시 건다) */
    if (chain.timer) { clearTimeout(chain.timer); chain.timer = 0; chain.pausedForBg = true; }
    const bv = global.BattleView;
    if (bv && bv.pauseFarm && bv.pauseFarm()) chain.pausedForBg = true;
    if (global.UI && global.UI.FX && global.UI.FX.stopLoop) global.UI.FX.stopLoop();
    return true;
  }

  /**
   * 앱으로 돌아왔을 때 — 재워 둔 자동 파밍이 있으면 이어 간다.
   * (코인 정산은 app.js 가 State.bgFarmSettle 로 먼저 끝낸다.)
   * 반환: 이어서 돌고 있는가
   */
  function farmResume() {
    const bv = global.BattleView;
    if (bv && bv._farmPaused) {
      const alive = !!(bv.b && !bv.b.over);
      bv.resumeFarm();
      if (alive) {
        /* 19차 패치 — 살아 있는 배틀을 이어 붙였으면 '복귀 대기' 표시는 바로 지운다.
           (남겨 두면 연쇄가 끝난 뒤에도 복귀할 때마다 다음 판이 다시 걸렸다) */
        chain.pausedForBg = false;
        return true;
      }
    }
    /* 결과 화면에서 잤거나, 잠든 사이 그 판이 끝났다 → 같은 장소·상대로 다음 판을 다시 건다.
       19차 패치 — 지금도 자동 연속이 걸려 있을 때(chain.auto && chain.run)만 다시 건다. */
    if (chain.pausedForBg && chain.run && chain.auto) {
      chain.pausedForBg = false;
      chainCountdown('자동 연속 재개', chain.run, true);
      return true;
    }
    chain.pausedForBg = false;
    return false;
  }
  Screens.farmActive = farmActive;
  Screens.farmPause = farmPause;
  Screens.farmResume = farmResume;
  Screens.chainStop = chainStop;

  /** 파트너가 너무 지쳤는가 (연속 도전 중지 조건) */
  function chainTired() {
    const p = S().s.partner;
    return !p || p.needs.hp < 18;
  }

  /** 지친 개체가 있는가 */
  function anyTired() {
    return S().allCreatures().some(c => !c.needs || c.needs.hp < 100);
  }

  /** 결과 화면에서 파티 전체 회복 */
  function healPartyFromResult(btn) {
    const n = S().healAll();
    if (global.SFX) global.SFX.heal();
    if (btn) { btn.textContent = '회복 완료 ✓'; btn.disabled = true; }
    toast(`파티 전체 회복! ${n}마리 HP·PP 100%`, 'good');
    if (global.UI.refreshHome) global.UI.refreshHome();
    if (global.UI.syncHud) global.UI.syncHud();
  }

  /** 1초 카운트다운 후 다음 배틀 시작 (auto = 자동 연속 여부) */
  function chainCountdown(label, run, auto) {
    chainStop();
    /* 15차 패치 — 백그라운드에서 멈췄다 돌아오면 이 대기(다음 판 시작)를 다시 걸 수 있도록 기억해 둔다 */
    chain.run = run;
    chain.auto = !!auto;
    const el = document.createElement('div');
    el.className = 'chain-count';
    el.id = 'chainCount';
    el.innerHTML = `<b>${label}</b><span>1</span><em>초 후 시작</em>`;
    document.body.appendChild(el);
    chain.timer = setTimeout(() => {
      chain.timer = 0;
      const n = document.getElementById('chainCount');
      if (n && n.parentNode) n.remove();
      run();
    }, 1000);
  }

  function healButton() {
    if (!anyTired()) return [];
    return [{ label: '파티 전체 회복 (포켓몬센터)', onClick: (el) => healPartyFromResult(el) }];
  }

  /** 결과 화면이 뜬 뒤 곧바로 다음 배틀을 이어가는 타이머 (사용자가 중지했으면 멈춤) */
  function autoChainNext(run) {
    const manuallyStopped = !!(global.BattleView && global.BattleView._autoStop);
    if (manuallyStopped) { chainStop(); return false; }
    chain.run = run;
    chain.auto = true;
    /* 15차 패치 — 백그라운드에서는 다음 판을 열지 않는다 (복귀할 때 farmResume 이 다시 건다) */
    if (document.hidden || (global.BattleView && global.BattleView._farmPaused)) {
      if (chain.timer) { clearTimeout(chain.timer); chain.timer = 0; }
      chain.pausedForBg = true;
      return true;
    }
    chain.timer = setTimeout(() => { chain.timer = 0; run(); }, 1300);
    return true;
  }

  /** 7차 패치 — 자동 연속 도전을 시작할 때 절전 모드 여부를 먼저 묻는다 */
  function askSaverMode(start) {
    if (global.UI.Saver && global.UI.Saver.on) { start(); return; }
    /* 13차 패치 — ❄️ 초절전이면 절전 화면도 자장가·움직임 없이 그림 1장만 보여 준다 */
    const ultra = !!(S().ecoMode && S().ecoMode() === 'ultra');
    global.UI.modal(`<div class="sheet-grip"></div>
      <h3>🔋 배터리 절전 모드로 진행할까요?</h3>
      <p class="sheet-sub">아이폰 OLED 화면을 위해 <b>순수 검정 저전력 화면</b>으로 바꿔요.<br>
      전투 연출·파티클을 생략하고 진행 현황만 보여 줘요.${ultra ? '<br><b>❄️ 초절전</b>이라 자장가·움직임 없이 <b>자고 있는 그림 1장</b>만 그대로 보여 줘요.' : ''}</p>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="svStart">절전 모드로 시작</button>
        <button class="btn ghost wide" id="svNormal">일반 화면으로 시작</button>
        <button class="btn ghost wide" id="svCancel">취소</button>
      </div>`, (root) => {
      root.querySelector('#svStart').onclick = () => {
        global.UI.closeModal();
        if (global.UI.Saver) global.UI.Saver.start();
        start();
        if (global.SFX) global.SFX.tap();
      };
      root.querySelector('#svNormal').onclick = () => {
        global.UI.closeModal();
        start();
      };
      root.querySelector('#svCancel').onclick = () => global.UI.closeModal();
    }, { tall: false });
  }

  /* 10차 패치 — 전투 중 '자동' 버튼을 누르면 바로 절전 모드를 묻는다.
     · 절전 모드를 고르면 검은 절전 화면 + 자동 전투 + 같은 상대 연속 도전이 함께 시작된다.
     · 일반 화면을 고르면 예전처럼 이번 배틀만 자동으로 진행한다.
     · 레이드·챌린지처럼 한 판으로 끝나는 전투는 묻지 않고 바로 자동 진행. */
  function askBattleAuto(view) {
    if (!view || !view.b || view.b.over) return;
    if (view._autoRunning) { view.stopAuto(); return; }
    const run = (saver) => {
      if (saver) {
        if (global.UI.Saver && !global.UI.Saver.on) global.UI.Saver.start();
      }
      /* 절전 모드든 일반 화면이든 전투 중 '자동'을 누르면 연속 도전이 이어지도록 설정한다 */
      if (view.b) view.b.__autoChain = true;
      view.autoPlay();
      if (global.SFX) global.SFX.tap();
    };
    if (global.UI.Saver && global.UI.Saver.on) { run(false); return; }
    const ultra = !!(S().ecoMode && S().ecoMode() === 'ultra');
    global.UI.modal(`<div class="sheet-grip"></div>
      <h3>🔋 자동 전투 · 절전 모드로 진행할까요?</h3>
      <p class="sheet-sub">절전 모드를 고르면 <b>순수 검정 저전력 화면</b>으로 바꾸고,
      같은 상대와 <b>자동으로 계속 도전</b>해요.<br>
      전투 연출·파티클을 생략하고 진행 현황만 보여 줘요.${ultra ? '<br><b>❄️ 초절전</b>이라 자장가·움직임 없이 <b>자고 있는 그림 1장</b>만 그대로 보여 줘요.' : ''}</p>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="bvSaver">절전 모드로 자동 시작</button>
        <button class="btn ghost wide" id="bvNormal">일반 화면으로 자동 진행</button>
        <button class="btn ghost wide" id="bvCancel">취소</button>
      </div>`, (root) => {
      root.querySelector('#bvSaver').onclick = () => { global.UI.closeModal(); run(true); };
      root.querySelector('#bvNormal').onclick = () => { global.UI.closeModal(); run(false); };
      root.querySelector('#bvCancel').onclick = () => global.UI.closeModal();
    }, { tall: false });
  }
  Screens.askBattleAuto = askBattleAuto;

  /* ---------------- 야생 ---------------- */
  function continueWild(field, auto) {
    chainStop();
    global.BattleView.close();
    if (auto) {
      chain.mode = 'wild'; chain.auto = true;
      chainCountdown('자동 연속 도전', () => startWild(field, { auto: true }), true);
    } else {
      startWild(field, { auto: false });
    }
  }

  function wildNextButtons(field, auto) {
    if (auto) {
      return [
        { label: '자동 연속 중지', onClick: () => { chainStop(); toast('자동 연속 도전을 멈췄어요'); global.BattleView.close(); Screens.explore(); } },
        { label: '계속 도전', primary: true, onClick: () => continueWild(field, false) }
      ];
    }
    return [
      { label: '계속 도전', primary: true, onClick: () => continueWild(field, false) },
      { label: '자동 연속 도전', onClick: () => askSaverMode(() => continueWild(field, true)) },
      { label: '홈으로', onClick: () => { chainStop(); global.BattleView.close(); global.UI.Tabs.go('home'); } }
    ];
  }

  /* ---------------- 트레이너 / 체육관 ---------------- */
  /* 8차 패치 — '계속 도전'·'자동 연속'은 사용자가 고른 그 상대를 그대로 반복한다.
     7차까지는 체육관에서 이길 때마다 다음 관장(다음 난이도)으로 넘어가 버려
     (심지어 패배 후 '다시 도전'도 다음 관장으로 갔다) 제보 버그가 있었다. */
  function continueTrainer(t, isGym, auto) {
    chainStop();
    global.BattleView.close();
    if (auto) {
      chain.mode = 'trainer'; chain.auto = true;
      chainCountdown('자동 연속 도전', () => startTrainer(t, isGym, { auto: true }), true);
    } else {
      startTrainer(t, isGym, { auto: false });
    }
  }

  function trainerNextButtons(t, isGym, auto) {
    if (auto) {
      return [
        { label: '자동 연속 중지', onClick: () => { chainStop(); toast('자동 연속 도전을 멈췄어요'); global.BattleView.close(); Screens.battle(); } },
        { label: '계속 도전', primary: true, onClick: () => continueTrainer(t, isGym, false) }
      ];
    }
    return [
      { label: '계속 도전', primary: true, onClick: () => continueTrainer(t, isGym, false) },
      { label: '자동 연속 도전', onClick: () => askSaverMode(() => continueTrainer(t, isGym, true)) },
      { label: '홈으로', onClick: () => { chainStop(); global.BattleView.close(); global.UI.Tabs.go('home'); } }
    ];
  }

  /* ======================================================================
     탐험
     ====================================================================== */
  /** 8차 패치 — 자고 있는 파트너를 깨우고 상태를 세이브에 남긴다 */
  function wakePartner(c) {
    if (!c) return false;
    const was = !!c.asleep;
    c.asleep = false;
    if (was) {
      if (!c.needs) c.needs = { full: 60, mood: 60, clean: 60, hp: 100, love: 10 };
      c.needs.hp = clamp((c.needs.hp || 0) + 12, 0, 100);
      S().addExp(c, 4);
      S().save();
    }
    if (global.SFX) global.SFX.care('wake');
    if (global.UI.refreshHome) global.UI.refreshHome();
    if (global.UI.syncHud) global.UI.syncHud();
    return was;
  }

  Screens.explore = function () {
    clearTimers();
    const s = S().s;
    const c = s.partner;
    const el = document.getElementById('scr-explore');
    const pLv = c ? c.lv : 1;
    const fighter = S().explorePick();          // 20차 패치 — 직접 고른 출전 포켓몬(없으면 파트너)
    const lead = fighter || c;
    el.innerHTML = `<div class="wrap">
      <div class="sec-head"><div><h2>탐험</h2><p>필드마다 다른 포켓몬이 살고 있어요.</p></div>
        <div class="idx">${s.stats.catches || 0} 마리 포획</div></div>
      ${dayBadgeHtml()}
      ${lead ? `<button class="lead-pick" id="explorePick" aria-label="탐험 출전 포켓몬 바꾸기">
        <span class="lp-art">${global.UI.imgArt(Data.artIdFor(lead), lead.shiny, lead.mega ? lead.id : 0)}</span>
        <span class="lp-body"><b>${fighter ? '이번 탐험 출전' : '파트너로 출전 중'}</b>
          <em>${Data.name(lead.id)} · Lv.${lead.lv} · CP ${S().cpOf(lead).cp.toLocaleString('ko-KR')}</em></span>
        <span class="lp-go">출전 선택 ›</span>
      </button>` : ''}
      <div class="field-grid stagger">
        ${GameData.FIELDS.map(f => {
          const locked = pLv < f.unlock;
          const deco = Data.mon(f.deco) || { id: f.deco };
          const tone = f.tone || PType.color(f.types[0]);
          return `<div class="field ${f.all ? 'field-apex' : ''}" data-field="${f.id}" style="--f1:${PType.rgba(tone, .5)};--f2:${PType.rgba(tone, .22)}">
            ${f.bg ? `<div class="f-bg" style="background-image:url('${f.bg}')"></div>` : ''}
            <span class="f-lv">Lv.${f.lv[0]}–${f.lv[1]}</span>
            <div class="f-body">
              <div class="f-name">${f.icon} ${f.name}</div>
              <div class="f-desc">${f.desc}</div>
              <div class="f-tags">${f.all ? '<span class="chip">전 속성 18타입</span>' : f.types.map(t => `<span class="chip" style="background:${PType.rgba(PType.color(t), .35)};border-color:${PType.rgba(PType.color(t), .5)}">${PType.ko(t)}</span>`).join('')}
              <span class="chip">${f.gens.length === 9 ? '전 세대' : f.gens[0] + '세대'}</span>
              ${f.legendChance ? `<span class="chip f-rare">전설 ${Math.round(f.legendChance * 100)}%</span>` : ''}</div>
            </div>
            <div class="f-art">${global.UI.imgArt(deco.id, false)}</div>
            ${locked ? `<div class="f-lock">${icon('lock')} 파트너 Lv.${f.unlock} 필요</div>` : ''}
          </div>`;
        }).join('')}
      </div>
      <p class="hint">배틀에서 체력을 깎은 뒤 볼을 던지면 포획 확률이 올라가요.<br>전설의 유적 · 차원의 균열 · 성계의 심연 · 창세의 정점에서는 아주 낮은 확률로 전설이 나타납니다.</p>
    </div>`;

    el.querySelectorAll('[data-field]').forEach(node => {
      node.onclick = () => {
        const f = GameData.FIELDS.find(x => x.id === node.dataset.field);
        const who = S().explorePick() || S().s.partner;   // 20차 패치 — 고른 출전 포켓몬 기준
        if (!who) return toast('파트너가 없습니다');
        if (pLv < f.unlock) return toast(`파트너 Lv.${f.unlock} 이상이 필요해요`);
        if (who.needs.hp < 12) return toast(`${Data.name(who.id)}이(가) 너무 지쳐 있어요. 먼저 쉬게 해 주세요.`, 'warn');
        /* 8차 패치 — 자고 있을 때 안내를 누르면 바로 깨우고 그 필드로 출발 */
        if (who.asleep) {
          const go = () => {
            wakePartner(who);
            if (who.needs.hp < 12) return toast(`${Data.name(who.id)}이(가) 너무 지쳐 있어요. 먼저 쉬게 해 주세요.`, 'warn');
            if (global.SFX) global.SFX.tap();
            toast(`${Data.name(who.id)}이(가) 개운하게 깨어났어요! ${f.name}(으)로 출발!`, 'good', 2000);
            startWild(f);
          };
          toast('자고 있어요. 깨워서 출발할까요?', 'warn', 5200, { action: '깨우고 출발', onClick: go });
          return;
        }
        startWild(f);
      };
    });
    const pickBtn = el.querySelector('#explorePick');
    if (pickBtn) pickBtn.onclick = () => openExplorePick();
    bindDayBadge(el);
  };

  /* ======================================================================
     20차 패치 — 탐험 출전 포켓몬 선택 버튼 (메가 콜로세움 시트와 같은 형태)
     ====================================================================== */
  function openExplorePick() {
    const cur = S().explorePick();
    const partner = S().s.partner;
    let picked = cur ? cur.uid : (partner ? partner.uid : '');
    const order = S().sortedBox('cp', S().allCreatures());
    const rows = order.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const cp = S().cpOf(c).cp;
      const isP = partner && c.uid === partner.uid;
      const on = picked === c.uid;
      return `<button type="button" class="rp-row ${on ? 'on' : ''}${isP ? ' is-partner' : ''}" data-rp="${c.uid}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="rp-chk">${on ? '✓' : ''}</span>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.mega ? '<i class="rp-mega">M</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · CP ${cp.toLocaleString('ko-KR')} · ${m.types.map(t => PType.ko(t)).join('/')}</span>
        </span>
        <span class="rp-eff ${c.needs && c.needs.hp < 30 ? 'weak' : 'normal'}">HP ${Math.round((c.needs && c.needs.hp) || 0)}</span>
      </button>`;
    }).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>🧭 탐험 출전 선택</h3>
      <p class="sheet-sub">필드에서 만나는 포켓몬과 싸울 친구를 직접 골라요 · 고른 친구가 경험치를 받습니다</p>
      <div class="rp-head"><b>출전 포켓몬 선택</b><span>한 마리만 출전해요</span></div>
      <div class="rp-list" id="rpList">${rows || '<p class="sheet-sub">출전할 친구가 없어요</p>'}</div>
      <div class="rp-foot">
        <div class="rp-count">선택 <b id="rpCount">${picked ? 1 : 0}</b> / 1</div>
        <div class="rp-btns">
          <button class="btn sm ghost" id="rpAuto">파트너로</button>
          <button class="btn sm primary" id="rpGo">이 친구로 출발</button>
        </div>
      </div>
      <button class="btn ghost wide" id="rpClose" style="margin-top:8px">취소</button>`;
    global.UI.modal(html, (root) => {
      const countEl = root.querySelector('#rpCount');
      const paint = () => {
        root.querySelectorAll('[data-rp]').forEach(n => {
          const on = picked === n.dataset.rp;
          n.classList.toggle('on', on);
          n.setAttribute('aria-pressed', on ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = on ? '✓' : '';
        });
        if (countEl) countEl.textContent = picked ? '1' : '0';
      };
      root.querySelectorAll('[data-rp]').forEach(n => {
        n.onclick = () => {
          picked = picked === n.dataset.rp ? '' : n.dataset.rp;
          paint();
          if (global.SFX) global.SFX.tap();
        };
      });
      const autoBtn = root.querySelector('#rpAuto');
      if (autoBtn) autoBtn.onclick = () => {
        picked = partner ? partner.uid : '';
        paint();
        if (global.SFX) global.SFX.tap();
        toast('파트너로 출전해요', 'good', 1600);
      };
      const go = root.querySelector('#rpGo');
      if (go) go.onclick = () => {
        if (!picked) return toast('출전할 포켓몬을 골라 주세요', 'warn');
        const c = S().findCreature(picked);
        if (!c) return toast('그 포켓몬을 찾을 수 없어요', 'warn');
        S().setExplorePick(picked === (partner && partner.uid) ? '' : picked);
        global.UI.closeModal();
        Screens.explore();
        toast(`${Data.name(c.id)}이(가) 이번 탐험 출전!`, 'good', 1800);
      };
      root.querySelector('#rpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  function startWild(field, o) {
    o = o || {};
    const s = S().s;
    const enc = GameData.rollEncounter(field);
    S().see(enc.species);
    S().questAdd('battle', 1);
    /* 20차 패치 — 탐험에 직접 고른 출전 포켓몬(없으면 파트너)이 싸운다 */
    const partner = S().exploreTeam()[0] || s.partner;
    /* 7차 패치 — 이로치는 만난 순간에 판정해 배틀 그림에도 반영하고,
       전설·환상·이로치 여부를 기록해 자동 연속 도전의 자동 포획 정책에 넘긴다. */
    const kind = GameData.legendKind ? GameData.legendKind(enc.species) : '';
    enc.shiny = Math.random() < S().shinyRate(1 / 64);
    enc.legendKind = kind || '';
    enc.rare = !!(kind || enc.shiny);
    const enemyName = Data.name(enc.species);
    if (!o.auto) {
      toast(`${field.name}에서 ${enemyName}${enc.shiny ? ' ✦이로치' : ''} 발견!`,
        enc.rare ? 'good' : undefined, enc.rare ? 3000 : undefined);
    }
    const b = global.BattleView.open({
      kind: 'wild',
      title: field.name,
      bg: field.bg,
      playerTeam: [partner],
      enemySpecs: [{ species: enc.species, level: enc.level, shiny: enc.shiny }],
      canCatch: true,
      canRun: true,
      autoStart: !!o.auto,
      /* 자동 연속 도전 중 전설·환상·이로치 → HP 50% 이하에서 볼을 자동으로 던진다 (배율 0.6) */
      autoCatch: (o.auto && enc.rare) ? { rare: true, hpLimit: 0.5, mul: 0.6 } : null,
      onAutoStop: () => chainStop(),
      onFinish: (btl, view) => wildFinish(btl, enc, field, o),
      onClose: () => { chainStop(); Screens.explore(); }
    });
    /* 15차 패치 — 자동 연속으로 연 배틀이면 백그라운드 파밍 판정에 쓰도록 표시한다 */
    if (o.auto && b) b.__autoChain = true;
    return b;
  }

  /* ======================================================================
     19차 패치(v1.0.25) — 탐험 보상
     · reward 표가 있는 탐험지(최상위 3곳)는 야생 레벨과 상관없이 고정 보상.
       (레벨만 높다는 이유로 코인·경험치가 2배씩 뛰지 않게 한다)
     · 표가 없는 탐험지는 예전처럼 야생 레벨 비례.
     · 탐험에서는 TSSR 등급 아이템이 절대 나오지 않는다.
     ====================================================================== */
  /** TSSR 등급(또는 마스터볼)인가 — 탐험 드롭에서 걸러 낼 대상 */
  function isTssrItem(id) {
    if (!id) return false;
    if (id === 'master-ball' || id.indexOf('egg-mythic') === 0) return true;
    return !!(global.GameData && GameData.TSSR && GameData.TSSR[id]);
  }
  /** 탐험 드롭은 TSSR 등급을 걸러 낸다 (TSSR 획득은 가챠·콜로세움·협동·PvP 로만) */
  function exploreDrop(id, n) {
    if (!id || !n || isTssrItem(id)) return false;
    S().addItem(id, n);
    return true;
  }
  /** 야생 승리·포획의 코인·경험치 */
  function wildReward(field, mon, e, kind, ev) {
    const fr = field && field.reward;
    const coinMul = (ev && ev.coinMul) || 1;
    if (fr) {
      /* 종족 경험치가 높은 상대는 같은 보상에서 조금 더 준다 (평균 151 기준) */
      const sp = Math.max(0.55, Math.min(1.9, ((mon && mon.exp) || 151) / 151));
      const base = kind === 'catch' ? (fr.catchCoins || fr.coins) : fr.coins;
      const exp0 = kind === 'catch' ? (fr.catchExp || fr.exp) : fr.exp;
      return { coins: Math.round(base * coinMul), exp: Math.round(exp0 * sp) };
    }
    const coins = Math.round((kind === 'catch' ? (12 + e.lv * 1.5) : (8 + e.lv * 1.2)) * coinMul);
    const exp = kind === 'catch'
      ? Math.round((mon.exp || 60) * e.lv / 9) + 15
      : Math.round((mon.exp || 60) * e.lv / 8) + 12;
    return { coins: coins, exp: exp };
  }

  function wildFinish(b, enc, field, o) {
    o = o || {};
    const r = b.result || {};
    const mon = Data.mon(enc.species);
    const e = b.enemy.team[0];
    syncAfterBattle(b);
    const inv = S().s;
    /* 20차 패치 — 출전한 포켓몬(직접 고른 개체일 수 있다)이 경험치를 받는다 */
    const fighter = (b.player && b.player.team[0] && b.player.team[0].ref) || S().s.partner;
    /* 10차 패치 — 전투 중 '자동'에서 절전 모드로 들어가면 한 판으로 끝나지 않고 계속 이어진다 */
    const auto = !!(o.auto || (b && b.__autoChain));

    // 포획 성공 — 8차 패치: 자동 연속 도전은 여기서 멈추지 않고 계속 이어진다
    //  (예전에는 포획 성공 시 chainStop() 으로 끝나, 절전 화면이 그 자리에 얼어붙은 것처럼 보였다)
    if (r.caught) {
      const ev = S().dayEff();
      const c = S().creature(enc.species, { level: Math.min(100, e.lv), origin: 'wild', shiny: !!e.shiny, shinyRate: S().shinyRate(1 / 64) });
      S().addCreature(c);
      S().caught(enc.species);
      inv.stats.catches = (inv.stats.catches || 0) + 1;
      inv.stats.battles = (inv.stats.battles || 0) + 1;
      const wc = wildReward(field, mon, e, 'catch', ev);
      const gres = grantExp([fighter].filter(Boolean), wc.exp);
      const expGain = gres.length ? gres[0].gain : 0;
      const coins = wc.coins;
      S().addCoins(coins);
      S().questAdd('catch', 1);
      eggBoostOnWin();
      /* 8차 패치 — 보상이 실제 세이브에 반영된 뒤에 절전 화면 수치를 갱신한다.
         자동 연속 중이라면 "포획 성공 → 다음 판" 으로 그대로 이어진다. */
      const cont = auto && autoChainNext(() => continueWild(field, true));
      saverBump(expGain);
      if (!cont) saverStop();
      const catchCp = S().cpOf(c).cp;
      showBattleResult({
        title: `${mon.name} 포획!`,
        sub: `${field.name}에서 만난 Lv.${e.lv} ${mon.name}이(가) 새 친구가 되었어요.` + (e.lv > 100 ? ` (포획 상한 Lv.100으로 함께해요)` : ''),
        art: { id: c.id, shiny: c.shiny },
        badge: `${global.UI.ivBadge(c.iv)}<span class="iv-badge" style="background:rgba(255,255,255,.12);color:#fff">CP ${catchCp.toLocaleString('ko-KR')}</span>${c.shiny ? '<span class="iv-badge" style="background:linear-gradient(135deg,#ffe17a,#ff9de2);color:#20143a">✦ 이로치</span>' : ''}`,
        /* 14차 패치 — 개체값과 CP 는 위 배지에만 표시한다 (아래 보상 칩에서 중복 제거) */
        chips: [`경험치 +${expGain}`, `코인 +${coins}`],
        note: auto
          ? (cont ? '포획 성공! 자동 연속 도전을 이어갑니다' : '포획 성공으로 자동 연속 도전을 마쳤어요.')
          : '',
        buttons: (auto && cont
          ? [
            { label: '자동 연속 중지', onClick: () => { chainStop(); saverStop(); global.BattleView.close(); global.UI.Tabs.go('explore'); } },
            { label: '계속 도전', primary: true, onClick: () => continueWild(field, false) }
          ]
          : [
            { label: '박스에서 보기', primary: true, onClick: () => { global.BattleView.close(); global.UI.Tabs.go('box'); } },
            { label: '계속 탐험', onClick: () => { global.BattleView.close(); global.UI.Tabs.go('explore'); } }
          ]).concat(healButton())
      });
      S().save();
      return;
    }

    // 승리 (기절)
    if (r.win) {
      inv.stats.battles = (inv.stats.battles || 0) + 1;
      const ev = S().dayEff();
      const ww = wildReward(field, mon, e, 'win', ev);
      const gres = grantExp([fighter].filter(Boolean), ww.exp);
      const expGain = gres.length ? gres[0].gain : 0;
      const coins = ww.coins;
      S().addCoins(coins);
      // 수요일 이벤트: 볼 드랍 2배 (확률·개수)
      const dropMul = ev.ballDropMul || 1;
      const dropN = Math.random() < Math.min(0.95, 0.3 * dropMul) ? dropMul : 0;
      const ballDrop = dropN ? exploreDrop('poke-ball', dropN) : false;
      const candy = Math.random() < 0.12 ? (Math.random() < 0.5 ? 'exp-candy-s' : 'rare-candy') : null;
      const candyDrop = candy ? exploreDrop(candy, 1) : false;
      /* 17차 패치 — 일반 알·레어 알을 전투 보상 풀에서 제거 (야생 승리 알 드랍 없음) */
      const eggDrop = null;
      S().questAdd('battleWin', 1);
      S().save();
      eggBoostOnWin();
      /* 6차 패치 — 자동 연속 도전은 체력·패배로 멈추지 않는다 (사용자가 중지할 때만) */
      const cont = auto && autoChainNext(() => continueWild(field, true));
      /* 8차 패치 — 코인·경험치를 넣은 뒤에 절전 화면을 즉시 갱신하고,
         연속이 끝났으면 절전 화면도 내려 결과를 볼 수 있게 한다. */
      saverBump(expGain);
      if (!cont) saverStop();
      showBattleResult({
        title: '승리!',
        sub: `${mon.name}을(를) 쓰러뜨렸다. 체력을 깎고 볼을 던졌다면 잡을 수 있었을지도.`,
        art: { id: e.id, shiny: e.shiny },
        chips: [`경험치 +${expGain}`, `코인 +${coins}`, ballDrop ? `몬스터볼 +${dropN}` : null, candyDrop ? `${Data.itemName(candy)} +1` : null, eggDrop ? `🥚 ${GX().entryName({ kind: 'egg', id: eggDrop })} +1` : null],
        note: auto
          ? (cont ? '자동 연속 도전 중 · 곧 다음 배틀이 시작됩니다' : '자동 연속 도전을 멈췄어요.')
          : '',
        buttons: wildNextButtons(field, !!cont).concat(healButton())
      });
      return;
    }

    // 도망 / 패배
    const ran = r.reason === 'run';
    S().save();
    /* 6차 패치 — 자동 연속 중에는 패배해도 멈추지 않고 계속 도전한다 */
    const contLose = auto && !ran && autoChainNext(() => continueWild(field, true));
    if (!contLose) { chainStop(); saverStop(); }
    showBattleResult({
      title: ran ? '도망쳤다' : '패배…',
      sub: ran ? '다음에 더 강해져서 다시 만나자.' : `${fighter ? Data.name(fighter.id) : '파트너'}이(가) 쓰러졌다. 체력은 자동으로 회복됐어요.`,
      art: ran ? null : { id: e.id, shiny: e.shiny },
      chips: ran ? [] : [],
      note: auto ? (contLose ? '자동 연속 도전 중 · 패배해도 계속 도전합니다' : '패배로 자동 연속 도전을 멈췄어요.') : '',
      buttons: (ran
        ? [{ label: '홈으로 돌아가기', primary: true, onClick: () => { chainStop(); global.BattleView.close(); global.UI.Tabs.go('home'); } }]
        : [
          { label: '다시 도전', primary: true, onClick: () => continueWild(field, false) },
          { label: '홈으로 돌아가기', onClick: () => { chainStop(); global.BattleView.close(); global.UI.Tabs.go('home'); } }
        ]).concat(healButton())
    });
  }

  /* ======================================================================
     트레이너 / 체육관 배틀
     ====================================================================== */
  Screens.battle = function () {
    clearTimers();
    const s = S().s;
    const el = document.getElementById('scr-battle');
    const tLv = s.trainer.level;
    const cleared = s.cleared || {};
    /* 17차 패치 — 배틀 탭의 연습 상대 섹션을 통째로 제거했다.
       이제 배틀 탭은 체육관 관장(그리고 Lv.100~200 구간의 새 최고 난이도)만 보여준다. */
    el.innerHTML = `<div class="wrap">
      <div class="sec-head"><div><h2>배틀</h2><p>상성과 레벨을 믿고 도전하세요.</p></div>
        <div class="idx">${Object.keys(cleared).length} 승</div></div>
      ${(() => {
        /* 20차 패치 — 배틀도 출전 포켓몬을 직접 골라 들어갈 수 있다 */
        const picked = S().battlePickList();
        const lead = picked.length ? picked[0] : s.partner;
        if (!lead) return '';
        return `<button class="lead-pick" id="battlePick" aria-label="배틀 출전 포켓몬 바꾸기">
          <span class="lp-art">${global.UI.imgArt(Data.artIdFor(lead), lead.shiny, lead.mega ? lead.id : 0)}</span>
          <span class="lp-body"><b>${picked.length ? `출전 ${picked.length}마리 선택됨` : '파티 자동 편성 중'}</b>
            <em>${picked.length ? picked.map(x => Data.name(x.id)).slice(0, 4).join(' · ') + (picked.length > 4 ? ' 외' : '') : `${Data.name(lead.id)} · Lv.${lead.lv} · CP ${S().cpOf(lead).cp.toLocaleString('ko-KR')}`}</em></span>
          <span class="lp-go">출전 선택 ›</span>
        </button>`;
      })()}

      <div class="gym-tier"><h3>체육관 관장</h3><div class="t-line"></div></div>
      ${GameData.GYMS.map((g, i) => {
        const prev = i === 0 || cleared[GameData.GYMS[i - 1].id];
        const unlocked = prev;
        const done = cleared[g.id];
        const boss = Data.mon(g.team[g.team.length - 1].id);
        return `<div class="trainer-row" data-gym="${g.id}" style="${unlocked ? '' : 'opacity:.55'}">
          <div class="tr-ava" style="background:radial-gradient(circle at 35% 30%, ${PType.rgba(PType.color(g.type), .55)}, rgba(255,255,255,.04))">${g.emoji}</div>
          <div class="tr-info">
            <div class="tr-name">${g.name} <span class="chip type" style="background:${PType.color(g.type)};font-size:9px">${PType.ko(g.type)}</span></div>
            <div class="tr-sub">${g.gym} · Lv.${g.lv} · ${g.team.map(m => Data.name(m.id)).join(', ')}</div>
            <div class="tr-reward">${coin()} ${g.reward.coins.toLocaleString('ko-KR')} · EXP ${g.reward.exp.toLocaleString('ko-KR')} · ${Data.itemName(g.reward.item)} ×${g.reward.n}</div>
          </div>
          <div class="tr-go ${unlocked ? '' : 'done'}">${!unlocked ? '잠김' : done ? '재도전' : '도전'}</div>
        </div>`;
      }).join('')}
      <p class="hint">체육관은 이전 관장을 이기면 열립니다 · 보상으로 진화의돌을 얻을 수 있어요.<br>Lv.100 이후에는 <b>로켓단 두목 · 사천왕 · 세계 챔피언</b>이 이어집니다.</p>
    </div>`;

    el.querySelectorAll('[data-gym]').forEach(n => {
      n.onclick = () => {
        const g = GameData.GYMS.find(x => x.id === n.dataset.gym);
        const i = GameData.GYMS.indexOf(g);
        if (i > 0 && !(S().s.cleared || {})[GameData.GYMS[i - 1].id]) return toast('이전 관장을 먼저 이겨 주세요', 'warn');
        startTrainer(g, true);
      };
    });
    const pickBtn = el.querySelector('#battlePick');
    if (pickBtn) pickBtn.onclick = () => openBattlePick();
  };

  /* ======================================================================
     20차 패치 — 배틀(체육관·최고 난이도) 출전 포켓몬 직접 선택 (최대 6마리)
     ====================================================================== */
  const BATTLE_TEAM_MAX = 6;
  function openBattlePick() {
    const auto = teamFor(BATTLE_TEAM_MAX).map(c => c.uid);
    const cur = S().battlePickList();
    let picked = (cur.length ? cur.map(c => c.uid) : auto.slice(0, 3));
    const order = S().sortedBox('cp', S().allCreatures());
    const rows = order.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const cp = S().cpOf(c).cp;
      const isP = S().s.partner && c.uid === S().s.partner.uid;
      const on = picked.indexOf(c.uid) >= 0;
      return `<button type="button" class="rp-row ${on ? 'on' : ''}${isP ? ' is-partner' : ''}" data-rp="${c.uid}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="rp-chk">${on ? '✓' : ''}</span>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.mega ? '<i class="rp-mega">M</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · CP ${cp.toLocaleString('ko-KR')} · ${m.types.map(t => PType.ko(t)).join('/')}</span>
        </span>
        <span class="rp-eff ${c.needs && c.needs.hp < 30 ? 'weak' : 'normal'}">HP ${Math.round((c.needs && c.needs.hp) || 0)}</span>
      </button>`;
    }).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>⚔️ 배틀 출전 선택</h3>
      <p class="sheet-sub">체육관 관장의 파티 수만큼 앞에서부터 출전해요 (최대 ${BATTLE_TEAM_MAX}마리) · 고른 순서 그대로 내보내고, 선봉은 CP가 가장 높은 친구가 나갑니다</p>
      <div class="rp-head"><b>출전 포켓몬 선택</b><span>최대 ${BATTLE_TEAM_MAX}마리</span></div>
      <div class="rp-list" id="rpList">${rows || '<p class="sheet-sub">출전할 친구가 없어요</p>'}</div>
      <div class="rp-foot">
        <div class="rp-count">선택 <b id="rpCount">${picked.length}</b> / ${BATTLE_TEAM_MAX}</div>
        <div class="rp-btns">
          <button class="btn sm ghost" id="rpAuto">자동 편성</button>
          <button class="btn sm primary" id="rpGo">이 파티로 저장</button>
        </div>
      </div>
      <button class="btn ghost wide" id="rpClose" style="margin-top:8px">취소</button>`;
    global.UI.modal(html, (root) => {
      const countEl = root.querySelector('#rpCount');
      const autoBtn = root.querySelector('#rpAuto');
      const isAuto = () => picked.length === 0;
      const paint = () => {
        root.querySelectorAll('[data-rp]').forEach(n => {
          const on = picked.indexOf(n.dataset.rp) >= 0;
          n.classList.toggle('on', on);
          n.setAttribute('aria-pressed', on ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = on ? '✓' : '';
        });
        if (countEl) countEl.textContent = String(picked.length);
        if (autoBtn) {
          autoBtn.textContent = isAuto() ? '자동 편성 중' : '자동 편성';
          autoBtn.classList.toggle('on', isAuto());
        }
      };
      root.querySelectorAll('[data-rp]').forEach(n => {
        n.onclick = () => {
          const uid = n.dataset.rp;
          const i = picked.indexOf(uid);
          if (i >= 0) picked.splice(i, 1);
          else {
            if (picked.length >= BATTLE_TEAM_MAX) return toast(`최대 ${BATTLE_TEAM_MAX}마리까지 고를 수 있어요`, 'warn');
            picked.push(uid);
          }
          paint();
          if (global.SFX) global.SFX.tap();
        };
      });
      if (autoBtn) autoBtn.onclick = () => {
        picked = [];
        paint();
        if (global.SFX) global.SFX.tap();
        toast('자동 편성으로 돌아갔어요 — 파트너와 CP 높은 순서로 나갑니다', 'good', 2000);
      };
      const go = root.querySelector('#rpGo');
      if (go) go.onclick = () => {
        const team = picked.map(uid => S().findCreature(uid)).filter(Boolean);
        if (team.length) S().setBattlePick(team.map(c => c.uid));
        else S().setBattlePick([]);
        global.UI.closeModal();
        Screens.battle();
        toast(team.length ? `출전 ${team.length}마리를 저장했어요` : '자동 편성으로 돌아갔어요', 'good', 1800);
      };
      root.querySelector('#rpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  function startTrainer(t, isGym, o) {
    o = o || {};
    const c = S().s.partner;
    if (!c) return toast('파트너가 없습니다');
    /* 17차 패치 — 관장의 party(기본 3)만큼 내 파티도 함께 출전한다.
       (세계 챔피언처럼 6마리 관장은 내 6마리와 겨룸)
       20차 패치 — 배틀 탭에서 직접 고른 출전 목록이 있으면 그 순서대로 내보낸다. */
    const partyN = Math.max(1, Math.min(6, t.party || 3));
    const picked = S().battlePickList();
    const team = S().sortTeamByCp(picked.length ? picked.slice(0, partyN) : teamFor(partyN));   // 7차 패치 — CP 최고가 선봉
    const lead = team[0] || c;
    if (lead.needs && lead.needs.hp < 10) {
      chainStop();
      return toast(`${Data.name(lead.id)}이(가) 너무 지쳐 있어요. 파티 전체 회복 후 도전해 주세요.`, 'warn', 3000);
    }
    // 배틀에서 마주친 상대도 도감에 '조우'로 기록된다
    (t.team || []).forEach(m => S().see(m.id));
    S().questAdd('battle', 1);
    global.BattleView.open({
      kind: isGym ? 'gym' : 'trainer',
      title: isGym ? t.gym : t.name,
      playerTeam: team,
      enemySpecs: t.team.map(m => ({ species: m.id, level: m.lv })),
      canCatch: false,
      canRun: false,
      aiRandom: isGym ? 0.07 : 0.18,
      enemyDmg: isGym ? 0.78 : 0.84,
      autoStart: !!o.auto,
      onAutoStop: () => chainStop(),
      meta: { trainer: { name: t.name, emoji: t.emoji, kind: isGym ? '관장' : '트레이너', tier: t.tier || (isGym ? t.gym : '') } },
      onFinish: (b) => trainerFinish(b, t, isGym, o),
      onClose: () => { chainStop(); Screens.battle(); }
    });
  }

  function trainerFinish(b, t, isGym, o) {
    o = o || {};
    const r = b.result || {};
    /* 10차 패치 — 전투 중 '자동'에서 절전 모드로 들어가면 자동 연속으로 이어진다 */
    const auto = !!(o.auto || (b && b.__autoChain));
    syncAfterBattle(b);
    S().s.stats.battles = (S().s.stats.battles || 0) + 1;
    if (r.win) {
      if (global.SFX) global.SFX.win();
      const dayEv = S().dayEff();
      S().s.cleared = S().s.cleared || {};
      S().s.cleared[t.id] = (S().s.cleared[t.id] || 0) + 1;
      const coins = Math.round(t.reward.coins * (dayEv.coinMul || 1));
      S().addCoins(coins);
      S().addItem(t.reward.item, t.reward.n);
      const candy = isGym ? 'exp-candy-s' : (Math.random() < 0.35 ? 'exp-candy-s' : null);
      if (candy) S().addItem(candy, 1);
      const tr = S().addTrainerExp(Math.round(t.reward.exp / 2));
      const roster = (b.player.team || []).map(x => x.ref).filter(Boolean);
      const exps = grantExp(roster.length ? roster : [S().s.partner].filter(Boolean), t.reward.exp);
      const expGain = exps.length ? exps[0].gain : 0;
      const lvUps = exps.filter(x => x.levels > 0);
      S().questAdd('battleWin', 1);
      S().questAdd('trainerWin', 1);
      S().save();
      eggBoostOnWin();
      const cont = auto && autoChainNext(() => continueTrainer(t, isGym, true));
      /* 8차 패치 — 코인·경험치 반영 뒤 절전 화면 즉시 갱신, 연속이 끝나면 절전 해제 */
      saverBump(expGain);
      if (!cont) saverStop();
      showBattleResult({
        title: isGym ? `${t.name} 관장 격파!` : '승리!',
        sub: `${t.name}을(를) 이겼다.${isGym ? ' 배지 하나를 얻은 기분이야.' : ''}`,
        art: Data.mon(t.team[t.team.length - 1].id) ? { id: t.team[t.team.length - 1].id, shiny: false } : null,
        chips: [
          `코인 +${coins}`,
          `경험치 +${expGain}`,
          `${Data.itemName(t.reward.item)} +${t.reward.n}`,
          candy ? `${Data.itemName(candy)} +1` : null,
          tr && tr.levels ? `트레이너 Lv.${tr.level} 달성!` : null,
          lvUps.length ? `레벨 업! ${lvUps.map(x => Data.name(x.c.id) + ' Lv.' + x.c.lv).join(', ')}` : null
        ],
        note: auto
          ? (cont ? '자동 연속 도전 중 · 곧 다음 배틀이 시작됩니다' : '자동 연속 도전을 멈췄어요.')
          : '',
        buttons: trainerNextButtons(t, isGym, !!cont).concat(healButton())
      });
      const evo = S().s.partner && S().evoCandidates(S().s.partner);
      if (evo && evo.length) toast(`${Data.name(S().s.partner.id)}이(가) 진화할 수 있어요!`, 'good', 3200);
    } else {
      if (global.SFX) global.SFX.lose();
      S().save();
      const contLose = auto && autoChainNext(() => continueTrainer(t, isGym, true));
      if (!contLose) { chainStop(); saverStop(); }
      showBattleResult({
        title: '패배…',
        sub: `${t.name}에게 복수하자. 체력은 자동으로 회복됐어요 — 상성을 다시 확인해 보세요.`,
        art: null,
        chips: [],
        note: auto ? (contLose ? '자동 연속 도전 중 · 패배해도 계속 도전합니다' : '패배로 자동 연속 도전을 멈췄어요.') : '',
        buttons: [
          { label: '다시 도전', primary: true, onClick: () => continueTrainer(t, isGym, false) },
          { label: '홈으로', onClick: () => { chainStop(); global.BattleView.close(); global.UI.Tabs.go('home'); } }
        ].concat(healButton())
      });
    }
  }

  /* ======================================================================
     레이드
     ====================================================================== */
  Screens.raid = function () {
    clearTimers();
    const plan = S().raidPlan(S().raidSlot());
    const el = document.getElementById('scr-raid');
    const pass = S().raidPassState();
    el.innerHTML = `<div class="wrap">
      <div class="sec-head"><div><h2>레이드</h2><p>매 정각, 강력한 보스가 바뀝니다.</p></div>
        <div class="idx">${S().s.raid.wins || 0} 승</div>
      </div>
      ${dayBadgeHtml()}
      <div class="sec-head" style="margin-top:16px"><div><h2 style="font-size:17px">🌀 메가 콜로세움</h2>
        <p>메가 진화한 친구와 함께하는 하루 1회 특별전</p></div></div>
      <div id="colList" class="stagger"></div>
      <div class="sec-head" style="margin-top:20px"><div><h2 style="font-size:17px">레이드 보스</h2>
        <p>매 정각 로테이션 · 티어별 패스 80 / 300 / 500${coin()}</p></div>
        <button class="btn sm ghost" id="raidReroll" aria-label="10,000 코인으로 전체 보스 재갱신">🔄 10,000${coin()}</button></div>
      <div id="raidCards" class="stagger"></div>
      <div class="sec-head" style="margin-top:20px"><div><h2 style="font-size:17px">스페셜 챌린지</h2>
        <p>제한 규칙을 통과한 포켓몬만 출전 · 매일 자정 규칙 교체</p></div>
        <button class="rule-q" id="chHelp" aria-label="스페셜 챌린지 규칙 보기">?</button></div>
      <div class="ch-list stagger" id="chList"></div>
      <div class="raid-next" id="raidNext">
        <div style="flex:1"><div class="rn-t">다음 로테이션 미리보기</div>
          <div class="rn-n">★ ${Data.name(plan.next[1])} · ★★★ ${Data.name(plan.next[3])} · ★★★★★ ${Data.name(plan.next[5])}</div></div>
        <span class="chip" style="font-size:10px">${new Date(plan.endsAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div class="pass-row" id="raidPassRow">
        <span class="pass-pip ${pass.freeUsed ? 'empty' : ''}">P</span>
        <span>무료 패스 ${pass.freeUsed ? '사용함' : '사용 가능'} · 보유 1성 ${pass.passesByTier[1]} · 3성 ${pass.passesByTier[3]} · 5성 ${pass.passesByTier[5]}</span>
      </div>
      <p class="hint">레이드 보스는 체력이 높고 제한 턴 안에 쓰러뜨려야 해요.<br>승리하면 프리미어볼로 보스를 포획할 수 있고, IV 10 이상이 보장됩니다.<br>패스는 티어별로 따로 쌓입니다 — 1성 80${coin()} · 3성 300${coin()} · 5성 500${coin()} (무료 패스는 1시간에 한 번, 어느 티어든).</p>
      <!-- 16차 패치 — 2인 협동 레이드 · 2인 실시간 대전 카드는 솔로 콘텐츠(메가 콜로세움·레이드 보스·스페셜 챌린지) 아래 맨 끝으로 -->
      <div class="sec-head" style="margin-top:22px"><div><h2 style="font-size:17px">친구와 함께</h2>
        <p>같은 Wi-Fi · 맥에서 실행하기.command 서버를 켰을 때</p></div></div>
      ${coopCardHtml()}
      ${pvpCardHtml()}
    </div>`;
    renderRaidCards(el, plan, pass);
    /* 10차 패치 — 2인 협동 레이드 시트 */
    const coopOpen = el.querySelector('#coopOpen');
    if (coopOpen) coopOpen.onclick = () => {
      if (global.SFX) global.SFX.tap();
      openCoopSheet();
    };
    /* 12차 패치 — 2인 실시간 6vs6 대전 시트 */
    const pvpOpen = el.querySelector('#pvpOpen');
    if (pvpOpen) pvpOpen.onclick = () => {
      if (global.SFX) global.SFX.tap();
      Pvp.openSheet();
    };
    const reroll = el.querySelector('#raidReroll');
    if (reroll) reroll.onclick = async () => {
      const ok = await global.UI.confirmBox(
        '10,000코인으로 1성·3성·5성 보스를 모두 새로 뽑을까요?\n' +
        '남은 로테이션 시간은 그대로 흘러갑니다.', '전체 재갱신');
      if (!ok) return;
      const res = S().rerollRaid();
      if (!res.ok) return toast(res.msg || '재갱신하지 못했어요', 'bad');
      if (global.SFX) global.SFX.chime();
      global.UI.FX.burstEl(el.querySelector('#raidCards'), 'star', 20);
      toast('1성·3성·5성 보스를 전부 새로 뽑았어요!', 'good', 2600);
      global.UI.syncHud();
      Screens.raid();
    };
    bindDayBadge(el);
    renderColosseum(el);
    renderChallengeCards(el);
    const chHelp = el.querySelector('#chHelp');
    if (chHelp) chHelp.onclick = () => openChallengeRule(null);
    updateRaidCountdown(plan);
    every(1000, () => updateRaidCountdown(plan));
  };

  function updateRaidCountdown(plan) {
    const nodes = document.querySelectorAll('[data-cd-raid]');
    if (!nodes.length) return;
    const left = Math.max(0, plan.endsAt - Date.now());
    const h = Math.floor(left / 3600000);
    const m = Math.floor(left % 3600000 / 60000);
    const s2 = Math.floor(left % 60000 / 1000);
    const txt = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}`;
    nodes.forEach(n => n.textContent = txt);
    if (left <= 0) { clearTimers(); Screens.raid(); }
  }

  function renderRaidCards(el, plan, pass) {
    const box = el.querySelector('#raidCards');
    if (!box) return;
    box.innerHTML = plan.entries.map(en => {
      const tier = GameData.RAID.tiers[en.tier];
      const mon = Data.mon(en.species);
      const team = raidTeam(en.tier, en.species);
      const bossLv = S().raidBossLevel(en.tier, teamMaxLv(team));
      const partyN = Math.max(1, team.length);
      const tp = S().raidPassState(en.tier);
      const own = tp.passesByTier[en.tier] || 0;
      /* 20차 패치 — 화요일 레이드 패스 50% 할인가 */
      const passCost = S().raidPassCost(en.tier);
      const passOff = (S().dayEff().raidPassOff || 0) > 0;
      return `<div class="raid-hero tier-${en.tier}${en.rerolled ? ' rerolled' : ''}" data-raid="${en.tier}" style="--t1:${PType.rgba(PType.color(mon.types[0]), .55)}">
        <div class="rh-top">
          <span class="raid-badge"><span class="stars">${tier.stars}</span> ${tier.label} 레이드</span>
          <div class="raid-countdown"><div class="cd-label">다음 로테이션까지</div><div class="cd-val" data-cd-raid>--:--:--</div></div>
        </div>
        <div class="raid-art">
          <div class="r-rings"><i></i><i></i><i></i></div>
          ${global.UI.imgArt(mon.id, false)}
        </div>
        <div class="raid-name">${mon.name}${en.rerolled ? '<span class="reroll-tag">재갱신</span>' : ''}</div>
        <div class="raid-sub">${mon.types.map(t => PType.ko(t)).join(' · ')} · Lv.${bossLv} · HP ×${tier.hpMul}</div>
        <div class="raid-info">
          <div><div class="ri-l">참가 인원</div><div class="ri-v">${partyN}${partyN < tier.party ? '/' + tier.party : ''}마리</div></div>
          <div><div class="ri-l">제한 턴</div><div class="ri-v">${tier.turnLimit}</div></div>
          <div><div class="ri-l">포획 IV</div><div class="ri-v">10–31</div></div>
          <div><div class="ri-l">이로치</div><div class="ri-v">1/${Math.round(1 / tier.shinyRate)}</div></div>
        </div>
        <div class="raid-pass-line"><span class="${tp.freeUsed ? 'off' : 'on'}">무료 ${tp.freeUsed ? '사용함' : '가능'}</span>
          <span>${tier.label} 패스 <b>${own}</b>장</span>
          <span class="rp-cost">${passOff ? `<s>${tier.passCost}</s> ` : ''}${passCost}${coin()}${passOff ? ' <em class="rp-off">50%↓</em>' : ''}</span></div>
        <div class="raid-cta">
          <button class="btn primary" data-go="${en.tier}">${tp.can ? '레이드 도전' : '패스 필요'}</button>
          <button class="btn ghost" data-pick="${en.tier}">출전 선택</button>
        </div>
        <button class="btn ghost sm raid-buy" data-buy="${en.tier}">🎟 ${tier.label} 패스 구매 ${passCost}${coin()}${passOff ? ' (오늘 50% 할인)' : ''}</button>
      </div>`;
    }).join('');

    box.querySelectorAll('[data-go]').forEach(n => n.onclick = () => {
      const tier = +n.dataset.go;
      const entry = plan.entries.find(e => e.tier === tier);
      requestRaidEntry(tier, entry.species, 'auto');
    });
    box.querySelectorAll('[data-pick]').forEach(n => n.onclick = () => {
      const tier = +n.dataset.pick;
      const entry = plan.entries.find(e => e.tier === tier);
      requestRaidEntry(tier, entry.species, 'pick');
    });
    box.querySelectorAll('[data-buy]').forEach(n => n.onclick = async () => {
      const tier = +n.dataset.buy;
      const cfg = GameData.RAID.tiers[tier];
      const price = S().raidPassCost(tier);
      const offTxt = (S().dayEff().raidPassOff || 0) > 0 ? '\n(화요일 이벤트 — 원래 ' + cfg.passCost + '코인, 오늘 50% 할인)' : '';
      if (!(await global.UI.confirmBox(`${cfg.label} 레이드 패스를 ${price}코인에 구매할까요?${offTxt}\n(이 패스는 ${cfg.label} 레이드에만 쓸 수 있어요)`, '구매'))) return;
      if (S().buyRaidPass(tier)) {
        toast(`${cfg.label} 레이드 패스를 구매했어요`, 'good');
        global.UI.syncHud();
        Screens.raid();
      } else toast('코인이 부족해요', 'bad');
    });
  }

  /**
   * 레이드 입장 — 패스가 없으면 구매 확인 → 곧바로 입장 시트 (6차 패치)
   * mode: 'auto'(자동 편성) | 'pick'(출전 선택)
   */
  async function requestRaidEntry(tier, species, mode) {
    const cfg = GameData.RAID.tiers[tier];
    const s = S().s;
    if (!s.partner) return toast('파트너가 필요해요');
    const tp = S().raidPassState(tier);
    if (!tp.can) {
      const price = S().raidPassCost(tier);
      const offTxt = (S().dayEff().raidPassOff || 0) > 0 ? ' (화요일 50% 할인)' : '';
      const ok = await global.UI.confirmBox(
        `${cfg.label} ${Data.name(species)} 레이드에 들어가려면 ${cfg.label} 패스가 필요해요.\n\n` +
        `해당 티어 패스 ${price}코인${offTxt} 구매 후 바로 입장할까요?`,
        '구매 후 입장');
      if (!ok) return;
      if (!S().buyRaidPass(tier)) return toast('코인이 부족해요', 'bad');
      toast(`${cfg.label} 레이드 패스를 구매했어요`, 'good');
      global.UI.syncHud();
    }
    openRaidEntry(tier, species, mode);
  }

  /** 보스 상성 가이드 + 출전 포켓몬 직접 선택 시트 */
  function raidTypeGuideHtml(boss) {
    const g = GameContent.typeGuide(boss.types);
    const chip = (x, cls) => `<span class="tg-chip ${cls}" style="--tg:${PType.color(x.type)}"><i></i>${PType.ko(x.type)} <b>${PType.multText(x.mult)}</b></span>`;
    return `<div class="type-guide" id="raidTypeGuide">
      <div class="tg-row"><span class="tg-l good">유리</span>
        <div class="tg-items">${g.good.slice(0, 8).map(x => chip(x, 'good')).join('') || '<em>없음</em>'}</div></div>
      <div class="tg-row"><span class="tg-l bad">불리</span>
        <div class="tg-items">${g.bad.slice(0, 6).map(x => chip(x, 'bad')).join('') || '<em>없음</em>'}</div></div>
      <div class="tg-note">공격 배율 기준 — 보스 타입 ${boss.types.map(t => PType.ko(t)).join('/')} · 유리 속성 친구를 앞세우면 2배 이상</div>
    </div>`;
  }

  /** 개체가 보스에게 넣을 수 있는 최대 공격 배율 */
  function bestMoveEff(c, bossTypes) {
    let best = 0, bestType = '';
    (c.moves || []).forEach((sl) => {
      const m = Data.move(sl.id);
      if (!m || !m.p) return;
      const e = PType.effectiveness(m.t, bossTypes);
      if (e > best) { best = e; bestType = m.t; }
    });
    return { eff: best, type: bestType };
  }

  function openRaidEntry(tier, species, mode) {
    const cfg = GameData.RAID.tiers[tier];
    const boss = Data.mon(species);
    const auto = raidTeam(tier, species).map(c => c.uid);
    let picked = auto.slice();
    const order = S().sortedBox('cp', S().allCreatures());
    const bossLv = S().raidBossLevel(tier, teamMaxLv(auto.map(uid => S().findCreature(uid)).filter(Boolean)));

    const rows = order.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const be = bestMoveEff(c, boss.types);
      const cp = S().cpOf(c).cp;
      const isP = S().s.partner && c.uid === S().s.partner.uid;
      const on = picked.indexOf(c.uid) >= 0;
      const effCls = be.eff >= 2 ? 'super' : be.eff >= 1 ? 'normal' : be.eff > 0 ? 'weak' : 'none';
      return `<button type="button" class="rp-row ${on ? 'on' : ''}${isP ? ' is-partner' : ''}" data-rp="${c.uid}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="rp-chk">${on ? '✓' : ''}</span>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.mega ? '<i class="rp-mega">M</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · CP ${cp.toLocaleString('ko-KR')} · ${m.types.map(t => PType.ko(t)).join('/')}</span>
        </span>
        <span class="rp-eff ${effCls}">${be.eff ? PType.multText(be.eff) : '—'}</span>
      </button>`;
    }).join('');

    const html = `<div class="sheet-grip"></div>
      <h3>${cfg.stars} ${boss.name} 레이드</h3>
      <p class="sheet-sub">보스 <b id="rpBossLv">Lv.${bossLv}</b> · HP ×${cfg.hpMul} · 제한 ${cfg.turnLimit}턴 · 참가 ${cfg.party}마리</p>
      ${raidTypeGuideHtml(boss)}
      <div class="rp-head">
        <b>출전 포켓몬 선택</b>
        <span>최대 ${cfg.party}마리 · 자동 편성은 상성·전투력 순</span>
      </div>
      <div class="rp-list" id="rpList">${rows || '<p class="sheet-sub">출전할 친구가 없어요</p>'}</div>
      <div class="rp-foot">
        <div class="rp-count">선택 <b id="rpCount">${picked.length}</b> / ${cfg.party}</div>
        <div class="rp-btns">
          <button class="btn sm ghost" id="rpAuto">자동 편성</button>
          <button class="btn sm primary" id="rpGo">${mode === 'pick' ? '이 파티로 도전' : '도전'}</button>
        </div>
      </div>
      <button class="btn ghost wide" id="rpClose" style="margin-top:8px">취소</button>`;

    global.UI.modal(html, (root) => {
      const countEl = root.querySelector('#rpCount');
      const autoBtn = root.querySelector('#rpAuto');
      /* 7차 패치 — 자동 편성 버튼은 토글: 자동 편성 상태에서 누르면 전체 해제,
         비어 있거나 손으로 바꿨으면 추천 파티로 채운다. */
      const isAutoPicked = () => picked.length === auto.length && picked.every(u => auto.indexOf(u) >= 0);
      const paintRows = () => {
        root.querySelectorAll('[data-rp]').forEach(n => {
          const on = picked.indexOf(n.dataset.rp) >= 0;
          n.classList.toggle('on', on);
          n.setAttribute('aria-pressed', on ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = on ? '✓' : '';
        });
      };
      const sync = () => {
        if (countEl) countEl.textContent = String(picked.length);
        /* 고른 파티 중 최고 레벨 1마리를 기준으로 보스 레벨을 다시 보여 준다 */
        const lvEl = root.querySelector('#rpBossLv');
        if (lvEl) {
          const sel = picked.map(uid => S().findCreature(uid)).filter(Boolean);
          lvEl.textContent = 'Lv.' + S().raidBossLevel(tier, teamMaxLv(sel.length ? sel : auto.map(uid => S().findCreature(uid)).filter(Boolean)));
        }
        if (autoBtn) {
          const on = isAutoPicked();
          autoBtn.textContent = on ? '선택 비우기' : '자동 편성';
          autoBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
          autoBtn.classList.toggle('on', on);
          autoBtn.title = on ? '누르면 선택을 모두 해제합니다' : '누르면 추천 파티로 채웁니다';
        }
      };
      root.querySelectorAll('[data-rp]').forEach(n => {
        n.onclick = () => {
          const uid = n.dataset.rp;
          const i = picked.indexOf(uid);
          if (i >= 0) picked.splice(i, 1);
          else {
            if (picked.length >= cfg.party) return toast(`최대 ${cfg.party}마리까지 고를 수 있어요`, 'warn');
            picked.push(uid);
          }
          n.classList.toggle('on', picked.indexOf(uid) >= 0);
          n.setAttribute('aria-pressed', picked.indexOf(uid) >= 0 ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = picked.indexOf(uid) >= 0 ? '✓' : '';
          sync();
          if (global.SFX) global.SFX.tap();
        };
      });
      if (autoBtn) autoBtn.onclick = () => {
        const wasAuto = isAutoPicked();
        picked = wasAuto ? [] : auto.slice();
        paintRows();
        sync();
        if (global.SFX) global.SFX.tap();
        toast(wasAuto ? '선택을 모두 비웠어요 — 원하는 친구를 골라 주세요' : '추천 파티로 채웠어요', 'good', 1800);
      };
      sync();
      const go = root.querySelector('#rpGo');
      if (go) go.onclick = () => {
        const team = picked.map(uid => S().findCreature(uid)).filter(Boolean);
        if (!team.length) return toast('출전할 포켓몬을 1마리 이상 선택해 주세요', 'warn');
        global.UI.closeModal();
        launchRaid(tier, species, cfg, team);
      };
      root.querySelector('#rpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /** 패스를 소모하고 배틀을 연다 — consumed: 'free' | 'pass' 가 코인 정산에 쓰인다 */
  function launchRaid(tier, species, cfg, team) {
    const used = S().consumeRaidPass(tier);
    if (!used) return toast('레이드 패스가 없어요', 'warn');
    /* 7차 패치 — 누가 나가든 CP가 가장 높은 친구가 선봉 */
    team = S().sortTeamByCp(team);
    S().questAdd('raidTry', 1);
    S().questAdd('battle', 1);
    const bossLv = S().raidBossLevel(tier, teamMaxLv(team));
    S().see(species);
    global.UI.syncHud();
    global.BattleView.open({
      kind: 'raid',
      title: `${cfg.label} ${Data.name(species)} 레이드`,
      playerTeam: team,
      enemySpecs: [{ species, level: bossLv, hpMul: cfg.hpMul, boss: true }],
      canCatch: false,
      canRun: false,
      maxTurns: cfg.turnLimit,
      aiRandom: 0.12,
      enemyDmg: cfg.enemyDmg,
      playerHpMul: cfg.playerHpMul,
      onFinish: (b) => raidFinish(b, tier, species, cfg, { paid: used === 'pass' }),
      onClose: () => Screens.raid()
    });
    toast(`${team[0] ? Data.name(team[0].id) : ''}(이)가 선두! ${Data.name(species)} 레이드 시작!`, 'good');
  }

  /** 호환용 — 예전 이름으로 들어오는 호출 */
  function startRaid(tier, species) {
    requestRaidEntry(tier, species, 'auto');
  }

  function raidFinish(b, tier, species, cfg, ctx) {
    ctx = ctx || {};

    const r = b.result || {};
    syncAfterBattle(b);
    S().s.stats.raids = (S().s.stats.raids || 0) + 1;
    if (!r.win) {
      S().save();
      showBattleResult({
        title: r.reason === 'timeout' ? '시간 초과…' : '레이드 실패',
        sub: r.reason === 'timeout' ? '제한 턴 안에 보스를 쓰러뜨리지 못했다. 상성과 레벨을 더 키워 보자.' : '파트너가 쓰러졌다.',
        art: null,
        chips: [],
        buttons: [{ label: '돌아가기', primary: true, onClick: () => { global.BattleView.close(); Screens.raid(); } }].concat(healButton())
      });
      return;
    }
    // 승리 보상 — 7차 패치: 레이드 승리 코인 보상은 없앴다 (경험치·사탕·별의모래·진화의돌·프리미어볼 포획 기회는 유지)
    if (global.SFX) global.SFX.raidWin();
    const dayEv = S().dayEff();
    const rw = S().raidReward(tier);
    const coins = rw.coins || 0;
    const stone = GameData.EVO_STONES[Math.floor(Math.random() * GameData.EVO_STONES.length)];
    const expGain = cfg.rewardExp;
    S().addItem(stone, 1);
    const candy = Math.random() < 0.45 ? 'exp-candy-s' : (Math.random() < 0.4 ? 'rare-candy' : null);
    if (candy) S().addItem(candy, 1);
    /* 17차 패치 — 일반/레어 알 제거: 레이드 알 보상은 스페셜 알(10%)만 남긴다 */
    const raidEgg = Math.random() < 0.10 ? 'egg-special' : null;
    if (raidEgg) S().addEgg(raidEgg);
    S().s.raid.wins = (S().s.raid.wins || 0) + 1;
    S().questAdd('raidWin', 1);
    S().questAdd('battleWin', 1);
    eggBoostOnWin();
    const roster = b.player.team.map(t => t.ref).filter(Boolean);
    const exps = grantExp(roster.length ? roster : [S().s.partner].filter(Boolean), expGain);
    S().save();

    bootCapturePhase(b, { tier, species, cfg, coins, stone, expGain, exps, candy, eggDrop: raidEgg });
  }

  /* ==================================================================
     5차 패치 — 메가 콜로세움 (하루 1회 · 메가 진화 필수)
     ================================================================== */
  function colRewardText(p, plain) {
    const rw = (p && p.reward) || {};
    const items = (rw.items || []).map(pp => `${itemIcon(pp[0])} ${Data.itemName(pp[0])}×${pp[1]}`);
    const tickets = rw.tickets ? `🎟️ 가챠 티켓×${rw.tickets}` : '';
    return [`${plain ? '코인' : coin()} ${(rw.coins || 0).toLocaleString('ko-KR')}`, `EXP ${(rw.exp || 0).toLocaleString('ko-KR')}`]
      .concat(tickets ? [tickets] : []).concat(items).join(' · ');
  }

  function colAdviceText(p) {
    const list = (p.recommend || []).map(r => `${PType.ko(r.type)} 메가 ${r.name}`);
    if (list.length) return list.slice(0, 2).join(' · ');
    return (p.recommendTypes || []).map(t => PType.ko(t.type)).join(' · ') || '상성 무난';
  }

  function renderColosseum(el) {
    const box = el.querySelector('#colList');
    if (!box) return;
    S().rolloverMega();        // 15차 패치 — 날짜가 바뀌었으면 어제의 메가를 먼저 풀어 둔다
    const ck = S().colosseumCheck();
    const p = ck.plan;
    if (!p) { box.innerHTML = ''; return; }
    const bossMon = Data.mon(p.boss);
    const rec = (p.recommend || []).map(r =>
      `<span class="col-rec"><i style="background:${PType.color(r.type)}"></i>${PType.ko(r.type)} 메가 <b>${r.name}</b></span>`).join('');
    const recTypes = (p.recommendTypes || []).map(t =>
      `<span class="chip type" style="background:${PType.color(t.type)};font-size:9.5px">${PType.ko(t.type)} ${t.mult}×</span>`).join('');
    const team = ck.team.map(c => Data.name(c.id)).join(' · ');
    const sh = ck.shield || { types: [], breaker: false };
    const shTypes = (sh.types || []).map(t => PType.ko(t)).join('·');
    const shTxt = sh.breaker
      ? `✅ ${Data.name(sh.mega.id)}(이)가 쉴드를 깰 수 있어요 — 선봉으로 나갑니다`
      : `⚠ ${sh.reason || '추천 타입 메가가 없어요'} — ${shTypes} 메가로 진화해야 쉴드를 깰 수 있습니다`;
    const goLabel = ck.cleared ? '오늘 완료 ✓' : (ck.ready.ok ? '도전' : (ck.ready.capable.length ? '메가 진화 필요' : '메가 포켓몬 필요'));
    box.innerHTML = `<div class="col-card ${ck.cleared ? 'done' : ''}" id="colCard">
      <div class="col-head">
        <span class="col-title">오늘의 상대</span>
        <span class="col-once">하루 1회 · 메가 진화 필수</span>
      </div>
      <div class="col-main">
        <div class="col-art">${global.UI.imgArt(bossMon.id, false)}<span class="col-lv">Lv.${p.bossLv}</span></div>
        <div class="col-info">
          <div class="col-name">${bossMon.name} <em>+ 동행 ${Math.max(0, p.team.length - 1)}마리</em></div>
          <div class="col-types">${bossMon.types.map(t => `<span class="chip type" style="background:${PType.color(t)};font-size:9.5px">${PType.ko(t)}</span>`).join('')}</div>
          <div class="col-team">${p.team.map(m => `${Data.name(m.species)} Lv.${m.level}`).join(' · ')}</div>
        </div>
      </div>
      <div class="col-advice">
        <div class="ca-t">오늘 추천 타입 · 메가</div>
        <div class="ca-types">${recTypes || '<span class="chip" style="font-size:9.5px">상성 무난</span>'}</div>
        <div class="ca-mega">${rec || '메가 진화는 CP 높은 개체로!'}</div>
      </div>
      ${sh.on === false ? '' : `<div class="col-shield ${sh.breaker ? 'ok' : 'bad'}" id="colShield">
        <div class="cs-h">🛡 메가 쉴드 <em>${shTypes} 메가만 파괴 가능</em></div>
        <div class="cs-b">${shTxt}</div>
      </div>`}
      <div class="col-rw">${colRewardText(p)}${(() => {
        const r0 = (GameData.COLOSSEUM.tssrDrop || 0) * 100;
        return r0 > 0 ? `<em class="col-tssr" title="승리 시 아주 낮은 확률로 TSSR 아이템 추가 드롭">🌈 TSSR ${r0 < 1 ? r0.toFixed(1) : Math.round(r0)}%</em>` : '';
      })()}</div>
      <div class="col-status">${ck.cleared ? '오늘 클리어 완료 — 내일 상대가 바뀝니다'
        : (ck.ready.ok ? `출전: ${team} (메가 ${ck.ready.mega ? Data.name(ck.ready.mega.id) : ''} 포함)` : `🔒 ${ck.ready.reason}`)}</div>
      <div class="col-acts">
        <button class="btn sm ghost" id="colInfo">규칙 보기</button>
        <button class="btn sm ghost" id="colPick" ${ck.can ? '' : 'disabled'}>출전 선택</button>
        <button class="btn sm ${ck.can ? 'primary' : 'ghost'}" id="colGo" ${ck.can ? '' : 'disabled'}>${goLabel}</button>
      </div>
    </div>`;

    const info = box.querySelector('#colInfo');
    if (info) info.onclick = () => openColosseumRules();
    const go = box.querySelector('#colGo');
    if (go) go.onclick = () => startColosseum();
    const pick = box.querySelector('#colPick');
    if (pick) pick.onclick = () => openColosseumEntry();
  }

  function openColosseumRules() {
    const ck = S().colosseumCheck();
    const p = ck.plan;
    const html = `<div class="sheet-grip"></div>
      <h3>🌀 메가 콜로세움</h3>
      <p class="sheet-sub">하루 한 번만 열리는 메가 전용 특별전</p>
      <div class="rule-list">
        <div class="rule"><span class="rl-ico">✦</span><div><div class="rl-t">입장 조건</div>
          <p><b>오늘 메가 진화한 포켓몬</b>이 파티에 있어야 입장할 수 있어요. 박스에서 메가 진화할 수 있는 친구를 고르고
          <b>메가 진화 (하루 1회)</b>를 먼저 사용하세요.</p></div></div>
        <div class="rule"><span class="rl-ico">🎲</span><div><div class="rl-t">매일 바뀌는 상대</div>
          <p>날짜 시드로 <b>보스 1마리 + 동행 2마리</b>가 매일 새로 짜입니다. 오늘의 보스 약점과 어울리는
          <b>추천 타입</b>과 <b>추천 메가 포켓몬</b>을 카드에 표시해 드려요.</p></div></div>
        <div class="rule"><span class="rl-ico">🛡</span><div><div class="rl-t">메가 쉴드</div>
          <p>오늘의 보스는 <b>메가 쉴드</b>로 감싸여 있습니다. 쉴드가 깨지기 전까지는 <b>어떤 공격도 통하지 않습니다.</b><br>
          오늘의 <b>추천 타입(${p && p.recommendTypes ? p.recommendTypes.map(r => PType.ko(r.type)).join('·') : '약점 타입'})으로 메가 진화한 포켓몬</b>이
          한 번이라도 공격해야 쉴드가 깨집니다(쉴드는 그 한 방에서 바로 부서집니다).<br>
          쉴드가 깨진 뒤에는 그 메가 친구가 쓰러져도 <b>나머지 파티로 이어서</b> 보스의 HP를 깎아 이길 수 있습니다.</p></div></div>
        <div class="rule"><span class="rl-ico">🎁</span><div><div class="rl-t">클리어 보상</div>
          <p>${p ? colRewardText(p) : ''}<br>
          <b style="color:#ff9ab0">🌈 아주 낮은 확률(약 1.8%)</b>로 TSSR 아이템(<b>대단한 특훈 왕관</b> ·
          <b>신화의 알</b> · <b>이로치 캡슐</b>)이 추가로 떨어집니다.
          포획 기회는 메가 콜로세움을 깰 때 한 번 열려요.</p></div></div>
        <div class="rule"><span class="rl-ico">🕛</span><div><div class="rl-t">초기화</div>
          <p>매일 00:00(KST)에 상대와 클리어 기록이 초기화됩니다. 하루 1회만 보상을 받을 수 있어요.</p></div></div>
      </div>
      <button class="btn ghost wide" id="colRuleClose" style="margin-top:14px">확인</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#colRuleClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /* ======================================================================
     19차 패치(v1.0.25) — 메가 콜로세움 출전 포켓몬 직접 선택
       · 레이드·스페셜 챌린지와 같은 선택 시트(.rp-*)를 그대로 쓴다.
       · 오늘의 메가 쉴드를 깰 수 있는 메가(추천 타입)를 넣었는지 시트에서 바로 알려 준다.
     ====================================================================== */
  const COL_TEAM_MAX = 4;          // 자동 편성(colosseumTeam)과 같은 최대 4마리

  /** 쉴드를 깰 수 있는 메가를 선봉으로 올린 출전 순서 */
  function orderColosseumTeam(team) {
    const sh = S().megaShieldInfo();
    if (!sh || !sh.breaker || !sh.mega) return team;
    const mega = team.filter(c => c && c.uid === sh.mega.uid);
    return mega.concat(team.filter(c => !mega.some(m => m.uid === (c && c.uid))));
  }

  function openColosseumEntry() {
    const ck = S().colosseumCheck();
    const p = ck.plan;
    if (!p) return toast('지금은 도전할 수 없어요', 'warn');
    if (ck.cleared) return toast('오늘은 이미 클리어했어요. 내일 상대가 바뀝니다.', 'warn', 2600);
    if (!ck.ready.ok) return toast(ck.ready.reason, 'warn', 3200);
    const boss = Data.mon(p.boss);
    const sh = ck.shield || { on: false, types: [], breaker: false };
    const shTypes = (sh.types || []).map(t => PType.ko(t)).join('·');
    const auto = (ck.battleTeam || ck.team).slice(0, COL_TEAM_MAX).map(c => c.uid);
    let picked = auto.slice();
    const order = S().sortedBox('cp', S().allCreatures());

    const rows = order.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const be = bestMoveEff(c, boss.types);
      const cp = S().cpOf(c).cp;
      const isP = S().s.partner && c.uid === S().s.partner.uid;
      const on = picked.indexOf(c.uid) >= 0;
      const breaker = !!(sh.mega && sh.mega.uid === c.uid);
      const effCls = be.eff >= 2 ? 'super' : be.eff >= 1 ? 'normal' : be.eff > 0 ? 'weak' : 'none';
      return `<button type="button" class="rp-row ${on ? 'on' : ''}${isP ? ' is-partner' : ''}" data-rp="${c.uid}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="rp-chk">${on ? '✓' : ''}</span>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.mega ? '<i class="rp-mega">M</i>' : ''}${breaker ? '<i class="rp-mega">🛡</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · CP ${cp.toLocaleString('ko-KR')} · ${m.types.map(t => PType.ko(t)).join('/')}</span>
        </span>
        <span class="rp-eff ${effCls}">${be.eff ? PType.multText(be.eff) : '—'}</span>
      </button>`;
    }).join('');

    const html = `<div class="sheet-grip"></div>
      <h3>🌀 메가 콜로세움 · ${boss.name}</h3>
      <p class="sheet-sub">오늘의 상대 Lv.${p.bossLv} · 출전 최대 ${COL_TEAM_MAX}마리 · ${sh.on === false ? '오늘은 메가 쉴드 없음' : `메가 쉴드: ${shTypes} 메가만 파괴 가능`}</p>
      ${raidTypeGuideHtml(boss)}
      <div class="rp-head">
        <b>출전 포켓몬 선택</b>
        <span>쉴드를 깰 추천 타입 메가를 꼭 넣으세요</span>
      </div>
      <div class="rp-list" id="rpList">${rows || '<p class="sheet-sub">출전할 친구가 없어요</p>'}</div>
      <div id="colPickWarn"></div>
      <div class="rp-foot">
        <div class="rp-count">선택 <b id="rpCount">${picked.length}</b> / ${COL_TEAM_MAX}</div>
        <div class="rp-btns">
          <button class="btn sm ghost" id="rpAuto">자동 편성</button>
          <button class="btn sm primary" id="rpGo">이 파티로 도전</button>
        </div>
      </div>
      <button class="btn ghost wide" id="rpClose" style="margin-top:8px">취소</button>`;

    global.UI.modal(html, (root) => {
      const countEl = root.querySelector('#rpCount');
      const autoBtn = root.querySelector('#rpAuto');
      const warnEl = root.querySelector('#colPickWarn');
      const isAutoPicked = () => picked.length === auto.length && picked.every(u => auto.indexOf(u) >= 0);
      const paintWarn = () => {
        if (!warnEl) return;
        const hasMega = !!(sh.mega && picked.indexOf(sh.mega.uid) >= 0);
        let txt = '';
        let okCls = true;
        if (sh.on !== false && sh.mega) {
          if (!hasMega) {
            okCls = false;
            txt = `⚠ ${Data.name(sh.mega.id)}(추천 타입 메가)가 빠져 오늘의 메가 쉴드를 깰 수 없어요`;
          } else if (!sh.breaker) {
            okCls = false;
            txt = `⚠ 오늘 메가 진화한 ${Data.name(sh.mega.id)}은(는) 추천 타입(${shTypes})이 아니라 쉴드를 깰 수 없어요`;
          } else {
            txt = `🛡 ${Data.name(sh.mega.id)}이(가) 쉴드를 깨고 선봉으로 나갑니다`;
          }
        }
        warnEl.innerHTML = txt
          ? `<div class="col-shield ${okCls ? 'ok' : 'bad'}" style="margin-top:8px"><div class="cs-b">${txt}</div></div>`
          : '';
      };
      const paintRows = () => {
        root.querySelectorAll('[data-rp]').forEach(n => {
          const on = picked.indexOf(n.dataset.rp) >= 0;
          n.classList.toggle('on', on);
          n.setAttribute('aria-pressed', on ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = on ? '✓' : '';
        });
      };
      const sync = () => {
        if (countEl) countEl.textContent = String(picked.length);
        if (autoBtn) {
          const on = isAutoPicked();
          autoBtn.textContent = on ? '선택 비우기' : '자동 편성';
          autoBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
          autoBtn.classList.toggle('on', on);
        }
        paintWarn();
      };
      root.querySelectorAll('[data-rp]').forEach(n => {
        n.onclick = () => {
          const uid = n.dataset.rp;
          const i = picked.indexOf(uid);
          if (i >= 0) picked.splice(i, 1);
          else {
            if (picked.length >= COL_TEAM_MAX) return toast(`최대 ${COL_TEAM_MAX}마리까지 고를 수 있어요`, 'warn');
            picked.push(uid);
          }
          paintRows();
          sync();
          if (global.SFX) global.SFX.tap();
        };
      });
      if (autoBtn) autoBtn.onclick = () => {
        const wasAuto = isAutoPicked();
        picked = wasAuto ? [] : auto.slice();
        paintRows();
        sync();
        if (global.SFX) global.SFX.tap();
        toast(wasAuto ? '선택을 모두 비웠어요 — 원하는 친구를 골라 주세요' : '추천 파티로 채웠어요', 'good', 1800);
      };
      sync();
      const go = root.querySelector('#rpGo');
      if (go) go.onclick = () => {
        const team = orderColosseumTeam(picked.map(uid => S().findCreature(uid)).filter(Boolean));
        if (!team.length) return toast('출전할 포켓몬을 1마리 이상 선택해 주세요', 'warn');
        global.UI.closeModal();
        startColosseum(team);
      };
      root.querySelector('#rpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /** pickTeam — 출전 선택 시트에서 고른 파티 (없으면 자동 편성) */
  function startColosseum(pickTeam) {
    const ck = S().colosseumCheck();
    const p = ck.plan;
    if (!p) return toast('지금은 도전할 수 없어요', 'warn');
    if (ck.cleared) return toast('오늘은 이미 클리어했어요. 내일 상대가 바뀝니다.', 'warn', 2600);
    if (!ck.ready.ok) return toast(ck.ready.reason, 'warn', 3200);
    if (!ck.team.length) return toast('출전할 포켓몬이 없어요', 'warn');
    const boss = Data.mon(p.boss);
    const picked = (pickTeam && pickTeam.length ? pickTeam : (ck.battleTeam || ck.team))
      .filter(Boolean).slice(0, COL_TEAM_MAX);
    if (!picked.length) return toast('출전할 포켓몬이 없어요', 'warn');
    const teamTxt = picked.map(c => Data.name(c.id)).join(' · ');
    const sh = ck.shield || { types: [], breaker: false };
    const shTypes = (sh.types || []).map(t => PType.ko(t)).join('·');
    const hasBreaker = !!(sh.mega && sh.on !== false && picked.some(c => c.uid === sh.mega.uid));
    const shieldLine = sh.on === false ? '🛡 오늘은 메가 쉴드가 없습니다 — 전원 자유롭게 공격할 수 있어요'
      : (hasBreaker
        ? `🛡 추천 타입 메가: ${Data.name(sh.mega.id)} — 이 친구가 쉴드를 깨고 선봉으로 나갑니다`
        : `⚠ 메가 쉴드: 출전 파티에 추천 타입(${shTypes}) 메가가 없어 쉴드를 깰 수 없습니다`);
    (async () => {
      const ok = await global.UI.confirmBox(
        `🌀 메가 콜로세움에 도전할까요?\n` +
        `오늘의 상대: ${p.team.map(m => Data.name(m.species) + ' Lv.' + m.level).join(' · ')}\n` +
        `출전: ${teamTxt}\n` +
        `${shieldLine}\n` +
        `추천: ${colAdviceText(p)}\n` +
        `클리어 보상: ${colRewardText(p, true)}`, '도전');
      if (!ok) return;
      S().see(p.boss);
      p.team.forEach(m => S().see(m.species));
      S().questAdd('battle', 1);
      global.BattleView.open({
        kind: 'colosseum',
        title: `메가 콜로세움 · ${boss.name}`,
        playerTeam: orderColosseumTeam(picked),
        enemySpecs: p.team.map(m => ({ species: m.species, level: m.level, hpMul: m.hpMul, boss: m.boss })),
        canCatch: false,
        canRun: false,
        maxTurns: p.cfg.turnLimit,
        aiRandom: p.cfg.aiRandom,
        enemyDmg: p.cfg.enemyDmg,
        playerHpMul: p.cfg.playerHpMul,
        /* 15차 패치 — 메가 쉴드: 오늘 추천 타입 메가로만 깨진다 (추천 타입이 없으면 쉴드 없음) */
        megaShield: (p.recommendTypes || []).length ? { types: p.recommendTypes.map(r => r.type) } : null,
        onFinish: (b) => colosseumFinish(b, p),
        onClose: () => Screens.raid()
      });
      toast(`🌀 메가 콜로세움 개전! ${shieldLine.replace('⚠ ', '')}`, 'good', 4000);
    })();
  }

  /* ======================================================================
     9차 패치 — 메가 콜로세움 승리 후 '그날 상대' 고개체(S/SSS) 포획 기회
       · 하루 1회(콜로세움 클리어 당시) 한 번만 · 확률은 5성 레이드 총 확률의 85%
       · 개체값은 S(132) 이상 보장 · 이로치 1/20
     ====================================================================== */
  function colCaptureChance(p) {
    return S().colosseumCatchChance(p.boss, p.bossLv);
  }

  function colCaptureHtml(p) {
    const mon = Data.mon(p.boss);
    const pct = Math.max(1, Math.round(colCaptureChance(p) * 100));
    return `<div class="col-cap" id="colCap">
      <div class="cc-head">🎁 ${mon ? mon.name : '상대'} 고개체 포획 기회</div>
      <div class="cc-sub">S~SSS 등급 보장 · 1회 · 약 <b>${pct}%</b> (레이드 5성보다 조금 낮음)</div>
      <button class="btn primary wide" id="colCapGo">고개체 포획 시도 (약 ${pct}%)</button>
      <p class="cc-note">메가 콜로세움을 깰 때만 열리는 특별 포획이에요</p>
    </div>`;
  }

  function bindColCapture(wrap, p) {
    const btn = wrap && wrap.querySelector('#colCapGo');
    if (!btn) return;
    const mon = Data.mon(p.boss);
    btn.onclick = () => {
      const view = global.BattleView;
      const chance = colCaptureChance(p);
      btn.disabled = true;
      btn.textContent = '볼을 던지는 중…';
      const caught = Math.random() < chance;
      const shakes = caught ? 3 : S().shakeCount(chance * 0.6);
      const art = wrap.querySelector('.result-card .rc-art img') || wrap.querySelector('.result-card .rc-art');
      const paint = (html) => { const box = wrap.querySelector('#colCap'); if (box) box.innerHTML = html; };
      (async () => {
        try {
          if (view && view.catchThrow) await view.catchThrow('premier-ball', { target: art, monEl: art });
          if (view && view.catchWiggle) await view.catchWiggle(shakes);
          if (!caught) {
            if (view && view.catchEscape) await view.catchEscape();
            paint(`<div class="cc-head">아쉽게 도망갔다…</div>
              <p class="cc-note">${mon ? mon.name : '상대'}은(는) 다음에 더 잘 노려볼게요 · 보상은 이미 받았어요</p>`);
            return;
          }
          if (view && view.catchWin) await view.catchWin();
          /* 고개체 — 개체값 합계 S(132) 이상 보장 · 30%는 SSS(158) 목표 */
          const iv = S().ivAtLeast(Math.random() < 0.3 ? 158 : 132);
          const c = S().creature(p.boss, {
            level: Math.min(100, p.bossLv), iv: iv, origin: 'colosseum',
            shinyRate: S().shinyRate(1 / 20)
          });
          S().addCreature(c);
          S().caught(p.boss);
          S().questAdd('catch', 1);
          S().save();
          const g = S().grade(iv);
          const colCp = S().cpOf(c).cp;
          if (global.SFX) global.SFX.raidWin();
          if (global.UI.FX) global.UI.FX.burstEl(wrap, 'star', 26);
          paint(`<div class="cc-head">${c.shiny ? '✦ 이로치 포획!' : '고개체 포획 성공!'}</div>
            <div style="width:110px;height:110px;margin:6px auto">${global.UI.imgArt(c.id, c.shiny)}</div>
            <div style="display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin-bottom:4px">
              ${global.UI.ivBadge(iv)}<span class="chip" style="font-size:10px">CP ${colCp.toLocaleString('ko-KR')}</span>
            </div>
            <p class="cc-note">${Data.name(c.id)}이(가) 새 친구가 되었어요 · 박스에서 확인할 수 있어요</p>`);
          toast(`✦ ${Data.name(c.id)} ${g.g} · CP ${colCp.toLocaleString('ko-KR')} 고개체 포획 성공!`, 'good', 3200);
          global.UI.syncHud();
        } catch (e) {
          paint(`<div class="cc-head">포획을 마치지 못했어요</div><p class="cc-note">잠시 뒤 박스에서 확인해 주세요</p>`);
        }
      })();
    };
  }

  function colosseumFinish(b, p) {
    const r = b.result || {};
    syncAfterBattle(b);
    S().s.stats.battles = (S().s.stats.battles || 0) + 1;
    const rw = p.reward || {};
    if (!r.win) {
      S().save();
      showBattleResult({
        title: r.reason === 'timeout' ? '시간 초과…' : '메가 콜로세움 패배',
        sub: (b.shield && b.shield.on)
          ? `메가 쉴드를 깨지 못했습니다. 추천 타입(${(b.shield.types || []).map(t => PType.ko(t)).join('·')})으로 메가 진화한 포켓몬으로 먼저 공격해야 쉴드가 깨집니다.`
          : `오늘 추천(${colAdviceText(p)})에 맞춰 메가 친구를 앞세워 다시 도전해 보세요.`,
        chips: [],
        buttons: [
          { label: '다시 도전', primary: true, onClick: () => { global.BattleView.close(); startColosseum(); } },
          { label: '돌아가기', onClick: () => { global.BattleView.close(); Screens.raid(); } }
        ].concat(healButton())
      });
      return;
    }
    if (global.SFX) global.SFX.raidWin();
    const dayEv = S().dayEff();
    const coins = Math.round((rw.coins || 0) * (dayEv.coinMul || 1) * (dayEv.raidCoinMul || 1));
    S().addCoins(coins);
    (rw.items || []).forEach(pp => S().addItem(pp[0], pp[1]));
    if (rw.tickets) S().addTickets(rw.tickets);
    S().colosseumClear();
    S().questAdd('battleWin', 1);
    eggBoostOnWin();
    /* 7차 패치 — 낮은 확률 TSSR 아이템 추가 드롭 (18차: 신화의 알 · 특훈 왕관 · 이로치 캡슐) */
    const tssr = S().colosseumTssr();
    if (tssr) {
      if (tssr.indexOf('egg-') === 0) S().addEgg(tssr, 1);
      else S().addItem(tssr, 1);
    }
    const roster = b.player.team.map(x => x.ref).filter(Boolean);
    grantExp(roster.length ? roster : [S().s.partner].filter(Boolean), rw.exp || 0);
    S().save();
    const tssrChip = tssr
      ? (tssr.indexOf('egg-') === 0 ? `🌈 TSSR! ${GX().entryName({ kind: 'egg', id: tssr })} +1` : `🌈 TSSR! ${Data.itemName(tssr)} +1`)
      : null;
    const chips = [`코인 +${coins.toLocaleString('ko-KR')}`, `EXP +${(rw.exp || 0).toLocaleString('ko-KR')}`]
      .concat(rw.tickets ? [`🎟️ 가챠 티켓 +${rw.tickets}`] : [])
      .concat((rw.items || []).map(pp => `${itemIcon(pp[0])} ${Data.itemName(pp[0])}×${pp[1]}`))
      .concat(tssrChip ? [tssrChip] : []);
    if (tssr) {
      toast(tssrChip.replace('🌈 ', '🌈 ') + ' — 아주 희박한 TSSR 드롭!', 'good', 4200);
      if (global.SFX) global.SFX.levelUp(1);
    }
    const capWrap = showBattleResult({
      title: tssr ? '🌀 메가 콜로세움 클리어! 🌈 TSSR!' : '🌀 메가 콜로세움 클리어!',
      sub: `오늘의 ${Data.name(p.boss)}을(를) 꺾었습니다. 보상은 내일 자정에 다시 풀립니다.`
        + (tssr ? `\n🌈 아주 낮은 확률의 TSSR 아이템이 함께 떨어졌습니다!` : ''),
      art: { id: p.boss, shiny: false },
      chips: chips,
      body: colCaptureHtml(p),
      buttons: [
        { label: '레이드 화면', primary: true, onClick: () => { global.BattleView.close(); Screens.raid(); } },
        { label: '홈으로', onClick: () => { global.BattleView.close(); global.UI.Tabs.go('home'); } }
      ]
    });
    bindColCapture(capWrap, p);
    global.UI.syncHud();
    global.UI.checkQuestToast();
  }

  /* ======================================================================
     스페셜 챌린지 / 7성 ~ 10성 제한전
     ====================================================================== */
  const CH_KIND_KO = { typeLimit: '타입 제한전', ban: '랜덤 밴', littleCup: '리틀 컵' };

  function chRewardText(t, plain) {
    const items = (t.reward.items || []).map(p => `${itemIcon(p[0])} ${Data.itemName(p[0])}×${p[1]}`);
    return [`${plain ? '코인' : coin()} ${t.reward.coins}`, `EXP ${t.reward.exp}`]
      .concat(t.reward.tickets ? [`🎟️ ${t.reward.tickets}장`] : [])
      .concat(items).join(' · ');
  }

  function renderChallengeCards(el) {
    const box = el.querySelector('#chList');
    if (!box) return;
    const plan = S().challengePlan();
    box.innerHTML = plan.tiers.map((t) => {
      const info = S().challengeTeam(t.key);
      const mon = Data.mon(t.boss);
      const cleared = S().challengeCleared(t.key);
      const poolN = info.pool.length;
      const can = poolN >= 1 && !cleared;
      return `<div class="ch-card ${cleared ? 'done' : ''} ${poolN ? '' : 'nopool'}" data-ch="${t.key}">
        <div class="ch-head">
          <span class="ch-tier">${t.stars} ${t.label}</span>
          <span class="ch-party">${t.party}마리 편성</span>
        </div>
        <div class="ch-main">
          <div class="ch-art">${global.UI.imgArt(mon.id, false)}</div>
          <div class="ch-info">
            <div class="ch-name">${mon.name} <span class="ch-lv">Lv.${info.bossLv}</span></div>
            <div class="ch-rule"><b>${CH_KIND_KO[t.rule.kind]}</b> · ${t.rule.label}</div>
            <div class="ch-pool">${poolN ? `출전 가능 ${poolN}마리 · ${info.team.length}마리 자동 편성` : '⚠ 조건에 맞는 포켓몬이 없어요'}</div>
          </div>
        </div>
        <div class="ch-rw">${chRewardText(t)}</div>
        <div class="ch-acts">
          <button class="btn sm ghost" data-ch-info="${t.key}">규칙 보기</button>
          <button class="btn sm ghost" data-ch-pick="${t.key}" ${cleared || !poolN ? 'disabled' : ''}>출전 선택</button>
          <button class="btn sm ${can ? 'primary' : 'ghost'}" data-ch-go="${t.key}" ${cleared ? 'disabled' : ''}>${cleared ? '오늘 완료 ✓' : poolN ? '도전' : '조건 안내'}</button>
        </div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-ch-info]').forEach(n => {
      n.onclick = () => openChallengeRule(n.dataset.chInfo);
    });
    /* 7차 패치 — 레이드처럼 스페셜 챌린지도 출전 포켓몬 직접 선택 */
    box.querySelectorAll('[data-ch-pick]').forEach(n => {
      n.onclick = () => {
        const key = n.dataset.chPick;
        if (S().challengeCleared(key)) return toast('오늘은 이미 클리어했어요. 내일 규칙이 바뀝니다.', 'warn', 2600);
        openChallengeEntry(key, 'pick');
      };
    });
    box.querySelectorAll('[data-ch-go]').forEach(n => {
      n.onclick = () => {
        const key = n.dataset.chGo;
        if (S().challengeCleared(key)) return toast('오늘은 이미 클리어했어요. 내일 규칙이 바뀝니다.', 'warn', 2600);
        const info = S().challengeTeam(key);
        if (!info.pool.length) return openChallengeRule(key, true);
        startChallenge(key);
      };
    });
  }

  /** 규칙 시트 (부족한 조건 안내 포함) */
  function openChallengeRule(key, guidance) {
    const plan = S().challengePlan();
    const tiers = key ? plan.tiers.filter(t => t.key === key) : plan.tiers;
    const body = tiers.map((t) => {
      const info = S().challengeTeam(t.key);
      const mon = Data.mon(t.boss);
      const names = info.pool.slice(0, 6).map(c => Data.name(c.id));
      const cleared = S().challengeCleared(t.key);
      const tips = [];
      if (!info.pool.length) {
        if (t.rule.kind === 'typeLimit') {
          const fields = GameData.FIELDS.filter(f => f.types.some(x => t.rule.types.indexOf(x) >= 0));
          tips.push(`<b>${t.rule.types.map(x => PType.ko(x)).join('·')}</b> 타입 포켓몬이 필요해요. ` +
            (fields.length ? `${fields.slice(0, 3).map(f => f.name).join(', ')}에서 만날 수 있어요.` : ''));
        } else if (t.rule.kind === 'ban') {
          tips.push(`금지 타입(${t.rule.types.map(x => PType.ko(x)).join('·')})이 아닌 포켓몬${t.rule.banLegend ? ' · 비전설' : ''}${t.rule.banMega ? ' · 메가 아님' : ''}이 필요해요.`);
        } else {
          tips.push('아직 최종 진화가 아닌 개체(예: 피카츄·이브이·고오스)만 출전할 수 있어요. 진화가 남아 있는 친구를 박스에 남겨 두세요.');
        }
      }
      return `<div class="ch-rule-box ${cleared ? 'done' : ''}">
        <div class="crb-head"><b>${t.stars} ${t.label}</b><span>${t.party}마리 · 보스 ${mon.name} Lv.${info.bossLv}</span></div>
        <p class="crb-rule">${CH_KIND_KO[t.rule.kind]} · ${t.rule.label}</p>
        <p class="crb-detail">${t.rule.detail}</p>
        <div class="crb-pool">${info.pool.length
          ? `출전 가능 ${info.pool.length}마리 · 자동 편성 ${info.team.length}마리 (${names.join(', ')}${info.pool.length > 6 ? ' 외' : ''})`
          : '<span style="color:#ffb86b">출전 가능한 포켓몬이 0마리</span>'}</div>
        ${tips.length ? `<div class="crb-tip">${tips.join('<br>')}</div>` : ''}
        <div class="crb-rw">${chRewardText(t)}</div>
        <div class="crb-extra">포획 시 IV ${t.ivFloor}~31 보장 · 이로치 1/${Math.round(1 / t.shinyRate)}${t.key === 'legend' ? ` · Lv.${t.lvMin}~${t.lvMax} 최고 난이도` : ''}${cleared ? ' · 오늘 클리어 완료' : ''}</div>
      </div>`;
    }).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>⚔️ 스페셜 챌린지 규칙</h3>
      <p class="sheet-sub">매일 00:00(KST)에 티어별 규칙이 새로 짜입니다${guidance ? ' · 지금은 조건에 맞는 포켓몬이 없어요' : ''}</p>
      <div class="ch-rules">${body}</div>
      <button class="btn ghost wide" id="chRuleClose" style="margin-top:14px">확인</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#chRuleClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
    if (guidance) toast('규칙을 통과하는 포켓몬이 없어요. 탐험에서 조건에 맞는 친구를 잡아보세요!', 'warn', 3200);
  }

  /**
   * 7차 패치 — 스페셜 챌린지 출전 포켓몬 직접 선택 + 자동 편성.
   *  목록에는 그 챌린지 규칙(타입 제한 · 밴 · 메가 조건 · 리틀 컵)을 통과한 친구만 나온다.
   */
  function openChallengeEntry(key, mode) {
    const info = S().challengeTeam(key);
    const t = info.tier;
    if (!t) return toast('오늘의 챌린지를 찾을 수 없어요', 'warn');
    const boss = Data.mon(t.boss);
    const auto = info.team.map(c => c.uid);
    let picked = auto.slice();
    const pool = info.pool;
    const rows = pool.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const be = bestMoveEff(c, boss.types);
      const cp = S().cpOf(c).cp;
      const isP = S().s.partner && c.uid === S().s.partner.uid;
      const on = picked.indexOf(c.uid) >= 0;
      const effCls = be.eff >= 2 ? 'super' : be.eff >= 1 ? 'normal' : be.eff > 0 ? 'weak' : 'none';
      return `<button type="button" class="rp-row ${on ? 'on' : ''}${isP ? ' is-partner' : ''}" data-cp="${c.uid}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="rp-chk">${on ? '✓' : ''}</span>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.mega ? '<i class="rp-mega">M</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · CP ${cp.toLocaleString('ko-KR')} · ${m.types.map(x => PType.ko(x)).join('/')}</span>
        </span>
        <span class="rp-eff ${effCls}">${be.eff ? PType.multText(be.eff) : '—'}</span>
      </button>`;
    }).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>${t.stars} ${t.label} · 출전 선택</h3>
      <p class="sheet-sub">보스 ${boss.name} Lv.${info.bossLv} · ${t.rule.label} · 최대 ${t.party}마리</p>
      ${raidTypeGuideHtml(boss)}
      <div class="ch-rule-strip">${t.rule.kind === 'typeLimit' ? '타입 제한' : t.rule.kind === 'ban' ? '금지 규칙' : '미진화 전용'}을 통과한 ${pool.length}마리만 표시합니다</div>
      <div class="rp-head">
        <b>출전 포켓몬 선택</b>
        <span>최대 ${t.party}마리 · 자동 편성은 상성·전투력 순</span>
      </div>
      <div class="rp-list" id="cpList">${rows || '<p class="sheet-sub">규칙을 통과하는 포켓몬이 없어요</p>'}</div>
      <div class="rp-foot">
        <div class="rp-count">선택 <b id="cpCount">${picked.length}</b> / ${t.party}</div>
        <div class="rp-btns">
          <button class="btn sm ghost" id="cpAuto">자동 편성</button>
          <button class="btn sm primary" id="cpGo">${mode === 'pick' ? '이 파티로 도전' : '도전'}</button>
        </div>
      </div>
      <button class="btn ghost wide" id="cpClose" style="margin-top:8px">취소</button>`;

    global.UI.modal(html, (root) => {
      const countEl = root.querySelector('#cpCount');
      const autoBtn = root.querySelector('#cpAuto');
      /* 7차 패치 — 자동 편성 / 선택 비우기 토글 */
      const isAutoPicked = () => picked.length === auto.length && picked.every(u => auto.indexOf(u) >= 0);
      const paintRows = () => {
        root.querySelectorAll('[data-cp]').forEach((n) => {
          const on = picked.indexOf(n.dataset.cp) >= 0;
          n.classList.toggle('on', on);
          n.setAttribute('aria-pressed', on ? 'true' : 'false');
          const chk = n.querySelector('.rp-chk');
          if (chk) chk.textContent = on ? '✓' : '';
        });
      };
      const sync = () => {
        if (countEl) countEl.textContent = String(picked.length);
        /* 고른 파티 중 최고 레벨 1마리를 기준으로 보스 레벨을 다시 보여 준다 */
        const lvEl = root.querySelector('#rpBossLv');
        if (lvEl) {
          const sel = picked.map(uid => S().findCreature(uid)).filter(Boolean);
          lvEl.textContent = 'Lv.' + S().raidBossLevel(tier, teamMaxLv(sel.length ? sel : auto.map(uid => S().findCreature(uid)).filter(Boolean)));
        }
        if (autoBtn) {
          const on = isAutoPicked();
          autoBtn.textContent = on ? '선택 비우기' : '자동 편성';
          autoBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
          autoBtn.classList.toggle('on', on);
          autoBtn.title = on ? '누르면 선택을 모두 해제합니다' : '누르면 추천 파티로 채웁니다';
        }
      };
      root.querySelectorAll('[data-cp]').forEach((n) => {
        n.onclick = () => {
          const uid = n.dataset.cp;
          const i = picked.indexOf(uid);
          if (i >= 0) picked.splice(i, 1);
          else {
            if (picked.length >= t.party) return toast(`최대 ${t.party}마리까지 고를 수 있어요`, 'warn');
            picked.push(uid);
          }
          /* 9차 패치 — 선택을 비운 뒤 직접 눌러도 녹색 체크가 바로 그려지도록
             행 표시(paintRows)를 반드시 함께 호출한다 (전체 난이도 공통) */
          paintRows();
          sync();
          if (global.SFX) global.SFX.tap();
        };
      });
      if (autoBtn) autoBtn.onclick = () => {
        const wasAuto = isAutoPicked();
        picked = wasAuto ? [] : auto.slice();
        paintRows();
        sync();
        if (global.SFX) global.SFX.tap();
        toast(wasAuto ? '선택을 모두 비웠어요 — 원하는 친구를 골라 주세요' : '추천 파티로 채웠어요', 'good', 1800);
      };
      sync();
      const go = root.querySelector('#cpGo');
      if (go) go.onclick = () => {
        const team = picked.map(uid => S().findCreature(uid)).filter(Boolean);
        if (!team.length) return toast('출전할 포켓몬을 1마리 이상 선택해 주세요', 'warn');
        global.UI.closeModal();
        startChallenge(key, team);
      };
      root.querySelector('#cpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  function startChallenge(key, pickedTeam) {
    const info = S().challengeTeam(key);
    const t = info.tier;
    if (!t) return;
    if (S().challengeCleared(key)) return toast('오늘은 이미 클리어했어요', 'warn');
    if (!info.team.length) return openChallengeRule(key, true);
    /* 직접 고른 파티가 있으면 그대로, 없으면 자동 편성 (7차 패치: CP 최고가 선봉) */
    const team = S().sortTeamByCp((pickedTeam && pickedTeam.length) ? pickedTeam.slice(0, t.party) : info.team);
    const boss = Data.mon(t.boss);
    const teamLine = pickedTeam
      ? `직접 선택: ${team.map(c => Data.name(c.id)).join(' · ')} (${info.pool.length}마리 중)`
      : `자동 편성: ${team.map(c => Data.name(c.id)).join(' · ')} (${info.pool.length}마리 중)`;
    (async () => {
      const ok = await global.UI.confirmBox(
        `${t.stars} ${t.label} 챌린지에 도전할까요?\n` +
        `규칙: ${t.rule.label}\n` +
        `보스: ${boss.name} Lv.${info.bossLv} · ${boss.types.map(x => PType.ko(x)).join('/')}\n` +
        teamLine + '\n' +
        `첫 클리어 보상: ${chRewardText(t, true)}`, '도전');
      if (!ok) return;
      S().see(t.boss);
      S().questAdd('battle', 1);
      global.BattleView.open({
        kind: 'challenge',
        title: `${t.label} 챌린지 · ${boss.name}`,
        playerTeam: team,
        enemySpecs: [{ species: t.boss, level: info.bossLv, hpMul: t.hpMul, boss: true }],
        canCatch: false,
        canRun: false,
        maxTurns: t.turnLimit,
        aiRandom: 0.12,
        enemyDmg: t.enemyDmg,
        playerHpMul: t.playerHpMul,
        onFinish: (b) => challengeFinish(b, key, info),
        onClose: () => Screens.raid()
      });
      toast(`${t.label} 챌린지 시작! 규칙: ${t.rule.label}`, 'good', 3000);
    })();
  }

  function challengeFinish(b, key, info) {
    const r = b.result || {};
    const t = info.tier;
    syncAfterBattle(b);
    S().s.stats.battles = (S().s.stats.battles || 0) + 1;
    if (!r.win) {
      S().save();
      showBattleResult({
        title: r.reason === 'timeout' ? '시간 초과…' : '챌린지 실패',
        sub: `${t.rule.label} 규칙에 맞는 파티로 다시 도전해 보세요.`,
        chips: [],
        buttons: [
          { label: '다시 도전', primary: true, onClick: () => { global.BattleView.close(); startChallenge(key); } },
          { label: '돌아가기', onClick: () => { global.BattleView.close(); Screens.raid(); } }
        ].concat(healButton())
      });
      return;
    }
    if (global.SFX) global.SFX.raidWin();
    const dayEv = S().dayEff();
    const coins = Math.round(t.reward.coins * (dayEv.coinMul || 1));
    S().addCoins(coins);
    t.reward.items.forEach(p => S().addItem(p[0], p[1]));
    if (t.reward.tickets) S().addTickets(t.reward.tickets);
    /* 17차 패치 — 일반/레어 알 제거: 10성 챌린지만 스페셜 알(35%) */
    const chEgg = Math.random() < 0.35 && t.key === 'legend' ? 'egg-special' : null;
    if (chEgg) S().addEgg(chEgg);
    S().challengeClear(key);
    S().questAdd('battleWin', 1);
    eggBoostOnWin();
    const roster = b.player.team.map(x => x.ref).filter(Boolean);
    grantExp(roster.length ? roster : [S().s.partner].filter(Boolean), t.reward.exp);
    S().save();
    const chips = [`코인 +${coins}`, `EXP +${t.reward.exp}`]
      .concat(t.reward.tickets ? [`🎟️ 가챠 티켓 +${t.reward.tickets}`] : [])
      .concat(t.reward.items.map(p => `${Data.itemName(p[0])}×${p[1]}`))
      .concat(chEgg ? [`🥚 ${GX().entryName({ kind: 'egg', id: chEgg })} +1`] : []);
    bootCapturePhase(b, {
      tier: key, species: t.boss, cfg: { premier: t.premier },
      coins, expGain: t.reward.exp, exp: t.reward.exp,
      rewardChips: chips, capLevel: info.bossLv, origin: 'challenge',
      ivFloor: t.ivFloor, shinyRate: t.shinyRate,
      headTitle: `${t.label} 챌린지 승리!`
    });
  }

  /* ---- 포획 단계 공통 보상 칩 ---- */
  function ctxChips(ctx, b) {
    if (ctx.rewardChips) return ctx.rewardChips.slice();
    return [
      /* 7차 패치 — 레이드 승리 코인 보상 삭제(0) — 0코인은 칩에서 숨긴다 */
      ctx.coins ? `코인 +${ctx.coins}` : null,
      `EXP +${ctx.expGain}`,
      ctx.stone ? `${Data.itemName(ctx.stone)} +1` : null,
      ctx.candy ? `${Data.itemName(ctx.candy)} +1` : null,
      ctx.eggDrop ? `🥚 ${GX().entryName({ kind: 'egg', id: ctx.eggDrop })} +1` : null
    ];
  }

  /* ---- 레이드 포획 단계 ---- */
  function bootCapturePhase(b, ctx) {
    const layer = document.getElementById('battleLayer');
    const mon = Data.mon(ctx.species);
    b.premier = ctx.cfg.premier;
    /* 10차 패치 — 티어별 포획 확률 보정에 쓰려고 티어를 배틀에 적어 둔다 (1성은 더 쉬움) */
    b.raidTier = Number(ctx.tier) || 5;
    const wrap = document.createElement('div');
    wrap.className = 'result';
    const render = (message) => {
      const chance = global.BattleEngine.premierChance(b);
      const pct = Math.max(1, Math.round(chance * 100));
      const totalPct = Math.max(pct, Math.round(global.BattleEngine.premierTotalChance(b) * 100));
      const bonus = Math.round(S().catchBonus() * 100);
      const miss = b.missCount || 0;
      const boss = b.enemy.team[b.enemy.idx];
      wrap.innerHTML = `<div class="result-card">
        <h3>${ctx.headTitle || '레이드 승리!'}</h3>
        <p class="rc-sub">${mon.name}이(가) 기절했다. 프리미어볼로 포획할 기회!</p>
        <div class="rc-art" style="width:150px;height:150px">${global.UI.imgArt(mon.id, false)}</div>
        <div class="rc-rewards">
          ${rewardChips(ctxChips(ctx, b).concat([`프리미어볼 ×${b.premier}`]))}
        </div>
        <div class="cap-odds">
          <div class="co-l">프리미어볼 1개당 포획 확률</div>
          <div class="co-v" id="capOdds">약 ${pct}%</div>
          <div class="co-sub">Lv.${boss.lv} · HP ${Math.max(0, boss.hp)}/${boss.maxHp}${bonus ? ` · 트레이너 Lv 보정 +${bonus}%` : ''}</div>
          <div class="co-total">남은 볼 ${b.premier}개를 <b>모두 던지면 약 ${totalPct}%</b> 확률로 포획</div>
          ${miss ? `<div class="co-up">연속 실패 ${miss}회 · 보정 적용 중 — 다음 볼 약 ${pct}%</div>` : ''}
        </div>
        <p class="rc-sub" style="margin-top:6px">${message || `남은 프리미어볼 <b id="pbLeft">${b.premier}</b>개 · 던질 때마다 포획률이 올라갑니다`}</p>
        <div class="rc-actions" id="capActions"></div>
      </div>`;
      const acts = wrap.querySelector('#capActions');
      if (b.premier > 0) {
        const btn = document.createElement('button');
        btn.className = 'btn primary wide';
        btn.id = 'premierThrow';
        btn.textContent = `프리미어볼 던지기 (${b.premier}) · 약 ${pct}%`;
        btn.onclick = () => throwPremierForCapture(b, ctx, render);
        acts.appendChild(btn);
        /* 7차 패치 — 첫 볼을 던져 실패한 뒤부터 자동 연속 투척 */
        if ((b.missCount || 0) > 0) {
          const autoBtn = document.createElement('button');
          autoBtn.className = capAuto.on ? 'btn sv-stop wide' : 'btn primary wide';
          autoBtn.id = 'premierAuto';
          autoBtn.textContent = capAuto.on ? '자동 투척 중지' : '자동 볼 던지기 (연속 투척)';
          autoBtn.onclick = () => {
            if (capAuto.on) { stopCapAuto('자동 투척을 멈췄어요'); render(''); return; }
            capAuto.on = true;
            render('자동으로 프리미어볼을 계속 던집니다…');
            autoPremierLoop(b, ctx, render);
          };
          acts.appendChild(autoBtn);
        }
        const pass = document.createElement('button');
        pass.className = 'btn ghost wide';
        pass.textContent = '포기하고 돌아가기';
        pass.onclick = () => finishRaid(b, ctx, null, render);
        acts.appendChild(pass);
      } else {
        finishRaid(b, ctx, null, render);
      }
      if (anyTired()) {
        const heal = document.createElement('button');
        heal.className = 'btn ghost wide';
        heal.textContent = '파티 전체 회복 (포켓몬센터)';
        heal.onclick = () => healPartyFromResult(heal);
        acts.appendChild(heal);
      }
    };
    layer.appendChild(wrap);
    render('');
  }

  /* 7차 패치 — 레이드/챌린지 프리미어볼 자동 연속 투척 */
  const capAuto = { on: false, timer: 0, busy: false };
  function stopCapAuto(msg) {
    capAuto.on = false;
    capAuto.busy = false;
    if (capAuto.timer) { clearTimeout(capAuto.timer); capAuto.timer = 0; }
    if (msg) toast(msg);
  }
  async function autoPremierLoop(b, ctx, render) {
    if (!capAuto.on || capAuto.busy) return;
    if (!b || (b.result && b.result.caught) || b.premier <= 0) { stopCapAuto(); return; }
    capAuto.busy = true;
    try {
      await throwPremierForCapture(b, ctx, render, true);
    } finally {
      capAuto.busy = false;
    }
    if (!capAuto.on) return;
    if (b.result && b.result.caught) { stopCapAuto('포획 성공!'); return; }
    if (b.premier <= 0) { stopCapAuto('볼이 다 떨어졌어요'); return; }
    capAuto.timer = setTimeout(() => autoPremierLoop(b, ctx, render), 700);
  }

  async function throwPremierForCapture(b, ctx, render, viaAuto) {
    /* 10차 패치 — 던지는 연출 중에 또 누르면 누른 탭을 기억했다가 연출이 끝난 뒤 이어서 던진다.
       (예전에는 조용히 무시돼서 "버튼이 안 먹는다"고 느꼈다) */
    if (b.__throwing) { if (!viaAuto) b.__queued = true; return; }
    b.__throwing = true;
    const view = global.BattleView;
    const layer = document.getElementById('battleLayer');
    const throwBtn = layer && layer.querySelector('#premierThrow');
    if (throwBtn) { throwBtn.disabled = true; throwBtn.textContent = '프리미어볼 던지는 중…'; }
    const ev = global.BattleEngine.throwPremier(b);
    const caught = ev.some(x => x.t === 'caught');
    const shakeEv = ev.find(x => x.t === 'shake');
    try {
      // 결과 카드의 보스 아트를 향해 프리미어볼을 던진다
      const art = layer.querySelector('.result-card .rc-art img') || layer.querySelector('.result-card .rc-art');
      await view.catchThrow('premier-ball', { target: art, monEl: art });
      await view.catchWiggle(shakeEv ? shakeEv.shakes : (caught ? 3 : 1));
      if (caught) {
        await view.catchWin();
        const tierCfg = ctx.cfg || {};
        const c = S().creature(ctx.species, {
          level: Math.min(100, ctx.capLevel || S().raidBossLevel(ctx.tier, S().s.partner ? S().s.partner.lv : 30)),
          origin: ctx.origin || 'raid',
          ivFloor: ctx.ivFloor === undefined ? tierCfg.ivFloor : ctx.ivFloor,
          shinyRate: S().shinyRate(ctx.shinyRate === undefined ? tierCfg.shinyRate : ctx.shinyRate)
        });
        S().addCreature(c);
        S().caught(ctx.species);
        S().questAdd('catch', 1);
        S().save();
        global.UI.FX.burstEl(layer, 'star', 30);
        finishRaid(b, ctx, c, render);
      } else {
        await view.catchEscape();
        const left = b.premier;
        if (left <= 0) finishRaid(b, ctx, null, render);
        else render(`빠져나갔다! 남은 프리미어볼 <b>${left}</b>개`);
      }
    } finally {
      b.__throwing = false;
      const wasQueued = !!b.__queued;
      b.__queued = false;
      if (wasQueued && !caught && b.premier > 0 && !(b.result && b.result.caught)) {
        setTimeout(() => {
          if (b.premier > 0 && !(b.result && b.result.caught)) throwPremierForCapture(b, ctx, render, viaAuto);
        }, 80);
      } else if (!caught && b.premier > 0) {
        const btn = layer && layer.querySelector('#premierThrow');
        if (btn) btn.disabled = false;
      }
    }
  }

  function finishRaid(b, ctx, caughtC, render) {
    const mon = Data.mon(ctx.species);
    const layer = document.getElementById('battleLayer');
    const old = layer.querySelector('.result:last-child');
    if (caughtC) {
      global.UI.FX.burstEl(layer, 'star', 26);
      if (render) render('');
      const wrap = layer.querySelector('.result:last-child');
      const raidCp = S().cpOf(caughtC).cp;
      if (wrap) {
        wrap.innerHTML = `<div class="result-card">
          <h3>${caughtC.shiny ? '✦ 이로치 포획!' : '레이드 포획 성공!'}</h3>
          <p class="rc-sub">${mon.name}이(가) 새 친구가 되었다!</p>
          <div class="rc-art" style="${caughtC.shiny ? 'filter:drop-shadow(0 0 26px rgba(255,226,140,.8))' : ''}">${global.UI.imgArt(caughtC.id, caughtC.shiny)}</div>
          <div style="display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin-top:4px">
            ${global.UI.ivBadge(caughtC.iv)}
            <span class="iv-badge" style="background:rgba(255,255,255,.12);color:#fff">CP ${raidCp.toLocaleString('ko-KR')}</span>
            ${caughtC.shiny ? '<span class="iv-badge" style="background:linear-gradient(135deg,#ffe17a,#ff9de2);color:#20143a">✦ 이로치</span>' : ''}
          </div>
          <div class="rc-rewards">${rewardChips(ctxChips(ctx, b))}</div>
          <div class="rc-actions" id="rcActions"></div>
        </div>`;
        const acts = wrap.querySelector('#rcActions');
        const b1 = document.createElement('button');
        b1.className = 'btn primary wide';
        b1.textContent = '박스에서 보기';
        b1.onclick = () => { global.BattleView.close(); global.UI.Tabs.go('box'); };
        const b2 = document.createElement('button');
        b2.className = 'btn ghost wide';
        b2.textContent = '확인';
        b2.onclick = () => { global.BattleView.close(); Screens.raid(); };
        acts.appendChild(b1); acts.appendChild(b2);
        if (anyTired()) {
          const bh = document.createElement('button');
          bh.className = 'btn ghost wide';
          bh.textContent = '파티 전체 회복 (포켓몬센터)';
          bh.onclick = () => healPartyFromResult(bh);
          acts.appendChild(bh);
        }
      }
      return;
    }
    // 포획 실패 → 보상만
    const wrap = layer.querySelector('.result:last-child');
    if (wrap) {
      wrap.innerHTML = `<div class="result-card">
        <h3>포획 실패…</h3>
        <p class="rc-sub">프리미어볼을 다 썼지만 ${mon.name}이(가) 도망갔다… 보상은 획득했다.</p>
        <div class="rc-art" style="opacity:.5">${global.UI.imgArt(mon.id, false)}</div>
        <div class="rc-rewards">${rewardChips(ctxChips(ctx, b))}</div>
        <div class="rc-actions" id="raidActs"><button class="btn primary wide" id="raidBack">확인</button></div>
      </div>`;
      wrap.querySelector('#raidBack').onclick = () => { global.BattleView.close(); Screens.raid(); };
      if (anyTired()) {
        const bh = document.createElement('button');
        bh.className = 'btn ghost wide';
        bh.textContent = '파티 전체 회복 (포켓몬센터)';
        bh.onclick = () => healPartyFromResult(bh);
        wrap.querySelector('#raidActs').appendChild(bh);
      }
    }
    S().save();
  }

  /* ======================================================================
     도감
     ====================================================================== */
  const dexView = { gen: 0, q: '', limit: 60, type: '', mega: false, tab: 'dex', legend: false };
  const DEX_TYPES = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison',
    'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];
  let preCache = null;

  function prevOf(id) {
    if (!preCache) {
      preCache = {};
      for (let i = 1; i <= GameData.MAX_ID; i++) {
        const m = Data.mon(i);
        if (m && m.evo) m.evo.forEach(e => { if (!preCache[e.to]) preCache[e.to] = i; });
      }
    }
    return preCache[id];
  }

  Screens.dex = function () {
    clearTimers();
    const el = document.getElementById('scr-dex');
    const s = S().s;
    const caughtN = Object.keys(s.dex.caught).length;
    const sh = S().shinyDex();
    const shinyTab = dexView.tab === 'shiny';
    el.innerHTML = `<div class="wrap">
      <div class="dex-top">
        <div class="sec-head" style="margin-top:8px"><div><h2>도감</h2>
          <p>${shinyTab ? `✦ 이로치 ${sh.count}종 · 보유 ${Object.keys(sh.owned).length}종 / 1025` : `${caughtN} / 1025 포획`}</p></div>
          <div class="idx">${shinyTab ? `✦ ${sh.count}` : Math.round(caughtN / 1025 * 100) + '%'}</div></div>
        <div class="dex-tabs" id="dexTabs" role="tablist" aria-label="도감 종류">
          <button data-dtab="dex" role="tab" aria-selected="${!shinyTab}" class="${!shinyTab ? 'on' : ''}">📖 전체 도감</button>
          <button data-dtab="shiny" role="tab" aria-selected="${shinyTab}" class="${shinyTab ? 'on shiny' : 'shiny'}">✦ 이로치 도감 <b>${sh.count}</b></button>
        </div>
        <div class="search">${icon('search')}<input id="dexSearch" type="search" placeholder="이름 또는 도감번호로 찾기" value="${dexView.q}" aria-label="도감 검색"><button type="button" class="search-clear" id="dexSearchClear" aria-label="검색어 지우기" title="검색어 지우기"${dexView.q ? '' : ' hidden'}>×</button></div>
        <div class="gen-tabs" id="genTabs">
          <button data-gen="0" class="${dexView.gen === 0 ? 'on' : ''}">전체</button>
          ${Array.from({ length: 9 }, (_, i) => `<button data-gen="${i + 1}" class="${dexView.gen === i + 1 ? 'on' : ''}">${i + 1}세대</button>`).join('')}
        </div>
        <div class="gen-tabs dex-type-tabs" id="typeTabs" aria-label="타입 필터">
          <button data-type="all" class="${!dexView.type ? 'on' : ''}">전체 타입</button>
          ${DEX_TYPES.map(t => `<button data-type="${t}" class="${dexView.type === t ? 'on' : ''}"><i class="tdot" style="background:${PType.color(t)}"></i>${PType.ko(t)}</button>`).join('')}
        </div>
        <div class="dex-filter-row">
          <button class="mega-filter ${dexView.mega ? 'on' : ''}" id="dexMegaFilter" aria-pressed="${dexView.mega}">⊕ 메가 가능</button>
          <button class="mega-filter legend-filter ${dexView.legend ? 'on' : ''}" id="dexLegendFilter" aria-pressed="${dexView.legend}">👑 전설 · 환상</button>
          <span class="df-note" id="dexFilterNote">${(dexView.type ? PType.ko(dexView.type) + ' 타입' : '') + (dexView.type && (dexView.mega || dexView.legend) ? ' · ' : '') + (dexView.mega ? '메가 진화 가능' : '')}${(dexView.type && dexView.legend) ? ' · ' : ''}${dexView.legend ? '전설·환상만' : ''}</span>
        </div>
        ${shinyTab ? `<p class="hint" style="margin-top:2px">${sh.count ? `지금까지 만난 이로치 <b>${sh.count}종</b> · 보유 중 ${Object.keys(sh.owned).length}종` : '아직 이로치를 만나지 못했어요 · 이로치는 1/64 확률(금요일 2배)로 나타납니다'}</p>` : ''}
      </div>
      <div class="dex-grid ${shinyTab ? 'shiny-dex' : ''}" id="dexGrid"></div>
      <div class="dex-more" id="dexMore"></div>
    </div>`;

    const input = el.querySelector('#dexSearch');
    const dClear = el.querySelector('#dexSearchClear');
    /* 14차 패치 — 검색어가 있을 때만 우측 × 버튼을 보인다 */
    const syncDClear = () => { if (dClear) dClear.hidden = !input.value.trim(); };
    const runDexSearch = () => { dexView.q = input.value.trim(); dexView.limit = 60; renderDex(); syncDClear(); };
    input.oninput = runDexSearch;
    input.addEventListener('search', runDexSearch);
    if (dClear) dClear.onclick = () => { input.value = ''; runDexSearch(); try { input.focus(); } catch (e) { /* 무시 */ } };
    syncDClear();
    el.querySelectorAll('#dexTabs [data-dtab]').forEach(b => b.onclick = () => {
      if (dexView.tab === b.dataset.dtab) return;
      dexView.tab = b.dataset.dtab; dexView.limit = 60;
      if (global.SFX) global.SFX.tap();
      Screens.dex();
    });
    el.querySelectorAll('#genTabs button').forEach(b => b.onclick = () => {
      dexView.gen = +b.dataset.gen; dexView.limit = 60;
      el.querySelectorAll('#genTabs button').forEach(x => x.classList.toggle('on', x === b));
      renderDex();
    });
    el.querySelectorAll('#typeTabs [data-type]').forEach(b => b.onclick = () => {
      const t = b.dataset.type === 'all' ? '' : b.dataset.type;
      dexView.type = dexView.type === t ? '' : t; dexView.limit = 60;
      el.querySelectorAll('#typeTabs [data-type]').forEach(x => x.classList.toggle('on', (x.dataset.type === 'all' ? '' : x.dataset.type) === dexView.type));
      if (global.SFX) global.SFX.tap();
      renderDex();
    });
    const mf = el.querySelector('#dexMegaFilter');
    if (mf) mf.onclick = () => {
      dexView.mega = !dexView.mega; dexView.limit = 60;
      mf.classList.toggle('on', dexView.mega);
      mf.setAttribute('aria-pressed', dexView.mega ? 'true' : 'false');
      syncDexNote(el);
      if (global.SFX) global.SFX.tap();
      renderDex();
    };
    const lf = el.querySelector('#dexLegendFilter');
    if (lf) lf.onclick = () => {
      dexView.legend = !dexView.legend; dexView.limit = 60;
      lf.classList.toggle('on', dexView.legend);
      lf.setAttribute('aria-pressed', dexView.legend ? 'true' : 'false');
      syncDexNote(el);
      if (global.SFX) global.SFX.tap();
      renderDex();
    };
    renderDex();
  };

  function filterDex() {
    const q = dexView.q.toLowerCase();
    const out = [];
    for (let id = 1; id <= GameData.MAX_ID; id++) {
      const m = Data.mon(id);
      if (!m) continue;
      if (dexView.gen && m.gen !== dexView.gen) continue;
      if (dexView.type && (m.types || []).indexOf(dexView.type) < 0) continue;
      if (dexView.mega && !Data.megaForm(id)) continue;
      /* 6차 패치 — 전설/환상만 보기 */
      if (dexView.legend && !(GameData.legendKind && GameData.legendKind(id))) continue;
      if (q && !(m.name.includes(q) || m.en.includes(q) || String(id) === q || ('#' + id).includes(q))) continue;
      out.push(m);
    }
    return out;
  }

  /** 도감 필터 설명 문구 갱신 */
  function syncDexNote(el) {
    const note = el && el.querySelector('#dexFilterNote');
    if (!note) return;
    const bits = [];
    if (dexView.type) bits.push(PType.ko(dexView.type) + ' 타입');
    if (dexView.mega) bits.push('메가 진화 가능');
    if (dexView.legend) bits.push('전설·환상만');
    note.textContent = bits.join(' · ');
  }

  function renderDex() {
    const grid = document.getElementById('dexGrid');
    if (!grid) return;
    const s = S().s;
    const shinyTab = dexView.tab === 'shiny';
    const sh = S().shinyDex();
    const all = filterDex();
    const list = shinyTab ? all.filter(m => !!sh.map[m.id]) : all;
    const shown = list.slice(0, dexView.limit);
    grid.innerHTML = shown.map(m => {
      if (shinyTab) {
        const own = sh.owned[m.id] || 0;
        return `<button class="dex-cell caught shiny" data-dex="${m.id}" data-shiny="1" aria-label="${m.name} 이로치">
          <span class="no">#${String(m.id).padStart(4, '0')}</span>
          <span class="shiny-mark">✦</span>
          <div class="dd">${global.UI.imgArt(m.id, true)}</div>
          <div class="dn">${m.name}</div>
          <div class="dex-shiny-n">${own ? `보유 ${own}` : '발견'}</div>
        </button>`;
      }
      const caught = s.dex.caught[m.id];
      const seen = s.dex.seen[m.id];
      const lk = GameData.legendKind ? GameData.legendKind(m.id) : '';
      /* 9차 패치 — 도감은 '한 번이라도 포획한' 친구만 컬러로 활성화된다.
         만나기만 한(seen) 친구는 잠금 상태(실루엣 + 자물쇠)로 보여 준다. */
      const cls = caught ? 'caught' : seen ? 'seen-locked' : 'unseen';
      return `<button class="dex-cell ${cls}${lk ? ' is-' + lk : ''}" data-dex="${m.id}">
        <span class="no">#${String(m.id).padStart(4, '0')}</span>
        ${caught ? '<span class="mark">✓</span>' : seen ? '<span class="mark lock">🔒</span>' : ''}
        ${lk ? `<span class="d-legend ${lk}">${lk === 'myth' ? '환상' : '전설'}</span>` : ''}
        <div class="dd">${global.UI.imgArt(m.id, false)}</div>
        <div class="dn${lk ? ' legend-name ' + lk : ''}">${seen ? m.name : '???'}</div>
      </button>`;
    }).join('');
    const more = document.getElementById('dexMore');
    if (list.length > shown.length) {
      more.innerHTML = `<button class="btn ghost sm" id="dexMoreBtn">더 보기 (${list.length - shown.length})</button>`;
      const b = more.querySelector('#dexMoreBtn');
      b.onclick = () => { dexView.limit += 120; renderDex(); };
    } else more.innerHTML = `<p class="hint" style="margin:0">${list.length}마리 표시 중</p>`;

    grid.querySelectorAll('[data-dex]').forEach(n => n.onclick = () => dexDetail(+n.dataset.dex, n.dataset.shiny === '1'));
  }

  function statBars(mon) {
    const labels = ['HP', '공격', '방어', '특공', '특방', '스피드'];
    return `<div class="stat-rows">${mon.stats.map((v, i) => `
      <div class="stat-row"><span class="s-name">${labels[i]}</span>
      <div class="bar"><i style="width:${Math.min(100, v / 160 * 100)}%;background:linear-gradient(90deg,${PType.color(mon.types[0])},${PType.color(mon.types[1] || mon.types[0])})"></i></div>
      <span class="s-val">${v}</span></div>`).join('')}
      <div class="stat-row" style="margin-top:2px"><span class="s-name" style="color:var(--ink)">합계</span><div></div><span class="s-val">${mon.bst}</span></div>
    </div>`;
  }

  function evoChainHtml(id) {
    const s = S().s;
    const chain = [];
    let cur = id, guard = 0;
    while (guard++ < 6) {
      const p = prevOf(cur);
      if (!p) break;
      chain.unshift(p); cur = p;
    }
    chain.push(id);
    const mon = Data.mon(id);
    const nexts = (mon.evo || []).map(e => e.to);
    const all = chain.concat(nexts.slice(0, 3));
    if (all.length <= 1 && !nexts.length) return '<p class="sheet-sub">진화하지 않습니다.</p>';
    const parts = [];
    chain.forEach((cid, i) => {
      if (i === 0) {
        // 첫 노드 앞에 조건 표시 없음
      } else {
        const pre = Data.mon(chain[i - 1]);
        const ev = (pre.evo || []).find(e => e.to === cid);
        parts.push(`<div class="evo-cond">${ev ? evoShort(ev) : '→'}</div>`);
      }
      parts.push(nodeHtml(cid, cid === id));
    });
    if (nexts.length) {
      const ev = mon.evo[0];
      parts.push(`<div class="evo-cond">${evoShort(ev)}</div>`);
      if (nexts.length === 1) parts.push(nodeHtml(nexts[0], false));
      else nexts.forEach(nid => parts.push(nodeHtml(nid, false)));
    }
    return `<div class="evo-chain">${parts.join('')}</div>`;
  }

  function evoShort(e) {
    const bits = [];
    if (e.itemKo) bits.push(e.itemKo);
    if (e.lv) bits.push('Lv.' + e.lv);
    if (e.fr) bits.push('친밀도' + e.fr);
    if (e.tr === 'trade') bits.push('통신');
    if (!bits.length) bits.push('특수');
    return bits.join('<br>');
  }

  function nodeHtml(cid, cur) {
    const m = Data.mon(cid);
    return `<div class="evo-node" data-dex-jump="${cid}" style="${cur ? 'border-color:rgba(var(--accent-rgb),.6)' : ''}">
      ${global.UI.imgArt(cid, false)}<span>${m ? m.name : cid}</span></div>`;
  }

  function dexDetail(id, shinyView) {
    const mon = Data.mon(id);
    if (!mon) return;
    const s = S().s;
    const caught = s.dex.caught[id];
    const shinyOwned = (S().shinyDex().owned || {})[id] || 0;
    // 도감 상세를 '둘러보는 것'만으로는 도감이 등록되지 않는다.
    // (등록은 실제 조우·배틀·포획 때만 일어난다)
    const owned = (S().allCreatures()).filter(c => c.id === id).sort((a, b) => S().grade(b.iv).total - S().grade(a.iv).total);
    const best = owned[0];
    const bestShiny = owned.filter(c => c.shiny)[0] || null;
    const showShiny = !!shinyView || !!bestShiny;
    const html = `<div class="sheet-grip"></div>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <div><h3>${mon.name} ${showShiny ? '<span style="color:#ffe06a">✦</span>' : ''}</h3><p class="sheet-sub">#${String(id).padStart(4, '0')} · ${mon.gen}세대 · ${mon.legend ? '전설/환상' : '일반'}</p></div>
        <div style="display:flex;gap:4px">${global.UI.typeChips(mon.types, true)}</div>
      </div>
      <div class="detail-art${showShiny ? ' shiny-art' : ''}" data-cry="${id}" data-shiny="${showShiny ? 1 : 0}" role="button" tabindex="0" aria-label="${mon.name} 울음소리">${global.UI.imgArt(id, showShiny)}</div>
      <div style="display:flex;justify-content:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
        ${best ? global.UI.ivBadge(best.iv) : ''}
        ${best ? `<span class="chip" style="font-size:10px">보유 Lv.${best.lv}</span>` : ''}
        ${showShiny ? '<span class="chip" style="font-size:10px;color:#ffe06a">✦ 이로치</span>' : ''}
        ${shinyOwned ? `<span class="chip" style="font-size:10px;color:#ffe06a">이로치 보유 ${shinyOwned}</span>` : ''}
      </div>
      ${s.dex.seen[id] ? statBars(mon) : '<p class="sheet-sub">아직 만나지 못해 정보가 없습니다.</p>'}
      <h4 style="margin:16px 0 2px;font-size:13px">진화</h4>
      ${s.dex.seen[id] ? evoChainHtml(id) : '<p class="sheet-sub">만나면 확인할 수 있어요.</p>'}
      <h4 style="margin:16px 0 6px;font-size:13px">기술</h4>
      <div style="display:grid;gap:5px">
        ${(mon.moves || []).map(mid => {
          const m = Data.move(mid);
          if (!m) return '';
          return `<div class="row" style="padding:8px 10px"><span class="chip type" style="background:${PType.color(m.t)};font-size:9.5px">${PType.ko(m.t)}</span>
            <div class="grow"><div class="r-sub" style="color:var(--ink);font-weight:700">${m.n}</div></div>
            <div class="r-right" style="font-size:10px;color:var(--ink-mute)">위력 ${m.p} · 명중 ${m.a}</div></div>`;
        }).join('')}
      </div>
      <div style="display:grid;gap:8px;margin-top:16px">
        <button class="btn ghost wide" id="dexClose">닫기</button>
      </div>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#dexClose').onclick = () => global.UI.closeModal();
      const art = root.querySelector('.detail-art');
      if (art) {
        const cry = () => {
          if (global.SFX) global.SFX.cry(id, showShiny);
          art.classList.remove('tap'); void art.offsetWidth; art.classList.add('tap');
        };
        art.onclick = cry;
      }
      root.querySelectorAll('[data-dex-jump]').forEach(n => n.onclick = () => {
        global.UI.closeModal();
        dexDetail(+n.dataset.dexJump, showShiny);
      });
    }, { tall: true });
  }

  /* ======================================================================
     박스 — 즐겨찾기 · 정렬 · 꾹 눌러 일괄 놓아주기 · ★강화
     ====================================================================== */
  const boxView = { sel: false, picked: [], skipClick: 0, q: '', tab: '' };

  /* 10차 패치 — 다른 탭으로 나가면 박스 검색어를 비운다 (Tabs.go 에서 호출) */
  function resetBoxSearch() {
    boxView.q = '';
    const input = document.getElementById('boxSearch');
    if (input) input.value = '';
  }
  Screens.resetBoxSearch = resetBoxSearch;

  const SORTS = [
    { key: 'dex', label: '도감번호' },
    { key: 'recent', label: '잡은 날짜' },
    { key: 'fav', label: '★ 즐겨찾기' },
    { key: 'name', label: '이름' },
    { key: 'cp', label: 'CP순' }
  ];

  /**
   * 지금 박스에 보여줄 목록 — 필터(메가/즐겨찾기) + 검색어 + 정렬을 한곳에서 처리한다.
   *  · '★ 즐겨찾기' 정렬을 고르면 즐겨찾기한 친구만 보인다 (6차 패치에서 섞여 보이던 문제 수정)
   *  · 검색어는 이름 · 도감번호 · 영문명으로 매칭 (정렬·필터와 동시 동작)
   */
  function boxFilterList() {
    const all = S().allCreatures();
    const sortKey = S().boxSortKey();
    const fk = S().boxFilter();
    let list = fk === 'mega' ? all.filter(c => S().isMegaCapable(c))
      : fk === 'evo' ? all.filter(c => S().canEvolveNow(c))
      : all.slice();
    const typeF = S().boxType();               // 7차 패치 — 속성 필터 (메가 필터와 동시 적용)
    if (typeF) list = list.filter(c => { const mm = Data.mon(c.id); return !!mm && (mm.types || []).indexOf(typeF) >= 0; });
    /* 7차 패치 — 이로치 필터 버튼 */
    if (S().boxShiny()) list = list.filter(c => c && c.shiny);
    if (sortKey === 'fav') list = list.filter(c => c && c.fav);
    /* 7차 패치 — 즐겨찾기 사용자 탭을 고르면 그 탭에 담긴 친구만 */
    if (sortKey === 'fav' && boxView.tab) list = list.filter(c => c && S().favTabOf(c) === boxView.tab);
    /* 검색 — '이로치'나 개체 등급('SSS', 'SS', 'S', 'A', 'B', 'C', 'D')을 넣으면 함께 필터링된다 */
    let q = (boxView.q || '').trim().toLowerCase();
    if (q) {
      const stripped = q.replace(/이로치|shiny|✦/g, '').replace(/\s+/g, ' ').trim();
      if (stripped !== q.replace(/\s+/g, ' ').trim()) list = list.filter(c => c && c.shiny);
      q = stripped;
    }
    if (q) {
      const tokens = q.split(/\s+/);
      const gradeTokens = [];
      const restTokens = [];
      tokens.forEach((tk) => {
        const gm = tk.match(/^(sss|ss|s|a|b|c|d)(?:등급)?$/);
        if (gm) gradeTokens.push(gm[1].toUpperCase());
        else restTokens.push(tk);
      });
      if (gradeTokens.length) {
        list = list.filter(c => gradeTokens.indexOf(S().grade(c.iv).g) >= 0);
      }
      q = restTokens.join(' ').trim();
    }
    if (q) {
      list = list.filter((c) => {
        const m = Data.mon(c.id);
        if (!m) return false;
        const idStr = String(m.id);
        return String(m.name).toLowerCase().indexOf(q) >= 0 ||
          String(m.en || '').toLowerCase().indexOf(q) >= 0 ||
          idStr === q || ('#' + idStr).indexOf(q) >= 0 || ('no.' + idStr).indexOf(q) >= 0;
      });
    }
    return S().sortedBox(sortKey, list);
  }

  /** 박스 카드 1장 — 전설/환상은 노란색 이름 + 배지로 구분한다 (6차 패치) */
  function boxCardHtml(c) {
    const s = S().s;
    const m = Data.mon(c.id);
    if (!m) return '';
    const compact = S().boxView() === 'grid';
    const g = S().grade(c.iv);
    const isP = s.partner && c.uid === s.partner.uid;
    const perm = S().canRelease(c);
    const sel = boxView.sel;
    const on = boxView.picked.indexOf(c.uid) >= 0;
    const cp = S().cpOf(c).cp;
    const lk = GameData.legendKind ? GameData.legendKind(c.id) : '';
    return `<div class="box-card ${isP ? 'partner' : ''} ${c.mega ? 'mega' : ''} ${c.fav ? 'fav' : ''} ${on ? 'sel' : ''} ${sel ? 'selmode' : ''} ${sel && !perm.ok ? 'locked' : ''} ${lk ? 'is-' + lk : ''}" data-box="${c.uid}" role="button" tabindex="0" aria-label="${m.name} Lv.${c.lv} CP ${cp} IV ${g.total}${lk === 'myth' ? ' 환상' : lk === 'legend' ? ' 전설' : ''}">
      <span class="b-iv rarity-${g.g}" title="개체값 총합 ${g.total}/186">${g.g} ${g.total}</span>
      ${c.isNew ? '<span class="b-new" title="새로 온 친구">N</span>' : ''}
      ${isP ? '<span class="b-here">파트너</span>' : ''}
      ${c.mega ? '<span class="b-mega">M</span>' : ''}
      ${c.enhance ? `<span class="b-enh">★+${c.enhance}</span>` : ''}
      ${c.acc && GX().ACC[c.acc] ? `<span class="b-acc" title="${GX().ACC[c.acc].name}">${GX().accSvg(c.acc)}</span>` : ''}
      ${c.shiny ? '<span class="b-shiny">✦</span>' : ''}
      <button class="b-fav ${c.fav ? 'on' : ''}" data-fav="${c.uid}" aria-label="${m.name} 즐겨찾기 ${c.fav ? '해제' : '설정'}" aria-pressed="${c.fav ? 'true' : 'false'}">${c.fav ? '★' : '☆'}</button>
      ${sel ? `<span class="b-check">${perm.ok ? (on ? '✓' : '') : '🔒'}</span>` : ''}
      ${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}
      <div class="b-name${lk ? ' legend-name ' + lk : ''}">${m.name}${lk ? `<span class="b-legend ${lk}">${lk === 'myth' ? '환상' : '전설'}</span>` : ''}</div>
      <div class="b-lv">Lv.${c.lv}${c.enhance ? ` ★${c.enhance}` : ''}</div>
      <div class="b-types" aria-label="속성 ${m.types.map(t => PType.ko(t)).join('·')}">
        ${m.types.map(t => `<span class="b-type" style="--tc:${PType.color(t)}" title="${PType.ko(t)}">${PType.ko(t).slice(0, 1)}</span>`).join('')}
      </div>
      <div class="b-cp"><b>CP</b> ${cp.toLocaleString('ko-KR')}</div>
    </div>`;
  }

  function boxCardsHtml(list) {
    return (list || []).map(boxCardHtml).join('');
  }

  /** 카드 탭 · 꾸 누르기 · 즐겨찾기 별 바인딩 (검색 재렌더 뒤에도 다시 붙인다) */
  function bindBoxCards(el) {
    if (!el) return;
    let lp = { timer: 0, fired: false, x: 0, y: 0 };
    el.querySelectorAll('[data-box]').forEach(node => {
      const uid = node.dataset.box;
      node.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (e.target.closest('[data-fav]')) return;
        clearTimeout(lp.timer);
        lp.fired = false; lp.x = e.clientX; lp.y = e.clientY;
        lp.timer = setTimeout(() => {
          lp.timer = 0;
          lp.fired = true;
          enterSelect(uid);
        }, 450);
      });
      node.addEventListener('pointermove', (e) => {
        if (!lp.timer) return;
        if (Math.abs(e.clientX - lp.x) > 14 || Math.abs(e.clientY - lp.y) > 14) {
          clearTimeout(lp.timer); lp.timer = 0;
        }
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(evName => {
        node.addEventListener(evName, () => { clearTimeout(lp.timer); lp.timer = 0; });
      });
      node.addEventListener('click', (e) => {
        if (e.target.closest('[data-fav]')) return;
        if (lp.fired) { lp.fired = false; return; }
        if (Date.now() < boxView.skipClick) return;   // 꾸 누르기 직후의 클릭 무시
        if (boxView.sel) togglePick(uid);
        else boxDetail(uid);
      });
    });

    // 즐겨찾기 별
    el.querySelectorAll('[data-fav]').forEach(n => {
      n.onclick = (e) => {
        e.stopPropagation();
        const uid = n.dataset.fav;
        const on = S().toggleFav(uid);
        const c = S().findCreature(uid);
        if (global.SFX) global.SFX.chime();
        global.UI.FX.burstEl(n, 'star', 8);
        toast(on ? `${c ? Data.name(c.id) : '친구'}을(를) ★ 즐겨찾기로 보호했어요` : '즐겨찾기를 해제했어요', 'good', 1800);
        if (S().boxSortKey() === 'fav') toast('★ 즐겨찾기 목록에서 빠졌어요', 'good', 1600);
        Screens.box();
      };
    });
  }

  Screens.box = function () {
    clearTimers();
    const s = S().s;
    const el = document.getElementById('scr-box');
    const all = S().allCreatures();
    const tired = all.filter(c => !c.needs || c.needs.hp < 100).length;
    const cdLeft = S().cdLeft('heal-all', 20);
    const sortKey = S().boxSortKey();
    const viewKey = S().boxView();
    const compact = viewKey === 'grid';
    const filterKey = S().boxFilter();
    const typeF = S().boxType();          // 7차 패치 — 속성 필터
    const list = boxFilterList();
    const favN = all.filter(c => c.fav).length;
    const megaN = all.filter(c => S().isMegaCapable(c)).length;
    const evoN = all.filter(c => S().canEvolveNow(c)).length;
    const shinyN = all.filter(c => c && c.shiny).length;
    const shinyF = S().boxShiny();
    const searching = !!(boxView.q || '').trim();
    const favTabSel = (sortKey === 'fav' && S().favTabById(boxView.tab)) ? boxView.tab : '';
    if (boxView.tab && !favTabSel) boxView.tab = '';

    // 사라진 개체는 선택에서 제외
    boxView.picked = boxView.picked.filter(uid => all.some(c => c.uid === uid));
    if (!all.length) boxView.sel = false;
    const sel = boxView.sel;
    const pickedList = all.filter(c => boxView.picked.indexOf(c.uid) >= 0 && S().canRelease(c).ok);
    const rw = S().releasePreview(pickedList);
    const ev = S().dayEvent();

    el.innerHTML = `<div class="wrap">
      <div class="sec-head"><div><h2>박스</h2><p>파트너를 바꾸고 함께할 친구를 고르세요.</p></div>
        <div class="idx">${all.length}마리</div></div>
      ${all.length ? `<div class="heal-bar">
        <button class="btn primary wide heal-all${cdLeft ? ' cooling' : ''}" id="boxHeal" ${cdLeft ? 'disabled' : ''}>
          <span class="hb-ico">🏥</span>
          <span class="hb-t">전체 치료 (포켓몬센터)</span>
          <span class="hb-s">${cdLeft ? `${cdLeft}초 후 다시` : tired ? `지친 ${tired}마리 · 무료 회복` : '모두 컨디션 최상'}</span>
        </button>
      </div>` : ''}
      ${all.length ? `<div class="box-search search">${icon('search')}<input id="boxSearch" type="search" autocomplete="off" placeholder="이름 · 도감번호 · '이로치' · 'SSS'로 찾기" value="${String(boxView.q || '').replace(/"/g, '&quot;')}" aria-label="박스 검색"><button type="button" class="search-clear" id="boxSearchClear" aria-label="검색어 지우기" title="검색어 지우기"${String(boxView.q || '').trim() ? '' : ' hidden'}>×</button></div>` : ''}
      ${all.length ? `<div class="box-tools">
        <div class="sort-bar" id="boxSort" role="tablist" aria-label="박스 정렬">
          ${SORTS.map(x => `<button data-sort="${x.key}" role="tab" aria-selected="${x.key === sortKey}" class="${x.key === sortKey ? 'on' : ''}">${x.label}</button>`).join('')}
        </div>
        <div class="box-filter-row">
          <button class="btn sm ${filterKey === 'mega' ? 'primary' : 'ghost'} box-mega-filter" id="boxMegaFilter" aria-pressed="${filterKey === 'mega'}">⊕ 메가 가능</button>
          <button class="btn sm ${filterKey === 'evo' ? 'primary' : 'ghost'} box-evo-filter" id="boxEvoFilter" aria-pressed="${filterKey === 'evo'}">⬆ 진화 가능${evoN ? ` ${evoN}` : ''}</button>
          <button class="btn sm ${shinyF ? 'primary' : 'ghost'} box-shiny-filter" id="boxShinyFilter" aria-pressed="${shinyF}">✦ 이로치</button>
          <span class="bm-info">★ ${favN} · 메가 ${megaN} · 진화 ${evoN} · ✦ ${shinyN} · ${SORTS.find(x => x.key === sortKey).label} 순${filterKey === 'mega' ? ' · 메가만' : ''}${filterKey === 'evo' ? ' · 진화 가능만' : ''}${shinyF ? ' · 이로치만' : ''}${typeF ? ` · ${PType.ko(typeF)}만` : ''}</span>
        </div>
        ${sortKey === 'fav' ? `<div class="fav-tabs" id="favTabs" role="tablist" aria-label="즐겨찾기 탭">
          <button class="fav-tab ${!favTabSel ? 'on' : ''}" data-favtab="" role="tab" aria-selected="${!favTabSel}">전체 <em>${favN}</em></button>
          ${S().favTabs().map(t => `<button class="fav-tab ${favTabSel === t.id ? 'on' : ''}" data-favtab="${esc(t.id)}" role="tab" aria-selected="${favTabSel === t.id}">${esc(t.name)} <em>${S().favTabCount(t.id)}</em></button>`).join('')}
          <button class="fav-tab add" data-favtab-add="1" aria-label="즐겨찾기 탭 추가">+ 탭 추가</button>
          ${favTabSel ? `<button class="fav-tab edit" data-favtab-edit="1" aria-label="탭 이름 바꾸기·삭제">✎</button>` : ''}
        </div>` : ''}
        <div class="box-type-bar" id="boxTypeBar" role="tablist" aria-label="박스 속성 필터">
          <button class="bt-chip all ${!typeF ? 'on' : ''}" data-btype="" aria-pressed="${!typeF}">전체</button>
          ${GameData.ALL_TYPES.map(t => `<button class="bt-chip ${typeF === t ? 'on' : ''}" data-btype="${t}" aria-pressed="${typeF === t}" style="--tc:${PType.color(t)}">${PType.ko(t)}</button>`).join('')}
        </div>
        <div class="box-mode-row">
          <div class="view-toggle" id="boxViewToggle" role="tablist" aria-label="박스 보기 방식">
            <button data-view="big" role="tab" aria-selected="${!compact}" class="${!compact ? 'on' : ''}">크게</button>
            <button data-view="grid" role="tab" aria-selected="${compact}" class="${compact ? 'on' : ''}">모아 보기</button>
          </div>
          <button class="btn sm ${sel ? 'primary' : 'ghost'}" id="boxSelectBtn">${sel ? '선택 취소' : '선택 / 놓아주기'}</button>
        </div>
      </div>` : ''}
      ${all.length ? `<div class="box-grid ${compact ? 'compact' : ''} stagger" id="boxGrid" data-view="${viewKey}">${boxCardsHtml(list)}</div>` : `<div class="empty-state">${icon('ball')}<p>아직 친구가 없습니다.<br>탐험에서 포획해 보세요.</p></div>`}
      ${all.length && !list.length ? `<div class="empty-state box-empty">${icon('search')}<p>${searching ? `'${boxView.q}'에 맞는 친구가 없어요.` : shinyF ? '이로치 친구가 없어요.<br>이로치 필터를 끄면 모두 보입니다.' : filterKey === 'evo' ? '지금 바로 진화할 수 있는 친구가 없어요.<br>레벨을 올리거나 진화의돌·친밀도를 준비해 보세요.' : sortKey === 'fav' ? '★ 즐겨찾기한 친구가 없어요.<br>카드의 ☆를 눌러 보호해 보세요.' : '조건에 맞는 친구가 없어요.'}</p></div>` : ''}
      <p class="hint">탭해서 상세 정보를 보고 파트너로 설정할 수 있어요.<br><b>선택 / 놓아주기</b>를 누르면 <b>CP 기준 중복 정리</b>·<b>모두 선택</b>·직접 고르기가 나와요.<br>카드를 <b>꾹 누르면</b> 바로 선택 모드가 열립니다. (파트너·★ 즐겨찾기는 보호)<br>${compact ? '모아 보기 — 한 화면에 더 많은 친구를 볼 수 있어요.' : '<b>모아 보기</b>로 바꾸면 한 화면에 20마리까지 볼 수 있어요.'}</p>
      ${sel ? `<div class="sel-bar" id="selBar">
        <div class="sb-top">
          <b>${pickedList.length}마리 선택</b>
          <span class="sb-rw">🍬 ${rw.candy} · ✨ ${rw.stardust}${rw.expS ? ` · 🍭 ${rw.expS}` : ''}${rw.expM ? ` · 🍫 ${rw.expM}` : ''}</span>
        </div>
        <div class="sb-sub">파트너와 ★ 즐겨찾기는 자동으로 보호돼요${ev.eff.releaseMul > 1 ? ` · 오늘(목) 재료 ${ev.eff.releaseMul}배!` : ''}</div>
        <div class="sb-quick">
          <button class="btn sm ghost" id="selAll">모두 선택 <em>(이로치 제외)</em></button>
          <button class="btn sm ghost" id="selNone">전체 해제</button>
        </div>
        <div class="sb-btns">
          <button class="btn ghost" id="selCancel">취소</button>
          <button class="btn primary" id="selRelease" ${pickedList.length ? '' : 'disabled'}>놓아주기</button>
        </div>
      </div>` : ''}
    </div>`;

    const heal = el.querySelector('#boxHeal');
    if (heal) heal.onclick = () => {
      const left = S().cdLeft('heal-all', 20);
      if (left) return toast(`포켓몬센터 정비 중… ${left}초`, 'warn');
      const n = S().healAll();
      S().cdSet('heal-all');
      if (global.SFX) global.SFX.heal();
      global.UI.FX.burstEl(heal, 'star', 16);
      toast(`포켓몬센터에서 ${n}마리 모두 회복했어요! (HP·PP 100%)`, 'good', 2600);
      global.UI.refreshHome();
      global.UI.syncHud();
      Screens.box();
    };

    // 정렬
    el.querySelectorAll('#boxSort [data-sort]').forEach(n => {
      n.onclick = () => {
        S().setBoxSort(n.dataset.sort);
        Screens.box();
      };
    });

    // 보기 방식 (크게 / 모아 보기)
    el.querySelectorAll('#boxViewToggle [data-view]').forEach(n => {
      n.onclick = () => {
        if (S().boxView() === n.dataset.view) return;
        S().setBoxView(n.dataset.view);
        if (global.SFX) global.SFX.tap();
        Screens.box();
        const g = document.getElementById('boxGrid');
        if (g) global.UI.FX.burstEl(g, 'spark', 6);
      };
    });

    // 속성(18타입) 필터 (7차 패치)
    el.querySelectorAll('[data-btype]').forEach(n => n.onclick = () => {
      const next = n.dataset.btype === S().boxType() ? '' : n.dataset.btype;
      S().setBoxType(next);
      if (global.SFX) global.SFX.tap();
      Screens.box();
    });
    // 메가 가능 필터
    const megaBtn = el.querySelector('#boxMegaFilter');
    if (megaBtn) megaBtn.onclick = () => {
      const next = S().boxFilter() === 'mega' ? '' : 'mega';
      S().setBoxFilter(next);
      if (global.SFX) global.SFX.tap();
      Screens.box();
      toast(next === 'mega' ? '메가 진화할 수 있는 친구만 모아 보여요' : '모든 친구를 보여드려요', 'good', 1700);
    };

    // 진화 가능 필터 (9차 패치 — 당장 일반 진화 조건을 채운 친구만, 메가 제외)
    const evoBtn = el.querySelector('#boxEvoFilter');
    if (evoBtn) evoBtn.onclick = () => {
      const next = S().boxFilter() === 'evo' ? '' : 'evo';
      S().setBoxFilter(next);
      if (global.SFX) global.SFX.tap();
      Screens.box();
      toast(next === 'evo' ? '지금 바로 진화할 수 있는 친구만 모았어요' : '모든 친구를 보여드려요', 'good', 1700);
    };

    // 7차 패치 — 즐겨찾기 사용자 탭 (전체 / 내가 만든 탭 / 추가·수정)
    el.querySelectorAll('[data-favtab]').forEach(n => n.onclick = () => {
      const id = n.dataset.favtab || '';
      if (boxView.tab === id) return;
      boxView.tab = id;
      if (global.SFX) global.SFX.tap();
      Screens.box();
    });
    const favAdd = el.querySelector('[data-favtab-add]');
    if (favAdd) favAdd.onclick = () => openFavTabSheet('');
    const favEdit = el.querySelector('[data-favtab-edit]');
    if (favEdit) favEdit.onclick = () => openFavTabSheet(boxView.tab);

    // 7차 패치 — 이로치만 보기 필터 (메가·타입·즐겨찾기와 동시 적용)
    const shinyBtn = el.querySelector('#boxShinyFilter');
    if (shinyBtn) shinyBtn.onclick = () => {
      const next = S().setBoxShiny(!S().boxShiny());
      if (global.SFX) global.SFX.tap();
      Screens.box();
      toast(next ? '이로치 친구만 모아 보여요' : '이로치 필터를 껐어요', 'good', 1700);
    };

    // 선택 모드 진입/해제 — 12차 패치: 메뉴(CP 중복 정리 · 모두 선택 · 직접 고르기)
    const selBtn = el.querySelector('#boxSelectBtn');
    if (selBtn) selBtn.onclick = () => {
      if (boxView.sel) { boxView.sel = false; boxView.picked = []; Screens.box(); return; }
      openBoxSelectSheet();
    };
    const selAll = el.querySelector('#selAll');
    if (selAll) selAll.onclick = () => selectAllVisible();
    const selNone = el.querySelector('#selNone');
    if (selNone) selNone.onclick = () => { boxView.picked = []; Screens.box(); };

    // 카드: 탭 = 상세 / 선택 모드 = 토글 / 꾹 누르기 = 선택 모드
    bindBoxCards(el);

    // 검색 — 입력할 때마다 카드만 다시 그린다 (포커스 유지)
    const searchIn = el.querySelector('#boxSearch');
    const searchClear = el.querySelector('#boxSearchClear');
    /* 14차 패치 — 검색어가 있을 때만 우측 × 버튼을 보인다 */
    const syncSearchClear = () => {
      if (searchClear) searchClear.hidden = !String(searchIn ? searchIn.value : '').trim();
    };
    /** 검색어를 반영해 카드·안내만 다시 그린다 (입력창 포커스 유지) */
    const applyBoxSearch = () => {
      boxView.q = searchIn ? searchIn.value : '';
      const grid = document.getElementById('boxGrid');
      if (grid) grid.innerHTML = boxCardsHtml(boxFilterList());
      const empty = el.querySelector('.box-empty');
      const listNow = boxFilterList();
      const note = el.querySelector('.bm-info');
      if (note) note.textContent = `★ ${favN} · 메가 ${megaN} · 진화 ${evoN} · ✦ ${shinyN} · ${SORTS.find(x => x.key === sortKey).label}${S().boxFilter() === 'mega' ? ' · 메가만' : ''}${S().boxFilter() === 'evo' ? ' · 진화 가능만' : ''}${S().boxShiny() ? ' · 이로치만' : ''}${boxView.q.trim() ? ` · 검색 ${listNow.length}마리` : ''}`;
      if (!listNow.length && !empty) {
        const d = document.createElement('div');
        d.className = 'empty-state box-empty';
        d.innerHTML = `${icon('search')}<p>'${boxView.q}'에 맞는 친구가 없어요.</p>`;
        if (grid) grid.insertAdjacentElement('afterend', d);
      } else if (listNow.length && empty) empty.remove();
      syncSearchClear();
      bindBoxCards(el);
    };
    if (searchIn) {
      searchIn.oninput = applyBoxSearch;
      /* type=search 입력창에서 지우기(x)·Esc 로 비운 경우도 바로 반영 */
      searchIn.addEventListener('search', applyBoxSearch);
      syncSearchClear();
    }
    /* 14차 패치 — 검색바 우측 × : 한 번에 검색어를 비우고 다시 입력할 수 있게 포커스를 준다 */
    if (searchClear) searchClear.onclick = () => {
      if (searchIn) { searchIn.value = ''; }
      applyBoxSearch();
      if (searchIn) { try { searchIn.focus(); } catch (e) { /* 무시 */ } }
    };

    const cancel = el.querySelector('#selCancel');
    if (cancel) cancel.onclick = () => { boxView.sel = false; boxView.picked = []; Screens.box(); };
    const rel = el.querySelector('#selRelease');
    if (rel) rel.onclick = () => releaseSelected();
  };

  /* 7차 패치 — 즐겨찾기 탭 만들기·이름 바꾸기·삭제 시트
     tabId 가 있으면 수정 모드, 없으면 새 탭 만들기 */
  function openFavTabSheet(tabId, afterCreate) {
    const tab = tabId ? S().favTabById(tabId) : null;
    const html = `<div class="sheet-grip"></div>
      <h3>${tab ? '탭 이름 바꾸기' : '새 즐겨찾기 탭'}</h3>
      <p class="sheet-sub">즐겨찾기한 친구를 탭(폴더)별로 나눠 볼 수 있어요. (최대 12자)</p>
      <input id="favTabName" class="fav-name-input" type="text" maxlength="12" autocomplete="off"
        value="${tab ? esc(tab.name) : ''}" placeholder="예: 배틀용, 귀여운 친구" aria-label="즐겨찾기 탭 이름">
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="favTabSave">${tab ? '이름 바꾸기' : '탭 만들기'}</button>
        ${tab ? '<button class="btn ghost wide" id="favTabDel" style="color:#ff9ab0">탭 삭제</button>' : ''}
        <button class="btn ghost wide" id="favTabCancel">취소</button>
      </div>`;
    global.UI.modal(html, (root) => {
      const input = root.querySelector('#favTabName');
      setTimeout(() => { try { input.focus(); } catch (e) { /* 무시 */ } }, 80);
      const submit = () => {
        const name = input.value;
        if (!S().favTabCleanName(name)) { toast('탭 이름을 입력해 주세요', 'warn'); return; }
        let created = null;
        if (tab) {
          S().renameFavTab(tab.id, name);
          toast(`탭 이름을 '${S().favTabName(tab.id)}'(으)로 바꿨어요`, 'good');
        } else {
          created = S().addFavTab(name);
          if (!created) { toast('탭을 더 만들 수 없어요 (최대 12개)', 'warn'); return; }
          boxView.tab = created.id;
          toast(`새 탭 '${created.name}'을(를) 만들었어요`, 'good');
        }
        if (global.SFX) global.SFX.tap();
        global.UI.closeModal();
        Screens.box();
        if (created && typeof afterCreate === 'function') afterCreate(created);
      };
      root.querySelector('#favTabSave').onclick = submit;
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
      root.querySelector('#favTabCancel').onclick = () => global.UI.closeModal();
      const del = root.querySelector('#favTabDel');
      if (del) del.onclick = async () => {
        const ok = await global.UI.confirmBox(
          `'${tab.name}' 탭을 지울까요?\n이 탭에 있던 친구들은 즐겨찾기는 그대로 두고 '전체'로 돌아갑니다.`, '탭 삭제');
        if (!ok) return;
        S().delFavTab(tab.id);
        if (boxView.tab === tab.id) boxView.tab = '';
        toast('탭을 지웠어요', 'good');
        global.UI.closeModal();
        Screens.box();
      };
    });
  }

  /* ==================================================================
     12차 패치 — 선택 / 놓아주기 메뉴
       · CP 기준 중복 일괄 놓아주기 (기본 CP 3000 · 사용자가 직접 조절)
       · 모두 선택 (이로치만 제외 · SSS는 선택 가능 · 파트너·즐겨찾기는 보호)
       · 직접 골라서 놓아주기 (기존 선택 모드)
     ================================================================== */
  function openBoxSelectSheet() {
    const all = S().allCreatures();
    const n = all.length;
    const plan = S().dupReleasePlan(S().dupCp());
    const html = `<div class="sheet-grip"></div>
      <h3>선택 / 놓아주기</h3>
      <p class="sheet-sub">어떻게 골라서 놓아줄까요? (파트너·★ 즐겨찾기는 항상 보호)</p>
      <div class="box-sel-menu">
        <button class="bsm" id="bsmDup">
          <span class="bsm-ico">🔁</span>
          <span class="bsm-tx"><b>CP 기준 중복 놓아주기</b>
            <em>CP ${plan.cp.toLocaleString('ko-KR')} 이하 · 같은 종족은 개체값 1등만 남김</em>
            <i>지금 바로 ${plan.count}마리 정리 가능 · ${plan.keepN}종 보호</i></span>
        </button>
        <button class="bsm" id="bsmAll">
          <span class="bsm-ico">✅</span>
          <span class="bsm-tx"><b>모두 선택</b>
            <em>지금 보이는 ${n}마리 중 이로치만 빼고 전부 선택</em>
            <i>SSS도 선택돼요 · 놓아주기 전에 한 번 더 확인해요</i></span>
        </button>
        <button class="bsm" id="bsmPick">
          <span class="bsm-ico">☑️</span>
          <span class="bsm-tx"><b>직접 골라서 놓아주기</b>
            <em>카드를 눌러 원하는 친구만 고르기</em>
            <i>꾹 누르기도 같은 기능이에요</i></span>
        </button>
      </div>
      <button class="btn ghost wide" id="bsmCancel" style="margin-top:8px">취소</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#bsmDup').onclick = () => { global.UI.closeModal(); openDupReleaseSheet(); };
      root.querySelector('#bsmAll').onclick = () => { global.UI.closeModal(); selectAllVisible(); };
      root.querySelector('#bsmPick').onclick = () => {
        global.UI.closeModal();
        boxView.sel = true;
        boxView.picked = [];
        Screens.box();
        toast('선택 모드 — 카드를 눌러 원하는 친구만 골라 보세요', 'good', 2400);
      };
      root.querySelector('#bsmCancel').onclick = () => global.UI.closeModal();
    });
  }

  /** 지금 보이는 목록에서 이로치만 빼고 전부 선택 (SSS 포함 · 파트너·즐겨찾기 보호) */
  function selectAllVisible() {
    const list = boxFilterList();
    const picked = list
      .filter(c => c && !c.shiny && S().canRelease(c).ok)
      .map(c => c.uid);
    boxView.sel = true;
    boxView.picked = picked;
    Screens.box();
    if (!list.length) return toast('먼저 박스에 친구가 있어야 해요', 'warn');
    const skipped = list.length - picked.length;
    toast(`${picked.length}마리를 선택했어요${skipped ? ` · 이로치·파트너·★ ${skipped}마리는 빼뒀어요` : ''}`, picked.length ? 'good' : 'warn', 3000);
  }

  /** CP 기준 중복 놓아주기 시트 — CP 상한 슬라이더·숫자 입력·프리셋 + 실시간 미리보기 */
  function openDupReleaseSheet() {
    let cp = S().dupCp();
    const PRESETS = [1000, 2000, 3000, 5000, 8000, 10000];
    const html = `<div class="sheet-grip"></div>
      <h3>🔁 CP 기준 중복 놓아주기</h3>
      <p class="sheet-sub">설정한 CP 이하에서 같은 종족이 여러 마리면,<br><b>개체값이 가장 높은 1마리만 남기고</b> 나머지를 한 번에 놓아줘요.<br>
        재료도 한 번에 합산되고, <b>SSS · 이로치 · 파트너 · ★ 즐겨찾기</b>는 건드리지 않아요.</p>
      <div class="dup-cp">
        <div class="dup-cp-h"><span>CP 상한</span><b id="dupCpVal">0</b></div>
        <input id="dupCpRange" type="range" min="100" max="10000" step="100" value="${cp}" aria-label="CP 상한 슬라이더">
        <div class="dup-cp-row">
          <input id="dupCpNum" class="qty-input" type="number" inputmode="numeric" min="10" max="10000" step="100" value="${cp}" aria-label="CP 상한 직접 입력">
          <span>이하</span>
        </div>
        <div class="dup-presets" id="dupPresets">
          ${PRESETS.map(v => `<button class="dup-pre" data-dup-cp="${v}">${v.toLocaleString('ko-KR')}</button>`).join('')}
        </div>
      </div>
      <div class="dup-prev" id="dupPrev"></div>
      <div style="display:grid;gap:8px;margin-top:12px">
        <button class="btn primary wide" id="dupGo">놓아주기</button>
        <button class="btn ghost wide" id="dupCancel">취소</button>
      </div>`;
    global.UI.modal(html, (root) => {
      const range = root.querySelector('#dupCpRange');
      const num = root.querySelector('#dupCpNum');
      const val = root.querySelector('#dupCpVal');
      const prev = root.querySelector('#dupPrev');
      const go = root.querySelector('#dupGo');
      const paint = () => {
        const plan = S().dupReleasePlan(cp);
        val.textContent = cp.toLocaleString('ko-KR');
        range.value = String(cp);
        num.value = String(cp);
        root.querySelectorAll('[data-dup-cp]').forEach(b => b.classList.toggle('on', Number(b.dataset.dupCp) === cp));
        const rw = plan.reward;
        const rows = plan.groups.slice(0, 5).map(g =>
          `<div class="dup-g"><b>${esc(g.name)}</b> <em>${g.count}마리</em><span>남김 IV ${g.keepIv} · CP ${g.keepCp.toLocaleString('ko-KR')}</span><i>${g.release.length}마리 놓아주기</i></div>`
        ).join('');
        prev.innerHTML = plan.count
          ? `<div class="dup-sum"><b>${plan.count}마리</b> 놓아주기 · <b>${plan.keepN}종</b>은 가장 센 1마리씩 남겨요</div>
             <div class="dup-rw">🍬 ${rw.candy} · ✨ ${rw.stardust}${rw.expS ? ` · 🍭 ${rw.expS}` : ''}${rw.expM ? ` · 🍫 ${rw.expM}` : ''}</div>
             ${rows}${plan.groups.length > 5 ? `<div class="dup-more">외 ${plan.groups.length - 5}종 더</div>` : ''}`
          : '<div class="dup-none">이 CP 이하에서는 같은 종족이 2마리 이상인 친구가 없어요.<br>CP 상한을 올리면 더 많이 정리할 수 있어요.</div>';
        go.disabled = !plan.count;
        go.textContent = plan.count ? `${plan.count}마리 놓아주기` : '놓아줄 친구 없음';
      };
      const setCp = (v) => {
        const n = Math.max(S().DUP_CP_MIN, Math.min(S().DUP_CP_MAX, Math.round(Number(v) || 0)));
        cp = n;
        paint();
        return n;
      };
      range.oninput = () => setCp(range.value);
      num.oninput = () => setCp(num.value);
      root.querySelectorAll('[data-dup-cp]').forEach(b => {
        b.onclick = () => { setCp(b.dataset.dupCp); if (global.SFX) global.SFX.tap(); };
      });
      paint();
      go.onclick = async () => {
        const plan = S().dupReleasePlan(cp);
        if (!plan.count) return;
        S().setDupCp(cp);
        /* 중복 정리는 SSS·이로치가 후보에서 빠져 있으므로 이로치/전설 경고 없이 요약 1회만 확인한다 */
        const ok = await global.UI.confirmBox(
          `CP ${cp.toLocaleString('ko-KR')} 이하 중복 ${plan.count}마리를 놓아줄까요?\n` +
          `${plan.keepN}종은 개체값 1등 1마리씩 남습니다.\n\n` +
          `보상: 포켓몬 사탕 ${plan.reward.candy} · 별의모래 ${plan.reward.stardust}` +
          `${plan.reward.expM ? ` · 경험치사탕 M ${plan.reward.expM}` : ''}\n` +
          '되돌릴 수 없습니다.', '놓아주기');
        if (!ok) return;
        const res = S().dupReleaseRun(cp);
        if (!res.ok) return toast(res.msg || '놓아주지 못했어요', 'warn');
        global.UI.closeModal();
        boxView.sel = false;
        boxView.picked = [];
        if (global.SFX) global.SFX.release();
        global.UI.FX.burstEl(document.getElementById('scr-box'), 'star', 26);
        Screens.box();
        global.UI.refreshHome();
        global.UI.syncHud();
        toast(`${res.count}마리를 놓아줬어요 · ${res.keepN}종은 가장 센 1마리를 남겼어요 (사탕 ${res.reward.candy} · 별의모래 ${res.reward.stardust})`, 'good', 3600);
        global.UI.checkQuestToast();
      };
      root.querySelector('#dupCancel').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /**
   * 12차 패치 — 놓아주기 전 실수 방지 경고.
   *  이로치/SSS가 있으면 '이로치 또는 SSS 포켓몬을 버리시겠습니가?'
   *  전설/환상이 있으면 '전설/환상 포켓몬을 버리시겠습니까?' 를 차례로 물어본다.
   *  반환: true = 계속, false = 사용자가 하나라도 취소했다.
   *  (중복 일괄 놓아주기는 이 함수를 쓰지 않는다 — SSS·이로치가 후보에서 빠져 있음)
   */
  async function confirmReleaseWarnings(list) {
    const items = (list || []).filter(Boolean);
    if (!items.length) return true;
    const namesOf = (arr) => {
      const names = arr.slice(0, 4).map(c => `${Data.name(c.id)}${c.shiny ? ' ✦' : ''}`).join(', ');
      return names + (arr.length > 4 ? ` 외 ${arr.length - 4}마리` : '');
    };
    const shinySss = items.filter(c => c.shiny || S().grade(c.iv).g === 'SSS');
    if (shinySss.length) {
      const ok = await global.UI.confirmBox(
        `이로치 또는 SSS 포켓몬을 버리시겠습니까?\n\n${namesOf(shinySss)}\n(${shinySss.length}마리 포함)`, '놓아주기');
      if (!ok) return false;
    }
    const legMyth = items.filter(c => !!GameData.legendKind(c.id));
    if (legMyth.length) {
      const ok = await global.UI.confirmBox(
        `전설/환상 포켓몬을 버리시겠습니까?\n\n${namesOf(legMyth)}\n(${legMyth.length}마리 포함)`, '놓아주기');
      if (!ok) return false;
    }
    return true;
  }

  function enterSelect(uid) {
    boxView.sel = true;
    boxView.skipClick = Date.now() + 700;
    const c = S().findCreature(uid);
    const perm = S().canRelease(c);
    if (perm.ok) {
      if (boxView.picked.indexOf(uid) < 0) boxView.picked.push(uid);
      toast('선택 모드 — 여러 마리를 골라 한꺼번에 놓아줄 수 있어요', 'good', 2200);
    } else {
      toast(`${perm.why}는 놓아줄 수 없어요`, 'warn');
    }
    if (global.SFX) global.SFX.tap();
    Screens.box();
  }

  function togglePick(uid) {
    const c = S().findCreature(uid);
    const perm = S().canRelease(c);
    if (!perm.ok) {
      toast(perm.why === '파트너'
        ? '파트너는 놓아줄 수 없어요. 먼저 다른 친구를 파트너로 세워 주세요.'
        : '★ 즐겨찾기한 친구는 보호되어 있어요. 별을 해제하면 선택할 수 있어요.', 'warn', 2600);
      return;
    }
    const i = boxView.picked.indexOf(uid);
    if (i < 0) boxView.picked.push(uid); else boxView.picked.splice(i, 1);
    if (global.SFX) global.SFX.tap();
    Screens.box();
  }

  async function releaseSelected() {
    const list = S().allCreatures().filter(c => boxView.picked.indexOf(c.uid) >= 0 && S().canRelease(c).ok);
    if (!list.length) return toast('놓아줄 친구를 먼저 선택해 주세요', 'warn');
    /* 12차 패치 — 이로치/SSS · 전설/환상 실수 방지 경고 (선택 놓아주기) */
    if (!(await confirmReleaseWarnings(list))) return;
    const rw = S().releasePreview(list);
    const names = list.slice(0, 4).map(c => Data.name(c.id)).join(', ') + (list.length > 4 ? ` 외 ${list.length - 4}마리` : '');
    const ok = await global.UI.confirmBox(
      `${list.length}마리를 정말 놓아줄까요?\n${names}\n\n` +
      `보상: 포켓몬 사탕 ${rw.candy} · 별의모래 ${rw.stardust}` +
      `${rw.expS ? ` · 경험치사탕 S ${rw.expS}` : ''}${rw.expM ? ` · 경험치사탕 M ${rw.expM}` : ''}\n` +
      '되돌릴 수 없습니다.', '놓아주기');
    if (!ok) return;
    const res = S().releaseMany(boxView.picked.slice());
    if (!res.ok) return toast(res.msg || '놓아주지 못했어요', 'warn');
    boxView.sel = false;
    boxView.picked = [];
    if (global.SFX) global.SFX.release();
    global.UI.FX.burstEl(document.getElementById('scr-box'), 'star', 26);
    Screens.box();
    global.UI.refreshHome();
    global.UI.syncHud();
    toast(`${res.reward.count}마리를 놓아주고 사탕 ${res.reward.candy} · 별의모래 ${res.reward.stardust}를 받았어요`, 'good', 3000);
    global.UI.checkQuestToast();
  }

  function boxDetail(uid) {
    const s = S().s;
    const all = S().allCreatures();
    const c = all.find(x => x.uid === uid);
    if (!c) return;
    /* 6차 패치 — 지금 필터·정렬·검색된 목록 기준으로 앞/뒤 친구로 넘길 수 있다 */
    const navList = boxFilterList();
    const navIdx = navList.findIndex(x => x.uid === uid);
    const m = Data.mon(c.id);
    const g = S().grade(c.iv);
    const isP = s.partner && s.partner.uid === c.uid;
    const enh = c.enhance || 0;
    const st = S().statsOf(m, c.lv, c.iv, enh);
    const cp = S().cpOf(c);
    const cpBase = S().cpOf(Object.assign({}, c, { enhance: 0, mega: false })).cp;
    const cpEnh = cp.cp - cpBase;
    const base = S().statsOf(m, c.lv, c.iv, 0);
    const labels = ['HP', '공격', '방어', '특공', '특방', '스피드'];
    const nextExp = S().expNext(c.lv);
    const es = S().enhanceState(c);
    const html = `<div class="sheet-grip"></div>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <div><h3>${c.mega ? '<span class="mega-m">M</span>' : ''}${m.name} ${c.shiny ? '<span style="color:#ffe06a">✦</span>' : ''}${c.mega ? `<span class="mega-chip" title="메가 진화 중">✦ ${Data.megaName(c.megaForm) || 'MEGA'}</span>` : ''}${enh ? `<em class="enh-badge lg">★+${enh}</em>` : ''}${(GameData.legendKind && GameData.legendKind(c.id)) ? `<span class="b-legend ${GameData.legendKind(c.id)}" style="font-size:10px;margin-left:5px">${GameData.legendKind(c.id) === 'myth' ? '환상' : '전설'}</span>` : ''}</h3>
          <p class="sheet-sub">Lv.${c.lv} · ${m.types.map(t => PType.ko(t)).join(' · ')} · ${c.origin === 'raid' ? '레이드' : c.origin === 'challenge' ? '챌린지' : c.origin === 'attend' ? '출석' : c.origin === 'starter' ? '스타팅' : '야생'}</p></div>
        ${global.UI.ivBadge(c.iv)}
      </div>
      ${/* 7차 패치 — ◀/▶ 를 포켓몬 그림 양옆(가운데 높이)으로 내리고, 안내 줄은 그림 아래로 */''}
      <div class="bd-art-row ${navList.length > 1 ? 'has-nav' : ''}" id="bdNav">
        ${navList.length > 1 ? `<button class="bd-nav-btn prev" data-nav="-1" aria-label="이전 포켓몬">◀</button>` : ''}
        <div class="detail-art${c.mega ? ' mega' : ''}" data-cry="${c.id}" data-shiny="${c.shiny ? 1 : 0}" role="button" tabindex="0" aria-label="${m.name} 울음소리 · 좌우로 밀면 한 바퀴 회전">
          ${/* 7차 패치 — 상세창 그림도 홈처럼 좌우 스와이프로 360° 회전 (앞/뒷모습) */''}
          <div class="bd-spin" id="bdSpinRig">
            ${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}
            <img class="face-back" src="${Data.backArt(Data.artIdFor(c), c.shiny)}" data-chain="back" data-id="${c.id}" data-shiny="${c.shiny ? 1 : 0}" alt="" onerror="PMG.imgError(this)" onload="PMG.cacheArt(this)">
            <div class="mega-aura"></div>
          </div>
        </div>
        ${navList.length > 1 ? `<button class="bd-nav-btn next" data-nav="1" aria-label="다음 포켓몬">▶</button>` : ''}
      </div>
      ${navList.length > 1 ? `<div class="bd-pos-line"><span class="bd-pos">${(navIdx >= 0 ? navIdx + 1 : 1)} / ${navList.length} <em>좌우로 밀어 넘기기</em></span></div>` : ''}
      <div style="display:flex;justify-content:center;gap:6px;margin-bottom:6px">
        <button class="btn sm ${c.fav ? 'primary' : 'ghost'} fav-btn" id="bdFav" aria-pressed="${c.fav ? 'true' : 'false'}">${c.fav ? '★ 즐겨찾기' : '☆ 즐겨찾기'}</button>
        ${isP ? '<span class="chip" style="font-size:10px">파트너</span>' : ''}
      </div>
      ${/* 7차 패치 — 즐겨찾기 사용자 탭 선택 (탭에 넣으면 ★도 자동) */''}
      <div class="fav-tab-pick" id="favTabPick">
        <div class="ftp-head"><b>★ 즐겨찾기 탭</b><span>${c.fav ? (S().favTabOf(c) ? esc(S().favTabName(S().favTabOf(c))) : '기본 · 전체') : '아직 즐겨찾기 전'}</span></div>
        <div class="ftp-row">
          <button class="ftp-chip ${!S().favTabOf(c) ? 'on' : ''}" data-setfavtab="" aria-pressed="${!S().favTabOf(c)}">전체</button>
          ${S().favTabs().map(t => `<button class="ftp-chip ${S().favTabOf(c) === t.id ? 'on' : ''}" data-setfavtab="${esc(t.id)}" aria-pressed="${S().favTabOf(c) === t.id}">${esc(t.name)}</button>`).join('')}
          <button class="ftp-chip add" data-newfavtab="1" aria-label="새 즐겨찾기 탭 만들기">+ 새 탭</button>
        </div>
      </div>
      ${(() => {
        /* 7차 패치 — TSSR 궁극 아이템을 상세창에서 바로 사용 */
        const ids = ['tssr-crown', 'tssr-shiny-capsule', 'tssr-enhance-core'].filter(id => S().itemCount(id) > 0);
        if (!ids.length) return '';
        return `<div class="tssr-use" id="tssrUse">
          <div class="tu-head">TSSR 궁극 아이템 <em>${ids.length}종 보유</em></div>
          ${ids.map((id) => {
            const info = S().tssrInfo(id);
            const can = S().tssrUsable(id, c);
            return `<button class="tu-btn ${can.ok ? 'on' : ''}" data-tssr="${id}" ${can.ok ? '' : 'disabled'}>
              <span class="tu-ico">${info.icon}</span>
              <span class="tu-body"><b>${info.name} <em>×${S().itemCount(id)}</em></b>
              <small>${can.ok ? info.desc : can.why}</small></span></button>`;
          }).join('')}
        </div>`;
      })()}
      ${S().canMegaSpecies(c.id) ? `<div class="mega-line">${c.mega ? '✦ 오늘 메가 진화한 개체입니다 (자정까지 공격·방어·스피드 1.35배)' : (S().megaAvailable() ? '메가 진화 가능 · 오늘 1회' : '오늘 메가 진화를 이미 사용했습니다')}</div>` : ''}
      <div class="cp-panel">
        <div class="cp-main"><b>CP</b><span class="cp-num">${cp.cp.toLocaleString('ko-KR')}</span></div>
        <div class="cp-detail">
          <span>공격 <b>${cp.atk}</b></span><span>방어 <b>${cp.def}</b></span><span>체력 <b>${cp.sta}</b></span>
          <span>레벨 계수 <b>${cp.lvMul}×</b></span>
          ${cpEnh ? `<span class="hot">★강화 <b>+${cpEnh}</b></span>` : ''}
          ${cp.megaMul > 1 ? `<span class="mega">메가 <b>×${cp.megaMul}</b></span>` : ''}
        </div>
      </div>
      <div class="exp-row"><div class="exp-label"><span>EXP</span><span>${c.exp} / ${nextExp}</span></div>
        <div class="bar"><i style="width:${Math.min(100, c.exp / nextExp * 100)}%"></i></div></div>
      <div class="iv-row" style="border:0;margin-top:10px;padding:0">${global.UI.ivBars(c.iv)}<span class="iv-total">${g.total}/186</span></div>
      <div class="stat-rows has-iv" style="margin-top:12px">
        ${st.hp ? [st.hp, st.atk, st.def, st.spa, st.spd, st.spe].map((v, i) => `
          <div class="stat-row"><span class="s-name">${labels[i]}</span>
          <div class="bar"><i style="width:${Math.min(100, v / 300 * 100)}%;background:linear-gradient(90deg,${PType.color(m.types[0])},${PType.color(m.types[1] || m.types[0])})"></i></div>
          <span class="s-val">${v}</span><span style="font-size:9px;color:var(--ink-mute);width:26px;text-align:right">IV ${c.iv[i]}</span></div>`).join('') : ''}
        ${enh ? `<div class="stat-row" style="grid-template-columns:38px 1fr 34px"><span class="s-name" style="color:#ffe7a3">강화</span><div style="font-size:10px;color:#ffd76a;font-weight:800">★${enh}단계 · 모든 능력치 +${enh * 4}%</div><span class="s-val" style="color:#ffe7a3">+${cpEnh}</span></div>` : ''}
      </div>

      <h4 style="margin:14px 0 6px;font-size:13px">★ 강화 ${enh ? `<span class="enh-badge lg">★+${enh}</span>` : ''} <span style="font-size:10px;color:var(--ink-mute);font-weight:700">단계당 +4% · 최대 +140%</span></h4>
      <div class="enh-box" id="enhBox">
        <div class="enh-pips">${Array.from({ length: 35 }, (_, i) => `<i class="${i < enh ? 'on' : ''}"></i>`).join('')}</div>
        <div class="enh-row"><span>현재</span><b>${enh} / 35 단계 · 능력치 +${enh * 4}%</b></div>
        ${enh < 35 ? `
        <div class="enh-qty" id="enhQty" role="group" aria-label="한 번에 올릴 단계">
          <button type="button" data-enh="1" class="on">＋1</button>
          <button type="button" data-enh="3">＋3</button>
          <button type="button" data-enh="5">＋5</button>
          <button type="button" data-enh="max">최대 (${35 - enh})</button>
        </div>
        <div class="enh-row"><span>예상</span><b id="enhSum">★+${enh + 1} · 능력치 +${(enh + 1) * 4}%</b></div>
        <div class="enh-row"><span>비용</span><b class="enh-cost" id="enhCost">${coin()} ${es.cost.coins} · 🍬 ${es.cost.candy} · ✨ ${es.cost.stardust}${es.cost.mons ? ` · 🐾 같은 종 ${es.cost.mons}마리` : ''}</b></div>
        <div class="enh-row"><span>보유</span><span style="font-size:10.5px;color:${es.ok ? '#7dffb0' : 'var(--ink-mute)'}">${coin()} ${es.have.coins} · 🍬 ${es.have.candy} · ✨ ${es.have.stardust}${es.cost.mons ? ` · 🐾 중복 ${es.haveMons}마리` : ''}</span></div>
        <button class="btn ${es.ok ? 'primary' : 'ghost'} wide" id="bdEnhance" ${es.ok ? '' : 'disabled'} style="margin-top:8px">${es.ok ? `★ 강화하기 (+${(enh + 1) * 4}%)` : '재료 부족'}</button>` :
        '<div class="enh-row" style="justify-content:center;color:#ffe7a3;font-weight:900">★ 최대 강화 완료 (+140%)</div>'}
      </div>

      ${(() => {
        const plan = S().evoPlan(c);
        const head = `<h4 style="margin:14px 0 6px;font-size:13px">진화 <span style="font-size:10px;color:var(--ink-mute);font-weight:700">${plan.final ? '최종 진화' : '진화 대상 · 조건'}</span></h4>`;
        if (plan.final) {
          return head + '<div class="evo-box"><div class="evo-row on"><div class="grow"><div class="evo-n">최종 진화</div><div class="evo-c">더 이상 진화하지 않아요.</div></div></div></div>';
        }
        const best = plan.best;
        const metOpts = plan.options.filter(o => o.met);
        /* 7차 패치 — 분기 진화는 각 행의 버튼으로 원하는 대상을 직접 고른다 */
        const rows = plan.options.map((o) => `<div class="evo-row ${o.met ? 'on' : 'off'}" data-evo-row="${o.to}">
            <div class="evo-art">${global.UI.imgArt(o.to, c.shiny)}</div>
            <div class="grow">
              <div class="evo-n">${o.toName}</div>
              <div class="evo-c">${o.cond}${o.item ? ` · ${o.itemName} <b>${o.have}</b>개 보유` : ''}</div>
              <div class="evo-s ${o.met ? 'ok' : 'no'}">${o.met ? '✓ 진화 가능' : '✕ ' + (o.why || '조건 미충족')}</div>
              ${o.met ? `<button class="btn sm primary evo-pick" data-evo-to="${o.to}" type="button">${o.toName}(으)로 진화</button>` : ''}
            </div>
          </div>`).join('');
        const bottom = metOpts.length === 1
          ? `<button class="btn primary wide" id="bdEvolve">${best.toName}(으)로 진화하기</button>`
          : (metOpts.length === 0
            ? '<button class="btn ghost wide" id="bdEvolve" disabled>진화 조건 미충족</button>'
            : '<p class="evo-multi">진화할 수 있는 대상이 여러 개예요 — 원하는 진화를 골라 주세요.</p>');
        return head + `<div class="evo-box">${rows}${bottom}</div>`;
      })()}

      ${/* 7차 패치 — 액세서리 목록은 기본 접힘 (토글로 펼치기) */''}
      ${(() => {
        const owned = GX().ACC_IDS.filter(id => S().hasAcc(id));
        const curName = c.acc && GX().ACC[c.acc] ? GX().ACC[c.acc].name : '없음';
        return `<button type="button" class="acc-toggle" id="accToggle" aria-expanded="false" aria-controls="accBody">
          <span class="at-label">🎀 액세서리</span>
          <em>장착 중 · ${curName} · 보유 ${owned.length}종</em>
          <i class="at-caret">▾</i>
        </button>
        <div class="acc-body" id="accBody">`;
      })()}
      ${(() => {
        const owned = GX().ACC_IDS.filter(id => S().hasAcc(id));
        if (!owned.length) return '<div class="acc-empty">가챠에서 액세서리를 뽑으면 여기서 꾸밀 수 있어요.</div>';
        return `<div class="acc-pick">
          <button class="acc-opt none ${!c.acc ? 'on' : ''}" data-acc=""><span class="ao-art ao-none">✕</span><span class="ao-n">없음</span></button>
          ${owned.map((id) => {
            const a = GX().ACC[id];
            const st = S().accStatus(id, c.uid);
            const on = c.acc === id;
            const wear = S().accUsed(id);
            const busy = st.free <= 0 && !on;
            return `<button class="acc-opt ${on ? 'on' : ''} ${busy ? 'busy' : ''} rarity-${a.tier}" data-acc="${id}" ${busy ? 'disabled' : ''} aria-label="${a.name} 장착 · ${st.count}개 보유" aria-pressed="${on ? 'true' : 'false'}">
            <span class="ao-art">${GX().accSvg(id)}</span><span class="ao-n">${a.name}</span>
            <span class="ao-c">${st.count}개${wear ? ` · ${wear}사용` : ''}</span></button>`;
          }).join('')}
        </div>
        <p class="acc-hint">보유한 수량만큼 여러 친구에게 동시에 장착할 수 있어요. (회색 = 모두 사용 중)</p>`;
      })()}
      </div>
      ${c.acc && GX().ACC[c.acc] ? (() => {
        const AD = GX().ACC_ADJ;
        const adj = S().accAdjOf(c.uid);
        const ap = GX().accParts(c.acc, adj);
        return `<div class="adj-box" id="accAdjBox">
          <div class="adj-head">
            <b>위치 · 크기 미세 조절</b>
            <span id="adjVal">좌우 ${adj.x}% · 위아래 ${adj.y}%</span>
          </div>
          <div class="adj-main">
            <div class="adj-stage" id="adjStage">
              <i class="adj-floor"></i>
              <div class="adj-bob" id="adjBob">
                <div class="acc-layer acc-layer-back" id="adjBack">${ap.back}</div>
                ${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}
                <div class="acc-layer" id="adjFront">${ap.front}</div>
              </div>
            </div>
            <div class="adj-pad">
              <button class="adj-btn up" data-adj="y" data-d="-1" aria-label="액세서리를 위로">▲</button>
              <button class="adj-btn left" data-adj="x" data-d="-1" aria-label="액세서리를 왼쪽으로">◀</button>
              <span class="adj-pad-c">${GX().accSvg(c.acc)}</span>
              <button class="adj-btn right" data-adj="x" data-d="1" aria-label="액세서리를 오른쪽으로">▶</button>
              <button class="adj-btn down" data-adj="y" data-d="1" aria-label="액세서리를 아래로">▼</button>
            </div>
          </div>
          <div class="adj-foot">
            <div class="adj-size">
              <button class="adj-btn" data-adj="s" data-d="-1" aria-label="액세서리를 작게">−</button>
              <span class="adj-s" id="adjS">${Math.round(adj.s * 100)}%</span>
              <button class="adj-btn" data-adj="s" data-d="1" aria-label="액세서리를 크게">+</button>
            </div>
            <button class="adj-btn reset" id="adjReset">초기화</button>
          </div>
          <p class="adj-hint">방향 ${AD.step}% · 크기 ${Math.round(AD.sStep * 100)}%씩 · 홈 스테이지와 배틀에 똑같이 적용돼요</p>
        </div>`;
      })() : ''}

      <h4 style="margin:14px 0 6px;font-size:13px">기술</h4>
      <div style="display:grid;gap:5px">${c.moves.map(sl => {
        const mv = Data.move(sl.id);
        return `<div class="row" style="padding:7px 10px"><span class="chip type" style="background:${PType.color(mv.t)};font-size:9.5px">${PType.ko(mv.t)}</span>
        <div class="grow"><div class="r-sub" style="color:var(--ink);font-weight:700">${mv.n}</div></div>
        <div class="r-right" style="font-size:10px;color:var(--ink-mute)">${sl.pp}/${sl.max}</div></div>`;
      }).join('')}</div>
      <h4 style="margin:14px 0 6px;font-size:13px">육성 아이템 먹이기 <span style="font-size:10px;color:var(--ink-mute);font-weight:700">수량 선택 · 모두 먹이기</span></h4>
      <div style="display:grid;gap:6px">${['rare-candy', 'exp-candy-s', 'exp-candy-m', 'exp-candy-l'].map(id => {
        const info = (GameData.CANDY || {})[id] || {};
        const n = S().itemCount(id);
        const useful = S().maxUsefulQty(c, id);
        const cap = Math.min(n, useful);
        /* 17차 패치 — 이상한사탕은 Lv.100 까지, 경험치사탕은 Lv.200 까지 */
        const lim = info.level ? 100 : (S().MAX_LV || 200);
        const note = c.lv >= lim
          ? (info.level ? ' · Lv.100부터는 사용 불가' : ' · 최고 레벨')
          : (n ? ` · 최대 ${cap}개 (Lv.${lim}까지)` : '');
        return `<button class="row candy ${cap ? '' : 'off'}" data-feed="${id}" ${cap ? '' : 'disabled'}>
          <div class="thumb" style="font-size:20px">${info.icon || '🍬'}</div>
          <div class="grow"><div class="r-title">${Data.itemName(id)} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
          <div class="r-sub">${info.desc || ''}${note}</div></div>
          <div class="r-right"><span class="chip" style="font-size:9.5px">${cap ? '수량 선택' : n ? '낭비 없음' : '없음'}</span></div>
        </button>`;
      }).join('')}</div>
      <div style="display:grid;gap:8px;margin-top:16px">
        ${S().canMegaSpecies(c.id) ? (c.mega
          ? '<button class="btn wide mega-btn on" id="bdMega" disabled>✦ 메가 진화 중 · 오늘 사용</button>'
          : (S().megaAvailable()
            ? '<button class="btn wide mega-btn" id="bdMega">✦ 메가 진화 (오늘 1회)</button>'
            : `<button class="btn wide mega-btn off" id="bdMega" disabled>오늘 메가 진화 사용함${S().megaTodayName() ? ' · ' + S().megaTodayName() : ''}</button>`)) : ''}
        ${isP ? '<button class="btn ghost wide" id="bdClose">닫기</button>' :
          `<button class="btn primary wide" id="bdPartner">파트너로 설정</button>
           <button class="btn ghost wide" id="bdClose">닫기</button>
           <button class="btn ghost wide" id="bdRelease" style="color:#ff9ab0">${c.fav ? '놓아주기 (★ 즐겨찾기)' : '놓아주기'}</button>`}
      </div>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#bdClose').onclick = () => global.UI.closeModal();
      /* ---- 좌우 스와이프 / ◀ ▶ 버튼으로 옆 친구 보기 (6차 패치) ---- */
      const goNav = (d) => {
        if (navList.length < 2) return;
        const i = navIdx >= 0 ? navIdx : 0;
        const nx = navList[(i + d + navList.length) % navList.length];
        if (!nx || nx.uid === uid) return;
        if (global.SFX) global.SFX.tap();
        global.UI.closeModal();
        boxDetail(nx.uid);
      };
      root.querySelectorAll('[data-nav]').forEach(b => {
        b.onclick = (e) => { e.stopPropagation(); goNav(Number(b.dataset.nav)); };
      });
      let sx = 0, sy = 0, st = 0;
      root.addEventListener('pointerdown', (e) => {
        if (e.target.closest('input, textarea')) return;
        sx = e.clientX; sy = e.clientY; st = Date.now();
      }, { passive: true });
      root.addEventListener('pointerup', (e) => {
        if (!st) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        const elapsed = Date.now() - st;
        st = 0;
        if (Math.abs(dx) > 56 && Math.abs(dy) < 50 && elapsed < 900) goNav(dx < 0 ? 1 : -1);
      }, { passive: true });
      const art = root.querySelector('.detail-art');
      if (art) {
        art.onclick = () => {
          if (art.__spun) { art.__spun = false; return; }
          if (global.SFX) global.SFX.cry(c.id, c.shiny);
          art.classList.remove('tap'); void art.offsetWidth; art.classList.add('tap');
        };
      }
      /* 7차 패치 — 그림 영역(.detail-art)을 좌우로 밀면 360° 회전,
         넘기기는 ◀/▶ 버튼과 그림 바깥 스와이프로 분리한다.
         그림 위 제스처는 stopPropagation으로 시트의 넘기기 스와이프에 전달되지 않는다. */
      const rig2 = root.querySelector('#bdSpinRig');
      if (art && rig2) {
        const fF = rig2.querySelector('img:not(.face-back)');
        const bF = rig2.querySelector('img.face-back');
        const nowM = () => (global.performance && performance.now ? performance.now() : Date.now());
        let ang = 0, av = 0, drag = false, pid = null, lx = 0, lt = 0, tPrev = 0, raf = 0, spun = 0, mvx = 0;
        const paint = () => {
          const cs = Math.abs(Math.cos(ang * Math.PI / 180));
          const k = cs < 0.2 ? Math.min(6, 0.2 / Math.max(0.015, cs)) : 1;
          rig2.style.transform = 'rotateY(' + ang.toFixed(2) + 'deg) scaleX(' + k.toFixed(3) + ')';
          const cosA = Math.cos(ang * Math.PI / 180);
          if (fF) fF.style.opacity = cosA < -0.0001 ? '0' : '1';
          if (bF) bF.style.opacity = cosA > 0.0001 ? '0' : '1';
        };
        const step2 = (ts) => {
          raf = 0;
          if (!rig2.isConnected) return;
          if (drag) { tPrev = 0; return; }
          if (!tPrev) tPrev = ts;
          const dt = Math.max(6, Math.min(40, ts - tPrev));
          tPrev = ts;
          const target = Math.round(ang / 360) * 360;
          const slow = Math.abs(av) < 0.3;
          if (slow) {
            const w = 9.5, vSec = av * 1000;
            av += ((target - ang) * w * w - 2 * w * vSec) * dt / 1000000;
          } else {
            av *= Math.pow(0.9972, dt);
          }
          ang += av * dt;
          if (slow && Math.abs(av) < 0.02 && Math.abs(target - ang) < 0.4) {
            ang = 0; av = 0; paint(); tPrev = 0; return;
          }
          paint();
          raf = requestAnimationFrame(step2);
        };
        const startLoop2 = () => { if (raf) return; tPrev = 0; raf = requestAnimationFrame(step2); };
        const down = (e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          if (e.isPrimary === false) return;
          e.stopPropagation();
          drag = true;
          pid = e.pointerId === undefined ? 'touch' : e.pointerId;
          lx = e.clientX; lt = nowM(); av = 0; tPrev = 0; mvx = 0; spun = 0;
          if (raf) { cancelAnimationFrame(raf); raf = 0; }
          if (rig2.setPointerCapture && e.pointerId !== undefined) {
            try { rig2.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
          }
        };
        const move = (e) => {
          if (!drag) return;
          if (pid !== null && e.pointerId !== undefined && e.pointerId !== pid) return;
          e.stopPropagation();
          const now = nowM();
          const dx = e.clientX - lx;
          const dt = Math.max(8, now - lt);
          mvx += Math.abs(dx);
          const w = Math.max(150, rig2.getBoundingClientRect().width || 190);
          const d = dx * (360 / (w * 1.15));
          ang += d;
          spun += Math.abs(d);
          const v = d / dt;
          av = av * 0.6 + v * 0.4;
          lx = e.clientX; lt = now;
          paint();
          if (Math.abs(d) > 0.3 && global.SFX) global.SFX.swish(Math.min(1, Math.abs(v) / 0.7 + 0.2));
        };
        const up = (e, cancel) => {
          if (!drag) return;
          if (e && e.stopPropagation) e.stopPropagation();
          drag = false; pid = null;
          art.__spun = spun > 12;
          if (art.__spun) setTimeout(() => { art.__spun = false; }, 60);
          if (rig2.releasePointerCapture && e && e.pointerId !== undefined) {
            try { rig2.releasePointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
          }
          av = Math.max(-3.4, Math.min(3.4, cancel ? 0 : av));
          startLoop2();
        };
        if (global.PointerEvent) {
          art.addEventListener('pointerdown', down);
          art.addEventListener('pointermove', move);
          art.addEventListener('pointerup', (e) => up(e, false));
          art.addEventListener('pointercancel', (e) => up(e, true));
        } else {
          const first = (e) => (e.changedTouches && e.changedTouches[0]) || null;
          const fake = (p) => ({ clientX: p.clientX, clientY: p.clientY, pointerId: undefined, pointerType: 'touch', stopPropagation: () => {} });
          art.addEventListener('touchstart', (e) => { const p = first(e); if (p) down(fake(p)); }, { passive: true });
          art.addEventListener('touchmove', (e) => { const p = first(e); if (p) move(fake(p)); }, { passive: true });
          art.addEventListener('touchend', (e) => { const p = first(e); up(p ? fake(p) : null, false); }, { passive: true });
        }
        paint();
      }
      root.querySelectorAll('[data-tssr]').forEach((n) => {
        n.onclick = async () => {
          const id = n.dataset.tssr;
          const info = S().tssrInfo(id);
          if (!info) return;
          const ok = await global.UI.confirmBox(
            `${m.name}에게 ${info.name}을(를) 쓸까요?\n${info.desc}\n(보유 ${S().itemCount(id)}개 · 되돌릴 수 없습니다)`, '사용');
          if (!ok) return;
          const res = id === 'tssr-crown' ? S().useTssrCrown(c.uid)
            : id === 'tssr-shiny-capsule' ? S().useShinyCapsule(c.uid)
            : S().useEnhanceCore(c.uid);
          if (!res.ok) return toast(res.msg || '사용하지 못했어요', 'warn');
          if (global.SFX) { if (id === 'tssr-enhance-core') global.SFX.enhance(); else global.SFX.chime(); }
          const msg = id === 'tssr-crown' ? `${res.name}의 개체값이 전부 31이 되었어요! (총합 186)`
            : id === 'tssr-shiny-capsule' ? `${res.name}이(가) 이로치가 되었어요! ✦`
            : `${res.name} ★+${res.from} → ★+${res.to} 강화!`;
          toast(`✨ ${msg}`, 'good', 3200);
          global.UI.syncHud();
          global.UI.closeModal();
          Screens.box();
          boxDetail(c.uid);
        };
      });
      const favBtn = root.querySelector('#bdFav');
      if (favBtn) favBtn.onclick = () => {
        const on = S().toggleFav(c.uid);
        if (global.SFX) global.SFX.chime();
        toast(on ? '★ 즐겨찾기로 보호했어요' : '즐겨찾기를 해제했어요', 'good', 1800);
        global.UI.closeModal();
        Screens.box();
        boxDetail(uid);
      };
      /* 7차 패치 — 즐겨찾기 탭에 담기 / 새 탭 만들고 바로 담기 */
      root.querySelectorAll('[data-setfavtab]').forEach(n => n.onclick = () => {
        const id = n.dataset.setfavtab || '';
        if (S().favTabOf(c) === id && c.fav) return;
        S().setFavTab(c.uid, id);
        if (global.SFX) global.SFX.chime();
        toast(id ? `'${S().favTabName(id)}' 탭에 담았어요` : '기본 즐겨찾기(전체)로 옮겼어요', 'good', 1900);
        global.UI.closeModal();
        Screens.box();
        boxDetail(uid);
      });
      const newFavTab = root.querySelector('[data-newfavtab]');
      if (newFavTab) newFavTab.onclick = () => openFavTabSheet('', (t) => {
        S().setFavTab(c.uid, t.id);
        if (global.SFX) global.SFX.chime();
        toast(`'${t.name}' 탭을 만들고 ${m.name}을(를) 담았어요`, 'good', 2100);
        Screens.box();
        boxDetail(uid);
      });
      const accToggle = root.querySelector('#accToggle');
      if (accToggle) accToggle.onclick = () => {
        const body = root.querySelector('#accBody');
        if (!body) return;
        const open = body.classList.toggle('open');
        accToggle.classList.toggle('open', open);
        accToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (global.SFX) global.SFX.tap();
      };
      root.querySelectorAll('[data-acc]').forEach(n => n.onclick = () => {
        const id = n.dataset.acc;
        const res = S().equipAcc(uid, id);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.equip();
        toast(id ? `${m.name}에게 ${GX().ACC[id].name}을(를) 장착했어요` : '액세서리를 해제했어요', 'good', 2000);
        global.UI.closeModal();
        Screens.box();
        global.UI.refreshHome();
        boxDetail(uid);
      });

      // ---- 액세서리 위치 · 크기 미세 조절 (누를 때마다 미리보기 + 저장 즉시 반영) ----
      const adjBox = root.querySelector('#accAdjBox');
      if (adjBox && c.acc) {
        const AD = GX().ACC_ADJ || { step: 2, max: 30, sStep: 0.06, sMin: 0.6, sMax: 1.8 };
        const clampA = (v, a, b) => Math.max(a, Math.min(b, v));
        const paintAdj = () => {
          const adj = S().accAdjOf(c.uid);
          const ap = GX().accParts(c.acc, adj);
          const bk = root.querySelector('#adjBack');
          const fr = root.querySelector('#adjFront');
          if (bk) bk.innerHTML = ap.back;
          if (fr) fr.innerHTML = ap.front;
          const val = root.querySelector('#adjVal');
          if (val) val.textContent = `좌우 ${adj.x}% · 위아래 ${adj.y}%`;
          const sv = root.querySelector('#adjS');
          if (sv) sv.textContent = Math.round(adj.s * 100) + '%';
          global.UI.refreshHome();
        };
        adjBox.querySelectorAll('[data-adj]').forEach(n => {
          n.onclick = () => {
            const adj = S().accAdjOf(c.uid);
            const d = Number(n.dataset.d) || 0;
            const kind = n.dataset.adj;
            if (kind === 'x') adj.x = clampA(adj.x + d * AD.step, -AD.max, AD.max);
            else if (kind === 'y') adj.y = clampA(adj.y + d * AD.step, -AD.max, AD.max);
            else adj.s = Math.round(clampA(adj.s + d * AD.sStep, AD.sMin, AD.sMax) * 100) / 100;
            const res = S().setAccAdj(c.uid, adj);
            if (!res.ok) return toast(res.msg, 'warn');
            if (global.SFX) global.SFX.tap();
            paintAdj();
          };
        });
        const rs = root.querySelector('#adjReset');
        if (rs) rs.onclick = () => {
          S().resetAccAdj(c.uid);
          if (global.SFX) global.SFX.chime();
          paintAdj();
          toast('액세서리 위치·크기를 처음으로 되돌렸어요', 'good', 1800);
        };
      }
      /* 7차 패치 — 분기 진화 선택 (야돈 → 야도란/야도킹 등) */
      const doEvolveTo = async (toId) => {
        const plan = S().evoPlan(c);
        const opt = plan.options.find(o => o.to === Number(toId) && o.met);
        if (!opt) return toast('아직 조건을 채우지 못했어요', 'warn');
        const ok = await global.UI.confirmBox(
          `${Data.name(c.id)}이(가) ${opt.toName}(으)로 진화합니다.\n` +
          (opt.item ? `${opt.itemName} 1개를 사용합니다.\n` : '') +
          '계속할까요?', '진화!');
        if (!ok) return;
        const fromId = c.id;
        global.UI.closeModal();
        const res = await global.UI.playEvolveFx({
          fromId: fromId, toId: opt.to, shiny: c.shiny,
          apply: () => S().evolveTo(c, opt.to)
        });
        if (!res || !res.ok) return toast((res && res.msg) || '진화하지 못했어요', 'warn');
        toast(`축하합니다! ${res.toName}(으)로 진화했어요!`, 'good', 3000);
        global.UI.syncHud();
        Screens.box();
        global.UI.refreshHome();
        boxDetail(c.uid);
        global.UI.checkQuestToast();
      };
      root.querySelectorAll('[data-evo-to]').forEach((n) => {
        n.onclick = (e) => { e.stopPropagation(); doEvolveTo(n.dataset.evoTo); };
      });
      const evoBtn = root.querySelector('#bdEvolve');
      if (evoBtn && !evoBtn.disabled) {
        evoBtn.onclick = async () => {
          const plan = S().evoPlan(c);
          const best = plan.best;
          if (!best) return toast('아직 진화 조건을 채우지 못했어요', 'warn');
          const ok = await global.UI.confirmBox(
            `${Data.name(c.id)}이(가) ${best.toName}(으)로 진화합니다.\n` +
            (best.item ? `${best.itemName} 1개를 사용합니다.\n` : '') +
            '계속할까요?', '진화!');
          if (!ok) return;
          const fromId = c.id;
          global.UI.closeModal();
          const res = await global.UI.playEvolveFx({
            fromId: fromId, toId: best.to, shiny: c.shiny,
            apply: () => S().evolveNow(c)
          });
          if (!res || !res.ok) return toast((res && res.msg) || '진화하지 못했어요', 'warn');
          toast(`축하합니다! ${res.toName}(으)로 진화했어요!`, 'good', 3000);
          global.UI.syncHud();
          Screens.box();
          global.UI.refreshHome();
          boxDetail(uid);
          global.UI.checkQuestToast();
        };
      }
      /* 7차 패치 — ＋1 · ＋3 · ＋5 · 최대: 원하는 만큼 한 번에 강화 */
      let enhWant = 1;
      const enhQty = root.querySelector('#enhQty');
      const enhBtn0 = root.querySelector('#bdEnhance');
      const paintEnh = () => {
        const plan = S().enhancePlan(c, enhWant === 'max' ? 35 : enhWant);
        const sum = root.querySelector('#enhSum');
        const costEl = root.querySelector('#enhCost');
        const shownCost = plan.wantCost || plan.cost;
        if (sum) sum.textContent = plan.steps
          ? `★+${plan.wantToLevel || plan.toLevel} · 능력치 +${(plan.wantToLevel || plan.toLevel) * 4}%` + (plan.plenty ? '' : ` (보유 재료로 ${plan.steps}단계 가능)`)
          : `★+${plan.wantToLevel || plan.start} · 능력치 +${(plan.wantToLevel || plan.start) * 4}% (재료 부족)`;
        /* 10차 패치 — coin()은 <svg> HTML이라 textContent에 넣으면 코드가 그대로 보였다.
           innerHTML로 넣어 금색 코인 아이콘을 그대로 그린다.
           18차 패치 — 같은 포켓몬 재료 수와 보유 중복 마릿수를 함께 보여 준다. */
        if (costEl) costEl.innerHTML = `${coin()} ${(shownCost.coins || 0).toLocaleString('ko-KR')} · 🍬 ${(shownCost.candy || 0).toLocaleString('ko-KR')} · ✨ ${(shownCost.stardust || 0).toLocaleString('ko-KR')}` +
          (shownCost.mons ? ` · 🐾 ${plan.speciesName} ${shownCost.mons}마리 <em style="font-style:normal;color:${plan.haveMons >= shownCost.mons ? '#7dffb0' : '#ff9ab0'}">(보유 중복 ${plan.haveMons}마리)</em>` : '');
        if (enhBtn0) {
          enhBtn0.disabled = plan.steps <= 0;
          enhBtn0.classList.toggle('primary', plan.steps > 0);
          enhBtn0.classList.toggle('ghost', plan.steps <= 0);
          enhBtn0.textContent = plan.steps > 0
            ? `★ ${plan.steps}단계 강화${plan.steps > 1 ? ` (${plan.start}→${plan.toLevel})` : ''} · +${plan.toLevel * 4}%`
            : '재료 부족';
        }
        if (enhQty) enhQty.querySelectorAll('[data-enh]').forEach((b) => {
          const v = b.dataset.enh === 'max' ? 35 : Number(b.dataset.enh);
          b.classList.toggle('on', v === enhWant);
          b.setAttribute('aria-pressed', v === enhWant ? 'true' : 'false');
        });
      };
      if (enhQty) enhQty.querySelectorAll('[data-enh]').forEach((b) => {
        b.onclick = () => {
          enhWant = b.dataset.enh === 'max' ? 35 : Number(b.dataset.enh);
          if (global.SFX) global.SFX.tap();
          paintEnh();
        };
      });
      paintEnh();
      const enhBtn = root.querySelector('#bdEnhance');
      if (enhBtn && !enhBtn.disabled) {
        enhBtn.onclick = async () => {
          const plan = S().enhancePlan(c, enhWant === 'max' ? 35 : enhWant);
          if (!plan.steps) return toast('재료가 부족해요', 'warn');
          const fromLv = plan.start;
          const monLine = plan.cost.mons ? ` · 🐾 같은 종 ${plan.cost.mons}마리` : '';
          const ok = await global.UI.confirmBox(
            `${m.name}을(를) ★+${plan.start} → ★+${plan.toLevel} 까지 ${plan.steps}단계 강화할까요?\n` +
            `비용: ${plan.cost.coins}코인 · 🍬 ${plan.cost.candy} · ✨ ${plan.cost.stardust}${monLine}\n` +
            `능력치가 영구히 +${plan.toLevel * 4}%가 됩니다.` +
            (plan.cost.mons ? `\n(본인·파트너·즐겨찾기·이로치·SSS는 재료로 쓰지 않습니다)` : ''), '강화');
          if (!ok) return;
          const res = S().enhanceMany(c, plan.steps);
          if (!res.ok) return toast(res.msg, 'warn');
          global.UI.playEnhanceFx(root.querySelector('.detail-art'), res.level);
          toast(`★ 강화 성공! ${m.name} ★+${fromLv} → ★+${res.level} (${res.done}단계) · 능력치 +${res.level * 4}%`,
            'good', 2800);
          global.UI.syncHud();
          global.UI.closeModal();
          Screens.box();
          boxDetail(uid);
        };
      }
      const bmg = root.querySelector('#bdMega');
      if (bmg && !bmg.disabled) {
        bmg.onclick = async () => {
          const ok = await global.UI.confirmBox(
            `${m.name}을(를) 오늘의 메가 진화로 각성시킬까요?\n` +
            '하루에 1마리만 가능하며, 자정까지 공격·방어·스피드가 1.35배가 됩니다.', '메가 진화');
          if (!ok) return;
          if (!S().doMega(c)) { toast('오늘 메가 진화를 이미 사용했어요', 'warn'); return; }
          global.UI.closeModal();
          await global.UI.playMegaFx(c);
          toast(`✦ ${m.name} 메가 진화! 오늘 하루 강화됩니다.`, 'good', 3200);
          Screens.box();
          global.UI.refreshHome();
        };
      }
      const bp = root.querySelector('#bdPartner');
      if (bp) bp.onclick = () => {
        S().setPartner(uid);
        global.UI.closeModal();
        toast(`${m.name}이(가) 파트너가 되었어요!`, 'good');
        Screens.box(); global.UI.refreshHome();
      };
      root.querySelectorAll('[data-feed]').forEach(n => n.onclick = () => {
        /* 수량 선택 · 모두 먹이기 시트가 열린다 (6차 패치) */
        openCandySheet(uid, n.dataset.feed);
      });
      const br = root.querySelector('#bdRelease');
      if (br) br.onclick = async () => {
        const rw = S().releasePreview([c]);
        /* 12차 패치 — 이로치/SSS · 전설/환상 실수 방지 경고 (개별 놓아주기)
           경고창·확인창은 상세 시트를 대체해서 뜨므로, 취소하면 상세 시트를 다시 열어 준다 */
        if (!(await confirmReleaseWarnings([c]))) { boxDetail(uid); return; }
        const ok = await global.UI.confirmBox(
          `${m.name}을(를) 정말 놓아줄까요?\n` +
          `보상: 포켓몬 사탕 ${rw.candy} · 별의모래 ${rw.stardust}${c.fav ? '\n★ 즐겨찾기한 개체입니다.' : ''}\n` +
          '되돌릴 수 없습니다.', '놓아주기');
        if (!ok) { boxDetail(uid); return; }
        S().releaseMany([uid]);
        if (global.SFX) global.SFX.release();
        global.UI.closeModal(); Screens.box();
        global.UI.syncHud();
        toast('조용히 숲으로 돌아갔어요.', 'warn');
        global.UI.checkQuestToast();
      };
    }, { tall: true });
  }

  /** 육성 아이템 수량 선택 시트 — 수량 선택(－/＋ · +5 · +10 · 최대 · 직접 입력) + 모두 먹이기 */
  function openCandySheet(uid, id) {
    const c = S().findCreature(uid);
    const info = (GameData.CANDY || {})[id] || {};
    if (!c) return toast('친구를 찾을 수 없어요', 'warn');
    const own = S().itemCount(id);
    const useful = S().maxUsefulQty(c, id);
    const max = Math.min(own, useful);
    let qty = Math.min(max, 1);
    const lv0 = c.lv;
    const lvlType = !!info.level;
    const lim = lvlType ? 100 : (S().MAX_LV || 200);
    const per = info.exp || 0;

    const html = `<div class="sheet-grip"></div>
      <h3>${Data.itemName(id)} 먹이기</h3>
      <p class="sheet-sub">${Data.name(c.id)} · Lv.${c.lv} · ${info.desc || ''}</p>
      <div class="feed-sum" id="feedSum"></div>
      <div class="qty-row">
        <button class="qty-btn" data-q="-" aria-label="한 개 줄이기">−</button>
        <input id="qtyInput" class="qty-input" type="number" inputmode="numeric" min="1" max="${max}" value="${qty}" aria-label="먹일 수량">
        <button class="qty-btn" data-q="+" aria-label="한 개 늘리기">＋</button>
      </div>
      <div class="qty-quick">
        <button data-q="5">+5</button><button data-q="10">+10</button>
        <button data-q="max">최대 ${max}</button>
      </div>
      <div class="qty-note">보유 ${own}개 · Lv.${lim} 상한을 넘기지 않게 최대 <b>${max}</b>개까지 쓸 수 있어요 (남는 사탕은 보관)${lvlType ? ' · 이상한 사탕은 Lv.100부터 쓸 수 없어요' : ''}</div>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="feedGo" ${max ? '' : 'disabled'}>${qty}개 먹이기</button>
        <button class="btn ghost wide" id="feedAll" ${max ? '' : 'disabled'}>모두 먹이기 (${max}개)</button>
        <button class="btn ghost wide" id="feedClose">취소</button>
      </div>`;

    global.UI.modal(html, (root) => {
      const input = root.querySelector('#qtyInput');
      const sum = root.querySelector('#feedSum');
      const go = root.querySelector('#feedGo');
      const allBtn = root.querySelector('#feedAll');
      const sync = () => {
        qty = Math.max(0, Math.min(max, Math.floor(Number(qty) || 0)));
        if (input) input.value = String(qty);
        if (sum) {
          sum.innerHTML = lvlType
            ? `<b>Lv.${lv0}</b><span>→</span><b>Lv.${Math.min(lim, lv0 + qty)}</b><em>${qty ? `${qty}개 사용` : '수량을 골라 주세요'}</em>`
            : `<b>EXP +${(qty * per).toLocaleString('ko-KR')}</b><em>${qty}개 × ${per.toLocaleString('ko-KR')} · 낭비 없이 최대 ${useful}개까지</em>`;
        }
        if (go) { go.textContent = `${qty}개 먹이기`; go.disabled = qty <= 0; }
        if (allBtn) { allBtn.textContent = `모두 먹이기 (${max}개)`; allBtn.disabled = max <= 0; }
      };
      root.querySelectorAll('[data-q]').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.q;
          if (v === '-') qty = qty - 1;
          else if (v === '+') qty = qty + 1;
          else if (v === 'max') qty = max;
          else qty = qty + Number(v);
          if (global.SFX) global.SFX.tap();
          sync();
        };
      });
      if (input) input.oninput = () => { qty = Number(input.value); sync(); };

      const doFeed = (n) => {
        const res = S().useLevelItemMany(c, id, n);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) { if (res.levels) global.SFX.levelUp(res.levels); else global.SFX.heal(); }
        global.UI.FX.burstEl(root.querySelector('.feed-sum'), 'star', 16);
        const gain = res.levels ? `Lv.${res.lv} 달성!` : `경험치 +${res.gained}`;
        toast(`${Data.name(c.id)}에게 ${Data.itemName(id)} ${res.used}개! ${gain}`, 'good', 2600);
        global.UI.closeModal();
        Screens.box();
        global.UI.refreshHome();
        global.UI.syncHud();
        boxDetail(c.uid);
      };
      if (go) go.onclick = () => { if (qty > 0) doFeed(qty); };
      if (allBtn) allBtn.onclick = () => { if (max > 0) doFeed(max); };
      root.querySelector('#feedClose').onclick = () => global.UI.closeModal();
      sync();
    }, { tall: true });
  }

  /* ======================================================================
     가방 / 상점
     ====================================================================== */
  /** 7차 패치 — TSSR 아이템(왕관·이로치 캡슐·강화 코어)의 대상 포켓몬 선택 시트 */
  function openTssrPicker(id) {
    const info = S().tssrInfo(id);
    if (!info) return;
    if (S().itemCount(id) <= 0) return toast('아이템이 없어요', 'warn');
    const list = S().sortedBox('cp', S().allCreatures());
    const rows = list.map((c) => {
      const m = Data.mon(c.id);
      if (!m) return '';
      const g = S().grade(c.iv);
      const can = S().tssrUsable(id, c);
      const isP = S().s.partner && c.uid === S().s.partner.uid;
      return `<button type="button" class="rp-row ${can.ok ? '' : 'off'}" data-tp="${c.uid}" ${can.ok ? '' : 'disabled'}>
        <span class="rp-art">${global.UI.imgArt(Data.artIdFor(c), c.shiny, c.mega ? c.id : 0)}</span>
        <span class="rp-body">
          <span class="rp-n">${m.name}${isP ? '<em>파트너</em>' : ''}${c.shiny ? '<i class="rp-mega">✦</i>' : ''}</span>
          <span class="rp-s">Lv.${c.lv} · ${m.types.map(t => PType.ko(t)).join('/')}${c.enhance ? ` · ★+${c.enhance}` : ''}</span>
        </span>
        <span class="rp-eff ${can.ok ? 'super' : 'none'}" style="min-width:64px">IV ${g.total}${can.ok ? '' : ` · ${can.why}`}</span>
      </button>`;
    }).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>${info.icon} ${info.name} <span style="font-size:12px;color:var(--ink-mute)">×${S().itemCount(id)}</span></h3>
      <p class="sheet-sub">${info.desc}</p>
      <div class="rp-head"><b>대상 포켓몬 선택</b><span>CP 높은 순 · 쓸 수 없는 친구는 흐리게</span></div>
      <div class="rp-list">${rows || '<p class="sheet-sub">포켓몬이 없어요</p>'}</div>
      <button class="btn ghost wide" id="tpClose" style="margin-top:8px">취소</button>`;
    global.UI.modal(html, (root) => {
      root.querySelectorAll('[data-tp]').forEach((n) => {
        n.onclick = async () => {
          const c = S().findCreature(n.dataset.tp);
          if (!c) return;
          const ok = await global.UI.confirmBox(`${Data.name(c.id)}에게 ${info.name}을(를) 쓸까요?\n${info.desc}`, '사용');
          if (!ok) return;
          const res = id === 'tssr-crown' ? S().useTssrCrown(c.uid)
            : id === 'tssr-shiny-capsule' ? S().useShinyCapsule(c.uid)
            : S().useEnhanceCore(c.uid);
          if (!res.ok) return toast(res.msg || '사용하지 못했어요', 'warn');
          if (global.SFX) { if (id === 'tssr-enhance-core') global.SFX.enhance(); else global.SFX.chime(); }
          const msg = id === 'tssr-crown' ? `${res.name}의 개체값이 전부 31이 되었어요! (총합 186)`
            : id === 'tssr-shiny-capsule' ? `${res.name}이(가) 이로치가 되었어요! ✦`
            : `${res.name} ★+${res.from} → ★+${res.to} 강화!`;
          toast(`✨ ${msg}`, 'good', 3200);
          global.UI.closeModal();
          Screens.bag();
          global.UI.syncHud();
          global.UI.refreshHome();
        };
      });
      root.querySelector('#tpClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /* ---------------- 가방 아이콘 ---------------- */
  function itemIcon(id) {
    const candy = (GameData.CANDY || {})[id];
    if (candy) return candy.icon;
    if (GameData.BALLS && GameData.BALLS[id]) return GameData.BALLS[id].icon;
    if (id === 'poke-candy') return '🍬';
    if (id === 'stardust') return '✨';
    if (id === 'oran-berry') return '🍇';
    if (id === 'sitrus-berry') return '🍒';
    if (id === 'link-cable') return '🔗';
    if (id === 'evo-candy') return '🍬';
    if (GameData.EVO_STONES.indexOf(id) >= 0) return '💎';
    return '🎁';
  }

  /** 요일 할인이 적용된 상점 가격 */
  function dayPrice(id) {
    const base = GameData.shopPrice(id);
    return global.GameContent ? global.GameContent.shopPrice(base, id) : base;
  }

  /** 가방에서 팔 수 있는 아이템 목록 (6차 패치) */
  function sellableRows() {
    const bag = (S().s && S().s.bag) || {};
    const ids = Object.keys(bag).filter(id => bag[id] > 0 && S().sellPriceOf(id) > 0);
    ids.sort((a, b) => (S().sellPriceOf(b) * bag[b]) - (S().sellPriceOf(a) * bag[a]));
    /* 7차 패치 — 대기 중인 알도 판매 목록에 (등급별 수량) */
    const eggKinds = ['mythic', 'special'].filter(k => S().eggCount(k) > 0 && S().eggSellPrice(k) > 0);
    const eggRows = eggKinds.map((k) => {
      const n = S().eggCount(k);
      const unit = S().eggSellPrice(k);
      return `<div class="sell-row egg-sell-row">
        <div class="si-ico">${GX().eggArt(k)}</div>
        <div style="flex:1;min-width:0"><div class="si-name">${GX().EGGS[k].name} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
          <div class="si-desc">개당 ${unit}${coin()} · 전부 팔면 ${(unit * n).toLocaleString('ko-KR')}${coin()}</div></div>
        <button class="btn sm ghost" data-sellegg="${k}">판매</button>
      </div>`;
    }).join('');
    if (!ids.length && !eggRows) return '<p class="sheet-sub">팔 수 있는 아이템이 없어요.</p>';
    return ids.map((id) => {
      const n = bag[id];
      const unit = S().sellPriceOf(id);
      return `<div class="sell-row">
        <div class="si-ico">${itemIcon(id)}</div>
        <div style="flex:1;min-width:0"><div class="si-name">${Data.itemName(id)} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
          <div class="si-desc">개당 ${unit}${coin()} · 전부 팔면 ${(unit * n).toLocaleString('ko-KR')}${coin()}</div></div>
        <button class="btn sm ghost" data-sell="${id}">판매</button>
      </div>`;
    }).join('') + eggRows;
  }

  /** 7차 패치 — 대기 중인 알 수량 판매 시트 */
  function openEggSellSheet(kind) {
    const unit = S().eggSellPrice(kind);
    const own = S().eggCount(kind);
    const name = (GX().EGGS[kind] || {}).name || Data.itemName('egg-' + kind);
    if (!own || !unit) return toast('팔 알이 없어요', 'warn');
    let qty = 1;
    const html = `<div class="sheet-grip"></div>
      <h3>${name} 판매</h3>
      <p class="sheet-sub">개당 ${unit}${coin()} · 대기 중 ${own}개 · 부화장치에 들어간 알은 제외</p>
      <div class="qty-row">
        <button class="qty-btn" data-q="-" aria-label="한 개 줄이기">−</button>
        <input id="qtyInput" class="qty-input" type="number" inputmode="numeric" min="1" max="${own}" value="${qty}" aria-label="판매 수량">
        <button class="qty-btn" data-q="+" aria-label="한 개 늘리기">＋</button>
      </div>
      <div class="qty-quick"><button data-q="5">+5</button><button data-q="10">+10</button><button data-q="max">전부 (${own})</button></div>
      <div class="buy-sum" id="sellEggSum"></div>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="sellEggGo">판매</button>
        <button class="btn ghost wide" id="sellEggClose">취소</button>
      </div>`;
    global.UI.modal(html, (root) => {
      const input = root.querySelector('#qtyInput');
      const sum = root.querySelector('#sellEggSum');
      const go = root.querySelector('#sellEggGo');
      const sync = () => {
        qty = Math.max(0, Math.min(own, Math.floor(Number(qty) || 0)));
        if (input) input.value = String(qty);
        if (sum) sum.innerHTML = `<b>${qty}개</b><span>×</span>${unit}${coin()}<em>받을 코인 <b>${(qty * unit).toLocaleString('ko-KR')}${coin()}</b></em>`;
        if (go) go.disabled = qty <= 0;
      };
      root.querySelectorAll('[data-q]').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.q;
          if (v === '-') qty -= 1;
          else if (v === '+') qty += 1;
          else if (v === 'max') qty = own;
          else qty += Number(v);
          if (global.SFX) global.SFX.tap();
          sync();
        };
      });
      if (input) input.oninput = () => { qty = Number(input.value); sync(); };
      if (go) go.onclick = () => {
        if (qty <= 0) return;
        const res = S().sellEggs(kind, qty);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.coin && global.SFX.coin();
        toast(`${name} ${res.qty}개 판매! (+${res.total.toLocaleString('ko-KR')}코인)`, 'good', 2400);
        global.UI.closeModal();
        global.UI.syncHud();
        Screens.gacha();
      };
      root.querySelector('#sellEggClose').onclick = () => global.UI.closeModal();
      sync();
    }, { tall: true });
  }

  /** 상점 수량 구매 시트 (6차 패치 — 몇 개 살지 골라 한 번에) */
  function openShopBuySheet(id) {
    const unit = dayPrice(id);
    const coins = S().s.trainer.coins || 0;
    const max = Math.min(99, Math.floor(coins / unit));
    let qty = Math.min(Math.max(max, 0), 1);
    const html = `<div class="sheet-grip"></div>
      <h3>${Data.itemName(id)} 구매</h3>
      <p class="sheet-sub">개당 ${unit}${coin()} · 보유 코인 ${coins.toLocaleString('ko-KR')}${coin()} · 최대 ${max}개</p>
      <div class="qty-row">
        <button class="qty-btn" data-q="-" aria-label="한 개 줄이기">−</button>
        <input id="qtyInput" class="qty-input" type="number" inputmode="numeric" min="1" max="${max || 1}" value="${qty || 1}" aria-label="구매 수량">
        <button class="qty-btn" data-q="+" aria-label="한 개 늘리기">＋</button>
      </div>
      <div class="qty-quick"><button data-q="5">+5</button><button data-q="10">+10</button><button data-q="max">최대 ${max}</button></div>
      <div class="buy-sum" id="buySum"></div>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="buyGo" ${max ? '' : 'disabled'}>구매</button>
        <button class="btn ghost wide" id="buyClose">취소</button>
      </div>`;
    global.UI.modal(html, (root) => {
      const input = root.querySelector('#qtyInput');
      const sum = root.querySelector('#buySum');
      const go = root.querySelector('#buyGo');
      const sync = () => {
        qty = Math.max(0, Math.min(max, Math.floor(Number(qty) || 0)));
        if (input) input.value = String(qty);
        if (sum) sum.innerHTML = `<b>${qty}개</b><span>×</span>${unit}${coin()}<em>합계 <b>${(qty * unit).toLocaleString('ko-KR')}${coin()}</b></em>`;
        if (go) { go.textContent = `${qty}개 구매 (${(qty * unit).toLocaleString('ko-KR')}코인)`; go.disabled = qty <= 0; }
      };
      root.querySelectorAll('[data-q]').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.q;
          if (v === '-') qty -= 1;
          else if (v === '+') qty += 1;
          else if (v === 'max') qty = max;
          else qty += Number(v);
          if (global.SFX) global.SFX.tap();
          sync();
        };
      });
      if (input) input.oninput = () => { qty = Number(input.value); sync(); };
      if (go) go.onclick = () => {
        if (qty <= 0) return;
        const res = S().buyItem(id, qty);
        if (!res.ok) return toast(res.msg, 'bad');
        if (global.SFX) global.SFX.coin && global.SFX.coin();
        toast(`${Data.itemName(id)} ${res.qty}개 구매! (-${res.total.toLocaleString('ko-KR')}코인)`, 'good', 2400);
        global.UI.closeModal();
        global.UI.syncHud();
        Screens.bag();
        global.UI.checkQuestToast();
      };
      root.querySelector('#buyClose').onclick = () => global.UI.closeModal();
      sync();
    }, { tall: true });
  }

  /** 아이템 판매 시트 — 수량을 골라 코인으로 */
  function openSellSheet(id) {
    const unit = S().sellPriceOf(id);
    const own = S().itemCount(id);
    let qty = Math.min(own, 1);
    const html = `<div class="sheet-grip"></div>
      <h3>${Data.itemName(id)} 판매</h3>
      <p class="sheet-sub">개당 ${unit}${coin()} · 보유 ${own}개</p>
      <div class="qty-row">
        <button class="qty-btn" data-q="-" aria-label="한 개 줄이기">−</button>
        <input id="qtyInput" class="qty-input" type="number" inputmode="numeric" min="1" max="${own}" value="${qty}" aria-label="판매 수량">
        <button class="qty-btn" data-q="+" aria-label="한 개 늘리기">＋</button>
      </div>
      <div class="qty-quick"><button data-q="5">+5</button><button data-q="10">+10</button><button data-q="max">전부 (${own})</button></div>
      <div class="buy-sum" id="sellSum"></div>
      <div style="display:grid;gap:8px;margin-top:14px">
        <button class="btn primary wide" id="sellGo">판매</button>
        <button class="btn ghost wide" id="sellClose">취소</button>
      </div>`;
    global.UI.modal(html, (root) => {
      const input = root.querySelector('#qtyInput');
      const sum = root.querySelector('#sellSum');
      const go = root.querySelector('#sellGo');
      const sync = () => {
        qty = Math.max(0, Math.min(own, Math.floor(Number(qty) || 0)));
        if (input) input.value = String(qty);
        if (sum) sum.innerHTML = `<b>${qty}개</b><span>×</span>${unit}${coin()}<em>받을 코인 <b>${(qty * unit).toLocaleString('ko-KR')}${coin()}</b></em>`;
        if (go) go.disabled = qty <= 0;
      };
      root.querySelectorAll('[data-q]').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.q;
          if (v === '-') qty -= 1;
          else if (v === '+') qty += 1;
          else if (v === 'max') qty = own;
          else qty += Number(v);
          if (global.SFX) global.SFX.tap();
          sync();
        };
      });
      if (input) input.oninput = () => { qty = Number(input.value); sync(); };
      if (go) go.onclick = () => {
        if (qty <= 0) return;
        const res = S().sellItem(id, qty);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.coin && global.SFX.coin();
        toast(`${Data.itemName(id)} ${res.qty}개 판매! (+${res.total.toLocaleString('ko-KR')}코인)`, 'good', 2400);
        global.UI.closeModal();
        global.UI.syncHud();
        Screens.bag();
      };
      root.querySelector('#sellClose').onclick = () => global.UI.closeModal();
      sync();
    }, { tall: true });
  }

  Screens.bag = function () {
    clearTimers();
    const s = S().s;
    const el = document.getElementById('scr-bag');
    const c = s.partner;
    const evoCands = c ? (Data.mon(c.id).evo || []) : [];
    const ballIds = Object.keys(GameData.BALLS);
    const owned = Object.keys(s.bag).filter(k => s.bag[k] > 0);
    el.innerHTML = `<div class="wrap">
      <div class="sec-head"><div><h2>가방</h2><p>코인으로 아이템을 구매하세요.</p></div>
        <div class="idx" style="display:flex;align-items:center;gap:4px">${coin()} ${s.trainer.coins}</div></div>

      <div class="card" style="padding:14px">
        <h4 style="font-size:12px;letter-spacing:.08em;color:var(--ink-mute);margin-bottom:9px">포획 볼</h4>
        <div class="bag-grid">${ballIds.map(id => {
          const b = GameData.BALLS[id];
          const n = S().itemCount(id);
          return `<div class="item"><div class="i-ico">${b.icon}</div><div class="i-name">${b.name}</div><div class="i-count" style="color:${n ? '#fff' : 'var(--ink-mute)'}">×${n}</div></div>`;
        }).join('')}</div>
      </div>

      <div class="card" style="padding:14px;margin-top:10px">
        <h4 style="font-size:12px;letter-spacing:.08em;color:var(--ink-mute);margin-bottom:9px">육성 · 진화 아이템</h4>
        <div class="bag-grid">
          ${['rare-candy', 'exp-candy-s', 'exp-candy-m', 'exp-candy-l', 'poke-candy', 'stardust', 'oran-berry', 'sitrus-berry', 'link-cable', 'evo-candy'].concat(GameData.EVO_STONES).map(id => {
            const n = S().itemCount(id);
            const always = ['rare-candy', 'exp-candy-s', 'exp-candy-m', 'exp-candy-l', 'poke-candy', 'stardust', 'oran-berry', 'sitrus-berry', 'link-cable', 'evo-candy'].includes(id);
            if (!n && !always) return '';
            return `<div class="item"><div class="i-ico">${itemIcon(id)}</div>
              <div class="i-name">${Data.itemName(id)}</div><div class="i-count" style="color:${n ? '#fff' : 'var(--ink-mute)'}">×${n}</div></div>`;
          }).join('')}
        </div>
      </div>

      ${(() => {
        /* 7차 패치 — TSSR 궁극 아이템 (가방에서 바로 사용) */
        const ids = (GameData.TSSR_IDS || []).filter(id => S().itemCount(id) > 0);
        if (!ids.length) return '';
        const buff = S().shinyBuff();
        return `<div class="card tssr-bag" style="padding:14px;margin-top:10px">
          <h4 style="font-size:12px;letter-spacing:.08em;color:#ffb3d9;margin-bottom:9px">TSSR 궁극 아이템</h4>
          ${buff.left ? `<p class="tssr-buff">✦ 이로치 ×${buff.mul} 버프 진행 중 · ${Math.ceil(buff.left / 60000)}분 남음</p>` : ''}
          <div class="tssr-list">${ids.map((id) => {
            const info = S().tssrInfo(id);
            const n = S().itemCount(id);
            const needTarget = info && info.target === 'creature';
            return `<div class="row tssr-row">
              <div class="thumb" style="font-size:20px">${info ? info.icon : '✨'}</div>
              <div class="grow"><div class="r-title">${Data.itemName(id)} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
                <div class="r-sub">${info ? info.desc : ''}</div></div>
              <div class="r-right"><button class="btn sm primary" data-tssrbag="${id}">${needTarget ? '대상 선택' : '사용'}</button></div>
            </div>`;
          }).join('')}</div>
        </div>`;
      })()}

      ${c ? `<div class="card" style="padding:14px;margin-top:10px">
        <h4 style="font-size:12px;letter-spacing:.08em;color:var(--ink-mute);margin-bottom:9px">${Data.name(c.id)}에게 사탕 먹이기 (수량 선택)</h4>
        <div style="display:grid;gap:6px">${['rare-candy', 'exp-candy-s', 'exp-candy-m', 'exp-candy-l'].map(id => {
          const info = (GameData.CANDY || {})[id] || {};
          const n = S().itemCount(id);
          const cap = Math.min(n, S().maxUsefulQty(c, id));
          return `<button class="row ${cap ? '' : 'off'}" data-feedp="${id}" ${cap ? '' : 'disabled'}>
            <div class="thumb" style="font-size:20px">${info.icon || '🍬'}</div>
            <div class="grow"><div class="r-title">${Data.itemName(id)} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
            <div class="r-sub">Lv.${c.lv} · ${cap ? `최대 ${cap}개 사용 가능` : '지금은 쓸 수 없어요'}</div></div>
            <div class="r-right"><span class="chip" style="font-size:9.5px">수량 선택</span></div>
          </button>`;
        }).join('')}</div>
      </div>` : ''}

      ${c ? `<div class="card" style="padding:14px;margin-top:10px">
        <h4 style="font-size:12px;letter-spacing:.08em;color:var(--ink-mute);margin-bottom:9px">${Data.name(c.id)}의 진화</h4>
        ${evoCands.length ? `<div style="display:grid;gap:7px">${evoCands.map((e, i) => {
          const t = Data.mon(e.to);
          const needItem = S().evoItemOf(e) || null;
          const have = needItem ? S().itemCount(needItem) : 1;
          const cond = GameData.evoText(e);
          const ready = have > 0 && (e.tr === 'level-up' ? true : true);
          return `<div class="row">
            <div class="thumb">${global.UI.imgArt(e.to, false)}</div>
            <div class="grow"><div class="r-title">${t.name}</div><div class="r-sub">${cond}</div></div>
            <div class="r-right">
              ${needItem && !have ? `<button class="btn sm ghost" data-buyevo="${needItem}">${dayPrice(needItem)}${coin()}</button>` : ''}
              ${needItem && have ? `<button class="btn sm primary" data-useevo="${i}">사용</button>` : ''}
              ${!needItem ? `<span class="chip" style="font-size:9.5px">레벨업 시</span>` : ''}
            </div></div>`;
        }).join('')}</div>` : '<p class="sheet-sub">진화 정보가 없습니다.</p>'}
      </div>` : ''}

      <div class="sec-head" style="margin-top:18px"><div><h2 style="font-size:17px">상점</h2></div></div>
      <div>
        ${GameData.SHOP.map(it => {
          const price = dayPrice(it.id);
          const base = it.price;
          return `<div class="shop-row">
            <div class="si-ico">${it.icon}</div>
            <div style="flex:1;min-width:0"><div class="si-name">${Data.itemName(it.id)}${price < base ? ' <span class="sale-tag">할인</span>' : ''}</div><div class="si-desc">${it.desc}</div></div>
            <div class="si-price">${price}${coin()}</div>
            <button class="btn sm primary" data-shop="${it.id}" style="margin-left:8px">구매</button>
          </div>`;
        }).join('')}
        ${GameData.EVO_STONES.map(id => `<div class="shop-row">
          <div class="si-ico">💎</div>
          <div style="flex:1;min-width:0"><div class="si-name">${Data.itemName(id)}</div><div class="si-desc">진화의돌 · 보유 ${S().itemCount(id)}</div></div>
          <div class="si-price">${dayPrice(id)}${coin()}</div>
          <button class="btn sm primary" data-shop="${id}" style="margin-left:8px">구매</button>
        </div>`).join('')}
      </div>
      ${(() => {
        /* 20차 패치 — 🎄 크리스마스 액세서리 5종은 가챠와 여기 상점 두 곳에서 얻는다 */
        const G = GX();
        if (!G.ACC_XMAS_IDS || !G.ACC_XMAS_IDS.length) return '';
        return `<div class="sec-head" style="margin-top:14px"><div><h2 style="font-size:15px">🎄 크리스마스 액세서리</h2>
          <p>가챠에서도 나와요 · 중복 구매하면 강화 사탕으로 돌려받아요</p></div></div>
        <div>${G.ACC_XMAS_IDS.map((id) => {
          const a = G.ACC[id];
          const price = G.accShopPrice(id);
          const own = S().accCount(id);
          return `<div class="shop-row">
            <div class="si-ico acc-shop-ico">${a.svg}</div>
            <div style="flex:1;min-width:0"><div class="si-name">${a.name} <span class="chip" style="font-size:9px">${a.tier}</span></div><div class="si-desc">보유 ${own}개 · ${own ? '추가 구매 시 강화 사탕 환급' : '처음 구매'}</div></div>
            <div class="si-price">${price.toLocaleString('ko-KR')}${coin()}</div>
            <button class="btn sm primary" data-buyacc="${id}" style="margin-left:8px">구매</button>
          </div>`;
        }).join('')}</div>`;
      })()}
      <p class="hint">진화의돌은 체육관·레이드 보상으로도 얻을 수 있어요.<br>구매 버튼을 누르면 <b>수량을 골라 한 번에</b> 살 수 있어요.</p>

      <div class="sec-head" style="margin-top:18px"><div><h2 style="font-size:17px">아이템 판매</h2>
        <p>남는 몬스터볼·회복약·사탕을 코인으로 바꿔요.</p></div></div>
      <div class="sell-list">
        ${sellableRows()}
      </div>
      ${(() => {
        /* 10차 패치 — 안 쓰는 액세서리도 여기서 바로 팔 수 있다 */
        const sellable = S().accSellable();
        if (!sellable.length) return '';
        const free = sellable.reduce((a, x) => a + x.free, 0);
        const coins = sellable.reduce((a, x) => a + x.free * x.unit, 0);
        return `<div class="sell-row acc-sell-row" id="bagAccSellRow">
          <div class="si-ico acc-si">🎀</div>
          <div style="flex:1;min-width:0">
            <div class="si-name">여분 액세서리 <span style="font-size:11px;color:var(--ink-mute)">${free}개</span></div>
            <div class="si-desc">미장착 여분만 판매 · 전부 팔면 ${coins.toLocaleString('ko-KR')}${coin()}</div>
          </div>
          <button class="btn sm ghost" id="bagAccSellBtn">판매</button>
        </div>`;
      })()}
      <p class="hint">판매가: 몬스터볼 6 · 슈퍼볼 18 · 하이퍼볼 40 · 나무열매 4/11 · 사탕류 15~130 · 진화의돌 60 · 스페셜 알 500 · 신화의 알 1,200${coin()}</p>
    </div>`;

    el.querySelectorAll('[data-shop]').forEach(n => n.onclick = () => openShopBuySheet(n.dataset.shop));
    /* 20차 패치 — 크리스마스 액세서리 상점 구매 */
    el.querySelectorAll('[data-buyacc]').forEach(n => n.onclick = async () => {
      const id = n.dataset.buyacc;
      const G = GX();
      const a = G.ACC[id];
      if (!a) return;
      const price = G.accShopPrice(id);
      const own = S().accCount(id);
      const ok = await global.UI.confirmBox(
        `🎄 ${a.name}을(를) ${price.toLocaleString('ko-KR')}코인에 구매할까요?\n` +
        (own ? `이미 ${own}개 보유 중이라 새 개수를 더하고, 강화 사탕 ${G.ACC_CANDY[a.tier] || 2}개를 함께 받아요.` : '가방의 액세서리에서 포켓몬에게 착용시킬 수 있어요.'), '구매');
      if (!ok) return;
      if (!S().spend(price)) return toast('코인이 부족해요', 'bad');
      const res = S().addAcc(id);
      if (S().questAdd) S().questAdd('shop', 1);
      global.UI.syncHud();
      if (global.SFX) global.SFX.chime();
      if (res && res.dup) toast(`${a.name} 중복 — ${res.candy}사탕으로 돌려받았어요`, 'good', 2600);
      else toast(`🎄 ${a.name} 획득! 가방에서 착용할 수 있어요`, 'good', 2600);
      Screens.bag();
    });
    el.querySelectorAll('[data-sell]').forEach(n => n.onclick = () => openSellSheet(n.dataset.sell));
    el.querySelectorAll('[data-sellegg]').forEach(n => n.onclick = () => openEggSellSheet(n.dataset.sellegg));
    const accSellBtn = el.querySelector('#bagAccSellBtn');
    if (accSellBtn) accSellBtn.onclick = () => openAccSellSheet();
    el.querySelectorAll('[data-tssrbag]').forEach(n => n.onclick = async () => {
      const id = n.dataset.tssrbag;
      const info = S().tssrInfo(id);
      if (!info) return;
      if (info.target === 'none') {
        const ok = await global.UI.confirmBox(`${info.name}을(를) 사용할까요?\n${info.desc}`, '사용');
        if (!ok) return;
        const res = S().useShinyCharm(id);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.chime();
        toast(`✦ 이로치 ${res.mul}배 버프! ${res.hours}시간 동안 적용돼요`, 'good', 3200);
        global.UI.syncHud();
        Screens.bag();
        return;
      }
      openTssrPicker(id);
    });
    el.querySelectorAll('[data-feedp]').forEach(n => n.onclick = () => {
      if (!c) return toast('파트너가 없어요', 'warn');
      openCandySheet(c.uid, n.dataset.feedp);
    });
    el.querySelectorAll('[data-buyevo]').forEach(n => n.onclick = async () => {
      const id = n.dataset.buyevo;
      const price = dayPrice(id);
      if (!(await global.UI.confirmBox(`${Data.itemName(id)}을(를) ${price}코인에 구매할까요?`, '구매'))) return;
      if (S().spend(price)) { S().addItem(id, 1); S().questAdd('shop', 1); toast('구매 완료', 'good'); Screens.bag(); }
      else toast('코인이 부족해요', 'bad');
    });
    el.querySelectorAll('[data-useevo]').forEach(n => n.onclick = async () => {
      const e = evoCands[+n.dataset.useevo];
      const needItem = S().evoItemOf(e) || 'evo-candy';
      const target = Data.mon(e.to);
      if (!(await global.UI.confirmBox(`${Data.itemName(needItem)}을(를) 사용해 ${Data.name(c.id)}을(를) ${target.name}(으)로 진화시킬까요?`, '진화'))) return;
      const fromId = c.id;
      const res = await global.UI.playEvolveFx({
        fromId: fromId, toId: e.to, shiny: c.shiny,
        apply: () => {
          if (!S().consume(needItem, 1)) return { ok: false, msg: '아이템이 부족해요' };
          const ev = S().evoItemFor(c, needItem) || e;
          if (!S().applyEvolution(c, ev)) return { ok: false, msg: '진화하지 못했어요' };
          S().caught(c.id);
          S().s.stats.evolutions = (S().s.stats.evolutions || 0) + 1;
          S().questAdd('evolve', 1);
          S().save();
          return { ok: true, to: c.id, toName: Data.name(c.id) };
        }
      });
      if (!res || !res.ok) return toast((res && res.msg) || '진화하지 못했어요', 'bad');
      toast(`축하합니다! ${target.name}(으)로 진화했어요!`, 'good', 3200);
      global.UI.syncHud();
      Screens.bag(); global.UI.refreshHome();
    });
  };

  /* ======================================================================
     요일 이벤트 · 일일 퀘스트 · 월간 출석부 (시트)
     ====================================================================== */
  function rewardText(rw, plain) {
    if (!rw) return '';
    /* 20차 패치 — 같은 아이템이 여러 번 들어가도(예: 기본 사탕 + 마일스톤 사탕) 하나로 합쳐 보여 준다 */
    const merged = [];
    (rw.items || []).forEach((pair) => {
      if (!pair) return;
      const hit = merged.find(x => x[0] === pair[0]);
      if (hit) hit[1] += pair[1] || 0;
      else merged.push([pair[0], pair[1] || 0]);
    });
    const items = merged.map((pair) => `${itemIcon(pair[0])} ${Data.itemName(pair[0])}×${pair[1]}`);
    const extra = rw.tickets ? [`🎟️ 가챠 티켓×${rw.tickets}`] : [];
    return [`${plain ? '코인' : coin()} ${rw.coins}`, ...items, ...extra].join(' · ');
  }

  Screens.openDayEvent = function () {
    const ev = S().dayEvent();
    const week = GameContent.WEEK.map((w) => `
      <div class="dw-row ${w.wd === ev.wd ? 'on' : ''}">
        <span class="dw-d">${w.day.slice(0, 1)}</span>
        <span class="dw-i">${w.icon}</span>
        <span class="dw-t">${w.title}</span>
      </div>`).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>${ev.icon === 'coin' ? coin(18) : ev.icon} 오늘의 요일 이벤트</h3>
      <p class="sheet-sub">매일 자정(KST)에 요일 보너스가 바뀝니다.</p>
      <div class="day-sheet">
        <div class="ds-day">${ev.day}</div>
        <div class="ds-title">${ev.title}</div>
        <ul class="ds-lines">${ev.lines.map(l => `<li>${l}</li>`).join('')}</ul>
      </div>
      <h4 style="margin:14px 0 6px;font-size:13px">월~일 7일 로테이션</h4>
      <div class="day-week">${week}</div>
      <button class="btn ghost wide" id="dayClose" style="margin-top:14px">확인</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#dayClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  };

  Screens.openQuests = function () {
    const q = S().ensureQuests();
    const ready = S().questReady();
    global.__questSeen = ready;
    if (global.UI && global.UI.syncHud) global.UI.syncHud();
    const rows = q.items.map((it, i) => {
      const d = GameContent.QUEST_DIFF[it.diff];
      const done = it.prog >= it.need;
      const pct = Math.min(100, it.prog / it.need * 100);
      const btn = it.claimed ? '<button class="btn sm ghost" disabled>수령 완료</button>'
        : done ? `<button class="btn sm primary" data-qclaim="${i}">보상 받기</button>`
        : '<button class="btn sm ghost" disabled>진행 중</button>';
      return `<div class="q-row ${it.claimed ? 'claimed' : ''}">
        <div class="q-top">
          <span class="q-diff" style="color:${d.color};border-color:${d.color}66">${d.ko}</span>
          <b class="q-title">${it.title}</b>
          <span class="q-prog">${it.prog}/${it.need}</span>
        </div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="q-bot"><span class="q-rw">${rewardText(it.reward)}</span>${btn}</div>
      </div>`;
    }).join('');
    const allClaimed = q.items.every(it => it.claimed);
    const allClear = GameContent.QUEST_ALLCLEAR;
    const html = `<div class="sheet-grip"></div>
      <h3>📋 일일 퀘스트</h3>
      <p class="sheet-sub">${q.date} · 매일 00:00(KST)에 새로 생성됩니다${ready ? ` · 받을 보상 <b style="color:#7dffb0">${ready}</b>개` : ''}</p>
      <div class="q-list">${rows}</div>
      <div class="q-allclear ${q.allBonus ? 'done' : allClaimed ? 'ready' : ''}">
        <div class="qa-top"><b>🏆 올클리어 보너스</b><span>${q.allBonus ? '수령 완료' : allClaimed ? '받을 수 있어요' : `${q.items.length}개 퀘스트 보상을 모두 받으면 열려요`}</span></div>
        <div class="qa-rw">${rewardText(allClear)}</div>
        <button class="btn ${allClaimed && !q.allBonus ? 'primary' : 'ghost'} wide" id="qAll" ${allClaimed && !q.allBonus ? '' : 'disabled'}>${q.allBonus ? '올클리어 보상 수령 완료' : '올클리어 보상 받기'}</button>
      </div>
      <button class="btn ghost wide" id="qClose" style="margin-top:10px">닫기</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#qClose').onclick = () => global.UI.closeModal();
      root.querySelectorAll('[data-qclaim]').forEach(n => n.onclick = () => {
        const res = S().questClaim(+n.dataset.qclaim);
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.questDone();
        global.UI.FX.burstEl(n, 'star', 14);
        toast(`퀘스트 보상 획득! ${rewardText(res.reward, true)}`, 'good', 2600);
        global.UI.syncHud();
        global.UI.closeModal();
        Screens.openQuests();
        global.UI.refreshHome();
      });
      const all = root.querySelector('#qAll');
      if (all && !all.disabled) all.onclick = () => {
        const res = S().questAllClaim();
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.questDone();
        global.UI.FX.burstEl(all, 'star', 24);
        toast(`🏆 올클리어! ${rewardText(res.reward, true)}`, 'good', 3200);
        global.UI.syncHud();
        global.UI.closeModal();
        Screens.openQuests();
        global.UI.refreshHome();
      };
    }, { tall: true });
  };

  Screens.openAttendance = function () {
    const info = S().attendInfo();
    const M = GameContent.monthInfo(info.mi);
    const table = GameContent.attendTable(info.mi);
    const legendName = Data.name(M.legend);
    const cells = table.map((r) => {
      const claimed = r.day <= info.n;
      const today = info.can && r.day === info.day;
      let ico;
      if (r.day === 28) ico = `<span class="ac-art">${global.UI.imgArt(M.legend, false)}</span>`;
      else if (r.milestone) ico = '<span class="ac-e">🎁</span>';
      else ico = `<span class="ac-e">${r.items.length ? itemIcon(r.items[0][0]) : '${coin()}'}</span>`;
      return `<div class="att-cell ${claimed ? 'on' : ''} ${today ? 'today' : ''} ${r.milestone ? 'ms' : ''} ${r.day === 28 ? 'final' : ''}" data-attday="${r.day}">
        <span class="ac-d">${r.day}</span>${ico}${claimed ? '<span class="ac-ck">✓</span>' : ''}
      </div>`;
    }).join('');
    const rw = GameContent.attendReward(info.mi, info.day);
    const html = `<div class="sheet-grip"></div>
      <h3>📅 ${info.mi + 1}월 출석부 <span class="att-theme">${M.theme}의 달</span></h3>
      <p class="sheet-sub">${info.n}/28일 · 하루 1회, 7·14·21일 마일스톤 · 28일 완주 보상</p>
      <div class="att-grid">${cells}</div>
      <div class="att-final">
        <div class="af-art">${global.UI.imgArt(M.legend, false)}</div>
        <div class="af-body"><b>28일 완주 · ${legendName}</b>
          <span>대단한 특훈 왕관 ×1 · ${Data.itemName(M.bonus[0])} ×${M.bonus[1]} · 경험치사탕 L ×2 · 별의모래 200</span></div>
      </div>
      <div class="att-today">
        <b>${info.monthDone ? '이번 달 완주!' : info.can ? `${info.day}일차 보상` : '오늘 출석 완료'}</b>
        <span>${info.monthDone ? '다음 달에 새 출석부가 열립니다' : rewardText(rw)}</span>
      </div>
      <button class="btn ${info.can ? 'primary' : 'ghost'} wide" id="attClaim" ${info.can ? '' : 'disabled'} style="margin-top:10px">${info.can ? `${info.day}일차 출석하고 보상 받기` : info.monthDone ? '이번 달 완주' : '오늘 출석 완료 ✓'}</button>
      <button class="btn ghost wide" id="attClose" style="margin-top:8px">닫기</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#attClose').onclick = () => global.UI.closeModal();
      const btn = root.querySelector('#attClaim');
      if (btn && !btn.disabled) btn.onclick = () => {
        const res = S().attendClaim();
        if (!res.ok) return toast(res.msg, 'warn');
        if (global.SFX) global.SFX.attend();
        global.UI.FX.burstEl(btn, 'star', 20);
        const got = res.creature ? ` · ${Data.name(res.creature.id)} 획득!` : '';
        toast(`${res.day}일차 출석! ${rewardText(res.reward, true)}${got}`, 'good', 3200);
        global.UI.syncHud();
        global.UI.closeModal();
        Screens.openAttendance();
        global.UI.refreshHome();
      };
    }, { tall: true });
  };

  /* ======================================================================
     3차 패치 — 종합 가챠 · 알 부화장치 · 액세서리
     ====================================================================== */
  const GX = () => global.Gacha;

  /** 배틀 1승 → 부화 중인 알 남은 시간 1~2분 단축 */
  function eggBoostOnWin() {
    try {
      const got = S().boostEggs();
      if (!got || !got.length) return;
      const txt = got.map(g => `${GX().EGGS[g.kind].name} -${g.minutes}분`).join(' · ');
      toast(`🥚 승리 보너스! 부화 시간 단축 — ${txt}`, 'good', 2600);
    } catch (e) { /* 무시 */ }
  }

  function accEntryHtml(entry) {
    if (entry.kind === 'egg') return GX().eggArt(GX().eggKindOf(entry.id));
    if (entry.kind === 'acc') {
      const a = GX().ACC[entry.id];
      return `<span class="gx-acc-art">${a && a.svg ? a.svg : '<i class="ac-aura-chip"></i>'}</span>`;
    }
    const id = entry.itemId || entry.id;
    return `<span class="gx-item-art">${itemIcon(id)}</span>`;
  }

  function accEntryNote(entry) {
    if (entry.kind === 'egg') return '알 보관함으로';
    if (entry.kind === 'acc') {
      return entry.dup
        ? `중복 → 강화 사탕 +${entry.candy}`
        : '새 액세서리!';
    }
    const n = entry.n || 1;
    return n > 1 ? `${entry.name} ×${n}` : entry.name;
  }

  /** 뽑기 연출 → 결과 카드 (닫을 때까지 대기) · 결과창에서 바로 '다시 뽑기' */
  function playGachaFx(results, times) {
    const G = GX();
    const bestOf = (list) => {
      const b = (list || []).slice().sort((a, c) => (G.ORDER[c.rarity] || 0) - (G.ORDER[a.rarity] || 0))[0];
      return b ? b.rarity : 'R';
    };
    const timesLabel = (t) => (t === 100 ? '100연차' : t === 10 ? '10연차' : '1회');
    const cur = { results: results.slice(), times: times };
    const top0 = bestOf(cur.results);
    const layer = document.createElement('div');
    layer.className = 'gx-layer';
    layer.innerHTML = `<div class="gx-pull" data-best="${top0}">
      <div class="gx-halo"></div>
      <div class="gx-capsule"><i class="gx-cl"></i><i class="gx-cr"></i><b class="gx-band"></b></div>
      <div class="gx-burst rarity-${top0}"></div>
      <div class="gx-flash rarity-${top0}"></div>
      <div class="gx-open-label">캡슐 오픈!</div>
    </div>`;
    document.body.appendChild(layer);
    if (global.SFX) global.SFX.capsule();
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    return (async () => {
      await wait(1000);
      layer.querySelector('.gx-pull').classList.add('open');
      if (global.SFX) global.SFX.reveal(top0);
      global.UI.FX.burstEl(layer.querySelector('.gx-capsule'), 'star', top0 === 'TSSR' ? 52 : top0 === 'SSR' ? 40 : top0 === 'SR' ? 26 : 16);
      await wait(top0 === 'TSSR' ? 1000 : top0 === 'SSR' ? 780 : 560);

      let done = null;

      /** 결과 시트를 (다시) 그린다 — 다시 뽑으면 이 함수로 새 결과를 즉시 표시한다 */
      const drawSheet = () => {
        const list = cur.results;
        const t = cur.times;
        const big = t >= 100;
        const top = bestOf(list);
        const counts = { R: 0, SR: 0, SSR: 0, TSSR: 0 };
        list.forEach((r) => { counts[r.rarity] = (counts[r.rarity] || 0) + 1; });
        const cardOf = (r) => `<div class="gx-card rarity-${r.rarity} ${r.pity ? 'pity' : ''} ${r.guaranteed ? 'gtd' : ''}">
          <span class="gx-r">${r.rarity}</span>
          ${r.pity ? '<span class="gx-tag pity">천장</span>' : ''}${r.guaranteed && !r.pity ? '<span class="gx-tag gtd">확정</span>' : ''}
          <div class="gx-card-art">${accEntryHtml(r)}</div>
          <div class="gx-card-n">${r.name}</div>
          <div class="gx-card-sub">${accEntryNote(r)}</div>
        </div>`;
        const RANK = { TSSR: 3, SSR: 2, SR: 1, R: 0 };
        const hot = list.filter(r => r.rarity !== 'R').slice().sort((a, b) => (RANK[b.rarity] || 0) - (RANK[a.rarity] || 0));
        const showList = big ? hot.slice(0, 30) : list;
        const cards = showList.map(cardOf).join('');
        const sumHtml = big ? `<div class="g100-sum">
            ${counts.TSSR ? `<div class="g100-tile tssr"><b>TSSR</b><span>${counts.TSSR}</span></div>` : ''}
            <div class="g100-tile ssr"><b>SSR</b><span>${counts.SSR}</span></div>
            <div class="g100-tile sr"><b>SR</b><span>${counts.SR}</span></div>
            <div class="g100-tile r"><b>R</b><span>${counts.R}</span></div>
            <div class="g100-note">100연차 결과 · ${counts.TSSR ? `TSSR ${counts.TSSR} · ` : ''}SSR ${counts.SSR} · SR ${counts.SR} · R ${counts.R}${hot.length > 30 ? ` · SR 이상 ${hot.length - 30}개 더` : ''}</div>
          </div>` : '';
        const st = S().gachaState();
        const can = S().canPull(t);
        const cost = S().gachaCost(t);
        const payTxt = cost.ticketHave >= cost.tickets ? `🎟️ ${cost.tickets}장` : `${cost.coins.toLocaleString('ko-KR')}${coin()}`;
        layer.innerHTML = `<div class="gx-sheet${big ? ' gx-sheet-100' : ''}">
          <div class="gx-sheet-head"><h3>${big ? '100연차 결과' : t === 10 ? '10연차 결과' : '가챠 결과'}</h3>
            <span class="gx-best rarity-${top}">최고 등급 ${top}</span></div>
          <div class="gx-sheet-meta"><span class="gx-ticket">🎟️ ${st.tickets}</span><span class="gx-pity-mini">천장까지 ${st.left}회</span></div>
          ${sumHtml}
          <div class="gx-grid ${big ? 'hundred' : t === 10 ? 'ten' : 'one'}">${cards || '<p class="sheet-sub" style="margin:10px">이번에는 R 등급만 나왔어요. 천장까지 조금 더!</p>'}</div>
          <div class="gx-actions">
            <button class="btn ghost" id="gxOkay">확인</button>
            <button class="btn primary" id="gxAgain" ${can.ok ? '' : 'disabled'}
              aria-label="${timesLabel(t)} 다시 뽑기${can.ok ? '' : ' · 코인 부족'}">${timesLabel(t)} 다시 뽑기</button>
          </div>
          <p class="gx-again-note ${can.ok ? '' : 'off'}">${can.ok
            ? `다음 뽑기 ${payTxt} · 보유 ${coin()} ${(cost.have || 0).toLocaleString('ko-KR')}`
            : `코인이나 가챠 티켓이 부족해 다시 뽑을 수 없어요 (필요 ${payTxt})`}</p>
        </div>`;
        const okay = layer.querySelector('#gxOkay');
        if (okay) okay.onclick = () => { layer.remove(); if (done) done(true); };
        const again = layer.querySelector('#gxAgain');
        if (again && !again.disabled) again.onclick = () => reroll();
        layer.onclick = (e) => { if (e.target === layer) { layer.remove(); if (done) done(true); } };
        const grid = layer.querySelector('.gx-grid');
        if (grid) global.UI.FX.burstEl(grid, 'spark', 14);
      };

      /** 같은 연차로 곧바로 다시 뽑기 — 결과 시트·코인·티켓·천장이 즉시 갱신된다 */
      const reroll = () => {
        const t = cur.times;
        const can = S().canPull(t);
        if (!can.ok) return toast('코인이나 가챠 티켓이 부족해요', 'warn');
        const res = S().pullGacha(t);
        if (!res.ok) return toast(res.msg || '뽑지 못했어요', 'warn');
        cur.results = res.results;
        global.UI.syncHud();
        if (global.SFX) global.SFX.reveal(bestOf(res.results));
        drawSheet();
        toast(`${timesLabel(t)} 다시 완료! (천장까지 ${S().gachaState().left}회)`, 'good', 1800);
        global.UI.checkQuestToast();
      };

      drawSheet();
      return new Promise((resolve) => { done = resolve; });
    })();
  }

  async function gachaPull(n) {
    const times = n === 100 ? 100 : (n === 10 ? 10 : 1);
    const cost = S().gachaCost(times);
    const can = S().canPull(times);
    if (!can.ok) {
      if (can.cost.ticketHave > 0) return toast('코인이나 가챠 티켓이 부족해요', 'warn');
      return toast(`코인이 부족해요 — ${times === 1 ? cost.coins : times + '연차 ' + cost.coins.toLocaleString('ko-KR')}코인 필요`, 'warn');
    }
    const pays = cost.ticketHave >= cost.tickets ? `가챠 티켓 ${cost.tickets}장` : `${cost.coins.toLocaleString('ko-KR')}코인`;
    if (times >= 10) {
      const off = S().dayEff().gachaOff || 0;
      const ok = await global.UI.confirmBox(
        `${times}연차 가챠를 돌릴까요?\n${pays}을 사용합니다. (${times === 100 ? '20%' : '10%'} 할인${off > 0 ? ` + 일요일 ${Math.round(off * 100)}% 추가 할인` : ''})\n` +
        (times === 100 ? `천장 ${Math.floor(100 / GX().PITY)}회 확정 · 결과는 요약으로 보여드려요.` : 'SR 이상 1개 확정 · 30회 천장 카운트도 함께 올라갑니다.'), `${times}연차`);
      if (!ok) return;
    }
    const res = S().pullGacha(times);
    if (!res.ok) return toast(res.msg || '뽑지 못했어요', 'warn');
    global.UI.syncHud();
    await playGachaFx(res.results, n);
    Screens.gacha();
    global.UI.syncHud();
  }

  /* ======================================================================
     17차 패치 — 'TSSR 나올 때까지 100연차' 자동 연속 뽑기
       · 100연차를 TSSR 등급이 1개라도 나올 때까지 반복한다.
       · TSSR이 나오거나 코인·티켓이 바닥나거나 [중지]를 누르면 바로 멈춘다.
       · 실제 뽑기는 State.pullGacha(100) 그대로 — 결과 지급·천장·퀘스트가 동일하다.
     ====================================================================== */
  async function tssrChaseFlow() {
    const G = GX();
    const cost = S().gachaCost(100);
    const can = S().canPull(100);
    if (!can.ok) {
      return toast(`코인이나 가챠 티켓이 부족해요 — 100연차 ${cost.coins.toLocaleString('ko-KR')}코인 필요`, 'warn');
    }
    /* 100연차 1회에 TSSR이 하나라도 나올 확률 1-(1-p)^100 ≈ 4.9% → 평균 약 20회 */
    const pOne = 1 - Math.pow(1 - G.RARITY_RATE.TSSR, 100);
    const expRuns = Math.max(1, Math.round(1 / pOne));
    const ok = await global.UI.confirmBox(
      `TSSR이 나올 때까지 100연차를 자동으로 반복합니다.\n\n` +
      `· 1회 ${cost.coins.toLocaleString('ko-KR')}코인 (또는 가챠 티켓 100장)\n` +
      `· TSSR이 1개라도 나오면 즉시 멈춥니다\n` +
      `· 평균 약 ${expRuns}회(약 ${(expRuns * cost.coins).toLocaleString('ko-KR')}코인)지만 운에 따라 더 들 수 있어요\n` +
      `· 코인·티켓이 부족해지면 자동으로 멈춥니다\n\n진행 중에도 [중지] 버튼으로 바로 멈출 수 있어요.`, 'TSSR 자동 100연차');
    if (!ok) return;

    const st = { runs: 0, pulls: 0, coins: 0, tickets: 0, tssr: [], ssr: [], sr: [], found: false, stopped: false };
    const layer = document.createElement('div');
    layer.className = 'gx-layer tc-layer';
    layer.innerHTML = `<div class="tc-sheet">
      <div class="tc-head"><h3>TSSR 나올 때까지 100연차</h3></div>
      <div class="tc-count" data-tc-runs>0회</div>
      <div class="tc-bar"><i data-tc-bar style="width:0%"></i></div>
      <div class="tc-stats" data-tc-stats></div>
      <p class="tc-note">100연차는 20% 할인 · 천장 ${Math.floor(100 / G.PITY)}회 확정 · TSSR은 천장에 없음</p>
      <button class="btn ghost wide" id="tcStop" style="margin-top:10px">중지</button>
    </div>`;
    document.body.appendChild(layer);
    const runsEl = layer.querySelector('[data-tc-runs]');
    const barEl = layer.querySelector('[data-tc-bar]');
    const statsEl = layer.querySelector('[data-tc-stats]');
    const stopBtn = layer.querySelector('#tcStop');
    if (stopBtn) stopBtn.onclick = () => { st.stopped = true; stopBtn.disabled = true; stopBtn.textContent = '멈추는 중…'; };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const paint = () => {
      if (runsEl) runsEl.textContent = `${st.runs}회 (${st.pulls.toLocaleString('ko-KR')}뽑기)`;
      if (barEl) {
        const pct = Math.min(100, Math.round(st.runs / expRuns * 100));
        barEl.style.width = pct + '%';
      }
      if (statsEl) {
        const spent = [`${st.coins.toLocaleString('ko-KR')}코인`].concat(st.tickets ? [`티켓 ${st.tickets}장`] : []);
        statsEl.innerHTML = `<div class="tc-row"><b>소모</b><span>${spent.join(' + ')}</span></div>` +
          `<div class="tc-row"><b>TSSR</b><span class="tc-tssr">${st.tssr.length}개</span></div>` +
          `<div class="tc-row"><b>SSR</b><span>${st.ssr.length}개</span></div>` +
          `<div class="tc-row"><b>SR</b><span>${st.sr.length}개</span></div>`;
      }
    };
    paint();
    let guard = 0;
    while (guard++ < 500) {
      if (st.stopped) break;
      const c = S().canPull(100);
      if (!c.ok) break;
      const res = S().pullGacha(100);
      if (!res.ok) break;
      st.runs += 1;
      st.pulls += 100;
      if (res.paid === 'ticket') st.tickets += 100;
      else st.coins += res.cost;
      (res.results || []).forEach((r) => {
        if (r.rarity === 'TSSR') st.tssr.push(r);
        else if (r.rarity === 'SSR') st.ssr.push(r);
        else if (r.rarity === 'SR') st.sr.push(r);
      });
      global.UI.syncHud();
      if (st.tssr.length) { st.found = true; paint(); break; }
      paint();
      await wait(240);
    }
    if (global.SFX) global.SFX.reveal(st.tssr.length ? 'TSSR' : 'SSR');
    global.UI.syncHud();
    global.UI.checkQuestToast();

    /* 18차 패치 — 자동 100연차 완료 화면을 일반 100연차 결과창과 같은 카드/타일/배치로 통일.
       총 횟수·소모 재화 요약 + 획득한 TSSR/SSR/SR 을 일반 100연차와 똑같은 gx-card 그리드로 보여 준다. */
    const stopWhy = st.found ? 'TSSR 등장!' : (st.stopped ? '사용자가 중지했어요' : '코인·가챠 티켓이 부족해 멈췄어요');
    const spentTxt = [`${st.coins.toLocaleString('ko-KR')}코인`].concat(st.tickets ? [`티켓 ${st.tickets}장`] : []).join(' + ');
    const close = () => { layer.remove(); Screens.gacha(); global.UI.syncHud(); global.UI.refreshHome(); };
    const all = st.tssr.concat(st.ssr).concat(st.sr);
    const RANK = { TSSR: 3, SSR: 2, SR: 1, R: 0 };
    const hot = all.slice().sort((a, b) => (RANK[b.rarity] || 0) - (RANK[a.rarity] || 0));
    const counts = {
      TSSR: st.tssr.length, SSR: st.ssr.length, SR: st.sr.length,
      R: Math.max(0, st.pulls - st.tssr.length - st.ssr.length - st.sr.length)
    };
    const top = counts.TSSR ? 'TSSR' : counts.SSR ? 'SSR' : counts.SR ? 'SR' : 'R';
    const cardOf = (r) => `<div class="gx-card rarity-${r.rarity} ${r.pity ? 'pity' : ''} ${r.guaranteed ? 'gtd' : ''}">
      <span class="gx-r">${r.rarity}</span>
      ${r.pity ? '<span class="gx-tag pity">천장</span>' : ''}${r.guaranteed && !r.pity ? '<span class="gx-tag gtd">확정</span>' : ''}
      <div class="gx-card-art">${accEntryHtml(r)}</div>
      <div class="gx-card-n">${r.name}</div>
      <div class="gx-card-sub">${accEntryNote(r)}</div>
    </div>`;
    const cards = hot.slice(0, 30).map(cardOf).join('');
    const sumHtml = `<div class="g100-sum">
        ${counts.TSSR ? `<div class="g100-tile tssr"><b>TSSR</b><span>${counts.TSSR}</span></div>` : ''}
        <div class="g100-tile ssr"><b>SSR</b><span>${counts.SSR}</span></div>
        <div class="g100-tile sr"><b>SR</b><span>${counts.SR}</span></div>
        <div class="g100-tile r"><b>R</b><span>${counts.R}</span></div>
        <div class="g100-note">${st.runs}회 100연차 · ${st.pulls.toLocaleString('ko-KR')}뽑기 · 소모 ${spentTxt}${hot.length > 30 ? ` · SR 이상 ${hot.length - 30}개 더` : ''}</div>
      </div>`;
    layer.innerHTML = `<div class="gx-sheet gx-sheet-100 tc-done">
      <div class="gx-sheet-head"><h3>${st.found ? 'TSSR 획득!' : '자동 100연차 종료'}</h3>
        <span class="gx-best rarity-${top}">최고 등급 ${top}</span></div>
      <div class="gx-sheet-meta"><span class="gx-ticket">${st.runs}회 · ${st.pulls.toLocaleString('ko-KR')}뽑기</span><span class="gx-pity-mini">${stopWhy}</span></div>
      ${sumHtml}
      <div class="gx-grid hundred">${cards || '<p class="sheet-sub" style="margin:10px">이번에는 SR 이상이 나오지 않았어요.</p>'}</div>
      <div class="gx-actions">
        <button class="btn primary" id="tcOk">확인</button>
      </div>
      <p class="gx-again-note">${stopWhy} · 소모 ${spentTxt}</p>
    </div>`;
    const okBtn = layer.querySelector('#tcOk');
    if (okBtn) okBtn.onclick = close;
    layer.onclick = (e) => { if (e.target === layer) close(); };
    return st;
  }

  /* 18차 패치 — 알은 스페셜 · 신화 두 등급만 */
  const EGG_ORDER = ['mythic', 'special'];

  Screens.gacha = function () {
    clearTimers();
    const s = S().s;
    const G = GX();
    const el = document.getElementById('scr-gacha');
    if (!el) return;
    const gs = S().gachaState();
    const cost1 = S().gachaCost(1), cost10 = S().gachaCost(10), cost100 = S().gachaCost(100);
    const eggs = S().eggList();
    const counts = { special: 0, mythic: 0 };
    eggs.forEach(e => { counts[e.kind] = (counts[e.kind] || 0) + 1; });
    const eggTotal = eggs.length;
    const eggMaxN = S().eggMax();
    const accUn = S().accUnlockInfo();
    const slots = S().hatchSlotsView();
    const slotN = S().hatchSlots();
    const busyN = S().hatchery().list.length;
    const readyN = S().hatchReadyCount();
    const slotCost = S().hatchSlotCost();
    const pct = Math.round(gs.pity / gs.pityMax * 100);
    const ticketTxt = gs.tickets > 0 ? `🎟️ ${gs.tickets}` : '🎟️ 0';

    const eggRows = EGG_ORDER.filter(k => counts[k] > 0).map((k) => {
      const e = G.EGGS[k];
      const free = slotN - busyN;
      const sellP = S().eggSellPrice(k);
      return `<div class="egg-row" data-kind="${k}">
        <div class="egg-ico">${G.eggArt(k)}</div>
        <div class="egg-info"><div class="egg-n">${e.name} <b>×${counts[k]}</b></div>
          <div class="egg-d">${e.desc}</div></div>
        <div class="egg-acts">
          ${sellP ? `<button class="btn sm ghost" data-eggsel="${k}" aria-label="${e.name} 판매 (개당 ${sellP}코인)">판매 ${sellP}${coin()}</button>` : ''}
          <button class="btn sm ${free > 0 ? 'primary' : 'ghost'}" data-put="${k}" ${free > 0 ? '' : 'disabled'}>${free > 0 ? '부화장치에 넣기' : '칸이 가득'}</button>
        </div>
      </div>`;
    }).join('');

    const slotHtml = slots.map((sl, i) => {
      if (!sl) {
        return `<div class="hatch-slot empty" data-slot="${i}">
          <div class="hs-empty-ico">＋</div>
          <div class="hs-empty-t">빈 칸</div>
          <div class="hs-empty-s">${eggTotal ? '알 보관함에서 넣어 주세요' : '가챠에서 알을 뽑아 보세요'}</div>
        </div>`;
      }
      const e = G.EGGS[sl.kind];
      return `<div class="hatch-slot ${sl.ready ? 'ready' : ''}" data-slot="${i}" data-uid="${sl.uid}">
        <div class="hs-egg">${G.eggArt(sl.kind, sl.ready ? 'cracking' : '')}</div>
        <div class="hs-n">${e.name}</div>
        <div class="hs-bar"><i style="width:${Math.min(100, sl.pct)}%"></i></div>
        <div class="hs-time" data-left="${sl.uid}">${sl.ready ? '부화 준비 완료!' : G.fmtTime(sl.left)}</div>
        <button class="btn sm ${sl.ready ? 'primary hs-hatch' : 'ghost'}" data-hatch="${sl.uid}" ${sl.ready ? '' : 'disabled'}>${sl.ready ? '부화하기!' : '부화 중…'}</button>
      </div>`;
    }).join('');

    const lockHtml = slotN < S().HATCH_SLOT_MAX ? `<button class="hatch-slot locked" id="hatchUnlock">
        <div class="hs-empty-ico">🔒</div>
        <div class="hs-empty-t">${slotN + 1}번째 칸</div>
        <div class="hs-empty-s">${slotCost}${coin()}로 확장</div>
      </button>` : '';

    el.innerHTML = `<div class="wrap gacha-wrap">
      <div class="sec-head"><div><h2>가챠</h2><p>캡슐에서 알과 액세서리를 뽑아요.</p></div>
        <div class="idx" style="display:flex;gap:6px"><span class="gx-ticket">${ticketTxt}</span><span>${coin()} ${(s.trainer.coins || 0).toLocaleString('ko-KR')}</span></div></div>

      <div class="gx-hero">
        <div class="gx-machine" aria-hidden="true">
          <div class="gm-dome"><i class="gm-capsule c1"></i><i class="gm-capsule c2"></i><i class="gm-capsule c3"></i></div>
          <div class="gm-body"><span class="gm-slot"></span><b class="gm-knob"></b></div>
        </div>
        <div class="gx-hero-info">
          <div class="gx-hero-title">종합 가챠 <span>R · SR · SSR · TSSR</span></div>
          <div class="gx-pity-row"><b>천장</b><span>${gs.pity} / ${gs.pityMax}</span></div>
          <div class="gx-pity-bar"><i style="width:${pct}%"></i></div>
          <div class="gx-pity-note">${gs.left > 0 ? `${gs.left}회 더 뽑으면 <b>SSR 확정</b>` : '다음 뽑기 SSR 확정!'} <em class="tssr-note">· TSSR은 천장에 없음</em></div>
        </div>
      </div>

      <div class="gx-btns">
        <button class="gx-btn" data-pull="1">
          <span class="gb-t">1회 뽑기</span>
          <span class="gb-c">${cost1.ticketHave >= 1 ? '🎟️ 1장' : `${cost1.coins}${coin()}`}</span>
        </button>
        <button class="gx-btn primary" data-pull="10">
          <span class="gb-t">10연차 <em>10% 할인</em></span>
          <span class="gb-c">${cost10.ticketHave >= 10 ? '🎟️ 10장' : `${cost10.coins}${coin()}`}</span>
          <span class="gb-s">SR 이상 1개 확정</span>
        </button>
        <button class="gx-btn hundred" data-pull="100">
          <span class="gb-t">100연차 <em>20% 할인</em></span>
          <span class="gb-c">${cost100.ticketHave >= 100 ? '🎟️ 100장' : `${cost100.coins.toLocaleString('ko-KR')}${coin()}`}</span>
          <span class="gb-s">대량 결과 요약 · 천장 ${Math.floor(100 / G.PITY)}회 확정</span>
        </button>
        <button class="gx-btn tssr-chase" data-pull="tssr">
          <span class="gb-t">TSSR 나올 때까지 100연차</span>
          <span class="gb-c">1회 ${cost100.coins.toLocaleString('ko-KR')}${coin()} · 자동 반복</span>
          <span class="gb-s">TSSR 1개 나오면 즉시 멈춤 · 진행 중 중지 버튼</span>
        </button>
      </div>
      <div class="gx-links">
        <button class="gx-link" id="gxRates">📊 배출 확률표</button>
        <button class="gx-link" id="gxAccs">🎀 액세서리 도감</button>
      </div>
      ${S().dayEff().gachaOff > 0 ? `<div class="gx-off" id="gxDayOff">🌿 일요일 이벤트 — 가챠 <b>${Math.round(S().dayEff().gachaOff * 100)}% 추가 할인</b> 적용 중</div>` : ''}
      ${accUn ? `<div class="acc-unlock-line" id="accUnlockLine">🎀 액세서리 <b>${accUn.baseCount + accUn.unlocked}/${accUn.allCount}</b> 해금 · 매주 5종 자동 해금${accUn.nextAt ? ` · 다음 ${accUn.nextAt} +${accUn.nextCount}종` : ' · 모두 해금!'}</div>` : ''}
      ${accUn && accUn.allUnlocked ? `<div class="acc-unlock-banner" id="accAllUnlocked">✨ 모든 주간 액세서리가 해금되었어요! 새 액세서리를 추가해 달라고 피클에게 말씀해 주세요.</div>` : ''}

      <div class="sec-head" style="margin-top:18px"><div><h2 style="font-size:17px">알 보관함</h2>
        <p>${eggTotal ? `보유 알 <b>${eggTotal}</b>개 (무제한) · 부화장치 ${busyN}/${slotN}칸 사용 중` : '아직 알이 없어요 · 개수 제한 없이 보관'}</p></div>
        ${readyN ? `<div class="idx" style="color:#7dffb0">부화 준비 ${readyN}</div>` : ''}</div>
      ${eggTotal ? `<p class="hint" style="margin-top:2px">필요 없는 알은 <b>판매</b>로 코인으로 바꿀 수 있어요 (부화 중인 알 제외).</p>` : ''}
      ${eggRows || `<p class="hint" style="margin-top:6px">가챠 · 레이드 승리 · 10성 챌린지 보상으로 알을 얻을 수 있어요.</p>`}

      <div class="sec-head" style="margin-top:18px"><div><h2 style="font-size:17px">부화장치</h2>
        <p>실시간으로 줄어들고, 배틀 1승마다 1~2분 단축!</p></div>
        <div class="idx">${busyN}/${slotN}칸</div></div>
      ${readyN ? `<button class="btn primary wide hatch-all" id="hatchAll" style="margin-bottom:10px">🥚 모두 부화하기 (${readyN}개)</button>` : ''}
      <div class="hatch-grid">${slotHtml}${lockHtml}</div>
      <p class="hint">앱을 꺼 두어도 실제 시간으로 부화가 진행돼요.<br>부화한 포켓몬은 <b>IV 10~31</b>이 보장되고, 스페셜 알은 이로치 확률이 1/16!</p>
    </div>`;

    el.querySelectorAll('[data-pull]').forEach(n => n.onclick = () => {
      if (n.dataset.pull === 'tssr') return tssrChaseFlow();
      gachaPull(+n.dataset.pull);
    });
    const haBtn = el.querySelector('#hatchAll');
    if (haBtn) haBtn.onclick = () => hatchAllFlow();
    const rates = el.querySelector('#gxRates');
    if (rates) rates.onclick = () => openGachaRates();
    const accs = el.querySelector('#gxAccs');
    if (accs) accs.onclick = () => openAccDex();
    el.querySelectorAll('[data-eggsel]').forEach(n => n.onclick = () => openEggSellSheet(n.dataset.eggsel));
    el.querySelectorAll('[data-put]').forEach(n => n.onclick = () => {
      const kind = n.dataset.put;
      const egg = S().eggList().find(e => e.kind === kind);
      if (!egg) return toast('알이 없어요', 'warn');
      putEggToHatcher(egg.uid);
    });
    el.querySelectorAll('[data-slot]').forEach(n => {
      if (n.dataset.uid) {
        n.onclick = (e) => {
          if (e.target.closest('[data-hatch]')) return;
          const sl = S().hatchSlotsView().find(x => x && x.uid === n.dataset.uid);
          if (sl && sl.ready) hatchFlow(sl.uid);
        };
      } else if (n.classList.contains('empty') && eggTotal) {
        n.onclick = () => {
          const egg = S().eggList()[0];
          if (egg) putEggToHatcher(egg.uid);
        };
      }
    });
    el.querySelectorAll('[data-hatch]').forEach(n => n.onclick = (e) => {
      e.stopPropagation();
      hatchFlow(n.dataset.hatch);
    });
    const unlock = el.querySelector('#hatchUnlock');
    if (unlock) unlock.onclick = async () => {
      const c = S().hatchSlotCost();
      const ok = await global.UI.confirmBox(`부화장치를 ${S().hatchSlots() + 1}칸으로 늘릴까요?\n${c}코인을 사용합니다. (최대 ${S().HATCH_SLOT_MAX}칸)`, '확장');
      if (!ok) return;
      const res = S().unlockHatchSlot();
      if (!res.ok) return toast(res.msg, 'warn');
      if (global.SFX) global.SFX.enhance();
      toast(`부화장치 ${res.slots}칸으로 확장!`, 'good');
      global.UI.syncHud();
      Screens.gacha();
    };

    // 실시간 카운트다운 (20차 패치 — 화면이 숨겨졌거나 가챠 탭이 아니면 건드리지 않는다)
    const timerNodes = {};
    el.querySelectorAll('[data-left]').forEach(n => { timerNodes[n.dataset.left] = n; });
    every(1000, () => {
      if (document.hidden) return;
      if (global.UI.Tabs && global.UI.Tabs.current !== 'gacha') return;
      const nowSlots = S().hatchSlotsView();
      if (!nowSlots.some(Boolean)) return;          // 알이 없으면 계산·DOM 접근도 하지 않는다
      let readyNow = false;
      nowSlots.forEach((sl) => {
        if (!sl) return;
        const node = timerNodes[sl.uid] || el.querySelector(`[data-left="${sl.uid}"]`);
        if (node && node.textContent !== (sl.ready ? '부화 준비 완료!' : G.fmtTime(sl.left))) {
          node.textContent = sl.ready ? '부화 준비 완료!' : G.fmtTime(sl.left);
        }
        if (sl.ready) {
          const host = el.querySelector(`[data-uid="${sl.uid}"]`);
          if (host && !host.classList.contains('ready')) readyNow = true;
        }
      });
      /* 부화가 막 끝난 알이 있으면 한 번만 다시 그리고 알린다 */
      if (readyNow) {
        Screens.gacha();
        if (global.SFX) global.SFX.chime();
        toast('🥚 알이 부화할 준비가 되었어요!', 'good', 2600);
      }
    });
  };

  function putEggToHatcher(eggUid) {
    const res = S().putEgg(eggUid);
    if (!res.ok) return toast(res.msg, 'warn');
    if (global.SFX) global.SFX.equip();
    toast(`${GX().EGGS[res.kind].name}을(를) 부화장치에 넣었어요`, 'good');
    Screens.gacha();
  }

  /** 알이 흔들리다 쩍 갈라지며 포켓몬 탄생 */
  function hatchFlow(uid) {
    const slot = S().hatchSlotsView().find(x => x && x.uid === uid);
    if (!slot) return;
    if (!slot.ready) return toast('아직 부화하지 않았어요', 'warn');
    const kind = slot.kind;
    const res = S().collectEgg(uid);
    if (!res.ok) return toast(res.msg, 'warn');
    const c = res.creature;
    const mon = Data.mon(c.id);
    const g = S().grade(c.iv);
    const layer = document.createElement('div');
    layer.className = 'gx-layer hatch-layer';
    layer.innerHTML = `<div class="hatch-fx" data-kind="${kind}">
      <div class="hf-rings"><i></i><i></i><i></i></div>
      <div class="hf-egg" id="hfEgg">${GX().eggArt(kind)}</div>
      <div class="hf-flash"></div>
      <div class="hf-label">부화 중…</div>
    </div>`;
    document.body.appendChild(layer);
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    (async () => {
      const egg = layer.querySelector('#hfEgg');
      for (let i = 0; i < 3; i++) {
        if (global.SFX) global.SFX.eggWiggle();
        egg.classList.remove('wig');
        void egg.offsetWidth;
        egg.classList.add('wig');
        egg.classList.add('wig' + (i + 1));
        await wait(520);
      }
      layer.querySelector('.hatch-fx').classList.add('crack');
      if (global.SFX) global.SFX.hatch();
      global.UI.FX.burstEl(egg, 'star', 30);
      await wait(560);
      if (global.SFX) global.SFX.cry(c.id, c.shiny);
      layer.innerHTML = `<div class="hatch-result grade-${g.g}">
        <div class="hr-title">${c.shiny ? '✦ 이로치 부화!' : '부화 성공!'}</div>
        <div class="hr-art">${global.UI.imgArt(c.id, c.shiny)}</div>
        <div class="hr-name">${mon.name} <span>Lv.${c.lv}</span></div>
        <div class="hr-badge">${global.UI.ivBadge(c.iv)}${c.shiny ? '<span class="iv-badge shiny-tag">✦ 이로치</span>' : ''}</div>
        <div class="hr-sub">${GX().EGGS[kind].name}에서 태어난 ${mon.name}이(가) 박스에 합류했어요</div>
        ${res.auto && res.auto.length ? `<div class="hr-auto">🥚 빈 칸에 ${GX().EGGS[res.auto[0].kind].name}이(가) 자동으로 들어갔어요</div>` : ''}
        <div class="hr-btns">
          <button class="btn ghost wide" id="hrBox">박스 보기</button>
          <button class="btn primary wide" id="hrOkay">확인</button>
        </div>
      </div>`;
      global.UI.FX.burstEl(layer.querySelector('.hr-art'), 'star', 26);
      const close = () => { layer.remove(); Screens.gacha(); global.UI.refreshHome(); global.UI.syncHud(); };
      layer.querySelector('#hrOkay').onclick = close;
      layer.querySelector('#hrBox').onclick = () => { layer.remove(); global.UI.Tabs.go('box'); };
    })();
  }

  /** 모두 부화하기 (6차 패치) — 준비된 알을 한번에 부화하고 결과를 요약 카드로 */
  function hatchAllFlow() {
    const readyN = S().hatchReadyCount();
    if (!readyN) return toast('부화할 준비가 된 알이 없어요', 'warn');
    const res = S().hatchAll();
    if (!res.ok) return toast('부화하지 못했어요', 'warn');
    const layer = document.createElement('div');
    layer.className = 'gx-layer hatch-layer';
    const rows = res.results.map((r) => {
      const c = r.creature;
      const mon = Data.mon(c.id);
      const g = S().grade(c.iv);
      const lk = GameData.legendKind ? GameData.legendKind(c.id) : '';
      return `<div class="hlist-row">
        <span class="hl-art">${global.UI.imgArt(c.id, c.shiny)}</span>
        <span class="hl-body">
          <b class="hl-n${lk ? ' legend-name ' + lk : ''}">${mon.name}${c.shiny ? ' <i>✦</i>' : ''}</b>
          <span class="hl-s">Lv.${c.lv} · ${GX().EGGS[r.kind].name}${lk ? ' · ' + (lk === 'myth' ? '환상' : '전설') : ''}</span>
        </span>
        <span class="hl-badge rarity-${g.g}">${g.g}<em>${g.total}</em></span>
      </div>`;
    }).join('');
    const autoTxt = res.auto && res.auto.length
      ? `빈 칸에 ${res.auto.map(a => GX().EGGS[a.kind].name).join(' · ')}을(를) 자동 투입했어요`
      : (S().eggCount() ? `알 보관함에 ${S().eggCount()}개 남음` : '대기 중인 알이 없어요');
    layer.innerHTML = `<div class="hatch-all-sheet">
      <div class="has-head"><h3>🥚 모두 부화 완료!</h3><span>${res.count}마리 탄생</span></div>
      <div class="hlist">${rows}</div>
      <div class="has-auto">${autoTxt}</div>
      <div class="has-btns">
        <button class="btn ghost wide" id="haBox">박스 보기</button>
        <button class="btn primary wide" id="haOk">확인</button>
      </div>
    </div>`;
    document.body.appendChild(layer);
    if (global.SFX) global.SFX.hatch();
    global.UI.FX.burstEl(layer.querySelector('.has-head'), 'star', 30);
    const close = () => { layer.remove(); Screens.gacha(); global.UI.refreshHome(); global.UI.syncHud(); };
    layer.querySelector('#haOk').onclick = close;
    layer.querySelector('#haBox').onclick = () => { layer.remove(); global.UI.Tabs.go('box'); };
  }

  /** 배출 확률표 */
  function openGachaRates() {
    const G = GX();
    const r = G.rates();
    const row = (x) => `<div class="gx-rate-row">
      <span class="gr-art">${accEntryHtml({ kind: x.kind, id: x.id, itemId: x.id, n: x.n })}</span>
      <span class="gr-name">${G.entryName(x)}${x.n > 1 && x.kind === 'item' ? ` <em>×${x.n}</em>` : ''}</span>
      <span class="gr-pct">${x.pct}%</span>
    </div>`;
    const block = (key) => `<div class="gx-rate-block rarity-${key}">
      <div class="gr-head"><b>${key}</b><span>${G.RARITY[key].ko} · ${(G.RARITY_RATE[key] * 100).toFixed(0)}%</span></div>
      ${r[key].map(row).join('')}
    </div>`;
    const html = `<div class="sheet-grip"></div>
      <h3>📊 가챠 배출 확률</h3>
      <p class="sheet-sub">1회 뽑기 기준 · ${G.PITY}회마다 SSR 확정 (천장, TSSR 제외) · 10연차는 SR 이상 1개 확정 · 100연차는 20% 할인</p>
      <div class="gx-rates">${block('TSSR')}${block('SSR')}${block('SR')}${block('R')}</div>
      <div class="gx-rate-note">
        <p><b>TSSR</b> — ${(G.RARITY_RATE.TSSR * 100).toFixed(2)}% (약 1/${Math.round(1 / G.RARITY_RATE.TSSR)})의 붉은 최상위 등급. <b>신화의 알</b> · <b>대단한 특훈 왕관</b> · <b>이로치 캡슐</b>은 이 등급에서만 나오고, <b>천장으로는 절대 나오지 않습니다</b>.</p>
        <p><b>천장</b> — 30회째에는 반드시 SSR이 나오고 카운터가 0으로 돌아갑니다.</p>
        <p><b>액세서리 중복</b> — 이미 가진 액세서리가 또 나오면 강화 사탕(포켓몬 사탕)으로 자동 환원돼요. (R +2 · SR +5 · SSR +12)</p>
        <p><b>미보유 우선</b> — 이미 보유한 액세서리는 출현 가중치가 0.15배로 크게 낮아져, 새 액세서리가 훨씬 잘 나옵니다.</p>
        <p><b>주간 해금</b> — 액세서리는 총 ${GX().ACC_IDS.length}종. 기본 10종 + 🎄 크리스마스 ${GX().ACC_XMAS_IDS.length}종은 바로 사용할 수 있고, 나머지 ${GX().ACC_MONTHLY_IDS.length}종은 <b>매주 5종씩</b> 자동으로 열립니다.</p>
        <p><b>알</b> — 알 보관함으로 들어가 부화장치에서 부화시킬 수 있어요.</p>
      </div>
      <button class="btn ghost wide" id="gxRateClose" style="margin-top:12px">확인</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#gxRateClose').onclick = () => global.UI.closeModal();
    }, { tall: true });
  }

  /**
   * 10차 패치 — 여분(미장착) 액세서리 판매 시트
   *  지금 어떤 친구도 장착하지 않은 여분만 아주 작은 코인으로 팔 수 있다.
   */
  function openAccSellSheet() {
    const list = S().accSellable();
    const totalFree = list.reduce((a, x) => a + x.free, 0);
    const totalCoins = list.reduce((a, x) => a + x.free * x.unit, 0);
    const rows = list.map((x) => `<div class="sell-row acc-sell-row" data-accrow="${x.id}">
        <div class="si-ico acc-si">${GX().accSvg(x.id)}</div>
        <div style="flex:1;min-width:0">
          <div class="si-name">${esc(x.name)} <span class="acc-tier-tag rarity-${x.tier}">${x.tier}</span>
            <span style="font-size:11px;color:var(--ink-mute)">여분 ${x.free}개</span></div>
          <div class="si-desc">개당 ${x.unit}${coin()} · 보유 ${x.count}개 · 장착 ${x.used}개</div>
        </div>
        <div class="acc-sell-btns">
          <button class="btn sm ghost" data-accsell1="${x.id}" aria-label="${esc(x.name)} 여분 1개 판매">1개</button>
          <button class="btn sm" data-accsellall="${x.id}" aria-label="${esc(x.name)} 여분 ${x.free}개 전부 판매">여분 ${x.free}개</button>
        </div>
      </div>`).join('');
    const html = `<div class="sheet-grip"></div>
      <h3>🎀 여분 액세서리 판매</h3>
      <p class="sheet-sub">지금 <b>어떤 친구도 장착하지 않은 여분</b>만 팔 수 있어요 · 장착 중인 액세서리는 그대로 보호됩니다.</p>
      ${list.length
        ? `<div class="acc-sell-sum">팔 수 있는 여분 <b>${totalFree}개</b> · 전부 팔면 <b>${totalCoins.toLocaleString('ko-KR')}${coin()}</b></div>
           <div class="sell-list">${rows}</div>`
        : '<div class="acc-empty">지금 팔 수 있는 여분 액세서리가 없어요.<br>가챠에서 같은 액세서리를 또 뽑으면 여분이 생깁니다.</div>'}
      <button class="btn ghost wide" id="accSellClose" style="margin-top:12px">닫기</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#accSellClose').onclick = () => global.UI.closeModal();
      const doSell = async (id, all) => {
        const x = S().accList().find(v => v.id === id);
        if (!x || x.free <= 0) return toast('팔 여분이 없어요', 'warn');
        const unit = S().accSellPrice(id);
        const qty = all ? x.free : 1;
        const ok = await global.UI.confirmBox(
          `${x.name} 여분 ${qty}개를 ${(unit * qty).toLocaleString('ko-KR')}코인에 팔까요?\n` +
          `지금 ${x.used}개를 친구들이 쓰고 있어요 — 그 개들은 팔 수 없고 그대로 남습니다.`, '판매');
        if (!ok) { openAccSellSheet(); return; }
        const res = S().sellAcc(id, qty);
        if (!res.ok) { toast(res.msg, 'warn'); openAccSellSheet(); return; }
        if (global.SFX) global.SFX.coin && global.SFX.coin();
        global.UI.syncHud();
        toast(`${res.name} 여분 ${res.qty}개 판매 · ${res.total}코인`, 'good', 2400);
        openAccSellSheet();
      };
      root.querySelectorAll('[data-accsell1]').forEach(n => { n.onclick = () => doSell(n.dataset.accsell1, false); });
      root.querySelectorAll('[data-accsellall]').forEach(n => { n.onclick = () => doSell(n.dataset.accsellall, true); });
    }, { tall: true });
  }

  /** 액세서리 도감 (보유/미보유/월간 해금) */
  function openAccDex() {
    const G = GX();
    const at = Date.now();
    const un = G.accUnlockInfo(at);
    const cards = G.ACC_IDS.map((id) => {
      const a = G.ACC[id];
      const count = S().accCount(id);
      const used = S().accUsed(id);
      const locked = !G.isAccUnlocked(id, at);
      const cls = locked ? 'lock' : (count ? 'have' : 'miss');
      const state = locked ? `${G.accUnlockDate(id)} 해금`
        : count ? `보유 ${count}${used ? ` · ${used}사용` : ''}` : '미보유';
      return `<div class="acc-card ${cls} rarity-${a.tier}" data-accdex="${id}">
        <span class="ac-tier">${a.tier}</span>
        ${locked ? '<span class="ac-lock">🔒</span>' : ''}
        <div class="ac-art">${a.svg || '<i class="ac-aura-chip"></i>'}</div>
        <div class="ac-n">${a.name}</div>
        <div class="ac-s">${state}</div>
      </div>`;
    }).join('');
    const ownedN = G.ACC_IDS.filter(id => S().hasAcc(id)).length;
    const html = `<div class="sheet-grip"></div>
      <h3>🎀 포켓몬 액세서리</h3>
      <p class="sheet-sub">총 ${G.ACC_IDS.length}종 · 보유 ${ownedN}종 · 해금 ${un.baseCount + un.unlocked}/${un.allCount}
        ${un.nextAt ? ` · 다음 ${un.nextAt} +${un.nextCount}종` : ''}</p>
      <p class="sheet-sub">가챠에서 뽑아 포켓몬에게 장착해요 · 보유 수량만큼 여러 마리에게 동시에 장착할 수 있어요</p>
      ${un.allUnlocked ? '<div class="acc-unlock-banner">✨ 모든 주간 액세서리가 해금되었어요! 새 액세서리를 추가해 달라고 피클에게 말씀해 주세요.</div>'
        : `<div class="acc-unlock-banner soft">🔓 액세서리는 매주 5종씩 자동 해금돼요 — 다음 해금 ${un.nextAt} (+${un.nextCount}종)</div>`}
      <div class="acc-dex">${cards}</div>
      ${(() => {
        const sellable = S().accSellable();
        if (!sellable.length) return '';
        const free = sellable.reduce((a, x) => a + x.free, 0);
        const coins = sellable.reduce((a, x) => a + x.free * x.unit, 0);
        return `<button class="btn ghost wide acc-sell-open" id="accDexSell" style="margin-top:10px">
          🎀 여분 액세서리 판매 · ${free}개 (${coins.toLocaleString('ko-KR')}코인)</button>`;
      })()}
      <button class="btn ghost wide" id="accDexClose" style="margin-top:12px">확인</button>`;
    global.UI.modal(html, (root) => {
      root.querySelector('#accDexClose').onclick = () => global.UI.closeModal();
      const sellBtn = root.querySelector('#accDexSell');
      if (sellBtn) sellBtn.onclick = () => openAccSellSheet();
    }, { tall: true });
  }

  /* ==================================================================
     10차 패치 — 🤝 2인 협동 레이드 (같은 Wi-Fi · 실행하기.command 로컬 서버)
     · 방 만들기(4자리 코드) → 친구가 코드로 참가 → 같이 보스 HP 를 깎는다.
     · 서버(tools/coop_server.py)가 보스 HP 의 유일한 기준이고, 두 폰은 1.1초마다 폴링한다.
     · 정적 호스팅(GitHub Pages 등)에서는 API 가 없으므로 안내만 하고 끝난다.
     ================================================================== */
  const Coop = {
    tier: 3, code: '', slot: 0, room: null, timer: 0, busy: false, auto: false,
    layer: null, rewarded: false, throwing: false, miss: 0, captured: null, polls: 0, lastErr: '', charged: false,
    /* 13차 패치 — 내가 고른 출전 포켓몬(uid). 없거나 놓아준 개체면 파트너로 돌아간다 */
    leadUid: '',

    /** 13차 패치 — 이번 협동 레이드에 내보낼 포켓몬 (기본 = 지금 파트너) */
    myLead() {
      const s = S().s;
      if (this.leadUid) {
        const all = S().allCreatures ? S().allCreatures() : [];
        const hit = all.filter(c => c && c.uid === this.leadUid)[0];
        if (hit) return hit;
      }
      return s.partner || null;
    },

    cfg(tier) { return GameData.RAID.tiers[tier] || GameData.RAID.tiers[3]; },
    nick() { return (S().s.trainer.name || '트레이너'); },

    /** 서버가 협동 레이드 API 를 지원하는가 */
    async ping() {
      try {
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const to = ctl ? setTimeout(() => ctl.abort(), 2500) : 0;
        const r = await fetch('api/coop/ping', { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
        if (to) clearTimeout(to);
        if (!r.ok) return false;
        const j = await r.json();
        return !!(j && j.ok);
      } catch (e) { return false; }
    },

    async api(path, body) {
      const opt = body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }
        : { cache: 'no-store' };
      const r = await fetch('api/coop/' + path, opt);
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (!r.ok || !j || j.ok === false) {
        const err = new Error((j && j.error) || ('서버 오류 (' + r.status + ')'));
        err.payload = j;
        throw err;
      }
      return j;
    },

    /** 내 파티 정보 (서버에 보내는 최소 정보) */
    mePayload() {
      const c = this.myLead();
      if (!c) return null;
      const mon = Data.mon(c.id);
      const st = S().statsOf(mon, c.lv, c.iv, c.enhance || 0);
      /* 11차 패치 — 서버가 두 사람의 파티 수준으로 2인 난이도(보스 Lv·체력)를 계산하도록
         선두 레벨 · 파티 최고 레벨 · 합산 전투력을 함께 보낸다 */
      const party = [c].concat((S().s.box || []).slice().sort((a, b) => (b.lv || 1) - (a.lv || 1))).slice(0, 5);
      const partyMaxLv = party.reduce((m, x) => Math.max(m, x.lv || 1), c.lv || 1);
      const power = party.reduce((sum, x) => sum + (S().cpOf(x).cp || 0), 0);
      return {
        nick: this.nick(),
        lv: c.lv,
        partyMaxLv: partyMaxLv,
        power: power,
        lead: {
          id: c.id, name: mon.name, lv: c.lv, shiny: !!c.shiny,
          /* 협동전은 두 사람이 번갈아 맞으므로 체력을 넉넉하게 (4배) */
          maxHp: Math.max(40, Math.round(st.hp * 4))
        },
        team: teamFor(3).map(x => x.id)
      };
    },

    /** 이번 방의 보스 (레이드 로테이션과 같은 보스) */
    bossFor(tier) {
      const plan = S().raidPlan(S().raidSlot());
      const entry = (plan.entries || []).find(e => e.tier === tier);
      const species = (entry && entry.species) || (GameData.RAID.POOL_1 || [1])[0];
      const bossLv = S().raidBossLevel(tier, teamMaxLv(teamFor(3)));
      const mon = Data.mon(species);
      const baseHp = S().statsOf(mon, bossLv, [0, 0, 0, 0, 0, 0]).hp;
      /* 11차 패치 — 방을 만들 때의 공유 HP 는 '1인 기준'(솔로 레이드와 같은 hpMul 1.35/3.6/12.0).
         2P 가 참가하는 순간 서버가 두 사람의 전력으로 2.3~2.8배까지 다시 계산해 내려준다. */
      const cfg = this.cfg(tier);
      const mul = cfg.hpMul || 3.6;
      return { species, bossLv, maxHp: Math.max(90, Math.round(baseHp * mul)) };
    },

    /* ---------------- 11차 패치 — 하루 3회 제한 ---------------- */
    /** 오늘 남은 횟수 — { used, max, left, can } */
    dayState() { return S().coopState(); },
    /** 남은 횟수가 없으면 안내하고 false */
    canPlay() {
      const st = this.dayState();
      if (st.can) return true;
      toast('오늘 협동 레이드 3회를 모두 썼어요 — 내일 자정에 다시 채워져요', 'warn', 3400);
      return false;
    },
    /** 실제 전투가 시작된 방만 1회 차감 (같은 방 코드는 중복 차감 없음) */
    chargeRoom() {
      if (this.charged || !this.code) return;
      const r = S().coopCharge(this.code);
      this.charged = true;
      if (r.charged) toast(`협동 레이드 1회 사용 — 오늘 ${r.left}/${r.max}회 남음`, undefined, 2600);
      if (global.UI.syncHud) global.UI.syncHud();
    },

    /** 내 공격 1회 (데미지·기술 이름) */
    myAttack() {
      const c = this.myLead();
      if (!c) return { damage: 1, move: '몸통박치기' };
      const boss = Data.mon(this.room ? this.room.boss : 1) || { types: ['normal'] };
      const mon = Data.mon(c.id);
      let best = { n: '몸통박치기', eff: 1, score: 0 };
      (c.moves || []).forEach((sl) => {
        const m = Data.move(sl.id);
        if (!m || !m.p) return;
        const eff = PType.effectiveness(m.t, boss.types);
        const stab = mon.types.indexOf(m.t) >= 0 ? 1.5 : 1;
        const score = m.p * Math.max(0.4, eff) * stab;
        if (score > best.score) best = { n: m.n, eff: eff, score: score };
      });
      if (!best.score) best.score = 40;
      const eff = Math.max(0.35, Math.min(2.6, best.eff || 1));
      const dmg = Math.max(1, Math.round((c.lv * 1.05 + 14) * eff * (0.9 + Math.random() * 0.2)));
      return { damage: dmg, move: best.n };
    },

    /* ---------------- 13차 패치 — 출전 포켓몬 고르기 ---------------- */
    /**
     * 내 박스에서 이번 협동 레이드에 내보낼 1마리를 고른다 (기본 선택 = 지금 출전 중인 포켓몬/파트너).
     * 고른 개체의 레벨·개체값·기술·그림이 mePayload · myAttack · 전투 화면에 그대로 쓰인다.
     */
    openLeadPicker(after) {
      const all = S().allCreatures ? S().allCreatures() : [];
      if (!all.length) return toast('함께 싸울 친구가 없어요. 먼저 포켓몬을 잡아 주세요', 'warn', 2600);
      const list = S().sortedBox('cp', all);
      const cur = this.myLead();
      /* 기본 선택 = 지금 출전 중인 포켓몬(파트너). 목록은 CP 높은 순으로 보여 준다. */
      let chosen = (cur && cur.uid) || (list[0] && list[0].uid) || '';
      const html = `<div class="sheet-grip"></div>
        <h3>🤝 출전 포켓몬 고르기</h3>
        <p class="sheet-sub">이번 협동 레이드에서 <b>내가 직접 때릴 1마리</b>를 골라요.
          고른 포켓몬의 레벨·개체값·기술·그림이 그대로 전투에 나옵니다.<br>
          <span style="color:#9fb3d6">기본은 지금 파트너(${cur ? esc(Data.name(cur.id)) : '-'})예요.</span></p>
        <div class="coop-lead-list" id="coopLeadList"></div>
        <div style="display:grid;gap:8px;margin-top:12px">
          <button class="btn primary wide" id="coopLeadGo">이 포켓몬으로 입장</button>
          <button class="btn ghost wide" id="coopLeadCancel">취소</button>
        </div>`;
      global.UI.modal(html, (root) => {
        const box = root.querySelector('#coopLeadList');
        const go = root.querySelector('#coopLeadGo');
        const paint = () => {
          const picked = list.filter(c => c.uid === chosen)[0];
          go.textContent = picked ? `${esc(Data.name(picked.id))}(으)로 입장` : '포켓몬을 골라 주세요';
          go.disabled = !picked;
          box.innerHTML = list.map((c) => {
            const on = c.uid === chosen;
            const g = S().grade(c.iv);
            const mon = Data.mon(c.id) || { types: [] };
            const isPartner = S().s.partner && S().s.partner.uid === c.uid;
            return `<button class="coop-lead ${on ? 'on' : ''}" data-coop-uid="${c.uid}">
              <span class="cl-check">${on ? '✓' : ''}</span>
              ${global.UI.imgArt(Data.artIdFor(c), c.shiny)}
              <span class="cl-tx"><b>${esc(Data.name(c.id))}${c.shiny ? ' ✦' : ''}${isPartner ? ' <i class="cl-tag">파트너</i>' : ''}</b>
                <em>Lv.${c.lv} · ${g.g} ${g.total} · ${mon.types.map(t => PType.ko(t)).join('·')}</em></span>
              <span class="cl-cp">CP ${S().cpOf(c).cp.toLocaleString('ko-KR')}</span>
            </button>`;
          }).join('');
          box.querySelectorAll('[data-coop-uid]').forEach((n) => {
            n.onclick = () => { chosen = n.dataset.coopUid; if (global.SFX) global.SFX.tap(); paint(); };
          });
        };
        root.querySelector('#coopLeadCancel').onclick = () => global.UI.closeModal();
        go.onclick = () => {
          const picked = list.filter(c => c.uid === chosen)[0];
          if (!picked) return;
          this.leadUid = picked.uid;
          global.UI.closeModal();
          toast(`${Data.name(picked.id)}와(과) 함께 출전해요!`, 'good', 2200);
          if (typeof after === 'function') after();
        };
        paint();
      }, { tall: true });
    },

    /* ---------------- 방 만들기 / 참가 ---------------- */
    async create(tier) {
      const me = this.mePayload();
      if (!me) return toast('파트너 포켓몬이 필요해요', 'warn');
      if (!this.canPlay()) return false;
      if (!(await this.ping())) return this.noServer();
      const b = this.bossFor(tier);
      try {
        const room = await this.api('create', Object.assign({ tier: tier, boss: b.species, bossLv: b.bossLv, maxHp: b.maxHp }, me));
        this.tier = tier; this.code = room.code; this.slot = 1; this.room = room;
        this.rewarded = false; this.captured = null; this.miss = 0; this.charged = false;
        global.UI.closeModal();
        this.openLayer();
        toast(`방을 만들었어요! 코드 ${room.code}`, 'good', 3000);
      } catch (e) { toast(e.message || '방을 만들지 못했어요', 'bad', 3200); }
    },

    async join(code) {
      const me = this.mePayload();
      if (!me) return toast('파트너 포켓몬이 필요해요', 'warn');
      if (!this.canPlay()) return false;
      if (!(await this.ping())) return this.noServer();
      try {
        const room = await this.api('join', Object.assign({ code: code }, me));
        this.code = room.code; this.tier = room.tier; this.slot = 2; this.room = room;
        this.rewarded = false; this.captured = null; this.miss = 0;
        this.charged = false;
        this.chargeRoom();          // 참가와 동시에 전투가 시작되므로 여기서 1회 차감
        global.UI.closeModal();
        this.openLayer();
        toast('협동 레이드에 참가했어요!', 'good', 2400);
      } catch (e) { toast(e.message || '참가하지 못했어요', 'bad', 3200); }
    },

    noServer() {
      toast('2인 협동 레이드는 맥에서 실행하기.command 로 서버를 켰을 때만 쓸 수 있어요.\n(같은 Wi-Fi에서 두 폰이 함께 접속)', 'warn', 5200);
      const layer = document.getElementById('coopLayer');
      if (layer) {
        const st = layer.querySelector('#cpWait');
        if (st) st.innerHTML = '<b>서버 연결 없음</b><span>맥에서 실행하기.command 로 다시 켜 주세요.</span>';
      }
      return false;
    },

    /* ---------------- 화면 ---------------- */
    openLayer() {
      this.closeLayer(true);
      const room = this.room || {};
      const mon = Data.mon(room.boss || 1) || { id: 1, name: '포켓몬' };
      const tierCfg = this.cfg(room.tier || this.tier);
      /* 13차 패치 — 내가 고른 출전 포켓몬 */
      const lead = this.myLead();
      const leadMon = lead ? (Data.mon(lead.id) || { types: [] }) : null;
      const node = document.createElement('div');
      node.id = 'coopLayer';
      node.className = 'coop-layer';
      node.setAttribute('role', 'dialog');
      node.setAttribute('aria-label', '2인 협동 레이드');
      node.innerHTML = `
        <div class="cp-top">
          <button class="cp-quit" id="cpQuit" aria-label="협동 레이드 나가기">✕</button>
          <div class="cp-title">🤝 2인 협동 레이드 · ${tierCfg.label}</div>
          <div class="cp-code">${room.code || '----'}</div>
        </div>
        <div class="cp-boss">
          <div class="cp-boss-art" id="cpBossArt">${global.UI.imgArt(mon.id, false)}
            <span class="cp-impact" id="cpImpact" aria-hidden="true"></span>
            <span class="cp-move" id="cpMove" aria-live="polite"></span>
          </div>
          <div class="cp-boss-name" id="cpBossName">${mon.name} <em>Lv.${room.bossLv || 1}</em></div>
          <div class="cp-hp big"><i id="cpBossHp" style="width:100%"></i><span id="cpBossHpTxt">0 / 0</span></div>
        </div>
        <div class="cp-mine-row" id="cpMineRow">
          <div class="cp-mine-art" id="cpMineArt">${lead ? global.UI.imgArt(Data.artIdFor(lead), lead.shiny) : ''}</div>
          <div class="cp-mine-tx">
            <b>내 출전 · ${lead ? esc(Data.name(lead.id)) : '—'}</b>
            <em>${lead ? `Lv.${lead.lv}${leadMon && leadMon.types.length ? ' · ' + leadMon.types.map(t => PType.ko(t)).join('·') : ''}` : ''}</em>
          </div>
        </div>
        <div class="cp-wait" id="cpWait">
          <b>친구를 기다리는 중…</b>
          <span>같은 Wi-Fi 에서 친구가 이 코드를 입력하면 시작해요</span>
          <span class="cp-wait-note">친구가 오면 두 사람의 전력에 맞춰 보스가 더 강해집니다</span>
          <button class="btn ghost" id="cpCopy">코드 복사</button>
        </div>
        <div class="cp-body" id="cpBody">
          <div class="cp-players" id="cpPlayers"></div>
          <div class="cp-log" id="cpLog" aria-live="polite"></div>
        </div>
        <div class="cp-actions" id="cpActions">
          <button class="btn primary wide" id="cpAttack">⚡ 공격!</button>
          <button class="btn ghost" id="cpAuto">자동</button>
        </div>
        <div class="cp-result hidden" id="cpResult"></div>`;
      /* 10차 — #app 안에 넣어야 포획 시트(#modalLayer, z-index 110)가 협동 화면(105) 위에 뜬다 */
      (document.getElementById('app') || document.body).appendChild(node);
      this.layer = node;
      node.querySelector('#cpQuit').onclick = () => this.quit();
      const copyBtn = node.querySelector('#cpCopy');
      if (copyBtn) copyBtn.onclick = () => this.copyCode();
      node.querySelector('#cpAttack').onclick = () => this.attack();
      node.querySelector('#cpAuto').onclick = () => this.toggleAuto();
      this.render();
      this.startPoll();
    },

    closeLayer(keepRoom) {
      this.stopPoll();
      this.auto = false;
      const el = this.layer || document.getElementById('coopLayer');
      if (el && el.parentNode) el.parentNode.removeChild(el);
      this.layer = null;
      if (!keepRoom) { this.code = ''; this.slot = 0; this.room = null; this.charged = false; }
    },

    copyCode() {
      const code = this.code || '';
      const done = () => toast(`방 코드 ${code} 를 복사했어요`, 'good', 1800);
      /* 복사는 https/localhost 에서만 되므로, 안 되면 코드를 다시 크게 읽어 준다 */
      const fail = () => toast(`방 코드는 ${code} 예요 — 친구에게 직접 알려 주세요`, 'warn', 3200);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
          navigator.clipboard.writeText(code).then(done).catch(fail);
          return;
        }
      } catch (e) { /* 무시 */ }
      fail();
    },

    render() {
      const node = this.layer;
      const room = this.room;
      if (!node || !room) return;
      const players = room.players || {};
      const p1 = players['1'] || players[1];
      const p2 = players['2'] || players[2];
      const status = room.status;
      /* 상단 보스 HP */
      const pct = Math.max(0, Math.min(100, (room.hp / (room.maxHp || 1)) * 100));
      const bar = node.querySelector('#cpBossHp');
      if (bar) {
        bar.style.width = pct + '%';
        bar.classList.toggle('low', pct <= 25);
      }
      const barTxt = node.querySelector('#cpBossHpTxt');
      if (barTxt) barTxt.textContent = `${Math.max(0, Math.round(room.hp)).toLocaleString('ko-KR')} / ${(room.maxHp || 0).toLocaleString('ko-KR')}`;
      /* 11차 패치 — 2P 합류로 다시 계산된 보스 레벨 · 2인 난이도 배율 */
      const nameEl = node.querySelector('#cpBossName');
      if (nameEl) {
        const duo = (room.duo && room.duo.mul)
          ? `<span class="cp-duo" title="두 사람의 전력으로 다시 계산된 난이도">2인 ×${room.duo.mul}</span>` : '';
        nameEl.innerHTML = `${esc(Data.name(room.boss))} <em>Lv.${room.bossLv || 1}</em>${duo}`;
      }
      /* 기다리는 중 / 진행 중 */
      const wait = node.querySelector('#cpWait');
      if (wait) wait.classList.toggle('hidden', status !== 'waiting');
      const body = node.querySelector('#cpBody');
      if (body) body.classList.toggle('hidden', status === 'waiting');
      const acts = node.querySelector('#cpActions');
      if (acts) acts.classList.toggle('hidden', status !== 'battle');
      /* 플레이어 카드 */
      const box = node.querySelector('#cpPlayers');
      if (box) {
        const card = (p, slot) => {
          if (!p) {
            return `<div class="cp-p wait"><div class="cp-p-t">${slot}P</div>
              <div class="cp-p-n">친구를 기다리는 중…</div></div>`;
          }
          const hpPct = Math.max(0, Math.min(100, (p.lead.hp / (p.lead.maxHp || 1)) * 100));
          const me = slot === this.slot;
          return `<div class="cp-p ${me ? 'me' : ''} ${p.lead.hp <= 0 ? 'faint' : ''} ${p.left ? 'gone' : ''}">
            <div class="cp-p-t">${slot}P${me ? ' · 나' : ''}</div>
            <div class="cp-p-n">${esc(p.nick)} <em>${esc(p.lead.name)} Lv.${p.lead.lv}</em></div>
            <div class="cp-hp"><i style="width:${hpPct}%"></i><span>${Math.max(0, Math.round(p.lead.hp))}/${p.lead.maxHp}</span></div>
            <div class="cp-p-a">${p.actions || 0}회 공격${p.lead.hp <= 0 ? ' · 기절' : ''}</div>
          </div>`;
        };
        box.innerHTML = card(p1, 1) + card(p2, 2);
      }
      /* 합동 로그 */
      const log = node.querySelector('#cpLog');
      if (log) {
        const items = (room.log || []).slice(-8).reverse();
        log.innerHTML = items.map(x => `<div class="cp-l ${x.kind || ''} ${x.slot === this.slot ? 'mine' : ''}">${esc(x.text)}</div>`).join('')
          || '<div class="cp-l">아직 공격 기록이 없어요 — 먼저 때려 보세요!</div>';
      }
      if (status === 'win') this.showWin();
      else if (status === 'lose') this.showLose();
    },

    startPoll() {
      this.stopPoll();
      this.timer = setInterval(() => this.poll(), 1100);
    },
    stopPoll() {
      if (this.timer) { clearInterval(this.timer); this.timer = 0; }
      this.auto = false;
    },
    async poll() {
      if (!this.code || !this.room) return;
      try {
        const room = await this.api('state?code=' + encodeURIComponent(this.code));
        this.room = room;
        this.lastErr = '';
        if (room.status === 'battle') this.chargeRoom();   // 대기 중에 나간 방은 차감하지 않는다
        this.render();
      } catch (e) {
        this.lastErr = e.message || '';
        if (/찾을 수 없/.test(this.lastErr) && this.room && this.room.status === 'battle') {
          /* 방이 사라졌다 (호스트가 나감) */
          this.stopPoll();
          toast('방이 닫혔어요 (호스트가 나갔어요)', 'warn', 3000);
          this.closeLayer();
        }
      }
    },

    /** 13차 패치 — 내 포켓몬이 앞으로 나가 때리는 모션 + 보스 피격 흔들림
     *  초절전에서도 transform 만 쓰는 가벼운 모션은 그대로 보여 준다(임팩트 광원만 생략). */
    attackFx(move) {
      const layer = this.layer;
      if (!layer) return;
      const ultra = document.body.classList.contains('ultra-power');
      const mine = layer.querySelector('#cpMineArt');
      const boss = layer.querySelector('#cpBossArt');
      const imp = layer.querySelector('#cpImpact');
      const mv = layer.querySelector('#cpMove');
      const again = (el, cls, ms) => {
        if (!el) return;
        el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
        setTimeout(() => el.classList.remove(cls), ms);
      };
      again(mine, 'lunge', 540);
      if (mv && move) { mv.textContent = '⚡ ' + move + '!'; again(mv, 'show', 950); }
      try { if (global.SFX && global.SFX.swish) global.SFX.swish(2); } catch (e) { /* 무시 */ }
      setTimeout(() => {
        again(boss, 'hit', 540);
        if (!ultra) again(imp, 'on', 540);
        try { if (global.SFX && global.SFX.hit) global.SFX.hit(); } catch (e) { /* 무시 */ }
      }, 170);
    },

    async attack() {
      if (this.busy || !this.room || this.room.status !== 'battle') {
        if (this.room && this.room.status === 'waiting') toast('아직 친구가 참가하지 않았어요', 'warn', 2000);
        return;
      }
      this.busy = true;
      const btn = this.layer && this.layer.querySelector('#cpAttack');
      if (btn) btn.disabled = true;
      try {
        const atk = this.myAttack();
        this.attackFx(atk.move);             // 13차 — 내 포켓몬 공격 모션 + 보스 피격
        const room = await this.api('action', { code: this.code, slot: this.slot, damage: atk.damage, move: atk.move });
        this.room = room;
        this.render();
      } catch (e) {
        toast(e.message || '공격하지 못했어요', 'warn', 2200);
      } finally {
        this.busy = false;
        if (btn && this.room && this.room.status === 'battle') btn.disabled = false;
      }
    },

    toggleAuto() {
      this.auto = !this.auto;
      const btn = this.layer && this.layer.querySelector('#cpAuto');
      if (btn) {
        btn.classList.toggle('primary', this.auto);
        btn.classList.toggle('ghost', !this.auto);
        btn.textContent = this.auto ? '자동 중지' : '자동';
      }
      if (this.auto) this.autoLoop();
      else toast('자동 공격을 멈췄어요', undefined, 1600);
    },

    async autoLoop() {
      if (!this.auto) return;
      if (this.room && this.room.status === 'battle') await this.attack();
      if (!this.auto) return;
      if (this.room && this.room.status !== 'battle') { this.auto = false; return; }
      setTimeout(() => this.autoLoop(), 1300);
    },

    /* ---------------- 결과 ---------------- */
    showWin() {
      const node = this.layer;
      const box = node && node.querySelector('#cpResult');
      if (!box) return;
      if (!box.classList.contains('hidden') && box.dataset.state === 'win') {
        /* 이미 승리 카드가 떠 있으면 포획 성공 표시만 갱신한다 */
        const cb = box.querySelector('#cpCatch');
        if (cb && this.captured) {
          cb.disabled = true;
          cb.textContent = `${Data.name(this.captured.id)} 포획 완료 ✓`;
        }
        return;
      }
      box.dataset.state = 'win';
      box.classList.remove('hidden');
      const acts = node.querySelector('#cpActions');
      if (acts) acts.classList.add('hidden');
      const rw = this.rewards();
      box.innerHTML = `<div class="cp-res-card win">
        <h3>🎉 협동 레이드 성공!</h3>
        <p class="cp-res-sub">두 사람이 함께 ${Data.name(this.room.boss)}을(를) 쓰러뜨렸어요.
          보상은 <b>경험치</b>, 그리고 <b>10% 확률</b>로 TSSR 아이템이 떨어집니다.</p>
        <div class="cp-res-rw">${rw.html}</div>
        <div class="cp-res-btns" id="cpResBtns"></div>
      </div>`;
      const btnBox = box.querySelector('#cpResBtns');
      const catchBtn = document.createElement('button');
      catchBtn.className = 'btn primary wide';
      catchBtn.id = 'cpCatch';
      catchBtn.textContent = this.captured ? `${Data.name(this.captured.id)} 포획 완료 ✓` : '프리미어볼로 포획하기';
      catchBtn.disabled = !!this.captured;
      catchBtn.onclick = () => this.openCapture();
      btnBox.appendChild(catchBtn);
      const close = document.createElement('button');
      close.className = 'btn ghost wide';
      close.textContent = '확인';
      close.onclick = () => { this.quit(true); };
      btnBox.appendChild(close);
    },

    showLose() {
      const node = this.layer;
      const box = node && node.querySelector('#cpResult');
      if (!box) return;
      if (box.dataset.state === 'lose') return;
      box.dataset.state = 'lose';
      box.classList.remove('hidden');
      const acts = node.querySelector('#cpActions');
      if (acts) acts.classList.add('hidden');
      box.innerHTML = `<div class="cp-res-card lose">
        <h3>협동 레이드 실패…</h3>
        <p class="cp-res-sub">두 사람이 모두 쓰러졌어요. 새 방에서 다시 도전해 보세요.</p>
        <div class="cp-res-btns"><button class="btn primary wide" id="cpLoseClose">확인</button></div>
      </div>`;
      box.querySelector('#cpLoseClose').onclick = () => this.quit(true);
    },

    /** 승리 보상 (각자 폰에서 자기 계정으로) — 11차 패치: 경험치만 + 10% 확률 TSSR 1종 */
    rewards() {
      const room = this.room || {};
      const tier = room.tier || this.tier;
      const chip = [];
      if (this.rewarded) {
        return { html: `<div class="cp-rw-line">보상은 이미 받았어요 ✓</div>` };
      }
      this.rewarded = true;
      const exp = S().coopExp(tier);
      const roster = [this.myLead()].filter(Boolean);   // 13차 — 출전한 포켓몬이 경험치를 받는다
      grantExp(roster, exp);
      /* 10% 확률로 TSSR 1종 (신화의 알 · 특훈 왕관 · 이로치 캡슐) */
      const tssr = S().coopTssr();
      if (tssr) {
        if (tssr.indexOf('egg-') === 0) S().addEgg(tssr, 1);
        else S().addItem(tssr, 1);
      }
      S().s.stats.coopWins = (S().s.stats.coopWins || 0) + 1;
      S().questAdd('raidWin', 1);
      S().questAdd('battleWin', 1);
      S().save();
      if (global.UI.syncHud) global.UI.syncHud();
      chip.push(`경험치 +${exp.toLocaleString('ko-KR')}`);
      if (tssr) {
        const label = tssr.indexOf('egg-') === 0
          ? GX().entryName({ kind: 'egg', id: tssr })
          : Data.itemName(tssr);
        chip.push(`🌈 TSSR! ${label} +1`);
        toast(`🌈 TSSR 아이템! ${label} +1 — 10%의 행운!`, 'good', 4000);
        if (global.SFX && global.SFX.levelUp) global.SFX.levelUp(1);
      }
      return { html: chip.map(t => `<span class="cp-rw-chip${t.indexOf('TSSR') >= 0 ? ' tssr' : ''}">${t}</span>`).join('') };
    },

    /* ---------------- 프리미어볼 포획 (양쪽 모두 각자 기회) ---------------- */
    openCapture() {
      const room = this.room || {};
      const tier = room.tier || this.tier;
      const cfg = this.cfg(tier);
      const mon = Data.mon(room.boss);
      const total = cfg.premier;
      this.miss = 0;
      let left = total;
      const html = `<div class="sheet-grip"></div>
        <h3>프리미어볼 포획</h3>
        <p class="sheet-sub">${mon.name}이(가) 기절했다! 프리미어볼로 포획할 기회예요.</p>
        <div class="co-stage" id="coStage">
          <div class="co-mon" id="coMon">${global.UI.imgArt(mon.id, false)}</div>
          <div class="co-ball" id="coBall" aria-hidden="true"></div>
          <div class="co-flash" id="coFlash" aria-hidden="true"></div>
        </div>
        <div class="cap-odds">
          <div class="co-l">프리미어볼 1개당 포획 확률</div>
          <div class="co-v" id="cpOdds">약 0%</div>
          <div class="co-sub">Lv.${room.bossLv} · 남은 볼 <b id="cpLeft">${left}</b>개</div>
          <div class="co-total" id="cpTotal"></div>
          <div class="co-sub cp-iv-note">이번 포획은 개체값 <b>S~SSS 확정</b></div>
        </div>
        <div style="display:grid;gap:8px;margin-top:14px">
          <button class="btn primary wide" id="cpThrow">프리미어볼 던지기</button>
          <button class="btn ghost wide" id="cpAutoCatch">자동 포획</button>
          <button class="btn ghost wide" id="cpGiveUp">포기하고 닫기</button>
        </div>`;
      let done = false;
      let busy = false;
      let autoOn = false;
      global.UI.modal(html, (root) => {
        const ball = root.querySelector('#coBall');
        const monEl = root.querySelector('#coMon');
        const flash = root.querySelector('#coFlash');
        const throwBtn = root.querySelector('#cpThrow');
        const autoBtn = root.querySelector('#cpAutoCatch');
        const ultra = document.body.classList.contains('ultra-power');

        const paint = () => {
          const chance = global.BattleEngine.premierChanceOf(room.boss, room.bossLv, room.maxHp, this.miss, tier);
          const pct = Math.max(1, Math.round(chance * 100));
          const totalPct = this.coopTotalChance(left, room);
          root.querySelector('#cpOdds').textContent = `약 ${pct}%`;
          root.querySelector('#cpLeft').textContent = String(left);
          root.querySelector('#cpTotal').innerHTML = left > 0
            ? `남은 볼 ${left}개를 모두 던지면 약 <b>${totalPct}%</b>` : '볼을 모두 썼어요';
          throwBtn.disabled = left <= 0 || done || busy;
          throwBtn.textContent = done ? '포획 완료 ✓'
            : busy ? '볼을 던지는 중…'
            : `프리미어볼 던지기 (${left}) · 약 ${pct}%`;
          autoBtn.disabled = done || left <= 0;
        };

        /** 잡혔을 때 — 개체 생성·박스 합류·결과 갱신 (11차: 개체값 S~SSS 확정) */
        const finishCaught = () => {
          done = true;
          autoOn = false;
          const c = S().creature(room.boss, {
            level: Math.min(100, room.bossLv), origin: 'raid',
            iv: S().coopCatchIv(),
            shinyRate: S().shinyRate(cfg.shinyRate)
          });
          S().addCreature(c);
          S().caught(room.boss);
          S().questAdd('catch', 1);
          S().save();
          this.captured = c;
          paint();
          setTimeout(() => {
            global.UI.closeModal();
            const coopCp = S().cpOf(c).cp;
            toast(`축하합니다! ${Data.name(c.id)} 포획 성공! (${S().grade(c.iv).g}등급 · CP ${coopCp.toLocaleString('ko-KR')})`, 'good', 3200);
            if (this.layer) this.render();
            this.showWin();
          }, 520);
        };

        const setAuto = (on, silent) => {
          autoOn = !!on;
          autoBtn.textContent = autoOn ? '자동 포획 중지' : '자동 포획';
          autoBtn.classList.toggle('primary', autoOn);
          autoBtn.classList.toggle('ghost', !autoOn);
          if (autoOn) { if (!busy && !done && left > 0) doThrow(true); }
          else if (!silent) toast('자동 포획을 멈췄어요', undefined, 1500);
        };

        /**
         * 13차 패치 — 볼이 날아가 포켓몬을 담고 흔들린 뒤
         *   성공: 딸깍 + 빛 / 실패: 볼이 터지며 포켓몬이 튕겨 나온다.
         *   초절전에서도 transform 만 쓰는 이 모션은 그대로 보여 주고, 화면 광원(flash)만 생략한다.
         */
        const throwBall = (onEnd) => {
          if (busy || done || left <= 0) return;
          busy = true;
          paint();
          const chance = global.BattleEngine.premierChanceOf(room.boss, room.bossLv, room.maxHp, this.miss, tier);
          const willCatch = Math.random() < chance;
          left -= 1;
          ball.className = 'co-ball';
          void ball.offsetWidth;
          ball.classList.add('fly');
          try { if (global.SFX && global.SFX.ballThrow) global.SFX.ballThrow(); } catch (e) { /* 무시 */ }
          setTimeout(() => {
            ball.classList.remove('fly');
            ball.classList.add('on');
            monEl.classList.add('absorb');            // 빨려 들어간다
            setTimeout(() => {
              ball.classList.add(willCatch ? 'shake3' : 'shake1');
              try { if (global.SFX && global.SFX.shake) global.SFX.shake(willCatch ? 3 : 1); } catch (e) { /* 무시 */ }
              setTimeout(() => {
                if (willCatch) {
                  ball.classList.add('caught');
                  if (!ultra && flash) { flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on'); }
                  try { if (global.SFX && global.SFX.catchSuccess) global.SFX.catchSuccess(); } catch (e) { /* 무시 */ }
                  busy = false;
                  paint();
                  if (onEnd) onEnd(true);
                  return;
                }
                ball.classList.add('break');          // 실패 — 볼이 터지고 튕겨 나온다
                monEl.classList.remove('absorb');
                monEl.classList.add('return');
                setTimeout(() => monEl.classList.remove('return'), 480);
                try { if (global.SFX && global.SFX.catchBreak) global.SFX.catchBreak(); } catch (e) { /* 무시 */ }
                busy = false;
                if (onEnd) onEnd(false);
              }, willCatch ? 1150 : 620);
            }, 240);
          }, 560);
        };

        const doThrow = (auto) => {
          if (done || busy || left <= 0) return;
          throwBall((caught) => {
            if (caught) { finishCaught(); return; }
            this.miss += 1;
            if (left <= 0) {
              setAuto(false, true);
              paint();
              toast(`${mon.name}이(가) 도망갔다… 다음에 다시 도전!`, 'warn', 3000);
              setTimeout(() => { if (!done) global.UI.closeModal(); }, 620);
              return;
            }
            paint();
            if (auto && autoOn) setTimeout(() => { if (autoOn && !done) doThrow(true); }, 520);
          });
        };

        paint();
        throwBtn.onclick = () => doThrow(false);
        autoBtn.onclick = () => {
          if (done || left <= 0) return;
          setAuto(!autoOn);
        };
        root.querySelector('#cpGiveUp').onclick = () => { autoOn = false; global.UI.closeModal(); };
      }, { tall: false });
    },

    coopTotalChance(left, room) {
      if (!left) return 0;
      let missP = 1;
      for (let i = 0; i < left; i++) {
        const p = global.BattleEngine.premierChanceOf(room.boss, room.bossLv, room.maxHp, this.miss + i, room.tier);
        missP *= (1 - p);
      }
      return Math.max(1, Math.round((1 - missP) * 100));
    },

    quit(silent) {
      if (this.code && this.slot) {
        try { this.api('leave', { code: this.code, slot: this.slot }); } catch (e) { /* 무시 */ }
      }
      this.closeLayer();
      if (!silent) toast('협동 레이드를 나왔어요', undefined, 1800);
      if (global.UI.Tabs && global.UI.Tabs.current === 'raid') Screens.raid();
    }
  };

  /* ==================================================================
     12차 패치 — ⚔️ 2인 실시간 6vs6 대전 (PvP)
     · 같은 Wi-Fi 두 폰이 4자리 코드로 방을 만들고 각자 최대 6마리로 싸운다.
     · 서버(tools/coop_server.py 의 /api/pvp/*)가 턴·HP·기절·승패의 유일한 기준이다.
     · 배틀 스냅샷은 모두 Lv.100 · ★10강화로 고정되고, 종족값은 평준화 보정으로 좁혀진다.
     · 자동 없음 — 양쪽이 턴마다 기술/교체를 손으로 고르면 서버가 스피드 순으로 처리한다.
     · 정상 승패 종료 시 양쪽 1,000코인 + 각자 1% TSSR. (기권·퇴장으로 끝나면 보상 없음)
     ================================================================== */
  const Pvp = {
    code: '', slot: 0, room: null, timer: 0, busy: false, layer: null,
    rewarded: false, lastCode: '', pending: false, swapOpen: false, polls: 0,

    cfg() {
      const g = global.GameData && GameData.PVP;
      return g || { teamSize: 6, minTeam: 1, level: 100, enhance: 10, coins: 1000, tssrDrop: 0.01 };
    },
    nick() { return (S().s.trainer && S().s.trainer.name) || '트레이너'; },

    async ping() {
      try {
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const to = ctl ? setTimeout(() => ctl.abort(), 2500) : 0;
        const r = await fetch('api/pvp/ping', { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
        if (to) clearTimeout(to);
        if (!r.ok) return false;
        const j = await r.json();
        return !!(j && j.ok);
      } catch (e) { return false; }
    },

    async api(path, body) {
      const opt = body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }
        : { cache: 'no-store' };
      const r = await fetch('api/pvp/' + path, opt);
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (!r.ok || !j || j.ok === false) {
        const err = new Error((j && j.error) || ('서버 오류 (' + r.status + ')'));
        err.payload = j;
        throw err;
      }
      return j;
    },

    /** 배틀용 스냅샷 — 원본 세이브는 그대로 두고 종족·개체값·기술만 보낸다 */
    monPayload(c) {
      const mon = Data.mon(c.id);
      const ids = [];
      ((c.moves || []).map(m => m && m.id) || []).forEach((id) => {
        const m = Data.move(id);
        if (m && m.p && ids.indexOf(id) < 0) ids.push(id);
      });
      (mon.moves || []).forEach((id) => {
        const m = Data.move(id);
        if (m && m.p && ids.indexOf(id) < 0) ids.push(id);
      });
      return {
        uid: c.uid, id: c.id, name: Data.name(c.id),
        iv: (c.iv || []).slice(0, 6), shiny: !!c.shiny,
        moves: ids.slice(0, 4)
      };
    },
    teamPayload(list) { return (list || []).slice(0, this.cfg().teamSize).map(c => this.monPayload(c)); },

    /* ---------------- 팀 고르기 ---------------- */
    /** 추천 6마리 — CP 높은 순 */
    recommend(n) {
      return S().allCreatures().slice()
        .sort((a, b) => (S().cpOf(b).cp - S().cpOf(a).cp) || (b.lv - a.lv))
        .slice(0, n || this.cfg().teamSize);
    },

    /** 팀 고르기 시트 → after(list) 로 선택한 6마리를 넘긴다 */
    openTeamPicker(after) {
      const all = S().allCreatures();
      if (!all.length) return toast('함께 싸울 친구가 없어요. 먼저 포켓몬을 잡아 주세요', 'warn', 2600);
      const max = Math.min(this.cfg().teamSize, all.length);
      let chosen = this.recommend(max).map(c => c.uid);
      const list = S().sortedBox('cp', all);
      const html = `<div class="sheet-grip"></div>
        <h3>⚔️ 출전 포켓몬 고르기</h3>
        <p class="sheet-sub">최대 <b>${max}마리</b> (1마리 이상). 배틀에 들어가면 모두 <b>Lv.100 · ★+10</b>으로 맞춰지고,
          종족값 차이는 평준화 보정으로 좁혀져요.</p>
        <div class="pvp-pick-bar">
          <span id="pvPickCount">0 / ${max}</span>
          <button class="btn sm ghost" id="pvPickReco">추천 ${max}마리</button>
          <button class="btn sm ghost" id="pvPickClear">초기화</button>
        </div>
        <div class="pvp-pick-list" id="pvPickList"></div>
        <div style="display:grid;gap:8px;margin-top:12px">
          <button class="btn primary wide" id="pvPickGo">이 팀으로 시작</button>
          <button class="btn ghost wide" id="pvPickCancel">취소</button>
        </div>`;
      global.UI.modal(html, (root) => {
        const box = root.querySelector('#pvPickList');
        const cnt = root.querySelector('#pvPickCount');
        const go = root.querySelector('#pvPickGo');
        const paint = () => {
          cnt.textContent = `${chosen.length} / ${max}`;
          go.disabled = chosen.length < this.cfg().minTeam;
          go.textContent = chosen.length ? `이 ${chosen.length}마리로 시작` : '1마리 이상 골라 주세요';
          box.innerHTML = list.map((c) => {
            const on = chosen.indexOf(c.uid) >= 0;
            const g = S().grade(c.iv);
            const cp = S().cpOf(c).cp;
            const mon = Data.mon(c.id) || { types: [] };
            return `<button class="pvp-pick ${on ? 'on' : ''}" data-pv-uid="${c.uid}">
              <span class="pp-check">${on ? '✓' : ''}</span>
              ${global.UI.imgArt(Data.artIdFor(c), c.shiny)}
              <span class="pp-tx"><b>${esc(Data.name(c.id))}${c.shiny ? ' ✦' : ''}</b>
                <em>Lv.${c.lv} · ${g.g} ${g.total}</em>
                <i>${mon.types.map(t => PType.ko(t)).join('·')}</i></span>
              <span class="pp-cp">CP ${cp.toLocaleString('ko-KR')}</span>
            </button>`;
          }).join('');
          box.querySelectorAll('[data-pv-uid]').forEach((n) => {
            n.onclick = () => {
              const uid = n.dataset.pvUid;
              const i = chosen.indexOf(uid);
              if (i >= 0) chosen.splice(i, 1);
              else if (chosen.length >= max) return toast(`최대 ${max}마리까지 고를 수 있어요`, 'warn', 1800);
              else chosen.push(uid);
              if (global.SFX) global.SFX.tap();
              paint();
            };
          });
        };
        root.querySelector('#pvPickReco').onclick = () => { chosen = this.recommend(max).map(c => c.uid); paint(); };
        root.querySelector('#pvPickClear').onclick = () => { chosen = []; paint(); };
        root.querySelector('#pvPickCancel').onclick = () => global.UI.closeModal();
        go.onclick = () => {
          const picked = chosen.map(uid => all.find(c => c.uid === uid)).filter(Boolean);
          if (!picked.length) return;
          global.UI.closeModal();
          if (typeof after === 'function') after(picked);
        };
        paint();
      }, { tall: true });
    },

    /* ---------------- 방 만들기 / 참가 ---------------- */
    openSheet() {
      const html = `<div class="sheet-grip"></div>
        <h3>⚔️ 2인 실시간 대전</h3>
        <p class="sheet-sub">같은 Wi-Fi 의 두 폰이 <b>4자리 코드</b>로 방을 만들고,
          각자 최대 <b>6마리</b>로 6vs6 승부를 겨뤄요.<br>
          모두 Lv.100 · ★+10으로 맞춰지고, 턴마다 기술·교체를 직접 골라요. (자동 없음)</p>
        <div class="pvp-rule-line">정상 승패로 끝나면 <b>양쪽 모두 1,000코인</b> · 각자 <b>1%</b> 확률로 TSSR 아이템</div>
        <div style="display:grid;gap:8px;margin-top:12px">
          <button class="btn primary wide" id="pvpCreate">방 만들기 (내가 1P)</button>
          <button class="btn ghost wide" id="pvpJoinBtn">코드로 참가하기</button>
        </div>
        <div class="coop-join-row hidden" id="pvpJoinRow">
          <input id="pvpCode" class="qty-input" type="text" inputmode="numeric" maxlength="4" placeholder="4자리 코드" aria-label="방 코드 4자리">
          <button class="btn primary" id="pvpJoinGo">참가</button>
        </div>
        <p class="hint">서버는 <b>실행하기.command</b>(맥)로 켠 로컬 서버에서만 열려요. 정적 웹 호스팅에서는 안내만 나옵니다.</p>`;
      global.UI.modal(html, (root) => {
        root.querySelector('#pvpCreate').onclick = () => {
          global.UI.closeModal();
          setTimeout(() => this.openTeamPicker(list => this.create(list)), 120);
        };
        root.querySelector('#pvpJoinBtn').onclick = () => {
          const row = root.querySelector('#pvpJoinRow');
          row.classList.toggle('hidden');
          const inp = root.querySelector('#pvpCode');
          if (inp) inp.focus();
        };
        const go = () => {
          const code = (root.querySelector('#pvpCode').value || '').replace(/[^0-9]/g, '').slice(0, 4);
          if (code.length !== 4) return toast('4자리 숫자 코드를 입력해 주세요', 'warn', 2000);
          global.UI.closeModal();
          setTimeout(() => this.openTeamPicker(list => this.join(code, list)), 120);
        };
        root.querySelector('#pvpJoinGo').onclick = go;
        root.querySelector('#pvpCode').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
      }, { tall: true });
    },

    async create(list) {
      if (!(await this.ping())) return this.noServer();
      try {
        const room = await this.api('create', { nick: this.nick(), team: this.teamPayload(list) });
        this.code = room.code; this.slot = 1; this.room = room;
        this.rewarded = false; this.pending = false; this.swapOpen = false; this.lastCode = room.code;
        this.openLayer();
        toast(`방을 만들었어요! 코드 ${room.code} — 친구에게 알려 주세요`, 'good', 3600);
      } catch (e) { toast(e.message || '방을 만들지 못했어요', 'bad', 3200); }
    },

    async join(code, list) {
      if (!(await this.ping())) return this.noServer();
      try {
        const room = await this.api('join', { code: code, nick: this.nick(), team: this.teamPayload(list) });
        this.code = room.code; this.slot = 2; this.room = room;
        this.rewarded = false; this.pending = false; this.swapOpen = false; this.lastCode = room.code;
        this.openLayer();
        toast('대전에 참가했어요! 상대의 기술을 기다리는 중…', 'good', 2600);
      } catch (e) { toast(e.message || '참가하지 못했어요', 'bad', 3200); }
    },

    noServer() {
      toast('2인 실시간 대전은 맥에서 실행하기.command 로 서버를 켰을 때만 쓸 수 있어요.\n(같은 Wi-Fi에서 두 폰이 함께 접속)', 'warn', 5200);
      return false;
    },

    /* ---------------- 화면 ---------------- */
    openLayer() {
      this.closeLayer(true);
      const room = this.room || {};
      const node = document.createElement('div');
      node.id = 'pvpLayer';
      node.className = 'pvp-layer';
      node.setAttribute('role', 'dialog');
      node.setAttribute('aria-label', '2인 실시간 대전');
      node.innerHTML = `
        <div class="pv-top">
          <button class="pv-quit" id="pvQuit" aria-label="대전 나가기">✕</button>
          <div class="pv-title">⚔️ 2인 대전 · 6vs6</div>
          <div class="pv-code" id="pvCode">${room.code || '----'}</div>
        </div>
        <div class="pv-board">
          <div class="pv-panel foe" id="pvFoe"></div>
          <div class="pv-center">
            <div class="pv-foe-art" id="pvFoeArt"></div>
            <div class="pv-round" id="pvRound">ROUND 1</div>
            <div class="pv-my-art" id="pvMyArt"></div>
          </div>
          <div class="pv-panel mine" id="pvMine"></div>
        </div>
        <div class="pv-log" id="pvLog" aria-live="polite"></div>
        <div class="pv-controls" id="pvControls"></div>
        <div class="pv-result hidden" id="pvResult"></div>
        <canvas class="pv-fireworks hidden" id="pvFireworks"></canvas>`;
      /* #app 안에 넣어야 시트(#modalLayer, z-index 110)가 대전 화면 위에 뜬다 */
      (document.getElementById('app') || document.body).appendChild(node);
      this.layer = node;
      node.querySelector('#pvQuit').onclick = () => this.quit();
      this.render();
      this.startPoll();
    },

    closeLayer(keepRoom) {
      this.stopPoll();
      const el = this.layer || document.getElementById('pvpLayer');
      if (el && el.parentNode) el.parentNode.removeChild(el);
      this.layer = null;
      this.pending = false;
      this.swapOpen = false;
      if (!keepRoom) { this.code = ''; this.slot = 0; this.room = null; }
    },

    startPoll() {
      this.stopPoll();
      this.timer = setInterval(() => this.poll(), 900);
    },
    stopPoll() { if (this.timer) { clearInterval(this.timer); this.timer = 0; } },

    async poll() {
      if (!this.code || !this.room) return;
      try {
        const room = await this.api('state?code=' + encodeURIComponent(this.code));
        const prevRound = this.room && this.room.round;
        this.room = room;
        if (prevRound !== undefined && room.round !== prevRound) this.pending = false;
        if (room.status === 'battle' && room.turn && !room.turn[this.slot]) this.pending = false;
        this.render();
      } catch (e) {
        if (/찾을 수 없/.test(e.message || '')) {
          this.stopPoll();
          toast('방이 닫혔어요 (상대가 나갔어요)', 'warn', 3000);
          this.closeLayer();
          if (global.UI.Tabs && global.UI.Tabs.current === 'raid') Screens.raid();
        }
      }
    },

    /* ---------------- 상태 읽기 도우미 ---------------- */
    side(n) { return (this.room && this.room.players && (this.room.players[String(n)] || this.room.players[n])) || null; },
    mine() { return this.side(this.slot); },
    foe() { return this.side(this.slot === 1 ? 2 : 1); },
    activeOf(p) { return (p && p.team && p.team[p.active]) || null; },

    ballsHtml(p, opts) {
      const o = opts || {};
      const team = (p && p.team) || [];
      const alive = team.filter(x => !x.fainted).length;
      return `<div class="pv-balls" aria-label="남은 포켓몬 ${alive}/${team.length}">` +
        team.map((x, i) => `<span class="pv-ball ${x.fainted ? 'out' : ''} ${i === p.active ? 'on' : ''} ${x.shiny ? 'shiny' : ''}" title="${esc(x.name)} ${x.hp}/${x.maxHp}">${x.fainted ? '·' : (i + 1)}</span>`).join('') +
        `</div>`;
    },

    hpHtml(m, extra) {
      if (!m) return '';
      const pct = Math.max(0, Math.min(100, (m.hp / (m.maxHp || 1)) * 100));
      return `<div class="pv-hp ${pct <= 25 ? 'low' : ''}" ${extra || ''}><i style="width:${pct}%"></i><span>${Math.max(0, Math.round(m.hp))} / ${m.maxHp}</span></div>`;
    },

    render() {
      const node = this.layer;
      const room = this.room;
      if (!node || !room) return;
      const me = this.mine(), foe = this.foe();
      const myA = this.activeOf(me), foeA = this.activeOf(foe);
      const codeEl = node.querySelector('#pvCode');
      if (codeEl) codeEl.textContent = room.code || '----';
      const roundEl = node.querySelector('#pvRound');
      if (roundEl) roundEl.textContent = room.status === 'waiting' ? '친구를 기다리는 중…' : 'ROUND ' + (room.round || 1);

      /* 상대 패널 */
      const foeBox = node.querySelector('#pvFoe');
      if (foeBox) {
        foeBox.innerHTML = `<div class="pv-p-head"><b>${esc((foe && foe.nick) || '상대')}</b><em>${foe ? '남은 ' + ((foe.team || []).filter(x => !x.fainted).length) + '/6' : '기다리는 중'}</em></div>
          ${this.ballsHtml(foe || { team: [], active: 0 })}` +
          (foeA ? `<div class="pv-p-mon"><b>${esc(foeA.name)}</b>${foeA.shiny ? ' <span class="pv-sh">✦</span>' : ''}<em>Lv.${foeA.lv}</em>
            <i>CP ${(foeA.cp || 0).toLocaleString('ko-KR')}</i></div>${this.hpHtml(foeA)}` : '<div class="pv-p-mon"><b>상대를 기다리는 중…</b></div>');
      }
      /* 내 패널 */
      const myBox = node.querySelector('#pvMine');
      if (myBox) {
        myBox.innerHTML = `<div class="pv-p-head"><b>${esc((me && me.nick) || this.nick())} · 나</b><em>${me ? '남은 ' + ((me.team || []).filter(x => !x.fainted).length) + '/6' : ''}</em></div>
          ${this.ballsHtml(me || { team: [], active: 0 })}` +
          (myA ? `<div class="pv-p-mon"><b>${esc(myA.name)}</b>${myA.shiny ? ' <span class="pv-sh">✦</span>' : ''}<em>Lv.${myA.lv}</em>
            <i>CP ${(myA.cp || 0).toLocaleString('ko-KR')}</i></div>${this.hpHtml(myA)}` : '');
      }
      /* 중앙 일러스트 */
      const foeArt = node.querySelector('#pvFoeArt');
      if (foeArt) {
        foeArt.innerHTML = foeA
          ? global.UI.imgArt(Data.artIdFor({ id: foeA.id, mega: 0 }), !!foeA.shiny) + `<em>${esc(foeA.name)}</em>`
          : '<span class="pv-wait">상대를 기다리는 중…<b>' + (room.code || '') + '</b></span>';
      }
      const myArt = node.querySelector('#pvMyArt');
      if (myArt) {
        myArt.innerHTML = myA
          ? global.UI.imgArt(Data.artIdFor({ id: myA.id, mega: 0 }), !!myA.shiny) + `<em>${esc(myA.name)}</em>`
          : '';
      }
      /* 로그 */
      const log = node.querySelector('#pvLog');
      if (log) {
        const items = (room.log || []).slice(-9);
        log.innerHTML = items.map(x => `<div class="pv-l ${x.kind || ''} ${x.slot === this.slot ? 'mine' : ''}">${esc(x.text)}</div>`).join('')
          || '<div class="pv-l sys">아직 기록이 없어요 — 기술을 골라 첫 턴을 시작하세요!</div>';
      }
      /* 조작 */
      this.renderControls(me, foeA, myA);

      if (room.status === 'waiting') this.showWait();
      if (room.status === 'done') this.showResult();
    },

    renderControls(me, foeA, myA) {
      const box = this.layer && this.layer.querySelector('#pvControls');
      if (!box) return;
      const room = this.room;
      if (room.status === 'waiting') {
        box.innerHTML = `<div class="pv-waitbox"><b>친구를 기다리는 중…</b>
          <span>같은 Wi-Fi 에서 친구가 코드 <b>${room.code}</b> 로 참가하면 시작해요</span>
          <button class="btn ghost" id="pvCopy">코드 복사</button></div>`;
        const c = box.querySelector('#pvCopy');
        if (c) c.onclick = () => {
          try {
            if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(room.code); }
          } catch (e) { /* 무시 */ }
          toast(`방 코드는 ${room.code} 예요 — 친구에게 직접 알려 주세요`, 'good', 2600);
        };
        return;
      }
      if (room.status === 'done') { box.innerHTML = ''; return; }
      if (room.status === 'rematch') {
        const asked = !!(me && me.rematch);
        box.innerHTML = `<div class="pv-waiting"><b>${asked ? '다시 붙기를 기다리는 중…' : '상대가 다시 붙기를 원해요'}</b>
          <span>${asked ? '상대가 수락하면 새 승부가 시작돼요' : '아래 <b>다시 붙기</b>를 누르면 바로 새 승부!'}</span></div>`;
        return;
      }
      if (!me || !myA) { box.innerHTML = ''; return; }
      if (this.pending) {
        box.innerHTML = `<div class="pv-waiting"><b>상대의 선택을 기다리는 중…</b><span>두 사람이 고르면 서버가 턴을 진행해요</span></div>`;
        return;
      }
      if (me.needSwitch) {
        box.innerHTML = `<div class="pv-need"><b>기절했어요! 다음 포켓몬을 골라 주세요</b></div>` +
          this.switchListHtml(me) + `<div class="pv-switch-cancel"><button class="btn ghost sm" id="pvSwapCancel">취소</button></div>`;
        this.bindSwitch(box, me);
        const cancel = box.querySelector('#pvSwapCancel');
        if (cancel) cancel.onclick = () => { this.swapOpen = false; this.render(); };
        return;
      }
      if (this.swapOpen) {
        box.innerHTML = `<div class="pv-need"><b>교체할 포켓몬을 골라 주세요</b><span>교체하면 이번 턴에는 상대 기술을 먼저 맞아요</span></div>` +
          this.switchListHtml(me) + `<div class="pv-switch-cancel"><button class="btn ghost sm" id="pvSwapCancel">취소</button></div>`;
        this.bindSwitch(box, me);
        const cancel = box.querySelector('#pvSwapCancel');
        if (cancel) cancel.onclick = () => { this.swapOpen = false; this.render(); };
        return;
      }
      const moves = myA.moves || [];
      box.innerHTML = `<div class="pv-moves">` + moves.map((m, i) => {
        const info = Data.move(m.id) || { n: '기술', t: 'normal', p: 0 };
        const badge = foeA ? PType.effBadge(PType.effectiveness(info.t, (Data.mon(foeA.id) || {}).types || [])) : { key: 'normal', multText: '' };
        const cls = badge.key === 'super' ? 'super' : badge.key === 'weak' ? 'weak' : badge.key === 'none' ? 'none' : '';
        return `<button class="pv-move ${cls}" data-pv-move="${i}" style="--tc:${PType.color(info.t)}">
          <span class="pvm-t">${PType.ko(info.t)}</span>
          <b>${esc(info.n)}</b>
          <em>위력 ${info.p}${info.c === 's' ? ' · 특수' : ' · 물리'}</em>
          <span class="pvm-b ${badge.key}">${badge.multText || ''}</span>
        </button>`;
      }).join('') + `</div>
        <div class="pv-sub">
          <button class="btn ghost wide" id="pvSwapOpen">🔄 포켓몬 교체</button>
          <span class="pv-pend" id="pvPend">${(room.turn && room.turn[this.slot]) ? '선택 완료 — 상대를 기다리는 중' : ''}</span>
        </div>`;
      box.querySelectorAll('[data-pv-move]').forEach((n) => {
        n.onclick = () => this.submitMove(Number(n.dataset.pvMove));
      });
      const sw = box.querySelector('#pvSwapOpen');
      if (sw) sw.onclick = () => { this.swapOpen = true; this.render(); };
    },

    switchListHtml(me) {
      const team = (me && me.team) || [];
      return `<div class="pv-switch-list">` + team.map((x, i) => {
        const off = x.fainted || i === me.active;
        return `<button class="pv-sw ${off ? 'off' : ''}" data-pv-sw="${i}" ${off ? 'disabled' : ''}>
          <span class="sw-n">${i + 1}</span><b>${esc(x.name)}${x.shiny ? ' ✦' : ''}</b>
          <em>${x.fainted ? '기절' : Math.max(0, Math.round(x.hp)) + '/' + x.maxHp}</em>
        </button>`;
      }).join('') + `</div>`;
    },
    bindSwitch(box, me) {
      box.querySelectorAll('[data-pv-sw]').forEach((n) => {
        n.onclick = () => {
          const to = Number(n.dataset.pvSw);
          if (to === me.active) return;
          this.submitSwitch(to);
        };
      });
    },

    async submitMove(idx) {
      if (this.busy || this.pending) return;
      this.busy = true;
      try {
        const room = await this.api('move', { code: this.code, slot: this.slot, move: idx });
        this.room = room;
        this.pending = !!(room.turn && room.turn[this.slot]) && room.status === 'battle';
        this.swapOpen = false;
        if (global.SFX && global.SFX.tap) global.SFX.tap();
        this.render();
      } catch (e) { toast(e.message || '기술을 쓰지 못했어요', 'warn', 2400); }
      finally { this.busy = false; }
    },
    async submitSwitch(to) {
      if (this.busy || this.pending) return;
      this.busy = true;
      try {
        const room = await this.api('switch', { code: this.code, slot: this.slot, to: to });
        this.room = room;
        this.pending = !!(room.turn && room.turn[this.slot]) && room.status === 'battle';
        this.swapOpen = false;
        if (global.SFX && global.SFX.tap) global.SFX.tap();
        this.render();
      } catch (e) { toast(e.message || '교체하지 못했어요', 'warn', 2400); }
      finally { this.busy = false; }
    },

    showWait() { /* renderControls 가 대기 안내를 그린다 */ },

    /* ---------------- 결과 (승리 폭죽 · 패배 응원) ---------------- */
    showResult() {
      const node = this.layer;
      const room = this.room;
      const box = node && node.querySelector('#pvResult');
      if (!box || !room || room.status !== 'done') return;
      if (box.dataset.code === room.code && box.dataset.done === '1') return;
      box.dataset.code = room.code;
      box.dataset.done = '1';
      box.classList.remove('hidden');
      const win = room.winner === this.slot;
      const byLeave = room.endedBy === 'leave';
      const me = this.mine() || { team: [] };
      const myA = this.activeOf(me);
      const rw = this.rewardFor(win, byLeave);
      const chips = [];
      if (rw && rw.ok) {
        chips.push(`코인 +${rw.coins.toLocaleString('ko-KR')}`);
        if (rw.tssr) chips.push(`🌈 TSSR! ${rw.tssrName} +1`);
      }
      const teamRow = (me.team || []).map((x) =>
        `<span class="pv-res-mon ${x.fainted ? 'faint' : ''}${win ? ' joy' : ''}">${global.UI.imgArt(Data.artIdFor({ id: x.id, mega: 0 }), !!x.shiny)}</span>`).join('');
      box.innerHTML = `<div class="pv-res ${win ? 'win' : 'lose'}">
        ${win ? '<canvas class="pv-fw" id="pvFw"></canvas>' : ''}
        <h3>${win ? '🏆 승리!' : '아쉬워요…'}</h3>
        <p class="pv-res-sub">${byLeave
          ? (win ? '상대가 대전을 떠났어요. 정상 승패가 아니라 보상은 없어요.' : '내가 먼저 떠나서 대전이 끝났어요. 보상은 없어요.')
          : win ? '6vs6 승부에서 이겼어요! 친구 포켓몬도 멋졌어요.' : '졌지만 멋진 승부였어요. 친구들이 다음을 응원해요!'}</p>
        <div class="pv-res-team" id="pvResTeam">${teamRow}</div>
        ${!byLeave ? `<div class="pv-cheer">${win
          ? '내 포켓몬들이 기뻐서 뛰놀고 있어요!'
          : '힘내! 다음엔 꼭 이길 수 있어!'}</div>` : ''}
        ${chips.length ? `<div class="pv-res-rw">${chips.map(c => `<span class="pv-chip${c.indexOf('TSSR') >= 0 ? ' tssr' : ''}">${c}</span>`).join('')}</div>` : ''}
        ${!byLeave ? '<div class="pv-res-note">양쪽 모두 1,000코인 · 각자 1% 확률로 TSSR 아이템</div>' : ''}
        <div class="pv-res-btns">
          <button class="btn primary wide" id="pvAgain">다시 붙기</button>
          <button class="btn ghost wide" id="pvLeave">나가기</button>
        </div>
      </div>`;
      const again = box.querySelector('#pvAgain');
      if (again) again.onclick = () => this.rematch();
      box.querySelector('#pvLeave').onclick = () => this.quit(true);
      if (win && !byLeave) {
        this.cheer(me);
        const fw = box.querySelector('#pvFw');
        if (fw) this.fireworks(fw);
        if (global.SFX && global.SFX.levelUp) global.SFX.levelUp(1);
      } else {
        if (global.SFX && global.SFX.chime) global.SFX.chime();
      }
    },

    /** 승리 폭죽 — 캔버스 파티클 */
    fireworks(canvas) {
      try {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = canvas.clientWidth || 320, h = canvas.clientHeight || 220;
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
        const g = canvas.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        const COLORS = ['#ffe17a', '#ff7a9a', '#7dffb0', '#7fd0ff', '#c9a0ff', '#ffb45c'];
        let parts = [];
        let shots = 0;
        const burst = (x, y) => {
          const col = COLORS[Math.floor(Math.random() * COLORS.length)];
          const n = 26 + Math.floor(Math.random() * 14);
          for (let i = 0; i < n; i++) {
            const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
            const sp = 1.6 + Math.random() * 2.6;
            parts.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, col: col });
          }
        };
        let raf = 0;
        const t0 = Date.now();
        const tick = () => {
          const t = Date.now() - t0;
          g.clearRect(0, 0, w, h);
          g.globalCompositeOperation = 'lighter';
          if (t < 6000 && shots < 14 && Math.random() < 0.06) { burst(20 + Math.random() * (w - 40), 16 + Math.random() * (h * 0.6)); shots++; }
          parts.forEach((p) => {
            p.x += p.vx; p.y += p.vy; p.vy += 0.045; p.vx *= 0.988; p.life -= 0.012;
            if (p.life <= 0) return;
            g.globalAlpha = Math.max(0, p.life);
            g.fillStyle = p.col;
            g.beginPath(); g.arc(p.x, p.y, 2.1, 0, Math.PI * 2); g.fill();
          });
          g.globalAlpha = 1;
          parts = parts.filter(p => p.life > 0);
          raf = requestAnimationFrame(tick);
          if (t > 6200 && !parts.length) { cancelAnimationFrame(raf); g.clearRect(0, 0, w, h); }
        };
        burst(w * 0.5, h * 0.35);
        tick();
        if (this.fwRaf) cancelAnimationFrame(this.fwRaf);
        this.fwRaf = raf;
      } catch (e) { /* 캔버스가 없으면 연출만 생략 */ }
    },

    /** 승리 — 내 포켓몬들이 뛰노는 연출 (클래스만 붙여 CSS 애니메이션) */
    cheer(me) {
      const box = this.layer && this.layer.querySelector('#pvResTeam');
      if (!box) return;
      box.querySelectorAll('.pv-res-mon').forEach((n, i) => {
        n.style.animationDelay = (i * 0.12) + 's';
      });
    },

    /** 결과 보상 — 정상 종료 1회만 */
    rewardFor(win, byLeave) {
      if (byLeave) return { ok: false, coins: 0, tssr: null };
      if (this.rewarded) return { ok: false, coins: 0, tssr: null, already: true };
      const room = this.room || {};
      const res = S().pvpReward(room.battleId || this.code, win);
      this.rewarded = true;
      if (res.ok) {
        if (global.UI.syncHud) global.UI.syncHud();
        if (res.tssr) toast(`🌈 TSSR 아이템! ${res.tssrName} +1 — 1%의 행운!`, 'good', 4000);
      }
      return res;
    },

    async rematch() {
      try {
        const room = await this.api('rematch', { code: this.code, slot: this.slot });
        this.room = room;
        this.rewarded = false;
        this.pending = false;
        this.swapOpen = false;
        const box = this.layer && this.layer.querySelector('#pvResult');
        if (box) { box.classList.add('hidden'); box.dataset.done = '0'; box.innerHTML = ''; }
        this.render();
        toast('다시 붙기! 새 승부를 시작해요', 'good', 2200);
      } catch (e) { toast(e.message || '다시 붙을 수 없어요', 'warn', 2600); }
    },

    quit(silent) {
      if (this.code && this.slot) {
        try { this.api('leave', { code: this.code, slot: this.slot }); } catch (e) { /* 무시 */ }
      }
      this.closeLayer();
      if (!silent) toast('대전을 나왔어요', undefined, 1800);
      if (global.UI.Tabs && global.UI.Tabs.current === 'raid') Screens.raid();
    }
  };
  Screens.pvp = Pvp;
  Screens.openPvpSheet = function () { Pvp.openSheet(); };

  /** 레이드 화면의 실시간 대전 카드 */
  function pvpCardHtml() {
    const st = S().s.pvp || { battles: 0, wins: 0 };
    const rec = st.battles ? Math.round((st.wins || 0) / st.battles * 100) : 0;
    return `<div class="pvp-card" id="pvpCard">
      <div class="pvp-head"><b>⚔️ 2인 실시간 대전 · 6vs6</b><span class="chip">같은 Wi-Fi · 친구와 승부</span></div>
      <p class="pvp-desc">4자리 코드로 방을 만들면 친구가 참가해 <b>6마리 대 6마리</b>로 싸워요.
        모두 <b>Lv.100 · ★+10</b>으로 평준화되고, 턴마다 기술·교체를 직접 골라요. (자동 없음)</p>
      <div class="pvp-line">${st.battles ? `전적 <b>${st.wins || 0}승 ${Math.max(0, (st.battles || 0) - (st.wins || 0))}패</b> · 승률 ${rec}%` : '첫 대전을 기다리는 중'}
        <em>정상 종료 시 양쪽 1,000코인 · 각자 1% TSSR</em></div>
      <button class="btn primary wide" id="pvpOpen">⚔️ 실시간 대전 열기</button>
    </div>`;
  }

  /** 방 만들기 · 코드로 참가 시트 (11차 패치 — 오늘 남은 횟수 표시·차단) */
  function openCoopSheet() {
    const tiers = [1, 3, 5];
    const html = `<div class="sheet-grip"></div>
      <h3>🤝 2인 협동 레이드</h3>
      <p class="sheet-sub">같은 Wi-Fi 에서 두 폰이 <b>4자리 코드</b>로 방을 만들고 함께 보스를 때려요.<br>
        보스 HP 는 서버가 하나로 관리하고, 두 화면이 1초마다 함께 갱신됩니다.</p>
      <div class="coop-tier-pick" id="coopTiers">
        ${tiers.map(t => `<button class="coop-tier ${t === Coop.tier ? 'on' : ''}" data-coop-tier="${t}">${'★'.repeat(t === 1 ? 1 : t === 3 ? 3 : 5)} ${t}성</button>`).join('')}
      </div>
      <div class="coop-pick-body" id="coopPickBody"></div>
      <p class="hint">서버는 <b>실행하기.command</b>(맥)로 켠 로컬 서버에서만 열려요. 정적 웹 호스팅에서는 안내만 나옵니다.</p>`;
    global.UI.modal(html, (root) => {
      const body = root.querySelector('#coopPickBody');
      const paint = () => {
        const b = Coop.bossFor(Coop.tier);
        const st = Coop.dayState();
        const out = st.left <= 0;
        body.innerHTML = `<div class="coop-boss-line">오늘의 ${Coop.tier}성 보스 <b>${Data.name(b.species)}</b> Lv.${b.bossLv} · 공유 HP ${b.maxHp.toLocaleString('ko-KR')}</div>
          <div class="coop-left ${out ? 'out' : ''}" id="coopSheetLeft">오늘 <b>${st.left}/${st.max}</b>회 남음${out ? ' · 내일 자정에 다시 채워져요' : ' · 친구가 오면 난이도가 함께 올라가요'}</div>
          <div style="display:grid;gap:8px;margin-top:10px">
            <button class="btn primary wide" id="coopCreate"${out ? ' disabled' : ''}>방 만들기</button>
            <button class="btn ghost wide" id="coopJoinBtn"${out ? ' disabled' : ''}>코드로 참가하기</button>
          </div>
          <div class="coop-join-row hidden" id="coopJoinRow">
            <input id="coopCode" class="qty-input" type="text" inputmode="numeric" maxlength="4" placeholder="4자리 코드" aria-label="방 코드 4자리">
            <button class="btn primary" id="coopJoinGo"${out ? ' disabled' : ''}>참가</button>
          </div>`;
        body.querySelector('#coopCreate').onclick = () => {
          if (!Coop.canPlay()) return;
          /* 13차 패치 — 출전 포켓몬을 먼저 고르고 방을 만든다 (기본 = 파트너) */
          Coop.openLeadPicker(() => Coop.create(Coop.tier));
        };
        body.querySelector('#coopJoinBtn').onclick = () => {
          if (!Coop.canPlay()) return;
          const row = body.querySelector('#coopJoinRow');
          row.classList.toggle('hidden');
          const inp = body.querySelector('#coopCode');
          if (inp) { inp.focus(); }
        };
        const go = () => {
          if (!Coop.canPlay()) return;
          const code = (body.querySelector('#coopCode').value || '').replace(/[^0-9]/g, '').slice(0, 4);
          if (code.length !== 4) return toast('4자리 숫자 코드를 입력해 주세요', 'warn', 2000);
          Coop.openLeadPicker(() => Coop.join(code));   // 13차 — 출전 포켓몬 선택 후 참가
        };
        body.querySelector('#coopJoinGo').onclick = go;
        body.querySelector('#coopCode').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
      };
      paint();
      root.querySelectorAll('[data-coop-tier]').forEach((n) => {
        n.onclick = () => {
          Coop.tier = +n.dataset.coopTier;
          root.querySelectorAll('[data-coop-tier]').forEach(x => x.classList.toggle('on', x === n));
          paint();
        };
      });
    }, { tall: true });
  }
  Screens.openCoopSheet = openCoopSheet;
  Screens.coop = Coop;

  /** 레이드 화면의 협동 레이드 카드 (11차 패치 — 오늘 남은 횟수) */
  function coopCardHtml() {
    const b = Coop.bossFor(3);
    const st = Coop.dayState();
    const out = st.left <= 0;
    return `<div class="coop-card" id="coopCard">
      <div class="coop-head"><b>🤝 2인 협동 레이드</b><span class="chip">같은 Wi-Fi · 친구와 함께</span></div>
      <p class="coop-desc">4자리 코드로 방을 만들면 친구가 참가해 <b>하나의 보스 HP</b>를 같이 깎아요.
        두 사람의 전력에 맞춰 보스가 강해지고, 둘 다 <b>경험치 · S~SSS 포획</b> 기회를 받습니다.</p>
      <div class="coop-line">오늘의 3성 보스 <b>${Data.name(b.species)}</b> Lv.${b.bossLv} · 공유 HP ${b.maxHp.toLocaleString('ko-KR')}</div>
      <div class="coop-left ${out ? 'out' : ''}" id="coopLeft">오늘 <b>${st.left}/${st.max}</b>회 남음${out ? ' · 내일 자정에 다시 채워져요' : ''}</div>
      <button class="btn primary wide" id="coopOpen"${out ? ' disabled' : ''}>🤝 협동 레이드 열기</button>
    </div>`;
  }

  global.__gacha = { eggBoostOnWin, gachaPull, hatchFlow, hatchAllFlow, playGachaFx };

  global.__screens = {
    teamFor, raidTeam, teamMaxLv, syncAfterBattle, grantExp, showBattleResult, raidFinish,
    chain, autoChainNext, continueWild, continueTrainer, requestRaidEntry, openRaidEntry, launchRaid,
    boxFilterList, boxCardsHtml, openCandySheet, openShopBuySheet, openSellSheet, openEggSellSheet, hatchAllFlow, askSaverMode,
    openAccDex, openAccSellSheet,
    wakePartner, saverBump, saverStop, chainStop, startWild, startTrainer, startChallenge, startColosseum,
    openColosseumEntry, orderColosseumTeam, wildReward, exploreDrop,
    farmActive, farmPause, farmResume
  };
})(window);
