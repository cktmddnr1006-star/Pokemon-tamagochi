/* ==========================================================================
   gacha.js — 3차 패치 (순수 로직)
     · 종합 가챠 — 1회 / 10연차 · 천장 30회 · 등급 R / SR / SSR
     · 알 — 스페셜(60분) · 신화(180분) → 부화 종족 추첨
     · 포켓몬 액세서리 10종 — SVG 스티커 & 오라 마크업
   DOM을 쓰지 않습니다. (quickjs 단위 테스트 대상)
   ========================================================================== */
(function (global) {
  'use strict';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ======================================================================
     등급 · 가격 · 천장
       · TSSR — 6차 패치에서 SSR 위에 신설한 붉은색 최상위 등급
         (신화의 알 · 특훈 왕관 · 이로치 캡슐) 아주 낮은 확률로만 나오고, 천장으로는 절대 나오지 않는다.
     ====================================================================== */
  const RARITY = {
    R:    { key: 'R',    label: 'R',    ko: '레어',       color: '#8fd8ff', deep: '#2b6ea8' },
    SR:   { key: 'SR',   label: 'SR',   ko: '슈퍼 레어',  color: '#c9a6ff', deep: '#6a3fc0' },
    SSR:  { key: 'SSR',  label: 'SSR',  ko: '스페셜',     color: '#ffd76a', deep: '#a86a00' },
    TSSR: { key: 'TSSR', label: 'TSSR', ko: '신화',       color: '#ff5468', deep: '#8b0f1c' }
  };
  /* TSSR 0.05% (약 1/2000) — 신화의 알 · 특훈 왕관 · 이로치 캡슐은 여기서만 나온다 */
  const RARITY_RATE = { R: 0.6995, SR: 0.25, SSR: 0.05, TSSR: 0.0005 };
  const RARITY_KEYS = ['R', 'SR', 'SSR', 'TSSR'];
  const PITY = 30;                                  // 30회마다 SSR 확정 (TSSR 제외)
  const PRICE = { one: 120, ten: 1080, hundred: 9600 };   // 10연차 10% · 100연차 20% 할인
  const ORDER = { R: 0, SR: 1, SSR: 2, TSSR: 3 };

  /* ======================================================================
     알 — 18차 패치: 스페셜 · 신화의 알 두 등급만
     ====================================================================== */
  /* 18차 패치 — 일반 알(egg-normal) · 레어 알(egg-rare) 등급을 완전히 없앴다.
     스페셜 알 · 신화의 알 두 등급만 남고, 예전 세이브에 있던 일반·레어 알은
     세이브를 읽을 때 스페셜 알로 승격한다(State.migratePatch18). */
  const EGGS = {
    special: {
      kind: 'special', name: '스페셜 알', item: 'egg-special', minutes: 60,
      ivFloor: 12, shinyRate: 1 / 16, lv: [30, 50],
      c1: '#ffe6a3', c2: '#fff8e2', spot: '#e8a91c', pool: 'legend',
      desc: '60분 · 전설/환상 · IV 12~31 · 이로치 1/16'
    },
    /* 6차 패치 — TSSR 전용 최상위 알 (11차 — 최상위 전설·환상 + SS~SSS 보장 + 높은 부화 레벨) */
    mythic: {
      kind: 'mythic', name: '신화의 알', item: 'egg-mythic', minutes: 180,
      ivFloor: 22, ivMin: 150, ivSssRate: 0.5, ivSssMin: 160, shinyRate: 1 / 6, lv: [55, 75],
      c1: '#ffb3b8', c2: '#fff0f1', spot: '#e0303f', pool: 'mythic',
      desc: '180분 · 최상위 전설·환상 · 개체 SS~SSS(150+) · Lv.55~75 · 이로치 1/6'
    }
  };
  const EGG_KINDS = ['special', 'mythic'];
  /** 알 등급 우선순위 — 부화장치 빈 칸에는 가장 높은 등급의 알이 자동 투입된다 */
  const EGG_RANK = { special: 1, mythic: 2 };
  /** 알 보관 최대 개수 (4차 패치: 6 → 10) */
  const EGG_MAX = Infinity;   // 7차 패치 — 알 보관 무제한

  function eggKindOf(itemId) {
    if (itemId === 'egg-special') return 'special';
    if (itemId === 'egg-mythic') return 'mythic';
    return null;
  }
  function eggInfo(kind) { return EGGS[kind] || null; }
  function eggDur(kind) { const e = EGGS[kind]; return e ? e.minutes * 60000 : 0; }

  /* ======================================================================
     ACCESSORY — 10종 (SVG 스티커 · 오라)
       x, y : 스프라이트 박스 기준 %(중앙 원점), w : 박스 폭 대비 %
     ====================================================================== */
  const ACC = {
    crown: {
      id: 'crown', name: '왕관', tier: 'SR', x: 0, y: -30, w: 34,
      svg: '<svg viewBox="0 0 120 74"><defs><linearGradient id="accCrown" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff2bb"/><stop offset=".55" stop-color="#ffd35e"/><stop offset="1" stop-color="#e0a013"/></linearGradient></defs>' +
        '<path d="M8 62 14 18l22 20L60 8l24 30 22-20 6 44Z" fill="url(#accCrown)" stroke="#a9740a" stroke-width="4" stroke-linejoin="round"/>' +
        '<rect x="8" y="56" width="104" height="14" rx="5" fill="#ffe08a" stroke="#a9740a" stroke-width="4"/>' +
        '<circle cx="60" cy="40" r="6" fill="#ff6b8a" stroke="#a9740a" stroke-width="2.5"/>' +
        '<circle cx="31" cy="49" r="4" fill="#6bd0ff" stroke="#a9740a" stroke-width="2"/>' +
        '<circle cx="89" cy="49" r="4" fill="#6bd0ff" stroke="#a9740a" stroke-width="2"/></svg>'
    },
    ribbon: {
      id: 'ribbon', name: '리본', tier: 'R', x: -22, y: -18, w: 20,
      svg: '<svg viewBox="0 0 100 100"><g stroke="#bd2a63" stroke-width="3.5" stroke-linejoin="round">' +
        '<path d="M50 48C34 26 6 24 8 44c2 18 28 18 42 6Z" fill="#ff9cc4"/>' +
        '<path d="M50 48c16-22 44-24 42-4-2 18-28 18-42 6Z" fill="#ff9cc4"/>' +
        '<path d="M50 50 32 86h14l4-16 4 16h14L50 50Z" fill="#ffb8d6"/></g>' +
        '<circle cx="50" cy="50" r="8" fill="#ff5f97" stroke="#bd2a63" stroke-width="3.5"/></svg>'
    },
    shades: {
      id: 'shades', name: '선글라스', tier: 'R', x: 0, y: -4, w: 32,
      svg: '<svg viewBox="0 0 128 52"><g fill="#12141f" stroke="#4a5570" stroke-width="4">' +
        '<rect x="4" y="12" width="50" height="28" rx="13"/><rect x="74" y="12" width="50" height="28" rx="13"/>' +
        '<rect x="50" y="20" width="28" height="7" rx="3.5"/></g>' +
        '<path d="M12 19h26M90 19h26" stroke="#7fe3ff" stroke-width="4" stroke-linecap="round" opacity=".75"/>' +
        '<path d="M4 15 0 7M124 15l4-8" stroke="#4a5570" stroke-width="4" stroke-linecap="round"/></svg>'
    },
    santa: {
      id: 'santa', name: '산타 모자', tier: 'R', x: 2, y: -30, w: 36,
      svg: '<svg viewBox="0 0 110 100">' +
        '<path d="M18 74C18 40 46 12 78 16c-12 14-12 36 6 48 6 4 2 12-8 14H26c-5 0-8-2-8-4Z" fill="#e33d4d" stroke="#a8283a" stroke-width="3" stroke-linejoin="round"/>' +
        '<path d="M78 16c12-8 26 2 20 16-5 11-17 10-21-1-2-7-1-11 1-15Z" fill="#f8fbff" stroke="#d5deef" stroke-width="3"/>' +
        '<rect x="10" y="66" width="80" height="18" rx="9" fill="#f8fbff" stroke="#d5deef" stroke-width="3"/></svg>'
    },
    flower: {
      id: 'flower', name: '꽃', tier: 'R', x: 24, y: -18, w: 18,
      svg: '<svg viewBox="0 0 100 100"><g fill="#ff8fc4" stroke="#e25c99" stroke-width="2.5">' +
        '<circle cx="50" cy="24" r="17"/><circle cx="75" cy="43" r="17"/><circle cx="66" cy="73" r="17"/>' +
        '<circle cx="34" cy="73" r="17"/><circle cx="25" cy="43" r="17"/></g>' +
        '<circle cx="50" cy="49" r="16" fill="#ffe06a" stroke="#e0a30e" stroke-width="3"/></svg>'
    },
    halo: {
      id: 'halo', name: '천사 고리', tier: 'SR', x: 0, y: -42, w: 26,
      svg: '<svg viewBox="0 0 100 46"><ellipse cx="50" cy="23" rx="42" ry="13" fill="none" stroke="#ffe28a" stroke-width="10"/>' +
        '<ellipse cx="50" cy="21" rx="42" ry="13" fill="none" stroke="#fffbe6" stroke-width="3.5"/></svg>'
    },
    wings: {
      id: 'wings', name: '천사 날개', tier: 'SSR', x: 0, y: 1, w: 128, back: true,
      svg: '<svg viewBox="0 0 220 150"><defs><linearGradient id="accWing" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cfe1ff"/></linearGradient></defs>' +
        '<g fill="url(#accWing)" stroke="#9db4e0" stroke-width="2.5" stroke-linejoin="round">' +
        '<path d="M108 44C88 20 56 8 20 14c4 16 16 26 30 32-18 0-32 4-42 14 6 16 24 22 40 20-16 6-26 14-28 24 12 14 36 14 54 0 16-12 28-30 34-60Z"/>' +
        '<path d="M112 44c20-24 52-36 88-30-4 16-16 26-30 32 18 0 32 4 42 14-6 16-24 22-40 20 16 6 26 14 28 24-12 14-36 14-54 0-16-12-28-30-34-60Z"/></g></svg>'
    },
    star: {
      id: 'star', name: '스타 오라', tier: 'SR', aura: 'star', w: 122,
      svg: '<svg viewBox="0 0 100 100"><path d="M50 6 60 38l32 12-32 12-10 32-10-32L8 50l32-12Z" fill="#fff6c4" stroke="#ffd76a" stroke-width="2"/></svg>'
    },
    flame: {
      id: 'flame', name: '불꽃 오라', tier: 'SR', aura: 'flame', w: 120,
      svg: '<svg viewBox="0 0 100 100"><path d="M50 6c16 22 26 34 26 50a26 26 0 0 1-52 0c0-9 4-16 10-23 3 9 8 14 13 15-2-16 0-30 3-42Z" fill="#ffb347" stroke="#ff7a2e" stroke-width="2"/>' +
        '<path d="M50 44c7 10 11 15 11 22a11 11 0 0 1-22 0c0-4 2-7 5-10 1 4 3 6 6 7-1-8 0-13 0-19Z" fill="#ffe9a8"/></svg>'
    },
    rainbow: {
      id: 'rainbow', name: '무지개 오라', tier: 'SSR', aura: 'rainbow', w: 130
    }
  };

  /* ======================================================================
     20차 패치 — 🎄 크리스마스 한정 액세서리 5종
       · 기존 10종·주간 해금 93종과 겹치지 않는 새 디자인 5종(부위도 모두 다르다).
       · 해금: 받는 즉시 사용 가능(xmas) · 가챠 R/SR/SSR 풀과 가방 상점에서 얻는다.
       · 그라디언트 id 충돌을 피하려고 단색 + 스트로크만 쓴다(다른 액세서리와 같은 규칙).
     ====================================================================== */
  const XMAS_ACC = {
    'xmas-wreath': {
      name: '크리스마스 리스', tier: 'R', x: 0, y: 12, w: 42, color: '#2f9e58',
      svg: '<svg viewBox="0 0 120 120"><circle cx="60" cy="56" r="34" fill="none" stroke="#2f9e58" stroke-width="15"/><circle cx="60" cy="56" r="34" fill="none" stroke="#7bd39a" stroke-width="15" stroke-dasharray="6 12" stroke-linecap="round" opacity=".55"/><circle cx="60" cy="56" r="41" fill="none" stroke="#1c6b3a" stroke-width="2" opacity=".6"/><g fill="#1c6b3a"><ellipse cx="60" cy="20" rx="10" ry="5" transform="rotate(-16 60 20)"/><ellipse cx="87" cy="30" rx="10" ry="5" transform="rotate(34 87 30)"/><ellipse cx="95" cy="58" rx="10" ry="5" transform="rotate(78 95 58)"/><ellipse cx="87" cy="86" rx="10" ry="5" transform="rotate(128 87 86)"/><ellipse cx="33" cy="86" rx="10" ry="5" transform="rotate(-128 33 86)"/><ellipse cx="25" cy="58" rx="10" ry="5" transform="rotate(-78 25 58)"/><ellipse cx="33" cy="30" rx="10" ry="5" transform="rotate(-34 33 30)"/></g><g fill="#e33d4d" stroke="#a8283a" stroke-width="1.5"><circle cx="74" cy="24" r="4.5"/><circle cx="93" cy="45" r="4.5"/><circle cx="93" cy="73" r="4.5"/><circle cx="46" cy="24" r="4.5"/><circle cx="27" cy="45" r="4.5"/><circle cx="27" cy="73" r="4.5"/></g><path d="M60 82c-11 3-17 11-15 18 10 2 17-4 19-12Z" fill="#e33d4d" stroke="#a8283a" stroke-width="2" stroke-linejoin="round"/><path d="M60 82c11 3 17 11 15 18-10 2-17-4-19-12Z" fill="#e33d4d" stroke="#a8283a" stroke-width="2" stroke-linejoin="round"/><circle cx="60" cy="86" r="5" fill="#ffe06a" stroke="#a9740a" stroke-width="2"/></svg>'
    },
    'xmas-candycane': {
      name: '캔디 케인', tier: 'R', x: 23, y: 4, w: 17, color: '#e33d4d',
      svg: '<svg viewBox="0 0 100 130"><path d="M40 124V46c0-16 10-26 24-26s24 10 24 26v6" fill="none" stroke="#f8fbff" stroke-width="17" stroke-linecap="round"/><path d="M40 124V46c0-16 10-26 24-26s24 10 24 26v6" fill="none" stroke="#e33d4d" stroke-width="17" stroke-dasharray="9 12"/><path d="M40 124V46c0-16 10-26 24-26s24 10 24 26v6" fill="none" stroke="#a8283a" stroke-width="1.5" opacity=".45"/><path d="M28 120h30" stroke="#d5deef" stroke-width="7" stroke-linecap="round"/></svg>'
    },
    'xmas-rudolph': {
      name: '루돌프 뿔', tier: 'SR', x: 0, y: -38, w: 52, color: '#e33d4d',
      svg: '<svg viewBox="0 0 150 100"><g fill="none" stroke="#8f2130" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M54 98V58M54 74 32 52M54 62 46 34"/><path d="M96 98V58M96 74l22-22M96 62 104 34"/></g><g fill="none" stroke="#e33d4d" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"><path d="M54 98V58M54 74 32 52M54 62 46 34"/><path d="M96 98V58M96 74l22-22M96 62 104 34"/></g><g fill="#ffe06a" stroke="#a9740a" stroke-width="2.5"><circle cx="31" cy="50" r="7"/><circle cx="46" cy="31" r="7"/><circle cx="119" cy="50" r="7"/><circle cx="104" cy="31" r="7"/></g><g fill="#fff2bb"><circle cx="31" cy="50" r="2.4"/><circle cx="46" cy="31" r="2.4"/><circle cx="119" cy="50" r="2.4"/><circle cx="104" cy="31" r="2.4"/></g></svg>'
    },
    'xmas-snowtiara': {
      name: '눈꽃 티아라', tier: 'SSR', x: 0, y: -38, w: 46, color: '#c9f2ff',
      svg: '<svg viewBox="0 0 150 92"><path d="M16 76C38 36 112 36 134 76" fill="none" stroke="#d9b34a" stroke-width="10" stroke-linecap="round"/><path d="M16 76C38 36 112 36 134 76" fill="none" stroke="#ffd35e" stroke-width="5" stroke-linecap="round"/><g stroke="#c9f2ff" stroke-width="4" stroke-linecap="round"><path d="M75 6V40M63 13l24 20M87 13l-24 20"/><path d="M40 30v22M31 36l18 10M49 36l-18 10"/><path d="M110 30v22M101 36l18 10M119 36l-18 10"/></g><g fill="#ffffff" stroke="#8fd8ff" stroke-width="2"><circle cx="75" cy="23" r="4.5"/><circle cx="40" cy="41" r="3.5"/><circle cx="110" cy="41" r="3.5"/></g><g fill="#f0fcff"><circle cx="75" cy="8" r="2.6"/><circle cx="40" cy="32" r="2.2"/><circle cx="110" cy="32" r="2.2"/></g></svg>'
    },
    'xmas-twinklecape': {
      name: '트윙클 산타 망토', tier: 'SSR', x: 0, y: 16, w: 118, back: true, color: '#e33d4d',
      svg: '<svg viewBox="0 0 200 200"><path d="M100 22c26 0 44 12 52 30-12 6-16 16-16 30 0 30 6 62 18 86-18 10-36 10-54 10s-36 0-54-10c12-24 18-56 18-86 0-14-4-24-16-30 8-18 26-30 52-30Z" fill="#d92b3d" stroke="#a8283a" stroke-width="4" stroke-linejoin="round"/><path d="M100 46c17 0 30 8 36 19-8 4-12 12-12 22 0 26 4 52 13 74-12 7-25 7-37 7s-25 0-37-7c9-22 13-48 13-74 0-10-4-18-12-22 6-11 19-19 36-19Z" fill="#ea4353" opacity=".6"/><path d="M48 44c14-10 38-14 52-14s38 4 52 14c-6 9-18 13-28 12 8 4 13 11 11 17-15 6-55 6-70 0-2-6 3-13 11-17-10 1-22-3-28-12Z" fill="#f8fbff" stroke="#d5deef" stroke-width="3" stroke-linejoin="round"/><g fill="#ffe06a"><path d="M70 96l4 12 12 4-12 4-4 12-4-12-12-4 12-4Z"/><path d="M132 118l3 9 9 3-9 3-3 9-3-9-9-3 9-3Z"/><path d="M104 152l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z"/></g><g fill="#fff2bb"><circle cx="58" cy="132" r="3"/><circle cx="146" cy="150" r="2.6"/><circle cx="84" cy="176" r="2.6"/></g></svg>'
    }
  };
  const ACC_XMAS_IDS = Object.keys(XMAS_ACC);
  ACC_XMAS_IDS.forEach((id, i) => {
    const a = XMAS_ACC[id];
    ACC[id] = {
      id: id, name: a.name, tier: a.tier, x: a.x, y: a.y, w: a.w,
      back: !!a.back, color: a.color, xmas: true, order: 1000 + i, svg: a.svg
    };
  });
  /** 크리스마스 5종 상점 가격 (코인) — 가챠와 함께 두 번째 획득 경로 */
  const ACC_XMAS_SHOP = { R: 3000, SR: 9000, SSR: 24000 };
  function accShopPrice(id) {
    const a = ACC[id];
    if (!a || !a.xmas) return 0;
    return ACC_XMAS_SHOP[a.tier] || 5000;
  }

  const ACC_BASE_IDS = ['crown', 'ribbon', 'shades', 'santa', 'flower', 'star', 'flame', 'halo', 'wings', 'rainbow'];
  const ACC_CANDY = { R: 2, SR: 5, SSR: 12 };        // 중복 → 강화 사탕(포켓몬 사탕)
  /* 10차 패치 — 안 쓰는(미장착) 액세서리를 되팔 때의 개당 코인 (아주 작은 금액) */
  const ACC_SELL_PRICE = { R: 10, SR: 25, SSR: 60 };
  /** 5차 패치 — 매월 3종 → 매주 5종 자동 해금 */
  const ACC_UNLOCK_BASE = '2026-11-01';              // 해금 기준일 (KST 자정)
  const ACC_PER_WEEK = 5;
  const ACC_PER_MONTH = ACC_PER_WEEK;                // 호환용 (이제 주간 기준)

  /* ======================================================================
     액세서리 대량 확장 — 기본 10종 + 주간 해금 93종
       · 총 108종(20차 크리스마스 5종 포함) · 기본 10종은 처음부터 사용 가능
       · 5차 패치: 기준일 2026-11-01 → 경과 주수 × 5종 자동 해금
       · SVG는 그라디언트 id 충돌을 피하려고 단색 + 스트로크만 쓴다.
     ====================================================================== */

  const PAL = {
    coral:   { m: '#ff8296', d: '#c23d58', l: '#ffd2da' },
    peach:   { m: '#ffb184', d: '#cf6a3c', l: '#ffe1cd' },
    lemon:   { m: '#ffd95c', d: '#c99b16', l: '#fff4bf' },
    lime:    { m: '#b8e85f', d: '#7ea426', l: '#e8ffc2' },
    mint:    { m: '#7ef0c0', d: '#31a97b', l: '#d6fff0' },
    sky:     { m: '#8fd8ff', d: '#3a8cc0', l: '#daf2ff' },
    blue:    { m: '#7f9cff', d: '#3a52b8', l: '#dbe3ff' },
    violet:  { m: '#b79dff', d: '#6a4fc0', l: '#e8dfff' },
    pink:    { m: '#ff9ed6', d: '#c14d94', l: '#ffe0f1' },
    magenta: { m: '#ff6fbf', d: '#b22f7e', l: '#ffd4ec' },
    brown:   { m: '#c98b5a', d: '#8a5427', l: '#efd0b1' },
    white:   { m: '#ffffff', d: '#c3cce0', l: '#f4f8ff' },
    black:   { m: '#3a3f52', d: '#171a26', l: '#8c94ab' },
    silver:  { m: '#d6dcec', d: '#8d97b0', l: '#ffffff' },
    gold:    { m: '#ffd35e', d: '#a9740a', l: '#fff2bb' },
    ice:     { m: '#c9f2ff', d: '#6fb6d8', l: '#f0fcff' },
    leaf:    { m: '#8ad06a', d: '#4c8a2c', l: '#d8f5c2' },
    ocean:   { m: '#5fc6d8', d: '#22808f', l: '#c6f2f8' }
  };

  /** 도형별 기본 위치 — 스프라이트 박스 기준 %(중앙 원점) */
  const SHAPE_POS = {
    cap:       { x: 0,  y: -30, w: 38 },
    beanie:    { x: 0,  y: -32, w: 36 },
    top:       { x: 0,  y: -36, w: 34 },
    wizard:    { x: 0,  y: -38, w: 38 },
    straw:     { x: 0,  y: -32, w: 46 },
    bowtie:    { x: 0,  y: 14,  w: 22 },
    scarf:     { x: 0,  y: 16,  w: 42 },
    glasses:   { x: 0,  y: -2,  w: 32 },
    heartglass:{ x: 0,  y: -2,  w: 34 },
    catEars:   { x: 0,  y: -34, w: 44 },
    bunnyEars: { x: 0,  y: -40, w: 34 },
    horn:      { x: 0,  y: -32, w: 30 },
    fairyWings:{ x: 0,  y: 2,   w: 120, back: true },
    batWings:  { x: 0,  y: 2,   w: 126, back: true },
    cape:      { x: 0,  y: 14,  w: 110, back: true },
    ring:      { x: 0,  y: -44, w: 28 },
    starAura:  { aura: true, w: 124 },
    heartAura: { aura: true, w: 124 },
    sparkleAura:{ aura: true, w: 120 },
    flowerCrown:{ x: 0, y: -32, w: 46 },
    flower:    { x: 26, y: -20, w: 18 },
    leaf:      { x: 26, y: -22, w: 16 },
    bell:      { x: 0,  y: 18,  w: 20 },
    necklace:  { x: 0,  y: 16,  w: 26 },
    mask:      { x: 0,  y: -2,  w: 36 },
    headband:  { x: 0,  y: -24, w: 40 },
    smallCrown:{ x: 0,  y: -26, w: 26 },
    earmuffs:  { x: 0,  y: -26, w: 44 },
    bandana:   { x: 0,  y: -26, w: 42 },
    antler:    { x: 0,  y: -40, w: 48 }
  };

  const SHAPES = {
    cap: (c) => '<svg viewBox="0 0 128 92"><path d="M16 64C16 36 40 18 64 18s48 18 48 46Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M8 62h76c0 11-7 16-18 16H24C13 78 8 73 8 62Z" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><circle cx="64" cy="18" r="5" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="2.5"/></svg>',
    beanie: (c) => '<svg viewBox="0 0 120 100"><path d="M14 74C14 44 34 24 60 24s46 20 46 50Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><rect x="10" y="66" width="100" height="20" rx="8" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4"/><circle cx="60" cy="20" r="10" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3.5"/><path d="M40 34v30M60 30v34M80 34v30" stroke="' + c.d + '" stroke-width="2" opacity=".35"/></svg>',
    top: (c) => '<svg viewBox="0 0 120 100"><rect x="30" y="14" width="60" height="52" rx="6" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><rect x="30" y="46" width="60" height="14" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/><rect x="8" y="64" width="104" height="14" rx="7" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/></svg>',
    wizard: (c) => '<svg viewBox="0 0 120 110"><path d="M60 6 92 76H28Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><rect x="10" y="72" width="100" height="16" rx="8" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4"/><path d="M52 44l4-8 4 8 8 1-6 6 2 8-8-4-8 4 2-8-6-6Z" fill="' + c.l + '"/></svg>',
    straw: (c) => '<svg viewBox="0 0 140 90"><ellipse cx="70" cy="62" rx="66" ry="20" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4"/><path d="M34 62C34 36 50 22 70 22s36 14 36 40Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><path d="M34 58c12 6 60 6 72 0" stroke="' + c.d + '" stroke-width="10" fill="none"/><path d="M34 58c12 6 60 6 72 0" stroke="' + c.l + '" stroke-width="4" fill="none"/></svg>',
    bowtie: (c) => '<svg viewBox="0 0 120 80"><path d="M56 40 14 16c-4 16-4 32 0 48Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M64 40 106 16c4 16 4 32 0 48Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><circle cx="60" cy="40" r="10" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4"/></svg>',
    scarf: (c) => '<svg viewBox="0 0 120 100"><path d="M18 34c0-12 10-20 42-20s42 8 42 20c0 10-10 16-24 18v10c0 6-6 10-18 10s-18-4-18-10V52c-14-2-24-8-24-18Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M42 60h16l-2 30H46Z" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M26 42c14 6 54 6 68 0" stroke="' + c.l + '" stroke-width="4" fill="none"/></svg>',
    glasses: (c) => '<svg viewBox="0 0 128 60"><g fill="' + c.l + '" fill-opacity=".45" stroke="' + c.m + '" stroke-width="5"><circle cx="34" cy="34" r="20"/><circle cx="94" cy="34" r="20"/></g><path d="M54 32h20M14 26 2 18M114 26l12-8" stroke="' + c.d + '" stroke-width="5" stroke-linecap="round" fill="none"/></svg>',
    heartglass: (c) => '<svg viewBox="0 0 128 70"><g fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"><path d="M34 12c8-8 20-4 20 6 0 12-20 24-20 24S14 30 14 18c0-10 12-14 20-6Z"/><path d="M94 12c8-8 20-4 20 6 0 12-20 24-20 24S74 30 74 18c0-10 12-14 20-6Z"/></g><path d="M54 24h20M20 16 8 8M108 16l12-8" stroke="' + c.d + '" stroke-width="4.5" stroke-linecap="round" fill="none"/></svg>',
    catEars: (c) => '<svg viewBox="0 0 130 80"><path d="M14 74 24 14l34 26Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M116 74 106 14 72 40Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M26 60 30 30l18 14Z" fill="' + c.l + '"/><path d="M104 60 100 30 82 44Z" fill="' + c.l + '"/></svg>',
    bunnyEars: (c) => '<svg viewBox="0 0 110 110"><ellipse cx="34" cy="38" rx="14" ry="34" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><ellipse cx="76" cy="38" rx="14" ry="34" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><ellipse cx="34" cy="38" rx="6.5" ry="24" fill="' + c.l + '"/><ellipse cx="76" cy="38" rx="6.5" ry="24" fill="' + c.l + '"/></svg>',
    horn: (c) => '<svg viewBox="0 0 120 70"><path d="M22 62c0-20 8-36 20-44-4 16-2 34 4 44Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><path d="M98 62c0-20-8-36-20-44 4 16 2 34-4 44Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/></svg>',
    fairyWings: (c) => '<svg viewBox="0 0 220 150"><g fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3" opacity=".85"><path d="M108 60C84 24 44 10 14 18c6 26 30 40 58 44-22 4-40 16-44 34 24 12 54 4 78-22Z"/><path d="M112 60c24-36 64-50 94-42-6 26-30 40-58 44 22 4 40 16 44 34-24 12-54 4-78-22Z"/></g><g fill="' + c.l + '" opacity=".55"><path d="M100 62c-16-24-42-34-64-30 6 18 26 28 48 32Z"/><path d="M120 62c16-24 42-34 64-30-6 18-26 28-48 32Z"/></g></svg>',
    batWings: (c) => '<svg viewBox="0 0 230 140"><g fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3" stroke-linejoin="round"><path d="M110 52C86 24 50 12 16 20c8 14 8 22 2 32 12 2 18 8 20 18 12-6 22-2 28 8 10-10 24-16 44-18Z"/><path d="M120 52c24-28 60-40 94-32-8 14-8 22-2 32-12 2-18 8-20 18-12-6-22-2-28 8-10-10-24-16-44-18Z"/></g></svg>',
    cape: (c) => '<svg viewBox="0 0 180 190"><path d="M90 6c16 0 30 6 40 16-10 10-14 24-14 44 0 40 8 84 22 118-32 14-64 14-96 0 14-34 22-78 22-118 0-20-4-34-14-44C60 12 74 6 90 6Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><path d="M90 30v120" stroke="' + c.l + '" stroke-width="4" opacity=".5"/></svg>',
    ring: (c) => '<svg viewBox="0 0 100 46"><ellipse cx="50" cy="23" rx="42" ry="13" fill="none" stroke="' + c.m + '" stroke-width="10"/><ellipse cx="50" cy="21" rx="42" ry="13" fill="none" stroke="' + c.l + '" stroke-width="3.5"/></svg>',
    starAura: (c) => '<svg viewBox="0 0 100 100"><path d="M50 6 60 38l32 12-32 12-10 32-10-32L8 50l32-12Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="2"/><circle cx="18" cy="20" r="4" fill="' + c.l + '"/><circle cx="84" cy="24" r="3" fill="' + c.l + '"/><circle cx="76" cy="82" r="4" fill="' + c.l + '"/></svg>',
    heartAura: (c) => '<svg viewBox="0 0 100 100"><path d="M50 88C26 70 12 56 12 40c0-14 12-22 24-16 6 3 10 8 14 14 4-6 8-11 14-14 12-6 24 2 24 16 0 16-14 30-38 48Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3"/><circle cx="22" cy="20" r="3.5" fill="' + c.l + '"/><circle cx="80" cy="16" r="3" fill="' + c.l + '"/></svg>',
    sparkleAura: (c) => '<svg viewBox="0 0 100 100"><g fill="' + c.m + '"><path d="M50 8l6 22 22 6-22 6-6 22-6-22-22-6 22-6Z"/><path d="M18 62l3 10 10 3-10 3-3 10-3-10-10-3 10-3Z"/><path d="M82 58l2.5 8 8 2.5-8 2.5-2.5 8-2.5-8-8-2.5 8-2.5Z"/></g></svg>',
    flowerCrown: (c) => '<svg viewBox="0 0 140 76"><path d="M10 58C34 22 106 22 130 58" fill="none" stroke="' + c.d + '" stroke-width="6" stroke-linecap="round"/><g stroke="' + c.d + '" stroke-width="2.5"><circle cx="30" cy="44" r="9" fill="' + c.m + '"/><circle cx="30" cy="32" r="6" fill="' + c.l + '"/><circle cx="18" cy="44" r="6" fill="' + c.l + '"/><circle cx="42" cy="44" r="6" fill="' + c.l + '"/><circle cx="30" cy="56" r="6" fill="' + c.l + '"/><circle cx="70" cy="28" r="8" fill="' + c.m + '"/><circle cx="70" cy="18" r="5.5" fill="' + c.l + '"/><circle cx="60" cy="28" r="5.5" fill="' + c.l + '"/><circle cx="80" cy="28" r="5.5" fill="' + c.l + '"/><circle cx="110" cy="44" r="9" fill="' + c.m + '"/><circle cx="110" cy="32" r="6" fill="' + c.l + '"/><circle cx="98" cy="44" r="6" fill="' + c.l + '"/><circle cx="122" cy="44" r="6" fill="' + c.l + '"/><circle cx="110" cy="56" r="6" fill="' + c.l + '"/></g></svg>',
    flower: (c) => '<svg viewBox="0 0 100 100"><g fill="' + c.m + '" stroke="' + c.d + '" stroke-width="2.5"><circle cx="50" cy="24" r="16"/><circle cx="74" cy="42" r="16"/><circle cx="66" cy="72" r="16"/><circle cx="34" cy="72" r="16"/><circle cx="26" cy="42" r="16"/></g><circle cx="50" cy="48" r="14" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/></svg>',
    leaf: (c) => '<svg viewBox="0 0 100 100"><path d="M50 92C26 76 12 54 16 26c28-6 54 10 62 38-14 6-26 16-28 28Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3" stroke-linejoin="round"/><path d="M40 84C42 58 58 40 74 30" stroke="' + c.l + '" stroke-width="4" fill="none" stroke-linecap="round"/></svg>',
    bell: (c) => '<svg viewBox="0 0 100 100"><path d="M10 20C26 52 74 52 90 20" fill="none" stroke="' + c.d + '" stroke-width="6"/><path d="M50 40c-14 0-22 12-22 26h44c0-14-8-26-22-26Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3.5"/><circle cx="50" cy="74" r="7" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/></svg>',
    necklace: (c) => '<svg viewBox="0 0 110 70"><path d="M8 14c8 34 86 34 94 0" fill="none" stroke="' + c.m + '" stroke-width="5"/><path d="M55 46l10 10-10 12-10-12Z" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/><circle cx="20" cy="20" r="4" fill="' + c.l + '"/><circle cx="90" cy="20" r="4" fill="' + c.l + '"/></svg>',
    mask: (c) => '<svg viewBox="0 0 130 70"><path d="M10 34C10 18 34 8 65 8s55 10 55 26c0 16-24 28-55 28S10 50 10 34Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><path d="M28 26c8-4 18-4 24 0-8 6-8 12 0 16-10 4-20 2-24-4-2-4 0-10 0-12Z" fill="' + c.d + '" fill-opacity=".5"/><path d="M78 26c8-4 18-4 24 0-8 6-8 12 0 16-10 4-20 2-24-4-2-4 0-10 0-12Z" fill="' + c.d + '" fill-opacity=".5"/></svg>',
    headband: (c) => '<svg viewBox="0 0 130 60"><path d="M10 46C18 14 112 14 120 46" fill="none" stroke="' + c.m + '" stroke-width="14" stroke-linecap="round"/><path d="M10 46C18 14 112 14 120 46" fill="none" stroke="' + c.l + '" stroke-width="4" stroke-linecap="round" opacity=".7"/></svg>',
    smallCrown: (c) => '<svg viewBox="0 0 100 70"><path d="M10 58 16 20l18 16L50 10l16 26 18-16 6 38Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4" stroke-linejoin="round"/><rect x="10" y="52" width="80" height="10" rx="4" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/><circle cx="50" cy="36" r="4.5" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="2"/></svg>',
    earmuffs: (c) => '<svg viewBox="0 0 140 80"><path d="M14 54C20 20 120 20 126 54" fill="none" stroke="' + c.m + '" stroke-width="9"/><circle cx="16" cy="56" r="15" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3.5"/><circle cx="124" cy="56" r="15" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="3.5"/><circle cx="16" cy="56" r="6" fill="' + c.l + '"/><circle cx="124" cy="56" r="6" fill="' + c.l + '"/></svg>',
    bandana: (c) => '<svg viewBox="0 0 140 60"><path d="M6 34C30 12 110 12 134 34c-22 16-106 16-128 0Z" fill="' + c.m + '" stroke="' + c.d + '" stroke-width="4"/><path d="M100 40l24 16-8-22Z" fill="' + c.l + '" stroke="' + c.d + '" stroke-width="3"/><path d="M118 56l10 6" stroke="' + c.d + '" stroke-width="4" stroke-linecap="round"/></svg>',
    antler: (c) => '<svg viewBox="0 0 140 90"><g fill="none" stroke="' + c.m + '" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M44 84V44M44 60 24 40M44 48 60 28"/><path d="M96 84V44M96 60l20-20M96 48 80 28"/></g><g fill="' + c.l + '"><circle cx="24" cy="36" r="6"/><circle cx="60" cy="24" r="6"/><circle cx="116" cy="36" r="6"/><circle cx="80" cy="24" r="6"/></g></svg>'
  };

  /**
   * 월간 액세서리 정의 — [도형, 이름, 등급, 팔레트]
   * 순서대로 3개씩 매월 해금된다.
   */
  const MONTHLY_DEFS = [
    ['cap', '야구모자', 'R', 'coral'],
    ['cap', '하늘색 야구모자', 'R', 'sky'],
    ['cap', '민트 야구모자', 'R', 'mint'],
    ['cap', '보라 야구모자', 'R', 'violet'],
    ['beanie', '비니', 'R', 'peach'],
    ['beanie', '파란 비니', 'R', 'blue'],
    ['beanie', '하얀 비니', 'R', 'white'],
    ['top', '실크햇', 'SR', 'black'],
    ['top', '하얀 실크햇', 'SR', 'white'],
    ['top', '보라 실크햇', 'SR', 'violet'],
    ['wizard', '마법사 모자', 'SR', 'violet'],
    ['wizard', '바다 마법사 모자', 'SR', 'ocean'],
    ['wizard', '분홍 마법사 모자', 'SR', 'magenta'],
    ['straw', '밀짚모자', 'R', 'gold'],
    ['straw', '갈색 밀짚모자', 'R', 'brown'],
    ['bowtie', '나비넥타이', 'R', 'coral'],
    ['bowtie', '하늘 나비넥타이', 'R', 'sky'],
    ['bowtie', '민트 나비넥타이', 'R', 'mint'],
    ['scarf', '목도리', 'R', 'coral'],
    ['scarf', '파란 목도리', 'R', 'blue'],
    ['scarf', '연두 목도리', 'R', 'lime'],
    ['scarf', '분홍 목도리', 'R', 'pink'],
    ['glasses', '둥근 안경', 'R', 'black'],
    ['glasses', '금테 안경', 'R', 'gold'],
    ['glasses', '은테 안경', 'R', 'silver'],
    ['glasses', '하늘 안경', 'R', 'sky'],
    ['heartglass', '하트 선글라스', 'SR', 'pink'],
    ['heartglass', '보라 하트 선글라스', 'SR', 'violet'],
    ['heartglass', '검은 하트 선글라스', 'SR', 'black'],
    ['catEars', '고양이 귀', 'R', 'coral'],
    ['catEars', '검은 고양이 귀', 'R', 'black'],
    ['catEars', '하얀 고양이 귀', 'R', 'white'],
    ['catEars', '갈색 고양이 귀', 'R', 'brown'],
    ['catEars', '하늘 고양이 귀', 'R', 'sky'],
    ['bunnyEars', '토끼 귀', 'R', 'white'],
    ['bunnyEars', '분홍 토끼 귀', 'R', 'pink'],
    ['bunnyEars', '살구 토끼 귀', 'R', 'peach'],
    ['bunnyEars', '민트 토끼 귀', 'R', 'mint'],
    ['horn', '작은 뿔', 'R', 'gold'],
    ['horn', '은빛 뿔', 'R', 'silver'],
    ['horn', '얼음 뿔', 'R', 'ice'],
    ['fairyWings', '요정 날개', 'SSR', 'ice'],
    ['fairyWings', '민트 요정 날개', 'SSR', 'mint'],
    ['fairyWings', '분홍 요정 날개', 'SSR', 'pink'],
    ['batWings', '박쥐 날개', 'SR', 'violet'],
    ['batWings', '검은 박쥐 날개', 'SR', 'black'],
    ['cape', '망토', 'SR', 'coral'],
    ['cape', '파란 망토', 'SR', 'blue'],
    ['cape', '보라 망토', 'SR', 'violet'],
    ['ring', '빛의 고리', 'SR', 'gold'],
    ['ring', '얼음 고리', 'SR', 'ice'],
    ['ring', '은빛 고리', 'SR', 'silver'],
    ['starAura', '별가루 오라', 'SSR', 'gold'],
    ['starAura', '얼음 별가루 오라', 'SSR', 'ice'],
    ['heartAura', '하트 오라', 'SSR', 'pink'],
    ['heartAura', '산호 하트 오라', 'SSR', 'coral'],
    ['sparkleAura', '반짝이 오라', 'SR', 'sky'],
    ['sparkleAura', '레몬 반짝이 오라', 'SR', 'lemon'],
    ['sparkleAura', '민트 반짝이 오라', 'SR', 'mint'],
    ['flowerCrown', '꽃 화관', 'SR', 'pink'],
    ['flowerCrown', '산호 꽃 화관', 'SR', 'coral'],
    ['flowerCrown', '레몬 꽃 화관', 'SR', 'lemon'],
    ['flower', '한 송이 꽃', 'R', 'pink'],
    ['flower', '노란 꽃', 'R', 'lemon'],
    ['flower', '하얀 꽃', 'R', 'white'],
    ['flower', '하늘 꽃', 'R', 'sky'],
    ['leaf', '잎사귀', 'R', 'leaf'],
    ['leaf', '연두 잎사귀', 'R', 'lime'],
    ['bell', '방울 목걸이', 'R', 'gold'],
    ['bell', '은빛 방울 목걸이', 'R', 'silver'],
    ['necklace', '보석 목걸이', 'SR', 'gold'],
    ['necklace', '보라 보석 목걸이', 'SR', 'violet'],
    ['mask', '가면', 'SR', 'black'],
    ['mask', '하얀 가면', 'SR', 'white'],
    ['mask', '금빛 가면', 'SR', 'gold'],
    ['headband', '머리띠', 'R', 'coral'],
    ['headband', '민트 머리띠', 'R', 'mint'],
    ['headband', '파란 머리띠', 'R', 'blue'],
    ['headband', '보라 머리띠', 'R', 'violet'],
    ['smallCrown', '작은 왕관', 'SR', 'gold'],
    ['smallCrown', '은빛 작은 왕관', 'SR', 'silver'],
    ['smallCrown', '보라 작은 왕관', 'SR', 'violet'],
    ['earmuffs', '귀마개', 'R', 'pink'],
    ['earmuffs', '민트 귀마개', 'R', 'mint'],
    ['earmuffs', '하얀 귀마개', 'R', 'white'],
    ['bandana', '반다나', 'R', 'ocean'],
    ['bandana', '산호 반다나', 'R', 'coral'],
    ['bandana', '연두 반다나', 'R', 'leaf'],
    ['antler', '사슴 뿔', 'R', 'brown'],
    ['antler', '금빛 사슴 뿔', 'R', 'gold'],
    ['antler', '은빛 사슴 뿔', 'R', 'silver'],
    ['cape', '하얀 망토', 'SR', 'white'],
    ['smallCrown', '하늘 작은 왕관', 'SR', 'sky']
  ];

  const ACC_MONTHLY_IDS = [];
  MONTHLY_DEFS.forEach((row, i) => {
    const shape = row[0], name = row[1], tier = row[2], pal = row[3];
    const c = PAL[pal] || PAL.white;
    const pos = SHAPE_POS[shape] || { x: 0, y: -28, w: 34 };
    const id = 'm' + String(i + 1).padStart(2, '0') + '-' + shape + '-' + pal;
    ACC[id] = {
      id: id, name: name, tier: tier,
      x: pos.x, y: pos.y, w: pos.w,
      back: !!pos.back, aura: pos.aura ? 'sparkle' : undefined,
      color: c.m, monthly: true, order: i,
      svg: SHAPES[shape] ? SHAPES[shape](c) : ''
    };
    ACC_MONTHLY_IDS.push(id);
  });



  const ACC_IDS = ACC_BASE_IDS.concat(ACC_MONTHLY_IDS).concat(ACC_XMAS_IDS);

  /** 'YYYY-MM' (KST) 키 */
  function monthKeyAt(at) {
    const d = new Date((at === undefined ? Date.now() : at) + 9 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }
  function monthIndex(key) {
    const m = /^(\d{4})-(\d{2})$/.exec(key || '');
    if (!m) return 0;
    return (+m[1]) * 12 + (+m[2]) - 1;
  }

  /* ---- 주간 해금 계산 ---- */
  const DAY_MS = 86400000;
  const WEEK_MS = 7 * DAY_MS;
  const KST_MS = 9 * 3600 * 1000;
  const ACC_BASE_AT = Date.parse(ACC_UNLOCK_BASE + 'T00:00:00+09:00');
  /** KST 자정 기준 시각(ms) */
  function dayStartMs(at) {
    const t = at === undefined ? Date.now() : at;
    return Math.floor((t + KST_MS) / DAY_MS) * DAY_MS - KST_MS;
  }
  /** 기준일(2026-11-01) 대비 경과 주수 */
  function accWeeksElapsed(at) {
    return Math.max(0, Math.floor((dayStartMs(at) - ACC_BASE_AT) / WEEK_MS));
  }
  /** 해금된 액세서리 수 (주간) — 경과 주수 × 5 */
  function accWeeklyUnlocked(at) {
    return Math.min(ACC_MONTHLY_IDS.length, accWeeksElapsed(at) * ACC_PER_WEEK);
  }
  /** 지금 사용할 수 있는 모든 액세서리 id — 기본 10 + 주간 해금분 + 크리스마스 5종 */
  function unlockedAccIds(at) {
    const n = accWeeklyUnlocked(at);
    const out = ACC_BASE_IDS.slice();
    for (let i = 0; i < n; i++) out.push(ACC_MONTHLY_IDS[i]);
    return out.concat(ACC_XMAS_IDS);
  }
  function isAccUnlocked(id, at) {
    if (ACC_BASE_IDS.indexOf(id) >= 0) return true;
    if (ACC_XMAS_IDS.indexOf(id) >= 0) return true;      // 20차 패치 — 크리스마스 5종은 항상 사용 가능
    const i = ACC_MONTHLY_IDS.indexOf(id);
    return i >= 0 && i < accWeeklyUnlocked(at);
  }
  function fmtDay(ms) {
    const d = new Date(ms + KST_MS);
    return d.toISOString().slice(0, 10);
  }
  /** 해당 액세서리가 해금되는 'YYYY-MM-DD' (기본 10종은 '') */
  function accUnlockDate(id) {
    const i = ACC_MONTHLY_IDS.indexOf(id);
    if (i < 0) return '';
    return fmtDay(ACC_BASE_AT + (Math.floor(i / ACC_PER_WEEK) + 1) * WEEK_MS);
  }
  /** 주간 해금 현황 (UI 배너·도감용) */
  function accUnlockInfo(at) {
    const weeks = accWeeksElapsed(at);
    const unlocked = accWeeklyUnlocked(at);
    const total = ACC_MONTHLY_IDS.length;
    const allUnlocked = unlocked >= total;
    const nextAt = allUnlocked ? '' : fmtDay(ACC_BASE_AT + (weeks + 1) * WEEK_MS);
    return {
      base: ACC_UNLOCK_BASE,
      perWeek: ACC_PER_WEEK,
      perMonth: ACC_PER_WEEK,
      weeksElapsed: weeks,
      unlocked: unlocked,
      total: total,
      baseCount: ACC_BASE_IDS.length,
      allCount: ACC_IDS.length,
      allUnlocked: allUnlocked,
      nextAt: nextAt,
      nextCount: allUnlocked ? 0 : Math.min(ACC_PER_WEEK, total - unlocked),
      remaining: Math.max(0, total - unlocked)
    };
  }

  /* ======================================================================
     액세서리 미세 조절 — 포켓몬별 { x, y, s }
       x, y : 스프라이트 박스 기준 % 오프셋 (기본 위치에 더해짐)
       s    : 크기 배율 (기본 1)
       값이 없으면(null/undefined) 기본 위치·크기 → 기존 세이브와 호환
     ====================================================================== */
  const ACC_ADJ = { step: 2, max: 30, sStep: 0.06, sMin: 0.6, sMax: 1.8 };

  function round1(v) { return Math.round(v * 10) / 10; }
  function round2(v) { return Math.round(v * 100) / 100; }

  /** 미세 조절 값을 안전한 범위로 정리한 새 객체 */
  function normAccAdj(adj) {
    const o = adj && typeof adj === 'object' ? adj : {};
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
    const s = typeof o.s === 'number' && isFinite(o.s) ? o.s : 1;
    return {
      x: round1(clamp(num(o.x), -ACC_ADJ.max, ACC_ADJ.max)),
      y: round1(clamp(num(o.y), -ACC_ADJ.max, ACC_ADJ.max)),
      s: round2(clamp(s, ACC_ADJ.sMin, ACC_ADJ.sMax))
    };
  }
  /** 기본값(0, 0, 1)인지 */
  function isAccAdjDefault(adj) {
    const a = normAccAdj(adj);
    return a.x === 0 && a.y === 0 && a.s === 1;
  }

  function accInfo(id) { return ACC[id] || null; }
  function accSvg(id) { const a = ACC[id]; return a && a.svg ? a.svg : ''; }

  /**
   * 스프라이트 위에 얹는 장식 마크업.
   * 부모 요소는 position:relative 여야 하고, inset:0 레이어 안에 놓습니다.
   */
  function accOverlay(id, opts) {
    const a = ACC[id];
    if (!a) return '';
    // opts 는 { adj: {x,y,s} } 또는 {x,y,s} 둘 다 허용
    const raw = opts && typeof opts === 'object' ? (opts.adj !== undefined ? opts.adj : opts) : null;
    const adj = raw ? normAccAdj(raw) : null;
    const dx = adj ? adj.x : 0;
    const dy = adj ? adj.y : 0;
    const sc = adj ? adj.s : 1;
    const moved = !!(adj && (dx !== 0 || dy !== 0 || sc !== 1));
    if (a.aura) {
      const st = ' style="--aura:' + (a.color || '#ffd76a') + ';' +
        (moved ? 'left:calc(50% + ' + dx + '%);top:calc(50% + ' + dy + '%);' : '') +
        (moved && sc !== 1 ? 'transform:translate(-50%,-50%) scale(' + sc + ')' : '') + '"';
      return '<div class="acc acc-aura acc-' + id + '"' + st + '>' +
        (a.svg ? '<i class="acc-aura-ico">' + a.svg + '</i>' : '') + '</div>';
    }
    const style = moved
      ? ' style="left:calc(50% + ' + round1(a.x + dx) + '%);top:calc(50% + ' + round1(a.y + dy) + '%)' +
        (a.w ? ';width:' + round2(a.w * sc) + '%' : '') + '"'
      : ' style="left:calc(50% + ' + a.x + '%);top:calc(50% + ' + a.y + '%)' +
        (a.w ? ';width:' + a.w + '%' : '') + '"';
    return '<div class="acc acc-sticker acc-' + id + (a.back ? ' acc-back' : '') + '"' +
      style + '>' + (a.svg || '') + '</div>';
  }
  /** 앞/뒤로 나눈 장식 (뒤: 날개처럼 스프라이트 뒤에 깔기) */
  function accParts(id, opts) {
    const a = ACC[id];
    // 날개·망토처럼 '뒤'에 깔리는 장식 + 모든 오라(aura)는 반드시 back 레이어로.
    // (오라가 포켓몬 몸 앞으로 나오면 몸을 가려 버린다 — 4차 패치)
    if (!a || a.back || a.aura) return { back: a ? accOverlay(id, opts) : '', front: '' };
    return { back: '', front: accOverlay(id, opts) };
  }

  /* ======================================================================
     가챠 풀
     ====================================================================== */
  /** 아이템 · 알 (액세서리는 해금 상황에 따라 동적으로 붙는다)
      18차 패치 — 알은 스페셜(SSR) · 신화(TSSR) 두 등급만. 마스터볼도 TSSR 풀에서 뺐다. */
  const POOL_ITEMS = [
    /* ---- R (70%) ---- */
    { id: 'great-ball',  kind: 'item', rarity: 'R',   weight: 10, n: 5 },
    { id: 'exp-candy-s', kind: 'item', rarity: 'R',   weight: 14, n: 2 },
    { id: 'exp-candy-m', kind: 'item', rarity: 'R',   weight: 11, n: 1 },
    { id: 'hyper-ball',  kind: 'item', rarity: 'R',   weight: 9,  n: 3 },
    { id: 'evo-stone',   kind: 'item', rarity: 'R',   weight: 7,  n: 1 },
    { id: 'poke-candy',  kind: 'item', rarity: 'R',   weight: 8,  n: 5 },
    { id: 'stardust',    kind: 'item', rarity: 'R',   weight: 9,  n: 120 },
    /* ---- SR (25%) ---- */
    { id: 'exp-candy-l', kind: 'item', rarity: 'SR',  weight: 20, n: 1 },
    { id: 'rare-candy',  kind: 'item', rarity: 'SR',  weight: 14, n: 1 },
    { id: 'poke-candy',  kind: 'item', rarity: 'SR',  weight: 10, n: 15 },
    /* ---- SSR (5%) ---- */
    { id: 'egg-special', kind: 'egg',  rarity: 'SSR', weight: 30 },
    { id: 'rare-candy',  kind: 'item', rarity: 'SSR', weight: 12, n: 3 },
    { id: 'poke-candy',  kind: 'item', rarity: 'SSR', weight: 10, n: 20 },
    /* ---- TSSR (0.05%) — 18차 패치: 신화의 알 · 대단한 특훈 왕관 · 이로치 캡슐 3종 ---- */
    { id: 'egg-mythic',         kind: 'egg',  rarity: 'TSSR', weight: 14 },
    { id: 'tssr-crown',         kind: 'item', rarity: 'TSSR', weight: 10, n: 1 },
    { id: 'tssr-shiny-capsule', kind: 'item', rarity: 'TSSR', weight: 10, n: 1 }
  ];

  /** 기본 10종 액세서리의 가중치 (3차 패치와 동일) */
  const ACC_BASE_WEIGHT = { crown: 13, ribbon: 8, shades: 8, santa: 8, flower: 8, star: 11, flame: 11, halo: 11, wings: 14, rainbow: 14 };
  /** 매월 해금 액세서리의 가중치 — 수가 많아 조금 낮게 */
  const ACC_MONTH_WEIGHT = { R: 0.8, SR: 0.9, SSR: 1.0 };
  /** 20차 패치 — 크리스마스 5종 가중치 (기본 10종보다 조금 낮게) */
  const ACC_XMAS_WEIGHT = { R: 6, SR: 5, SSR: 4 };
  /** 이미 보유한 액세서리가 다시 나올 확률 배율 (대폭 하향) */
  const ACC_OWNED_WEIGHT = 0.15;

  /** 등급별 풀 — 그 시점에 해금된 액세서리만 포함 (액세서리는 R·SR·SSR 전용) */
  function gachaPool(rarity, at) {
    const list = POOL_ITEMS.filter(x => x.rarity === rarity).map(x => Object.assign({}, x));
    const regular = unlockedAccIds(at);
    regular.forEach((id) => {
      const a = ACC[id];
      if (!a || a.tier !== rarity) return;
      list.push({
        id: id, kind: 'acc', rarity: rarity,
        weight: a.xmas ? (ACC_XMAS_WEIGHT[rarity] || 4)
          : a.monthly ? (ACC_MONTH_WEIGHT[rarity] || 1) : (ACC_BASE_WEIGHT[id] || 8)
      });
    });
    return list;
  }
  /** 호환용 전체 풀 (아이템 + 기본 10종) */
  const POOL = POOL_ITEMS.concat(ACC_BASE_IDS.map((id) => ({
    id: id, kind: 'acc', rarity: ACC[id].tier, weight: ACC_BASE_WEIGHT[id] || 8
  })));

  /** 등급별 1회 확률 (%) — UI 확률표에 그대로 쓴다 (해금된 액세서리만) */
  function rates(at) {
    const out = {};
    RARITY_KEYS.forEach((r) => {
      const list = gachaPool(r, at);
      const sum = list.reduce((a, b) => a + b.weight, 0) || 1;
      out[r] = list.map((x) => ({
        id: x.id, kind: x.kind, rarity: r, n: x.n || 1,
        pct: +(RARITY_RATE[r] * x.weight / sum * 100).toFixed(3)
      }));
    });
    return out;
  }

  function rollRarity(rand) {
    const t = rand();
    if (t < RARITY_RATE.TSSR) return 'TSSR';
    if (t < RARITY_RATE.TSSR + RARITY_RATE.SSR) return 'SSR';
    if (t < RARITY_RATE.TSSR + RARITY_RATE.SSR + RARITY_RATE.SR) return 'SR';
    return 'R';
  }

  /**
   * 등급 안에서 1개 추첨.
   * opts: { rand, owned: (id)=>bool, at }
   *  · 이미 보유한 액세서리는 가중치 ×ACC_OWNED_WEIGHT 로 크게 낮춘다.
   */
  function rollItem(rarity, rand, opts) {
    opts = opts || {};
    const list = gachaPool(rarity, opts.at);
    const owned = opts.owned;
    const w = (x) => (x.kind === 'acc' && owned && owned(x.id)) ? x.weight * ACC_OWNED_WEIGHT : x.weight;
    const sum = list.reduce((a, b) => a + w(b), 0) || 1;
    let r = rand() * sum;
    let pick = list[list.length - 1];
    for (let i = 0; i < list.length; i++) {
      r -= w(list[i]);
      if (r <= 0) { pick = list[i]; break; }
    }
    return { kind: pick.kind, id: pick.id, rarity: pick.rarity, n: pick.n || 1 };
  }

  /**
   * n회 뽑기 (1 · 10 · 100).
   * opts: { pity, rand }  →  { results, pity }
   *  · pity(누적 횟수)가 30에 닿으면 SSR 확정 후 0으로 리셋
   *  · 천장으로는 TSSR 이 절대 나오지 않는다 (SSR 확정 유지)
   *  · 10연차에 SR 이상이 하나도 없으면 마지막 1개를 SR로 교체
   */
  function pull(n, opts) {
    opts = opts || {};
    const rand = opts.rand || Math.random;
    const times = n === 100 ? 100 : n === 10 ? 10 : 1;
    const at = opts.at === undefined ? Date.now() : opts.at;
    const pickOpts = { rand: rand, owned: opts.owned, at: at };
    let pity = Math.max(0, opts.pity || 0);
    const results = [];
    for (let i = 0; i < times; i++) {
      pity += 1;
      const forced = pity >= PITY;
      const rarity = forced ? 'SSR' : rollRarity(rand);
      const item = rollItem(rarity, rand, pickOpts);
      item.pity = forced;
      if (rarity === 'SSR') pity = 0;
      results.push(item);
    }
    if (times >= 10 && !results.some(r => ORDER[r.rarity] >= ORDER.SR)) {
      const item = rollItem('SR', rand, pickOpts);
      item.guaranteed = true;
      results[results.length - 1] = item;
      results[results.length - 1].guaranteed = true;
    }
    return { results, pity };
  }

  /** 결과 → 표시 이름 */
  function entryName(entry) {
    if (!entry) return '';
    if (entry.kind === 'egg') {
      const k = eggKindOf(entry.id);
      return k ? EGGS[k].name : '알';
    }
    if (entry.kind === 'acc') {
      const a = ACC[entry.id];
      return a ? a.name : entry.id;
    }
    if (entry.id === 'evo-stone') return '진화의돌';
    const D = global.Data;
    if (D && D.itemName) return D.itemName(entry.id);
    return entry.id;
  }

  /* ======================================================================
     부화 종족
     ====================================================================== */
  const pools = { common: null, rare: null, legend: null, mythic: null };

  function buildPools() {
    const D = global.Data;
    const db = D && D.db;
    const mythIds = (global.GameData && global.GameData.MYTH_IDS) || [];
    if (!db || !db.pokemon) return;
    const common = [], rare = [], legend = [], mythic = [];
    for (let id = 1; id <= 1025; id++) {
      const m = db.pokemon[String(id)];
      if (!m) continue;
      if (m.legend) {
        legend.push(m);
        /* 11차 패치 — 신화의 알은 '얻기 힘든 최상위 전설·환상'만 나온다.
           종족값 660 이상의 최상위 전설 + 환상(MYTH_IDS) 중 600 이상.
           흔한 600급 전설·낮은 전설은 스페셜 알(legend 풀)에만 남는다. */
        if (m.bst >= 660 || (mythIds.indexOf(m.id) >= 0 && m.bst >= 600)) mythic.push(m);
        continue;
      }
      if (m.bst >= 180 && m.bst <= 430) common.push(m);
      else if (m.bst > 430 && m.bst <= 600) rare.push(m);
    }
    pools.common = common;
    pools.rare = rare;
    pools.legend = legend;
    pools.mythic = mythic.length ? mythic : legend.slice();
  }
  function poolFor(kind) {
    const e = EGGS[kind];
    if (!e) return [];
    if (!pools[e.pool]) buildPools();
    return pools[e.pool] || [];
  }

  /** 알 종류 → 부화 종족 1마리 (무거운 종일수록 희귀) */
  function hatchSpecies(kind, rand) {
    rand = rand || Math.random;
    const list = poolFor(kind);
    if (!list.length) return 25;                     // 데이터가 없을 때의 안전값
    let weights;
    if (kind === 'mythic') {
      /* 11차 패치 — 같은 신화의 알 안에서도 종족값이 높을수록 잘 나온다 (680~720 위주).
         600급 환상(뮤·자루도·볼케니언 등)도 풀에는 남지만 확률은 낮다. */
      weights = list.map(m => Math.exp(-Math.max(0, 760 - m.bst) / 60));
    } else {
      weights = list.map(m => Math.exp(-Math.max(0, m.bst - 360) / 95));
    }
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    let pick = list[list.length - 1];
    for (let i = 0; i < list.length; i++) {
      r -= weights[i];
      if (r <= 0) { pick = list[i]; break; }
    }
    return pick.id;
  }

  /** 알 종류 → 태어날 레벨 */
  function hatchLevel(kind, rand) {
    rand = rand || Math.random;
    const e = EGGS[kind] || EGGS.special;
    const [a, b] = e.lv;
    return Math.max(1, Math.round(a + rand() * (b - a)));
  }

  /* ======================================================================
     시간 표기 (부화장치)
     ====================================================================== */
  function fmtTime(ms) {
    const t = Math.max(0, Math.ceil((ms || 0) / 1000));
    const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
    if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    return m + ':' + String(s).padStart(2, '0');
  }
  function fmtMin(ms) {
    const m = Math.round((ms || 0) / 60000);
    return m < 1 ? Math.ceil((ms || 0) / 1000) + '초' : m + '분';
  }

  /** 알 그림 (CSS 달걀) — kind 별 색 */
  function eggArt(kind, cls) {
    const e = EGGS[kind] || EGGS.special;
    return '<span class="egg-art ' + (cls || '') + '" data-egg="' + e.kind + '"' +
      ' style="--e1:' + e.c1 + ';--e2:' + e.c2 + ';--e3:' + e.spot + '"><i class="egg-spot s1"></i>' +
      '<i class="egg-spot s2"></i><i class="egg-spot s3"></i></span>';
  }

  /* ---------------- 공개 ---------------- */
  global.Gacha = {
    RARITY, RARITY_RATE, RARITY_KEYS, PITY, PRICE, ORDER,
    EGGS, EGG_KINDS, EGG_RANK, EGG_MAX, eggKindOf, eggInfo, eggDur, eggArt,
    ACC, ACC_IDS, ACC_BASE_IDS, ACC_MONTHLY_IDS, ACC_XMAS_IDS, ACC_CANDY, ACC_SELL_PRICE, ACC_ADJ, ACC_UNLOCK_BASE, ACC_PER_WEEK, ACC_PER_MONTH,
    ACC_BASE_WEIGHT, ACC_MONTH_WEIGHT, ACC_XMAS_WEIGHT, ACC_OWNED_WEIGHT, ACC_XMAS_SHOP, accShopPrice,
    accInfo, accSvg, accOverlay, accHtml: accOverlay, accParts,
    normAccAdj, isAccAdjDefault,
    monthKeyAt, monthIndex, dayStartMs, accWeeksElapsed, accWeeklyUnlocked, unlockedAccIds,
    isAccUnlocked, accUnlockDate, accUnlockMonth: accUnlockDate, accUnlockInfo,
    POOL, POOL_ITEMS, gachaPool, rates, rollRarity, rollItem, pull, entryName,
    buildPools, poolFor, hatchSpecies, hatchLevel,
    fmtTime, fmtMin
  };
})(window);
