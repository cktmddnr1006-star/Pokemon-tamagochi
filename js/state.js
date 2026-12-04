/* ==========================================================================
   state.js — 저장/불러오기 · 개체값 · 성장 · 돌봄 · 진화 · 레이드 로테이션
   ========================================================================== */
(function (global) {
  'use strict';

  const KEY = 'pokemon_tamagotchi_save_v2';
  const NEEDS = ['full', 'mood', 'clean', 'hp', 'love'];
  const NEED_META = {
    full:  { label: '포만감', icon: 'food',  color: '#ffb347' },
    mood:  { label: '기분',   icon: 'heart', color: '#ff7ab6' },
    clean: { label: '청결',   icon: 'drop',  color: '#5fd0ff' },
    hp:    { label: '체력',   icon: 'bolt',  color: '#7dffb0' },
    love:  { label: '친밀도', icon: 'star',  color: '#ffe06a' }
  };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const now = () => Date.now();

  /* ---------- 15차 패치 — 백그라운드 코인 파밍 ----------
     자동 연속 도전·절전 자동 사냥을 켜 둔 채 다른 앱으로 나갔다 돌아오면
     비운 시간(1분 단위)에 비례해 시간당 5만 코인을 정산한다. 경험치는 주지 않는다.
     상한은 12시간(720분 = 60만 코인) — 기존 settleOffline 의 96시간 창 안에서
     하룻밤(8시간)을 넉넉히 덮으면서도 무제한 악용은 막는 값. */
  const BG_FARM = { perHour: 50000, capMin: 720 };
  let uidSeq = 1;

  /* ---------- 결정적 난수 (레이드 로테이션용) ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- 개체값 ---------- */
  function rollIV(floor) {
    floor = floor || 0;
    return Array.from({ length: 6 }, () => floor + Math.floor(Math.random() * (32 - floor)));
  }
  const GRADE = [
    { g: 'SSS', min: 158, color: '#ffe17a' },
    { g: 'SS',  min: 150, color: '#d6b8ff' },   // 11차 패치 — 신화의 알 보장 등급(S와 SSS 사이)
    { g: 'S',   min: 132, color: '#ffb86b' },
    { g: 'A',   min: 104, color: '#8fd8ff' },
    { g: 'B',   min: 76,  color: '#7dffb0' },
    { g: 'C',   min: 0,   color: '#c9d0e4' }
  ];
  function grade(iv) {
    const t = iv.reduce((a, b) => a + b, 0);
    for (const r of GRADE) if (t >= r.min) return { g: r.g, total: t, color: r.color, pct: Math.round(t / 186 * 100) };
    return { g: 'C', total: t, color: '#c9d0e4', pct: 0 };
  }

  /* ---------- 능력치 ---------- */
  /** enhance: ★강화 단계(0~35) — 단계당 +4%, 최대 +140% */
  function statsOf(mon, lv, iv, enhance) {
    const b = mon.stats;
    const f = (i) => Math.floor((2 * b[i] + iv[i]) * lv / 100) + 5;
    const st = {
      hp: Math.floor((2 * b[0] + iv[0]) * lv / 100) + lv + 10,
      atk: f(1), def: f(2), spa: f(3), spd: f(4), spe: f(5)
    };
    const n = Math.max(0, Math.min(35, enhance || 0));
    if (n > 0) {
      const k = enhanceMul(n);
      for (const key in st) st[key] = Math.round(st[key] * k);
    }
    return st;
  }
  function enhanceMul(n) {
    const g = global.GameContent;
    const step = g && g.ENHANCE ? g.ENHANCE.STEP : 0.04;
    const max = g && g.ENHANCE ? g.ENHANCE.MAX : 35;
    return 1 + step * Math.max(0, Math.min(max, n || 0));
  }

  /* ------------------------------------------------------------------------
     17차 패치 — 최종 레벨 Lv.100 → Lv.200
       · Lv.1~100 : 기존 곡선 그대로 (10·lv^1.6 + 20·lv). 기존 세이브·요구 경험치가
         바뀌지 않아 지금 키우던 친구들의 레벨업 속도도 그대로다.
       · Lv.101~200 : Lv.100 요구량(17,850)의 **5배**에서 시작해 레벨마다 0.25%씩 늘어난다.
         (18차 패치) 100→200 구간은 '만렙 이후의 긴 길'이라 5배로 올렸고,
         지수로 터지지 않아 Lv.199 ≈ 11만 — 배틀·돌봄·사탕으로 이어진다.
     ------------------------------------------------------------------------ */
  const MAX_LV = 200;
  const RARE_CANDY_LV_CAP = 100;   // 이상한사탕(즉시 Lv.+1)은 Lv.100 부터 사용 불가
  /* 18차 패치 — 야생·레이드·챌린지·콜로세움·협동 등 '포획'으로 들어오는 개체는 Lv.100 을 넘지 않는다.
     적·보스 자체의 레벨은 100을 넘을 수 있지만, 내 박스로 오는 개체의 레벨만 제한한다. */
  const CAPTURE_LV_CAP = 100;
  const CAPTURE_ORIGINS = ['wild', 'raid', 'colosseum', 'challenge', 'coop'];
  const EXP_100 = Math.floor(10 * Math.pow(100, 1.6)) + 20 * 100;   // 17,850
  function expNext(lv) {
    const n = Math.max(1, Math.min(MAX_LV, Math.floor(lv) || 1));
    if (n <= 100) return Math.floor(10 * Math.pow(n, 1.6)) + 20 * n;
    return Math.floor(EXP_100 * 5 * (1 + 0.0025 * (n - 100)));
  }

  /* ---------- 돌보기 보상 (컨디션 최상 · 시간 경과 경험치) ---------- */
  const CARE = { threshold: 70, expPerHour: 45, battleBonus: 0.10, expRate: 0.10, expMin: 10 };
  function careCfg() {
    const g = global.GameData && global.GameData.CARE;
    return g ? Object.assign({}, CARE, g) : CARE;
  }
  /**
   * 컨디션 최상일 때 시간당 자동 경험치
   *  = 다음 레벨까지 필요한 경험치의 1/10 (최소 10)
   *  → 레벨이 높을수록 자동 경험치도 함께 커진다 (4차 패치)
   */
  function careExpPerHour(c, cfg) {
    const g = cfg || careCfg();
    const rate = g.expRate === undefined ? 0.10 : g.expRate;
    const min = g.expMin === undefined ? 10 : g.expMin;
    const lv = c && c.lv ? c.lv : 1;
    return Math.max(min, Math.round(expNext(lv) * rate));
  }
  /** 파트너가 '최상 컨디션'인지 — 포만감·기분·친밀도가 모두 기준 이상 */
  function careState(c) {
    const cfg = careCfg();
    const n = c && c.needs;
    const on = !!(n && n.full >= cfg.threshold && n.mood >= cfg.threshold && n.love >= cfg.threshold);
    /* 일요일 이벤트: 시간 경과 자동 경험치 2배 · 20차 패치 월요일: 모든 콘텐츠(돌보기 포함) 경험치 2배 */
    const eff = global.GameContent ? global.GameContent.eff() : {};
    const dayMul = eff.careMul || 1;
    const expMul = eff.expMul || 1;
    const base = careExpPerHour(c, cfg);
    return {
      on,
      threshold: cfg.threshold,
      dayMul: dayMul,
      expMul: expMul,
      basePerHour: base,
      expPerHour: on ? Math.round(base * dayMul * expMul) : 0,
      battleBonus: on ? cfg.battleBonus : 0
    };
  }
  /** 트레이너 레벨에 따른 야생 포획률 보너스 (레벨당 +0.2%, 최대 +10%) */
  function trainerCatchBonus() {
    const st = global.State && global.State.s;
    const lv = (st && st.trainer && st.trainer.level) || 1;
    return Math.min(0.10, Math.max(0, lv) * 0.002);
  }

  /* ---------- 생명체 ---------- */
  function creature(speciesId, opts) {
    opts = opts || {};
    const mon = Data.mon(speciesId);
    if (!mon) throw new Error('unknown species ' + speciesId);
    let lv = clamp(opts.level || 5, 1, MAX_LV);
    /* 18차 패치 — 포획 개체는 Lv.100 상한 (적·보스 레벨은 그대로 100을 넘을 수 있다) */
    if (opts.captureLevelCap || CAPTURE_ORIGINS.indexOf(opts.origin) >= 0) lv = Math.min(CAPTURE_LV_CAP, lv);
    const iv = opts.iv || rollIV(opts.ivFloor || 0);
    const shinyRate = opts.shinyRate === undefined ? 1 / 64 : opts.shinyRate;
    const shiny = opts.shiny !== undefined ? opts.shiny : Math.random() < shinyRate;
    const moves = mon.moves.slice(0, 4).map(id => ({ id, pp: Data.move(id).pp, max: Data.move(id).pp }));
    return {
      uid: 'c' + (Date.now().toString(36)) + (uidSeq++).toString(36),
      id: speciesId,
      lv, exp: 0, iv, shiny,
      moves,
      needs: { full: 78, mood: 74, clean: 92, hp: 100, love: 26 },
      asleep: false,
      born: now(), lastTick: now(), wins: 0,
      origin: opts.origin || 'wild',   // starter | wild | raid | evo | attend
      mega: false,                     // 오늘 메가 진화한 상태인지
      fav: !!opts.fav,                 // 박스 즐겨찾기 (일괄 놓아주기 보호)
      enhance: 0,                      // ★강화 단계 0~35
      acc: opts.acc || '',             // 장착한 액세서리 id ('' = 없음)
      favTab: '',                      // 7차 패치 — 즐겨찾기 사용자 탭 id ('' = 기본/전체)
      metAt: opts.metAt || null
    };
  }

  function hpMax(c) {
    const st = statsOf(Data.mon(c.id), c.lv, c.iv, c.enhance || 0);
    return st.hp;
  }
  /** 배틀 시 체력 컨디션 반영 최대 HP */
  function battleHpMax(c) {
    return Math.round(hpMax(c) * (0.78 + 0.22 * (c.needs ? c.needs.hp : 100) / 100));
  }

  /* ---------- 돌봄 욕구 감쇠 ---------- */
  const RATE = { full: -7.2, mood: -5.4, clean: -4.2, hp: -3.0, love: -1.1 };
  const SLEEP_RATE = { full: -3.0, mood: 7.0, clean: -2.0, hp: 11.0, love: 0.6 };

  function isNight(d) {
    const h = (d || new Date()).getHours();
    return h >= 22 || h < 7;
  }

  /** 경과 시간만큼 욕구 변화. 반환: {hours, gains} */
  function tickNeeds(c, at) {
    at = at || now();
    const ms = Math.max(0, at - (c.lastTick || at));
    const hours = ms / 3600000;
    c.lastTick = at;
    if (hours <= 0.0002) return { hours: 0, changes: {} };
    const cap = 96; // 최대 오프라인 보정 시간
    const h = Math.min(hours, cap);
    const night = isNight(new Date(at));
    const changes = {};
    // 시간 경과 경험치는 '돌보기 직전' 컨디션 기준으로 판정
    const care = careState(c);
    // 일요일 이벤트: 돌보기 회복 2배
    const healMul = global.GameContent ? (global.GameContent.eff(at).healMul || 1) : 1;
    for (const k of NEEDS) {
      let rate = c.asleep ? SLEEP_RATE[k] : RATE[k];
      if (c.asleep && k === 'hp' && healMul > 1) rate *= healMul;
      if (!c.asleep && night && (k === 'mood' || k === 'hp')) rate *= 1.35;
      const before = c.needs[k];
      c.needs[k] = clamp(before + rate * h, 0, 100);
      changes[k] = c.needs[k] - before;
    }
    // 수면 중 자동으로 잠들었다면 깨어난다 (6시간 이상)
    if (c.asleep && h > 8) c.asleep = false;
    // 컨디션 최상이면 흐른 시간에 비례해 경험치가 자동으로 쌓인다
    let careExp = 0, careLevels = 0;
    if (care.on && h > 0) {
      careExp = Math.round(care.expPerHour * h);
      if (careExp > 0) careLevels = addExp(c, careExp).levels;
    }
    return { hours, changes, care, careExp, careLevels };
  }

  /* ---------- 경험치 & 레벨업 ---------- */
  function addExp(c, amount) {
    const res = { gained: Math.max(0, Math.round(amount)), levels: 0, next: expNext(c.lv), capped: false };
    /* 18차 패치 — 만렙(MAX_LV)에서는 경험치를 더 쌓지 않는다.
       (17차에서 만렙 대기 경험치가 한꺼번에 터지던 문제의 재발 방지) */
    if (c.lv >= MAX_LV) {
      c.lv = MAX_LV;
      c.exp = 0;
      res.capped = true;
      res.gained = 0;
      res.next = expNext(MAX_LV);
      return res;
    }
    c.exp += res.gained;
    let guard = 0;
    while (c.lv < MAX_LV && c.exp >= expNext(c.lv) && guard++ < 400) {
      c.exp -= expNext(c.lv);
      c.lv++;
      res.levels++;
      for (const k of NEEDS) c.needs[k] = clamp(c.needs[k] + (k === 'hp' ? 8 : 4), 0, 100);
    }
    if (c.lv >= MAX_LV) { c.lv = MAX_LV; c.exp = 0; }
    res.next = expNext(c.lv);
    return res;
  }

  /* ---------- 진화 ---------- */
  /**
   * 본가 친밀도(0~255) → 이 게임 친밀도(0~100) 환산.
   * 본가 220(랑딸랑→치렁 등)은 86, 160은 63. 게임 최대치가 100이라 그대로 비교하면 영원히 진화 불가.
   */
  const FRIEND_MAX = 100;
  function reqFriendship(fr) {
    const v = Number(fr) || 0;
    if (v <= 0) return 0;
    if (v > FRIEND_MAX) return Math.min(95, Math.round((v / 255) * FRIEND_MAX));
    return v;
  }

  function evoCandidates(c) {
    const mon = Data.mon(c.id);
    if (!mon || !mon.evo) return [];
    const hour = new Date().getHours();
    const day = hour >= 7 && hour < 19;
    const out = [];
    for (const e of uniqueEvoList(mon.evo)) {
      if (e.tr === 'level-up') {
        if (e.lv && c.lv < e.lv) continue;
        if (e.fr && c.needs.love < reqFriendship(e.fr)) continue;
        if (e.time === 'day' && !day) continue;
        if (e.time === 'night' && day) continue;
        out.push(e);
      }
    }
    return out;
  }

  function applyEvolution(c, evo) {
    const from = c.id;
    const target = Data.mon(evo.to);
    if (!target) return null;
    c.id = evo.to;
    c.origin = c.origin === 'starter' ? 'starter' : c.origin;
    c.evolvedFrom = (c.evolvedFrom || []).concat([from]);
    // 기술 갱신: 새 종의 기술로 교체하되 PP는 유지
    c.moves = target.moves.slice(0, 4).map(id => ({ id, pp: Data.move(id).pp, max: Data.move(id).pp }));
    c.needs.love = clamp(c.needs.love + 6, 0, 100);
    c.lastEvolve = now();
    return { from, to: evo.to };
  }

  /** 해당 아이템으로 지금 진화할 수 있는 진화 정의 (없으면 null) */
  function evoItemFor(c, itemId) {
    const mon = Data.mon(c.id);
    if (!mon || !mon.evo) return null;
    const want = (itemId === 'rare-candy') ? 'evo-candy' : itemId;
    return uniqueEvoList(mon.evo).find(e => evoItemOf(e) === want) || null;
  }
  /** evoItemFor 의 별칭 — '이 아이템으로 진화하는가' */
  function evoByItem(c, itemId) { return evoItemFor(c, itemId); }

  /* ---------- 진화 조건 · 진화 실행 (4차 패치) ---------- */
  /** 진화에 필요한 아이템 id (data.js 규칙을 그대로 사용 — 상점에 없는 특수 아이템은 특수진화사탕) */
  function evoItemOf(e) {
    if (global.GameData && global.GameData.evoItemOf) return global.GameData.evoItemOf(e);
    if (!e) return '';
    if (e.tr === 'level-up') return '';
    if (e.tr === 'trade') return 'link-cable';
    if (e.tr === 'use-item') return e.item || 'evo-candy';
    return 'evo-candy';
  }
  /**
   * 지금 이 개체가 할 수 있는 진화 목록과 조건 충족 여부.
   * 반환: { options:[{ to, toName, evo, kind, cond, item, itemName, have, met, why }], canEvolve, best }
   */
  function evoPlan(c) {
    const out = { options: [], canEvolve: false, best: null, final: false };
    const mon = c && Data.mon(c.id);
    if (!mon) return out;
    if (!mon.evo || !mon.evo.length) { out.final = true; return out; }
    const hour = new Date().getHours();
    const day = hour >= 7 && hour < 19;
    const st = global.State;
    uniqueEvoList(mon.evo).forEach((e) => {
      const target = Data.mon(e.to);
      if (!target) return;
      const item = evoItemOf(e);
      const have = item && st ? st.itemCount(item) : 0;
      let met = true;
      const why = [];
      if (e.tr === 'level-up') {
        if (e.lv && c.lv < e.lv) { met = false; why.push('Lv.' + e.lv + ' 필요'); }
        if (e.fr && c.needs.love < reqFriendship(e.fr)) { met = false; why.push('친밀도 ' + reqFriendship(e.fr) + ' 필요'); }
        if (e.time === 'day' && !day) { met = false; why.push('낮에만 가능'); }
        if (e.time === 'night' && day) { met = false; why.push('밤에만 가능'); }
      } else if (item) {
        if (have <= 0) { met = false; why.push((Data.itemName(item) || item) + ' 필요'); }
      }
      const cond = (global.GameData && global.GameData.evoText) ? global.GameData.evoText(e) : '';
      out.options.push({
        to: e.to, toName: target.name, evo: e,
        kind: e.tr || 'level-up', cond: cond,
        item: item, itemName: item ? Data.itemName(item) : '', have: have,
        met: met, why: why.join(' · ')
      });
    });
    out.options.sort((a, b) => (b.met ? 1 : 0) - (a.met ? 1 : 0));
    out.best = out.options.find(o => o.met) || null;
    out.canEvolve = !!out.best;
    return out;
  }

  /** 진화 실행 — 조건·아이템을 확인하고 실제로 진화시킨다 */
  function evolveNow(c, idx) {
    const st = global.State;
    if (!c || !st) return { ok: false, msg: '진화할 수 없어요' };
    const plan = evoPlan(c);
    const opt = (idx === undefined || idx === null) ? plan.best : plan.options[idx];
    if (!opt) {
      if (plan.final) return { ok: false, msg: '최종 진화라 더 진화할 수 없어요' };
      return { ok: false, msg: '아직 진화 조건을 채우지 못했어요' };
    }
    if (!opt.met) return { ok: false, msg: (opt.why || opt.cond) + ' — 조건이 부족해요' };
    if (opt.item && !st.consume(opt.item, 1)) {
      return { ok: false, msg: (opt.itemName || '아이템') + '이(가) 부족해요' };
    }
    const from = c.id;
    const fromName = Data.name(from);
    const res = applyEvolution(c, opt.evo);
    if (!res) return { ok: false, msg: '진화하지 못했어요' };
    st.s.stats.evolutions = (st.s.stats.evolutions || 0) + 1;
    st.caught(c.id);
    st.questAdd('evolve', 1);
    st.save();
    return { ok: true, from: from, fromName: fromName, to: c.id, toName: Data.name(c.id), used: opt.item || '' };
  }

  /**
   * 7차 패치 — 분기 진화를 '대상 도감번호'로 직접 고른다 (야돈 → 야도란/야도킹 등).
   *  idx 기반 evolveNow 는 그대로 두고, 같은 도감번호의 조건 충족 항목을 찾아 실행한다.
   */
  function evolveTo(c, toId) {
    const id = Number(toId) || 0;
    const plan = evoPlan(c);
    const same = plan.options.filter(o => o.to === id);
    if (!same.length) return { ok: false, msg: '그 진화 대상이 없어요' };
    const opt = same.find(o => o.met) || same[0];
    return evolveNow(c, plan.options.indexOf(opt));
  }

  /* ---------- 포획 ---------- */
  function catchChance(mon, level, curHp, maxHp, ballMult, raid, trainerBonus, dayMul) {
    const rate = (mon.rate || 100) / 255;
    const hpFactor = (3 * maxHp - 2 * curHp) / (3 * maxHp);
    let a = hpFactor * rate * (ballMult || 1) * 1.35;
    // 레이드 포획은 어렵게, 다만 4차 패치에서 0.55 → 0.78 로 소폭 완화
    if (raid) a *= 0.78;
    // 트레이너 레벨 보정 (레벨당 +0.2%, 최대 +10%)
    const bonus = trainerBonus === undefined ? trainerCatchBonus() : trainerBonus;
    a *= (1 + bonus);
    // 수요일 이벤트 등 요일 포획률 배율
    if (dayMul && dayMul !== 1) a *= dayMul;
    return clamp(a, 0.045, 0.95);
  }
  function shakeCount(p) {
    if (p >= 0.95) return 3;
    return clamp(Math.floor(p * 3.6), 0, 3);
  }

  /* ---------- 9차 패치 — 고개체(S/SSS) · 콜로세움 포획 확률 ---------- */
  /** 개체값 6개 합계가 minTotal 이상이 되도록 무작위 배분 (S = 132, SSS = 158) */
  function ivAtLeast(minTotal) {
    const iv = rollIV(0);
    const target = clamp(Math.round(minTotal || 0), 0, 186);
    let total = iv.reduce((a, b) => a + b, 0);
    let guard = 0;
    while (total < target && guard++ < 400) {
      let i = Math.floor(Math.random() * 6);
      if (iv[i] >= 31) i = iv.findIndex(v => v < 31);   // 만개한 칸을 뽑였으면 남은 칸으로
      if (i < 0) break;                                // 6칸 모두 31 = 186 (더 올릴 수 없음)
      iv[i] += 1; total += 1;
    }
    return iv;
  }
  /** 5성 레이드 프리미어볼 n개(연속 실패 보정 포함)의 총 포획 확률 */
  function raidTotalChance(mon, lv, balls) {
    const ball = (GameData.BALLS && GameData.BALLS['premier-ball']) || { mult: 1.4 };
    const p0 = catchChance(mon, lv || 100, 0, 1, ball.mult, true, 0, 1);
    const n = balls || 10;
    let missP = 1;
    let cur = p0;
    for (let i = 0; i < n; i++) {
      missP *= (1 - cur);
      cur = 1 - (1 - p0) * Math.pow(0.955, i + 1);   // battle.js MISS_DECAY 와 같은 식
    }
    return 1 - missP;
  }
  /** 메가 콜로세움 승리 후 포획 확률 — 5성 레이드 총 확률보다 조금 더 낮게(×0.85) */
  function colosseumCatchChance(monId, lv) {
    const mon = Data.mon(monId);
    if (!mon) return 0;
    return clamp(raidTotalChance(mon, lv || 115, 10) * 0.85, 0.02, 0.9);
  }

  /* ---------- 레이드 로테이션 ---------- */
  function raidSlot(at) { return Math.floor((at || now()) / GameData.RAID.SLOT_MS); }
  function slotStart(slot) { return slot * GameData.RAID.SLOT_MS; }

  const raidPools = { 1: null, 3: null, 5: null };
  /**
   * 레이드 풀 — 종족값(bst)만으로 1·3·5성을 빈틈없이 나눈다.
   *   14차 패치 — 1성도 전 세대 '종족값 480 미만' 전체로 확장.
   *     · 1성: bst < 480            (602종 · 미진화·약체 포함 전부)
   *     · 3성: 480 <= bst < 600     (363종)
   *     · 5성: bst >= 600           (60종 · 전설·환상·600족)
   *   → 세 풀을 합치면 도감 1,025종 전부가 빠짐없이, 겹치지도 않게 들어간다.
   */
  function buildRaidPools() {
    const p1 = [], p3 = [], p5 = [];
    const min5 = (GameData.RAID && GameData.RAID.POOL_5_MIN_BST) || 600;
    const min3 = (GameData.RAID && GameData.RAID.POOL_3_MIN_BST) || 480;
    for (let id = 1; id <= GameData.MAX_ID; id++) {
      const m = Data.mon(id);
      if (!m) continue;
      const bst = m.bst || 0;
      if (bst >= min5) p5.push(id);        // 전설 · 환상 · 600족(준전설급)
      else if (bst >= min3) p3.push(id);   // 480~599 — 대부분의 최종 진화형
      else p1.push(id);                    // 480 미만 — 미진화·초반 포켓몬
    }
    // 전설이 부족한 도감이라면 5성 풀에 준전설을 보강한다 (1·3성과 겹치지 않게 p3 에서만)
    if (p5.length < 18) {
      for (const id of p3) if (Data.mon(id).bst >= 560 && !p5.includes(id)) p5.push(id);
    }
    /* 도감에 종족값이 비어 있어 1성 풀이 텅 비는 경우에만 옛 1세대 46종(POOL_1)으로 대신한다 */
    if (!p1.length) {
      (GameData.RAID.POOL_1 || []).forEach((id) => { if (Data.mon(id) && p1.indexOf(id) < 0) p1.push(id); });
    }
    raidPools[1] = p1.sort((a, b) => a - b);
    raidPools[3] = p3.sort((a, b) => a - b);
    raidPools[5] = p5.sort((a, b) => a - b);
  }

  /** 14차 패치 — 티어별 레이드 풀 사본 (테스트·안내용) */
  function raidPoolsInfo() {
    if (!raidPools[1] || !raidPools[3] || !raidPools[5]) buildRaidPools();
    return { 1: raidPools[1].slice(), 3: raidPools[3].slice(), 5: raidPools[5].slice() };
  }

  function raidPlan(slot) {
    if (!raidPools[3] || !raidPools[1]) buildRaidPools();
    const rnd = mulberry32((slot % 2147483647) * 2654435761 % 4294967296);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const TIERS = [1, 3, 5];
    const plan = {
      slot,
      startsAt: slotStart(slot),
      endsAt: slotStart(slot + 1),
      entries: TIERS.map(t => ({ tier: t, species: pick(raidPools[t]) }))
    };
    const rnd2 = mulberry32(((slot + 1) % 2147483647) * 40503 % 4294967296);
    plan.next = {};
    TIERS.forEach((t) => {
      plan.next[t] = raidPools[t][Math.floor(rnd2() * raidPools[t].length)];
    });
    /* 6차 패치 — 10,000코인 전체 재갱신은 '남은 시간은 그대로' 같은 슬롯의 보스만 바꿔치기한다 */
    const rr = State.s && State.s.raid && State.s.raid.reroll;
    if (rr && rr.slot === slot && rr.entries) {
      plan.entries = plan.entries.map(e => {
        const sp = rr.entries[e.tier];
        return sp && Data.mon(sp) ? { tier: e.tier, species: sp, rerolled: true } : e;
      });
      plan.rerolled = true;
    }
    return plan;
  }

  function raidBossLevel(tier, partnerLv) {
    const cfg = GameData.RAID.tiers[tier] || GameData.RAID.tiers[3];
    const pLv = partnerLv || 5;
    /* 17차 패치 — lvStepGrow: Lv.100 을 넘으면 레벨 보정이 조금씩 커져,
       Lv.200 에서는 보정이 두 배가 된다 (상대 레벨 비율 1.2배 유지) */
    const grow = cfg.lvStepGrow || 0;
    const step = (cfg.lvStep === undefined ? 4 : cfg.lvStep) + Math.max(0, pLv - 100) * grow;
    const min = cfg.lvMin || 18;
    const max = cfg.lvMax || 85;
    return clamp(Math.round(Math.max(cfg.lvBase, pLv + step)), min, max);
  }

  /* ---------- 11차 패치 — 2인 협동 레이드 하루 3회 · TSSR 10% ---------- */
  function coopCfg() {
    const g = (global.GameData && global.GameData.COOP) || {};
    return {
      dailyLimit: g.dailyLimit || 3,
      captureIvTotal: g.captureIvTotal || 135,
      tssrDrop: g.tssrDrop === undefined ? 0.10 : g.tssrDrop,
      TSSR_ITEMS: (g.TSSR_ITEMS && g.TSSR_ITEMS.length) ? g.TSSR_ITEMS : ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'],
      exp: g.exp || { 1: 420, 3: 980, 5: 2600 },
      duo: g.duo || { hpMul: { 1: 2.45, 3: 2.55, 5: 2.75 }, hpMulMin: 2.3, hpMulMax: 2.8, lvBonus: { 1: 4, 3: 8, 5: 16 }, hitFrac: { 1: 0.5, 3: 0.65, 5: 0.8 } }
    };
  }

  /* ---------- 메가 진화 (1일 1회 · KST 날짜 기준) ---------- */
  function todayKST(at) {
    const d = new Date((at || Date.now()) + 9 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }
  function megaForm(id) { return (GameData.MEGA || {})[id] || 0; }
  /** 9차 패치 — 이 종의 메가 폼 목록 (X/Y/Z · 원시회귀 포함) */
  function megaFormsOf(id) {
    const t = GameData.MEGA_FORMS || {};
    if (t[id] && t[id].length) return t[id].slice();
    return megaForm(id) ? [megaForm(id)] : [];
  }

  /* ---------- 9차 패치 — 진화 목록 정리 ----------
     같은 진화 대상(to)이 두 줄 이상 있으면 가장 기본·쉬운 조건 하나만 남긴다.
     (예: 마빌크 → 마휘핑 21줄 → 1줄, 암멍이 → 루가루암 낮/밤 3줄 → 1줄)
     조건 난이도: 레벨업 < 통신교환 < 상점 돌/아이템 < 특수 아이템 → 추가 조건 적을수록 · 레벨 낮을수록 쉽다. */
  function evoEase(e) {
    const tr = e.tr || 'level-up';
    let base;
    if (tr === 'level-up') base = 0;
    else if (tr === 'trade') base = 1;
    else if (tr === 'use-item') base = (global.GameData && global.GameData.isShopEvoItem && global.GameData.isShopEvoItem(e.item)) ? 2 : 3;
    else base = 4;
    let extra = 0;
    ['time', 'fr', 'moveType', 'phys', 'party', 'partyType', 'rain', 'flip'].forEach((k) => { if (e[k]) extra += 1; });
    return [base, extra, Number(e.lv) || 0];
  }
  /** 같은 to 가 여러 번 있으면 가장 쉬운 조건 하나만 남긴다 (순서 유지) */
  function uniqueEvoList(list) {
    if (!Array.isArray(list) || list.length < 2) return list || [];
    const best = {};
    const order = [];
    for (const e of list) {
      const to = e.to;
      if (!Object.prototype.hasOwnProperty.call(best, to)) { best[to] = e; order.push(to); continue; }
      const a = evoEase(e);
      const b = evoEase(best[to]);
      if (a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])))) best[to] = e;
    }
    return order.map((to) => best[to]);
  }
  /** 지금 바로 할 수 있는 일반(비메가) 진화가 있는가 — 박스 '진화 가능' 탭 */
  function canEvolveNow(c) {
    if (!c) return false;
    const plan = evoPlan(c);
    return !!(plan && plan.canEvolve);
  }

  /* ---------- 저장소 ---------- */
  const State = {
    s: null,
    NEEDS, NEED_META, GRADE, BG_FARM,
    clamp, mulberry32, isNight,

    defaults() {
      return {
        v: 3,
        trainer: { name: '승욱', coins: 800, level: 1, exp: 0, wins: 0 },
        partner: null,
        box: [],
        dex: { seen: {}, caught: {}, shiny: {} },
        bag: { 'poke-ball': 8, 'great-ball': 3, 'hyper-ball': 1, 'oran-berry': 5, 'sitrus-berry': 1, 'rare-candy': 1, 'exp-candy-s': 1 },
        cd: {},
        raid: { freeSlot: null, passes: 0, passesByTier: { 1: 0, 3: 0, 5: 0 }, wins: 0, total: 0, reroll: null },
        stats: { battles: 0, catches: 0, evolutions: 0, raids: 0, care: 0, releases: 0, enhances: 0 },
        flags: { started: false, tutorial: 0 },
        /* 13차 패치 — ecoMode: 'basic' 기본 절전(기본값) / 'ultra' ❄️ 초절전 / 'off' 절전 끄기
           lowPower 는 9차의 옛 이름 — UI·예전 세이브와 맞추기 위해 계속 함께 기록한다(ecoMode !== 'off'). */
        /* 14차 패치 — ecoBattleSfx: 절전(OLED) 화면·❄️ 초절전에서 전투 효과음도 낼지 (기본 OFF = BGM만) */
        settings: { sound: true, particles: true, artMode: 'showdown', bgm: true, bgfx: false, ecoMode: 'basic', lowPower: true, ecoBattleSfx: false },
        mega: { date: '', uid: '' },
        ui: { boxSort: 'dex', boxView: 'big', dupCp: 3000 },
        boxFilter: '',
        challenge: { date: '', cleared: {} },
        colosseum: { date: '', cleared: 0 },
        coop: { date: '', codes: [] },      // 11차 패치 — 협동 레이드 하루 3회
        pvp: { battles: 0, wins: 0, rewarded: [] },   // 12차 패치 — 2인 실시간 대전 전적·보상 지급 기록
        buff: { shiny: null },          // 7차 패치 — 빛나는 부적 버프
        quests: null,
        attend: { month: '', n: 0, last: '' },
        dayGift: '',
        /* 15차 패치 — 백그라운드 코인 파밍: on 이면 at(떠난 시각)부터 흐른 시간을 정산한다.
           rest 는 1분이 안 돼서 남은 밀리초(0~59999) — 다음 정산에 이어서 더한다. */
        bgFarm: { on: false, at: 0, rest: 0 },
        lastSeen: now(),
        installDismissed: false,
        /* ---- 3차 패치 ---- */
        gacha: { tickets: 0, pity: 0, total: 0, best: '' },
        accs: {},
        eggs: [],
        hatch: { slots: 1, list: [] },
        explorePick: '',                // 20차 패치 — 탐험에 데려갈 포켓몬 uid ('' = 파트너)
        battlePick: [],                 // 20차 패치 — 배틀 출전 직접 선택 uid 목록 ([] = 자동 편성)
        favTabs: []                    // 7차 패치 — 즐겨찾기 사용자 탭 [{id,name}]
      };
    },

    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (!raw) { this.s = this.defaults(); return this.s; }
        const parsed = JSON.parse(raw);
        this._applySave(parsed);
        return this.s;
      } catch (e) {
        console.warn('저장 데이터 복구 실패', e);
        this.s = this.defaults();
        return this.s;
      }
    },

    /** 저장 객체(평범한 세이브 JSON)를 현재 상태로 안전하게 병합·보정한다 */
    _applySave(parsed) {
      const d = this.defaults();
      const src = parsed && typeof parsed === 'object' ? parsed : {};
      this.s = Object.assign(d, src);
      this.s.trainer = Object.assign(d.trainer, src.trainer || {});
      this.s.dex = Object.assign({ seen: {}, caught: {}, shiny: {} }, src.dex || {});
      if (!this.s.dex.seen) this.s.dex.seen = {};
      if (!this.s.dex.caught) this.s.dex.caught = {};
      if (!this.s.dex.shiny || typeof this.s.dex.shiny !== 'object') this.s.dex.shiny = {};
      this.s.bag = Object.assign({}, src.bag || {});
      this.s.raid = Object.assign({ freeSlot: null, passes: 0, passesByTier: { 1: 0, 3: 0, 5: 0 }, wins: 0, total: 0, reroll: null }, src.raid || {});
      this.s.flags = Object.assign({ started: false, tutorial: 0 }, src.flags || {});
      this.s.settings = Object.assign({ sound: true, particles: true, artMode: 'showdown', bgm: true, bgfx: false, ecoMode: 'basic', lowPower: true, ecoBattleSfx: false }, src.settings || {});
      /* 13차 패치 — 예전 세이브 호환: ecoMode 가 없으면 lowPower 로부터 정한다.
         lowPower:true(9~12차 기본) → 'basic', lowPower:false → 'off', 모르는 값 → 'basic' */
      const srcSet = src.settings || {};
      if (srcSet.ecoMode === undefined) {
        this.s.settings.ecoMode = srcSet.lowPower === false ? 'off' : 'basic';
      }
      if (['basic', 'ultra', 'off'].indexOf(this.s.settings.ecoMode) < 0) {
        this.s.settings.ecoMode = 'basic';
      }
      this.s.settings.lowPower = this.s.settings.ecoMode !== 'off';
      this.s.mega = Object.assign({ date: '', uid: '' }, src.mega || {});
      this.s.ui = Object.assign({ boxSort: 'dex', boxView: 'big', dupCp: 3000 }, src.ui || {});
      this.s.challenge = Object.assign({ date: '', cleared: {} }, src.challenge || {});
      this.s.colosseum = Object.assign({ date: '', cleared: 0 }, src.colosseum || {});
      this.s.coop = Object.assign({ date: '', codes: [] }, src.coop || {});
      if (!Array.isArray(this.s.coop.codes)) this.s.coop.codes = [];
      this.s.pvp = Object.assign({ battles: 0, wins: 0, rewarded: [] }, src.pvp || {});
      if (!Array.isArray(this.s.pvp.rewarded)) this.s.pvp.rewarded = [];
      this.s.buff = Object.assign({ shiny: null }, src.buff || {});
      this.s.bgFarm = Object.assign({ on: false, at: 0, rest: 0 }, src.bgFarm || {});
      if (typeof this.s.bgFarm.on !== 'boolean') this.s.bgFarm.on = false;
      this.s.bgFarm.at = Number(this.s.bgFarm.at) || 0;
      this.s.bgFarm.rest = Math.max(0, Math.min(59999, Number(this.s.bgFarm.rest) || 0));
      if (!this.s.bgFarm.at) { this.s.bgFarm.on = false; this.s.bgFarm.rest = 0; }
      if (src.boxFilter !== 'mega') this.s.boxFilter = '';
      this.s.attend = Object.assign({ month: '', n: 0, last: '' }, src.attend || {});
      /* 20차 패치 — 탐험·배틀 출전 직접 선택 (예전 세이브에는 없음) */
      if (typeof this.s.explorePick !== 'string') this.s.explorePick = '';
      if (!Array.isArray(this.s.battlePick)) this.s.battlePick = [];
      this.s.battlePick = this.s.battlePick.filter(u => typeof u === 'string').slice(0, 6);
      if (src.quests && typeof src.quests === 'object' && src.quests.items) this.s.quests = src.quests;
      this.normalizeCreatures();
      this.normalizeFavTabs();
      this.normalizePatch3();
      this.normalizePatch6();
      this.normalizePatch18();
      this.clearMegaIfStale();
      return this.s;
    },

    /* ---------------- 13차 패치 — 절전 단계 (기본 절전 / ❄️ 초절전) ---------------- */
    /** 현재 절전 단계 — 'basic' | 'ultra' | 'off' (세이브가 이상해도 'basic' 으로) */
    ecoMode() {
      const st = (this.s && this.s.settings) || {};
      if (st.ecoMode === 'ultra' || st.ecoMode === 'off') return st.ecoMode;
      if (st.ecoMode === 'basic') return 'basic';
      return st.lowPower === false ? 'off' : 'basic';
    },
    /** 절전 단계를 바꾸고 저장한다. 잘못된 값은 'basic'. lowPower 는 호환용으로 함께 맞춘다. */
    setEcoMode(mode) {
      const m = (mode === 'ultra' || mode === 'off') ? mode : 'basic';
      if (!this.s.settings) this.s.settings = {};
      this.s.settings.ecoMode = m;
      this.s.settings.lowPower = m !== 'off';
      this.save();
      return m;
    },
    /* 14차 패치 — 설정 › '절전 모드 전투 효과음' (기본 OFF) */
    ecoBattleSfx() {
      const st = (this.s && this.s.settings) || {};
      return st.ecoBattleSfx === true;
    },
    setEcoBattleSfx(on) {
      if (!this.s.settings) this.s.settings = {};
      this.s.settings.ecoBattleSfx = !!on;
      this.save();
      return this.s.settings.ecoBattleSfx;
    },

    /* ---- 세이브 코드 내보내기 / 불러오기 (iOS 사파리 ↔ 홈 화면 앱) ---- */
    /** 현재 세이브를 복사 가능한 한 줄 코드로 */
    exportSave() {
      const payload = {
        format: 'pokemon-tamagotchi-save',
        version: this.s.v || 3,
        exportedAt: new Date(now()).toISOString(),
        save: this.s
      };
      return JSON.stringify(payload);
    },
    /**
     * 붙여넣은 세이브 코드를 검증한 뒤 복원한다.
     * 실패하면 현재 세이브는 건드리지 않는다.
     * 반환: { ok, msg, summary? }
     */
    importSave(text) {
      let code = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
      if (!code) return { ok: false, msg: '세이브 코드를 붙여넣어 주세요' };
      if (code.indexOf('“') >= 0 || code.indexOf('”') >= 0) {
        code = code.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
      }
      let parsed;
      try { parsed = JSON.parse(code); }
      catch (e) { return { ok: false, msg: 'JSON 형식이 아니에요. 세이브 코드를 그대로 붙여넣어 주세요' } }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, msg: '세이브 코드 형식이 아니에요' };
      }
      const save = parsed.save && typeof parsed.save === 'object' ? parsed.save : parsed;
      if (parsed.format && parsed.format !== 'pokemon-tamagotchi-save') {
        return { ok: false, msg: '다른 앱의 세이브 코드예요' };
      }
      delete save.__proto__; delete save.constructor; delete save.prototype;
      const known = ['trainer', 'partner', 'box', 'dex', 'bag', 'gacha', 'accs', 'eggs'];
      if (!known.some(k => k in save)) {
        return { ok: false, msg: '포켓몬 다마고치 세이브로 보이지 않아요' };
      }
      const prev = this.s;
      try {
        this._applySave(save);
        this.save();
      } catch (e) {
        this.s = prev;
        return { ok: false, msg: '세이브를 읽지 못했어요: ' + (e && e.message) };
      }
      const partner = this.s.partner ? Data.name(this.s.partner.id) + ' Lv.' + this.s.partner.lv : '없음';
      return {
        ok: true,
        msg: '세이브를 불러왔어요',
        summary: {
          trainer: this.s.trainer.name,
          level: this.s.trainer.level,
          coins: this.s.trainer.coins,
          partner: partner,
          box: (this.s.box || []).length,
          caught: Object.keys(this.s.dex.caught || {}).length
        }
      };
    },

    save() {
      if (!this.s) return;
      try {
        this.s.lastSeen = now();
        localStorage.setItem(KEY, JSON.stringify(this.s));
      } catch (e) { /* 저장 공간 부족 등은 무시 */ }
      this.paintCoins();
    },

    /* ---- 상단 코인 표시 실시간 동기화 (6차 패치) ----------------
       코인이 바뀈는 모든 경로(addCoins · spend · _grant · 상점 · 레이드 패스 등)가 save()를
       거치므로 save() 에서 바로 상단 숫자를 다시 그린다. DOM 만 건드려 재귀가 없다. */
    _coinPulse: 0,
    paintCoins() {
      try {
        if (typeof document === 'undefined' || !document.getElementById) return;
        const el = document.getElementById('coinAmount');
        if (el) el.textContent = ((this.s && this.s.trainer && this.s.trainer.coins) || 0).toLocaleString('ko-KR');
      } catch (e) { /* DOM 이 없는 환경(단위 테스트)은 무시 */ }
    },
    notifyCoins() { this._coinPulse += 1; this.paintCoins(); },

    reset() {
      localStorage.removeItem(KEY);
      this.s = this.defaults();
    },

    /* ---- 트레이너 ---- */
    addCoins(n) {
      this.s.trainer.coins = Math.max(0, this.s.trainer.coins + n);
      this.notifyCoins();
      this.save();
    },
    spend(n) {
      if (this.s.trainer.coins < n) return false;
      this.s.trainer.coins -= n;
      this.notifyCoins();
      this.save();
      return true;
    },
    /**
     * 트레이너 경험치 → 레벨업 시 코인·아이템 보상 지급
     * 반환: { levels, rewards:[{ level, coins, items:[[id,n]] }] }
     */
    addTrainerExp(n) {
      const t = this.s.trainer;
      t.exp += Math.max(0, Math.round(n || 0));
      const rewards = [];
      let levels = 0;
      while (t.level < 60 && t.exp >= 120 * t.level) {
        t.exp -= 120 * t.level;
        t.level++;
        levels++;
        const coins = 80 + t.level * 40;
        t.coins += coins;
        const items = [['poke-ball', 3]];
        if (t.level % 3 === 0) items.push(['great-ball', 1]);
        if (t.level % 5 === 0) items.push(['rare-candy', 1]);
        items.forEach(([id, k]) => { this.s.bag[id] = (this.s.bag[id] || 0) + k; });
        rewards.push({ level: t.level, coins, items });
      }
      this.save();
      return { levels, rewards, level: t.level };
    },
    setTrainerName(name) {
      const v = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 12);
      if (!v) return '';
      this.s.trainer.name = v;
      this.save();
      return v;
    },
    catchBonus() { return trainerCatchBonus(); },

    /* ---- 생명체 ---- */
    creature, statsOf, hpMax, battleHpMax, expNext, grade, rollIV,
    MAX_LV, RARE_CANDY_LV_CAP, CAPTURE_LV_CAP, CAPTURE_ORIGINS,
    addExp, tickNeeds, evoCandidates, applyEvolution, evoItemFor, evoByItem, evoItemOf, evoPlan, evolveNow, evolveTo,
    reqFriendship, FRIEND_MAX,
    catchChance, shakeCount, ivAtLeast, raidTotalChance, colosseumCatchChance,
    megaFormsOf, uniqueEvoList, evoEase, canEvolveNow, CARE, careState, careExpPerHour, trainerCatchBonus,

    /** 예전 세이브 호환 — 새 필드(fav · enhance · born)를 채워 넣는다 */
    normalizeCreatures() {
      const fix = (c) => {
        if (!c || typeof c !== 'object') return;
        if (c.fav === undefined) c.fav = false;
        if (c.enhance === undefined) c.enhance = 0;
        if (c.born === undefined) c.born = c.metAt || now();
        if (c.enhance > 35) c.enhance = 35;
        if (!Array.isArray(c.iv)) c.iv = [0, 0, 0, 0, 0, 0];
        if (!c.needs) c.needs = { full: 60, mood: 60, clean: 60, hp: 100, love: 10 };
        if (c.acc === undefined) c.acc = '';
        if (c.acc && !(global.Gacha && global.Gacha.ACC[c.acc])) c.acc = '';
        // 액세서리 미세 조절 — 값이 없으면 그대로 둔다(기본 위치·크기)
        if (c.accAdj !== undefined && c.accAdj !== null) {
          if (global.Gacha && global.Gacha.normAccAdj) {
            if (global.Gacha.isAccAdjDefault(c.accAdj)) delete c.accAdj;
            else c.accAdj = global.Gacha.normAccAdj(c.accAdj);
          } else delete c.accAdj;
        }
      };
      fix(this.s.partner);
      (this.s.box || []).forEach(fix);
      /* 5차 패치 — 이로치 도감: 기존 세이브에 있던 이로치 개체도 자동 반영 */
      if (!this.s.dex.shiny || typeof this.s.dex.shiny !== 'object') this.s.dex.shiny = {};
      [this.s.partner].concat(this.s.box || []).forEach((c) => {
        if (c && c.shiny) this.s.dex.shiny[c.id] = Math.max(1, this.s.dex.shiny[c.id] || 0);
      });
    },

    /** 3차 패치 세이브 호환 — 가챠 · 알 · 부화장치 · 액세서리 필드를 채운다 */
    normalizePatch3() {
      const s = this.s;
      s.gacha = Object.assign({ tickets: 0, pity: 0, total: 0, best: '' }, s.gacha || {});
      s.gacha.pity = clamp(s.gacha.pity || 0, 0, 29);      s.gacha.total = Math.max(0, s.gacha.total || 0);
      s.gacha.tickets = Math.max(0, s.gacha.tickets || 0);
      /* ---- 액세서리 보유 수량 맵 { id: count } 로 마이그레이션 ----
         · 3차 세이브는 { id: true } / { id: 1 } / 배열 ['crown', ...] 형태였다.
         · 모두 count 맵으로 바꾸고, 모르는 id · 0 이하 값은 버린다. */
      let accRaw = s.accs;
      if (Array.isArray(accRaw)) {
        const o = {};
        accRaw.forEach((id) => { if (id) o[id] = (o[id] || 0) + 1; });
        accRaw = o;
      }
      if (!accRaw || typeof accRaw !== 'object') accRaw = {};
      const accs = {};
      Object.keys(accRaw).forEach((k) => {
        const v = accRaw[k];
        const n = v === true ? 1 : (typeof v === 'number' && isFinite(v) ? Math.floor(v) : 0);
        if (n <= 0) return;
        if (global.Gacha && !global.Gacha.ACC[k]) return;
        accs[k] = Math.min(999, n);
      });
      s.accs = accs;
      if (!Array.isArray(s.eggs)) s.eggs = [];
      /* 18차 패치 — 일반·레어 알은 normalizePatch18 이 스페셜 알로 승격할 때까지 남겨 둔다 */
      const eggOk3 = (e) => e && (e.kind === 'normal' || e.kind === 'rare' || (global.Gacha ? !!global.Gacha.EGGS[e.kind] : true));
      s.eggs = s.eggs.filter(eggOk3);
      const h = s.hatch && typeof s.hatch === 'object' ? s.hatch : {};
      s.hatch = {
        slots: clamp(h.slots || 1, 1, 10),
        list: Array.isArray(h.list) ? h.list.filter(eggOk3) : []
      };
      s.hatch.list = s.hatch.list.slice(0, s.hatch.slots);
      s.hatch.list.forEach((e) => {
        if (!e.uid) e.uid = 'h' + (uidSeq++).toString(36);
        if (!(e.start > 0)) e.start = now();
        if (!(e.dur > 0)) e.dur = global.Gacha ? global.Gacha.eggDur(e.kind) : 300000;
        e.boost = Math.max(0, e.boost || 0);
      });
    },

    /** 6차 패치 세이브 호환 — 티어별 레이드 패스 · 리롤 · TSSR 알 */
    normalizePatch6() {
      const s = this.s;
      const r = s.raid || (s.raid = {});
      const byTier = r.passesByTier && typeof r.passesByTier === 'object' ? r.passesByTier : null;
      const legacy = Math.max(0, Math.floor(r.passes || 0));
      const anyTier = byTier ? [1, 3, 5].some(t => Math.max(0, Math.floor(Number(byTier[t]) || 0)) > 0) : false;
      if (!byTier || (!anyTier && legacy > 0)) {
        /* 예전 단일 패스 카운터 → 티어별 패스로 이전.
           이전 가격(1성 80 · 3성 200 · 5성 300)의 중간값인 3성 패스로 옮긴다.
           (싼 패스로 비싼 레이드를 도는 무한 레이드를 막기 위해 통합 패스는 더 이상 만들지 않는다) */
        r.passesByTier = { 1: 0, 3: legacy, 5: 0 };
      }
      [1, 3, 5].forEach((t) => {
        const v = Number(r.passesByTier[t]);
        r.passesByTier[t] = Number.isFinite(v) ? clamp(Math.floor(v), 0, 999) : 0;
      });
      r.passes = r.passesByTier[1] + r.passesByTier[3] + r.passesByTier[5];   // 표시용 합계
      if (r.reroll && (typeof r.reroll !== 'object' || !r.reroll.entries)) r.reroll = null;
      if (r.reroll && r.reroll.entries) {
        const e = r.reroll.entries;
        [1, 3, 5].forEach((t) => { if (!Data.mon(e[t])) delete e[t]; });
        if (!Object.keys(e).length) r.reroll = null;
      }
      if (!s.stats) s.stats = {};
      if (s.stats.bought === undefined) s.stats.bought = 0;
      if (s.stats.sold === undefined) s.stats.sold = 0;
      /* TSSR(신화의 알) 이 추가되면서 10칸 상한은 그대로 */
      if (!Array.isArray(s.eggs)) s.eggs = [];
      /* 18차 패치 — 일반·레어 알은 normalizePatch18 이 스페셜 알로 승격할 때까지 남겨 둔다 */
      const eggOk = (e) => e && (e.kind === 'normal' || e.kind === 'rare' || (global.Gacha ? !!global.Gacha.EGGS[e.kind] : true));
      s.eggs = s.eggs.filter(eggOk);
      const h = s.hatch && typeof s.hatch === 'object' ? s.hatch : {};
      s.hatch = { slots: clamp(h.slots || 1, 1, 10), list: Array.isArray(h.list) ? h.list.filter(eggOk) : [] };
      s.hatch.list = s.hatch.list.slice(0, s.hatch.slots);
    },

    allCreatures() { return (this.s.partner ? [this.s.partner] : []).concat(this.s.box || []); },

    addCreature(c) {
      if (!this.s.partner) { this.s.partner = c; }
      else { this.s.box.push(c); if (c) c.isNew = true; }   // 7차 패치 — 박스에 새로 온 친구
      this.see(c.id);
      if (c && c.shiny) this.noteShiny(c.id);
      this.save();
      return c;
    },
    /**
     * 18차 패치 세이브 호환
     *  ① Lv.100 초과 개체 1회 복원 — 17차(v1.0.23)에서 만렙 대기 경험치가 한꺼번에 터져
     *     Lv.100을 넘어 200까지 오른 파트너·박스를 Lv.100 · exp 0 으로 되돌린다.
     *     `_v1024_resetLv100` 플래그로 딱 한 번만 실행한다.
     *  ② 일반 알·레어 알 → 스페셜 알 승격 — 등급을 없앴으므로 보관 중이던 알은
     *     그대로 사라지지 않게 스페셜 알로 바꿔 준다(부화장치에 든 알 포함).
     */
    normalizePatch18() {
      const s = this.s;
      if (!s) return;
      if (!s._v1024_resetLv100) {
        let n = 0;
        const fix = (c) => {
          if (!c || typeof c !== 'object') return;
          if ((Number(c.lv) || 0) > 100) { c.lv = 100; c.exp = 0; n++; }
        };
        fix(s.partner);
        (s.box || []).forEach(fix);
        s._v1024_resetLv100 = true;
        if (!s.stats) s.stats = {};
        s.stats.lvReset24 = n;
        /* 파트너를 되돌린 뒤에는 파트너 참조도 같은 개체(uid)를 유지한다 */
      }
      const upgrade = (e) => {
        if (!e || (e.kind !== 'normal' && e.kind !== 'rare')) return false;
        e.kind = 'special';
        if (e.dur !== undefined) e.dur = 60 * 60000;
        return true;
      };
      let eggs = 0;
      (s.eggs || []).forEach((e) => { if (upgrade(e)) eggs++; });
      if (s.hatch && Array.isArray(s.hatch.list)) s.hatch.list.forEach((e) => { if (upgrade(e)) eggs++; });
      if (eggs) s.stats.eggsUpgraded24 = eggs;
    },

    /** 처음 박스를 확인하면 N 배지를 모두 지운다 (박스 화면을 떠날 때 호출) */
    markBoxSeen() {
      let n = 0;
      this.allCreatures().forEach((c) => { if (c && c.isNew) { delete c.isNew; n++; } });
      if (n) this.save();
      return n;
    },
    /** 아직 확인하지 않은 새 친구 수 */
    newCount() { return this.allCreatures().filter(c => c && c.isNew).length; },

    /* ---- 이로치 도감 (5차 패치) ---- */
    /** 이로치 포켓몬을 획득/발견했을 때 기록 */
    noteShiny(id) {
      if (!id) return;
      if (!this.s.dex.shiny || typeof this.s.dex.shiny !== 'object') this.s.dex.shiny = {};
      this.s.dex.shiny[id] = (this.s.dex.shiny[id] || 0) + 1;
      this.save();
    },
    /** 이로치 도감 현황 — 보유 개체도 합쳐서 돌려준다 (구 세이브 호환) */
    shinyDex() {
      const map = Object.assign({}, (this.s.dex && this.s.dex.shiny) || {});
      const owned = {};
      this.allCreatures().forEach((c) => {
        if (!c || !c.shiny) return;
        owned[c.id] = (owned[c.id] || 0) + 1;
        map[c.id] = Math.max(1, map[c.id] || 0);
      });
      const ids = Object.keys(map).map(Number).filter((id) => id > 0 && !!Data.mon(id));
      ids.sort((a, b) => a - b);
      return { ids, count: ids.length, map, owned, total: GameData.MAX_ID };
    },

    see(id) { if (!this.s.dex.seen[id]) { this.s.dex.seen[id] = 1; this.save(); } },
    caught(id) {
      const isNew = !this.s.dex.caught[id];
      this.s.dex.seen[id] = 1;
      this.s.dex.caught[id] = (this.s.dex.caught[id] || 0) + 1;
      this.save();
      if (isNew) this.questAdd('dex', 1);   // '새로운 도감 등록' 퀘스트
    },

    /* ---- 가방 ---- */
    itemCount(id) { return this.s.bag[id] || 0; },
    addItem(id, n) {
      this.s.bag[id] = (this.s.bag[id] || 0) + (n || 1);
      if (this.s.bag[id] <= 0) delete this.s.bag[id];
      this.save();
    },

    /* ==================================================================
       6차 패치 — 상점 수량 구매 · 아이템 판매 (단일 거래 경로)
       ================================================================== */
    /** 상점 아이템 개당 가격 (요일 할인 반영) */
    shopPriceOf(id) {
      const base = global.GameData && GameData.shopPrice ? GameData.shopPrice(id) : 0;
      return global.GameContent ? GameContent.shopPrice(base, id) : base;
    },
    /**
     * 상점에서 n개 한번에 구매
     * 반환: { ok, qty, unit, total, coins, max, msg }
     */
    buyItem(id, qty) {
      const unit = this.shopPriceOf(id);
      if (!unit) return { ok: false, msg: '상점에서 팔지 않는 아이템이에요', qty: 0, unit: 0, total: 0, max: 0 };
      const want = Math.max(1, Math.min(99, Math.floor(qty || 1)));
      const have = Math.max(0, this.s.trainer.coins || 0);
      const max = Math.min(99, Math.floor(have / unit));
      if (want > max) {
        return { ok: false, msg: max > 0 ? `코인이 부족해요 (최대 ${max}개)` : '코인이 부족해요', qty: want, unit: unit, total: unit * want, coins: have, max: max };
      }
      const total = unit * want;
      this.s.trainer.coins = have - total;
      this.s.bag[id] = (this.s.bag[id] || 0) + want;
      this.s.stats.bought = (this.s.stats.bought || 0) + want;
      this.notifyCoins();
      this.questAdd('shop', 1);
      this.save();
      return { ok: true, qty: want, unit: unit, total: total, coins: this.s.trainer.coins, max: max, name: Data.itemName(id) };
    },
    /** 아이템 개당 판매가 (0 = 판매 불가) */
    sellPriceOf(id) {
      return global.GameData && GameData.sellPrice ? GameData.sellPrice(id) : 0;
    },
    /** 가방에서 n개 판매 → 코인 */
    sellItem(id, qty) {
      const unit = this.sellPriceOf(id);
      if (!unit) return { ok: false, msg: '팔 수 없는 아이템이에요', qty: 0, coins: 0, total: 0 };
      const own = this.itemCount(id);
      const want = Math.max(1, Math.min(999, Math.floor(qty || 1)));
      const n = Math.min(want, own);
      if (n <= 0) return { ok: false, msg: '가지고 있지 않은 아이템이에요', qty: 0, coins: this.s.trainer.coins || 0, total: 0 };
      const total = unit * n;
      this.s.bag[id] -= n;
      if (this.s.bag[id] <= 0) delete this.s.bag[id];
      this.s.trainer.coins = (this.s.trainer.coins || 0) + total;
      this.s.stats.sold = (this.s.stats.sold || 0) + n;
      this.notifyCoins();
      this.save();
      return { ok: true, qty: n, unit: unit, total: total, coins: this.s.trainer.coins, name: Data.itemName(id) };
    },

    /* ---- 육성 아이템 (이상한사탕 · 경험치사탕) ---- */
    candyInfo(id) { return (global.GameData && global.GameData.CANDY ? global.GameData.CANDY[id] : null) || null; },
    /**
     * 이 아이템을 지금 몇 개까지 써도 낭비가 없는가 (Lv.100 상한 클램프) — 6차 패치
     *  · 이상한사탕(즉시 Lv.+1): 100 - 현재 레벨
     *  · 경험치사탕: Lv.100 까지 남은 경험치 / 개당 경험치 (현재 쌓인 exp 반영)
     */
    maxUsefulQty(c, id) {
      const info = this.candyInfo(id);
      if (!c || !info) return 0;
      /* 17차 패치 — 이상한사탕은 Lv.100 까지, 경험치사탕은 Lv.200 까지 */
      const cap = info.level ? RARE_CANDY_LV_CAP : MAX_LV;
      if (c.lv >= cap) return 0;
      if (info.level) return Math.max(0, cap - c.lv);
      const exp = info.exp || 0;
      if (exp <= 0) return 0;
      let need = -(c.exp || 0);
      for (let lv = c.lv; lv < MAX_LV; lv++) need += expNext(lv);
      return Math.max(0, Math.ceil(need / exp));
    },
    /** 여러 개 한번에 먹이기 — 최대 수량으로 자동 클램프 */
    useLevelItemMany(c, id, qty) {
      const info = this.candyInfo(id);
      if (!c || !info) return { ok: false, msg: '사용할 수 없는 아이템이에요', used: 0 };
      /* 17차 패치 — 이상한사탕은 Lv.100 부터, 경험치사탕은 Lv.200 에서 막힌다 */
      const isLvItem = !!info.level;
      const cap = isLvItem ? RARE_CANDY_LV_CAP : MAX_LV;
      const capMsg = isLvItem ? 'Lv.100부터는 이상한 사탕을 쓸 수 없어요' : '이미 최고 레벨이에요';
      if (c.lv >= cap) return { ok: false, msg: capMsg, used: 0 };
      const own = this.itemCount(id);
      if (own <= 0) return { ok: false, msg: '아이템이 부족해요', used: 0 };
      const useful = this.maxUsefulQty(c, id);
      const want = Math.max(1, Math.floor(qty === undefined ? own : qty));
      const n = Math.min(want, own, useful);
      if (n <= 0) return { ok: false, msg: capMsg, used: 0 };
      this.s.bag[id] -= n;
      if (this.s.bag[id] <= 0) delete this.s.bag[id];
      let levels = 0, gained = 0, used = 0;
      for (let i = 0; i < n; i++) {
        if (c.lv >= cap) break;
        used++;
        if (info.level) {
          c.lv = Math.min(cap, c.lv + 1);
          c.exp = 0;
          levels += 1;
        } else {
          const r = addExp(c, info.exp || 0);
          levels += r.levels;
          gained += r.gained;
        }
      }
      if (used <= 0) {
        this.s.bag[id] = (this.s.bag[id] || 0) + n;
        this.save();
        return { ok: false, msg: capMsg, used: 0 };
      }
      for (const k of NEEDS) c.needs[k] = clamp(c.needs[k] + 3, 0, 100);
      this.questAdd('candy', used);
      this.save();
      return {
        ok: true, used: used, levels: levels, gained: gained, lv: c.lv,
        capped: want > used, requested: want, useful: useful
      };
    },
    /** 보유한 만큼 전부 먹이기 (모두 먹이기) */
    feedAllCandy(c, id) { return this.useLevelItemMany(c, id, this.itemCount(id)); },

    /** 개체에게 육성 아이템 1개 사용 (호환용) */
    useLevelItem(c, id) { return this.useLevelItemMany(c, id, 1); },

    /* ---- 전체 회복 (포켓몬센터) ---- */
    healAll() {
      const all = this.allCreatures();
      all.forEach((c) => {
        if (!c.needs) c.needs = { full: 60, mood: 60, clean: 60, hp: 100, love: 10 };
        c.needs.hp = 100;
        (c.moves || []).forEach((m) => { if (m.max == null) m.max = m.pp; m.pp = m.max; });
      });
      this.s.stats.heals = (this.s.stats.heals || 0) + 1;
      this.save();
      return all.length;
    },
    /** 지친 개체 수 (HP 100 미만) */
    tiredCount() {
      return this.allCreatures().filter(c => !c.needs || c.needs.hp < 100).length;
    },
    careState,
    consume(id, n) {
      n = n || 1;
      if ((this.s.bag[id] || 0) < n) return false;
      this.s.bag[id] -= n;
      if (this.s.bag[id] <= 0) delete this.s.bag[id];
      this.save();
      return true;
    },

    /* ---- 쿨다운 ---- */
    cdLeft(key, seconds) {
      const t = this.s.cd[key] || 0;
      const left = seconds * 1000 - (now() - t);
      return left > 0 ? Math.ceil(left / 1000) : 0;
    },
    cdSet(key) { this.s.cd[key] = now(); this.save(); },

    /* ---- 파트너 ---- */
    setPartner(uid) {
      const idx = this.s.box.findIndex(c => c.uid === uid);
      if (idx < 0) return false;
      const target = this.s.box[idx];
      if (this.s.partner) {
        this.s.box[idx] = this.s.partner;
      } else {
        this.s.box.splice(idx, 1);
      }
      this.s.partner = target;
      this.save();
      return true;
    },

    /* ---- 메가 진화 ---- */
    todayKST, megaForm,
    /** 메가 진화 가능 종인가 */
    canMegaSpecies(id) { return !!megaForm(id); },
    /** 오늘 메가 진화를 쓸 수 있는가 (이미 다른 개체가 썼으면 불가) */
    megaAvailable() {
      const m = this.s.mega || { date: '', uid: '' };
      return m.date !== todayKST() || !m.uid;
    },
    megaToday() {
      const m = this.s.mega || { date: '', uid: '' };
      return m.date === todayKST() ? m : null;
    },
    /** 오늘 메가한 개체의 이름 (없으면 '') */
    megaTodayName() {
      const m = this.megaToday();
      if (!m || !m.uid) return '';
      const all = this.allCreatures();
      const c = all.find(x => x.uid === m.uid);
      return c ? Data.name(c.id) : '';
    },
    canMega(c) {
      if (!c || !megaForm(c.id)) return false;
      if (c.mega) return true;         // 이미 오늘 메가한 개체
      return this.megaAvailable();
    },
    /** 메가 진화 발동 (하루 1마리) */
    doMega(c) {
      if (!c || !megaForm(c.id)) return false;
      if (!this.canMega(c)) return false;
      for (const x of this.allCreatures()) { x.mega = false; x.megaForm = 0; }   // 동시에 한 마리만
      c.mega = true;
      // 9차 패치 — X/Y/Z 등 폼이 여러 개면 그중 하나를 무작위로 (원시회귀 포함)
      const forms = megaFormsOf(c.id);
      c.megaForm = forms.length > 1 ? forms[Math.floor(Math.random() * forms.length)] : (forms[0] || megaForm(c.id));
      this.s.mega = { date: todayKST(), uid: c.uid };
      this.save();
      return true;
    },
    /** 날짜가 바뀌면 메가 상태 해제 */
    clearMegaIfStale(at) {
      const m = this.s.mega || { date: '', uid: '' };
      if (m.date === todayKST(at)) return false;
      let changed = false;
      for (const c of this.allCreatures()) {
        if (c.mega || c.megaForm) { c.mega = false; c.megaForm = 0; changed = true; }
      }
      this.s.mega = { date: '', uid: '' };
      return changed;
    },
    /**
     * 15차 패치 — 자정(00:00)을 지나면 오늘의 메가 상태를 확실히 풀어 둔다.
     * 예전에는 앱을 재시작할 때(_applySave)만 확인해서, 앱을 켜 둔 채 날짜가 바뀌면
     * 어제 메가한 개체가 오늘까지 메가 상태(CP 1.35배·콜로세움 입장)로 남아 있었다.
     */
    rolloverMega(at) {
      if (!this.clearMegaIfStale(at)) return false;
      this.save();
      return true;
    },

    /* ---- 레이드 ---- */
    raidSlot, raidPlan, raidBossLevel, raidPools: raidPoolsInfo,
    /* ==================================================================
       6차 패치 — 티어별 레이드 패스 (1성 80 · 3성 300 · 5성 500)
         · 예전 단일 passes 카운터를 없애고 티어별로 분리해,
           싼 패스를 비싼 레이드에 쓰는 우회를 막는다.
         · 표시용 합계는 s.raid.passes 에 동기화된다.
       ================================================================== */
    _passes() {
      const r = this.s.raid;
      if (!r.passesByTier || typeof r.passesByTier !== 'object') r.passesByTier = { 1: 0, 3: 0, 5: 0 };
      [1, 3, 5].forEach((t) => { if (!Number.isFinite(Number(r.passesByTier[t]))) r.passesByTier[t] = 0; });
      return r.passesByTier;
    },
    _syncPasses() {
      const p = this._passes();
      this.s.raid.passes = Math.max(0, p[1] || 0) + Math.max(0, p[3] || 0) + Math.max(0, p[5] || 0);
    },
    raidPasses(tier) {
      const p = this._passes();
      return tier ? Math.max(0, p[Number(tier)] || 0) : this.raidPassesTotal();
    },
    raidPassesTotal() {
      const p = this._passes();
      return [1, 3, 5].reduce((a, t) => a + Math.max(0, p[t] || 0), 0);
    },
    raidPassState(tier) {
      const slot = raidSlot();
      const freeUsed = this.s.raid.freeSlot === slot;
      const t = tier ? Number(tier) : null;
      const passes = t ? this.raidPasses(t) : this.raidPassesTotal();
      return {
        slot: slot, freeUsed: freeUsed, passes: passes,
        passesByTier: Object.assign({}, this._passes()), passesTotal: this.raidPassesTotal(),
        can: !freeUsed || passes > 0
      };
    },
    /** 무료(1시간 1회) → 해당 티어 패스 순으로 소모. 'free' | 'pass' | null */
    consumeRaidPass(tier) {
      const slot = raidSlot();
      if (this.s.raid.freeSlot !== slot) {
        this.s.raid.freeSlot = slot;
        this.save();
        return 'free';
      }
      const t = tier ? Number(tier) : null;
      const p = this._passes();
      if (t && Math.max(0, p[t] || 0) > 0) {
        p[t] = Math.max(0, p[t] - 1);
        this._syncPasses();
        this.save();
        return 'pass';
      }
      return null;
    },
    /** 해당 티어 패스 가격 — 20차 패치: 화요일은 요일 이벤트로 50% 할인 */
    raidPassCost(tier, at) {
      const t = Number(tier) || 3;
      const cfg = GameData.RAID.tiers[t] || GameData.RAID.tiers[3];
      const base = cfg.passCost || 0;
      const off = Math.min(0.9, Math.max(0, this.dayEff(at).raidPassOff || 0));
      return Math.max(1, Math.round(base * (1 - off)));
    },
    /** 해당 티어 패스 구매 (기본 가격 = 티어 고정가, 화요일 50% 할인) */
    buyRaidPass(tier, cost) {
      const t = Number(tier) || 3;
      const c = (cost === undefined || cost === null) ? this.raidPassCost(t) : cost;
      if (!this.spend(c)) return false;
      const p = this._passes();
      p[t] = Math.max(0, p[t] || 0) + 1;
      this._syncPasses();
      this.save();
      return true;
    },
    /* ---- 6차 패치 — 10,000 코인으로 1·3·5성 보스 전부 재갱신 ---- */
    REROLL_COST: 10000,
    rerollRaid() {
      const cost = this.REROLL_COST;
      const have = Math.max(0, this.s.trainer.coins || 0);
      if (have < cost) return { ok: false, msg: '코인이 부족해요', cost: cost, coins: have };
      if (!raidPools[1] || !raidPools[3] || !raidPools[5]) buildRaidPools();
      const plan = this.raidPlan(raidSlot());
      const prev = {};
      plan.entries.forEach((e) => { prev[e.tier] = e.species; });
      const entries = {};
      [1, 3, 5].forEach((t) => {
        const pool = raidPools[t] || [];
        if (!pool.length) { entries[t] = prev[t]; return; }
        let pick = prev[t];
        let guard = 0;
        while (pick === prev[t] && guard++ < 30) pick = pool[Math.floor(Math.random() * pool.length)];
        entries[t] = pick;
      });
      this.spend(cost);
      this.s.raid.reroll = { slot: plan.slot, entries: entries, at: now() };
      this.save();
      return { ok: true, cost: cost, entries: entries, prev: prev, plan: this.raidPlan(plan.slot), coins: this.s.trainer.coins };
    },

    /**
     * 7차 패치 — 레이드 승리 보상 요약.
     *  레이드에서는 코인을 주지 않는다 (경험치·아이템·프리미어볼 포획 기회만).
     */
    raidReward(tier) {
      const cfg = GameData.RAID.tiers[tier] || GameData.RAID.tiers[3];
      return { coins: 0, exp: cfg.rewardExp || 0 };
    },

    /* ==================================================================
       2차 패치 — 즐겨찾기 · 정렬 · 일괄 놓아주기 · ★강화
       ================================================================== */
    enhanceMul,
    findCreature(uid) { return this.allCreatures().find(c => c && c.uid === uid) || null; },

    /* ---- 즐겨찾기 ---- */
    isFav(c) { return !!(c && c.fav); },
    setFav(uid, on) {
      const c = this.findCreature(uid);
      if (!c) return false;
      c.fav = on === undefined ? !c.fav : !!on;
      this.save();
      return c.fav;
    },
    toggleFav(uid) {
      const c = this.findCreature(uid);
      if (!c) return false;
      c.fav = !c.fav;
      this.save();
      return c.fav;
    },
    favCount() { return this.allCreatures().filter(c => c && c.fav).length; },

    /* ---- 7차 패치 — 즐겨찾기 사용자 탭(폴더) ---- */
    /** 사용자 탭 목록 (없으면 빈 배열) */
    favTabs() {
      if (!Array.isArray(this.s.favTabs)) this.s.favTabs = [];
      return this.s.favTabs;
    },
    favTabById(id) { return this.favTabs().find(t => t && t.id === id) || null; },
    favTabName(id) { const t = this.favTabById(id); return t ? t.name : ''; },
    /** 탭 이름 정리 — 공백 한 칸, 12자 */
    favTabCleanName(name) {
      return String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 12);
    },
    addFavTab(name) {
      const v = this.favTabCleanName(name);
      if (!v) return null;
      if (this.favTabs().length >= 12) return null;
      const tab = { id: 'ft' + (now().toString(36)) + Math.floor(Math.random() * 1000).toString(36), name: v };
      this.s.favTabs.push(tab);
      this.save();
      return tab;
    },
    renameFavTab(id, name) {
      const t = this.favTabById(id);
      const v = this.favTabCleanName(name);
      if (!t || !v) return null;
      t.name = v;
      this.save();
      return t;
    },
    /** 탭 삭제 — 들어 있던 친구들은 즐겨찾기는 유지하고 기본(전체)으로 돌아간다 */
    delFavTab(id) {
      const i = this.favTabs().findIndex(t => t && t.id === id);
      if (i < 0) return false;
      this.s.favTabs.splice(i, 1);
      this.allCreatures().forEach((c) => { if (c && c.favTab === id) c.favTab = ''; });
      this.save();
      return true;
    },
    /** 친구를 탭에 넣기 ('' = 기본/전체). 탭에 넣으면 즐겨찾기도 자동으로 켠다 */
    setFavTab(uid, tabId) {
      const c = this.findCreature(uid);
      if (!c) return false;
      const id = tabId && this.favTabById(tabId) ? tabId : '';
      c.favTab = id;
      if (id) c.fav = true;
      this.save();
      return c.favTab;
    },
    favTabOf(c) { return (c && c.favTab && this.favTabById(c.favTab)) ? c.favTab : ''; },
    favTabCount(id) {
      if (!id) return this.favCount();
      return this.allCreatures().filter(c => c && c.fav && c.favTab === id).length;
    },
    /** 예전 세이브 호환 — 탭 목록/소속 검증 */
    normalizeFavTabs() {
      if (!Array.isArray(this.s.favTabs)) this.s.favTabs = [];
      const seen = {};
      this.s.favTabs = this.s.favTabs.filter((t) => {
        if (!t || typeof t.id !== 'string' || !t.id || seen[t.id]) return false;
        seen[t.id] = 1;
        return true;
      }).map(t => ({ id: t.id, name: this.favTabCleanName(t.name) || '탭' })).slice(0, 12);
      const ids = this.s.favTabs.map(t => t.id);
      [this.s.partner].concat(this.s.box || []).forEach((c) => {
        if (!c || typeof c !== 'object') return;
        if (typeof c.favTab !== 'string' || ids.indexOf(c.favTab) < 0) c.favTab = '';
      });
      return this.s.favTabs;
    },

    /* ---- 박스 정렬 ---- */
    boxSortKey() {
      const k = (this.s.ui && this.s.ui.boxSort) || 'dex';
      return k === 'power' ? 'cp' : k;          // 4차 세이브의 'power' → CP순
    },
    setBoxSort(key) {
      if (['dex', 'recent', 'fav', 'name', 'power', 'cp'].indexOf(key) < 0) return this.boxSortKey();
      if (!this.s.ui) this.s.ui = {};
      this.s.ui.boxSort = key === 'power' ? 'cp' : key;
      this.save();
      return this.boxSortKey();
    },
    /* ---- 박스 필터 (5차 패치: 메가 진화 가능 / 7차: 18타입 / 9차: 진화 가능) ---- */
    boxFilter() {
      const f = this.s.boxFilter;
      return (f === 'mega' || f === 'evo') ? f : '';
    },
    setBoxFilter(key) {
      this.s.boxFilter = (key === 'mega' || key === 'evo') ? key : '';
      this.save();
      return this.s.boxFilter;
    },
    /** 7차 패치 — 박스 속성 필터 ('' = 전체) */
    boxType() {
      const t = this.s.ui && this.s.ui.boxType;
      return (GameData.ALL_TYPES && GameData.ALL_TYPES.indexOf(t) >= 0) ? t : '';
    },
    setBoxType(type) {
      const t = (GameData.ALL_TYPES && GameData.ALL_TYPES.indexOf(type) >= 0) ? type : '';
      if (!this.s.ui) this.s.ui = {};
      this.s.ui.boxType = t;
      this.save();
      return t;
    },
    /** 7차 패치 — 박스 이로치만 보기 (메가·타입·즐겨찾기 필터와 동시 적용) */
    boxShiny() { return !!(this.s.ui && this.s.ui.boxShiny); },
    setBoxShiny(on) {
      if (!this.s.ui) this.s.ui = {};
      this.s.ui.boxShiny = !!on;
      this.save();
      return this.boxShiny();
    },
    /** 종이 메가 진화할 수 있는가 */
    isMegaCapable(c) { return !!(c && Data.megaForm(c.id)); },
    /* ---- 박스 보기 방식 (크게 / 모아 보기) ---- */
    boxView() { return (this.s.ui && this.s.ui.boxView) === 'grid' ? 'grid' : 'big'; },
    setBoxView(key) {
      if (!this.s.ui) this.s.ui = {};
      this.s.ui.boxView = key === 'grid' ? 'grid' : 'big';
      this.save();
      return this.s.ui.boxView;
    },
    /**
     * CP(전투력) — 포켓몬고처럼 종족값·개체값·레벨·★강화·메가를 모두 종합한다.
     *   공격 = (종족 공격 + 개체 공격) × 강화 배율 × 메가 배율
     *   방어 = (종족 방어 + 개체 방어) × …
     *   체력 = (종족 HP   + 개체 HP  ) × …
     *   레벨 계수 = 0.30 + 0.70 × (Lv / 100)   → Lv.1 ≈ 0.31, Lv.50 ≈ 0.65, Lv.100 = 1.00
     *   17차 패치 — Lv.200 까지 이어서 자란다: Lv.150 ≈ 1.35, Lv.200 = 1.70
     *   (기존 Lv.100 개체의 CP 는 그대로 — 상한만 넓히는 방식)
     *   CP = 공격 × √방어 × √체력 × 레벨 계수 × 0.22
     */
    cpOf(c) {
      const zero = { cp: 0, atk: 0, def: 0, sta: 0, lvMul: 0, enhMul: 1, megaMul: 1 };
      if (!c) return zero;
      const mon = Data.mon(c.id);
      if (!mon) return zero;
      const iv = c.iv || [0, 0, 0, 0, 0, 0];
      const enhMul = enhanceMul(c.enhance || 0);
      const megaMul = c.mega ? (GameData.MEGA_BOOST || 1.35) : 1;
      const atk = Math.round(((mon.stats[1] || 1) + (iv[1] || 0)) * enhMul * megaMul);
      const def = Math.round(((mon.stats[2] || 1) + (iv[2] || 0)) * enhMul * megaMul);
      const sta = Math.round(((mon.stats[0] || 1) + (iv[0] || 0)) * enhMul * megaMul);
      const lvMul = 0.30 + 0.70 * (Math.max(1, Math.min(MAX_LV, c.lv || 1)) / 100);
      const cp = Math.max(10, Math.round(atk * Math.sqrt(def) * Math.sqrt(sta) * lvMul * 0.22));
      return { cp, atk, def, sta, lvMul: Math.round(lvMul * 100) / 100, enhMul: Math.round(enhMul * 100) / 100, megaMul };
    },
    /** 전투력 — CP (기존 호출부 호환) */
    combatPower(c) { return this.cpOf(c).cp; },
    /** 정렬된 박스 목록 (파트너 포함) */
    sortedBox(key, list) {
      const k = key || this.boxSortKey();
      const arr = (list || this.allCreatures()).slice();
      const byDex = (a, b) => (a.id - b.id) || (b.lv - a.lv);
      const cp = (c) => this.cpOf(c).cp;
      const cmp = {
        dex: byDex,
        recent: (a, b) => ((b.born || 0) - (a.born || 0)) || byDex(a, b),
        fav: (a, b) => ((b.fav ? 1 : 0) - (a.fav ? 1 : 0)) || byDex(a, b),
        name: (a, b) => String(Data.name(a.id)).localeCompare(String(Data.name(b.id))) || byDex(a, b),
        cp: (a, b) => (cp(b) - cp(a)) || byDex(a, b),
        power: (a, b) => (cp(b) - cp(a)) || byDex(a, b)
      }[k] || byDex;
      return arr.sort(cmp);
    },

    /* ---- ★강화 (18차 패치 — 상한 ★35 · 10단계부터 같은 포켓몬 재료) ---- */
    /** 같은 종 강화 재료 후보 — 본인·파트너·즐겨찾기·SSS 는 절대 쓰지 않는다.
        21차(v1.0.27) — 이로치 중복도 재료로 쓸 수 있다.
        레벨 낮은 순 → 개체값 낮은 순으로 돌려준다. */
    enhanceFodderList(c) {
      if (!c) return [];
      const partnerUid = this.s.partner && this.s.partner.uid;
      const out = [];
      (this.s.box || []).forEach((x) => {
        if (!x || x.uid === c.uid || x.id !== c.id) return;
        if (partnerUid && x.uid === partnerUid) return;
        if (x.fav) return;
        if (this.grade(x.iv).g === 'SSS') return;
        out.push(x);
      });
      const ivSum = (x) => (this.grade(x.iv).total || 0);
      out.sort((a, b) => (a.lv - b.lv) || (ivSum(a) - ivSum(b)) || String(a.uid).localeCompare(String(b.uid)));
      return out;
    },
    enhanceCost(c) {
      const g = global.GameContent;
      const n = Math.max(0, Math.min(global.GameContent ? global.GameContent.ENHANCE.MAX : 35, (c && c.enhance) || 0));
      return g ? g.ENHANCE.cost(n) : { coins: 300 + n * 250, candy: 1 + Math.floor(n / 2), stardust: 15 + n * 10, mons: 0 };
    },
    /** 강화 가능 여부 + 막힌 이유 */
    enhanceState(c) {
      const max = global.GameContent ? global.GameContent.ENHANCE.MAX : 35;
      const n = Math.max(0, Math.min(max, (c && c.enhance) || 0));
      const cost = this.enhanceCost(c);
      const needMons = cost.mons || 0;
      const fodder = needMons ? this.enhanceFodderList(c) : [];
      const have = {
        coins: this.s.trainer.coins || 0,
        candy: this.itemCount('poke-candy'),
        stardust: this.itemCount('stardust'),
        mons: fodder.length
      };
      const lack = [];
      if (n >= max) lack.push('최대 단계');
      else {
        if (have.coins < (cost.coins || 0)) lack.push('코인');
        if (have.candy < (cost.candy || 0)) lack.push('포켓몬사탕');
        if (have.stardust < (cost.stardust || 0)) lack.push('별의모래');
        if (needMons && have.mons < needMons) lack.push('같은 포켓몬 ' + needMons + '마리');
      }
      return {
        level: n, max: max, cost, have, ok: n < max && lack.length === 0, lack,
        mul: enhanceMul(n), nextMul: enhanceMul(Math.min(max, n + 1)),
        needMons: needMons, haveMons: have.mons,
        speciesName: c ? Data.name(c.id) : ''
      };
    },
    /**
     * 7차 패치 — 여러 단계 한 번에 강화할 때의 예상 비용.
     *  재료(코인·사탕·모래·같은 포켓몬)가 모자라면 "가능한 만큼"까지 계산한다.
     *  반환: { start, want, maxChain, steps, toLevel, cost, wantCost, have, mul, nextMul, plenty, needMons, haveMons }
     */
    enhancePlan(c, n) {
      const g = global.GameContent;
      const max = g ? g.ENHANCE.MAX : 35;
      const start = Math.max(0, Math.min(max, (c && c.enhance) || 0));
      const maxChain = max - start;
      const want = Math.max(1, Math.min(maxChain || 1, Math.floor(Number(n)) || 1));
      const have = {
        coins: this.s.trainer.coins || 0,
        candy: this.itemCount('poke-candy'),
        stardust: this.itemCount('stardust'),
        mons: this.enhanceFodderList(c).length
      };
      let steps = 0, monsLeft = have.mons;
      const cost = { coins: 0, candy: 0, stardust: 0, mons: 0 };
      const wantCost = { coins: 0, candy: 0, stardust: 0, mons: 0 };
      for (let i = 0; i < want; i++) {
        const lv = start + i;
        const one = g ? g.ENHANCE.cost(lv) : { coins: 300 + lv * 250, candy: 1 + Math.floor(lv / 2), stardust: 15 + lv * 10, mons: 0 };
        const om = one.mons || 0;
        wantCost.coins += one.coins || 0; wantCost.candy += one.candy || 0; wantCost.stardust += one.stardust || 0; wantCost.mons += om;
        if (steps === i &&
            have.coins >= cost.coins + (one.coins || 0) &&
            have.candy >= cost.candy + (one.candy || 0) &&
            have.stardust >= cost.stardust + (one.stardust || 0) &&
            monsLeft >= om) {
          cost.coins += one.coins || 0; cost.candy += one.candy || 0; cost.stardust += one.stardust || 0; cost.mons += om;
          monsLeft -= om;
          steps++;
        }
      }
      const toLevel = start + steps;
      return {
        start: start, want: want, maxChain: maxChain, steps: steps, toLevel: toLevel,
        wantToLevel: start + want,
        cost: cost, wantCost: wantCost, have: have,
        plenty: steps === want,
        mul: enhanceMul(start), nextMul: enhanceMul(toLevel),
        needMons: wantCost.mons, haveMons: have.mons,
        speciesName: c ? Data.name(c.id) : ''
      };
    },
    /** ★강화 실행 — 같은 포켓몬 재료는 실제 박스에서 지운다 */
    doEnhance(c) {
      const max = global.GameContent ? global.GameContent.ENHANCE.MAX : 35;
      const st = this.enhanceState(c);
      if (!st.ok) return { ok: false, msg: st.level >= max ? '이미 최대 강화 단계예요' : '재료가 부족해요 (' + st.lack.join(' · ') + ')' };
      const needMons = st.cost.mons || 0;
      const fodder = needMons ? this.enhanceFodderList(c).slice(0, needMons) : [];
      if (fodder.length < needMons) {
        return { ok: false, msg: '같은 포켓몬 재료가 부족해요 (' + fodder.length + '/' + needMons + '마리)' };
      }
      this.s.trainer.coins -= st.cost.coins || 0;
      if (st.cost.candy) this.consume('poke-candy', st.cost.candy);
      if (st.cost.stardust) this.consume('stardust', st.cost.stardust);
      if (needMons) {
        const kill = fodder.map(x => x.uid);
        this.s.box = (this.s.box || []).filter(x => kill.indexOf(x.uid) < 0);
      }
      c.enhance = st.level + 1;
      this.s.stats.enhances = (this.s.stats.enhances || 0) + 1;
      this.questAdd('enhance', 1);
      this.save();
      return {
        ok: true, level: c.enhance, cost: st.cost, mul: enhanceMul(c.enhance),
        usedMons: fodder.map(x => ({ uid: x.uid, lv: x.lv, ivTotal: this.grade(x.iv).total }))
      };
    },
    /**
     * 7차 패치 — ★강화 여러 단계 한 번에 (＋1 · ＋3 · ＋5 · 최대).
     *  재료가 모자라면 가능한 데까지 하고, 몇 단계까지 올라갔는지 돌려준다.
     */
    enhanceMany(c, n) {
      const max = global.GameContent ? global.GameContent.ENHANCE.MAX : 35;
      if (!c) return { ok: false, msg: '친구를 찾을 수 없어요', done: 0 };
      const plan = this.enhancePlan(c, n);
      const from = plan.start;
      if (plan.start >= max) return { ok: false, msg: '이미 최대 강화 단계예요', done: 0, from: from, level: from };
      if (!plan.steps) {
        const st = this.enhanceState(c);
        return { ok: false, msg: '재료가 부족해요 (' + st.lack.join(' · ') + ')', done: 0, from: from, level: from };
      }
      const cost = { coins: 0, candy: 0, stardust: 0, mons: 0 };
      let done = 0;
      for (let i = 0; i < plan.steps; i++) {
        const r = this.doEnhance(c);
        if (!r.ok) break;
        cost.coins += r.cost.coins || 0; cost.candy += r.cost.candy || 0; cost.stardust += r.cost.stardust || 0; cost.mons += r.cost.mons || 0;
        done++;
      }
      return {
        ok: done > 0, done: done, from: from, level: c.enhance,
        cost: cost, mul: enhanceMul(c.enhance), short: done < plan.want,
        needMons: plan.needMons, haveMons: plan.haveMons
      };
    },

    /* ---- 일괄 놓아주기 ---- */
    /** 놓아주기 대상이 될 수 있는가 (파트너·즐겨찾기 보호) */
    canRelease(c) {
      if (!c) return { ok: false, why: '없음' };
      if (this.s.partner && c.uid === this.s.partner.uid) return { ok: false, why: '파트너' };
      if (c.fav) return { ok: false, why: '즐겨찾기' };
      return { ok: true, why: '' };
    },
    releasePreview(list) {
      const g = global.GameContent;
      const mul = g ? g.eff().releaseMul : 1;
      return g ? g.releaseReward(list, mul) : { count: (list || []).length, candy: 0, stardust: 0, expS: 0, expM: 0 };
    },
    /** 선택한 uid들을 일괄 놓아주기 → 강화 재료 지급 */
    releaseMany(uids) {
      const ids = uids || [];
      const targets = (this.s.box || []).filter(c => ids.indexOf(c.uid) >= 0 && this.canRelease(c).ok);
      if (!targets.length) return { ok: false, msg: '놓아줄 수 있는 친구가 없어요' };
      const reward = this.releasePreview(targets);
      const rm = targets.map(c => c.uid);
      this.s.box = (this.s.box || []).filter(c => rm.indexOf(c.uid) < 0);
      if (reward.candy > 0) this.s.bag['poke-candy'] = (this.s.bag['poke-candy'] || 0) + reward.candy;
      if (reward.stardust > 0) this.s.bag['stardust'] = (this.s.bag['stardust'] || 0) + reward.stardust;
      if (reward.expS > 0) this.s.bag['exp-candy-s'] = (this.s.bag['exp-candy-s'] || 0) + reward.expS;
      if (reward.expM > 0) this.s.bag['exp-candy-m'] = (this.s.bag['exp-candy-m'] || 0) + reward.expM;
      this.s.stats.releases = (this.s.stats.releases || 0) + targets.length;
      this.questAdd('release', targets.length);
      this.save();
      return { ok: true, released: rm, reward, names: targets.map(c => Data.name(c.id)) };
    },

    /* ==================================================================
       12차 패치 — CP 기준 중복 일괄 놓아주기
         · 설정한 CP 이하이고 같은 종족이 2마리 이상이면, 그 종족에서 개체값 합계가 가장 높은
           1마리는 무조건 남기고 나머지를 한 번에 놓아준다 (재료도 한 번에 합산 지급).
         · 이 일괄 정리에서는 SSS · 이로치 · 파트너 · 즐겨찾기를 아예 후보에서 제외한다.
         · '모두 선택'은 이로치만 빼고 SSS도 고를 수 있다 (파트너·즐겨찾기 보호는 그대로).
       ================================================================== */
    DUP_CP_DEFAULT: 3000,
    DUP_CP_MIN: 10,
    DUP_CP_MAX: 10000,
    /** 사용자가 마지막으로 고른 CP 상한 (기본 3000) */
    dupCp() {
      const v = this.s.ui && this.s.ui.dupCp;
      const n = Math.round(Number(v));
      return (n >= this.DUP_CP_MIN && n <= this.DUP_CP_MAX) ? n : this.DUP_CP_DEFAULT;
    },
    setDupCp(cp) {
      const n = Math.max(this.DUP_CP_MIN, Math.min(this.DUP_CP_MAX, Math.round(Number(cp) || 0)));
      if (!this.s.ui) this.s.ui = {};
      this.s.ui.dupCp = n;
      this.save();
      return n;
    },
    /** 중복 일괄 놓아주기에서 빠지는 개체인가 (SSS · 이로치 · 파트너 · 즐겨찾기) */
    dupReleaseSkip(c) {
      if (!c) return { skip: true, why: '없음' };
      const perm = this.canRelease(c);
      if (!perm.ok) return { skip: true, why: perm.why };
      if (c.shiny) return { skip: true, why: '이로치' };
      if (this.grade(c.iv).g === 'SSS') return { skip: true, why: 'SSS' };
      return { skip: false, why: '' };
    },
    /**
     * CP 상한 이하 중복 정리 계획 — 실제로 놓아주지는 않는다.
     * 반환: { cp, groups:[{ id, name, count, keep(uid), keepIv, keepCp, release:[uid], reward }],
     *         release:[creature], count, reward, keepN, skipped:[{uid, why}] }
     */
    dupReleasePlan(cpMax) {
      const cp = Math.max(this.DUP_CP_MIN, Math.min(this.DUP_CP_MAX, Math.round(Number(cpMax) || this.dupCp())));
      const byId = {};
      const skipped = [];
      (this.s.box || []).forEach((c) => {
        if (this.cpOf(c).cp > cp) return;
        const sk = this.dupReleaseSkip(c);
        if (sk.skip) { skipped.push({ uid: c.uid, why: sk.why }); return; }
        (byId[c.id] = byId[c.id] || []).push(c);
      });
      const groups = [];
      const release = [];
      Object.keys(byId).forEach((k) => {
        const list = byId[k];
        if (list.length < 2) return;
        /* 개체값 합계 → CP → 레벨 순으로 가장 센 1마리를 남긴다 */
        const sorted = list.slice().sort((a, b) => {
          const ga = this.grade(a.iv).total, gb = this.grade(b.iv).total;
          if (gb !== ga) return gb - ga;
          const ca = this.cpOf(a).cp, cb = this.cpOf(b).cp;
          if (cb !== ca) return cb - ca;
          return (b.lv || 1) - (a.lv || 1);
        });
        const keep = sorted[0];
        const cand = sorted.slice(1);
        cand.forEach(c => release.push(c));
        groups.push({
          id: keep.id, name: Data.name(keep.id), count: list.length,
          keep: keep.uid, keepIv: this.grade(keep.iv).total, keepCp: this.cpOf(keep).cp,
          release: cand.map(c => c.uid), releaseCpMax: cand.reduce((m, c) => Math.max(m, this.cpOf(c).cp), 0)
        });
      });
      return {
        cp: cp, groups: groups, release: release, count: release.length,
        reward: this.releasePreview(release), keepN: groups.length, skipped: skipped
      };
    },
    /** CP 기준 중복 일괄 놓아주기 실행 — 계획대로 한 번에 놓아주고 재료를 합산 지급 */
    dupReleaseRun(cpMax) {
      const plan = this.dupReleasePlan(cpMax);
      if (!plan.count) {
        return { ok: false, msg: plan.groups.length ? '놓아줄 중복 친구가 없어요' : 'CP ' + plan.cp + ' 이하에 같은 종족이 2마리 이상인 친구가 없어요', plan: plan };
      }
      const res = this.releaseMany(plan.release.map(c => c.uid));
      if (!res.ok) return Object.assign({}, res, { plan: plan });
      return { ok: true, plan: plan, count: res.reward.count, reward: res.reward, keepN: plan.keepN, names: res.names };
    },

    /* ==================================================================
       12차 패치 — 2인 실시간 대전(PvP) 보상
         · 정상 승패로 끝난 대전에서만, 양쪽 모두 1,000코인
         · 양쪽 각자 1% 확률로 TSSR 1종 (그 외 경험치·사탕·별의모래 등은 없다)
         · 같은 방 코드로는 한 번만 지급한다 (폴링 반복·재접속 악용 방지)
       ================================================================== */
    pvpCfg() {
      const g = global.GameData && global.GameData.PVP;
      return g || { coins: 1000, tssrDrop: 0.01, TSSR_ITEMS: ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'] };
    },
    /** 이 방의 보상을 이미 받았는가 */
    pvpRewarded(code) {
      const key = String(code || '');
      return !!key && (this.s.pvp && this.s.pvp.rewarded || []).indexOf(key) >= 0;
    },
    /**
     * PvP 정상 종료 보상 지급 — { ok, already?, coins, tssr, tssrName, win }
     *  rnd 를 넘기면 테스트에서 1% 드롭을 고정할 수 있다.
     */
    pvpReward(code, win, rnd) {
      const cfg = this.pvpCfg();
      if (!this.s.pvp || typeof this.s.pvp !== 'object') this.s.pvp = { battles: 0, wins: 0, rewarded: [] };
      if (!Array.isArray(this.s.pvp.rewarded)) this.s.pvp.rewarded = [];
      const key = String(code || '');
      if (key && this.s.pvp.rewarded.indexOf(key) >= 0) {
        return { ok: false, already: true, coins: 0, tssr: null, tssrName: '' };
      }
      const r = typeof rnd === 'function' ? rnd : Math.random;
      const coins = Math.max(0, Math.round(cfg.coins || 0));
      let tssr = null;
      if (r() < (cfg.tssrDrop || 0)) {
        const list = cfg.TSSR_ITEMS || [];
        tssr = list[Math.floor(r() * list.length)] || list[0] || null;
      }
      if (coins > 0) this.s.trainer.coins = (this.s.trainer.coins || 0) + coins;
      let tssrName = '';
      if (tssr) {
        tssrName = tssr.indexOf('egg-') === 0
          ? ((global.Gacha && global.Gacha.entryName) ? global.Gacha.entryName({ kind: 'egg', id: tssr }) : tssr)
          : ((global.Data && Data.itemName) ? Data.itemName(tssr) : tssr);
        if (tssr.indexOf('egg-') === 0) this.addEgg(tssr, 1);
        else this.addItem(tssr, 1);
      }
      this.s.pvp.battles = (this.s.pvp.battles || 0) + 1;
      if (win) this.s.pvp.wins = (this.s.pvp.wins || 0) + 1;
      if (key) this.s.pvp.rewarded.push(key);
      if (this.s.pvp.rewarded.length > 50) this.s.pvp.rewarded = this.s.pvp.rewarded.slice(-50);
      if (win) this.questAdd('battleWin', 1);
      this.notifyCoins();
      this.save();
      return { ok: true, already: false, coins: coins, tssr: tssr, tssrName: tssrName, win: !!win };
    },

    /* ==================================================================
       요일 이벤트 · 일일 퀘스트 · 월간 출석부
       ================================================================== */
    dayEvent(at) { return global.GameContent ? global.GameContent.dayEvent(at) : null; },
    dayEff(at) { return global.GameContent ? global.GameContent.eff(at) : { expMul: 1, catchMul: 1, coinMul: 1, shinyMul: 1, releaseMul: 1, careMul: 1, healMul: 1, shopOff: 0, candyOff: 0, ballDropMul: 1, raidCoinMul: 1, freePasses: 0 }; },
    todayKey(at) { return global.GameContent ? global.GameContent.dateKey(at) : ''; },
    /** 금요일 이벤트가 반영된 이로치 확률 */
    shinyRate(base) {
      /* 7차 패치 — 빛나는 부적(TSSR) 버프가 켜져 있으면 배율을 곱한다 */
      const m = (this.dayEff().shinyMul || 1) * this.shinyBuff().mul;
      return Math.max(0.0001, Math.min(1, (base || 1 / 64) * m));
    },

    /* ==================================================================
       7차 패치 — TSSR 궁극 아이템 6종
       ================================================================== */
    tssrInfo(id) { return (GameData.TSSR || {})[id] || null; },
    /** 이로치 확률 버프 상태 { mul, until, left } — 남은 시간(ms) 포함 */
    shinyBuff(at) {
      const t = at || now();
      const b = this.s.buff && this.s.buff.shiny;
      if (!b || !b.until || b.until <= t) return { mul: 1, until: 0, left: 0 };
      return { mul: b.mul || 2, until: b.until, left: b.until - t };
    },
    /** 빛나는 부적 사용 — 남은 시간에 더하고, 배율은 높은 쪽을 유지 */
    useShinyCharm(id) {
      const info = this.tssrInfo(id);
      if (!info || info.effect !== 'shiny-buff') return { ok: false, msg: '빛나는 부적이 아니에요' };
      if (this.itemCount(id) <= 0) return { ok: false, msg: '부적이 없어요' };
      this.consume(id, 1);
      const cur = this.shinyBuff();
      const base = cur.left > 0 ? cur.until : now();
      const until = base + (info.hours || 1) * 3600 * 1000;
      const mul = Math.max(cur.left > 0 ? cur.mul : 1, info.shinyMul || 2);
      if (!this.s.buff) this.s.buff = {};
      this.s.buff.shiny = { until: until, mul: mul, at: now() };
      this.save();
      return { ok: true, until: until, mul: mul, left: until - now(), hours: info.hours || 1 };
    },
    /** 대상이 필요한 TSSR 아이템을 지금 그 친구에게 쓸 수 있는가 */
    tssrUsable(id, c) {
      const info = this.tssrInfo(id);
      if (!info) return { ok: false, why: '없는 아이템' };
      if (this.itemCount(id) <= 0) return { ok: false, why: '보유 없음' };
      if (info.target === 'none') return { ok: true, why: '' };
      if (!c) return { ok: false, why: '대상 필요' };
      if (info.effect === 'iv-max') {
        return (c.iv || []).every(v => v >= 31) ? { ok: false, why: '이미 모든 IV 31' } : { ok: true, why: '' };
      }
      /* 21차(v1.0.27) — 이로치에게 쓰면 일반으로 되돌린다 */
      if (info.effect === 'shiny-convert') return { ok: true, why: '' };
      if (info.effect === 'enhance-3') return ((c.enhance || 0) >= 35) ? { ok: false, why: '이미 ★+35' } : { ok: true, why: '' };
      return { ok: true, why: '' };
    },
    /** 대단한 특훈 왕관 — 개체값 6개를 모두 31로 */
    useTssrCrown(uid) {
      const c = this.findCreature(uid);
      const can = this.tssrUsable('tssr-crown', c);
      if (!can.ok) return { ok: false, msg: can.why };
      this.consume('tssr-crown', 1);
      c.iv = [31, 31, 31, 31, 31, 31];
      this.save();
      return { ok: true, name: Data.name(c.id), total: 186 };
    },
    /** 이로치 캡슐 — 일반 → 이로치(도감 등록) / 이로치 → 일반으로 전환 */
    useShinyCapsule(uid) {
      const c = this.findCreature(uid);
      const can = this.tssrUsable('tssr-shiny-capsule', c);
      if (!can.ok) return { ok: false, msg: can.why };
      this.consume('tssr-shiny-capsule', 1);
      const was = !!c.shiny;
      c.shiny = !was;                 // 21차(v1.0.27) — 토글
      if (c.shiny) this.noteShiny(c.id);
      this.save();
      return { ok: true, name: Data.name(c.id), shiny: !!c.shiny, was: was, already: was };
    },
    /** 초월 강화 코어 — 재료 없이 ★강화 +3단계 (최대 ★+35) */
    useEnhanceCore(uid) {
      const c = this.findCreature(uid);
      const can = this.tssrUsable('tssr-enhance-core', c);
      if (!can.ok) return { ok: false, msg: can.why };
      this.consume('tssr-enhance-core', 1);
      const from = Math.max(0, Math.min(35, c.enhance || 0));
      const to = Math.min(35, from + 3);
      c.enhance = to;
      this.s.stats.enhances = (this.s.stats.enhances || 0) + (to - from);
      this.questAdd('enhance', to - from);
      this.save();
      return { ok: true, name: Data.name(c.id), from: from, to: to, steps: to - from, mul: enhanceMul(to) };
    },

    /** 화요일 레이드 패스 지급 (하루 1회) — 6차 패치부터 3성 패스로 지급 */
    syncDayGift(at) {
      const ev = this.dayEvent(at);
      if (!ev || !ev.eff.freePasses) return 0;
      if (this.s.dayGift === ev.date) return 0;
      this.s.dayGift = ev.date;
      const p = this._passes();
      p[3] = Math.max(0, p[3] || 0) + ev.eff.freePasses;
      this._syncPasses();
      this.save();
      return ev.eff.freePasses;
    },

    /* ---- 일일 퀘스트 ---- */
    ensureQuests(at) {
      const key = this.todayKey(at);
      if (!this.s.quests || this.s.quests.date !== key) {
        this.s.quests = global.GameContent.dailyQuests(key);
        this.save();
      }
      return this.s.quests;
    },
    /** 퀘스트 진행도 증가 (해당 지표가 있으면) */
    questAdd(metric, n) {
      const q = this.ensureQuests();
      let touched = false;
      q.items.forEach((it) => {
        if (it.metric !== metric) return;
        if (it.prog >= it.need) return;
        it.prog = Math.min(it.need, it.prog + (n || 1));
        touched = true;
      });
      if (touched) {
        this.save();
        if (global.UI && global.UI.checkQuestToast) global.UI.checkQuestToast();
      }
      return q;
    },
    questDone(it) { return !!it && it.prog >= it.need; },
    /** 받을 수 있는 보상 개수 (개별 + 올클리어) */
    questReady(at) {
      const q = this.ensureQuests(at);
      let n = q.items.filter(it => it.prog >= it.need && !it.claimed).length;
      if (q.items.every(it => it.claimed) && !q.allBonus) n += 1;
      return n;
    },
    questCleared(at) {
      const q = this.ensureQuests(at);
      return q.items.filter(it => it.claimed).length;
    },
    _grant(rw) {
      if (!rw) return;
      this.s.trainer.coins = (this.s.trainer.coins || 0) + (rw.coins || 0);
      if (rw.tickets) {
        const g = this._gacha();
        g.tickets = Math.max(0, (g.tickets || 0) + rw.tickets);
      }
      (rw.items || []).forEach((pair) => {
        if (!pair) return;
        const eggKind = global.Gacha ? global.Gacha.eggKindOf(pair[0]) : null;
        if (eggKind) { this.addEgg(pair[0], pair[1] || 1); return; }
        this.s.bag[pair[0]] = (this.s.bag[pair[0]] || 0) + pair[1];
      });
    },
    questClaim(idx) {
      const q = this.ensureQuests();
      const it = q.items[idx];
      if (!it) return { ok: false, msg: '없는 퀘스트예요' };
      if (it.claimed) return { ok: false, msg: '이미 받았어요' };
      if (it.prog < it.need) return { ok: false, msg: '아직 완료하지 못했어요' };
      it.claimed = true;
      this._grant(it.reward);
      this.save();
      return { ok: true, reward: it.reward, title: it.title };
    },
    /** 모든 퀘스트를 받은 뒤 올클리어 보너스 */
    questAllClaim() {
      const q = this.ensureQuests();
      if (q.allBonus) return { ok: false, msg: '이미 받았어요' };
      if (!q.items.every(it => it.claimed)) return { ok: false, msg: '모든 퀘스트 보상을 받은 뒤 열려요' };
      q.allBonus = true;
      this._grant(global.GameContent.QUEST_ALLCLEAR);
      this.save();
      return { ok: true, reward: global.GameContent.QUEST_ALLCLEAR };
    },

    /* ---- 월간 출석부 ---- */
    attendInfo(at) {
      const key = this.todayKey(at);
      const mkey = key.slice(0, 7);
      if (!this.s.attend) this.s.attend = { month: '', n: 0, last: '' };
      if (this.s.attend.month !== mkey) {
        this.s.attend.month = mkey;
        this.s.attend.n = 0;
        this.s.attend.last = '';
        this.save();
      }
      const n = Math.max(0, Math.min(28, this.s.attend.n || 0));
      const today = this.s.attend.last === key;
      return {
        month: mkey,
        mi: global.GameContent.monthIdx(at),
        n: n,
        day: Math.min(28, n + 1),
        can: !today && n < 28,
        done: today,
        monthDone: n >= 28,
        today: key
      };
    },
    attendClaim(at) {
      const info = this.attendInfo(at);
      if (!info.can) return { ok: false, msg: info.monthDone ? '이번 달 출석을 모두 마쳤어요' : '오늘은 이미 출석했어요' };
      const rw = global.GameContent.attendReward(info.mi, info.day);
      this.s.attend.n = info.day;
      this.s.attend.last = info.today;
      this._grant(rw);
      let got = null;
      if (rw.creature) {
        got = creature(rw.creature, { level: 50, origin: 'attend', ivFloor: 12, shinyRate: this.shinyRate(1 / 64) });
        this.addCreature(got);
        this.caught(rw.creature);
      }
      this.save();
      return { ok: true, day: info.day, reward: rw, creature: got };
    },

    /**
     * 7차 패치 — 자동 편성 공통 로직 (레이드·챌린지·시뮬레이션에서 같은 기준 사용).
     *  "보스 약점을 찌르는 기술 + 보스 공격에 대한 내성 + 레벨·IV·메가" 점수 순으로 max마리.
     *  pool 을 주면 그 목록 안에서만 고른다 (챌린지 규칙 통과 목록 등).
     */
    bestTeamFor(bossSpecies, max, pool) {
      const boss = Data.mon(bossSpecies);
      if (!boss) return [];
      const all = (pool || this.allCreatures()).slice();
      const bossMoves = (boss.moves || []).map(id => Data.move(id)).filter(Boolean);
      /* 13차 패치 — 내 보유 최고 CP. 상성 점수에 '너무 약한 친구는 후순위' 감점을 곱한다. */
      const maxCp = Math.max(1, all.reduce((m, c) => Math.max(m, this.cpOf(c).cp || 0), 0));
      const score = (c) => {
        const mon = Data.mon(c.id);
        if (!mon) return -1e9;
        let atk = 0;
        (c.moves || []).forEach((sl) => {
          const m = Data.move(sl.id);
          if (!m || !m.p) return;
          const eff = PType.effectiveness(m.t, boss.types);
          const stab = mon.types.indexOf(m.t) >= 0 ? 1.5 : 1;
          atk = Math.max(atk, eff * (m.p / 80) * stab);
        });
        let def = 0, n = 0;
        bossMoves.forEach((bm) => {
          const eff = PType.effectiveness(bm.t, mon.types);
          /* 7차 패치 — 보스 기술에 2배 이상으로 얻어맞는 친구는 자동 편성에서 크게 감점한다
             (예: 뮤츠 앞에 독·격투 타입을 세워 한 턴에 쓰러지는 일을 막는다) */
          def += eff === 0 ? 1 : eff <= 0.5 ? 0.9 : eff === 1 ? 0.35 : -0.22;
          n++;
        });
        def = n ? def / n : 0.3;
        const power = Math.min(1.5, c.lv / 45) + ((c.iv || []).reduce((a, b) => a + b, 0) / 186) * 0.35;
        /* 13차 패치 — 상성·전투력 점수는 7차 그대로 두고, CP 가 너무 낮으면 후순위로 민다.
           보유 최고 CP의 80% 이상 = 그대로, 50~80% = 완만한 감점, 50% 미만 = 크게 감점.
           (아주 약한 포켓몬이 상성 배율만으로 레이드·챌린지에 출전하지 않게) */
        const cpRatio = maxCp ? Math.max(0, this.cpOf(c).cp || 0) / maxCp : 1;
        const cpGuard = cpRatio >= 0.8 ? 1
          : cpRatio >= 0.5 ? 0.62 + (cpRatio - 0.5) * 1.26
          : Math.max(0.12, cpRatio * 1.24);
        const base = atk * 2.4 + def * 1.8 + power * 1.4 + (c.mega ? 0.5 : 0)
          + (this.s.partner && c.uid === this.s.partner.uid ? 0.35 : 0);
        return base * cpGuard;
      };
      return all.map(c => ({ c: c, v: score(c) })).sort((a, b) => b.v - a.v).slice(0, max).map(x => x.c);
    },
    /**
     * 7차 패치 — 출전 순서: CP가 가장 높은 친구가 선봉, 나머지도 CP 높은 순.
     *  (레이드·챌린지·콜로세움·트레이너·체육관 모두 같은 규칙)
     */
    sortTeamByCp(list) {
      return (list || []).filter(Boolean).slice().sort((a, b) => {
        const d = this.cpOf(b).cp - this.cpOf(a).cp;
        return d !== 0 ? d : ((b.lv || 0) - (a.lv || 0));
      });
    },
    /** 레이드 자동 편성 — 티어별 인원만큼 */
    raidTeam(tier, bossSpecies) {
      const cfg = GameData.RAID.tiers[tier] || GameData.RAID.tiers[3];
      return this.sortTeamByCp(this.bestTeamFor(bossSpecies, cfg.party || 3));
    },

    /* ==================================================================
       20차 패치 — 탐험 · 배틀 출전 포켓몬 직접 선택
         · 저장 위치: s.explorePick(uid 1마리) · s.battlePick(uid 최대 6마리)
         · 놓아준 개체·없는 개체는 자동으로 목록에서 빠지고, 비면 자동 편성으로 돌아간다.
       ================================================================== */
    /** 탐험에 데려갈 포켓몬 (직접 고른 개체 · 없으면 null) */
    explorePick(at) {
      const uid = this.s.explorePick;
      if (!uid) return null;
      const c = this.findCreature(uid);
      if (!c) { this.s.explorePick = ''; return null; }
      return c;
    },
    setExplorePick(uid) {
      this.s.explorePick = uid || '';
      this.save();
      return this.explorePick();
    },
    /** 탐험 출전 목록 — 고른 개체 또는 파트너 */
    exploreTeam() {
      const c = this.explorePick();
      if (c) return [c];
      return [this.s.partner].filter(Boolean);
    },
    /** 배틀(트레이너·체육관) 직접 고른 출전 목록 — 빈 배열이면 자동 편성 */
    battlePickList() {
      const uids = Array.isArray(this.s.battlePick) ? this.s.battlePick : [];
      const list = uids.map(uid => this.findCreature(uid)).filter(Boolean);
      /* 놓아준 개체가 섞여 있으면 실제 목록으로 정리해 둔다 */
      if (list.length !== uids.length) this.s.battlePick = list.map(c => c.uid);
      return list;
    },
    setBattlePick(uids) {
      this.s.battlePick = (uids || []).slice(0, 6);
      this.save();
      return this.battlePickList();
    },

    /* ==================================================================
       스페셜 챌린지 (7성 제한전)
       ================================================================== */
    challengeState(at) {
      const key = this.todayKey(at);
      if (!this.s.challenge || this.s.challenge.date !== key) {
        this.s.challenge = { date: key, cleared: {} };
        this.save();
      }
      if (!this.s.challenge.cleared) this.s.challenge.cleared = {};
      return this.s.challenge;
    },
    /** 오늘의 챌린지 3티어 (규칙 · 보스 · 보상) */
    challengePlan(at) {
      const g = global.GameContent;
      const key = this.todayKey(at);
      this.challengeState(at);
      const rules = g.challengeRules(key);
      if (!raidPools[1] || !raidPools[3] || !raidPools[5]) buildRaidPools();
      const pools = { beginner: raidPools[1], advanced: raidPools[3], master: raidPools[5], legend: raidPools[5] };
      const seed = g.dayNumber(key);
      const tiers = g.CH_TIERS.map((t, i) => {
        const pool = (pools[t.key] && pools[t.key].length) ? pools[t.key] : raidPools[1];
        const rnd = mulberry32(((seed + i * 104729) % 2147483647) * 2654435761 % 4294967296);
        const boss = pool[Math.floor(rnd() * pool.length)];
        return Object.assign({}, t, { rule: rules[t.key], boss: boss, reward: g.CH_REWARD[t.key] });
      });
      return { date: key, tiers: tiers };
    },
    challengeRule(key, at) {
      const plan = this.challengePlan(at);
      return plan.tiers.find(t => t.key === key) || null;
    },
    /** 규칙을 통과한 내 포켓몬 (자동 편성 후보) */
    challengePool(key, at) {
      const t = this.challengeRule(key, at);
      if (!t) return [];
      const g = global.GameContent;
      return this.allCreatures().filter(c => g.passesRule(t.rule, g.creatureInfo(c)));
    },
    challengeBossLevel(tier, teamLv) {
      return clamp(Math.max(tier.lvBase, (teamLv || 1) + tier.lvStep), tier.lvMin, tier.lvMax);
    },
    /** 규칙 통과 → 상성·전투력 순 자동 편성 (7차 패치 — 레이드와 같은 State.bestTeamFor 기준) */
    challengeTeam(key, at) {
      const t = this.challengeRule(key, at);
      if (!t) return { tierKey: key, tier: null, pool: [], team: [], bossLv: 1 };
      const pool = this.challengePool(key, at);
      const boss = Data.mon(t.boss);
      const ranked = this.bestTeamFor(t.boss, pool.length, pool);
      const team = this.sortTeamByCp(ranked.slice(0, t.party));
      const teamLv = team.reduce((a, c) => Math.max(a, c.lv), 1);
      return {
        tierKey: key, tier: t, pool: ranked, team: team,
        bossLv: this.challengeBossLevel(t, teamLv),
        boss: boss
      };
    },
    challengeCleared(key, at) {
      const st = this.challengeState(at);
      return !!st.cleared[key];
    },
    challengeClear(key, at) {
      const st = this.challengeState(at);
      st.cleared[key] = (st.cleared[key] || 0) + 1;
      this.save();
      return st;
    },

    /* ==================================================================
       5차 패치 — 메가 콜로세움 (하루 1회 · 메가 진화 필수 특별전)
       ================================================================== */
    colosseumCfg() { return GameData.COLOSSEUM || null; },
    colosseumState(at) {
      const key = this.todayKey(at);
      if (!this.s.colosseum || this.s.colosseum.date !== key) {
        this.s.colosseum = { date: key, cleared: 0 };
        this.save();
      }
      return this.s.colosseum;
    },
    /** 오늘의 상대(보스 + 동행 2마리)와 추천 타입·메가 */
    colosseumPlan(at) {
      const cfg = this.colosseumCfg();
      if (!cfg) return null;
      const key = this.todayKey(at);
      const seed = (global.GameContent ? global.GameContent.dayNumber(key) : 0) + 90210;
      const rnd = mulberry32((seed % 2147483647) * 2654435761 % 4294967296);
      const bosses = (cfg.BOSSES || []).filter(id => !!Data.mon(id));
      const minions = (cfg.MINIONS || []).filter(id => !!Data.mon(id));
      const boss = bosses.length ? bosses[Math.floor(rnd() * bosses.length)] : 150;
      const team = [{ species: boss, level: cfg.bossLv, boss: true, hpMul: cfg.hpMul }];
      const used = [boss];
      for (let i = 0; i < 2; i++) {
        const pool = minions.filter(id => used.indexOf(id) < 0);
        if (!pool.length) break;
        const pick = pool[Math.floor(rnd() * pool.length)];
        used.push(pick);
        team.push({ species: pick, level: cfg.minionLv, boss: false, hpMul: cfg.minionHpMul || 1.5 });
      }
      const bossMon = Data.mon(boss);
      const megas = Object.keys(GameData.MEGA || {}).map((id) => {
        const m = Data.mon(+id);
        return m ? { id: +id, name: m.name, types: m.types, bst: m.bst } : null;
      }).filter(Boolean);
      const g = global.GameContent;
      const recommendTypes = g && g.bestAttackTypes ? g.bestAttackTypes(bossMon.types, 2) : [];
      const recommend = g && g.megaAdvice ? g.megaAdvice(bossMon.types, megas, 2) : [];
      const st = this.colosseumState(at);
      return {
        date: key, cfg, boss: boss, bossName: bossMon.name, bossTypes: bossMon.types,
        team: team, bossLv: cfg.bossLv, minionLv: cfg.minionLv,
        recommendTypes: recommendTypes, recommend: recommend,
        reward: cfg.reward, cleared: (st.cleared || 0) > 0
      };
    },
    /** 입장 조건 — 오늘 메가 진화한 개체가 필요하다 */
    colosseumReady(at) {
      const all = this.allCreatures();
      const mega = all.filter(c => c && c.mega && Data.megaForm(c.id))[0] || null;
      const capable = all.filter(c => this.isMegaCapable(c));
      return {
        ok: !!mega,
        mega: mega,
        capable: capable,
        reason: mega ? '' : (capable.length
          ? '메가 진화한 포켓몬이 필요해요 — 오늘 메가 진화를 먼저 사용해 주세요'
          : '메가 진화할 수 있는 포켓몬이 필요해요')
      };
    },
    /** 출전 파티 — 메가 개체 우선 + CP 상위 (7차 패치: 최종 순서는 CP 높은 순 = 최강이 선봉) */
    colosseumTeam() {
      const all = this.allCreatures();
      const ready = this.colosseumReady();
      const out = [];
      if (ready.mega) out.push(ready.mega);
      this.sortedBox('cp', all).forEach((c) => {
        if (out.length >= 4) return;
        if (out.indexOf(c) >= 0) return;
        if (!c.needs || c.needs.hp <= 0) return;
        out.push(c);
      });
      return this.sortTeamByCp(out);
    },
    /** 개체가 지금 지니는 타입 (메가 진화했으면 메가 폼 타입도 함께) */
    megaTypesOf(c) {
      const base = (c && Data.mon(c.id) && Data.mon(c.id).types) || [];
      const out = base.slice();
      if (c && c.megaForm) {
        const fm = Data.mon(c.megaForm);
        (fm && fm.types || []).forEach(t => { if (out.indexOf(t) < 0) out.push(t); });
      }
      return out;
    },
    /**
     * 15차 패치 — 오늘의 '메가 쉴드': 보스에게 추천 타입 _메가_ 포켓몬만 공격이 통한다.
     * breaker = 오늘 메가 진화한 개체가 추천 타입인지 (아니면 쉴드를 깰 수 없다)
     */
    megaShieldInfo(at) {
      const plan = this.colosseumPlan(at);
      if (!plan) return null;
      const types = (plan.recommendTypes || []).map(r => r.type);
      const all = this.allCreatures();
      const mega = all.filter(c => c && c.mega && Data.megaForm(c.id))[0] || null;
      const megaTypes = mega ? this.megaTypesOf(mega) : [];
      const breaker = !!(mega && types.some(t => megaTypes.indexOf(t) >= 0));
      return {
        on: types.length > 0, types: types, mega: mega, megaTypes: megaTypes, breaker: breaker,
        need: types.length ? types : [],
        reason: !types.length ? '오늘은 상성 무난 — 메가 쉴드가 없어요'
          : (!mega ? '오늘 메가 진화한 포켓몬이 없어요'
            : (breaker ? '' : `${Data.name(mega.id)}은(는) 추천 타입이 아니라 쉴드를 깰 수 없어요`))
      };
    },
    /** 출전 순서 — 쉴드를 깰 수 있는 메가를 선봉으로 (없으면 CP 순 그대로) */
    colosseumBattleTeam() {
      const team = this.colosseumTeam();
      const info = this.megaShieldInfo();
      if (!info || !info.breaker || !info.mega) return team;
      const mega = info.mega;
      if (team.indexOf(mega) < 0) return team;
      return [mega].concat(team.filter(c => c !== mega));
    },
    /** 오늘 도전 가능 상태 */
    colosseumCheck(at) {
      const plan = this.colosseumPlan(at);
      const ready = this.colosseumReady(at);
      const team = this.colosseumTeam();
      const shield = this.megaShieldInfo(at);
      return {
        plan: plan, ready: ready, team: team, shield: shield,
        battleTeam: this.colosseumBattleTeam(),
        can: !!plan && !plan.cleared && ready.ok && team.length > 0,
        cleared: !!(plan && plan.cleared)
      };
    },
    colosseumClear(at) {
      const st = this.colosseumState(at);
      st.cleared = (st.cleared || 0) + 1;
      this.save();
      return st;
    },
    /**
     * 7차 패치 — 메가 콜로세움 승리 시 TSSR 아이템 추가 드롭.
     *  기본 1.8% · 현재 TSSR 등급 아이템(신화의 알 / 특훈 왕관 / 이로치 캡슐) 중 하나. 아니면 null.
     *  rnd 를 넘기면 테스트에서 확률을 고정할 수 있다.
     */
    colosseumTssr(rnd) {
      const cfg = this.colosseumCfg() || {};
      const rate = cfg.tssrDrop || 0;
      const r = (typeof rnd === 'function' ? rnd : Math.random)();
      if (!rate || r >= rate) return null;
      /* 18차 패치 — TSSR 등급은 3종(신화의 알·특훈 왕관·이로치 캡슐)만 */
      const list = (cfg.TSSR_ITEMS && cfg.TSSR_ITEMS.length) ? cfg.TSSR_ITEMS : ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'];
      return list[Math.floor((typeof rnd === 'function' ? rnd : Math.random)() * list.length)] || list[0];
    },

    /* ==================================================================
       11차 패치 — 2인 협동 레이드
         · 하루 3회 제한: todayKey()(KST 자정) 기준으로 새로 센다.
         · 방에 들어가 실제 전투가 시작될 때 1회 차감하고, 같은 방 코드는
           다시 접속해도 중복 차감하지 않는다(대기 중에 나간 방도 차감 없음).
         · 클리어 시 10% 확률로 TSSR 1종.
       ================================================================== */
    coopCfg,
    /** 오늘의 협동 레이드 사용 현황 */
    coopState(at) {
      const cfg = coopCfg();
      const key = this.todayKey(at);
      if (!this.s.coop || typeof this.s.coop !== 'object') this.s.coop = { date: key, codes: [] };
      const c = this.s.coop;
      if (!Array.isArray(c.codes)) c.codes = [];
      if (c.date !== key) { c.date = key; c.codes = []; }        // 날짜가 바뀌면 자정 초기화
      const used = Math.min(cfg.dailyLimit, c.codes.length);
      return {
        date: key, used: used, max: cfg.dailyLimit,
        left: Math.max(0, cfg.dailyLimit - used), can: used < cfg.dailyLimit,
        codes: c.codes.slice()
      };
    },
    /** 협동 레이드 1회 차감(방 코드 단위 · 같은 코드는 한 번만) */
    coopCharge(code, at) {
      const st = this.coopState(at);
      const c = this.s.coop;
      const cs = String(code || '');
      if (cs && c.codes.indexOf(cs) >= 0) {
        return { ok: true, charged: false, left: st.left, used: st.used, max: st.max };
      }
      if (st.left <= 0) {
        return { ok: false, charged: false, left: 0, used: st.used, max: st.max };
      }
      c.codes.push(cs || ('방' + (st.used + 1)));
      this.save();
      const after = this.coopState(at);
      return { ok: true, charged: true, left: after.left, used: after.used, max: after.max };
    },
    /**
     * 협동 레이드 클리어 시 TSSR 1종 드롭 (기본 10%). 아니면 null.
     *  rnd 를 넘기면 테스트에서 확률을 고정할 수 있다.
     */
    coopTssr(rnd) {
      const cfg = coopCfg();
      const r = (typeof rnd === 'function' ? rnd : Math.random)();
      if (r >= cfg.tssrDrop) return null;
      const list = cfg.TSSR_ITEMS;
      const pick = list[Math.floor((typeof rnd === 'function' ? rnd : Math.random)() * list.length)];
      return pick || list[0];
    },
    /** 협동 레이드 보상 경험치 */
    coopExp(tier) { const e = coopCfg().exp; return e[tier] || e[3] || 980; },
    /** 협동 레이드 포획 개체값 — 합계 135 이상(S~SSS 보장) */
    coopCatchIv() { return ivAtLeast(coopCfg().captureIvTotal); },

    /* ==================================================================
       3차 패치 — 종합 가챠 · 알 보관함 · 부화장치 · 액세서리
       ================================================================== */
    _gacha() {
      if (!this.s.gacha) this.s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
      const g = this.s.gacha;
      g.tickets = Math.max(0, g.tickets || 0);
      g.pity = clamp(g.pity || 0, 0, 29);
      g.total = Math.max(0, g.total || 0);
      return g;
    },
    gachaState() {
      const G = global.Gacha;
      const g = this._gacha();
      const pity = clamp(g.pity || 0, 0, G.PITY);
      return {
        tickets: g.tickets, pity: pity, total: g.total, best: g.best || '',
        left: Math.max(0, G.PITY - pity), pityMax: G.PITY,
        price: G.PRICE
      };
    },
    ticketCount() { return this._gacha().tickets; },
    addTickets(n) {
      const g = this._gacha();
      g.tickets = Math.max(0, g.tickets + (n || 0));
      this.save();
      return g.tickets;
    },
    /** n회 뽑기에 필요한 비용과 보유 자원 (1 · 10 · 100연차) */
    gachaCost(n, at) {
      const G = global.Gacha;
      const times = n === 100 ? 100 : (n === 10 ? 10 : 1);
      const base = times === 100 ? (G.PRICE.hundred || 9600) : (times === 10 ? G.PRICE.ten : G.PRICE.one);
      /* 20차 패치 — 일요일 이벤트: 가챠 20% 추가 할인 (10·100연차 자체 할인에 더해진다) */
      const off = Math.min(0.9, Math.max(0, this.dayEff(at).gachaOff || 0));
      const coins = off > 0 ? Math.max(1, Math.round(base * (1 - off))) : base;
      return { n: times, coins: coins, base: base, off: off, tickets: times, have: this.s.trainer.coins || 0, ticketHave: this.ticketCount() };
    },
    canPull(n) {
      const c = this.gachaCost(n);
      const byTicket = c.ticketHave >= c.tickets;
      const byCoin = c.have >= c.coins;
      return { ok: byTicket || byCoin, byTicket: byTicket, byCoin: byCoin, cost: c };
    },
    /** 가챠 n회(1·10·100) 실행 — 티켓 우선, 없으면 코인. 결과 배열 반환 */
    pullGacha(n, opts) {
      opts = opts || {};
      const G = global.Gacha;
      const times = n === 100 ? 100 : (n === 10 ? 10 : 1);
      const c = this.gachaCost(times);
      const g = this._gacha();
      let paid = '';
      if (c.ticketHave >= c.tickets) {
        g.tickets -= c.tickets;
        paid = 'ticket';
      } else if ((this.s.trainer.coins || 0) >= c.coins) {
        this.s.trainer.coins -= c.coins;
        paid = 'coin';
      } else {
        return { ok: false, msg: '코인이나 가챠 티켓이 부족해요' };
      }
      const res = G.pull(times, { pity: g.pity || 0, rand: opts.rand, owned: (id) => this.hasAcc(id) });
      g.pity = clamp(res.pity, 0, G.PITY);
      g.total += times;
      const out = res.results.map((r) => this.applyGachaResult(r, opts));
      const best = out.slice().sort((a, b) => (G.ORDER[b.rarity] || 0) - (G.ORDER[a.rarity] || 0))[0];
      if (best) g.best = best.rarity;
      this.questAdd('gacha', times);
      this.save();
      return { ok: true, paid: paid, cost: c.coins, results: out, state: this.gachaState() };
    },
    /** 뽑기 결과 1건 지급 (알 → 알 보관함, 액세서리 → 중복 시 강화 사탕) */
    applyGachaResult(r, opts) {
      const G = global.Gacha;
      const out = Object.assign({}, r, { name: G.entryName(r) });
      if (r.kind === 'egg') {
        const egg = this.addEgg(r.id);
        out.egg = egg;
        out.eggFull = !egg;          // 알 보관함이 가득 차면 지급되지 않는다
        return out;
      }
      if (r.kind === 'acc') {
        const res = this.addAcc(r.id);
        out.dup = !!res.dup;
        out.candy = res.candy || 0;
        return out;
      }
      let id = r.id;
      if (id === 'evo-stone') {
        const rand = opts && opts.rand ? opts.rand : Math.random;
        id = GameData.EVO_STONES[Math.floor(rand() * GameData.EVO_STONES.length)];
      }
      this.s.bag[id] = (this.s.bag[id] || 0) + (r.n || 1);
      out.itemId = id;
      out.name = G.entryName({ kind: 'item', id: id });
      return out;
    },

    /* ---- 액세서리 (보유 수량 · 여러 마리 동시 장착) ---- */
    accCount(id) { return (this.s.accs && this.s.accs[id]) || 0; },
    hasAcc(id) { return this.accCount(id) > 0; },
    /** 보유 수량 맵 (읽기용 사본) */
    accOwnedMap() { return Object.assign({}, this.s.accs || {}); },
    /** 해당 액세서리를 지금 몇 마리가 쓰고 있는가 (exceptUid 는 제외) */
    accUsed(id, exceptUid) {
      return this.allCreatures().filter(c => c && c.acc === id && c.uid !== exceptUid).length;
    },
    /** 남은 여유분 (장착 가능 수량) */
    accFree(id, exceptUid) {
      return Math.max(0, this.accCount(id) - this.accUsed(id, exceptUid));
    },
    accStatus(id, exceptUid) {
      const count = this.accCount(id);
      const used = this.accUsed(id, exceptUid);
      return { count: count, used: used, free: Math.max(0, count - used) };
    },
    accWearers(id) { return this.allCreatures().filter(c => c && c.acc === id); },
    /** (호환) 해당 액세서리를 쓰는 첫 번째 친구 */
    accWearer(id) { return this.accWearers(id)[0] || null; },
    accList() {
      const G = global.Gacha;
      const at = now();
      return G.ACC_IDS.filter(id => this.accCount(id) > 0).map((id) => {
        const a = G.ACC[id];
        const st = this.accStatus(id);
        return { id: id, name: a.name, tier: a.tier, count: st.count, used: st.used, free: st.free };
      });
    },
    /** 액세서리 획득 — 개수 누적. 이미 가지고 있으면 중복(강화 사탕) */
    addAcc(id, n) {
      const G = global.Gacha;
      const a = G.ACC[id];
      if (!a) return { ok: false, msg: '없는 액세서리예요' };
      if (!this.s.accs) this.s.accs = {};
      const add = Math.max(1, Math.min(99, n || 1));
      const had = this.accCount(id);
      const candy = had > 0 ? (G.ACC_CANDY[a.tier] || 2) : 0;
      this.s.accs[id] = Math.min(999, had + add);
      if (candy) this.s.bag['poke-candy'] = (this.s.bag['poke-candy'] || 0) + candy;
      this.save();
      return { ok: true, dup: had > 0, candy: candy, count: this.s.accs[id] };
    },
    /** 액세서리 장착/해제 — accId 가 '' 이면 해제.
     * 보유 수량만큼 여러 마리에게 동시에 장착할 수 있다.
     */
    equipAcc(uid, accId) {
      const c = this.findCreature(uid);
      if (!c) return { ok: false, msg: '친구를 찾을 수 없어요' };
      if (!accId) {
        c.acc = '';
        this.save();
        return { ok: true, acc: '' };
      }
      const G = global.Gacha;
      if (!G || !G.ACC[accId]) return { ok: false, msg: '없는 액세서리예요' };
      if (c.acc === accId) {
        return { ok: true, acc: accId, name: G.ACC[accId].name, unchanged: true };
      }
      if (!this.hasAcc(accId)) return { ok: false, msg: '가지고 있지 않은 액세서리예요' };
      const free = this.accFree(accId, c.uid);
      if (free <= 0) {
        return { ok: false, msg: `이 액세서리는 ${this.accCount(accId)}개 모두 다른 친구가 쓰고 있어요` };
      }
      c.acc = accId;
      this.questAdd('accEquip', 1);
      this.save();
      return { ok: true, acc: accId, name: G.ACC[accId].name, free: free - 1 };
    },
    /**
     * 10차 패치 — 안 쓰는(미장착) 액세서리 판매.
     *  · 등급별 아주 작은 코인: R 10 · SR 25 · SSR 60
     *  · 지금 어떤 친구도 쓰고 있지 않은 여분만 판매할 수 있다 (장착분은 보호)
     */
    accSellPrice(id) {
      const G = global.Gacha;
      const a = G && G.ACC ? G.ACC[id] : null;
      if (!a) return 0;
      const t = (G.ACC_SELL_PRICE || {})[a.tier];
      return t || 0;
    },
    /** 여분 액세서리 n개 판매 → 코인 */
    sellAcc(id, n) {
      const G = global.Gacha;
      const a = G && G.ACC ? G.ACC[id] : null;
      if (!a) return { ok: false, msg: '없는 액세서리예요', qty: 0, total: 0 };
      const unit = this.accSellPrice(id);
      if (!unit) return { ok: false, msg: '팔 수 없는 액세서리예요', qty: 0, total: 0 };
      const free = this.accFree(id);
      if (free <= 0) return { ok: false, msg: '모두 장착 중이라 팔 여분이 없어요', qty: 0, total: 0 };
      const qty = Math.max(1, Math.min(free, Math.floor(Number(n) || 1)));
      const total = unit * qty;
      this.s.accs[id] = this.accCount(id) - qty;
      if (this.s.accs[id] <= 0) delete this.s.accs[id];
      this.s.trainer.coins = (this.s.trainer.coins || 0) + total;
      if (!this.s.stats) this.s.stats = {};
      this.s.stats.accSold = (this.s.stats.accSold || 0) + qty;
      this.save();
      if (this.notifyCoins) this.notifyCoins();
      return {
        ok: true, qty: qty, total: total, unit: unit, coins: this.s.trainer.coins,
        name: a.name, tier: a.tier, left: this.accCount(id), free: this.accFree(id)
      };
    },
    /** 여분이 남아 있는(= 팔 수 있는) 액세서리 목록 */
    accSellable() {
      return this.accList().filter(x => x.free > 0 && this.accSellPrice(x.id) > 0)
        .map(x => Object.assign({}, x, { unit: this.accSellPrice(x.id) }))
        .sort((a, b) => (b.free * b.unit) - (a.free * a.unit));
    },
    /** 월간 액세서리 해금 현황 */
    accUnlockInfo(at) {
      const G = global.Gacha;
      return G && G.accUnlockInfo ? G.accUnlockInfo(at === undefined ? now() : at) : null;
    },

    /* ---- 액세서리 미세 조절 (위치 % · 크기 배율) ---- */
    /**
     * 포켓몬별 액세서리 위치·크기 조절값을 저장한다.
     * adj = { x, y, s } · null/기본값이면 필드를 지워 기본 위치로 되돌린다.
     * 반환: { ok, adj, moved }
     */
    setAccAdj(uid, adj) {
      const c = this.findCreature(uid);
      if (!c) return { ok: false, msg: '친구를 찾을 수 없어요' };
      const G = global.Gacha;
      const next = G && G.normAccAdj ? G.normAccAdj(adj) : { x: 0, y: 0, s: 1 };
      if (next.x === 0 && next.y === 0 && next.s === 1) delete c.accAdj;
      else c.accAdj = next;
      this.save();
      return { ok: true, adj: Object.assign({}, next), moved: !!c.accAdj };
    },
    /** 저장된 조절값 (없으면 기본값) */
    accAdjOf(uid) {
      const c = this.findCreature(uid);
      const G = global.Gacha;
      if (!c || !c.accAdj) return { x: 0, y: 0, s: 1 };
      return G && G.normAccAdj ? G.normAccAdj(c.accAdj) : Object.assign({ x: 0, y: 0, s: 1 }, c.accAdj);
    },
    resetAccAdj(uid) { return this.setAccAdj(uid, null); },

    /* ---- 알 보관함 ---- */
    /** 알 보관 최대 개수 (4차 패치: 6 → 10) */
    /* 7차 패치 — 알 보관함 무제한 (가득 차서 보상이 사라지는 일 없음) */
    eggMax() { return Infinity; },
    eggRoom() { return Infinity; },
    eggFull() { return false; },
    eggList() { if (!this.s.eggs) this.s.eggs = []; return this.s.eggs; },
    eggCount(kind) {
      return this.eggList().filter(e => !kind || e.kind === kind).length;
    },
    addEgg(itemId, n) {
      const G = global.Gacha;
      const kind = G.eggKindOf(itemId);
      if (!kind) return null;
      const room = this.eggRoom();
      if (room <= 0) return null;                       // (무제한이지만 방어 코드 유지)
      const count = Math.max(1, Math.min(9, n || 1));
      let first = null;
      for (let i = 0; i < count; i++) {
        const egg = {
          uid: 'e' + Date.now().toString(36) + (uidSeq++).toString(36),
          kind: kind, at: now()
        };
        this.eggList().push(egg);
        if (!first) first = egg;
      }
      this.save();
      return first;
    },

    /** 7차 패치 — 알 1개 판매가 */
    eggSellPrice(kind) { return kind ? this.sellPriceOf('egg-' + kind) : 0; },
    /** 대기 중인 알을 등급 단위로 판매 (부화장치에 들어간 알은 대상 아님) */
    sellEggs(kind, n) {
      const unit = this.eggSellPrice(kind);
      const list = this.eggList().filter(e => e.kind === kind);
      if (!unit) return { ok: false, msg: '팔 수 없는 알이에요', qty: 0, total: 0 };
      if (!list.length) return { ok: false, msg: '대기 중인 알이 없어요', qty: 0, total: 0 };
      const qty = Math.max(1, Math.min(list.length, Math.floor(Number(n) || 1)));
      const kill = list.slice(0, qty).map(e => e.uid);
      this.s.eggs = this.eggList().filter(e => kill.indexOf(e.uid) < 0);
      const total = unit * qty;
      this.s.trainer.coins = (this.s.trainer.coins || 0) + total;
      this.s.stats.sold = (this.s.stats.sold || 0) + qty;
      this.save();
      return { ok: true, qty: qty, total: total, unit: unit, kind: kind, coins: this.s.trainer.coins };
    },
    /** 대기 중인 알 1개(uid) 판매 */
    sellEggUid(uid) {
      const e = this.eggList().find(x => x.uid === uid);
      if (!e) return { ok: false, msg: '알을 찾을 수 없어요' };
      return this.sellEggs(e.kind, 1);
    },

    /* ---- 부화장치 ---- */
    /** 부화장치 최대 칸 (20차 패치: 5 → 10) */
    HATCH_SLOT_MAX: 10,
    HATCH_SLOT_COSTS: [700, 1500, 2500, 4000, 6000, 8500, 11500, 15000, 20000],
    hatchery() {
      if (!this.s.hatch || typeof this.s.hatch !== 'object') this.s.hatch = { slots: 1, list: [] };
      const h = this.s.hatch;
      h.slots = clamp(h.slots || 1, 1, 10);
      if (!Array.isArray(h.list)) h.list = [];
      return h;
    },
    hatchSlots() { return this.hatchery().slots; },
    /** 다음 칸 확장 비용 (최대 10칸이면 0) */
    hatchSlotCost() {
      const slots = this.hatchSlots();
      if (slots >= this.HATCH_SLOT_MAX) return 0;
      const t = this.HATCH_SLOT_COSTS;
      return t[Math.min(t.length - 1, Math.max(0, slots - 1))];
    },
    unlockHatchSlot() {
      const h = this.hatchery();
      if (h.slots >= this.HATCH_SLOT_MAX) return { ok: false, msg: `이미 최대 ${this.HATCH_SLOT_MAX}칸이에요` };
      const cost = this.hatchSlotCost();
      if (!this.spend(cost)) return { ok: false, msg: '코인이 부족해요' };
      h.slots += 1;
      this.save();
      return { ok: true, slots: h.slots, cost: cost };
    },
    /** 남은 부화 시간(ms) — 앱을 꺼도 Date.now() 기준으로 계산 */
    eggRemaining(entry, at) {
      if (!entry) return 0;
      const t = at || now();
      const dur = entry.dur || (global.Gacha ? global.Gacha.eggDur(entry.kind) : 0);
      const done = (t - (entry.start || t)) + (entry.boost || 0);
      return Math.max(0, dur - done);
    },
    /** 부화장치 칸 목록 (슬롯 수만큼, 빈 칸은 null) */
    hatchSlotsView(at) {
      const h = this.hatchery();
      const out = [];
      for (let i = 0; i < h.slots; i++) {
        const e = h.list[i];
        if (!e) { out.push(null); continue; }
        const left = this.eggRemaining(e, at);
        out.push({
          uid: e.uid, kind: e.kind, left: left, ready: left <= 0,
          total: e.dur || global.Gacha.eggDur(e.kind),
          pct: Math.round((1 - left / (e.dur || global.Gacha.eggDur(e.kind))) * 100),
          boost: e.boost || 0
        });
      }
      return out;
    },
    hatchReadyCount(at) {
      return this.hatchery().list.filter(e => this.eggRemaining(e, at) <= 0).length;
    },
    hatchBusyCount(at) {
      return this.hatchery().list.filter(e => this.eggRemaining(e, at) > 0).length;
    },
    /* ---- 6차 패치 — 가장 높은 등급의 알 자동 투입 ---- */
    /** 알 등급 순위 (신화 4 > 전설(스페셜) 3 > 희귀 2 > 일반 1) */
    eggRank(kind) {
      const t = global.Gacha && global.Gacha.EGG_RANK;
      return (t && t[kind]) || 0;
    },
    /** 대기 중인 알 중 가장 높은 등급(동률이면 먼저 받은 알) */
    bestEgg() {
      const list = this.eggList().slice();
      if (!list.length) return null;
      list.sort((a, b) => (this.eggRank(b.kind) - this.eggRank(a.kind)) || ((a.at || 0) - (b.at || 0)));
      return list[0];
    },
    /**
     * 빈 부화장치 칸을 가장 높은 등급의 알로 조용히 채운다.
     * 부화 · 수동 투입 직후 호출된다. 반환: [{ kind, uid }]
     */
    autoFillHatchery() {
      const out = [];
      const h = this.hatchery();
      let guard = 0;
      while (h.list.length < h.slots && guard++ < 10) {
        const egg = this.bestEgg();
        if (!egg) break;
        const r = this.putEgg(egg.uid);
        if (!r || !r.ok) break;
        out.push({ kind: r.kind, uid: r.entry.uid });
      }
      return out;
    },
    /** 알 보관함 → 빈 부화장치 칸에 넣기 */
    putEgg(eggUid) {
      const eggs = this.eggList();
      const i = eggs.findIndex(e => e.uid === eggUid);
      if (i < 0) return { ok: false, msg: '알을 찾을 수 없어요' };
      const h = this.hatchery();
      if (h.list.length >= h.slots) return { ok: false, msg: '부화장치가 가득 찼어요' };
      const egg = eggs.splice(i, 1)[0];
      const entry = {
        uid: 'h' + Date.now().toString(36) + (uidSeq++).toString(36),
        kind: egg.kind, start: now(), dur: global.Gacha.eggDur(egg.kind), boost: 0
      };
      h.list.push(entry);
      this.save();
      return { ok: true, entry: entry, slot: h.list.length - 1, kind: egg.kind };
    },
    /**
     * 부화 완료 → 고개체 포켓몬 탄생
     * 빈 칸이 생기면 가장 높은 등급의 알이 자동으로 들어간다 (opts.autoFill === false 로 끌 수 있음)
     */
    collectEgg(uid, opts) {
      opts = opts || {};
      const G = global.Gacha;
      const h = this.hatchery();
      const i = h.list.findIndex(e => e.uid === uid);
      if (i < 0) return { ok: false, msg: '부화 중인 알이 없어요' };
      const e = h.list[i];
      if (this.eggRemaining(e) > 0) return { ok: false, msg: '아직 부화하지 않았어요' };
      const info = G.EGGS[e.kind] || G.EGGS.special;
      const rand = opts.rand || Math.random;
      const species = G.hatchSpecies(e.kind, rand);
      const level = G.hatchLevel(e.kind, rand);
      /* 11차 패치 — 신화의 알은 개체값 합계 150 이상(SS~SSS) 보장.
         절반은 160 이상(SSS) 목표로 잡아 최상위 개체 비중을 높인다. */
      let iv = null;
      if (info.ivMin) {
        const target = (info.ivSssRate && rand() < info.ivSssRate) ? (info.ivSssMin || 160) : info.ivMin;
        iv = ivAtLeast(target);
      }
      const c = creature(species, iv
        ? { level: level, origin: 'egg', iv: iv, shinyRate: this.shinyRate(info.shinyRate) }
        : { level: level, origin: 'egg', ivFloor: info.ivFloor, shinyRate: this.shinyRate(info.shinyRate) });
      this.addCreature(c);
      this.caught(species);
      this.s.stats.hatches = (this.s.stats.hatches || 0) + 1;
      h.list.splice(i, 1);
      this.questAdd('hatch', 1);
      this.save();
      const auto = opts.autoFill === false ? [] : this.autoFillHatchery();
      return { ok: true, creature: c, species: species, kind: e.kind, level: level, auto: auto, ivFloor: info.ivFloor };
    },
    /**
     * 6차 패치 — 모두 부화하기
     * 시간이 다 된 알을 한번에 전부 부화시키고, 비는 칸은 자동으로 채운다.
     * 반환: { ok, count, results:[{ kind, level, creature, species }], auto:[{kind,uid}] }
     */
    hatchAll(opts) {
      opts = opts || {};
      const at = opts.at === undefined ? now() : opts.at;
      const ready = this.hatchery().list.filter(e => this.eggRemaining(e, at) <= 0).map(e => e.uid);
      const results = [];
      ready.forEach((uid) => {
        const r = this.collectEgg(uid, { rand: opts.rand, autoFill: false });
        if (!r || !r.ok) return;
        results.push({ uid: uid, kind: r.kind, level: r.level, creature: r.creature, species: r.species });
      });
      const auto = this.autoFillHatchery();
      return { ok: results.length > 0, count: results.length, results: results, auto: auto };
    },
    /** 배틀 1승 → 부화 중인 알의 남은 시간을 1~2분 단축 */
    boostEggs(rand) {
      rand = rand || Math.random;
      const h = this.hatchery();
      const out = [];
      h.list.forEach((e) => {
        const left = this.eggRemaining(e);
        if (left <= 0) return;
        const minutes = rand() < 0.5 ? 1 : 2;
        e.boost = Math.max(0, e.boost || 0) + minutes * 60000;
        out.push({ kind: e.kind, minutes: minutes, left: this.eggRemaining(e) });
      });
      if (out.length) this.save();
      return out;
    },

    /* ---- 오프라인 정산 ---- */
    settleOffline() {
      const c = this.s.partner;
      if (!c) return null;
      const before = Object.assign({}, c.needs);
      const lvBefore = c.lv;
      const r = tickNeeds(c, now());
      this.save();
      if (r.hours < 0.05) return null;
      return {
        hours: r.hours, before, after: c.needs, asleep: !!c.asleep,
        careExp: r.careExp || 0, careLevels: r.careLevels || 0, care: r.care || null,
        lvBefore, lvAfter: c.lv
      };
    },

    /* ---- 15차 패치 — 백그라운드 코인 파밍 ---- */
    /** 지금 백그라운드 파밍 시간을 재고 있는가 */
    bgFarmOn() {
      return !!(this.s && this.s.bgFarm && this.s.bgFarm.on && this.s.bgFarm.at);
    },
    /** 1분 → 코인 (시간당 5만 · 내림) */
    bgFarmCoins(mins) {
      return Math.floor(Math.max(0, mins) * BG_FARM.perHour / 60);
    },
    /**
     * 자동 파밍을 켠 채 앱을 떠날 때 — 시간을 재기 시작한다.
     * 남은 초(rest)는 그대로 두어 30초씩 껐다 켜도 1분 단위로 정확히 모인다.
     */
    bgFarmStart(at) {
      const at0 = at === undefined ? now() : at;
      if (!this.s.bgFarm) this.s.bgFarm = { on: false, at: 0, rest: 0 };
      this.s.bgFarm.on = true;
      this.s.bgFarm.at = at0;
      this.save();
      return true;
    },
    /** 자동 파밍을 그만둘 때 — 시간을 재던 표시를 끈다 (1분 미만 남은 초는 다음으로 이어서 센다) */
    bgFarmStop() {
      if (!this.s.bgFarm) this.s.bgFarm = { on: false, at: 0, rest: 0 };
      const was = this.s.bgFarm.on;
      this.s.bgFarm.on = false;
      this.s.bgFarm.at = 0;
      if (was) this.save();
      return was;
    },
    /**
     * 비운 시간만큼 코인을 정산한다 (경험치 없음).
     * 1분 미만이면 지급하지 않고 남은 초를 rest 에 이어 둔다.
     * 상한(12시간)을 넘긴 시간은 버린다 — 나중에 또 지급되지 않게.
     * 반환: { mins, coins, capped, total }
     */
    bgFarmSettle(at) {
      const at0 = at === undefined ? now() : at;
      if (!this.s.bgFarm) this.s.bgFarm = { on: false, at: 0, rest: 0 };
      const f = this.s.bgFarm;
      const total = (this.s.trainer && this.s.trainer.coins) || 0;
      if (!f.on || !f.at) return { mins: 0, coins: 0, capped: false, total: total };
      const raw = Math.max(0, at0 - f.at) + Math.max(0, Number(f.rest) || 0);
      let mins = Math.floor(raw / 60000);
      const capped = mins > BG_FARM.capMin;
      if (capped) {
        mins = BG_FARM.capMin;
        f.rest = 0;
      } else {
        f.rest = raw - mins * 60000;        // 0 ~ 59999 ms 이월
      }
      f.at = at0;                            // 다음 정산은 돌아온 이 순간부터
      if (mins <= 0) { this.save(); return { mins: 0, coins: 0, capped: false, total: total }; }
      const coins = this.bgFarmCoins(mins);
      if (coins > 0) this.addCoins(coins);
      else this.save();
      return { mins: mins, coins: coins, capped: capped, total: this.s.trainer.coins };
    }
  };

  global.State = State;
  global.NEEDS = NEEDS;
  global.NEED_META = NEED_META;
})(window);
