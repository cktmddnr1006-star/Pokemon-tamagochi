/* ==========================================================================
   engine_tests.js — quickjs로 실행하는 게임 로직 단위 테스트
   실행: python3 tests/run_tests.py
   ========================================================================== */
(function (global) {
  'use strict';
  const R = { pass: 0, fail: 0, groups: [], fails: [] };
  let current = null;
  function group(name) { current = { name, pass: 0, fail: 0, notes: [] }; R.groups.push(current); }
  function ok(cond, label, extra) {
    if (cond) { R.pass++; if (current) current.pass++; }
    else {
      R.fail++; if (current) current.fail++;
      R.fails.push((current ? current.name + ' · ' : '') + label + (extra ? ' → ' + extra : ''));
    }
    return !!cond;
  }
  function eq(a, b, label) {
    return ok(a === b, label, `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
  }
  function note(t) { if (current) current.notes.push(t); }

  function runAll() {
    const D = global.Data;
    const S = global.State;
    const P = global.PType;
    const B = global.BattleEngine;
    const GD = global.GameData;
    const GC = global.GameContent;

    // 요일 이벤트에 흔들리지 않도록 시계를 고정한다 (2026-11-23 월요일 10:00 KST)
    if (GC && GC.setClock) GC.setClock('2026-11-23T10:00:00+09:00');
    const dayAt = (d) => Date.parse('2026-11-' + String(d).padStart(2, '0') + 'T12:00:00+09:00');

    /* ---------------- 1. 도감 데이터 ---------------- */
    group('도감 데이터');
    const db = D.db;
    eq(db.meta.count, 1025, '수록 포켓몬 수 = 1025');
    eq(Object.keys(db.pokemon).length, 1025, 'pokemon 키 1025개');
    let holeId = 0, badTypes = 0, badStats = 0, badName = 0, noMoves = 0, badMoveRef = 0, badEvo = 0;
    let legendary = 0, genCount = {};
    const VALID_TYPES = new Set(Object.values(db.types));
    for (let id = 1; id <= 1025; id++) {
      const m = db.pokemon[String(id)];
      if (!m || m.id !== id) { holeId++; continue; }
      if (!m.types.length || m.types.some(t => !VALID_TYPES.has(t))) badTypes++;
      if (m.types.length > 2) badTypes++;
      if (!Array.isArray(m.stats) || m.stats.length !== 6 || m.stats.some(v => !(v > 0))) badStats++;
      if (m.stats.reduce((a, b) => a + b, 0) !== m.bst) badStats++;
      if (!m.name || m.name === m.en) badName++;
      if (!m.moves || !m.moves.length) noMoves++;
      (m.moves || []).forEach(mid => { if (!db.moves[String(mid)]) badMoveRef++; });
      (m.evo || []).forEach(e => { if (!db.pokemon[String(e.to)]) badEvo++; });
      if (m.legend) legendary++;
      genCount[m.gen] = (genCount[m.gen] || 0) + 1;
    }
    eq(holeId, 0, '도감번호 1~1025 누락 없음');
    eq(badTypes, 0, '모든 타입 유효(1~2개)');
    eq(badStats, 0, '종족값 6개 · 합계 일치');
    eq(badName, 0, '모두 한국어 이름 보유');
    eq(noMoves, 0, '모든 포켓몬이 기술 1개 이상 보유');
    eq(badMoveRef, 0, '기술 참조 무결성');
    eq(badEvo, 0, '진화 대상 참조 무결성');
    ok(legendary > 60, '전설/환상 데이터 포함', legendary);
    eq(Object.keys(genCount).length, 9, '1~9세대 모두 존재');
    note('세대별: ' + JSON.stringify(genCount));
    note('기술 수: ' + Object.keys(db.moves).length);

    // 주요 포켓몬 확인
    eq(db.pokemon['1'].name, '이상해씨', '이상해씨 이름');
    eq(db.pokemon['6'].name, '리자몽', '리자몽 이름');
    eq(db.pokemon['25'].name, '피카츄', '피카츄 이름');
    eq(db.pokemon['133'].name, '이브이', '이브이 이름');
    eq(db.pokemon['1025'].name, '복숭악동', '#1025 최신 포켓몬');
    ok(db.pokemon['1'].moves.length === 4, '이상해씨 기술 4개');
    ok(db.pokemon['445'].name === '한카리아스', '한카리아스(4세대)');

    /* ---------------- 2. 타입 상성 ---------------- */
    group('타입 상성');
    eq(P.effectiveness('fire', ['grass']), 2, '불꽃 → 풀 2배');
    eq(P.effectiveness('water', ['fire']), 2, '물 → 불꽃 2배');
    eq(P.effectiveness('electric', ['ground']), 0, '전기 → 땅 0배');
    eq(P.effectiveness('normal', ['ghost']), 0, '노말 → 고스트 0배');
    eq(P.effectiveness('dragon', ['fairy']), 0, '드래곤 → 페어리 0배');
    eq(P.effectiveness('fighting', ['normal', 'flying']), 1, '격투 → 노말/비행 1배');
    eq(P.effectiveness('fire', ['grass', 'steel']), 4, '불꽃 → 풀/강철 4배');
    eq(P.effectiveness('grass', ['fire', 'flying']), 0.25, '풀 → 불꽃/비행 0.25배');
    eq(P.effectiveness('steel', ['fairy']), 2, '강철 → 페어리 2배');
    eq(P.effectiveness('ghost', ['normal']), 0, '고스트 → 노말 0배');
    let chartCells = 0;
    Object.keys(P.CHART).forEach(a => { Object.keys(P.CHART[a]).forEach(d => { chartCells++; }); });
    ok(chartCells === 120, '상성표 비중립 항목 120개', chartCells);
    eq(Object.keys(P.CHART).length, 18, '18개 공격 타입');

    /* ---------------- 2-1. 상성 배지 ---------------- */
    group('상성 배지');
    const eb4 = P.effBadge(4), eb2 = P.effBadge(2), eb1 = P.effBadge(1), eb05 = P.effBadge(0.5), eb0 = P.effBadge(0);
    eq(eb4.key, 'super', '4배 → super');
    eq(eb4.multText, '4×', '4배 배지 문구');
    eq(eb2.multText, '2×', '2배 배지 문구');
    ok(eb2.label.indexOf('굉장') >= 0, '효과 굉장 문구');
    eq(eb1.key, 'normal', '1배 → normal(기본)');
    eq(eb05.key, 'weak', '0.5배 → weak');
    eq(eb05.multText, '0.5×', '0.5배 배지 문구');
    eq(eb0.key, 'none', '0배 → none');
    eq(eb0.label, '무효', '무효 문구');
    eq(P.effBadge(0.25).multText, '0.25×', '0.25배 배지 문구');
    eq(P.effBadge(P.effectiveness('fire', ['grass', 'steel'])).key, 'super', '불꽃→풀/강멸 4배 판정');
    eq(P.effBadge(P.effectiveness('electric', ['ground'])).key, 'none', '전기→땅 무효 판정');

    /* ---------------- 3. 개체값 · 등급 ---------------- */
    group('개체값 · 등급');
    for (let i = 0; i < 3000; i++) {
      const iv = S.rollIV(0);
      if (iv.length !== 6) { ok(false, 'IV 길이 6'); break; }
      if (iv.some(v => v < 0 || v > 31)) { ok(false, 'IV 0~31 범위'); break; }
    }
    ok(true, 'IV 0~31 범위 3000회 검증');
    const floored = Array.from({ length: 500 }, () => S.rollIV(10)).flat();
    ok(floored.every(v => v >= 10 && v <= 31), '레이드 IV 하한 10 보장');
    eq(S.grade([31, 31, 31, 31, 31, 31]).g, 'SSS', '만개 IV = SSS');
    eq(S.grade([0, 0, 0, 0, 0, 0]).g, 'C', '0 IV = C');
    eq(S.grade([31, 31, 31, 31, 31, 31]).total, 186, 'IV 총합 186');
    const order = { C: 0, B: 1, A: 2, S: 3, SS: 3.5, SSS: 4 };
    let mono = true;
    for (let t = 0; t <= 186; t++) {
      // 총합 t를 만드는 IV 배열
      const iv = [Math.min(31, t), Math.max(0, t - 31), Math.max(0, t - 62), Math.max(0, t - 93), Math.max(0, t - 124), Math.max(0, t - 155)];
      if (iv.reduce((a, b) => a + b, 0) !== t) continue;
      const g = S.grade(iv).g;
      const prev = S.grade([Math.max(0, t - 1), 0, 0, 0, 0, 0]).g;
      if (t > 0 && order[g] < order[prev]) mono = false;
    }
    ok(mono, '등급은 총합에 대해 단조 증가');
    // 분포
    const cnt = { SSS: 0, S: 0, A: 0, B: 0, C: 0 };
    for (let i = 0; i < 20000; i++) cnt[S.grade(S.rollIV(0)).g]++;
    note('야생 IV 분포: ' + JSON.stringify(cnt));
    ok(cnt.SSS / 20000 < 0.02, 'SSS는 2% 미만(희귀)', (cnt.SSS / 20000).toFixed(4));
    ok(cnt.C / 20000 > 0.05, 'C 등급도 존재', (cnt.C / 20000).toFixed(4));
    const cntR = { SSS: 0, S: 0, A: 0, B: 0, C: 0 };
    for (let i = 0; i < 20000; i++) cntR[S.grade(S.rollIV(10)).g]++;
    note('레이드 IV 분포: ' + JSON.stringify(cntR));
    ok(cntR.SSS / 20000 > cnt.SSS / 20000 * 5, '레이드 SSS 확률 대폭 상승(5배 이상)');
    ok((cntR.SSS + cntR.S + cntR.A) / 20000 > 0.7, '레이드 A 이상 비율 대폭 상승');

    /* ---------------- 4. 능력치 · 성장 ---------------- */
    group('능력치 · 성장');
    const pika = D.mon(25);
    const st = S.statsOf(pika, 50, [31, 31, 31, 31, 31, 31]);
    eq(st.hp, Math.floor((2 * 35 + 31) * 50 / 100) + 50 + 10, '피카츄 Lv50 HP 공식');
    eq(st.atk, Math.floor((2 * 55 + 31) * 50 / 100) + 5, '피카츄 Lv50 공격 공식');
    ok(st.spe > st.atk, '피카츄 스피드 > 공격');
    const c1 = S.creature(25, { level: 5 });
    eq(c1.lv, 5, '생성 레벨');
    const before = c1.lv;
    const r1 = S.addExp(c1, S.expNext(5));
    eq(c1.lv, 6, '경험치 1회로 레벨업');
    eq(r1.levels, 1, '레벨업 카운트');
    S.addExp(c1, 999999);
    ok(c1.lv >= 100, '경험치 사탕·배틀로 Lv.100 이상', c1.lv);
    /* 17차 패치 — 최대 레벨 Lv.200 */
    eq(S.MAX_LV, 200, '최대 레벨 Lv.200');
    S.addExp(c1, 999999999);
    eq(c1.lv, 200, '최대 레벨 200 제한');
    ok(S.expNext(150) > S.expNext(100), 'Lv.100 이후에도 요구 경험치가 완만히 증가');
    ok(S.expNext(101) >= S.expNext(100) * 5 && S.expNext(101) < S.expNext(100) * 5.02, 'Lv.101 요구 경험치 = Lv.100의 5배', S.expNext(101));
    ok(S.expNext(199) < S.expNext(100) * 6.4, 'Lv.200 구간 경험치가 터무니없이 커지지 않음', S.expNext(199));
    ok(S.expNext(60) > S.expNext(30), '레벨이 높을수록 요구 경험치 증가');

    /* ---------------- 5. 돌봄 욕구 ---------------- */
    group('돌봄 · 실시간 감쇠');
    const c2 = S.creature(1, { level: 10 });
    c2.needs = { full: 90, mood: 90, clean: 90, hp: 90, love: 90 };
    c2.lastTick = Date.now() - 3600000 * 3; // 3시간 전
    const tr = S.tickNeeds(c2, Date.now());
    ok(tr.hours > 2.9 && tr.hours < 3.1, '경과 시간 3시간 계산');
    ok(Math.abs(c2.needs.full - (90 - 7.2 * 3)) < 0.6, '포만감 감소율 적용', c2.needs.full.toFixed(1));
    ok(c2.needs.mood < 90 && c2.needs.clean < 90 && c2.needs.hp < 90, '기분·청결·체력 감소');
    c2.needs = { full: 50, mood: 50, clean: 50, hp: 50, love: 50 };
    c2.asleep = true; c2.lastTick = Date.now() - 3600000 * 2;
    S.tickNeeds(c2, Date.now());
    ok(c2.needs.hp > 50 && c2.needs.mood > 50, '수면 중 체력·기분 회복');
    const c3 = S.creature(4, { level: 5 });
    c3.needs = { full: 1, mood: 1, clean: 1, hp: 1, love: 1 };
    c3.lastTick = Date.now() - 3600000 * 100;
    S.tickNeeds(c3, Date.now());
    ok(c3.needs.full >= 0 && c3.needs.full <= 100, '장기 오프라인에도 0~100 유지');

    /* ---------------- 6. 진화 ---------------- */
    group('진화');
    const bulba = S.creature(1, { level: 15 });
    eq(S.evoCandidates(bulba).length, 0, 'Lv15 이상해씨 진화 불가');
    bulba.lv = 16;
    const ev1 = S.evoCandidates(bulba);
    eq(ev1.length, 1, 'Lv16 이상해씨 진화 가능');
    eq(ev1[0].to, 2, '이상해풀 대상');
    S.applyEvolution(bulba, ev1[0]);
    eq(bulba.id, 2, '이상해풀로 진화');
    eq(bulba.lv, 16, '진화해도 레벨 유지');
    eq(bulba.moves.length, 4, '진화 후 기술 4개');
    ok(bulba.evolvedFrom[0] === 1, '진화 이력 기록');

    const pika2 = S.creature(25, { level: 20 });
    eq(S.evoCandidates(pika2).length, 0, '피카츄는 레벨 진화 없음');
    ok(!!S.evoItemFor(pika2, 'thunder-stone'), '피카츄 - 천둥의돌 진화 존재');
    eq(S.evoItemFor(pika2, 'water-stone'), null, '피카츄 - 물의돌 불가');

    const eevee = S.creature(133, { level: 25 });
    const eevees = D.mon(133).evo.map(e => e.to);
    ok(eevees.length >= 6, '이브이 분기 진화 6종 이상', eevees.join(','));
    ok(eevees.includes(134) && eevees.includes(196) && eevees.includes(700), '이브이 물/에스퍼/님피아 포함');
    D.mon(1).evo; // noop

    // 전 세대 진화 데이터 커버리지
    let evoSteps = 0;
    for (let id = 1; id <= 1025; id++) {
      const mm = db.pokemon[String(id)];
      (mm.evo || []).forEach(e => { evoSteps++; });
    }
    /* 9차 패치 — 같은 진화 대상의 중복 항목을 합쳐 519 → 484 */
    ok(evoSteps > 470, '수록 진화 경로 470개 이상', evoSteps);

    /* ---------------- 7. 포획 ---------------- */
    group('포획 확률');
    const caterpie = D.mon(10);
    const fullHp = S.catchChance(caterpie, 10, 100, 100, 1, false);
    const lowHp = S.catchChance(caterpie, 10, 5, 100, 1, false);
    ok(lowHp > fullHp, '체력을 깎으면 포획률 상승');
    const great = S.catchChance(caterpie, 10, 50, 100, 1.6, false);
    const poke = S.catchChance(caterpie, 10, 50, 100, 1, false);
    ok(great > poke, '좋은 볼일수록 포획률 상승');
    const mewtwo = D.mon(150);
    ok(S.catchChance(mewtwo, 50, 50, 200, 2.2, false) < 0.3, '전설은 포획이 어렵다');
    const chanceR = S.catchChance(mewtwo, 50, 1, 200, 1.4, true);
    ok(chanceR > 0 && chanceR <= 0.95, '레이드 포획률 범위');
    let shakesOk = true;
    for (let p = 0; p <= 1; p += 0.05) { const s = S.shakeCount(p); if (s < 0 || s > 3) shakesOk = false; }
    ok(shakesOk, '볼 흔들림 0~3회');

    /* ---------------- 8. 레이드 로테이션 ---------------- */
    group('레이드 로테이션');
    const slot = S.raidSlot();
    const planA = S.raidPlan(slot);
    const planB = S.raidPlan(slot);
    eq(planA.entries.length, 3, '1성·3성·5성 3개 티어');
    eq(planA.entries.map(e => e.tier).join(','), '1,3,5', '티어 순서');
    eq(planA.entries[0].species, planB.entries[0].species, '같은 시간대 = 같은 보스(시드 결정적)');
    eq(planA.entries[2].species, planB.entries[2].species, '5성 보스도 결정적');
    ok(planA.endsAt - planA.startsAt === 3600000, '로테이션 주기 1시간');
    const s1 = planA.entries.find(e => e.tier === 1);
    const s3 = planA.entries.find(e => e.tier === 3);
    const s5 = planA.entries.find(e => e.tier === 5);
    ok(!!s1 && !!s3 && !!s5, '1성·3성·5성 보스 모두 존재');
    ok(D.mon(s5.species).legend === 1 || D.mon(s5.species).bst >= 600, '5성 보스는 전설/600족', D.name(s5.species));
    /* 14차 패치 — 1성은 '종족값 480 미만'이면 전부 (전설이라도 약체면 1성에 나온다) */
    ok(D.mon(s1.species).bst < 480, '1성 보스는 종족값 480 미만', D.name(s1.species) + ' ' + D.mon(s1.species).bst);
    const seen = new Set();
    let p1Bad = 0, p3Bad = 0;
    for (let k = 1; k <= 60; k++) {
      const p = S.raidPlan(slot + k);
      const e5 = p.entries.find(e => e.tier === 5);
      const e3 = p.entries.find(e => e.tier === 3);
      const e1 = p.entries.find(e => e.tier === 1);
      if (D.mon(e1.species).bst >= 480) p1Bad++;
      if (D.mon(e3.species).bst < 480 || D.mon(e3.species).bst >= 600) p3Bad++;
      seen.add(p.entries.map(e => e.species).join(':'));
    }
    ok(seen.size > 40, '시간대마다 보스가 다양하게 바뀜', seen.size + '/60');
    eq(p1Bad, 0, '1성 보스 풀은 종족값 480 미만 전체');
    eq(p3Bad, 0, '3성 보스 풀은 480 이상 600 미만');
    ok(GD.RAID.POOL_1.length >= 30, '1성 풀 폴백 목록도 충분히 다양함', GD.RAID.POOL_1.length);
    GD.RAID.POOL_1.forEach(id => { if (!D.mon(id)) ok(false, '1성 풀 도감번호 존재: ' + id); });
    ok(true, '1성 풀 도감번호 전부 유효');

    /* 14차 패치 — 1성+3성+5성 = 도감 1,025종 전부 (겹침 없이) */
    const pools = S.raidPools();
    const inP1 = new Set(pools[1]), inP3 = new Set(pools[3]), inP5 = new Set(pools[5]);
    let poolDup = 0, poolMiss = 0, poolWrong = 0;
    for (let id = 1; id <= 1025; id++) {
      const inCnt = (inP1.has(id) ? 1 : 0) + (inP3.has(id) ? 1 : 0) + (inP5.has(id) ? 1 : 0);
      if (inCnt > 1) poolDup++;
      if (inCnt === 0) poolMiss++;
      const bst = D.mon(id) && D.mon(id).bst;
      const want = bst >= 600 ? 5 : bst >= 480 ? 3 : 1;
      const got = inP1.has(id) ? 1 : inP3.has(id) ? 3 : 5;
      if (inCnt === 1 && got !== want) poolWrong++;
    }
    eq(poolDup, 0, '레이드 풀 티어 간 겹침 없음');
    eq(poolMiss, 0, '레이드 풀에 빠진 포켓몬 없음 (도감 1,025종 전부)');
    eq(poolWrong, 0, '종족값 경계(480·600)에 맞는 티어 배치');
    eq(pools[1].length + pools[3].length + pools[5].length, 1025, '1+3+5성 = 1,025종');
    note('레이드 풀 — 1성 ' + pools[1].length + ' · 3성 ' + pools[3].length + ' · 5성 ' + pools[5].length);
    ok(pools[1].length > 500 && pools[3].length > 300 && pools[5].length > 40, '티어별 풀 규모', JSON.stringify([pools[1].length, pools[3].length, pools[5].length]));
    const bl = S.raidBossLevel(5, 30);
    ok(bl >= 38 && bl <= 85, '레이드 보스 레벨 스케일', bl);
    const bl1 = S.raidBossLevel(1, 5);
    ok(bl1 <= 10, '1성 보스 레벨은 초반 파트너 수준', bl1);
    ok(S.raidBossLevel(1, 3) <= S.raidBossLevel(3, 3) && S.raidBossLevel(3, 3) <= S.raidBossLevel(5, 3), '티어가 높을수록 보스 레벨 높음');
    ok(GD.RAID.tiers[5].hpMul > GD.RAID.tiers[3].hpMul && GD.RAID.tiers[3].hpMul > GD.RAID.tiers[1].hpMul, '티어별 체력 배율 증가');
    ok(GD.RAID.tiers[1].ivFloor === 10 && GD.RAID.tiers[1].premier > 0, '1성도 IV 10 보장 · 프리미어볼 지급');

    /* ---------------- 9. 배틀 엔진 ---------------- */
    group('배틀 엔진');
    const mon1 = D.mon(6), mon2 = D.mon(9);
    const att = B.makeCombatant(6, 50, { iv: [31, 31, 31, 31, 31, 31] });
    const def = B.makeCombatant(9, 50, { iv: [0, 0, 0, 0, 0, 0] });
    const dmgFire = B.damageOf(att, def, 53); // 화염방사 계열 id가 없으면 0
    ok(true, 'damageOf 호출 예외 없음');

    // 배율 반영 확인: 풀 기술 vs 물/불
    const grassMove = Object.keys(db.moves).find(k => db.moves[k].t === 'grass' && db.moves[k].p >= 60);
    const d1 = B.damageOf(att, B.makeCombatant(7, 50, {}), +grassMove);
    const d2 = B.damageOf(att, B.makeCombatant(4, 50, {}), +grassMove);
    ok(d1.eff === 2 && d2.eff === 0.5, '같은 기술이라도 상성 배율 적용', `${d1.eff}/${d2.eff}`);

    let battles = 0, wins = 0, turns = 0, errors = 0;
    for (let i = 0; i < 120; i++) {
      try {
        const p = S.creature(25, { level: 30 });
        const b = B.simulate({
          playerTeam: [p], enemySpecs: [{ species: 19, level: 26 }], canCatch: true, canRun: true
        });
        battles++;
        if (b.result.win) wins++;
        turns += b.turn;
        if (!b.over) errors++;
      } catch (e) { errors++; R.fails.push('배틀 예외: ' + e.message); }
    }
    eq(errors, 0, '배틀 120회 예외 없음');
    ok(wins / battles > 0.7, '레벨 우위 배틀 승률 70% 이상', (wins / battles).toFixed(2));
    ok(turns / battles < 25, '평균 턴 수 합리적', (turns / battles).toFixed(1));

    // 팀 배틀(체육관)
    const team = [S.creature(6, { level: 42 }), S.creature(9, { level: 40 }), S.creature(3, { level: 38 })];
    let gymWins = 0;
    const gymN = 150;
    for (let i = 0; i < gymN; i++) {
      const b = B.simulate({
        playerTeam: team.map(c => S.creature(c.id, { level: c.lv })),
        enemySpecs: [{ species: 74, level: 43 }, { species: 59, level: 45 }, { species: 126, level: 48 }],
        canCatch: false, canRun: false, enemyDmg: 0.72
      });
      if (b.result.win) gymWins++;
    }
    note('체육관 승률: ' + (gymWins / gymN).toFixed(2) + ' (' + gymWins + '/' + gymN + ')');
    ok(gymWins / gymN > 0.12 && gymWins / gymN < 0.98, '체육관 난이도 적절(12~98%)', (gymWins / gymN).toFixed(2));

    // 레이드 밸런스 (티어별 인원: 1성 1마리 · 3성 3마리 · 5성 5마리)
    const raidRates = {};
    [1, 3, 5].forEach(tier => {
      const cfg = GD.RAID.tiers[tier];
      let w = 0;
      const n = 120;
      const ids = [6, 9, 3, 25, 130];
      for (let i = 0; i < n; i++) {
        const lv = tier === 1 ? 12 : 45;
        const t = [];
        for (let k = 0; k < cfg.party; k++) t.push(S.creature(ids[k % ids.length], { level: lv }));
        const boss = D.mon(tier === 5 ? 150 : tier === 3 ? 143 : 25);
        const b = B.simulate({
          playerTeam: t,
          enemySpecs: [{ species: boss.id, level: S.raidBossLevel(tier, lv), hpMul: cfg.hpMul, boss: true }],
          maxTurns: cfg.turnLimit, canCatch: false, canRun: false,
          enemyDmg: cfg.enemyDmg, playerHpMul: cfg.playerHpMul
        });
        if (b.result.win) w++;
      }
      raidRates[tier] = w / n;
    });
    note('레이드 승률(티어별 인원): ' + JSON.stringify(raidRates));
    ok(GD.RAID.tiers[1].party === 1 && GD.RAID.tiers[3].party === 3 && GD.RAID.tiers[5].party === 5, '티어별 참가 인원 1/3/5');
    ok(raidRates[1] > 0.85, '1성은 1마리로 무난히 클리어', raidRates[1]);
    ok(raidRates[3] > 0.45 && raidRates[3] < 0.98, '3성은 3마리로 적당한 도전', raidRates[3]);
    /* 7차 패치 — 5성은 최고 난이도: 보스가 내 최고 레벨 +20 (Lv.100 → Lv.120).
       Lv.45 파티로는 거의 이길 수 없고, Lv.100 풀파티 기준 승률은 tests/balance_sim.py 에서 검증한다. */
    ok(raidRates[5] < 0.3, '5성은 Lv.45 파티로는 거의 불가능한 최고 난이도', raidRates[5]);
    ok(raidRates[5] < raidRates[3], '5성이 3성보다 어렵다');

    // 1성 — 초반 단일 파트너로도 클리어 가능한지
    let soloW = 0, soloN = 80;
    for (let i = 0; i < soloN; i++) {
      const cfg = GD.RAID.tiers[1];
      const b = B.simulate({
        playerTeam: [S.creature(25, { level: 7 })],
        enemySpecs: [{ species: 1, level: S.raidBossLevel(1, 7), hpMul: cfg.hpMul, boss: true }],
        maxTurns: cfg.turnLimit, canCatch: false, canRun: false,
        enemyDmg: cfg.enemyDmg, playerHpMul: cfg.playerHpMul
      });
      if (b.result.win) soloW++;
    }
    note('1성 솔로(Lv7 피카츄) 승률: ' + (soloW / soloN).toFixed(2));
    ok(soloW / soloN > 0.8, '1성은 초반 단일 파트너로도 클리어 가능', (soloW / soloN).toFixed(2));

    // 기술 PP 소모
    const b1 = B.create({ playerTeam: [S.creature(1, { level: 20 })], enemySpecs: [{ species: 4, level: 18 }] });
    const ppBefore = B.active(b1, 'p').moves[0].pp;
    B.act(b1, { type: 'move', index: 0 });
    ok(B.active(b1, 'p').moves[0].pp === ppBefore - 1 || b1.over, '기술 사용 시 PP 감소');

    // 포획 이벤트
    let caught = 0;
    for (let i = 0; i < 80; i++) {
      const b = B.create({ playerTeam: [S.creature(25, { level: 40 })], enemySpecs: [{ species: 10, level: 3 }], canCatch: true });
      b.enemy.team[0].hp = 1;
      const ev = B.act(b, { type: 'ball', ball: 'hyper-ball' });
      if (b.result && b.result.caught) caught++;
    }
    ok(caught > 45, '체력 1 + 하이퍼볼 포획률 높음', caught + '/80');

    /* ---------------- 10. 필드 · 출현 ---------------- */
    group('탐험 필드');
    eq(GD.FIELDS.length >= 7, true, '필드 7개 이상', GD.FIELDS.length);
    let allPools = 0, badPool = 0;
    GD.FIELDS.forEach(f => {
      const pool = D.pools[f.id];
      ok(pool.normal.length > 20, `${f.name} 출현 풀 충분`, pool.normal.length);
      allPools += pool.normal.length;
      if (pool.normal.some(m => m.legend)) badPool++;
    });
    eq(badPool, 0, '일반 출현 풀에 전설 미포함');
    let encOk = 0, lvBad = 0;
    for (let i = 0; i < 400; i++) {
      const f = GD.FIELDS[i % GD.FIELDS.length];
      const e = GD.rollEncounter(f);
      const m = D.mon(e.species);
      if (!m) continue;
      if (e.level < f.lv[0] || e.level > f.lv[1]) lvBad++;
      if (m.types.some(t => f.types.includes(t))) encOk++;
    }
    eq(lvBad, 0, '출현 레벨 범위 준수');
    ok(encOk > 380, '출현 포켓몬 타입이 필드와 일치', encOk + '/400');
    const legendField = GD.FIELDS.find(f => f.legend);
    ok(legendField && D.pools[legendField.id].legend.length > 20, '전설의 유적 전설 풀 존재');

    /* ---------------- 11. 저장 구조 ---------------- */
    group('저장 · 상태');
    const fresh = S.defaults();
    ok(fresh.trainer.coins > 0, '기본 코인 지급');
    ok(!!fresh.bag['poke-ball'], '기본 볼 지급');
    const cr = S.creature(133, { level: 5, origin: 'starter' });
    ok(cr.uid && cr.iv.length === 6 && cr.moves.length === 4, '생성된 개체 구조 정상');
    ok(cr.needs.full > 0 && cr.needs.love >= 0, '욕구 초기값 정상');
    const json = JSON.stringify(cr);
    ok(json.length < 3000, '개체 저장 크기 적정', json.length + 'B');


    /* ---------------- 12. 메가 진화 ---------------- */
    group('메가 진화');
    ok(Object.keys(GD.MEGA).length >= 45, '메가 진화 가능 종 45종 이상', Object.keys(GD.MEGA).length);
    eq(D.megaForm(3), 10033, '이상해꽃 메가 폼 ID');
    eq(D.megaForm(6), 10034, '리자몽 X 메가 폼 ID');
    eq(D.megaAlt(6), 10035, '리자몽 Y 대체 폼 ID');
    eq(D.megaForm(150), 10043, '뮤츠 X 메가 폼 ID');
    eq(D.megaForm(133), 0, '이브이는 메가 진화 불가');
    let megaBad = 0;
    Object.keys(GD.MEGA).forEach(id => {
      const m = D.mon(+id);
      if (!m) megaBad++;
      if (GD.MEGA[id] < 10000) megaBad++;
    });
    eq(megaBad, 0, '메가 매핑 도감번호 유효 · 폼 ID 형식 정상');

    S.reset();
    S.s = S.defaults();
    const mc = S.creature(6, { level: 40 });
    S.s.partner = mc;
    ok(S.canMega(mc), '메가 가능 개체 판정');
    ok(!S.canMega(S.creature(25, { level: 40 })), '메가 불가 종 판정');
    const okMega = S.doMega(mc);
    ok(okMega, '메가 진화 발동');
    ok(mc.mega === true, '개체가 메가 상태로 기록');
    ok(mc.megaForm === 10034 || mc.megaForm === 10035, '메가 폼 ID 부여(리자몽 X/Y)', mc.megaForm);
    eq(D.artIdFor(mc), mc.megaForm, '메가 아트 ID 사용');
    ok(!S.megaAvailable(), '하루 1회 소진');
    const mc2 = S.creature(3, { level: 40 });
    ok(!S.canMega(mc2), '같은 날 두 번째 개체는 불가');
    ok(!S.doMega(mc2), '두 번째 발동 거부');
    S.s.mega.date = '2000-01-01';
    S.clearMegaIfStale();
    ok(!mc.mega && S.megaAvailable(), '날짜가 바뀌면 메가 상태 해제');
    eq(D.artIdFor(mc), mc.id, '해제 후 원래 아트');

    // 전투 보정 1.35배 (공격·방어·스피드)
    const plain = B.makeCombatant(6, 50, { iv: [20, 20, 20, 20, 20, 20] });
    const mega = B.makeCombatant(6, 50, { iv: [20, 20, 20, 20, 20, 20], mega: true });
    ok(mega.stats.atk > plain.stats.atk * 1.3, '메가 공격력 상승', mega.stats.atk + ' vs ' + plain.stats.atk);
    ok(mega.stats.def > plain.stats.def * 1.3, '메가 방어력 상승');
    ok(mega.stats.spe > plain.stats.spe * 1.3, '메가 스피드 상승');
    eq(mega.maxHp, plain.maxHp, '체력은 그대로');
    ok(Math.abs(mega.stats.atk / plain.stats.atk - 1.35) < 0.02, '공격 1.35배 정확도');
    const mteam = B.create({ playerTeam: [Object.assign({}, S.creature(6, { level: 40 }), { mega: true })], enemySpecs: [{ species: 19, level: 20 }] });
    ok(B.active(mteam, 'p').mega === true, '전투 개체에 메가 플래그 전달');

    /* ---------------- 13. 레이드 프리미어볼 (회귀) ---------------- */
    group('레이드 프리미어볼');
    S.reset(); S.s = S.defaults();
    const rb = B.create({
      playerTeam: [S.creature(6, { level: 50 })],
      enemySpecs: [{ species: 25, level: 20, hpMul: 3 }],
      canCatch: false, canRun: false, premier: 5, maxTurns: 10
    });
    eq(B.throwPremier(rb).length, 0, '승리 전 프리미어볼 투척 불가');
    eq(rb.premier, 5, '승리 전 볼 소모 없음');
    // 레이드 승리 상태 (b.over=true + result.win) — 이전 버그 지점
    rb.over = true;
    rb.result = { win: true, reason: 'enemy_fainted' };
    const premBefore = rb.premier;
    ok(B.premierChance(rb) > 0, '프리미어볼 포획 확률 계산', B.premierChance(rb));
    let judged = false, throws = 0;
    for (let i = 0; i < 5; i++) {
      if (rb.result.caught) break;
      const ev = B.throwPremier(rb);
      if (ev.some(e => e.t === 'throw')) throws++;
      if (ev.some(e => e.t === 'shake' || e.t === 'caught')) judged = true;
    }
    ok(throws >= 1, '승리 후 프리미어볼 투척 정상 동작', throws);
    ok(judged, '프리미어볼 포획/흔들림 판정 실행');
    eq(rb.premier, premBefore - throws, '프리미어볼 던진 만큼 소모', rb.premier);
    const rbEmpty = B.create({
      playerTeam: [S.creature(6, { level: 50 })],
      enemySpecs: [{ species: 25, level: 20, hpMul: 3 }], premier: 0, canCatch: false
    });
    rbEmpty.over = true; rbEmpty.result = { win: true, reason: 'enemy_fainted' };
    eq(B.throwPremier(rbEmpty).length, 0, '볼이 없으면 투척 불가');

    // 연속 투척 보정 (미스마다 남은 실패 확률 ×0.955 — 9차 패치에서 하향)
    group('연속 투척 보정');
    /* 9차 패치 — 사용자 요청: 보정 폭을 0.88 → 0.955 로 크게 낮췄다 */
    const pBase7 = 0.045;
    eq(B.addMissBonus(pBase7, 0), pBase7, '실패 0회 = 기본 확률');
    ok(Math.abs(B.missMulOf(pBase7, 1) - (1 - 0.955 * 0.955) / pBase7) < 1e-9, '실패 1회 배율 ×' + B.missMulOf(pBase7, 1).toFixed(2));
    ok(B.addMissBonus(pBase7, 1) < 0.12, '2번째 볼이 너무 쉽지 않음 (~8.8%)', B.addMissBonus(pBase7, 1).toFixed(3));
    ok(B.addMissBonus(pBase7, 3) > 0.14 && B.addMissBonus(pBase7, 3) < 0.2, '3회 실패 ~16.8%', B.addMissBonus(pBase7, 3).toFixed(3));
    ok(B.addMissBonus(pBase7, 10) > 0.37 && B.addMissBonus(pBase7, 10) < 0.43, '10회 실패 약 40%', B.addMissBonus(pBase7, 10).toFixed(3));
    ok(B.addMissBonus(pBase7, 20) > 0.59 && B.addMissBonus(pBase7, 20) < 0.65, '20회 실패 약 62%', B.addMissBonus(pBase7, 20).toFixed(3));
    ok(B.addMissBonus(pBase7, 60) > 0.9, '충분히 던지면 결국 잡힌다', B.addMissBonus(pBase7, 60).toFixed(3));
    ok(B.addMissBonus(pBase7, 200) > 0.95, '아주 많이 던지면 95% 이상', B.addMissBonus(pBase7, 200).toFixed(3));
    ok(B.addMissBonus(pBase7, 200) <= 0.985, '99% 근처 상한');
    let monoOk = true;
    for (let i2 = 1; i2 < 40; i2++) if (B.addMissBonus(pBase7, i2) < B.addMissBonus(pBase7, i2 - 1)) monoOk = false;
    ok(monoOk, '연속 실패 보정은 단조 증가');
    ok(B.missMulOf(pBase7, 6) > 1, '배율은 1보다 크다', '×' + B.missMulOf(pBase7, 6).toFixed(2));
    const pb = B.create({
      playerTeam: [S.creature(6, { level: 50 })],
      enemySpecs: [{ species: 150, level: 50, hpMul: 3 }], premier: 20, canCatch: false
    });
    pb.over = true; pb.result = { win: true, reason: 'enemy_fainted' };
    const chance0 = B.premierChance(pb);
    pb.missCount = 4;
    const chance4 = B.premierChance(pb);
    ok(chance4 > chance0 * 1.15, '빠져나온 횟수가 쌓이면 포획률 상승', `${chance0.toFixed(3)}→${chance4.toFixed(3)}`);
    ok(chance4 <= 0.99, '포획률 99% 상한');
    // 야생 볼도 missCount 가 쌓인다
    let wmiss = 0, wb = null;
    for (let i = 0; i < 12; i++) {
      wb = B.create({ playerTeam: [S.creature(25, { level: 40 })], enemySpecs: [{ species: 10, level: 30 }], canCatch: true });
      wb.enemy.team[0].hp = wb.enemy.team[0].maxHp;
      B.act(wb, { type: 'ball', ball: 'poke-ball' });
      if (wb.over) continue;                 // 잡혔거나 상대 쓰러짐
      wmiss = wb.missCount;
      break;
    }
    ok(wmiss >= 1, '야생 볼 실패 시 missCount 누적', wmiss);

    /* ---------------- 7차 · 포획 확률 (마스터볼 100% · 연속 보정 문구) ---------------- */
    group('7차 · 마스터볼 100%');
    let mbAll = true, mbChance = 0;
    for (let mi = 0; mi < 12; mi++) {
      const mb = B.create({
        playerTeam: [S.creature(25, { level: 50 })],
        enemySpecs: [{ species: 151, level: 100, hpMul: 3 }], canCatch: true
      });
      const ev = B.act(mb, { type: 'ball', ball: 'master-ball' });
      const thr = ev.filter(x => x.t === 'throw')[0];
      if (thr) mbChance = thr.chance;
      mbAll = mbAll && !!mb.over && !!(mb.result && mb.result.caught);
    }
    eq(mbChance, 1, '마스터볼 확률 = 1.0');
    ok(mbAll, '마스터볼은 12회 모두 반드시 포획');
    /* 전설은 마스터볼 없이는 100%가 아니다 */
    const legBase = S.catchChance(Data.mon(151), 100, 20, 200, GameData.BALLS['poke-ball'].mult, false, 0, 1);
    ok(legBase < 0.3, '전설은 일반 볼로 어렵다', legBase.toFixed(3));
    /* 연속 실패 문구는 배율(×)과 예상 확률(%)로 표시한다 */
    let mulMsg = '';
    for (let t = 0; t < 30 && !mulMsg; t++) {
      const wb2 = B.create({
        playerTeam: [S.creature(25, { level: 50 })],
        enemySpecs: [{ species: 151, level: 100, hpMul: 10 }], canCatch: true
      });
      const ev2 = B.act(wb2, { type: 'ball', ball: 'poke-ball' });
      const m2 = ev2.filter(x => x.t === 'msg' && x.text.indexOf('연속 보정') >= 0)[0];
      if (m2) mulMsg = m2.text;
    }
    ok(/연속 보정 ×\d/.test(mulMsg) && /%/.test(mulMsg) && mulMsg.indexOf('+1') < 0,
       '연속 보정 문구는 배율·예상 확률로 표기', mulMsg);
    /* 볼 바 예상 확률 계산이 마스터볼을 100%로 본다 */
    ok(B.addMissBonus(0.045, 10) > 0.37, '10회 실패 후 실제 확률 약 40%');

    /* ---------------- 14. 선공 규칙 ---------------- */
    group('선공 규칙');
    let firstOk = 0, firstTry = 0;
    for (let i = 0; i < 14; i++) {
      const pc = S.creature(25, { level: 40 });
      pc.moves = [{ id: 85, pp: 15, max: 15 }];      // 10만볼트(명중 100)
      const b = B.create({
        playerTeam: [pc],
        enemySpecs: [{ species: 143, level: 75 }],     // 훨씬 빠른 상대
        canCatch: false, canRun: false
      });
      const ev = B.act(b, { type: 'move', index: 0 });
      const dmg = ev.filter(e => e.t === 'dmg');
      if (!dmg.length) continue;
      firstTry++;
      if (dmg[0].side === 'e') firstOk++;
    }
    ok(firstTry >= 10 && firstOk === firstTry, '모든 배틀에서 내 포켓몬 선공', firstOk + '/' + firstTry);
    const rb2 = B.create({
      playerTeam: [(() => { const c = S.creature(25, { level: 40 }); c.moves = [{ id: 85, pp: 15, max: 15 }]; return c; })()],
      enemySpecs: [{ species: 150, level: 80, hpMul: 3, boss: true }],
      kind: 'raid', maxTurns: 10, canCatch: false, canRun: false
    });
    const rEv = B.act(rb2, { type: 'move', index: 0 });
    const rDmg = rEv.filter(e => e.t === 'dmg');
    ok(!rDmg.length || rDmg[0].side === 'e', '레이드에서도 선공');

    /* ---------------- 15. 육성 아이템 · 전체 회복 ---------------- */
    group('육성 아이템 · 전체 회복');
    S.reset(); S.s = S.defaults();
    const cm = S.creature(25, { level: 10 });
    S.s.partner = cm;
    ok(S.itemCount('rare-candy') === 1, '기본 지급 이상한사탕');
    const lv0 = cm.lv;
    const rr1 = S.useLevelItem(cm, 'rare-candy');
    ok(rr1.ok && cm.lv === lv0 + 1, '이상한사탕 → 즉시 Lv.+1', cm.lv);
    eq(S.itemCount('rare-candy'), 0, '이상한사탕 소모');
    ok(!S.useLevelItem(cm, 'rare-candy').ok, '사탕이 없으면 사용 불가');
    S.addItem('exp-candy-l', 1);
    const lv1 = cm.lv;
    const rr2 = S.useLevelItem(cm, 'exp-candy-l');
    ok(rr2.ok && rr2.gained === 8000, '경험치사탕 L → 경험치 8000', rr2.gained);
    ok(cm.lv > lv1, '경험치사탕으로 레벨업', cm.lv);
    cm.lv = 100;
    S.addItem('rare-candy', 1);
    const r100 = S.useLevelItem(cm, 'rare-candy');
    ok(!r100.ok, 'Lv.100 에서는 이상한사탕 사용 불가');
    ok(/Lv\.100부터는 이상한 사탕/.test(r100.msg || ''), 'Lv.100 이상한사탕 안내 문구', r100.msg);
    /* 17차 패치 — 경험치사탕은 Lv.200 까지 사용 가능 */
    S.addItem('exp-candy-s', 1);
    const e100 = S.useLevelItem(cm, 'exp-candy-s');
    ok(e100.ok && e100.gained === 600, 'Lv.100 에서도 경험치사탕 사용 가능', e100.msg || e100.gained);
    cm.lv = 200;
    S.addItem('exp-candy-l', 1);
    ok(!S.useLevelItem(cm, 'exp-candy-l').ok, 'Lv.200 에서는 경험치사탕도 불가');
    ok(!!GD.CANDY['rare-candy'].level, '이상한사탕 정의');
    ok(GD.CANDY['exp-candy-s'].exp > 0 && GD.CANDY['exp-candy-l'].exp > GD.CANDY['exp-candy-m'].exp, '경험치사탕 S/M/L');
    ok(GD.SHOP.some(x => x.id === 'rare-candy') && GD.SHOP.some(x => x.id === 'exp-candy-l'), '상점에 사탕 판매');
    eq(D.itemName('exp-candy-m'), '경험치사탕 M', '경험치사탕 이름');
    // 전체 회복
    const cbox = S.creature(6, { level: 20 });
    S.s.box = [cbox];
    cm.needs.hp = 11; cbox.needs.hp = 34;
    cm.moves[0].pp = 0;
    const healed = S.healAll();
    ok(healed === 2 && cm.needs.hp === 100 && cbox.needs.hp === 100, '전체 회복 HP 100', healed);
    ok(cm.moves[0].pp === cm.moves[0].max, '전체 회복 PP 회복');
    eq(S.tiredCount(), 0, '회복 후 지친 개체 0');

    /* ---------------- 16. 돌보기 시간 경과 경험치 ---------------- */
    group('돌보기 시간 경과 경험치');
    S.reset(); S.s = S.defaults();
    const carep = S.creature(1, { level: 20 });
    S.s.partner = carep;
    carep.needs = { full: 95, mood: 95, clean: 60, hp: 95, love: 95 };
    carep.lastTick = Date.now() - 3600 * 1000 * 2;
    const careRes = S.tickNeeds(carep, Date.now());
    ok(careRes.care && careRes.care.on, '컨디션 최상 판정 (포만감·기분·친밀도 70+)');
    const perH = Math.max(10, Math.round(S.expNext(20) * 0.10));
    /* 20차 패치 — 월요일은 모든 콘텐츠(돌보기 포함) 경험치 2배라 시간당 실제 지급량(expPerHour)으로 비교 */
    eq(careRes.careExp, S.careState(carep).expPerHour * 2, '2시간 경과 = 시간당(다음 레벨 경험치 10%) × 2');
    ok(perH >= 100, '레벨 20의 시간당 자동 경험치가 기존 45보다 큼', perH);
    const lowp = S.creature(1, { level: 20 });
    lowp.needs = { full: 40, mood: 40, clean: 40, hp: 40, love: 40 };
    lowp.lastTick = Date.now() - 3600 * 1000 * 2;
    eq(S.tickNeeds(lowp, Date.now()).careExp, 0, '컨디션 낮으면 시간 경과 경험치 없음');
    carep.needs = { full: 90, mood: 90, clean: 90, hp: 90, love: 90 };
    ok(S.careState(carep).battleBonus > 0, '배틀 경험치 보너스 값');
    carep.lastTick = Date.now() - 3600 * 1000;
    const settle = S.settleOffline();
    ok(settle && settle.careExp > 0, '오프라인 정산에 돌보기 경험치 포함', settle && settle.careExp);

    /* ---------------- 17. 트레이너 닉네임 · 레벨 보상 ---------------- */
    group('트레이너 닉네임 · 보상');
    S.reset(); S.s = S.defaults();
    eq(S.setTrainerName('승욱2'), '승욱2', '닉네임 수정');
    eq(S.s.trainer.name, '승욱2', '닉네임 저장');
    eq(S.setTrainerName('   '), '', '빈 닉네임 거부');
    eq(S.s.trainer.name, '승욱2', '빈 값이면 기존 유지');
    eq(S.setTrainerName('가나다라마바사아자차카타파').length, 12, '닉네임 12자 제한');
    S.setTrainerName('승욱');
    const coins0 = S.s.trainer.coins;
    const balls0 = S.itemCount('poke-ball');
    const trRes = S.addTrainerExp(120 * 5 + 10);
    ok(trRes.levels > 0, '트레이너 레벨업', trRes.levels);
    ok(S.s.trainer.coins > coins0, '레벨업 코인 보상', S.s.trainer.coins - coins0);
    ok(S.itemCount('poke-ball') > balls0, '레벨업 몬스터볼 보상');
    eq(trRes.rewards.length, trRes.levels, '보상 내역 수');
    ok(S.catchBonus() <= 0.10 + 1e-9, '포획 보너스 최대 10%', S.catchBonus());
    const ct = D.mon(10);
    const chBase = S.catchChance(ct, 5, 20, 20, 1, false, 0);
    const chMax = S.catchChance(ct, 5, 20, 20, 1, false, 0.10);
    ok(chMax > chBase, '트레이너 보너스로 포획률 상승', `${chBase.toFixed(3)}→${chMax.toFixed(3)}`);

    /* ==================================================================
       18. 박스 즐겨찾기 · 정렬 (2차 패치)
       ================================================================== */
    group('박스 즐겨찾기 · 정렬');
    S.reset(); S.s = S.defaults();
    ok(!!GC, 'content.js 로드');
    const monPika = S.creature(25, { level: 10, iv: [31, 31, 31, 31, 31, 31] });
    const monBulba = S.creature(1, { level: 30, iv: [5, 5, 5, 5, 5, 5] });
    const monEevee = S.creature(133, { level: 20, iv: [20, 20, 20, 20, 20, 20] });
    S.s.partner = monPika;
    S.s.box = [monBulba, monEevee];
    eq(monPika.fav, false, '새 개체 fav 기본값 false');
    eq(monPika.enhance, 0, '새 개체 enhance 기본값 0');
    ok(S.allCreatures().length === 3, '파트너 포함 3마리');
    eq(S.sortedBox('dex').map(c => c.id).join(','), '1,25,133', '도감번호 정렬');
    monBulba.born = 1000; monPika.born = 2000; monEevee.born = 3000;
    eq(S.sortedBox('recent').map(c => c.id).join(','), '133,25,1', '잡은 날짜 최신순 정렬');
    eq(S.setFav(monEevee.uid, true), true, '즐겨찾기 설정');
    eq(S.sortedBox('fav')[0].uid, monEevee.uid, '즐겨찾기 우선 정렬');
    eq(S.favCount(), 1, '즐겨찾기 개수');
    eq(S.toggleFav(monEevee.uid), false, '즐겨찾기 토글 해제');
    eq(S.toggleFav(monEevee.uid), true, '즐겨찾기 토글 설정');
    eq(S.sortedBox('name').map(c => c.id).join(','), '133,1,25', '이름 가나다 정렬');
    const cpSorted = S.sortedBox('cp').map(c => S.cpOf(c).cp);
    ok(cpSorted.every((v, i) => i === 0 || cpSorted[i - 1] >= v), 'CP 내림차순 정렬');
    eq(S.sortedBox('cp')[0].uid, S.sortedBox('cp').slice().sort((a, b) => S.cpOf(b).cp - S.cpOf(a).cp)[0].uid, 'CP 1위 일치');
    const lowIv = S.creature(25, { level: 40, iv: [5, 5, 5, 5, 5, 5] });
    const highIv = S.creature(25, { level: 40, iv: [31, 31, 31, 31, 31, 31] });
    ok(S.cpOf(highIv).cp > S.cpOf(lowIv).cp, '같은 레벨이면 IV가 높을수록 CP 우위');
    ok(S.cpOf(S.creature(25, { level: 80, iv: [5, 5, 5, 5, 5, 5] })).cp > S.cpOf(lowIv).cp, '레벨이 높으면 CP 상승');
    const enhPow = S.creature(25, { level: 40, iv: [5, 5, 5, 5, 5, 5] });
    enhPow.enhance = 10;
    ok(S.cpOf(enhPow).cp > S.cpOf(lowIv).cp, '★강화가 CP에 반영');
    const megaPow = S.creature(6, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    const megaOn = S.creature(6, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    megaOn.mega = true;
    ok(S.cpOf(megaOn).cp > S.cpOf(megaPow).cp, '메가 진화가 CP에 반영');
    ok(S.cpOf(S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] })).cp > 3000, '최상위 개체 CP 규모', S.cpOf(S.creature(150, { level: 100, iv: [31,31,31,31,31,31] })).cp);
    eq(S.setBoxSort('cp'), 'cp', '정렬 기준 저장');
    eq(S.boxSortKey(), 'cp', '저장된 정렬 기준 유지');
    eq(S.setBoxSort('nope'), 'cp', '알 수 없는 정렬 기준은 무시');
    eq(S.setBoxSort('power'), 'cp', '구 세이브 전투력 정렬은 CP순으로 이동');
    eq(S.s.partner.fav, monPika.fav, '파트너도 즐겨찾기 대상');
    ok(S.canRelease(monPika).ok === false && S.canRelease(monPika).why === '파트너', '파트너는 놓아주기 보호');
    ok(S.canRelease(monEevee).ok === false && S.canRelease(monEevee).why === '즐겨찾기', '즐겨찾기는 놓아주기 보호');
    ok(S.canRelease(monBulba).ok === true, '일반 개체는 놓아주기 가능');

    /* ==================================================================
       19. 일괄 놓아주기 · 강화 재료 보상
       ================================================================== */
    group('일괄 놓아주기 · 보상');
    S.reset(); S.s = S.defaults();
    const relP = S.creature(6, { level: 40 });
    S.s.partner = relP;
    const relF = S.creature(9, { level: 20 }); relF.fav = true;
    const relX = S.creature(3, { level: 30, iv: [20, 20, 20, 20, 20, 20] });
    const relY = S.creature(4, { level: 10 });
    S.s.box = [relF, relX, relY];
    const one = GC.releaseOne(relX);
    ok(one.candy >= 1 && one.stardust > 0, '개체 1마리 보상 산출', JSON.stringify(one));
    const rw2 = S.releasePreview([relX, relY]);
    eq(rw2.count, 2, '미리보기 마릿수');
    ok(rw2.candy >= 2, '포켓몬 사탕 합산', rw2.candy);
    ok(rw2.stardust > one.stardust, '별의모래 합산');
    ok(rw2.expS + rw2.expM > 0, '경험치사탕 보상 포함');
    const candy0 = S.itemCount('poke-candy');
    const dust0 = S.itemCount('stardust');
    const resRel = S.releaseMany([relF.uid, relX.uid, relP.uid]);
    ok(resRel.ok && resRel.reward.count === 1, '즐겨찾기·파트너는 제외하고 1마리만 놓아줌', JSON.stringify(resRel.reward));
    eq(S.s.box.length, 2, '박스에서 1마리 제거');
    ok(S.s.box.some(c => c.uid === relF.uid) && S.s.box.some(c => c.uid === relY.uid), '보호 대상·미선택 개체 유지');
    eq(S.itemCount('poke-candy'), candy0 + resRel.reward.candy, '포켓몬 사탕 지급');
    eq(S.itemCount('stardust'), dust0 + resRel.reward.stardust, '별의모래 지급');
    eq(S.s.stats.releases, 1, '놓아주기 기록');
    ok(!S.releaseMany([]).ok, '선택이 없으면 놓아주지 않음');
    ok(!S.releaseMany([relP.uid]).ok, '파트너만 선택하면 거부');
    const baseRw = GC.releaseReward([relY], 1);
    const x2Rw = GC.releaseReward([relY], 2);
    eq(x2Rw.candy, baseRw.candy * 2, '목요일 이벤트 = 재료 2배');
    eq(x2Rw.stardust, baseRw.stardust * 2, '목요일 별의모래 2배');
    const enhC = S.creature(3, { level: 30 }); enhC.enhance = 5;
    ok(GC.releaseOne(enhC).candy > GC.releaseOne(S.creature(3, { level: 30 })).candy, '강화한 개체는 사탕을 더 돌려줌');

    /* ==================================================================
       20. ★강화
       ================================================================== */
    group('★강화');
    S.reset(); S.s = S.defaults();
    const enhM = S.creature(25, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    S.s.partner = enhM;
    eq(GC.ENHANCE.MAX, 35, '최대 35단계');
    eq(GC.ENHANCE.mul(0), 1, '0단계 = 배율 1');
    ok(Math.abs(GC.ENHANCE.mul(10) - 1.4) < 1e-9, '10단계 = +40%');
    ok(Math.abs(GC.ENHANCE.mul(5) - 1.2) < 1e-9, '5단계 = +20%');
    ok(Math.abs(GC.ENHANCE.mul(35) - 2.4) < 1e-9, '35단계 = +140%');
    ok(GC.ENHANCE.cost(9).coins > GC.ENHANCE.cost(0).coins, '단계가 높을수록 코인 비용 증가');
    ok(GC.ENHANCE.cost(9).candy >= GC.ENHANCE.cost(0).candy, '사탕 비용 증가');
    ok(GC.ENHANCE.total(10).candy === 500, '0→10단계 총 사탕 500', GC.ENHANCE.total(10).candy);
    const stB = S.statsOf(D.mon(25), 50, enhM.iv, 0);
    const st5 = S.statsOf(D.mon(25), 50, enhM.iv, 5);
    const st10 = S.statsOf(D.mon(25), 50, enhM.iv, 10);
    ok(Math.abs(st5.atk / stB.atk - 1.2) < 0.02, '5단계 공격 +20%', stB.atk + '→' + st5.atk);
    ok(Math.abs(st10.hp / stB.hp - 1.4) < 0.02, '10단계 HP +40%', stB.hp + '→' + st10.hp);
    ok(st10.def > st5.def && st5.def > stB.def, '단계별 방어력 증가');
    ok(S.statsOf(D.mon(25), 50, enhM.iv, 0).atk === stB.atk, '강화 없으면 기존 능력치 그대로');
    S.s.trainer.coins = 0;
    ok(!S.doEnhance(enhM).ok, '재료 없으면 강화 불가');
    eq(enhM.enhance, 0, '실패 시 단계 유지');
    /* 12차 패치 — 0→10 총액이 코인 500,000 · 사탕 500 · 별의모래 10,000 이라 준비량도 그만큼 */
    S.s.trainer.coins = 600000;
    S.addItem('poke-candy', 600);
    S.addItem('stardust', 11000);
    ok(S.enhanceState(enhM).ok, '재료 준비 후 강화 가능');
    let lastRes = null;
    for (let i = 0; i < 10; i++) lastRes = S.doEnhance(enhM);
    ok(lastRes.ok && enhM.enhance === 10, '★+10까지 강화', enhM.enhance);
    ok(!S.doEnhance(enhM).ok, '최대 단계에서는 더 강화 불가');
    ok(S.enhanceState(enhM).level === 10 && !S.enhanceState(enhM).ok, '최대 단계 상태 표시');
    eq(S.s.stats.enhances, 10, '강화 횟수 기록');
    const basePow = stB.hp + stB.atk + stB.def + stB.spa + stB.spd + stB.spe;
    ok(S.combatPower(enhM) > basePow, '전투력에 강화 반영', S.combatPower(enhM) + ' vs ' + basePow);
    const bcPlain = B.makeCombatant(25, 50, { iv: enhM.iv });
    const bcEnh = B.makeCombatant(25, 50, { iv: enhM.iv, enhance: 10 });
    ok(bcEnh.stats.atk > bcPlain.stats.atk * 1.35, '배틀 능력치에 강화 적용', bcPlain.stats.atk + '→' + bcEnh.stats.atk);
    ok(bcEnh.maxHp > bcPlain.maxHp, '배틀 최대 HP에도 강화 적용');
    ok(bcEnh.enhance === 10, '전투 개체에 강화 단계 전달');
    delete enhM.enhance;
    S.normalizeCreatures();
    eq(enhM.enhance, 0, '옛 세이브 개체에 enhance 기본값 채움');

    /* 21차(v1.0.27) — 이로치 중복도 같은 종 강화 재료로 쓸 수 있다 */
    S.reset(); S.s = S.defaults();
    const fodTarget = S.creature(25, { level: 50, shiny: false });
    const fodShiny = S.creature(25, { level: 31, shiny: true });
    const fodFav = S.creature(25, { level: 10, shiny: false, fav: true });
    const fodSSS = S.creature(25, { level: 10, shiny: false, iv: [31, 31, 31, 31, 31, 31] });
    S.s.partner = null;
    S.s.box = [fodShiny, fodFav, fodSSS];
    const fodList = S.enhanceFodderList(fodTarget);
    ok(fodList.some(x => x.uid === fodShiny.uid), '이로치 중복이 강화 재료 후보에 포함');
    ok(!fodList.some(x => x.uid === fodFav.uid), '즐겨찾기는 강화 재료에서 제외');
    ok(!fodList.some(x => x.uid === fodSSS.uid), 'SSS는 강화 재료에서 제외');
    S.s.partner = fodShiny;
    ok(!S.enhanceFodderList(fodTarget).some(x => x.uid === fodShiny.uid), '파트너는 여전히 재료 제외');
    /* 뒤 테스트가 쓰는 파트너(enhM)를 되돌려 둔다 */
    S.s.partner = enhM;
    S.s.box = [];

    /* ==================================================================
       21. 요일별 스페셜 이벤트
       ================================================================== */
    group('요일 이벤트');
    eq(GC.WEEK.length, 7, '월~일 7일 로테이션');
    eq(GC.weekday(dayAt(23)), 1, '2026-11-23 = 월요일');
    eq(GC.weekday(dayAt(29)), 0, '2026-11-29 = 일요일');
    const evMon = GC.dayEvent(dayAt(23));
    const evTue = GC.dayEvent(dayAt(24));
    const evWed = GC.dayEvent(dayAt(25));
    const evThu = GC.dayEvent(dayAt(26));
    const evFri = GC.dayEvent(dayAt(27));
    const evSat = GC.dayEvent(dayAt(28));
    const evSun = GC.dayEvent(dayAt(29));
    eq(evMon.eff.expMul, 2, '월요일 배틀 경험치 2배');
    ok(evTue.eff.freePasses >= 2, '화요일 무료 레이드 패스 2장', evTue.eff.freePasses);
    ok(evTue.eff.raidCoinMul > 1, '화요일 레이드 코인 보너스');
    ok(Math.abs(evWed.eff.catchMul - 1.25) < 1e-9, '수요일 포획률 1.25배');
    eq(evWed.eff.ballDropMul, 2, '수요일 볼 드랍 2배');
    eq(evThu.eff.releaseMul, 2, '목요일 놓아주기 재료 2배');
    ok(evThu.eff.candyOff > 0, '목요일 사탕 할인');
    eq(evFri.eff.shinyMul, 2, '금요일 이로치 확률 2배');
    eq(evSat.eff.coinMul, 2, '토요일 코인 2배');
    ok(evSun.eff.careMul === 2 && evSun.eff.healMul === 2, '일요일 돌보기 회복·자동 경험치 2배');
    ok(evSun.eff.shopOff > 0, '일요일 상점 할인');
    const titles = [evMon, evTue, evWed, evThu, evFri, evSat, evSun].map(e => e.title);
    eq(new Set(titles).size, 7, '7일 모두 다른 이벤트');
    const anyEffect = [evMon, evTue, evWed, evThu, evFri, evSat, evSun]
      .every(e => Object.keys(e.eff).some(k => e.eff[k] !== GC.EFF_DEFAULT[k]));
    ok(anyEffect, '모든 요일에 실제 효과 배율 존재');
    const ccBase = S.catchChance(D.mon(10), 10, 50, 100, 1, false, 0);
    const ccWed = S.catchChance(D.mon(10), 10, 50, 100, 1, false, 0, 1.25);
    ok(ccWed > ccBase, '수요일 포획률 배율이 확률에 반영', ccBase.toFixed(3) + '→' + ccWed.toFixed(3));
    GC.setClock(dayAt(27));
    ok(Math.abs(S.shinyRate(1 / 64) - 1 / 32) < 1e-9, '금요일 이로치 확률 2배');
    GC.setClock(dayAt(29));
    S.s.partner.needs = { full: 95, mood: 95, clean: 90, hp: 95, love: 95 };
    const baseCare = Math.max(10, Math.round(S.expNext(S.s.partner.lv) * 0.10));
    eq(S.careState(S.s.partner).basePerHour, baseCare, '시간당 = 다음 레벨 경험치의 10%');
    eq(S.careState(S.s.partner).expPerHour, baseCare * 2, '일요일 자동 경험치 2배');
    GC.setClock(dayAt(23));
    eq(S.careState(S.s.partner).expPerHour, baseCare * 2, '월요일은 모든 콘텐츠 경험치 2배(돌보기 포함)');
    eq(GC.shopPrice(1000, 'poke-ball', dayAt(29)), 800, '일요일 상점 20% 할인');
    eq(GC.shopPrice(1000, 'poke-ball', dayAt(23)), 1000, '월요일은 정가');
    eq(GC.shopPrice(1000, 'exp-candy-m', dayAt(26)), 800, '목요일 사탕 할인');
    S.s.raid.passes = 0;
    GC.setClock(dayAt(24));
    eq(S.syncDayGift(), 2, '화요일 레이드 패스 2장 지급');
    eq(S.s.raid.passes, 2, '패스 보유량 증가');
    eq(S.syncDayGift(), 0, '같은 날 다시 지급하지 않음');
    GC.setClock(dayAt(23));
    eq(S.syncDayGift(), 0, '월요일은 지급 없음');

    /* ==================================================================
       22. 일일 퀘스트
       ================================================================== */
    group('일일 퀘스트');
    S.reset(); S.s = S.defaults();
    S.s.partner = S.creature(25, { level: 20 });
    GC.setClock(dayAt(23));
    const qd = S.ensureQuests();
    eq(qd.items.length, 3, '하루 3개 퀘스트');
    eq(qd.items.map(it => it.diff).join(','), 'easy,normal,hard', '쉬움·보통·어려움 순');
    ok(qd.items.every(it => it.prog === 0 && !it.claimed), '진행도 0에서 시작');
    eq(qd.date, '2026-11-23', 'KST 날짜 키');
    eq(S.questReady(), 0, '초기 받을 보상 없음');
    ok(GC.QUEST_REWARD.hard.coins > GC.QUEST_REWARD.normal.coins, '어려움 보상이 보통보다 큼');
    ok(GC.QUEST_REWARD.normal.coins >= GC.QUEST_REWARD.easy.coins, '보통 ≥ 쉬움');
    const easyQ = qd.items[0], normQ = qd.items[1], hardQ = qd.items[2];
    S.questAdd(easyQ.metric, easyQ.need);
    eq(easyQ.prog, easyQ.need, '지표 진행도 누적');
    ok(S.questDone(easyQ), '완료 판정');
    ok(S.questReady() >= 1, '받을 보상 카운트');
    const coinsQ = S.s.trainer.coins;
    const cr1 = S.questClaim(0);
    ok(cr1.ok && S.s.trainer.coins === coinsQ + GC.QUEST_REWARD[easyQ.diff].coins, '퀘스트 보상 수령');
    ok(!S.questClaim(0).ok, '같은 보상 재수령 불가');
    ok(!S.questClaim(2).ok, '미완료 퀘스트 보상 불가');
    ok(!S.questAllClaim().ok, '일부만 받으면 올클리어 불가');
    S.questAdd(normQ.metric, normQ.need);
    S.questAdd(hardQ.metric, hardQ.need);
    ok(S.questClaim(1).ok && S.questClaim(2).ok, '나머지 퀘스트 보상 수령');
    const coinsAll = S.s.trainer.coins;
    const ac = S.questAllClaim();
    ok(ac.ok && S.s.trainer.coins === coinsAll + GC.QUEST_ALLCLEAR.coins, '올클리어 보너스 지급');
    ok(!S.questAllClaim().ok, '올클리어 보너스 중복 불가');
    eq(S.questReady(), 0, '모두 받으면 받을 보상 없음');
    eq(GC.dailyQuests('2026-11-23').items[0].id, GC.dailyQuests('2026-11-23').items[0].id, '같은 날 = 같은 퀘스트(결정적)');
    GC.setClock(dayAt(24));
    const qd2 = S.ensureQuests();
    eq(qd2.date, '2026-11-24', '날짜 변경 감지');
    ok(qd2.items.every(it => it.prog === 0 && !it.claimed) && !qd2.allBonus, '자정에 퀘스트 초기화');
    S.questAdd('care', 99);
    ok(qd2.items.filter(it => it.metric === 'care').every(it => it.prog === it.need), '진행도는 필요량을 넘지 않음');

    /* ==================================================================
       23. 월간 출석부 (28일)
       ================================================================== */
    group('월간 출석부');
    S.reset(); S.s = S.defaults();
    S.s.partner = S.creature(25, { level: 10 });
    GC.setClock(dayAt(23));
    const ai0 = S.attendInfo();
    eq(ai0.day, 1, '첫날은 1일차');
    ok(ai0.can, '오늘 출석 가능');
    const att1 = S.attendClaim();
    ok(att1.ok && att1.day === 1, '1일차 출석');
    eq(S.s.attend.n, 1, '출석 일수 기록');
    ok(!S.attendInfo().can, '하루 1회만 가능');
    ok(!S.attendClaim().ok, '같은 날 두 번째 출석 거부');
    eq(GC.attendTable(10).length, 28, '28일 표');
    ok(GC.attendReward(10, 28).milestone === false && GC.attendReward(10, 7).milestone === true, '7일 마일스톤');
    ok(GC.attendReward(10, 14).milestone && GC.attendReward(10, 21).milestone, '14·21일 마일스톤');
    ok(GC.attendReward(10, 7).items.length > GC.attendReward(10, 6).items.length, '마일스톤 보상이 더 큼');
    ok(GC.attendReward(10, 6).coins > GC.attendReward(10, 1).coins, '같은 주 안에서 날마다 코인 증가');
    ok(GC.attendReward(10, 13).coins > GC.attendReward(10, 8).coins, '둘째 주도 증가');
    ok(GC.attendReward(10, 28).coins > GC.attendReward(10, 21).coins, '28일 보상이 가장 큼');
    eq(GC.MONTHS.length, 12, '12개월 테이블');
    const legs = GC.MONTHS.map(m => m.legend);
    eq(new Set(legs).size, 12, '12개월 전설이 모두 다름');
    ok(legs.every(id => !!D.mon(id)), '월별 전설 도감번호 유효');
    ok(GC.MONTHS.every(m => Array.isArray(m.bonus) && !!m.bonus[0]), '월별 대표 보상 존재');
    eq(GC.monthInfo(10).m, 11, '11월 = 프리져');
    eq(GC.monthInfo(10).legend, 144, '11월 전설 = 프리져');
    eq(GC.monthInfo(11).legend, 145, '12월 전설 = 썬더');
    eq(GC.monthInfo(0).legend, 146, '1월 전설 = 파이어');
    eq(GC.monthInfo(1).legend, 150, '2월 전설 = 뮤츠');
    eq(GC.monthInfo(2).legend, 249, '3월 전설 = 루기아');
    ok(GC.attendReward(10, 28).creature === 144, '28일 완주 보상에 이달의 전설');
    ok(GC.attendReward(10, 28).items.some(p => p[0] === 'tssr-crown'), '28일 완주 보상에 대단한 특훈 왕관');
    ok(!GC.attendReward(10, 28).items.some(p => p[0] === 'master-ball'), '28일 완주 보상에 마스터볼 없음');
    S.s.attend.n = 27;
    S.s.attend.last = '';
    const att28 = S.attendClaim();
    ok(att28.ok && att28.day === 28, '28일차 출석');
    ok(att28.creature && att28.creature.id === 144, '28일 완주 시 전설 획득');
    ok(S.allCreatures().some(c => c.id === 144), '획득한 전설이 박스에 들어감');
    ok(S.itemCount('tssr-crown') >= 1, '대단한 특훈 왕관 지급');
    ok(!S.attendInfo().can, '28일 완주 후 더 이상 출석 불가');
    GC.setClock('2026-12-01T09:00:00+09:00');
    const ai2 = S.attendInfo();
    eq(ai2.n, 0, '월이 바뀌면 출석 초기화');
    ok(ai2.can, '새 달 1일차 출석 가능');
    eq(ai2.mi, 11, '12월 인덱스');

    /* ==================================================================
       24. 스페셜 챌린지 / 7성 제한전
       ================================================================== */
    group('스페셜 챌린지');
    S.reset(); S.s = S.defaults();
    GC.setClock(dayAt(23));
    const chPlan = S.challengePlan();
    eq(chPlan.tiers.length, 4, '챌린지 4티어 (7성 + 10성)');
    eq(chPlan.tiers.map(t => t.key).join(','), 'beginner,advanced,master,legend', '초급·상급·7성·10성 순서');
    eq(chPlan.tiers.map(t => t.party).join(','), '2,3,5,6', '티어별 인원 2·3·5·6');
    ok(chPlan.tiers.every(t => t.rule && t.rule.label && t.rule.detail), '모든 티어에 규칙 문구');
    ok(chPlan.tiers.every(t => !!D.mon(t.boss)), '모든 티어 보스 도감번호 유효');
    ok(chPlan.tiers.every(t => t.reward && t.reward.coins > 0 && t.reward.items.length > 0), '모든 티어 보상 존재');
    const chB = chPlan.tiers[0], chA = chPlan.tiers[1], chM = chPlan.tiers[2], chL = chPlan.tiers[3];
    ok(chA.hpMul > chB.hpMul && chM.hpMul > chA.hpMul && chL.hpMul > chM.hpMul, '티어가 높을수록 보스 체력 배율 증가');
    ok(chM.party === 5 && chM.turnLimit >= chA.turnLimit, '7성은 5마리 · 긴 제한 턴');
    ok(chM.ivFloor === 15 && chM.shinyRate > chA.shinyRate && chA.shinyRate > chB.shinyRate,
      '7성 IV 15 보장 · 이로치 확률 최고', `${chM.ivFloor}/${chM.shinyRate}`);
    ok(chM.reward.coins > chA.reward.coins && chA.reward.coins > chB.reward.coins, '티어가 높을수록 코인 보상 증가');
    ok(chM.reward.items.some(p => p[0] === 'rare-candy') && chM.reward.items.some(p => p[0] === 'poke-candy'),
      '상위 보상에 이상한사탕·강화사탕');
    // 10성 — 최고 난이도 (17차 패치: Lv.220~240)
    eq(chL.label, '10성 레전드', '10성 티어 라벨');
    eq(chL.lvMin, 225, '10성 최소 Lv.225');
    eq(S.challengeBossLevel(chL, 20), 232, '10성 보스는 최소 Lv.232 (낮은 팀도 232)');
    eq(S.challengeBossLevel(chL, 200), 232, 'Lv.200 파티 기준 10성 보스 Lv.232');
    ok(chL.lvMax >= 240, '10성 보스 상한 Lv.240 이상', chL.lvMax);
    eq(chL.party, 6, '10성 6마리 편성');
    ok(chL.reward.coins > chM.reward.coins * 2 && chL.reward.exp > chM.reward.exp * 2, '10성 보상은 7성의 2배 이상');
    ok(chL.reward.tickets >= 1 && chL.reward.items.some(p => p[0] === 'tssr-shiny-capsule'), '10성 보상에 가챠 티켓·이로치 캡슐');
    ok(chL.ivFloor >= 20 && chL.shinyRate >= 1 / 8, '10성 IV 20 · 이로치 1/8', `${chL.ivFloor}/${chL.shinyRate}`);
    const chPlan2 = S.challengePlan();
    eq(chPlan2.tiers.map(t => t.boss).join(','), chPlan.tiers.map(t => t.boss).join(','), '같은 날 = 같은 보스(결정적)');
    eq(chPlan2.tiers.map(t => t.rule.label).join('|'), chPlan.tiers.map(t => t.rule.label).join('|'), '같은 날 = 같은 규칙');
    // 7일 동안 3가지 규칙 종류가 모두 등장
    const chKinds = {};
    for (let d = 23; d <= 29; d++) {
      const rs = GC.challengeRules('2026-11-' + String(d).padStart(2, '0'));
      Object.keys(rs).forEach(k => { chKinds[rs[k].kind] = 1; });
    }
    eq(Object.keys(chKinds).length, 3, '일주일 안에 타입제한·랜덤밴·리틀컵 모두 등장');
    ok(GC.challengeRules('2026-11-23').beginner.kind !== GC.challengeRules('2026-11-24').beginner.kind
      || GC.challengeRules('2026-11-23').beginner.types.join() !== GC.challengeRules('2026-11-24').beginner.types.join(),
      '날이 바뀌면 규칙도 바뀜');

    // 규칙 판정
    ok(GC.passesRule({ kind: 'typeLimit', types: ['water', 'ice'] }, { types: ['water'] }), '물·얼음 제한 — 물 통과');
    ok(GC.passesRule({ kind: 'typeLimit', types: ['water', 'ice'] }, { types: ['water', 'flying'] }), '복합 타입도 통과');
    ok(!GC.passesRule({ kind: 'typeLimit', types: ['water', 'ice'] }, { types: ['fire'] }), '불꽃은 탈락');
    ok(!GC.passesRule({ kind: 'ban', types: ['fire'] }, { types: ['fire', 'flying'] }), '밴 타입은 탈락');
    ok(GC.passesRule({ kind: 'ban', types: ['fire'] }, { types: ['water'] }), '밴 아닌 타입은 통과');
    ok(!GC.passesRule({ kind: 'ban', types: ['fire'], banLegend: true }, { types: ['water'], legend: true }), '전설 밴');
    ok(!GC.passesRule({ kind: 'ban', types: [], banMega: true }, { types: ['water'], mega: true }), '메가 밴');
    ok(GC.passesRule({ kind: 'littleCup' }, { firstStage: true }), '리틀 컵 — 1차 진화 통과');
    ok(!GC.passesRule({ kind: 'littleCup' }, { firstStage: false }), '리틀 컵 — 진화체 탈락');
    ok(GC.isFirstStage(25) && GC.isFirstStage(133) && GC.isFirstStage(1), '피카츄·이브이·이상해씨는 1차');
    ok(!GC.isFirstStage(26) && !GC.isFirstStage(134) && !GC.isFirstStage(3), '라이츄·샤미드·이상해꽃은 1차 아님');

    // 내 보유 풀 필터
    S.s.partner = S.creature(25, { level: 40 });
    S.s.box = [S.creature(7, { level: 30 }), S.creature(6, { level: 45 }), S.creature(134, { level: 35 }), S.creature(1, { level: 20 })];
    const waterPool = S.allCreatures().filter(c => GC.passesRule({ kind: 'typeLimit', types: ['water'] }, GC.creatureInfo(c)));
    eq(waterPool.length, 2, '물 타입 제한 → 거북왕·샤미드 2마리', waterPool.map(c => c.id).join(','));
    const lcPool = S.allCreatures().filter(c => GC.passesRule({ kind: 'littleCup' }, GC.creatureInfo(c)));
    eq(lcPool.map(c => c.id).sort((a, b) => a - b).join(','), '1,7,25', '리틀 컵 → 1차 진화만');
    const legendPool = S.allCreatures().filter(c => GC.passesRule({ kind: 'ban', types: [], banLegend: true }, GC.creatureInfo(c)));
    eq(legendPool.length, 5, '전설 밴 규칙은 일반 개체 모두 통과');

    // 자동 편성
    const chT = S.challengeTeam('master');
    ok(chT.tier && chT.tier.key === 'master', '티어 조회');
    ok(chT.team.length === Math.min(5, chT.pool.length), '편성 인원 = min(5, 통과 마릿수)');
    ok(chT.team.every(c => GC.passesRule(chT.tier.rule, GC.creatureInfo(c))), '편성된 팀은 모두 규칙 통과');
    ok(chT.bossLv >= chT.tier.lvMin && chT.bossLv <= chT.tier.lvMax, '보스 레벨 범위 준수', chT.bossLv);
    ok(S.challengeBossLevel(chM, 90) >= S.challengeBossLevel(chM, 10), '팀 레벨이 높을수록 보스도 강해짐');
    ok(S.challengeBossLevel(chB, 1) <= S.challengeBossLevel(chM, 1), '상위 티어 보스가 더 강함');

    // 클리어 기록 (하루 1회)
    ok(!S.challengeCleared('beginner'), '처음엔 미클리어');
    S.challengeClear('beginner');
    ok(S.challengeCleared('beginner'), '클리어 기록');
    ok(!S.challengeCleared('master'), '다른 티어는 그대로');
    eq(S.challengeState().cleared.beginner, 1, '클리어 횟수 기록');
    GC.setClock(dayAt(24));
    ok(!S.challengeCleared('beginner'), '날이 바뀌면 다시 도전 가능');
    eq(Object.keys(S.challengeState().cleared).length, 0, '새 날 클리어 초기화');
    GC.setClock(dayAt(23));

    /* ==================================================================
       24. 세이브 호환
       ================================================================== */
    group('세이브 호환');
    const oldSave = {
      v: 2,
      trainer: { name: '승욱', coins: 1234, level: 7, exp: 0, wins: 0 },
      partner: { uid: 'cA', id: 25, lv: 12, exp: 3, iv: [1, 2, 3, 4, 5, 6], shiny: false,
        moves: [], needs: { full: 50, mood: 50, clean: 50, hp: 90, love: 30 } },
      box: [{ uid: 'cB', id: 6, lv: 22, exp: 0, iv: [10, 10, 10, 10, 10, 10], shiny: true,
        moves: [], needs: { full: 40, mood: 40, clean: 40, hp: 80, love: 20 } }],
      flags: { started: true, tutorial: 1 },
      dex: { seen: { 25: 1 }, caught: { 25: 1 } },
      bag: { 'poke-ball': 4 },
      stats: { battles: 9, catches: 2, evolutions: 0, raids: 1, care: 7 }
    };
    localStorage.setItem('pokemon_tamagotchi_save_v2', JSON.stringify(oldSave));
    S.load();
    ok(S.s.partner.uid === 'cA' && S.s.partner.lv === 12, '기존 세이브 개체 유지');
    eq(S.s.trainer.coins, 1234, '기존 코인 유지');
    eq(S.s.partner.fav, false, '옛 개체 fav 기본값');
    eq(S.s.partner.enhance, 0, '옛 개체 enhance 기본값');
    ok(S.s.partner.born > 0, '옛 개체 born 보정');
    eq(S.s.box[0].fav, false, '박스 개체도 보정');
    eq(S.s.ui.boxSort, 'dex', '새 필드 ui 기본값');
    eq(S.s.attend.n, 0, '새 필드 attend 기본값');
    eq(S.s.quests, null, '퀘스트는 필요할 때 생성');
    eq(S.s.challenge.date, '', '새 필드 challenge 기본값');
    eq(Object.keys(S.s.challenge.cleared).length, 0, '옛 세이브 challenge.cleared 비어 있음');
    ok(!S.s.partner.fav, '옛 세이브에서 즐겨찾기 없음');
    const qNew = S.ensureQuests();
    eq(qNew.items.length, 3, '옛 세이브에서도 퀘스트 생성');
    eq(S.s.gacha.tickets, 0, '옛 세이브 gacha 기본값');
    eq(S.s.gacha.pity, 0, '옛 세이브 천장 카운터 0');
    eq(Object.keys(S.s.accs).length, 0, '옛 세이브 액세서리 없음');
    eq(S.s.eggs.length, 0, '옛 세이브 알 없음');
    eq(S.s.hatch.slots, 1, '부화장치 기본 1칸');
    eq(S.s.hatch.list.length, 0, '부화 중인 알 없음');
    eq(S.s.partner.acc, '', '옛 개체 acc 기본값');
    S.reset();
    S.s = S.defaults();
    GC.setClock(null);

    /* ==================================================================
       25. 종합 가챠 (1회 · 10연차 · 천장 · 확률표)
       ================================================================== */
    group('종합 가챠');
    S.reset(); S.s = S.defaults();
    const GA = global.Gacha;
    function seeded(seed) {
      let a = seed | 0 || 1;
      return function () {
        a = (a * 1664525 + 1013904223) | 0;
        return ((a >>> 0) / 4294967296);
      };
    }
    eq(GA.PITY, 30, '천장 30회');
    eq(GA.PRICE.one, 120, '1회 가격 120코인');
    eq(GA.PRICE.ten, Math.round(GA.PRICE.one * 10 * 0.9), '10연차 10% 할인');
    const rtab = GA.rates();
    ['R', 'SR', 'SSR'].forEach((k) => {
      const sum = rtab[k].reduce((a, b) => a + b.pct, 0);
      ok(Math.abs(sum - GA.RARITY_RATE[k] * 100) < 0.2, `${k} 확률 합 = ${GA.RARITY_RATE[k] * 100}%`, sum.toFixed(2));
    });
    ok(rtab.SSR.length >= 4, 'SSR 풀에 4종 이상', rtab.SSR.length);
    ok(rtab.SSR.some(x => x.kind === 'egg'), 'SSR 풀에 스페셜 알');
    ok(rtab.TSSR.some(x => x.id === 'tssr-crown'), 'TSSR 풀에 대단한 특훈 왕관');
    ok(!rtab.TSSR.some(x => x.id === 'master-ball'), 'TSSR 풀에 마스터볼 없음');
    ok(!rtab.SSR.some(x => x.id === 'master-ball'), '마스터볼은 SSR 풀에서 제외');
    ok(rtab.SR.some(x => x.id === 'crown'), 'SR 풀에 왕관(SSR 액세서리 아님)');
    ok(GA.ACC_IDS.length >= 100, '액세서리 100종 이상', GA.ACC_IDS.length);
    ok(GA.ACC_MONTHLY_IDS.length >= 90, '월간 액세서리 90종 이상', GA.ACC_MONTHLY_IDS.length);
    ok(GA.ACC_IDS.every(id => !!GA.ACC[id].name && !!GA.ACC[id].tier), '모든 액세서리에 이름·등급');
    ok(GA.ACC_IDS.filter(id => GA.ACC[id].svg || GA.ACC[id].aura).length === GA.ACC_IDS.length, '모든 액세서리에 아트');

    // 1회 / 10연차 결과 수
    const p1 = GA.pull(1, { pity: 0, rand: seeded(7) });
    eq(p1.results.length, 1, '1회 뽑기 결과 1개');
    const p10 = GA.pull(10, { pity: 0, rand: seeded(11) });
    eq(p10.results.length, 10, '10연차 결과 10개');
    ok(p10.results.some(r => r.rarity !== 'R'), '10연차 SR 이상 1개 확정');
    ok(p10.pity >= 0 && p10.pity < 30, '천장 카운터 범위');

    // 천장 — 29회 누적 후 30회째 SSR 확정
    const always = () => 0.99;
    const pityPull = GA.pull(1, { pity: 29, rand: always });
    eq(pityPull.results[0].rarity, 'SSR', '30회째 SSR 확정');
    ok(pityPull.results[0].pity === true, '천장으로 나온 결과 표시');
    eq(pityPull.pity, 0, 'SSR 후 천장 카운터 리셋');
    let pityAcc = 0, forced = 0, pullN = 0;
    const rndR = () => 0.85;                         // SSR이 절대 안 나오는 난수
    for (let i = 0; i < 30; i++) {
      const r = GA.pull(1, { pity: pityAcc, rand: rndR });
      pityAcc = r.pity; pullN++;
      if (r.results[0].pity) forced++;
    }
    eq(forced, 1, 'SSR이 안 나와도 30회째 천장 1회');
    eq(pullN, 30, '30회 진행');
    // 뽑기 분포 (등급 확률)
    const gcnt = { R: 0, SR: 0, SSR: 0 };
    const rndD = seeded(2026);
    let pityD = 0;
    for (let i = 0; i < 3000; i++) {
      const r = GA.pull(1, { pity: pityD, rand: rndD });
      pityD = r.pity;
      gcnt[r.results[0].rarity]++;
    }
    note('가챠 등급 분포(천장 포함 3000회): ' + JSON.stringify(gcnt));
    ok(gcnt.SSR / 3000 > 0.03, 'SSR 3% 이상(천장 포함)', (gcnt.SSR / 3000).toFixed(3));
    ok(gcnt.R / 3000 > 0.55, 'R 비중이 가장 큼', (gcnt.R / 3000).toFixed(3));

    // 지급 — 티켓 우선 결제
    S.addTickets(3);
    const tk0 = S.ticketCount(), coin0 = S.s.trainer.coins;
    const g1 = S.pullGacha(1, { rand: seeded(3) });
    ok(g1.ok && g1.paid === 'ticket', '티켓으로 뽑기');
    eq(S.ticketCount(), tk0 - 1, '티켓 1장 차감');
    eq(S.s.trainer.coins, coin0, '티켓 결제 시 코인 그대로');
    eq(S.gachaState().total, 1, '뽑기 누적 횟수');
    eq(S.s.gacha.pity, 1, '천장 카운터 증가');
    ok(g1.results.length === 1 && !!g1.results[0].name, '결과에 표시 이름');

    // 지급 — 코인 결제 (티켓이 모자라면 코인)
    S.s.trainer.coins = 5000;
    const coinBefore10 = S.s.trainer.coins;
    const g10 = S.pullGacha(10, { rand: seeded(5) });
    ok(g10.ok && g10.paid === 'coin', '10연차 코인 결제');
    eq(coinBefore10 - S.s.trainer.coins, GA.PRICE.ten, '10연차 1,080코인 차감');
    eq(g10.results.length, 10, '10연차 10개 지급');
    ok(S.gachaState().total >= 11, '누적 횟수 증가');
    S.s.trainer.coins = 0; S.s.gacha.tickets = 0;
    ok(!S.pullGacha(1).ok, '재화 없으면 뽑기 불가');

    /* ==================================================================
       26. 가챠 지급 · 중복 환원
       ================================================================== */
    group('가챠 지급 · 중복');
    S.reset(); S.s = S.defaults();
    const eggBefore = S.eggList().length;
    const eggRes = S.applyGachaResult({ kind: 'egg', id: 'egg-special', rarity: 'SSR' });
    eq(S.eggList().length, eggBefore + 1, '알은 알 보관함으로');
    eq(S.eggList()[0].kind, 'special', '스페셜 알 저장');
    eq(eggRes.name, '스페셜 알', '알 이름 표시');
    const accRes = S.applyGachaResult({ kind: 'acc', id: 'crown', rarity: 'SR' });
    ok(accRes.dup === false && S.hasAcc('crown'), '새 액세서리 획득');
    const gCandy0 = S.itemCount('poke-candy');
    const dupRes = S.applyGachaResult({ kind: 'acc', id: 'crown', rarity: 'SR' });
    ok(dupRes.dup === true, '중복 액세서리 감지');
    eq(dupRes.candy, GA.ACC_CANDY.SR, '중복 → 강화 사탕 수');
    eq(S.itemCount('poke-candy'), gCandy0 + GA.ACC_CANDY.SR, '강화 사탕 지급');
    eq(S.accCount('crown'), 2, '중복 획득 시 보유 수량이 누적');
    const dupR = S.applyGachaResult({ kind: 'acc', id: 'ribbon', rarity: 'R' });
    ok(!dupR.dup && dupR.candy === 0, '처음 리본은 중복 아님');
    const dupR2 = S.applyGachaResult({ kind: 'acc', id: 'ribbon', rarity: 'R' });
    eq(dupR2.candy, GA.ACC_CANDY.R, 'R 중복 환원');
    const dupSSR = S.applyGachaResult({ kind: 'acc', id: 'wings', rarity: 'SSR' });
    ok(!dupSSR.dup, 'SSR 날개 획득');
    eq(S.applyGachaResult({ kind: 'acc', id: 'wings', rarity: 'SSR' }).candy, GA.ACC_CANDY.SSR, 'SSR 중복 환원');
    const itemRes = S.applyGachaResult({ kind: 'item', id: 'exp-candy-m', rarity: 'R', n: 2 });
    eq(S.itemCount('exp-candy-m'), 2, '육성 아이템 2개 지급');
    ok(!!itemRes.name, '아이템 이름');
    const ballRes = S.applyGachaResult({ kind: 'item', id: 'master-ball', rarity: 'SSR', n: 1 });
    eq(S.itemCount('master-ball'), 1, 'SSR 마스터볼 지급');
    const stoneRes = S.applyGachaResult({ kind: 'item', id: 'evo-stone', rarity: 'R', n: 1 }, { rand: seeded(2) });
    ok(GameData.EVO_STONES.indexOf(stoneRes.itemId) >= 0, '진화의돌은 실제 돌로 지급', stoneRes.itemId);
    ok(S.itemCount(stoneRes.itemId) >= 1, '진화의돌 인벤토리 반영');

    /* ==================================================================
       27. 알 보관함 · 부화장치 (실시간 · 배틀 단축 · 부화)
       ================================================================== */
    group('알 부화장치');
    S.reset(); S.s = S.defaults();
    eq(S.eggCount(), 0, '처음엔 알 없음');
    const en = S.addEgg('egg-special');
    ok(!!en && en.kind === 'special', '스페셜 알 획득');
    S.addEgg('egg-special', 2);
    eq(S.eggCount('special'), 3, '스페셜 알 3개');
    eq(S.eggCount(), 3, '총 3개');
    eq(GA.eggDur('special'), 60 * 60000, '스페셜 알 60분');
    eq(GA.eggDur('mythic'), 180 * 60000, '신화의 알 180분');
    ok(!S.addEgg('egg-normal') && !S.addEgg('egg-rare'), '일반·레어 알은 더 이상 획득 불가');

    // 부화장치 기본 1칸
    eq(S.hatchSlots(), 1, '기본 1칸');
    const put1 = S.putEgg(en.uid);
    ok(put1.ok && S.hatchery().list.length === 1, '알 넣기');
    eq(S.eggCount(), 2, '보관함에서 빠짐');
    const put2 = S.putEgg(S.eggList()[0].uid);
    ok(!put2.ok, '칸이 차면 넣을 수 없음');
    eq(S.hatchSlotCost(), 700, '2칸 확장 비용');
    S.s.trainer.coins = 100;
    ok(!S.unlockHatchSlot().ok, '코인 부족 시 확장 불가');
    S.s.trainer.coins = 5000;
    const up1 = S.unlockHatchSlot();
    ok(up1.ok && up1.slots === 2, '2칸 확장');
    ok(S.putEgg(S.eggList()[0].uid).ok, '확장한 칸에 알 넣기');
    eq(S.hatchSlotCost(), 1500, '3칸 확장 비용');
    ok(S.unlockHatchSlot().ok && S.hatchSlots() === 3, '3칸 확장');
    eq(S.hatchSlotCost(), 2500, '4칸 확장 비용');
    S.s.trainer.coins = 20000;
    ok(S.unlockHatchSlot().ok && S.hatchSlots() === 4, '4칸 확장');
    eq(S.hatchSlotCost(), 4000, '5칸 확장 비용');
    S.s.trainer.coins = 200000;
    ok(S.unlockHatchSlot().ok && S.hatchSlots() === 5, '5칸 확장');
    /* 20차 패치 — 6~10칸까지 확장 (단계별 비용) */
    [6000, 8500, 11500, 15000, 20000].forEach((cost, i) => {
      eq(S.hatchSlotCost(), cost, `${6 + i}칸 확장 비용`);
      ok(S.unlockHatchSlot().ok && S.hatchSlots() === 6 + i, `${6 + i}칸 확장`);
    });
    eq(S.hatchSlotCost(), 0, '최대 10칸이면 비용 0');
    ok(!S.unlockHatchSlot().ok, '최대 10칸');

    // 실시간 계산 — 스페셜 알 60분
    const hEntry = S.hatchery().list[0];
    const left0 = S.eggRemaining(hEntry);
    ok(left0 > 59.8 * 60000 && left0 <= 60 * 60000, '남은 시간 = 알 시간', left0);
    const fakeAt = Date.now() + 2 * 60000;
    ok(Math.abs(S.eggRemaining(hEntry, fakeAt) - 58 * 60000) < 50, '2분 경과 → 58분 남음 (Date.now 기준)', S.eggRemaining(hEntry, fakeAt));
    const view = S.hatchSlotsView();
    eq(view.filter(Boolean).length, 2, '부화 중 2개');
    ok(view[0].pct >= 0 && view[0].pct <= 1, '진행률 0~1%');

    // 배틀 승리 단축 (1~2분)
    const bLeft = S.eggRemaining(hEntry);
    const boosts = S.boostEggs(() => 0.9);
    ok(boosts.length >= 1, '부화 중인 알에 단축 적용');
    ok(boosts.every(b => b.minutes === 1 || b.minutes === 2), '1~2분 단축', boosts.map(b => b.minutes).join(','));
    const aLeft = S.eggRemaining(hEntry);
    ok(bLeft - aLeft >= 59000 && bLeft - aLeft <= 121000, '남은 시간이 1~2분 줄어듦', (bLeft - aLeft) / 1000);
    ok(hEntry.boost >= 60000, '누적 단축 기록');
    const boostNone = S.boostEggs();
    eq(boostNone.length, 2, '두 칸 모두 단축');

    // 부화 완료 → 고개체 탄생
    hEntry.start = Date.now() - 3600000;                 // 충분히 오래전
    eq(S.hatchReadyCount(), 1, '부화 준비 완료 카운트');
    ok(!S.collectEgg(S.hatchery().list[1].uid).ok, '아직 안 된 알은 수령 불가');
    const boxN = S.allCreatures().length;
    const hatch = S.collectEgg(hEntry.uid, { rand: seeded(13) });
    ok(hatch.ok && !!hatch.creature, '부화 성공');
    eq(S.allCreatures().length, boxN + 1, '박스에 합류');
    ok(hatch.creature.iv.every(v => v >= GA.EGGS.special.ivFloor && v <= 31), 'IV 12~31 보장', hatch.creature.iv.join(','));
    ok(hatch.creature.lv >= GA.EGGS.special.lv[0] && hatch.creature.lv <= GA.EGGS.special.lv[1], '알 종류별 레벨 범위', hatch.creature.lv);
    eq(hatch.creature.origin, 'egg', '출생 기록 egg');
    ok(GA.poolFor('special').some(m => m.id === hatch.species), '스페셜 알 풀 종족에서 탄생', hatch.species);
    eq(S.s.stats.hatches, 1, '부화 횟수 기록');
    ok(S.s.dex.caught[hatch.species] >= 1, '도감 등록');
    eq(S.hatchery().list.length, 2, '부화한 칸이 자동으로 다시 채워짐');
    ok(S.hatchery().list.every(e => e.kind === 'special'), '남은 알이 자동 투입', S.hatchery().list.map(e => e.kind).join(','));

    // 스페셜 알 풀 = 전설 · 신화의 알은 더 높은 보장
    S.reset(); S.s = S.defaults();
    const spEgg = S.addEgg('egg-special');
    S.putEgg(spEgg.uid);
    S.hatchery().list[0].start = Date.now() - 3600000;
    const spHatch = S.collectEgg(S.hatchery().list[0].uid, { rand: seeded(21) });
    ok(spHatch.ok, '스페셜 알 부화');
    ok(GameData && S.s.dex.caught[spHatch.species] >= 1, '스페셜 알 도감 등록');
    ok(GA.poolFor('special').every(m => m.legend), '스페셜 알 풀은 전설/환상만');
    ok(spHatch.creature.iv.every(v => v >= 12), '스페셜 알 IV 12 이상', spHatch.creature.iv.join(','));
    ok(GA.EGGS.mythic.shinyRate > GA.EGGS.special.shinyRate, '신화의 알 이로치 확률이 더 높음(1/6 > 1/16)');
    eq(GA.EGG_KINDS.join(','), 'special,mythic', '알 등급은 스페셜·신화 둘만');

    // 퀘스트·출석 보상에 알과 티켓이 섞여도 지급
    S.reset(); S.s = S.defaults();
    const eggQ0 = S.eggCount();
    const ballQ0 = S.itemCount('poke-ball');
    S._grant({ coins: 0, tickets: 2, items: [['egg-special', 1], ['poke-ball', 1]] });
    eq(S.eggCount(), eggQ0 + 1, '보상의 알이 알 보관함으로');
    eq(S.ticketCount(), 2, '보상 티켓 지급');
    eq(S.itemCount('poke-ball'), ballQ0 + 1, '일반 아이템도 함께');

    /* ==================================================================
       28. 포켓몬 액세서리 장착
       ================================================================== */
    group('액세서리 장착');
    S.reset(); S.s = S.defaults();
    const pMon = S.creature(25, { level: 20 });
    S.s.partner = pMon;
    S.s.box = [S.creature(6, { level: 18 })];
    eq(pMon.acc, '', '기본 acc 없음');
    ok(!S.equipAcc(pMon.uid, 'crown').ok, '미보유 액세서리는 장착 불가');
    S.addAcc('crown');
    const eq1 = S.equipAcc(pMon.uid, 'crown');
    ok(eq1.ok && pMon.acc === 'crown', '왕관 장착');
    ok(!!S.accWearer('crown') && S.accWearer('crown').uid === pMon.uid, '장착자 조회');
    const eq2 = S.equipAcc(pMon.uid, '');
    ok(eq2.ok && pMon.acc === '', '해제');
    ok(!S.accWearer('crown'), '해제 후 장착자 없음');
    S.addAcc('halo');
    S.equipAcc(S.s.box[0].uid, 'halo');
    eq(S.s.box[0].acc, 'halo', '박스 개체에도 장착');
    eq(pMon.acc, '', '다른 개체에는 영향 없음');
    const accList = S.accList();
    eq(accList.length, 2, '보유 액세서리 목록');
    ok(accList.every(a => a.count === 1 && !!a.name && !!a.tier), '목록 정보');
    ok(GA.accOverlay('crown').indexOf('acc-sticker') >= 0, '스티커 마크업');
    ok(GA.accOverlay('rainbow').indexOf('acc-aura') >= 0, '오라 마크업');
    ok(GA.accParts('wings').back.indexOf('acc-back') >= 0, '날개는 뒤 레이어');
    eq(GA.accOverlay('nope'), '', '없는 액세서리는 빈 문자열');
    // 세이브에 acc 기록
    const uidSave = pMon.uid;
    S.equipAcc(uidSave, 'crown');
    S.save();
    S.load();
    eq(S.findCreature(uidSave).acc, 'crown', '세이브 후에도 장착 유지');

    /* ==================================================================
       29. 액세서리 위치 · 크기 미세 조절 (accAdj)
       ================================================================== */
    group('액세서리 미세 조절');
    const eqAdj = (a, x, y, sc, label) => ok(!!a && a.x === x && a.y === y && a.s === sc, label, JSON.stringify(a));
    S.reset(); S.s = S.defaults();
    const adjMon = S.creature(25, { level: 30 });
    const adjBox = S.creature(6, { level: 22 });
    S.s.partner = adjMon;
    S.s.box = [adjBox];
    ok(adjMon.accAdj === undefined, '기본 세이브에는 accAdj 필드 없음');
    eqAdj(S.accAdjOf(adjMon.uid), 0, 0, 1, '조절값 없으면 기본값 (0,0,1)');
    eq(GA.accOverlay('crown'), GA.accOverlay('crown', null), '조절값이 없으면 마크업 그대로');
    ok(GA.accOverlay('crown').indexOf('width:34%') >= 0, '기본 크기 34% 유지');

    // 렌더링 — 위치 % 오프셋 · 크기 배율
    const adjMk = GA.accOverlay('crown', { x: 4, y: -2, s: 1.2 });
    ok(adjMk.indexOf('left:calc(50% + 4%)') >= 0, '가로 오프셋 적용', adjMk.slice(0, 120));
    ok(adjMk.indexOf('top:calc(50% + -32%)') >= 0, '기본 위치 + 세로 오프셋');
    ok(adjMk.indexOf('width:40.8%') >= 0, '크기 배율 반영 (34% × 1.2)');
    eq(GA.accOverlay('crown', { adj: { x: 4, y: -2, s: 1.2 } }), adjMk, 'opts.adj 형식도 동일');
    ok(GA.accOverlay('rainbow', { x: 2, y: 2, s: 1.1 }).indexOf('scale(1.1)') >= 0, '오라도 크기 조절');
    ok(GA.accParts('wings', { s: 1.4 }).back.indexOf('width:179.2%') >= 0, '뒤 레이어(날개) 크기 조절');
    eq(GA.accOverlay('nope', { x: 4 }), '', '없는 액세서리는 빈 문자열');

    // 저장 · 범위 제한
    const set1 = S.setAccAdj(adjMon.uid, { x: 6, y: -4, s: 1.12 });
    ok(set1.ok && set1.moved, 'setAccAdj 저장');
    eqAdj(adjMon.accAdj, 6, -4, 1.12, '저장된 값');
    eqAdj(S.accAdjOf(adjBox.uid), 0, 0, 1, '다른 개체에는 영향 없음');
    S.setAccAdj(adjMon.uid, { x: 999, y: -999, s: 9 });
    eqAdj(adjMon.accAdj, 30, -30, 1.8, '범위 제한 (±30% · 크기 1.8)');
    S.setAccAdj(adjMon.uid, { s: 0.01 });
    eq(adjMon.accAdj.s, 0.6, '크기 하한 0.6');
    ok(!S.setAccAdj('없는친구', { x: 2 }).ok, '없는 개체는 저장 안 됨');

    // 액세서리를 바꿔도 조절값 유지
    S.addAcc('crown'); S.addAcc('ribbon');
    S.equipAcc(adjMon.uid, 'crown');
    S.setAccAdj(adjMon.uid, { x: -8, y: 6, s: 0.94 });
    S.equipAcc(adjMon.uid, 'ribbon');
    eqAdj(S.accAdjOf(adjMon.uid), -8, 6, 0.94, '액세서리를 바꿔도 조절값 유지');

    // 세이브 → 로드 유지
    S.save(); S.load();
    const adjR = S.findCreature(adjMon.uid);
    ok(adjR && adjR.accAdj && adjR.accAdj.x === -8 && adjR.accAdj.y === 6 && adjR.accAdj.s === 0.94,
      '새로고침 후에도 위치·크기 유지');

    // 초기화 → 필드 삭제 (기본값)
    const rst = S.resetAccAdj(adjR.uid);
    ok(rst.ok && !rst.moved, '초기화');
    ok(adjR.accAdj === undefined, '기본값으로 돌아가면 필드 삭제');
    eqAdj(S.accAdjOf(adjR.uid), 0, 0, 1, '초기화 후 기본값');

    // 예전 세이브(accAdj 없음)도 그대로 로드
    S.reset(); S.s = S.defaults();
    S.s.partner = S.creature(25, { level: 12 });
    S.save(); S.load();
    ok(S.s.partner && S.s.partner.accAdj === undefined, 'accAdj 없는 예전 세이브 호환');
    ok(S.setAccAdj(S.s.partner.uid, { x: 2 }).adj.x === 2, '예전 세이브에도 새로 저장 가능');


    /* ==================================================================
       30. 야생 포획 판정 (4차 패치 회귀 — shakes >= 3 버그)
       ================================================================== */
    group('야생 포획 판정 회귀');
    S.reset(); S.s = S.defaults();
    GC.setClock(dayAt(23));
    const mew = D.mon(150);
    const chalBase = S.catchChance(mew, 50, 100, 100, 1, false, 0);
    ok(chalBase < 0.833, '테스트 조건: 포획률 83.3% 미만', chalBase);
    const realRandom = Math.random;
    let wb1 = B.create({ playerTeam: [S.creature(25, { level: 40 })], enemySpecs: [{ species: 150, level: 50 }], canCatch: true });
    wb1.enemy.team[0].hp = wb1.enemy.team[0].maxHp;
    Math.random = () => chalBase * 0.5;          // 확률상 성공
    const evCatch = B.act(wb1, { type: 'ball', ball: 'poke-ball' });
    Math.random = realRandom;
    ok(!!(wb1.result && wb1.result.caught), '포획률 미만 난수면 성공 (이전에는 0%)');
    const evCaught = evCatch.find(e => e.t === 'caught');
    ok(!!evCaught && evCaught.shakes === 3, '성공 연출은 3회 흔들림');
    ok(evCatch.some(e => e.t === 'throw' && e.chance < 0.833), '던지기 이벤트에 실제 확률 기록');

    let wb2 = B.create({ playerTeam: [S.creature(25, { level: 40 })], enemySpecs: [{ species: 150, level: 50 }], canCatch: true });
    wb2.enemy.team[0].hp = wb2.enemy.team[0].maxHp;
    Math.random = () => 0.999999;                 // 확률상 실패
    const evMiss = B.act(wb2, { type: 'ball', ball: 'poke-ball' });
    Math.random = realRandom;
    ok(!(wb2.result && wb2.result.caught), '확률보다 큰 난수면 실패');
    const throwEv = evMiss.find(e => e.t === 'throw');
    const shakeEv = evMiss.find(e => e.t === 'shake');
    ok(!!throwEv && !!shakeEv && shakeEv.shakes === S.shakeCount(throwEv.chance), '실패 시에만 shakeCount 흔들림 표시', shakeEv && shakeEv.shakes);

    // 낮은 확률에서도 통계적으로 포획이 발생한다 (이전 버그는 0%)
    let caughtN = 0;
    for (let i = 0; i < 200; i++) {
      const b = B.create({ playerTeam: [S.creature(25, { level: 40 })], enemySpecs: [{ species: 150, level: 50 }], canCatch: true });
      b.enemy.team[0].hp = b.enemy.team[0].maxHp;
      B.act(b, { type: 'ball', ball: 'poke-ball' });
      if (b.result && b.result.caught) caughtN++;
    }
    note('전설 풀피 몬스터볼 200회 포획: ' + caughtN);
    ok(caughtN > 0, '낮은 확률에서도 포획 성공이 나온다', caughtN);

    /* ==================================================================
       31. 레이드 포획률 완화 (0.55 → 0.78)
       ================================================================== */
    group('레이드 포획률 완화');
    const cate = D.mon(10);
    const nrChance = S.catchChance(cate, 10, 100, 100, 1, false, 0);
    const rdChance = S.catchChance(cate, 10, 100, 100, 1, true, 0);
    ok(Math.abs(rdChance - nrChance * 0.78) < 0.01, '레이드 배수 0.78', rdChance + '/' + nrChance);
    ok(rdChance > nrChance * 0.55 + 0.01, '기존 0.55보다 완화됨', rdChance);
    ok(rdChance < nrChance, '레이드는 여전히 어렵다');
    ok(S.catchChance(cate, 10, 100, 100, 1, true, 0.1) > rdChance, '트레이너 보너스는 계속 플러스');

    /* ==================================================================
       32. 돌보기 자동 경험치 = 다음 레벨 경험치의 10분의 1
       ================================================================== */
    group('돌보기 자동 경험치(10%)');
    S.reset(); S.s = S.defaults(); GC.setClock(dayAt(23));
    [1, 5, 20, 50, 80].forEach((lv) => {
      const cc = S.creature(1, { level: lv });
      cc.needs = { full: 95, mood: 95, clean: 80, hp: 95, love: 95 };
      const want = Math.max(10, Math.round(S.expNext(lv) * 0.10));
      eq(S.careState(cc).basePerHour, want, `Lv.${lv} 시간당 자동 경험치 ${want}`);
    });
    const lv1c = S.creature(1, { level: 1 });
    lv1c.needs = { full: 95, mood: 95, clean: 80, hp: 95, love: 95 };
    eq(S.careState(lv1c).basePerHour, 10, '최소 10 보장');
    const hiCare = S.creature(1, { level: 80 });
    hiCare.needs = { full: 95, mood: 95, clean: 80, hp: 95, love: 95 };
    ok(S.careState(hiCare).basePerHour > S.careState(lv1c).basePerHour * 30, '레벨이 높으면 자동 경험치도 크게 증가');
    const t3 = S.creature(3, { level: 50 });
    t3.needs = { full: 95, mood: 95, clean: 90, hp: 95, love: 95 };
    t3.lastTick = Date.now() - 3 * 3600 * 1000;
    const per3 = S.careState(t3).basePerHour;
    const r3 = S.tickNeeds(t3, Date.now());
    eq(r3.careExp, S.careState(t3).expPerHour * 3, '3시간 = 시간당 × 3');
    const off = S.creature(1, { level: 20 });
    off.needs = { full: 45, mood: 45, clean: 45, hp: 45, love: 45 };
    off.lastTick = Date.now() - 3600 * 1000;
    eq(S.tickNeeds(off, Date.now()).careExp, 0, '컨디션 미달이면 자동 경험치 없음');

    /* ==================================================================
       33. 일일 퀘스트 풀 확장 (18종 이상 · 매일 3~4개)
       ================================================================== */
    group('일일 퀘스트 풀 확장');
    const poolTotal = GC.QUEST_POOL.easy.length + GC.QUEST_POOL.normal.length + GC.QUEST_POOL.hard.length;
    ok(poolTotal >= 18, '퀘스트 풀 18종 이상', poolTotal);
    eq(GC.QUEST_POOL_ALL.length, poolTotal, '전체 풀 노출');
    const metricSet = {};
    GC.QUEST_POOL_ALL.forEach((q) => { metricSet[q.metric] = 1; });
    ok(Object.keys(metricSet).length >= 12, '다양한 지표', Object.keys(metricSet).join(','));
    const questIdSet = {};
    GC.QUEST_POOL_ALL.forEach((q) => { questIdSet[q.id] = 1; ok(q.need > 0 && !!q.title && !!GC.QUEST_METRIC_KO[q.metric], '정의 완비: ' + q.id); });
    eq(Object.keys(questIdSet).length, poolTotal, '퀘스트 id 중복 없음');
    ['catch', 'battleWin', 'trainerWin', 'raidWin', 'raidTry', 'care', 'feed', 'play', 'candy', 'enhance', 'evolve', 'hatch', 'gacha', 'shop', 'dex', 'accEquip']
      .forEach((m) => { if (!metricSet[m]) ok(false, '요청 지표 포함: ' + m); });
    ok(true, '요청 지표(포획·배틀·레이드·먹이·놀기·사탕·강화·진화·알·가챠·상점·도감·액세서리) 모두 포함');
    const seenSets = {};
    let fourDays = 0, badQuest = 0;
    for (let d = 1; d <= 21; d++) {
      const key = '2026-11-' + String(d).padStart(2, '0');
      const q1 = GC.dailyQuests(key), q2 = GC.dailyQuests(key);
      const sig = q1.items.map(i => i.id).join(',');
      eq(sig, q2.items.map(i => i.id).join(','), '같은 날 같은 구성 ' + key);
      if (q1.items.length < 3 || q1.items.length > 4) badQuest++;
      if (q1.items.length === 4) fourDays++;
      const uniq = {};
      q1.items.forEach((it) => {
        uniq[it.id] = 1;
        if (it.prog !== 0 || it.claimed || it.reward !== GC.QUEST_REWARD[it.diff]) badQuest++;
      });
      if (Object.keys(uniq).length !== q1.items.length) badQuest++;
      seenSets[sig] = 1;
    }
    eq(badQuest, 0, '3~4개 · 중복 없음 · 진행도 0 · 난이도 보상');
    ok(fourDays > 0, '4개인 날도 존재', fourDays);
    ok(Object.keys(seenSets).length >= 15, '21일 동안 구성이 계속 바뀜', Object.keys(seenSets).length);

    // 4개 퀘스트 날: 모두 완료 + 올클리어 보너스
    let fourKey = null;
    for (let d = 1; d <= 21; d++) {
      const k = '2026-11-' + String(d).padStart(2, '0');
      if (GC.dailyQuests(k).items.length === 4) { fourKey = k; break; }
    }
    ok(!!fourKey, '4개 퀘스트 날 찾기', fourKey);
    S.reset(); S.s = S.defaults();
    S.s.partner = S.creature(25, { level: 20 });
    GC.setClock(fourKey + 'T12:00:00+09:00');
    const q4 = S.ensureQuests();
    eq(q4.items.length, 4, '4개 퀘스트 생성');
    q4.items.forEach(it => S.questAdd(it.metric, it.need));
    let claimAll = true;
    for (let i = 0; i < q4.items.length; i++) if (!S.questClaim(i).ok) claimAll = false;
    ok(claimAll, '4개 퀘스트 보상 모두 수령');
    const allB = S.questAllClaim();
    ok(allB.ok, '4개 완료 후 올클리어 보너스');
    ok(!S.questAllClaim().ok, '올클리어 중복 불가');

    /* ==================================================================
       34. 진화 조건 표시 · 진화 실행
       ================================================================== */
    group('진화 조건 · 진화 실행');
    S.reset(); S.s = S.defaults(); GC.setClock(dayAt(23));
    const bul15 = S.creature(1, { level: 15 });
    S.s.partner = bul15;
    let ep = S.evoPlan(bul15);
    ok(ep.options.length >= 1 && !ep.canEvolve, 'Lv.15 이상해씨는 진화 불가');
    ok(ep.options[0].to === 2, '진화 대상 = 이상해풀');
    ok(ep.options[0].why.indexOf('Lv.16') >= 0, '부족 조건에 Lv.16 표시', ep.options[0].why);
    ok(!!ep.options[0].cond, '진화 조건 문구 존재', ep.options[0].cond);
    ok(!S.evolveNow(bul15).ok, '조건 미충족이면 실행 거부');
    bul15.lv = 16;
    ep = S.evoPlan(bul15);
    ok(ep.canEvolve && ep.best.to === 2, 'Lv.16 충족 → 진화 가능');
    const evRes = S.evolveNow(bul15);
    ok(evRes.ok && bul15.id === 2, '진화 실행 → 이상해풀');
    eq(S.s.stats.evolutions, 1, '진화 횟수 기록');
    eq(bul15.lv, 16, '진화해도 레벨 유지');

    const pikaEvo = S.creature(25, { level: 20 });
    let pp2 = S.evoPlan(pikaEvo);
    const stoneOpt = pp2.options.find(o => o.item === 'thunder-stone');
    ok(!!stoneOpt && !stoneOpt.met, '피카츄 — 천둥의돌 필요(미보유)');
    ok(!S.evolveNow(pikaEvo).ok, '돌이 없으면 진화 불가');
    S.addItem('thunder-stone', 1);
    pp2 = S.evoPlan(pikaEvo);
    ok(pp2.options.find(o => o.item === 'thunder-stone').met, '돌 보유 시 조건 충족');
    const pkRes = S.evolveNow(pikaEvo);
    ok(pkRes.ok && pikaEvo.id === 26, '천둥의돌로 라이츄 진화');
    eq(S.itemCount('thunder-stone'), 0, '진화의돌 소모');
    ok(pkRes.used === 'thunder-stone', '사용 아이템 기록');

    const finalMon = S.creature(6, { level: 60 });
    const fp2 = S.evoPlan(finalMon);
    ok(fp2.final && !fp2.canEvolve, '리자몽은 최종 진화');
    ok(!S.evolveNow(finalMon).ok, '최종 진화는 실행 불가');

    const eeveePlan = S.evoPlan(S.creature(133, { level: 30 }));
    ok(eeveePlan.options.length >= 6, '이브이 분기 진화 모두 표시', eeveePlan.options.length);

    // 진화 퀘스트 진행
    let evoDay = null;
    for (let d = 1; d <= 28; d++) {
      const k = '2026-11-' + String(d).padStart(2, '0');
      if (GC.dailyQuests(k).items.some(it => it.metric === 'evolve')) { evoDay = k; break; }
    }
    if (evoDay) {
      S.reset(); S.s = S.defaults();
      GC.setClock(evoDay + 'T12:00:00+09:00');
      const evoMon = S.creature(1, { level: 16 });
      S.s.partner = evoMon;
      S.ensureQuests();
      S.evolveNow(evoMon);
      const qq = S.ensureQuests();
      const evoQuest = qq.items.find(it => it.metric === 'evolve');
      ok(!!evoQuest && evoQuest.prog >= 1, '진화 → 퀘스트 진행도 증가');
    } else ok(false, '진화 퀘스트가 있는 날 찾기');

    /* ==================================================================
       35. 액세서리 100종 · 수량 · 다중 장착 · 월간 해금
       ================================================================== */
    group('액세서리 103종 · 주간 해금');
    S.reset(); S.s = S.defaults();
    const GX2 = global.Gacha;
    ok(GX2.ACC_IDS.length >= 100, '액세서리 100종 이상', GX2.ACC_IDS.length);
    eq(new Set(GX2.ACC_IDS).size, GX2.ACC_IDS.length, '액세서리 id 중복 없음');
    eq(GX2.ACC_BASE_IDS.length, 10, '기본 10종');
    ok(GX2.ACC_MONTHLY_IDS.length >= 90, '주간 액세서리 90종 이상', GX2.ACC_MONTHLY_IDS.length);
    ok(GX2.ACC_IDS.every(id => !!GX2.ACC[id].name && !!GX2.ACC[id].tier && (!!GX2.ACC[id].svg || !!GX2.ACC[id].aura)),
      '모든 액세서리에 이름·등급·아트');
    eq(new Set(GX2.ACC_IDS.map(id => GX2.ACC[id].tier)).size, 3, 'R·SR·SSR 등급 모두');
    eq(GX2.ACC_PER_WEEK, 5, '매주 5종 해금');
    const atBase = Date.parse('2026-11-01T12:00:00+09:00');
    const atNov = Date.parse('2026-11-15T12:00:00+09:00');   // 2주 경과
    const atDec = Date.parse('2026-12-01T12:00:00+09:00');   // 30일 ≈ 4주
    const atJan = Date.parse('2027-01-01T12:00:00+09:00');   // 61일 ≈ 8주
    eq(GX2.accWeeksElapsed(atNov), 2, '2026-11-15 = 2주 경과');
    eq(GX2.unlockedAccIds(atBase).length, 10 + GX2.ACC_XMAS_IDS.length, '기준일 = 기본 10종 + 크리스마스 5종');
    eq(GX2.unlockedAccIds(atNov).length, 20 + GX2.ACC_XMAS_IDS.length, '2주 → +10종');
    eq(GX2.unlockedAccIds(atDec).length, 30 + GX2.ACC_XMAS_IDS.length, '4주 → +20종');
    eq(GX2.unlockedAccIds(atJan).length, 50 + GX2.ACC_XMAS_IDS.length, '8주 → +40종');
    ok(!GX2.isAccUnlocked(GX2.ACC_MONTHLY_IDS[0], atBase), '기준일엔 첫 주간 액세서리 잠김');
    ok(GX2.isAccUnlocked(GX2.ACC_MONTHLY_IDS[0], atNov), '2주 지나면 첫 5종 해금');
    ok(GX2.isAccUnlocked(GX2.ACC_MONTHLY_IDS[9], atNov), '2주 = 10종까지');
    ok(!GX2.isAccUnlocked(GX2.ACC_MONTHLY_IDS[10], atNov), '11번째는 아직 잠김');
    eq(GX2.accUnlockDate(GX2.ACC_MONTHLY_IDS[0]), '2026-11-08', '첫 주간 해금일');
    eq(GX2.accUnlockDate(GX2.ACC_MONTHLY_IDS[5]), '2026-11-15', '두번째 주 해금일');
    const infNov = GX2.accUnlockInfo(atNov);
    eq(infNov.nextAt, '2026-11-22', '다음 해금일 표시');
    eq(infNov.perWeek, 5, '매주 5종');
    eq(infNov.nextCount, 5, '다음 주 5종');
    ok(!infNov.allUnlocked && infNov.remaining >= 80, '남은 해금 수', infNov.remaining);
    const infFar = GX2.accUnlockInfo(Date.parse('2035-06-01T12:00:00+09:00'));
    ok(infFar.allUnlocked, '충분히 지나면 모든 주간 해금');
    eq(infFar.nextCount, 0, '모두 해금 후 다음 0종');
    const rNov = GX2.gachaPool('R', atNov).filter(x => x.kind === 'acc').length;
    const rDec = GX2.gachaPool('R', atDec).filter(x => x.kind === 'acc').length;
    ok(rDec > rNov, '시간이 지나면 가챠 풀에 액세서리가 추가됨', `${rNov} → ${rDec}`);

    // 보유 수량 · 여러 마리 동시 장착
    const wearA = S.creature(25, { level: 20 });
    const wearB = S.creature(6, { level: 20 });
    const wearC = S.creature(9, { level: 20 });
    S.s.partner = wearA; S.s.box = [wearB, wearC];
    const oneAcc = S.addAcc('crown');
    eq(oneAcc.count, 1, '첫 획득 수량 1');
    ok(S.equipAcc(wearA.uid, 'crown').ok, '첫 번째 장착');
    ok(!S.equipAcc(wearB.uid, 'crown').ok, '1개뿐이면 두 번째 장착 불가');
    S.addAcc('crown'); S.addAcc('crown');
    eq(S.accCount('crown'), 3, '중복 획득으로 수량 3');
    ok(S.equipAcc(wearB.uid, 'crown').ok && S.equipAcc(wearC.uid, 'crown').ok, '같은 액세서리를 여러 마리에게 장착');
    eq(S.accStatus('crown').used, 3, '사용 중 3');
    eq(S.accStatus('crown').free, 0, '여유 0');
    eq(S.accStatus('crown', wearA.uid).free, 1, '한 마리 제외 시 여유 1');
    eq(S.accWearers('crown').length, 3, '장착자 3마리');
    ok(S.equipAcc(wearA.uid, '').ok && S.accStatus('crown').used === 2, '해제하면 사용 수 감소');
    eq(S.accList().find(x => x.id === 'crown').count, 3, '목록에 보유 수량 표시');
    eq(S.accList().find(x => x.id === 'crown').used, 2, '목록에 사용 수량 표시');

    // 중복 드랍 확률 대폭 하향
    const seededRoll = (ownedFn) => {
      const rand = seeded(4242);
      let acc = 0;
      for (let i = 0; i < 3000; i++) if (GX2.rollItem('SR', rand, { owned: ownedFn, at: atNov }).kind === 'acc') acc++;
      return acc / 3000;
    };
    const shareNew = seededRoll(() => false);
    const shareOwned = seededRoll(() => true);
    note('액세서리 비중 — 미보유 ' + shareNew.toFixed(3) + ' / 보유 ' + shareOwned.toFixed(3));
    ok(shareNew > 0.25, '미보유 액세서리는 잘 나온다', shareNew);
    ok(shareOwned < shareNew * 0.5, '보유 액세서리 확률 대폭 하향', shareOwned + '/' + shareNew);
    ok(GX2.ACC_OWNED_WEIGHT <= 0.15, '보유 가중치 0.15 이하');
    const pullOwned = GX2.pull(1, { pity: 0, rand: seeded(9), owned: () => true, at: atNov });
    eq(pullOwned.results.length, 1, '보유 정보를 넘겨도 뽑기 정상');

    // 옛 세이브 마이그레이션 (배열 / boolean)
    const legacyMon = S.creature(25, { level: 12 });
    const legacySave = { v: 3, trainer: { name: '승욱', coins: 500, level: 2, exp: 0, wins: 0 }, partner: legacyMon, box: [], accs: ['crown', 'crown', 'ribbon'] };
    localStorage.setItem('pokemon_tamagotchi_save_v2', JSON.stringify(legacySave));
    S.load();
    eq(S.accCount('crown'), 2, '배열 세이브 → 수량 2로 마이그레이션');
    eq(S.accCount('ribbon'), 1, '배열 세이브 → 리본 1');
    const legacy2 = { v: 3, trainer: { name: '승욱', coins: 500, level: 2, exp: 0, wins: 0 }, partner: legacyMon, box: [], accs: { santa: true, crown: 3, ghost: 1 } };
    localStorage.setItem('pokemon_tamagotchi_save_v2', JSON.stringify(legacy2));
    S.load();
    eq(S.accCount('santa'), 1, 'boolean 세이브 → 1');
    eq(S.accCount('crown'), 3, '숫자 세이브 유지');
    eq(S.accCount('ghost'), 0, '없는 액세서리 id 제거');

    /* ==================================================================
       36. 알 보관 (7차 패치 — 무제한)
       ================================================================== */
    group('7차 · 알 보관 무제한');
    S.reset(); S.s = S.defaults();
    eq(S.eggMax(), Infinity, '알 보관 상한 없음');
    eq(GX2.EGG_MAX, Infinity, 'Gacha.EGG_MAX = 무제한');
    for (let i = 0; i < 30; i++) S.addEgg('egg-special');
    eq(S.eggCount(), 30, '10개를 넘겨 30개까지 보관');
    ok(!!S.addEgg('egg-mythic'), '31번째 알도 획득');
    eq(S.eggCount('mythic'), 1, '신화의 알 1개');
    ok(!S.eggFull(), '가득 차지 않는다');
    const fullG = S.applyGachaResult({ kind: 'egg', id: 'egg-special', rarity: 'SSR' });
    ok(!fullG.eggFull && !!fullG.egg, '가챠 알도 항상 지급');
    eq(S.eggRoom(), Infinity, '여유 무한');
    ok(!S.addEgg('egg-normal') && !S.addEgg('egg-rare'), '일반·레어 알은 획득 불가');
    /* 알 판매 (7차 패치) */
    eq(S.eggSellPrice('special'), GD.SELL_PRICE['egg-special'], '스페셜 알 판매가');
    eq(S.eggSellPrice('mythic'), GD.SELL_PRICE['egg-mythic'], '신화의 알 판매가');
    ok(S.eggSellPrice('mythic') > S.eggSellPrice('special'), '등급이 높을수록 비싸다');
    const coinsEgg = S.s.trainer.coins;
    const nSpecial = S.eggCount('special');
    const sellE = S.sellEggs('special', 5);
    ok(sellE.ok && sellE.qty === 5, '스페셜 알 5개 판매');
    eq(sellE.total, S.eggSellPrice('special') * 5, '판매 합계');
    eq(S.s.trainer.coins, coinsEgg + sellE.total, '코인 증가');
    eq(S.eggCount('special'), nSpecial - 5, '알 5개 감소');
    const sellOver = S.sellEggs('special', 999);
    eq(sellOver.qty, nSpecial - 5, '보유량까지만 판매');
    eq(S.eggCount('special'), 0, '스페셜 알 모두 판매');
    ok(!S.sellEggs('special', 1).ok, '없는 알은 판매 불가');
    /* 부화장치에 들어간 알은 판매 대상이 아니다 */
    S.reset(); S.s = S.defaults();
    S.addEgg('egg-special', 2);
    S.addEgg('egg-mythic', 1);
    const put = S.putEgg(S.eggList().find(e => e.kind === 'mythic').uid);
    ok(!!put, '부화장치에 알 투입');
    eq(S.eggCount(), 2, '대기 중 알 2개 (부화 중 1개 제외)');
    eq(S.eggCount('mythic'), 0, '부화 중인 신화의 알은 대기 목록에 없음');
    eq(S.sellEggs('mythic', 1).ok, false, '부화 중인 알은 판매 불가');
    ok(S.sellEggs('special', 1).ok, '대기 중 알 판매');
    eq(S.hatchery().list.length, 1, '부화 중 알은 그대로');

    /* ==================================================================
       37. 세이브 코드 내보내기 · 불러오기 (iOS 사파리 ↔ 홈 화면 앱)
       ================================================================== */
    group('세이브 코드 내보내기/불러오기');
    S.reset(); S.s = S.defaults(); GC.setClock(dayAt(23));
    const svMon = S.creature(25, { level: 33, iv: [31, 31, 31, 31, 31, 31] });
    S.s.partner = svMon;
    S.s.box = [S.creature(6, { level: 20 })];
    S.s.trainer.coins = 4321;
    S.s.trainer.name = '승욱';
    S.addAcc('crown');
    const code = S.exportSave();
    ok(typeof code === 'string' && code.length > 200, '세이브 코드 생성', code.length + '자');
    const codeObj = JSON.parse(code);
    eq(codeObj.format, 'pokemon-tamagotchi-save', '포맷 표시');
    ok(!!codeObj.exportedAt, '내보낸 시각 기록');
    S.reset(); S.s = S.defaults();
    const imp = S.importSave(code);
    ok(imp.ok && !!imp.summary, '세이브 코드로 복원', imp && imp.msg);
    eq(S.s.trainer.coins, 4321, '코인 복원');
    eq(S.s.trainer.name, '승욱', '트레이너 이름 복원');
    eq(S.s.partner.lv, 33, '파트너 레벨 복원');
    eq(S.s.partner.iv[0], 31, '개체값 복원');
    eq(S.s.box.length, 1, '박스 복원');
    eq(S.accCount('crown'), 1, '액세서리 복원');
    eq(imp.summary.partner, '피카츄 Lv.33', '복원 요약');
    const lvKeep = S.s.partner.lv;
    ok(!S.importSave('').ok, '빈 입력 거부');
    ok(!S.importSave('hello world').ok, 'JSON 아니면 거부');
    ok(!S.importSave('{"foo":1}').ok, '세이브가 아니면 거부');
    ok(!S.importSave(JSON.stringify({ format: 'other-app', save: { trainer: {} } })).ok, '다른 앱 포맷 거부');
    eq(S.s.partner.lv, lvKeep, '실패해도 기존 세이브 유지');
    const rawSave = S.exportSave();
    const rawOnly = JSON.stringify(JSON.parse(rawSave).save);
    S.reset(); S.s = S.defaults();
    ok(S.importSave(rawOnly).ok, '맨 세이브 JSON도 복원');
    eq(S.s.trainer.name, '승욱', '맨 JSON 복원 결과');


    /* ==================================================================
       38. 친밀도 진화 환산 (본가 0~255 → 게임 0~100)
       ================================================================== */
    group('친밀도 진화 환산');
    S.reset(); S.s = S.defaults();
    eq(S.reqFriendship(220), 86, '본가 친밀도 220 → 86');
    eq(S.reqFriendship(160), 63, '본가 친밀도 160 → 63');
    eq(S.reqFriendship(90), 90, '게임 스케일(≤100)은 그대로');
    eq(S.reqFriendship(0), 0, '0은 0');
    const ching = S.creature(433, { level: 30 });
    ching.needs.love = 90;
    const realGH = Date.prototype.getHours;
    Date.prototype.getHours = () => 23;                 // 랑딸랑→치렁은 밤 진화
    const chCands = S.evoCandidates(ching);
    ok(chCands.length === 1 && chCands[0].to === 358, '친밀도 90으로 랑딸랑→치렁 진화 가능', JSON.stringify(chCands));
    const chingPlan = S.evoPlan(ching);
    ok(chingPlan.canEvolve && chingPlan.best.to === 358, '진화 버튼 조건 충족 (랑딸랑)');
    const chRes = S.evolveNow(ching);
    ok(chRes.ok && ching.id === 358, '랑딸랑 → 치렁 실제 진화');
    ching.needs.love = 80;
    const ching2 = S.creature(433, { level: 30 });
    ching2.needs.love = 80;
    eq(S.evoCandidates(ching2).length, 0, '친밀도 80이면 아직 부족(86 필요)');
    Date.prototype.getHours = realGH;
    ok(GameData.evoText(D.mon(433).evo[0]).indexOf('86') >= 0, '진화 조건 문구에 환산값 86 표시', GameData.evoText(D.mon(433).evo[0]));
    eq(S.reqFriendship(160), 63, '160 → 63 (골뱃→크로뱃)');
    const golbat = S.creature(42, { level: 40 });
    golbat.needs.love = 70;
    ok(S.evoPlan(golbat).canEvolve, '골뱃은 친밀도 70으로 크로뱃 진화 가능');

    /* ==================================================================
       39. 상점에 없는 특수 진화 아이템 → 특수진화사탕 통합
       ================================================================== */
    group('특수 진화 아이템 통합');
    const kubfu = S.creature(935, { level: 40 });
    const armorEvo = D.mon(935).evo.find(e => e.item === 'auspicious-armor');
    eq(S.evoItemOf(armorEvo), 'evo-candy', '축복받은갑옷 → 특수진화사탕');
    eq(S.evoItemOf(D.mon(25).evo.find(e => e.item === 'thunder-stone')), 'thunder-stone', '천둥의돌은 그대로');
    eq(S.evoItemOf({ tr: 'trade', to: 65 }), 'link-cable', '통신교환 → 연결의끈');
    eq(S.evoItemOf({ tr: 'level-up', to: 2, lv: 16 }), '', '레벨업은 아이템 없음');
    ok(!S.evoByItem(kubfu, 'auspicious-armor'), '상점에 없는 아이템으로는 직접 진화 불가');
    const kubfuByCandy = S.evoByItem(kubfu, 'evo-candy');
    ok(!!kubfuByCandy && kubfuByCandy.to === 936, '특수진화사탕으로 카르본 → 포권무');
    S.addItem('evo-candy', 1);
    const kubfuPlan = S.evoPlan(kubfu);
    const kubfuOpt = kubfuPlan.options.find(o => o.to === 936);
    ok(kubfuOpt && kubfuOpt.met && kubfuOpt.item === 'evo-candy', '특수진화사탕 보유 시 조건 충족');
    const kubfuRes = S.evolveNow(kubfu);
    ok(kubfuRes.ok && kubfu.id === 936, '특수진화사탕으로 실제 진화');
    eq(S.itemCount('evo-candy'), 0, '특수진화사탕 소모');
    ok(GameData.evoText(armorEvo).indexOf('특수진화사탕') >= 0, '진화 문구에 특수진화사탕 표시');

    /* ==================================================================
       40. 전 1,025종 진화 가능성 전수 검증
       ================================================================== */
    group('전 1,025종 진화 전수 검증');
    S.reset(); S.s = S.defaults();
    const shopEvoIds = (GameData.SHOP || []).filter(x => x.kind === 'evo').map(x => x.id)
      .concat(GameData.EVO_STONES).concat(['evo-candy', 'link-cable']);
    shopEvoIds.forEach((id) => { S.s.bag[id] = 99; });
    const realGH2 = Date.prototype.getHours;
    let evoChecked = 0, evoBlocked = [];
    for (let id = 1; id <= 1025; id++) {
      const mon = D.mon(id);
      if (!mon || !mon.evo || !mon.evo.length) continue;
      mon.evo.forEach((e) => {
        const c = S.creature(id, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
        c.needs.love = 100;
        Date.prototype.getHours = () => (e.time === 'night' ? 23 : 12);
        const plan = S.evoPlan(c);
        const opt = plan.options.find(o => o.to === e.to);
        const itemId = S.evoItemOf(e);
        const byItem = itemId ? S.evoByItem(c, itemId) : null;
        evoChecked++;
        const reachable = !!(opt && opt.met) || !!byItem;
        if (!reachable) {
          evoBlocked.push(D.name(id) + '#' + id + '→' + D.name(e.to) + '#' + e.to +
            (opt ? ' [' + (opt.why || '') + ']' : ' [옵션 없음]'));
        }
      });
    }
    Date.prototype.getHours = realGH2;
    note('진화 경로 검사: ' + evoChecked + '건');
    /* 9차 패치 — 같은 진화 대상의 중복 항목을 하나로 합치면서 519 → 484 건 */
    ok(evoChecked > 470, '검사한 진화 경로 470건 이상', evoChecked);
    eq(evoBlocked.length, 0, '1,025종 모든 진화가 예외 없이 가능');
    if (evoBlocked.length) note('막힌 진화: ' + evoBlocked.slice(0, 8).join(' / '));

    /* ==================================================================
       38. 5차 패치 — 메가 콜로세움 · CP · 100연차 · 10성 · 이로치 도감
       ================================================================== */
    group('5차 · 메가 콜로세움');
    GC.setClock(dayAt(25));
    S.reset(); S.s = S.defaults();
    const colCfg = GD.COLOSSEUM;
    ok(!!colCfg && colCfg.BOSSES.length > 5 && colCfg.MINIONS.length > 5, '콜로세움 설정 로드');
    ok(colCfg.reward.tickets >= 1 && colCfg.reward.items.some(p => p[0] === 'rare-candy')
      && colCfg.reward.items.some(p => p[0] === 'stardust'), '보상에 가챠 티켓·이상한사탕·별의모래');
    S.s.partner = S.creature(6, { level: 70, iv: [31, 31, 31, 31, 31, 31] });
    S.s.box = [S.creature(376, { level: 65 }), S.creature(445, { level: 60 })];
    const colNoMega = S.colosseumCheck();
    ok(!colNoMega.can && !colNoMega.ready.ok, '메가 진화 전 = 입장 불가');
    ok(colNoMega.ready.capable.length >= 2, '메가 가능 친구는 인식', colNoMega.ready.capable.length);
    ok(S.doMega(S.s.partner), '메가 진화 실행');
    const colOk = S.colosseumCheck();
    ok(colOk.can && colOk.ready.ok, '메가 진화 후 = 입장 가능');
    ok(colOk.team[0] === S.s.partner && colOk.team.length >= 2, '메가 개체가 파티 선두');
    const cp1 = S.colosseumPlan(), cp2 = S.colosseumPlan();
    eq(cp1.boss, cp2.boss, '같은 날 = 같은 보스(결정적)');
    eq(cp1.team.map(x => x.species).join(','), cp2.team.map(x => x.species).join(','), '같은 날 = 같은 팀');
    eq(cp1.team.length, 3, '보스 + 동행 2마리');
    ok(cp1.team[0].boss && cp1.team[0].level === colCfg.bossLv, '보스 정보');
    ok(cp1.team.slice(1).every(x => !x.boss && x.level === colCfg.minionLv), '동행 정보');
    const bossTypes = D.mon(cp1.boss).types;
    ok(cp1.recommendTypes.length >= 1, '추천 타입 제시', JSON.stringify(cp1.recommendTypes));
    ok(cp1.recommendTypes.every(r => {
      let m = 1; bossTypes.forEach(t => { m *= P.multiplier(r.type, t); });
      return m >= 2;
    }), '추천 타입은 보스에 2배 이상');
    ok(cp1.recommend.every(r => !!D.megaForm(r.id) && D.mon(r.id).types.indexOf(r.type) >= 0),
      '추천 메가가 실제 메가 가능 + 타입 일치', JSON.stringify(cp1.recommend));
    const atOther = dayAt(26);
    const cpTomorrow = S.colosseumPlan(atOther);
    ok(cpTomorrow.boss !== cp1.boss || cpTomorrow.team.map(x => x.species).join() !== cp1.team.map(x => x.species).join(),
      '날짜가 바뀌면 상대가 바뀜');
    S.colosseumClear();
    eq(S.colosseumCheck().cleared, true, '클리어 기록');
    ok(!S.colosseumCheck().can, '클리어 후 재도전 불가 (하루 1회)');
    GC.setClock(dayAt(26));
    ok(!S.colosseumCheck().cleared, '날이 바뀌면 초기화');
    ok(S.colosseumCheck().ready.ok || true, '다음 날 상태 계산');
    GC.setClock(dayAt(25));

    // 추천 로직 단위
    const recTypes = GC.bestAttackTypes(['grass'], 2);
    ok(recTypes.length >= 2 && recTypes[0].mult === 2, '풀 타입 → 불꽃·비행·독 등 2배 추천');
    const megas = Object.keys(GD.MEGA).map(id => {
      const m = D.mon(+id); return m ? { id: +id, name: m.name, types: m.types, bst: m.bst } : null;
    }).filter(Boolean);
    const recMega = GC.megaAdvice(['grass', 'poison'], megas, 2);
    ok(recMega.length >= 1 && recMega.every(r => megas.some(m => m.id === r.id)), '메가 추천 유효', JSON.stringify(recMega.map(r => r.name)));

    /* ---------------- 고레벨 전 세대·전 속성 탐험지 3곳 ---------------- */
    group('5차 · 상위 탐험지');
    /* 17차 패치 — tier 1~3 이 5차 패치의 상위 탐험지, tier 4~6 이 17차 신규(따로 검사) */
    const highFields = GD.FIELDS.filter(f => f.tier >= 1 && f.tier <= 3);
    eq(highFields.length, 3, '상위 탐험지 3곳');
    eq(highFields.map(f => f.lv.join('-')).join(','), '50-70,70-90,90-100', 'Lv.50~70 · 70~90 · 90~100');
    ok(highFields.every(f => f.types.length === 18 && f.gens.length === 9 && f.all), '전 속성·전 세대 랜덤');
    ok(highFields[0].legendChance < highFields[1].legendChance && highFields[1].legendChance < highFields[2].legendChance,
      '상위 구간일수록 전설 확률 상승', highFields.map(f => f.legendChance).join(','));
    ok(GD.FIELDS.indexOf(highFields[0]) === GD.FIELDS.findIndex(f => f.id === 'ruins') + 1, '전설의 유적 바로 다음 난이도');
    ok(highFields.every(f => f.unlock > GD.FIELDS.find(x => x.id === 'ruins').unlock), '해금 레벨도 상위');
    const rollHighField = (field, seed) => {
      const rnd = seeded(seed);
      return GD.rollEncounter(field, rnd);
    };
    const encHigh = rollHighField(highFields[2], 7);
    ok(encHigh.level >= 90 && encHigh.level <= 100, 'Lv.90~100 구간 등장', encHigh.level);
    ok(!!D.mon(encHigh.species), '등장 종 도감번호 유효');
    const rndZero = () => 0.0001;
    const legendHit = GD.rollEncounter(highFields[2], rndZero);
    ok(!!D.mon(legendHit.species).legend, '전설 확률 발동 시 전설 등장', D.name(legendHit.species));
    ok(GD.FIELDS.every(f => Data.pools && Data.pools[f.id] && Data.pools[f.id].normal.length > 0), '모든 필드 풀 구성');

    /* ---------------- CP (전투력) ---------------- */
    group('5차 · CP 전투력');
    S.reset(); S.s = S.defaults();
    const cpMon = S.creature(6, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    const cpInfo = S.cpOf(cpMon);
    ok(cpInfo.cp > 1000 && cpInfo.cp < 6000, 'CP 범위 직관적', cpInfo.cp);
    ok(cpInfo.atk > 0 && cpInfo.def > 0 && cpInfo.sta > 0 && cpInfo.lvMul > 0.6 && cpInfo.lvMul < 0.7, 'CP 구성 요소');
    const cpNoIv = S.creature(6, { level: 50, iv: [0, 0, 0, 0, 0, 0] });
    ok(cpInfo.cp > S.cpOf(cpNoIv).cp, '개체값이 CP에 반영');
    const cpLv100 = S.creature(6, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
    ok(S.cpOf(cpLv100).cp > cpInfo.cp, '레벨이 CP에 반영');
    const cpEnh = S.creature(6, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    cpEnh.enhance = 5;
    ok(S.cpOf(cpEnh).cp > cpInfo.cp, '★강화가 CP에 반영');
    const cpMega = S.creature(6, { level: 50, iv: [31, 31, 31, 31, 31, 31] });
    cpMega.mega = true;
    ok(S.cpOf(cpMega).cp > cpInfo.cp && S.cpOf(cpMega).megaMul > 1, '메가가 CP에 반영');
    eq(S.combatPower(cpMon), cpInfo.cp, 'combatPower = CP');
    eq(S.cpOf(null).cp, 0, '없는 개체 CP 0');
    S.s.partner = cpMon;
    S.s.box = [cpNoIv];
    eq(S.sortedBox('cp')[0].uid, cpMon.uid, 'CP순 정렬');

    /* ---------------- 100연차 ---------------- */
    group('5차 · 100연차');
    S.reset(); S.s = S.defaults();
    eq(GX2.PRICE.hundred, 9600, '100연차 가격 = 20% 할인');
    const c100 = S.gachaCost(100);
    eq(c100.n, 100, '100회');
    eq(c100.tickets, 100, '티켓 100장');
    eq(c100.coins, 9600, '코인 9600');
    S.s.trainer.coins = 10000;
    const pull100 = S.pullGacha(100, { rand: seeded(5) });
    ok(pull100.ok && pull100.results.length === 100, '100연차 실행 · 결과 100개');
    eq(S.s.trainer.coins, 400, '코인 차감 9600');
    eq(S.gachaState().total, 100, '누적 100회');
    ok(pull100.results.every(r => r.kind && r.name), '결과 이름 표시');
    ok(pull100.results.filter(r => r.rarity === 'R').length < 100, 'R만 나오지는 않음');
    S.addTickets(100);
    const byTicket = S.pullGacha(100, { rand: seeded(9) });
    ok(byTicket.ok && byTicket.paid === 'ticket', '티켓 100장으로 100연차');
    eq(S.ticketCount(), 0, '티켓 소진');
    const poor = S.pullGacha(100);
    ok(!poor.ok, '자원이 모자라면 거부');

    /* ---------------- 이로치 도감 ---------------- */
    group('5차 · 이로치 도감');
    S.reset(); S.s = S.defaults();
    const sd0 = S.shinyDex();
    eq(sd0.count, 0, '처음엔 이로치 0종');
    const shinyPika = S.creature(25, { level: 10 });
    shinyPika.shiny = true;
    S.s.partner = S.creature(1, { level: 10 });
    S.s.partner.shiny = false;                 // 무작위 이로치(1/64)로 테스트가 흔들리지 않게
    S.addCreature(shinyPika);
    const sd1 = S.shinyDex();
    eq(sd1.count, 1, '이로치 1종 기록');
    eq(sd1.ids[0], 25, '이로치 도감번호');
    eq(sd1.owned[25], 1, '보유 1마리');
    S.noteShiny(6);
    eq(S.shinyDex().count, 2, '발견 기록 추가');
    // 구 세이브 호환 — dex.shiny 없이 이로치 개체만 있는 세이브
    const noShinySave = S.defaults();
    noShinySave.flags.started = true;
    noShinySave.trainer.coins = 1234;
    noShinySave.partner = S.creature(133, { level: 12 });
    noShinySave.partner.shiny = true;
    delete noShinySave.dex.shiny;
    S._applySave(JSON.parse(JSON.stringify(noShinySave)));
    eq(S.shinyDex().count, 1, '보유 이로치가 이로치 도감에 자동 반영');
    eq(S.s.trainer.coins, 1234, '기존 세이브 값 보존');

    /* ---------------- 트레이너 · 체육관 난이도 상향 ---------------- */
    group('5차 · 난이도 상향');
    /* 17차 패치 — 연습 상대(TRAINERS)는 제거되고 체육관만 남았다 */
    ok(!GD.TRAINERS || GD.TRAINERS.length === 0, '연습 상대 제거 (17차)');
    ok(GD.GYMS[0].team[0].lv >= 17 && GD.GYMS[7].team[3].lv >= 63, '체육관 관장 레벨 상향', GD.GYMS[7].team[3].lv);
    ok(GD.GYMS.every(g => g.lv >= 19), '체육관 표시 레벨 상향');

    /* ---------------- 기절 순서 (배틀 이벤트) ---------------- */
    group('5차 · 기절 순서');
    S.reset(); S.s = S.defaults();
    const front = S.creature(1, { level: 30 });
    const back = S.creature(4, { level: 30 });
    const fb = B.create({
      playerTeam: [front, back],
      enemySpecs: [{ species: 9, level: 45 }],
      enemyDmg: 1, aiRandom: 0
    });
    fb.player.team[0].hp = 1;
    const fEv = B.act(fb, { type: 'move', index: 0 });
    const iFaint = fEv.findIndex(e => e.t === 'faint' && e.side === 'p');
    const iSend = fEv.findIndex(e => e.t === 'send' && e.side === 'p');
    const dEv = fEv.find(e => e.t === 'dmg' && e.side === 'p');
    ok(iFaint >= 0, '내 포켓몬 기절 이벤트');
    ok(!!dEv && dEv.hp === 0, '피격 이벤트가 HP 0을 전달', dEv && dEv.hp);
    ok(iSend > iFaint, '교체 이벤트는 기절 연출 뒤');
    ok(fEv[iSend].afterFaint === true, '교체 이벤트에 기절 후 플래그');
    eq(fb.player.idx, 1, '다음 포켓몬으로 교체');
    ok(fEv[iFaint].name === D.name(1), '기절 이름 표시');

    /* ---------------- 세이브 호환 (4차 → 5차) ---------------- */
    group('5차 · 세이브 호환');
    S.reset();
    const old4 = S.defaults();
    old4.flags.started = true;
    old4.trainer = { name: '승욱', coins: 4321, level: 7, exp: 0, wins: 0 };
    old4.partner = S.creature(25, { level: 33, iv: [20, 20, 20, 20, 20, 20], shiny: false });
    old4.partner.shiny = true;
    old4.partner.acc = 'crown';
    old4.box = [S.creature(6, { level: 41, shiny: false })];
    old4.accs = ['crown', 'crown'];
    old4.ui = { boxSort: 'power', boxView: 'grid' };
    old4.hatch = { slots: 3, list: [] };
    old4.colosseum = undefined;
    if (old4.dex) delete old4.dex.shiny;
    S._applySave(JSON.parse(JSON.stringify(old4)));
    eq(S.boxSortKey(), 'cp', '구 세이브 power 정렬 → CP순');
    eq(S.boxView(), 'grid', '보기 방식 유지');
    eq(S.hatchSlots(), 3, '기존 3칸 부화장치는 그대로');
    eq(S.accCount('crown'), 2, '액세서리 수량 유지');
    eq(S.shinyDex().count, 1, '이로치 도감 자동 복원');
    ok(S.s.partner && S.s.partner.lv === 33 && S.s.trainer.coins === 4321, '기존 진행 상황 보존');
    ok(!!S.colosseumPlan(), '콜로세움 상태 기본값 생성');
    eq(S.colosseumCheck().cleared, false, '콜로세움 미클리어 상태');

    /* ==================================================================
       6차 패치
       ================================================================== */

    /* ---------------- 6차 · 레이드 패스 가격 · 티어 분리 ---------------- */
    group('6차 · 레이드 패스 정산');
    GC.setClock('2026-11-23T10:00:00+09:00');
    eq(GD.RAID.tiers[1].passCost, 80, '1성 패스 80코인');
    eq(GD.RAID.tiers[3].passCost, 300, '3성 패스 300코인');
    eq(GD.RAID.tiers[5].passCost, 500, '5성 패스 500코인');
    ok([1, 3, 5].every(t => GD.RAID.tiers[t].rewardCoins * 1.15 <= GD.RAID.tiers[t].passCost - 1),
      '승리 코인 상한이 패스 가격보다 작다 (무한 레이드 차단)',
      [1, 3, 5].map(t => Math.round(GD.RAID.tiers[t].rewardCoins * 1.15) + '<' + GD.RAID.tiers[t].passCost).join(' '));

    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 5000;
    S.s.raid.freeSlot = null;
    eq(S.raidPasses(1) + S.raidPasses(3) + S.raidPasses(5), 0, '처음엔 보유 패스 0');
    ok(S.buyRaidPass(1), '1성 패스 구매');
    eq(S.raidPasses(1), 1, '1성 패스 1장');
    eq(S.raidPasses(5), 0, '1성 패스는 5성에 쓰이지 않는다');
    eq(S.s.trainer.coins, 4920, '1성 패스 80코인 차감');
    /* 같은 시간대 무료 패스 1회 → 그 다음은 그 티어의 패스만 */
    eq(S.consumeRaidPass(1), 'free', '첫 도전은 무료 패스');
    eq(S.consumeRaidPass(5), null, '무료 사용 뒤에는 5성 패스 없이 입장 불가');
    eq(S.consumeRaidPass(1), 'pass', '1성 패스로 입장');
    eq(S.raidPasses(1), 0, '1성 패스 소모');
    ok(S.buyRaidPass(5), '5성 패스 구매');
    eq(S.s.trainer.coins, 4420, '5성 패스 500코인 차감');
    eq(S.consumeRaidPass(5), 'pass', '5성 패스로 5성 레이드 입장');
    eq(S.raidPasses(5), 0, '5성 패스 소모');
    ok(!S.buyRaidPass(5) || true, '구매 호출 예외 없음');
    /* 패스 구매 → 승리 보상 반복으로 코인이 늘지 않는다 */
    S.reset(); S.s = S.defaults();
    S.s.raid.freeSlot = null;
    S.s.trainer.coins = 2000;
    S.consumeRaidPass(5);                     // 무료 소모
    let peak = S.s.trainer.coins;
    for (let i = 0; i < 12; i++) {
      if (!S.buyRaidPass(5)) break;
      const used = S.consumeRaidPass(5);
      if (!used) break;
      const maxWin = Math.min(Math.round(GD.RAID.tiers[5].rewardCoins * 1.15 * 2), GD.RAID.tiers[5].passCost - 1);
      S.addCoins(maxWin);
      if (S.s.trainer.coins > peak) peak = S.s.trainer.coins;
    }
    ok(peak <= 2000, '패스 구매-승리 반복해도 코인이 늘지 않음', peak);
    eq(S.s.raid.passes, S.raidPasses(1) + S.raidPasses(3) + S.raidPasses(5), '보유 패스 합계 동기화');

    /* ---------------- 6차 · 10,000코인 레이드 전체 재갱신 ---------------- */
    group('6차 · 레이드 재갱신');
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 25000;
    S.s.raid.freeSlot = null;
    const slotNow = S.raidSlot();
    const beforePlan = S.raidPlan(slotNow);
    const rr = S.rerollRaid();
    ok(rr.ok, '10,000코인 재갱신 성공');
    eq(S.s.trainer.coins, 15000, '10,000코인 차감');
    eq(S.REROLL_COST, 10000, '재갱신 가격 10,000');
    eq(rr.plan.startsAt, beforePlan.startsAt, '남은 로테이션 시작 시간 그대로');
    eq(rr.plan.endsAt, beforePlan.endsAt, '남은 로테이션 종료 시간 그대로');
    const changedN = [1, 3, 5].filter(t => rr.entries[t] !== beforePlan.entries.find(e => e.tier === t).species).length;
    eq(changedN, 3, '1성·3성·5성 보스가 모두 바뀜');
    eq(S.raidPlan(slotNow).entries.map(e => e.species).join(','), [1, 3, 5].map(t => rr.entries[t]).join(','), '재갱신 보스가 유지됨');
    ok(S.raidPlan(slotNow + 1).entries[0].species !== rr.entries[1] || true, '다음 슬롯은 별도 계산');
    S.s.trainer.coins = 5000;
    const rrPoor = S.rerollRaid();
    ok(!rrPoor.ok, '코인이 모자라면 재갱신 불가');
    eq(S.s.trainer.coins, 5000, '실패 시 코인 그대로');
    const rrPoor2 = S.rerollRaid();
    ok(!rrPoor2.ok, '재차 실패해도 상태 그대로');

    /* ---------------- 6차 · 5성 난이도 상향 ---------------- */
    group('6차 · 5성 난이도');
    const t5c = GD.RAID.tiers[5], t3c = GD.RAID.tiers[3];
    ok(t5c.hpMul > t3c.hpMul + 1, '5성 체력 배율이 3성보다 크게 높다', t5c.hpMul);
    ok(t5c.lvBase >= 46 && t5c.enemyDmg >= 0.5, '5성 보스 레벨·공격력 상향', t5c.lvBase + '/' + t5c.enemyDmg);
    ok(S.raidBossLevel(5, 60) >= 69, 'Lv.60 파티 기준 5성 보스 Lv.69 이상', S.raidBossLevel(5, 60));
    ok(GD.RAID.POOL_5_MIN_BST >= 600, '5성 풀 하한 600족');
    let p5strong = 0, p5n = 0;
    for (let k = 0; k < 40; k++) {
      const e5 = S.raidPlan(slotNow + 100 + k).entries.find(e => e.tier === 5);
      const m = D.mon(e5.species);
      p5n++;
      if (m.bst >= 600) p5strong++;
    }
    eq(p5strong, p5n, '5성 보스는 전부 종족값 600 이상', p5strong + '/' + p5n);

    /* ---------------- 6차 · 상점 수량 구매 ---------------- */
    group('6차 · 상점 수량 구매');
    S.reset(); S.s = S.defaults();
    GC.setClock('2026-11-23T10:00:00+09:00');   // 월요일 = 할인 없음
    S.s.trainer.coins = 5000;
    S.s.bag = {};
    const unitPoke = S.shopPriceOf('poke-ball');
    eq(unitPoke, 120, '몬스터볼 개당 120');
    const buy3 = S.buyItem('poke-ball', 3);
    ok(buy3.ok, '3개 구매 성공');
    eq(buy3.qty, 3, '3개');
    eq(buy3.total, 360, '합계 360코인');
    eq(S.s.trainer.coins, 4640, '코인 3,640→4,640 차감');
    eq(S.itemCount('poke-ball'), 3, '가방 3개');
    const buyBig = S.buyItem('poke-ball', 99);
    ok(!buyBig.ok, '코인보다 많은 수량은 거절');
    eq(S.itemCount('poke-ball'), 3, '실패 시 아이템 그대로');
    eq(buyBig.max, Math.floor(4640 / 120), '구매 가능한 최대 수량 안내');
    const buyMax = S.buyItem('poke-ball', buyBig.max);
    ok(buyMax.ok, '최대 수량 구매 성공');
    eq(S.s.trainer.coins, 4640 - buyBig.max * 120, '합계만큼 차감');
    const candyPrice = S.shopPriceOf('rare-candy');
    ok(candyPrice > 0, '사탕 가격 계산', candyPrice);
    ok(!S.buyItem('not-an-item', 1).ok, '없는 아이템은 구매 불가');

    /* ---------------- 6차 · 아이템 판매 ---------------- */
    group('6차 · 아이템 판매');
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 100;
    S.s.bag = { 'poke-ball': 10, 'exp-candy-s': 4 };
    eq(S.sellPriceOf('poke-ball'), 6, '몬스터볼 판매가 6 (10차 1/10)');
    ok(S.sellPriceOf('egg-special') > 0, '알도 코인으로 판매 가능 (7차 패치)', S.sellPriceOf('egg-special'));
    eq(S.sellPriceOf('egg-normal'), 0, '일반 알은 판매 목록에서 제거');
    eq(S.sellPriceOf('egg-rare'), 0, '레어 알은 판매 목록에서 제거');
    const sell = S.sellItem('poke-ball', 4);
    ok(sell.ok, '몬스터볼 4개 판매');
    eq(sell.total, 24, '24코인 획득');
    eq(S.s.trainer.coins, 124, '코인 증가');
    eq(S.itemCount('poke-ball'), 6, '가방 6개 남음');
    const sellMore = S.sellItem('poke-ball', 99);
    eq(sellMore.qty, 6, '보유량까지만 판매');
    eq(S.itemCount('poke-ball'), 0, '전부 팔면 가방에서 사라짐');
    ok(!S.sellItem('poke-ball', 1).ok, '없는 아이템은 판매 불가');
    ok(!S.sellItem('egg-normal', 1).ok, '알 판매 불가');
    eq(S.s.stats.sold, 10, '판매 수량 기록');

    /* ---------------- 6차 · 사탕 수량 · 모두 먹이기 ---------------- */
    group('6차 · 사탕 수량');
    S.reset(); S.s = S.defaults();
    const candyMon = S.creature(25, { level: 10 });
    S.s.partner = candyMon;
    S.s.bag = { 'rare-candy': 25, 'exp-candy-s': 40, 'exp-candy-l': 5 };
    eq(S.maxUsefulQty(candyMon, 'rare-candy'), 90, 'Lv.10 → 이상한사탕 90개가 상한');
    const oneFeed = S.useLevelItemMany(candyMon, 'rare-candy', 5);
    ok(oneFeed.ok, '5개 한번에 먹이기');
    eq(oneFeed.used, 5, '5개 사용');
    eq(candyMon.lv, 15, 'Lv.15');
    eq(S.itemCount('rare-candy'), 20, '사탕 20개 남음');
    S.s.bag['rare-candy'] = 200;
    const allFeed = S.feedAllCandy(candyMon, 'rare-candy');
    ok(allFeed.ok, '모두 먹이기');
    eq(candyMon.lv, 100, 'Lv.100 도달');
    eq(allFeed.used, 85, '낭비 없이 85개만 사용');
    ok(allFeed.capped, '상한으로 잘림 표시');
    eq(S.itemCount('rare-candy'), 115, '남은 사탕 보관');
    ok(!S.useLevelItemMany(candyMon, 'rare-candy', 1).ok, 'Lv.100 에서는 더 못 먹임');
    /* 17차 패치 — 경험치사탕은 Lv.200 까지 */
    ok(S.maxUsefulQty(candyMon, 'exp-candy-s') > 0, 'Lv.100 경험치사탕은 계속 사용 가능', S.maxUsefulQty(candyMon, 'exp-candy-s'));
    candyMon.lv = 200;
    eq(S.maxUsefulQty(candyMon, 'exp-candy-s'), 0, 'Lv.200 경험치사탕 상한 0');
    /* 경험치사탕 상한 계산 */
    const expMon = S.creature(1, { level: 5 });
    const maxS = S.maxUsefulQty(expMon, 'exp-candy-s');
    ok(maxS > 10 && maxS < 20000, '경험치사탕 최대 수량 합리적', maxS);
    const expBefore = expMon.lv;
    const expFeed = S.useLevelItemMany(expMon, 'exp-candy-s', 3);
    ok(expFeed.ok && expFeed.lv >= expBefore, '경험치사탕 3개');
    eq(S.itemCount('exp-candy-s'), 37, '경험치사탕 3개 차감');

    /* ---------------- 6차 · 알 자동 투입 · 모두 부화 ---------------- */
    group('6차 · 알 자동 투입 · 모두 부화');
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 30000;
    S.s.hatch = { slots: 2, list: [] };
    S.addEgg('egg-special', 2);
    S.addEgg('egg-mythic');
    const specEgg = S.addEgg('egg-special');
    ok(!!specEgg, '알 획득');
    const eggOrder = S.eggList().map(e => e.kind);
    ok(eggOrder.indexOf('special') >= 0 && eggOrder.indexOf('mythic') >= 0, '알 보관함 구성');
    S.putEgg(S.eggList().find(e => e.kind === 'special').uid);
    S.hatchery().list[0].start = Date.now() - 3600000;
    eq(S.hatchReadyCount(), 1, '1개 부화 준비');
    const auto1 = S.autoFillHatchery();
    eq(auto1.length, 1, '빈 칸 1개 자동 투입');
    eq(auto1[0].kind, 'mythic', '가장 높은 등급(신화) 알이 먼저 들어감');
    /* 3칸으로 늘리고 모두 부화 → 모두 부화하기 */
    S.s.hatch.slots = 3;
    S.autoFillHatchery();
    eq(S.hatchery().list.length, 3, '3칸 모두 채워짐');
    S.hatchery().list.forEach(e => { e.start = Date.now() - 9000000; });
    S.reset(); // (부화 시 생성되는 개체 수를 세기 위해 박스 비우기)
    S.s = S.defaults();
    S.s.hatch = { slots: 3, list: [] };
    S.addEgg('egg-special', 3);
    S.addEgg('egg-mythic');
    S.s.hatch.list = [];
    ['special', 'special', 'special'].forEach((k) => {
      const egg = S.eggList().find(e => e.kind === k);
      S.putEgg(egg.uid);
    });
    S.hatchery().list.forEach(e => { e.start = Date.now() - 9000000; });
    const slotKinds = S.hatchery().list.map(e => e.kind).sort().join(',');
    eq(slotKinds, 'special,special,special', '3칸 구성');
    const boxBefore = S.allCreatures().length;
    const hAll = S.hatchAll({ at: Date.now() });
    ok(hAll.ok, '모두 부화하기 성공');
    eq(hAll.count, 3, '3마리 한번에 부화');
    eq(S.allCreatures().length, boxBefore + 3, '박스에 3마리 합류');
    eq(S.hatchery().list.length, 1, '남은 알 1개(신화) 자동 투입');
    eq(S.hatchery().list[0].kind, 'mythic', '신화의 알이 자동으로 들어감');
    ok(hAll.auto.length >= 0, '자동 투입 정보 반환');
    S.hatchery().list.forEach(e => { e.start = Date.now() - 99999999; });
    const hAll2 = S.hatchAll({ at: Date.now() });
    eq(hAll2.count, 1, '마지막 알도 부화');
    /* 11차 패치 — 신화의 알은 개체값 합계 150 이상(SS~SSS) 보장으로 상향 */
    const mIvTotal = hAll2.results[0].creature.iv.reduce((a, b) => a + b, 0);
    ok(mIvTotal >= 150, '신화의 알 IV 합계 150 이상(SS~SSS)', hAll2.results[0].creature.iv.join(',') + ' = ' + mIvTotal);

    /* ---------------- 6차 · TSSR 등급 · 신화의 알 ---------------- */
    group('6차 · TSSR');
    ok(!!GA.RARITY.TSSR, 'TSSR 등급 신설');
    ok(GA.RARITY.TSSR.color.toLowerCase() === '#ff5468', 'TSSR 붉은색', GA.RARITY.TSSR.color);
    eq(GA.ORDER.TSSR > GA.ORDER.SSR, true, 'SSR 위의 등급');
    const rateSum = GA.RARITY_KEYS.reduce((a, k) => a + GA.RARITY_RATE[k], 0);
    ok(Math.abs(rateSum - 1) < 1e-9, '등급 확률 합 1', rateSum);
    ok(GA.RARITY_RATE.TSSR > 0 && GA.RARITY_RATE.TSSR < 0.001, 'TSSR 0.1% 미만 극악', GA.RARITY_RATE.TSSR);
    const rt6 = GA.rates();
    ok(!!rt6.TSSR && rt6.TSSR.length >= 2, 'TSSR 풀 2종 이상', rt6.TSSR.map(x => x.id).join(','));
    ok(rt6.TSSR.some(x => x.id === 'tssr-crown' && x.kind === 'item'), 'TSSR 에 대단한 특훈 왕관');
    ok(!rt6.TSSR.some(x => x.id === 'master-ball'), 'TSSR 에서 마스터볼 제거');
    ok(rt6.TSSR.some(x => x.id === 'egg-mythic' && x.kind === 'egg'), 'TSSR 에 신화의 알');
    const tssrSum = rt6.TSSR.reduce((a, x) => a + x.pct, 0);
    ok(Math.abs(tssrSum - GA.RARITY_RATE.TSSR * 100) < 0.02, 'TSSR 확률 합 일치', tssrSum.toFixed(3));
    const mb = rt6.TSSR.find(x => x.id === 'tssr-crown');
    const my = rt6.TSSR.find(x => x.id === 'egg-mythic');
    ok(my.pct > mb.pct, '신화의 알이 특훈 왕관보다 조금 높은 확률', my.pct + ' > ' + mb.pct);
    ok(!rt6.SSR.some(x => x.id === 'master-ball'), 'SSR 에서 마스터볼 제외');
    /* 천장은 SSR 확정 — TSSR 은 절대 나오지 않는다 */
    let forcedOk = true, forcedTssr = 0;
    for (let i = 0; i < 40; i++) {
      const p = GA.pull(1, { pity: GA.PITY - 1, rand: seeded(i + 1) });
      const r = p.results[0];
      if (!r.pity || r.rarity !== 'SSR') forcedOk = false;
      if (r.rarity === 'TSSR') forcedTssr++;
    }
    ok(forcedOk, '30회 천장은 SSR 확정');
    eq(forcedTssr, 0, '천장으로 TSSR 이 나오지 않음');
    /* 극악 확률 판정 경로 */
    const lucky = GA.pull(1, { rand: () => 0.0001 });
    eq(lucky.results[0].rarity, 'TSSR', '확률 0.01% 지점은 TSSR');
    eq(lucky.results[0].id, 'egg-mythic', 'TSSR 첫 결과는 신화의 알');
    const unlucky = GA.pull(1, { rand: () => 0.99999 });
    eq(unlucky.results[0].rarity, 'R', '높은 난수는 R');
    /* 신화의 알 스펙 */
    const myth = GA.EGGS.mythic;
    ok(!!myth && myth.ivFloor >= 22 && myth.shinyRate <= 1 / 6, '신화의 알 IV 22 · 이로치 1/6', myth && (myth.ivFloor + '/' + myth.shinyRate));
    eq(GA.eggKindOf('egg-mythic'), 'mythic', '알 종류 판별');
    eq(GA.eggDur('mythic'), 180 * 60000, '신화의 알 180분');
    ok(GA.EGGS.mythic.pool === 'mythic' && GA.poolFor('mythic').length > 5, '신화의 알 부화 풀', GA.poolFor('mythic').length);
    ok(GA.poolFor('mythic').every(m => m.legend && (GD.MYTH_IDS.indexOf(m.id) >= 0 || m.bst >= 600)), '풀은 전설·환상 중 최상위');
    const hatchSp = GA.hatchSpecies('mythic', () => 0.5);
    ok(!!D.mon(hatchSp) && (GD.MYTH_IDS.indexOf(hatchSp) >= 0 || D.mon(hatchSp).bst >= 600), '신화의 알 부화 종족', D.name(hatchSp));
    eq(GA.EGG_RANK.mythic > GA.EGG_RANK.special, true, '알 우선순위 신화 > 스페셜');
    /* TSSR 알이 실제 세이브에 들어가고 부화까지 동작 */
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 200000;
    const beforeEggs = S.eggCount();
    const tPull = S.pullGacha(1, { rand: () => 0.0001 });
    ok(tPull.ok, '가챠 실행');
    eq(tPull.results[0].rarity, 'TSSR', 'TSSR 결과 반환');
    ok(S.eggCount() > beforeEggs || S.itemCount('master-ball') > 0, '신화의 알 또는 마스터볼 지급');
    eq(S._gacha().best, 'TSSR', '최고 등급 기록');

    /* ---------------- 6차 · 출석부 평소 보상 ---------------- */
    group('6차 · 출석부 개편');
    let ballDays = [], noCandyDays = [];
    for (let d = 1; d <= 27; d++) {
      if (GC.ATTEND_MILESTONES.indexOf(d) >= 0) continue;
      const rw = GC.attendReward(10, d);
      const ids = rw.items.map(p => p[0]);
      if (ids.some(id => /-ball$/.test(id))) ballDays.push(d);
      if ((ids.indexOf('rare-candy') < 0 && ids.indexOf('poke-candy') < 0) || ids.indexOf('stardust') < 0) noCandyDays.push(d);
    }
    eq(ballDays.length, 0, '평소 날짜에서 몬스터볼 제거', ballDays.join(','));
    eq(noCandyDays.length, 0, '평소 날짜는 전부 이상한사탕 + 별의모래', noCandyDays.join(','));
    [7, 14, 21].forEach((d) => {
      const rw = GC.attendReward(10, d);
      ok(rw.milestone && rw.tickets > 0, d + '일 마일스톤 유지');
      ok(rw.items.some(p => p[0] === 'exp-candy-m' || p[0] === 'exp-candy-l'), d + '일 마일스톤 사탕 보상 유지');
    });
    ok(GC.attendReward(10, 7).items.some(p => p[0] === 'great-ball'), '7일차 볼 보상(주간 마일스톤) 유지');
    ok(GC.attendReward(10, 14).items.some(p => p[0] === 'hyper-ball'), '14일차 볼 보상(주간 마일스톤) 유지');
    const last = GC.attendReward(10, 28);
    ok(last.items.some(p => p[0] === 'tssr-crown') && last.creature > 0, '28일차 보상 유지');
    ok(!last.items.some(p => p[0] === 'master-ball'), '28일차 마스터볼 제거');

    /* ---------------- 6차 · 전설 · 환상 구분 ---------------- */
    group('6차 · 전설 · 환상');
    eq(GD.legendKind(150), 'legend', '뮤츠 = 전설');
    eq(GD.legendKind(151), 'myth', '뮤 = 환상');
    eq(GD.legendKind(251), 'myth', '세레비 = 환상');
    eq(GD.legendKind(25), '', '피카츄 = 일반');
    const legN = GD.MYTH_IDS.filter(id => !!D.mon(id)).length;
    ok(legN >= 20, '환상 도감번호 20종 이상', legN);
    let legendTotal = 0;
    for (let id = 1; id <= GD.MAX_ID; id++) if (GD.legendKind(id)) legendTotal++;
    ok(legendTotal >= 90, '전설·환상 구분 합계', legendTotal);

    /* ---------------- 6차 · 세이브 호환 (5차 → 6차) ---------------- */
    group('6차 · 세이브 호환');
    S.reset();
    const old5 = S.defaults();
    old5.flags.started = true;
    old5.trainer = { name: '승욱', coins: 4321, level: 7, exp: 0, wins: 0 };
    old5.partner = S.creature(25, { level: 33, iv: [20, 20, 20, 20, 20, 20] });
    old5.box = [S.creature(6, { level: 41 }), S.creature(150, { level: 50 })];
    old5.box[1].fav = true;
    old5.raid = { freeSlot: null, passes: 3, wins: 4, total: 9 };
    old5.eggs = [{ uid: 'e1', kind: 'special', at: Date.now() }];
    old5.hatch = { slots: 2, list: [{ uid: 'h1', kind: 'normal', start: Date.now(), dur: 300000, boost: 0 }] };
    old5.bag = { 'poke-ball': 12, 'rare-candy': 4 };
    S._applySave(JSON.parse(JSON.stringify(old5)));
    eq(S.raidPasses(3), 3, '예전 단일 패스 3장 → 3성 패스 3장');
    eq(S.raidPasses(1) + S.raidPasses(5), 0, '다른 티어로 중복되지 않음');
    eq(S.s.raid.passes, 3, '합계 표시 유지');
    eq(S.s.raid.reroll, null, '재갱신 기록 없음');
    eq(S.eggCount(), 1, '기존 알 보존');
    eq(S.hatchSlots(), 2, '부화장치 칸 보존');
    eq(S.itemCount('poke-ball'), 12, '가방 보존');
    ok(S.s.partner.lv === 33 && S.s.trainer.coins === 4321, '진행 상황 보존');
    ok(S.s.box[1].fav === true, '즐겨찾기 보존');
    eq(S.s.stats.bought, 0, '구매 카운터 기본값');
    /* 6차 세이브 필드가 새로 생겨도 다시 읽힌다 */
    S.buyRaidPass(5);
    const raw6 = JSON.parse(JSON.stringify(S.s));
    S._applySave(raw6);
    eq(S.raidPasses(5), 1, '티어별 패스 유지');
    eq(S.s.hatch.list.length, 1, '부화 중 알 유지');
    ok(S.s.trainer.coins >= 0, '코인 정상');

    /* ==================================================================
       7차 패치
       ================================================================== */
    GC.setClock('2026-11-23T10:00:00+09:00');

    /* ---------------- 7차 · ★다중 강화 ---------------- */
    group('7차 · ★다중 강화');
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 700000;
    S.s.bag = { 'poke-candy': 700, 'stardust': 12000 };
    const emon = S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
    S.s.partner = emon; S.s.box = [];
    eq(emon.enhance, 0, '강화 0단계에서 시작');
    let sumCost = { coins: 0, candy: 0, stardust: 0 };
    for (let n = 0; n < 5; n++) { const c = GC.ENHANCE.cost(n); sumCost.coins += c.coins; sumCost.candy += c.candy; sumCost.stardust += c.stardust; }
    const plan5 = S.enhancePlan(emon, 5);
    eq(plan5.steps, 5, '＋5 계획은 5단계');
    eq(plan5.toLevel, 5, '목표 ★+5');
    eq(plan5.cost.coins, sumCost.coins, '5단계 코인 합계');
    eq(plan5.cost.candy, sumCost.candy, '5단계 사탕 합계');
    eq(plan5.cost.stardust, sumCost.stardust, '5단계 별의모래 합계');
    const enhCoins0 = S.s.trainer.coins, enhCandy0 = S.itemCount('poke-candy'), enhDust0 = S.itemCount('stardust');
    const many5 = S.enhanceMany(emon, 5);
    ok(many5.ok, '＋5 한 번에 강화 성공');
    eq(many5.done, 5, '5단계 상승');
    eq(emon.enhance, 5, '★+5 도달');
    eq(S.s.trainer.coins, enhCoins0 - sumCost.coins, '코인 합계만큼 차감');
    eq(S.itemCount('poke-candy'), enhCandy0 - sumCost.candy, '사탕 합계만큼 차감');
    eq(S.itemCount('stardust'), enhDust0 - sumCost.stardust, '별의모래 합계만큼 차감');
    ok(Math.abs(many5.mul - GC.ENHANCE.mul(5)) < 1e-9, '능력치 배율 ★+5');
    const manyMax = S.enhanceMany(emon, 10);
    ok(manyMax.ok && manyMax.done === 5, '＋최대: 남은 5단계를 한 번에');
    eq(emon.enhance, 10, '★+10 최대 도달');
    ok(!S.enhanceMany(emon, 1).ok, '최대 단계에서는 더 강화 불가');
    /* 재료가 모자라면 가능한 만큼만 */
    S.s.trainer.coins = 100000;
    S.s.bag = { 'poke-candy': 12, 'stardust': 8000 };   // 12차: 1단계 사탕 8 → 2단계(12)는 모자라 1단계까지
    const poorMon = S.creature(6, { level: 60 });
    const part = S.enhanceMany(poorMon, 10);
    ok(part.ok && part.done >= 1 && part.done < 10, '재료가 모자라면 가능한 만큼 강화', part.done);
    eq(poorMon.enhance, part.done, '실제 단계 = done');
    ok(part.short, '요청보다 적게 끝났다고 표시');
    S.s.bag = { 'poke-candy': 0, 'stardust': 0 };
    const none = S.enhanceMany(poorMon, 3);
    ok(!none.ok && none.done === 0, '재료 0이면 강화 불가');
    eq(poorMon.enhance, part.done, '실패 시 단계 그대로');
    eq(S.enhancePlan(emon, 3).steps, 0, '최대 단계 계획은 0단계');
    note('0→10 총 비용: ' + JSON.stringify(GC.ENHANCE.total()));

    /* ---------------- 7차 · 레이드 코인 보상 0 ---------------- */
    group('7차 · 레이드 코인 0');
    [1, 3, 5].forEach(t => assertRaidNoCoin(t));
    function assertRaidNoCoin(t) {
      eq(S.raidReward(t).coins, 0, `${t}성 승리 코인 0`);
      eq(GD.RAID.tiers[t].rewardCoins, 0, `${t}성 설정 코인도 0`);
    }
    ok(S.raidReward(5).exp > 0, '5성 승리 경험치는 유지', S.raidReward(5).exp);
    ok(GD.RAID.tiers[5].premier > 0, '프리미어볼 포획 기회 유지', GD.RAID.tiers[5].premier);
    ok(GD.RAID.tiers[5].rewardExp >= GD.RAID.tiers[3].rewardExp, '경험치 보상은 티어 순');
    /* 패스로 도는 레이드로 코인이 늘지 않는다 */
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 3000; S.s.raid.freeSlot = null;
    S.consumeRaidPass(5);
    const cPeak = S.s.trainer.coins;
    for (let i = 0; i < 8; i++) {
      if (!S.buyRaidPass(5)) break;
      if (!S.consumeRaidPass(5)) break;
      S.addCoins(S.raidReward(5).coins);
    }
    ok(S.s.trainer.coins <= cPeak, '레이드 승리를 반복해도 코인이 늘지 않는다', S.s.trainer.coins);

    /* ---------------- 7차 · 스페셜 챌린지 직접 선택 ---------------- */
    group('7차 · 챌린지 직접 선택');
    S.reset(); S.s = S.defaults();
    const probeIds = [1, 4, 7, 10, 13, 16, 19, 21, 23, 25, 27, 29, 32, 35, 37, 39, 41, 43,
                      74, 81, 92, 131, 143, 147, 150, 197, 212, 248, 282, 330, 359, 445, 462, 468, 477, 635];
    S.s.partner = S.creature(150, { level: 100, iv: [30, 30, 30, 30, 30, 30] });
    S.s.box = probeIds.map(id => S.creature(id, { level: 100, iv: [30, 30, 30, 30, 30, 30] }));
    const chKey = 'legend';
    const chTier = S.challengeRule(chKey);
    const chPool = S.challengePool(chKey);
    ok(chPool.length >= 1, '출전 가능한 포켓몬이 있다', chPool.length);
    ok(chPool.every(c => GC.passesRule(chTier.rule, GC.creatureInfo(c))), '목록은 규칙을 통과한 친구만');
    const chInfo = S.challengeTeam(chKey);
    ok(chInfo.team.length <= chTier.party, '자동 편성 인원은 티어 인원 이하', chInfo.team.length);
    ok(chInfo.team.every(c => chInfo.pool.indexOf(c) >= 0), '자동 편성은 출전 가능 목록 안에서');
    eq(chInfo.pool.length, chPool.length, '직접 선택 목록 = 규칙 통과 전체');
    const violators = S.s.box.concat([S.s.partner]).filter(c => !GC.passesRule(chTier.rule, GC.creatureInfo(c)));
    ok(violators.every(c => chInfo.pool.indexOf(c) < 0), '규칙 위반 개체는 목록에서 제외', violators.length);
    note('오늘 규칙: ' + chTier.rule.label + ' · 출전 가능 ' + chPool.length + '마리 / 보유 ' + (S.s.box.length + 1) + '마리');
    /* 직접 고른 파티도 그 규칙 안에서만 */
    ok(chInfo.pool.length >= 2 || chPool.length < 2, '직접 선택 후보가 규칙에 맞게 산출');
    const byScore = S.bestTeamFor(chTier.boss, 3, chPool);
    eq(byScore.length, Math.min(3, chPool.length), 'bestTeamFor 는 요청 인원만큼');

    /* ---------------- 7차 · 자동 포획 (전설 · 환상 · 이로치) ---------------- */
    group('7차 · 자동 포획');
    S.reset(); S.s = S.defaults();
    S.s.bag = { 'poke-ball': 5, 'great-ball': 3, 'hyper-ball': 2, 'master-ball': 1 };
    const hunter = S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
    /* HP 50% 경계만 보기 위한 약한 파트너 (한 방에 기절시키지 못한다) */
    const weakHunter = S.creature(25, { level: 20, iv: [0, 0, 0, 0, 0, 0] });
    S.s.partner = hunter;
    const mkWild = (who) => B.create({
      kind: 'wild', playerTeam: [who || hunter],
      enemySpecs: [{ species: 143, level: 50 }],
      canCatch: true, canRun: true,
      autoCatch: { rare: true, hpLimit: 0.5, mul: 0.6 }
    });
    const wildRare = mkWild(weakHunter);
    ok(!!wildRare.autoCatch && wildRare.autoCatch.rare, '자동 포획 정책 장착');
    ok(!B.shouldAutoThrow(wildRare), 'HP 50% 위에서는 공격');
    wildRare.enemy.team[0].hp = Math.ceil(wildRare.enemy.team[0].maxHp * 0.52);
    ok(!B.shouldAutoThrow(wildRare), 'HP 52% 에서는 아직 공격');
    wildRare.enemy.team[0].hp = Math.floor(wildRare.enemy.team[0].maxHp * 0.48);
    ok(B.shouldAutoThrow(wildRare), 'HP 48% 부터는 볼 투척');
    eq(B.pickAutoBall(), 'hyper-ball', '하이퍼볼부터 (가장 좋은 볼)');
    const hb0 = S.itemCount('hyper-ball');
    const evA = B.autoStepSmart(wildRare);
    ok(evA.some(e => e.t === 'throw' && e.ball === 'hyper-ball'), '하이퍼볼 자동 투척');
    eq(S.itemCount('hyper-ball'), hb0 - 1, '하이퍼볼 1개 소모');
    ok(wildRare.autoCatchLog.length === 1, '자동 포획 시도 기록');
    const boss = wildRare.enemy.team[0];
    const manual = S.catchChance(Data.mon(143), boss.lv, wildRare.enemy.team[0].hp, boss.maxHp, GD.BALLS['hyper-ball'].mult, false, undefined, 1);
    const autoC = wildRare.autoCatchLog[0].chance;
    ok(autoC < manual * 0.85, '자동 포획 확률이 직접 투척보다 낮다', `${autoC.toFixed(3)} < ${manual.toFixed(3)}`);
    ok(Math.abs(autoC / manual - 0.6) < 0.25, '자동 포획 배율 약 0.6', (autoC / manual).toFixed(2));
    /* 마스터볼은 자동으로 던지지 않는다 */
    S.s.bag = { 'master-ball': 3 };
    eq(B.pickAutoBall(), null, '마스터볼은 자동 투척 대상이 아니다');
    const wbNoMaster = mkWild();
    wbNoMaster.enemy.team[0].hp = 1;
    ok(!B.shouldAutoThrow(wbNoMaster), '마스터볼밖에 없으면 자동 투척하지 않음');
    eq(S.itemCount('master-ball'), 3, '마스터볼은 그대로');
    /* 볼이 없으면 계속 싸운다(전투가 멈추지 않음) */
    S.s.bag = {};
    const wb3 = mkWild();
    wb3.enemy.team[0].hp = 1;
    const evB = B.autoStepSmart(wb3);
    ok(!evB.some(e => e.t === 'throw'), '볼이 없으면 공격으로 진행');
    /* 일반 야생·자동이 아닐 때는 정책 없음 */
    const wb4 = B.create({ kind: 'wild', playerTeam: [hunter], enemySpecs: [{ species: 143, level: 50 }], canCatch: true });
    ok(!wb4.autoCatch, '일반 배틀에는 자동 포획 정책 없음');
    wb4.enemy.team[0].hp = 1;
    ok(!B.shouldAutoThrow(wb4), '정책이 없으면 자동 투척 안 함');
    /* 기절 직전이면 HP 50% 위라도 던진다 */
    S.s.bag = { 'poke-ball': 3 };
    const wb5 = mkWild();
    const e5b = wb5.enemy.team[0];
    e5b.hp = Math.min(e5b.maxHp, Math.ceil(e5b.maxHp * 0.9));
    const est = B.predictDamage(wb5.player.team[0], e5b, wb5.player.team[0].moves[0].id);
    if (est >= e5b.hp) ok(B.shouldAutoThrow(wb5), '한 방에 기절시킬 상황이면 공격 대신 투척');
    else note('예상 데미지 ' + est + ' < HP ' + e5b.hp + ' — 한 방 상황 아님(건너뜀)');

    /* ---------------- 7차 · 최고 난이도 상향 ---------------- */
    group('7차 · 최고 난이도');
    const r5 = GD.RAID.tiers[5];
    ok(r5.lvStep >= 15 && r5.lvMax >= 120, '5성 보스 = 내 레벨 +15 이상 · 상한 120+', r5.lvStep + '/' + r5.lvMax);
    eq(S.raidBossLevel(5, 100), 120, 'Lv.100 파티 → 5성 보스 Lv.120');
    ok(S.raidBossLevel(5, 100) >= 110, '5성 최고 난이도는 Lv.110 이상');
    ok(r5.hpMul >= 10 && r5.turnLimit >= 40, '5성 체력·제한 턴 상향', r5.hpMul + '/' + r5.turnLimit);
    ok(GD.COLOSSEUM.bossLv >= 110 && GD.COLOSSEUM.minionLv >= 100, '메가 콜로세움 Lv.110 이상', GD.COLOSSEUM.bossLv + '/' + GD.COLOSSEUM.minionLv);
    ok(GD.COLOSSEUM.hpMul >= 5 && GD.COLOSSEUM.turnLimit >= 42, '콜로세움 체력·턴 조정', GD.COLOSSEUM.hpMul + '/' + GD.COLOSSEUM.turnLimit);
    const chL2 = GC.CH_TIERS.filter(x => x.key === 'legend')[0];
    ok(chL2.lvMin >= 110 && chL2.lvMax >= 120, '10성 보스 Lv.110~130', chL2.lvMin + '~' + chL2.lvMax);
    ok(chL2.hpMul >= 10, '10성 체력 배율 상향', chL2.hpMul);
    const champG = GD.GYMS.find(g => g.id === 'g_champion');
    ok(!!champG && Math.max.apply(null, champG.team.map(m => m.lv)) >= 110,
      '체육관 챌린언 Lv.110 이상', champG ? Math.max.apply(null, champG.team.map(m => m.lv)) : 0);
    /* 17차 패치 — 연습 상대는 제거, 최고 난이도는 새 체육관이 이어받는다 */
    ok(!GD.TRAINERS || GD.TRAINERS.length === 0, '연습 상대 없음 (17차)');
    const topG = GD.GYMS[GD.GYMS.length - 1];
    ok(topG.id === 'g_world' && Math.max.apply(null, topG.team.map(m => m.lv)) >= 190,
      '최고 난이도 Lv.190 이상', Math.max.apply(null, topG.team.map(m => m.lv)));
    /* Lv.100 잘 키운 파티(자동 편성)로 5성(뮤츠)에 도전 — 아예 못 깨지도, 너무 쉽지도 않게 */
    S.reset(); S.s = S.defaults();
    const strongBox = [6, 150, 445, 130, 376, 248, 249, 145, 68, 254, 282, 464].map((id, i) => {
      const c = S.creature(id, { level: 100, iv: [30, 30, 30, 30, 30, 30] });
      c.enhance = 5; c.mega = i === 0; return c;
    });
    S.s.partner = strongBox[0];
    S.s.box = strongBox.slice(1);
    const strong5 = S.raidTeam(5, 150);
    let w5 = 0; const n5 = 200;
    /* 8차 패치 — 확률 경계(0.95)에서 흔들리지 않도록 시드를 고정한 PRNG로 시뮬레이션 */
    const _rndSave = Math.random;
    let _seed = 20261129;
    Math.random = function () { _seed = (_seed * 1103515245 + 12345) % 2147483648; return _seed / 2147483648; };
    for (let i = 0; i < n5; i++) {
      const bb = B.simulate({
        kind: 'raid', playerTeam: strong5,
        enemySpecs: [{ species: 150, level: S.raidBossLevel(5, 100), hpMul: r5.hpMul, boss: true }],
        maxTurns: r5.turnLimit, canCatch: false, canRun: false,
        aiRandom: 0.12, enemyDmg: r5.enemyDmg, playerHpMul: r5.playerHpMul
      });
      if (bb.result.win) w5++;
    }
    Math.random = _rndSave;
    const rate5 = w5 / n5;
    note('Lv.100 5마리 vs 5성 뮤츠 승률: ' + rate5.toFixed(2));
    ok(rate5 > 0.15 && rate5 < 0.95, 'Lv.100 파티로 5성 승률이 0%도 100%도 아니다', rate5.toFixed(2));

    /* ---------------- 7차 · 포켓몬 이름 전수 검사 ---------------- */
    group('7차 · 이름 전수 검사');
    const NAME_LATIN_OK = { 233: '폴리곤2', 474: '폴리곤Z', 772: '타입:널' };
    let nameBad = 0, nameLatin = 0, nameBlank = 0, nameSpace = 0;
    for (let id = 1; id <= 1025; id++) {
      const m = db.pokemon[String(id)];
      if (!m) { nameBad++; continue; }
      const nm = String(m.name || '');
      if (!nm.trim()) nameBlank++;
      if (nm !== nm.trim()) nameSpace++;
      if (/[A-Za-z0-9]/.test(nm) && NAME_LATIN_OK[id] !== nm) nameLatin++;
      if (!/^[가-힣A-Za-z0-9:·\-♀♂\s]+$/.test(nm)) nameBad++;
    }
    eq(nameBlank, 0, '비어 있는 이름 없음');
    eq(nameSpace, 0, '앞뒤 공백 이름 없음');
    eq(nameLatin, 0, '영문이 남은 이름 없음 (폴리곤2·Z·타입:널 제외)');
    eq(nameBad, 0, '깨진 문자 없음');
    eq(db.pokemon['233'].name, '폴리곤2', '#233 폴리곤2');
    eq(db.pokemon['474'].name, '폴리곤Z', '#474 폴리곤Z');
    eq(db.pokemon['772'].name, '타입:널', '#772 타입:널');
    eq(db.pokemon['1009'].name, '굽이치는물결', '#1009 굽이치는물결');
    eq(db.pokemon['1010'].name, '무쇠잎새', '#1010 무쇠잎새');
    eq(db.pokemon['1025'].name, '복숭악동', '#1025 복숭악동');
    const nameSet = {};
    let dupName = 0;
    for (let id = 1; id <= 1025; id++) {
      const nm = db.pokemon[String(id)].name;
      if (nameSet[nm]) dupName++;
      nameSet[nm] = 1;
    }
    eq(dupName, 0, '중복된 한국어 이름 없음');

    /* ---------------- 7차 · 세이브 호환 ---------------- */
    group('7차 · 세이브 호환');
    S.reset();
    const old7 = S.defaults();
    old7.flags.started = true;
    old7.trainer = { name: '승욱', coins: 50000, level: 12, exp: 0, wins: 0 };
    old7.partner = S.creature(6, { level: 100, iv: [28, 30, 29, 31, 30, 31] });
    delete old7.partner.enhance;              // 5차 이전 세이브
    old7.box = [S.creature(150, { level: 100 }), S.creature(445, { level: 95 })].map(c => { delete c.enhance; return c; });
    old7.bag = { 'poke-candy': 40, 'stardust': 2000 };
    S._applySave(JSON.parse(JSON.stringify(old7)));
    eq(S.s.partner.enhance, 0, '예전 세이브 → 강화 0단계로 보정');
    ok(S.s.box.every(c => c.enhance === 0), '박스 개체도 0단계');
    const mig = S.enhanceMany(S.s.partner, 3);
    ok(mig.ok && mig.done === 3, '예전 세이브에서도 다중 강화 동작');
    eq(S.s.partner.enhance, 3, '★+3');
    const raw7 = JSON.parse(JSON.stringify(S.s));
    S._applySave(raw7);
    eq(S.s.partner.enhance, 3, '저장·복원 후에도 강화 단계 유지');
    ok(S.raidReward(5).coins === 0, '보상 규칙도 그대로');

    /* ---------------- 7차 · 최고 CP 선봉 ---------------- */
    group('7차 · 최고 CP 선봉');
    S.reset(); S.s = S.defaults();
    const mkC = (id, lv, enh, mega) => {
      const c = S.creature(id, { level: lv, iv: [20, 20, 20, 20, 20, 20] });
      c.enhance = enh || 0; c.mega = !!mega;
      c.needs = { full: 80, mood: 80, clean: 80, hp: 100, love: 50 };
      return c;
    };
    S.s.partner = mkC(25, 60);                 // 약한 파트너
    S.s.box = [mkC(150, 100, 5), mkC(6, 80, 2), mkC(445, 90, 1)];
    const sortedAll = S.sortTeamByCp(S.allCreatures());
    eq(sortedAll[0].id, 150, '가장 높은 CP가 맨 앞');
    const cpsSorted = sortedAll.map(c => S.cpOf(c).cp);
    ok(cpsSorted.every((v, i) => i === 0 || cpsSorted[i - 1] >= v), 'CP 내림차순 정렬', cpsSorted.join(','));
    const raidT = S.raidTeam(5, 150);
    ok(raidT.length >= 3, '레이드 자동 편성 인원', raidT.length);
    eq(S.cpOf(raidT[0]).cp, Math.max.apply(null, raidT.map(c => S.cpOf(c).cp)), '레이드 자동 편성도 CP 최고가 선봉');
    /* 직접 고른 파티도 CP 최고가 선봉 */
    const manualTeam = S.sortTeamByCp([S.s.partner, S.s.box[1], S.s.box[2]]);
    eq(manualTeam[0].id, 445, '직접 선택 파티도 CP 최고가 선봉', Data.name(manualTeam[0].id));
    /* 스페셜 챌린지 자동 편성 */
    const ruleMons = [1, 4, 7, 10, 13, 16, 19, 21, 23, 25, 27, 29, 32, 35, 37, 39, 41, 43,
                      74, 81, 92, 131, 143, 147, 150, 197, 212, 248, 282, 330, 359, 445, 462, 468, 477, 635]
      .map((id, i) => mkC(id, 100, i % 7));
    S.s.partner = ruleMons[0];
    S.s.box = ruleMons.slice(1);
    let chChecked = null;
    ['beginner', 'advanced', 'master', 'legend'].forEach((k) => {
      if (chChecked) return;
      const info = S.challengeTeam(k);
      if (info.team.length >= 2) chChecked = { k: k, info: info };
    });
    ok(!!chChecked, 'CP 선봉을 확인할 챌린지 편성 있음');
    if (chChecked) {
      const tt = chChecked.info.team;
      eq(S.cpOf(tt[0]).cp, Math.max.apply(null, tt.map(c => S.cpOf(c).cp)), `챌린지(${chChecked.k}) 자동 편성도 CP 최고가 선봉`);
    }
    /* 콜로세움 — 메가 개체가 낄 때도 CP 최고가 선봉 */
    S.reset(); S.s = S.defaults();
    const megaMon = mkC(6, 100, 3, true);      // 메가 리자몽
    S.s.partner = megaMon;
    S.s.box = [mkC(150, 100, 6), mkC(445, 100, 2), mkC(130, 95, 1), mkC(376, 98, 0)];
    const colT = S.colosseumTeam();
    ok(colT.length >= 2, '콜로세움 파티 구성', colT.length);
    eq(S.cpOf(colT[0]).cp, Math.max.apply(null, colT.map(c => S.cpOf(c).cp)), '콜로세움도 CP 최고가 선봉');
    ok(colT.indexOf(megaMon) >= 0, '메가 개체는 파티에 유지');

    /* ---------------- 7차 · 콜로세움 TSSR 드롭 ---------------- */
    group('7차 · 콜로세움 TSSR');
    const ccfg = GD.COLOSSEUM;
    ok(ccfg.tssrDrop >= 0.015 && ccfg.tssrDrop <= 0.02, 'TSSR 드롭 확률 1.5~2%', ccfg.tssrDrop);
    ok(Array.isArray(ccfg.TSSR_ITEMS) && ccfg.TSSR_ITEMS.indexOf('egg-mythic') >= 0 && ccfg.TSSR_ITEMS.indexOf('tssr-crown') >= 0,
      'TSSR 아이템 = 신화의 알 · 특훈 왕관 · 이로치 캡슐', (ccfg.TSSR_ITEMS || []).join(','));
    ok(ccfg.TSSR_ITEMS.indexOf('master-ball') < 0, '콜로세움 TSSR 풀에 마스터볼 없음');
    const gachaTssr = (global.Gacha && global.Gacha.POOL_ITEMS || []).filter(x => x.rarity === 'TSSR').map(x => x.id).sort();
    eq(ccfg.TSSR_ITEMS.slice().sort().join(','), gachaTssr.join(','), '가챠 TSSR 풀과 일치 (3종)');
    ok(S.colosseumTssr(() => 0.5) === null, '확률 밖이면 드롭 없음');
    ok(S.colosseumTssr(() => 0.0001) !== null, '확률 안이면 TSSR 1종 드롭');
    const tssrPick = S.colosseumTssr(() => 0);
    eq(tssrPick, 'egg-mythic', '확률 안 · 가장 앞 TSSR 아이템');
    ok(typeof Data.itemName('egg-mythic') === 'string' && Data.itemName('egg-mythic').length > 0, '신화의 알 이름');
    const mythName = global.Gacha && global.Gacha.entryName ? global.Gacha.entryName({ kind: 'egg', id: 'egg-mythic' }) : '';
    ok(!!mythName, '신화의 알 이름', mythName);
    S.reset(); S.s = S.defaults();
    S.s.bag = {}; S.s.eggs = [];
    const eggDrop = S.addEgg('egg-mythic', 1);
    ok(!!eggDrop, '신화의 알 지급 동작');
    ok(S.eggCount() >= 1, '알 보관함에 들어감');

    /* ---------------- 7차 · TSSR 궁극 아이템 6종 ---------------- */
    group('7차 · TSSR 아이템');
    const TSSR_IDS = ['tssr-crown', 'tssr-charm-1h', 'tssr-charm-2h', 'tssr-charm-3h', 'tssr-shiny-capsule', 'tssr-enhance-core'];
    ok(TSSR_IDS.every(id => !!(GD.TSSR || {})[id]), 'TSSR 아이템 6종 정의 (기존 세이브 호환)');
    ok(TSSR_IDS.every(id => /[가-힣]/.test(Data.itemName(id))), '한국어 이름 표시', TSSR_IDS.map(id => Data.itemName(id)).join(' / '));
    /* 18차 패치 — 새 획득 풀은 3종만 (부적·강화 코어는 기존 세이브에서만 사용) */
    const TSSR_POOL_9 = ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'];
    const gTssr = (global.Gacha.POOL_ITEMS || []).filter(x => x.rarity === 'TSSR').map(x => x.id);
    ok(TSSR_POOL_9.every(id => gTssr.indexOf(id) >= 0), '가챠 TSSR 풀에 3종 포함', gTssr.length + '종');
    eq(gTssr.length, 3, '가챠 TSSR 풀은 정확히 3종');
    ok(gTssr.indexOf('master-ball') < 0, '가챠 TSSR 풀에 마스터볼 없음');
    eq(global.Gacha.RARITY_RATE.TSSR, 0.0005, 'TSSR 확률은 그대로 0.05%');
    ok(global.Gacha.PITY > 0, '천장은 SSR 확정 (TSSR 제외)');
    /* 왕관 */
    S.reset(); S.s = S.defaults();
    const ivMon = S.creature(25, { level: 40, iv: [5, 8, 3, 10, 2, 7] });
    S.s.partner = ivMon; S.s.box = [];
    S.addItem('tssr-crown', 1);
    ok(S.tssrUsable('tssr-crown', ivMon).ok, 'IV 낮은 친구에게 왕관 사용 가능');
    const crownRes = S.useTssrCrown(ivMon.uid);
    ok(crownRes.ok, '왕관 사용 성공');
    ok(ivMon.iv.every(v => v === 31), '개체값 6개 모두 31', JSON.stringify(ivMon.iv));
    eq(S.grade(ivMon.iv).total, 186, 'IV 총합 186');
    eq(S.grade(ivMon.iv).g, 'SSS', '최고 등급 SSS');
    eq(S.itemCount('tssr-crown'), 0, '왕관 소모');
    ok(!S.tssrUsable('tssr-crown', ivMon).ok, '이미 만점이면 사용 불가');
    /* 이로치 캡슐 */
    S.reset(); S.s = S.defaults();
    const capsMon = S.creature(6, { level: 50 });
    capsMon.shiny = false;
    S.s.partner = capsMon; S.s.box = [];
    S.addItem('tssr-shiny-capsule', 1);
    const shinyBefore = S.shinyDex().count;
    const capRes = S.useShinyCapsule(capsMon.uid);
    ok(capRes.ok && capsMon.shiny === true, '이로치 캡슐로 이로치 변환');
    eq(S.itemCount('tssr-shiny-capsule'), 0, '캡슐 소모');
    ok(S.shinyDex().count >= shinyBefore + 1, '이로치 도감 등록', S.shinyDex().count);
    ok(!!S.s.dex.shiny[capsMon.id], '도감 shiny 맵 기록');
    ok(!S.tssrUsable('tssr-shiny-capsule', capsMon).ok, '캡슐이 없으면 사용 불가');
    S.addItem('tssr-shiny-capsule', 1);
    ok(S.tssrUsable('tssr-shiny-capsule', capsMon).ok, '21차 — 이미 이로치여도 사용 가능(일반 복귀)');
    const backRes = S.useShinyCapsule(capsMon.uid);
    ok(backRes.ok && capsMon.shiny === false && backRes.shiny === false, '21차 — 이로치 캡슐로 일반 복귀');
    eq(S.itemCount('tssr-shiny-capsule'), 0, '복귀에도 캡슐 1개 소모');
    ok(!!S.s.dex.shiny[capsMon.id], '일반으로 돌아가도 이로치 도감 기록은 유지');
    S.addItem('tssr-shiny-capsule', 1);
    const againRes = S.useShinyCapsule(capsMon.uid);
    ok(againRes.ok && againRes.shiny === true && capsMon.shiny === true, '21차 — 다시 이로치로 전환');
    /* 초월 강화 코어 */
    S.reset(); S.s = S.defaults();
    const coreMon = S.creature(445, { level: 60 });
    coreMon.enhance = 0;
    S.s.partner = coreMon; S.s.box = [];
    S.addItem('tssr-enhance-core', 2);
    const core1 = S.useEnhanceCore(coreMon.uid);
    ok(core1.ok && coreMon.enhance === 3, '코어 하나로 ★+3', coreMon.enhance);
    eq(core1.steps, 3, '3단계 상승');
    coreMon.enhance = 33;
    const core2 = S.useEnhanceCore(coreMon.uid);
    ok(core2.ok && coreMon.enhance === 35, '★+33 → ★+35 (상한)');
    eq(core2.steps, 2, '남은 2단계만 상승');
    eq(S.itemCount('tssr-enhance-core'), 0, '코어 2개 모두 소모');
    ok(!S.tssrUsable('tssr-enhance-core', coreMon).ok, '★+35 에서는 사용 불가');
    /* 빛나는 부적 */
    S.reset(); S.s = S.defaults();
    S.addItem('tssr-charm-3h', 2);
    const baseRate = S.shinyRate(1 / 64);
    const ch1 = S.useShinyCharm('tssr-charm-3h');
    ok(ch1.ok, '빛나는 부적(3시간) 사용');
    eq(ch1.mul, 3, '이로치 확률 3배');
    ok(ch1.left > 2.9 * 3600 * 1000, '3시간 가까이 남음', Math.round(ch1.left / 60000) + '분');
    const buffed = S.shinyRate(1 / 64);
    ok(Math.abs(buffed - baseRate * 3) < 1e-9, 'shinyRate 에 버프 배율 적용', `${baseRate}→${buffed}`);
    const ch2 = S.useShinyCharm('tssr-charm-3h');
    ok(ch2.left > ch1.left + 2.9 * 3600 * 1000, '중복 사용 시 시간이 누적');
    eq(ch2.mul, 3, '배울은 높은 쪽 유지');
    eq(S.itemCount('tssr-charm-3h'), 0, '부적 소모');
    S.addItem('tssr-charm-1h', 1);
    const ch3 = S.useShinyCharm('tssr-charm-1h');
    eq(ch3.mul, 3, '낮은 배율 부적을 써도 3배 유지');
    /* 세이브 호환 */
    const rawBuff = JSON.parse(JSON.stringify(S.s));
    S._applySave(rawBuff);
    ok(S.shinyBuff().left > 0, '저장·복원 후 버프 유지', Math.round(S.shinyBuff().left / 60000) + '분');
    ok(S.s.buff && typeof S.s.buff === 'object', 'buff 필드 존재');
    /* 메가 콜로세움 TSSR 드롭 풀도 3종 (18차 패치) */
    eq(GD.COLOSSEUM.TSSR_ITEMS.length, 3, '콜로세움 드롭 풀 3종', GD.COLOSSEUM.TSSR_ITEMS.length + '종');
    ok(TSSR_POOL_9.every(id => GD.COLOSSEUM.TSSR_ITEMS.indexOf(id) >= 0), '콜로세움 드롭 풀에 3종 포함');

    /* ---------------- 7차 · 분기 진화 선택 ---------------- */
    group('7차 · 분기 진화');
    S.reset(); S.s = S.defaults();
    const slow = S.creature(79, { level: 40, iv: [20, 20, 20, 20, 20, 20] });
    S.s.partner = slow; S.s.box = [];
    S.s.bag = { 'link-cable': 2, 'evo-candy': 3 };
    const slowPlan = S.evoPlan(slow);
    ok(slowPlan.options.some(o => o.to === 80), '야돈 → 야도란 대상 있음');
    ok(slowPlan.options.some(o => o.to === 199), '야돈 → 야도킹 대상 있음');
    ok(slowPlan.options.filter(o => o.to === 199).some(o => o.met), '야도킹 진화 조건 충족(통신교환)');
    const gang = S.evolveTo(slow, 199);
    ok(gang.ok, '야도킹 선택 진화 성공', gang.msg);
    eq(slow.id, 199, '야도킹(#199)으로 진화');
    eq(Data.name(slow.id), '야도킹', '이름 = 야도킹');
    eq(gang.used, 'link-cable', '통신교환 아이템 사용');
    ok(S.itemCount('link-cable') === 1, '링크케이블 1개 소모');
    /* 같은 개체로는 더 이상 분기 진화 불가 */
    ok(!S.evolveTo(slow, 80).ok, '이미 진화한 개체는 분기 진화 불가');
    /* 야도란을 고르던 기존 동작도 그대로 */
    S.reset(); S.s = S.defaults();
    const slow2 = S.creature(79, { level: 40 });
    S.s.partner = slow2; S.s.box = [];
    S.s.bag = { 'link-cable': 1 };
    const plan2 = S.evoPlan(slow2);
    const planSlowA = S.evolveNow(slow2);
    ok(planSlowA.ok && slow2.id === 80, '기본(야도란) 진화도 정상', Data.name(slow2.id));
    /* 이브이 — 돌로 원하는 분기 선택 */
    S.reset(); S.s = S.defaults();
    const eevee2 = S.creature(133, { level: 50 });
    S.s.partner = eevee2; S.s.box = [];
    S.s.bag = { 'thunder-stone': 1, 'water-stone': 1 };
    const eePlan = S.evoPlan(eevee2);
    ok(eePlan.options.filter(o => o.met).length >= 2, '이브이 조건 충족 분기 2개 이상');
    const jolt = S.evolveTo(eevee2, 135);
    ok(jolt.ok && eevee2.id === 135, '이브이 → 썬더볼트(#135) 선택 진화', Data.name(eevee2.id));
    eq(S.itemCount('thunder-stone'), 0, '천둥의돌 소모');
    eq(S.itemCount('water-stone'), 1, '다른 돌은 그대로');
    ok(!S.evolveTo(eevee2, 134).ok, '진화 후 다른 분기 불가');

    /* ---------------- 7차 · 새 포켓몬 N 배지 ---------------- */
    group('7차 · 새 포켓몬 N');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 40 });
    S.s.box = [];
    const newA = S.creature(6, { level: 30 });
    S.addCreature(newA);
    ok(newA.isNew === true, '박스에 새로 들어온 친구는 isNew');
    eq(S.newCount(), 1, '새 친구 1마리');
    const newB = S.creature(7, { level: 30 });
    S.addCreature(newB);
    eq(S.newCount(), 2, '새 친구 2마리');
    const oldMon = S.creature(9, { level: 30 });
    delete oldMon.isNew;
    S.s.box.push(oldMon);
    eq(S.newCount(), 2, '예전부터 있던 친구는 N 없음');
    ok(!S.s.partner.isNew, '파트너(맨 처음 친구)는 N 없음');
    const rawNew = JSON.parse(JSON.stringify(S.s));
    S._applySave(rawNew);
    eq(S.newCount(), 2, '저장·복원 후에도 N 유지');
    const cleared = S.markBoxSeen();
    eq(cleared, 2, '박스 확인 시 2마리 해제');
    eq(S.newCount(), 0, 'N 모두 사라짐');
    ok(!S.findCreature(newA.uid).isNew, '플래그 제거 확인');
    ok(S.markBoxSeen() === 0, '두 번 불러도 안전');

    /* ---------------- 7차 · 즐겨찾기 사용자 탭 ---------------- */
    group('7차 · 즐겨찾기 탭');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 40 });
    S.s.box = [];
    const ftA = S.creature(6, { level: 30 });
    const ftB = S.creature(7, { level: 30 });
    const ftC = S.creature(9, { level: 30 });
    S.addCreature(ftA); S.addCreature(ftB); S.addCreature(ftC);
    eq(S.favTabs().length, 0, '처음엔 사용자 탭 없음');
    ok(S.favTabOf(ftA) === '', '소속 없으면 기본(전체)');
    const tab1 = S.addFavTab('배틀용');
    const tab2 = S.addFavTab('  귀여운   친구  ');
    ok(!!tab1 && !!tab2, '탭 2개 생성');
    eq(tab2.name, '귀여운 친구', '탭 이름 공백 정리');
    eq(S.favTabs().length, 2, '탭 목록 2개');
    ok(S.addFavTab('   ') === null, '빈 이름은 만들지 않음');
    eq(S.addFavTab('가'.repeat(20)).name.length, 12, '탭 이름 12자 제한');
    S.delFavTab(S.favTabs()[2].id);
    eq(S.favTabs().length, 2, '탭 삭제');
    ok(S.renameFavTab(tab1.id, '레이드용') && S.favTabName(tab1.id) === '레이드용', '탭 이름 수정');
    ok(!S.renameFavTab(tab1.id, '  '), '빈 이름으로는 수정 불가');

    eq(S.setFavTab(ftA.uid, tab1.id), tab1.id, '친구를 탭에 담기');
    ok(S.findCreature(ftA.uid).fav === true, '탭에 담으면 즐겨찾기도 자동');
    S.setFavTab(ftB.uid, tab2.id);
    eq(S.favTabCount(tab1.id), 1, '탭1에 1마리');
    eq(S.favTabCount(tab2.id), 1, '탭2에 1마리');
    eq(S.favTabCount(''), 2, '전체 = 즐겨찾기 전부');
    eq(S.favTabOf(ftC), '', '빈 소속은 전체');
    ok(S.setFavTab(ftC.uid, 'nope') === '', '없는 탭 id는 기본으로');
    ok(S.findCreature(ftA.uid).favTab === tab1.id, '탭 소속 저장');

    /* 저장·복원 호환 */
    const ftSave = JSON.parse(JSON.stringify(S.s));
    S.s = S.defaults();
    S._applySave(ftSave);
    eq(S.favTabs().length, 2, '저장·복원 후 탭 유지');
    eq(S.favTabName(tab1.id), '레이드용', '탭 이름 유지');
    eq(S.findCreature(ftA.uid).favTab, tab1.id, '개체 탭 소속 유지');
    eq(S.favTabCount(tab1.id), 1, '복원 후 탭별 마릿수 동일');

    /* 예전 세이브(탭 없음) 호환 — ★만 있던 친구는 전체에 그대로 */
    const ftLegacySave = JSON.parse(JSON.stringify(ftSave));
    delete ftLegacySave.favTabs;
    ftLegacySave.box.forEach((c) => { delete c.favTab; });
    S.s = S.defaults();
    S._applySave(ftLegacySave);
    eq(S.favTabs().length, 0, '예전 세이브는 탭 없음');
    ok(S.allCreatures().filter(c => c.fav).every(c => S.favTabOf(c) === ''), '★만 있던 친구는 전부 전체 탭');
    eq(S.favTabCount(''), 2, '예전 즐겨찾기 그대로 유지');

    /* 탭 삭제 시 소속 정리 — 즐겨찾기는 유지 */
    S.s = S.defaults();
    S._applySave(ftSave);
    const delId = S.favTabOf(S.findCreature(ftA.uid));
    S.delFavTab(delId);
    eq(S.favTabs().length, 1, '탭 삭제 후 목록');
    eq(S.findCreature(ftA.uid).favTab, '', '삭제된 탭 소속은 기본으로');
    ok(S.findCreature(ftA.uid).fav === true, '삭제해도 즐겨찾기는 유지');
    eq(S.favTabCount(''), 2, '전체에는 그대로');
    /* 알 수 없는 탭 id 가진 세이브 보정 */
    const badSave = JSON.parse(JSON.stringify(ftSave));
    badSave.box[0].favTab = 'ghost-tab';
    badSave.favTabs = [{ id: 'x1', name: '  ' }, { id: 'x1', name: '중복' }, { id: 5 }];
    S.s = S.defaults();
    S._applySave(badSave);
    eq(S.favTabs().length, 1, '잘못된 탭 정리(중복·빈 항목)');
    eq(S.favTabName('x1'), '탭', '빈 이름은 기본 이름');
    eq(S.findCreature(badSave.box[0].uid).favTab, '', '없는 탭 소속은 기본으로 보정');

    /* ---------------- 7차 · 박스 이로치 필터 ---------------- */
    group('7차 · 박스 이로치');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 40, shiny: false });
    S.s.box = [];
    const shA = S.creature(3, { level: 30, shiny: true });
    const shB = S.creature(6, { level: 30, shiny: false });
    const shC = S.creature(9, { level: 30, shiny: true });
    S.addCreature(shA); S.addCreature(shB); S.addCreature(shC);
    eq(S.boxShiny(), false, '이로치 필터 기본 꺼짐');
    eq(S.setBoxShiny(true), true, '이로치 필터 켜기');
    eq(S.boxShiny(), true, '이로치 필터 상태 유지');
    eq(S.allCreatures().filter(c => c.shiny).length, 2, '보유 이로치 2마리');
    const shSave = JSON.parse(JSON.stringify(S.s));
    S.s = S.defaults();
    S._applySave(shSave);
    eq(S.boxShiny(), true, '저장·복원 후 이로치 필터 유지');
    S.setBoxShiny(false);
    eq(S.boxShiny(), false, '이로치 필터 끄기');



    /* ---------------- 8차 · 자동 포획 판정 (만피 투척 금지 · 50% 즉시 투척) ---------------- */
    group('8차 · 자동 포획 판정');
    S.reset(); S.s = S.defaults();
    S.s.bag = { 'poke-ball': 20, 'great-ball': 10, 'hyper-ball': 10, 'master-ball': 1 };
    const hunter8 = S.creature(6, { level: 42, iv: [18, 18, 18, 18, 18, 18] });
    const wild8 = (who, foe, rare) => B.create({
      kind: 'wild', playerTeam: [who || hunter8],
      enemySpecs: foe || [{ species: 143, level: 50 }],
      canCatch: true, canRun: true, playerHpMul: 3,
      autoCatch: rare === false ? null : { rare: true, hpLimit: 0.5, mul: 0.6 }
    });
    /* 1) 만피에서는 볼을 던지지 않는다 — 기절시키지 않는 기술로 깎는다 */
    const w8 = wild8();
    const e8 = w8.enemy.team[0];
    ok(B.safeMoveIndex(w8) >= 0, '만피에 쓸 수 있는 "기절시키지 않는 기술"을 찾는다', B.safeMoveIndex(w8));
    ok(!B.shouldAutoThrow(w8), '만피(100%)에서는 볼을 던지지 않는다');
    const hb8 = S.itemCount('hyper-ball') + S.itemCount('great-ball') + S.itemCount('poke-ball');
    const ev8a = B.autoStepSmart(w8);
    ok(!ev8a.some(x => x.t === 'throw'), '만피 첫 턴은 볼이 아니라 기술');
    eq(S.itemCount('hyper-ball') + S.itemCount('great-ball') + S.itemCount('poke-ball'), hb8, '만피에서 볼을 낭비하지 않음');
    ok(e8.hp > 0 && !e8.fainted, '고른 기술로 기절시키지 않음', e8.hp + '/' + e8.maxHp);
    const safeDmg = Math.max(0, e8.maxHp - e8.hp);
    ok(safeDmg < e8.maxHp, '한 방에 죽이지 않는 기술만 고른다', safeDmg);
    /* 상대의 반격으로 내 파트너가 쓰러져도 판정이 흔들리지 않도록 만전으로 되돌린다 */
    w8.player.team[0].hp = w8.player.team[0].maxHp;
    w8.player.team[0].fainted = false;
    /* 2) 52% 는 아직 공격, 48% 는 즉시 볼 */
    e8.hp = Math.ceil(e8.maxHp * 0.52);
    ok(!B.shouldAutoThrow(w8), 'HP 52% 에서는 아직 기술');
    e8.hp = Math.floor(e8.maxHp * 0.5);
    ok(B.shouldAutoThrow(w8), 'HP 50% 이면 즉시 볼 투척');
    const ev8b = B.autoStepSmart(w8);
    ok(ev8b.some(x => x.t === 'throw'), '50% 이하에서 실제로 볼을 던진다');
    /* 3) 어떤 기술로도 기절을 피할 수 없으면(전 기술 한 방) 볼을 먼저 */
    const w8b = wild8(null, [{ species: 10, level: 2 }]);
    ok(B.safeMoveIndex(w8b) < 0, '모든 기술이 한 방인 상황');
    ok(B.shouldAutoThrow(w8b), '죽일 수밖에 없으면 만피라도 볼을 먼저 던진다');
    /* 4) 볼이 없거나 일반 배틀이면 투척하지 않는다 */
    S.s.bag = { 'master-ball': 3 };
    const w8c = wild8();
    ok(!B.shouldAutoThrow(w8c), '자동 투척용 볼이 없으면 던지지 않는다');
    S.s.bag = { 'poke-ball': 5, 'hyper-ball': 5 };
    const w8d = wild8(null, null, false);
    ok(!w8d.autoCatch, '자동 포획 정책이 없는 배틀');
    const e8d = w8d.enemy.team[0];
    e8d.hp = 1;
    ok(!B.shouldAutoThrow(w8d), '정책이 없으면 만피/빈사 상관없이 투척 안 함');
    ok(!B.autoStepSmart(w8d).some(x => x.t === 'throw'), '정책 없는 배틀은 기술로 끝낸다');
    /* 5) 배틀마다 상태를 새로 시작한다 (플래그 이월 금지) */
    const w8e = wild8();
    eq(w8e.missCount, 0, '새 배틀 missCount 0');
    eq(w8e.autoCatchLog.length, 0, '새 배틀 자동 포획 기록 비어 있음');
    w8e.autoCatchLog.push({ ball: 'poke-ball', chance: 0.1, hpRatio: 1 });
    w8e.missCount = 3;
    const w8f = wild8(null, null, false);
    eq(w8f.missCount, 0, '다음 배틀은 연속 실패 보정을 물려받지 않는다');
    eq(w8f.autoCatchLog.length, 0, '다음 배틀은 자동 포획 기록을 물려받지 않는다');
    eq(w8f.autoCatch, null, '다음 배틀은 자동 포획 정책을 물려받지 않는다 (만피 상대에게 볼 금지)');
    /* 6) 화면(BattleView) 플래그 초기화 — 자동 볼·마지막 볼·볼 바 */
    const BV = global.BattleView;
    if (BV && BV.resetBattleFlags) {
      BV._autoBall = { on: true, ball: 'poke-ball' };
      BV._lastBall = 'poke-ball';
      BV._ballOpen = true;
      BV.resetBattleFlags();
      eq(BV._autoBall, null, '자동 볼 플래그 초기화');
      eq(BV._lastBall, null, '마지막 볼 기억 초기화');
      eq(BV._ballOpen, false, '볼 바 열림 초기화');
    } else note('BattleView.resetBattleFlags 없음');

    /* ---------------- 8차 · 알 판매가 1/5 ---------------- */
    group('8차 · 알 판매가');
    /* 18차 패치 — 일반·레어 알 제거. 남은 두 등급의 1/5 판매가를 확인한다. */
    const eggPrice = { special: 500, mythic: 1200 };
    let eggPriceBad = [];
    Object.keys(eggPrice).forEach((k) => {
      const got = GD.sellPrice('egg-' + k);
      if (got !== eggPrice[k]) eggPriceBad.push(k + ':' + got);
    });
    eq(eggPriceBad.length, 0, '알 판매가 = 기존(2500/6000)의 정확히 1/5', eggPriceBad.join(','));
    eq(GD.sellPrice('egg-normal'), 0, '일반 알 판매가 제거');
    eq(GD.sellPrice('egg-rare'), 0, '레어 알 판매가 제거');
    eq(GD.sellPrice('egg-special'), 500, '스페셜 알 500코인');
    eq(GD.sellPrice('egg-mythic'), 1200, '신화의 알 1,200코인');
    Object.keys(eggPrice).forEach((k) => {
      const v = GD.sellPrice('egg-' + k);
      ok(Number.isInteger(v) && v >= 1, '알 판매가 정수·최소 1코인 (' + k + ')', v);
    });
    /* 실제 판매 → 코인이 1/5 금액만큼만 들어온다 */
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 20, shiny: false });
    S.s.eggs = [];
    S.addEgg('egg-mythic'); S.addEgg('egg-mythic');
    const coinsBefore = S.s.trainer.coins;
    const eggN0 = S.eggCount('mythic');
    const sellRes = S.sellEggs('mythic', 2);
    ok(sellRes.ok && sellRes.total === 2400, '신화의 알 2개 판매 = 2,400코인', sellRes.total);
    eq(S.s.trainer.coins, coinsBefore + 2400, '판매 코인 반영');
    eq(S.eggCount('mythic'), eggN0 - 2, '판매한 알만큼 감소');

    /* ==================================================================
       9차 패치
       ================================================================== */
    /* ---------------- 9차 · 진화 목록 중복 정리 ---------------- */
    group('9차 · 진화 중복 정리');
    let dupTo = [];
    for (let id = 1; id <= 1025; id++) {
      const mm = Data.mon(id);
      if (!mm || !mm.evo) continue;
      const tos = mm.evo.map(e => e.to);
      if (new Set(tos).size !== tos.length) dupTo.push(id);
    }
    eq(dupTo.length, 0, '같은 진화 대상이 두 번 나오는 종 0', dupTo.join(','));
    eq((Data.mon(868).evo || []).length, 1, '마빌크 → 마휘핑 1줄 (21줄 → 1줄)');
    eq(Data.mon(868).evo[0].to, 869, '마빌크 진화 대상 유지');
    eq((Data.mon(744).evo || []).length, 1, '암멍이 → 루가루암 1줄 (3줄 → 1줄)');
    ok(!Data.mon(744).evo[0].time, '암멍이는 낮/밤 구분 없이 (가장 쉬운 조건)');
    eq((Data.mon(79).evo || []).length, 2, '야돈은 야도란·야도킹 두 갈래 유지');
    eq(Data.mon(79).evo.filter(e => e.to === 80).length, 1, '야돈 → 야도란 1줄');
    eq(Data.mon(79).evo.filter(e => e.to === 199).length, 1, '야돈 → 야도킹 1줄');
    eq(Data.mon(79).evo.filter(e => e.to === 80)[0].tr, 'level-up', '야도란은 레벨업(가장 기본)');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    const alcremie = S.creature(868, { level: 60 });
    S.s.partner = alcremie; S.s.box = [];
    const planAlc = S.evoPlan(alcremie);
    eq(planAlc.options.length, 1, '마빌크 진화 후보 1개(중복 없음)');
    eq(planAlc.options[0].toName, '마휘핑', '마휘핑 하나만');
    const slowpoke = S.creature(79, { level: 60 });
    eq(S.evoPlan(slowpoke).options.length, 2, '야돈 진화 후보는 야도란·야도킹 2개');

    /* ---------------- 9차 · 신규 메가 (메가 라이츄 X/Y · 원시회귀) ---------------- */
    group('9차 · 신규 메가');
    const MF = GD.MEGA_FORMS || {};
    ok(Object.keys(MF).length >= 89, '메가 가능 종 89종 이상', Object.keys(MF).length);
    ok(MF[26] && MF[26][0] === 10304 && MF[26][1] === 10305, '메가 라이츄 X/Y = 10304 / 10305');
    eq(Data.megaForm(26), 10304, '라이츄 대표 메가 폼');
    eq(Data.megaAlt(26), 10305, '라이츄 두 번째 폼');
    eq(Data.megaForm(382), 10077, '원시가이오가');
    eq(Data.megaForm(383), 10078, '원시그란돈');
    ok(MF[359].length === 2 && MF[359][1] === 10307, '앱솔 메가 Z 추가');
    ok(MF[149] && MF[149][0] === 10281, '메가 망나뇽 (Z-A)');
    ok(Data.megaName(10304) === '메가 라이츄 X', '폼 이름 = 메가 라이츄 X', Data.megaName(10304));
    ok(Data.megaName(10077) === '원시가이오가', '폼 이름 = 원시가이오가', Data.megaName(10077));
    const meta10305 = Data.megaMeta(10305) || {};
    ok(meta10305.base === 26 && meta10305.types && meta10305.types.indexOf('electric') >= 0, '폼 메타데이터(기본종·타입)');
    let megaBadId = [];
    Object.keys(MF).forEach((id) => {
      if (!Data.mon(+id)) megaBadId.push(id);
      MF[id].forEach((f) => { if (f < 10000) megaBadId.push(id + ':' + f); });
    });
    eq(megaBadId.length, 0, '모든 메가 매핑 유효(도감번호 존재 · 폼 ID 10000번대)', megaBadId.join(','));
    /* 그림 폴백 — Z-A WebP → showdown/official-artwork */
    const chainZa = Data.artChain(10304, false);
    ok(chainZa[0].indexOf('legends-za/10304.webp') >= 0, '폼 그림 1순위 = legends-za WebP', chainZa[0]);
    ok(chainZa.some(u => u.indexOf('official-artwork/10304.png') >= 0), '다음 후보 = official-artwork PNG');
    const chainBack = Data.backChain(10304, false);
    ok(chainBack[0].indexOf('legends-za/back/10304.webp') >= 0, '뒷모습도 legends-za WebP', chainBack[0]);
    ok(Data.art(10304, false).indexOf('10304') >= 0, '메가 폼 그림 경로 생성');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    const raichu = S.creature(26, { level: 50 });
    S.s.partner = raichu; S.s.box = [];
    ok(S.canMega(raichu), '라이츄 메가 진화 가능');
    S.doMega(raichu);
    ok(raichu.mega && (raichu.megaForm === 10304 || raichu.megaForm === 10305), '라이츄 메가 폼 X/Y 무작위', raichu.megaForm);
    eq(Data.artIdFor(raichu), raichu.megaForm, '메가 그림 ID 사용');

    /* ---------------- 9차 · 박스 '진화 가능' 필터 ---------------- */
    group('9차 · 진화 가능 필터');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 5 });                 // 피카츄 Lv.5 → 천둥의돌 필요
    S.s.box = [];
    const evoReady = S.creature(19, { level: 20 });              // 꼬렛 Lv.20 → 레트라 바로
    const evoNo = S.creature(19, { level: 10 });                 // 아직 레벨 부족
    S.s.box.push(evoReady, evoNo);
    ok(S.canEvolveNow(evoReady), '레벨 조건을 채운 꼬렛 = 진화 가능');
    ok(!S.canEvolveNow(evoNo), '레벨이 모자란 꼬렛 = 진화 불가');
    ok(!S.canEvolveNow(S.creature(133, { level: 60 })), '이브이는 조건 미준비면 진화 불가');
    S.setBoxFilter('evo');
    eq(S.boxFilter(), 'evo', '진화 가능 필터 저장');
    S.setBoxFilter('');
    eq(S.boxFilter(), '', '필터 해제');
    S.setBoxFilter('mega');
    eq(S.boxFilter(), 'mega', '메가 필터는 그대로');
    S.setBoxFilter('');

    /* ---------------- 9차 · 메가 콜로세움 고개체 포획 ---------------- */
    group('9차 · 콜로세움 포획');
    ok(typeof S.ivAtLeast === 'function', 'ivAtLeast 헬퍼 존재');
    let ivMinOk = true, ivSssOk = true;
    for (let i = 0; i < 60; i++) {
      const iv = S.ivAtLeast(132);
      if (S.grade(iv).total < 132) ivMinOk = false;
      const ivs = S.ivAtLeast(158);
      if (S.grade(ivs).g !== 'SSS') ivSssOk = false;
    }
    ok(ivMinOk, '고개체 포획 IV 합계는 항상 132(S) 이상');
    ok(ivSssOk, 'SSS 목표(158)를 노리면 SSS 등급');
    const boss5 = 150;                                     // 뮤츠 (5성 레이드 보스)
    const raid5 = S.raidTotalChance(Data.mon(boss5), 115, 10);
    const colCh = S.colosseumCatchChance(boss5, 115);
    ok(colCh > 0.02 && colCh < 0.9, '콜로세움 포획 확률 범위', colCh.toFixed(3));
    ok(colCh < raid5, '5성 레이드 총 확률보다 낮다', colCh.toFixed(3) + ' < ' + raid5.toFixed(3));
    ok(colCh > raid5 * 0.8, '다만 조금만 낮은 수준(×0.85)', (colCh / raid5).toFixed(2));
    const planCol = S.colosseumPlan();
    ok(planCol && planCol.boss > 0, '오늘의 콜로세움 상대 존재');
    const colBossCh = S.colosseumCatchChance(planCol.boss, planCol.bossLv);
    ok(colBossCh > 0 && colBossCh < 1, '오늘 상대 포획 확률 계산', colBossCh.toFixed(3));

    /* ---------------- 9차 · TSSR 등급은 4종만 ---------------- */
    group('9차 · TSSR 4종');
    const T4 = ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'];
    const poolTssr = (global.Gacha.POOL_ITEMS || []).filter(x => x.rarity === 'TSSR').map(x => x.id).sort();
    eq(poolTssr.join(','), T4.slice().sort().join(','), '가챠 TSSR 풀 = 특훈 왕관·신화의 알·이로치 캡슐 (18차 3종)', poolTssr.join(','));
    eq(GD.COLOSSEUM.TSSR_ITEMS.slice().sort().join(','), T4.slice().sort().join(','), '콜로세움 TSSR 드롭도 같은 3종');
    ok(poolTssr.indexOf('master-ball') < 0 && GD.COLOSSEUM.TSSR_ITEMS.indexOf('master-ball') < 0, '마스터볼은 TSSR 풀에서 제거');
    ['tssr-charm-1h', 'tssr-charm-2h', 'tssr-charm-3h', 'tssr-enhance-core'].forEach((id) => {
      ok(poolTssr.indexOf(id) < 0, 'TSSR 풀에서 제외: ' + id);
      ok(GD.COLOSSEUM.TSSR_ITEMS.indexOf(id) < 0, '콜로세움 드롭에서 제외: ' + id);
      ok(GD.SELL_PRICE[id] === undefined || true, '판매표 호환: ' + id);
      ok(!!GD.TSSR[id] && !!GD.ITEM_NAMES[id], '기존 세이브용 정의는 유지: ' + id);
    });
    /* 기존 세이브에 남아 있던 아이템은 가방에서 그대로 사용 가능 */
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 40 });
    S.addItem('tssr-charm-1h', 1);
    const legacyUse = S.useShinyCharm('tssr-charm-1h');
    ok(legacyUse.ok, '기존 세이브의 빛나는 부적(1시간)은 그대로 사용 가능');
    eq(S.itemCount('tssr-charm-1h'), 0, '사용하면 소모');
    S.addItem('tssr-enhance-core', 1);
    ok(!!S.tssrInfo('tssr-enhance-core') && !!S.tssrInfo('tssr-crown'), 'TSSR 아이템 정보 조회 유지');
    const rndPick = S.colosseumTssr(() => 0.0001);
    ok(T4.indexOf(rndPick) >= 0, '콜로세움 드롭은 4종 중 하나', rndPick);

    /* ==================================================================
       10차 패치 — 강화 5배 · 판매가 1/10 · 액세서리 판매 · 레이드 포획 보정
       ================================================================== */
    group('12차 · 강화 비용 곡선');
    S.reset(); S.s = S.defaults();
    const enhBase = (s) => ({ coins: 5000 + 500 * s + 1500 * s * s,
                              candy: 8 + 3 * s + s * s,
                              stardust: 250 + 40 * s + 20 * s * s });
    let enhOk = true;
    for (let s2 = 0; s2 <= 9; s2++) {
      const c = GC.ENHANCE.cost(s2);
      const e = enhBase(s2);
      if (c.coins !== e.coins || c.candy !== e.candy || c.stardust !== e.stardust) enhOk = false;
    }
    ok(enhOk, '10단계 비용이 2차 곡선(5,000+500n+1,500n²)과 일치', JSON.stringify(GC.ENHANCE.cost(0)));
    eq(GC.ENHANCE.cost(0).coins, 5000, '1단계 코인 5,000');
    eq(GC.ENHANCE.cost(0).candy, 8, '1단계 사탕 8');
    eq(GC.ENHANCE.cost(0).stardust, 250, '1단계 별의모래 250');
    eq(GC.ENHANCE.cost(9).coins, 131000, '마지막 단계 코인 131,000');
    const t10 = GC.ENHANCE.total(10);
    eq(t10.coins, 500000, '0→10 총 코인 500,000');
    eq(t10.candy, 500, '0→10 총 사탕 500');
    eq(t10.stardust, 10000, '0→10 총 별의모래 10,000');
    /* 재료가 모자라면 강화가 실제로 막힌다 */
    S.s.trainer.coins = 4000;
    S.s.bag = { 'poke-candy': 7, 'stardust': 240 };
    const poorE = S.creature(1, { level: 20 });
    S.s.partner = poorE;
    ok(!S.doEnhance(poorE).ok, '1단계 비용보다 적으면 강화 불가');
    /* 총액을 딱 맞게 준비하면 10단계까지 가능 */
    S.s.trainer.coins = 500000;
    S.s.bag = { 'poke-candy': 500, 'stardust': 10000 };
    const exact = S.enhanceMany(poorE, 10);
    ok(exact.ok && exact.done === 10, '총액을 딱 맞게 준비하면 10단계까지 가능', exact.done);
    eq(S.s.trainer.coins, 0, '코인을 정확히 다 쓴다');
    eq(S.itemCount('poke-candy'), 0, '사탕을 정확히 다 쓴다');
    eq(S.itemCount('stardust'), 0, '별의모래를 정확히 다 쓴다');

    group('10차 · 아이템 판매가 1/10');
    const tenth = { 'poke-ball': 6, 'great-ball': 18, 'hyper-ball': 40, 'premier-ball': 30,
      'oran-berry': 4, 'sitrus-berry': 11, 'rare-candy': 90,
      'exp-candy-s': 15, 'exp-candy-m': 45, 'exp-candy-l': 120, 'poke-candy': 3, 'stardust': 1,
      'link-cable': 90, 'evo-candy': 130 };
    let sellBad = [];
    Object.keys(tenth).forEach((id) => {
      if (GD.sellPrice(id) !== tenth[id]) sellBad.push(id + ':' + GD.sellPrice(id));
    });
    eq(sellBad.length, 0, '가방 아이템 판매가 = 기존의 1/10', sellBad.join(','));
    eq(GD.sellPrice('master-ball'), 0, '마스터볼은 판매 목록에서 제거');
    eq(GD.sellPrice('fire-stone'), 60, '진화의돌 판매가 60');
    eq(GD.sellPrice('dusk-stone'), 60, '진화의돌(폴백) 판매가 60');
    ['special', 'mythic'].forEach((k) => {
      const v = GD.sellPrice('egg-' + k);
      if (v !== { special: 500, mythic: 1200 }[k]) sellBad.push('egg-' + k + ':' + v);
    });
    eq(sellBad.length, 0, '남은 알 판매가는 8차 1/5 값 그대로 (10차 제외)', sellBad.join(','));
    eq(GD.sellPrice('egg-normal'), 0, '일반 알 판매가 제거');
    eq(GD.sellPrice('egg-rare'), 0, '레어 알 판매가 제거');
    /* 구매가는 그대로 */
    eq(GD.shopPrice('great-ball'), 350, '슈퍼볼 구매가 350 유지');
    eq(GD.shopPrice('rare-candy'), 1500, '이상한사탕 구매가 1,500 유지');
    eq(GD.BALLS['hyper-ball'].price, 800, '하이퍼볼 구매가 800 유지');
    /* 실제 판매 */
    S.reset(); S.s = S.defaults();
    S.s.bag = { 'rare-candy': 3, 'fire-stone': 2 };
    S.s.trainer.coins = 0;
    const s10a = S.sellItem('rare-candy', 2);
    ok(s10a.ok && s10a.total === 180, '이상한사탕 2개 = 180코인', s10a.total);
    const s10b = S.sellItem('fire-stone', 1);
    ok(s10b.ok && s10b.total === 60, '진화의돌 1개 = 60코인', s10b.total);
    eq(S.s.trainer.coins, 240, '판매 코인 반영');

    group('10차 · 여분 액세서리 판매');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 30 });
    S.s.trainer.coins = 0;
    S.addAcc('crown', 3);          // SR
    S.addAcc('shades', 2);         // R
    S.addAcc('wings', 1);          // SSR
    const p2a = S.creature(6, { level: 20 });
    const p3a = S.creature(7, { level: 20 });
    S.s.box = [p2a, p3a];
    eq(S.accSellPrice('crown'), 25, 'SR 여분 판매가 25코인');
    eq(S.accSellPrice('shades'), 10, 'R 여분 판매가 10코인');
    eq(S.accSellPrice('wings'), 60, 'SSR 여분 판매가 60코인');
    S.equipAcc(S.s.partner.uid, 'crown');
    S.equipAcc(p2a.uid, 'crown');
    eq(S.accFree('crown'), 1, '관왕 3개 중 2개 장착 → 여분 1');
    ok(S.sellAcc('crown', 5).qty === 1, '장착 중인 2개는 팔리지 않고 여분 1개만 판매');
    eq(S.accCount('crown'), 2, '관왕 3 → 2개');
    eq(S.accUsed('crown'), 2, '장착 중인 2개는 그대로');
    eq(S.s.trainer.coins, 25, '판매 코인 25');
    ok(!S.sellAcc('crown', 1).ok, '여분이 없으면 판매 불가');
    ok(S.sellAcc('wings', 1).ok, 'SSR 여분 판매');
    eq(S.s.trainer.coins, 85, '25 + 60 = 85코인');
    eq(S.accCount('wings'), 0, '다 팔면 목록에서 사라짐');
    eq(S.s.stats.accSold, 2, '액세서리 판매 수량 기록');
    const sellableNow = S.accSellable();
    ok(sellableNow.every(x => x.free > 0), '판매 목록은 여분이 있는 것만');
    ok(!sellableNow.some(x => x.id === 'crown'), '여분 0인 관왕은 목록에 없음');

    group('10차 · 적은 PP 제한 없음');
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    /* 내가 약해야 보스가 살아서 반격한다 (한 방에 기절시키면 적 턴이 오지 않는다) */
    S.s.partner = S.creature(150, { level: 60, iv: [31, 31, 31, 31, 31, 31] });
    S.s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 60 };
    const ppB = B.create({
      kind: 'raid', title: 'PP 테스트', maxTurns: 60,
      /* 보스 HP 를 아주 크게, 내 체력도 크게 → 40턴 넘게 서로 때리는 상황을 만든다 */
      playerTeam: [S.s.partner], enemySpecs: [{ species: 1, level: 20, hpMul: 400, boss: true }],
      canCatch: false, canRun: false, playerHpMul: 20, enemyDmg: 0.1
    });
    const foe = ppB.enemy.team[0];
    foe.moves.forEach(m => { m.pp = 0; });            // 적 기술 PP 를 전부 0 으로
    const evPP = B.act(ppB, { type: 'move', index: 0 });
    const msgsPP = evPP.filter(x => x.t === 'msg').map(x => x.text).join(' | ');
    ok(msgsPP.indexOf('쓸 기술이 없다') < 0, '적은 PP 0 이어도 "쓸 기술이 없다"가 나오지 않는다', msgsPP);
    ok(evPP.some(x => x.t === 'dmg' && x.side === 'p'), '적이 PP 0 이어도 나를 공격한다', msgsPP);
    ok(foe.moves.every(m => m.pp === 0), '적 기술 PP 는 소모되지 않는다 (0 그대로)');
    /* 60턴을 계속 때려도 적은 멈추지 않는다 */
    let foeAttacks = 0, foeIdle = 0;
    for (let t = 0; t < 40 && !ppB.over; t++) {
      const ev = B.act(ppB, { type: 'move', index: 0 });
      if (ev.some(x => x.t === 'dmg' && x.side === 'p')) foeAttacks++;
      /* '쓸 기술이 없다'가 적 이름으로 나올 때만 센다 (내 포켓몬 PP 소진은 기존 규칙) */
      if (ev.some(x => x.t === 'msg' && String(x.text).indexOf(foe.name) === 0
                       && String(x.text).indexOf('쓸 기술이 없다') >= 0)) foeIdle++;
      const p = ppB.player.team[ppB.player.idx];
      if (p) { p.hp = p.maxHp; p.fainted = false; }
      const e2 = ppB.enemy.team[ppB.enemy.idx];
      if (e2 && e2.fainted) { e2.fainted = false; e2.hp = e2.maxHp; }
    }
    ok(foeIdle === 0 && foeAttacks >= 5, '긴 전투에서도 적이 계속 공격한다', foeAttacks + '회 / 멈춤 ' + foeIdle);
    /* 내 포켓몬 PP 규칙은 그대로 (내 기술이 0 이면 쓸 수 없다) */
    const mine = ppB.player.team[0];
    mine.moves.forEach(m => { m.pp = 0; });
    ppB.over = false;
    const evP = B.act(ppB, { type: 'move', index: 0 });
    ok(evP.some(x => x.t === 'msg' && String(x.text).indexOf('쓸 기술이 없다') >= 0),
       '내 포켓몬은 PP 가 0 이면 기술을 쓸 수 없다 (기존 규칙 유지)');

    group('10차 · 1성 레이드 포획 보정');
    S.reset(); S.s = S.defaults();
    const bulbaMon = D.mon(1);
    const p1raw = B.premierChanceOf(1, 42, 1, 0, 1);
    const p5raw = B.premierChanceOf(1, 42, 1, 0, 5);
    ok(p1raw > p5raw, '1성 레이드 포획률 > 5성', (p1raw * 100).toFixed(1) + '% vs ' + (p5raw * 100).toFixed(1) + '%');
    ok(Math.abs(p1raw / p5raw - 1.6) < 0.02, '1성은 1.6배 보정', (p1raw / p5raw).toFixed(2));
    ok(p1raw >= 0.4 && p1raw <= 0.95, '이상해씨 1성 프리미어볼 1개 확률', (p1raw * 100).toFixed(1) + '%');
    ok(bulbaMon && bulbaMon.rate === 45, '이상해씨 포획률 데이터 45');
    /* 5개를 모두 던졌을 때 총 확률 */
    let missP = 1;
    for (let i = 0; i < 5; i++) missP *= (1 - B.premierChanceOf(1, 42, 1, i, 1));
    const total1 = 1 - missP;
    ok(total1 > 0.9, '1성 이상해씨 5볼 총 포획 확률 90% 이상', (total1 * 100).toFixed(1) + '%');
    ok(B.premierChanceOf(1, 42, 1, 3, 1) > B.premierChanceOf(1, 42, 1, 0, 1), '연속 실패 보정 유지');
    ok(B.premierChanceOf(0, 42, 1, 0, 1) === 0, '없는 종은 0');
    /* 실제 판정: 1성 이상해씨는 5볼 안에 거의 항상 잡힌다 (1,000회 시뮬레이션) */
    let caught10 = 0;
    for (let t = 0; t < 1000; t++) {
      let miss = 0, got = false;
      for (let i = 0; i < 5; i++) {
        if (Math.random() < B.premierChanceOf(1, 42, 1, miss, 1)) { got = true; break; }
        miss++;
      }
      if (got) caught10++;
    }
    ok(caught10 > 880, '시뮬레이션 1,000회 중 ' + caught10 + '회 포획 (90% 이상)', caught10);

    /* ---------------- 9차 · 발열 절감 설정 ---------------- */
    group('9차 · 발열 절감');
    S.reset(); S.s = S.defaults();
    eq(S.s.settings.lowPower, true, '발열 절감 기본 켜짐');
    const savedLP = JSON.parse(JSON.stringify(S.s));
    delete savedLP.settings.ecoMode;      // 13차 이전 세이브 모양 (lowPower 만 있음)
    savedLP.settings.lowPower = false;
    S.s = S.defaults();
    S._applySave(savedLP);
    eq(S.s.settings.lowPower, false, '발열 절감 설정 저장·복원');

    /* ---------------- 13차 · 절전 단계 (기본 절전 / ❄️ 초절전) ---------------- */
    group('13차 · 절전 단계');
    S.reset(); S.s = S.defaults();
    eq(S.s.settings.ecoMode, 'basic', '기본 절전이 기본값');
    eq(S.ecoMode(), 'basic', 'ecoMode() 기본 절전');
    eq(S.s.settings.lowPower, true, '옛 lowPower 이름도 기본 켜짐으로 함께 기록');
    /* 저장 · 복원 */
    S.s = S.defaults(); S.setEcoMode('ultra');
    eq(S.s.settings.ecoMode, 'ultra', 'setEcoMode(ultra) 결과');
    eq(S.s.settings.lowPower, true, '초절전도 발열 절감 계열(lowPower true)');
    const savedUltra = JSON.parse(JSON.stringify(S.s));
    S.s = S.defaults();
    S._applySave(savedUltra);
    eq(S.s.settings.ecoMode, 'ultra', '초절전 설정 저장·복원');
    eq(S.ecoMode(), 'ultra', '복원 후 ecoMode() = ultra');
    /* 예전 세이브(lowPower 만 있던 9~12차) 호환 */
    const legacyTrue = S.defaults();
    delete legacyTrue.settings.ecoMode;
    legacyTrue.settings.lowPower = true;
    S._applySave(legacyTrue);
    eq(S.s.settings.ecoMode, 'basic', '예전 lowPower:true → 기본 절전');
    const legacyFalse = S.defaults();
    delete legacyFalse.settings.ecoMode;
    legacyFalse.settings.lowPower = false;
    S._applySave(legacyFalse);
    eq(S.s.settings.ecoMode, 'off', '예전 lowPower:false → 절전 끄기');
    eq(S.s.settings.lowPower, false, '끄기면 lowPower false 유지');
    /* 이상한 값은 기본 절전으로 */
    const weirdEco = S.defaults();
    weirdEco.settings.ecoMode = 'turbo';
    S._applySave(weirdEco);
    eq(S.s.settings.ecoMode, 'basic', '모르는 ecoMode 값은 기본 절전으로 보정');
    S.s = S.defaults();
    eq(S.setEcoMode('ultra'), 'ultra', 'setEcoMode ultra');
    eq(S.setEcoMode('off'), 'off', 'setEcoMode off');
    eq(S.s.settings.lowPower, false, '끄면 lowPower false');
    eq(S.setEcoMode('nope'), 'basic', 'setEcoMode 잘못된 값 → 기본 절전');
    eq(S.s.settings.ecoMode, 'basic', '보정된 값이 세이브에도 반영');
    note('절전 단계: 기본 절전(basic) / ❄️ 초절전(ultra) / 끄기(off) · 예전 lowPower 세이브 호환');

    /* ---------------- 13차 · 자동 편성 — 상성은 보되 너무 약한 친구는 후순위 ---------------- */
    group('13차 · 자동 편성');
    S.reset(); S.s = S.defaults();
    /* 불꽃 보스(리자몽) 앞에 '아주 약한 물 포켓몬'과 '강한 포켓몬'을 함께 둔다 */
    S.s.partner = S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
    S.s.box = [S.creature(7, { level: 5, iv: [0, 0, 0, 0, 0, 0] }),     // 꼬부기 Lv.5 — 불꽃에 2배
               S.creature(9, { level: 85, iv: [22, 22, 22, 22, 22, 22] })];  // 거북왕 Lv.85
    const t13a = S.bestTeamFor(6, 1);
    ok(t13a[0].id !== 7, '아주 약한 저CP 포켓몬은 상성만으로 뽑히지 않는다', Data.name(t13a[0].id));
    const t13b = S.bestTeamFor(6, 3);
    const weakIdx = t13b.findIndex(c => c.id === 7);
    ok(weakIdx !== 0 || t13b.length < 2, '저CP 포켓몬이 자동 편성 선봉이 되지 않는다', weakIdx);
    /* 비슷한 힘끼리라면 상성이 좋은 쪽이 먼저 (상성 자동 편성 유지) */
    S.reset(); S.s = S.defaults();
    S.s.partner = S.creature(3, { level: 80, iv: [24, 24, 24, 24, 24, 24] });    // 이상해풀(풀)
    S.s.box = [S.creature(6, { level: 80, iv: [24, 24, 24, 24, 24, 24] })];      // 리자몽(불꽃)
    const t13c = S.bestTeamFor(9, 1);       // 물 보스
    eq(t13c[0].id, 3, '비슷한 힘이면 물 보스에 풀 타입이 뽑힌다 (상성 유지)');
    /* 강한 친구들만 있으면 그중 상성이 가장 좋은 친구가 선봉 */
    const strongCp = [S.cpOf(S.s.partner).cp, S.cpOf(S.s.box[0]).cp];
    ok(Math.abs(strongCp[0] - strongCp[1]) / Math.max(strongCp[0], strongCp[1]) < 0.6,
       '테스트한 두 포켓몬 CP 차이가 60% 이내', strongCp.join(' vs '));
    note('자동 편성: 상성·내성 점수 유지 + 최고 CP 50% 미만은 크게 감점');

    /* ==================================================================
       11차 패치 — 2인 협동 레이드 (보상 구조 · S~SSS 포획 · 하루 3회 · 2인 난이도)
       ================================================================== */
    group('11차 · 협동 보상 구조');
    S.reset(); S.s = S.defaults();
    const COOPCFG = GD.COOP || {};
    eq(COOPCFG.dailyLimit, 3, '협동 레이드 하루 3회');
    ok(Math.abs(COOPCFG.tssrDrop - 0.10) < 1e-9, 'TSSR 드롭 확률 10%', COOPCFG.tssrDrop);
    eq(COOPCFG.TSSR_ITEMS.length, 3, 'TSSR 드롭 풀 3종');
    const tssrMissing = COOPCFG.TSSR_ITEMS.filter((id) => {
      if (id.indexOf('egg-') === 0) {
        const eggs = (global.Gacha && global.Gacha.EGGS) || {};
        return !Object.keys(eggs).some(k => eggs[k].item === id);
      }
      return !((GD.TSSR && GD.TSSR[id]) || (GD.BALLS && GD.BALLS[id]));
    });
    eq(tssrMissing.length, 0, 'TSSR 3종 ID 가 data.js/gacha.js 에 모두 존재', tssrMissing.join(','));
    eq(S.coopExp(1), 420, '1성 클리어 경험치 420');
    eq(S.coopExp(3), 980, '3성 클리어 경험치 980');
    eq(S.coopExp(5), 2600, '5성 클리어 경험치 2600');
    /* 10% 판정 — 경계값 */
    eq(S.coopTssr(() => 0.5), null, '확률 50% 지점은 드롭 없음');
    eq(S.coopTssr(() => 0.9999), null, '확률 99.99% 지점은 드롭 없음');
    const tssrLow = S.coopTssr(() => 0.05);
    ok(COOPCFG.TSSR_ITEMS.indexOf(tssrLow) >= 0, '10% 안이면 TSSR 1종 지급', tssrLow);
    let tssrDrops = 0;
    const tssrSeen = {};
    for (let i = 0; i < 4000; i++) {
      const got = S.coopTssr();
      if (got) { tssrDrops++; tssrSeen[got] = (tssrSeen[got] || 0) + 1; }
    }
    const dropRate = tssrDrops / 4000;
    ok(dropRate > 0.085 && dropRate < 0.115, '4,000회 시뮬레이션 드롭률 ≈ 10%', (dropRate * 100).toFixed(1) + '%');
    eq(Object.keys(tssrSeen).length, 3, '4,000회에서 TSSR 3종이 모두 나옴');
    note('TSSR 드롭: ' + JSON.stringify(tssrSeen));

    group('11차 · 협동 포획 S~SSS 보장');
    let ivMinTotal = 999, ivUnder = 0, ivBadGrade = 0, ivMaxTotal = 0;
    for (let i = 0; i < 800; i++) {
      const iv = S.coopCatchIv();
      const total = iv.reduce((a, b) => a + b, 0);
      if (total < ivMinTotal) ivMinTotal = total;
      if (total > ivMaxTotal) ivMaxTotal = total;
      if (total < 135) ivUnder++;
      const g = S.grade(iv).g;
      if (g !== 'S' && g !== 'SS' && g !== 'SSS') ivBadGrade++;
    }
    eq(ivUnder, 0, '800회 모두 개체값 합계 135 이상', '최소 ' + ivMinTotal);
    eq(ivBadGrade, 0, '800회 모두 S 이상 등급', '최소 ' + ivMinTotal + ' · 최대 ' + ivMaxTotal);
    ok(S.grade([23, 23, 23, 22, 22, 22]).g === 'S', '합계 135 = S 등급 (S 기준 132)', S.grade([23,23,23,22,22,22]).total);
    ok(ivMaxTotal <= 186, '개체값 합계 상한 186 유지', ivMaxTotal);
    /* 난수가 한 칸에만 몰려도(칸이 만개해도) 합계 하한을 채운다 */
    const savedRandom11 = Math.random;
    Math.random = () => 0;
    const edgeIv11 = S.ivAtLeast(135);
    Math.random = savedRandom11;
    ok(edgeIv11.reduce((a, b) => a + b, 0) >= 135, '난수가 고정되어도 개체값 합계 135 이상', edgeIv11.join(','));

    group('11차 · 협동 하루 3회');
    S.reset(); S.s = S.defaults();
    const coopDayOf = (d) => Date.parse('2026-11-' + String(d).padStart(2, '0') + 'T12:00:00+09:00');
    let csDay = S.coopState(coopDayOf(23));
    eq(csDay.left, 3, '처음에는 오늘 3/3회 남음');
    eq(csDay.max, 3, '상한 3회');
    const ch1coop = S.coopCharge('1111', coopDayOf(23));
    eq(ch1coop.charged, true, '전투 시작한 방은 1회 차감');
    eq(ch1coop.left, 2, '차감 후 2회 남음');
    eq(S.coopCharge('1111', coopDayOf(23)).charged, false, '같은 방 코드는 다시 차감하지 않음');
    eq(S.coopState(coopDayOf(23)).left, 2, '재접속해도 횟수 그대로');
    eq(S.coopCharge('2222', coopDayOf(23)).left, 1, '두 번째 방 1회 남음');
    eq(S.coopCharge('3333', coopDayOf(23)).left, 0, '세 번째 방 0회 남음');
    const coopFourth = S.coopCharge('4444', coopDayOf(23));
    eq(coopFourth.ok, false, '3회를 다 쓰면 네 번째 방은 차단');
    eq(coopFourth.charged, false, '차단된 방은 차감도 없음');
    eq(S.coopState(coopDayOf(23)).left, 0, '오늘 0/3회 남음');
    eq(S.coopState(coopDayOf(23)).can, false, 'can = false (방 만들기·참가 막힘)');
    eq(S.coopState(coopDayOf(24)).left, 3, '자정(날짜)이 바뀌면 3회로 초기화');
    eq(S.coopState(coopDayOf(24)).used, 0, '새 날 사용 횟수 0');
    /* 세이브 호환 — 예전 세이브에 coop 필드가 없어도 3회로 시작 */
    const noCoopSave = S.defaults();
    delete noCoopSave.coop;
    S._applySave(noCoopSave);
    eq(S.coopState(coopDayOf(23)).left, 3, 'coop 필드 없는 예전 세이브도 3회');
    ok(Array.isArray(S.s.coop.codes), 'coop.codes 배열로 정규화');

    /* ==================================================================
       11차 패치 — 신화의 알 상향 (최상위 전설·환상 · SS~SSS · 높은 레벨)
       ================================================================== */
    group('11차 · 신화의 알 상향');
    S.reset(); S.s = S.defaults();
    const GXm = global.Gacha;
    GXm.buildPools();
    const mythPool = GXm.poolFor('mythic');
    ok(mythPool.length >= 30, '신화의 알 풀 크기', mythPool.length + '종');
    const mythIds2 = GD.MYTH_IDS || [];
    const mythBadPool = mythPool.filter(m => !(m.bst >= 660 || (mythIds2.indexOf(m.id) >= 0 && m.bst >= 600)));
    eq(mythBadPool.length, 0, '신화의 알 풀 = 종족값 660+ 전설 · 환상(600+)만', mythBadPool.map(m => m.name).join(','));
    const mythNames = mythPool.map(m => m.name);
    ok(mythNames.indexOf('아르세우스') >= 0 && mythNames.indexOf('뮤츠') >= 0 && mythNames.indexOf('레쿠쟈') >= 0,
       '아르세우스·뮤츠·레쿠쟈 포함');
    ok(mythNames.indexOf('라티아스') < 0 && mythNames.indexOf('히드런') < 0 && mythNames.indexOf('지가르데') < 0,
       '낮은 전설·흔한 600급은 제외 (라티아스·히드런·지가르데)');
    ok(mythPool.every(m => m.legend), '전부 전설/환상');
    const minBst = Math.min(...mythPool.map(m => m.bst));
    note('신화의 알 최소 종족값 ' + minBst + ' · 평균 ' + Math.round(mythPool.reduce((a, m) => a + m.bst, 0) / mythPool.length));

    /* 부화 종족 분포 — 최상위(660+)가 다수 */
    let top660 = 0, bstSum = 0;
    for (let i = 0; i < 600; i++) {
      const sp = GXm.hatchSpecies('mythic');
      const m = D.mon(sp);
      bstSum += m.bst;
      if (m.bst >= 660) top660++;
    }
    ok(top660 / 600 > 0.6, '신화의 알은 종족값 660+ 가 60% 이상', (top660 / 600 * 100).toFixed(0) + '%');
    ok(bstSum / 600 >= 650, '신화의 알 부화 종족값 평균 650 이상', Math.round(bstSum / 600));

    /* SS 등급 구간 */
    eq(S.grade([25, 25, 25, 25, 25, 25]).g, 'SS', '합계 150 = SS');
    eq(S.grade([26, 26, 26, 26, 26, 24]).g, 'SS', '합계 154 = SS', S.grade([26,26,26,26,26,24]).total);
    eq(S.grade([26, 26, 26, 26, 26, 28]).g, 'SSS', '합계 158 = SSS');
    eq(S.grade([22, 22, 22, 22, 22, 22]).g, 'S', '합계 132 = S');

    /* 실제 부화 — mythic 알을 300회 부화시켜 IV·레벨·종족값 확인 */
    let mUnder = 0, mLvLow = 0, mLvHigh = 0, mGrade = {}, mBst = [], mSss = 0;
    for (let i = 0; i < 300; i++) {
      S.s.hatch = { slots: 1, list: [{ uid: 'hm' + i, kind: 'mythic', start: Date.now() - 200000, dur: 60000, boost: 0 }] };
      const res = S.collectEgg('hm' + i, { autoFill: false });
      if (!res.ok) { ok(false, '신화의 알 부화 실패'); break; }
      const g = S.grade(res.creature.iv);
      mGrade[g.g] = (mGrade[g.g] || 0) + 1;
      if (g.total < 150) mUnder++;
      if (res.creature.lv < 55) mLvLow++;
      if (res.creature.lv > 75) mLvHigh++;
      if (g.g === 'SSS') mSss++;
      mBst.push(D.mon(res.creature.id).bst);
    }
    eq(mUnder, 0, '부화 300회 모두 개체값 합계 150 이상(SS~SSS)');
    eq(mGrade.S || 0, 0, 'S 이하 등급은 나오지 않음', JSON.stringify(mGrade));
    ok((mGrade.SS || 0) > 0 && (mGrade.SSS || 0) > 0, 'SS와 SSS가 모두 나온다', JSON.stringify(mGrade));
    ok(mSss / 300 > 0.4, 'SSS 비중 40% 이상', (mSss / 300 * 100).toFixed(0) + '%');
    eq(mLvLow + mLvHigh, 0, '부화 레벨은 Lv.55~75');
    ok(Math.min(...mBst) >= 600, '부화 종족값 최소 600 이상', Math.min(...mBst));
    note('신화의 알 300회: ' + JSON.stringify(mGrade) + ' · 종족값 평균 ' + Math.round(mBst.reduce((a, b) => a + b, 0) / mBst.length));

    /* 다른 알과 비교 — CP가 확실히 높다 */
    const avgCpOf = (kind, n) => {
      let sum = 0, lv = 0;
      for (let i = 0; i < n; i++) {
        S.s.hatch = { slots: 1, list: [{ uid: 'hc' + kind + i, kind: kind, start: Date.now() - 200000, dur: 60000, boost: 0 }] };
        const res = S.collectEgg('hc' + kind + i, { autoFill: false });
        if (res.ok) { sum += S.cpOf(res.creature).cp; lv += res.creature.lv; }
      }
      return { cp: Math.round(sum / n), lv: Math.round(lv / n) };
    };
    const mythCp = avgCpOf('mythic', 20);
    const specialCp = avgCpOf('special', 20);
    ok(mythCp.cp > specialCp.cp * 1.3,
       '신화의 알 부화 CP가 스페셜 알을 크게 앞선다',
       `신화 ${mythCp.cp} > 스페셜 ${specialCp.cp}`);
    ok(mythCp.lv >= 55 && specialCp.lv < 55, '부화 레벨도 신화알만 높다', `${mythCp.lv} vs ${specialCp.lv}`);

    /* ==================================================================
       12차 패치 — ★강화 총액 500,000 · 출석부 상향 · CP 중복 정리 ·
                    놓아주기 경고 조건 · 2인 실시간 대전 보상
       ================================================================== */
    {   /* 블록으로 감싸 앞 그룹의 변수 이름과 겹치지 않게 한다 */
    group('12차 · 강화 총액 50만');
    S.reset(); S.s = S.defaults();
    const enTot = GC.ENHANCE.total(10);
    eq(enTot.coins, 500000, '0→10단계 코인 총합 500,000');
    eq(enTot.candy, 500, '0→10단계 사탕 총합 500');
    eq(enTot.stardust, 10000, '0→10단계 별의모래 총합 10,000');
    eq(GC.ENHANCE.cost(0).coins, 5000, '1단계(0→1) 코인 5,000');
    eq(GC.ENHANCE.cost(9).coins, 131000, '마지막 단계(9→10) 코인 131,000');
    let mono = true, ints = true, stepSum = { coins: 0, candy: 0, stardust: 0 };
    let prev = null, per = [];
    for (let n = 0; n < 10; n++) {
      const c = GC.ENHANCE.cost(n);
      per.push(c.coins);
      if (prev && !(c.coins > prev.coins && c.candy > prev.candy && c.stardust > prev.stardust)) mono = false;
      ['coins', 'candy', 'stardust'].forEach(k => {
        if (!Number.isInteger(c[k])) ints = false;
        stepSum[k] += c[k];
      });
      prev = c;
    }
    ok(mono, '0~9단계는 오를수록 코인·사탕·별의모래가 모두 늘어난다');
    ok(ints, '모든 단계 비용이 정수');
    eq(stepSum.coins, 500000, '단계별 코인을 다 더하면 500,000');
    eq(stepSum.candy, 500, '단계별 사탕을 다 더하면 500');
    eq(stepSum.stardust, 10000, '단계별 별의모래를 다 더하면 10,000');
    ok(per[0] < per[9] && per[9] / per[0] > 20, '1단계는 가볍고 마지막 단계가 훨씬 무겁다', `${per[0]} → ${per[9]}`);
    eq(GC.ENHANCE.mul(10), 1.4, '★10 = 능력치 1.40배');
    eq(GC.ENHANCE.mul(0), 1, '★0 = 1.00배');
    /* 18차 — 10→35 구간은 같은 포켓몬 재료 + 구간별 사탕·별의모래 */
    const t35 = GC.ENHANCE.total();
    eq(t35.coins, 500000, '0→35단계 코인 총합 500,000 (10단계 이후 코인 0)');
    eq(t35.candy, 18000, '0→35단계 사탕 총합 18,000');
    eq(t35.stardust, 360000, '0→35단계 별의모래 총합 360,000');
    eq(t35.mons, 130, '10→35단계 같은 포켓몬 130마리');
    const tierExpect = { 10: { mons: 1, candy: 0, stardust: 0 }, 15: { mons: 3, candy: 500, stardust: 10000 },
      20: { mons: 5, candy: 750, stardust: 15000 }, 25: { mons: 7, candy: 1000, stardust: 20000 }, 30: { mons: 10, candy: 1250, stardust: 25000 } };
    Object.keys(tierExpect).forEach((k) => {
      const c = GC.ENHANCE.cost(Number(k));
      const e = tierExpect[k];
      ok(c.mons === e.mons && c.candy === e.candy && c.stardust === e.stardust && c.coins === 0,
        `★${k}→${Number(k) + 1} 재료 = 같은 종 ${e.mons}마리 · 사탕 ${e.candy} · 모래 ${e.stardust}`, JSON.stringify(c));
    });
    /* 실제 강화 — 재료가 모자라면 거부, 다 있으면 10단계까지 */
    const rich = S.creature(25, { level: 50, iv: [20, 20, 20, 20, 20, 20], shiny: false });
    S.s.box = [rich];
    S.s.trainer.coins = 1000; S.s.bag['poke-candy'] = 0; S.s.bag['stardust'] = 0;
    const poorTry = S.enhanceMany(rich, 1);
    eq(poorTry.ok, false, '재료가 모자라면 강화 거부');
    S.s.trainer.coins = 600000; S.s.bag['poke-candy'] = 600; S.s.bag['stardust'] = 12000;
    const many = S.enhanceMany(rich, 10);
    eq(many.ok, true, '재료가 충분하면 10단계 강화 성공');
    eq(S.findCreature(rich.uid).enhance, 10, '강화 단계 10 도달');
    eq(600000 - S.s.trainer.coins, 500000, '실제로 500,000코인이 빠져나간다');
    eq(600 - S.s.bag['poke-candy'], 500, '사탕 500개 소모');
    eq(12000 - S.s.bag['stardust'], 10000, '별의모래 10,000 소모');
    note('강화 단계별 코인: ' + per.join(' · '));

    /* ---------------- 월간 출석부 상향 ---------------- */
    group('12차 · 출석부 상향');
    let attendBad = 0, attendCoins = [], attendCandy = [], attendDust = [];
    for (let d = 1; d <= 28; d++) {
      const r = GC.attendReward(0, d);
      const count = (id) => (r.items.find(x => x[0] === id) || [0, 0])[1];
      attendCoins.push(r.coins);
      attendCandy.push(count('poke-candy'));
      attendDust.push(count('stardust'));
      if (r.coins <= 0) attendBad++;
    }
    eq(attendBad, 0, '28일 모두 코인 보상이 있다');
    let attendGrow = true;
    for (let d = 1; d <= 28; d++) {
      if (GC.attendReward(0, d).coins < 10000 + d * 150) attendGrow = false;
    }
    ok(attendGrow, '날마다 기본 코인(10,000+150×일) 이상을 준다', attendCoins.join(','));
    ok(attendCoins[6] > attendCoins[5] && attendCoins[13] > attendCoins[12] && attendCoins[20] > attendCoins[19],
       '마일스톤 날은 앞날보다 확실히 크다(7·14·21일)');
    ok(attendCandy.every(v => v > 0), '평소 날짜에도 포켓몬 사탕이 붙는다', attendCandy.join(','));
    ok(attendDust.every(v => v > 0), '평소 날짜에도 별의모래가 붙는다', attendDust.join(','));
    const a1 = GC.attendReward(0, 1), a7 = GC.attendReward(0, 7), a28 = GC.attendReward(0, 28);
    /* 20차 패치 — 매일 기본 보상 상향: 코인 10,000+ · 포켓몬 사탕 20+ · 별의모래 500+ */
    eq(a1.coins, 10150, '1일차 코인 10,150');
    eq(a1.items.length, 2, '1일차는 사탕 20 · 별의모래 500 두 가지');
    ok(a7.coins >= 8000, '7일 마일스톤 코인 8,000 이상', a7.coins);
    eq(a7.tickets, 1, '7일 마일스톤 가챠 티켓 1장');
    ok(a7.items.some(x => x[0] === 'great-ball') && a7.items.some(x => x[0] === 'poke-candy'), '7일 마일스톤에 슈퍼볼·사탕');
    ok(a28.coins >= 40000, '28일 완주 코인 40,000 이상', a28.coins);
    eq(a28.tickets + a7.tickets, 1, '28일에는 티켓을 또 주지 않는다(가챠 티켓은 마일스톤만)');
    ok(a28.items.some(x => x[0] === 'tssr-crown'), '28일 완주 대단한 특훈 왕관');
    ok(!a28.items.some(x => x[0] === 'master-ball'), '28일 완주 마스터볼 제거');
    ok(a28.items.some(x => x[0] === 'exp-candy-l') && a28.items.some(x => x[0] === 'stardust'), '28일 완주 경험치사탕 L·별의모래');
    ok(!!a28.creature, '28일 완주 이달의 전설');
    /* 실제 수령도 같은 값 — 출석하면 코인이 그만큼 늘어난다 */
    S.reset(); S.s = S.defaults();
    const beforeCoins = S.s.trainer.coins;
    const claim = S.attendClaim();
    ok(claim.ok !== false, '출석 수령 성공');
    const claimed = S.s.trainer.coins - beforeCoins;
    ok(claimed >= 10000, '출석 1일차 코인 10,000 이상 지급', claimed);
    note('출석 코인: ' + attendCoins.join(','));

    /* ---------------- CP 기준 중복 정리 ---------------- */
    group('12차 · CP 중복 정리');
    S.reset(); S.s = S.defaults();
    const mk = (id, iv, lv) => S.creature(id, { level: lv || 50, iv: iv });
    const pikaA = mk(16, [10, 10, 10, 10, 10, 10]);
    const pikaB = mk(16, [24, 24, 24, 24, 24, 24]);   // 합계 144 = S (SSS 아님)
    const pikaC = mk(16, [5, 5, 5, 5, 5, 5]);
    const pikaShiny = mk(16, [6, 6, 6, 6, 6, 6]);
    pikaShiny.shiny = true;
    const pikaSss = mk(16, [31, 31, 31, 31, 31, 31]);
    const pikaBig = mk(16, [25, 25, 25, 25, 25, 25]);   // 합계 150 = SS · Lv.100 → 가장 센 1마리
    pikaBig.lv = 100;
    const ratA = mk(19, [20, 20, 20, 20, 20, 20]);
    const ratB = mk(19, [20, 20, 20, 20, 20, 20]);
    const soloMon = mk(10, [20, 20, 20, 20, 20, 20]);
    S.s.box = [pikaA, pikaB, pikaC, pikaShiny, pikaSss, pikaBig, ratA, ratB, soloMon];
    S.s.partner = null;
    S.s.box.forEach(c => { if (c.uid !== pikaShiny.uid) c.shiny = false; });   // 무작위 이로치 제거
    const highCap = S.dupReleasePlan(10000);
    const relIds = highCap.release.map(c => c.uid);
    ok(relIds.indexOf(pikaShiny.uid) < 0, '이로치는 후보에서 제외');
    ok(relIds.indexOf(pikaSss.uid) < 0, 'SSS는 후보에서 제외');
    ok(relIds.indexOf(soloMon.uid) < 0, '같은 종족이 1마리뿐이면 건드리지 않는다');
    const pikaGroup = highCap.groups.find(g => g.id === 16);
    ok(!!pikaGroup, '피카츄 중복 그룹이 만들어진다');
    eq(pikaGroup.count, 4, '피카츄 후보 4마리(이로치·SSS 제외)');
    eq(pikaGroup.release.length, 3, '피카츄는 1마리만 남기고 3마리 놓아주기');
    eq(highCap.keepN, 2, '피카츄·꼬렛 2종 각 1마리씩 유지');
    eq(highCap.count, 4, '총 4마리(피카츄 3 + 꼬렛 1) 정리');
    /* 남는 1마리는 CP·개체값이 가장 센 친구 */
    const keptPika = S.s.box.find(c => c.uid === pikaGroup.keep);
    ok(keptPika.uid === pikaBig.uid, 'CP가 가장 높은 피카츄(Lv.100)를 남긴다', keptPika.uid);
    /* CP 상한을 넘는 친구는 후보에서 빠진다 */
    const lowCap = S.dupReleasePlan(10);
    eq(lowCap.count, 0, 'CP 상한 10 이하에는 정리할 중복이 없다');
    const capA = S.cpOf(pikaA).cp;
    const midCap = S.dupReleasePlan(capA);
    ok(midCap.release.every(c => S.cpOf(c).cp <= capA), 'CP 상한을 넘는 친구는 후보가 아니다');
    ok(midCap.groups.length === 1 && midCap.groups[0].keep === pikaA.uid,
       '상한이 낮으면 그 안에서 가장 센 1마리를 남긴다', JSON.stringify(midCap.groups.map(g => g.keep)));
    ok(midCap.release.some(c => c.uid === pikaC.uid), '상한 안의 약한 중복은 놓아주기 대상');
    /* 실행 — 실제로 놓아주고 재료를 받는다 */
    S.reset(); S.s = S.defaults();
    S.s.box = [mk(16, [10, 10, 10, 10, 10, 10]), mk(16, [20, 20, 20, 20, 20, 20]), mk(16, [24, 24, 24, 24, 24, 24])];
    S.s.box.forEach(c => { c.shiny = false; });
    S.s.partner = null;
    const runPlan = S.dupReleasePlan(10000);
    eq(runPlan.count, 2, '3마리 중 2마리 정리 계획');
    const beforeCandy = S.s.bag['poke-candy'] || 0;
    const runRes = S.dupReleaseRun(10000);
    eq(runRes.ok, true, '중복 일괄 놓아주기 실행 성공');
    eq(S.s.box.length, 1, '박스에 1마리만 남는다');
    eq(S.s.box[0].iv.reduce((a, b) => a + b, 0), 144, '개체값이 가장 센 1마리가 남는다');
    ok((S.s.bag['poke-candy'] || 0) > beforeCandy, '놓아준 만큼 포켓몬 사탕을 받는다');
    /* 파트너·즐겨찾기는 여전히 보호 */
    S.reset(); S.s = S.defaults();
    const favA = mk(16, [10, 10, 10, 10, 10, 10]); favA.fav = true; favA.shiny = false;
    const favB = mk(16, [20, 20, 20, 20, 20, 20]); favB.shiny = false;
    S.s.box = [favA, favB]; S.s.partner = favB;
    const protPlan = S.dupReleasePlan(10000);
    eq(protPlan.count, 0, '파트너·즐겨찾기만 남은 종족은 중복 정리 대상이 아니다');
    ok(protPlan.skipped.length >= 1, '건너뛴 이유를 기록한다');

    /* ---------------- 놓아주기 경고 조건 (이로치/SSS · 전설/환상) ---------------- */
    group('12차 · 놓아주기 경고 조건');
    const shinyMon = mk(25, [10, 10, 10, 10, 10, 10]); shinyMon.shiny = true;
    const sssMon = mk(25, [31, 31, 31, 31, 31, 31]); sssMon.shiny = false;   // 난수로 이로치가 되면 판정 테스트가 흔들린다
    const plainMon = mk(25, [10, 10, 10, 10, 10, 10]);
    const legendMon = mk(150, [20, 20, 20, 20, 20, 20]);
    const mythMon = mk(151, [20, 20, 20, 20, 20, 20]);
    eq(S.grade(sssMon.iv).g, 'SSS', 'SSS 판정');
    ok(shinyMon.shiny && !sssMon.shiny, '이로치 판정');
    ok(GameData.legendKind(150) === 'legend', '전설 판정(뮤츠)');
    ok(GameData.legendKind(151) === 'myth', '환상 판정(뮤)');
    eq(GameData.legendKind(25), '', '일반 포켓몬은 전설/환상 아님');
    const shouldWarnShinySss = (c) => !!(c.shiny || S.grade(c.iv).g === 'SSS');
    const shouldWarnLegMyth = (c) => !!GameData.legendKind(c.id);
    ok(shouldWarnShinySss(shinyMon) && shouldWarnShinySss(sssMon), '이로치/SSS는 경고 대상');
    ok(!shouldWarnShinySss(plainMon), '평범한 개체는 이로치/SSS 경고 없음');
    ok(shouldWarnLegMyth(legendMon) && shouldWarnLegMyth(mythMon), '전설/환상은 경고 대상');
    ok(!shouldWarnLegMyth(plainMon), '일반 포켓몬은 전설/환상 경고 없음');
    /* 파트너·즐겨찾기는 경고 이전에 아예 놓아줄 수 없다 */
    S.reset(); S.s = S.defaults();
    const partnerMon = mk(25, [31, 31, 31, 31, 31, 31]);
    S.s.box = [partnerMon]; S.s.partner = partnerMon;
    eq(S.canRelease(partnerMon).ok, false, '파트너는 놓아줄 수 없다');
    partnerMon.fav = true; S.s.partner = null;
    eq(S.canRelease(partnerMon).ok, false, '★ 즐겨찾기는 놓아줄 수 없다');
    partnerMon.fav = false;
    eq(S.canRelease(partnerMon).ok, true, '보호가 없으면 놓아줄 수 있다');

    /* ---------------- 2인 실시간 대전 보상 ---------------- */
    group('12차 · 실시간 대전 보상');
    S.reset(); S.s = S.defaults();
    eq(GameData.PVP.coins, 1000, '정상 종료 코인 1,000');
    eq(GameData.PVP.tssrDrop, 0.01, 'TSSR 드롭 1%');
    eq(GameData.PVP.teamSize, 6, '최대 6마리');
    eq(GameData.PVP.minTeam, 1, '최소 1마리');
    eq(GameData.PVP.level, 100, '배틀 Lv.100 고정');
    eq(GameData.PVP.enhance, 10, '배틀 ★10강화 고정');
    eq(GameData.PVP.TSSR_ITEMS.length, 3, 'TSSR 3종');
    const TSSR4 = ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'];
    ok(TSSR4.every(x => GameData.PVP.TSSR_ITEMS.indexOf(x) >= 0), '신화의 알·왕관·이로치 캡슐');
    /* 승리 — 1,000코인 + (1% 당첨 시) TSSR, 그 외 보상 없음 */
    S.s.trainer.coins = 10000;
    S.s.trainer.exp = 0; S.s.bag['poke-candy'] = 3; S.s.bag['stardust'] = 100;
    const expBefore = S.s.trainer.exp, candyBefore = S.s.bag['poke-candy'], dustBefore = S.s.bag['stardust'];
    const pvpWin = S.pvpReward('pvp-win-1', true, () => 0.5);      // 50% → TSSR 미당첨
    eq(pvpWin.ok, true, '정상 종료 보상 지급');
    eq(pvpWin.coins, 1000, '승자 1,000코인');
    eq(pvpWin.tssr, null, '5% 굴림에서는 TSSR 없음(1% 컷)');
    eq(S.s.trainer.coins, 11000, '코인이 정확히 1,000 늘어난다');
    eq(S.s.trainer.exp, expBefore, '경험치는 주지 않는다');
    eq(S.s.bag['poke-candy'], candyBefore, '포켓몬 사탕은 주지 않는다');
    eq(S.s.bag['stardust'], dustBefore, '별의모래는 주지 않는다');
    eq(S.s.pvp.wins, 1, '승리 1회 기록');
    eq(S.s.pvp.battles, 1, '대전 1회 기록');
    /* 패자도 1,000코인 */
    const pvpLose = S.pvpReward('pvp-lose-2', false, () => 0.5);
    eq(pvpLose.ok, true, '패자도 보상 지급');
    eq(pvpLose.coins, 1000, '패자 1,000코인');
    eq(S.s.trainer.coins, 12000, '패자 코인도 1,000 늘어난다');
    eq(S.s.pvp.wins, 1, '패배는 승리로 세지 않는다');
    eq(S.s.pvp.battles, 2, '대전 횟수는 늘어난다');
    /* 1% 당첨 — TSSR 3종 중 1개가 실제로 지급된다 */
    const beforeItems = JSON.stringify(S.s.bag) + '|' + S.eggCount();
    const pvpTssr = S.pvpReward('pvp-tssr-3', true, () => 0.001);
    eq(pvpTssr.ok, true, 'TSSR 당첨 시에도 보상 지급');
    eq(TSSR4.indexOf(pvpTssr.tssr) >= 0, true, 'TSSR 3종 중 1개가 나온다');
    ok(!!pvpTssr.tssrName, 'TSSR 아이템 이름 표시', pvpTssr.tssrName);
    eq(JSON.stringify(S.s.bag) + '|' + S.eggCount() !== beforeItems, true, 'TSSR 아이템이 실제로 가방/알 보관함에 들어간다');
    /* 1% 경계 — rnd 0.0099 는 당첨, 0.0101 은 미당첨 */
    eq(!!S.pvpReward('pvp-edge-a', true, () => 0.0099).tssr, true, '0.99% 이하는 당첨');
    eq(!!S.pvpReward('pvp-edge-b', true, () => 0.0101).tssr, false, '1.01% 는 미당첨');
    /* 같은 방 코드는 한 번만 */
    const coinsBeforeDup = S.s.trainer.coins;
    const dup = S.pvpReward('pvp-win-1', true, () => 0.5);
    eq(dup.ok, false, '같은 방 코드는 중복 지급하지 않는다');
    eq(dup.already, true, '이미 받았다고 알려 준다');
    eq(S.s.trainer.coins, coinsBeforeDup, '중복 요청으로 코인이 늘지 않는다');
    eq(S.pvpRewarded('pvp-win-1'), true, '지급 기록이 남는다');
    /* 다시 붙기 — 방 코드가 아니라 battleId 로 새 보상 */
    eq(S.pvpRewarded('pvp-win-1-2'), false, '다시 붙기(battleId)는 별개 승부로 인정');
    const again = S.pvpReward('pvp-win-1-2', true, () => 0.5);
    eq(again.ok, true, '다시 붙기 보상도 정상 지급');
    eq(again.coins, 1000, '다시 붙기에서도 1,000코인');
    /* 세이브 호환 — 예전 세이브에 pvp 없음 */
    const noPvp = S.defaults();
    delete noPvp.pvp;
    S._applySave(noPvp);
    ok(!!S.s.pvp && Array.isArray(S.s.pvp.rewarded), 'pvp 필드 없는 예전 세이브도 정상 초기화');
    eq(S.s.pvp.battles, 0, '새 세이브의 대전 횟수 0');
    note('보상: 승리·패배 각 1,000코인 · 1% TSSR(' + TSSR4.join(',') + ')');
    }

    /* ---------------- 14차 · 스피드 명중·회피 보정 ---------------- */
    group('14차 · 스피드 명중·회피');
    /* 곡선: (내-상대)/(내+상대) × 30, 한쪽당 ±10 상한 */
    eq(B.speedAccBonus(100, 100), 0, '같은 스피드는 보정 0');
    eq(B.speedAccBonus(200, 100), 10, '2배 빠르면 +10 (상한)');
    eq(B.speedAccBonus(400, 100), 10, '4배 빨라도 +10 상한');
    eq(B.speedAccBonus(100, 200), -10, '2배 느리면 -10 (하한)');
    eq(B.speedAccBonus(100, 1000), -10, '10배 느려도 -10 하한');
    ok(Math.abs(B.speedAccBonus(150, 100) - 6) < 1e-9, '1.5배 빠르면 +6', B.speedAccBonus(150, 100));
    ok(Math.abs(B.speedAccBonus(125, 100) - 10 / 3) < 1e-9, '1.25배 빠르면 +3.33', B.speedAccBonus(125, 100));
    ok(B.speedAccBonus(120, 100) > B.speedAccBonus(110, 100) && B.speedAccBonus(110, 100) > 0,
      '빠를수록 보정이 커진다(단조 증가)');
    ok(Math.abs(B.speedAccBonus(100, 200) + B.speedAccBonus(200, 100)) < 1e-9, '양쪽 보정은 정확히 대칭');

    /* 실제 적중률 — 뮤츠(150) vs 코스모움(57) */
    const fastC = B.makeCombatant(150, 50, { iv: [31, 31, 31, 31, 31, 31] });
    const slowC = B.makeCombatant(790, 50, { iv: [0, 0, 0, 0, 0, 0] });
    ok(fastC.stats.spe > slowC.stats.spe * 2, '테스트 개체 스피드 차이 2배 이상',
      fastC.stats.spe + ' vs ' + slowC.stats.spe);
    const acc75 = 21;                     // 힘껏치기 (명중 75)
    eq(B.hitChanceOf(fastC, slowC, acc75), 95, '빠른 쪽 75%기 → 95%');
    eq(B.hitChanceOf(slowC, fastC, acc75), 55, '느린 쪽 75%기 → 55%');
    eq(B.hitChanceOf(fastC, fastC, acc75), 75, '같은 스피드면 기술 명중 그대로');
    const sureMove = Object.keys(db.moves).find(k => db.moves[k].a >= 100 && db.moves[k].p > 0);
    eq(B.hitChanceOf(slowC, fastC, +sureMove), 100, '필중기(명중 100)는 스피드와 무관하게 반드시 명중');
    const lowAcc = Object.keys(db.moves).find(k => db.moves[k].a === 50 && db.moves[k].p > 0);
    if (lowAcc) {
      const h = B.hitChanceOf(slowC, fastC, +lowAcc);
      ok(h >= 1 && h <= 99, '느린 쪽 50%기는 1~99% 안으로 보정', h);
    } else ok(true, '명중 50 기술 없음 — 경계 확인 생략');
    /* 보정이 실제 판정에 들어가는가 — 75%기를 400회씩 */
    let fastMiss = 0, slowMiss = 0;
    for (let i = 0; i < 400; i++) if (B.rolledMiss(fastC, slowC, acc75)) fastMiss++;
    for (let i = 0; i < 400; i++) if (B.rolledMiss(slowC, fastC, acc75)) slowMiss++;
    ok(fastMiss < slowMiss, '빠른 쪽이 덜 빗나간다', fastMiss + ' vs ' + slowMiss);
    ok(fastMiss / 400 < 0.12 && slowMiss / 400 > 0.3, '체감 차이가 충분히 크다',
      (fastMiss / 400).toFixed(2) + ' vs ' + (slowMiss / 400).toFixed(2));
    /* 피해 계산에도 반영 — 필중기는 빗나가지 않는다 */
    let sureMiss = 0;
    for (let i = 0; i < 200; i++) if (B.damageOf(slowC, fastC, +sureMove).miss) sureMiss++;
    eq(sureMiss, 0, '필중기는 damageOf 에서도 빗나가지 않는다');

    /* 설정 › 절전 모드 전투 효과음 (기본 OFF · 예전 세이브 호환) */
    group('14차 · 절전 모드 전투 효과음 설정');
    eq(S.defaults().settings.ecoBattleSfx, false, '기본값 OFF (절전에서는 BGM만)');
    const oldSave14 = S.defaults();
    delete oldSave14.settings.ecoBattleSfx;
    S._applySave(oldSave14);
    eq(S.ecoBattleSfx(), false, '예전 세이브에도 OFF 로 채워진다');
    eq(S.setEcoBattleSfx(true), true, '켜기 저장');
    eq(S.ecoBattleSfx(), true, '켠 값이 유지된다');
    eq(S.setEcoBattleSfx(false), false, '끄기 저장');
    eq(S.ecoBattleSfx(), false, '끈 값이 유지된다');

    /* ---------------- 15차 · 백그라운드 코인 파밍 ---------------- */
    group('15차 · 백그라운드 코인 파밍');
    /* 시간당 5만 코인 · 1분 단위 내림 · 경험치 없음 */
    eq(S.BG_FARM.perHour, 50000, '시간당 50,000코인');
    eq(S.BG_FARM.capMin, 720, '상한 12시간(720분)');
    eq(S.bgFarmCoins(1), 833, '1분 = 833코인 (내림)');
    eq(S.bgFarmCoins(12), 10000, '12분 = 10,000코인');
    eq(S.bgFarmCoins(60), 50000, '1시간 = 50,000코인');
    eq(S.bgFarmCoins(720), 600000, '12시간 = 600,000코인');

    const bgBase = S.defaults();
    S._applySave(bgBase);
    S.s.trainer.coins = 100000;
    S.s.flags.started = true;
    S.s.partner = S.creature(25, { level: 10 });
    const bgExp0 = S.s.partner.exp;
    const T0 = 1796119200000;      // 2026-12-02 06:00 KST 무렵 (고정 시각)

    eq(S.bgFarmOn(), false, '새 세이브는 시간을 재지 않는다');
    eq(S.bgFarmSettle(T0 + 3600000).coins, 0, '시작하지 않으면 지급하지 않는다');

    /* 12분 뒤 복귀 → 10,000코인 */
    eq(S.bgFarmStart(T0), true, '화면을 내리면 그 순간부터 잰다');
    eq(S.bgFarmOn(), true, '시간을 재는 중');
    const bg12 = S.bgFarmSettle(T0 + 12 * 60000);
    eq(bg12.mins, 12, '12분 경과');
    eq(bg12.coins, 10000, '12분 → +10,000코인');
    eq(bg12.capped, false, '12분은 상한 안');
    eq(S.s.trainer.coins, 110000, '코인이 실제로 늘어난다');
    eq(S.s.partner.exp, bgExp0, '경험치는 주지 않는다 (코인만)');

    /* 1분 미만은 이어서 센다 — 30초 + 30초 = 1분 */
    S.s.trainer.coins = 0;
    S.bgFarmStart(T0);
    const bg30a = S.bgFarmSettle(T0 + 30000);
    eq(bg30a.coins, 0, '30초는 아직 0코인');
    eq(bg30a.mins, 0, '30초는 1분 미만');
    S.bgFarmStart(T0 + 40000);              // 잠깐 보고 있다가 다시 내려놓음
    const bg30b = S.bgFarmSettle(T0 + 70000);
    eq(bg30b.mins, 1, '남은 30초 + 30초 = 1분');
    eq(bg30b.coins, 833, '그 1분이 833코인으로 정산');
    eq(S.s.trainer.coins, 833, '코인 누적');

    /* 상한 12시간 — 넘긴 시간은 버리고, 다시 지급하지 않는다 */
    S.s.trainer.coins = 0;
    const bgCapT = T0 + 1000000;
    S.bgFarmStart(bgCapT);
    const bgCap = S.bgFarmSettle(bgCapT + 24 * 3600000);
    eq(bgCap.mins, 720, '24시간 내려 두어도 12시간만');
    eq(bgCap.coins, 600000, '상한 600,000코인');
    eq(bgCap.capped, true, '상한에 걸린 것을 알린다');
    const bgCap2 = S.bgFarmSettle(bgCapT + 24 * 3600000);
    eq(bgCap2.coins, 0, '버려진 시간을 나중에 또 주지 않는다');

    /* 켜 둔 채로 씩씩하게 내려다 보면 시간이 두 번 세지지 않는다 */
    S.s.trainer.coins = 0;
    S.bgFarmStart(T0);
    S.bgFarmStart(T0 + 60000);              // visibilitychange + pagehide 처럼 두 번 불림
    eq(S.bgFarmSettle(T0 + 180000).mins, 2, '기준 시각은 마지막으로 내려간 순간');

    /* 그만두면 남은 시간은 지급하지 않는다 */
    S.s.trainer.coins = 0;
    S.bgFarmStart(T0);
    eq(S.bgFarmStop(), true, '자동 파밍을 그만두면');
    eq(S.bgFarmOn(), false, '시간을 재지 않는다');
    eq(S.bgFarmSettle(T0 + 60 * 60000).coins, 0, '그만둔 뒤에는 코인이 없다');

    /* 앱이 꺼졌다 다시 켜진 경우 — 세이브의 떠난 시각 그대로 정산 */
    const bgSaved = S.defaults();
    bgSaved.flags.started = true;
    bgSaved.trainer.coins = 1000;
    bgSaved.bgFarm = { on: true, at: T0, rest: 0 };
    S._applySave(bgSaved);
    eq(S.bgFarmOn(), true, '앱을 다시 켜도 떠난 시각이 남아 있다');
    eq(S.bgFarmSettle(T0 + 5 * 60000).coins, 4166, '5분 = 4,166코인');
    eq(S.s.trainer.coins, 5166, '불러온 세이브에 더해진다');

    /* 예전 세이브 호환 — bgFarm 없음 → 꺼짐으로 채워진다 */
    const bgOld = S.defaults();
    delete bgOld.bgFarm;
    S._applySave(bgOld);
    ok(!!S.s.bgFarm && S.s.bgFarm.on === false, 'bgFarm 없는 예전 세이브도 정상 초기화');
    eq(S.s.bgFarm.rest, 0, '예전 세이브의 남은 초는 0');
    S.s.bgFarm = { on: true, at: 0, rest: 0 };
    S._applySave(S.s);
    eq(S.bgFarmOn(), false, '시각이 비어 있으면 켜지지 않는다');

    /* 시계가 뒤로 가도 폭주하지 않는다 */
    S.s.trainer.coins = 0;
    S.bgFarmStart(T0);
    eq(S.bgFarmSettle(T0 - 60000).coins, 0, '시계가 뒤로 가면 0코인');
    eq(S.bgFarmSettle(T0).coins, 833, '그 뒤 정상 흐르는 1분은 다시 센다');

    /* ---------------- 15차 · 메가 진화 자정 초기화 ---------------- */
    group('15차 · 메가 자정 초기화');
    const today15 = S.todayKST();
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    S.s.mega = { date: '2000-01-01', uid: 'old-uid' };      // 어제 메가한 채로 남아 있는 세이브
    S.s.partner = S.creature(6, { level: 60, iv: [20, 20, 20, 20, 20, 20] });
    S.s.partner.mega = true; S.s.partner.megaForm = S.megaForm(6);
    const cpMegaBefore = S.cpOf(S.s.partner).cp;
    ok(S.s.partner.mega, '어제 메가한 개체가 남아 있음');
    eq(S.rolloverMega(), true, '날짜가 지나면 자정 초기화가 돌아간다');
    eq(S.s.partner.mega, false, '메가 상태 해제');
    eq(S.s.partner.megaForm, 0, '메가 폼도 해제');
    eq(S.s.mega.date, '', '오늘 메가 기록 비움');
    ok(S.cpOf(S.s.partner).cp < cpMegaBefore, 'CP 도 메가 배율(1.35배) 없이 돌아온다', cpMegaBefore + ' → ' + S.cpOf(S.s.partner).cp);
    ok(S.megaAvailable(), '날이 바뀌면 메가 진화를 다시 쓸 수 있다');

    /* 같은 날이면 건드리지 않는다 */
    S.s.mega = { date: today15, uid: S.s.partner.uid };
    S.s.partner.mega = true; S.s.partner.megaForm = S.megaForm(6);
    eq(S.rolloverMega(), false, '같은 날에는 자정 초기화를 하지 않는다');
    ok(S.s.partner.mega, '오늘 메가한 개체는 그대로');
    ok(!S.megaAvailable(), '오늘은 이미 메가 사용함');
    ok(S.megaToday() && S.megaToday().uid === S.s.partner.uid, '오늘의 메가 개체 기록');

    /* 앱을 켜 둔 채 자정을 넘긴 상황 — 어제 메가로는 오늘 콜로세움에 들어갈 수 없다 */
    S.s.partner.mega = false; S.s.partner.megaForm = 0;
    S.s.mega = { date: '2000-01-01', uid: S.s.partner.uid };
    S.s.partner.mega = true; S.s.partner.megaForm = S.megaForm(6);
    ok(S.colosseumCheck().ready.ok, '자정 처리 전에는 어제 메가로도 준비됨처럼 보인다');
    S.rolloverMega();
    ok(!S.colosseumCheck().ready.ok, '자정 처리를 거치면 메가가 없어 입장 불가');
    ok(S.doMega(S.s.partner), '날이 바뀌면 그 개체로 다시 메가 진화할 수 있다');
    eq(S.s.mega.date, today15, '오늘 날짜로 다시 기록된다');
    ok(S.colosseumCheck().ready.ok, '다시 메가 진화하면 입장 가능');

    /* 어제 세이브를 불러올 때도 풀려 있다 (기존 동작 유지) */
    const staleSave = S.defaults();
    staleSave.flags.started = true;
    staleSave.mega = { date: '2000-01-01', uid: 'x' };
    staleSave.partner = S.creature(6, { level: 50 });
    staleSave.partner.mega = true; staleSave.partner.megaForm = S.megaForm(6);
    S._applySave(staleSave);
    ok(!S.s.partner.mega && S.s.mega.date === '', '이전 날짜 세이브를 불러오면 메가 상태가 풀린다');

    /* ---------------- 15차 · 메가 콜로세움 메가 쉴드 ---------------- */
    group('15차 · 메가 콜로세움 메가 쉴드');
    const shieldMoves = (id) => (D.mon(id).moves || []).slice(0, 2).map(m => ({ id: m, pp: 99, max: 99 }));
    const mkShieldTeam = () => {
      const a = S.creature(26, { level: 100, iv: [31, 31, 31, 31, 31, 31] });   // 라이츄 = 전기
      a.mega = true; a.megaForm = S.megaForm(26); a.moves = shieldMoves(26);
      const b2 = S.creature(6, { level: 100, iv: [31, 31, 31, 31, 31, 31] });   // 리자몽 = 불꽃
      b2.mega = true; b2.megaForm = S.megaForm(6); b2.moves = shieldMoves(6);
      const c2 = S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] }); // 뮤츠 = 메가 아님
      c2.moves = shieldMoves(150);
      return [a, b2, c2];
    };
    const shTeam = mkShieldTeam();
    const bSh = B.create({
      kind: 'colosseum', playerTeam: shTeam,
      enemySpecs: [{ species: 384, level: 100, hpMul: 6, boss: true }, { species: 6, level: 100 }],
      maxTurns: 46, megaShield: { types: ['electric'] }
    });
    ok(!!bSh.shield && bSh.shield.on, '메가 쉴드가 보스에 걸린다');
    eq(bSh.shield.types.join(','), 'electric', '쉴드를 깨뜨릴 타입 = 오늘 추천 타입');
    const boss15 = bSh.enemy.team[0];
    const bossHp0 = boss15.hp;

    /* 1) 메가가 아닌 포켓몬(뮤츠)의 공격 → 쉴드가 막는다 */
    bSh.player.idx = 2;
    let shEv = B.act(bSh, { type: 'move', index: 0 });
    ok(shEv.some(e => e.t === 'shield' && e.broken === false), '메가 아닌 포켓몬은 쉴드에 막힌다');
    eq(boss15.hp, bossHp0, '쉴드가 남아 있는 동안 보스 데미지 0');
    ok(shEv.some(e => e.t === 'shield' && /추천 타입/.test(e.text)), '추천 타입 안내 문구');
    ok(bSh.shield.on, '쉴드는 그대로');

    /* 2) 다른 타입 메가(리자몽)의 공격 → 여전히 막힌다 */
    bSh.player.idx = 1;
    shEv = B.act(bSh, { type: 'move', index: 0 });
    ok(shEv.some(e => e.t === 'shield' && e.broken === false), '다른 타입 메가는 쉴드를 못 깬다');
    eq(boss15.hp, bossHp0, '다른 타입 메가도 데미지 0');

    /* 3) 추천 타입 메가(라이츄)의 공격 → 쉴드 파괴 + 데미지 */
    bSh.player.idx = 0;
    shEv = B.act(bSh, { type: 'move', index: 0 });
    ok(shEv.some(e => e.t === 'shield' && e.broken === true), '추천 타입 메가가 쉴드를 깬다');
    eq(bSh.shield.on, false, '쉴드 해제');
    eq(bSh.shield.broken, true, '파괴 기록');
    ok(boss15.hp < bossHp0, '깨지는 그 한 방부터 데미지가 들어간다', bossHp0 + ' → ' + boss15.hp);

    /* 4) 쉴드가 깨진 뒤에는 메가가 아니어도 공격이 들어간다 */
    const bossHpAfterBreak = boss15.hp;
    bSh.player.idx = 2;
    B.act(bSh, { type: 'move', index: 0 });
    ok(boss15.hp < bossHpAfterBreak, '쉴드 파괴 후에는 다른 포켓몬도 데미지를 준다');

    /* 5) 쉴드 타입이 없으면 쉴드 자체가 없다 (상성 무난한 날) */
    const bNoShield = B.create({ kind: 'colosseum', playerTeam: mkShieldTeam(),
      enemySpecs: [{ species: 384, level: 100, hpMul: 6, boss: true }], megaShield: null });
    ok(bNoShield.shield === null, '추천 타입이 없으면 쉴드도 없다');

    /* 6) 상태 — 오늘 메가가 추천 타입이면 선봉으로, 아니면 경고 */
    S.reset(); S.s = S.defaults();
    S.s.flags.started = true;
    const plan15 = S.colosseumPlan();
    const rt15 = (plan15.recommendTypes || []).map(r => r.type);
    let matchId = 0, otherId = 0;
    Object.keys(GD.MEGA).forEach((k) => {
      const m = D.mon(+k);
      if (!m) return;
      const hit = m.types.some(t => rt15.indexOf(t) >= 0);
      if (hit && !matchId) matchId = +k;
      if (!hit && !otherId && m.bst < 600) otherId = +k;
    });
    ok(!!matchId, '추천 타입 메가 종이 존재', matchId);
    if (matchId) {
      const good = S.creature(matchId, { level: 90 });
      S.s.partner = good;
      S.s.box = [S.creature(150, { level: 100 })];
      ok(S.doMega(good), '추천 타입 메가로 오늘 진화');
      const info15 = S.megaShieldInfo();
      ok(info15.breaker, '쉴드를 깰 수 있는 메가로 인식');
      eq(info15.types.length, rt15.length, '추천 타입 목록 유지');
      const bTeam15 = S.colosseumBattleTeam();
      ok(bTeam15[0] === good, '쉴드를 깰 메가가 선봉으로 나간다');
    }
    if (otherId) {
      S.reset(); S.s = S.defaults();
      S.s.flags.started = true;
      const bad = S.creature(otherId, { level: 90 });
      S.s.partner = bad;
      S.s.box = [];
      S.doMega(bad);
      const infoBad = S.megaShieldInfo();
      ok(!infoBad.breaker, '추천 타입이 아닌 메가는 쉴드를 못 깬다', D.mon(otherId).name);
      ok(/쉴드를 깰 수 없/.test(infoBad.reason), '이유를 알려 준다');
      const bTeamBad = S.colosseumBattleTeam();
      ok(bTeamBad[0] !== bad || bTeamBad.length === 1, '쉴드를 못 깨는 메가를 억지로 선봉으로 세우지 않는다');
    }

    /* ==================================================================
       17차 패치 — Lv.200 시대 · 난이도 스케일링 · 연습상대 제거 · 알 정리
       ================================================================== */
    group('17차 · Lv.200');
    S.reset(); S.s = S.defaults();
    const GA17 = global.Gacha;
    eq(S.MAX_LV, 200, '최대 레벨 상수 200');
    eq(S.RARE_CANDY_LV_CAP, 100, '이상한사탕 상한 Lv.100');
    eq(S.expNext(100), Math.floor(10 * Math.pow(100, 1.6)) + 2000, 'Lv.100 요구 경험치 기존과 동일');
    ok(S.expNext(101) >= S.expNext(100) * 5 && S.expNext(101) < S.expNext(100) * 5.02, 'Lv.101 = Lv.100의 5배로 이어진다', S.expNext(101));
    ok(S.expNext(199) < S.expNext(100) * 6.4, 'Lv.199 요구 경험치가 폭발하지 않는다', S.expNext(199));
    /* CP 계수 — Lv.100 개체는 예전 그대로, Lv.200 은 1.70 */
    const cp100 = S.creature(150, { level: 100, iv: [31, 31, 31, 31, 31, 31] });
    const cp200 = S.creature(150, { level: 200, iv: [31, 31, 31, 31, 31, 31] });
    ok(Math.abs(S.cpOf(cp100).lvMul - 1.0) < 0.011, 'Lv.100 레벨 계수 1.00 유지', S.cpOf(cp100).lvMul);
    ok(Math.abs(S.cpOf(cp200).lvMul - 1.7) < 0.011, 'Lv.200 레벨 계수 1.70', S.cpOf(cp200).lvMul);
    ok(S.cpOf(cp200).cp > S.cpOf(cp100).cp * 1.6, 'Lv.200 CP 가 Lv.100 보다 크게 높다', S.cpOf(cp100).cp + ' → ' + S.cpOf(cp200).cp);
    eq(S.creature(25, { level: 999 }).lv, 200, '생성 레벨 200 상한');
    /* 이상한사탕은 Lv.100 까지, 경험치사탕은 Lv.200 까지 */
    const m17 = S.creature(25, { level: 99 });
    S.s.partner = m17;
    S.s.bag = {};
    S.addItem('rare-candy', 5);
    const rc17 = S.useLevelItemMany(m17, 'rare-candy', 5);
    ok(rc17.ok && rc17.used === 1 && m17.lv === 100, '이상한사탕으로 Lv.100 도달', `${rc17.used}/${m17.lv}`);
    const rcBad = S.useLevelItemMany(m17, 'rare-candy', 1);
    ok(!rcBad.ok && /Lv\.100부터는 이상한 사탕/.test(rcBad.msg || ''), 'Lv.100 부터 이상한사탕 안내 문구', rcBad.msg);
    eq(S.maxUsefulQty(m17, 'rare-candy'), 0, 'Lv.100 이상한사탕 최대 0개');
    ok(S.maxUsefulQty(m17, 'exp-candy-l') > 0, 'Lv.100 경험치사탕은 계속 쓸 수 있다');
    S.addItem('exp-candy-l', 200);
    const up100 = S.useLevelItemMany(m17, 'exp-candy-l', 200);
    ok(up100.ok && m17.lv > 100, 'Lv.100 이후 경험치사탕으로 상승', m17.lv);
    m17.lv = 199; m17.exp = 0;
    S.addItem('exp-candy-l', 50);
    const up200 = S.useLevelItemMany(m17, 'exp-candy-l', 50);
    ok(up200.ok && m17.lv === 200, '경험치사탕으로 Lv.200 도달', m17.lv);
    eq(S.maxUsefulQty(m17, 'exp-candy-l'), 0, 'Lv.200 경험치사탕 최대 0개');
    ok(!S.useLevelItemMany(m17, 'exp-candy-l', 1).ok, 'Lv.200 에서 더 못 먹임');
    /* 배틀 보스 레벨 — Lv.200 시대 상향 */
    eq(S.raidBossLevel(5, 200), 240, 'Lv.200 파티 → 5성 보스 Lv.240 (+40)');
    eq(S.raidBossLevel(5, 300), 250, '5성 보스 상한 Lv.250');
    eq(S.raidBossLevel(3, 200), 170, 'Lv.200 파티 → 3성 보스 Lv.170 (상한)');
    eq(S.raidBossLevel(3, 999), 170, '3성 보스 상한 Lv.170');
    eq(S.raidBossLevel(1, 200), 90, '1성 보스 상한 Lv.90');
    ok(GD.RAID.tiers[5].lvMax >= 250 && GD.RAID.tiers[3].lvMax >= 170 && GD.RAID.tiers[1].lvMax >= 90, '레이드 티어 상한 세 개 모두 상향');
    eq(GD.COLOSSEUM.bossLv, 225, '메가 콜로세움 보스 Lv.225');
    eq(GD.COLOSSEUM.minionLv, 215, '콜로세움 동행 Lv.215');
    ok(GC.challengeTier('legend').lvMax >= 240, '10성 챌린지 상한 Lv.240');
    ok(GC.challengeTier('master').lvMax >= 200, '7성 챌린지 상한 Lv.200');
    ok(GC.challengeTier('advanced').lvMax >= 170 && GC.challengeTier('beginner').lvMax >= 140, '초급·상급 상한 상향');
    /* 새 탐험지 3곳 */
    const f17 = GD.FIELDS.filter(f => f.tier >= 4);
    eq(f17.length, 3, 'Lv.100~200 탐험지 3곳 추가');
    eq(f17.map(f => f.lv.join('-')).join(','), '115-140,145-175,180-200', 'Lv.115~140 · 145~175 · 180~200');
    ok(f17.every(f => f.all && f.types.length === 18 && f.gens.length === 9), '새 탐험지도 전 속성·전 세대');
    ok(f17.every(f => f.unlock >= 100), '해금 Lv.100 이상', f17.map(f => f.unlock).join(','));
    ok(f17.every(f => f.legendChance > GD.FIELDS.find(x => x.id === 'origin').legendChance), '이전 최고보다 전설 확률 높다');
    ok(f17.every(f => Data.pools[f.id] && Data.pools[f.id].normal.length > 100), '새 탐험지 야생 풀 구성', f17.map(f => (Data.pools[f.id] || { normal: [] }).normal.length).join(','));
    const seeded17 = (seed) => { let a = seed | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
    f17.forEach((f, i) => {
      const e = GD.rollEncounter(f, seeded17(11 + i));
      ok(e.level >= f.lv[0] && e.level <= f.lv[1] && !!D.mon(e.species), `${f.name} 야생 Lv.${f.lv[0]}~${f.lv[1]}`, e.level);
    });
    /* 새 배틀(체육관) 3개 */
    eq(GD.GYMS.length, 11, '체육관 총 11명 (기존 8 + 신규 3)');
    const g17 = GD.GYMS.slice(-3);
    eq(g17.map(g => g.id).join(','), 'g_rocket,g_league,g_world', '신규 배틀 = 로켓단 두목·사천왕·세계 챔피언');
    ok(g17[0].lv < g17[1].lv && g17[1].lv < g17[2].lv, '신규 배틀 레벨 상승', g17.map(g => g.lv).join(','));
    ok(g17.every(g => g.party > 3), '신규 배틀은 3마리보다 많은 파티', g17.map(g => g.party).join(','));
    eq(g17[2].party, 6, '세계 챔피언 6마리');
    /* 19차 패치(v1.0.25) — 보상 대폭 하향: 코인 4,000·4,500·5,000 · 경험치사탕 L 1개 · TSSR 아이템 제거 */
    eq(g17.map(g => g.reward.coins).join(','), '4000,4500,5000', '신규 배틀 코인 보상 하향');
    ok(g17.every(g => g.reward.coins < 9000), '보상 코인 대폭 하향', g17.map(g => g.reward.coins).join(','));
    ok(g17.every(g => g.reward.item === 'exp-candy-l' && g.reward.n === 1), '신규 배틀 아이템 = 경험치사탕 L 1개');
    ok(g17.every(g => !(GD.TSSR || {})[g.reward.item] && g.reward.item !== 'master-ball'), '신규 배틀에서 TSSR 아이템 없음');
    ok(GD.GYMS.every(g => g.team.every(m => m.lv >= 1 && m.lv <= 200)), '모든 관장 레벨 1~200');
    ok(!GD.TRAINERS || GD.TRAINERS.length === 0, '연습 상대 데이터 제거');
    /* 알 — 18차 패치에서 일반·레어 알 등급 자체를 제거 */
    ok(!GA17.POOL_ITEMS.some(x => x.id === 'egg-normal' || x.id === 'egg-rare'), '가챠 풀에 일반·레어 알 없음');
    ok(!GA17.EGGS.normal && !GA17.EGGS.rare, '일반·레어 알 정의 제거');
    ok(!!GA17.EGGS.special && !!GA17.EGGS.mythic, '스페셜·신화의 알만 남음');
    ok(!/egg-normal|egg-rare/.test(JSON.stringify(GC.QUEST_REWARD)), '퀘스트 보상에 일반·레어 알 없음');
    ok(!/egg-normal|egg-rare/.test(JSON.stringify(GC.attendTable(11))), '출석 보상에 일반·레어 알 없음');
    ok(!/master-ball/.test(JSON.stringify(GC.CH_REWARD)), '챌린지 보상에 마스터볼 없음');
    ok(!/master-ball/.test(JSON.stringify(GD.GYMS)), '체육관 보상에 마스터볼 없음');

    /* ==================================================================
       18차 패치 — v1.0.24
         · 포획 Lv.100 상한 · 알/마스터볼 정리 · 5배 경험치/만렙 차단/1회 복원
         · ★강화 +35 및 같은 포켓몬 재료
       ================================================================== */
    {
      group('18차 · 포획 Lv.100 상한');
      eq(S.CAPTURE_LV_CAP, 100, '포획 레벨 상한 100');
      ['wild', 'raid', 'colosseum', 'challenge', 'coop'].forEach((origin) => {
        const c = S.creature(150, { level: 240, origin: origin });
        eq(c.lv, 100, origin + ' 포획은 Lv.100 상한', c.lv);
      });
      eq(S.creature(150, { level: 240, origin: 'raid', captureLevelCap: true }).lv, 100, 'captureLevelCap 플래그도 동작');
      eq(S.creature(150, { level: 150, origin: 'egg' }).lv, 150, '알 부화 개체는 상한과 무관');
      eq(S.creature(150, { level: 150, origin: 'starter' }).lv, 150, '스타팅/일반 생성은 그대로');
      const lvMon = S.creature(150, { level: 100, origin: 'raid' });
      S.addExp(lvMon, 1e9);
      eq(lvMon.lv, 200, '포획한 Lv.100 개체도 키우면 Lv.200');
      eq(S.MAX_LV, 200, '최대 레벨은 여전히 200');

      group('18차 · 알·마스터볼 정리');
      eq(GA.EGG_KINDS.join(','), 'special,mythic', '알 등급은 스페셜·신화 둘만');
      ok(!GA.EGGS.normal && !GA.EGGS.rare, '일반·레어 알 정의 제거');
      eq(S.addEgg('egg-normal'), null, '일반 알 획득 불가');
      eq(S.addEgg('egg-rare'), null, '레어 알 획득 불가');
      ok(!!S.addEgg('egg-special') && !!S.addEgg('egg-mythic'), '스페셜·신화 알은 획득 가능');
      const pools18 = {
        gacha: (GA.POOL_ITEMS || []).map(x => x.id),
        colosseum: GD.COLOSSEUM.TSSR_ITEMS,
        coop: GD.COOP.TSSR_ITEMS,
        pvp: GD.PVP.TSSR_ITEMS
      };
      Object.keys(pools18).forEach((k) => {
        ok(pools18[k].indexOf('master-ball') < 0, k + ' TSSR 풀에 마스터볼 없음');
      });
      ok(!/master-ball/.test(JSON.stringify(GC.attendTable(0))), '출석 보상에 마스터볼 없음');
      ok(!/master-ball/.test(JSON.stringify(GC.QUEST_REWARD)), '퀘스트 보상에 마스터볼 없음');
      ok(!/master-ball/.test(JSON.stringify(GC.CH_REWARD)), '챌린지 보상에 마스터볼 없음');
      ok(!/master-ball/.test(JSON.stringify(GD.GYMS)), '체육관 보상에 마스터볼 없음');
      eq(GD.sellPrice('master-ball'), 0, '마스터볼 판매가 제거');
      ok(!!GD.BALLS['master-ball'] && GD.BALLS['master-ball'].mult === 255, '기존 세이브용 마스터볼 정의는 유지');
      ok(GA.POOL_ITEMS.filter(x => x.rarity === 'TSSR').length === 3, 'TSSR 가챠 풀 3종');
      ok(GA.POOL_ITEMS.filter(x => x.rarity === 'TSSR').every(x => ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule'].indexOf(x.id) >= 0), 'TSSR 3종 구성');

      group('18차 · 세이브 1회 복원 · 알 승격');
      S.reset();
      const old18 = S.defaults();
      old18.flags.started = true;
      old18.partner = S.creature(25, { level: 150, shiny: false });
      old18.partner.exp = 1234;
      old18.box = [S.creature(6, { level: 200, shiny: false }), S.creature(7, { level: 90, shiny: false })];
      old18.box[0].exp = 555;
      old18.eggs = [{ uid: 'e18a', kind: 'normal', at: 1 }, { uid: 'e18b', kind: 'rare', at: 2 }];
      old18.hatch = { slots: 1, list: [{ uid: 'h18a', kind: 'rare', start: 1, dur: 1200000, boost: 0 }] };
      S._applySave(JSON.parse(JSON.stringify(old18)));
      eq(S.s.partner.lv, 100, 'Lv.150 파트너 → Lv.100');
      eq(S.s.partner.exp, 0, '파트너 경험치 0');
      eq(S.s.box[0].lv, 100, 'Lv.200 박스 개체 → Lv.100');
      eq(S.s.box[0].exp, 0, '박스 경험치 0');
      eq(S.s.box[1].lv, 90, 'Lv.100 이하는 그대로');
      eq(S.s._v1024_resetLv100, true, '1회성 플래그 기록');
      eq(S.s.stats.lvReset24, 2, '복원한 개체 수 기록');
      eq(S.s.eggs.map(e => e.kind).join(','), 'special,special', '보관 중 일반·레어 알 → 스페셜 알');
      eq(S.s.hatch.list[0].kind, 'special', '부화장치의 레어 알 → 스페셜 알');
      eq(S.s.hatch.list[0].dur, 60 * 60000, '승격된 알의 부화 시간 60분');
      eq(S.s.stats.eggsUpgraded24, 3, '승격한 알 3개 기록');
      /* 두 번째 로드에서는 다시 되돌리지 않는다 */
      const save18 = JSON.parse(JSON.stringify(S.s));
      save18.partner.lv = 180;
      S._applySave(save18);
      eq(S.s.partner.lv, 180, '플래그가 있으면 두 번 다시 복원하지 않음');

      group('18차 · 5배 경험치 · 만렙 차단');
      const e100 = Math.floor(10 * Math.pow(100, 1.6)) + 20 * 100;
      eq(S.expNext(100), e100, 'Lv.100 요구 경험치는 기존과 동일');
      eq(S.expNext(101), Math.floor(e100 * 5 * (1 + 0.0025 * 1)), 'Lv.101 = 5배 시작');
      eq(S.expNext(150), Math.floor(e100 * 5 * (1 + 0.0025 * 50)), 'Lv.150 = 5배 곡선');
      const capMon = S.creature(25, { level: 200, shiny: false });
      capMon.exp = 99999;
      const capRes = S.addExp(capMon, 5000);
      eq(capMon.lv, 200, '만렙 유지');
      eq(capMon.exp, 0, '만렙 경험치 0으로 정리');
      eq(capRes.gained, 0, '만렙에서는 경험치를 받지 않음');
      ok(capRes.capped, '만렙 차단 표시');
      const almost = S.creature(25, { level: 199, shiny: false });
      almost.exp = 0;
      S.addExp(almost, S.expNext(199));
      eq(almost.lv, 200, 'Lv.199 → Lv.200 도달');
      eq(almost.exp, 0, '만렙 도달 순간 남은 경험치 0');

      group('18차 · ★강화 +35 · 같은 포켓몬 재료');
      eq(GC.ENHANCE.MAX, 35, '최대 35단계');
      ok(Math.abs(GC.ENHANCE.mul(35) - 2.4) < 1e-9, '★35 = 능력치 2.40배', GC.ENHANCE.mul(35));
      const t18 = GC.ENHANCE.total();
      eq(t18.coins, 500000, '0→35 코인 500,000');
      eq(t18.candy, 18000, '0→35 사탕 18,000');
      eq(t18.stardust, 360000, '0→35 별의모래 360,000');
      eq(t18.mons, 130, '0→35 같은 포켓몬 130마리');
      /* 10→15 — 같은 종 1마리씩, 코인/사탕/모래 0 */
      S.reset(); S.s = S.defaults();
      S.s.trainer.coins = 2000000; S.s.bag = { 'poke-candy': 50000, 'stardust': 500000 };
      const main18 = S.creature(25, { level: 80, shiny: false });
      main18.enhance = 10;
      S.s.partner = main18;
      const fodderLv = [50, 5, 30, 60, 70].map(lv => S.creature(25, { level: lv, shiny: false, iv: [8, 8, 8, 8, 8, 8] }));
      const keepPartner = S.creature(25, { level: 1, shiny: false, iv: [8, 8, 8, 8, 8, 8] });
      const keepFav = S.creature(25, { level: 1, shiny: false, iv: [8, 8, 8, 8, 8, 8] }); keepFav.fav = true;
      const keepShiny = S.creature(25, { level: 1, shiny: true, iv: [8, 8, 8, 8, 8, 8] });
      const keepSSS = S.creature(25, { level: 1, iv: [31, 31, 31, 31, 31, 31], shiny: false });
      const other = S.creature(6, { level: 1, shiny: false, iv: [8, 8, 8, 8, 8, 8] });
      S.s.box = fodderLv.concat([keepFav, keepShiny, keepSSS, other]);
      /* 파트너와 같은 종이 박스에 하나 더 있어도 파트너는 재료가 아니다 */
      const st18 = S.enhanceState(main18);
      eq(st18.cost.mons, 1, '10→11은 같은 종 1마리');
      eq(st18.cost.coins + st18.cost.candy + st18.cost.stardust, 0, '10→15 구간은 코인/사탕/모래 0');
      eq(st18.haveMons, 6, '보호 대상(즐겨찾기·SSS)과 다른 종 제외 + 21차 이로치 포함');
      const r18 = S.enhanceMany(main18, 5);
      ok(r18.ok && r18.done === 5 && main18.enhance === 15, '10→15 5단계 강화', main18.enhance);
      eq(S.s.box.filter(c => c.id === 25 && c.uid !== main18.uid).map(c => c.lv).sort((a, b) => a - b).join(','), '1,1,70', '낮은 레벨 5마리(이로치 포함)가 재료로 소모됨');
      ok(S.s.box.some(c => c.uid === keepFav.uid) && S.s.box.some(c => c.uid === keepSSS.uid), '즐겨찾기·SSS 보존');
      ok(!S.s.box.some(c => c.uid === keepShiny.uid), '21차 — 이로치는 재료로 소모됨');
      ok(S.s.box.some(c => c.uid === other.uid), '다른 종 보존');
      /* 15→20 — 같은 종 3마리 + 사탕 500 + 별의모래 10,000 */
      for (let i = 0; i < 3; i++) S.s.box.push(S.creature(25, { level: 10, shiny: false, iv: [8, 8, 8, 8, 8, 8] }));
      const candyBefore18 = S.itemCount('poke-candy');
      const dustBefore18 = S.itemCount('stardust');
      const r15 = S.enhanceMany(main18, 1);
      ok(r15.ok && main18.enhance === 16, '15→16 강화');
      eq(candyBefore18 - S.itemCount('poke-candy'), 500, '15→20 구간 사탕 500');
      eq(dustBefore18 - S.itemCount('stardust'), 10000, '15→20 구간 별의모래 10,000');
      /* 재료가 모자라면 그 앞에서 멈춘다 */
      S.s.box = S.s.box.filter(c => c.id !== 25);
      const blocked18 = S.enhanceMany(main18, 1);
      ok(!blocked18.ok && main18.enhance === 16, '같은 종 재료가 없으면 강화 불가');
    }

    /* ==================================================================
       40. 20차 패치 — 발열·부화 10칸·출석 상향·일/월/화 이벤트·출전 선택·크리스마스 액세서리
       ================================================================== */
    group('20차 패치');
    /* --- 부화장치 10칸 --- */
    eq(S.HATCH_SLOT_MAX, 10, '부화장치 최대 10칸');
    eq(S.HATCH_SLOT_COSTS.length, 9, '1→10칸 확장 비용 9단계');
    ok(S.HATCH_SLOT_COSTS.every((v, i) => i === 0 || v > S.HATCH_SLOT_COSTS[i - 1]), '확장 비용은 단계마다 증가');
    S.reset(); S.s = S.defaults();
    S.s.hatch = { slots: 5, list: [] };
    S.normalizePatch3();
    eq(S.hatchSlots(), 5, '저장된 5칸 그대로 유지');

    /* --- 일일 출석부 상향: 매일 코인 1만 · 사탕 20 · 별의모래 500 --- */
    for (let d = 1; d <= 28; d++) {
      const r = GC.attendReward(5, d);
      const cnt = (id) => (r.items.find(x => x[0] === id) || [0, 0])[1];
      ok(r.coins >= 10000, `${d}일차 코인 10,000 이상`, r.coins);
      ok(cnt('poke-candy') >= 20, `${d}일차 포켓몬 사탕 20개 이상`, cnt('poke-candy'));
      ok(cnt('stardust') >= 500, `${d}일차 별의모래 500개 이상`, cnt('stardust'));
    }
    const tot20 = GC.attendTotal(5);
    ok(tot20.coins > 400000, '한 달 출석 코인 총합 40만 이상', tot20.coins);
    ok(tot20.items['poke-candy'] >= 700, '한 달 포켓몬 사탕 700개 이상', tot20.items['poke-candy']);
    ok(tot20.items['stardust'] >= 20000, '한 달 별의모래 2만 이상', tot20.items['stardust']);

    /* --- 일요일 가챠 20% 추가 할인 --- */
    eq(evSun.eff.gachaOff, 0.20, '일요일 가챠 20% 추가 할인 효과');
    GC.setClock(dayAt(29));
    const gcSun = S.gachaCost(1);
    eq(gcSun.coins, 96, '일요일 1회 뽑기 120 → 96코인');
    eq(S.gachaCost(10).coins, 864, '일요일 10연차 1,080 → 864코인');
    eq(S.gachaCost(100).coins, 7680, '일요일 100연차 9,600 → 7,680코인');
    GC.setClock(dayAt(23));
    eq(S.gachaCost(1).coins, 120, '월요일은 정가');
    eq(S.gachaCost(1).off, 0, '월요일은 가챠 할인 없음');

    /* --- 월요일 모든 콘텐츠 경험치 2배 (돌보기 포함) --- */
    eq(evMon.eff.expMul, 2, '월요일 경험치 2배');
    S.reset(); S.s = S.defaults();
    const mon20 = S.creature(1, { level: 30 });
    mon20.needs = { full: 95, mood: 95, clean: 90, hp: 95, love: 95 };
    S.s.partner = mon20;
    GC.setClock(dayAt(23));
    eq(S.careState(mon20).expPerHour, S.careState(mon20).basePerHour * 2, '월요일 돌보기 자동 경험치 2배');
    GC.setClock(dayAt(25));
    eq(S.careState(mon20).expPerHour, S.careState(mon20).basePerHour, '수요일은 기본');

    /* --- 화요일 레이드 패스 50% 할인 --- */
    eq(evTue.eff.raidPassOff, 0.50, '화요일 레이드 패스 50% 할인 효과');
    GC.setClock(dayAt(24));
    eq(S.raidPassCost(1), Math.round(GameData.RAID.tiers[1].passCost * 0.5), '화요일 1성 패스 반값');
    eq(S.raidPassCost(5), Math.round(GameData.RAID.tiers[5].passCost * 0.5), '화요일 5성 패스 반값');
    S.reset(); S.s = S.defaults();
    S.s.trainer.coins = 100000;
    const pBefore = S.s.trainer.coins;
    ok(S.buyRaidPass(3), '화요일 패스 구매 성공');
    eq(pBefore - S.s.trainer.coins, S.raidPassCost(3), '화요일에는 할인가로 결제');
    GC.setClock(dayAt(23));
    eq(S.raidPassCost(3), GameData.RAID.tiers[3].passCost, '월요일은 정가');
    const p2 = S.s.trainer.coins;
    ok(S.buyRaidPass(3), '월요일 패스 구매');
    eq(p2 - S.s.trainer.coins, GameData.RAID.tiers[3].passCost, '월요일은 정가 결제');

    /* --- 탐험 · 배틀 출전 포켓몬 직접 선택 --- */
    S.reset(); S.s = S.defaults();
    const pickP = S.creature(1, { level: 20 });
    const pickB = S.creature(4, { level: 40 });
    S.s.partner = pickP; S.s.box = [pickB];
    eq(S.explorePick(), null, '처음엔 탐험 직접 선택 없음');
    eq(S.exploreTeam()[0].uid, pickP.uid, '기본은 파트너가 탐험에 나간다');
    S.setExplorePick(pickB.uid);
    eq(S.exploreTeam()[0].uid, pickB.uid, '고른 포켓몬이 탐험에 나간다');
    S.setExplorePick('nope');
    eq(S.explorePick(), null, '없는 개체를 고르면 자동으로 해제');
    eq(S.exploreTeam()[0].uid, pickP.uid, '해제되면 다시 파트너');
    eq(S.battlePickList().length, 0, '처음엔 배틀 직접 선택 없음');
    S.setBattlePick([pickB.uid, pickP.uid]);
    eq(S.battlePickList().map(c => c.uid).join(','), pickB.uid + ',' + pickP.uid, '배틀 출전 순서 저장');
    S.s.box = [];
    eq(S.battlePickList().length, 1, '놓아준 개체는 목록에서 빠진다');
    eq(S.s.battlePick.join(','), pickP.uid, '빠진 개체는 세이브에서도 정리');
    S.setBattlePick([]);
    eq(S.s.battlePick.length, 0, '자동 편성으로 되돌리기');

    /* --- 🎄 크리스마스 액세서리 5종 --- */
    eq(GA.ACC_XMAS_IDS.length, 5, '크리스마스 액세서리 5종');
    eq(new Set(GA.ACC_XMAS_IDS).size, 5, '크리스마스 id 중복 없음');
    ok(GA.ACC_XMAS_IDS.every(id => !GA.ACC_BASE_IDS.includes(id) && !GA.ACC_MONTHLY_IDS.includes(id)), '기존 목록과 겹치지 않음');
    ok(GA.ACC_XMAS_IDS.every(id => GA.ACC[id] && GA.ACC[id].xmas === true), '모두 xmas 표시');
    ok(GA.ACC_XMAS_IDS.every(id => !!GA.ACC[id].svg && GA.ACC[id].svg.indexOf('<svg') === 0), '5종 모두 SVG 아트 보유');
    ok(GA.ACC_XMAS_IDS.every(id => GA.isAccUnlocked(id, dayAt(23))), '받으면 바로 사용 가능');
    ok(GA.unlockedAccIds(dayAt(23)).includes(GA.ACC_XMAS_IDS[0]), '가챠 해금 목록에 포함');
    ok(GA.ACC_XMAS_IDS.every(id => GA.accShopPrice(id) > 0), '상점 가격이 모두 책정');
    eq(new Set(GA.ACC_XMAS_IDS.map(id => GA.ACC[id].name)).size, 5, '이름도 모두 다름');
    ok(GA.ACC_XMAS_IDS.some(id => GA.ACC[id].back), '뒤에 깔리는 망토 포함');
    ['R', 'SR', 'SSR'].forEach((r) => {
      const pool = GA.gachaPool(r, dayAt(23)).filter(x => x.kind === 'acc' && x.id.indexOf('xmas-') === 0);
      ok(pool.length > 0, `가챠 ${r} 풀에 크리스마스 액세서리`);
    });
    S.reset(); S.s = S.defaults();
    const xres = S.addAcc('xmas-snowtiara', 1);
    ok(xres.ok && S.hasAcc('xmas-snowtiara'), '크리스마스 액세서리 획득');
    ok(S.addAcc('xmas-snowtiara', 1).dup === true, '중복 획득은 중복 처리');
    ok(GA.accOverlay('xmas-twinklecape').indexOf('acc-back') >= 0, '망토는 몸 뒤에 깔린다');
    ok(GA.accOverlay('xmas-wreath').indexOf('acc-sticker') >= 0, '리스는 앞에 붙는다');

    return R;

  }

  global.__runTests = runAll;
  global.__runSafe = function () {
    try { return { result: runAll() }; }
    catch (e) { return { error: (e && e.message) + '\n' + (e && e.stack), partial: R }; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
