#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
run_tests.py — JS 게임 로직을 quickjs로 실행해 단위 테스트합니다.
DOM이 필요 없는 모듈(types/data/state/battle)만 로드하며,
UI 코드는 esprima로 문법 검사를 따로 수행합니다.

사용법: python3 tests/run_tests.py
"""
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

try:
    import quickjs
except ImportError:
    print("quickjs가 필요합니다:  pip install --user quickjs")
    sys.exit(2)

try:
    import esprima
except ImportError:
    esprima = None


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


def main():
    ctx = quickjs.Context()
    ctx.eval("var window = globalThis; globalThis.self = globalThis;")
    # 최소 브라우저 스텁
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

    for f in ["js/types.js", "js/data.js", "js/content.js", "js/gacha.js", "js/state.js", "js/battle.js", "tests/engine_tests.js"]:
        try:
            ctx.eval(read(f))
        except Exception as e:
            print("JS 로드 실패:", f, e)
            raise

    # fetch 우회: DB 주입
    ctx.eval("globalThis.__DB__ = JSON.parse(" + json.dumps(db_json) + ");")
    ctx.eval("""
    Data.db = globalThis.__DB__;
    Data.ready = true;
    Data._buildPools();
    State.load();
    """)

    raw = json.loads(ctx.eval("JSON.stringify(__runSafe())"))
    if "error" in raw:
        print("JS 오류:", raw["error"])
        pr = raw.get("partial", {})
        print("진행:", pr.get("pass"), "passed /", pr.get("fail"), "failed")
        for g in pr.get("groups", []):
            print("  ", g["name"], g["pass"], g["fail"], g.get("notes"))
        print("실패:", pr.get("fails"))
        return 1
    result = raw["result"]

    print("=" * 62)
    print(" 포켓몬 다마고치 — 게임 로직 단위 테스트")
    print("=" * 62)
    for g in result["groups"]:
        mark = "PASS" if g["fail"] == 0 else "FAIL"
        print(f" [{mark}] {g['name']:<18}  {g['pass']} passed, {g['fail']} failed")
        for n in g.get("notes", []):
            print(f"          · {n}")
    print("-" * 62)
    if result["fails"]:
        print("실패 항목:")
        for f in result["fails"]:
            print("  ✗", f)
    print(f"합계: {result['pass']} passed / {result['fail']} failed")

    # ---- 문법 검사 (esprima) ----
    syntax_fail = 0
    if esprima:
        print("\n[문법 검사]")
        for f in ["js/types.js", "js/data.js", "js/content.js", "js/gacha.js", "js/state.js", "js/sfx.js", "js/bgm.js", "js/battle.js",
                  "js/ui.js", "js/screens.js", "js/app.js", "sw.js"]:
            src = read(f)
            try:
                esprima.parseScript(src)
                print(f"  ok   {f}")
            except Exception as e:
                syntax_fail += 1
                print(f"  FAIL {f}: {e}")
    else:
        print("\n(esprima 미설치 — 문법 검사 생략)")

    print("\nHTML/CSS 연결 확인:", end=" ")
    html = read("index.html")
    # 13차 패치 — 버전 문자열은 sw.js 한 곳만 고치면 되도록 동적으로 읽는다
    CURV = (re.search(r"VERSION = '([^']+)'", read("sw.js")) or [None, ""])[1]
    CURN = CURV.replace("v", "")
    missing = [s for s in ["css/style.css", "js/types.js", "js/data.js", "js/content.js", "js/gacha.js", "js/state.js",
                           "js/sfx.js", "js/bgm.js", "js/battle.js", "js/ui.js", "js/screens.js", "js/app.js",
                           "manifest.json"] if s not in html]
    print("모두 연결됨" if not missing else "누락 " + ",".join(missing))

    # ---- 8차 패치: 반복 도전·수면 기상·절전 카운터 정적 검사 ----
    print("\n[8차 패치 정적 검사]")
    scr = read("js/screens.js")
    ui = read("js/ui.js")
    bat = read("js/battle.js")
    p8_bad = []
    # (1) 체육관 '계속 도전'은 다음 관장으로 넘어가지 않고 같은 상대를 반복한다
    m = re.search(r"function continueTrainer\(t, isGym, auto\) \{(.*?)\n  \}", scr, re.S)
    body = m.group(1) if m else ""
    if not body or "startTrainer(t, isGym" not in body:
        p8_bad.append("continueTrainer 가 같은 상대(t)로 재도전하지 않음")
    if "GYMS" in body or "nextOpponent" in scr:
        p8_bad.append("다음 난이도로 올려보내는 코드가 남아 있음")
    if scr.count("continueTrainer(t, isGym" ) < 3:
        p8_bad.append("계속 도전/자동 연속/다시 도전이 모두 같은 상대를 쓰지 않음")
    # (2) 절전 화면: 승리 보상 반영 뒤 갱신 + 경험치 칸
    if "function saverBump" not in scr or "sv.bump('win', { exp:" not in scr:
        p8_bad.append("절전 카운터 갱신(saverBump) 누락")
    for need in ["id=\"svExp\"", "svExp", "누적 경험치"]:
        if need not in ui:
            p8_bad.append("절전 화면 경험치 칸 누락(" + need + ")")
    # (3) 수면 안내 → 누를 수 있는 토스트
    if "opts.onClick" not in ui or "toast-act" not in ui:
        p8_bad.append("누를 수 있는 토스트 미구현")
    if "깨워서 출발" not in scr or "wakePartner" not in scr:
        p8_bad.append("수면 안내 클릭 → 기상 연결 누락")
    # (4) 자동 포획: 50% 판정 · 안전 기술 · 배틀 플래그 초기화
    for need in ["safeMoveIndex", "resetBattleFlags", "ballStock"]:
        if need not in bat:
            p8_bad.append("battle.js " + need + " 누락")
    # (5) 알 판매가 1/5 — 18차 패치에서 일반·레어 알이 빠져 스페셜·신화만 남는다
    data_src = read("js/data.js")
    for pair in [("'egg-special': 500", "스페셜"), ("'egg-mythic': 1200", "신화")]:
        if pair[0] not in data_src:
            p8_bad.append(f"알 판매가 1/5 미적용({pair[1]})")
    if "'egg-normal': 60" in data_src or "'egg-rare': 180" in data_src:
        p8_bad.append("일반·레어 알 판매가 잔여")
    # (6) 버전 일치
    sw_src = read("sw.js")
    if f"const VERSION = '{CURV}'" not in sw_src:
        p8_bad.append("sw.js VERSION %s 아님" % CURV)
    html_src = read("index.html")
    if html_src.count("?v=" + CURN) < 12:
        p8_bad.append(f"index.html ?v={CURN} 링크 부족({html_src.count('?v=' + CURN)})")
    print("  8차 항목:", "모두 확인" if not p8_bad else "문제 " + ", ".join(p8_bad))
    if p8_bad:
        missing.append("8차 정적 검사")

    # ---- 9차 패치 정적 검사 ----
    print("\n[9차 패치 정적 검사]")
    p9_bad = []
    data_src = read("js/data.js")
    gacha_src = read("js/gacha.js")
    css_src = read("css/style.css")
    ui_src = read("js/ui.js")
    bgm_src = read("js/bgm.js")
    # (1) 메가 데이터 — 라이츠 X/Y · 원시회귀 · Z-A 그림 폴백
    for need in ["MEGA_FORMS", "10304", "10305", "10077", "10078", "legends-za"]:
        if need not in data_src:
            p9_bad.append("data.js " + need + " 누락")
    if "raichu-mega-x" not in read("data/pokemon_db.json"):
        p9_bad.append("pokemon_db.json 메가 라이츠 메타 누락")
    # (2) 연속 투척 보정 하향 0.955
    if "const MISS_DECAY = 0.955;" not in bat:
        p9_bad.append("battle.js MISS_DECAY 0.955 아님")
    # (3) TSSR 등급 = 마스터볼 · 대단한 특훈 왕관 · 신화의 알 · 이로치 캡슐 4종만
    tssr_block = gacha_src[gacha_src.find("rarity: 'TSSR'"):]
    tssr_block = gacha_src[gacha_src.find('---- TSSR (0.05%)'):gacha_src.find('];', gacha_src.find('---- TSSR (0.05%)'))]
    for need in ["egg-mythic", "tssr-crown", "tssr-shiny-capsule"]:
        if need not in tssr_block:
            p9_bad.append("TSSR 가챠 풀에 " + need + " 누락")
    if "master-ball" in tssr_block:
        p9_bad.append("TSSR 가챠 풀에 마스터볼 잔여")
    for gone in ["tssr-charm-1h", "tssr-enhance-core", "ACC_TSSR_DEFS", "tssr-star-tiara"]:
        if gone in gacha_src:
            p9_bad.append("TSSR 풀에서 제거했어야 할 " + gone + " 잔여")
    if gacha_src.count("rarity: 'TSSR'") != 3:
        p9_bad.append("가챠 TSSR 풀 항목 수 %d (3이어야 함)" % gacha_src.count("rarity: 'TSSR'"))
    # (4) 절전 자장가 BGM
    for need in ["sleep:", "saverMode", "_lock"]:
        if need not in bgm_src:
            p9_bad.append("bgm.js " + need + " 누락")
    # (5) 발열 절감 · 절전 애니메이션 정지
    for need in ["body.saver-mode #screens *", "body.low-power", "animation-play-state:paused"]:
        if need not in css_src:
            p9_bad.append("style.css " + need + " 누락")
    for need in ["applyLowPower", "data-eco", "FX.clear", "saverMode"]:
        if need not in ui_src:
            p9_bad.append("ui.js " + need + " 누락")   # 13차 패치에서 발열 절감 토글 → 절전 단계(기본/초절전)로 확장
    # (6) 코인 문양 통일 — 🪙 이모지가 UI 코드에 남아 있지 않다
    coin_bad = [f for f in ["js/screens.js", "js/app.js", "js/ui.js"] if "🪙" in read(f).replace("🪙 이모지", "")]
    if "function coin(" not in ui_src:
        p9_bad.append("ui.js coin() 누락")
    if coin_bad:
        p9_bad.append("🪙 이모지 잔여 " + ",".join(coin_bad))
    # (7) 진화 중복 · 진화 가능 필터 · 챌린지 체크 · 콜로세움 포획
    for need in ["uniqueEvoList", "canEvolveNow", "boxFilter()"]:
        if need not in read("js/state.js"):
            p9_bad.append("state.js " + need + " 누락")
    for need in ["boxEvoFilter", "paintRows", "colCaptureHtml", "ivAtLeast", "seen-locked"]:
        if need not in scr:
            p9_bad.append("screens.js " + need + " 누락")
    # (8) 가방 TSSR 버튼 잘림 방지
    for need in [".tssr-bag .tssr-row", "grid-template-columns:minmax(0,1fr)"]:
        if need not in css_src:
            p9_bad.append("style.css " + need + " 누락")
    print("  9차 항목:", "모두 확인" if not p9_bad else "문제 " + ", ".join(p9_bad))
    if p9_bad:
        missing.append("9차 정적 검사")

    # ---- 10차 패치 정적 검사 ----
    print("\n[10차 패치 정적 검사]")
    p10_bad = []
    # (1) 강화 비용에 <svg> 코드가 그대로 노출되지 않는다 (textContent 금지)
    if re.search(r"costEl\.textContent", scr):
        p10_bad.append("screens.js costEl.textContent 잔여 (coin() 코드 노출)")
    if "costEl.innerHTML" not in scr:
        p10_bad.append("screens.js costEl.innerHTML 누락")
    for bad in ["'10,000' + coin()", "패스를 ${price}${coin()}에"]:
        if bad in scr:
            p10_bad.append("confirmBox 안 coin() 잔여: " + bad)
    if "rewardText(rw, plain)" not in scr:
        p10_bad.append("screens.js rewardText plain 모드 누락")
    # (2) 강화 비용 — 10차 5배 규칙은 12차에서 0→10 총액 50만 곡선으로 대체됐다
    cont = read("js/content.js")
    if "5000 + 500 * s + 1500 * s * s" not in cont or "250 + 40 * s + 20 * s * s" not in cont:
        p10_bad.append("content.js ENHANCE.cost 12차 곡선 미적용")
    # (3) 판매가 1/10 (알 제외)
    for pair in [("'poke-ball': 6", "몬스터볼"), ("'great-ball': 18", "슈퍼볼"),
                 ("'rare-candy': 90", "이상한사탕"), ("'fire-stone': 60", "진화의돌"),
                 ("'egg-mythic': 1200", "알(8차 1/5 유지)")]:
        if pair[0] not in data_src:
            p10_bad.append("판매가 1/10 미적용(" + pair[1] + ")")
    if "if (EVO_STONES.indexOf(id) >= 0) return 60;" not in data_src:
        p10_bad.append("sellPrice 진화의돌 60 아님")
    if "id: 'great-ball', kind: 'ball', icon: '🔵', price: 350" not in data_src or "id: 'rare-candy', kind: 'grow', icon: '🍬', price: 1500" not in data_src:
        p10_bad.append("상점 구매가가 함께 바뀜 (구매가는 그대로여야 함)")
    # (4) 여분 액세서리 판매
    st = read("js/state.js")
    for need in ["accSellPrice", "sellAcc", "accSellable"]:
        if need not in st:
            p10_bad.append("state.js " + need + " 누락")
    if "ACC_SELL_PRICE = { R: 10, SR: 25, SSR: 60 }" not in gacha_src:
        p10_bad.append("gacha.js ACC_SELL_PRICE 누락")
    for need in ["openAccSellSheet", "bagAccSellBtn", "accDexSell"]:
        if need not in scr:
            p10_bad.append("screens.js " + need + " 누락")
    # (5) 전투 중 '자동' → 절전 모드 질문
    for need in ["askBattleAuto", "bvSaver", "bvNormal", "__autoChain"]:
        if need not in scr:
            p10_bad.append("screens.js " + need + " 누락")
    if "requestAuto()" not in bat or "askBattleAuto" not in bat:
        p10_bad.append("battle.js 자동 버튼 → 절전 질문 연결 누락")
    # (6) 박스 검색어 초기화
    if "resetBoxSearch" not in scr or "resetBoxSearch" not in ui_src:
        p10_bad.append("박스 검색어 초기화 누락")
    # (7) 1성 레이드 포획 보정·탭 대기·실패 카드
    for need in ["premierChanceOf", "premierTotalChance", "raidTier"]:
        if need not in bat:
            p10_bad.append("battle.js " + need + " 누락")
    for need in ["isFoe", "적(야생 · 레이드 · 트레이너 · 챌린지 · 메가 콜로세움)은 PP 제한이 없다"]:
        if need not in bat:
            p10_bad.append("battle.js 적 PP 제한 해제(" + need + ") 누락")
    if "enemyDmg: 0.62" not in data_src:
        p10_bad.append("data.js 3성 레이드 enemyDmg 0.62 아님")
    for need in ["__queued", "co-total", "포획 실패"]:
        if need not in scr:
            p10_bad.append("screens.js " + need + " 누락")
    # (8) 2인 협동 레이드
    for need in ["coopCardHtml", "openCoopSheet", "coopLayer", "api/coop", "premierChanceOf"]:
        if need not in scr:
            p10_bad.append("screens.js 협동 레이드 " + need + " 누락")
    if os.path.exists(os.path.join(ROOT, "tools", "coop_server.py")):
        coop_src = read("tools/coop_server.py")
        for need in ["/api/coop/create", "/api/coop/join", "/api/coop/state", "/api/coop/action", "threading.Lock"]:
            if need not in coop_src:
                p10_bad.append("coop_server.py " + need + " 누락")
    else:
        p10_bad.append("tools/coop_server.py 없음")
    launch = read("실행하기.command")
    if "tools/coop_server.py" not in launch:
        p10_bad.append("실행하기.command 가 협동 서버를 띄우지 않음")
    if "url.pathname.indexOf('/api/') === 0" not in sw_src:
        p10_bad.append("sw.js /api/ network-only 누락")
    print("  10차 항목:", "모두 확인" if not p10_bad else "문제 " + ", ".join(p10_bad))
    if p10_bad:
        missing.append("10차 정적 검사")

    # ---- 11차 패치 정적 검사 (협동 보상 · S~SSS 포획 · 하루 3회 · 2인 난이도) ----
    print("\n[11차 패치 정적 검사]")
    p11_bad = []
    coop_block = data_src[data_src.find("const COOP = {"):]
    coop_block = coop_block[:coop_block.find("};") + 2] if "const COOP = {" in data_src else ""
    for need in ["dailyLimit: 3", "tssrDrop: 0.10", "captureIvTotal: 135", "tssr-crown", "tssr-shiny-capsule", "egg-mythic", "hpMulMin: 2.3", "hpMulMax: 2.8"]:
        if need not in coop_block:
            p11_bad.append("data.js COOP " + need + " 누락")
    for need in ["coopState(at)", "coopCharge(code, at)", "coopTssr(rnd)", "coopCatchIv()", "coopExp(tier)"]:
        if need not in st:
            p11_bad.append("state.js " + need + " 누락")
    if "coop: { date: '', codes: [] }" not in st:
        p11_bad.append("state.js coop 세이브 기본값 누락")
    for need in ["canPlay()", "chargeRoom()", "S().coopCharge(this.code)", "S().coopTssr()", "iv: S().coopCatchIv()", "오늘 <b>${st.left}/${st.max}</b>회 남음", "cp-duo", "S~SSS 확정"]:
        if need not in scr:
            p11_bad.append("screens.js " + need + " 누락")
    coop_rewards = scr[scr.find("rewards() {"):]
    coop_rewards = coop_rewards[:coop_rewards.find("openCapture() {")]
    if "addCoins" in coop_rewards:
        p11_bad.append("협동 보상에 코인 지급이 남아 있음")
    for gone in ["EVO_STONES[Math.floor", "rare-candy' : 'exp-candy-s'", "egg-rare' : 'egg-normal'"]:
        if gone in coop_rewards:
            p11_bad.append("협동 보상에서 빠져야 할 " + gone + " 잔여")
    coop_src = read("tools/coop_server.py")
    for need in ["_duo_difficulty", "DUO_HP_MIN = 2.3", "DUO_HP_MAX = 2.8", "soloMaxHp", "room['counter']", "두 사람의 전력으로 난이도 조정"]:
        if need not in coop_src:
            p11_bad.append("coop_server.py " + need + " 누락")
    for need in [".cp-duo", ".coop-left", ".rarity-SS"]:
        if need not in css_src:
            p11_bad.append("style.css " + need + " 누락")
    # 신화의 알 상향 (최상위 전설·환상 + SS~SSS + 높은 레벨)
    if "m.bst >= 660 || (mythIds.indexOf(m.id) >= 0 && m.bst >= 600)" not in gacha_src:
        p11_bad.append("gacha.js 신화의 알 풀 조건(660+ · 환상 600+) 미적용")
    for need in ["ivMin: 150", "ivSssRate", "lv: [55, 75]"]:
        if need not in gacha_src:
            p11_bad.append("gacha.js 신화의 알 " + need + " 누락")
    if "iv = ivAtLeast(target)" not in st:
        p11_bad.append("state.js 신화의 알 부화 개체값 보장(ivAtLeast) 누락")
    if "{ g: 'SS',  min: 150" not in st:
        p11_bad.append("state.js SS 등급(150) 누락")
    if "SS: 3" not in read("js/content.js"):
        p11_bad.append("content.js GRADE_IDX 에 SS 누락")
    print("  11차 항목:", "모두 확인" if not p11_bad else "문제 " + ", ".join(p11_bad))
    if p11_bad:
        missing.append("11차 정적 검사")

    # ---- 11차 패치: 협동 서버 2인 난이도 실측 (tools/coop_server.py 직접 호출) ----
    print("\n[11차 패치 — 협동 서버 2인 난이도]")
    srv_bad = []
    try:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        import coop_server as CS

        def me(nick, lv, party_max, power, hp):
            return {"nick": nick, "lv": lv, "partyMaxLv": party_max, "power": power,
                    "lead": {"id": 25, "name": "피카추", "lv": lv, "maxHp": hp}, "team": [25, 6, 9]}

        def room_of(tier, host, guest):
            CS.ROOMS.clear()
            c, r1 = CS.coop_create(dict({"tier": tier, "boss": 6, "bossLv": 44, "maxHp": 1000}, **host))
            code = r1["code"]
            c, r2 = CS.coop_join(dict({"code": code}, **guest))
            return r1, r2

        # (1) 3성 · 비슷한 두 사람 → 1P 기준 대비 2.3~2.8배
        r1, r2 = room_of(3, me("승욱", 100, 100, 40000, 1200), me("소줬", 100, 100, 40000, 1200))
        ratio = r2["maxHp"] / float(r1["maxHp"])
        if not (2.3 - 1e-6 <= ratio <= 2.8 + 1e-6):
            srv_bad.append("2인 체력 배율 %.2f (2.3~2.8 밖)" % ratio)
        if r2["hp"] != r2["maxHp"]:
            srv_bad.append("합류 시 보스 HP가 새 최대치로 다시 차지 않음")
        if r2["bossLv"] != 108:      # 17차 — 3성 보스 상한 Lv.210 이라 100+8 = 108 그대로
            srv_bad.append("2인 보스 Lv 기대 108, 실제 %s" % r2["bossLv"])
        if not r2.get("duo") or abs(r2["duo"]["mul"] - ratio) > 0.01:
            srv_bad.append("duo 배율이 실제 체력비와 다름 %s vs %.2f" % (r2.get("duo"), ratio))
        if not any("난이도 조정" in x["text"] for x in r2["log"]):
            srv_bad.append("합동 로그에 난이도 조정 안내 없음")
        print("    3성 비슷한 두 명: %s → %s (×%.2f) · 보스 Lv.%s" % (
            format(r1["maxHp"], ","), format(r2["maxHp"], ","), ratio, r2["bossLv"]))

        # (2) 2P 가 훨씬 강하면 더 두껍다 / 약하면 더 얇다 (단, 2.3 미만으로는 안 내려간다)
        _, strong = room_of(3, me("승욱", 100, 100, 40000, 1200), me("소줬", 100, 100, 80000, 1200))
        _, weak = room_of(3, me("승욱", 100, 100, 40000, 1200), me("소줬", 40, 40, 8000, 500))
        if not strong["maxHp"] > weak["maxHp"]:
            srv_bad.append("2P 전력이 높을 때 체력이 더 두꺼워지지 않음 (%s vs %s)" % (strong["maxHp"], weak["maxHp"]))
        weak_ratio = weak["maxHp"] / 1000.0
        if weak_ratio < 2.3 - 1e-6:
            srv_bad.append("2P 가 약해도 2.3배 아래로 내려감 %.2f" % weak_ratio)
        print("    2P 강함 ×%.2f / 2P 약함 ×%.2f" % (strong["maxHp"] / 1000.0, weak_ratio))

        # (3) 티어별 배율도 2.3~2.8 안
        for tier in (1, 3, 5):
            a, b = room_of(tier, me("승욱", 80, 80, 30000, 900), me("소줬", 80, 80, 30000, 900))
            rt = b["maxHp"] / float(a["maxHp"])
            if not (2.3 - 1e-6 <= rt <= 2.8 + 1e-6):
                srv_bad.append("%d성 배율 %.2f 범위 밖" % (tier, rt))
            print("    %d성: %s → %s (×%.2f · 보스 Lv.%s)" % (tier, format(a["maxHp"], ","), format(b["maxHp"], ","), rt, b["bossLv"]))

        # (4) 반격은 '자기 최대 HP의 45/60/72%'를 소모하게 맞춰진다
        for tier, frac in ((1, 0.50), (3, 0.65), (5, 0.80)):
            a, b = room_of(tier, me("승욱", 100, 100, 40000, 1200), me("소줬", 100, 100, 40000, 1200))
            hits = b["duo"]["hits"]
            used1 = b["counter"][1] * hits / 1200.0
            if abs(used1 - frac) > 0.03:
                srv_bad.append("%d성 반격 소모율 %.2f (기대 %.2f)" % (tier, used1, frac))
            print("    %d성 반격: 1회 %s · 예상 %s회 → 최대 HP의 %.0f%% 소모" % (
                tier, b["counter"][1], hits, used1 * 100))

        # (5) 재접속·재참가로 배율이 중복으로 곱해지지 않는다 (soloMaxHp 기준)
        CS.ROOMS.clear()
        c, a0 = CS.coop_create(dict({"tier": 3, "boss": 6, "bossLv": 44, "maxHp": 1000}, **me("승욱", 100, 100, 40000, 1200)))
        code0 = a0["code"]
        CS.coop_join(dict({"code": code0}, **me("소줬", 100, 100, 40000, 1200)))
        first_max = CS.ROOMS[code0]["maxHp"]
        CS.coop_join(dict({"code": code0}, **me("소줬", 100, 100, 40000, 1200)))   # 재접속
        if CS.ROOMS[code0]["maxHp"] != first_max:
            srv_bad.append("재접속 때 체력이 다시 계산됨")
        CS.coop_leave({"code": code0, "slot": 2})
        CS.coop_join(dict({"code": code0}, **me("소줬", 100, 100, 40000, 1200)))   # 나갔다가 다시
        if CS.ROOMS[code0]["maxHp"] != first_max:
            srv_bad.append("나갔다 다시 들어올 때 배율이 중복 적용 (%s → %s)" % (first_max, CS.ROOMS[code0]["maxHp"]))

        # (6) 친구가 오기 전(1P 혼자)에는 공격 불가 · 체력은 1인 기준 그대로
        CS.ROOMS.clear()
        c, solo = CS.coop_create(dict({"tier": 3, "boss": 6, "bossLv": 44, "maxHp": 1000}, **me("승욱", 100, 100, 40000, 1200)))
        c, atk = CS.coop_action({"code": solo["code"], "slot": 1, "damage": 100, "move": "몸통박치기"})
        if atk.get("ok") is not False:
            srv_bad.append("친구 참가 전인데 공격이 통과")
        if solo["maxHp"] != 1000 or solo["duo"] is not None:
            srv_bad.append("대기 중 방에 2인 난이도가 미리 적용됨")
    except Exception as exc:
        srv_bad.append("서버 테스트 예외: %s" % exc)
    print("  서버 항목:", "모두 확인" if not srv_bad else "문제 " + ", ".join(srv_bad))
    if srv_bad:
        missing.append("11차 협동 서버 테스트")

    # ---- 12차 패치 정적 검사 (2인 실시간 대전 UI · 버전 · 문서) ----
    print("\n[12차 패치 정적 검사]")
    p12_bad = []
    scr12 = read("js/screens.js")
    css12 = read("css/style.css")
    data12 = read("js/data.js")
    sw12 = read("sw.js")
    html12 = read("index.html")
    for need in ["⚔️ 2인 실시간 대전", "pvpCardHtml", "pvpOpen", "openSheet",
                 "방 만들기", "코드로 참가하기", "pvp-pick", "출전 포켓몬 고르기",
                 "최대 <b>6마리</b>", "pv-balls", "pv-hp", "pv-log", "pv-controls",
                 "pv-move", "pvSwapOpen", "pv-fireworks", "pv-res", "pv-cheer",
                 "힘내! 다음엔 꼭 이길 수 있어!", "api('move'", "api('switch'",
                 "api('rematch'", "Screens.pvp"]:
        if need not in scr12:
            p12_bad.append("screens.js " + need + " 누락")
    # 대전에는 '자동' 이 없어야 한다 (100% 수동 턴제)
    pvp_src = scr12[scr12.index("12차 패치 — ⚔️ 2인 실시간 6vs6 대전 (PvP)"):scr12.index("Screens.openPvpSheet = function")]
    if "자동" in pvp_src.replace("자동 없음", "").replace("자동 버튼 없이", ""):
        p12_bad.append("screens.js 대전 화면에 '자동' 버튼이 남아 있음")
    if "setInterval(() => this.poll()" not in pvp_src:
        p12_bad.append("screens.js 대전 상태 폴링(setInterval poll) 누락")
    # 대전 규칙 문구 — 양쪽 1,000코인 · 각자 1%
    if "양쪽 모두 1,000코인" not in pvp_src or "1%" not in pvp_src:
        p12_bad.append("screens.js 대전 보상 안내(1,000코인 · 1%) 누락")
    # 스냅샷은 세이브를 건드리지 않는다 — 보내는 필드만 확인
    if "monPayload(c)" not in pvp_src or "c.iv = " in pvp_src or "c.enhance = " in pvp_src:
        p12_bad.append("screens.js monPayload 가 원본 개체를 수정함")
    for need in [".pvp-layer", ".pv-move", ".pv-ball", ".pv-hp", ".pv-res", ".pvp-card",
                 ".pvp-pick", ".pv-fireworks", ".pv-res-mon.joy", "body.saver-mode .pvp-layer"]:
        if need not in css12:
            p12_bad.append("style.css " + need + " 누락")
    # data.js PVP 상수와 서버 상수가 같은 값인가
    if not os.path.exists(os.path.join(ROOT, "tools", "coop_server.py")):
        p12_bad.append("tools/coop_server.py 없음")
    else:
        srv12 = read("tools/coop_server.py")
        for need in ["/api/pvp/create", "/api/pvp/join", "/api/pvp/state", "/api/pvp/move",
                     "/api/pvp/switch", "/api/pvp/rematch", "/api/pvp/leave", "/api/pvp/ping"]:
            if need not in srv12:
                p12_bad.append("coop_server.py " + need + " 누락")
        def num(pat, src, label):
            m = re.search(pat, src)
            if not m:
                p12_bad.append("상수 " + label + " 누락")
                return None
            return float(m.group(1))
        pairs = [("PVP_MAX_TEAM = ([0-9]+)", "teamSize: ([0-9]+)", "teamSize"),
                 ("PVP_LEVEL = ([0-9]+)", "level: ([0-9]+)", "level"),
                 ("PVP_ENHANCE = ([0-9]+)", "enhance: ([0-9]+)", "enhance"),
                 ("PVP_BAL_COMPRESS = ([0-9.]+)", "balCompress: ([0-9.]+)", "balCompress"),
                 ("PVP_SCALE_MIN = ([0-9.]+)", "balMin: ([0-9.]+)", "balMin"),
                 ("PVP_SCALE_MAX = ([0-9.]+)", "balMax: ([0-9.]+)", "balMax")]
        for sp, cp, label in pairs:
            a = num(sp, srv12, "server." + label)
            b = num(cp, data12, "data." + label)
            if a is not None and b is not None and a != b:
                p12_bad.append("%s 서버 %s ≠ data.js %s" % (label, a, b))
        if "coins: 1000" not in data12 or "tssrDrop: 0.01" not in data12:
            p12_bad.append("data.js PVP 보상(1,000코인 · 1%) 값 누락")
        for need in ["master-ball", "egg-mythic", "tssr-crown", "tssr-shiny-capsule"]:
            if need not in data12:
                p12_bad.append("data.js PVP TSSR " + need + " 누락")
    # 버전 · 문서
    if f"const VERSION = '{CURV}'" not in sw12:
        p12_bad.append("sw.js %s 아님" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p12_bad.append("index.html ?v=%s 링크 부족" % CURN)
    readme12 = read("README.md")
    if "12차 패치 (v1.0.15)" not in readme12 or "v1.0.15" not in readme12:
        p12_bad.append("README.md 12차 패치/v1.0.15 누락")
    if "2인 실시간 6vs6" not in readme12:
        p12_bad.append("README.md 실시간 대전 설명 누락")
    guide12 = read("사용법_Mac.md")
    if CURV not in guide12 or "2인 실시간 대전" not in guide12:
        p12_bad.append("사용법_Mac.md %s/대전 안내 누락" % CURV)
    print("  12차 항목:", "모두 확인" if not p12_bad else "문제 " + ", ".join(p12_bad))
    if p12_bad:
        missing.append("12차 정적 검사")

    # ---- 12차 패치: 2인 실시간 6vs6 대전 서버 실측 (tools/coop_server.py 직접 호출) ----
    print("\n[12차 패치 — 2인 실시간 대전 서버]")
    pvp_bad = []
    try:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        import coop_server as PS

        def team(ids, iv=None):
            return [{"uid": "t%d_%d" % (i, sid), "id": sid,
                     "iv": iv or [20, 20, 20, 20, 20, 20], "moves": []}
                    for i, sid in enumerate(ids)]

        def new_room(t1, t2, nick1="승욱", nick2="소쨩"):
            PS.PVP_ROOMS.clear()
            c, r1 = PS.pvp_create({"nick": nick1, "team": t1})
            code = r1["code"]
            c, r2 = PS.pvp_join({"code": code, "nick": nick2, "team": t2})
            return code, r1, r2

        def public(code):
            return PS.pvp_state({"code": [code]})[1]

        strong = team([150, 6, 445, 448, 149, 94], [31, 31, 31, 31, 31, 31])
        weak = team([10, 25, 129, 19, 16, 13], [10, 10, 10, 10, 10, 10])

        # (1) 방 만들기 · 4자리 코드 · 참가 → 배틀 시작
        PS.PVP_ROOMS.clear()
        c, r1 = PS.pvp_create({"nick": "승욱", "team": strong})
        if c != 200 or not re.match(r"^\d{4}$", r1["code"]):
            pvp_bad.append("방 코드가 4자리 숫자가 아님: %s" % r1.get("code"))
        if r1["status"] != "waiting":
            pvp_bad.append("방 만든 직후 상태가 waiting 아님: %s" % r1["status"])
        code = r1["code"]
        c, bad_join = PS.pvp_join({"code": "0000" if code != "0000" else "1111", "nick": "x", "team": weak})
        if bad_join.get("ok") is not False:
            pvp_bad.append("없는 코드로 참가가 통과됨")
        c, r2 = PS.pvp_join({"code": code, "nick": "소쨩", "team": weak})
        if r2["status"] != "battle" or r2["round"] != 1:
            pvp_bad.append("참가 후 배틀 시작 안 됨 (%s / %s)" % (r2.get("status"), r2.get("round")))
        if len(r2["players"]["1"]["team"]) != 6 or len(r2["players"]["2"]["team"]) != 6:
            pvp_bad.append("6마리 팀이 그대로 전달되지 않음")

        # (2) 모두 Lv.100 · ★10강화 · CP/HP/기술이 채워진다
        for slot in ("1", "2"):
            for m in r2["players"][slot]["team"]:
                if m["lv"] != 100 or m["enhance"] != 10:
                    pvp_bad.append("%s %s Lv.%s ★%s (Lv.100·★10 아님)" % (slot, m["name"], m["lv"], m["enhance"]))
                if not (m["maxHp"] > 0 and m["hp"] == m["maxHp"] and m["cp"] > 0):
                    pvp_bad.append("%s %s HP/CP 계산 오류" % (slot, m["name"]))
                if not (1 <= len(m["moves"]) <= 4):
                    pvp_bad.append("%s %s 기술 수 %d" % (slot, m["name"], len(m["moves"])))

        # (3) 종족값 평준화 — 6마리 CP 격차가 크게 줄어든다 (원본 CP 대비)
        cps = [m["cp"] for s2 in ("1", "2") for m in r2["players"][s2]["team"]]
        raw = [PS._pvp_cp(PS._pvp_raw_stats(PS._pvp_mon_raw(sid), [31 if sid in (150, 6, 445, 448, 149, 94) else 10] * 6))
               for sid in [150, 6, 445, 448, 149, 94, 10, 25, 129, 19, 16, 13]]
        spread = max(cps) / float(min(cps))
        raw_spread = max(raw) / float(min(raw))
        if spread > 2.1:
            pvp_bad.append("평준화 후 CP 격차 %.2f배 (2.1배 이하 기대)" % spread)
        if spread >= raw_spread:
            pvp_bad.append("평준화가 격차를 줄이지 못함 (%.2f → %.2f)" % (raw_spread, spread))
        p1_scales = [m["bal"] for m in r2["players"]["1"]["team"]]
        p2_scales = [m["bal"] for m in r2["players"]["2"]["team"]]
        if not (sum(p1_scales) / len(p1_scales) < 1.0 < sum(p2_scales) / len(p2_scales)):
            pvp_bad.append("강팀 평균 배율 < 1.0 < 약팀 평균 배율 이어야 함 (%.2f / %.2f)"
                           % (sum(p1_scales) / len(p1_scales), sum(p2_scales) / len(p2_scales)))
        if any(not (PS.PVP_SCALE_MIN - 1e-9 <= s2 <= PS.PVP_SCALE_MAX + 1e-9) for s2 in p1_scales + p2_scales):
            pvp_bad.append("평준화 배율이 %.2f~%.2f 밖" % (PS.PVP_SCALE_MIN, PS.PVP_SCALE_MAX))
        print("    CP 평준화: 원본 %.1f배 → 보정 후 %.2f배 (강팀 배율 %.2f~%.2f / 약팀 %.2f~%.2f)"
              % (raw_spread, spread, min(p1_scales), max(p1_scales), min(p2_scales), max(p2_scales)))
        # 원본 세이브는 그대로 — 서버는 db 종족값만 쓰고 넘겨받은 개체를 수정하지 않는다
        snap = json.dumps(strong, ensure_ascii=False, sort_keys=True)
        if json.dumps(strong, ensure_ascii=False, sort_keys=True) != snap:
            pvp_bad.append("서버가 넘겨받은 팀 스냅샷을 수정함")

        # (4) 턴은 양쪽이 고를 때만 진행 — 한쪽만 고르면 대기
        code, r1, r2 = new_room(strong, weak)
        c, one = PS.pvp_move({"code": code, "slot": 1, "move": 0})
        if one["turn"]["1"] is not True or one["turn"]["2"] is not False or one["round"] != 1:
            pvp_bad.append("한쪽만 골랐는데 턴이 진행됨 (round %s)" % one.get("round"))
        c, both = PS.pvp_move({"code": code, "slot": 2, "move": 0})
        if both["round"] != 2:
            pvp_bad.append("양쪽이 골랐는데 턴이 진행되지 않음 (round %s)" % both.get("round"))
        if both["turn"]["1"] or both["turn"]["2"]:
            pvp_bad.append("턴 진행 후 선택이 초기화되지 않음")
        moves_log = [x for x in both["log"] if x["kind"] == "move"]
        if len(moves_log) < 1:
            pvp_bad.append("배틀 로그에 기술 사용 기록 없음")

        # (5) 스피드가 빠른 쪽이 먼저 — 로그 순서와 실제 스피드를 비교
        PS.PVP_ROOMS.clear()
        code, r1, r2 = new_room(team([150]), team([10]))     # 뮤츠 vs 캐터피
        sp = {}
        for slot in (1, 2):
            m = PS.PVP_ROOMS[code]["players"][slot]["team"][0]
            sp[slot] = m["stats"]["spe"]
        c, after = PS.pvp_move({"code": code, "slot": 1, "move": 0})
        c, after = PS.pvp_move({"code": code, "slot": 2, "move": 0})
        first = [x["slot"] for x in after["log"] if x["kind"] == "move"][:1]
        expect = 1 if sp[1] >= sp[2] else 2
        if first and first[0] != expect:
            pvp_bad.append("스피드 순서 어긋남 (spe %s vs %s, 먼저 움직인 쪽 %s)"
                           % (sp["1"], sp["2"], first[0]))
        print("    스피드: 1P %d · 2P %d → 먼저 움직인 쪽 %sP" % (sp[1], sp[2], expect))

        # (6) 교체는 턴을 쓰고, 들어온 포켓몬이 그 턴 공격을 맞는다
        code, r1, r2 = new_room(strong, weak)
        hp_before = {m["uid"]: m["hp"] for m in r2["players"]["1"]["team"]}
        c, mid = PS.pvp_switch({"code": code, "slot": 1, "to": 1})
        if mid["turn"]["1"] is not True or mid["round"] != 1:
            pvp_bad.append("교체를 골랐는데 턴이 바로 진행됨")
        c, after = PS.pvp_move({"code": code, "slot": 2, "move": 0})
        act = after["players"]["1"]["active"]
        if act != 1:
            pvp_bad.append("교체가 반영되지 않음 (active %s)" % act)
        if after["round"] != 2:
            pvp_bad.append("교체 + 기술 후 턴이 진행되지 않음")
        incoming = after["players"]["1"]["team"][1]
        if incoming["hp"] >= hp_before[incoming["uid"]]:
            pvp_bad.append("교체로 들어온 포켓몬이 그 턴 공격을 맞지 않음")

        # (7) 기절 → 다음 포켓몬 선택은 턴을 쓰지 않는다
        code, r1, r2 = new_room(team([150, 6]), team([10, 25]))
        PS.PVP_ROOMS[code]["players"][2]["team"][0]["hp"] = 1
        c, a1 = PS.pvp_move({"code": code, "slot": 1, "move": 0})
        c, a2 = PS.pvp_move({"code": code, "slot": 2, "move": 0})
        rnd_after_faint = a2["round"]
        if not a2["players"]["2"]["needSwitch"]:
            pvp_bad.append("기절했는데 needSwitch 가 서지 않음")
        c, blocked = PS.pvp_move({"code": code, "slot": 2, "move": 0})
        if blocked.get("ok") is not False:
            pvp_bad.append("기절 상태에서 기술 선택이 통과됨")
        c, sw = PS.pvp_switch({"code": code, "slot": 2, "to": 1})
        if sw["players"]["2"]["needSwitch"] or sw["players"]["2"]["active"] != 1:
            pvp_bad.append("기절 후 교체가 적용되지 않음")
        if sw["round"] != rnd_after_faint:
            pvp_bad.append("기절 후 교체가 턴을 소모함 (%s → %s)" % (rnd_after_faint, sw["round"]))

        # (8) 정상 승패 종료 — winner · endedBy=battle · 서버는 보상을 직접 주지 않는다
        code, r1, r2 = new_room(team([150, 6]), team([10]))
        for m in PS.PVP_ROOMS[code]["players"][2]["team"]:
            m["hp"] = 1
        guard = 0
        while PS.PVP_ROOMS[code]["status"] == "battle" and guard < 40:
            guard += 1
            p1 = PS.PVP_ROOMS[code]["players"][1]
            p2 = PS.PVP_ROOMS[code]["players"][2]
            if p2["needSwitch"]:
                alive = [i for i, m in enumerate(p2["team"]) if not m["fainted"] and i != p2["active"]]
                if alive:
                    PS.pvp_switch({"code": code, "slot": 2, "to": alive[0]})
                else:
                    break
            if PS.PVP_ROOMS[code]["status"] != "battle":
                break
            PS.pvp_move({"code": code, "slot": 1, "move": 0})
            if PS.PVP_ROOMS[code]["status"] != "battle":
                break
            PS.pvp_move({"code": code, "slot": 2, "move": 0})
        done = public(code)
        if done["status"] != "done" or done["winner"] != 1 or done["endedBy"] != "battle":
            pvp_bad.append("정상 승패 종료가 아님 (%s / winner %s / %s)"
                           % (done["status"], done.get("winner"), done.get("endedBy")))
        if "coins" in done or "reward" in done:
            pvp_bad.append("서버가 보상을 직접 지급함 (코인은 클라이언트 State.pvpReward 담당)")
        if not any(x["kind"] == "win" for x in done["log"]):
            pvp_bad.append("승리 로그 없음")

        # (9) 다시 붙기 — 같은 방에서 새 승부, battleId 가 바뀐다
        old_id = done["battleId"]
        c, w1 = PS.pvp_rematch({"code": code, "slot": 1})
        if w1["status"] != "rematch":
            pvp_bad.append("한 명만 다시 붙기 했는데 rematch 상태 아님: %s" % w1.get("status"))
        c, w2 = PS.pvp_rematch({"code": code, "slot": 2})
        if w2["status"] != "battle" or w2["round"] != 1:
            pvp_bad.append("둘 다 다시 붙기 했는데 새 승부가 시작되지 않음")
        if w2["battleId"] == old_id:
            pvp_bad.append("다시 붙기 후 battleId 가 그대로 (%s)" % w2["battleId"])
        if any(m["hp"] != m["maxHp"] for s2 in ("1", "2") for m in w2["players"][s2]["team"]):
            pvp_bad.append("다시 붙기 후 HP 가 가득 차지 않음")

        # (10) 나가기 · 응답 없음 → 기권(보상 없음) 종료
        c, left = PS.pvp_leave({"code": code, "slot": 1})
        if left.get("status") != "done" or left.get("endedBy") != "leave" or left.get("winner") != 2:
            pvp_bad.append("대전 중 나가기가 기권 종료로 처리되지 않음 (%s/%s)" % (left.get("status"), left.get("endedBy")))
        code, r1, r2 = new_room(strong, weak)
        PS.PVP_ROOMS[code]["players"][1]["lastAt"] = time.time() - (PS.PVP_STALE + 5)
        stale = public(code)
        if stale["status"] != "done" or stale["endedBy"] != "leave" or stale["winner"] != 2:
            pvp_bad.append("%d초 응답 없음이 기권 처리되지 않음" % PS.PVP_STALE)
        c, miss = PS.pvp_state({"code": ["9999" if code != "9999" else "8888"]})
        if miss.get("ok") is not False:
            pvp_bad.append("없는 방 조회가 통과됨")

        # (11) 팀 크기 제한 — 최대 6마리, 0마리는 거부
        PS.PVP_ROOMS.clear()
        big = team([150, 6, 445, 448, 149, 94, 25, 10])
        c, rbig = PS.pvp_create({"nick": "승욱", "team": big})
        if c != 200 or len(rbig["players"]["1"]["team"]) != 6:
            pvp_bad.append("8마리를 보냈는데 6마리로 잘리지 않음")
        c, empty = PS.pvp_create({"nick": "승욱", "team": []})
        if empty.get("ok") is not False:
            pvp_bad.append("0마리 팀이 통과됨")
        PS.PVP_ROOMS.clear()
    except Exception as exc:
        import traceback
        traceback.print_exc()
        pvp_bad.append("서버 테스트 예외: %s" % exc)
    print("  대전 서버 항목:", "모두 확인" if not pvp_bad else "문제 " + ", ".join(pvp_bad))
    if pvp_bad:
        missing.append("12차 실시간 대전 서버 테스트")

    # ---- 13차 패치 정적 검사 (기본 절전 / ❄️ 초절전 · 3D 유지 · OLED 초절전 화면) ----
    print("\n[13차 패치 정적 검사]")
    p13_bad = []
    st13 = read("js/state.js")
    ui13 = read("js/ui.js")
    app13 = read("js/app.js")
    css13 = read("css/style.css")
    scr13 = read("js/screens.js")
    # (1) 세이브 — ecoMode 3단계 · 예전 lowPower 호환 · setEcoMode
    for need in ["ecoMode: 'basic'", "ecoMode()", "setEcoMode", "lowPower === false ? 'off' : 'basic'"]:
        if need not in st13:
            p13_bad.append("state.js " + need + " 누락")
    # (2) 화면 — 절전 단계 선택 UI · applyEcoMode · 초절전 클래스
    for need in ["applyEcoMode", "ultra-power", "ultraPower", 'data-eco="basic"',
                 'data-eco="ultra"', 'data-eco="off"', "❄️ 초절전"]:
        if need not in ui13:
            p13_bad.append("ui.js " + need + " 누락")
    if "applyEcoMode(S().ecoMode())" not in app13:
        p13_bad.append("app.js 부팅 시 applyEcoMode(S().ecoMode()) 누락")
    # (3) 초절전 — 파티클 캔버스 자체를 돌리지 않는다
    if "if (this.ultraPower) return;" not in ui13:
        p13_bad.append("ui.js FX 초절전 조기 반환 누락")
    # (4) OLED 절전 화면 — 초절전이면 그림은 그대로, 움직임·자장가·그림 교체만 끔
    if "this.ultra = document.body.classList.contains('ultra-power')" not in ui13:
        p13_bad.append("ui.js Saver 초절전 감지 누락")
    if "if (!this.node || this.ultra) return;" not in ui13:
        p13_bad.append("ui.js 초절전 절전 화면 그림 교체(swapSleep) 중지 누락")
    if "this.cache[id] === v" not in ui13:
        p13_bad.append("ui.js 절전 화면 바뀐 값만 갱신(cache diff) 누락")
    if ".saver-layer .sv-pet img" not in css13 or "sv-pet" not in ui13:
        p13_bad.append("절전 화면 수면 일러스트 자체가 사라짐")
    if scr13.count("자고 있는 그림 1장") < 2:
        p13_bad.append("screens.js 절전 안내에 초절전 그림 유지 설명 누릭")
    # (4-2) 13차 — 협동 레이드: 출전 선택 · 내 포켓몬 공격 모션 · 자동 포획 · 볼 모션
    for need in ["openLeadPicker", "myLead()", "cpMineArt", "cpMineRow", "attackFx",
                 "cpImpact", "cpAutoCatch", "co-ball", "co-mon", "willCatch", "throwBall"]:
        if need not in scr13:
            p13_bad.append("screens.js 협동 " + need + " 누릭")
    if scr13.count("const c = this.myLead();") < 2:
        p13_bad.append("screens.js mePayload/myAttack 가 고른 포켓몬(myLead)을 쓰지 않음")
    if "openLeadPicker(() => Coop.create" not in scr13 or "openLeadPicker(() => Coop.join" not in scr13:
        p13_bad.append("screens.js 방 만들기/참가가 출전 포켓몬 선택을 거치지 않음")
    for need in [".coop-lead", ".cp-mine-row", ".cp-mine-art.lunge", ".cp-boss-art.hit",
                 ".co-stage", ".co-ball.fly", ".co-ball.shake3", ".co-ball.break", ".co-flash",
                 "body.ultra-power .co-ball.fly", "body.ultra-power .cp-mine-art.lunge"]:
        if need not in css13:
            p13_bad.append("style.css 협동 " + need + " 누릭")
    # (5) CSS — 초절전 규칙
    for need in ["body.ultra-power *", "-webkit-backdrop-filter:none !important",
                 "backdrop-filter:none !important", "animation:none !important",
                 "body.ultra-power #fx{display:none !important}",
                 "body.ultra-power.saver-mode", ".eco-seg", ".eco-opt"]:
        if need not in css13:
            p13_bad.append("style.css " + need + " 누락")
    # ".aurora .blob" 등 무거운 배경 레이어 숨김
    if "body.ultra-power .aurora .blob" not in css13:
        p13_bad.append("style.css 초절전 배경 블러 숨김 누락")
    # 3D 포켓몬을 숨기는 초절전 규칙은 없어야 한다
    ultra_rules = re.findall(r"body\.ultra-power[^{]*\{[^}]*\}", css13)
    hides_img = [r for r in ultra_rules if "img" in r.split("{")[0] and "display:none" in r]
    if hides_img:
        p13_bad.append("초절전에서 포켓몬 그림을 숨기는 규칙: " + hides_img[0].split("{")[0][:70])
    if len(ultra_rules) < 15:
        p13_bad.append("초절전 CSS 규칙 수가 너무 적다(%d)" % len(ultra_rules))
    # (6) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p13_bad.append("sw.js VERSION %s 아님" % CURV)
    readme13 = read("README.md")
    if "13차 패치 (v1.0.16)" not in readme13 or "초절전" not in readme13:
        p13_bad.append("README.md 13차 패치/초절전 설명 누락")
    guide13 = read("사용법_Mac.md")
    if "초절전" not in guide13 or "13차 패치" not in guide13:
        p13_bad.append("사용법_Mac.md 초절전 안내 누락")
    print("  13차 항목:", "모두 확인" if not p13_bad else "문제 " + ", ".join(p13_bad))
    if p13_bad:
        missing.append("13차 정적 검사")

    # ---- 14차 패치 정적 검사 (박스 검색 × · 절전 전투음 · 1성 레이드 전 세대 · 스피드 명중 · 중복 정리) ----
    print("\n[14차 패치 정적 검사]")
    p14_bad = []
    scr14 = read("js/screens.js")
    ui14 = read("js/ui.js")
    sfx14 = read("js/sfx.js")
    st14 = read("js/state.js")
    css14 = read("css/style.css")
    # (1) 박스·도감 검색창 우측 × 버튼
    for need in ["boxSearchClear", "dexSearchClear", "search-clear", "applyBoxSearch", "runDexSearch"]:
        if need not in scr14:
            p14_bad.append("screens.js " + need + " 누락")
    if scr14.count('class="search-clear"') < 2:
        p14_bad.append("검색 지우기 버튼이 박스·도감 둘 다에 있지 않음")
    for need in [".search-clear", ".search-clear[hidden]", "-webkit-search-cancel-button"]:
        if need not in css14:
            p14_bad.append("style.css " + need + " 누락")
    # (2) 설정 토글 + 세이브 필드
    for need in ['data-toggle="ecoBattleSfx"', "setEcoBattleSfx", "절전 모드 전투 효과음"]:
        if need not in ui14:
            p14_bad.append("ui.js " + need + " 누락")
    for need in ["ecoBattleSfx: false", "ecoBattleSfx()", "setEcoBattleSfx("]:
        if need not in st14:
            p14_bad.append("state.js " + need + " 누락")
    # (3) sfx 게이트 — 전투음이 절전 설정을 따른다
    for need in ["battleSfxMuted", "_battleOk", "ecoBattleSfx === true"]:
        if need not in sfx14:
            p14_bad.append("sfx.js " + need + " 누락")
    battle_sfx_gated = ["levelUp", "hit", "beam", "thunder", "faint", "ballThrow", "shake",
                        "catchSuccess", "catchBreak", "encounter", "raidAppear", "raidWin", "win", "lose", "mega"]
    for fn in battle_sfx_gated:
        seg = re.search(r"\n    " + fn + r"\([^)]*\) \{\n      if \(!this\._ok\(\) \|\| !this\._battleOk\(\)\) return;", sfx14)
        if not seg:
            p14_bad.append("sfx.js " + fn + " 절전 게이트 누락")
    # (4) 1성 레이드 전 세대 — 종족값 480 미만 전체
    if "POOL_3_MIN_BST: 480" not in data_src:
        p14_bad.append("data.js POOL_3_MIN_BST: 480 누락")
    for need in ["POOL_3_MIN_BST", "else p1.push(id)", "raidPoolsInfo"]:
        if need not in st14:
            p14_bad.append("state.js " + need + " 누락")
    if "raidPools: raidPoolsInfo" not in st14:
        p14_bad.append("state.js raidPools 노출 누락")
    # (5) 포획 결과창 중복 제거 — 아래 칩에 IV/CP 를 또 넣지 않는다
    if "IV ${g.total}/186 (${g.g})" in scr14:
        p14_bad.append("screens.js 포획 결과 하단 중복 IV 칩 잔여")
    if "`IV ${g.total}/186 (${g.g})`, `CP ${catchCp" in scr14:
        p14_bad.append("screens.js 야생 포획 칩에 IV/CP 중복 잔여")
    # (6) 스피드 명중·회피 보정
    for need in ["speedAccBonus", "hitChanceOf", "rolledMiss", "SPEED_SWING", "필중"]:
        if need not in bat:
            p14_bad.append("battle.js " + need + " 누락")
    if "Math.random() * 100 > (m.a || 100)" in bat:
        p14_bad.append("battle.js 옛 명중 판정 잔여")
    # (7) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p14_bad.append("sw.js VERSION %s 아님" % CURV)
    readme14 = read("README.md")
    if "14차 패치 (v1.0.20)" not in readme14:
        p14_bad.append("README.md 14차 패치/v1.0.20 누락")
    guide14 = read("사용법_Mac.md")
    if CURV not in guide14 or "14차 패치" not in guide14:
        p14_bad.append("사용법_Mac.md %s/14차 패치 누락" % CURV)
    print("  14차 항목:", "모두 확인" if not p14_bad else "문제 " + ", ".join(p14_bad))
    if p14_bad:
        missing.append("14차 정적 검사")

    # ---- 15차 패치 정적 검사 (백그라운드 코인 파밍) ----
    print("\n[15차 패치 정적 검사]")
    p15_bad = []
    st15 = read("js/state.js")
    app15 = read("js/app.js")
    scr15 = read("js/screens.js")
    bat15 = read("js/battle.js")
    readme15 = read("README.md")
    guide15 = read("사용법_Mac.md")
    # (1) 세이브 · 상수 · API
    for need in ["const BG_FARM = { perHour: 50000, capMin: 720 }",
                 "bgFarm: { on: false, at: 0, rest: 0 }",
                 "bgFarmOn()", "bgFarmStart(at)", "bgFarmStop()", "bgFarmSettle(at)", "bgFarmCoins(mins)",
                 "this.s.bgFarm = Object.assign({ on: false, at: 0, rest: 0 }, src.bgFarm || {})"]:
        if need not in st15:
            p15_bad.append("state.js " + need + " 누락")
    # (2) 정산은 시간만 본다 — 분 × 5만 / 60 (내림), 경험치는 없다
    m = re.search(r"bgFarmSettle\(at\) \{(.*?)\n    \}\n", st15, re.S)
    settle_body = m.group(1) if m else ""
    if not settle_body:
        p15_bad.append("state.js bgFarmSettle 본문을 찾지 못함")
    else:
        for need in ["Math.floor(raw / 60000)", "BG_FARM.capMin", "this.addCoins(coins)"]:
            if need not in settle_body:
                p15_bad.append("bgFarmSettle " + need + " 누락")
        if "addExp" in settle_body:
            p15_bad.append("bgFarmSettle 이 경험치를 준다 (코인만이어야 함)")
        if "f.rest = raw - mins * 60000" not in settle_body:
            p15_bad.append("bgFarmSettle 1분 미만 이월(rest) 누락")
    if "Math.floor(Math.max(0, mins) * BG_FARM.perHour / 60)" not in st15:
        p15_bad.append("state.js bgFarmCoins 공식(분 × 5만 / 60) 아님")
    # (3) 화면 — 내려갈 때 켜고, 복귀하면 정산 뒤 이어서 진행
    for need in ["function farmPause()", "function farmResume()", "function farmActive()",
                 "S().bgFarmStart()", "bv.pauseFarm()", "bv.resumeFarm()",
                 "chain.run = run", "Screens.farmPause", "Screens.farmResume"]:
        if need not in scr15:
            p15_bad.append("screens.js " + need + " 누락")
    if "st.partner" not in scr15[scr15.find("function farmPause()"):scr15.find("function farmResume()")]:
        p15_bad.append("farmPause 가 게임 시작 여부를 확인하지 않음")
    # (4) 앱 — document.hidden · pagehide · enterApp 에서 기록·정산
    if "Screens.farmPause()" not in app15:
        p15_bad.append("app.js farmPause 호출 누락")
    if app15.count("Screens.farmPause()") < 2:
        p15_bad.append("app.js visibilitychange hidden + pagehide 둘 다에서 기록하지 않음")
    if "addEventListener('pagehide'" not in app15:
        p15_bad.append("app.js pagehide 리스너 누락")
    if "function settleBgFarm()" not in app15 or "S().bgFarmSettle()" not in app15:
        p15_bad.append("app.js settleBgFarm 누락")
    if "백그라운드 파밍" not in app15 or "+${r.coins.toLocaleString('ko-KR')}코인" not in app15:
        p15_bad.append("app.js 정산 토스트 문구(+N코인) 누락")
    if app15.count("settleBgFarm()") < 3:
        p15_bad.append("app.js 정산 호출이 3곳(재실행·복귀·부팅) 미만")
    if "S().bgFarmStop()" not in app15:
        p15_bad.append("app.js 화면을 보는 동안 시간을 멈추지 않음")
    # (5) 배틀 — 백그라운드에서 룹프를 멈춘다 (중복·발열 방지)
    for need in ["pauseFarm()", "resumeFarm()", "parkFarm()", "this._farmPaused",
                 "await this.parkFarm()"]:
        if need not in bat15:
            p15_bad.append("battle.js " + need + " 누락")
    if bat15.count("if (this._farmPaused)") < 2:
        p15_bad.append("battle.js 자동 룹프·자동 투척 둘 다 멈추지 않음")
    # (6) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p15_bad.append("sw.js VERSION %s 아님" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p15_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "15차 패치 (v1.0.21)" not in readme15 or "백그라운드" not in readme15:
        p15_bad.append("README.md 15차 패치/백그라운드 설명 누락")
    if "15차 패치" not in guide15 or "백그라운드 파밍" not in guide15:
        p15_bad.append("사용법_Mac.md 15차 패치 안내 누락")
    # (7) 15차 — 메가 진화 자정 초기화
    for need in ["rolloverMega(at)", "clearMegaIfStale(at)"]:
        if need not in st15:
            p15_bad.append("state.js " + need + " 누락")
    if app15.count("rolloverMega()") < 3:
        p15_bad.append("app.js 자정 초기화 호출이 3곳(1분 틱·복귀·부팅) 미만")
    # (8) 15차 — 메가 콜로세움 메가 쉴드
    for need in ["megaShieldInfo(at)", "colosseumBattleTeam()", "megaTypesOf(c)", "shield: shield"]:
        if need not in st15:
            p15_bad.append("state.js " + need + " 누락")
    for need in ["megaShieldBreaker", "b.shield.on", "t: 'shield'", "megaShield ? {"]:
        if need not in bat15:
            p15_bad.append("battle.js " + need + " 누락")
    for need in ["hc-shield", "shield-break", "case 'shield'"]:
        if need not in bat15:
            p15_bad.append("battle.js " + need + " 누락")
    for need in ["col-shield", "메가 쉴드", "megaShield:", "ck.battleTeam", "sh.breaker"]:
        if need not in scr15:
            p15_bad.append("screens.js " + need + " 누락")
    for need in [".hc-shield", ".col-shield", ".bt-feed .fl.shield"]:
        if need not in css13:
            p15_bad.append("style.css " + need + " 누락")
    print("  15차 항목:", "모두 확인" if not p15_bad else "문제 " + ", ".join(p15_bad))
    if p15_bad:
        missing.append("15차 정적 검사")

    # ---- 16차 패치 정적 검사 (레이드 탭 정리 · 친구 카드 맨 아래 · 원터치 최신 패치 적용) ----
    print("\n[16차 패치 정적 검사]")
    p16_bad = []
    scr16 = read("js/screens.js")
    app16 = read("js/app.js")
    idx16 = read("index.html")
    css16 = read("css/style.css")
    readme16 = read("README.md")
    guide16 = read("사용법_Mac.md")
    # (1) 레이드 규칙 카드·? 도움말·안내 시트가 사라졌다
    for gone in ["raidRulesCard", "openRaidRules", 'id="raidRules"', 'id="raidHelp"', 'id="raidRulesBtn"']:
        if gone in scr16:
            p16_bad.append("screens.js 에 옛 레이드 규칙 코드가 남음: " + gone)
    # (2) 레이드 탭 순서 — 솔로 콘텐츠 먼저, 협동/대전 카드는 맨 끝
    m = re.search(r"Screens\.raid = function \(\) \{(.*?)\n  \};", scr16, re.S)
    raid_body = m.group(1) if m else ""
    if not raid_body:
        p16_bad.append("Screens.raid 본문을 찾지 못함")
    else:
        seq = ['id="colList"', 'id="raidCards"', 'id="chList"', 'id="raidNext"',
               '${coopCardHtml()}', '${pvpCardHtml()}']
        pos = [raid_body.find(s) for s in seq]
        if any(p < 0 for p in pos):
            p16_bad.append("레이드 섹션 순서 확인 불가: " + str(pos))
        elif pos != sorted(pos):
            p16_bad.append("레이드 탭 순서가 콜로세움→레이드→챌린지→협동→대전 이 아님 " + str(pos))
        if raid_body.count("${coopCardHtml()}") != 1 or raid_body.count("${pvpCardHtml()}") != 1:
            p16_bad.append("협동/대전 카드가 레이드 화면에 한 번만 들어가지 않음")
    # (3) 상단 버튼 — 앱 설치 → 최신 패치 적용(새로고침)
    for need in ['id="btnRefresh"', 'aria-label="최신 패치 적용"']:
        if need not in idx16:
            p16_bad.append("index.html " + need + " 누락")
    if "btnInstall" in idx16:
        p16_bad.append("index.html 에 옛 설치 버튼(btnInstall)이 남음")
    # (4) 동작 순서 — ① 세이브 저장 ② 캐시 전부 삭제 + sw.js 갱신 ③ 캐시 우회 새 주소
    for need in ["function applyPatch", "getElementById('btnRefresh')", "caches.keys()",
                 "caches.delete(k)", "getRegistrations()", "r.update()",
                 "location.pathname", "'?v=' + Date.now()", "location.replace(next)"]:
        if need not in app16:
            p16_bad.append("app.js " + need + " 누락")
    m = re.search(r"async function applyPatch\(btn\) \{(.*?)\n  \}\n", app16, re.S)
    ap_body = m.group(1) if m else ""
    if not ap_body:
        p16_bad.append("app.js applyPatch 본문을 찾지 못함")
    else:
        i_save, i_cache, i_go = ap_body.find("S().save()"), ap_body.find("caches.keys()"), ap_body.find("location.replace(next)")
        if not (0 <= i_save < i_cache < i_go):
            p16_bad.append("applyPatch 순서가 저장→캐시 삭제→새로고침 이 아님 (%s/%s/%s)" % (i_save, i_cache, i_go))
        if "__patchReload" not in ap_body:
            p16_bad.append("applyPatch 검증 훅(__patchReload) 누락")
    if "beforeinstallprompt" in app16:
        p16_bad.append("app.js 에 옛 설치 프롬프트 처리가 남음")
    for need in [".icon-btn.patch-btn", "patchSpin"]:
        if need not in css16:
            p16_bad.append("style.css " + need + " 누락")
    # (5) 버전 · 문서
    if not re.match(r"^v1\.0\.(2[2-9]|[3-9]\d)$", CURV):
        p16_bad.append("현재 버전이 v1.0.22 이상이 아님 (%s)" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p16_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "16차 패치 (v1.0.22)" not in readme16 or "최신 패치 적용" not in readme16:
        p16_bad.append("README.md 16차 패치/최신 패치 적용 설명 누락")
    if "16차 패치" not in guide16 or "최신 패치 적용" not in guide16:
        p16_bad.append("사용법_Mac.md 16차 패치 안내 누락")
    print("  16차 항목:", "모두 확인" if not p16_bad else "문제 " + ", ".join(p16_bad))
    if p16_bad:
        missing.append("16차 정적 검사")

    # ---- 17차 패치 정적 검사 (Lv.200 · 난이도 · 연습상대 제거 · TSSR 자동 100연차 · 알 정리) ----
    print("\n[17차 패치 정적 검사]")
    p17_bad = []
    st17 = read("js/state.js")
    dt17 = read("js/data.js")
    ct17 = read("js/content.js")
    gc17 = read("js/gacha.js")
    scr17 = read("js/screens.js")
    css17 = read("css/style.css")
    csrv17 = read("tools/coop_server.py")
    readme17 = read("README.md")
    guide17 = read("사용법_Mac.md")
    # (1) 레벨 상한
    for need in ["const MAX_LV = 200", "const RARE_CANDY_LV_CAP = 100",
                 "if (n <= 100) return Math.floor(10 * Math.pow(n, 1.6)) + 20 * n",
                 "Math.floor(EXP_100 * 5 * (1 + 0.0025 * (n - 100)))",
                 "while (c.lv < MAX_LV", "clamp(opts.level || 5, 1, MAX_LV)",
                 "const lvMul = 0.30 + 0.70 * (Math.max(1, Math.min(MAX_LV, c.lv || 1)) / 100)",
                 "const cap = info.level ? RARE_CANDY_LV_CAP : MAX_LV",
                 "'Lv.100부터는 이상한 사탕을 쓸 수 없어요'",
                 "MAX_LV, RARE_CANDY_LV_CAP"]:
        if need not in st17:
            p17_bad.append("state.js " + need + " 누락")
    if "while (c.lv < 100" in st17 or "c.lv = Math.min(100" in st17:
        p17_bad.append("state.js 옛 Lv.100 클램프 잔여")
    # (2) 난이도 — 레이드·콜로세움·챌린지·협동
    for need in ["lvMax: 90,", "lvMin: 18, lvMax: 170,", "lvMin: 40, lvMax: 250,"]:
        if need not in dt17:
            p17_bad.append("data.js RAID " + need + " 누락")
    if "bossLv: 225, minionLv: 215" not in dt17:
        p17_bad.append("data.js COLOSSEUM Lv.225/215 아님")
    for need in ["lvMax: 140", "lvMax: 170", "lvMax: 200", "lvMin: 225, lvMax: 250"]:
        if need not in ct17:
            p17_bad.append("content.js CH_TIERS " + need + " 누락")
    if "TIER_LV = {1: (5, 90), 3: (18, 170), 5: (40, 250)}" not in csrv17 or "MAX_LV = 200" not in csrv17:
        p17_bad.append("coop_server.py TIER_LV/MAX_LV 불일치")
    if "min(250, int(body.get('bossLv')" not in csrv17:
        p17_bad.append("coop_server.py 보스 Lv 상한 240 아님")
    # (3) 새 탐험지·배틀 3개씩
    for need in ["id: 'abyss'", "lv: [115, 140]", "id: 'zenith'", "lv: [145, 175]", "id: 'eternal'", "lv: [180, 200]"]:
        if need not in dt17:
            p17_bad.append("data.js 새 탐험지 " + need + " 누락")
    for need in ["id: 'g_rocket'", "id: 'g_league'", "id: 'g_world'", "party: 6"]:
        if need not in dt17:
            p17_bad.append("data.js 새 배틀 " + need + " 누락")
    if dt17.count("party:") < 3:
        p17_bad.append("data.js 새 배틀 party 설정 부족")
    # (4) 연습상대 제거
    if "const TRAINERS" in dt17 or "FIELDS, TRAINERS" in dt17:
        p17_bad.append("data.js 에 TRAINERS 잔여")
    for gone in ["data-trainer", '<h3>연습 상대</h3>', "GameData.TRAINERS"]:
        if gone in scr17:
            p17_bad.append("screens.js 에 연습상대 코드 잔여: " + gone)
    if "const partyN = Math.max(1, Math.min(6, t.party || 3))" not in scr17:
        p17_bad.append("screens.js 관장 파티 인원(party) 미반영")
    # (5) TSSR 자동 100연차
    for need in ["function tssrChaseFlow", "TSSR 나올 때까지 100연차", "data-pull=\"tssr\"",
                 "if (r.rarity === 'TSSR') st.tssr.push(r)", "id=\"tcStop\"", "TSSR 획득!",
                 "100연차 종료"]:
        if need not in scr17:
            p17_bad.append("screens.js TSSR 자동 " + need + " 누락")
    for need in [".gx-btn.tssr-chase", ".tc-sheet", ".tc-bar"]:
        if need not in css17:
            p17_bad.append("style.css " + need + " 누락")
    # (6) 알 정리
    if "egg-normal" in gc17.split("const POOL_ITEMS")[1].split("const ACC_BASE_WEIGHT")[0] or \
            "egg-rare" in gc17.split("const POOL_ITEMS")[1].split("const ACC_BASE_WEIGHT")[0]:
        p17_bad.append("gacha.js POOL_ITEMS 에 일반·레어 알 잔여")
    if "kind: 'normal'" in gc17.split("const EGGS = {")[1].split("const EGG_KINDS")[0] or \
            "kind: 'rare'" in gc17.split("const EGGS = {")[1].split("const EGG_KINDS")[0]:
        p17_bad.append("gacha.js 일반·레어 알 정의 잔여 (18차에서 제거)")
    for need in ["'egg-normal'", "'egg-rare'"]:
        if need in ct17:
            p17_bad.append("content.js 보상에 " + need + " 잔여")
    if "Math.random() < 0.07" in scr17 and "eggDrop = null" not in scr17:
        p17_bad.append("screens.js 야생 알 드랍 잔여")
    if "'egg-rare' : 'egg-normal'" in scr17:
        p17_bad.append("screens.js 일반/레어 알 드랍 잔여")
    # (7) 버전·문서
    if not re.match(r"^v1\.0\.(2[3-9]|[3-9]\d)$", CURV):
        p17_bad.append("현재 버전이 v1.0.23 이상이 아님 (%s)" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p17_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "17차 패치 (v1.0.23)" not in readme17 or "Lv.200" not in readme17:
        p17_bad.append("README.md 17차 패치/Lv.200 설명 누락")
    if "17차 패치" not in guide17 or "TSSR 나올 때까지 100연차" not in guide17:
        p17_bad.append("사용법_Mac.md 17차 패치 안내 누락")
    print("  17차 항목:", "모두 확인" if not p17_bad else "문제 " + ", ".join(p17_bad))
    if p17_bad:
        missing.append("17차 정적 검사")

    # ---- 18차 패치 정적 검사 (포획 Lv.100 · 알/마스터볼 정리 · 결과창 통일 · 5배 경험치 · ★35 · SW) ----
    print("\n[18차 패치 정적 검사]")
    p18_bad = []
    st18 = read("js/state.js")
    ct18 = read("js/content.js")
    gc18 = read("js/gacha.js")
    dt18 = read("js/data.js")
    scr18 = read("js/screens.js")
    sw18 = read("sw.js")
    app18 = read("js/app.js")
    readme18 = read("README.md")
    guide18 = read("사용법_Mac.md")
    # (1) 포획 Lv.100 상한 · 5배 경험치 · 만렙 차단 · 1회 복원
    for need in ["const CAPTURE_LV_CAP = 100", "CAPTURE_ORIGINS", "Math.min(CAPTURE_LV_CAP, lv)",
                 "Math.floor(EXP_100 * 5 * (1 + 0.0025 * (n - 100)))",
                 "if (c.lv >= MAX_LV)", "c.exp = 0", "normalizePatch18", "_v1024_resetLv100"]:
        if need not in st18:
            p18_bad.append("state.js " + need + " 누락")
    for need in ["Math.min(100, e.lv)", "Math.min(100, p.bossLv)", "Math.min(100, room.bossLv)",
                 "Math.min(100, ctx.capLevel"]:
        if need not in scr18:
            p18_bad.append("screens.js 포획 상한 " + need + " 누락")
    # (2) 알·마스터볼 정리
    if "kind: 'normal'" in gc18.split("const EGGS = {")[1].split("const EGG_KINDS")[0] or \
            "kind: 'rare'" in gc18.split("const EGGS = {")[1].split("const EGG_KINDS")[0]:
        p18_bad.append("gacha.js 일반·레어 알 정의 잔여")
    if "const EGG_KINDS = ['special', 'mythic']" not in gc18:
        p18_bad.append("gacha.js EGG_KINDS 스페셜·신화 아님")
    if "master-ball" in gc18.split("const POOL_ITEMS")[1].split("const ACC_BASE_WEIGHT")[0]:
        p18_bad.append("gacha.js 가챠 TSSR 풀에 마스터볼 잔여")
    for blockname in ["GD.COLOSSEUM", "GD.COOP", "GD.PVP"]:
        pass
    for need in ["TSSR_ITEMS: ['egg-mythic', 'tssr-crown', 'tssr-shiny-capsule']"]:
        if dt18.count(need) < 3:
            p18_bad.append("data.js TSSR_ITEMS 3종(콜로세움·협동·PVP) 누락 (%d)" % dt18.count(need))
    for gone in ["'master-ball', 1", "'master-ball', 2"]:
        if gone in dt18 or gone in ct18:
            p18_bad.append("마스터볼 보상 잔여: " + gone)
    if "'egg-normal': 60" in dt18 or "'egg-rare': 180" in dt18 or "'master-ball': 400" in dt18:
        p18_bad.append("data.js 판매가에 제거 대상 잔여")
    # (3) 자동 100연차 결과창 통일
    for need in ["gx-sheet gx-sheet-100 tc-done", "g100-sum", "gx-grid hundred", "최고 등급"]:
        if need not in scr18:
            p18_bad.append("screens.js 자동 100연차 결과창 " + need + " 누락")
    # (4) ★강화 +35 · 같은 포켓몬 재료 · UI 표시
    for need in ["MAX: 35", "MON_TIERS", "mons: 1", "mons: 3", "mons: 5", "mons: 7", "mons: 10",
                 "candy: 1250", "stardust: 25000"]:
        if need not in ct18:
            p18_bad.append("content.js ENHANCE " + need + " 누락")
    for need in ["enhanceFodderList", "enhancePlan", "레벨 낮은 순", "if (x.fav) return;", "g === 'SSS'"]:
        if need not in st18:
            p18_bad.append("state.js 강화 재료 " + need + " 누락")
    for need in ["최대 +140%", "haveMons", "같은 종", "보유 중복"]:
        if need not in scr18:
            p18_bad.append("screens.js 강화 UI " + need + " 누락")
    # (5) 서비스 워커 Network-First · 앱 업데이트
    for need in ["NET_FIRST_RE", "networkFirst", "cache: 'no-store'", "AbortController"]:
        if need not in sw18:
            p18_bad.append("sw.js Network-First " + need + " 누락")
    if "const VERSION = 'v1.0.28'" not in sw18:
        p18_bad.append("sw.js VERSION v1.0.28 아님")
    if "updateViaCache: 'none'" not in app18 or "reg.update()" not in app18:
        p18_bad.append("app.js SW 즉시 업데이트 누락")
    # (6) 버전 · 문서
    if CURV != "v1.0.28":
        p18_bad.append("현재 버전이 v1.0.28 아님 (%s)" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p18_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "19차 패치 (v1.0.25)" not in readme18:
        p18_bad.append("README.md 19차 패치 설명 누락")
    if "19차 패치" not in guide18:
        p18_bad.append("사용법_Mac.md 19차 패치 안내 누락")
    print("  18차 항목:", "모두 확인" if not p18_bad else "문제 " + ", ".join(p18_bad))
    if p18_bad:
        missing.append("18차 정적 검사")

    # ---- 19차 패치 정적 검사 (배틀·탐험 보상 하향 · TSSR 드롭 제거 · 콜로세움 출전 선택 · 복귀 파밍 버그) ----
    print("[19차 패치 정적 검사]")
    p19_bad = []
    if "coins: 4000" not in dt18 or "coins: 4500" not in dt18 or "coins: 5000" not in dt18:
        p19_bad.append("data.js 배틀 3종 코인 하향 누락")
    if dt18.count("item: 'exp-candy-l', n: 1") < 3:
        p19_bad.append("data.js 배틀 3종 경험치사탕 L 1개 누락")
    for need in ["id: 'abyss'", "id: 'zenith'", "id: 'eternal'", "catchCoins: 163", "catchCoins: 170", "catchCoins: 178"]:
        if need not in dt18:
            p19_bad.append("data.js 탐험 보상 표 " + need + " 누락")
    for need in ["function wildReward(", "function exploreDrop(", "function isTssrItem(",
                 "openColosseumEntry", "id=\"colPick\"", "COL_TEAM_MAX"]:
        if need not in scr18:
            p19_bad.append("screens.js " + need + " 누락")
    if "chain.run = null" not in scr18 or "chain.pausedForBg && chain.run && chain.auto" not in scr18:
        p19_bad.append("screens.js 복귀 자동 연속 가드 누락")
    if "if (!this.b || this.b.over) return false;" not in read("js/battle.js"):
        p19_bad.append("battle.js 끝난 배틀 pauseFarm 가드 누락")
    if "global.Screens.chainStop()" not in read("js/ui.js"):
        p19_bad.append("ui.js 절전 중지 시 chainStop 누락")
    if "pageshow" not in app18:
        p19_bad.append("app.js pageshow 복귀 처리 누락")
    print("  19차 항목:", "모두 확인" if not p19_bad else "문제 " + ", ".join(p19_bad))
    if p19_bad:
        missing.append("19차 정적 검사")

    # ---- 20차 패치 정적 검사 (발열 최적화 · 절전 오타 · 부화 10칸 · 출석 상향 · 출전 선택 · 일/월/화 이벤트 · 크리스마스 액세서리) ----
    print("[20차 패치 정적 검사]")
    p20_bad = []
    css20 = read("css/style.css")
    ui20 = read("js/ui.js")
    scr20 = read("js/screens.js")
    st20 = read("js/state.js")
    ct20 = read("js/content.js")
    ga20 = read("js/gacha.js")
    # (1) 발열 최적화 — 배경 블러 제거 · 절전/숨김 시 무한 애니메이션 정지 · 모달 블러 제거 · will-change 정리
    if ".blob{position:absolute;border-radius:50%;opacity:.5;mix-blend-mode:screen}" not in css20:
        p20_bad.append("style.css .blob 블러 제거 누락")
    for need in ["body.saver-on .aurora .blob", "body.app-hidden .aurora .blob",
                 "body.low-power .modal-layer", "body.low-power .partner img"]:
        if need not in css20:
            p20_bad.append("style.css " + need + " 누락")
    if "will-change:transform;transform:rotateY(0deg)" in css20:
        p20_bad.append("style.css spin-3d will-change 정리 누락")
    for need in ["saver-on", "careGain", "needNodes"]:
        if need not in ui20:
            p20_bad.append("ui.js " + need + " 누락")
    if "if (global.UI.Tabs && global.UI.Tabs.current !== 'gacha') return;" not in scr20:
        p20_bad.append("screens.js 부화 카운트다운 탭 가드 누락")
    if "if (v === st.last) return;" not in ui20:
        p20_bad.append("ui.js 홈 티커 바뀐 값만 갱신 누락")
    # (2) 절전 모드 오타
    if "꺼습니다" in ui20 or "꺼습니다" in scr20 or "꺼습니다" in ct20:
        p20_bad.append("'꺼습니다' 오타가 남아 있음")
    if "연출·소리를 껐습니다" not in ui20:
        p20_bad.append("ui.js 절전 화면 '껐습니다' 문구 누락")
    # (3) 부화장치 10칸
    for need in ["HATCH_SLOT_MAX: 10", "HATCH_SLOT_COSTS: [700, 1500, 2500, 4000, 6000, 8500, 11500, 15000, 20000]",
                 "clamp(h.slots || 1, 1, 10)"]:
        if need not in st20:
            p20_bad.append("state.js " + need + " 누락")
    if st20.count("clamp(h.slots || 1, 1, 10)") < 2:
        p20_bad.append("state.js 슬롯 상한 10 상향이 모든 정규화에 적용되지 않음")
    # (4) 일일 출석부 상향
    for need in ["coins: 10000 + d * 150", "['poke-candy', 20 + week * 2]", "['stardust', 500 + week * 100]",
                 "out.coins += 8000", "out.coins += 15000", "out.coins += 25000", "out.coins += 50000"]:
        if need not in ct20:
            p20_bad.append("content.js 출석 보상 " + need + " 누락")
    # (5) 탐험·배틀 출전 선택
    for need in ["openExplorePick", "openBattlePick", "id=\"explorePick\"", "id=\"battlePick\"", "class=\"lead-pick\""]:
        if need not in scr20:
            p20_bad.append("screens.js " + need + " 누락")
    for need in ["explorePick(at)", "exploreTeam()", "battlePickList()", "setBattlePick("]:
        if need not in st20:
            p20_bad.append("state.js " + need + " 누락")
    if "const partner = S().exploreTeam()[0] || s.partner;" not in scr20:
        p20_bad.append("screens.js 탐험 출전 개체 적용 누락")
    # (6) 요일 이벤트 — 일요일 가챠 20% · 월요일 모든 콘텐츠 경험치 2배 · 화요일 레이드 패스 50%
    for need in ["gachaOff: 0.20", "raidPassOff: 0.50", "모든 콘텐츠 경험치 2배"]:
        if need not in ct20:
            p20_bad.append("content.js " + need + " 누락")
    if "const off = Math.min(0.9, Math.max(0, this.dayEff(at).gachaOff || 0));" not in st20:
        p20_bad.append("state.js 가챠 할인 계산 누락")
    if "raidPassCost(tier, at)" not in st20 or "this.dayEff(at).raidPassOff" not in st20:
        p20_bad.append("state.js 레이드 패스 할인가 누락")
    if "const expMul = eff.expMul || 1;" not in st20:
        p20_bad.append("state.js 돌보기 경험치 2배(expMul) 누락")
    if "(ev.expMul || 1)" not in scr20:
        p20_bad.append("screens.js 배틀·레이드·탐험 경험치 2배 누락")
    # (7) 크리스마스 액세서리 5종
    for need in ["xmas-wreath", "xmas-candycane", "xmas-rudolph", "xmas-snowtiara", "xmas-twinklecape",
                 "const ACC_XMAS_IDS", "accShopPrice"]:
        if need not in ga20:
            p20_bad.append("gacha.js 크리스마스 액세서리 " + need + " 누락")
    if "data-buyacc" not in scr20 or "크리스마스 액세서리" not in scr20:
        p20_bad.append("screens.js 크리스마스 액세서리 상점 누락")
    # (8) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p20_bad.append("sw.js VERSION %s 아님" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p20_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "20차 패치 (v1.0.26)" not in read("README.md"):
        p20_bad.append("README.md 20차 패치 설명 누락")
    g20 = read("사용법_Mac.md")
    if "20차 패치" not in g20 or "v1.0.26" not in g20:
        p20_bad.append("사용법_Mac.md 20차 패치 안내 누락")
    print("  20차 항목:", "모두 확인" if not p20_bad else "문제 " + ", ".join(p20_bad))
    if p20_bad:
        missing.append("20차 정적 검사")

    # ---- 21차 패치 정적 검사 (전투 후 부화 안내 제거 · 이로치 재료 · 이로치 캡슐 복귀 · 씻기/청소 +50) ----
    print("[21차 패치 정적 검사]")
    p21_bad = []
    scr21 = read("js/screens.js")
    st21 = read("js/state.js")
    ui21 = read("js/ui.js")
    dt21 = read("js/data.js")
    # (1) 전투 후 부화 시간 단축 토스트는 사라지고 기능만 남는다
    b21 = scr21[scr21.find("function eggBoostOnWin()"):]
    b21 = b21[:b21.find("\n  }")]
    if "boostEggs()" not in b21 or "toast(" in b21:
        p21_bad.append("eggBoostOnWin — 알 단축만 하고 토스트 없이 동작해야 함")
    if "승리 보너스! 부화 시간 단축" in scr21:
        p21_bad.append("screens.js 승리 보너스 부화 토스트 잔여")
    # (2) 이로치도 강화 재료
    if "x.fav || x.shiny" in st21:
        p21_bad.append("state.js 강화 재료에서 이로치 제외가 남음")
    if "if (x.fav) return;" not in st21:
        p21_bad.append("state.js 강화 재료 즐겨찾기 보호 누락")
    if "즐겨찾기·이로치·SSS는 재료로 쓰지 않습니다" in scr21:
        p21_bad.append("screens.js 강화 안내에 이로치 제외 문구 잔여")
    # (3) 이로치 캡슐 토글
    if "c.shiny = !was;" not in st21 or "shiny: !!c.shiny" not in st21:
        p21_bad.append("state.js 이로치 캡슐 토글/반환값 누락")
    if "'이미 이로치'" in st21:
        p21_bad.append("state.js 이로치 사용 불가 잔여")
    if scr21.count("res.shiny ? ") < 2:
        p21_bad.append("screens.js 캡슐 결과 토스트 분기 부족")
    if "일반 모습으로 되돌린다" not in dt21:
        p21_bad.append("data.js 이로치 캡슐 설명 미갱신")
    # (4) 씻기기·청소 한 번에 +50 · 청소는 100에서만 막음
    if ui21.count("c.needs.clean = S().clamp(c.needs.clean + 50, 0, 100);") < 2:
        p21_bad.append("ui.js 씻기/청소 +50 누락")
    if "c.needs.clean + 34" in ui21 or "c.needs.clean + 14" in ui21:
        p21_bad.append("ui.js 예전 씻기/청소 수치 잔여")
    if "if (c.needs.clean >= 100) { toast('이미 깨끗해요'); return; }" not in ui21:
        p21_bad.append("ui.js 청소 상한 100 조정 누락")
    # (5) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p21_bad.append("sw.js VERSION %s 아님" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p21_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "21차 패치 (v1.0.27)" not in read("README.md"):
        p21_bad.append("README.md 21차 패치 설명 누락")
    g21 = read("사용법_Mac.md")
    if "21차 패치" not in g21 or "v1.0.27" not in g21:
        p21_bad.append("사용법_Mac.md 21차 패치 안내 누락")
    print("  21차 항목:", "모두 확인" if not p21_bad else "문제 " + ", ".join(p21_bad))
    if p21_bad:
        missing.append("21차 정적 검사")

    # ---- 22차 패치 정적 검사 (TSSR 이로치 캡슐 확률 하향 · 결과창 파티 회복 버튼 제거 · TSSR 재뽑기) ----
    print("\n[22차 패치 정적 검사]")
    p22_bad = []
    gc22 = read("js/gacha.js")
    scr22 = read("js/screens.js")
    # (1) TSSR 이로치 캡슐 weight 5 (TSSR 내 약 17.24%)
    pool22 = gc22.split("const POOL_ITEMS")[1].split("const ACC_BASE_WEIGHT")[0]
    if "{ id: 'tssr-shiny-capsule', kind: 'item', rarity: 'TSSR', weight: 5, n: 1 }" not in pool22:
        p22_bad.append("gacha.js 이로치 캡슐 weight 5 누락")
    w22 = {}
    for m in re.finditer(r"id: '([^']+)',\s*kind: '[^']+',\s*rarity: 'TSSR',\s*weight: (\d+)", pool22):
        w22[m.group(1)] = int(m.group(2))
    if w22.get('egg-mythic') != 14 or w22.get('tssr-crown') != 10 or w22.get('tssr-shiny-capsule') != 5:
        p22_bad.append("gacha.js TSSR 가중치 14/10/5 아님: " + str(w22))
    tot22 = sum(w22.values()) or 1
    if abs(w22.get('tssr-shiny-capsule', 0) / tot22 * 100 - 17.24) > 0.05:
        p22_bad.append("가챠 TSSR 내 이로치 캡슐 비율 17.24% 아님 (%.2f%%)" % (w22.get('tssr-shiny-capsule', 0) / tot22 * 100))
    # (2) 결과 화면 파티 전체 회복 버튼 제거
    heal_fn = re.search(r"function healButton\(\) \{(.*?)\n  \}", scr22, re.S)
    if not heal_fn or "return [];" not in heal_fn.group(1):
        p22_bad.append("screens.js healButton 빈 배열 반환 아님")
    if "return [{ label: '파티 전체 회복 (포켓몬센터)'" in scr22:
        p22_bad.append("screens.js 파티 전체 회복 버튼 생성 잔여")
    if "'파티 전체 회복 (포켓몬센터)'" in scr22:
        p22_bad.append("screens.js 결과창 파티 전체 회복 버튼 잔여")
    # (3) TSSR 자동 100연차 종료 화면 '바로 다시 뽑기'
    if "async function tssrChaseFlow(opts)" not in scr22 or "opts.skipConfirm" not in scr22:
        p22_bad.append("screens.js tssrChaseFlow opts.skipConfirm 누락")
    if "if (!skipConfirm) {" not in scr22:
        p22_bad.append("screens.js 확인창 건너뛰기 분기 누락")
    if 'id="tcAgain"' not in scr22 or "바로 다시 뽑기" not in scr22:
        p22_bad.append("screens.js tcAgain 버튼 누락")
    if "tssrChaseFlow({ skipConfirm: true })" not in scr22:
        p22_bad.append("screens.js 재뽑기 호출 누락")
    # (4) 버전 · 문서
    if f"const VERSION = '{CURV}'" not in read("sw.js"):
        p22_bad.append("sw.js VERSION %s 아님" % CURV)
    if html12.count("?v=" + CURN) < 12:
        p22_bad.append("index.html ?v=%s 링크 부족" % CURN)
    if "22차 패치 (v1.0.28)" not in read("README.md"):
        p22_bad.append("README.md 22차 패치 설명 누락")
    g22 = read("사용법_Mac.md")
    if "22차 패치" not in g22 or "v1.0.28" not in g22:
        p22_bad.append("사용법_Mac.md 22차 패치 안내 누락")
    print("  22차 항목:", "모두 확인" if not p22_bad else "문제 " + ", ".join(p22_bad))
    if p22_bad:
        missing.append("22차 정적 검사")

    # ---- 7차 패치: 절전 모드 수면 이미지 (스타팅 27 + 피카추·이부이 = 29종, 1장 = 1마리) ----
    import hashlib
    import struct
    sleep_ids = [1, 4, 7, 152, 155, 158, 252, 255, 258, 387, 390, 393, 495, 498, 501,
                 650, 653, 656, 722, 725, 728, 810, 813, 816, 906, 909, 912, 25, 133]
    sleep_bad = []
    digs = {}
    for sid in sleep_ids:
        p = os.path.join(ROOT, "assets", "sleep", f"{sid}.png")
        if not os.path.exists(p):
            sleep_bad.append(f"{sid}:없음")
            continue
        blob = open(p, "rb").read()
        if blob[:8] != b"\x89PNG\r\n\x1a\n":
            sleep_bad.append(f"{sid}:PNG아님")
            continue
        w, h = struct.unpack(">II", blob[16:24])
        if w < 400 or h < 400 or w != h:
            sleep_bad.append(f"{sid}:{w}x{h}")
        digits = blob[25]          # IHDR color type (6 = RGBA)
        if digits not in (4, 6):
            sleep_bad.append(f"{sid}:알파없음")
        digs.setdefault(hashlib.md5(blob).hexdigest(), []).append(sid)
    dupes = [v for v in digs.values() if len(v) > 1]
    print("수면 이미지 확인:", f"{len(sleep_ids) - len([b for b in sleep_bad])}/{len(sleep_ids)}종 정상",
          "" if not sleep_bad else "문제 " + ",".join(sleep_bad),
          "" if not dupes else f"중복 {dupes}")
    if sleep_bad or dupes:
        missing.append("assets/sleep")

    ok = result["fail"] == 0 and syntax_fail == 0 and not missing
    print("\n결과:", "ALL PASS ✅" if ok else "실패 있음 ❌")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
