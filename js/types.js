/* ==========================================================================
   types.js — 18타입 상성 · 색상 · 한글명
   ========================================================================== */
(function (global) {
  'use strict';

  const TYPE_KO = {
    normal: '노말', fire: '불꽃', water: '물', electric: '전기', grass: '풀', ice: '얼음',
    fighting: '격투', poison: '독', ground: '땅', flying: '비행', psychic: '에스퍼',
    bug: '벌레', rock: '바위', ghost: '고스트', dragon: '드래곤', dark: '악', steel: '강철',
    fairy: '페어리'
  };

  // 모던 UI용 파스텔 네온 팔레트
  const TYPE_COLOR = {
    normal: '#b8bfd0', fire: '#ff7a45', water: '#4aa8ff', electric: '#ffd23f', grass: '#4fd47d',
    ice: '#7fe6dd', fighting: '#f0613f', poison: '#b96ae0', ground: '#d9a24a', flying: '#8fb8f5',
    psychic: '#fb6e9b', bug: '#a8c93a', rock: '#c9b071', ghost: '#8a7ae0', dragon: '#4a6cf0',
    dark: '#7a6a86', steel: '#8fb0bd', fairy: '#f490dc'
  };

  // 공격 타입 → 방어 타입 배율 (1은 생략)
  const CHART = {
    normal:   { rock: .5, ghost: 0, steel: .5 },
    fire:     { fire: .5, water: .5, grass: 2, ice: 2, bug: 2, rock: .5, dragon: .5, steel: 2 },
    water:    { fire: 2, water: .5, grass: .5, ground: 2, rock: 2, dragon: .5 },
    electric: { water: 2, electric: .5, grass: .5, ground: 0, flying: 2, dragon: .5 },
    grass:    { fire: .5, water: 2, grass: .5, poison: .5, ground: 2, flying: .5, bug: .5, rock: 2, dragon: .5, steel: .5 },
    ice:      { fire: .5, water: .5, grass: 2, ice: .5, ground: 2, flying: 2, dragon: 2, steel: .5 },
    fighting: { normal: 2, ice: 2, poison: .5, flying: .5, psychic: .5, bug: .5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: .5 },
    poison:   { grass: 2, poison: .5, ground: .5, rock: .5, ghost: .5, steel: 0, fairy: 2 },
    ground:   { fire: 2, electric: 2, grass: .5, poison: 2, flying: 0, bug: .5, rock: 2, steel: 2 },
    flying:   { electric: .5, grass: 2, fighting: 2, bug: 2, rock: .5, steel: .5 },
    psychic:  { fighting: 2, poison: 2, psychic: .5, dark: 0, steel: .5 },
    bug:      { fire: .5, grass: 2, fighting: .5, poison: .5, flying: .5, psychic: 2, ghost: .5, dark: 2, steel: .5, fairy: .5 },
    rock:     { fire: 2, ice: 2, fighting: .5, ground: .5, flying: 2, bug: 2, steel: .5 },
    ghost:    { normal: 0, psychic: 2, ghost: 2, dark: .5 },
    dragon:   { dragon: 2, steel: .5, fairy: 0 },
    dark:     { fighting: .5, psychic: 2, ghost: 2, dark: .5, fairy: .5 },
    steel:    { fire: .5, water: .5, electric: .5, ice: 2, rock: 2, steel: .5, fairy: 2 },
    fairy:    { fire: .5, fighting: 2, poison: .5, dragon: 2, dark: 2, steel: .5 }
  };

  function multiplier(atkType, defType) {
    const row = CHART[atkType];
    if (!row) return 1;
    return row[defType] === undefined ? 1 : row[defType];
  }

  /** 공격 타입 vs 방어 타입 배열(1~2개)의 최종 배율 */
  function effectiveness(atkType, defTypes) {
    let m = 1;
    for (const t of defTypes) m *= multiplier(atkType, t);
    return m;
  }

  function effLabel(m) {
    if (m === 0) return '효과 없음';
    if (m >= 2) return '효과가 굉장했다!';
    if (m > 1) return '효과가 조금 좋았다';
    if (m < 1) return '효과가 별로인 듯하다…';
    return '';
  }

  /** 배율을 표시용 문자열로 (2 → '2×', 0.5 → '0.5×', 0 → '×') */
  function multText(m) {
    if (m === 0) return '×';
    const v = Math.round(m * 100) / 100;
    return (Number.isInteger(v) ? String(v) : String(v)) + '×';
  }

  /**
   * 기술 버튼 상성 배지 정보
   *  - super  : m >= 2  (효과 굉장! 2× / 4×)
   *  - normal : m === 1 (기본 스타일, 배지 없음)
   *  - weak   : 0 < m < 1 (별로 0.5× / 0.25×)
   *  - none   : m === 0 (무효 ×)
   */
  function effBadge(m) {
    if (m === 0) return { key: 'none', label: '무효', mult: 0, multText: '×', title: '효과가 없다' };
    if (m > 1) return { key: 'super', label: '효과 굉장!', mult: m, multText: multText(m), title: '효과가 굉장했다!' };
    if (m < 1) return { key: 'weak', label: '별로', mult: m, multText: multText(m), title: '효과가 별로인 듯하다…' };
    return { key: 'normal', label: '보통', mult: 1, multText: '1×', title: '' };
  }

  function ko(t) { return TYPE_KO[t] || t; }
  function color(t) { return TYPE_COLOR[t] || '#8b93ab'; }

  /** CSS 그라디언트용 rgba */
  function rgba(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /** 필드/카드 배경용 2색 그라디언트 */
  function gradient(types) {
    const c1 = color(types[0]);
    const c2 = color(types[1] || types[0]);
    return `linear-gradient(120deg, ${rgba(c1, .55)}, ${rgba(c2, .28)} 55%, rgba(10,12,22,.55))`;
  }

  global.PType = { TYPE_KO, TYPE_COLOR, CHART, multiplier, effectiveness, effLabel, effBadge, multText, ko, color, rgba, gradient };
})(window);
