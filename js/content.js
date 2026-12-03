/* ==========================================================================
   content.js — 2차 패치 콘텐츠 로직
     · 요일별 스페셜 이벤트 (월~일 7일 로테이션)
     · 일일 퀘스트 (쉬움/보통/어려움 + 올클리어 보너스)
     · 월간 출석부 (28일 · 12개월마다 다른 마지막 전설)
     · ★강화 (0~35단계 · 단계당 +4%)
     · 놓아주기 강화 재료 보상
   DOM을 쓰지 않는 순수 로직만 담습니다. (quickjs 단위 테스트 대상)
   ========================================================================== */
(function (global) {
  'use strict';

  const DAY_MS = 86400000;
  const KST_MS = 9 * 3600 * 1000;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------------- 결정적 난수 ---------------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------------- KST 시각 유틸 ---------------- */
  let clockAt = null;                       // 테스트용 고정 시각 (null 이면 실제 시간)
  function nowMs() { return clockAt === null ? Date.now() : clockAt; }
  function setClock(v) {
    if (v === null || v === undefined) { clockAt = null; return null; }
    const t = typeof v === 'number' ? v : Date.parse(v);
    clockAt = isNaN(t) ? null : t;
    return clockAt;
  }
  function kstDate(at) { return new Date((at === undefined ? nowMs() : at) + KST_MS); }
  /** KST 날짜 키 'YYYY-MM-DD' */
  function dateKey(at) { return kstDate(at).toISOString().slice(0, 10); }
  /** KST 요일 (0=일 … 6=토) */
  function weekday(at) { return kstDate(at).getUTCDay(); }
  /** KST 월 인덱스 (0=1월 … 11=12월) */
  function monthIdx(at) { return kstDate(at).getUTCMonth(); }
  /** 날짜 키 → 에포크 일수 */
  function dayNumber(key) {
    const t = Date.parse((key || dateKey()) + 'T00:00:00Z');
    return Math.floor((isNaN(t) ? 0 : t) / DAY_MS);
  }

  /* ======================================================================
     ★강화
     ====================================================================== */
  /*
    18차 패치 — ★강화 상한 10 → 35단계
      · 0→10단계는 12차와 똑같다 (총합 코인 500,000 · 포켓몬 사탕 500 · 별의모래 10,000).
      · 10→35단계는 '같은 포켓몬(동일 종) 개체'를 재료로 쓴다. 구간별 1강당 요구량:
          10→15 : 같은 포켓몬 1마리                       (코인/사탕/모래 0)
          15→20 : 같은 포켓몬 3마리 · 사탕 500 · 별의모래 10,000
          20→25 : 같은 포켓몬 5마리 · 사탕 750 · 별의모래 15,000
          25→30 : 같은 포켓몬 7마리 · 사탕 1,000 · 별의모래 20,000
          30→35 : 같은 포켓몬 10마리 · 사탕 1,250 · 별의모래 25,000
      · 단계당 +4% 그대로라 ★35 = 능력치 1 + 0.04×35 = 2.40배(+140%).
  */
  const ENHANCE = {
    MAX: 35,
    STEP: 0.04,          // 단계당 +4% (최대 +140%)
    /* 10단계 이상 구간의 1강당 재료 — 키는 '현재 단계'의 구간 시작값 */
    MON_TIERS: {
      10: { mons: 1,  candy: 0,    stardust: 0 },
      15: { mons: 3,  candy: 500,  stardust: 10000 },
      20: { mons: 5,  candy: 750,  stardust: 15000 },
      25: { mons: 7,  candy: 1000, stardust: 20000 },
      30: { mons: 10, candy: 1250, stardust: 25000 }
    },
    /** 강화 단계 → 능력치 배율 */
    mul(n) { return 1 + ENHANCE.STEP * clamp(n || 0, 0, ENHANCE.MAX); },
    /** 같은 포켓몬 재료 구간 (10→15 · 15→20 …) — 0~9단계면 null */
    monTier(n) {
      const s = clamp(n || 0, 0, ENHANCE.MAX - 1);
      if (s < 10) return null;
      const base = s < 15 ? 10 : s < 20 ? 15 : s < 25 ? 20 : s < 30 ? 25 : 30;
      return Object.assign({ base: base }, ENHANCE.MON_TIERS[base]);
    },
    /** n단계 → n+1단계 비용
        0~9단계는 12차 패치의 2차 곡선 그대로:
          coins    : 5,000 +   500n + 1,500n²   → 합 500,000
          candy    :     8 +     3n +     1n²   → 합     500
          stardust :   250 +    40n +    20n²   → 합  10,000
        10단계부터는 같은 포켓몬(mons) + 구간별 사탕·별의모래. */
    cost(n) {
      const s = clamp(n || 0, 0, ENHANCE.MAX - 1);
      const tier = ENHANCE.monTier(s);
      if (tier) return { coins: 0, candy: tier.candy, stardust: tier.stardust, mons: tier.mons };
      return {
        coins: 5000 + 500 * s + 1500 * s * s,
        candy: 8 + 3 * s + s * s,
        stardust: 250 + 40 * s + 20 * s * s,
        mons: 0
      };
    },
    /** 0 → to단계 총 비용 (기본 to = MAX) — 같은 포켓몬 수(mons)도 합산한다 */
    total(to) {
      const end = clamp(to === undefined || to === null ? ENHANCE.MAX : to, 0, ENHANCE.MAX);
      const t = { coins: 0, candy: 0, stardust: 0, mons: 0 };
      for (let n = 0; n < end; n++) {
        const c = ENHANCE.cost(n);
        t.coins += c.coins; t.candy += c.candy; t.stardust += c.stardust; t.mons += c.mons || 0;
      }
      return t;
    }
  };

  /* ======================================================================
     요일별 스페셜 이벤트
     ====================================================================== */
  const WEEK = [
    {
      wd: 0, day: '일요일', icon: '🌿', title: '돌보기 회복 · 자동 경험치 2배 · 가챠 할인',
      lines: ['잠자는 동안 체력 회복 2배', '시간 경과 자동 경험치 2배', '상점 · 사탕 20% 할인', '가챠 20% 추가 할인'],
      eff: { careMul: 2, healMul: 2, shopOff: 0.20, candyOff: 0.20, gachaOff: 0.20 }
    },
    {
      wd: 1, day: '월요일', icon: '⚔️', title: '모든 콘텐츠 경험치 2배',
      lines: ['배틀 · 레이드 · 메가 콜로세움 · 탐험 · 체육관 · 돌보기까지 경험치 2배'],
      eff: { expMul: 2 }
    },
    {
      wd: 2, day: '화요일', icon: '🎟️', title: '레이드 패스 50% 할인 · 무료 패스 2장',
      lines: ['레이드 패스 구매 50% 할인', '접속하면 3성 레이드 패스 2장 지급', '메가 콜로세움 코인 1.5배'],
      eff: { freePasses: 2, raidCoinMul: 1.5, raidPassOff: 0.50 }
    },
    {
      wd: 3, day: '수요일', icon: '⚪', title: '야생 포획률 1.25배 · 볼 드랍 2배',
      lines: ['야생 포획률 1.25배', '몬스터볼 드랍 확률·개수 2배'],
      eff: { catchMul: 1.25, ballDropMul: 2 }
    },
    {
      wd: 4, day: '목요일', icon: '🍬', title: '놓아주기 재료 2배 · 사탕 할인',
      lines: ['놓아주기 강화 사탕·별의모래 2배', '사탕(경험치·이상한사탕) 20% 할인'],
      eff: { releaseMul: 2, candyOff: 0.20 }
    },
    {
      wd: 5, day: '금요일', icon: '✨', title: '이로치 출현 2배',
      lines: ['야생·레이드 이로치 확률 2배'],
      eff: { shinyMul: 2 }
    },
    {
      wd: 6, day: '토요일', icon: 'coin', title: '레이드 · 배틀 코인 2배',
      lines: ['배틀·레이드 승리 코인 2배'],
      eff: { coinMul: 2 }
    }
  ];

  const EFF_DEFAULT = {
    expMul: 1, catchMul: 1, ballDropMul: 1, shinyMul: 1, coinMul: 1, raidCoinMul: 1,
    releaseMul: 1, careMul: 1, healMul: 1, shopOff: 0, candyOff: 0, freePasses: 0,
    /* 20차 패치 — 일요일 가챠 20% 추가 할인 · 화요일 레이드 패스 50% 할인 */
    gachaOff: 0, raidPassOff: 0
  };

  /** 오늘(KST)의 요일 이벤트 */
  function dayEvent(at) {
    const wd = weekday(at);
    const base = WEEK[wd] || WEEK[0];
    return {
      wd: wd,
      date: dateKey(at),
      day: base.day,
      icon: base.icon,
      title: base.title,
      lines: base.lines.slice(),
      eff: Object.assign({}, EFF_DEFAULT, base.eff)
    };
  }
  /** 지금 적용되는 배율만 */
  function eff(at) { return dayEvent(at).eff; }

  /* ======================================================================
     일일 퀘스트
     ====================================================================== */
  const QUEST_REWARD = {
    /* 17차 패치 — 일반 알·레어 알 제거: 퀘스트 보상은 볼·경험치사탕·별의모래로 대체 */
    easy:   { coins: 250,  items: [['poke-ball', 5], ['exp-candy-s', 1]] },
    normal: { coins: 400,  items: [['hyper-ball', 2], ['exp-candy-m', 1], ['great-ball', 2]] },
    hard:   { coins: 1000, items: [['rare-candy', 1], ['poke-candy', 3], ['exp-candy-l', 1]] }
  };
  const QUEST_ALLCLEAR = { coins: 1500, tickets: 2, items: [['exp-candy-l', 1], ['stardust', 50], ['poke-candy', 5]] };
  const QUEST_DIFF = {
    easy:   { ko: '쉬움',   color: '#7dffb0' },
    normal: { ko: '보통',   color: '#8fd8ff' },
    hard:   { ko: '어려움', color: '#ffb86b' }
  };
  /**
   * 일일 퀘스트 풀 — 4차 패치에서 9 + 10 + 10 = 29종으로 대폭 확장.
   * 매일 날짜 시드로 난이도별 1개씩(3일마다 4개)을 뽑아 쓰므로 날마다 내용이 바뀐다.
   */
  const QUEST_POOL = {
    easy: [
      { id: 'care3',    metric: 'care',       need: 3, title: '파트너 돌보기 3회' },
      { id: 'feed2',    metric: 'feed',       need: 2, title: '파트너 먹이 주기 2회' },
      { id: 'play2',    metric: 'play',       need: 2, title: '파트너와 놀아주기 2회' },
      { id: 'pet2',     metric: 'pet',        need: 2, title: '파트너 쓰다듬기 2회' },
      { id: 'catch1',   metric: 'catch',      need: 1, title: '야생 포획 1마리' },
      { id: 'win2',     metric: 'battleWin',  need: 2, title: '배틀 2승' },
      { id: 'candy1',   metric: 'candy',      need: 1, title: '육성 사탕 1개 사용' },
      { id: 'gacha1',   metric: 'gacha',      need: 1, title: '가챠 1회 뽑기' },
      { id: 'acc1',     metric: 'accEquip',   need: 1, title: '액세서리 1개 장착' }
    ],
    normal: [
      { id: 'catch3',   metric: 'catch',      need: 3, title: '야생 포획 3마리' },
      { id: 'win5',     metric: 'battleWin',  need: 5, title: '배틀 5승' },
      { id: 'release3', metric: 'release',    need: 3, title: '포켓몬 3마리 놓아주기' },
      { id: 'raidtry1', metric: 'raidTry',    need: 1, title: '레이드 1회 도전' },
      { id: 'hatch1',   metric: 'hatch',      need: 1, title: '알 1개 부화' },
      { id: 'shop1',    metric: 'shop',       need: 1, title: '상점에서 1번 구매' },
      { id: 'candy3',   metric: 'candy',      need: 3, title: '육성 사탕 3개 사용' },
      { id: 'dex1',     metric: 'dex',        need: 1, title: '새로운 도감 등록 1종' },
      { id: 'evolve1',  metric: 'evolve',     need: 1, title: '포켓몬 1마리 진화' },
      { id: 'walker3',  metric: 'battle',     need: 3, title: '배틀 3회 치르기' }
    ],
    hard: [
      { id: 'raid1',    metric: 'raidWin',    need: 1, title: '레이드 1승' },
      { id: 'raid3',    metric: 'raidWin',    need: 3, title: '레이드 3승' },
      { id: 'trainer3', metric: 'trainerWin', need: 3, title: '트레이너·체육관 3승' },
      { id: 'enhance2', metric: 'enhance',    need: 2, title: '★강화 2회' },
      { id: 'catch8',   metric: 'catch',      need: 8, title: '야생 포획 8마리' },
      { id: 'win10',    metric: 'battleWin',  need: 10, title: '배틀 10승' },
      { id: 'gacha5',   metric: 'gacha',      need: 5, title: '가챠 5회 뽑기' },
      { id: 'hatch2',   metric: 'hatch',      need: 2, title: '알 2개 부화' },
      { id: 'dex3',     metric: 'dex',        need: 3, title: '새로운 도감 등록 3종' },
      { id: 'evolve2',  metric: 'evolve',     need: 2, title: '포켓몬 2마리 진화' }
    ]
  };
  const QUEST_POOL_ALL = QUEST_POOL.easy.concat(QUEST_POOL.normal, QUEST_POOL.hard);
  const QUEST_METRIC_KO = {
    care: '돌보기', feed: '먹이 주기', play: '놀아주기', pet: '쓰다듬기',
    catch: '포획', battle: '배틀', battleWin: '배틀 승리', release: '놓아주기',
    raidTry: '레이드 도전', raidWin: '레이드 승리', trainerWin: '트레이너 승리',
    enhance: '강화', hatch: '알 부화', evolve: '진화', candy: '사탕 사용',
    gacha: '가챠', shop: '상점', dex: '도감 등록', accEquip: '액세서리 장착'
  };

  function questDef(diff, def) {
    return {
      diff: diff, id: def.id, metric: def.metric, need: def.need,
      title: def.title, prog: 0, claimed: false,
      reward: QUEST_REWARD[diff]
    };
  }

  /** 날짜 시드 셔플 */
  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /**
   * 날짜별 일일 퀘스트 (매일 00:00 KST 교체)
   *  · 쉬움 · 보통 · 어려움에서 하나씩 = 기본 3개
   *  · 날짜 시드가 3의 배수인 날에는 한 개 더 = 4개
   *  · 같은 날에는 항상 같은 구성(결정적)
   */
  function dailyQuests(key) {
    const k = key || dateKey();
    const seed = dayNumber(k);
    const rnd = mulberry32(((seed % 2147483647) * 2654435761 % 4294967296));
    const pools = {
      easy: shuffle(QUEST_POOL.easy, rnd),
      normal: shuffle(QUEST_POOL.normal, rnd),
      hard: shuffle(QUEST_POOL.hard, rnd)
    };
    const items = [
      questDef('easy', pools.easy[0]),
      questDef('normal', pools.normal[0]),
      questDef('hard', pools.hard[0])
    ];
    // 3일마다 한 개 더 (난이도는 날짜에 따라 보통/어려움 번갈아)
    if (((seed % 3) + 3) % 3 === 0) {
      const extra = (seed % 2 === 0) ? pools.normal[1] : pools.hard[1];
      if (extra) items.push(questDef(seed % 2 === 0 ? 'normal' : 'hard', extra));
    }
    return { date: k, items: items, allBonus: false };
  }

  /* ======================================================================
     월간 출석부 (28일 · 12개월)
     ====================================================================== */
  const MONTHS = [
    { m: 1,  legend: 146, theme: '불꽃',   bonus: ['fire-stone', 2] },
    { m: 2,  legend: 150, theme: '초능력', bonus: ['moon-stone', 2] },
    { m: 3,  legend: 249, theme: '바다',   bonus: ['water-stone', 2] },
    { m: 4,  legend: 251, theme: '숲',     bonus: ['leaf-stone', 2] },
    { m: 5,  legend: 383, theme: '대지',   bonus: ['hard-stone', 2] },
    { m: 6,  legend: 382, theme: '폭우',   bonus: ['water-stone', 3] },
    { m: 7,  legend: 384, theme: '하늘',   bonus: ['sun-stone', 2] },
    { m: 8,  legend: 493, theme: '창조',   bonus: ['shiny-stone', 2] },
    { m: 9,  legend: 486, theme: '거인',   bonus: ['hard-stone', 3] },
    { m: 10, legend: 487, theme: '그림자', bonus: ['dusk-stone', 2] },
    { m: 11, legend: 144, theme: '서리',   bonus: ['ice-stone', 2] },
    { m: 12, legend: 145, theme: '번개',   bonus: ['thunder-stone', 2] }
  ];
  const ATTEND_DAYS = 28;
  const ATTEND_MILESTONES = [7, 14, 21];

  function monthInfo(mi) {
    const i = ((mi % 12) + 12) % 12;
    return MONTHS[i];
  }

  /**
   * 출석 d일차 보상 (월별로 구성이 다르다)
   *  20차 패치 — 매일 기본 보상을 크게 올렸다 (요청: 코인 10,000 · 포켓몬 사탕 20 · 별의모래 500 이상).
   *    · 매일 기본: 코인 10,000 + 150d (1일차 10,150 … 28일차 14,200)
   *      · 포켓몬 강화 사탕 20 + 주차마다 +2 (1주 20 / 2주 22 / 3주 24 / 4주 26)
   *      · 별의모래 500 + 주차마다 +100 (1주 500 / 2주 600 / 3주 700 / 4주 800)
   *    · 7·14·21일 마일스톤: 코인 +8,000 / +15,000 / +25,000 · 레이드 패스 1/2/3장 · 사탕·별의모래 추가
   *    · 28일 완주: 코인 +50,000 · 대단한 특훈 왕관 · 사탕 +60 · 별의모래 +2,000 · 이달의 전설
   *   (12차 패치에서 올린 마일스톤 보너스는 그대로 두고 그 위에 더했다.)
   */
  function attendReward(mi, day) {
    const M = monthInfo(mi);
    const d = clamp(day || 1, 1, ATTEND_DAYS);
    const week = Math.floor((d - 1) / 7);            // 0·1·2·3주차
    const out = { day: d, coins: 10000 + d * 150, items: [], creature: null, month: M.m, milestone: ATTEND_MILESTONES.indexOf(d) >= 0, tickets: 0 };
    /* 매일 기본 — 강화에 바로 쓰는 포켓몬사탕 + 별의모래 */
    out.items.push(['poke-candy', 20 + week * 2], ['stardust', 500 + week * 100]);
    if (d >= 22 && d <= 27 && d % 3 === 0) out.items.push(['exp-candy-l', 1]);
    if (d === 7) {
      out.coins += 8000;
      out.tickets = 1;
      out.items.push(['great-ball', 5], ['exp-candy-m', 2], ['poke-candy', 10], ['stardust', 200], M.bonus);
    }
    if (d === 14) {
      out.coins += 15000;
      out.tickets = 2;
      out.items.push(['hyper-ball', 5], ['exp-candy-m', 3], ['rare-candy', 2], ['poke-candy', 20], ['stardust', 400], M.bonus);
    }
    if (d === 21) {
      out.coins += 25000;
      out.tickets = 3;
      out.items.push(['rare-candy', 3], ['exp-candy-l', 2], ['poke-candy', 30], ['stardust', 700], M.bonus);
    }
    if (d === ATTEND_DAYS) {
      out.coins += 50000;
      out.items.push(['tssr-crown', 1], ['exp-candy-l', 3], ['poke-candy', 60], ['stardust', 2000], M.bonus);
      out.creature = M.legend;
    }
    return out;
  }

  /** 28일 전체 표 */
  function attendTable(mi) {
    const rows = [];
    for (let d = 1; d <= ATTEND_DAYS; d++) rows.push(attendReward(mi, d));
    return rows;
  }

  /**
   * 12차 패치 — 한 달(28일) 출석을 모두 채웠을 때 받는 총량.
   *  보상 상향 폭을 단위 테스트로 확인하기 위한 합계표.
   *  반환: { coins, tickets, items: {id: n} } (+ creatures: 완주 전설 도감번호)
   */
  function attendTotal(mi) {
    const out = { coins: 0, tickets: 0, items: {}, creatures: [] };
    attendTable(mi).forEach((r) => {
      out.coins += r.coins;
      out.tickets += r.tickets;
      (r.items || []).forEach((p) => { out.items[p[0]] = (out.items[p[0]] || 0) + p[1]; });
      if (r.creature) out.creatures.push(r.creature);
    });
    return out;
  }

  /* ======================================================================
     놓아주기 강화 재료
     ====================================================================== */
  const GRADE_IDX = { C: 0, B: 1, A: 2, S: 3, SS: 3, SSS: 4 };   /* 11차 — SS는 S와 같은 재료(밸런스 변화 없음) */

  function gradeOf(c) {
    const st = global.State;
    if (st && st.grade && c && c.iv) return st.grade(c.iv).g;
    return 'C';
  }

  /** 개체 1마리 → 강화 사탕 · 별의모래 */
  function releaseOne(c) {
    if (!c) return { candy: 0, stardust: 0 };
    const gi = GRADE_IDX[gradeOf(c)] || 0;
    const lv = c.lv || 1;
    const enh = c.enhance || 0;
    return {
      candy: 1 + Math.floor(lv / 10) + gi + enh * 2,
      stardust: 20 + lv * 2 + gi * 15 + enh * 10
    };
  }

  /** 여러 마리 합산 (mul = 요일 배율) */
  function releaseReward(list, mul) {
    const m = mul === undefined ? 1 : mul;
    let candy = 0, stardust = 0;
    const n = (list || []).length;
    (list || []).forEach((c) => {
      const r = releaseOne(c);
      candy += r.candy; stardust += r.stardust;
    });
    candy = Math.round(candy * m);
    stardust = Math.round(stardust * m);
    return {
      count: n,
      candy: candy,
      stardust: stardust,
      expS: candy >= 3 ? Math.max(1, Math.floor(candy / 3)) : 0,
      expM: candy >= 12 ? Math.max(1, Math.floor(candy / 12)) : 0
    };
  }

  /* ======================================================================
     스페셜 챌린지 / 7성 제한전
     ====================================================================== */
  const CH_TIERS = [
    /* 17차 패치 — Lv.200 시대: 모든 스페셜 챌린지 보스 상한을 두 배 안팎으로 넓혔다.
       (초급 55→140 · 상급 85→170 · 7성 100→200 · 10성 130→240) */
    { key: 'beginner', label: '초급', stars: '★', party: 2, hpMul: 2.4, turnLimit: 18,
      lvBase: 14, lvStep: 1, lvMin: 10, lvMax: 140, enemyDmg: 0.46, playerHpMul: 2.2,
      ivFloor: 8, shinyRate: 1 / 48, premier: 5 },
    { key: 'advanced', label: '상급', stars: '★★★', party: 3, hpMul: 4.4, turnLimit: 22,
      lvBase: 32, lvStep: 4, lvMin: 28, lvMax: 170, enemyDmg: 0.72, playerHpMul: 1.55,
      ivFloor: 12, shinyRate: 1 / 32, premier: 8 },
    { key: 'master', label: '7성 마스터', stars: '★★★★★★★', party: 5, hpMul: 7.0, turnLimit: 34,
      lvBase: 62, lvStep: 8, lvMin: 58, lvMax: 200, enemyDmg: 0.46, playerHpMul: 1.7,
      ivFloor: 15, shinyRate: 1 / 10, premier: 12 },
    /* 17차 패치 — Lv.200 시대: 보스 Lv.232~250 (Lv.200 풀파티 ★5 시뮬레이션 약 73%).
       lvStep 0 이라 파티 레벨과 무관하게 항상 lvBase(232) 에서 시작 */
    { key: 'legend', label: '10성 레전드', stars: '★★★★★★★★★★', party: 6, hpMul: 12, turnLimit: 55,
      lvBase: 232, lvStep: 0, lvMin: 225, lvMax: 250, enemyDmg: 0.85, playerHpMul: 1.95,
      ivFloor: 20, shinyRate: 1 / 6, premier: 20 }
  ];

  const CH_REWARD = {
    beginner: { coins: 700,  exp: 800,  items: [['poke-candy', 3], ['stardust', 40]] },
    advanced: { coins: 1800, exp: 2000, items: [['rare-candy', 1], ['poke-candy', 7], ['stardust', 110]] },
    master:   { coins: 6000, exp: 6000, items: [['rare-candy', 3], ['poke-candy', 18], ['stardust', 300], ['exp-candy-l', 2]] },
    legend:   { coins: 22000, exp: 24000, tickets: 5,
      items: [['rare-candy', 5], ['poke-candy', 30], ['stardust', 800], ['exp-candy-l', 4], ['tssr-shiny-capsule', 1]] }
  };

  const CH_TYPES = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison',
    'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];

  function typeKo(t) {
    const P = global.PType;
    return P && P.ko ? P.ko(t) : t;
  }

  /* ---- 리틀 컵 판정: "아직 진화가 남아 있는" 개체 ---- */
  let evoLeftMap = null;
  function buildEvoLeft() {
    evoLeftMap = {};
    const db = global.Data && global.Data.db;
    if (!db || !db.pokemon) return;
    for (let id = 1; id <= 1025; id++) {
      const m = db.pokemon[String(id)];
      if (m && m.evo && m.evo.length) evoLeftMap[id] = 1;
    }
  }
  function isFirstStage(id) {
    if (!evoLeftMap) buildEvoLeft();
    return !!evoLeftMap[id];
  }

  /** 개체 → 규칙 판정용 정보 */
  function creatureInfo(c) {
    const m = global.Data && global.Data.mon(c && c.id);
    return {
      id: c ? c.id : 0,
      lv: c ? c.lv : 1,
      types: (m && m.types) || [],
      legend: !!(m && m.legend),
      firstStage: isFirstStage(c ? c.id : 0),
      mega: !!(c && c.mega)
    };
  }

  function ruleLabel(rule) {
    if (!rule) return '';
    if (rule.kind === 'typeLimit') return rule.types.map(typeKo).join('·') + ' 타입만 출전';
    if (rule.kind === 'ban') {
      const bits = [rule.types.map(typeKo).join('·') + ' 타입 금지'];
      if (rule.banLegend) bits.push('전설 금지');
      if (rule.banMega) bits.push('메가 금지');
      return bits.join(' · ');
    }
    return '미진화 전용';
  }
  function ruleDetail(rule) {
    if (!rule) return '';
    if (rule.kind === 'typeLimit') {
      return rule.types.map(typeKo).join('·') + ' 타입 중 하나를 가진 포켓몬만 출전할 수 있어요.';
    }
    if (rule.kind === 'ban') {
      return rule.types.map(typeKo).join('·') + ' 타입' +
        (rule.banLegend ? '과 전설' : '') + (rule.banMega ? '·메가 진화' : '') + ' 포켓몬은 출전할 수 없어요.';
    }
    return '아직 최종 진화가 아닌(진화가 남아 있는) 포켓몬만 출전할 수 있어요.';
  }

  /** 규칙 통과 판정 */
  function passesRule(rule, info) {
    if (!rule || !info) return false;
    const has = (t) => (info.types || []).indexOf(t) >= 0;
    if (rule.kind === 'typeLimit') return (rule.types || []).some(has);
    if (rule.kind === 'ban') {
      if ((rule.types || []).some(has)) return false;
      if (rule.banLegend && info.legend) return false;
      if (rule.banMega && info.mega) return false;
      return true;
    }
    if (rule.kind === 'littleCup') return !!info.firstStage;
    return true;
  }

  /* ======================================================================
     상성 추천 (5차 패치 — 메가 콜로세움)
     ====================================================================== */
  /** 방어 타입 배열에 2배 이상 들어가는 공격 타입 순위 */
  function bestAttackTypes(defTypes, max) {
    const P = global.PType;
    const out = [];
    CH_TYPES.forEach((t) => {
      let m = 1;
      (defTypes || []).forEach((d) => { m *= P && P.multiplier ? P.multiplier(t, d) : 1; });
      if (m >= 2) out.push({ type: t, mult: m });
    });
    out.sort((a, b) => (b.mult - a.mult) || (CH_TYPES.indexOf(a.type) - CH_TYPES.indexOf(b.type)));
    return out.slice(0, max || 2);
  }

  /**
   * 6차 패치 — 레이드 출전 가이드
   *  보스의 방어 타입에 대해 속성별 공격 배율을 정리해 준다.
   *  반환: { good:[{type,mult}] (2배 이상), bad:[{type,mult}] (반감·무효), neutral:[{type,mult}] }
   */
  function typeGuide(defTypes, max) {
    const all = CH_TYPES.map((t) => {
      let m = 1;
      (defTypes || []).forEach((d) => { m *= global.PType ? global.PType.multiplier(t, d) : 1; });
      return { type: t, mult: m };
    });
    const good = all.filter(x => x.mult > 1).sort((a, b) => b.mult - a.mult || CH_TYPES.indexOf(a.type) - CH_TYPES.indexOf(b.type));
    const bad = all.filter(x => x.mult < 1).sort((a, b) => a.mult - b.mult || CH_TYPES.indexOf(a.type) - CH_TYPES.indexOf(b.type));
    const neutral = all.filter(x => x.mult === 1);
    const lim = max || 99;
    return { good: good.slice(0, lim), bad: bad.slice(0, lim), neutral: neutral.slice(0, lim), all: all };
  }

  /** 추천 타입에 걸리는 메가 진화 포켓몬 고르기
   *  megas: [{ id, name, types, bst }] */
  function megaAdvice(defTypes, megas, max) {
    const types = bestAttackTypes(defTypes, 6);
    const out = [];
    types.forEach((row) => {
      const hit = (megas || [])
        .filter((m) => (m.types || []).indexOf(row.type) >= 0)
        .sort((a, b) => (b.bst || 0) - (a.bst || 0))[0];
      if (hit && !out.some((x) => x.id === hit.id)) out.push({ type: row.type, mult: row.mult, id: hit.id, name: hit.name });
    });
    return out.slice(0, max || 2);
  }

  /**
   * 날짜별 챌린지 규칙 (KST 자정 교체, 같은 날엔 항상 동일)
   * 티어마다 다른 규칙 종류가 돌아가도록 시드를 어긋나게 준다.
   */
  function challengeRules(key) {
    const k = key || dateKey();
    const seed = dayNumber(k);
    const kinds = ['typeLimit', 'ban', 'littleCup'];
    const out = {};
    CH_TIERS.forEach((tier, i) => {
      const rnd = mulberry32(((seed + i * 7919) % 2147483647) * 2654435761 % 4294967296);
      // 4티어(10성)는 바로 위 7성과 다른 규칙 종류가 나오도록 한 칸 더 민다.
      // 다만 10성은 Lv.110+ 보스라 '미진화 전용(리틀 컵)'은 성립하지 않아 금지 규칙으로 대체한다.
      let kind = kinds[(((seed + i + (i === 3 ? 1 : 0)) % 3) + 3) % 3];
      if (i === 3 && kind === 'littleCup') kind = 'ban';
      let rule;
      if (kind === 'typeLimit') {
        const n = 2 + (((seed + i) % 2) + 2) % 2;
        const bank = CH_TYPES.slice();
        const picks = [];
        for (let k2 = 0; k2 < n; k2++) picks.push(bank.splice(Math.floor(rnd() * bank.length), 1)[0]);
        rule = { kind: 'typeLimit', types: picks };
      } else if (kind === 'ban') {
        const n = 1 + (((seed + i) % 2) + 2) % 2;
        const bank = CH_TYPES.slice();
        const picks = [];
        for (let k2 = 0; k2 < n; k2++) picks.push(bank.splice(Math.floor(rnd() * bank.length), 1)[0]);
        rule = { kind: 'ban', types: picks, banLegend: rnd() < 0.65, banMega: true };
      } else {
        rule = { kind: 'littleCup', types: [] };
      }
      rule.label = ruleLabel(rule);
      rule.detail = ruleDetail(rule);
      out[tier.key] = rule;
    });
    return out;
  }

  function challengeTier(key) {
    return CH_TIERS.find(t => t.key === key) || null;
  }

  /* ======================================================================
     상점 가격 (요일 할인)
     ====================================================================== */
  const CANDY_IDS = ['rare-candy', 'exp-candy-s', 'exp-candy-m', 'exp-candy-l'];
  function isCandy(id) { return CANDY_IDS.indexOf(id) >= 0; }

  function shopPrice(base, id, at) {
    const e = eff(at);
    let off = e.shopOff || 0;
    if (isCandy(id)) off = Math.max(off, e.candyOff || 0);
    const price = Math.round((base || 0) * (1 - off));
    return Math.max(1, price);
  }

  /* ---------------- 공개 ---------------- */
  global.GameContent = {
    DAY_MS, ATTEND_DAYS, ATTEND_MILESTONES,
    nowMs, setClock, dateKey, weekday, monthIdx, dayNumber,
    ENHANCE, WEEK, EFF_DEFAULT, dayEvent, eff,
    QUEST_REWARD, QUEST_ALLCLEAR, QUEST_DIFF, QUEST_POOL, QUEST_POOL_ALL, QUEST_METRIC_KO, dailyQuests,
    MONTHS, monthInfo, attendReward, attendTable, attendTotal,
    releaseOne, releaseReward, GRADE_IDX,
    CANDY_IDS, isCandy, shopPrice,
    CH_TIERS, CH_REWARD, CH_TYPES, challengeTier, challengeRules,
    bestAttackTypes, typeGuide, megaAdvice,
    isFirstStage, creatureInfo, passesRule, ruleLabel, ruleDetail
  };
})(window);
