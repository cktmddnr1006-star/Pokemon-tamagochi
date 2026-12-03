/* ==========================================================================
   battle.js — 턴제 배틀 엔진(순수 로직) + 배틀 화면(BattleView)
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- 연속 투척 보정 (볼에서 빠져나올 때마다 다음 볼 포획률 누적 상승) ---------- */
  /* 7차 패치 — 연속 실패 보정을 '곱연산 4배 상한'에서 '실패할수록 100%에 접근'하는 곡선으로.
     9차 패치 — 사용자 요청으로 보정 폭을 크게 낮췄다 (MISS_DECAY 0.88 → 0.955).
     · 전설 기본 4.5% 기준: 1회 8.8% · 3회 16.8% · 10회 약 40% · 20회 약 62%
     · 화면에는 '×2.25배' 처럼 배율로 표기해 절대 확률로 오해하지 않게 한다. */
  const MISS_DECAY = 0.955;  // 실패 1회마다 남은 실패 확률 ×0.955 (예전 0.88)
  function addMissBonus(base, miss) {
    const p0 = Math.max(0, Math.min(0.95, base || 0));
    const m = Math.max(0, miss || 0);
    if (!m) return p0;
    const p = 1 - (1 - p0) * Math.pow(MISS_DECAY, m);
    return Math.max(p0, Math.min(0.985, p));
  }
  /** 표시용 배율 (예: ×2.25) */
  function missMulOf(base, miss) {
    const p0 = Math.max(0.000001, Math.min(0.95, base || 0));
    return Math.max(1, addMissBonus(p0, miss) / p0);
  }

  /* ======================================================================
     엔진
     ====================================================================== */
  function makeCombatant(speciesId, level, opts) {
    opts = opts || {};
    const mon = Data.mon(speciesId);
    const iv = opts.iv || S().rollIV(opts.ivFloor || 0);
    const enhance = Math.max(0, Math.min(35, opts.enhance || 0));
    const st = S().statsOf(mon, level, iv, enhance);
    if (opts.mega) {
      const k = GameData.MEGA_BOOST || 1.35;
      st.atk = Math.round(st.atk * k);
      st.def = Math.round(st.def * k);
      st.spe = Math.round(st.spe * k);
    }
    const moves = (opts.moves || mon.moves).slice(0, 4).map(id => {
      const m = Data.move(id);
      return { id, pp: m.pp, max: m.pp };
    });
    const max = Math.round(st.hp * (opts.hpMul || 1));
    return {
      side: opts.side || 'p',
      uid: opts.uid || null,
      id: speciesId,
      name: opts.name || mon.name,
      shiny: !!opts.shiny,
      lv: level,
      iv,
      types: mon.types,
      stats: st,
      maxHp: max,
      hp: max,
      moves,
      fainted: false,
      ref: opts.ref || null,
      hpMul: opts.hpMul || 1,
      boss: !!opts.boss,
      mega: !!opts.mega,
      enhance: enhance,
      fav: !!opts.fav,
      acc: opts.acc || '',
      accAdj: opts.accAdj || null
    };
  }

  function active(b, side) {
    const t = side === 'p' ? b.player : b.enemy;
    return t.team[t.idx];
  }

  function aliveCount(t) { return t.team.filter(c => !c.fainted).length; }

  function switchIn(b, side, idx, ev) {
    const t = side === 'p' ? b.player : b.enemy;
    if (idx < 0 || idx >= t.team.length) return false;
    if (t.team[idx].fainted || t.idx === idx) return false;
    t.idx = idx;
    ev.push({ t: 'send', side, name: t.team[idx].name, shiny: t.team[idx].shiny, uid: t.team[idx].uid });
    return true;
  }

  /* ----------------------------------------------------------------------
     14차 패치 — 스피드 기반 명중 · 회피 보정
     · 스피드가 같은 두 포켓몬은 보정 0 — 예전과 똑같이 기술의 명중률 그대로 판정한다.
     · 스피드 비율 차이 `rel = (내 스피드 - 상대 스피드) / (내 + 상대)` (-1 ~ +1) 에
       SPEED_GAIN(30)을 곱해 **한쪽당 최대 ±10%p** 로 자른다.
         · 1.25배 빠름 → rel 0.111 → +3.3
         · 1.5배 빠름  → rel 0.200 → +6.0
         · 2배 이상 빠름 → rel ≥ 0.333 → **+10 (상한)**
     · 내 기술은 내 명중 보정(+10까지)과 상대의 회피 보정(내가 느리면 상대 회피 +) 을
       함께 반영한다:  적중률 = 기술 명중 + 내 명중 보정 - 상대 회피 보정, 최종 1~99%.
       → 스피드가 2배 이상 차이 나면 양쪽 합쳐 최대 20%p 만큼 판정이 기울지만,
         각각의 보정은 요구대로 ±10 을 넘지 않는다.
     · 명중 100(또는 null/undefined = 필중기)은 보정 없이 **반드시 명중**한다.
     ---------------------------------------------------------------------- */
  const SPEED_GAIN = 30;
  const SPEED_SWING = 10;
  function speedAccBonus(attSpe, defSpe) {
    const a = Math.max(1, Number(attSpe) || 1);
    const d = Math.max(1, Number(defSpe) || 1);
    const rel = (a - d) / (a + d);
    return clamp(SPEED_GAIN * rel, -SPEED_SWING, SPEED_SWING);
  }
  /** 기술 데이터로 바꾸기 — 도감번호 · 기술 객체 · 배틀 슬롯({id,pp,max}) 모두 받는다 */
  function moveDataOf(move) {
    if (!move) return null;
    if (typeof move === 'number' || typeof move === 'string') return Data.move(move);
    if (move.a !== undefined) return move;          // 이미 기술 데이터
    return Data.move(move.id);                      // 배틀 슬롯
  }
  /** 기술의 실제 적중률(%) — 스피드 명중·회피 보정 반영 · 필중기는 100 */
  function hitChanceOf(att, def, move) {
    const m = moveDataOf(move);
    const base = (m && m.a !== null && m.a !== undefined) ? m.a : 100;
    if (!(base < 100)) return 100;                       // 필중 (명중 100 · null · undefined)
    const acc = speedAccBonus(att && att.stats ? att.stats.spe : 0, def && def.stats ? def.stats.spe : 0);
    const eva = speedAccBonus(def && def.stats ? def.stats.spe : 0, att && att.stats ? att.stats.spe : 0);
    return clamp(base + acc - eva, 1, 99);
  }
  /** 명중 판정 — true 면 빗나감 */
  function rolledMiss(att, def, move) {
    const m = moveDataOf(move);
    const base = (m && m.a !== null && m.a !== undefined) ? m.a : 100;
    if (!(base < 100)) return false;                     // 필중기는 난수 자체를 쓰지 않는다
    return Math.random() * 100 >= hitChanceOf(att, def, m);
  }

  function damageOf(att, def, moveId) {
    const m = Data.move(moveId);
    if (!m || !m.p) return { dmg: 0, eff: 1, crit: false, type: m ? m.t : 'normal', miss: false };
    const phys = m.c !== 's';
    const A = phys ? att.stats.atk : att.stats.spa;
    const D = phys ? def.stats.def : def.stats.spd;
    const eff = PType.effectiveness(m.t, def.types);
    if (eff === 0) return { dmg: 0, eff: 0, crit: false, type: m.t, phys };
    const miss = rolledMiss(att, def, m);
    if (miss) return { dmg: 0, eff, crit: false, type: m.t, phys, miss: true };
    const stab = att.types.includes(m.t) ? 1.5 : 1;
    const crit = Math.random() < 0.0625 ? 1.5 : 1;
    const rnd = 0.86 + Math.random() * 0.14;
    const base = ((2 * att.lv / 5 + 2) * m.p * A / D) / 50 + 2;
    const dmg = Math.max(1, Math.floor(base * eff * stab * crit * rnd));
    return { dmg, eff, crit: crit > 1, type: m.t, phys };
  }

  /* ======================================================================
     15차 패치 — 메가 콜로세움 '메가 쉴드'
     보스는 추천 타입으로 메가 진화한 포켓몬의 공격으로만 쉴드가 깨진다.
     쉴드가 남아 있는 동안 다른 포켓몬의 공격은 전혀 들어가지 않는다.
     ====================================================================== */
  /** 공격자가 '추천 타입 메가'인가 */
  function megaShieldBreaker(b, att) {
    const sh = b && b.shield;
    if (!sh || !sh.on || !att) return false;
    if (!att.mega) return false;                         // 메가 진화한 개체만
    const types = (att.types || []).slice();
    const ref = att.ref;
    if (ref && ref.megaForm) {                            // 메가 폼 타입도 인정 (리자몽 X → 드래곤 등)
      const fm = Data.mon(ref.megaForm);
      (fm && fm.types || []).forEach(t => { if (types.indexOf(t) < 0) types.push(t); });
    }
    return (sh.types || []).some(t => types.indexOf(t) >= 0);
  }
  /** '전기·격투' 처럼 보여 줄 타입 이름 */
  function shieldTypeNames(sh) {
    return (sh && sh.types || []).map(t => (global.PType && PType.ko ? PType.ko(t) : t)).join('·');
  }

  function useMove(b, side, moveIdx, ev) {
    const att = active(b, side);
    const def = active(b, side === 'p' ? 'e' : 'p');
    /* 10차 패치 — 적(야생 · 레이드 · 트레이너 · 챌린지 · 메가 콜로세움)은 PP 제한이 없다.
       예전에는 적도 PP 를 소모해서, 턴이 긴 레이드에서 적 기술이 모두 0 이 되면
       "쓸 기술이 없다!"며 아무것도 하지 않고 내 포켓몬만 일방적으로 공격당하는 순간이 생겼다. */
    const isFoe = side === 'e';
    let slot = att.moves[moveIdx];
    if (isFoe) {
      if (!slot || !Data.move(slot.id)) slot = (att.moves || []).find(x => x && Data.move(x.id));
      if (!slot) return;                       // 기술 데이터가 아예 없을 때만 넘어간다
    } else {
      if (!slot || slot.pp <= 0) { ev.push({ t: 'msg', text: `${att.name}은(는) 쓸 기술이 없다!` }); return; }
      slot.pp--;
    }
    const m = Data.move(slot.id);
    ev.push({ t: 'msg', text: `${att.name}의 ${m.n}!` });
    const r = damageOf(att, def, slot.id);
    if (r.miss) { ev.push({ t: 'msg', text: '하지만 빗나갔다!' }); return; }
    if (r.eff === 0) { ev.push({ t: 'msg', text: `${def.name}에게 효과가 없다…` }); return; }
    /* 15차 패치 — 메가 콜로세움: 보스의 메가 쉴드 */
    if (side === 'p' && b.shield && b.shield.on && def === b.enemy.team[0]) {
      if (!megaShieldBreaker(b, att)) {
        const txt = `🛡 메가 쉴드가 공격을 막아냈다! 추천 타입(${shieldTypeNames(b.shield)})으로 메가 진화한 포켓몬만 쉴드를 깰 수 있어요.`;
        if (!b.shield.log) b.shield.log = [];
        b.shield.log.push({ broken: false, by: att.name, text: txt });
        ev.push({ t: 'shield', broken: false, name: att.name, types: b.shield.types.slice(), text: txt });
        return;
      }
      b.shield.on = false;
      b.shield.broken = true;
      b.shield.by = att.name;
      const brk = `💥 메가 쉴드 파괴! ${att.name}의 추천 타입 메가 공격이 쉴드를 깼다!`;
      if (!b.shield.log) b.shield.log = [];
      b.shield.log.push({ broken: true, by: att.name, text: brk });
      ev.push({ t: 'shield', broken: true, name: att.name, types: b.shield.types.slice(), text: brk });
    }
    if (side === 'e' && b.enemyDmg && b.enemyDmg !== 1) r.dmg = Math.max(1, Math.round(r.dmg * b.enemyDmg));
    def.hp = Math.max(0, def.hp - r.dmg);
    ev.push({ t: 'dmg', side: side === 'p' ? 'e' : 'p', amount: r.dmg, eff: r.eff, crit: r.crit, type: r.type, hp: def.hp, maxHp: def.maxHp, moveId: slot.id, moveName: m.n });
    if (r.eff >= 2) ev.push({ t: 'msg', text: '효과가 굉장했다!', kind: 'eff' });
    else if (r.eff < 1) ev.push({ t: 'msg', text: '효과가 별로인 듯하다…', kind: 'weak' });
  }

  function aiPick(b, aiRandom) {
    const e = active(b, 'e');
    const p = active(b, 'p');
    /* 10차 패치 — 적은 PP 를 쓰지 않으므로 남은 PP 와 상관없이 모든 기술이 후보 */
    const usable = e.moves.map((s, i) => ({ s, i })).filter(x => x.s && Data.move(x.s.id));
    if (!usable.length) return 0;
    if (Math.random() < aiRandom) return usable[Math.floor(Math.random() * usable.length)].i;
    let best = usable[0], bestScore = -1;
    for (const x of usable) {
      const m = Data.move(x.s.id);
      const eff = PType.effectiveness(m.t, p.types);
      const stab = e.types.includes(m.t) ? 1.5 : 1;
      const score = (m.p || 1) * eff * stab * ((m.a === null || m.a === undefined ? 100 : m.a) / 100);
      if (score > bestScore) { bestScore = score; best = x; }
    }
    return best.i;
  }

  function enemyAct(b, ev) {
    const e = active(b, 'e');
    if (!e || e.fainted || b.over) return;
    useMove(b, 'e', aiPick(b, b.aiRandom || 0.2), ev);
  }

  function checkFaint(b, ev) {
    for (const side of ['p', 'e']) {
      const c = active(b, side);
      if (c && c.hp <= 0 && !c.fainted) {
        c.fainted = true;
        ev.push({ t: 'faint', side, name: c.name, hp: 0, maxHp: c.maxHp });
        const t = side === 'p' ? b.player : b.enemy;
        const next = t.team.findIndex(x => !x.fainted);
        if (next === -1) {
          b.over = true;
          b.result = { win: side === 'e', reason: side === 'e' ? 'enemy_fainted' : 'player_fainted' };
          ev.push({ t: 'end', win: b.result.win, reason: b.result.reason });
          return;
        }
        t.idx = next;
        // 5차 패치: 교체 이벤트는 반드시 '쓰러졌다!' 연출이 끝난 뒤에 재생한다.
        // (afterFaint 를 보고 UI가 기절 연출을 마친 뒤 새 포켓몬을 내보낸다)
        ev.push({
          t: 'send', side, name: t.team[next].name, shiny: t.team[next].shiny, auto: true,
          uid: t.team[next].uid, afterFaint: true, faintName: c.name
        });
      }
    }
  }

  function endTurn(b, ev) {
    checkFaint(b, ev);
    if (b.over) return;
    if (b.maxTurns && b.turn >= b.maxTurns) {
      b.over = true;
      b.result = { win: false, reason: 'timeout' };
      ev.push({ t: 'end', win: false, reason: 'timeout' });
    }
  }

  const BattleEngine = {
    makeCombatant, active, aliveCount, damageOf, addMissBonus, missMulOf,
    speedAccBonus, hitChanceOf, rolledMiss,

    create(opts) {
      const team = (opts.playerTeam || []).map(c => makeCombatant(c.id, c.lv, {
        iv: c.iv, shiny: c.shiny, moves: c.moves ? c.moves.map(m => m.id) : null,
        ref: c, uid: c.uid, side: 'p', hpMul: opts.playerHpMul || 1, mega: !!c.mega,
        enhance: c.enhance || 0, fav: !!c.fav, acc: c.acc || '', accAdj: c.accAdj || null
      }));
      const enemies = (opts.enemySpecs || []).map(sp => makeCombatant(sp.species, sp.level, {
        hpMul: sp.hpMul || 1, shiny: sp.shiny, boss: sp.boss, ivFloor: sp.ivFloor,
        name: sp.name, iv: sp.iv
      }));
      if (!team.length) throw new Error('player team is empty');
      if (!enemies.length) throw new Error('enemy team is empty');
      return {
        kind: opts.kind || 'wild',
        title: opts.title || '',
        player: { team, idx: 0 },
        enemy: { team: enemies, idx: 0 },
        turn: 0,
        maxTurns: opts.maxTurns || 0,
        canCatch: opts.canCatch !== false,
        canRun: opts.canRun !== false,
        catchBall: opts.catchBall || null,
        catchAttempts: opts.catchAttempts || 0,
        premier: opts.premier || 0,
        missCount: 0,          // 볼이 빠져나온 횟수 → 다음 볼 포획률 누적 보정
        shinyOdds: opts.shinyOdds || 1 / 64,
        aiRandom: opts.aiRandom === undefined ? 0.2 : opts.aiRandom,
        enemyDmg: opts.enemyDmg === undefined ? 0.85 : opts.enemyDmg,
        /* 7차 패치 — 탐험 자동 연속 도전 중 특수 포켓몬(전설·환상·이로치) 자동 포획 정책
           { rare:true, hpLimit:0.5, mul:0.6 } 이면 HP 50% 이하에서 공격을 멈추고 볼을 던진다 */
        autoCatch: opts.autoCatch || null,
        autoCatchLog: [],
        /* 15차 패치 — 메가 콜로세움 '메가 쉴드' (types = 오늘의 추천 타입) */
        shield: opts.megaShield ? {
          on: true, broken: false, by: '', log: [],
          types: (opts.megaShield.types || []).slice()
        } : null,
        over: false,
        result: null,
        meta: opts.meta || {}
      };
    },

    /** 플레이어 행동 1회 → 이벤트 배열 */
    act(b, action) {
      const ev = [];
      if (b.over) return ev;
      b.turn++;
      const p = active(b, 'p'), e = active(b, 'e');

      if (action.type === 'move') {
        // 모든 배틀(야생·트레이너·체육관·레이드)에서 내 포켓몬이 항상 선공
        useMove(b, 'p', action.index, ev);
        checkFaint(b, ev);
        if (!b.over) { enemyAct(b, ev); checkFaint(b, ev); }
      } else if (action.type === 'switch') {
        if (switchIn(b, 'p', action.index, ev)) {
          ev.push({ t: 'msg', text: '돌아와! 그리고 부탁해!' });
          enemyAct(b, ev);
          checkFaint(b, ev);
        }
      } else if (action.type === 'item') {
        const target = active(b, 'p');
        if (action.item === 'oran-berry') {
          target.hp = Math.min(target.maxHp, target.hp + Math.round(target.maxHp * 0.35));
          ev.push({ t: 'heal', side: 'p', amount: Math.round(target.maxHp * 0.35) });
          ev.push({ t: 'msg', text: '나무열매로 체력을 회복했다!' });
        } else {
          ev.push({ t: 'msg', text: '지금은 쓸 수 없다.' });
        }
        enemyAct(b, ev);
        checkFaint(b, ev);
      } else if (action.type === 'ball') {
        if (!b.canCatch) { ev.push({ t: 'msg', text: '지금은 몬스터볼을 쓸 수 없다!' }); b.turn--; return ev; }
        if (b.kind === 'raid') {
          ev.push({ t: 'msg', text: '레이드에서는 프리미어볼만 쓸 수 있다.' }); b.turn--; return ev;
        }
        const ball = GameData.BALLS[action.ball];
        const genre = Data.mon(e.id);
        const dayMul = global.GameContent ? global.GameContent.eff().catchMul : 1;
        /* 7차 패치 — 자동 포획 투척은 직접 던질 때보다 어렵게(기본 ×0.6) 계산한다 */
        const catchMul = action.autoCatch ? (action.autoMul === undefined ? 0.6 : action.autoMul) : 1;
        const base = S().catchChance(genre, e.lv, e.hp, e.maxHp, ball.mult * catchMul, false, undefined, dayMul);
        /* 7차 패치 — 마스터볼은 확률 계산 없이 무조건 포획 (clamp 0.95 버그 수정) */
        const masterBall = action.ball === 'master-ball';
        const chance = masterBall ? 1 : addMissBonus(base, b.missCount);
        if (action.autoCatch) {
          if (!b.autoCatchLog) b.autoCatchLog = [];
          b.autoCatchLog.push({ ball: action.ball, chance: chance, hpRatio: e.maxHp ? e.hp / e.maxHp : 0 });
        }
        // 4차 패치: 흔들림 횟수(shakeCount)는 '연출'일 뿐 판정이 아니다.
        //  · 이전에는 shakes >= 3 && random < chance 라서 포획률 83.3% 미만이면
        //    shakeCount 가 0~2 를 반환해 포획이 100% 실패했다.
        //  · 이제 확률 판정이 먼저이고, 성공하면 3회 흔들림으로 연출한다.
        const caught = Math.random() < chance;
        const shakes = caught ? 3 : S().shakeCount(chance);
        if (action.autoCatch) ev.push({ t: 'msg', text: `자동 포획! ${ball.name}을(를) 던졌다 (포획률 ×${catchMul})`, kind: 'eff' });
        ev.push({ t: 'throw', ball: action.ball, name: ball.name, chance, missCount: b.missCount || 0 });
        if (caught) {
          b.over = true;
          b.result = { win: true, reason: 'caught', caught: true };
          ev.push({ t: 'caught', shakes: 3, name: e.name });
          ev.push({ t: 'end', win: true, reason: 'caught' });
        } else {
          b.missCount = (b.missCount || 0) + 1;
          ev.push({ t: 'shake', shakes });
          if (shakes >= 2) ev.push({ t: 'msg', text: '아깝다! 볼이 흔들리다 멈췄다!' });
          else if (shakes === 1) ev.push({ t: 'msg', text: '볼에서 빠져나왔다!' });
          else ev.push({ t: 'msg', text: '볼이 바로 튕겨 나왔다!' });
          const nxtMul = missMulOf(base, b.missCount);
          const nxtPct = Math.round(addMissBonus(base, b.missCount) * 100);
          ev.push({ t: 'msg', text: `연속 보정 ×${nxtMul.toFixed(2)}배! 다음 볼 예상 포획률 ${nxtPct}%`, kind: 'eff' });
          enemyAct(b, ev);
          checkFaint(b, ev);
        }
        return ev;
      } else if (action.type === 'run') {
        if (!b.canRun) { ev.push({ t: 'msg', text: '지금은 도망칠 수 없다!' }); b.turn--; return ev; }
        const chance = clamp(0.45 + (active(b, 'p').stats.spe - active(b, 'e').stats.spe) / 160, 0.25, 0.95);
        if (Math.random() < chance) {
          b.over = true;
          b.result = { win: false, reason: 'run' };
          ev.push({ t: 'msg', text: '무사히 도망쳤다!' });
          ev.push({ t: 'end', win: false, reason: 'run' });
        } else {
          ev.push({ t: 'msg', text: '도망치지 못했다!' });
          enemyAct(b, ev);
          checkFaint(b, ev);
        }
        return ev;
      }

      if (!b.over) endTurn(b, ev);
      return ev;
    },

    /** 프리미어볼 1개당 현재 포획 확률 (레이드 포획 단계) */
    premierChance(b) {
      if (!b) return 0;
      const e = active(b, 'e');
      if (!e) return 0;
      return this.premierChanceOf(e.id, e.lv, e.maxHp, b.missCount, b.raidTier);
    },

    /**
     * 10차 패치 — 기절한 보스에 대한 프리미어볼 1개 확률 (연속 실패 보정 포함).
     *  · 1성 레이드는 입문 티어라 포획률을 1.6배로 올렸다 (이상해씨처럼 잡기 어려운
     *    초반 포켓몬이 5볼 안에 못 잡혀 "포획이 안 된다"고 느껴지던 문제).
     *  · 프리미어볼 던지기 UI · 협동 레이드가 같은 식을 쓰도록 밖으로 뺐다.
     */
    premierChanceOf(species, level, maxHp, missCount, tier) {
      const genre = species ? Data.mon(species) : null;
      if (!genre) return 0;
      const dayMul = global.GameContent ? global.GameContent.eff().catchMul : 1;
      const ball = (GameData.BALLS && GameData.BALLS['premier-ball']) || { mult: 1.4 };
      const base = S().catchChance(genre, level, 0, Math.max(1, maxHp || 1), ball.mult, true, undefined, dayMul);
      const boost = Number(tier) === 1 ? 1.6 : 1;
      return clamp(addMissBonus(base, missCount) * boost, 0.02, 0.95);
    },

    /** 남은 프리미어볼을 모두 던졌을 때의 총 포획 확률 (연속 실패 보정 반영 · 표시용) */
    premierTotalChance(b) {
      if (!b) return 0;
      const e = active(b, 'e');
      if (!e) return 0;
      let missP = 1;
      let cur = this.premierChanceOf(e.id, e.lv, e.maxHp, b.missCount, b.raidTier);
      const n = Math.max(0, b.premier || 0);
      for (let i = 0; i < n; i++) {
        missP *= (1 - cur);
        cur = this.premierChanceOf(e.id, e.lv, e.maxHp, (b.missCount || 0) + i + 1, b.raidTier);
      }
      return clamp(1 - missP, 0, 0.995);
    },

    /** 프리미어볼 투척 (레이드 승리 후 포획 단계) */
    throwPremier(b) {
      const ev = [];
      // 승리 후 포획 단계에서만 던질 수 있다 (b.over 만으로는 막지 않는다)
      if (!b || !b.result || !b.result.win) return ev;
      if (b.result.caught) return ev;
      if (b.premier <= 0) return ev;
      b.premier--;
      const e = active(b, 'e');
      const genre = Data.mon(e.id);
      const chance = this.premierChance(b);
      const shakes = S().shakeCount(chance);
      const caught = Math.random() < chance;
      ev.push({ t: 'throw', ball: 'premier-ball', name: '프리미어볼', chance, remaining: b.premier, missCount: b.missCount || 0 });
      if (caught) {
        b.result.caught = true;
        ev.push({ t: 'caught', shakes: 3, name: e.name });
      } else {
        b.missCount = (b.missCount || 0) + 1;
        ev.push({ t: 'shake', shakes });
        if (b.premier <= 0) ev.push({ t: 'msg', text: '볼이 모두 떨어졌다…' });
        else {
          const pMul = missMulOf(chance, b.missCount);
          ev.push({ t: 'msg', text: `빠져나갔다! 연속 보정 ×${pMul.toFixed(2)}배 (다음 예상 ${Math.round(addMissBonus(chance, b.missCount) * 100)}%)`, kind: 'eff' });
        }
      }
      return ev;
    },

    /** 자동 플레이(시뮬레이션·검증용) */
    autoStep(b) {
      const p = active(b, 'p');
      let bestIdx = 0, bestScore = -1;
      p.moves.forEach((s, i) => {
        const m = Data.move(s.id);
        if (!m || s.pp <= 0) return;
        const eff = PType.effectiveness(m.t, active(b, 'e').types);
        const stab = p.types.includes(m.t) ? 1.5 : 1;
        const score = (m.p || 1) * eff * stab;
        if (score > bestScore) { bestScore = score; bestIdx = i; }
      });
      return this.act(b, { type: 'move', index: bestIdx });
    },

    /* ------------------------------------------------------------------
       7차 패치 — 탐험 자동 연속 도전 중 특수 포켓몬 자동 포획
         · 전설 · 환상 · 이로치가 나오면 HP 50% 이하부터는 공격하지 않고,
           마스터볼을 제외한 가장 좋은 볼(하이퍼볼 > 슈퍼볼 > 몬스터볼)부터 자동으로 던진다.
         · 자동 투척은 직접 던질 때보다 포획률이 낮다 (기본 배율 0.6).
       ------------------------------------------------------------------ */
    AUTO_BALL_ORDER: ['hyper-ball', 'great-ball', 'poke-ball'],

    /** 지금 바로 던질 수 있는 가장 좋은 볼 (마스터볼·프리미어볼 제외) */
    pickAutoBall() {
      const order = this.AUTO_BALL_ORDER;
      for (let i = 0; i < order.length; i++) {
        if (S().itemCount(order[i]) > 0) return order[i];
      }
      return null;
    },

    /** 자동 투척에 쓸 수 있는 볼 개수 합 */
    ballStock() {
      const order = this.AUTO_BALL_ORDER;
      let n = 0;
      for (let i = 0; i < order.length; i++) n += Math.max(0, S().itemCount(order[i]) || 0);
      return n;
    },

    /** 확률·급소를 뺀 예상 데미지 (자동 포획에서 "쓰러뜨리지 않기" 판단용) */
    predictDamage(att, def, moveId) {
      const m = Data.move(moveId);
      if (!m || !m.p) return 0;
      const phys = m.c !== 's';
      const A = phys ? att.stats.atk : att.stats.spa;
      const D = phys ? def.stats.def : def.stats.spd;
      const eff = PType.effectiveness(m.t, def.types);
      if (eff === 0) return 0;
      const stab = att.types.includes(m.t) ? 1.5 : 1;
      const base = ((2 * att.lv / 5 + 2) * m.p * A / D) / 50 + 2;
      return Math.max(1, Math.floor(base * eff * stab));
    },

    /**
     * 8차 패치 — '기절시키지 않는 기술'의 index (가장 많이 깎는 것부터, 없으면 -1).
     * 예상 데미지가 남은 HP 이상이면 그 기술로는 기절하므로 후보에서 뺀다.
     * → HP 50% 위에서는 이 기술로 조금씩 깎고, 50% 이하가 되면 볼을 던진다.
     */
    safeMoveIndex(b) {
      const p = active(b, 'p'), e = active(b, 'e');
      if (!p || !e) return -1;
      let best = -1, bestDmg = 0;
      p.moves.forEach((s, i) => {
        if (!s || s.pp <= 0) return;
        const d = this.predictDamage(p, e, s.id);
        if (d <= 0) return;          // 위력 없음 / 효과 없음
        if (d >= e.hp) return;       // 이 기술은 기절시킨다
        if (d > bestDmg) { bestDmg = d; best = i; }
      });
      return best;
    },

    /**
     * 자동 포획 조건을 만족하는가 (지금 볼을 던져야 하는 순간인가)
     * 8차 패치 — HP 50% 이하에서만 던진다.
     *  · 7차까지는 '한 방에 기절시킬 상황'이면 HP 100%에서도 볼을 던져,
     *    갓 만난 만피 포켓몬에게 볼을 낭비하는 것처럼 보였다(제보 버그).
     *  · 이제는 만피에서는 '기절시키지 않는 기술'로 깎고,
     *    어떤 기술로도 기절을 피할 수 없을 때만(전 기술이 한 방) 볼을 먼저 던진다.
     */
    shouldAutoThrow(b) {
      if (!b || !b.autoCatch || !b.autoCatch.rare) return false;
      const e = active(b, 'e'), p = active(b, 'p');
      if (!e || e.fainted || !p || p.fainted) return false;
      if (this.ballStock() <= 0) return false;
      const limit = b.autoCatch.hpLimit === undefined ? 0.5 : b.autoCatch.hpLimit;
      if (e.maxHp && e.hp / e.maxHp <= limit) return true;
      return this.safeMoveIndex(b) < 0;   // 안전한 기술이 없을 때만 미리 투척
    },

    _bestMoveIndex(b) {
      const p = active(b, 'p'), e = active(b, 'e');
      let bestIdx = 0, bestScore = -1;
      p.moves.forEach((s, i) => {
        const m = Data.move(s.id);
        if (!m || s.pp <= 0) return;
        const eff = PType.effectiveness(m.t, e.types);
        const stab = p.types.includes(m.t) ? 1.5 : 1;
        const score = (m.p || 1) * eff * stab;
        if (score > bestScore) { bestScore = score; bestIdx = i; }
      });
      return bestIdx;
    },

    /** 자동 진행 1회 — 특수 포켓몬이면 볼을 던지고, 아니면 기존 자동 전투 */
    autoStepSmart(b) {
      if (!b || b.over) return [];      // 8차 패치 — 이미 끝난 배틀에서 볼을 소모하지 않는다
      if (this.shouldAutoThrow(b)) {
        const ball = this.pickAutoBall();
        if (ball) {
          S().consume(ball, 1);
          return this.act(b, {
            type: 'ball', ball: ball, autoCatch: true,
            autoMul: b.autoCatch.mul === undefined ? 0.6 : b.autoCatch.mul
          });
        }
      }
      /* 8차 패치 — 볼이 남아 있는데 HP 50% 위에서 기절 위험이 있으면
         '기절시키지 않는 기술'로 깎는다. (볼이 없으면 그냥 최선의 기술로 공격) */
      if (b && b.autoCatch && b.autoCatch.rare && this.ballStock() > 0) {
        const e = active(b, 'e');
        const limit = b.autoCatch.hpLimit === undefined ? 0.5 : b.autoCatch.hpLimit;
        const over = !e || !e.maxHp || e.hp / e.maxHp > limit;
        if (over) {
          const safe = this.safeMoveIndex(b);
          if (safe >= 0) return this.act(b, { type: 'move', index: safe });
        }
      }
      return this.autoStep(b);
    },

    simulate(opts) {
      const b = this.create(opts);
      let guard = 0;
      while (!b.over && guard++ < 300) this.autoStep(b);
      return b;
    }
  };

  /* ======================================================================
     타입별 공격 이펙트 정의
     ====================================================================== */
  const TYPE_FX = {
    fire:     { c1: '#ff8a3d', c2: '#ffd166', shape: 'ember',  extra: 'flame',   n: 18 },
    water:    { c1: '#5cb8ff', c2: '#c2ecff', shape: 'drop',   extra: 'wave',    n: 16 },
    electric: { c1: '#ffe066', c2: '#fff8d0', shape: 'spark',  extra: 'bolt',    n: 16 },
    grass:    { c1: '#5ee08a', c2: '#c2f8d2', shape: 'leaf',   extra: 'vortex',  n: 18 },
    ice:      { c1: '#9ff0ea', c2: '#e6fcff', shape: 'shard',  extra: 'frost',   n: 16 },
    fighting: { c1: '#ff7a5c', c2: '#ffd6c2', shape: 'spark',  extra: 'slash',   n: 13 },
    poison:   { c1: '#c07ce8', c2: '#eccdff', shape: 'bubble', extra: 'toxic',   n: 16 },
    ground:   { c1: '#e0b263', c2: '#f8e4b4', shape: 'chunk',  extra: 'dust',    n: 17 },
    flying:   { c1: '#b6d0ff', c2: '#eef5ff', shape: 'blade',  extra: 'slash',   n: 14 },
    psychic:  { c1: '#ff8ab8', c2: '#ffd9e8', shape: 'spark',  extra: 'swirl',   n: 15 },
    bug:      { c1: '#bcd94a', c2: '#ecf8b0', shape: 'dot',    extra: 'swarm',   n: 20 },
    rock:     { c1: '#d8c08a', c2: '#f4e8c6', shape: 'chunk',  extra: 'dust',    n: 16 },
    ghost:    { c1: '#a08cf0', c2: '#ded4ff', shape: 'orb',    extra: 'swirl',   n: 15 },
    dragon:   { c1: '#6f8cff', c2: '#c9d5ff', shape: 'shard',  extra: 'burst',   n: 20 },
    dark:     { c1: '#8a7a99', c2: '#d6c9e2', shape: 'spark',  extra: 'slash',   n: 14 },
    steel:    { c1: '#a9c6d2', c2: '#ecf7fb', shape: 'chunk',  extra: 'slash',   n: 14 },
    fairy:    { c1: '#ff9ee4', c2: '#ffe6f8', shape: 'star',   extra: 'sparkle', n: 17 },
    normal:   { c1: '#cfd6e6', c2: '#ffffff', shape: 'spark',  extra: 'impact',  n: 13 }
  };

  const EXTRA_FX = {
    flame: '<b class="tfx-flame"></b><b class="tfx-flame f2"></b>',
    wave: '<b class="tfx-wave"></b><b class="tfx-wave w2"></b>',
    bolt: '<svg class="tfx-bolt" viewBox="0 0 100 100" aria-hidden="true"><path d="M56 3 20 57h24l-7 40 40-57H52l4-37Z"/></svg>',
    vortex: '<b class="tfx-vortex"></b>',
    frost: '<b class="tfx-frost"></b>',
    slash: '<b class="tfx-slash s1"></b><b class="tfx-slash s2"></b>',
    toxic: '<b class="tfx-toxic"></b>',
    dust: '<b class="tfx-dust"></b>',
    swirl: '<b class="tfx-swirl"></b><b class="tfx-swirl s2"></b>',
    swarm: '<b class="tfx-swarm"></b>',
    burst: '<b class="tfx-ringburst"></b>',
    sparkle: '<b class="tfx-sparkle"></b>',
    impact: '<b class="tfx-impact"></b>'
  };

  /** 타입 이펙트 1개를 DOM 문자열로 (data-type 으로 검증 가능) */
  function typeFxHtml(type) {
    const cfg = TYPE_FX[type] || TYPE_FX.normal;
    const n = cfg.n || 14;
    let parts = '';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 360 + (Math.random() * 24 - 12);
      const d = 56 + Math.random() * 78;
      const sz = 5 + Math.random() * 9;
      const dl = (Math.random() * 0.14).toFixed(2);
      const t = (0.4 + Math.random() * 0.34).toFixed(2);
      parts += `<i style="--a:${a.toFixed(0)}deg;--d:${d.toFixed(0)}px;--s:${sz.toFixed(1)}px;--delay:${dl}s;--t:${t}s"></i>`;
    }
    return `<div class="tfx tfx-${type} shape-${cfg.shape}" data-type="${type}" style="--c1:${cfg.c1};--c2:${cfg.c2}">`
      + `<b class="tfx-halo"></b><b class="tfx-core"></b>`
      + (EXTRA_FX[cfg.extra] || '')
      + `<span class="tfx-parts">${parts}</span>`
      + `</div>`;
  }

  /* ======================================================================
     대표 기술 시그니처 이펙트 (물줄기 빔 · 솔라빔 · 덩굴채찍 · 화염방사 · 낙뢰)
     ====================================================================== */
  const MOVE_SIG = {
    // 물 — 굵은 물줄기 빔
    '하이드로펌프': 'water-beam', '하이드로캐논': 'water-beam', '해수스파우팅': 'water-beam',
    '탁류': 'water-beam', '아쿠아브레이크': 'water-beam', '스팀버스트': 'water-beam',
    '물대포': 'water-beam', '파도타기': 'water-jet', '폭포오르기': 'water-jet', '아쿠아테일': 'water-jet',
    // 풀 — 솔라빔 차징 광선 / 덩굴 채찍
    '솔라빔': 'solar-beam', '솔라블레이드': 'solar-beam', '하드플랜트': 'solar-beam', '프리즘레이저': 'solar-beam',
    '파워휩': 'vine-whip', '덩굴채찍': 'vine-whip', '우드해머': 'vine-whip', '기가드레인': 'vine-whip',
    // 불꽃 — 불기둥/불길 분사
    '화염방사': 'flame-throw', '블라스트번': 'flame-throw', '매지컬플레임': 'flame-throw', '불태우기': 'flame-throw',
    '불대문자': 'flame-blast', '오버히트': 'flame-blast', '분화': 'flame-blast', '푸른불꽃': 'flame-blast', '열풍': 'flame-blast',
    // 전기 — 하늘에서 내리찍는 번개
    '10만볼트': 'thunder-sky', '번개': 'thunder-sky', '전자포': 'thunder-sky', '뇌격': 'thunder-sky',
    '전광쌍격': 'thunder-sky', '일렉트로빔': 'thunder-sky', '차지빔': 'thunder-sky', '스파크': 'thunder-sky'
  };
  const SIG_LEAD = { 'water-beam': 230, 'water-jet': 200, 'solar-beam': 560, 'vine-whip': 260, 'flame-throw': 260, 'flame-blast': 300, 'thunder-sky': 200 };

  /** 기술 이름 → 시그니처 종류 (없으면 타입 기본값, 그래도 없으면 null) */
  function signatureFor(type, moveId) {
    const m = moveId ? Data.move(moveId) : null;
    if (m && MOVE_SIG[m.n]) return MOVE_SIG[m.n];
    if (type === 'water') return 'water-beam';
    if (type === 'grass') return 'solar-beam';
    if (type === 'fire') return 'flame-throw';
    if (type === 'electric') return 'thunder-sky';
    return null;
  }

  function sigDrops(n) {
    let out = '';
    for (let i = 0; i < n; i++) {
      const a = (-40 + Math.random() * 80).toFixed(0);
      const d = (30 + Math.random() * 60).toFixed(0);
      const s = (4 + Math.random() * 8).toFixed(1);
      out += `<i class="sb-drop" style="--a:${a}deg;--d:${d}px;--s:${s}px;--dl:${(Math.random() * 0.2).toFixed(2)}s"></i>`;
    }
    return out;
  }

  /** 시그니처 이펙트 DOM (좌표는 #btFx 기준 픽셀) */
  function sigHtml(kind, g) {
    const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
    const base = `left:${g.x1.toFixed(1)}px;top:${g.y1.toFixed(1)}px;--len:${g.len.toFixed(1)}px;--ang:${g.ang.toFixed(2)}deg;--dx:${dx.toFixed(1)}px;--dy:${dy.toFixed(1)}px`;
    const splash = `<b class="sb-splash"></b>${sigDrops(kind === 'water-beam' ? 14 : 8)}`;
    if (kind === 'water-beam') {
      return `<div class="sfx sfx-beam sfx-water" data-sig="water-beam" style="${base}">
        <b class="sb-charge"></b><b class="sb-stream"></b><b class="sb-core"></b>${splash}<b class="sb-ring"></b></div>`;
    }
    if (kind === 'water-jet') {
      return `<div class="sfx sfx-beam sfx-water jet" data-sig="water-jet" style="${base}">
        <b class="sb-stream"></b><b class="sb-core"></b>${splash}</div>`;
    }
    if (kind === 'solar-beam') {
      return `<div class="sfx sfx-beam sfx-solar" data-sig="solar-beam" style="${base}">
        <b class="sb-charge"></b><b class="sb-ray"></b><b class="sb-stream"></b><b class="sb-core"></b>
        <b class="sb-splash"></b><b class="sb-flare"></b>${sigDrops(10)}</div>`;
    }
    if (kind === 'vine-whip') {
      const w = g.len + 80;
      const c1 = `M20,80 C ${(g.len * 0.32).toFixed(0)},-10 ${(g.len * 0.62).toFixed(0)},170 ${(g.len + 20).toFixed(0)},80`;
      const c2 = `M20,80 C ${(g.len * 0.36).toFixed(0)},170 ${(g.len * 0.68).toFixed(0)},0 ${(g.len + 20).toFixed(0)},80`;
      return `<div class="sfx sfx-vine" data-sig="vine-whip" style="${base}">
        <svg class="sv-svg" viewBox="0 0 ${w.toFixed(0)} 160" preserveAspectRatio="none">
          <path class="sv sv1" d="${c1}" pathLength="100"/>
          <path class="sv sv2" d="${c2}" pathLength="100"/>
        </svg><b class="sb-splash"></b><b class="sb-snap"></b></div>`;
    }
    if (kind === 'flame-throw' || kind === 'flame-blast') {
      const pillar = kind === 'flame-blast' ? '<b class="sb-pillar"></b>' : '';
      return `<div class="sfx sfx-flame" data-sig="${kind}" style="${base}">
        <b class="sb-cone"></b><b class="sb-cone f2"></b><b class="sb-core"></b><b class="sb-splash"></b>${pillar}</div>`;
    }
    // thunder-sky — 화면 위에서 지그재그 번개가 내리찍힌다
    let pts = '';
    const seg = 6;
    for (let i = 0; i <= seg; i++) {
      const y = (g.y2 || 200) * (i / seg);
      const j = i === 0 || i === seg ? 0 : (i % 2 ? 1 : -1) * (26 + Math.random() * 38);
      pts += `${(g.x2 + j).toFixed(1)},${y.toFixed(1)} `;
    }
    return `<div class="sfx sfx-thunder" data-sig="thunder-sky" style="left:0;top:0;width:${g.w.toFixed(0)}px;height:${g.h.toFixed(0)}px">
      <b class="st-flash"></b>
      <svg class="st-bolt" viewBox="0 0 ${g.w.toFixed(0)} ${g.h.toFixed(0)}" preserveAspectRatio="none">
        <polyline points="${pts.trim()}" /></svg>
      <b class="st-bolt b2" style="left:${g.x2.toFixed(0)}px"></b>
      <b class="sb-impact" style="left:${g.x2.toFixed(0)}px;top:${g.y2.toFixed(0)}px"></b></div>`;
  }

  /* ======================================================================
     배틀 화면
     ====================================================================== */
  const BattleView = {
    b: null,
    opts: null,
    busy: false,
    root: null,
    _catch: null,
    _timers: null,
    _sid: 0,
    _finished: false,
    _lockedAt: 0,
    _lastTap: 0,
    _visBound: false,
    _shakeT: 0,
    _autoRunning: false,
    _autoStop: false,
    _farmPaused: false,        // 15차 패치 — 백그라운드에서 자동 룹프를 멈춤
    _farmWaits: null,
    _ballOpen: false,
    _autoBall: null,
    _lastBall: null,

    open(opts) {
      this.opts = opts;
      /* 8차 패치 — 자동 연속이 아닌 새 배틀(수동 도전·레이드·챌린지·레이드·콜로세움)을 열면
         남아 있던 절전(OLED) 화면은 반드시 내린다. (배틀이 까만 화면 뒤에 가려지는 것 방지) */
      if (!(opts && opts.autoStart) && global.UI && global.UI.Saver && global.UI.Saver.on) {
        try { global.UI.Saver.stop(); } catch (e) { /* 무시 */ }
      }
      this.clearTimers();
      this._sid += 1;
      this._finished = false;
      this._catch = null;
      this.busy = false;
      this._lockedAt = 0;
      this._lastTap = 0;
      this._autoRunning = false;
      this._autoStop = false;
      this._farmPaused = false;
      this._farmWaits = [];
      this._ballOpen = false;
      /* 8차 패치 — 지난 배틀의 자동 볼 투척·마지막 볼·잠금 플래그를 다음 배틀로 넘기지 않는다.
         (예전에는 _autoBall/_lastBall 이 남아 새로 만난 만피 포켓몬에게 볼 바가 뜨거나
          자동 투척이 이어지는 것처럼 보였다.) */
      this._autoBall = null;
      this._lastBall = null;
      this._shakeT = 0;
      this.resetBattleFlags();
      this.b = BattleEngine.create(opts);
      const layer = document.getElementById('battleLayer');
      layer.classList.remove('hidden');
      layer.innerHTML = this.shell();
      layer.classList.remove('shake');
      this.root = layer;
      this.bindVisibility();
      if (global.BGM) global.BGM.play(this.b.kind === 'raid' || this.b.kind === 'challenge' ? 'raid' : 'battle');
      this.heroIntro();
      if (opts && opts.autoStart) {
        const sid = this._sid;
        setTimeout(() => {
          if (sid === this._sid && this.b && !this.b.over) this.autoPlay();
        }, 700);
      }
      return this.b;
    },

    close() {
      this._sid += 1;
      this.clearTimers();
      this.resumeFarm();          // 15차 패치 — 멈춰 선 자동 룹프가 있으면 풀어 준다
      this.catchClear();
      const layer = document.getElementById('battleLayer');
      if (layer) {
        layer.classList.add('hidden');
        layer.innerHTML = '';
        layer.classList.remove('shake');
      }
      this.b = null;
      this.root = null;
      this.busy = false;
      this._catch = null;
      this._finished = false;
      this._lockedAt = 0;
      this._autoRunning = false;
      this._autoStop = false;
      this._ballOpen = false;
      this._autoBall = null;
      this._lastBall = null;
      this.resetBattleFlags();
      if (global.BGM) {
        const scr = global.UI && global.UI.Tabs ? global.UI.Tabs.current : 'home';
        global.BGM.play(global.BGM.screenTrack(scr));
      }
    },

    /** 8차 패치 — 배틀 단위로만 유지되어야 하는 화면 플래그를 한 번에 초기화 */
    resetBattleFlags() {
      if (this._autoBall) this._autoBall.on = false;
      this._autoBall = null;
      this._lastBall = null;
      this._ballOpen = false;
      this._shakeT = 0;
    },

    /* ---------- 타이머 (화면이 닫히면 모두 정리) ---------- */
    wait(ms) {
      if (!this._timers) this._timers = new Set();
      return new Promise((res) => {
        const item = { t: 0, res };
        item.t = setTimeout(() => { this._timers.delete(item); res(); }, ms);
        this._timers.add(item);
      });
    },

    clearTimers() {
      if (!this._timers) return;
      for (const item of this._timers) {
        clearTimeout(item.t);
        try { item.res(); } catch (e) { /* 무시 */ }
      }
      this._timers.clear();
    },

    /* ---------- 15차 패치 — 백그라운드 파밍: 자동 룹프를 멈추고 복귀하면 이어 간다 ---------- */
    /** 앱이 백그라운드로 내려가면 자동 전투를 지금 지점에서 멈춰 선다 (타이머·발열 없음) */
    pauseFarm() {
      /* 19차 패치 — 이미 끝난 배틀(결과 화면)은 재울 것이 없다.
         예전에는 __autoChain 플래그만 보고 true 를 돌려, 중지했던 연쇄가 앱 복귀 때 다시 시작됐다. */
      if (!this.b || this.b.over) return false;
      if (!this._autoRunning && !this.b.__autoChain) return false;
      this._farmPaused = true;
      this.clearTimers();       // 진행 중인 대기를 풀어 룹프가 다음 반복에서 멈춰 서게 한다
      return true;
    },
    /** 앱으로 돌아오면 멈춰 선 자동 룹프를 이어서 돌린다 */
    resumeFarm() {
      const was = this._farmPaused;
      this._farmPaused = false;
      const waits = this._farmWaits ? this._farmWaits.splice(0) : [];
      waits.forEach((fn) => { try { fn(); } catch (e) { /* 무시 */ } });
      return was;
    },
    /** 멈춰 선 채로 복귀를 기다리는 약속 */
    parkFarm() {
      if (!this._farmWaits) this._farmWaits = [];
      return new Promise((res) => { this._farmWaits.push(res); });
    },

    /* ---------- 입력 잠금 (busy) ---------- */
    setLocked(on) {
      const c = this.root && this.root.querySelector('#btControls');
      if (!c) return;
      c.classList.toggle('locked', !!on);
      c.setAttribute('aria-busy', on ? 'true' : 'false');
      if (!on) { this._lockedAt = 0; return; }
      this._lockedAt = Date.now();
      const sid = this._sid;
      // 안전장치: 어떤 이유로든 잠금이 풀리지 않으면 강제 해제
      setTimeout(() => {
        if (sid === this._sid && this.busy && this._lockedAt && Date.now() - this._lockedAt > 16000) {
          this.releaseLock();
        }
      }, 16000);
    },

    /** 잠금을 강제로 풀고 입력을 되살린다 (예외 · 앱 복귀 · 워치독) */
    releaseLock() {
      this.busy = false;
      this._lockedAt = 0;
      const c = this.root && this.root.querySelector('#btControls');
      if (c) {
        c.classList.remove('locked');
        c.setAttribute('aria-busy', 'false');
      }
      if (this.b && this.b.over && !this._finished) this.finish();
    },

    bindVisibility() {
      if (this._visBound) return;
      this._visBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        // iOS가 백그라운드에서 타이머를 세워 연출이 멈춘 경우 입력을 되살린다
        if (this.busy && this._lockedAt && Date.now() - this._lockedAt > 2500) this.releaseLock();
      });
    },

    shell() {
      const b = this.b;
      const t1 = PType.color(active(b, 'e').types[0]);
      const t2 = PType.color(active(b, 'p').types[0]);
      const isRaid = b.kind === 'raid';
      const bgImg = this.opts && this.opts.bg ? this.opts.bg : '';
      const tr = b.meta && b.meta.trainer ? b.meta.trainer : null;
      const accP = active(b, 'p').acc && global.Gacha
        ? global.Gacha.accParts(active(b, 'p').acc, active(b, 'p').accAdj)
        : { back: '', front: '' };
      return `
      <div class="bt-bg" style="--b1:${PType.rgba(t1, .35)};--b2:${PType.rgba(t2, .3)}">
        <div class="b-sky"></div>
        ${bgImg ? `<div class="b-photo" style="background-image:url('${bgImg}')"></div>` : ''}
        <div class="b-ground"></div>
      </div>
      <div class="bt-topbar">
        <button class="bt-quit" id="btQuit" aria-label="나가기">
          <svg viewBox="0 0 24 24" class="ico"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
        <div class="bt-title">${b.title || (isRaid ? '레이드 배틀' : b.kind === 'wild' ? '야생 포켓몬' : '트레이너 배틀')}</div>
        <div class="bt-turn" id="btTurn" style="font-size:11px;font-weight:800;color:var(--ink-mute);min-width:52px;text-align:right">턴 ${b.turn}${b.maxTurns ? '/' + b.maxTurns : ''}</div>
      </div>
      <div class="bt-stage">
        <div class="bt-feed" id="btFeed"></div>
        ${tr ? `<div class="bt-trainer" title="${tr.name} · ${tr.kind || '트레이너'}">
          <span class="tt-ava">${tr.emoji || '🧢'}</span>
          <span class="tt-tag">${tr.kind || '트레이너'}</span>
        </div>` : ''}
        <div class="bt-side enemy" id="btEnemy">
          ${this.hpCardHtml('e')}
          <div class="bt-mon${active(b, 'e').mega ? ' mega' : ''}" id="btEnemyMon">
            <div class="bt-aura"></div><div class="mega-aura"></div>
            <img id="btEnemyImg" src="${Data.art(Data.artIdFor(active(b, 'e')), active(b, 'e').shiny)}" data-id="${Data.artIdFor(active(b, 'e'))}" data-mega-base="${active(b, 'e').id}" data-shiny="${active(b, 'e').shiny ? 1 : 0}" onerror="PMG.imgError(this)" onload="PMG.cacheArt(this)" alt="">
          </div>
        </div>
        <div class="bt-side ally" id="btAlly">
          <div class="bt-mon${active(b, 'p').mega ? ' mega' : ''}" id="btAllyMon">
            <div class="bt-aura"></div><div class="mega-aura"></div>
            <div class="acc-layer acc-layer-back" id="btAccBack">${accP.back}</div>
            <img id="btAllyImg" src="${Data.art(Data.artIdFor(active(b, 'p')), active(b, 'p').shiny)}" data-id="${Data.artIdFor(active(b, 'p'))}" data-mega-base="${active(b, 'p').id}" data-shiny="${active(b, 'p').shiny ? 1 : 0}" onerror="PMG.imgError(this)" onload="PMG.cacheArt(this)" alt="">
            <div class="acc-layer" id="btAccFront">${accP.front}</div>
          </div>
          ${this.hpCardHtml('p')}
        </div>
      </div>
      <div class="bt-panel">
        <div class="bt-panel-inner">
          <div class="bt-msg" id="btMsg">무엇을 할까?</div>
          <div id="btControls">${this.controlsHtml()}</div>
          <div class="bt-teams" id="btTeams">${this.pipsHtml()}</div>
        </div>
      </div>
      <div class="bt-fx" id="btFx" aria-hidden="true"></div>
      <div class="catch-wrap" id="catchWrap" aria-hidden="true"></div>
      `;
    },

    hpCardHtml(side) {
      const c = active(this.b, side);
      const pct = Math.max(0, c.hp / c.maxHp * 100);
      const cls = pct <= 25 ? 'low' : pct <= 55 ? 'mid' : '';
      /* 15차 패치 — 메가 콜로세움 보스의 메가 쉴드 표시 */
      const sh = this.b && this.b.shield;
      const shieldOn = side === 'e' && sh && sh.on && c === this.b.enemy.team[0];
      const shieldHtml = shieldOn
        ? `<div class="hc-shield" data-shield="1" title="추천 타입 메가로 공격해야 깨집니다"><b>🛡 메가 쉴드</b><span>${(sh.types || []).map(t => PType.ko(t)).join('·')} 메가만 통함</span></div>`
        : '';
      return `
      <div class="hpcard" data-side="${side}">
        <div class="hc-top">
          <div class="hc-name">${c.mega ? '<span class="mega-m">M</span>' : ''}${c.shiny ? '<span style="color:#ffe06a">✦</span>' : ''}<span>${c.name}</span>${c.mega ? '<em class="mega-tag">MEGA</em>' : ''}${c.enhance ? `<em class="enh-badge">★+${c.enhance}</em>` : ''}</div>
          <div class="hc-lv">Lv.${c.lv}</div>
        </div>
        <div class="hc-types">${c.types.map(t => `<span class="chip type" style="background:${PType.color(t)}">${PType.ko(t)}</span>`).join('')}</div>
        ${shieldHtml}
        <div class="hpbar ${cls}" data-bar="${side}"><i style="width:${pct}%"></i></div>
        <div class="hc-hp" data-hp="${side}">${Math.max(0, c.hp)} / ${c.maxHp}</div>
      </div>`;
    },

    /**
     * 6차 패치 — 탐험에서 볼을 던져 실패하면 다음 내 턴에 바로 이어지는 볼 선택 바.
     * 가방을 다시 열 필요 없이 볼을 계속 던지고, 한 번에 기술/도망으로 전환할 수 있다.
     */
    quickBallHtml() {
      const S0 = S();
      const balls = ['poke-ball', 'great-ball', 'hyper-ball', 'master-ball'].filter(k => GameData.BALLS[k]);
      /* 7차 패치 — 볼마다 '지금 던지면 몇 %인지' 그대로 보여 준다 (절대 확률 오해 방지) */
      const bb = this.b;
      const foe = bb && bb.enemy && bb.enemy.team ? bb.enemy.team[bb.enemy.active || 0] : null;
      const genre = foe ? Data.mon(foe.id) : null;
      const dayMul = global.GameContent ? global.GameContent.eff().catchMul : 1;
      const pctOf = (k) => {
        if (k === 'master-ball') return 100;
        if (!foe || !genre) return 0;
        const base = S0.catchChance(genre, foe.lv, foe.hp, foe.maxHp, GameData.BALLS[k].mult, false, undefined, dayMul);
        return Math.round(addMissBonus(base, bb.missCount) * 100);
      };
      const rows = balls.map((k) => {
        const b = GameData.BALLS[k];
        const n = S0.itemCount(k);
        const pct = pctOf(k);
        return `<button type="button" class="qball ${n ? '' : 'off'}" data-qball="${k}" ${n ? '' : 'disabled'} aria-label="${b.name} 던지기 · ${n}개 남음 · 예상 포획률 ${pct}%">
          <span class="qb-ico">${b.icon}</span><span class="qb-n">${b.name}</span>
          <span class="qb-p">${pct}%</span><span class="qb-c">×${n}</span>
        </button>`;
      }).join('');
      return `<div class="quick-ball" id="quickBall">
        <div class="qb-head"><b>볼 던지기 <em>예상 포획률</em></b><span>${bb && bb.missCount ? `연속 실패 ${bb.missCount}회 보정 적용 · ` : ''}실패할수록 확률이 올라가요</span></div>
        <div class="qb-list">${rows}</div>
        <div class="qb-foot">
          <button type="button" class="btn sm ghost" data-qballclose="1">기술로 공격</button>
          <button type="button" class="btn sm ghost" data-qballrun="1">도망</button>
        </div>
        ${/* 7차 패치 — 첫 볼을 던져 실패한 뒤 자동 볼 던지기 */''}
        ${bb && bb.missCount > 0 ? `<button type="button" class="btn ${this._autoBall && this._autoBall.on ? 'sv-stop' : 'primary'} wide qb-auto" data-qballauto="1">
          ${this._autoBall && this._autoBall.on ? '자동 투척 중지' : '자동 볼 던지기 (연속 투척)'}
        </button>` : ''}
      </div>`;
    },

    /** 기술 버튼 4개 — 이때의 상대 타입 기준 상성을 즉시 계산해 배지로 표시 */
    controlsHtml() {
      const b = this.b;
      const p = active(b, 'p');
      const enemy = active(b, 'e');
      const isRaid = b.kind === 'raid' || b.kind === 'challenge';
      const moves = p.moves.map((s, i) => {
        const m = Data.move(s.id);
        if (!m) return '';
        const eff = PType.effectiveness(m.t, enemy.types);
        const badge = PType.effBadge(eff);
        const empty = s.pp <= 0;
        const badgeHtml = badge.key === 'normal' ? '' :
          `<span class="m-eff-badge" data-eff-badge="${badge.key}"><b>${badge.label}</b><i>${badge.multText}</i></span>`;
        return `<button type="button" class="move eff-${badge.key}${empty ? ' pp-empty' : ''}"
            data-move="${i}" data-eff="${badge.mult}" data-type="${m.t}"
            aria-disabled="${empty ? 'true' : 'false'}"
            aria-label="${m.n} · ${PType.ko(m.t)} · ${badge.title || '보통'}"
            style="--mt:${PType.color(m.t)}">
          <span class="m-name">${m.n}</span>
          <span class="m-meta"><em>${PType.ko(m.t)}</em><span>위력 ${m.p || '-'} · PP ${s.pp}/${s.max}</span></span>
          ${badgeHtml}
        </button>`;
      }).join('');
      const canSwitch = b.player.team.filter(c => !c.fainted && c !== p).length > 0;
      /* 7차 패치 — 자동 볼 투척 중에도 볼 바를 유지해 언제든 중지할 수 있게 */
      const autoBallOn = !!(this._autoBall && this._autoBall.on);
      const quick = (this._ballOpen || autoBallOn) && b.canCatch && b.kind !== 'raid'
        ? this.quickBallHtml()
        : '';
      return `
        ${quick}
        <div class="moves">${moves}</div>
        <div class="bt-tools">
          <button type="button" class="tool" data-tool="bag">
            <svg viewBox="0 0 24 24" class="ico"><path d="M6 8h12l-1.2 11.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 8Z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/></svg>
            <span>가방</span>
          </button>
          <button type="button" class="tool" data-tool="switch" ${canSwitch ? '' : 'disabled'}>
            <svg viewBox="0 0 24 24" class="ico"><path d="M7 7h10l-3-3M17 17H7l3 3"/></svg>
            <span>교체</span>
          </button>
          ${isRaid
            ? `<button type="button" class="tool" data-tool="none" disabled><svg viewBox="0 0 24 24" class="ico"><path d="M12 6v6l4 2"/><circle cx="12" cy="12" r="8.5"/></svg><span>${Math.max(0, b.maxTurns - b.turn)}턴</span></button>`
            : `<button type="button" class="tool" data-tool="run"><svg viewBox="0 0 24 24" class="ico"><path d="M5 12h13l-4-4M18 12l-4 4"/></svg><span>도망</span></button>`}
          <button type="button" class="tool primary${this._autoRunning ? ' stop' : ''}" data-tool="auto" aria-label="${this._autoRunning ? '자동 전투 중지' : '자동 전투'}">
            <svg viewBox="0 0 24 24" class="ico"><path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z"/></svg>
            <span>${this._autoRunning ? '중지' : '자동'}</span>
          </button>
        </div>`;
    },

    pipsHtml() {
      const b = this.b;
      if (b.player.team.length < 2) return '';
      return b.player.team.map((c, i) =>
        `<span class="team-pip ${c.fainted ? '' : 'alive'} ${i === b.player.idx ? 'active' : ''}" title="${c.name}"></span>`).join('');
    },

    heroIntro() {
      const layer = this.root;
      const em = layer.querySelector('#btEnemyMon');
      if (em) {
        em.classList.add('appear');
      }
      if (global.SFX) {
        if (this.b.kind === 'raid') global.SFX.raidAppear();
        else global.SFX.encounter();
      }
      const w = layer.querySelector('#catchWrap');
      if (w) {
        w.innerHTML = `<div class="catch-ball intro" style="animation:ballThrow .75s var(--ease) forwards"></div>`;
        const sid = this._sid;
        setTimeout(() => {
          if (sid === this._sid && w) w.innerHTML = '';
        }, 700);
      }
      this.feed(`${active(this.b, 'e').name}이(가) 나타났다!`);
      const e0 = active(this.b, 'e');
      const sid0 = this._sid;
      setTimeout(() => {
        if (sid0 !== this._sid) return;
        if (global.SFX) global.SFX.cry(e0.id, e0.shiny, true);
      }, 420);
      this.bind();
    },

    bind() {
      const layer = this.root;
      if (!layer) return;
      const quit = layer.querySelector('#btQuit');
      if (quit) {
        quit.onclick = async () => {
          if (this.b && !this.b.over) {
            const yes = await global.UI.confirmBox('배틀에서 나갈까요?\n진행 상황은 사라집니다.', '나가기');
            if (!yes) return;
          }
          const b = this.b;
          this.close();
          if (this.opts && this.opts.onClose) this.opts.onClose(b);
        };
      }
      const controls = layer.querySelector('#btControls');
      if (!controls) return;

      const activate = (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        if (Date.now() - this._lastTap < 240) return;      // 터치/클릭 중복 방지
        const qb = t.closest('[data-qball]');
        if (qb) {
          this._lastTap = Date.now();
          const k = qb.dataset.qball;
          if (!S().itemCount(k)) { this.setMsg('볼이 없어요'); return; }
          this._ballOpen = false;
          if (!S().consume(k, 1)) { this.setMsg('볼이 없어요'); return; }
          this._lastBall = k;
          this.doAction({ type: 'ball', ball: k });
          return;
        }
        if (t.closest('[data-qballauto]')) {
          this._lastTap = Date.now();
          if (this._autoBall && this._autoBall.on) { this.stopAutoBall('stop'); return; }
          const last = this._lastBall || (this.b && this.b.missCount ? 'poke-ball' : 'poke-ball');
          this.startAutoBall(last);
          return;
        }
        if (t.closest('[data-qballclose]')) {
          this._lastTap = Date.now();
          this._ballOpen = false;
          this.refreshControls();
          this.setMsg('무엇을 할까?');
          return;
        }
        if (t.closest('[data-qballrun]')) {
          this._lastTap = Date.now();
          this._ballOpen = false;
          this.doAction({ type: 'run' });
          return;
        }
        const mv = t.closest('[data-move]');
        if (mv) {
          this._lastTap = Date.now();
          this.playerMove(+mv.dataset.move);
          return;
        }
        const tl = t.closest('[data-tool]');
        if (!tl || tl.disabled) return;
        this._lastTap = Date.now();
        const tool = tl.dataset.tool;
        if (tool === 'bag') this.openBag();
        else if (tool === 'switch') this.openSwitch();
        else if (tool === 'run') this.doAction({ type: 'run' });
        else if (tool === 'auto') this.requestAuto();      };

      // iOS: 손가락을 떼는 순간 바로 처리 → 클릭 지연/유실에도 반응
      let dx = 0, dy = 0, dt = 0;
      controls.addEventListener('pointerdown', (e) => {
        dx = e.clientX; dy = e.clientY; dt = Date.now();
      }, { passive: true });
      controls.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse') return;
        if (Math.abs(e.clientX - dx) > 14 || Math.abs(e.clientY - dy) > 14) return;
        if (Date.now() - dt > 700) return;
        activate(e);
      });
      controls.addEventListener('click', activate);
    },

    feed(text, kind) {
      const f = this.root && this.root.querySelector('#btFeed');
      if (!f || !text) return;
      const el = document.createElement('div');
      el.className = 'fl' + (kind ? ' ' + kind : '');
      el.textContent = text;
      f.innerHTML = '';
      f.appendChild(el);
    },

    setMsg(t) {
      const m = this.root && this.root.querySelector('#btMsg');
      if (m) m.textContent = t;
    },

    monEl(side) {
      return this.root ? this.root.querySelector(side === 'e' ? '#btEnemyMon' : '#btAllyMon') : null;
    },

    hpUpdate(side, hp, maxHp) {
      if (!this.root) return;
      const c = active(this.b, side);
      if (!c) return;
      const cur = hp === undefined ? c.hp : hp;
      const top = maxHp === undefined ? c.maxHp : maxHp;
      const pct = Math.max(0, Math.min(100, cur / (top || 1) * 100));
      const card = this.root.querySelector(`.hpcard[data-side="${side}"]`);
      if (!card) return;
      const bar = card.querySelector('.hpbar');
      bar.classList.toggle('low', pct <= 25);
      bar.classList.toggle('mid', pct > 25 && pct <= 55);
      bar.querySelector('i').style.width = pct + '%';
      card.querySelector('[data-hp]').textContent = `${Math.max(0, Math.round(cur))} / ${top}`;
    },

    refreshControls() {
      const controls = this.root && this.root.querySelector('#btControls');
      if (controls) controls.innerHTML = this.controlsHtml();
    },

    refresh() {
      const b = this.b;
      if (!b || !this.root) return;
      const em = this.root.querySelector('#btEnemyMon');
      const ai = this.root.querySelector('#btEnemyImg');
      const e = active(b, 'e');
      if (ai) {
        ai.dataset.megaBase = String(e.id);
        ai.dataset.id = Data.artIdFor(e); ai.dataset.shiny = e.shiny ? 1 : 0; delete ai.dataset.step;
        ai.onerror = () => PMG.imgError(ai);
        ai.onload = () => PMG.cacheArt(ai);
        ai.src = Data.art(Data.artIdFor(e), e.shiny);
        em && em.classList.toggle('mega', !!e.mega);
      }
      const al = this.root.querySelector('#btAllyImg');
      const p = active(b, 'p');
      if (al) {
        al.dataset.megaBase = String(p.id);
        al.dataset.id = Data.artIdFor(p); al.dataset.shiny = p.shiny ? 1 : 0; delete al.dataset.step;
        al.onerror = () => PMG.imgError(al);
        al.onload = () => PMG.cacheArt(al);
        al.src = Data.art(Data.artIdFor(p), p.shiny);
        const am = this.monEl('p');
        if (am) am.classList.toggle('mega', !!p.mega);
        const ab = this.root.querySelector('#btAccBack');
        const af = this.root.querySelector('#btAccFront');
        if (ab && af) {
          const ap = p.acc && global.Gacha ? global.Gacha.accParts(p.acc, p.accAdj) : { back: '', front: '' };
          ab.innerHTML = ap.back;
          af.innerHTML = ap.front;
        }
      }
      // 상대 교체/복귀 시 이전 연출 상태를 모두 지운다
      if (em) {
        em.classList.remove('faint', 'c-absorb', 'hit');
        if (e.hp > 0) em.style.opacity = '';
      }
      const controls = this.root.querySelector('#btControls');
      if (controls) controls.innerHTML = this.controlsHtml();
      const teams = this.root.querySelector('#btTeams');
      if (teams) teams.innerHTML = this.pipsHtml();
      const ce = this.root.querySelector('.hpcard[data-side="e"]');
      if (ce) ce.outerHTML = this.hpCardHtml('e');
      const cp = this.root.querySelector('.hpcard[data-side="p"]');
      if (cp) cp.outerHTML = this.hpCardHtml('p');
      const turn = this.root.querySelector('#btTurn');
      if (turn) turn.textContent = `턴 ${b.turn}${b.maxTurns ? '/' + b.maxTurns : ''}`;
    },

    playerMove(i) {
      if (this.busy || !this.b || this.b.over) return;
      this._ballOpen = false;
      const slot = active(this.b, 'p').moves[i];
      if (!slot || slot.pp <= 0) { this.setMsg('PP가 부족하다!'); return; }
      this.doAction({ type: 'move', index: i });
    },

    async doAction(action) {
      if (this.busy || !this.b || this.b.over) return;
      const sid = this._sid;
      const wasBall = !!(action && action.type === 'ball');
      if (!wasBall) this._ballOpen = false;
      this.busy = true;
      this.setLocked(true);
      let over = false;
      try {
        const ev = BattleEngine.act(this.b, action);
        await this.playEvents(ev, sid);
        over = !!(this.b && this.b.over);
        /* 볼이 빠져나오고 배틀이 계속되면 다음 내 턴에 볼 선택 바를 그대로 다시 연다 */
        if (wasBall && !over) this._ballOpen = true;
        if (sid === this._sid && this.b && !over) {
          this.refresh();
          this.setMsg(this._ballOpen ? '볼을 다시 던질까?' : '무엇을 할까?');
        }
      } catch (err) {
        if (sid === this._sid) this.recover(err);
      } finally {
        if (sid === this._sid) {
          this.busy = false;
          this._lockedAt = 0;
          this.setLocked(false);
        }
      }
      if (sid === this._sid && this.b && this.b.over && !this._finished) this.finish();
    },

    /** 연출 오류가 나도 입력과 턴 진행이 막히지 않도록 복구 */
    recover(err) {
      try { console.warn('[battle] 연출 복구:', err && err.message); } catch (e) { /* 무시 */ }
      this.catchClear();
      const stage = this.root && this.root.querySelector('.bt-stage');
      if (stage) stage.classList.remove('shake-soft', 'shake-big');
      ['e', 'p'].forEach((s) => {
        const m = this.monEl(s);
        if (m) m.classList.remove('hit', 'lunge', 'c-absorb');
      });
      this.busy = false;
      this._lockedAt = 0;
      this.setLocked(false);
      if (this.b && !this.b.over) {
        this.refresh();
        this.setMsg('무엇을 할까?');
      }
    },

    async playEvents(events, sid) {
      const my = sid === undefined ? this._sid : sid;
      for (const ev of events) {
        if (my !== this._sid) return;
        try {
          await this.playEvent(ev, my);
        } catch (err) {
          if (my === this._sid) this.recover(err);
        }
      }
    },

    async playEvent(ev, my) {
      switch (ev.t) {
        case 'msg':
          this.feed(ev.text, ev.kind);
          await this.wait(430);
          break;
        case 'shield': {
          /* 15차 패치 — 메가 쉴드 차단 / 파괴 연출 */
          const card = this.root && this.root.querySelector('.hpcard[data-side="e"]');
          if (card) {
            card.classList.add(ev.broken ? 'shield-break' : 'shield-block');
            setTimeout(() => { if (card.parentNode) card.classList.remove('shield-break', 'shield-block'); }, 900);
          }
          if (global.SFX) { try { ev.broken ? global.SFX.mega() : global.SFX.beam(); } catch (e) { /* 무시 */ } }
          this.feed(ev.text, ev.broken ? 'eff' : 'shield');
          await this.wait(ev.broken ? 780 : 560);
          if (ev.broken && this.b) this.refresh();
          break;
        }
        case 'dmg':
          if (global.SFX) global.SFX.hit(ev.eff, ev.crit);
          // 5차 패치: 교체가 이미 반영된 엔진 상태 대신 이벤트에 실린 HP를 그대로 쓴다
          // (기절 직전에 다음 포켓몬의 HP로 튀는 현상 방지)
          this.hpUpdate(ev.side, ev.hp, ev.maxHp);
          await this.hitSequence(ev, my);
          break;
        case 'faint': {
          if (global.SFX) global.SFX.faint();
          const mon = this.monEl(ev.side);
          if (mon) {
            mon.classList.remove('hit', 'lunge');
            void mon.offsetWidth;
            mon.classList.add('faint');
          }
          this.feed(`${ev.name}은(는) 쓰러졌다!`);
          this.setMsg(`${ev.name}은(는) 쓰러졌다!`);
          // 기절 연출이 완전히 끝날 때까지 기다린다 → 그 다음에 교체 연출
          await this.wait(980);
          break;
        }
        case 'send': {
          // 기절 직후의 교체라면 '쓰러졌다!' 연출 뒤에 한 박자 더 쉰다
          await this.wait(ev.afterFaint ? 420 : 180);
          if (my !== this._sid) return;
          this.feed(ev.auto ? `${ev.name}이(가) 나왔다!` : `가라! ${ev.name}!`);
          this.refresh();
          if (global.SFX && this.b) {
            const sent = active(this.b, ev.side);
            if (sent) global.SFX.cry(sent.id, sent.shiny, true);
          }
          const mon = this.monEl('p');
          if (mon) {
            mon.classList.remove('appear', 'faint', 'c-absorb');
            void mon.offsetWidth;
            mon.classList.add('appear');
          }
          if (ev.side === 'e') {
            const em = this.monEl('e');
            if (em) {
              em.classList.remove('appear');
              void em.offsetWidth;
              em.classList.add('appear');
            }
          }
          await this.wait(420);
          break;
        }
        case 'heal':
          if (global.SFX) global.SFX.heal();
          this.hpUpdate('p');
          this.feed('체력을 회복했다!');
          await this.wait(320);
          break;
        case 'throw':
          await this.catchThrow(ev.ball, { target: this.monEl('e'), monEl: this.monEl('e') });
          break;
        case 'shake':
          await this.catchWiggle(ev.shakes);
          await this.wait(150);
          await this.catchEscape();
          break;
        case 'caught':
          // 잡힐 때도 볼이 1~3회 찰랑찰랑 흔들린 뒤 딸깍
          await this.catchWiggle(Math.min(3, Math.max(1, ev.shakes || 3)));
          await this.wait(120);
          await this.catchWin();
          this.shakeStage('soft');
          this.screenFlash('catch');
          this.feed(`신난다! ${ev.name}을(를) 잡았다!`, 'good');
          await this.wait(420);
          break;
        case 'end':
          await this.wait(150);
          break;
        default:
          break;
      }
    },

    /* ---------------- 타격 연출 ---------------- */
    async hitSequence(ev, my) {
      const attSide = ev.side === 'e' ? 'p' : 'e';
      const att = this.monEl(attSide);
      const def = this.monEl(ev.side);
      if (att) {
        att.style.setProperty('--lunge', (ev.side === 'e' ? 24 : -24) + 'px');
        att.classList.remove('lunge');
        void att.offsetWidth;
        att.classList.add('lunge');
      }
      const sig = signatureFor(ev.type, ev.moveId);
      if (sig) {
        // 대표 기술: 내 쪽에서 상대를 향해 빔/투사체가 실제로 날아간다
        this.castSignature(attSide, ev.side, sig);
        this.setMsg(`${ev.moveName || '기술'}!`);
        await this.wait(SIG_LEAD[sig] || 240);
      } else {
        await this.wait(120);
      }
      if (my !== this._sid) return;
      if (def) {
        def.classList.remove('hit');
        void def.offsetWidth;
        def.classList.add('hit');
      }
      if (!sig) this.spawnTypeFx(ev.side, ev.type);
      this.hitFlash(ev.side, ev.type, ev.eff >= 2 || ev.crit);
      this.floatNum(ev.side, ev.amount, ev.eff, ev.crit);
      if (ev.crit) this.feed('급소에 맞았다!', 'crit');
      this.shakeStage(ev.eff >= 2 || ev.crit ? 'big' : 'soft');
      await this.wait(sig ? 520 : 470);
    },

    /** 7차 패치 — 맞은 쪽에 짧게 번지는 히트 플래시 (자동 전투에서는 더 은은하게) */
    hitFlash(side, type, strong) {
      const host = this.root && this.root.querySelector('#btFx');
      const mon = this.monEl(side);
      if (!host || !mon) return null;
      const hr = host.getBoundingClientRect();
      const mr = mon.getBoundingClientRect();
      if (!mr.width) return null;
      const el = document.createElement('div');
      el.className = 'hit-flash' + (strong ? ' strong' : '') + (this._autoRunning ? ' auto' : '');
      el.style.setProperty('--flash', global.PType && PType.color ? PType.color(type) : '#ffffff');
      el.style.left = (mr.left + mr.width / 2 - hr.left) + 'px';
      el.style.top = (mr.top + mr.height * 0.48 - hr.top) + 'px';
      el.style.width = Math.round(mr.width * 0.86) + 'px';
      el.style.height = Math.round(mr.width * 0.86) + 'px';
      host.appendChild(el);
      setTimeout(() => { if (el.parentNode) el.remove(); }, 300);
      return el;
    },

    /** 화면 전체가 아주 짧게 밝아지는 플래시 (포획 성공 등 큰 순간에만) */
    screenFlash(kind) {
      if (this._autoRunning) return null;          // 자동 연속에서는 과하지 않게
      const layer = document.getElementById('modalLayer');
      const host = document.body;
      if (!host) return null;
      const el = document.createElement('div');
      el.className = 'battle-flash ' + (kind || 'good');
      host.appendChild(el);
      setTimeout(() => el.remove(), 420);
      return el;
    },

    /** 대표 기술 시그니처 연출을 배치하고 재생 */
    castSignature(attSide, defSide, kind) {
      const host = this.root && this.root.querySelector('#btFx');
      if (!host) return null;
      const a = this.monEl(attSide), d = this.monEl(defSide);
      if (!a || !d) return null;
      const hr = host.getBoundingClientRect();
      const ar = a.getBoundingClientRect(), dr = d.getBoundingClientRect();
      if (!ar.width || !dr.width) return null;
      const x1 = ar.left + ar.width * 0.5 - hr.left;
      const y1 = ar.top + ar.height * 0.44 - hr.top;
      const x2 = dr.left + dr.width * 0.5 - hr.left;
      const y2 = dr.top + dr.height * 0.46 - hr.top;
      const dx = x2 - x1, dy = y2 - y1;
      const geome = {
        x1, y1, x2, y2, w: hr.width, h: hr.height,
        len: Math.max(70, Math.hypot(dx, dy)),
        ang: Math.atan2(dy, dx) * 180 / Math.PI
      };
      const wrap = document.createElement('div');
      wrap.innerHTML = sigHtml(kind, geome);
      const el = wrap.firstElementChild;
      if (!el) return null;
      host.appendChild(el);
      setTimeout(() => { if (el.parentNode) el.remove(); }, 1500);
      if (global.SFX) {
        if (kind === 'thunder-sky') global.SFX.thunder && global.SFX.thunder();
        else if (kind === 'solar-beam' || kind === 'flame-blast' || kind === 'flame-throw') global.SFX.beam && global.SFX.beam(kind);
        else global.SFX.beam && global.SFX.beam(kind);
      }
      return el;
    },

    shakeStage(kind) {
      const stage = this.root && this.root.querySelector('.bt-stage');
      if (!stage) return;
      /* 7차 패치 — 자동 연속 도전에서는 흔들림을 한 단계 약하게 (과하지 않게) */
      if (this._autoRunning) kind = kind === 'big' ? 'soft' : 'tiny';
      stage.classList.remove('shake-soft', 'shake-big', 'shake-tiny');
      void stage.offsetWidth;
      stage.classList.add(kind === 'big' ? 'shake-big' : kind === 'tiny' ? 'shake-tiny' : 'shake-soft');
      clearTimeout(this._shakeT);
      this._shakeT = setTimeout(() => stage.classList.remove('shake-soft', 'shake-big', 'shake-tiny'), 420);
    },

    spawnTypeFx(side, type) {
      const host = this.root && this.root.querySelector('#btFx');
      const mon = this.monEl(side);
      if (!host || !mon) return null;
      const hr = host.getBoundingClientRect();
      const mr = mon.getBoundingClientRect();
      const wrap = document.createElement('div');
      wrap.innerHTML = typeFxHtml(type);
      const el = wrap.firstElementChild;
      if (!el) return null;
      el.style.left = (mr.left + mr.width / 2 - hr.left) + 'px';
      el.style.top = (mr.top + mr.height * 0.52 - hr.top) + 'px';
      el.style.setProperty('--fx-dir', side === 'p' ? '-1' : '1');
      host.appendChild(el);
      setTimeout(() => { if (el.parentNode) el.remove(); }, 1000);
      return el;
    },

    typeFxHtml,
    signatureFor,
    sigHtml,

    /* ---------------- 포획 연출 ---------------- */
    async catchThrow(ballId, opts) {
      opts = opts || {};
      const w = this.root && this.root.querySelector('#catchWrap');
      if (!w) return null;
      this.catchClear();
      const target = opts.target || this.monEl('e');
      const hr = w.getBoundingClientRect();
      let x = hr.width / 2, y = hr.height * 0.42;
      if (target) {
        const tr = target.getBoundingClientRect();
        if (tr.width) {
          x = tr.left + tr.width / 2 - hr.left;
          y = tr.top + tr.height * 0.55 - hr.top;
        }
      }
      const monEl = opts.monEl || target;
      w.classList.add('catching');
      w.innerHTML = `<div class="cfx" id="cfxRoot">
        <div class="cfx-ball cx-${ballId || 'poke-ball'}" style="left:${x}px;top:${y}px"></div>
        <div class="cfx-flash" style="left:${x}px;top:${y}px"></div>
      </div>`;
      const ball = w.querySelector('.cfx-ball');
      const flash = w.querySelector('.cfx-flash');
      if (global.SFX) global.SFX.ballThrow();
      await this.wait(400);
      if (flash) flash.classList.add('on');
      if (monEl) monEl.classList.add('c-absorb');
      await this.wait(250);
      this._catch = { host: w, ball, flash, mon: monEl, x, y };
      return this._catch;
    },

    async catchWiggle(n) {
      const fx = this._catch;
      if (!fx || !fx.ball) return;
      const times = Math.max(1, Math.min(3, n === undefined ? 1 : n));
      for (let i = 0; i < times; i++) {
        fx.ball.classList.remove('wiggle');
        void fx.ball.offsetWidth;
        fx.ball.classList.add('wiggle');
        if (global.SFX) global.SFX.shake(1);
        /* 7차 패치 — 볼이 찰랑일 때 초미세 흔들림(손맛) */
        this.shakeStage('tiny');
        await this.wait(430);
      }
    },

    async catchWin() {
      const fx = this._catch;
      if (!fx) return;
      if (fx.ball) {
        fx.ball.classList.remove('wiggle');
        fx.ball.classList.add('done');
      }
      this.burstAt(fx.host, fx.x, fx.y, 'gold', 24);
      if (global.SFX) global.SFX.catchSuccess();
      await this.wait(720);
      this.catchClear();
    },

    async catchEscape() {
      const fx = this._catch;
      if (!fx) return;
      if (fx.ball) {
        fx.ball.classList.remove('wiggle');
        fx.ball.classList.add('break');
      }
      this.burstAt(fx.host, fx.x, fx.y, 'smoke', 16);
      if (fx.mon) {
        fx.mon.classList.remove('c-absorb');
        void fx.mon.offsetWidth;
        fx.mon.classList.add('appear');
      }
      if (global.SFX) global.SFX.catchBreak();
      await this.wait(560);
      this.catchClear();
    },

    burstAt(host, x, y, kind, n) {
      if (!host) return;
      const el = document.createElement('div');
      el.className = 'cfx-burst cfx-' + kind;
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      let html = '';
      for (let i = 0; i < (n || 16); i++) {
        const a = (i / (n || 16)) * 360 + Math.random() * 20;
        const d = 40 + Math.random() * (kind === 'smoke' ? 80 : 130);
        const sz = kind === 'smoke' ? 10 + Math.random() * 16 : 5 + Math.random() * 9;
        const dl = (Math.random() * 0.16).toFixed(2);
        const t = (0.5 + Math.random() * 0.5).toFixed(2);
        html += `<i style="--a:${a.toFixed(0)}deg;--d:${d.toFixed(0)}px;--s:${sz.toFixed(1)}px;--delay:${dl}s;--t:${t}s"></i>`;
      }
      el.innerHTML = html;
      host.appendChild(el);
      setTimeout(() => { if (el.parentNode) el.remove(); }, 1500);
    },

    catchClear() {
      this._catch = null;
      const w = this.root && this.root.querySelector('#catchWrap');
      if (w) {
        w.innerHTML = '';
        w.classList.remove('catching');
      }
    },

    floatNum(side, amount, eff, crit) {
      const layer = document.getElementById('fxText');
      const mon = this.monEl(side);
      if (!layer || !mon) return;
      const el = document.createElement('div');
      el.className = 'fx-num';
      el.textContent = (crit ? '★' : '') + amount;
      el.style.color = eff >= 2 ? '#ffe17a' : eff === 0 ? '#9fb0d0' : eff < 1 ? '#b8c4dd' : '#fff';
      const anchor = mon.getBoundingClientRect();
      el.style.left = (anchor.left + anchor.width / 2) + 'px';
      el.style.top = (anchor.top + anchor.height * 0.25) + 'px';
      layer.appendChild(el);
      setTimeout(() => el.remove(), 1100);
    },

    /* ---------------- 자동 진행 ---------------- */
    /** 10차 패치 — '자동' 버튼: 연속 도전이 가능한 전투면 절전 모드를 먼저 묻는다 */
    requestAuto() {
      if (this._autoRunning) { this.stopAuto(); return; }
      const kind = (this.b && this.b.kind) || '';
      const chainable = kind === 'wild' || kind === 'trainer' || kind === 'gym';
      if (chainable && global.Screens && global.Screens.askBattleAuto) {
        global.Screens.askBattleAuto(this);
        return;
      }
      this.autoPlay();
    },

    async autoPlay() {
      if (this._autoRunning) { this.stopAuto(); return; }
      if (this.busy || !this.b || this.b.over) return;
      const sid = this._sid;
      this._autoRunning = true;
      this._autoStop = false;
      this._ballOpen = false;
      this.refreshControls();
      this.setMsg('자동 전투 중… (중지 버튼으로 멈출 수 있어요)');
      try {
        while (this.b && !this.b.over && sid === this._sid && !this._autoStop) {
          /* 15차 패치 — 백그라운드에서는 여기서 멈춰 선다 (복귀하면 이어서 진행) */
          if (this._farmPaused) {
            await this.parkFarm();
            if (!this.b || sid !== this._sid || this.b.over) break;
            continue;
          }
          this.busy = true;
          this.setLocked(true);
          const ev = BattleEngine.autoStepSmart(this.b);
          await this.playEvents(ev, sid);
          if (sid !== this._sid) return;
          this.busy = false;
          this.setLocked(false);
          if (this.b.over || this._autoStop) break;
          this.refresh();
          await this.wait(240);
        }
      } catch (err) {
        if (sid === this._sid) this.recover(err);
      } finally {
        if (sid === this._sid) {
          this._autoRunning = false;
          this.busy = false;
          this._lockedAt = 0;
          this.setLocked(false);
          this.refreshControls();
          if (this.b && !this.b.over) this.setMsg('무엇을 할까?');
        }
      }
      if (sid === this._sid && this.b && this.b.over && !this._finished) this.finish();
    },

    /** 자동 전투 중지 (현재 연출/턴이 끝난 뒤 멈춘다) */
    /** 7차 패치 — 첫 투척 실패 후 같은 볼을 잡히거나 볼이 떨어질 때까지 자동으로 던진다 */
    startAutoBall(ball) {
      if (!this.b || this.b.over) return false;
      this._autoBall = { on: true, ball: ball || 'poke-ball' };
      this.setMsg('자동 볼 던지기 시작… (중지할 수 있어요)');
      this._autoBallLoop();
      this.refreshControls();
      return true;
    },
    stopAutoBall(reason) {
      const ab = this._autoBall;
      if (!ab) return;
      ab.on = false;
      if (reason === 'empty') this.setMsg('볼이 다 떨어졌어요');
      else if (reason === 'stop') this.setMsg('자동 투척을 멈췄어요');
      else if (reason === 'no') this.setMsg('지금은 볼을 던질 수 없어요');
      this.refreshControls();
    },
    async _autoBallLoop() {
      const ab = this._autoBall;
      if (!ab) return;
      const sid = this._sid;
      try {
        while (ab.on && this.b && !this.b.over) {
          if (sid !== this._sid) break;                       // 화면이 새로 그려졌으면 중단
          if (this._farmPaused) {                             // 15차 패치 — 백그라운드에서는 멈춰 선다
            await this.parkFarm();
            if (sid !== this._sid || !this.b || this.b.over) break;
            continue;
          }
          if (!this.b.canCatch) { this.stopAutoBall('no'); break; }
          if (this.busy) { await this.wait(120); continue; }   // 연출 중이면 기다렸다 던진다 (볼 낭비 방지)
          if (S().itemCount(ab.ball) <= 0) { this.stopAutoBall('empty'); break; }
          if (!S().consume(ab.ball, 1)) { this.stopAutoBall('empty'); break; }
          this._ballOpen = true;
          await this.doAction({ type: 'ball', ball: ab.ball });
          if (!ab.on || sid !== this._sid || !this.b || this.b.over) break;
          await this.wait(520);
        }
      } catch (err) {
        /* 어떤 오류가 나도 자동 투척은 반드시 멈춘다 (버튼이 '중지'로 남지 않게) */
        try { console.warn('[battle] 자동 볼 중지:', err && err.message); } catch (e) { /* 무시 */ }
      } finally {
        ab.on = false;
        if (sid === this._sid) this.refreshControls();
      }
    },

    stopAuto() {
      this._autoStop = true;
      this.setMsg('자동 전투를 멈춥니다…');
      try { if (this.opts && typeof this.opts.onAutoStop === 'function') this.opts.onAutoStop(); } catch (e) { /* 무시 */ }
    },

    async openBag() {
      if (this.busy || !this.b || this.b.over) return;
      const isRaid = this.b.kind === 'raid';
      const list = Object.keys(GameData.BALLS).filter(k => k !== 'premier-ball');
      const html = `<div class="sheet-grip"></div><h3>가방</h3>
        <p class="sheet-sub">상대의 체력을 깎을수록 포획률이 올라갑니다.</p>
        <div style="display:grid;gap:8px;margin-top:14px">
          ${list.map(k => {
            const ball = GameData.BALLS[k];
            const n = S().itemCount(k);
            return `<button class="row" data-ball="${k}" ${n ? '' : 'disabled style="opacity:.4"'}>
              <div class="thumb" style="font-size:20px">${ball.icon}</div>
              <div class="grow"><div class="r-title">${ball.name} <span style="font-size:11px;color:var(--ink-mute)">×${n}</span></div>
              <div class="r-sub">${ball.desc}</div></div>
              <div class="r-right">${isRaid ? '<span style="font-size:10px">레이드 불가</span>' : `<span style="font-size:11px;font-weight:800;color:#ffe7a3">던지기</span>`}</div>
            </button>`;
          }).join('')}
          <button class="row" data-item="oran-berry">
            <div class="thumb" style="font-size:20px">🍇</div>
            <div class="grow"><div class="r-title">나무열매 <span style="font-size:11px;color:var(--ink-mute)">×${S().itemCount('oran-berry')}</span></div>
            <div class="r-sub">체력을 35% 회복</div></div>
          </button>
        </div>`;
      const picked = await global.UI.modal(html, (root) => {
        root.querySelectorAll('[data-ball]').forEach(btn => {
          btn.onclick = () => {
            const k = btn.dataset.ball;
            if (!S().consume(k, 1)) return;
            global.UI.closeModal();
            this.doAction({ type: 'ball', ball: k });
          };
        });
        root.querySelectorAll('[data-item]').forEach(btn => {
          btn.onclick = () => {
            if (!S().consume('oran-berry', 1)) { global.UI.toast('나무열매가 없다'); return; }
            global.UI.closeModal();
            this.doAction({ type: 'item', item: 'oran-berry' });
          };
        });
      });
      return picked;
    },

    async openSwitch() {
      if (this.busy || !this.b || this.b.over) return;
      const b = this.b;
      const options = b.player.team.map((c, i) => ({ c, i })).filter(x => !x.c.fainted && x.i !== b.player.idx);
      const html = `<div class="sheet-grip"></div><h3>교체</h3>
        <p class="sheet-sub">교체하면 상대가 먼저 공격합니다.</p>
        <div style="display:grid;gap:8px;margin-top:14px">
          ${options.map(({ c, i }) => `<button class="row" data-sw="${i}">
            <div class="thumb"><img src="${Data.art(c.id, c.shiny)}" alt=""></div>
            <div class="grow"><div class="r-title">${c.name}</div><div class="r-sub">Lv.${c.lv} · HP ${c.hp}/${c.maxHp}</div></div>
            <div class="r-right">${c.types.map(t => `<span class="chip type" style="background:${PType.color(t)};font-size:9px">${PType.ko(t)}</span>`).join('')}</div>
          </button>`).join('') || '<p class="sheet-sub">교체할 수 있는 친구가 없습니다.</p>'}
        </div>`;
      global.UI.modal(html, (root) => {
        root.querySelectorAll('[data-sw]').forEach(btn => {
          btn.onclick = () => {
            global.UI.closeModal();
            this.doAction({ type: 'switch', index: +btn.dataset.sw });
          };
        });
      });
    },

    async finish() {
      if (this._finished) return;
      this._finished = true;
      await this.wait(300);
      if (!this.b) return;
      if (this.opts && this.opts.onFinish) this.opts.onFinish(this.b, this);
      else this.showResult();
    },

    showResult() {
      const b = this.b;
      if (!b || !this.root) return;
      const r = b.result || {};
      const win = r.win;
      const e = active(b, 'e');
      const html = `<div class="result-card">
        <h3>${win ? (r.caught ? '포획 성공!' : '승리!') : r.reason === 'run' ? '도망쳤다' : '패배…'}</h3>
        <p class="rc-sub">${win ? `${e.name}을(를) 이겼다.` : r.reason === 'timeout' ? '제한 턴을 모두 사용했다.' : '다음엔 더 강해져서 도전하자.'}</p>
        <div class="rc-art"><img src="${Data.art(e.id, e.shiny)}" alt=""></div>
        <div class="rc-actions">
          <button class="btn primary wide" onclick="BattleView.close()">확인</button>
        </div>
      </div>`;
      const wrap = document.createElement('div');
      wrap.className = 'result';
      wrap.innerHTML = html;
      this.root.appendChild(wrap);
    }
  };

  global.BattleEngine = BattleEngine;
  global.BattleView = BattleView;
  global.BattleFx = { typeFxHtml, signatureFor, sigHtml, MOVE_SIG };
})(window);
