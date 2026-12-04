/* ==========================================================================
   data.js — 도감 데이터 로더 · 아트워크 · 필드/트레이너/레이드/상점 정의
   ========================================================================== */
(function (global) {
  'use strict';

  // jsDelivr CDN을 1순위, GitHub raw를 2순위로 사용 (속도·안정성)
  const CDN = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/';
  const RAW = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/';
  const ART_BASE = CDN + 'other/official-artwork/';
  const SHOWDOWN = CDN + 'other/showdown/';
  const RAW_ART = RAW + 'other/official-artwork/';
  const RAW_SHOWDOWN = RAW + 'other/showdown/';
  /* 9차 패치 — Pokémon Legends: Z-A 공식 WebP (앞/뒤/이로치). 10000번대 메가 폼 중
     showdown GIF 가 아직 없는 신규 폼(메가 라이츄 X/Y 등)의 1순위 그림이다. */
  const ZA = CDN + 'versions/generation-ix/legends-za/';
  const RAW_ZA = RAW + 'versions/generation-ix/legends-za/';

  const Data = {
    db: null,
    ready: false,
    artMode: 'showdown',   // 'showdown' = 3D 움직이는 그래픽, 'artwork' = 고해상도 일러스트

    async load() {
      const res = await fetch('data/pokemon_db.json', { cache: 'force-cache' });
      if (!res.ok) throw new Error('도감 데이터를 불러오지 못했습니다 (' + res.status + ')');
      this.db = await res.json();
      this.ready = true;
      this._buildPools();
      this._indexMega();
      return this.db;
    },

    mon(id) { return this.db.pokemon[String(id)]; },
    /** 메가 상태면 메가 폼 스프라이트 ID, 아니면 원래 도감번호 */
    artIdFor(c) {
      if (!c || !c.mega) return c ? c.id : 0;
      return c.megaForm || MEGA[c.id] || c.id;
    },
    megaForm(id) { return MEGA[id] || 0; },
    megaAlt(id) { return MEGA_ALT[id] || 0; },
    /** 9차 패치 — 이 종이 될 수 있는 메가 폼 ID 목록 (X/Y/Z 포함) */
    megaForms(id) { return (MEGA_FORMS[id] || []).slice(); },
    /** 메가 폼 스프라이트 ID → 한글 폼 이름 (예: 10304 → '메가 라이츄 X') */
    megaName(formId) {
      const f = this.megaIndex && this.megaIndex[formId];
      return f ? f.name : '';
    },
    /** 메가 폼 메타데이터 (타입 · 종족값) */
    megaMeta(formId) { return (this.megaIndex && this.megaIndex[formId]) || null; },
    /** pokemon_db.json 의 mega 목록으로 폼 인덱스를 만든다 (이름·타입·종족값) */
    _indexMega() {
      this.megaIndex = {};
      const P = this.db && this.db.pokemon;
      if (!P) return;
      Object.keys(P).forEach((k) => {
        const m = P[k];
        (m.mega || []).forEach((f) => {
          this.megaIndex[f.id] = Object.assign({ base: +k, baseName: m.name }, f);
        });
      });
    },
    move(id) { return this.db.moves[String(id)]; },
    name(id) { const m = this.mon(id); return m ? m.name : String(id); },
    itemName(id) { return ITEM_NAMES[id] || (BALLS[id] && BALLS[id].name) || this.db.items[id] || id; },

    setArtMode(mode) {
      this.artMode = mode === 'artwork' ? 'artwork' : 'showdown';
      try { document.body.dataset.art = this.artMode; } catch (e) {}
      return this.artMode;
    },

    /** 현재 그래픽 모드의 아트워크 URL */
    art(id, shiny) {
      if (this.artMode === 'artwork') return ART_BASE + (shiny ? 'shiny/' : '') + id + '.png';
      return SHOWDOWN + (shiny ? 'shiny/' : '') + id + '.gif';
    },

    /** 항상 고해상도 일러스트 */
    artwork(id, shiny) {
      return ART_BASE + (shiny ? 'shiny/' : '') + id + '.png';
    },

    /** 항상 움직이는 showdown 스프라이트 */
    showdown(id, shiny) {
      return SHOWDOWN + (shiny ? 'shiny/' : '') + id + '.gif';
    },

    /** 9차 패치 — Legends: Z-A 공식 WebP (없는 폼은 404 → 다음 후보로 넘어간다) */
    za(id, shiny) {
      return ZA + (shiny ? 'shiny/' : '') + id + '.webp';
    },
    zaBack(id, shiny) {
      return ZA + 'back/' + (shiny ? 'shiny/' : '') + id + '.webp';
    },

    /** showdown 뒷모습 스프라이트 (없으면 null) */
    backShowdown(id, shiny) {
      return SHOWDOWN + 'back/' + (shiny ? 'shiny/' : '') + id + '.gif';
    },

    /**
     * 뒷면 아트 실패 시 순서대로 시도할 URL 목록
     * 뒷모습(CDN → GitHub) → 앞모습(뒷면 카드에서 자동 좌우반전) → SVG
     */
    backChain(id, shiny) {
      const s = shiny ? 'shiny/' : '';
      const list = [];
      /* 9차 패치 — 메가 폼은 Z-A 뒷모습 WebP 를 먼저 시도한다 */
      if (Number(id) >= 10000) {
        list.push(ZA + 'back/' + s + id + '.webp');
        list.push(RAW_ZA + 'back/' + s + id + '.webp');
      }
      return list.concat([
        SHOWDOWN + 'back/' + s + id + '.gif',
        RAW_SHOWDOWN + 'back/' + s + id + '.gif',
        ART_BASE + s + id + '.png',
        RAW_ART + s + id + '.png'
      ]);
    },

    /**
     * 뒷면 아트워크 URL — 없으면 앞모습을 그대로 반환합니다.
     * (회전 카드의 뒷면에 놓이면 좌우반전되어 자연스러운 뒷모습처럼 보입니다)
     */
    backArt(id, shiny) {
      if (this.artMode === 'artwork') return ART_BASE + (shiny ? 'shiny/' : '') + id + '.png';
      return this.backShowdown(id, shiny);
    },

    /**
     * 이미지 로드 실패 시 순서대로 시도할 URL 목록
     * 움직이는 모드: CDN gif → GitHub gif → CDN 일러스트 → GitHub 일러스트 → SVG
     * 일러스트 모드: CDN png → GitHub png → SVG
     */
    artChain(id, shiny) {
      const s = shiny ? 'shiny/' : '';
      const list = [];
      /* 9차 패치 — 메가 폼: Z-A WebP → showdown GIF → 공식 일러스트 PNG 순서로 폴백 */
      if (Number(id) >= 10000) {
        list.push(ZA + s + id + '.webp');
        list.push(RAW_ZA + s + id + '.webp');
      }
      if (this.artMode !== 'artwork') {
        list.push(SHOWDOWN + s + id + '.gif');
        list.push(RAW_SHOWDOWN + s + id + '.gif');
      }
      list.push(ART_BASE + s + id + '.png');
      list.push(RAW_ART + s + id + '.png');
      return list;
    },

    /** 아트워크 실패 시 세련된 SVG 폴백 (타입 컬러 링 + 포켓볼) */
    fallback(id) {
      const m = this.mon(id) || { types: ['normal'], name: '?' };
      const c1 = PType.color(m.types[0]);
      const c2 = PType.color(m.types[1] || m.types[0]);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
<defs><radialGradient id="g" cx="35%" cy="28%"><stop offset="0" stop-color="${c1}" stop-opacity=".95"/>
<stop offset="1" stop-color="${c2}" stop-opacity=".35"/></radialGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2f45"/><stop offset="1" stop-color="#0d101c"/></linearGradient></defs>
<rect width="240" height="240" rx="44" fill="url(#b)"/>
<circle cx="120" cy="120" r="86" fill="url(#g)" opacity=".55"/>
<circle cx="120" cy="120" r="78" fill="none" stroke="${c1}" stroke-opacity=".5" stroke-width="1.5" stroke-dasharray="3 7"/>
<circle cx="120" cy="120" r="46" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3"/>
<path d="M74 120h92" stroke="#fff" stroke-opacity=".55" stroke-width="3"/>
<circle cx="120" cy="120" r="15" fill="#0d101c" stroke="#fff" stroke-opacity=".7" stroke-width="3"/>
<text x="120" y="212" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="17" font-weight="700" fill="#fff" fill-opacity=".62">${m.name}</text>
</svg>`;
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    },

    _buildPools() {
      this.pools = {};
      for (const f of FIELDS) this.pools[f.id] = buildPool(f);
      if (this.db && this.db.pokemon) this._indexMega();
    }
  };

  /** 등급·성장 곡선 관련 상수 */
  const MAX_ID = 1025;
  const STARTERS = [1, 4, 7, 25, 133];
  /** 18타입 전체 (5차 패치 — 전 속성 탐험지) */
  const ALL_TYPES = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison',
    'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];
  const ALL_GENS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  /** PokeAPI 아이템 목록에 없는 게임 전용 아이템 이름 */
  const ITEM_NAMES = {
    'rare-candy': '이상한사탕',
    'exp-candy-s': '경험치사탕 S',
    'exp-candy-m': '경험치사탕 M',
    'exp-candy-l': '경험치사탕 L',
    'evo-candy': '특수진화사탕',
    'poke-candy': '포켓몬 사탕',
    'link-cable': '연결의끈',
    'stardust': '별의모래',
    'egg-special': '스페셜 알',
    'egg-mythic': '신화의 알',
    'master-ball': '마스터볼',
    'premier-ball': '프리미어볼',
    /* 7차 패치 — TSSR 궁극 아이템 6종 */
    'tssr-crown': '대단한 특훈 왕관',
    'tssr-charm-1h': '빛나는 부적 (1시간)',
    'tssr-charm-2h': '빛나는 부적 (2시간)',
    'tssr-charm-3h': '빛나는 부적 (3시간)',
    'tssr-shiny-capsule': '이로치 캡슐',
    'tssr-enhance-core': '초월 강화 코어'
  };

  /* ---------------- 7차 패치 — TSSR 궁극 아이템 ---------------- */
  /*  · 정해진 포켓몬이 필요한 아이템은 target: 'creature' → 박스에서 대상 선택
     · 부적은 target: 'none' → 바로 사용 (이로치 확률 버프)
     · 모두 사탕·별의모래를 쓰지 않는 최상위 아이템이다. */
  const TSSR = {
    'tssr-crown': {
      name: '대단한 특훈 왕관', icon: '👑', target: 'creature',
      desc: '원하는 포켓몬 1마리의 개체값(IV) 6개를 모두 31로 끌어올린다 (총합 186 · SSS)',
      effect: 'iv-max'
    },
    'tssr-charm-1h': {
      name: '빛나는 부적 (1시간)', icon: '🧿', target: 'none', hours: 1, shinyMul: 2,
      desc: '1시간 동안 이로치 등장 확률 2배', effect: 'shiny-buff'
    },
    'tssr-charm-2h': {
      name: '빛나는 부적 (2시간)', icon: '🔯', target: 'none', hours: 2, shinyMul: 2.5,
      desc: '2시간 동안 이로치 등장 확률 2.5배', effect: 'shiny-buff'
    },
    'tssr-charm-3h': {
      name: '빛나는 부적 (3시간)', icon: '🪬', target: 'none', hours: 3, shinyMul: 3,
      desc: '3시간 동안 이로치 등장 확률 3배', effect: 'shiny-buff'
    },
    'tssr-shiny-capsule': {
      name: '이로치 캡슐', icon: '💠', target: 'creature',
      desc: '일반 포켓몬은 이로치(✦)로 바꾸고(도감 등록), 이로치 포켓몬은 일반 모습으로 되돌린다',
      effect: 'shiny-convert'
    },
    'tssr-enhance-core': {
      name: '초월 강화 코어', icon: '🧬', target: 'creature',
      desc: '사탕·별의모래 없이 ★강화를 한 번에 +3단계 (최대 ★+35)',
      effect: 'enhance-3'
    }
  };
  /* 9차 패치 — 정의는 6종을 그대로 두어 기존 세이브의 빛나는 부적·초월 강화 코어도
     가방에서 사용할 수 있다. 다만 신규 획득(가챠·콜로세움 드롭)에는 4종만 나온다. */
  const TSSR_IDS = Object.keys(TSSR);

  /** 육성 아이템 — level:true 면 즉시 Lv.+1, exp 면 경험치 지급 */
  const CANDY = {
    'rare-candy':   { level: true, icon: '🍬', desc: '즉시 Lv.+1' },
    'exp-candy-s':  { exp: 600,   icon: '🍭', desc: '경험치 +600' },
    'exp-candy-m':  { exp: 2400,  icon: '🍫', desc: '경험치 +2,400' },
    'exp-candy-l':  { exp: 8000,  icon: '🍰', desc: '경험치 +8,000' }
  };

  /** 돌보기 보상 — 컨디션 최상일 때 시간당 자동 경험치 · 배틀 경험치 보너스
   *  4차 패치: 시간당 자동 경험치 = 다음 레벨 필요 경험치의 10% (최소 10) */
  const CARE = { threshold: 70, expPerHour: 45, battleBonus: 0.10, expRate: 0.10, expMin: 10 };

  /* ---------------- 탐험 필드 ---------------- */
  const FIELDS = [
    {
      id: 'meadow', name: '새벽의 초원', desc: '이슬 맺힌 풀잎 사이로 작은 발자국이 총총.',
      types: ['grass', 'normal', 'bug'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [2, 9], unlock: 1, deco: 133, icon: '🌿', bg: 'assets/field-meadow.webp'
    },
    {
      id: 'lake', name: '물가의 호수', desc: '잔물결 위로 반짝이는 비늘. 물안개가 발목을 감싼다.',
      types: ['water', 'ice'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [5, 15], unlock: 1, deco: 54, icon: '💧', bg: 'assets/field-lake.webp'
    },
    {
      id: 'cave', name: '고요한 동굴', desc: '물방울 소리뿐인 어둠. 바위 틈에서 금속성 울림이.',
      types: ['rock', 'ground', 'steel'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [8, 20], unlock: 5, deco: 95, icon: '⛰️', bg: 'assets/field-cave.webp'
    },
    {
      id: 'volcano', name: '불꽃 화산', desc: '지면이 숨 쉬듯 뜨겁다. 용암 위로 날개 그림자.',
      types: ['fire', 'dragon'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [14, 30], unlock: 10, deco: 6, icon: '🔥', bg: 'assets/field-volcano.webp'
    },
    {
      id: 'plant', name: '뇌전 발전소', desc: '끊임없이 지직거리는 코일. 털이 곤두선다.',
      types: ['electric', 'steel'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [16, 32], unlock: 14, deco: 26, icon: '⚡', bg: 'assets/field-plant.webp'
    },
    {
      id: 'nightforest', name: '밤의 숲', desc: '달빛이 스며든 숲. 낮은 웃음소리가 들려온다.',
      types: ['ghost', 'dark', 'poison', 'fairy'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [20, 36], unlock: 18, deco: 94, icon: '🌙', bg: 'assets/field-nightforest.webp', night: true
    },
    {
      id: 'sky', name: '성도의 하늘', desc: '구름 위를 걷는 길. 바람이 등을 민다.',
      types: ['flying', 'fighting', 'psychic'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [28, 44], unlock: 24, deco: 149, icon: '☁️', bg: 'assets/field-sky.webp'
    },
    {
      id: 'ruins', name: '전설의 유적', desc: '오래된 문양이 빛난다. 아주 드물게 전설이 깨어난다.',
      types: ['psychic', 'dragon', 'fairy', 'rock'], gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      lv: [34, 50], unlock: 30, deco: 384, icon: '✨', bg: 'assets/field-ruins.webp',
      legend: true, legendChance: 0.035
    },
    /* ---- 5차 패치: 고레벨 · 전 세대 · 전 속성 랜덤 탐험지 3곳 ---- */
    {
      id: 'rift', name: '차원의 균열', desc: '공간이 비틀린 틈. 모든 시대의 포켓몬이 스쳐 지나간다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [50, 70], unlock: 36, deco: 483, icon: '🌀', bg: 'assets/field-ruins.webp',
      legend: true, legendChance: 0.05, tier: 1, tone: '#a78bfa'
    },
    {
      id: 'nebula', name: '성계의 심연', desc: '별이 꺼진 자리. 신화 속 이름들이 어른거린다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [70, 90], unlock: 52, deco: 800, icon: '🌌', bg: 'assets/field-nightforest.webp',
      legend: true, legendChance: 0.10, tier: 2, tone: '#6f8cff'
    },
    {
      id: 'origin', name: '창세의 정점', desc: '모든 것이 시작된 정상. 창조의 숨결이 아직 남아 있다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [90, 100], unlock: 70, deco: 890, icon: '👑', bg: 'assets/field-sky.webp',
      legend: true, legendChance: 0.18, tier: 3, tone: '#ffd76a'
    },
    /* ---- 17차 패치: Lv.200 시대 — 최고 난이도 다음으로 이어지는 탐험지 3곳 ----
       · 야생 레벨이 단계별로 올라가고, 그만큼 경험치(레벨 비례)도 함께 커진다.
       · 전설·환상 등장 확률도 18% → 22% → 26% → 30% 로 조금씩 높아진다.
       19차 패치(v1.0.25) — 보상은 아래 reward 표대로 '창세의 정점'에서 몇 %만 올린 고정치.
         (야생 레벨이 높다는 이유로 코인·경험치가 2배씩 뛰지 않게 한다)
         reward = 승리/포획 코인 · 승리/포획 경험치(평균 종족 경험치 기준)
         · 창세의 정점 기준값: 코인 122/155 · 경험치 1,806/1,609
         · TSSR 등급 아이템은 탐험 보상에서 나오지 않는다 */
    {
      id: 'abyss', name: '심연의 회랑', desc: '빛이 닿지 않는 깊이. 발밑에서 오래된 심장이 뛴다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [115, 140], unlock: 100, deco: 487, icon: '🕳️', bg: 'assets/field-cave.webp',
      legend: true, legendChance: 0.22, tier: 4, tone: '#7f6bff',
      reward: { coins: 128, catchCoins: 163, exp: 1950, catchExp: 1740 }
    },
    {
      id: 'zenith', name: '초월의 성좌', desc: '별자리가 손에 닿는 높이. 시간이 느리게 흐른다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [145, 175], unlock: 125, deco: 384, icon: '🌠', bg: 'assets/field-sky.webp',
      legend: true, legendChance: 0.26, tier: 5, tone: '#5fd7ff',
      reward: { coins: 134, catchCoins: 170, exp: 2090, catchExp: 1870 }
    },
    {
      id: 'eternal', name: '영원의 왕좌', desc: '모든 길의 끝. 세계가 이 자리에서 숨을 고른다.',
      types: ALL_TYPES.slice(), gens: ALL_GENS.slice(), all: true,
      lv: [180, 200], unlock: 160, deco: 493, icon: '🌌', bg: 'assets/field-nightforest.webp',
      legend: true, legendChance: 0.30, tier: 6, tone: '#ffb347',
      reward: { coins: 140, catchCoins: 178, exp: 2240, catchExp: 2000 }
    }
  ];

  function buildPool(f) {
    const list = [];
    const legends = [];
    for (let id = 1; id <= MAX_ID; id++) {
      const m = Data.db.pokemon[String(id)];
      if (!m) continue;
      if (!f.gens.includes(m.gen)) continue;
      const hit = m.types.some(t => f.types.includes(t));
      if (!hit) continue;
      if (m.legend) { legends.push(m); continue; }
      if (f.all) {                        // 전 속성 탐험지: 유아급만 제외
        if (m.bst < 250) continue;
      } else if (m.bst < 200) continue;   // 유아급은 제외(너무 약함)
      list.push(m);
    }
    return { normal: list, legend: legends };
  }

  /** 필드에서 야생 1마리 선택 (레벨 포함) */
  function rollEncounter(field, rand) {
    rand = rand || Math.random;
    const pool = Data.pools[field.id];
    let arr = pool.normal;
    // 전설/환상 등장 확률 — 탐험지별로 단계적으로 높아진다 (유적 3.5% → 5% → 10% → 18%)
    const legendRate = field.legendChance === undefined ? (field.legend ? 0.035 : 0) : field.legendChance;
    if (legendRate > 0 && pool.legend.length && rand() < legendRate) arr = pool.legend;
    if (!arr.length) arr = Object.values(Data.db.pokemon).filter(m => !m.legend);
    // 강한 종일수록 희귀: bst 420 기준 지수 감쇠
    const weights = arr.map(m => Math.exp(-Math.max(0, m.bst - 400) / 95));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    let pick = arr[arr.length - 1];
    for (let i = 0; i < arr.length; i++) { r -= weights[i]; if (r <= 0) { pick = arr[i]; break; } }
    const [lo, hi] = field.lv;
    const level = Math.max(2, Math.round(lo + rand() * (hi - lo)));
    return { species: pick.id, level };
  }

  /* ---------------- 트레이너 / 체육관 ---------------- */
  /* 17차 패치 — 배틀 탭의 '연습 상대(TRAINERS)' 콘텐츠는 제거했다.
     (화면 카드·진입 경로·보상 풀까지 함께 정리 — 체육관 관장만 남는다)
     12차 이전 세이브의 cleared 기록(t_*)은 읽기만 하고 쓰지 않는다. */

  const GYMS = [
    { id: 'g_brock', name: '브록', gym: '회색시티 체육관', type: 'rock', emoji: '🪨', lv: 19,
      team: [{ id: 74, lv: 17 }, { id: 95, lv: 20 }], reward: { coins: 430, exp: 280, item: 'hard-stone', n: 1 } },
    { id: 'g_misty', name: '미스트', gym: '블루시티 체육관', type: 'water', emoji: '💧', lv: 25,
      team: [{ id: 120, lv: 23 }, { id: 121, lv: 26 }], reward: { coins: 560, exp: 360, item: 'water-stone', n: 1 } },
    { id: 'g_surge', name: '마티스', gym: '갈색시티 체육관', type: 'electric', emoji: '⚡', lv: 31,
      team: [{ id: 100, lv: 28 }, { id: 25, lv: 30 }, { id: 26, lv: 33 }], reward: { coins: 700, exp: 470, item: 'thunder-stone', n: 1 } },
    { id: 'g_erika', name: '에리카', gym: '무지개시티 체육관', type: 'grass', emoji: '🌸', lv: 37,
      team: [{ id: 71, lv: 34 }, { id: 45, lv: 36 }, { id: 103, lv: 38 }], reward: { coins: 830, exp: 570, item: 'leaf-stone', n: 1 } },
    { id: 'g_sabrina', name: '초련', gym: '노랑시티 체육관', type: 'psychic', emoji: '🔮', lv: 43,
      team: [{ id: 64, lv: 40 }, { id: 122, lv: 42 }, { id: 65, lv: 45 }], reward: { coins: 980, exp: 700, item: 'moon-stone', n: 1 } },
    { id: 'g_blaine', name: '강연', gym: '홍련섬 체육관', type: 'fire', emoji: '🔥', lv: 49,
      team: [{ id: 78, lv: 46 }, { id: 59, lv: 48 }, { id: 126, lv: 51 }], reward: { coins: 1200, exp: 850, item: 'fire-stone', n: 1 } },
    { id: 'g_giovanni', name: '비주기', gym: '상록시티 체육관', type: 'ground', emoji: '🕶️', lv: 55,
      team: [{ id: 111, lv: 52 }, { id: 51, lv: 54 }, { id: 112, lv: 57 }], reward: { coins: 1550, exp: 1080, item: 'link-cable', n: 1 } },
    { id: 'g_champion', name: '챔피언', gym: '석영 고원', type: 'dragon', emoji: '👑', lv: 115,
      /* 7차 패치 — 체육관 최고 난이도: 챔피언 파티를 Lv.109~115 로 상향 */
      team: [{ id: 130, lv: 109 }, { id: 149, lv: 111 }, { id: 6, lv: 113 }, { id: 3, lv: 115 }],
      reward: { coins: 2900, exp: 2000, item: 'sun-stone', n: 1 } },
    /* ---- 17차 패치: Lv.100~200 구간 최고 난이도 3개 (챔피언 다음) ----
       · party: 출전 인원 (기본 3) — 상대 팀과 내 파티가 함께 늘어난다
       · 17차 당시에는 보상 코인·경험치도 단계에 맞게 크게 올렸다. (19차에서 대폭 하향) */
    /* 19차 패치(v1.0.25) — 보상 대폭 하향: 코인은 4,000~5,000, 아이템은 경험치사탕 L 1개.
       TSSR 등급 아이템(이로치 캡슐·특훈 왕관 등)은 이 세 배틀의 보상 테이블에서 완전히 뺐다. */
    { id: 'g_rocket', name: '로켓단 두목', gym: '로켓단 비밀기지', type: 'poison', emoji: '🚀', lv: 134,
      party: 4,
      team: [{ id: 89, lv: 130 }, { id: 110, lv: 131 }, { id: 49, lv: 133 }, { id: 149, lv: 136 }],
      reward: { coins: 4000, exp: 7000, item: 'exp-candy-l', n: 1 } },
    { id: 'g_league', name: '사천왕', gym: '포켓몬 리그', type: 'fighting', emoji: '⚔️', lv: 165,
      party: 5,
      team: [{ id: 448, lv: 158 }, { id: 68, lv: 160 }, { id: 475, lv: 162 }, { id: 445, lv: 164 }, { id: 6, lv: 168 }],
      reward: { coins: 4500, exp: 18000, item: 'exp-candy-l', n: 1 } },
    { id: 'g_world', name: '세계 챔피언', gym: '월드 토너먼트', type: 'dragon', emoji: '🏆', lv: 196,
      party: 6,
      team: [{ id: 130, lv: 188 }, { id: 373, lv: 190 }, { id: 376, lv: 192 }, { id: 445, lv: 194 },
             { id: 149, lv: 196 }, { id: 384, lv: 198 }],
      reward: { coins: 5000, exp: 40000, item: 'exp-candy-l', n: 1 } }
  ];

  /* ---------------- 레이드 ---------------- */
  /*
    6차 패치 — 레이드 패스 정산
      · 패스 가격은 티어별로 고정: 1성 80 / 3성 300 / 5성 500
      · 승리 코인은 반드시 같은 티어 패스 가격보다 적다 → 패스를 사서 도는 레이드로
        코인을 무한히 복사할 수 없다 (State.buyRaidPass · raidFinish 의 클램프가 보증)
      · 무료 패스(1시간에 1회)는 어느 티어든 쓸 수 있으므로 수입은 여기서만 생긴다
    7차 패치 — 레이드 승리 코인 보상 삭제
      · 승리해도 코인은 주지 않는다(rewardCoins: 0). 경험치·사탕·별의모래·진화의돌·프리미어볼 포획 기회는 그대로.
  */
  const RAID = {
    SLOT_MS: 60 * 60 * 1000,     // 1시간마다 로테이션
    REROLL_COST: 10000,          // 전체 재갱신 비용
    /** 5성 보스 최소 종족값 합 (600족 이상만) */
    POOL_5_MIN_BST: 600,
    /** 14차 패치 — 3성 보스 최소 종족값 합 (1성은 그 아래 전부) */
    POOL_3_MIN_BST: 480,
    tiers: {
      1: {
        // 초반 파트너 "1마리"로 편하게 이기는 입문 티어 (스타팅·초반 인기 미진화)
        // 17차 패치 — Lv.200 시대: 상한 42 → 90. 내 레벨 -2 (Lv.100 넘으면 조금씩 -4)를 따른다
        label: '1성', stars: '★', party: 1, hpMul: 1.35, turnLimit: 15, rewardCoins: 0, rewardExp: 320,
        passCost: 80, shinyRate: 1 / 64, ivFloor: 10, premier: 5, lvBase: 6,
        lvStep: -2, lvStepGrow: -0.02, lvMin: 5, lvMax: 90,
        enemyDmg: 0.34, playerHpMul: 2.6
      },
      3: {
        // 3마리 파티로 도전하는 중급 티어
        // 17차 패치 — 상한 85 → 170. 내 파티 최고 레벨 +4 (Lv.100 넘으면 조금씩 +8)
        label: '3성', stars: '★★★', party: 3, hpMul: 3.6, turnLimit: 18, rewardCoins: 0, rewardExp: 900,
        passCost: 300, shinyRate: 1 / 32, ivFloor: 10, premier: 8, lvBase: 25, lvStep: 4,
        lvStepGrow: 0.04, lvMin: 18, lvMax: 170,
        /* 10차 패치 — 적이 PP 때문에 멈추지 않고 매 턴 공격하게 되어 0.74 → 0.62 로 낮춰
           기존의 '적당한 도전(승률 50~70%)' 난이도를 유지한다 */
        enemyDmg: 0.62, playerHpMul: 1.45
      },
      5: {
        // 5마리 총력전. 전설·환상·600족 (6차 패치 — 더 강력한 보스 · 난이도 상향)
        // 7차 패치 — 최고 난이도 상향: 보스 레벨 = 내 파티 최고 레벨 + 20
        // 17차 패치 — Lv.200 시대: 상한 130 → 250 · 레벨 보정도 Lv.100에서 +20,
        //   Lv.200에서 +40으로 서서히 커져 **상대 레벨 비율(1.2배)이 그대로 유지**된다.
        //   ★5 Lv.200 파티 시뮬레이션 승률 약 72% (7차와 같은 60~85% 구간).
        label: '5성', stars: '★★★★★', party: 5, hpMul: 12.0, turnLimit: 42, rewardCoins: 0, rewardExp: 2600,
        passCost: 500, shinyRate: 1 / 20, ivFloor: 10, premier: 10, lvBase: 46, lvStep: 20,
        lvStepGrow: 0.2, lvMin: 40, lvMax: 250,
        enemyDmg: 0.85, playerHpMul: 1.55
      }
    },
    /** 1성 레이드 보스 풀 — 스타팅과 초반 인기 포켓몬의 미진화형
        14차 패치: 1성은 이 목록이 아니라 **전 세대 종족값 480 미만 전체**로 자동 구성된다
        (이 목록은 도감에 종족값 정보가 없을 때만 쓰는 옛 폴백이다). */
    POOL_1: [1, 4, 7, 10, 13, 16, 19, 21, 23, 25, 27, 29, 32, 35, 37, 39, 41, 43,
             46, 52, 54, 58, 60, 63, 66, 69, 72, 74, 77, 79, 81, 84, 86, 92,
             95, 98, 100, 102, 104, 109, 111, 116, 118, 120, 129, 133]
  };

  /* ---------------- 11차 패치 — 2인 협동 레이드 규칙 ---------------- */
  /*  · 하루 3회 제한(자정 KST 초기화) · 클리어 보상은 '경험치'만 +
     10% 확률 TSSR 1종 · 포획 개체값 합계 135 이상(S~SSS 보장)
     · 2P 합류 시 coop_server.py 가 아래 duo 표를 써서 보스 Lv·체력·반격을 다시 계산한다.
       (서버 tools/coop_server.py 의 DUO 상수와 같은 값 — 둘 중 하나를 고치면 함께 고칠 것) */
  const COOP = {
    dailyLimit: 3,
    captureIvTotal: 135,        // state.js 등급 기준 S=132 · SSS=158 → 135 이상이면 최소 S
    tssrDrop: 0.10,             // 클리어 시 TSSR 1종 드롭 확률
    TSSR_ITEMS: ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'],
    exp: { 1: 420, 3: 980, 5: 2600 },
    duo: {
      hpMul: { 1: 2.45, 3: 2.55, 5: 2.75 },   // 1P 기준 체력 → 2인 체력 배율(보정 전 기본값)
      hpMulMin: 2.3, hpMulMax: 2.8,
      lvBonus: { 1: 4, 3: 8, 5: 16 },          // 두 사람 파티 평균 레벨에 더하는 보스 Lv 보정
      hitFrac: { 1: 0.50, 3: 0.65, 5: 0.80 }   // 보스 반격으로 잃는 체력 비율(자기 최대 HP 대비)
    }
  };

  /* ---------------- 12차 패치 — 2인 실시간 6vs6 대전(PvP) ----------------
     같은 Wi-Fi 의 두 폰이 4자리 코드로 방을 만들고, 각자 최대 6마리(1마리 이상)로 싸운다.
     · 배틀 스냅샷은 모두 Lv.100 · ★10강화로 고정하고, 종족값 차이는 평준화(압축) 보정으로 좁힌다.
     · 자동 버튼 없이 양쪽이 턴마다 기술/교체를 직접 고르고, 서버가 스피드 순서로 턴을 처리한다.
     · 정상 승패로 끝나면 양쪽 모두 1,000코인 + 각자 1% 확률로 TSSR 1종. 그 외 보상은 없다.
     (tools/coop_server.py 의 PVP 상수와 같은 값 — 둘 중 하나를 고치면 함께 고칠 것) */
  const PVP = {
    teamSize: 6,                 // 최대 6마리
    minTeam: 1,                  // 최소 1마리
    level: 100,                  // 배틀 스냅샷 고정 레벨
    enhance: 10,                 // 배틀 스냅샷 ★10강화 고정
    balCompress: 0.90,           // 종족값 평준화 — 0 = 그대로, 1 = 모두 같은 CP로 완전 평준화
    balMin: 0.60,                // 평준화 배율(능력치 전체에 곱하는 값) 하한
    balMax: 2.00,                //  … 상한
    coins: 1000,                 // 정상 종료 시 양쪽 모두에게 주는 코인
    tssrDrop: 0.01,              // 양쪽 각자 TSSR 드롭 확률 (1%)
    TSSR_ITEMS: ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'],
    maxLog: 40
  };

  /* ---------------- 메가 진화 ---------------- */
  /* 9차 패치 — 메가 진화 가능 종 → PokeAPI 폼 스프라이트 ID 목록.
     Pokémon Legends: Z-A 의 신규 메가(메가 라이츄 X/Y · 메가 망나뇽 · 메가 지가르데 …)와
     원시회귀(원시가이오가 · 원시그란돈)까지 모두 담았다. X/Y·Z 처럼 폼이 여러 개면
     발동할 때 그중 하나를 무작위로 고른다 (data/pokemon_db.json 의 mega 메타데이터와 동일한 표). */
  const MEGA_FORMS = {
    3: [10033],      // 이상해꽃
    6: [10034, 10035],   // 리자몽 X / Y
    9: [10036],      // 거북왕
    15: [10090],     // 독침붕
    18: [10073],     // 피죤투
    26: [10304, 10305],  // 라이츄 X / Y (Z-A)
    36: [10278],     // 픽시 (Z-A)
    65: [10037],     // 후딘
    71: [10279],     // 우츠보트 (Z-A)
    80: [10071],     // 야도란
    94: [10038],     // 팬텀
    115: [10039],    // 캥카
    121: [10280],    // 아쿠스타 (Z-A)
    127: [10040],    // 쁘사이저
    130: [10041],    // 갸라도스
    142: [10042],    // 프테라
    149: [10281],    // 망나뇽 (Z-A)
    150: [10043, 10044], // 뮤츠 X / Y
    154: [10282],    // 메가니움 (Z-A)
    160: [10283],    // 장크로다일 (Z-A)
    181: [10045],    // 전룡
    208: [10072],    // 강철톤
    212: [10046],    // 핫삼
    214: [10047],    // 헤라크로스
    227: [10284],    // 무장조 (Z-A)
    229: [10048],    // 헬가
    248: [10049],    // 마기라스
    254: [10065],    // 나무킹
    257: [10050],    // 번치코
    260: [10064],    // 대짱이
    282: [10051],    // 가디안
    302: [10066],    // 깜까미
    303: [10052],    // 입치트
    306: [10053],    // 보스로라
    308: [10054],    // 요가램
    310: [10055],    // 썬더볼트
    319: [10070],    // 샤크니아
    323: [10087],    // 폭타
    334: [10067],    // 파비코리
    354: [10056],    // 다크펫
    358: [10306],    // 치렁 (Z-A)
    359: [10057, 10307], // 앱솔 / 메가 앱솔 Z
    362: [10074],    // 얼음귀신
    373: [10089],    // 보만다
    376: [10076],    // 메타그로스
    380: [10062],    // 라티아스
    381: [10063],    // 라티오스
    382: [10077],    // 원시가이오가
    383: [10078],    // 원시그란돈
    384: [10079],    // 레쿠쟈
    398: [10308],    // 찌르호크 (Z-A)
    428: [10088],    // 이어롭
    445: [10058, 10309], // 한카리아스 / 메가 한카리아스 Z
    448: [10059, 10310], // 루카리오 / 메가 루카리오 Z
    460: [10060],    // 눈설왕
    475: [10068],    // 엘레이드
    478: [10285],    // 눈여아 (Z-A)
    485: [10311],    // 히드런 (Z-A)
    491: [10312],    // 다크라이 (Z-A)
    500: [10286],    // 염무왕 (Z-A)
    530: [10287],    // 몰드류 (Z-A)
    531: [10069],    // 다부니
    545: [10288],    // 펜드라 (Z-A)
    560: [10289],    // 곤율거니 (Z-A)
    604: [10290],    // 저리더프 (Z-A)
    609: [10291],    // 샹델라 (Z-A)
    623: [10313],    // 골루그 (Z-A)
    652: [10292],    // 브리가론 (Z-A)
    655: [10293],    // 마폭시 (Z-A)
    658: [10294],    // 개굴닌자 (Z-A)
    668: [10295],    // 화염레오 (Z-A)
    670: [10296],    // 플라엣테 (Z-A)
    678: [10314],    // 냐오닉스 (Z-A)
    687: [10297],    // 칼라마네로 (Z-A)
    689: [10298],    // 거북손데스 (Z-A)
    691: [10299],    // 드래캄 (Z-A)
    701: [10300],    // 루차불 (Z-A)
    718: [10301],    // 지가르데 (Z-A)
    719: [10075],    // 디안시
    740: [10315],    // 모단단게 (Z-A)
    768: [10316],    // 갑주무사 (Z-A)
    780: [10302],    // 할비롱 (Z-A)
    801: [10317],    // 마기아나 (Z-A)
    807: [10319],    // 제라오라 (Z-A)
    870: [10303],    // 대여르 (Z-A)
    952: [10320],    // 스코빌런 (Z-A)
    970: [10321],    // 킬라플로르 (Z-A)
    978: [10322],    // 싸리용 (Z-A)
    998: [10325]     // 드닐레이브 (Z-A)
  };
  /** 대표 폼 (기존 API 호환: Data.megaForm) */
  const MEGA = {};
  /** 두 번째 폼 (X/Y · Z) — 기존 API 호환: Data.megaAlt */
  const MEGA_ALT = {};
  Object.keys(MEGA_FORMS).forEach((id) => {
    const list = MEGA_FORMS[id];
    if (list[0]) MEGA[id] = list[0];
    if (list[1]) MEGA_ALT[id] = list[1];
  });

  const MEGA_BOOST = 1.35;   // 공격 · 방어 · 스피드 1.35배

  /* ---------------- 5차 패치: 메가 콜로세움 (하루 1회 특별전) ---------------- */
  /* 메가 진화한 포켓몬을 파티에 넣어야만 입장할 수 있는 최상위 특별전.
     매일 날짜 시드로 보스와 팀이 바뀌고, 승리 시 ★강화 재료·가챠 티켓·이상한사탕을 준다. */
  const COLOSSEUM = {
    name: '메가 콜로세움', icon: '🌀',
    /* 7차 패치 — 최고 난이도 상향 (Lv.100 풀파티 승률 60~85% 목표로 시뮬레이션)
       17차 패치 — Lv.200 시대: 보스 115 → 225 · 동행 105 → 215 (+30/+25 수준).
       ★5 Lv.200 파티 시뮬레이션 승률 약 83% 로 7차와 같은 난이도 감각 */
    bossLv: 225, minionLv: 215, hpMul: 6, minionHpMul: 1.5, turnLimit: 46,
    enemyDmg: 0.8, playerHpMul: 1.85, aiRandom: 0.06,
    /* 7차 패치 — 승리 시 낮은 확률(1.8%)로 TSSR 아이템 1종을 추가로 떨어뜨린다.
       포획 기회는 주지 않는 보상 전용 특별전 그대로. */
    tssrDrop: 0.018,
    /* 18차 패치 — TSSR 등급 신규 획득은 정확히 3종 (신화의 알 · 대단한 특훈 왕관 · 이로치 캡슐).
       마스터볼은 모든 획득 경로에서 빠졌고(기존 세이브의 볼은 그대로 사용 가능),
       빛나는 부적 · 초월 강화 코어도 기존 세이브 가방에서만 쓸 수 있다. */
    TSSR_ITEMS: ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'],
    /** 보스 후보 — 전설·환상 */
    BOSSES: [150, 249, 250, 382, 383, 384, 483, 484, 487, 493, 717, 800, 888, 890, 1007, 1024],
    /** 동행 후보 — 600족·강력 진화체 */
    MINIONS: [149, 143, 248, 373, 376, 445, 6, 130, 448, 635, 706, 887, 998],
    reward: {
      coins: 9000, exp: 7500, tickets: 3,
      items: [['rare-candy', 2], ['poke-candy', 10], ['stardust', 220], ['exp-candy-l', 2]]
    }
  };

  const BALLS = {
    'poke-ball':   { name: '몬스터볼', mult: 1.0, icon: '⚪', price: 120, desc: '기본 볼. 언제나 든든하다.' },
    'great-ball':  { name: '슈퍼볼',   mult: 1.6, icon: '🔵', price: 350, desc: '포획률 1.6배.' },
    'hyper-ball':  { name: '하이퍼볼', mult: 2.2, icon: '🟡', price: 800, desc: '포획률 2.2배.' },
    'premier-ball':{ name: '프리미어볼', mult: 1.4, icon: '⚪', price: 600, desc: '레이드 승리 기념 볼. 레이드에서만 쓸 수 있다.' },
    /* 18차 패치 — 마스터볼은 신규 획득 경로가 없다. 기존 세이브가 가진 볼은 그대로 던질 수 있게 정의만 남긴다. */
    'master-ball': { name: '마스터볼', mult: 255, icon: '🟣', price: 8000, desc: '어떤 포켓몬이든 거의 놓치지 않는 최강의 볼. (기존 세이브 전용 · 신규 획득 없음)' }
  };

  const SHOP = [
    { id: 'poke-ball', kind: 'ball', icon: '⚪', price: 120, desc: '기본 포획 볼' },
    { id: 'great-ball', kind: 'ball', icon: '🔵', price: 350, desc: '포획률 1.6배' },
    { id: 'hyper-ball', kind: 'ball', icon: '🟡', price: 800, desc: '포획률 2.2배' },
    { id: 'rare-candy', kind: 'grow', icon: '🍬', price: 1500, desc: '즉시 Lv.+1 · 파트너·박스 모두 사용 가능' },
    { id: 'exp-candy-s', kind: 'grow', icon: '🍭', price: 300, desc: '경험치 +600' },
    { id: 'exp-candy-m', kind: 'grow', icon: '🍫', price: 900, desc: '경험치 +2,400' },
    { id: 'exp-candy-l', kind: 'grow', icon: '🍰', price: 2400, desc: '경험치 +8,000' },
    { id: 'oran-berry', kind: 'berry', icon: '🍇', price: 80, desc: '포만감 +26 · 체력 +12' },
    { id: 'sitrus-berry', kind: 'berry', icon: '🍒', price: 220, desc: '포만감 +16 · 기분 +26' },
    { id: 'link-cable', kind: 'evo', icon: '🔗', price: 1800, desc: '통신진화를 위한 케이블' },
    { id: 'evo-candy', kind: 'evo', icon: '🍬', price: 2600, desc: '특수 조건 진화를 깨우는 사탕' }
  ];

  /* ---------------- 6차 패치 — 아이템 판매가 ---------------- */
  /* 가방에서 남는 아이템을 코인으로 되팔 때의 개당 가격. 0 · 없음 = 판매 불가
     10차 패치 — 판매가가 너무 높다는 피드백으로 기존 값의 1/10 로 내렸다.
       · 상점 구매가(SHOP · BALLS.price · SHOP_EVO_ITEMS)는 그대로 둔다.
       · 8차에서 이미 1/5 로 내린 알(egg-*) 판매가는 이번 하향에서 제외.
       · 10분의 1이 소수로 떨어지는 값은 반올림하고, 최소 1코인은 남긴다. */
  const SELL_PRICE = {
    'poke-ball': 6, 'great-ball': 18, 'hyper-ball': 40, 'premier-ball': 30,
    'oran-berry': 4, 'sitrus-berry': 11,
    'rare-candy': 90, 'exp-candy-s': 15, 'exp-candy-m': 45, 'exp-candy-l': 120,
    'poke-candy': 3, 'stardust': 1,
    'link-cable': 90, 'evo-candy': 130,
    /* 7차 패치 — 알 판매가 (등급별)  · 8차 패치 — 기존 금액의 정확히 1/5로 하향 (10차 제외)
       18차 패치 — 일반·레어 알 제거로 스페셜·신화의 알만 남는다. */
    'egg-special': 500, 'egg-mythic': 1200,
    'fire-stone': 60, 'water-stone': 60, 'thunder-stone': 60, 'leaf-stone': 60,
    'moon-stone': 60, 'sun-stone': 60, 'shiny-stone': 60, 'dusk-stone': 60,
    'dawn-stone': 60, 'ice-stone': 60, 'hard-stone': 60, 'oval-stone': 60
  };
  /** 개당 판매가 (0이면 팔 수 없다) */
  function sellPrice(id) {
    if (!id) return 0;
    if (SELL_PRICE[id] !== undefined) return SELL_PRICE[id];
    if (EVO_STONES.indexOf(id) >= 0) return 60;
    return 0;
  }

  /* ---------------- 6차 패치 — 전설 · 환상 구분 ---------------- */
  /** 환상(신화) 포켓몬 도감번호 — 도감·박스에서 '환상' 배지로 구분한다 */
  const MYTH_IDS = [151, 251, 385, 386, 489, 490, 491, 492, 493, 494, 647, 648, 649, 719, 720, 721,
    801, 802, 807, 808, 809, 893, 1025];
  /** 'myth' | 'legend' | '' */
  function legendKind(id) {
    const n = Number(id) || 0;
    const m = Data.db && Data.db.pokemon ? Data.db.pokemon[String(n)] : null;
    if (MYTH_IDS.indexOf(n) >= 0) return 'myth';
    if (m && m.legend) return 'legend';
    return '';
  }

  const EVO_STONES = [
    'fire-stone', 'water-stone', 'thunder-stone', 'leaf-stone', 'moon-stone', 'sun-stone',
    'shiny-stone', 'dusk-stone', 'dawn-stone', 'ice-stone', 'hard-stone', 'oval-stone'
  ];

  /** 상점에서 실제로 살 수 있는 진화 아이템 (진화의돌 12종 + SHOP 의 evo 아이템) */
  const SHOP_EVO_ITEMS = SHOP.filter(x => x.kind === 'evo').map(x => x.id).concat(EVO_STONES);
  function isShopEvoItem(id) { return SHOP_EVO_ITEMS.indexOf(id) >= 0; }

  /**
   * 진화에 필요한 아이템 id.
   *  · 레벨업 진화 = ''
   *  · 통신교환 = 연결의끈
   *  · 상점에서 파는 돌/아이템 = 그 아이템
   *  · 상점에 없는 특수 아이템(armor·pot·apple 등)과 그 밖의 특수 진화 = 특수진화사탕(evo-candy)
   */
  function evoItemOf(e) {
    if (!e) return '';
    if (e.tr === 'level-up') return '';
    if (e.tr === 'trade') return 'link-cable';
    if (e.tr === 'use-item') {
      const it = e.item || '';
      return (it && isShopEvoItem(it)) ? it : 'evo-candy';
    }
    return 'evo-candy';
  }

  function shopPrice(id) {
    const s = SHOP.find(x => x.id === id);
    if (s) return s.price;
    return 1200; // 진화의돌 공통가
  }

  /** 진화 조건을 사람이 읽는 문장으로 */
  function evoText(e) {
    const parts = [];
    if (e.tr === 'use-item') {
      const it = evoItemOf(e);
      parts.push(`${it === 'evo-candy' ? '특수진화사탕' : (e.itemKo || Data.itemName(e.item))} 사용`);
    }
    if (e.tr === 'trade') parts.push(e.with ? `${Data.name(e.with)}과 통신교환` : '통신교환');
    if (e.lv) parts.push(`Lv.${e.lv}`);
    if (e.fr) parts.push(`친밀도 ${e.fr > 100 ? Math.min(95, Math.round((e.fr / 255) * 100)) : e.fr}`);
    if (e.time === 'day') parts.push('낮');
    if (e.time === 'night') parts.push('밤');
    if (e.moveType) parts.push(`${PType.ko(e.moveType)} 기술 습득`);
    if (e.phys) parts.push('공격/방어 관계');
    if (e.party) parts.push(`${Data.name(e.party)} 함께`);
    if (e.partyType) parts.push(`${PType.ko(e.partyType)} 타입 함께`);
    if (e.rain) parts.push('비 오는 날');
    if (e.flip) parts.push('기기를 뒤집어서');
    if (!parts.length) parts.push('특수 조건');
    return parts.join(' · ');
  }

  global.Data = Data;
  global.GameData = {
    MAX_ID, STARTERS, ALL_TYPES, ALL_GENS, FIELDS, GYMS, RAID, BALLS, SHOP, EVO_STONES, MEGA, MEGA_ALT, MEGA_FORMS, MEGA_BOOST,
    CANDY, CARE, ITEM_NAMES, SHOP_EVO_ITEMS, COLOSSEUM, MYTH_IDS, SELL_PRICE, TSSR, TSSR_IDS, COOP, PVP,
    rollEncounter, shopPrice, evoText, evoItemOf, isShopEvoItem, sellPrice, legendKind
  };
})(window);
