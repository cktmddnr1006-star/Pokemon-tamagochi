#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
balance_sim.py — 7차 패치 최고 난이도 밸런스 시뮬레이션

Lv.100 으로 잘 키운 파티(IV 30 · ★강화 +5 · 14마리 박스)가 각 탭의 '최고 난이도'를
실제 게임과 똑같은 옵션·자동 편성으로 몇 % 확률로 깨는지 quickjs 안에서 수백 번 돌려 잽니다.

사용법:
  python3 tests/balance_sim.py            # 시뮬레이션 + 목표 범위 검사
  python3 tests/balance_sim.py --verbose  # 보스별 승률까지 출력

목표: 각 최고 난이도 평균 승률 60~85% (아슬아슬하게 깨지는 수준)
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRIALS = int(os.environ.get("SIM_TRIALS", "300"))
TARGET_LO, TARGET_HI = 60.0, 85.0

try:
    import quickjs
except ImportError:
    print("quickjs가 필요합니다:  pip install --user quickjs")
    sys.exit(2)


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


JS_HARNESS = r"""
(function () {
  var BOX_IDS = [6, 150, 445, 130, 376, 248, 249, 145, 68, 254, 282, 464, 373, 94,
                 143, 59, 9, 131, 448, 384, 149, 212, 635, 468, 477, 135, 3];
  function mk(id, mega) {
    var c = State.creature(id, { level: 100, iv: [30, 30, 30, 30, 30, 30], shiny: false });
    c.enhance = 5;
    c.mega = !!mega;
    c.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 100 };
    return c;
  }
  /** 잘 키운 Lv.100 박스 — 메가 리자몽 파트너 + 13마리 */
  function setup() {
    var team = BOX_IDS.map(function (id, i) { return mk(id, i === 0); });
    State.s.flags.started = true;
    State.s.partner = team[0];
    State.s.box = team.slice(1);
    State.s.trainer.coins = 100000;
    State.s.raid.freeSlot = null;
    State.s.raid.passesByTier = { 1: 9, 3: 9, 5: 9 };
    return team;
  }

  function rate(opts, n) {
    var win = 0, timeouts = 0, fainted = 0;
    for (var i = 0; i < n; i++) {
      var b = BattleEngine.simulate(opts);
      if (b.result && b.result.win) win++;
      else if (b.result && b.result.reason === 'timeout') timeouts++;
      else fainted++;
    }
    return { win: win, n: n, pct: Math.round(win * 1000 / n) / 10, timeout: timeouts, lose: fainted };
  }

  /** 레이드 — 게임의 자동 편성(State.raidTeam)과 같은 팀으로 */
  function raid5(species, n, teamOverride) {
    var cfg = GameData.RAID.tiers[5];
    var team = teamOverride || State.raidTeam(5, species);
    var lv = State.raidBossLevel(5, team.reduce(function (a, c) { return Math.max(a, c.lv); }, 1));
    return rate({
      kind: 'raid', playerTeam: team,
      enemySpecs: [{ species: species, level: lv, hpMul: cfg.hpMul, boss: true }],
      canCatch: false, canRun: false, maxTurns: cfg.turnLimit,
      aiRandom: 0.12, enemyDmg: cfg.enemyDmg, playerHpMul: cfg.playerHpMul
    }, n);
  }

  function colosseum(boss, minions, n) {
    var cfg = GameData.COLOSSEUM;
    var team = State.colosseumTeam();
    return rate({
      kind: 'colosseum', playerTeam: team,
      enemySpecs: [{ species: boss, level: cfg.bossLv, hpMul: cfg.hpMul, boss: true }]
        .concat(minions.map(function (id) { return { species: id, level: cfg.minionLv, hpMul: cfg.minionHpMul, boss: false }; })),
      canCatch: false, canRun: false, maxTurns: cfg.turnLimit,
      aiRandom: cfg.aiRandom, enemyDmg: cfg.enemyDmg, playerHpMul: cfg.playerHpMul
    }, n);
  }

  function challenge(key, bosses, n) {
    // 오늘의 규칙(타입 제한·밴 등)은 그대로 두고, 보스만 대표 5종으로 바꿔 평균을 낸다
    var t = GameContent.CH_TIERS.filter(function (x) { return x.key === key; })[0];
    var pool = State.challengePool(key);
    var acc = 0, each = {};
    bosses.forEach(function (sp) {
      var team = State.bestTeamFor(sp, t.party, pool);
      var lv = State.challengeBossLevel(t, 100);
      var r = rate({
        kind: 'challenge', playerTeam: team,
        enemySpecs: [{ species: sp, level: lv, hpMul: t.hpMul, boss: true }],
        canCatch: false, canRun: false, maxTurns: t.turnLimit,
        aiRandom: 0.12, enemyDmg: t.enemyDmg, playerHpMul: t.playerHpMul
      }, n);
      each[Data.name(sp)] = r;
      acc += r.pct;
    });
    return { pct: Math.round(acc / bosses.length * 10) / 10, each: each };
  }

  function trainer(tid, n) {
    var t = GameData.TRAINERS.filter(function (x) { return x.id === tid; })[0]
         || GameData.GYMS.filter(function (x) { return x.id === tid; })[0];
    var isGym = t.gym !== undefined;
    var partner = State.s.partner;
    var team = [partner].concat(State.s.box.slice().sort(function (a, b) { return b.lv - a.lv; })).slice(0, 3);
    return rate({
      kind: isGym ? 'gym' : 'trainer', playerTeam: team,
      enemySpecs: t.team.map(function (m) { return { species: m.id, level: m.lv }; }),
      canCatch: false, canRun: false, aiRandom: isGym ? 0.07 : 0.18,
      enemyDmg: isGym ? 0.78 : 0.84
    }, n);
  }

  var __sim = function (n) {
    setup();
    var out = { raid5: {}, colosseum: {}, legend: null, champion: null, ace: null };
    var raidBosses = [150, 249, 384, 445, 248];
    var acc = 0;
    raidBosses.forEach(function (id) {
      var r = raid5(id, n);
      out.raid5[Data.name(id)] = r;
      acc += r.pct;
    });
    out.raid5.avg = Math.round(acc / raidBosses.length * 10) / 10;
    var colos = [[150, [149, 448]], [384, [445, 373]], [483, [376, 130]]];
    var cacc = 0;
    colos.forEach(function (x) {
      var r = colosseum(x[0], x[1], n);
      out.colosseum[Data.name(x[0])] = r;
      cacc += r.pct;
    });
    out.colosseum.avg = Math.round(cacc / colos.length * 10) / 10;
    var lacc = 0; out.legendEach = {};
    var lbosses = [150, 249, 384, 445, 248];
    var lg = challenge('legend', lbosses, n);
    out.legend = lg;
    out.legendEach = lg.each;
    out.legend.pct = lg.pct;
    out.champion = trainer('g_champion', n);
    out.ace = trainer('t_ace', n);
    return out;
  };
  globalThis.__sim = __sim;
})();
"""


def main():
    verbose = "--verbose" in sys.argv
    ctx = quickjs.Context()
    ctx.eval("var window = globalThis; globalThis.self = globalThis;")
    ctx.eval("""
    var __store = {};
    var localStorage = {
      getItem: function(k){ return Object.prototype.hasOwnProperty.call(__store,k) ? __store[k] : null; },
      setItem: function(k,v){ __store[k] = String(v); },
      removeItem: function(k){ delete __store[k]; }
    };
    var navigator = { serviceWorker: null };
    var document = { addEventListener: function(){}, getElementById: function(){ return null; },
                     querySelectorAll: function(){ return []; } };
    var window = globalThis;
    """)
    db_json = read("data/pokemon_db.json")
    for f in ["js/types.js", "js/data.js", "js/content.js", "js/gacha.js", "js/state.js", "js/battle.js"]:
        ctx.eval(read(f))
    ctx.eval("globalThis.__DB__ = JSON.parse(" + json.dumps(db_json) + ");")
    ctx.eval("""
    Data.db = globalThis.__DB__;
    Data.ready = true;
    Data._buildPools();
    GameContent.setClock('2026-11-23T10:00:00+09:00');
    State.load();
    """)
    ctx.eval(JS_HARNESS)
    res = json.loads(ctx.eval("JSON.stringify(__sim(%d))" % TRIALS))

    def line(label, r):
        print(f"  {label:<26} 승률 {r['pct']:>5.1f}%  ({r['win']}/{r['n']})  타임아웃 {r['timeout']} · 전멸 {r['lose']}")

    print("=" * 74)
    print(" 7차 패치 — 최고 난이도 밸런스 (Lv.100 · IV30 · ★+5, 게임 자동 편성, %d회씩)" % TRIALS)
    print("=" * 74)
    print("\n[5성 레이드]")
    if verbose:
        for k, v in res["raid5"].items():
            if k != "avg":
                line(k, v)
    print(f"  평균 승률 {res['raid5']['avg']:.1f}%")
    print("\n[메가 콜로세움]")
    if verbose:
        for k, v in res["colosseum"].items():
            if k != "avg":
                line(k, v)
    print(f"  평균 승률 {res['colosseum']['avg']:.1f}%")
    print("\n[스페셜 챌린지 10성]")
    if verbose:
        for k, v in res["legendEach"].items():
            line(k, v)
    print(f"  평균 승률 {res['legend']['pct']:.1f}%")
    print("\n[체육관 챔피언]")
    line("챔피언", res["champion"])
    print("\n[최고 연습상대]")
    line("엘리트 트레이너", res["ace"])

    checks = [
        ("5성 레이드", res["raid5"]["avg"]),
        ("메가 콜로세움", res["colosseum"]["avg"]),
        ("10성 챌린지", res["legend"]["pct"]),
        ("체육관 챔피언", res["champion"]["pct"]),
        ("최고 연습상대", res["ace"]["pct"]),
    ]
    print("\n" + "-" * 74)
    bad = []
    for name, pct in checks:
        good = TARGET_LO <= pct <= TARGET_HI
        print(f"  [{'OK  ' if good else 'FAIL'}] {name:<14} {pct:5.1f}%   목표 {TARGET_LO:.0f}~{TARGET_HI:.0f}%")
        if not good:
            bad.append(name)
    print("-" * 74)
    print("결과:", "ALL PASS ✅" if not bad else "범위 밖 ❌ " + ", ".join(bad))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
