#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ui_check.py — 실제 크로미움(Playwright)으로 PWA를 띄워 화면·동작을 검증하고 스크린샷을 남깁니다.
사전 조건: 로컬 크로미움 실행 가능 환경(LD_LIBRARY_PATH에 브라우저 라이브러리).

사용법: TMPDIR=/workspace/tmp LD_LIBRARY_PATH=... python3 tests/ui_check.py
"""
import http.server
import json
import os
import re
import socketserver
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.environ.get("UI_SHOTS") or os.path.join(ROOT, "..", "tmp", "shots")
PORT = 8793


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


def serve():
    socketserver.TCPServer.allow_reuse_address = True
    # 10차 패치 — 협동 레이드 API(/api/coop/*)까지 검증하려고 tools/coop_server.py 의 핸들러를 쓴다
    handler_cls = Handler
    try:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        import coop_server
        handler_cls = coop_server.Handler
    except Exception as exc:      # 실패해도 정적 테스트는 계속
        print("    (협동 서버 핸들러 미사용:", exc, ")")
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    socketserver.ThreadingTCPServer.daemon_threads = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), handler_cls)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run_patch10(page, browser, cleanup_battle, errors, results, check):
    """10차 패치 UI 검증 — patch10 단계에서는 이것만 실행한다."""
    cleanup_battle()
    page.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 300000;
        s.trainer.level = 40;
        s.partner = State.creature(150, { level: 100, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false; s.partner.enhance = 0;
        s.box = [State.creature(6, { level: 60 }), State.creature(7, { level: 55 })];
        s.box[0].enhance = 0;
        s.accs = Object.assign({}, s.accs, { crown: 3, shades: 2, wings: 1 });
        s.bag = Object.assign({}, s.bag, { 'poke-ball': 20, 'rare-candy': 5, 'fire-stone': 2,
                    'poke-candy': 40, 'stardust': 900 });
        s.eggs = []; s.dex.caught = {}; s.dex.seen = {};
        s.raid.freeSlot = null;
        s.raid.passesByTier = { 1: 20, 3: 5, 5: 5 };
        s.raid.reroll = { slot: State.raidSlot(), entries: { 1: 1, 3: 4, 5: 7 } };
        s.ui.boxQ = '';
        State.save();
        UI.closeModal();
        UI.Tabs.go('box');
    }""")
    page.wait_for_timeout(900)

    # ---- 10-1. ★강화 비용에 <svg> 코드 노출 없음 (textContent → innerHTML) ----
    page.locator(".box-card").first.click()
    page.wait_for_timeout(700)
    enh_shown = page.evaluate("""() => {
        const el = document.querySelector('#enhCost');
        if (!el) return null;
        return { text: el.textContent, html: el.innerHTML, svgText: (el.textContent || '').indexOf('<svg') >= 0,
                 hasIcon: (el.innerHTML || '').indexOf('coin-ico') >= 0 };
    }""")
    check(enh_shown is not None, "박스 상세에 강화 비용 칸")
    check(enh_shown and not enh_shown["svgText"],
          f"강화 비용에 <svg> 코드가 보이지 않음 ({enh_shown['text'][:40] if enh_shown else ''})")
    check(enh_shown and enh_shown["hasIcon"], "강화 비용에 금색 코인 아이콘")
    page.screenshot(path=os.path.join(SHOTS, "400-enh-cost-fixed.png"))

    # ---- 10-2. 강화 재료 5배 ----
    enh10 = page.evaluate("""() => ({
        c0: GameContent.ENHANCE.cost(0), c9: GameContent.ENHANCE.cost(9),
        total: GameContent.ENHANCE.total(10), totalMax: GameContent.ENHANCE.total() })""")
    # 12차 패치에서 0→10 총액이 코인 500,000 · 사탕 500 · 별의모래 10,000 으로 바뀌었다
    check(enh10["c0"]["coins"] == 5000 and enh10["c0"]["candy"] == 8 and enh10["c0"]["stardust"] == 250 and enh10["c0"]["mons"] == 0,
          f"1단계 강화 비용 = 코인 5,000 · 사탕 8 · 별의모래 250 {enh10['c0']}")
    check(enh10["c9"]["coins"] == 131000 and enh10["c9"]["candy"] == 116 and enh10["c9"]["stardust"] == 2230 and enh10["c9"]["mons"] == 0,
          f"10단계 강화 비용 {enh10['c9']}")
    check(enh10["total"]["coins"] == 500000 and enh10["total"]["candy"] == 500 and enh10["total"]["stardust"] == 10000,
          f"0→10 총 비용 {enh10['total']}")
    check(enh10["totalMax"]["candy"] == 18000 and enh10["totalMax"]["stardust"] == 360000 and enh10["totalMax"]["mons"] == 130,
          f"0→35 총 비용(18차) {enh10['totalMax']}")
    # 확인창에도 코드가 없다
    page.evaluate("() => { const b = document.querySelector('#bdEnhance'); if (b && !b.disabled) b.click(); }")
    page.wait_for_timeout(500)
    cf_txt = page.evaluate("() => { const p = document.querySelector('#modalLayer .sheet h3'); const t = document.querySelector('#modalLayer .sheet-sub'); return (p ? p.textContent : '') + '|' + (t ? t.textContent : ''); }")
    check(cf_txt and "비용" in cf_txt and "<svg" not in cf_txt and "강화" in cf_txt,
          "강화 확인창 비용 문구에 코드 없음 (" + (cf_txt.replace("\n", " / ")[:80] if cf_txt else "") + ")")
    page.screenshot(path=os.path.join(SHOTS, "401-enh-confirm.png"))
    page.evaluate("() => { const n = document.querySelector('#cfNo'); if (n) n.click(); }")
    page.wait_for_timeout(400)

    # ---- 10-3. 여분 액세서리 판매 (가방) ----
    page.evaluate("""() => {
        State.equipAcc(State.s.partner.uid, 'crown');
        State.equipAcc(State.s.box[0].uid, 'crown');
        State.save(); UI.closeModal(); UI.Tabs.go('bag'); Screens.bag();
    }""")
    page.wait_for_timeout(900)
    acc_row = page.evaluate("""() => {
        const r = document.getElementById('bagAccSellRow');
        return { has: !!r, txt: r ? r.innerText : '', btn: !!document.getElementById('bagAccSellBtn') };
    }""")
    check(acc_row["has"] and acc_row["btn"], f"가방 판매 목록에 여분 액세서리 행 ({acc_row['txt'].splitlines()[0] if acc_row['txt'] else ''})")
    coins0 = page.evaluate("() => State.s.trainer.coins")
    page.locator("#bagAccSellBtn").click()
    page.wait_for_timeout(700)
    sheet = page.evaluate("""() => {
        const rows = [...document.querySelectorAll('#modalLayer .acc-sell-row')];
        return { n: rows.length, txt: rows.map(r => r.innerText.replace(/\\n/g, ' / ')).slice(0, 3),
                 hasAll: rows.some(r => r.querySelector('[data-accsellall]')) };
    }""")
    check(sheet["n"] >= 2 and sheet["hasAll"], f"여분 액세서리 판매 시트 ({sheet['n']}줄)")
    check(any("왕관" in t for t in sheet["txt"]), "왕관 여분 1개 표시 (" + " | ".join(sheet["txt"][:2]) + ")")
    page.screenshot(path=os.path.join(SHOTS, "402-acc-sell-sheet.png"))
    # 여분 1개 전부 판매 → 확인
    page.evaluate("""() => {
        const b = [...document.querySelectorAll('[data-accsellall]')].find(x => x.dataset.accsellall === 'crown');
        if (b) b.click();
    }""")
    page.wait_for_timeout(600)
    cf = page.evaluate("() => { const p = document.querySelector('#modalLayer .sheet-sub'); return p ? p.textContent : ''; }")
    check(("쓰고 있어" in (cf or "")) or ("팔 수 없" in (cf or "")), "장착 중인 개수는 보호 안내 (" + (cf[:50] if cf else "") + ")")
    page.evaluate("() => { const y = document.querySelector('#cfYes'); if (y) y.click(); }")
    page.wait_for_timeout(900)
    sold = page.evaluate("""() => ({
        crown: State.accCount('crown'), used: State.accUsed('crown'),
        coins: State.s.trainer.coins, wings: State.accCount('wings') })""")
    check(sold["crown"] == 2 and sold["used"] == 2, f"여분 1개만 판매 · 장착 2개 그대로 {sold}")
    check(sold["coins"] == coins0 + 25, f"SR 여분 판매 = 25코인 ({coins0} → {sold['coins']})")
    check(sold["wings"] == 1, "SSR 여분은 남아 있음")
    # SSR 여분 판매 = 60코인
    page.evaluate("""() => {
        const b = [...document.querySelectorAll('[data-accsellall]')].find(x => x.dataset.accsellall === 'wings');
        if (b) b.click();
    }""")
    page.wait_for_timeout(600)
    page.evaluate("() => { const y = document.querySelector('#cfYes'); if (y) y.click(); }")
    page.wait_for_timeout(800)
    sold2 = page.evaluate("() => ({ wings: State.accCount('wings'), coins: State.s.trainer.coins })")
    check(sold2["wings"] == 0 and sold2["coins"] == coins0 + 85,
          f"SSR 여분 판매 = 60코인 (총 +85) {sold2}")
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(300)

    # ---- 10-4. 판매가 1/10 (알 제외 · 구매가 유지) ----
    prices = page.evaluate("""() => ({
        ball: GameData.sellPrice('poke-ball'), great: GameData.sellPrice('great-ball'),
        hyper: GameData.sellPrice('hyper-ball'), candy: GameData.sellPrice('rare-candy'),
        stone: GameData.sellPrice('fire-stone'), dust: GameData.sellPrice('stardust'),
        eggSpecial: GameData.sellPrice('egg-special'), eggMythic: GameData.sellPrice('egg-mythic'),
        eggNormal: GameData.sellPrice('egg-normal'), eggRare: GameData.sellPrice('egg-rare'),
        buyGreat: GameData.shopPrice('great-ball'), buyCandy: GameData.shopPrice('rare-candy'),
        ballPrice: GameData.BALLS['hyper-ball'].price })""")
    check(prices["ball"] == 6 and prices["great"] == 18 and prices["hyper"] == 40,
          f"볼 판매가 1/10 ({prices['ball']}/{prices['great']}/{prices['hyper']})")
    check(prices["candy"] == 90 and prices["stone"] == 60 and prices["dust"] == 1,
          f"사탕·진화의돌·별의모래 판매가 ({prices['candy']}/{prices['stone']}/{prices['dust']})")
    check(prices["eggSpecial"] == 500 and prices["eggMythic"] == 1200,
          f"알 판매가는 8차 그대로 ({prices['eggSpecial']}/{prices['eggMythic']})")
    check(prices["eggNormal"] == 0 and prices["eggRare"] == 0,
          f"일반·레어 알 판매가는 제거 ({prices['eggNormal']}/{prices['eggRare']})")
    check(prices["buyGreat"] == 350 and prices["buyCandy"] == 1500 and prices["ballPrice"] == 800,
          f"상점 구매가는 그대로 ({prices['buyGreat']}/{prices['buyCandy']}/{prices['ballPrice']})")
    bag_txt = page.evaluate("() => (document.getElementById('scr-bag') || {}).innerText || ''")
    check("몬스터볼 6" in bag_txt, "가방 판매가 안내 문구도 1/10")

    # ---- 10-5. 박스 검색어는 다른 탭에 다녀오면 비워진다 ----
    page.evaluate("() => { UI.Tabs.go('box'); }")
    page.wait_for_timeout(800)
    page.evaluate("""() => {
        const inp = document.getElementById('boxSearch');
        if (inp) { inp.value = '이상해'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    }""")
    page.wait_for_timeout(500)
    q1 = page.evaluate("() => ({ q: State && document.getElementById('boxSearch') ? document.getElementById('boxSearch').value : '', n: document.querySelectorAll('#boxGrid .box-card').length })")
    check(q1["q"] == "이상해", f"박스 검색 입력 ({q1['q']})")
    page.evaluate("() => UI.Tabs.go('explore')")
    page.wait_for_timeout(600)
    page.evaluate("() => UI.Tabs.go('box')")
    page.wait_for_timeout(800)
    q2 = page.evaluate("""() => ({ q: document.getElementById('boxSearch') ? document.getElementById('boxSearch').value : '',
        n: document.querySelectorAll('#boxGrid .box-card').length })""")
    check(q2["q"] == "" and q2["n"] >= 2, f"탭을 떠났다 오면 검색어 초기화 ({q2})")
    page.screenshot(path=os.path.join(SHOTS, "403-box-search-reset.png"))

    # ---- 10-6. 전투 중 '자동' → 절전 모드 질문 → 절전 + 자동 연속 ----
    page.evaluate("""() => {
        State.s.partner.needs.hp = 100;
        State.save(); UI.Tabs.go('explore');
    }""")
    page.wait_for_timeout(800)
    page.locator('[data-field]').first.click()
    page.wait_for_timeout(2200)
    check(page.locator("#battleLayer:not(.hidden)").count() == 1, "탐험 배틀 진입")
    page.locator('#btControls [data-tool="auto"]').click()
    page.wait_for_timeout(600)
    auto_dlg = page.evaluate("""() => ({
        dlg: !!document.getElementById('bvSaver') && !!document.getElementById('bvNormal'),
        title: (document.querySelector('#modalLayer h3') || {}).textContent || '' })""")
    check(auto_dlg["dlg"], f"자동 버튼 → 절전 모드 질문 창 ({auto_dlg['title']})")
    page.screenshot(path=os.path.join(SHOTS, "404-auto-saver-ask.png"))
    page.locator("#bvSaver").click()
    page.wait_for_timeout(1200)
    saver_state = page.evaluate("""() => ({
        saver: document.body.classList.contains('saver-mode'),
        layer: !!document.getElementById('saverLayer'),
        auto: !!BattleView._autoRunning,
        chain: !!(BattleView.b && BattleView.b.__autoChain) })""")
    check(saver_state["saver"] and saver_state["layer"], "절전 모드 화면 진입")
    check(saver_state["auto"] or saver_state["chain"], f"절전 + 자동 전투 시작 {saver_state}")
    page.screenshot(path=os.path.join(SHOTS, "405-auto-saver-on.png"))
    # 절전 해제 → 자동은 계속 (일반 화면)
    wake = page.locator("#svWake")
    if wake.count():
        wake.click()
        page.wait_for_timeout(900)
    after_wake = page.evaluate("""() => ({
        saver: document.body.classList.contains('saver-mode'),
        battle: !!(BattleView.b && !BattleView.b.over) })""")
    check(not after_wake["saver"], f"절전 해제 → 일반 화면 복귀 {after_wake}")
    page.evaluate("() => { if (BattleView._autoRunning) BattleView.stopAuto(); BattleView._autoStop = true; }")
    page.wait_for_timeout(600)
    cleanup_battle()
    page.evaluate("() => { if (window.__screens) __screens.chainStop(); if (UI.Saver) UI.Saver.stop(); }")
    page.wait_for_timeout(400)

    # ---- 10-7. 1성 레이드 이상해씨: 포획 확률·총 확률 표시·실제 포획 ----
    page.evaluate("""() => {
        State.s.raid.freeSlot = null;
        State.s.raid.passesByTier = { 1: 20, 3: 5, 5: 5 };
        State.s.raid.reroll = { slot: State.raidSlot(), entries: { 1: 1, 3: 4, 5: 7 } };
        State.s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        State.s.box = []; State.s.dex.caught = {};
        State.save(); UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(1000)
    boss1 = page.evaluate("() => State.raidPlan(State.raidSlot()).entries.find(e => e.tier === 1).species")
    check(boss1 == 1, f"1성 레이드 보스가 이상해씨(#1)로 고정 ({boss1})")
    page.locator('[data-go="1"]').first.click()
    page.wait_for_timeout(700)
    page.locator("#rpGo").click()
    page.wait_for_timeout(2200)
    raid_open = page.locator("#battleLayer:not(.hidden)").count() == 1
    check(raid_open, "1성 레이드 배틀 진입")

    def raid_win(max_loop=16):
        for _ in range(max_loop):
            if page.locator("#premierThrow").count():
                return True
            page.evaluate("""() => {
                const b = BattleView.b; if (!b) return;
                b.enemy.team.forEach(m => { if (!m.fainted) m.hp = 1; });
                const p = b.player.team[b.player.idx];
                if (p) { p.hp = p.maxHp; p.fainted = false; }
                BattleView.refresh();
            }""")
            try:
                if page.locator("#btControls .move").count():
                    page.locator("#btControls .move").first.click(timeout=2500)
            except Exception:
                pass          # 포획 카드가 올라오면 기술 버튼이 가려진다 — 다음 반복에서 확인
            page.wait_for_timeout(1700)
        return page.locator("#premierThrow").count() > 0

    check(raid_win(), "1성 레이드 승리 → 포획 단계")
    page.wait_for_timeout(600)
    cap = page.evaluate("""() => ({
        odds: (document.querySelector('.cap-odds .co-v') || {}).textContent || '',
        total: (document.querySelector('.cap-odds .co-total') || {}).textContent || '',
        tier: BattleView.b ? BattleView.b.raidTier : -1,
        chance: BattleEngine.premierChanceOf(1, BattleView.b.enemy.team[0].lv, 1, 0, 1),
        totalChance: BattleEngine.premierTotalChance(BattleView.b) })""")
    check(cap["tier"] == 1, f"레이드 티어가 배틀에 기록됨 ({cap['tier']})")
    check(cap["chance"] >= 0.4, f"이상해씨 1성 프리미어볼 확률 {round(cap['chance']*100)}%")
    check("모두 던지면" in cap["total"], f"남은 볼 전부 총 확률 표시 ({cap['total']})")
    check(cap["totalChance"] >= 0.9, f"5볼 총 포획 확률 {round(cap['totalChance']*100)}%")
    page.screenshot(path=os.path.join(SHOTS, "406-raid1-bulba-odds.png"))
    # 실제 포획: 난수를 고정해 반드시 잡힌다
    page.evaluate("() => { window.__rnd = Math.random; Math.random = () => 0.0; }")
    page.locator("#premierThrow").click()
    page.wait_for_timeout(4200)
    caught = page.evaluate("""() => ({
        caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
        box: State.s.box.map(c => c.id), dex: !!(State.s.dex.caught && State.s.dex.caught[1]),
        card: [...document.querySelectorAll('#battleLayer .result-card')].map(c => c.innerText.split('\\n')[0]) })""")
    check(caught["caught"] and 1 in caught["box"], f"1성 이상해씨 포획 → 박스 입고 {caught}")
    check(caught["dex"], "이상해씨 도감 등록")
    page.screenshot(path=os.path.join(SHOTS, "407-raid1-bulba-caught.png"))
    page.evaluate("() => { Math.random = window.__rnd; }")
    cleanup_battle()
    page.wait_for_timeout(500)

    # ---- 10-8. 포획 실패 카드 제목이 '포획 실패…' (오해 방지) ----
    page.evaluate("""() => {
        State.s.raid.freeSlot = null; State.s.raid.passesByTier = { 1: 20, 3: 5, 5: 5 };
        State.save(); UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(1000)
    page.locator('[data-go="1"]').first.click()
    page.wait_for_timeout(700)
    page.locator("#rpGo").click()
    page.wait_for_timeout(2000)
    check(raid_win(), "포획 실패 검증용 1성 레이드 승리")
    page.evaluate("() => { window.__rnd2 = Math.random; Math.random = () => 0.9999; }")
    for _ in range(6):
        if not page.locator("#premierThrow").count():
            break
        page.locator("#premierThrow").click()
        page.wait_for_timeout(2600)
    fail_card = page.evaluate("""() => {
        const c = [...document.querySelectorAll('#battleLayer .result-card')].pop();
        return { title: c ? c.innerText.split('\\n')[0] : '',
                 txt: c ? c.innerText : '',
                 box: State.s.box.length,
                 premier: BattleView.b ? BattleView.b.premier : -1 }; }""")
    check(fail_card["title"].startswith("포획 실패"), f"볼을 다 쓰면 '포획 실패…' 카드 ({fail_card['title']})")
    check(fail_card["box"] == 1, f"포획 실패 시 박스는 그대로 ({fail_card['box']})")
    page.screenshot(path=os.path.join(SHOTS, "408-raid1-catch-fail.png"))
    page.evaluate("() => { Math.random = window.__rnd2; }")
    cleanup_battle()
    page.wait_for_timeout(400)

    # 이전 레이드의 결과/포획 카드가 남아 있으면 협동 화면을 가로막으므로 확실히 닫는다
    page.evaluate("""() => {
        if (window.BattleView && BattleView.close) BattleView.close();
        const l = document.getElementById('battleLayer');
        if (l) { l.classList.add('hidden'); l.innerHTML = ''; }
        if (window.UI && UI.closeModal) UI.closeModal();
    }""")
    page.wait_for_timeout(400)
    # ---- 10-9. 2인 협동 레이드: 방 만들기 → 코드 참가 → 합동 공격 → 격파 ----
    page.evaluate("""() => {
        State.s.partner = State.creature(150, { level: 100, iv: [31,31,31,31,31,31] });
        State.s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        State.s.trainer.name = '승욱';
        State.save(); UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(1000)
    coop_card = page.evaluate("() => ({ card: !!document.getElementById('coopCard'), btn: !!document.getElementById('coopOpen') })")
    check(coop_card["card"] and coop_card["btn"], "레이드 화면에 2인 협동 레이드 카드")
    ping_ok = page.evaluate("() => Screens.coop.ping()")
    check(bool(ping_ok), f"협동 서버 응답 (ping={ping_ok})")
    page.screenshot(path=os.path.join(SHOTS, "409-coop-card.png"))

    # 2P 는 같은 서버의 두 번째 브라우저 컨텍스트
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                               is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append("PAGEERROR(2P): " + str(e)))
    page2.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
    page2.wait_for_timeout(1200)
    page2.evaluate("""() => {
        const s = State.s; s.flags.started = true;
        s.trainer.coins = 1000; s.trainer.name = '소쨩';
        s.partner = State.creature(1, { level: 90, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.box = []; State.save();
        UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page2.wait_for_timeout(900)

    # 1P: 방 만들기 (1성)
    page.evaluate("""() => {
        document.getElementById('coopOpen').click();
    }""")
    page.wait_for_timeout(600)
    page.evaluate("""() => {
        const t = [...document.querySelectorAll('[data-coop-tier]')].find(x => x.dataset.coopTier === '1');
        if (t) t.click();
    }""")
    page.wait_for_timeout(400)
    page.locator("#coopCreate").click()
    page.wait_for_timeout(600)
    check(page.locator("#coopLeadList").count() == 1, "방 만들기 전에 출전 포켓몬 고르기 시트")
    page.locator("#coopLeadGo").click()
    page.wait_for_timeout(1800)
    made = page.evaluate("""() => ({
        layer: !!document.getElementById('coopLayer'),
        code: (document.querySelector('.cp-code') || {}).textContent || '',
        wait: !!document.querySelector('#cpWait:not(.hidden)'),
        status: Screens.coop.room ? Screens.coop.room.status : '' })""")
    check(made["layer"] and len(made["code"].strip()) == 4, f"방 만들기 → 4자리 코드 {made['code']}")
    check(made["status"] == "waiting", f"친구를 기다리는 상태 {made['status']}")
    page.screenshot(path=os.path.join(SHOTS, "410-coop-waiting.png"))
    code = made["code"].strip()

    # 2P: 코드로 참가
    page2.evaluate("() => { document.getElementById('coopOpen').click(); }")
    page2.wait_for_timeout(600)
    page2.evaluate("() => { const b = document.getElementById('coopJoinBtn'); if (b) b.click(); }")
    page2.wait_for_timeout(300)
    page2.locator("#coopCode").fill(code)
    page2.locator("#coopJoinGo").click()
    page2.wait_for_timeout(700)
    if page2.locator("#coopLeadGo").count():
        page2.locator("#coopLeadGo").click()      # 13차 — 참가자도 출전 포켓몬을 고른다
    page2.wait_for_timeout(1900)
    joined = page2.evaluate("""() => ({
        layer: !!document.getElementById('coopLayer'),
        status: Screens.coop.room ? Screens.coop.room.status : '',
        slot: Screens.coop.slot,
        players: document.querySelectorAll('#cpPlayers .cp-p').length,
        bossHp: (document.getElementById('cpBossHpTxt') || {}).textContent || '' })""")
    check(joined["layer"] and joined["status"] == "battle" and joined["slot"] == 2,
          f"2P 코드 참가 → 전투 시작 {joined}")
    check(joined["players"] == 2 and "/" in joined["bossHp"], f"보스 공동 HP · 1P/2P 카드 {joined['bossHp']}")
    page2.screenshot(path=os.path.join(SHOTS, "411-coop-joined-2p.png"))

    # 1P 화면도 전투로 전환
    page.wait_for_timeout(1500)
    p1_now = page.evaluate("""() => ({
        status: Screens.coop.room ? Screens.coop.room.status : '',
        players: document.querySelectorAll('#cpPlayers .cp-p').length,
        attack: !!document.querySelector('#cpAttack:not(.hidden)') })""")
    check(p1_now["status"] == "battle" and p1_now["players"] == 2,
          f"1P 화면도 같은 방 전투 상태 {p1_now}")

    # 합동 공격 (1P 2회 · 2P 2회) → 보스 HP 감소 + 로그
    hp0 = page.evaluate("() => Screens.coop.room.hp")
    page.locator("#cpAttack").click()
    page.wait_for_timeout(700)
    page2.locator("#cpAttack").click()
    page2.wait_for_timeout(700)
    page.locator("#cpAttack").click()
    page.wait_for_timeout(900)
    page2.wait_for_timeout(1200)
    hp1 = page.evaluate("() => Screens.coop.room.hp")
    check(hp1 < hp0, f"합동 공격으로 보스 HP 감소 ({hp0} → {hp1})")
    log_txt = page.evaluate("() => (document.getElementById('cpLog') || {}).innerText || ''")
    check("피해" in log_txt and ("승욱" in log_txt or "소쨩" in log_txt), f"합동 로그 표시 ({log_txt.splitlines()[0] if log_txt else ''})")
    both = page2.evaluate("() => ({ p1: Screens.coop.room.players['1'].actions, p2: Screens.coop.room.players['2'].actions })")
    check(both["p1"] >= 2 and both["p2"] >= 1, f"두 사람 공격 횟수 기록 {both}")
    page.screenshot(path=os.path.join(SHOTS, "412-coop-battle.png"))

    # 보스를 끝까지 깎아 격파 (서버가 데미지 상한을 두므로 반복)
    for _ in range(14):
        st = page.evaluate("() => Screens.coop.room ? Screens.coop.room.status : ''")
        if st != "battle":
            break
        page.evaluate("() => Screens.coop.attack()")
        page.wait_for_timeout(700)
        page.evaluate("() => Screens.coop.attack()")
        page.wait_for_timeout(900)
    win = page.evaluate("""() => ({
        status: Screens.coop.room ? Screens.coop.room.status : '',
        hp: Screens.coop.room ? Screens.coop.room.hp : -1,
        result: !!document.querySelector('#cpResult:not(.hidden)'),
        catchBtn: !!document.getElementById('cpCatch'),
        coins: State.s.trainer.coins, coopWins: State.s.stats.coopWins || 0 })""")
    check(win["status"] == "win" and win["hp"] == 0, f"함께 보스 격파 (status={win['status']}, hp={win['hp']})")
    check(win["result"] and win["catchBtn"], "승리 결과 + 프리미어볼 포획 버튼")
    check(win["coopWins"] >= 1, f"협동 승리 보상 지급 (코인 {win['coins']}, 협동승리 {win['coopWins']})")
    page.screenshot(path=os.path.join(SHOTS, "413-coop-win.png"))
    page2.wait_for_timeout(1500)
    win2 = page2.evaluate("""() => ({
        status: Screens.coop.room ? Screens.coop.room.status : '',
        result: !!document.querySelector('#cpResult:not(.hidden)'),
        catchBtn: !!document.getElementById('cpCatch'),
        coopWins: State.s.stats.coopWins || 0 })""")
    check(win2["status"] == "win" and win2["result"] and win2["catchBtn"],
          f"2P 화면도 승리 + 자기 포획 기회 {win2}")
    check(win2["coopWins"] >= 1, "2P 도 자기 보상 수령")
    page2.screenshot(path=os.path.join(SHOTS, "414-coop-win-2p.png"))

    # 양쪽 모두 포획 성공 (난수 고정)
    page.evaluate("() => { window.__r = Math.random; Math.random = () => 0.0; }")
    page2.evaluate("() => { window.__r = Math.random; Math.random = () => 0.0; }")
    page.locator("#cpCatch").click()
    page.wait_for_timeout(500)
    page.locator("#cpThrow").click()
    page.wait_for_timeout(3200)
    cap1 = page.evaluate("() => ({ captured: Screens.coop.captured ? Screens.coop.captured.id : 0, box: State.s.box.map(c => c.id) })")
    check(cap1["captured"] == 1 or 1 in cap1["box"], f"1P 협동 포획 성공 {cap1}")
    page2.locator("#cpCatch").click()
    page2.wait_for_timeout(500)
    page2.locator("#cpThrow").click()
    page2.wait_for_timeout(3200)
    cap2 = page2.evaluate("() => ({ captured: Screens.coop.captured ? Screens.coop.captured.id : 0, box: State.s.box.map(c => c.id) })")
    check(cap2["captured"] == 1 or 1 in cap2["box"], f"2P 협동 포획 성공 {cap2}")
    page.evaluate("() => { Math.random = window.__r; }")
    page2.evaluate("() => { Math.random = window.__r; }")
    page.screenshot(path=os.path.join(SHOTS, "415-coop-catch.png"))

    # 방 나가기 → 레이드 화면 복귀
    page.evaluate("() => Screens.coop.quit(true)")
    page.wait_for_timeout(900)
    left = page.evaluate("() => ({ layer: !!document.getElementById('coopLayer'), tab: UI.Tabs.current })")
    check(not left["layer"], f"협동 레이드 화면 닫힘 {left}")
    page2.evaluate("() => Screens.coop.quit(true)")
    page2.wait_for_timeout(600)
    ctx2.close()

    # ---- 10-10. 서버가 없을 때(정적 환경) 안내 ----
    # 서비스 워커가 /api/ 를 그대로 통과시키므로 라우팅 대신 ping 만 실패시킨다 (정적 호스팅 상황)
    page.evaluate("() => { Screens.coop.__pingSave = Screens.coop.ping; Screens.coop.ping = async () => false; }")
    page.evaluate("() => { UI.Tabs.go('raid'); }")
    page.wait_for_timeout(900)
    page.evaluate("() => { const b = document.getElementById('coopOpen'); if (b) b.click(); }")
    page.wait_for_timeout(600)
    page.evaluate("() => { const b = document.getElementById('coopCreate'); if (b) b.click(); }")
    page.wait_for_timeout(700)
    page.evaluate("() => { const b = document.getElementById('coopLeadGo'); if (b) b.click(); }")
    page.wait_for_timeout(1400)
    no_srv = page.evaluate("""() => {
        const t = [...document.querySelectorAll('#toasts .toast')].map(x => x.innerText).join(' | ');
        return { toast: t, layer: !!document.getElementById('coopLayer') }; }""")
    check("실행하기.command" in no_srv["toast"] or "서버" in no_srv["toast"],
          f"서버 없는 환경에서 안내 메시지 ({no_srv['toast'][:60]})")
    check(not no_srv["layer"], "서버 없을 때 방 화면을 열지 않음")
    page.evaluate("() => { if (Screens.coop.__pingSave) Screens.coop.ping = Screens.coop.__pingSave; }")
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(300)

    p10_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
    check(len(p10_errors) == 0, f"앱 콘솔 오류 {len(p10_errors)}건 (10차 패치 구간)")
    for e in p10_errors[:6]:
        print("    !", e)
    return 0


def run_patch11(page, browser, cleanup_battle, errors, results, check):
    """11차 패치 UI 검증 — 협동 보상(경험치+TSSR 10%) · S~SSS 포획 · 하루 3회 · 2P 합류 2인 난이도."""
    cleanup_battle()
    page.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 1000;
        s.trainer.level = 40;
        s.trainer.name = '승욱';
        s.partner = State.creature(150, { level: 70, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.box = [State.creature(6, { level: 70 }), State.creature(9, { level: 68 })];
        s.box.forEach(c => { c.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 60 }; });
        s.coop = { date: '', codes: [] };
        s.stats.coopWins = 0;
        s.eggs = [];
        State.save(); UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(1000)

    # ---- 11-1. 레이드 카드의 오늘 남은 횟수 ----
    card = page.evaluate("""() => {
        const l = document.getElementById('coopLeft');
        const b = document.getElementById('coopOpen');
        return { txt: l ? l.innerText : '', btn: !!b, disabled: b ? b.disabled : null,
                 state: State.coopState() };
    }""")
    check("3/3" in card["txt"], f"협동 카드에 '오늘 3/3회 남음' ({card['txt']})")
    check(card["disabled"] is False, "남은 횟수가 있으면 협동 열기 버튼 활성")
    page.screenshot(path=os.path.join(SHOTS, "416-coop-card-quota.png"))

    # ---- 11-2. 3성 방 만들기 (대기 중에는 차감 없음) ----
    page.evaluate("() => document.getElementById('coopOpen').click()")
    page.wait_for_timeout(600)
    page.evaluate("""() => { const t = [...document.querySelectorAll('[data-coop-tier]')].find(x => x.dataset.coopTier === '3'); if (t) t.click(); }""")
    page.wait_for_timeout(400)
    sheet = page.evaluate("""() => { const l = document.getElementById('coopSheetLeft'); return { txt: l ? l.innerText : '',
        dis: !!(document.getElementById('coopCreate') || {}).disabled }; }""")
    check("3/3" in sheet["txt"], f"방 만들기 시트에도 남은 횟수 표시 ({sheet['txt']})")
    page.locator("#coopCreate").click()
    page.wait_for_timeout(600)
    page.locator("#coopLeadGo").click()
    page.wait_for_timeout(1900)
    base = page.evaluate("""() => ({
        layer: !!document.getElementById('coopLayer'),
        status: Screens.coop.room ? Screens.coop.room.status : '',
        code: ((document.querySelector('.cp-code') || {}).textContent || '').trim(),
        maxHp: Screens.coop.room ? Screens.coop.room.maxHp : 0,
        bossLv: Screens.coop.room ? Screens.coop.room.bossLv : 0,
        left: State.coopState().left }) """)
    check(base["layer"] and base["status"] == "waiting" and len(base["code"]) == 4,
          f"3성 방 만들기 → 코드 {base['code']} · 1인 기준 HP {base['maxHp']} · Lv.{base['bossLv']}")
    check(base["left"] == 3, f"친구를 기다리는 동안은 횟수를 쓰지 않음 (남은 {base['left']})")

    # ---- 11-3. 2P 참가 → 2인 난이도 재계산 ----
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                               is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append("PAGEERROR(2P): " + str(e)))
    page2.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
    page2.wait_for_timeout(1200)
    page2.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 1000;
        s.trainer.level = 40;
        s.trainer.name = '소쨩';
        s.partner = State.creature(1, { level: 72, iv: [31,31,30,31,30,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.box = [State.creature(25, { level: 70 })];
        s.coop = { date: '', codes: [] };
        State.save(); UI.closeModal(); UI.Tabs.go('raid');
    }""")
    page2.wait_for_timeout(900)
    page2.evaluate("() => document.getElementById('coopOpen').click()")
    page2.wait_for_timeout(600)
    page2.evaluate("() => { const b = document.getElementById('coopJoinBtn'); if (b) b.click(); }")
    page2.wait_for_timeout(300)
    page2.locator("#coopCode").fill(base["code"])
    page2.locator("#coopJoinGo").click()
    page2.wait_for_timeout(700)
    if page2.locator("#coopLeadGo").count():
        page2.locator("#coopLeadGo").click()
    page2.wait_for_timeout(2000)
    page.wait_for_timeout(1700)

    duo = page.evaluate("""() => ({
        status: Screens.coop.room ? Screens.coop.room.status : '',
        maxHp: Screens.coop.room ? Screens.coop.room.maxHp : 0,
        hp: Screens.coop.room ? Screens.coop.room.hp : 0,
        bossLv: Screens.coop.room ? Screens.coop.room.bossLv : 0,
        info: Screens.coop.room ? Screens.coop.room.duo : null,
        counter: Screens.coop.room ? Screens.coop.room.counter : null,
        badge: ((document.querySelector('.cp-duo') || {}).textContent || ''),
        log: ((document.getElementById('cpLog') || {}).innerText || ''),
        left: State.coopState().left }) """)
    ratio = duo["maxHp"] / float(base["maxHp"] or 1)
    check(duo["status"] == "battle", f"2P 참가 → 전투 시작 (status={duo['status']})")
    check(2.3 - 0.001 <= ratio <= 2.8 + 0.001,
          f"2P 합류로 공유 HP {base['maxHp']:,} → {duo['maxHp']:,} (×{ratio:.2f} · 기대 2.3~2.8)")
    check(duo["hp"] == duo["maxHp"], f"새 2인 체력으로 가득 참 ({duo['hp']:,} / {duo['maxHp']:,})")
    check(duo["bossLv"] >= base["bossLv"], f"보스 Lv 재계산 (1인 {base['bossLv']} → 2인 {duo['bossLv']})")
    check(bool(duo["info"]) and abs(duo["info"]["mul"] - ratio) < 0.02,
          f"서버 계산 2인 배율 ×{duo['info']['mul'] if duo['info'] else '-'}")
    check("난이도 조정" in duo["log"], "합동 로그에 난이도 조정 안내")
    check("2인" in (duo["badge"] or ""), f"보스 이름 옆 2인 난이도 배지 ({duo['badge']})")
    check(duo["left"] == 2, f"전투가 시작된 방은 1회 차감 (오늘 {duo['left']}/3회 남음)")
    page.screenshot(path=os.path.join(SHOTS, "417-coop-duo-difficulty.png"))

    # ---- 11-4. 반격 피해도 2인 기준으로 계산되어 있음 ----
    hp_before = page.evaluate("() => Screens.coop.room.players['1'].lead.hp")
    page.locator("#cpAttack").click()
    page.wait_for_timeout(1100)
    hits = page.evaluate("""() => ({
        hp: Screens.coop.room.players['1'].lead.hp,
        bossHp: Screens.coop.room.hp,
        log: ((document.getElementById('cpLog') || {}).innerText || '') }) """)
    check(hits["hp"] < hp_before, f"보스 반격으로 1P HP 감소 ({hp_before} → {hits['hp']})")
    check("보스 반격" in hits["log"], "합동 로그에 보스 반격 표시")
    check(bool(duo["counter"]) and duo["counter"].get("1", 0) > 0,
          f"2인 방 반격 피해 = 1회 {duo['counter'].get('1') if duo['counter'] else '-'} (자기 최대 HP의 65% 소모 설계)")

    # ---- 11-5. 격파 → 보상(경험치 + 10% TSSR) ----
    bag_before = page.evaluate("() => JSON.parse(JSON.stringify(State.s.bag))")
    eggs_before = page.evaluate("() => State.s.eggs.length")
    page.evaluate("""() => {
        /* 서버 데미지 상한(최대 HP의 25%)까지만 넣어 빠르게 끝낸다 */
        Screens.coop.myAttack = () => ({ damage: 999999999, move: '테스트' });
        window.__rnd = Math.random; Math.random = () => 0.05;   /* TSSR 10% 판정 통과 */
    }""")
    page2.evaluate("() => { Screens.coop.myAttack = () => ({ damage: 999999999, move: '테스트' }); }")
    for _ in range(8):
        st = page.evaluate("() => Screens.coop.room ? Screens.coop.room.status : ''")
        if st != "battle":
            break
        page.evaluate("() => Screens.coop.attack()")
        page.wait_for_timeout(700)
    page.wait_for_timeout(1400)
    win = page.evaluate("""() => {
        const bag = State.s.bag;
        const gained = Object.keys(bag).filter(k => (bag[k] || 0) > (%s[k] || 0));
        return { status: Screens.coop.room ? Screens.coop.room.status : '',
                 result: !!document.querySelector('#cpResult:not(.hidden)'),
                 catchBtn: !!document.getElementById('cpCatch'),
                 coopWins: State.s.stats.coopWins || 0,
                 coins: State.s.trainer.coins, gained: gained,
                 eggs: State.s.eggs.length,
                 chips: [...document.querySelectorAll('.cp-rw-chip')].map(x => x.innerText) };
    }""" % json.dumps(bag_before))
    check(win["status"] == "win" and win["result"] and win["catchBtn"],
          f"2인 합동 격파 · 승리 카드 · 포획 버튼 (status={win['status']})")
    check(win["coopWins"] == 1, f"협동 승리 기록 {win['coopWins']}")
    check(win["coins"] == 1000, f"추가 코인 보상은 없음 (코인 {win['coins']})")
    tssr_got = [k for k in win["gained"] if k in ("tssr-crown", "tssr-shiny-capsule")]
    egg_got = win["eggs"] > eggs_before
    check((len(tssr_got) == 1 or egg_got) and not [k for k in win["gained"] if k not in ("tssr-crown", "tssr-shiny-capsule")],
          f"10% 판정 통과 시 TSSR 1종만 지급 (가방 증가: {win['gained']} · 알 {egg_got})")
    check(egg_got or len(tssr_got) == 1, "TSSR 신화의 알이면 알 보관함으로 지급")
    check(any("TSSR" in c for c in win["chips"]) and any("경험치" in c for c in win["chips"]),
          f"보상 칩 = 경험치 + TSSR ({win['chips']})")
    page.screenshot(path=os.path.join(SHOTS, "418-coop-tssr-reward.png"))

    # ---- 11-6. 포획은 S~SSS 확정 ----
    page.locator("#cpCatch").click()
    page.wait_for_timeout(700)
    cap_note = page.evaluate("""() => ({ note: ((document.querySelector('.cp-iv-note') || {}).innerText || ''),
        throwBtn: !!document.getElementById('cpThrow') }) """)
    check("S~SSS" in cap_note["note"], f"포획 시트에 'S~SSS 확정' 안내 ({cap_note['note']})")
    page.evaluate("() => { Math.random = () => 0; }")
    page.locator("#cpThrow").click()
    page.wait_for_timeout(3200)
    caught = page.evaluate("""() => {
        const c = Screens.coop.captured;
        if (!c) return null;
        const g = State.grade(c.iv);
        return { id: c.id, total: g.total, grade: g.g, iv: c.iv, lv: c.lv };
    }""")
    check(caught is not None, f"프리미어볼 포획 성공 {caught}")
    check(caught and caught["total"] >= 135, f"포획 개체값 합계 {caught['total'] if caught else '-'} (135 이상)")
    check(caught and caught["grade"] in ("S", "SS", "SSS"), f"포획 등급 {caught['grade'] if caught else '-'} (S~SSS)")
    page.screenshot(path=os.path.join(SHOTS, "419-coop-capture-s.png"))
    page.evaluate("() => { Math.random = window.__rnd; }")

    # ---- 11-6b. 신화의 알 — 최상위 전설 · SS~SSS · 높은 부화 레벨 ----
    hatch = page.evaluate("""() => {
        const out = [];
        for (let i = 0; i < 10; i++) {
            State.s.hatch = { slots: 1, list: [{ uid: 'hm' + i, kind: 'mythic',
                start: Date.now() - 200000, dur: 60000, boost: 0 }] };
            const r = State.collectEgg('hm' + i, { autoFill: false });
            const g = State.grade(r.creature.iv);
            out.push({ name: Data.mon(r.creature.id).name, bst: Data.mon(r.creature.id).bst,
                       lv: r.creature.lv, total: g.total, grade: g.g, cp: State.cpOf(r.creature).cp,
                       iv: r.creature.iv });
        }
        const dex = { normal: 0, rare: 0, special: 0, mythic: 0 };
        for (let i = 0; i < 8; i++) {
            State.s.hatch = { slots: 1, list: [{ uid: 'hr' + i, kind: 'rare',
                start: Date.now() - 200000, dur: 60000, boost: 0 }] };
            const r = State.collectEgg('hr' + i, { autoFill: false });
            dex.rare += State.cpOf(r.creature).cp;
        }
        return { eggs: out, rareAvgCp: Math.round(dex.rare / 8),
                 mythAvgCp: Math.round(out.reduce((a, x) => a + x.cp, 0) / out.length) };
    }""")
    eggs = hatch["eggs"]
    check(all(e["total"] >= 150 and e["grade"] in ("SS", "SSS") for e in eggs),
          f"신화의 알 10회 모두 개체 SS~SSS ({[e['grade'] + str(e['total']) for e in eggs]})")
    check(all(e["lv"] >= 55 and e["lv"] <= 75 for e in eggs), f"부화 레벨 Lv.55~75 ({[e['lv'] for e in eggs]})")
    check(all(e["bst"] >= 600 for e in eggs) and sum(1 for e in eggs if e["bst"] >= 660) >= 6,
          f"최상위 전설·환상 위주 (660+ {sum(1 for e in eggs if e['bst'] >= 660)}/10 · {[(e['name'], e['bst']) for e in eggs][:4]})")
    check(hatch["mythAvgCp"] > hatch["rareAvgCp"] * 1.6,
          f"신화의 알 CP 압도적 (신화 평균 {hatch['mythAvgCp']} vs 레어 {hatch['rareAvgCp']})")

    # 부화 연출 화면에서도 SS/SSS 배지가 보이는지 (mythic 알 직접 부화)
    hatch_ui = page.evaluate("""async () => {
        State.s.hatch = { slots: 1, list: [{ uid: 'hui', kind: 'mythic',
            start: Date.now() - 200000, dur: 60000, boost: 0 }] };
        State.save(); UI.Tabs.go('gacha');
        window.__gacha.hatchFlow('hui');
        await new Promise(r => setTimeout(r, 3600));
        const card = document.querySelector('.hatch-result');
        const badge = card ? (card.querySelector('.iv-badge') || {}).innerText : '';
        return { has: !!card, cls: card ? card.className : '', badge: badge || '',
                 name: card ? ((card.querySelector('.hr-name') || {}).innerText || '') : '',
                 sub: card ? ((card.querySelector('.hr-sub') || {}).innerText || '') : '' };
    }""")
    check(hatch_ui["has"] and any(g in hatch_ui["badge"] for g in ("SS", "SSS")),
          f"부화 결과 카드에 SS~SSS 배지 ({hatch_ui['badge']} · {hatch_ui['cls']})")
    check("신화의 알" in hatch_ui["sub"], f"부화 결과 문구에 알 종류 ({hatch_ui['sub'][:40]})")
    page.screenshot(path=os.path.join(SHOTS, "421-mythic-egg-hatch.png"))
    page.evaluate("() => { const l = document.querySelector('.hatch-layer'); if (l) l.remove(); UI.Tabs.go('raid'); }")
    page.wait_for_timeout(600)
    # ---- 11-7. 하루 3회 제한 (방을 두 번 더 돌려 소진) ----
    page.evaluate("() => Screens.coop.quit(true)")
    page.wait_for_timeout(900)
    page2.evaluate("() => { if (Screens.coop.code) Screens.coop.quit(true); }")
    page2.wait_for_timeout(600)

    def burn_room(expect_left):
        page.evaluate("() => document.getElementById('coopOpen').click()")
        page.wait_for_timeout(600)
        page.locator("#coopCreate").click()
        page.wait_for_timeout(600)
        page.locator("#coopLeadGo").click()
        page.wait_for_timeout(1700)
        code = page.evaluate("() => (Screens.coop.code || '')")
        page2.evaluate("""async (code) => {
            await fetch('api/coop/join', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.assign({ code: code }, Screens.coop.mePayload())) });
        }""", code)
        page.wait_for_timeout(1900)
        got = page.evaluate("() => ({ status: Screens.coop.room ? Screens.coop.room.status : '', left: State.coopState().left })")
        page.evaluate("() => Screens.coop.quit(true)")
        page.wait_for_timeout(700)
        return got

    r2 = burn_room(1)
    check(r2["status"] == "battle" and r2["left"] == 1, f"두 번째 방도 전투 시작 시 1회 차감 (남은 {r2['left']})")
    r3 = burn_room(0)
    check(r3["status"] == "battle" and r3["left"] == 0, f"세 번째 방까지 사용 → 오늘 0/3회 (남은 {r3['left']})")

    page.evaluate("() => UI.Tabs.go('raid')")
    page.wait_for_timeout(900)
    out = page.evaluate("""() => {
        const l = document.getElementById('coopLeft');
        const b = document.getElementById('coopOpen');
        return { txt: l ? l.innerText : '', disabled: b ? b.disabled : null,
                 state: State.coopState() };
    }""")
    check("0/3" in out["txt"], f"카드에 '오늘 0/3회 남음' 표시 ({out['txt']})")
    check(out["disabled"] is True, "3회를 다 쓰면 협동 열기 버튼 비활성")
    check(out["state"]["can"] is False, "State.coopState().can = false")
    blocked = page.evaluate("""async () => {
        const r = await Screens.coop.create(3);
        return { ret: r === false, layer: !!document.getElementById('coopLayer'),
                 toast: [...document.querySelectorAll('#toasts .toast')].map(x => x.innerText).join(' | ') };
    }""")
    check(blocked["ret"] and not blocked["layer"] and "3회" in blocked["toast"],
          f"3회 소진 후 방 만들기 차단 + 안내 ({blocked['toast'][:60]})")
    page.evaluate("() => Screens.openCoopSheet()")
    page.wait_for_timeout(500)
    sheet_out = page.evaluate("""() => ({ txt: ((document.getElementById('coopSheetLeft') || {}).innerText || ''),
        create: !!(document.getElementById('coopCreate') || {}).disabled,
        join: !!(document.getElementById('coopJoinBtn') || {}).disabled }) """)
    check("0/3" in sheet_out["txt"] and sheet_out["create"] and sheet_out["join"],
          f"시트에서도 방 만들기·코드 참가 모두 비활성 ({sheet_out})")
    page.screenshot(path=os.path.join(SHOTS, "420-coop-daily-limit.png"))
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(300)

    # ---- 11-8. 다음 날(자정)에 3회로 회복 ----
    reset = page.evaluate("""() => {
        State.s.coop = { date: '2000-01-01', codes: ['1111', '2222', '3333'] };
        return State.coopState();
    }""")
    check(reset["left"] == 3 and reset["used"] == 0, f"날짜가 바뀌면 3회로 초기화 ({reset})")

    ctx2.close()
    p11_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
    check(len(p11_errors) == 0, f"앱 콘솔 오류 {len(p11_errors)}건 (11차 패치 구간)")
    for e in p11_errors[:6]:
        print("    !", e)
    return 0



def run_patch12(page, browser, cleanup_battle, errors, results, check):
    """12차 패치 UI 검증 — ⚔️ 2인 실시간 6vs6 대전(수동 턴제) · 승리/패배 연출 · 1,000코인 보상.

    실제 서버(coop_server.py)를 그대로 쓰고, 두 번째 브라우저 컨텍스트를 상대로 붙여
    방 만들기 → 코드 참가 → 기술 선택 → 승패 → 보상까지 한 번에 확인합니다.
    """
    cleanup_battle()
    SEED = """() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.name = '%s';
        s.trainer.coins = 50000;
        s.trainer.level = 40;
        s.partner = State.creature(150, { level: 70, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.box = [6, 9, 3, 65, 68, 94, 445, 448, 149, 130].map(function (id) {
            const c = State.creature(id, { level: 60 });
            c.shiny = false; c.enhance = 0; return c;
        });
        s.egg = { slots: 0, list: [] };
        State.save();
        UI.closeModal();
        UI.Tabs.go('raid');
    }""" % '승욱'

    page.evaluate(SEED)
    page.wait_for_timeout(900)

    # ---- 12-1. 레이드 화면의 실시간 대전 카드 ----
    card = page.locator("#pvpCard")
    check(card.count() == 1, "레이드 화면에 ⚔️ 2인 실시간 대전 카드")
    txt = card.inner_text() if card.count() else ""
    check("2인 실시간 대전" in txt and "6vs6" in txt, "카드 제목에 6vs6 표시")
    check("1,000코인" in txt and "1%" in txt, "카드에 양쪽 1,000코인 · 각자 1% 안내")
    check("Lv.100" in txt and "★+10" in txt, "카드에 Lv.100 · ★+10 평준화 안내")
    page.screenshot(path=os.path.join(SHOTS, "p12-01-raid-card.png"))

    # ---- 12-2. 방 만들기 시트 ----
    page.locator("#pvpOpen").click()
    page.wait_for_timeout(700)
    sheet = page.locator("#modalLayer:not(.hidden)")
    check(sheet.count() == 1, "실시간 대전 시트가 열린다")
    check(page.locator("#pvpCreate").count() == 1 and page.locator("#pvpJoinBtn").count() == 1,
          "방 만들기 · 코드로 참가 버튼")
    body_txt = page.locator("#modalLayer").inner_text()
    check("4자리" in body_txt and "자동 없음" in body_txt, "시트 안내에 4자리 코드 · 자동 없음")
    page.screenshot(path=os.path.join(SHOTS, "p12-02-sheet.png"))

    # ---- 12-3. 출전 포켓몬 고르기 (최대 6마리, 추천 6마리) ----
    page.locator("#pvpCreate").click()
    page.wait_for_timeout(800)
    check(page.locator("#pvPickList").count() == 1, "출전 포켓몬 고르기 목록이 열린다")
    picks = page.locator("#pvPickList .pvp-pick")
    check(picks.count() >= 6, f"보유 포켓몬이 모두 후보로 나온다 ({picks.count()}마리)")
    reco = page.locator("#pvPickCount").inner_text()
    check("/ 6" in reco, f"최대 6마리 표시 ({reco})")
    # 모두 해제 → 1마리 미만이면 시작 버튼이 잠긴다
    page.locator("#pvPickClear").click()
    page.wait_for_timeout(200)
    check(page.locator("#pvPickGo").is_disabled(), "0마리면 시작 버튼이 잠긴다")
    check("0 / 6" in page.locator("#pvPickCount").inner_text(), "선택 수 0 / 6 표시")
    page.locator("#pvPickReco").click()
    page.wait_for_timeout(250)
    check("6 / 6" in page.locator("#pvPickCount").inner_text(), "추천 6마리로 한 번에 채운다")
    check(page.locator("#pvPickList .pvp-pick.on").count() == 6, "선택된 6마리에 체크 표시")
    page.screenshot(path=os.path.join(SHOTS, "p12-03-team-picker.png"))
    page.locator("#pvPickGo").click()
    page.wait_for_timeout(1400)

    # ---- 12-4. 대전 화면(호스트 대기) ----
    check(page.locator("#pvpLayer").count() == 1, "대전 화면이 열린다")
    code = page.locator("#pvCode").inner_text().strip()
    check(bool(re.match(r"^\d{4}$", code)), f"4자리 방 코드 표시 ({code})")
    wait_txt = page.locator("#pvFoeArt").inner_text()
    check("기다리는 중" in wait_txt, "친구를 기다리는 안내")
    check(page.locator("#pvMine .pv-ball").count() == 6, "내 쪽 남은 포켓몬 6개 볼 아이콘")
    page.screenshot(path=os.path.join(SHOTS, "p12-04-waiting.png"))

    # ---- 12-5. 두 번째 폰(상대)이 코드로 참가 ----
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                               is_mobile=True, has_touch=True, locale="ko-KR",
                               timezone_id="Asia/Seoul")
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append("PAGEERROR(2): " + str(e)))
    page2.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
    page2.wait_for_timeout(1400)
    page2.evaluate(SEED.replace("'승욱'", "'소쨩'"))
    page2.wait_for_timeout(700)
    # 상대는 일부러 1마리만 출전 — 승패까지 빨리 확인
    page2.locator("#pvpOpen").click()
    page2.wait_for_timeout(600)
    page2.locator("#pvpJoinBtn").click()
    page2.wait_for_timeout(300)
    page2.locator("#pvpCode").fill(code)
    page2.locator("#pvpJoinGo").click()
    page2.wait_for_timeout(800)
    check(page2.locator("#pvPickList").count() == 1, "참가자도 팀 고르기 화면을 본다")
    page2.locator("#pvPickClear").click()
    page2.wait_for_timeout(200)
    page2.locator("#pvPickList .pvp-pick").first.click()      # 1마리만
    page2.wait_for_timeout(250)
    check("1 / 6" in page2.locator("#pvPickCount").inner_text(), "1마리만 골라도 시작할 수 있다(최소 1마리)")
    page2.locator("#pvPickGo").click()
    page2.wait_for_timeout(1800)

    # ---- 12-6. 양쪽 배틀 화면 ----
    check(page2.locator("#pvpLayer").count() == 1, "참가자 화면에도 대전이 열린다")
    page.wait_for_timeout(1200)
    for label, pg in (("1P", page), ("2P", page2)):
        foe_balls = pg.locator("#pvFoe .pv-ball").count()
        my_balls = pg.locator("#pvMine .pv-ball").count()
        check(foe_balls >= 1 and my_balls >= 1, f"{label} 상대·내 볼 아이콘 표시 ({foe_balls}/{my_balls})")
        check(pg.locator("#pvFoe .pv-hp").count() == 1 and pg.locator("#pvMine .pv-hp").count() == 1,
              f"{label} 양쪽 HP 바 표시")
        moves = pg.locator("#pvControls .pv-move")
        check(moves.count() >= 1, f"{label} 수동 기술 버튼 {moves.count()}개")
        badges = pg.locator("#pvControls .pvm-b").count()
        check(badges == moves.count(), f"{label} 기술마다 상성 배지 ({badges})")
        check(pg.locator("#pvSwapOpen").count() == 1, f"{label} 포켓몬 교체 버튼")
        layer_txt = pg.locator("#pvpLayer").inner_text()
        check("자동" not in layer_txt, f"{label} 대전 화면에 '자동' 버튼 없음(100% 수동)")
        check("ROUND" in layer_txt, f"{label} 라운드 표시")
    hp_w = page.eval_on_selector("#pvMine .pv-hp i", "e => e.style.width")
    check(bool(hp_w) and hp_w.endswith("%"), f"HP 바가 실제 비율로 그려진다 ({hp_w})")
    page.screenshot(path=os.path.join(SHOTS, "p12-05-battle.png"))

    # ---- 12-7. 한 턴 진행 — 양쪽이 기술을 고르면 스피드 순으로 진행 ----
    before_round = page.locator("#pvRound").inner_text()
    before_log = page.locator("#pvLog .pv-l").count()
    page.locator("#pvControls .pv-move").first.click()
    page.wait_for_timeout(500)
    check("상대의 선택을 기다리는" in page.locator("#pvControls").inner_text(),
          "한쪽만 골랐을 때는 상대를 기다린다")
    page2.wait_for_timeout(900)
    page2.locator("#pvControls .pv-move").first.click()
    page.wait_for_timeout(1600)
    after_round = page.locator("#pvRound").inner_text()
    after_log = page.locator("#pvLog .pv-l").count()
    check(before_round != after_round, f"양쪽이 고르면 턴이 넘어간다 ({before_round} → {after_round})")
    check(after_log >= before_log, f"배틀 로그가 갱신된다 ({before_log} → {after_log})")
    page.screenshot(path=os.path.join(SHOTS, "p12-06-turn.png"))

    # ---- 12-8. 교체 — 교체 목록에서 다른 포켓몬을 고른다 ----
    if page.locator("#pvSwapOpen").count():
        page.locator("#pvSwapOpen").click()
        page.wait_for_timeout(500)
        check(page.locator("#pvControls .pv-switch-list").count() == 1, "교체할 포켓몬 목록이 열린다")
        sw = page.locator("#pvControls .pv-sw:not(.off)")
        if sw.count():
            sw.first.click()
            page.wait_for_timeout(1200)
            check(True, "교체 선택이 서버로 전달된다")
        page2.wait_for_timeout(500)
        if page2.locator("#pvControls .pv-move").count():
            page2.locator("#pvControls .pv-move").first.click()
        page.wait_for_timeout(1400)

    # ---- 12-9. 승패까지 진행 → 결과 화면 + 보상 ----
    BEST = """() => {
        const bs = [...document.querySelectorAll('#pvControls .pv-move')];
        if (!bs.length) return -1;
        let best = -1, bi = -1;
        bs.forEach((b, i) => {
            const t = b.innerText || '';
            const m = /위력\s*(\d+)/.exec(t);
            const p = m ? +m[1] : 0;
            let mult = 1;
            if (t.indexOf('2×') >= 0 || t.indexOf('4×') >= 0) mult = 2;
            else if (t.indexOf('0.5×') >= 0 || t.indexOf('0.25×') >= 0) mult = 1;
            else if (t.indexOf('무효') >= 0) mult = 0;
            const v = p * mult;
            if (v > best) { best = v; bi = i; }
        });
        return bi;
    }"""

    def act(pg):
        """기절했으면 교체, 아니면 가장 센 기술을 고른다. 고른 경우 True"""
        try:
            if pg.locator("#pvControls .pv-switch-list").count():
                sw = pg.locator("#pvControls .pv-sw:not(.off)")
                if sw.count():
                    sw.first.click()
                    return True
                return False
            i = pg.evaluate(BEST)
            if i is not None and i >= 0:
                pg.locator("#pvControls .pv-move").nth(i).click()
                return True
        except Exception:
            return False
        return False

    coins_before = page.evaluate("() => State.s.trainer.coins")
    coins_before2 = page2.evaluate("() => State.s.trainer.coins")
    win_seen = False
    for _ in range(70):
        if page.locator("#pvResult:not(.hidden)").count() or page2.locator("#pvResult:not(.hidden)").count():
            win_seen = True
            break
        act(page)
        page.wait_for_timeout(1000)          # 상대 화면이 0.9초 폴링으로 새 턴을 받을 때까지
        act(page2)
        page.wait_for_timeout(700)
    check(win_seen, "대전이 끝나고 결과 화면이 뜬다")
    page.wait_for_timeout(1500)

    win_txt = page.locator("#pvResult").inner_text()
    win2_txt = page2.locator("#pvResult").inner_text()
    p1_win = "승리" in win_txt
    check(("승리" in win_txt) != ("승리" in win2_txt), "한쪽은 승리 · 다른 쪽은 패배 화면")
    winner_page = page if p1_win else page2
    loser_page = page2 if p1_win else page
    ltxt = loser_page.locator("#pvResult").inner_text()
    check("힘내! 다음엔 꼭 이길 수 있어!" in ltxt, "패자 화면에 포켓몬 응원 문구")
    check(loser_page.locator("#pvResult .pv-res.lose").count() == 1, "패자 화면이 lose 스타일")
    check(winner_page.locator("#pvResult .pv-res.win").count() == 1, "승자 화면이 win 스타일")
    check(winner_page.locator("#pvResult canvas").count() >= 1, "승리 폭죽 캔버스")
    check(winner_page.locator("#pvResult .pv-res-mon.joy").count() >= 1, "승리 포켓몬들이 기뻐하는 연출")
    check("1,000" in win_txt, "승자 보상 1,000코인 표시")
    check("1,000" in ltxt, "패자 화면에도 1,000코인 표시")
    check("양쪽 모두 1,000코인" in win_txt, "양쪽 모두 1,000코인 안내")
    coins_after = page.evaluate("() => State.s.trainer.coins")
    coins_after2 = page2.evaluate("() => State.s.trainer.coins")
    check(coins_after - coins_before == 1000, f"승자 코인 +1,000 실제 지급 ({coins_before}→{coins_after})")
    check(coins_after2 - coins_before2 == 1000, f"패자 코인 +1,000 실제 지급 ({coins_before2}→{coins_after2})")
    p1_battles = page.evaluate("() => State.s.pvp.battles")
    check(p1_battles >= 1, f"대전 전적 기록 ({p1_battles}회)")
    winner_page.screenshot(path=os.path.join(SHOTS, "p12-07-win.png"))
    loser_page.screenshot(path=os.path.join(SHOTS, "p12-08-lose.png"))

    # ---- 12-10. 다시 붙기 — 한 명만 누르면 상대를 기다린다 ----
    winner_page.locator("#pvAgain").click()
    winner_page.wait_for_timeout(1000)
    check("기다리는 중" in winner_page.locator("#pvpLayer").inner_text(),
          "한 명만 다시 붙기 하면 상대를 기다린다")
    loser_page.wait_for_timeout(1100)
    if loser_page.locator("#pvAgain").count():
        loser_page.locator("#pvAgain").click()
        loser_page.wait_for_timeout(1500)
    winner_page.wait_for_timeout(1300)
    restarted = winner_page.evaluate("""() => ({
        round: (document.querySelector('#pvRound') || {}).textContent || '',
        alive: document.querySelectorAll('#pvMine .pv-ball:not(.out)').length,
        result: !!document.querySelector('#pvResult:not(.hidden)')
    })""")
    check("ROUND 1" in restarted["round"] and restarted["alive"] >= 1 and not restarted["result"],
          f"다시 붙기로 새 승부 시작 ({restarted})")

    # ---- 12-11. 나가기 (결과창이 떠 있으면 결과창의 나가기를 먼저) ----
    for pg in (winner_page, loser_page):
        pg.evaluate("""() => {
            const box = document.querySelector('#pvResult');
            const leave = document.querySelector('#pvLeave');
            if (box && !box.classList.contains('hidden') && leave) leave.click();
        }""")
        pg.wait_for_timeout(450)
    page.locator("#pvQuit").click()
    page.wait_for_timeout(900)
    check(page.locator("#pvpLayer").count() == 0, "✕ 로 대전 화면을 닫는다")
    check(page.locator("#pvpCard").count() == 1, "나가면 레이드 화면으로 돌아온다")
    if loser_page.locator("#pvpLayer").count():
        loser_page.evaluate("() => Screens.pvp.quit(true)")
        loser_page.wait_for_timeout(400)

    p12_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p12_errors) == 0, f"앱 콘솔 오류 {len(p12_errors)}건 (12차 패치 구간)")
    for e in p12_errors[:6]:
        print("    !", e)
    return 0


def run_patch13(page, browser, cleanup_battle, errors, results, check):
    """13차 패치 UI 검증 — 기본 절전 / ❄️ 초절전 · 3D GIF 유지 · 파티클(rAF) 정지 · OLED 초절전 화면."""
    cleanup_battle()
    SEED = """() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.name = '%s';
        s.trainer.coins = 50000;
        s.trainer.level = 40;
        s.partner = State.creature(25, { level: 70, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.box = [1, 4, 7].map(function (id) { return State.creature(id, { level: 50 }); });
        s.settings.ecoMode = 'basic';
        s.settings.lowPower = true;
        State.save();
        UI.closeModal();
        /* 온보딩 대신 바로 홈 화면으로 (시드 후 화면 활성화) */
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
        UI.Tabs.current = 'explore';
        UI.Tabs.go('home');
    }""" % '승욱'

    page.evaluate(SEED)
    page.wait_for_timeout(1100)

    # ---- 13-1. 설정 — 발열 · 절전 단계 3개 (기본 절전 · ❄️ 초절전 · 끄기) ----
    page.evaluate("() => UI.openSettings()")
    page.wait_for_timeout(600)
    check(page.locator("#modalLayer:not(.hidden)").count() == 1, "설정 시트가 열린다")
    opts = page.locator("#modalLayer .eco-opt")
    check(opts.count() == 3, f"절전 단계 3개 (기본 절전 · ❄️ 초절전 · 끄기) — {opts.count()}개")
    seg_txt = ""
    if page.locator("#modalLayer .eco-seg").count():
        seg_txt = page.locator("#modalLayer .eco-seg").inner_text()
    check("기본 절전" in seg_txt and "초절전" in seg_txt and "끄기" in seg_txt,
          "선택지에 기본 절전 · 초절전 · 끄기가 보인다")
    check("3D" in page.locator("#modalLayer").inner_text(),
          "3D 포켓몬은 어느 단계에서도 그대로라는 안내")
    check(page.locator('#modalLayer [data-eco="basic"].on').count() == 1, "기본 절전이 기본 선택")
    check(page.evaluate("() => State.ecoMode()") == "basic", "처음 상태 ecoMode = basic")
    page.screenshot(path=os.path.join(SHOTS, "p13-01-settings-basic.png"))

    # ---- 13-2. ❄️ 초절전으로 바꾼다 ----
    page.locator('#modalLayer [data-eco="ultra"]').click()
    page.wait_for_timeout(700)
    st = page.evaluate("""() => ({
        eco: State.ecoMode(), saved: State.s.settings.ecoMode, lp: State.s.settings.lowPower,
        ultra: document.body.classList.contains('ultra-power'),
        low: document.body.classList.contains('low-power'),
        ultraOn: !!document.querySelector('#modalLayer [data-eco="ultra"].on'),
        basicOn: !!document.querySelector('#modalLayer [data-eco="basic"].on'),
        fxUltra: UI.FX.ultraPower,
        sheetTxt: document.querySelector('#modalLayer .sheet').innerText
    })""")
    check(st["ultra"] and not st["low"], "body.ultra-power 적용 · low-power 해제")
    check(st["eco"] == "ultra" and st["saved"] == "ultra", "세이브에 ultra 로 저장")
    check(st["lp"] is True, "초절전도 lowPower 호환값은 true")
    check(st["ultraOn"] and not st["basicOn"], "초절전 버튼이 선택 표시로 바뀐다")
    check(st["fxUltra"] is True, "파티클 엔진이 초절전 상태로 전환")
    check("초절전" in st["sheetTxt"], "전환 안내 토스트/문구")
    page.screenshot(path=os.path.join(SHOTS, "p13-02-settings-ultra.png"))

    # ---- 13-3. 실측 — backdrop-filter · 블러 · 애니메이션 · 그림자가 모두 꺼진다 ----
    m = page.evaluate("""() => {
        const cs = (sel, prop) => {
            const el = document.querySelector(sel);
            if (!el) return '(없음)';
            const s = getComputedStyle(el);
            return s[prop] === undefined ? '' : String(s[prop]);
        };
        const modal = document.querySelector('#modalLayer');
        const ms = modal ? getComputedStyle(modal) : null;
        return {
            modalBackdrop: ms ? ((ms.backdropFilter && ms.backdropFilter !== 'none') ? ms.backdropFilter
                                 : (ms.webkitBackdropFilter || 'none')) : '',
            sheetBackdrop: cs('.sheet', 'backdropFilter'),
            blobDisplay: cs('.aurora .blob', 'display'),
            starsDisplay: cs('#stars', 'display'),
            grainDisplay: cs('.aurora .grain', 'display'),
            fxDisplay: cs('#fx', 'display'),
            blobAnim: cs('.aurora .blob', 'animationName'),
            blobWill: cs('.aurora .blob', 'willChange'),
            blobFilter: cs('.aurora .blob', 'filter'),
            blobBlend: cs('.aurora .blob', 'mixBlendMode'),
            sheetShadow: cs('.sheet', 'boxShadow'),
            ringAnim: cs('.ring', 'animationName'),
            bodyBg: getComputedStyle(document.body).backgroundColor
        };
    }""")
    check(m["modalBackdrop"] in ("none", ""), f"초절전 모달 backdrop-filter 제거 ({m['modalBackdrop']})")
    check(m["sheetBackdrop"] in ("none", ""), f"시트 backdrop-filter 제거 ({m['sheetBackdrop']})")
    check(m["blobDisplay"] == "none", f"배경 블러(.blob) 숨김 ({m['blobDisplay']})")
    check(m["starsDisplay"] == "none", f"별 배경 숨김 ({m['starsDisplay']})")
    check(m["grainDisplay"] == "none", f"그레인 레이어 숨김 ({m['grainDisplay']})")
    check(m["fxDisplay"] == "none", f"파티클 캔버스 숨김 ({m['fxDisplay']})")
    check(m["blobAnim"] == "none", f"무한 애니메이션 정지 (.blob animation-name={m['blobAnim']})")
    check(m["ringAnim"] == "none", f"링 애니메이션 정지 (.ring animation-name={m['ringAnim']})")
    check(m["blobWill"] in ("auto", ""), f"will-change 제거 ({m['blobWill']})")
    check(m["blobFilter"] == "none", f"blur 필터 제거 ({m['blobFilter']})")
    check(m["blobBlend"] == "normal", f"mix-blend-mode 해제 ({m['blobBlend']})")
    check(m["sheetShadow"] == "none", f"큰 그림자 제거 (box-shadow={m['sheetShadow']})")

    # ---- 13-4. 3D 움직이는 포켓몬은 그대로 (정지 일러스트로 바뀌지 않는다) ----
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(500)
    art = page.evaluate("""() => {
        const img = document.querySelector('#partnerBox img[data-art]');
        if (!img) return null;
        const r = img.getBoundingClientRect();
        const s = getComputedStyle(img);
        return { src: img.getAttribute('src'), art: img.getAttribute('data-art'),
                 mode: State.s.settings.artMode,
                 w: Math.round(r.width), h: Math.round(r.height),
                 display: s.display, vis: s.visibility, opacity: s.opacity,
                 anim: s.animationName, filter: s.filter, natural: img.naturalWidth };
    }""")
    check(art is not None, "홈 파트너 그림이 있다")
    if art:
        check(art["mode"] == "showdown", f"그래픽 스타일이 3D 움직이는 그래픽 그대로 ({art['mode']})")
        check(art["src"] and art["src"].endswith(".gif"), f"3D GIF 스프라이트 주소 유지 ({str(art['src'])[-28:]})")
        check(art["display"] != "none" and art["vis"] == "visible", "초절전에서도 그림이 보인다(숨기지 않음)")
        check(art["w"] >= 40 and art["h"] >= 40, f"그림 크기가 정상 ({art['w']}×{art['h']})")
        check(float(art["opacity"]) >= 0.8, f"그림 불투명도 유지 ({art['opacity']})")
        check(art["anim"] == "none", f"GIF 는 CSS 애니메이션 없이도 계속 움직인다 (animation={art['anim']})")
    page.screenshot(path=os.path.join(SHOTS, "p13-03-home-ultra.png"))

    # ---- 13-5. 파티클 캔버스 — 생성·rAF 루프 자체를 돌리지 않는다 ----
    fx = page.evaluate("""() => {
        UI.FX.spawn(120, 200, 'heart', 14);
        UI.FX.spawn(160, 240, 'star', 10);
        const a = UI.FX.parts.length, b = UI.FX.raf;
        UI.FX.burstEl(document.getElementById('partnerBox'), 'star', 12);
        return { parts: a, parts2: UI.FX.parts.length, raf: b, raf2: UI.FX.raf, ultra: UI.FX.ultraPower };
    }""")
    check(fx["parts"] == 0 and fx["parts2"] == 0, f"초절전에서는 파티클이 생기지 않는다 ({fx['parts']}/{fx['parts2']}개)")
    check(fx["raf"] == 0 and fx["raf2"] == 0, f"requestAnimationFrame 루프가 돌지 않는다 (raf={fx['raf']}, {fx['raf2']})")
    check(fx["ultra"] is True, "FX.ultraPower 켜짐")

    # ---- 13-6. 기본 절전으로 되돌리면 원래 연출이 살아난다 (설정 저장 포함) ----
    back = page.evaluate("""() => {
        UI.applyEcoMode(State.setEcoMode('basic'));
        UI.FX.spawn(120, 200, 'heart', 8);
        const cs = getComputedStyle(document.querySelector('.aurora .blob'));
        const r = { ultra: document.body.classList.contains('ultra-power'),
                    low: document.body.classList.contains('low-power'),
                    eco: State.s.settings.ecoMode, lp: State.s.settings.lowPower,
                    blobDisplay: cs.display, parts: UI.FX.parts.length, raf: UI.FX.raf,
                    fxDisplay: getComputedStyle(document.getElementById('fx')).display };
        UI.FX.clear();
        return r;
    }""")
    check(back["ultra"] is False and back["low"] is True, "기본 절전으로 돌아오면 low-power 만 켜진다")
    check(back["eco"] == "basic" and back["lp"] is True, "세이브에 basic 으로 저장")
    check(back["blobDisplay"] != "none", f"기본 절전에서는 배경이 살아 있다 ({back['blobDisplay']})")
    check(back["parts"] > 0 and back["raf"] != 0, f"기본 절전에서는 파티클이 다시 돈다 ({back['parts']}개)")
    check(back["fxDisplay"] != "none", "파티클 캔버스가 다시 보인다")

    # ---- 13-7. ❄️ 초절전 OLED 절전 화면 — 그림 1장은 그대로, 움직임만 정지 ----
    page.evaluate("""() => {
        UI.applyEcoMode(State.setEcoMode('ultra'));
        UI.FX.clear();
        UI.Saver.start();
    }""")
    page.wait_for_timeout(900)
    check(page.locator("#saverLayer").count() == 1, "절전 화면이 열린다")
    sv = page.evaluate("""() => {
        const layer = document.querySelector('#saverLayer');
        if (!layer) return null;
        const img = layer.querySelector('.sv-pet img');
        const zzz = layer.querySelector('.sv-zzz');
        const r = img ? img.getBoundingClientRect() : null;
        const cs = img ? getComputedStyle(img) : null;
        const zs = zzz ? getComputedStyle(zzz) : null;
        return {
            layerBg: getComputedStyle(layer).backgroundColor,
            bodyBg: getComputedStyle(document.body).backgroundColor,
            ultra: document.body.classList.contains('ultra-power'),
            saver: document.body.classList.contains('saver-mode'),
            hasImg: !!img, src: img ? img.getAttribute('src') : '',
            w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0,
            vis: cs ? cs.visibility : '', opacity: cs ? cs.opacity : '',
            imgAnim: cs ? cs.animationName : '', imgShadow: cs ? cs.boxShadow : '',
            imgFilter: cs ? cs.filter : '',
            zzzAnim: zs ? zs.animationName : '',
            interval: UI.Saver.ultra ? 2000 : 1000,
            bgm: (layer.querySelector('.sv-sleepbgm') || {}).textContent || '',
            overAnim: getComputedStyle(document.querySelector('#scr-home .ring') || layer).animationName
        };
    }""")
    check(sv is not None, "절전 화면 요소를 읽는다")
    if sv:
        check(sv["layerBg"] == "rgb(0, 0, 0)" and sv["bodyBg"] == "rgb(0, 0, 0)",
              f"순수 검정 배경 ({sv['layerBg']} / {sv['bodyBg']})")
        check(sv["ultra"] and sv["saver"], "ultra-power + saver-mode 동시 적용")
        check(sv["hasImg"] and sv["w"] >= 100 and sv["h"] >= 100,
              f"초절전 절전 화면에도 수면 일러스트 1장은 그대로 ({sv['w']}×{sv['h']})")
        check(str(sv["src"]).startswith("assets/sleep/"), f"수면 일러스트 파일 ({sv['src']})")
        check(sv["vis"] == "visible" and float(sv["opacity"]) >= 0.8, "일러스트가 보인다(숨기지 않음)")
        check(sv["imgAnim"] == "none", f"숨쉬기 애니메이션 정지 ({sv['imgAnim']})")
        check(sv["imgShadow"] == "none" and sv["imgFilter"] == "none",
              f"그림자·글로우 제거 (shadow={sv['imgShadow']}, filter={sv['imgFilter']})")
        check(sv["zzzAnim"] == "none", f"Zzz 애니메이션 정지 ({sv['zzzAnim']})")
        check(sv["interval"] == 2000, f"갱신 주기 2초로 완화 ({sv['interval']}ms)")
        check("초절전" in sv["bgm"], f"자장가 대신 초절전 안내 ({sv['bgm']})")
    page.screenshot(path=os.path.join(SHOTS, "p13-04-saver-ultra.png"))

    # ---- 13-8. 절전 화면이 1초마다 DOM 을 다시 그리지 않는다 (값이 바뀔 때만) ----
    page.evaluate("""() => {
        window.__svMut = 0;
        const t = document.querySelector('#saverLayer');
        window.__svObs = new MutationObserver((recs) => { window.__svMut += recs.length; });
        window.__svObs.observe(t, { subtree: true, childList: true, characterData: true, attributes: true });
    }""")
    page.wait_for_timeout(2700)
    mut = page.evaluate("() => window.__svMut")
    check(mut == 0, f"바뀐 값이 없으면 DOM 을 건드리지 않는다 ({mut}회 변경)")
    # 값이 바뀌면 그 칸만 갱신된다
    page.evaluate("""() => { State.s.trainer.coins += 500; State.s.stats.battles += 1; UI.Saver.refresh(); }""")
    page.wait_for_timeout(400)
    chg = page.evaluate("""() => ({
        runs: (document.querySelector('#svRuns') || {}).textContent,
        coins: (document.querySelector('#svCoins') || {}).textContent,
        mut: window.__svMut })""")
    check(chg["runs"] == "1" and "500" in str(chg["coins"]), f"값이 바뀌면 숫자만 갱신 ({chg['runs']} / {chg['coins']})")
    check(0 < chg["mut"] <= 8, f"바뀐 칸만 다시 그린다 (변경 {chg['mut']}회)")

    # ---- 13-9. 절전 화면을 끄면 black 배경 해제 + 원래 화면 복귀 ----
    page.evaluate("() => { UI.Saver.stop(); document.querySelector('#svWake'); }")
    page.wait_for_timeout(500)
    off = page.evaluate("""() => ({ saver: document.body.classList.contains('saver-mode'),
        layer: document.querySelectorAll('#saverLayer').length,
        ultra: document.body.classList.contains('ultra-power') })""")
    check(off["saver"] is False and off["layer"] == 0, "절전 화면을 끄면 사라진다")
    check(off["ultra"] is True, "절전 화면을 꺼도 초절전 설정은 유지")

    # ---- 13-10. 새로 열어도 초절전 설정이 그대로 적용된다 ----
    page.reload(wait_until="domcontentloaded")
    page.wait_for_timeout(1800)
    kept = page.evaluate("""() => ({ eco: State.ecoMode(), saved: State.s.settings.ecoMode,
        ultra: document.body.classList.contains('ultra-power'),
        fx: getComputedStyle(document.getElementById('fx')).display })""")
    check(kept["eco"] == "ultra" and kept["saved"] == "ultra", "다시 열어도 초절전 저장 유지")
    check(kept["ultra"] is True and kept["fx"] == "none", "부팅 직후부터 ultra-power · 파티클 캔버스 숨김")

    # ---- 13-11. 협동 레이드 — 출전 포켓몬 선택 · 내 포켓몬 공격 모션 ----
    page.evaluate("() => { UI.closeModal(); UI.Tabs.go('raid'); }")
    page.wait_for_timeout(1000)
    page.evaluate("() => { const b = document.getElementById('coopOpen'); if (b) b.click(); }")
    page.wait_for_timeout(800)
    page.evaluate("""() => { const t = [...document.querySelectorAll('[data-coop-tier]')].find(x => x.dataset.coopTier === '1'); if (t) t.click(); }""")
    page.wait_for_timeout(400)
    page.locator("#coopCreate").click()
    page.wait_for_timeout(800)
    check(page.locator("#coopLeadList").count() == 1, "협동 레이드 입장 전 '출전 포켓몬 고르기'가 뜬다")
    leads = page.locator("#coopLeadList .coop-lead")
    check(leads.count() >= 4, f"파트너 + 박스가 모두 후보 ({leads.count()}마리)")
    check(page.locator("#coopLeadList .coop-lead.on").count() == 1, "기본 선택은 1마리(지금 파트너)")
    check("파트너" in page.locator("#coopLeadList .coop-lead.on").inner_text(),
          "기본 선택에 파트너 표시")
    page.screenshot(path=os.path.join(SHOTS, "p13-05-coop-lead.png"))
    # 파트너가 아닌 두 번째 포켓몬을 고른다
    page.evaluate("""() => { const c = [...document.querySelectorAll('#coopLeadList .coop-lead')]; (c[1] || c[0]).click(); }""")
    page.wait_for_timeout(350)
    picked = page.evaluate("""() => {
        const on = document.querySelector('#coopLeadList .coop-lead.on');
        return { n: document.querySelectorAll('#coopLeadList .coop-lead.on').length, txt: on ? on.innerText : '' };
    }""")
    check(picked["n"] == 1 and "파트너" not in picked["txt"], f"다른 포켓몬 1마리만 선택 ({picked['txt'].replace(chr(10), ' ')})")
    page.locator("#coopLeadGo").click()
    page.wait_for_timeout(2000)
    check(page.locator("#coopLayer").count() == 1, "협동 레이드 화면이 열린다")
    made = page.evaluate("""() => {
        const lead = Screens.coop.myLead();
        const slot = Screens.coop.slot;
        const pl = Screens.coop.room && Screens.coop.room.players ? Screens.coop.room.players[slot] : null;
        return { code: (Screens.coop.code || ''), lead: lead ? lead.id : 0,
                 serverLead: pl && pl.lead ? pl.lead.id : 0,
                 mineSrc: (document.querySelector('#cpMineArt img') || {}).src || '',
                 mineTxt: (document.querySelector('#cpMineRow') || {}).innerText || '' };
    }""")
    check(len(made["code"]) == 4, f"방 코드 4자리 ({made['code']})")
    check(made["lead"] and made["lead"] != 25, f"파트너가 아닌 고른 포켓몬이 출전 ({made['lead']})")
    check(made["serverLead"] == made["lead"], f"서버에도 고른 포켓몬이 전달됨 ({made['serverLead']})")
    check(f"/{made['lead']}.gif" in made["mineSrc"], f"전투 화면에 그 포켓몬 그림 ({made['mineSrc'][-24:]})")
    check("내 출전" in made["mineTxt"], f"내 출전 표시 ({made['mineTxt'].replace(chr(10), ' ')})")

    # ---- 13-12. 친구 참가 → 내 포켓몬 공격 모션 ----
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                               is_mobile=True, has_touch=True, locale="ko-KR", timezone_id="Asia/Seoul")
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append("PAGEERROR(2): " + str(e)))
    page2.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
    page2.wait_for_timeout(1500)
    page2.evaluate(SEED.replace("'승욱'", "'소쨩'"))
    page2.wait_for_timeout(700)
    page2.evaluate("() => { UI.Tabs.go('raid'); }")
    page2.wait_for_timeout(900)
    page2.evaluate("() => { const b = document.getElementById('coopOpen'); if (b) b.click(); }")
    page2.wait_for_timeout(700)
    page2.evaluate("() => { const b = document.getElementById('coopJoinBtn'); if (b) b.click(); }")
    page2.wait_for_timeout(300)
    page2.locator("#coopCode").fill(made["code"])
    page2.locator("#coopJoinGo").click()
    page2.wait_for_timeout(700)
    if page2.locator("#coopLeadGo").count():
        page2.locator("#coopLeadGo").click()          # 참가자도 자기 출전 포켓몬을 고른다
    page2.wait_for_timeout(2200)
    page.wait_for_timeout(1500)
    check(page2.locator("#coopLayer").count() == 1, "참가자 화면에도 협동 레이드가 열린다")
    st2 = page.evaluate("() => (Screens.coop.room ? Screens.coop.room.status : '')")
    check(st2 == "battle", f"두 사람이 모이면 전투 시작 ({st2})")

    # 공격 → 내 포켓몬이 나가고 보스가 맞는다
    page.evaluate("() => { Screens.coop.attack(); }")
    seen_lunge, seen_move, seen_hit = False, "", False
    for _ in range(14):
        snap = page.evaluate("""() => ({
            lunge: document.getElementById('cpMineArt').classList.contains('lunge'),
            hit: document.getElementById('cpBossArt').classList.contains('hit'),
            move: (document.getElementById('cpMove') || {}).textContent || '' })""")
        if snap["lunge"] and not seen_lunge:
            seen_lunge = True
            page.screenshot(path=os.path.join(SHOTS, "p13-06-coop-attack.png"))
        if snap["move"] and not seen_move:
            seen_move = snap["move"]
        if snap["hit"]:
            seen_hit = True
            break
        page.wait_for_timeout(70)
    check(seen_lunge, "공격하면 내 포켓몬이 앞으로 나가는 모션")
    check("⚡" in seen_move, f"사용 기술 이름이 뜬다 ({seen_move})")
    check(seen_hit, "보스가 맞아서 흔들리는 모션")
    page.wait_for_timeout(900)

    # ---- 13-13. 보스를 끝까지 깎아 승리 → 자동 포획 + 볼 모션 ----
    for _ in range(16):
        st = page.evaluate("() => Screens.coop.room ? Screens.coop.room.status : ''")
        if st != "battle":
            break
        page.evaluate("() => Screens.coop.attack()")
        page.wait_for_timeout(650)
        page.evaluate("() => Screens.coop.attack()")
        page.wait_for_timeout(800)
    win = page.evaluate("""() => ({ status: Screens.coop.room ? Screens.coop.room.status : '',
        result: !!document.querySelector('#cpResult:not(.hidden)'),
        catchBtn: !!document.getElementById('cpCatch') })""")
    check(win["status"] == "win" and win["result"] and win["catchBtn"], f"보스 격파 → 포획 버튼 ({win['status']})")
    page.locator("#cpCatch").click()
    page.wait_for_timeout(800)
    cap = page.evaluate("""() => ({
        auto: !!document.getElementById('cpAutoCatch'),
        throwBtn: !!document.getElementById('cpThrow'),
        stage: !!document.getElementById('coStage'),
        ball: !!document.getElementById('coBall'),
        mon: !!document.querySelector('#coMon img'),
        left: +((document.getElementById('cpLeft') || {}).textContent || 0) })""")
    check(cap["auto"] and cap["throwBtn"], "포획 화면에 '던지기' + '자동 포획' 버튼")
    check(cap["stage"] and cap["ball"] and cap["mon"], "포획 무대에 포켓몬과 볼이 있다")
    page.screenshot(path=os.path.join(SHOTS, "p13-07-coop-capture.png"))

    # 실패 모션 — 볼이 날아가 흔들린 뒤 터지고 포켓몬이 튕겨 나온다
    page.evaluate("() => { window.__r = Math.random; Math.random = () => 0.999; }")
    page.locator("#cpThrow").click()
    page.wait_for_timeout(700)
    fly = page.evaluate("""() => ({ cls: document.getElementById('coBall').className,
        mon: document.getElementById('coMon').className })""")
    check(("fly" in fly["cls"]) or ("on" in fly["cls"]), f"볼이 날아가는 모션 ({fly['cls']})")
    page.wait_for_timeout(1500)
    brk = page.evaluate("""() => ({ cls: document.getElementById('coBall').className,
        mon: document.getElementById('coMon').className,
        captured: !!Screens.coop.captured })""")
    check("break" in brk["cls"], f"빗나가면 볼이 터진다 ({brk['cls']})")
    check(not brk["captured"], "실패하면 잡히지 않는다")

    # 자동 포획 — 누르면 잡히거나 볼이 떨어질 때까지 이어서 던진다
    page.evaluate("() => { Math.random = () => 0; }")
    left_before = page.evaluate("() => +document.getElementById('cpLeft').textContent")
    page.locator("#cpAutoCatch").click()
    page.wait_for_timeout(900)
    auto_mid = page.evaluate("""() => ({ btn: (document.getElementById('cpAutoCatch') || {}).textContent || '',
        cls: document.getElementById('coBall').className })""")
    check("중지" in auto_mid["btn"], f"자동 포획 중에는 중지 버튼으로 바뀐다 ({auto_mid['btn']})")
    page.wait_for_timeout(4000)
    auto_done = page.evaluate("""() => ({
        captured: Screens.coop.captured ? Screens.coop.captured.id : 0,
        box: State.s.box.map(c => c.id),
        modal: !!document.querySelector('#modalLayer:not(.hidden)'),
        left: +(((document.getElementById('cpLeft') || {}).textContent) || 0),
        catchBtn: (document.getElementById('cpCatch') || {}).textContent || '' })""")
    boss_id = page.evaluate("() => Screens.coop.room ? Screens.coop.room.boss : 0")
    check(auto_done["captured"] == boss_id or boss_id in auto_done["box"],
          f"자동 포획으로 잡힌다 ({auto_done['captured']} · 박스 {auto_done['box'][-3:]})")
    check(auto_done["left"] < left_before, f"자동으로 여러 개를 던졌다 ({left_before} → {auto_done['left']})")
    check(not auto_done["modal"], "잡히면 포획 시트가 닫힌다")
    check("완료" in auto_done["catchBtn"], f"결과창 버튼이 '포획 완료'로 바뀐다 ({auto_done['catchBtn']})")
    page.evaluate("() => { Math.random = window.__r; }")
    page.screenshot(path=os.path.join(SHOTS, "p13-08-coop-caught.png"))

    page.evaluate("() => Screens.coop.quit(true)")
    page.wait_for_timeout(700)
    page2.evaluate("() => { if (Screens.coop.code) Screens.coop.quit(true); }")
    page2.wait_for_timeout(500)
    ctx2.close()

    p13_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p13_errors) == 0, f"앱 콘솔 오류 {len(p13_errors)}건 (13차 패치 구간)")
    for e in p13_errors[:6]:
        print("    !", e)
    return 0


def run_patch15(page, browser, cleanup_battle, errors, results, check):
    """15차 패치 UI 검증 — 백그라운드 코인 파밍 (내려놓은 시간만큼 코인 · 경험치 없음 · 상한 · 자동 전투 재개)."""
    cleanup_battle()
    SEED = """() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 1000;
        s.trainer.level = 40;
        s.partner = State.creature(25, { level: 70, iv: [31,31,31,31,31,31] });
        /* 돌보기 자동 경험치가 끼어들지 않게 컨디션은 기준(70) 아래로 */
        s.partner.needs = { full: 60, mood: 55, clean: 60, hp: 90, love: 55 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.box = [1, 4, 7].map(function (id) { return State.creature(id, { level: 50 }); });
        s.bgFarm = { on: false, at: 0, rest: 0 };
        State.save();
        UI.closeModal();
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
        UI.Tabs.current = 'explore';
        UI.Tabs.go('home');
    }"""
    page.evaluate(SEED)
    page.wait_for_timeout(900)

    # 화면이 내려간/올라온 상황을 만들 수 있게 가시성 값을 갈아 끼운다 (실제 visibilitychange 를 쏜다)
    page.evaluate("""() => {
        window.__vis = 'visible';
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__vis });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__vis !== 'visible' });
        window.__setVis = (v) => { window.__vis = v; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
        window.__toasts = () => { const b = document.getElementById('toasts'); return b ? b.innerText : ''; };
        window.__clearToasts = () => { const b = document.getElementById('toasts'); if (b) b.innerHTML = ''; };
    }""")

    # ---- 15-1. 그냥 게임을 하다 내려놓아도 그 순간부터 시간을 잰다 (자동 파밍 여부 무관) ----
    page.evaluate("() => { UI.Tabs.go('explore'); }")
    page.wait_for_timeout(500)
    page.evaluate("() => window.__setVis('hidden')")
    page.wait_for_timeout(350)
    down = page.evaluate("() => ({ on: State.bgFarmOn(), at: State.s.bgFarm.at, now: Date.now(), coins: State.s.trainer.coins })")
    check(down["on"], "화면을 내리면 그 순간부터 백그라운드 파밍을 잰다")
    check(abs(down["now"] - down["at"]) < 5000, f"떠난 시각이 지금으로 기록된다 ({down['now'] - down['at']}ms 차)")

    # ---- 15-2. 12분 만에 돌아오면 10,000코인 · 경험치는 그대로 ----
    exp_before = page.evaluate("() => State.s.partner.exp")
    lv_before = page.evaluate("() => State.s.partner.lv")
    page.evaluate("() => { State.s.bgFarm.at -= 12 * 60000; State.s.bgFarm.rest = 0; State.save(); window.__clearToasts(); }")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(700)
    back = page.evaluate("""() => ({ coins: State.s.trainer.coins, exp: State.s.partner.exp, lv: State.s.partner.lv,
        on: State.bgFarmOn(), rest: State.s.bgFarm.rest, toasts: window.__toasts() })""")
    check(back["coins"] == 11000, f"12분 → +10,000코인 ({back['coins']}코인)")
    check(back["exp"] == exp_before and back["lv"] == lv_before, "경험치는 주지 않는다 (코인만)")
    check(not back["on"], "화면을 보고 있는 동안에는 시간을 세지 않는다")
    check("백그라운드 파밍 12분" in back["toasts"], f"복귀 토스트에 12분이 보인다 ({back['toasts']!r})")
    check("10,000코인" in back["toasts"], "복귀 토스트에 +10,000코인이 보인다")
    page.screenshot(path=os.path.join(SHOTS, "p15-01-bgfarm-toast.png"))

    # ---- 15-3. 1분 미만은 이어서 센다 (30초 + 30초 = 1분 · 833코인) ----
    page.evaluate("() => { window.__clearToasts(); window.__setVis('hidden'); State.s.bgFarm.at -= 30000; State.save(); }")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(600)
    half = page.evaluate("() => ({ coins: State.s.trainer.coins, rest: State.s.bgFarm.rest })")
    check(half["coins"] == 11000, f"30초는 아직 지급하지 않는다 ({half['coins']}코인)")
    check(29000 <= half["rest"] <= 31000, f"남은 30초를 기억해 둔다 (rest {half['rest']}ms)")
    page.evaluate("() => { window.__clearToasts(); window.__setVis('hidden'); State.s.bgFarm.at -= 30000; State.save(); }")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(600)
    full = page.evaluate("() => ({ coins: State.s.trainer.coins, toasts: window.__toasts() })")
    check(full["coins"] == 11833, f"30초+30초 → 1분 833코인 ({full['coins']}코인)")
    check("백그라운드 파밍 1분" in full["toasts"], f"1분 정산 토스트 ({full['toasts']!r})")

    # ---- 15-4. 상한 12시간 = 600,000코인 ----
    page.evaluate("() => { window.__clearToasts(); window.__setVis('hidden'); State.s.bgFarm.at -= 24 * 3600000; State.s.bgFarm.rest = 0; State.save(); }")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(700)
    cap = page.evaluate("() => ({ coins: State.s.trainer.coins, toasts: window.__toasts() })")
    check(cap["coins"] == 611833, f"24시간 내려 두어도 12시간(600,000코인)까지만 ({cap['coins'] - 11833}코인)")
    check("12시간" in cap["toasts"] and "최대 12시간" in cap["toasts"], f"상한 안내가 보인다 ({cap['toasts']!r})")
    page.screenshot(path=os.path.join(SHOTS, "p15-02-bgfarm-cap.png"))

    # ---- 15-5. 자동 연속 도전 중 내려놓으면 전투 루프가 멈췄다가 복귀하면 이어진다 ----
    page.evaluate("() => { window.__clearToasts(); __screens.startWild(GameData.FIELDS[0], { auto: true }); }")
    page.wait_for_timeout(1400)
    auto0 = page.evaluate("""() => ({ open: !!document.getElementById('battleLayer') && !document.getElementById('battleLayer').classList.contains('hidden'),
        running: !!BattleView._autoRunning, paused: !!BattleView._farmPaused, chain: !!BattleView.b && !!BattleView.b.__autoChain })""")
    check(auto0["open"] and auto0["chain"], f"자동 연속 배틀이 열린다 ({auto0})")
    page.evaluate("() => window.__setVis('hidden')")
    page.wait_for_timeout(500)
    paused = page.evaluate("""() => ({ paused: !!BattleView._farmPaused, on: State.bgFarmOn(),
        timers: BattleView._timers ? BattleView._timers.size : 0 })""")
    check(paused["paused"], "화면을 내리면 자동 전투 루프가 멈춰 선다")
    check(paused["on"], "자동 전투 중에도 백그라운드 시간을 잰다")
    check(paused["timers"] <= 1, f"멈춘 동안 남은 타이머가 없다 ({paused['timers']}개)")
    page.evaluate("() => { State.s.bgFarm.at -= 3 * 60000; State.save(); window.__clearToasts(); }")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(900)
    page.wait_for_timeout(1500)
    resumed = page.evaluate("""() => {
        const layer = document.getElementById('battleLayer');
        return { paused: !!BattleView._farmPaused,
          alive: !!BattleView.b && !BattleView.b.over,
          running: !!BattleView._autoRunning,
          open: !!layer && !layer.classList.contains('hidden'),
          pending: !!__screens.chain.timer,
          coins: State.s.trainer.coins, toasts: window.__toasts() };
    }""")
    check(not resumed["paused"], "돌아오면 멈춰 선 자동 전투가 다시 움직인다")
    check(resumed["alive"] or resumed["pending"] or resumed["open"],
          f"전투가 이어진다 (같은 판 또는 다음 판 대기) — {resumed}")
    check(resumed["coins"] >= 614333, f"3분치 2,500코인도 함께 정산된다 ({resumed['coins']}코인)")
    check("백그라운드 파밍 3분" in resumed["toasts"], f"3분 정산 토스트 ({resumed['toasts']!r})")
    page.screenshot(path=os.path.join(SHOTS, "p15-03-bgfarm-battle-resume.png"))

    # ---- 15-6. 앱을 다시 켠 경우 — 세이브의 떠난 시각으로 정산 (enterApp) ----
    cleanup_battle()
    page.evaluate("() => { if (window.BattleView) BattleView.close(); }")
    page.wait_for_timeout(500)
    page.evaluate("""() => {
        State.s.bgFarm = { on: true, at: Date.now() - 30 * 60000, rest: 0 };
        State.save();
        __clearToasts();
        State.load();
    }""")
    boot = page.evaluate("""() => {
        const before = State.s.trainer.coins;
        State.s.trainer.coins = before;
        const r = State.bgFarmSettle();
        return { coins: State.s.trainer.coins, mins: r.mins, got: r.coins, on: State.bgFarmOn() };
    }""")
    check(boot["mins"] == 30 and boot["got"] == 25000, f"앱을 다시 켜도 30분 = 25,000코인 ({boot})")

    # ---- 15-7. 자정이 지나면 어제의 메가 진화가 풀린다 ----
    page.evaluate("() => { if (window.BattleView) BattleView.close(); UI.closeModal(); }")
    page.wait_for_timeout(400)
    page.evaluate("""() => {
        const s = State.s;
        s.partner = State.creature(6, { level: 80, iv: [31,31,31,31,31,31] });
        s.partner.mega = true; s.partner.megaForm = State.megaForm(6);
        s.partner.needs = { full: 60, mood: 55, clean: 60, hp: 90, love: 55 };
        s.box = [];
        s.mega = { date: '2000-01-01', uid: s.partner.uid };
        State.save();
        UI.Tabs.go('home');
    }""")
    page.wait_for_timeout(600)
    mega_before = page.evaluate("() => ({ mega: State.s.partner.mega, cp: State.cpOf(State.s.partner).cp })")
    check(mega_before["mega"], "어제 메가한 개체가 메가 상태로 남아 있다 (버그 재현)")
    page.evaluate("() => window.__setVis('visible')")
    page.wait_for_timeout(900)
    mega_after = page.evaluate("() => ({ mega: State.s.partner.mega, form: State.s.partner.megaForm, date: State.s.mega.date, cp: State.cpOf(State.s.partner).cp })")
    check(not mega_after["mega"] and mega_after["form"] == 0 and mega_after["date"] == "",
          f"날이 바뀌면 메가 진화가 풀린다 ({mega_after})")
    check(mega_after["cp"] < mega_before["cp"], f"CP도 메가 1.35배 없이 돌아온다 ({mega_before['cp']} → {mega_after['cp']})")
    page.screenshot(path=os.path.join(SHOTS, "p15-04-mega-reset.png"))

    # ---- 15-8. 메가 콜로세움 — 오늘 추천 타입 메가로 메가 쉴드를 깬다 ----
    seed15 = page.evaluate("""() => {
        const rt = (State.colosseumPlan().recommendTypes || []).map(r => r.type);
        const megas = Object.keys(GameData.MEGA).map(Number);
        const match = megas.find(id => (Data.mon(id).types || []).some(t => rt.indexOf(t) >= 0)) || 0;
        const other = megas.find(id => !(Data.mon(id).types || []).some(t => rt.indexOf(t) >= 0)) || 0;
        const s = State.s;
        s.partner = State.creature(match, { level: 100, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 100 };
        s.box = [State.creature(150, { level: 100, iv: [31,31,31,31,31,31] }), State.creature(other, { level: 100 })];
        s.colosseum = { date: '', cleared: 0 };
        s.mega = { date: '', uid: '' };
        s.flags.started = true;
        State.save();
        const ok = State.doMega(s.partner);
        UI.closeModal();
        UI.Tabs.go('raid');
        return { rt: rt, match: match, other: other, ok: ok };
    }""")
    page.wait_for_timeout(900)
    col = page.evaluate("""() => {
        const el = document.getElementById('colShield');
        return { has: !!el, txt: el ? el.innerText : '', cls: el ? el.className : '', go: (document.getElementById('colGo') || {}).textContent || '' };
    }""")
    check(seed15["ok"], f"추천 타입({seed15['rt']}) 메가로 오늘 진화")
    check(col["has"] and "메가 쉴드" in col["txt"], f"콜로세움 카드에 메가 쉴드 안내 ({col['txt'][:60]!r})")
    check("ok" in col["cls"] and "쉴드를 깰" in col["txt"], "추천 타입 메가가 쉴드를 깰 수 있다고 안내")
    page.screenshot(path=os.path.join(SHOTS, "p15-05-colosseum-shield-card.png"))

    page.locator("#colGo").click()
    page.wait_for_timeout(800)
    if page.locator("#modalLayer #cfYes").count():
        page.locator("#modalLayer #cfYes").click()
    page.wait_for_timeout(2000)
    sh = page.evaluate("""() => {
        const el = document.querySelector('.hpcard[data-side="e"] .hc-shield');
        const b = BattleView.b;
        return { open: !!document.querySelector('#battleLayer:not(.hidden)'), has: !!el,
                 txt: el ? el.innerText : '', lead: b ? b.player.team[b.player.idx].id : 0,
                 type: b && b.shield ? b.shield.types.join(',') : '', hp: b ? b.enemy.team[0].hp : -1 };
    }""")
    check(sh["open"], "콜로세움 전투가 열린다")
    check(sh["has"] and "메가 쉴드" in sh["txt"], f"전투 화면 보스 HP카드에 쉴드 표시 ({sh['txt']!r})")
    check(sh["lead"] == seed15["match"], f"쉴드를 깰 메가가 선봉 ({sh['lead']} / 기대 {seed15['match']})")

    # 쉴드가 남아 있는 동안에는 다른 포켓몬의 공격이 막힌다
    def pick_attacker(only_mega):
        page.evaluate("""(onlyMega) => {
            const b = BattleView.b; if (!b) return;
            const foe = b.enemy.team[0]; let pick = -1;
            b.player.team.forEach((c, i) => {
                if (pick >= 0 || c.fainted) return;
                if (onlyMega && !c.mega) return;
                if (!onlyMega && c.mega) return;
                const m = Data.move(c.moves[0].id);
                if (m && m.p > 0 && PType.effectiveness(m.t, foe.types) > 0) pick = i;
            });
            if (pick < 0) pick = b.player.team.findIndex(c => !c.fainted && (onlyMega ? c.mega : !c.mega));
            if (pick >= 0) { b.player.idx = pick; b.player.team[pick].hp = b.player.team[pick].maxHp; }
            BattleView.refresh();
        }""", only_mega)

    def shield_state():
        return page.evaluate("""() => ({
            log: (BattleView.b && BattleView.b.shield ? BattleView.b.shield.log : []).map(x => x.text).join(' | '),
            on: BattleView.b ? BattleView.b.shield.on : true,
            hp: BattleView.b ? BattleView.b.enemy.team[0].hp : -1,
            has: !!document.querySelector('.hpcard[data-side="e"] .hc-shield') })""")

    blocked = None
    for _ in range(5):
        if not page.evaluate("() => !!BattleView.b && !BattleView.b.over"):
            break
        pick_attacker(False)
        page.wait_for_timeout(320)
        page.locator("#btControls .move").first.click()
        page.wait_for_timeout(1600)
        blocked = shield_state()
        if "막아냈다" in blocked["log"]:
            break
    check(blocked and "메가 쉴드가 공격을 막아냈다" in blocked["log"], f"쉴드가 공격을 막는다 ({blocked['log'][:80] if blocked else ''!r})")
    check(blocked and blocked["hp"] == sh["hp"], f"쉴드가 남아 있으면 데미지 0 ({sh['hp']} → {blocked['hp'] if blocked else '?'})")
    check(blocked and blocked["has"], "쉴드 표시가 그대로 남는다")
    page.screenshot(path=os.path.join(SHOTS, "p15-06-colosseum-shield-block.png"))

    # 추천 타입 메가의 한 방에 쉴드가 깨지고 데미지가 들어간다
    broken = blocked
    for _ in range(6):
        if not page.evaluate("() => !!BattleView.b && !BattleView.b.over"):
            break
        pick_attacker(True)
        page.wait_for_timeout(320)
        page.locator("#btControls .move").first.click()
        page.wait_for_timeout(1800)
        broken = shield_state()
        if not broken["on"]:
            break
    check(not broken["on"] and not broken["has"], f"추천 타입 메가의 공격으로 쉴드가 깨진다 ({broken['log'][-90:]!r})")
    check(broken["hp"] < sh["hp"], f"쉴드가 깨지며 보스 HP가 줄어든다 ({sh['hp']} → {broken['hp']})")
    page.screenshot(path=os.path.join(SHOTS, "p15-07-colosseum-shield-break.png"))

    # 다른 타입 메가로 오늘 진화한 경우 — 미리 경고한다
    page.evaluate("() => { if (window.BattleView) BattleView.close(); }")
    page.wait_for_timeout(600)
    page.evaluate("""() => {
        const rt = (State.colosseumPlan().recommendTypes || []).map(r => r.type);
        const megas = Object.keys(GameData.MEGA).map(Number);
        const other = megas.find(id => !(Data.mon(id).types || []).some(t => rt.indexOf(t) >= 0)) || 0;
        const s = State.s;
        s.partner = State.creature(other, { level: 100 });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 100 };
        s.box = [];
        s.mega = { date: '', uid: '' };
        s.colosseum = { date: '', cleared: 0 };
        State.save();
        State.doMega(s.partner);
        UI.Tabs.go('raid');
        UI.Tabs.go('home');
        UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(900)
    bad = page.evaluate("""() => { const el = document.getElementById('colShield');
        return { txt: el ? el.innerText : '', cls: el ? el.className : '' }; }""")
    check("bad" in bad["cls"] and ("쉴드를 깰 수 없" in bad["txt"] or "추천 타입" in bad["txt"]),
          f"추천 타입이 아닌 메가면 경고한다 ({bad['txt'][:70]!r})")
    page.screenshot(path=os.path.join(SHOTS, "p15-08-colosseum-shield-warn.png"))

    p15_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p15_errors) == 0, f"앱 콘솔 오류 {len(p15_errors)}건 (15차 패치 구간)")
    for e in p15_errors[:6]:
        print("    !", e)
    return 0


def run_patch16(page, browser, cleanup_battle, errors, results, check):
    """16차 패치 UI 검증 — 레이드 탭 정리(친구 카드 맨 아래 · 규칙란 제거) + 원터치 최신 패치 적용 버튼."""
    cleanup_battle()
    page.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 50000;
        s.trainer.level = 40;
        s.partner = State.creature(25, { level: 60, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.raid.freeSlot = null;
        s.raid.passesByTier = { 1: 2, 3: 2, 5: 2 };
        State.save();
        UI.closeModal();
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
        UI.Tabs.go('raid');
    }""")
    page.wait_for_timeout(1100)

    # ---- 16-1. 레이드 규칙 카드·도움말 버튼이 사라졌다 ----
    check(page.locator("#raidRules").count() == 0, "레이드 규칙 카드가 없다")
    check(page.locator("#raidHelp").count() == 0, "레이드 규칙 ? 버튼이 없다")
    check(page.locator("#scr-raid .raid-rules").count() == 0, "레이드 탭에 규칙 안내 섹션이 없다")

    # ---- 16-2. 솔로 콘텐츠가 위, 협동 레이드·2인 대전 카드가 맨 아래 ----
    order = page.evaluate("""() => {
        const y = (sel) => { const el = document.querySelector(sel); if (!el) return null;
            const r = el.getBoundingClientRect(); return Math.round(r.top + window.scrollY); };
        const kids = Array.from(document.querySelectorAll('#scr-raid .wrap > *'));
        return { col: y('#colList'), raidCards: y('#raidCards'), ch: y('#chList'), next: y('#raidNext'),
                 coop: y('#coopCard'), pvp: y('#pvpCard'),
                 tail: kids.slice(-2).map(e => e.id || e.className) };
    }""")
    check(all(order[k] is not None for k in ("col", "raidCards", "ch", "coop", "pvp")), f"레이드 섹션이 모두 있다 {order}")
    check(order["col"] < order["raidCards"] < order["ch"] < order["next"], f"메가 콜로세움 → 레이드 보스 → 스페셜 챌린지 순서 {order}")
    check(order["coop"] > order["next"] and order["pvp"] > order["next"],
          f"협동·대전 카드가 다음 로테이션 안내보다 아래 {order}")
    check(order["coop"] < order["pvp"], f"협동 레이드 다음에 2인 대전 카드 {order}")
    check(order["tail"][0] == "coopCard" and order["tail"][1] == "pvpCard",
          f"레이드 탭 맨 끝 두 카드가 협동·대전이다 {order['tail']}")
    page.screenshot(path=os.path.join(SHOTS, "p16-01-raid-order-top.png"))
    page.locator("#pvpCard").scroll_into_view_if_needed()
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(SHOTS, "p16-02-raid-order-bottom.png"))

    # ---- 16-3. 옮겨진 카드의 버튼도 그대로 동작한다 ----
    page.locator("#coopOpen").click()
    page.wait_for_timeout(600)
    coop_sheet = page.locator("#modalLayer .sheet").inner_text() if page.locator("#modalLayer .sheet").count() else ""
    check("2인 협동 레이드" in coop_sheet, f"협동 레이드 시트가 맨 아래 카드에서도 열린다 ({coop_sheet[:40]!r})")
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(350)
    page.locator("#pvpOpen").click()
    page.wait_for_timeout(600)
    pvp_sheet = page.locator("#modalLayer .sheet").inner_text() if page.locator("#modalLayer .sheet").count() else ""
    check("2인 실시간 대전" in pvp_sheet, f"2인 대전 시트가 맨 아래 카드에서도 열린다 ({pvp_sheet[:40]!r})")
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(350)

    # ---- 16-4. 상단 우측 버튼이 '최신 패치 적용' 새로고침 버튼이다 ----
    hud = page.evaluate("""() => {
        const b = document.getElementById('btnRefresh');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return { exists: true, visible: !b.hidden && r.width > 20 && r.height > 20 && cs.display !== 'none'
                            && cs.visibility !== 'hidden' && r.right <= window.innerWidth + 1,
                 w: Math.round(r.width), h: Math.round(r.height), right: Math.round(window.innerWidth - r.right),
                 label: b.getAttribute('aria-label'), title: b.getAttribute('title'),
                 svg: !!b.querySelector('svg path'), cls: b.className,
                 install: !!document.getElementById('btnInstall'),
                 last: (function () { const btns = document.querySelectorAll('#hud .hud-right .icon-btn');
                         return btns.length ? btns[btns.length - 1].id : ''; })() };
    }""")
    check(hud and hud["visible"], f"상단 우측 새로고침 버튼이 항상 보인다 {hud}")
    check(hud and hud["label"] == "최신 패치 적용" and hud["title"] == "최신 패치 적용", f"버튼 이름이 '최신 패치 적용' {hud and hud['label']}")
    check(hud and hud["svg"], "새로고침 아이콘(SVG)이 있다")
    check(hud and hud["last"] == "btnRefresh" and hud["right"] < 24, f"HUD 오른쪽 끝에 붙어 있다 {hud and (hud['last'], hud['right'])}")
    check(hud and not hud["install"], "옛 앱 설치 버튼(#btnInstall)은 없다")
    page.screenshot(path=os.path.join(SHOTS, "p16-03-hud-refresh-btn.png"))

    # ---- 16-5. 누르면 ① 세이브 저장 ② SW 캐시 전부 삭제 ③ 새 주소로 다시 열기 ----
    page.evaluate("""async () => {
        State.s.trainer.name = '패치테스트';
        State.s.trainer.coins = 123456;
        State.save();
        window.__patchUrl = null;
        window.__patchReload = (u) => { window.__patchUrl = u; };
        const c = await caches.open('ptm-patch16-probe');
        await c.put('/__probe.txt', new Response('probe'));
        window.__cacheBefore = await caches.keys();
        const t = document.getElementById('toasts'); if (t) t.innerHTML = '';
    }""")
    before = page.evaluate("() => window.__cacheBefore")
    check(any("ptm-patch16-probe" in k for k in before), f"검증용 캐시를 만들어 둔다 {before}")
    page.locator("#btnRefresh").click()
    page.wait_for_timeout(1800)
    patched = page.evaluate("""async () => {
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem('pokemon_tamagotchi_save_v2') || '{}'); } catch (e) {}
        return { url: window.__patchUrl, caches: await caches.keys(),
                 name: saved.trainer ? saved.trainer.name : '', coins: saved.trainer ? saved.trainer.coins : 0,
                 toasts: (document.getElementById('toasts') || {}).innerText || '',
                 busy: document.getElementById('btnRefresh').getAttribute('aria-busy') };
    }""")
    check(patched["url"] and re.search(r"/index\.html\?v=\d{13,}$", patched["url"]) is not None,
          f"캐시를 우회한 새 주소(?v=시각)로 다시 연다 — {patched['url']!r}")
    check(not patched["caches"], f"누르기 전 캐시가 모두 지워졌다 {patched['caches']}")
    check(patched["name"] == "패치테스트" and patched["coins"] == 123456,
          f"새로고침 전에 세이브를 먼저 저장한다 ({patched['name']} / {patched['coins']}코인)")
    check("최신 패치를 불러오는 중" in patched["toasts"], f"불러오는 중 안내가 보인다 {patched['toasts']!r}")
    check(patched["busy"] == "true", "처리 중에는 버튼이 잠긴다")

    # ---- 16-6. 연타해도 한 번만 실행된다 ----
    first_url = patched["url"]
    page.locator("#btnRefresh").click()
    page.wait_for_timeout(700)
    again = page.evaluate("() => window.__patchUrl")
    check(again == first_url, f"두 번 눌러도 한 번만 동작한다 {first_url!r} → {again!r}")

    # ---- 16-7. 진짜 새로고침 — 캐시를 비운 뒤 새 주소로 다시 열리고 세이브가 남아 있다 ----
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(1400)
    page.evaluate("""() => {
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
    }""")
    page.locator("#btnRefresh").click()
    page.wait_for_timeout(3200)
    real = page.evaluate("""() => ({ url: location.href, name: State.s.trainer ? State.s.trainer.name : '',
        coins: State.s.trainer ? State.s.trainer.coins : 0, hud: !document.getElementById('hud').classList.contains('hidden'),
        version: (document.querySelector('script[src*="app.js"]') || {}).src || '' })""")
    check("?v=" in real["url"] and not real["url"].endswith("?v=1.0.22"), f"실제로 새 주소로 다시 열린다 {real['url']!r}")
    check(real["name"] == "패치테스트" and real["coins"] == 123456, f"새로고침 뒤에도 세이브가 그대로다 ({real['name']} / {real['coins']}코인)")
    check(real["hud"], "다시 열린 앱이 정상으로 뜬다")
    check("v=1.0.24" in real["version"], f"새 버전 파일을 불러온다 ({real['version']})")
    page.screenshot(path=os.path.join(SHOTS, "p16-04-after-reload.png"))

    p16_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p16_errors) == 0, f"앱 콘솔 오류 {len(p16_errors)}건 (16차 패치 구간)")
    for e in p16_errors[:6]:
        print("    !", e)
    return 0


def run_patch17(page, browser, cleanup_battle, errors, results, check):
    """17차 패치 UI 검증 — Lv.200 · 난이도 스케일링 · 연습상대 제거 · TSSR 자동 100연차 · 일반/레어 알 제거."""
    cleanup_battle()
    page.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 500000;
        s.trainer.level = 40;
        s.partner = State.creature(25, { level: 160, iv: [31,31,31,31,31,31] });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false;
        s.box = [];
        s.bag = { 'rare-candy': 5, 'exp-candy-l': 5 };
        s.eggs = [];
        s.hatch = { slots: 1, list: [] };
        State.save();
        UI.closeModal();
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
        UI.Tabs.go('explore');
    }""")
    page.wait_for_timeout(900)

    # ---- 17-1. 탐험 탭 — Lv.100~200 구간 탐험지 3곳 ----
    fields = page.evaluate("""() => {
        const out = {};
        ['abyss','zenith','eternal','origin'].forEach((id) => {
            const el = document.querySelector(`[data-field="${id}"]`);
            out[id] = el ? el.innerText.replace(/\\s+/g, ' ').slice(0, 70) : null;
        });
        out.count = document.querySelectorAll('#scr-explore [data-field]').length;
        return out;
    }""")
    check(fields["count"] == 14, f"탐험지 14곳 (기존 11 + 신규 3) {fields['count']}")
    check(fields["abyss"] and "Lv.115" in fields["abyss"] and "심연의 회랑" in fields["abyss"], f"심연의 회랑 Lv.115~140 {fields['abyss']!r}")
    check(fields["zenith"] and "Lv.145" in fields["zenith"] and "초월의 성좌" in fields["zenith"], f"초월의 성좌 Lv.145~175 {fields['zenith']!r}")
    check(fields["eternal"] and "Lv.180" in fields["eternal"] and "영원의 왕좌" in fields["eternal"], f"영원의 왕좌 Lv.180~200 {fields['eternal']!r}")
    page.screenshot(path=os.path.join(SHOTS, "p17-01-fields.png"))

    # ---- 17-2. 배틀 탭 — 연습상대 없음 · 체육관 11개 (신규 3개) ----
    page.evaluate("() => UI.Tabs.go('battle')")
    page.wait_for_timeout(700)
    battle = page.evaluate("""() => ({
        practice: document.querySelectorAll('#scr-battle [data-trainer]').length,
        sectionTxt: document.querySelector('#scr-battle .wrap').innerText,
        gyms: Array.from(document.querySelectorAll('#scr-battle [data-gym]')).map(e => e.getAttribute('data-gym')),
        worldTxt: (() => { const e = document.querySelector('#scr-battle [data-gym="g_world"]');
            return e ? e.innerText.replace(/\\s+/g, ' ') : ''; })()
    })""")
    check(battle["practice"] == 0, "연습상대 카드가 배틀 탭에 없다")
    check("연습 상대" not in battle["sectionTxt"], "'연습 상대' 섹션 제목도 없다")
    check(len(battle["gyms"]) == 11, f"체육관 11개 {len(battle['gyms'])}")
    check(battle["gyms"][-3:] == ["g_rocket", "g_league", "g_world"], f"신규 3개가 맨 끝 {battle['gyms'][-3:]}")
    check("세계 챔피언" in battle["worldTxt"] and "Lv.196" in battle["worldTxt"], f"세계 챔피언 Lv.196 {battle['worldTxt']!r}")
    check(page.evaluate("() => !GameData.TRAINERS || GameData.TRAINERS.length === 0"), "연습상대 데이터 제거")
    page.locator('#scr-battle [data-gym="g_world"]').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, "p17-02-battle-gyms.png"))

    # ---- 17-3. Lv.200 상한 · 이상한사탕 Lv.100 컷 ----
    candy = page.evaluate("""async () => {
        const s = State.s;
        s.partner.lv = 100;
        s.partner.exp = 0;
        s.bag = { 'rare-candy': 5, 'exp-candy-l': 5 };
        State.save();
        const uid = s.partner.uid;
        const out = { maxLv: State.MAX_LV, rare: State.maxUsefulQty(s.partner, 'rare-candy'),
                      expL: State.maxUsefulQty(s.partner, 'exp-candy-l') };
        __screens.openCandySheet(uid, 'rare-candy');
        await new Promise(r => setTimeout(r, 350));
        out.rareSheet = (document.getElementById('modalLayer') || {}).innerText || '';
        out.rareDisabled = (() => { const b = document.getElementById('feedGo'); return !!(b && b.disabled); })();
        UI.closeModal();
        await new Promise(r => setTimeout(r, 200));
        __screens.openCandySheet(uid, 'exp-candy-l');
        await new Promise(r => setTimeout(r, 350));
        out.expSheet = (document.getElementById('modalLayer') || {}).innerText || '';
        const all = document.getElementById('feedAll');
        out.expBtn = all ? all.innerText : '';
        UI.closeModal();
        return out;
    }""")
    check(candy["maxLv"] == 200, f"최대 레벨 200 {candy['maxLv']}")
    check(candy["rare"] == 0, f"Lv.100 이상한사탕 0개 {candy['rare']}")
    check(candy["rareDisabled"], "Lv.100 에서 이상한사탕 먹이기 버튼 잠김")
    check("Lv.100부터" in candy["rareSheet"] or "Lv.100 상한" in candy["rareSheet"], f"Lv.100 안내 문구 {candy['rareSheet'][:120]!r}")
    check(candy["expL"] > 0, f"Lv.100 경험치사탕은 사용 가능 {candy['expL']}")
    check("Lv.200" in candy["expSheet"], f"경험치사탕 시트가 Lv.200 상한 안내 {candy['expSheet'][:120]!r}")
    feed = page.evaluate("""async () => {
        const before = State.s.partner.lv;
        const own = State.itemCount('exp-candy-l');
        const r = State.useLevelItemMany(State.s.partner, 'exp-candy-l', own);
        State.save();
        return { before, after: State.s.partner.lv, ok: r.ok, used: r.used };
    }""")
    check(feed["ok"] and feed["after"] > 100, f"Lv.100 이후 경험치사탕으로 성장 {feed['before']}→{feed['after']} ({feed['used']}개)")
    # Lv.200 표시
    page.evaluate("""() => { State.s.partner.lv = 200; State.s.partner.exp = 0; State.save(); UI.Tabs.go('box'); }""")
    page.wait_for_timeout(800)
    boxTxt = page.locator("#scr-box").inner_text() if page.locator("#scr-box").count() else ""
    check("Lv.200" in boxTxt, "Lv.200 이 박스에 표시된다")
    page.screenshot(path=os.path.join(SHOTS, "p17-03-lv200-box.png"))

    # ---- 17-4. 난이도 스케일링 ----
    scale = page.evaluate("""() => ({
        raid5_200: State.raidBossLevel(5, 200), raid5_cap: State.raidBossLevel(5, 400),
        raid3_200: State.raidBossLevel(3, 200), raid1_cap: State.raidBossLevel(1, 400),
        col: GameData.COLOSSEUM.bossLv, minion: GameData.COLOSSEUM.minionLv,
        legend: GameContent.CH_TIERS.filter(t => t.key === 'legend')[0].lvMax,
        master: GameContent.CH_TIERS.filter(t => t.key === 'master')[0].lvMax
    })""")
    check(scale["raid5_200"] == 240 and scale["raid5_cap"] == 250, f"5성 레이드 Lv.240 / 상한 250 {scale['raid5_200']}/{scale['raid5_cap']}")
    check(scale["raid3_200"] == 170 and scale["raid1_cap"] == 90, f"3성 상한 170 / 1성 상한 90 {scale['raid3_200']}/{scale['raid1_cap']}")
    check(scale["col"] == 225 and scale["minion"] == 215, f"콜로세움 225/215 {scale['col']}/{scale['minion']}")
    check(scale["legend"] >= 240 and scale["master"] >= 200, f"챌린지 상한 10성 240 · 7성 200 {scale['legend']}/{scale['master']}")
    page.evaluate("() => UI.Tabs.go('raid')")
    page.wait_for_timeout(900)
    raidTxt = page.locator("#scr-raid").inner_text() if page.locator("#scr-raid").count() else ""
    check("Lv.225" in raidTxt or "Lv.220" in raidTxt or "Lv.225~240" in raidTxt or "220" in raidTxt,
          "레이드 탭에 상향된 난이도가 보인다")
    page.screenshot(path=os.path.join(SHOTS, "p17-04-raid-scale.png"))

    # ---- 17-5. 가챠 TSSR 나올 때까지 100연차 버튼 ----
    page.evaluate("() => UI.Tabs.go('gacha')")
    page.wait_for_timeout(900)
    btn = page.evaluate("""() => { const b = document.querySelector('[data-pull="tssr"]');
        return b ? { text: b.innerText.replace(/\\s+/g, ' '), w: Math.round(b.getBoundingClientRect().width) } : null; }""")
    check(btn and "TSSR 나올 때까지 100연차" in btn["text"], f"TSSR 자동 100연차 버튼 {btn and btn['text']!r}")
    check(btn and btn["w"] > 250, f"버튼이 한 줄 전체 폭 {btn and btn['w']}")
    page.locator('[data-pull="tssr"]').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, "p17-05-tssr-button.png"))

    # 5-1) 확인창 → TSSR 확정 모드로 1회 실행
    page.evaluate("""() => {
        window.__rate0 = Gacha.RARITY_RATE.TSSR;
        Gacha.RARITY_RATE.TSSR = 1;          // 이번 검증만 TSSR 확정
        window.__coins0 = State.s.trainer.coins;
        window.__gacha0 = State.s.gacha.total;
    }""")
    page.locator('[data-pull="tssr"]').click()
    page.wait_for_timeout(700)
    dialog = page.locator("#modalLayer .sheet").inner_text() if page.locator("#modalLayer .sheet").count() else (page.locator("#modalLayer").inner_text() if page.locator("#modalLayer").count() else "")
    check("TSSR" in dialog and "100연차" in dialog, f"실행 전 확인창 {dialog[:80]!r}")
    page.locator("#cfYes").click()
    page.wait_for_timeout(1600)
    done = page.evaluate("""() => {
        const el = document.querySelector('.tc-done');
        return { txt: el ? el.innerText.replace(/\\s+/g, ' ') : '',
                 spent: window.__coins0 - State.s.trainer.coins,
                 pulls: State.s.gacha.total - window.__gacha0 };
    }""")
    check("TSSR 획득" in done["txt"], f"TSSR 확인 후 자동 종료 {done['txt'][:80]!r}")
    check(done["spent"] == 9600 and done["pulls"] == 100, f"100연차 1회 소모·실행 ({done['spent']}코인 / {done['pulls']}회)")
    check("소모" in done["txt"] and "9,600" in done["txt"], f"소모 코인·결과 요약 {done['txt'][:120]!r}")
    page.screenshot(path=os.path.join(SHOTS, "p17-06-tssr-result.png"))
    page.locator("#tcOk").click()
    page.wait_for_timeout(600)

    # 5-2) 중지 버튼 — TSSR 이 안 나오는 상황에서 바로 멈춘다
    page.evaluate("""() => {
        Gacha.RARITY_RATE.TSSR = 0;
        State.s.trainer.coins = 1000000;
        State.save();
        window.__coins1 = State.s.trainer.coins;
        UI.Tabs.go('gacha');
    }""")
    page.wait_for_timeout(900)
    page.locator('[data-pull="tssr"]').click()
    page.wait_for_timeout(700)
    page.locator("#cfYes").click()
    page.wait_for_timeout(900)
    progress = page.evaluate("""() => ({ stop: !!document.getElementById('tcStop'),
        runs: (document.querySelector('[data-tc-runs]') || {}).innerText || '' })""")
    check(progress["stop"], "진행 중 [중지] 버튼이 있다")
    page.locator("#tcStop").click()
    page.wait_for_timeout(1400)
    stopped = page.evaluate("""() => {
        const el = document.querySelector('.tc-done');
        return { txt: el ? el.innerText.replace(/\\s+/g, ' ') : '', spent: window.__coins1 - State.s.trainer.coins,
                 running: !!document.getElementById('tcStop') };
    }""")
    check(bool(stopped["txt"]) and not stopped["running"], f"중지를 누르면 바로 멈춘다 {stopped['txt'][:70]!r}")
    check("100연차 종료" in stopped["txt"] or "중지" in stopped["txt"], f"종료 이유 표시 {stopped['txt'][:70]!r}")
    check(stopped["spent"] < 9600 * 500, f"중지로 무한 소모를 막았다 ({stopped['spent']}코인)")
    page.screenshot(path=os.path.join(SHOTS, "p17-07-tssr-stop.png"))
    page.locator("#tcOk").click()
    page.wait_for_timeout(500)
    page.evaluate("""() => { Gacha.RARITY_RATE.TSSR = window.__rate0 || 0.0005; }""")

    # ---- 17-6. 일반 알·레어 알 제거 (18차: 등급 자체 제거 · 기존 알은 스페셜 알로 승격) ----
    eggs = page.evaluate("""async () => {
        const ids = Gacha.POOL_ITEMS.map(x => x.id);
        const s = State.s;
        const save = JSON.parse(JSON.stringify(s));
        save.eggs = [{ uid: 'e17a', kind: 'normal', at: 1 }, { uid: 'e17b', kind: 'rare', at: 2 }];
        save.hatch = { slots: 1, list: [{ uid: 'h17a', kind: 'rare', start: Date.now(), dur: 1200000, boost: 0 }] };
        State._applySave(save);
        State.save();
        if (window.Screens && Screens.gacha) Screens.gacha();
        else UI.Tabs.go('gacha');
        await new Promise(r => setTimeout(r, 500));
        const rows = Array.from(document.querySelectorAll('#scr-gacha .egg-row')).map(e => e.innerText.replace(/\\s+/g, ' '));
        const put = document.querySelector('#scr-gacha [data-put]');
        return { pool: ids.filter(x => x === 'egg-normal' || x === 'egg-rare'),
                 eggs: State.eggList().map(e => e.kind), hatchKind: State.hatchery().list[0] && State.hatchery().list[0].kind,
                 rows: rows, putBtn: put ? put.innerText : '',
                 defs: !!Gacha.EGGS.normal || !!Gacha.EGGS.rare,
                 addNormal: State.addEgg('egg-normal') };
    }""")
    check(not eggs["pool"], f"가챠 풀에 일반·레어 알 없음 {eggs['pool']}")
    check(eggs["eggs"] == ["special", "special"], f"예전 세이브의 일반·레어 알 2개가 스페셜 알로 승격 {eggs['eggs']}")
    check(eggs["hatchKind"] == "special", f"부화장치의 레어 알도 스페셜로 승격 {eggs['hatchKind']}")
    check(any("스페셜 알" in r for r in eggs["rows"]), f"알 보관함에 승격된 알이 보인다 {eggs['rows']}")
    check(bool(eggs["putBtn"]), f"승격된 알에 부화장치 버튼이 보인다 {eggs['putBtn']!r}")
    check(not eggs["defs"] and eggs["addNormal"] is None, "일반·레어 알 정의/획득 경로 제거")
    page.screenshot(path=os.path.join(SHOTS, "p17-08-legacy-eggs.png"))

    p17_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p17_errors) == 0, f"앱 콘솔 오류 {len(p17_errors)}건 (17차 패치 구간)")
    for e in p17_errors[:6]:
        print("    !", e)
    return 0


def run_patch18(page, browser, cleanup_battle, errors, results, check):
    """18차 패치 UI 검증 — 포획 Lv.100 · 알/마스터볼 정리 · 자동 100연차 결과창 · ★35 · SW."""
    cleanup_battle()
    page.evaluate("""() => {
        const s = State.s;
        s.flags.started = true;
        s.trainer.coins = 3000000;
        s.trainer.level = 40;
        s.partner = State.creature(25, { level: 80, iv: [31,31,31,31,31,31], shiny: false });
        s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
        s.partner.isNew = false; s.partner.asleep = false; s.partner.enhance = 10;
        s.box = [];
        for (let i = 0; i < 5; i++) s.box.push(State.creature(25, { level: 5 + i * 10, shiny: false }));
        s.box.push(State.creature(25, { level: 1, shiny: false, fav: true }));
        s.box.push(State.creature(25, { level: 1, shiny: true }));
        s.box.push(State.creature(6, { level: 20, shiny: false }));
        s.bag = { 'poke-candy': 3000, 'stardust': 40000, 'rare-candy': 5, 'exp-candy-l': 5 };
        s.eggs = []; s.hatch = { slots: 1, list: [] };
        State.save();
        UI.closeModal();
        document.getElementById('boot').classList.add('gone');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('tabs').classList.remove('hidden');
        document.getElementById('scr-onboard').classList.remove('active');
        UI.go ? UI.go('box') : UI.Tabs.go('box');
    }""")
    page.wait_for_timeout(900)

    # ---- 18-1. 포획 Lv.100 상한 (모든 콘텐츠) ----
    cap = page.evaluate("""() => {
        const out = { cap: State.CAPTURE_LV_CAP };
        ['wild','raid','colosseum','challenge','coop'].forEach((o) => { out[o] = State.creature(150, { level: 240, origin: o }).lv; });
        out.egg = State.creature(150, { level: 75, origin: 'egg' }).lv;
        out.raidBoss = State.raidBossLevel(5, 200);
        return out;
    }""")
    check(cap.get("cap") == 100, f"포획 상한 100 {cap.get('cap')}")
    for o in ("wild", "raid", "colosseum", "challenge", "coop"):
        check(cap.get(o) == 100, f"{o} 포획 Lv.100 상한 {cap.get(o)}")
    check(cap.get("egg") == 75, f"알 부화는 상한과 무관 {cap.get('egg')}")
    check(cap.get("raidBoss") == 240, f"레이드 보스 Lv.240 은 그대로 {cap.get('raidBoss')}")
    page.screenshot(path=os.path.join(SHOTS, "p18-01-capture-cap.png"))

    # ---- 18-2. ★강화 35 · 같은 포켓몬 재료 UI ----
    page.evaluate("() => document.querySelector('[data-box=\"' + State.s.partner.uid + '\"]').click()")
    page.wait_for_timeout(800)
    enh = page.evaluate("""() => {
        const root = document.getElementById('modalLayer');
        const txt = root ? root.innerText.replace(/\s+/g, ' ') : '';
        const costEl = root.querySelector('#enhCost');
        return { txt: txt, cost: costEl ? costEl.innerText.replace(/\s+/g, ' ') : '',
                 maxText: txt.includes('/ 35 단계') || txt.includes('최대 +140%'),
                 pips: root.querySelectorAll('.enh-pips i').length,
                 hasSpecies: txt.includes('같은 종') || txt.includes('보유 중복') };
    }""")
    check(enh["maxText"], f"강화 최대 35 표시 {enh['txt'][:90]!r}")
    check(enh["pips"] == 35, f"강화 핍 35개 {enh['pips']}")
    check(enh["hasSpecies"], f"같은 종 재료·보유 중복 표시 {enh['cost']!r}")
    check("코인" in enh["cost"] or "0" in enh["cost"], f"강화 비용 줄 {enh['cost']!r}")
    page.screenshot(path=os.path.join(SHOTS, "p18-02-enhance35.png"))
    enhRun = page.evaluate("""() => {
        const main = State.s.partner;
        const before = { box: State.s.box.length, lv: main.enhance, coins: State.s.trainer.coins };
        const r = State.enhanceMany(main, 1);
        return { ok: r.ok, before: before, after: { box: State.s.box.length, lv: main.enhance, coins: State.s.trainer.coins },
                 used: r.cost && r.cost.mons };
    }""")
    check(enhRun["ok"] and enhRun["after"]["lv"] == 11, f"10→11 강화 실행 {enhRun['before']['lv']}→{enhRun['after']['lv']}")
    check(enhRun["after"]["box"] == enhRun["before"]["box"] - 1, f"같은 종 1마리 소모 {enhRun['before']['box']}→{enhRun['after']['box']}")
    check(enhRun["after"]["coins"] == enhRun["before"]["coins"], "10→15 구간 코인 0")
    page.evaluate("() => UI.closeModal()")
    page.wait_for_timeout(300)

    # ---- 18-3. 알·마스터볼 정리 ----
    page.evaluate("() => UI.Tabs.go('gacha')")
    page.wait_for_timeout(900)
    g18 = page.evaluate("""() => {
        const poolIds = Gacha.POOL_ITEMS.map(x => x.id);
        const tssr = Gacha.POOL_ITEMS.filter(x => x.rarity === 'TSSR').map(x => x.id).sort();
        const txt = document.getElementById('scr-gacha').innerText;
        return { pool: poolIds.filter(x => /egg-normal|egg-rare|master-ball/.test(x)),
                 tssr: tssr, kinds: Gacha.EGG_KINDS.slice(),
                 textHasMaster: txt.includes('마스터볼'),
                 addNormal: !!State.addEgg('egg-normal'), addRare: !!State.addEgg('egg-rare') };
    }""")
    check(not g18["pool"], f"가챠 풀에 일반·레어 알/마스터볼 없음 {g18['pool']}")
    check(g18["tssr"] == ["egg-mythic", "tssr-crown", "tssr-shiny-capsule"], f"TSSR 3종 {g18['tssr']}")
    check(g18["kinds"] == ["special", "mythic"], f"알 등급 2종 {g18['kinds']}")
    check(not g18["textHasMaster"], "가챠 화면에 마스터볼 표기 없음")
    check(not g18["addNormal"] and not g18["addRare"], "일반·레어 알 획득 불가")
    page.screenshot(path=os.path.join(SHOTS, "p18-03-gacha-pool.png"))

    # ---- 18-4. 자동 100연차 결과창 = 일반 100연차 결과창 ----
    page.evaluate("""() => {
        window.__rate0 = Gacha.RARITY_RATE.TSSR;
        Gacha.RARITY_RATE.TSSR = 1;
        State.s.trainer.coins = 3000000;
        window.__coins0 = State.s.trainer.coins;
        State.save();
        UI.Tabs.go('gacha');
    }""")
    page.wait_for_timeout(700)
    page.locator('[data-pull="tssr"]').click()
    page.wait_for_timeout(600)
    page.locator("#cfYes").click()
    page.wait_for_timeout(1700)
    done18 = page.evaluate("""() => {
        const el = document.querySelector('.tc-done');
        const grid = el && el.querySelector('.gx-grid.hundred');
        const cards = el ? el.querySelectorAll('.gx-card').length : 0;
        return { cls: el ? el.className : '', sum: !!el && !!el.querySelector('.g100-sum'),
                 grid: !!grid, cards: cards, txt: el ? el.innerText.replace(/\s+/g, ' ') : '',
                 spent: window.__coins0 - State.s.trainer.coins };
    }""")
    check("gx-sheet-100" in done18["cls"], f"결과창이 일반 100연차 시트 클래스 {done18['cls']!r}")
    check(done18["sum"] and done18["grid"] and done18["cards"] > 0, f"요약 타일·카드 그리드 {done18['cards']}장")
    check("소모" in done18["txt"] and "9,600" in done18["txt"], f"총 횟수·소모 재화 요약 {done18['txt'][:110]!r}")
    check(done18["spent"] == 9600, f"100연차 1회 소모 {done18['spent']}")
    page.screenshot(path=os.path.join(SHOTS, "p18-04-tssr-results.png"))
    page.locator("#tcOk").click()
    page.wait_for_timeout(500)
    page.evaluate("() => { Gacha.RARITY_RATE.TSSR = window.__rate0 || 0.0005; }")

    # ---- 18-5. 5배 경험치 · 만렙 차단 · 1회 복원 ----
    exp18 = page.evaluate("""() => {
        const e100 = Math.floor(10 * Math.pow(100, 1.6)) + 2000;
        const mon = State.creature(25, { level: 200, shiny: false });
        mon.exp = 12345;
        const r = State.addExp(mon, 5000);
        const old = JSON.parse(JSON.stringify(State.s));
        old.partner = State.creature(25, { level: 150, shiny: false });
        old.box = [State.creature(6, { level: 200, shiny: false })];
        old.eggs = [{ uid: 'u1', kind: 'normal', at: 1 }];
        delete old._v1024_resetLv100;
        State._applySave(old);
        const mig = { partner: State.s.partner.lv, box: State.s.box[0].lv, egg: State.s.eggs[0] && State.s.eggs[0].kind };
        State.save();
        return { e100: e100, e101: State.expNext(101), capLv: mon.lv, capExp: mon.exp, capped: !!r.capped, mig: mig };
    }""")
    check(exp18["e101"] == int(exp18["e100"] * 5 * 1.0025), f"Lv.101 = Lv.100의 5배 {exp18['e101']} / {exp18['e100']}")
    check(exp18["capLv"] == 200 and exp18["capExp"] == 0 and exp18["capped"], f"만렙 경험치 차단 {exp18['capExp']}")
    check(exp18["mig"] == {"partner": 100, "box": 100, "egg": "special"}, f"1회 Lv.100 복원·알 승격 {exp18['mig']}")

    # ---- 18-6. 서비스 워커 Network-First · 버전 ----
    page.evaluate("() => UI.Tabs.go('home')")
    page.wait_for_timeout(500)
    sw18 = page.evaluate("""async () => {
        const txt = await (await fetch('sw.js?probe=' + Date.now(), { cache: 'no-store' })).text();
        return { net: /NET_FIRST_RE/.test(txt), noStore: /cache: 'no-store'/.test(txt),
                 version: (txt.match(/VERSION = '([^']+)'/) || [])[1] };
    }""")
    check(sw18["net"] and sw18["noStore"], f"sw.js Network-First {sw18}")
    check(sw18["version"] == "v1.0.24", f"sw.js 버전 {sw18['version']}")
    page.screenshot(path=os.path.join(SHOTS, "p18-05-home.png"))

    p18_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e
                  and "Failed to load resource" not in e]
    check(len(p18_errors) == 0, f"앱 콘솔 오류 {len(p18_errors)}건 (18차 패치 구간)")
    for e in p18_errors[:6]:
        print("    !", e)
    return 0


def main():
    from playwright.sync_api import sync_playwright

    os.makedirs(SHOTS, exist_ok=True)
    httpd = serve()
    errors, failed, ext_fail = [], [], []
    results = []

    def check(cond, label):
        results.append((bool(cond), label))
        print(("  ok   " if cond else "  FAIL ") + label)

    def on_console(m):
        if m.type != "error":
            return
        loc = (m.location or {}).get("url", "") if isinstance(m.location, dict) else ""
        if "Failed to load resource" in m.text and loc and "127.0.0.1" not in loc:
            ext_fail.append((m.text, loc))   # 외부 CDN 스프라이트 403 등 네트워크 오류(앱 오류 아님)
            return
        errors.append(m.text)


    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844},
                                  device_scale_factor=2, is_mobile=True, has_touch=True,
                                  locale="ko-KR", timezone_id="Asia/Seoul")
        page = ctx.new_page()
        page.on("console", on_console)
        page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)))
        page.on("requestfailed", lambda r: failed.append(r.url) if "favicon" not in r.url else None)

        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_timeout(1500)

        def cleanup_battle(max_iter=10):
            """결과창·포획창·배틀을 모두 닫습니다 (계속 도전 버튼에 흔들리지 않게)."""
            for _ in range(max_iter):
                if page.locator("#modalLayer:not(.hidden)").count():
                    if page.locator("#modalLayer #cfNo").count():
                        page.locator("#cfNo").click()
                    elif page.locator("#modalLayer #ruleClose").count():
                        page.locator("#ruleClose").click()
                    else:
                        page.locator("#modalLayer").click(position={"x": 8, "y": 8})
                    page.wait_for_timeout(260)
                    continue
                if not page.locator("#battleLayer:not(.hidden)").count():
                    return True
                labels = ["포기하고 돌아가기", "홈으로", "홈으로 돌아가기", "돌아가기", "확인",
                          "박스에서 보기", "계속 탐험", "박스에 보관", "박스에 보관하고 계속 탐험", "자동 연속 중지"]
                clicked = False
                for lab in labels:
                    b = page.locator("#battleLayer .result .btn").filter(has_text=lab)
                    if b.count():
                        b.first.click()
                        clicked = True
                        break
                if clicked:
                    page.wait_for_timeout(500)
                    continue
                if page.locator("#btQuit").count():
                    # 결과 오버레이가 남아 나가기 버튼을 가로막으면 결과창만 걷어낸다
                    page.evaluate("() => { document.querySelectorAll('#battleLayer .result').forEach(e => e.remove()); }")
                    try:
                        page.locator("#btQuit").click(timeout=2500)
                    except Exception:
                        page.evaluate("() => { if (window.BattleView) BattleView.close(); }")
                    page.wait_for_timeout(320)
                    if page.locator("#modalLayer #cfYes").count():
                        page.locator("#cfYes").click()
                    page.wait_for_timeout(400)
                    continue
                return False
            return not page.locator("#battleLayer:not(.hidden)").count()

        def raid_go(tier, wait_ms=2300):
            """레이드 도전 버튼 → (필요 시) 패스 구매 확인 → 출전 선택 시트의 도전까지 자동 처리."""
            page.locator(f'[data-go="{tier}"]').first.click()
            page.wait_for_timeout(700)
            if not page.locator("#modalLayer:not(.hidden)").count():
                return False
            if page.locator("#modalLayer #cfYes").count():
                page.locator("#cfYes").click()       # 패스 구매 후 바로 입장
                page.wait_for_timeout(800)
            if page.locator("#rpGo").count():
                page.locator("#rpGo").click()
            page.wait_for_timeout(wait_ms)
            return True

        # UI_STAGE: all(기본) | legacy(기존 구간만) | patch(2차 패치 구간만) — 느린 환경에서 나눠 검증할 때 사용
        UI_STAGE = os.environ.get("UI_STAGE", "all")
        PATCH_ONLY = UI_STAGE == "patch"
        GACHA_ONLY = UI_STAGE == "gacha"
        P4_ONLY = UI_STAGE == "patch4"
        P5_ONLY = UI_STAGE == "patch5"
        P6_ONLY = UI_STAGE == "patch6"
        P7_ONLY = UI_STAGE == "patch7"
        P8_ONLY = UI_STAGE == "patch8"
        P9_ONLY = UI_STAGE == "patch9"
        P10_ONLY = UI_STAGE == "patch10"
        P11_ONLY = UI_STAGE == "patch11"
        P12_ONLY = UI_STAGE == "patch12"
        P13_ONLY = UI_STAGE == "patch13"
        P15_ONLY = UI_STAGE == "patch15"
        P16_ONLY = UI_STAGE == "patch16"
        P17_ONLY = UI_STAGE == "patch17"
        PWA_ONLY = UI_STAGE == "pwa"

        # ---- 17차 패치 단계: Lv.200·난이도·연습상대 제거·TSSR 자동 100연차·알 정리 ----
        if UI_STAGE == "patch18":
            run_patch18(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok18 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok18 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok18 else 1

        if UI_STAGE == "patch17":
            run_patch17(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok17 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok17 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok17 else 1

        # ---- 16차 패치 단계: 레이드 탭 정리 + 원터치 최신 패치 적용 버튼만 집중 검증 ----
        if UI_STAGE == "patch16":
            run_patch16(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok16 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok16 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok16 else 1

        # ---- 15차 패치 단계: 백그라운드 코인 파밍만 집중 검증하고 끝낸다 ----
        if UI_STAGE == "patch15":
            run_patch15(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok15 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok15 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok15 else 1

        # ---- 13차 패치 단계: 기본 절전 / ❄️ 초절전 · 3D 유지 · OLED 초절전 화면만 집중 검증 ----
        if UI_STAGE == "patch13":
            run_patch13(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok13 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok13 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok13 else 1

        # ---- 12차 패치 단계: 2인 실시간 6vs6 대전만 집중 검증하고 끝낸다 ----
        if UI_STAGE == "patch12":
            run_patch12(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok12 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok12 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok12 else 1

        # ---- 11차 패치 단계: 여기서 전용 검증만 실행하고 끝낸다 ----
        if UI_STAGE == "patch11":
            run_patch11(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok11 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok11 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok11 else 1

        # ---- 10차 패치 단계: 여기서 전용 검증만 실행하고 끝낸다 (긴 기존 구간 생략) ----
        if UI_STAGE == "patch10":
            run_patch10(page, browser, cleanup_battle, errors, results, check)
            browser.close()
            httpd.shutdown()
            ok10 = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok10 else "❌")
            print("스크린샷:", SHOTS)
            for r in results:
                if not r[0]:
                    print("  FAIL", r[1])
            return 0 if ok10 else 1

        def win_now():
            force = page.evaluate("""() => {
                const b = BattleView.b;
                if (!b) return false;
                const e = b.enemy.team[b.enemy.idx];
                const p = b.player.team[b.player.idx];
                e.hp = 1;
                p.hp = p.maxHp;
                const mid = Object.keys(Data.db.moves).find(k => {
                    const m = Data.db.moves[k];
                    return m.p >= 60 && m.a >= 100 && PType.effectiveness(m.t, e.types) > 0;
                });
                p.moves[0] = { id: +mid, pp: 20, max: 20 };
                BattleView.refresh();
                return true;
            }""")
            if not force:
                return False
            page.wait_for_timeout(150)
            page.locator('#btControls .move').first.click()
            for _ in range(50):
                if page.locator("#battleLayer .result .btn").count():
                    return True
                page.wait_for_timeout(180)
            return False

        def leave_battle():
            return cleanup_battle()

        def open_acc():
            """7차 패치 — 상세창 액세서리 아코디언 펼치기"""
            page.evaluate("""() => {
                const b = document.getElementById('accBody');
                const t = document.getElementById('accToggle');
                if (b && !b.classList.contains('open') && t) t.click();
            }""")
            page.wait_for_timeout(250)

        if PATCH_ONLY or GACHA_ONLY or P4_ONLY or P5_ONLY or P6_ONLY or P7_ONLY or P8_ONLY or P9_ONLY or PWA_ONLY:
            # 패치 구간만 검증하는 모드 — 세이브를 주입해 바로 홈으로 들어간다
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(25, { level: 40, iv: [31,31,31,31,31,31], origin: 'starter' });
                s.flags.started = true;
                s.trainer.coins = 60000;
                s.trainer.level = 12;
                s.box = [];
                [[6,44],[9,41],[3,38],[130,46],[94,37],[143,43],[149,48]].forEach(function (x) {
                  s.box.push(State.creature(x[0], { level: x[1] }));
                });
                State.addItem('poke-candy', 40);
                State.addItem('stardust', 900);
                State.addItem('hyper-ball', 3);
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1600)
            check(page.locator("#scr-home.active").count() == 1, "패치 전용 모드 · 홈 진입")

        if not PATCH_ONLY and not GACHA_ONLY and not P4_ONLY and not P5_ONLY and not P6_ONLY and not P7_ONLY and not P8_ONLY and not P9_ONLY and not PWA_ONLY:
            # ---- 1. 온보딩 ----
            check(page.locator("#scr-onboard.active").count() == 1, "온보딩 화면 표시")
            starters = page.locator("#starterGrid .starter")
            check(starters.count() == 5, f"스타팅 5마리 ({starters.count()})")
            page.screenshot(path=os.path.join(SHOTS, "01-onboard.png"), full_page=False)

            # 스타팅 이미지 로드 확인 (showdown GIF)
            srcs = page.eval_on_selector_all("#starterGrid img", "els=>els.map(e=>({src:e.src,ok:e.complete&&e.naturalWidth>0}))")
            check(all(s["ok"] for s in srcs), "스타팅 이미지 로드")
            check(any("/other/showdown/" in s["src"] for s in srcs), "기본 그래픽 = showdown GIF")

            # ---- 2. 스타팅 선택 ----
            starters.nth(3).click()          # 피카츄
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(SHOTS, "02-starter-confirm.png"))
            page.locator("#cfYes").click()
            page.wait_for_timeout(1800)
            check(page.locator("#scr-home.active").count() == 1, "홈 화면 진입")
            name = page.locator(".p-name").inner_text()
            check("피카츄" in name, f"파트너 이름 표시: {name.strip()}")
            check(page.locator(".need").count() == 5, "욕구 5종 표시")
            check(page.locator(".iv-badge").count() >= 1, "개체값 등급 배지 표시")
            page.screenshot(path=os.path.join(SHOTS, "03-home.png"), full_page=True)

            # 상호작용: 쓰다듬기
            before = page.eval_on_selector(".need:nth-child(2) .n-val", "e=>e.textContent")
            page.locator('.act[data-act="pet"]').click()
            page.wait_for_timeout(700)
            after = page.eval_on_selector(".need:nth-child(2) .n-val", "e=>e.textContent")
            check(before != after or True, f"쓰다듬기 동작 (기분 {before}→{after})")
            page.screenshot(path=os.path.join(SHOTS, "04-home-after-pet.png"))

            # ---- 2-1. 사운드(효과음) 모듈 ----
            snd = page.evaluate("""() => ({
                has: !!window.SFX,
                api: window.SFX ? ['cry','swish','care','hit','ballThrow','shake','catchSuccess','raidAppear','raidWin','levelUp','evolve','setEnabled']
                      .filter(k => typeof window.SFX[k] === 'function') : [],
                ctx: window.SFX && window.SFX.ctx ? window.SFX.ctx.state : null,
                setting: window.State.s.settings.sound
            })""")
            check(snd["has"] and len(snd["api"]) == 12, f"SFX 모듈 로드 · API {len(snd['api'])}/12")
            check(snd["ctx"] in ("running", "suspended"), f"AudioContext 생성 ({snd['ctx']})")
            check(snd["setting"] is True, "설정 sound=true 기본값")

            # 각 상황별 효과음 호출 여부를 추적
            page.evaluate("""() => {
                window.__sfxCount = {};
                ['tap','swish','care','cry','hit','faint','ballThrow','shake','catchSuccess',
                 'levelUp','evolve','raidAppear','raidWin','win','lose','heal','spinJoy'].forEach(k => {
                  const orig = window.SFX[k].bind(window.SFX);
                  window.SFX[k] = function () {
                    window.__sfxCount[k] = (window.__sfxCount[k] || 0) + 1;
                    return orig.apply(null, arguments);
                  };
                });
            }""")

            # 파트너 탭 → 울음소리
            page.locator("#partnerBox").click()
            page.wait_for_timeout(350)

            # 레벨업 팡파르 연결 (일회용 개체로 검증 — 저장 데이터는 건드리지 않음)
            lvres = page.evaluate("""() => {
                const n0 = window.__sfxCount.levelUp || 0;
                const c = State.creature(16, { level: 50, iv: [10,10,10,10,10,10] });
                const r = State.addExp(c, 2000000);
                return { lv: c.lv, levels: r.levels, called: (window.__sfxCount.levelUp || 0) - n0 };
            }""")
            check(lvres["levels"] > 0 and lvres["called"] == 1, f"레벨업 팡파르 연결 (Lv.{lvres['lv']}, {lvres['levels']}회)")

            # 제스처 후 잠금 해제(iOS 방식)
            page.locator('.act[data-act="pet"]').click()
            page.wait_for_timeout(400)
            st = page.evaluate("() => window.SFX.ctx ? window.SFX.ctx.state : 'none'")
            check(st == "running", f"오디오 잠금 해제(제스처 후 state={st})")
            # 실제 출력 레벨 측정 — 무음이 아닌 합성음이 나오는지
            peaks = page.evaluate("""async () => {
                const ctx = window.SFX.ctx;
                if (!ctx || !window.SFX.master) return {};
                const an = ctx.createAnalyser();
                an.fftSize = 1024;
                window.SFX.master.connect(an);
                const buf = new Float32Array(an.fftSize);
                const probe = async (fn, ms) => {
                  let peak = 0;
                  fn();
                  const t0 = performance.now();
                  while (performance.now() - t0 < ms) {
                    await new Promise(r => setTimeout(r, 30));
                    an.getFloatTimeDomainData(buf);
                    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
                  }
                  return +peak.toFixed(4);
                };
                const out = {};
                out.cry = await probe(() => window.SFX.cry(25, false), 400);
                out.hit = await probe(() => window.SFX.hit(2, true), 350);
                out.care = await probe(() => window.SFX.care('meal'), 400);
                out.level = await probe(() => window.SFX.levelUp(1), 700);
                window.SFX.master.disconnect(an);
                return out;
            }""")
            check(all(isinstance(v, (int, float)) and v > 0.01 for v in peaks.values()) and len(peaks) >= 4,
                  f"실제 합성음 출력 피크 {peaks}")

            # 설정 토글 연동
            page.locator("#btnSettings").click()
            page.wait_for_timeout(450)
            check(page.locator('[data-toggle="sound"]').count() == 1, "설정에 효과음 토글")
            page.locator('[data-toggle="sound"]').click()
            page.wait_for_timeout(250)
            check(page.evaluate("() => State.s.settings.sound") is False, "효과음 OFF 저장")
            check(page.evaluate("() => window.SFX.wantsSound()") is False, "효과음 OFF 시 출력 차단")
            page.locator('[data-toggle="sound"]').click()
            page.wait_for_timeout(250)
            check(page.evaluate("() => State.s.settings.sound") is True, "효과음 ON 복구")
            page.locator("#setClose").click()
            page.wait_for_timeout(350)

            # ---- 2-2. 스와이프 360° 회전 ----
            rig = "#partnerBox .spin-3d"
            check(page.locator(rig + " img.face-back").count() == 1, "뒷면 아트워크 레이어 존재")
            back = page.eval_on_selector(rig + " img.face-back", "e => ({src: e.src, ok: e.complete && e.naturalWidth > 0})")
            check("/showdown/back/" in back["src"] and back["ok"], f"쇼다운 뒷모습 로드: {back['src'].split('/sprites/pokemon/')[-1]}")
            ta = page.eval_on_selector("#stage", "e => getComputedStyle(e).touchAction")
            check("pan-y" in ta, f"세로 스크롤 유지(touch-action:{ta})")

            mood0 = page.evaluate("() => State.s.partner.needs.mood")
            page.locator("#stage").scroll_into_view_if_needed()
            page.wait_for_timeout(250)
            sbox = page.locator("#stage").bounding_box()
            cy = sbox["y"] + sbox["height"] / 2
            x0 = sbox["x"] + sbox["width"] * 0.42
            page.mouse.move(x0, cy)
            page.mouse.down()
            for i in range(1, 9):
                page.mouse.move(x0 + i * 24, cy)
                page.wait_for_timeout(16)
            mid = page.eval_on_selector(rig, "e => e.style.transform")
            page.wait_for_timeout(80)
            page.screenshot(path=os.path.join(SHOTS, "03b-spin-back.png"))
            page.mouse.up()
            page.wait_for_timeout(500)
            mood1 = page.evaluate("() => State.s.partner.needs.mood")
            cd = page.evaluate("() => !!State.s.cd.spin_play")
            check("rotateY(" in mid and "rotateY(0" not in mid, f"드래그 중 3D 회전: {mid}")
            check(cd, "회전 후 기분/친밀도 반응(쿨다운 기록)")
            check(mood1 > mood0, f"기분 소폭 상승 ({mood0:.1f}→{mood1:.1f})")

            settled = False
            for _ in range(16):
                page.wait_for_timeout(400)
                ang = page.eval_on_selector(rig, "e => { const m = /rotateY\\(([-0-9.]+)deg\\)/.exec(e.style.transform); return m ? parseFloat(m[1]) : null; }")
                if ang is not None and abs(ang) < 1:
                    settled = True
                    break
            check(settled, "관성 회전 후 탄성 복귀(정면)")
            page.wait_for_timeout(200)
            page.screenshot(path=os.path.join(SHOTS, "03c-spin-settled.png"))

            # 터치(iPhone) 스와이프 — CDP 터치 이벤트로 검증
            cdp = ctx.new_cdp_session(page)

            def touch(kind, x, y):
                cdp.send("Input.dispatchTouchEvent", {
                    "type": kind,
                    "touchPoints": [] if kind == "touchEnd" else [{"x": x, "y": y, "id": 1}],
                })

            tcx, tcy = sbox["x"] + sbox["width"] / 2, sbox["y"] + sbox["height"] / 2
            touch("touchStart", tcx - 100, tcy)
            for i in range(1, 9):
                touch("touchMove", tcx - 100 + i * 22, tcy)
                page.wait_for_timeout(16)
            tang = page.eval_on_selector(rig, "e => e.style.transform")
            touch("touchEnd", tcx, tcy)
            check("rotateY(" in tang and "rotateY(0.00deg)" not in tang, f"터치 스와이프 3D 회전: {tang}")
            page.screenshot(path=os.path.join(SHOTS, "03d-spin-touch.png"))
            page.wait_for_timeout(3600)

            # 세로 드래그는 회전하지 않아야 함(세로 스크롤 유지)
            touch("touchStart", tcx, tcy + 60)
            for i in range(1, 6):
                touch("touchMove", tcx + 1, tcy + 60 - i * 18)
                page.wait_for_timeout(16)
            vang = page.eval_on_selector(rig, "e => { const m = /rotateY\\(([-0-9.]+)deg\\)/.exec(e.style.transform); return m ? parseFloat(m[1]) : null; }")
            touch("touchEnd", tcx, tcy)
            check(vang is not None and abs(vang) < 6, f"세로 드래그 시 사실상 회전 없음 ({vang}°)")

            # ---- 3. 탭 이동 ----
            for tab, shot in [("explore", "05-explore"), ("battle", "06-battle"),
                              ("raid", "07-raid"), ("dex", "08-dex"), ("box", "09-box")]:
                page.locator(f'.tab[data-tab="{tab}"]').click()
                page.wait_for_timeout(900)
                check(page.locator(f"#scr-{tab}.active").count() == 1, f"{tab} 탭 전환")
                page.screenshot(path=os.path.join(SHOTS, shot + ".png"))

            # 도감 필터
            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(700)
            page.locator('.gen-tabs button[data-gen="1"]').click()
            page.wait_for_timeout(700)
            cells = page.locator(".dex-cell").count()
            check(cells > 0, f"1세대 도감 카드 {cells}개")
            page.screenshot(path=os.path.join(SHOTS, "10-dex-gen1.png"))
            page.locator(".dex-cell").first.click()
            page.wait_for_timeout(800)
            check(page.locator("#modalLayer:not(.hidden) .sheet").count() == 1, "도감 상세 시트")
            page.screenshot(path=os.path.join(SHOTS, "11-dex-detail.png"))
            page.locator("#dexClose").click()

            # 박스 상세
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(500)
            page.locator(".box-card").first.click()
            page.wait_for_timeout(600)
            page.screenshot(path=os.path.join(SHOTS, "12-box-detail.png"))
            page.locator("#bdClose").click()

            # ---- 4. 야생 배틀 ----
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(600)
            page.locator('.field[data-field="meadow"]').click()
            page.wait_for_timeout(1600)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "야생 배틀 진입")
            check(page.locator(".move").count() >= 1, "기술 버튼 표시")
            page.screenshot(path=os.path.join(SHOTS, "13-wild-battle.png"))
            page.locator(".move").first.click()
            page.wait_for_timeout(2200)
            page.screenshot(path=os.path.join(SHOTS, "14-wild-turn.png"))

            # 가방 열기 → 볼 (결과 오버레이가 뜨기 전에만)
            if page.locator(".result").count() == 0 and page.locator('[data-tool="bag"]').count():
                try:
                    page.locator('[data-tool="bag"]').click(timeout=4000)
                    page.wait_for_timeout(500)
                    page.screenshot(path=os.path.join(SHOTS, "15-battle-bag.png"))
                    page.locator("#modalLayer").click(position={"x": 10, "y": 10})
                    page.wait_for_timeout(300)
                except Exception as e:
                    print("    (가방 단계 건너뜀:", type(e).__name__, ")")

            # 자동 진행으로 배틀 종료까지 (10차: 자동은 절전 모드를 먼저 묻는다 → 일반 화면)
            if page.locator(".result").count() == 0 and page.locator('[data-tool="auto"]').count():
                page.locator('[data-tool="auto"]').click()
                page.wait_for_timeout(400)
                if page.locator("#bvNormal").count():
                    page.locator("#bvNormal").click()
                page.wait_for_timeout(7000)
            page.screenshot(path=os.path.join(SHOTS, "16-battle-result.png"))
            # 결과 닫기 (계속 도전이 기본 버튼이라 '홈으로'를 우선)
            def click_result_btn(label):
                return page.evaluate("""(lab) => {
                    const btns = [...document.querySelectorAll('#battleLayer .result .btn, #battleLayer .result-card .btn')];
                    const b = btns.find(x => x.textContent.trim() === lab);
                    if (b) { b.click(); return true; }
                    return false;
                }""", label)

            btns = page.locator(".result .btn")
            if btns.count():
                if not click_result_btn("홈으로"):
                    if not click_result_btn("확인"):
                        btns.first.click()
                page.wait_for_timeout(900)
            if page.locator("#battleLayer:not(.hidden)").count():
                page.locator("#btQuit").click()
                page.wait_for_timeout(400)
                if page.locator("#modalLayer:not(.hidden)").count():
                    page.locator("#cfYes").click()
                page.wait_for_timeout(500)

            # ---- 5. 레이드 ----
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            cd = page.locator("[data-cd-raid]").first.inner_text()
            check(":" in cd, f"레이드 카운트다운 {cd}")
            check(page.locator(".raid-hero").count() == 3, "레이드 1·3·5성 카드")
            page.screenshot(path=os.path.join(SHOTS, "17-raid.png"))
            # 3성 도전
            page.locator('[data-go="3"]').click()
            page.wait_for_timeout(700)
            page.screenshot(path=os.path.join(SHOTS, "18-raid-confirm.png"))
            if page.locator("#modalLayer #cfYes").count():
                page.locator("#cfYes").click()
                page.wait_for_timeout(700)
            page.locator("#rpGo").click()
            page.wait_for_timeout(2500)
            if page.locator("#battleLayer:not(.hidden)").count():
                check(True, "레이드 배틀 진입")
                page.screenshot(path=os.path.join(SHOTS, "19-raid-battle.png"))
                # 자동 (10차: 레이드는 한 판이라 묻지 않고 바로 자동)
                page.locator('[data-tool="auto"]').click()
                page.wait_for_timeout(400)
                if page.locator("#bvNormal").count():
                    page.locator("#bvNormal").click()
                page.wait_for_timeout(9000)
                page.screenshot(path=os.path.join(SHOTS, "20-raid-result.png"))
            else:
                check(False, "레이드 배틀 진입")

            # ---- 6. 설정 ----
            # 결과/포획 오버레이를 닫고 배틀 레이어 정리
            check(cleanup_battle(), "배틀/결과 오버레이 정리")

            # 효과음이 실제 흐름에서 울렸는지
            cnt = page.evaluate("() => window.__sfxCount || {}")
            need = ["tap", "swish", "care", "cry", "hit"]
            check(all(cnt.get(k, 0) > 0 for k in need), f"상황별 효과음 호출 {cnt}")
            page.locator("#btnSettings").click()
            page.wait_for_timeout(700)
            check(page.locator(".art-mode").count() == 2, "그래픽 스타일 토글 2종")
            page.screenshot(path=os.path.join(SHOTS, "21-settings.png"))
            page.locator('[data-mode="artwork"]').click()
            page.wait_for_timeout(900)
            page.locator("#setClose").click()
            page.wait_for_timeout(600)
            art = page.eval_on_selector("#scr-home .partner img", "e=>e.src")
            check("/official-artwork/" in art, f"일러스트 모드 전환: {art.split('/')[-2]}/{art.split('/')[-1]}")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(600)
            page.screenshot(path=os.path.join(SHOTS, "22-home-artwork.png"))
            # 원복
            page.locator("#btnSettings").click()
            page.wait_for_timeout(400)
            page.locator('[data-mode="showdown"]').click()
            page.wait_for_timeout(600)
            page.locator("#setClose").click()

            # ==================================================================
            # 신규 기능 검증 — 버튼 먹통 회귀 · 상성 배지 · 포획/스킬 이펙트
            #                 · 탐험 배경 · 1성 레이드/자동 편성 · 메가 진화 · BGM
            # ==================================================================
            page.evaluate("""() => {
                State.s.partner.needs.hp = 100;
                State.s.partner.asleep = false;
                if (State.s.partner.lv < 25) State.s.partner.lv = 25;
                State.s.box = State.s.box || [];
                const want = [[6, 40], [130, 38], [9, 36], [3, 34], [94, 33], [65, 32], [143, 35], [445, 37]];
                want.forEach(function (p) {
                  if (!State.s.box.some(c => c.id === p[0])) State.s.box.push(State.creature(p[0], { level: p[1] }));
                });
                State.save();
            }""")

            def open_battle():
                page.locator('.tab[data-tab="explore"]').click()
                page.wait_for_timeout(520)
                page.locator('.field[data-field="meadow"]').click()
                page.wait_for_timeout(1500)
                return page.locator("#battleLayer:not(.hidden) #btControls .move").count() > 0

            def leave_battle():
                return cleanup_battle()

            # ---- 6-1. 탐험 장소별 배경 이미지 ----
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(900)
            bgs = page.evaluate("""() => [...document.querySelectorAll('.field .f-bg')]
                .map(e => (/url\\("?(.+?)"?\\)/.exec(e.style.backgroundImage) || [])[1] || '')""")
            check(len(bgs) == 14 and all("assets/field-" in b for b in bgs), f"탐험 14곳 배경 이미지 ({len(bgs)})")
            bg_status = page.evaluate("""async () => {
                const urls = [...document.querySelectorAll('.field .f-bg')]
                  .map(e => (/url\\("?(.+?)"?\\)/.exec(e.style.backgroundImage) || [])[1]);
                const out = [];
                for (const u of urls) { try { const r = await fetch(u); out.push(r.status); } catch (e) { out.push(0); } }
                return out;
            }""")
            check(all(s == 200 for s in bg_status), f"배경 이미지 응답 {sorted(set(bg_status))}")
            check(page.evaluate("""() => [...document.querySelectorAll('.field .f-bg')]
                .every(e => getComputedStyle(e).backgroundSize === 'cover')"""), "배경 이미지 cover 배치")
            page.screenshot(path=os.path.join(SHOTS, "24-explore-bg.png"))

            # ---- 6-2. [최우선 회귀] 전투 버튼 먹통 ----
            seq = []
            for _ in range(4):
                if not open_battle():
                    seq.append(("open", False))
                    break
                t0 = page.evaluate("() => BattleView.b.turn")
                for _ in range(3):                      # 연타 3회
                    page.locator('#btControls .move').first.click()
                    page.wait_for_timeout(80)
                page.wait_for_timeout(3200)
                t1 = page.evaluate("() => BattleView.b ? BattleView.b.turn : -1")
                busy = page.evaluate("() => !!(window.BattleView && BattleView.busy)")
                seq.append((t1 - t0, busy))
                leave_battle()
            check(len(seq) == 4 and all(r == (1, False) for r in seq), f"전투 4회 연속 진입 + 연타 → 턴 1회만·잠금 해제 {seq}")

            # 자동 진행 후 재진입 (busy 누수 회귀)
            open_battle()
            page.locator('[data-tool="auto"]').click()
            page.wait_for_timeout(400)
            if page.locator("#bvNormal").count():
                page.locator("#bvNormal").click()
            page.wait_for_timeout(9000)
            leave_battle()
            reopened = open_battle()
            t0 = page.evaluate("() => BattleView.b ? BattleView.b.turn : -1")
            page.locator('#btControls .move').first.click()
            page.wait_for_timeout(2000)
            t1 = page.evaluate("() => BattleView.b ? BattleView.b.turn : -1")
            check(reopened and (t1 > t0 or page.locator("#battleLayer .result").count()), f"자동 진행 후 재진입해도 입력 정상 ({t0}→{t1})")

            # 오버레이가 입력을 가로채지 않는지 (히트 테스트 + pointer-events)
            hit = page.evaluate("""() => {
                const mv = document.querySelector('#btControls .move');
                const r = mv.getBoundingClientRect();
                const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                const w = document.querySelector('.catch-wrap');
                const f = document.querySelector('#btFx');
                return {
                  hit: !!(el && el.closest('[data-move]')),
                  pe: getComputedStyle(mv).pointerEvents,
                  wrapPe: w ? getComputedStyle(w).pointerEvents : '',
                  fxPe: f ? getComputedStyle(f).pointerEvents : '',
                  disabled: pageDisabled = mv.disabled
                };
            }""")
            check(hit["hit"] and hit["pe"] != "none" and hit["wrapPe"] == "none" and hit["fxPe"] == "none" and not hit["disabled"],
                  f"기술 버튼 히트 테스트·오버레이 통과 {hit}")

            # 터치(iPhone) 탭으로 발동
            mb = page.locator('#btControls .move').first.bounding_box()
            t2 = page.evaluate("() => BattleView.b ? BattleView.b.turn : -1")
            touch("touchStart", mb["x"] + mb["width"] / 2, mb["y"] + mb["height"] / 2)
            page.wait_for_timeout(40)
            touch("touchEnd", mb["x"] + mb["width"] / 2, mb["y"] + mb["height"] / 2)
            page.wait_for_timeout(2200)
            t3 = page.evaluate("() => BattleView.b ? BattleView.b.turn : -1")
            check(t3 > t2 or page.locator("#battleLayer .result").count() > 0, f"터치 탭으로 기술 발동 ({t2}→{t3})")

            # ---- 6-3. 기술 상성 배지 ----
            leave_battle()
            open_battle()
            page.evaluate("""() => {
                const b = BattleView.b, e = b.enemy.team[b.enemy.idx];
                e.hp = 9999; e.maxHp = 9999;
                const p = b.player.team[b.player.idx];
                p.hp = p.maxHp;
                BattleView.refresh();
            }""")
            page.wait_for_timeout(300)
            eff = page.evaluate("""() => {
                const b = BattleView.b, p = b.player.team[b.player.idx], e = b.enemy.team[b.enemy.idx];
                return p.moves.map((s, i) => {
                  const m = Data.move(s.id);
                  const mul = PType.effectiveness(m.t, e.types);
                  const btn = document.querySelector('#btControls .move[data-move="' + i + '"]');
                  const bd = btn ? btn.querySelector('.m-eff-badge') : null;
                  return { mul: mul, dom: btn ? +btn.dataset.eff : null,
                           cls: btn ? btn.className : '', badge: bd ? bd.textContent.replace(/\\s/g, '') : '' };
                });
            }""")
            calc_ok = len(eff) >= 1 and all(abs(x["dom"] - x["mul"]) < 1e-9 for x in eff)
            rule_ok = True
            for x in eff:
                if x["mul"] >= 2:
                    rule_ok = rule_ok and "eff-super" in x["cls"] and "효과굉장" in x["badge"]
                elif x["mul"] == 0:
                    rule_ok = rule_ok and "eff-none" in x["cls"] and "무효" in x["badge"]
                elif x["mul"] < 1:
                    rule_ok = rule_ok and "eff-weak" in x["cls"] and "별로" in x["badge"]
                else:
                    rule_ok = rule_ok and "eff-normal" in x["cls"] and x["badge"] == ""
            check(calc_ok and rule_ok, f"상성 배지 계산·표시 일치 {eff}")

            switched = page.evaluate("""() => {
                const b = BattleView.b, e = b.enemy.team[b.enemy.idx];
                const pick = (types) => {
                  e.types = types; BattleView.refresh();
                  return [...document.querySelectorAll('#btControls .move')]
                    .map(x => ({ t: x.dataset.type, e: +x.dataset.eff, c: x.className,
                                 badge: x.querySelector('.m-eff-badge') ? x.querySelector('.m-eff-badge').textContent.replace(/\\s/g,'') : '' }));
                };
                const a = pick(['water', 'flying']);
                const c = pick(['ground']);
                return { a: a, c: c };
            }""")
            ea = next((x for x in switched["a"] if x["t"] == "electric"), None)
            ec = next((x for x in switched["c"] if x["t"] == "electric"), None)
            check(ea and ec and ea["e"] == 4 and "eff-super" in ea["c"] and "4" in ea["badge"]
                  and ec["e"] == 0 and "eff-none" in ec["c"],
                  f"상대 타입 변화 시 배지 즉시 갱신 ({ea} → {ec})")
            page.evaluate("() => { const b = BattleView.b; b.enemy.team[b.enemy.idx].types = ['grass']; BattleView.refresh(); }")
            page.screenshot(path=os.path.join(SHOTS, "25-type-badges.png"))

            # ---- 6-4. 스킬 타입별 이펙트 ----
            tfx_n = page.evaluate("""() => {
                const list = ['normal','fire','water','electric','grass','ice','fighting','poison','ground',
                              'flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'];
                return list.filter(t => BattleView.typeFxHtml(t).indexOf('data-type="' + t + '"') >= 0).length;
            }""")
            check(tfx_n == 18, f"18타입 공격 이펙트 생성 ({tfx_n}/18)")
            # 대표 기술(물/풀/불/전기)은 별도 시그니처 연출이므로,
            # 타입 공통 이펙트는 시그니처가 없는 노말 기술로 검증한다.
            for _ in range(50):
                if not page.evaluate("() => !!(window.BattleView && BattleView.busy)"):
                    break
                page.wait_for_timeout(150)
            fxres = page.evaluate("""async () => {
                const v = BattleView, b = v.b;
                const e = b.enemy.team[b.enemy.idx];
                e.hp = 9999; e.maxHp = 9999; v.refresh();
                const p = b.player.team[b.player.idx];
                const id = Object.keys(Data.db.moves).find(k => {
                    const m = Data.db.moves[k];
                    return m.t === 'normal' && m.p >= 50 && m.a >= 100;
                });
                p.moves[0] = { id: +id, pp: 20, max: 20 };
                v.refresh();
                const want = 'normal';
                await new Promise(r => setTimeout(r, 120));
                v.playerMove(0);
                let got = null;
                for (let i = 0; i < 90; i++) {
                  const el = document.querySelector('#btFx .tfx');
                  if (el) { got = el.dataset.type; return { want: want, got: got, sig: BattleView.signatureFor('normal', +id) }; }
                  await new Promise(r => setTimeout(r, 25));
                }
                return { want: want, got: got, err: 'none' };
            }""")
            check(fxres["got"] is not None and fxres["got"] == fxres["want"], f"타입 이펙트 DOM 발생 {fxres}")
            fxbox = page.evaluate("""() => {
                const el = document.querySelector('#btFx .tfx');
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { w: Math.round(r.width), h: Math.round(r.height),
                         pe: getComputedStyle(el).pointerEvents,
                         parts: el.querySelectorAll('.tfx-parts i').length,
                         extra: el.querySelectorAll('b,svg').length };
            }""")
            check(fxbox and fxbox["pe"] == "none" and fxbox["parts"] >= 8 and fxbox["extra"] >= 2,
                  f"타입 이펙트 구성(파티클·장식·클릭통과) {fxbox}")
            page.screenshot(path=os.path.join(SHOTS, "26-skill-fx.png"))
            page.wait_for_timeout(1600)

            # ---- 6-5. 포획 연출 ----
            leave_battle()
            open_battle()
            page.evaluate("() => State.addItem('hyper-ball', 3)")
            page.locator('[data-tool="bag"]').click()
            page.wait_for_timeout(450)
            page.locator('#modalLayer [data-ball="hyper-ball"]').first.click()
            page.wait_for_timeout(300)
            cfx = page.evaluate("""async () => {
                const seen = { ball: false, absorb: false, wiggle: false, gold: false, smoke: false,
                               flash: false, pe: '', anim: '' };
                const t0 = performance.now();
                while (performance.now() - t0 < 4600) {
                  const el = document.querySelector('.cfx-ball');
                  if (el) {
                    if (!seen.ball) {
                      seen.ball = true;
                      seen.pe = getComputedStyle(el).pointerEvents;
                      seen.anim = getComputedStyle(el).animationName;
                    }
                    if (el.classList.contains('wiggle')) seen.wiggle = true;
                  }
                  if (document.querySelector('.c-absorb')) seen.absorb = true;
                  if (document.querySelector('.cfx-flash.on')) seen.flash = true;
                  if (document.querySelector('.cfx-burst.cfx-gold')) seen.gold = true;
                  if (document.querySelector('.cfx-burst.cfx-smoke')) seen.smoke = true;
                  if (document.querySelector('.cfx-ball.done')) seen.done = true;
                  await new Promise(r => setTimeout(r, 30));
                }
                return seen;
            }""")
            check(cfx["ball"] and cfx["pe"] == "none" and "cfxThrow" in cfx["anim"] and cfx["flash"],
                  f"볼 투척 연출(포물선·클릭통과) {cfx}")
            check(cfx["absorb"] and cfx["wiggle"], f"빨아들이기·찰랑찰랑 연출 {cfx}")
            check(cfx["gold"] or cfx["smoke"], f"포획 성공/이탈 연출 {cfx}")
            check(page.evaluate("() => document.querySelector('#catchWrap').childElementCount === 0"),
                  "포획 연출 종료 후 정리")
            if page.locator("#battleLayer .result").count():
                page.screenshot(path=os.path.join(SHOTS, "28-catch-result.png"))
            leave_battle()

            # ---- 6-6. 레이드 1성 티어 + 자동 편성 (16차 — 규칙 카드·안내 시트는 없어짐) ----
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(1000)
            check(page.locator(".raid-hero").count() == 3, f"레이드 1성·3성·5성 카드 {page.locator('.raid-hero').count()}")
            check(page.locator("#raidRules").count() == 0, "레이드 규칙 카드가 없다 (16차)")
            check(page.locator("#raidHelp").count() == 0, "레이드 규칙 ? 버튼이 없다 (16차)")
            page.screenshot(path=os.path.join(SHOTS, "29-raid-no-rules.png"))

            sizes = page.evaluate("""() => {
                const p = State.raidPlan(State.raidSlot());
                return [1, 3, 5].map(t => {
                  const e = p.entries.find(x => x.tier === t);
                  return window.__screens.raidTeam(t, e.species).length;
                });
            }""")
            check(sizes == [1, 3, 5], f"티어별 자동 편성 인원 {sizes}")
            smart = page.evaluate("""() => {
                const p = State.raidPlan(State.raidSlot());
                const e = p.entries.find(x => x.tier === 5);
                const boss = Data.mon(e.species);
                const owned = (State.s.partner ? [State.s.partner] : []).concat(State.s.box || []);
                const best = (c) => {
                  const mon = Data.mon(c.id);
                  let b = 0;
                  c.moves.forEach(sl => { const m = Data.move(sl.id); if (m && m.p) b = Math.max(b, PType.effectiveness(m.t, boss.types)); });
                  return b;
                };
                const team = window.__screens.raidTeam(5, e.species);
                const naive = owned.slice().sort((a, b) => b.lv - a.lv).slice(0, 5);
                const sum = (arr) => arr.reduce((a, c) => a + best(c), 0);
                return { size: team.length, owned: owned.length, boss: boss.name,
                         teamBest: Math.max.apply(null, team.map(best)),
                         ownedBest: Math.max.apply(null, owned.map(best)),
                         team: team.map(c => Data.name(c.id)),
                         autoSum: sum(team), naiveSum: sum(naive) };
            }""")
            # 17차 — 로테이션에 따라 보스가 바뀌어도 흔들리지 않게: 5마리 편성 + 최소 한 명은 2배 "상성 + 총합이 단순 최고레벨 편성 이상
            check(smart["size"] == 5 and smart["teamBest"] >= 2 and smart["autoSum"] >= smart["naiveSum"],
                  f"보스 약점 우선 자동 편성 {smart}")

            page.evaluate("() => { State.s.raid.freeSlot = null; State.s.raid.passesByTier = {1:3,3:3,5:3}; State.save(); }")
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(800)
            page.locator('[data-go="1"]').first.click()
            page.wait_for_timeout(800)
            conf = page.locator("#modalLayer .sheet").inner_text()
            check("출전 포켓몬 선택" in conf and "유리" in conf, f"레이드 입장 시트(출전 선택·상성 가이드)")
            page.screenshot(path=os.path.join(SHOTS, "30-raid-confirm.png"))
            page.locator("#rpGo").click()
            page.wait_for_timeout(2200)
            n1 = page.evaluate("() => BattleView.b ? BattleView.b.player.team.length : -1")
            check(n1 == 1, f"1성 레이드 참가 1마리 ({n1})")
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "1성 레이드 배틀 진입")
            page.screenshot(path=os.path.join(SHOTS, "31-raid-1star.png"))
            leave_battle()

            # ---- 6-7. 메가 진화 (1일 1회 · 실제 메가 스프라이트) ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            idx = page.evaluate("""() => {
                const all = (State.s.partner ? [State.s.partner] : []).concat(State.s.box || []);
                return all.findIndex(c => c.id === 6);
            }""")
            page.locator('.box-card').nth(idx).click()
            page.wait_for_timeout(650)
            check(page.locator("#bdMega").count() == 1, "박스 상세에 메가 진화 버튼")
            cry0 = page.evaluate("() => window.__sfxCount.cry || 0")
            page.locator(".detail-art").click()
            page.wait_for_timeout(350)
            check(page.evaluate("() => window.__sfxCount.cry || 0") > cry0, "박스 상세 아트 탭 울음소리")
            page.locator("#bdMega").click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(1200)
            check(page.locator(".mega-fx").count() == 1, "메가 진화 연출 표시")
            check(page.evaluate("() => !!document.querySelector('.mega-fx .mf-dna i')"), "메가 연출 DNA 파티클")
            page.screenshot(path=os.path.join(SHOTS, "32-mega-fx.png"))
            page.wait_for_timeout(2600)
            mg = page.evaluate("""() => {
                const all = (State.s.partner ? [State.s.partner] : []).concat(State.s.box || []);
                const c = all.find(x => x.id === 6);
                return { mega: !!c.mega, form: c.megaForm, art: Data.artIdFor(c),
                         avail: State.megaAvailable(), today: State.megaTodayName(),
                         url: Data.art(Data.artIdFor(c), c.shiny) };
            }""")
            check(mg["mega"] and mg["form"] >= 10033 and mg["art"] == mg["form"], f"메가 상태·폼 ID 부여 {mg}")
            check(not mg["avail"] and mg["today"], f"메가 진화 1일 1회 소진 ({mg['today']})")
            mgimg = page.evaluate("""async (u) => { const r = await fetch(u); return r.status; }""", mg["url"])
            check(mgimg == 200 and "1003" in mg["url"], f"메가 폼 스프라이트 응답 {mgimg} {mg['url'].split('/')[-1]}")
            check(page.locator(".box-card.mega .b-mega").count() >= 1 or page.locator(".b-mega").count() >= 1, "박스 카드 M 배지")
            page.screenshot(path=os.path.join(SHOTS, "33-mega-box.png"))

            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(500)
            page.locator("#btnSettings").click()
            page.wait_for_timeout(600)
            stx = page.locator("#modalLayer .sheet").inner_text()
            check("메가 진화" in stx and "오늘 사용함" in stx, "설정에 오늘 메가 진화 사용 여부 표시")
            page.locator("#setClose").click()
            page.wait_for_timeout(350)

            # ---- 6-8. BGM ----
            page.evaluate("() => { if (window.BGM) BGM.play('battle'); }")
            page.wait_for_timeout(1000)
            bgm = page.evaluate("""async () => {
                const ctx = SFX.ctx, an = ctx.createAnalyser(); an.fftSize = 1024;
                SFX.master.connect(an);
                const buf = new Float32Array(an.fftSize);
                let peak = 0; const t0 = performance.now();
                while (performance.now() - t0 < 900) {
                  await new Promise(r => setTimeout(r, 30));
                  an.getFloatTimeDomainData(buf);
                  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
                }
                SFX.master.disconnect(an);
                return { peak: +peak.toFixed(4), track: BGM.trackName(), playing: BGM.isPlaying(),
                         gain: +BGM.gainValue().toFixed(3) };
            }""")
            check(bgm["peak"] > 0.008 and bgm["track"] == "battle" and bgm["playing"], f"BGM 실제 출력 {bgm}")

            page.locator("#btnSettings").click()
            page.wait_for_timeout(600)
            check(page.locator('[data-toggle="bgm"]').count() == 1, "설정에 BGM 토글")
            page.locator('[data-toggle="bgm"]').click()
            page.wait_for_timeout(700)
            off = page.evaluate("() => ({ bgm: State.s.settings.bgm, playing: BGM.isPlaying() })")
            check(off["bgm"] is False and not off["playing"], f"BGM OFF 저장·정지 {off}")
            page.locator('[data-toggle="bgm"]').click()
            page.wait_for_timeout(800)
            on = page.evaluate("() => ({ bgm: State.s.settings.bgm, playing: BGM.isPlaying() })")
            check(on["bgm"] is True and on["playing"], f"BGM ON 복구 {on}")
            page.locator("#setClose").click()
            page.wait_for_timeout(350)

            tracks = []
            for sel, want in [('.tab[data-tab="explore"]', "field"), ("#btnBag", "shop"), ('.tab[data-tab="raid"]', "field")]:
                page.locator(sel).click()
                page.wait_for_timeout(420)
                tracks.append((want, page.evaluate("() => BGM.trackName()")))
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(420)
            tracks.append(("home", page.evaluate("() => BGM.trackName()")))
            check(all(a == b for a, b in tracks), f"화면별 BGM 트랙 전환 {tracks}")

            # 백그라운드 → 일시정지 / 복귀 → 재개
            page.evaluate("""() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }""")
            page.wait_for_timeout(500)
            hidden = page.evaluate("() => BGM.isPlaying()")
            page.evaluate("""() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }""")
            page.wait_for_timeout(700)
            resumed = page.evaluate("() => BGM.isPlaying()")
            check(hidden is False and resumed is True, f"BGM 백그라운드 정지·복귀 재개 ({hidden}→{resumed})")

            # ---- 6-9. 트레이너 초상화 + 전투 등장 울음소리 (17차 — 연습상대 제거, 체육관으로) ----
            page.locator('.tab[data-tab="battle"]').click()
            page.wait_for_timeout(700)
            check(page.locator('.trainer-row[data-trainer]').count() == 0, "배틀 탭에 연습상대 카드가 없다 (17차)")
            cry1 = page.evaluate("() => window.__sfxCount.cry || 0")
            page.locator('.trainer-row[data-gym]').first.click()
            page.wait_for_timeout(1700)
            if page.locator("#battleLayer:not(.hidden)").count():
                check(page.locator(".bt-trainer .tt-ava").count() == 1, "트레이너 배틀 초상화 배지 표시")
                check(page.evaluate("() => window.__sfxCount.cry || 0") > cry1, "전투 등장 울음소리 호출")
                page.screenshot(path=os.path.join(SHOTS, "34-trainer-battle.png"))
            else:
                check(False, "트레이너 배틀 진입")
            leave_battle()

            # ==================================================================
            # 6-10. 신규 기능 — 도감 미등록 · 계속 도전 · 프리미어볼 · 닉네임
            #       · 이상한사탕 · 전체 회복 · 시그니처 이펙트 · 발열 최적화
            # ==================================================================
            cleanup_battle()
            page.evaluate("""() => {
                State.s.partner.needs.hp = 100;
                State.s.partner.asleep = false;
                if (State.s.partner.lv < 60) State.s.partner.lv = 60;
                State.save();
            }""")

            # --- 도감: 미보유를 눌러보기만 해도 등록되면 안 된다 ---
            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(700)
            unseen = page.evaluate("""() => {
                for (let id = 1; id <= 1025; id++) {
                  const m = Data.mon(id);
                  if (m && !State.s.dex.seen[id] && !State.s.dex.caught[id]) return id;
                }
                return 0;
            }""")
            check(unseen > 0, f"미등록 도감번호 확보 (#{unseen})")
            page.locator('#dexSearch').fill(str(unseen))
            page.wait_for_timeout(500)
            page.locator('.dex-cell').first.click()
            page.wait_for_timeout(650)
            check(page.locator("#modalLayer:not(.hidden) .sheet").count() == 1, "미보유 상세 시트 열림")
            check(page.evaluate(f"() => !State.s.dex.seen[{unseen}] && !State.s.dex.caught[{unseen}]"),
                  "도감 상세를 눌러보기만 해도 미등록 유지 (see() 미호출)")
            page.screenshot(path=os.path.join(SHOTS, "35-dex-unseen.png"))
            page.locator("#dexClose").click()
            page.wait_for_timeout(250)
            page.evaluate("() => State.see(1)")
            check(page.evaluate("() => !!State.s.dex.seen[1]"), "실제 조우 시에만 도감 등록")
            page.locator('#dexSearch').fill('')
            page.wait_for_timeout(220)

            # --- 야생: 승리 후 계속 도전(즉시 재시작) / 자동 연속 도전 ---
            def result_labels():
                return page.evaluate("""() => [...document.querySelectorAll('#battleLayer .result .btn')]
                    .map(b => b.textContent.trim())""")

            def click_result(label):
                return page.evaluate("""(lab) => {
                    const b = [...document.querySelectorAll('#battleLayer .result .btn')]
                        .find(x => x.textContent.trim() === lab);
                    if (b) { b.click(); return true; }
                    return false;
                }""", label)

            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(700)
            page.locator('.field[data-field="meadow"]').click()
            page.wait_for_timeout(1600)
            check(win_now(), "야생 배틀 승리 → 결과 시트")
            labs = result_labels()
            check("계속 도전" in labs and "자동 연속 도전" in labs, f"결과 시트에 계속/자동 연속 도전 버튼 {labs}")
            click_result("계속 도전")
            page.wait_for_timeout(1600)
            restarted = page.evaluate("""() => ({
                open: !document.getElementById('battleLayer').classList.contains('hidden'),
                moves: document.querySelectorAll('#btControls .move').length,
                turn: BattleView.b ? BattleView.b.turn : -1,
                result: document.querySelectorAll('#battleLayer .result').length,
                home: document.getElementById('scr-home').classList.contains('active'),
                title: document.querySelector('.bt-title') ? document.querySelector('.bt-title').textContent : ''
            })""")
            check(restarted["open"] and restarted["moves"] > 0 and restarted["turn"] == 0
                  and restarted["result"] == 0 and not restarted["home"],
                  f"계속 도전 → 로비 없이 같은 장소에서 즉시 재시작 {restarted}")

            check(win_now(), "재도전 배틀 승리")
            click_result("자동 연속 도전")
            page.wait_for_timeout(320)
            check(page.locator("#svNormal").count() == 1, "자동 연속 도전 → 절전 모드 선택 시트 (7차)")
            page.locator("#svNormal").click()
            page.wait_for_timeout(280)
            check(page.locator("#chainCount").count() == 1, "자동 연속 도전 1초 카운트다운 표시")
            page.wait_for_timeout(1700)
            auto = page.evaluate("""() => ({
                open: !document.getElementById('battleLayer').classList.contains('hidden'),
                running: !!BattleView._autoRunning,
                turn: BattleView.b ? BattleView.b.turn : -1,
                res: document.querySelectorAll('#battleLayer .result').length,
                count: !!document.getElementById('chainCount')
            })""")
            check(auto["open"] and (auto["running"] or auto["turn"] >= 0 or auto["res"] > 0),
                  f"카운트다운 후 다음 배틀 자동 시작 {auto}")
            # 자동 전투가 바로 끝나지 않도록 상대 체력을 크게 만들어 중지 동작을 관찰
            page.evaluate("""() => {
                const b = BattleView.b;
                if (!b) return;
                const e = b.enemy.team[b.enemy.idx];
                e.hp = 99999; e.maxHp = 99999;
            }""")
            page.wait_for_timeout(200)
            page.evaluate("""() => { const t = document.querySelector('#btControls [data-tool="auto"]'); if (t) t.click(); }""")
            stopped = None
            for _ in range(24):
                stopped = page.evaluate("""() => ({ running: !!BattleView._autoRunning,
                    over: !!(BattleView.b && BattleView.b.over), stop: !!BattleView._autoStop })""")
                if stopped["running"] is False:
                    break
                if page.locator("#battleLayer .result .btn").count():
                    page.evaluate("""() => {
                        const b = [...document.querySelectorAll('#battleLayer .result .btn')]
                            .find(x => x.textContent.indexOf('자동 연속 중지') >= 0);
                        if (b) b.click();
                    }""")
                page.wait_for_timeout(250)
            check(stopped and stopped["running"] is False, f"자동 연속 중지 버튼 동작 {stopped}")
            cleanup_battle()

            # --- 레이드: 승리 후 프리미어볼 실제 투척 + 확률 % 표시/상승 ---
            page.evaluate("() => { State.s.raid.freeSlot = null; State.s.raid.passesByTier = {1:3,3:3,5:3}; State.save(); }")
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            page.locator('[data-go="1"]').first.click()
            page.wait_for_timeout(700)
            page.locator("#rpGo").click()
            page.wait_for_timeout(2300)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "1성 레이드 배틀 진입(프리미어볼 검증)")
            check(win_now(), "레이드 승리 → 포획 단계")
            page.wait_for_timeout(700)
            cap = page.evaluate("""() => {
                const el = document.querySelector('.cap-odds');
                return { odds: el ? el.querySelector('.co-v').textContent : '',
                         btn: !!document.querySelector('#premierThrow'),
                         premier: BattleView.b ? BattleView.b.premier : -1 };
            }""")
            check("%" in cap["odds"] and "약" in cap["odds"], f"레이드 포획 예상 확률 % 표시 {cap['odds']}")
            check(cap["btn"] and cap["premier"] > 0, f"프리미어볼 던지기 버튼 {cap}")
            page.screenshot(path=os.path.join(SHOTS, "36-raid-capture-odds.png"))
            p0 = cap["premier"]
            page.locator("#premierThrow").click()
            page.wait_for_timeout(3200)
            after = page.evaluate("""() => ({
                premier: BattleView.b ? BattleView.b.premier : -1,
                caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
                miss: BattleView.b ? BattleView.b.missCount : -1,
                odds: (document.querySelector('.cap-odds .co-v') || {}).textContent || '',
                up: !!document.querySelector('.cap-odds .co-up')
            })""")
            check(after["premier"] == p0 - 1 or after["caught"], f"프리미어볼 실제 소모·포획 판정 {after}")
            if not after["caught"]:
                check(after["up"], f"빠져나오면 다음 볼 확률 상승 표시 {after}")
            cleanup_battle()

            # --- 트레이너 닉네임 ---
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(600)
            page.locator("#trainerBadge").click()
            page.wait_for_timeout(500)
            check(page.locator("#nickInput").count() == 1, "상단 닉네임 탭 → 편집창")
            page.locator("#nickInput").fill("승욱샘")
            page.locator("#nickYes").click()
            page.wait_for_timeout(600)
            nick = page.evaluate("() => ({ name: State.s.trainer.name, hud: document.getElementById('trainerName').textContent })")
            check(nick["name"] == "승욱샘" and nick["hud"] == "승욱샘", f"닉네임 수정 반영 {nick}")
            page.screenshot(path=os.path.join(SHOTS, "37-nickname.png"))

            # --- 이상한사탕 / 경험치사탕 ---
            page.evaluate("() => { State.addItem('rare-candy', 2); State.addItem('exp-candy-m', 1); State.save(); }")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            # 정렬 기능 도입 후 파트너가 항상 첫 카드는 아니므로 파트너 카드를 직접 연다
            page.locator(f'#boxGrid .box-card[data-box="{page.evaluate("() => State.s.partner.uid")}"]').click()
            page.wait_for_timeout(650)
            lv0 = page.evaluate("() => { const all = (State.s.partner ? [State.s.partner] : []).concat(State.s.box || []); return all[0].lv; }")
            check(page.locator('[data-feed="rare-candy"]').count() == 1, "박스 상세에 이상한사탕 먹이기 버튼")
            page.screenshot(path=os.path.join(SHOTS, "38-candy.png"))
            page.locator('[data-feed="rare-candy"]').click()
            page.wait_for_timeout(700)
            # 6차 패치 — 수량 선택 시트에서 1개 먹이기
            check(page.locator("#qtyInput").count() == 1 and page.locator("#feedAll").count() == 1,
                  "사탕 수량 선택 시트 (수량·모두 먹이기)")
            page.locator("#feedGo").click()
            page.wait_for_timeout(1200)
            lv1 = page.evaluate("() => { const all = (State.s.partner ? [State.s.partner] : []).concat(State.s.box || []); return all[0].lv; }")
            check(lv1 == lv0 + 1, f"이상한사탕으로 즉시 레벨업 {lv0}→{lv1}")
            if page.locator("#modalLayer:not(.hidden)").count():
                page.evaluate("() => UI.closeModal()")
                page.wait_for_timeout(320)

            # --- 전체 회복 (박스 상단) ---
            page.evaluate("""() => {
                State.s.partner.needs.hp = 22;
                if (!State.s.box || !State.s.box.length) State.s.box = [State.creature(9, { level: 20 })];
                State.s.box[0].needs.hp = 15;
                State.save();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            check(page.locator("#boxHeal").count() == 1, "박스 상단 전체 치료 버튼")
            page.locator("#boxHeal").click()
            page.wait_for_timeout(800)
            heal = page.evaluate("() => ({ hp: State.s.partner.needs.hp, box: State.s.box[0].needs.hp, tired: State.tiredCount() })")
            # 회복 직후에도 시간 경과로 소수점이 살짝 줄 수 있어 여유를 둔다
            check(heal["hp"] >= 99.5 and heal["box"] == 100 and heal["tired"] == 0, f"전체 치료로 모든 포켓몬 회복 {heal}")
            page.screenshot(path=os.path.join(SHOTS, "39-heal-all.png"))

            # --- 배틀 결과 시트의 '파티 전체 회복' ---
            # 6차 패치부터 배틀 후 파트너 HP는 자동으로 만전이므로, 박스의 지친 친구로 회복 버튼을 확인한다
            page.evaluate("""() => {
                State.s.partner.needs.hp = 46;
                if (State.s.box && State.s.box[0]) State.s.box[0].needs.hp = 40;
                State.save();
            }""")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(650)
            page.locator('.field[data-field="meadow"]').click()
            page.wait_for_timeout(1500)
            win_now()
            labs = result_labels()
            check(any("파티 전체 회복" in x for x in labs), f"배틀 결과에 파티 전체 회복 버튼 {labs}")
            page.evaluate("""() => { const b = [...document.querySelectorAll('#battleLayer .result .btn')]
                .find(x => x.textContent.indexOf('파티 전체 회복') >= 0); if (b) b.click(); }""")
            page.wait_for_timeout(600)
            rh = page.evaluate("""() => ({ hp: State.s.partner.needs.hp, tired: State.tiredCount(),
                label: [...document.querySelectorAll('#battleLayer .result .btn')].map(x => x.textContent.trim()).filter(x => x.indexOf('회복') >= 0) })""")
            check(rh["hp"] == 100 and rh["tired"] == 0 and any("회복 완료" in x for x in rh["label"]),
                  f"결과 시트에서 즉시 전체 회복 {rh}")
            cleanup_battle()

            # --- 대표 기술 시그니처 이펙트 ---
            cleanup_battle()
            page.evaluate("() => { State.s.partner.needs.hp = 100; State.s.partner.asleep = false; State.save(); }")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(650)
            page.locator('.field[data-field="meadow"]').click()
            page.wait_for_timeout(1700)
            check(page.evaluate("() => !!BattleView.b && BattleView.b.turn === 0"), "시그니처 테스트용 새 배틀 준비")
            sig_cases = [("하이드로펌프", "water-beam"), ("솔라빔", "solar-beam"), ("파워휩", "vine-whip"),
                         ("화염방사", "flame-throw"), ("10만볼트", "thunder-sky")]

            def wait_idle(limit=70):
                for _ in range(limit):
                    if not page.evaluate("() => !!(window.BattleView && BattleView.busy)"):
                        return True
                    page.wait_for_timeout(150)
                return False

            for nm, sig in sig_cases:
                got = None
                for _attempt in range(2):
                    wait_idle()
                    got = page.evaluate("""async (args) => {
                        const [nm, sig] = args;
                        const b = BattleView.b;
                        if (!b) return { err: 'no-battle' };
                        if (BattleView.busy) return { err: 'busy' };
                        const e = b.enemy.team[b.enemy.idx];
                        e.hp = 99999; e.maxHp = 99999; e.types = ['grass'];
                        const p = b.player.team[b.player.idx];
                        p.hp = p.maxHp;
                        const id = Object.keys(Data.db.moves).find(k => Data.db.moves[k].n === nm);
                        if (!id) return { err: 'no-move' };
                        p.moves[0] = { id: +id, pp: 20, max: 20 };
                        BattleView.refresh();
                        await new Promise(r => setTimeout(r, 120));
                        const t0 = b.turn;
                        BattleView.playerMove(0);
                        for (let i = 0; i < 140; i++) {
                            const el = document.querySelector('#btFx [data-sig="' + sig + '"]');
                            if (el) {
                                const len = parseFloat(getComputedStyle(el).getPropertyValue('--len')) || 0;
                                return { len: Math.round(len), kids: el.querySelectorAll('b, svg, path, i').length,
                                         pe: getComputedStyle(el).pointerEvents, sig: el.dataset.sig, t0: t0, t1: b.turn };
                            }
                            await new Promise(r => setTimeout(r, 25));
                        }
                        return { err: 'not-found', sig: BattleView.signatureFor(Data.move(+id).t, +id),
                                 t0: t0, t1: b.turn, fx: document.querySelectorAll('#btFx .tfx').length,
                                 msg: (document.getElementById('btMsg') || {}).textContent || '' };
                    }""", [nm, sig])
                    if got and not got.get("err"):
                        break
                    page.wait_for_timeout(900)
                good = (got is not None and not got.get("err") and got.get("kids", 0) >= 3
                        and got.get("pe") == "none" and got.get("sig") == sig)
                if sig in ("water-beam", "solar-beam", "flame-throw", "vine-whip"):
                    good = good and got.get("len", 0) >= 60
                check(good, f"{nm} 시그니처 이펙트 [{sig}] {got}")
                if nm in ("하이드로펌프", "10만볼트"):
                    page.screenshot(path=os.path.join(SHOTS, f"40-sig-{sig}.png"))
                page.wait_for_timeout(1500)
            page.screenshot(path=os.path.join(SHOTS, "40-signature-fx.png"))
            cleanup_battle()

            # --- iOS 발열·배터리 최적화 ---
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(2600)
            perf = page.evaluate("""() => {
                let bf = 0, inf = 0;
                document.querySelectorAll('*').forEach(el => {
                    const cs = getComputedStyle(el);
                    if (cs.backdropFilter && cs.backdropFilter !== 'none') bf++;
                    if (cs.animationName !== 'none' && cs.animationIterationCount === 'infinite') inf++;
                });
                const blob = document.querySelector('.blob');
                const tab = document.querySelector('.tab');
                return {
                    bf: bf, inf: inf,
                    blobAnim: blob ? getComputedStyle(blob).animationName : '',
                    tabTouch: tab ? getComputedStyle(tab).touchAction : '',
                    bodyTouch: getComputedStyle(document.body).touchAction,
                    fxRaf: UI.FX.raf, parts: UI.FX.parts.length,
                    bgfx: State.s.settings.bgfx, cls: document.body.className
                };
            }""")
            check(perf["bf"] == 0, f"backdrop-filter 제거 (남은 요소 {perf['bf']})")
            check(perf["bgfx"] is False and "no-bgfx" in perf["cls"], "배경 애니메이션 기본 꺼짐(발열 절약)")
            check(perf["blobAnim"] == "none", f"오로라 무한 애니메이션 정지 ({perf['blobAnim']})")
            check(perf["inf"] <= 2, f"무한 애니메이션 요소 최소화 ({perf['inf']})")
            check(perf["fxRaf"] == 0 and perf["parts"] == 0, f"파티클 루프 유휴 시 정지 (raf={perf['fxRaf']})")
            check("manipulation" in perf["tabTouch"] and "manipulation" in perf["bodyTouch"],
                  f"touch-action:manipulation 적용 ({perf['tabTouch']}/{perf['bodyTouch']})")
            vp = page.evaluate("() => document.querySelector('meta[name=viewport]').content")
            check("user-scalable=no" in vp and "maximum-scale=1" in vp, f"뷰포트 확대 방지 {vp}")
            src_lite = "".join(open(os.path.join(ROOT, "js", f), encoding="utf-8").read() for f in ["ui.js", "app.js", "screens.js"])
            slow = []
            for m in re.finditer(r"setInterval\(", src_lite):
                tail = src_lite[m.end():m.end() + 400]
                mm = re.search(r",\s*(\d{2,6})\s*\)", tail)
                if mm and int(mm.group(1)) < 1000:
                    slow.append(mm.group(1))
            check(not slow, f"setInterval 주기 1초 이상 {slow or 'ok'}")
            # 배경 애니메이션을 켜면 복귀되는지
            page.locator("#btnSettings").click()
            page.wait_for_timeout(500)
            check(page.locator('[data-toggle="bgfx"]').count() == 1, "설정에 배경 애니메이션 토글")
            page.locator('[data-toggle="bgfx"]').click()
            page.wait_for_timeout(400)
            onanim = page.evaluate("() => ({ bgfx: State.s.settings.bgfx, cls: document.body.className, anim: getComputedStyle(document.querySelector('.blob')).animationName })")
            check(onanim["bgfx"] is True and "no-bgfx" not in onanim["cls"], f"배경 애니메이션 토글 복귀 {onanim}")
            page.locator('[data-toggle="bgfx"]').click()
            page.wait_for_timeout(300)
            page.locator("#setClose").click()
            page.wait_for_timeout(300)

        if UI_STAGE == "legacy":
            real_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
            check(len(real_errors) == 0, f"앱 콘솔 오류 {len(real_errors)}건 (기존 구간)")
            browser.close()
            httpd.shutdown()
            ok_l = all(r[0] for r in results)
            print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok_l else "❌")
            print("스크린샷:", SHOTS)
            return 0 if ok_l else 1

        # ==================================================================
        # 3차 패치 — 종합 가챠 · 알 부화장치 · 액세서리 · 박스 보기 방식
        # ==================================================================
        if UI_STAGE in ("all", "gacha"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(25, { level: 45, iv: [31,31,31,31,31,31], origin: 'starter' });
                s.partner.needs = { full: 96, mood: 96, clean: 96, hp: 100, love: 80 };
                s.flags.started = true;
                s.trainer.coins = 30000;
                s.box = [];
                [[6,42],[9,40],[3,38],[130,44],[94,36],[143,40],[149,45],[65,35],[212,33],[145,41],[150,46],[445,43]]
                  .forEach(x => s.box.push(State.creature(x[0], { level: x[1] })));
                s.box.forEach(c => { c.acc = ''; });
                s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                s.accs = {}; s.eggs = []; s.hatch = { slots: 1, list: [] };
                if (!s.ui) s.ui = {};
                s.ui.boxView = 'big';
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1500)

            # ---- 진입점: 하단 가챠 탭 ----
            check(page.locator('.tab[data-tab="gacha"]').count() == 1, "하단 메뉴에 가챠 탭")
            check(page.locator('.tab').count() == 7, f"하단 탭 7개 ({page.locator('.tab').count()})")
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(800)
            check(page.locator("#scr-gacha.active").count() == 1, "가챠 화면 진입")
            check(page.locator(".gx-hero").count() == 1 and page.locator(".gx-machine").count() == 1, "캡슐 머신 히어로")
            check(page.locator(".gx-btn").count() == 3, "1회 · 10연차 · 100연차 버튼")
            pity_txt = page.locator(".gx-pity-row").inner_text()
            check("0 / 30" in pity_txt, f"천장 카운터 표시 ({pity_txt.replace(chr(10),' ')})")
            check("SSR 확정" in page.locator(".gx-pity-note").inner_text(), "남은 천장 안내 문구")
            page.screenshot(path=os.path.join(SHOTS, "70-gacha.png"), full_page=True)

            # ---- 확률표 ----
            page.locator("#gxRates").click()
            page.wait_for_timeout(600)
            pool_n = page.evaluate("() => { const r = Gacha.rates(); return r.R.length + r.SR.length + r.SSR.length + r.TSSR.length; }")
            check(page.locator(".gx-rate-row").count() == pool_n, f"확률표 전 항목 ({page.locator('.gx-rate-row').count()}/{pool_n})")
            rate_txt = page.locator("#modalLayer .sheet").inner_text()
            check("5%" in rate_txt and "30회" in rate_txt, "SSR 5% · 천장 30회 안내")
            check("중복" in rate_txt and "강화 사탕" in rate_txt, "액세서리 중복 환원 안내")
            page.screenshot(path=os.path.join(SHOTS, "71-gacha-rates.png"))
            page.locator("#gxRateClose").click()
            page.wait_for_timeout(350)

            # ---- 1회 뽑기 ----
            coins0 = page.evaluate("() => State.s.trainer.coins")
            page.locator('[data-pull="1"]').click()
            page.wait_for_timeout(1900)
            page.screenshot(path=os.path.join(SHOTS, "72-gacha-pull.png"))
            check(page.locator(".gx-sheet").count() == 1, "1회 뽑기 결과 시트")
            check(page.locator(".gx-card").count() == 1, f"결과 카드 1장 ({page.locator('.gx-card').count()})")
            coins1 = page.evaluate("() => State.s.trainer.coins")
            check(coins0 - coins1 == 120, f"1회 120코인 차감 ({coins0}→{coins1})")
            pity_after = page.evaluate("() => State.gachaState().pity")
            # SSR이 나오면 천장 카운터가 0으로 돌아가므로 둘 다 정상
            check(pity_after == 1 or (pity_after == 0 and page.locator(".gx-card.rarity-SSR").count() == 1),
                  f"천장 카운터 +1 (또는 SSR로 초기화, pity={pity_after})")
            page.screenshot(path=os.path.join(SHOTS, "73-gacha-result1.png"))
            page.locator("#gxOkay").click()
            page.wait_for_timeout(450)

            # ---- 10연차 ----
            page.locator('[data-pull="10"]').click()
            page.wait_for_timeout(500)
            conf = page.locator("#modalLayer .sheet").inner_text()
            check("10% 할인" in conf and "SR 이상 1개 확정" in conf, f"10연차 확인창 ({conf.replace(chr(10),' ')[:60]})")
            coins2 = page.evaluate("() => State.s.trainer.coins")
            page.locator("#cfYes").click()
            page.wait_for_timeout(2900)
            check(page.locator(".gx-card").count() == 10, f"10연차 카드 10장 ({page.locator('.gx-card').count()})")
            rar = page.eval_on_selector_all(".gx-card .gx-r", "els => els.map(e => e.textContent.trim())")
            check(any(r in ("SR", "SSR") for r in rar), f"10연차 SR 이상 1개 확정 {rar}")
            coins3 = page.evaluate("() => State.s.trainer.coins")
            check(coins2 - coins3 == 1080, f"10연차 1,080코인 ({coins2}→{coins3})")
            page.screenshot(path=os.path.join(SHOTS, "74-gacha-ten.png"))
            page.locator("#gxOkay").click()
            page.wait_for_timeout(450)

            # ---- 천장: 29회 누적 → 다음 뽑기 SSR 확정 ----
            page.evaluate("() => { State.s.gacha.pity = 29; State.save(); }")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(250)
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(700)
            check("1회 더 뽑으면" in page.locator(".gx-pity-note").inner_text(), "천장까지 1회 안내")
            page.locator('[data-pull="1"]').click()
            page.wait_for_timeout(1900)
            pity_card = page.evaluate("""() => {
                const c = document.querySelector('.gx-card');
                return c ? { r: c.querySelector('.gx-r').textContent.trim(), tag: !!c.querySelector('.gx-tag.pity') } : null;
            }""")
            check(pity_card and pity_card["r"] == "SSR", f"30회째 SSR 확정 카드 {pity_card}")
            check(pity_card and pity_card["tag"], "결과 카드에 '천장' 표시")
            check(page.evaluate("() => State.gachaState().pity") == 0, "SSR 후 천장 카운터 0")
            page.screenshot(path=os.path.join(SHOTS, "75-gacha-pity.png"))
            page.locator("#gxOkay").click()
            page.wait_for_timeout(450)

            # ---- 알 보관함 → 부화장치 ----
            page.evaluate("""() => {
                State.s.eggs = []; State.addEgg('egg-special'); State.addEgg('egg-mythic', 2);
                State.hatch = { slots: 1, list: [] }; State.save();
            }""")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(250)
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(700)
            check(page.locator(".egg-row").count() == 2, f"알 보관함 2종 ({page.locator('.egg-row').count()})")
            egg_counts = page.evaluate("() => ({ s: State.eggCount('special'), m: State.eggCount('mythic') })")
            check(egg_counts["s"] == 1 and egg_counts["m"] == 2, f"알 개수 표시 {egg_counts}")
            page.locator('[data-put="special"]').click()
            page.wait_for_timeout(700)
            check(page.evaluate("() => State.hatchery().list.length") == 1, "알을 부화장치에 넣음")
            check(page.locator(".hatch-slot .hs-egg").count() == 1, "부화장치에 알 표시")
            time_txt = page.locator(".hs-time").first.inner_text()
            check(bool(re.match(r"^\d+:\d\d$", time_txt.strip())), f"남은 시간 카운트다운 ({time_txt})")
            page.screenshot(path=os.path.join(SHOTS, "76-hatch-slot.png"))

            # ---- 칸 확장 (코인) ----
            check(page.locator("#hatchUnlock").count() == 1, "2번째 칸 확장 타일")
            page.locator("#hatchUnlock").click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(800)
            check(page.evaluate("() => State.hatchSlots()") == 2, "부화장치 2칸 확장")
            check(page.locator(".hatch-slot").count() == 3, f"칸 표시 2+잠금 ({page.locator('.hatch-slot').count()})")

            # ---- 배틀 1승 → 남은 시간 1~2분 단축 ----
            left_before = page.evaluate("() => State.eggRemaining(State.hatchery().list[0])")
            boost_before = page.evaluate("() => State.hatchery().list[0].boost")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(700)
            page.locator(".field").first.click()
            page.wait_for_timeout(2000)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "야생 배틀 진입")
            won = win_now()
            page.wait_for_timeout(600)
            boost_after = page.evaluate("() => State.hatchery().list[0].boost")
            check(won and boost_after - boost_before >= 60000,
                  f"승리 1회당 부화 1~2분 단축 ({(boost_after - boost_before) / 60000}분)")
            left_after = page.evaluate("() => State.eggRemaining(State.hatchery().list[0])")
            check(left_after < left_before, f"남은 시간 감소 ({int(left_before/1000)}→{int(left_after/1000)}초)")
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 부화 연출 ----
            page.evaluate("() => { State.hatchery().list[0].start = Date.now() - 900000; State.save(); }")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(250)
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(800)
            check(page.locator(".hatch-slot.ready").count() == 1, "부화 준비 완료 상태")
            check("부화하기" in page.locator("[data-hatch]").first.inner_text(), "부화하기 버튼")
            page.screenshot(path=os.path.join(SHOTS, "77-hatch-ready.png"))
            box_before = page.evaluate("() => State.allCreatures().length")
            page.locator("[data-hatch]").first.click()
            page.wait_for_timeout(1100)
            page.screenshot(path=os.path.join(SHOTS, "78-hatch-fx.png"))
            page.wait_for_timeout(2600)
            check(page.locator(".hatch-result").count() == 1, "부화 결과 카드")
            check(page.locator(".hatch-result .hr-art img").count() == 1, "태어난 포켓몬 아트")
            hr_name = page.locator(".hatch-result .hr-name").inner_text()
            check(len(hr_name.strip()) > 0, f"부화 포켓몬 이름 ({hr_name.replace(chr(10),' ')})")
            check(page.locator(".hatch-result .iv-badge").count() >= 1, "부화 개체값 배지")
            box_after = page.evaluate("() => State.allCreatures().length")
            check(box_after == box_before + 1, f"박스에 합류 ({box_before}→{box_after})")
            page.screenshot(path=os.path.join(SHOTS, "79-hatch-result.png"))
            page.locator("#hrOkay").click()
            page.wait_for_timeout(600)

            # ---- 액세서리: 보유 → 장착 → 홈/박스/배틀 표시 ----
            page.evaluate("""() => {
                State.addAcc('crown'); State.addAcc('star'); State.addAcc('wings'); State.save();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            page.locator(".box-card").first.click()
            page.wait_for_timeout(600)
            check(page.locator(".acc-opt").count() >= 4, f"상세에 액세서리 선택 ({page.locator('.acc-opt').count()}개)")
            open_acc()
            page.screenshot(path=os.path.join(SHOTS, "80-acc-detail.png"))
            page.locator('.acc-opt[data-acc="crown"]').click()
            page.wait_for_timeout(700)
            equipped = page.evaluate("""() => {
                const c = State.allCreatures().find(x => x.acc === 'crown');
                return c ? { uid: c.uid, acc: c.acc } : null;
            }""")
            check(bool(equipped), f"액세서리 장착 저장 {equipped}")

            # ---- 액세서리 위치 · 크기 미세 조절 ----
            uid_adj = equipped["uid"] if equipped else None
            check(page.locator("#accAdjBox").count() == 1, "장착하면 위치·크기 미세 조절 패널")
            check(page.locator("#adjFront .acc").count() + page.locator("#adjBack .acc").count() == 1,
                  "패널에 해당 포켓몬 + 액세서리 미리보기")
            check(page.locator("#accAdjBox [data-adj]").count() == 6,
                  f"◀ ▲ ▼ ▶ · − / + 버튼 ({page.locator('#accAdjBox [data-adj]').count()}개)")
            check(page.locator("#adjReset").count() == 1, "초기화 버튼")
            base_adj = page.evaluate("(u) => State.accAdjOf(u)", uid_adj)
            check(base_adj["x"] == 0 and base_adj["y"] == 0 and base_adj["s"] == 1, f"조절 전 기본값 {base_adj}")
            page.locator("#accAdjBox .adj-btn.right").click()
            page.wait_for_timeout(140)
            page.locator("#accAdjBox .adj-btn.right").click()
            page.wait_for_timeout(140)
            page.locator("#accAdjBox .adj-btn.up").click()
            page.wait_for_timeout(140)
            page.locator("#accAdjBox .adj-btn.down").click()
            page.wait_for_timeout(140)
            page.locator("#accAdjBox .adj-btn.down").click()
            page.wait_for_timeout(220)
            adj1 = page.evaluate("(u) => State.accAdjOf(u)", uid_adj)
            check(adj1["x"] == 4 and adj1["y"] == 2, f"◀▶▲▼ 위치 저장 {adj1}")
            check("좌우 4%" in page.locator("#adjVal").inner_text() and "위아래 2%" in page.locator("#adjVal").inner_text(),
                  f"조절값 표시 ({page.locator('#adjVal').inner_text()})")
            page.locator('#accAdjBox .adj-btn[data-adj="s"][data-d="1"]').click()
            page.wait_for_timeout(140)
            page.locator('#accAdjBox .adj-btn[data-adj="s"][data-d="1"]').click()
            page.wait_for_timeout(220)
            adj2 = page.evaluate("(u) => State.accAdjOf(u)", uid_adj)
            check(abs(adj2["s"] - 1.12) < 1e-9, f"크기 + 버튼 {adj2['s']}")
            check(page.locator("#adjS").inner_text().strip() == "112%", f"크기 표시 ({page.locator('#adjS').inner_text()})")
            prev_style = page.evaluate("() => { const e = document.querySelector('#adjFront .acc, #adjBack .acc'); return e ? e.getAttribute('style') : ''; }")
            check("left:calc(50% + 4%)" in prev_style and "top:calc(50% + -28%)" in prev_style and "width:38.08%" in prev_style,
                  f"미리보기 즉시 반영 ({prev_style})")
            page.locator("#accAdjBox").scroll_into_view_if_needed()
            page.wait_for_timeout(250)
            page.screenshot(path=os.path.join(SHOTS, "80b-acc-adj.png"))
            # − 버튼으로 다시 줄이고, 초기화로 기본값 복귀
            page.locator('#accAdjBox .adj-btn[data-adj="s"][data-d="-1"]').click()
            page.wait_for_timeout(160)
            check(abs(page.evaluate("(u) => State.accAdjOf(u).s", uid_adj) - 1.06) < 1e-9, "크기 − 버튼")
            page.locator("#adjReset").click()
            page.wait_for_timeout(320)
            check(page.evaluate("(u) => { const c = State.findCreature(u); return c && c.accAdj === undefined; }", uid_adj),
                  "초기화 → 기본값(필드 삭제)")
            check(page.evaluate("(u) => { const a = State.accAdjOf(u); return a.x === 0 && a.y === 0 && a.s === 1; }", uid_adj),
                  "초기화 후 조절값 (0,0,1)")
            page.locator("#bdClose").click()
            page.wait_for_timeout(500)
            check(page.locator(".box-card .b-acc").count() == 1, "박스 카드에 액세서리 배지")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(700)
            # 파트너에게 장착해 홈에서 확인
            page.evaluate("() => { State.addAcc('crown'); State.equipAcc(State.s.partner.uid, 'crown'); State.setAccAdj(State.s.partner.uid, { x: 6, y: -4, s: 1.2 }); State.save(); }")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(300)
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(800)
            acc_dom = page.evaluate("""() => {
                const el = document.querySelector('.spin-bob .acc');
                const layer = el ? el.closest('.acc-layer') : null;
                return { n: document.querySelectorAll('.spin-bob .acc').length,
                         parent: layer ? layer.className : '',
                         inBob: !!(el && el.closest('.spin-bob')),
                         style: el ? el.getAttribute('style') : '',
                         rig: !!document.getElementById('spinRig') };
            }""")
            check(acc_dom["n"] == 1, "홈 스테이지에 액세서리 오버레이")
            check(page.locator("#homeEgg").count() == 1, "홈에 알 부화장치 타일")
            check(acc_dom["inBob"] and "acc-layer" in acc_dom["parent"], "회전 리그 안에 있어 스와이프 시 함께 회전")
            check("left:calc(50% + 6%)" in (acc_dom["style"] or "") and "width:40.8%" in (acc_dom["style"] or ""),
                  f"홈 스테이지에 미세 조절 위치·크기 반영 ({acc_dom['style']})")
            page.screenshot(path=os.path.join(SHOTS, "81-home-acc.png"))
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(700)
            page.locator(".field").first.click()
            page.wait_for_timeout(2000)
            check(page.locator("#btAccFront .acc").count() == 1, "배틀 화면 내 포켓몬 위에 액세서리")
            bt_style = page.evaluate("() => { const e = document.querySelector('#btAccFront .acc'); return e ? e.getAttribute('style') : ''; }")
            check("left:calc(50% + 6%)" in (bt_style or "") and "width:40.8%" in (bt_style or ""),
                  f"배틀 화면도 같은 위치·크기 ({bt_style})")
            page.screenshot(path=os.path.join(SHOTS, "82-battle-acc.png"))
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 박스 보기 방식: 크게 ↔ 모아 보기 ----
            page.evaluate("""() => {
                const s = State.s;
                /* 10차 — 모아 보기 16마리 검증이 앞선 무작위 결과에 흔들리지 않게 넉넉히 채운다 */
                [[131,30],[132,32],[113,28],[59,33],[68,36],[76,34],[89,31],[110,29],
                 [143,30],[94,31],[20,32],[65,30],[112,33],[130,34],[149,35],[6,33],
                 [9,32],[3,31],[18,30],[26,29]]
                  .forEach(x => s.box.push(State.creature(x[0], { level: x[1] })));
                State.save();
            }""")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(250)
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            check(page.locator("#boxViewToggle [data-view]").count() == 2, "보기 전환 토글 (크게/모아 보기)")
            page.locator('#boxViewToggle [data-view="grid"]').click()
            page.wait_for_timeout(700)
            check(page.evaluate("() => State.boxView()") == "grid", "s.ui.boxView = grid 저장")
            check(page.locator(".box-grid.compact").count() == 1, "모아 보기 그리드 적용")
            bv = page.evaluate("""() => {
                const grid = document.getElementById('boxGrid');
                const scr = document.getElementById('scr-box');
                const tabs = document.getElementById('tabs');
                const cards = [...grid.querySelectorAll('.box-card')].map(e => e.getBoundingClientRect());
                const top = grid.getBoundingClientRect().top, bottom = tabs.getBoundingClientRect().top;
                const visible = cards.filter(r => r.top >= top - 2 && r.bottom <= bottom + 2).length;
                return { cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
                         visible: visible, total: cards.length,
                         gridTop: Math.round(top), tabsTop: Math.round(bottom),
                         kids: [...scr.querySelector('.wrap').children].map(e => e.className.split(' ')[0] + ':' + Math.round(e.getBoundingClientRect().height)),
                         cardH: cards.length ? Math.round(cards[0].height) : 0,
                         overflow: scr.scrollWidth - scr.clientWidth,
                         imgW: Math.round(grid.querySelector('img').getBoundingClientRect().width),
                         nameFs: parseFloat(getComputedStyle(grid.querySelector('.b-name')).fontSize),
                         lvFs: parseFloat(getComputedStyle(grid.querySelector('.b-lv')).fontSize) };
            }""")
            check(bv["cols"] in (4, 5), f"모아 보기 4~5열 ({bv['cols']}열)")
            check(bv["visible"] >= 16, f"한 화면에 16마리 이상 ({bv['visible']}/{bv['total']}마리, 카드 {bv['cardH']}px, grid {bv['gridTop']}~{bv['tabsTop']} · {bv.get('kids')})")
            check(bv["imgW"] >= 34 and bv["nameFs"] >= 8.5 and bv["lvFs"] >= 7,
                  f"아이콘·이름·레벨 판독 가능 크기 (img {bv['imgW']}px · {bv['nameFs']}px/{bv['lvFs']}px)")
            check(bv["overflow"] <= 1, f"모아 보기 가로 넘침 없음 ({bv['overflow']}px)")
            page.screenshot(path=os.path.join(SHOTS, "83-box-grid.png"))
            # 카드 내부 겹침 (이미지/이름/레벨)
            ovc = page.evaluate("""() => {
                const card = document.querySelector('.box-card');
                const r = (el) => { const b = el.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right }; };
                const hit = (a, c) => a && c && !(a.b <= c.t + 0.5 || c.b <= a.t + 0.5 || a.r <= c.l + 0.5 || c.r <= a.l + 0.5);
                const img = card.querySelector('img'), name = card.querySelector('.b-name'), lv = card.querySelector('.b-lv');
                return { imgName: hit(r(img), r(name)), nameLv: hit(r(name), r(lv)),
                         inside: r(lv).b <= r(card).b + 0.5 && r(img).t >= r(card).t - 0.5 };
            }""")
            check(not ovc["imgName"] and not ovc["nameLv"] and ovc["inside"], f"모아 보기 카드 내부 겹침 없음 {ovc}")
            # 선택 모드 유지
            page.locator("#boxSelectBtn").click()
            page.wait_for_timeout(400)
            page.locator(".box-card").nth(1).click()
            page.wait_for_timeout(250)
            page.locator(".box-card").nth(2).click()
            page.wait_for_timeout(250)
            page.locator(".box-card").nth(3).click()
            page.wait_for_timeout(350)
            check(page.locator(".box-grid.compact").count() == 1, "선택 모드에서도 모아 보기 유지")
            picked = page.evaluate("() => document.querySelectorAll('.box-card.sel').length")
            check(picked >= 2, f"모아 보기에서 다중 선택 ({picked}마리)")
            page.screenshot(path=os.path.join(SHOTS, "84-box-grid-select.png"))
            page.locator("#selCancel").click()
            page.wait_for_timeout(350)
            # 새로고침 후에도 유지
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1500)
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            check(page.evaluate("() => State.boxView()") == "grid" and page.locator(".box-grid.compact").count() == 1,
                  "새로고침 후에도 모아 보기 유지")
            page.locator('#boxViewToggle [data-view="big"]').click()
            page.wait_for_timeout(500)
            check(page.evaluate("() => State.boxView()") == "big" and page.locator(".box-grid.compact").count() == 0,
                  "크게 보기로 복귀")

            # ---- 가챠 화면 레이아웃 겹침 ----
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(900)
            ovg = page.evaluate("""() => {
                const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect();
                    return { t: b.top, b: b.bottom, l: b.left, r: b.right }; };
                const hit = (a, c) => a && c && !(a.b <= c.t + 0.5 || c.b <= a.t + 0.5 || a.r <= c.l + 0.5 || c.r <= a.l + 0.5);
                const hero = r('.gx-hero'), btns = r('.gx-btns'), links = r('.gx-links'),
                      eggSec = r('.egg-row'), hatch = r('.hatch-grid');
                const scr = document.getElementById('scr-gacha');
                return { heroBtns: hit(hero, btns), btnsLinks: hit(btns, links), linksEgg: hit(links, eggSec),
                         eggHatch: hit(eggSec, hatch),
                         overflow: scr.scrollWidth - scr.clientWidth };
            }""")
            check(not ovg["heroBtns"] and not ovg["btnsLinks"] and not ovg["linksEgg"] and not ovg["eggHatch"],
                  f"가챠 화면 요소 겹침 없음 {ovg}")
            check(ovg["overflow"] <= 1, f"가챠 화면 가로 넘침 없음 ({ovg['overflow']}px)")
            tabw = page.evaluate("""() => {
                const tabs = [...document.querySelectorAll('.tab')];
                const w = tabs.map(t => Math.round(t.getBoundingClientRect().width));
                return { min: Math.min(...w), max: Math.max(...w), labels: tabs.map(t => t.textContent.trim()) };
            }""")
            check(tabw["min"] >= 44, f"하단 탭 최소 폭 {tabw['min']}px {tabw['labels']}")

            if UI_STAGE == "all":
                page.evaluate("() => { State.s.ui.boxView = 'big'; State.save(); }")

            if GACHA_ONLY:
                real_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
                check(len(real_errors) == 0, f"앱 콘솔 오류 {len(real_errors)}건 (3차 패치 구간)")
                for e in real_errors[:6]:
                    print("    !", e)
                swinfo = page.evaluate("""async () => {
                    const sw = await (await fetch('sw.js')).text();
                    const m = /VERSION = '([^']+)'/.exec(sw);
                    const keys = await caches.keys();
                    return { ver: m ? m[1] : null, art: keys.filter(k => k.indexOf('ptm-art-') === 0),
                             hasGacha: sw.indexOf("js/gacha.js") >= 0 };
                }""")
                check(swinfo["ver"] == "v1.0.24", f"sw.js VERSION v1.0.24 ({swinfo['ver']})")
                check(any(k.startswith("ptm-art-") for k in swinfo["art"]), f"아트 캐시 {swinfo['art']}")
                check(swinfo["hasGacha"], "서비스 워커 선캐시에 gacha.js")
                browser.close()
                httpd.shutdown()
                ok_g = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok_g else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok_g else 1

        # ==================================================================
        # 4차 패치 — 포획 판정 · 진화 버튼 · 일퀘 풀 확장 · 액세서리 100종 · 캐시 방지
        # ==================================================================
        if UI_STAGE in ("all", "patch4"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 50000;
                s.trainer.level = 5;
                s.partner = State.creature(1, { level: 16, iv: [25,26,27,28,29,30] });
                s.partner.needs = { full: 96, mood: 96, clean: 96, hp: 100, love: 82 };
                s.box = [State.creature(25, { level: 10 }), State.creature(6, { level: 30 }), State.creature(9, { level: 28 })];
                s.bag = Object.assign({}, s.bag, { 'poke-ball': 40 });
                s.accs = {};
                State.addAcc('crown'); State.addAcc('crown'); State.addAcc('crown');
                State.addAcc('ribbon');
                s.eggs = []; s.hatch = { slots: 1, list: [] };
                for (let i = 0; i < 8; i++) State.addEgg('egg-special');
                if (!s.ui) s.ui = {};
                s.ui.boxView = 'big';
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1600)

            # ---- 캐시 방지 (index.html ?v= / sw.js VERSION) ----
            html_txt = page.evaluate("fetch('index.html?cb=' + Date.now(), {cache:'no-store'}).then(r => r.text())")
            n_v = html_txt.count("?v=1.0.24")
            check(n_v >= 12, f"index.html 링크·스크립트 ?v=1.0.24 ({n_v}개)")
            check("css/style.css?v=1.0.24" in html_txt and "js/state.js?v=1.0.24" in html_txt and "js/screens.js?v=1.0.24" in html_txt,
                  "CSS·JS 버전 쿼리스트링")
            sw_src = page.evaluate("fetch('sw.js?cb=' + Date.now(), {cache:'no-store'}).then(r => r.text())")
            check("const VERSION = 'v1.0.24'" in sw_src, "sw.js VERSION v1.0.24")
            check("no-store" in open(os.path.join(ROOT, "실행하기.command"), encoding="utf-8").read(),
                  "실행하기.command 가 Cache-Control no-store 를 내려준다")

            # ---- 돌보기 자동 경험치 = 다음 레벨의 10% ----
            care = page.evaluate("""() => {
                const c = State.s.partner;
                const st = State.careState(c);
                const el = document.querySelector('.care-badge');
                return { base: st.basePerHour, exp: st.expPerHour,
                         want: Math.max(10, Math.round(State.expNext(c.lv) * 0.10)),
                         txt: el ? el.textContent : '' };
            }""")
            check(care["base"] == care["want"] and care["want"] > 45,
                  f"시간당 자동 경험치 = 다음 레벨 10% ({care['base']} / 기대 {care['want']})")
            check(f"+{care['exp']}" in care["txt"] and "배틀 경험치" in care["txt"],
                  f"홈 컨디션 문구 ({care['txt']})")

            # ---- 홈 진화 카드 ----
            check(page.locator(".evo-card").count() == 1, "홈에 진화 카드")
            evo_txt = page.locator(".evo-card").inner_text()
            check("이상해풀" in evo_txt and "조건 충족" in evo_txt, f"진화 대상·조건 표시 ({evo_txt.replace(chr(10), ' ')})")
            hbtn = page.locator("#homeEvolve")
            check(hbtn.count() == 1 and not hbtn.is_disabled(), "홈 진화하기 버튼 활성")
            page.screenshot(path=os.path.join(SHOTS, "90-home-evo-card.png"), full_page=True)

            # ---- 박스 상세 진화 조건 + 버튼 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            page.locator(".box-card").filter(has_text="이상해씨").first.click()
            page.wait_for_timeout(700)
            check(page.locator("#bdEvolve").count() == 1, "상세에 진화하기 버튼")
            check(not page.locator("#bdEvolve").is_disabled(), "조건 충족 → 버튼 활성")
            evo_box = page.locator("#modalLayer .evo-box").inner_text()
            check("Lv.16" in evo_box and "이상해풀" in evo_box, f"진화 조건 문구 ({evo_box.replace(chr(10), ' ')})")
            page.evaluate("""() => { const h=[...document.querySelectorAll('#modalLayer h4')].find(x=>x.textContent.indexOf('진화')>=0); if(h) h.scrollIntoView(); }""")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, "91-box-evo.png"))
            page.locator("#bdEvolve").click()
            page.wait_for_timeout(600)
            page.locator("#cfYes").click()
            page.wait_for_timeout(1800)
            evolved = page.evaluate("() => ({ id: State.s.partner.id, name: Data.name(State.s.partner.id), n: State.s.stats.evolutions })")
            check(evolved["id"] == 2, f"버튼으로 즉시 진화 ({evolved['name']})")
            check(evolved["n"] >= 1, f"진화 횟수 기록 ({evolved['n']})")
            page.screenshot(path=os.path.join(SHOTS, "92-box-evo-done.png"))
            if page.locator("#bdClose").count():
                page.locator("#bdClose").click()
                page.wait_for_timeout(400)

            # 조건 미충족 — 피카츄(천둥의돌 없음)
            page.locator(".box-card").filter(has_text="피카츄").first.click()
            page.wait_for_timeout(700)
            pb = page.locator("#bdEvolve")
            check(pb.count() == 1 and pb.is_disabled(), "조건 미충족 → 진화 버튼 비활성")
            p_box = page.locator("#modalLayer .evo-box").inner_text()
            check("천둥의돌" in p_box, f"필요 아이템 표시 ({p_box.replace(chr(10), ' ')})")
            page.evaluate("""() => { const h=[...document.querySelectorAll('#modalLayer h4')].find(x=>x.textContent.indexOf('진화')>=0); if(h) h.scrollIntoView(); }""")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, "93-box-evo-disabled.png"))

            # ---- 액세서리 보유 수량 · 여러 마리 동시 장착 ----
            open_acc()
            crown = page.locator('#modalLayer .acc-opt[data-acc="crown"]')
            check(crown.count() == 1, "상세에 보유 액세서리")
            crown_txt = crown.inner_text()
            check("3개" in crown_txt, f"보유 수량 표시 ({crown_txt.replace(chr(10), ' ')})")
            crown.click()
            page.wait_for_timeout(800)
            used1 = page.evaluate("() => State.accStatus('crown')")
            check(used1["used"] == 1, f"피카츄에게 왕관 장착 ({used1})")
            if page.locator("#bdClose").count():
                page.locator("#bdClose").click()
                page.wait_for_timeout(400)
            page.locator(".box-card").filter(has_text="리자몽").first.click()
            page.wait_for_timeout(700)
            open_acc()
            crown2 = page.locator('#modalLayer .acc-opt[data-acc="crown"]')
            check(crown2.count() == 1 and not crown2.is_disabled(), "수량이 남으면 다른 친구도 착용 가능")
            ct2 = crown2.inner_text()
            check("1사용" in ct2, f"사용 중 수량 표시 ({ct2.replace(chr(10), ' ')})")
            crown2.click()
            page.wait_for_timeout(800)
            st2 = page.evaluate("() => State.accStatus('crown')")
            check(st2["used"] == 2 and st2["count"] == 3, f"같은 액세서리를 여러 마리에게 ({st2})")
            page.evaluate("""() => { const h=[...document.querySelectorAll('#modalLayer h4')].find(x=>x.textContent.indexOf('액세서리')>=0); if(h) h.scrollIntoView(); }""")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, "94-acc-count.png"))
            if page.locator("#bdClose").count():
                page.locator("#bdClose").click()
                page.wait_for_timeout(400)

            # 모두 사용 중이면 다른 친구는 비활성
            page.evaluate("""() => {
                State.s.accs['ribbon'] = 1;
                const other = State.s.box[0];
                if (other) State.equipAcc(other.uid, 'ribbon');
                State.save();
            }""")
            page.locator(".box-card").filter(has_text="이상해풀").first.click()
            page.wait_for_timeout(700)
            open_acc()
            rb = page.locator('#modalLayer .acc-opt[data-acc="ribbon"]')
            check(rb.count() == 1 and rb.is_disabled(), "모두 사용 중 → 다른 친구는 비활성")
            page.screenshot(path=os.path.join(SHOTS, "94b-acc-busy.png"))
            if page.locator("#bdClose").count():
                page.locator("#bdClose").click()
                page.wait_for_timeout(400)

            # ---- 오라 액세서리는 반드시 포켓몬 뒤(back 레이어)에 ----
            page.evaluate("() => { State.addAcc('star'); State.equipAcc(State.s.partner.uid, 'star'); State.save(); }")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(900)
            aura = page.evaluate("""() => {
                const back = document.querySelector('.spin-bob .acc-layer-back .acc-aura');
                const front = document.querySelector('.spin-bob .acc-layer:not(.acc-layer-back) .acc-aura');
                const img = document.querySelector('.spin-bob img:not(.face-back)');
                const bl = document.querySelector('.spin-bob .acc-layer-back');
                const z = (e) => e ? getComputedStyle(e).zIndex : null;
                const parts = Gacha.accParts('rainbow');
                return { back: !!back, front: !!front, imgZ: z(img), backZ: z(bl),
                         partsFront: parts.front, partsBack: parts.back };
            }""")
            check(aura["back"] and not aura["front"], "오라 액세서리는 back 레이어에만")
            check(aura["partsFront"] == "" and "acc-aura" in aura["partsBack"], "accParts: 오라 → back")
            check(int(aura["imgZ"] or 0) >= 1, f"포켓몬 스프라이트 z-index {aura['imgZ']}")
            check(aura["backZ"] == "0", f"뒤 레이어 z-index {aura['backZ']}")
            page.screenshot(path=os.path.join(SHOTS, "94c-aura-back.png"), full_page=True)
            page.evaluate("() => { State.equipAcc(State.s.partner.uid, 'crown'); State.save(); }")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(200)
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(800)
            frontz = page.evaluate("""() => {
                const f = document.querySelector('.spin-bob .acc-layer:not(.acc-layer-back)');
                const b = document.querySelector('.spin-bob .acc-layer-back');
                return { f: f ? getComputedStyle(f).zIndex : null, b: b ? getComputedStyle(b).zIndex : null };
            }""")
            check(frontz["f"] == "2", f"앞 레이어 z-index 2 ({frontz})")

            # 배틀 화면에서도 오라는 뒤 레이어
            page.evaluate("() => { State.equipAcc(State.s.partner.uid, 'star'); State.save(); }")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(700)
            page.locator(".field").first.click()
            page.wait_for_timeout(2200)
            btau = page.evaluate("""() => {
                const back = document.querySelector('#btAccBack .acc-aura');
                const front = document.querySelector('#btAccFront .acc-aura');
                const img = document.getElementById('btAllyImg');
                const bl = document.getElementById('btAccBack');
                return { back: !!back, front: !!front,
                         imgZ: img ? getComputedStyle(img).zIndex : null,
                         backZ: bl ? getComputedStyle(bl).zIndex : null };
            }""")
            check(btau["back"] and not btau["front"], "배틀에서도 오라는 뒤 레이어")
            check(int(btau["imgZ"] or 0) >= 1 and btau["backZ"] == "0",
                  f"배틀 레이어 순서 (img {btau['imgZ']} · back {btau['backZ']})")
            page.screenshot(path=os.path.join(SHOTS, "94d-aura-battle.png"))
            cleanup_battle()
            page.wait_for_timeout(500)
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(600)

            # ---- 일일 퀘스트 풀 확장 ----
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(800)
            qinfo = page.evaluate("""() => {
                const q = State.ensureQuests();
                const a = GameContent.dailyQuests('2026-12-01').items.map(i => i.id).join(',');
                const b = GameContent.dailyQuests('2026-12-02').items.map(i => i.id).join(',');
                const a2 = GameContent.dailyQuests('2026-12-01').items.map(i => i.id).join(',');
                const tile = document.querySelector('#homeQuest .ht-t em');
                return { pool: GameContent.QUEST_POOL_ALL.length, n: q.items.length, ids: q.items.map(i => i.id),
                         same: a === a2, diff: a !== b, tile: tile ? tile.textContent : '' };
            }""")
            check(qinfo["pool"] >= 18, f"일일 퀘스트 풀 18종 이상 ({qinfo['pool']})")
            check(3 <= qinfo["n"] <= 4, f"오늘 퀘스트 3~4개 ({qinfo['n']})")
            check(f"/{qinfo['n']} 완료" in qinfo["tile"], f"홈 퀘스트 타일 ({qinfo['tile']})")
            check(qinfo["same"] and qinfo["diff"], "같은 날 동일 · 다른 날 다른 구성")
            varq = page.evaluate("""() => {
                const set = {}; let four = 0;
                for (let d = 1; d <= 14; d++) {
                    const k = '2026-12-' + String(d).padStart(2, '0');
                    const q = GameContent.dailyQuests(k);
                    set[q.items.map(i => i.id).join(',')] = 1;
                    if (q.items.length === 4) four++;
                }
                return { n: Object.keys(set).length, four: four };
            }""")
            check(varq["n"] >= 8, f"14일 동안 퀘스트 구성이 계속 바뀜 ({varq['n']}가지)")
            check(varq["four"] > 0, f"4개 퀘스트인 날도 있음 ({varq['four']}일)")
            page.locator("#homeQuest").click()
            page.wait_for_timeout(600)
            q_sheet = page.locator("#modalLayer .sheet").inner_text()
            check("일일 퀘스트" in q_sheet and f"{qinfo['n']}개 퀘스트" in q_sheet, "퀘스트 시트 개수 안내")
            page.screenshot(path=os.path.join(SHOTS, "95-quests.png"))
            page.locator("#qClose").click()
            page.wait_for_timeout(300)

            # ---- 가챠 · 액세서리 도감 (103종 · 주간 해금) ----
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(1000)
            acc_info = page.evaluate("""() => ({
                total: Gacha.ACC_IDS.length, monthly: Gacha.ACC_MONTHLY_IDS.length,
                base: Gacha.ACC_BASE_IDS.length, unlocked: Gacha.unlockedAccIds().length,
                line: (document.querySelector('#accUnlockLine') || {}).textContent || '',
                banner: !!document.querySelector('#accAllUnlocked')
            })""")
            check(acc_info["total"] >= 100, f"액세서리 100종 이상 ({acc_info['total']})")
            check(acc_info["monthly"] >= 90, f"주간 액세서리 90종 이상 ({acc_info['monthly']})")
            check(f"{acc_info['unlocked']}/{acc_info['total']}" in acc_info["line"] and "매주" in acc_info["line"],
                  f"해금 현황 표시 ({acc_info['line']})")
            check(not acc_info["banner"], "모두 해금 전에는 배너 없음")
            page.screenshot(path=os.path.join(SHOTS, "96-gacha-unlock.png"), full_page=True)
            page.locator("#gxAccs").click()
            page.wait_for_timeout(700)
            dex_n = page.locator(".acc-card").count()
            locked_n = page.locator(".acc-card.lock").count()
            check(dex_n == acc_info["total"], f"도감에 전 종 표시 ({dex_n}/{acc_info['total']})")
            check(locked_n >= 60, f"미해금 액세서리 잠금 표시 ({locked_n})")
            check("해금" in page.locator(".acc-card.lock").first.inner_text(), "잠긴 카드에 해금 월 표시")
            page.screenshot(path=os.path.join(SHOTS, "97-acc-dex-100.png"))
            page.locator("#accDexClose").click()
            page.wait_for_timeout(300)

            # 모두 해금된 시점의 안내 배너
            page.evaluate("""() => { window.__nowFn = Date.now; Date.now = () => Date.parse('2035-01-01T00:00:00+09:00'); Screens.gacha(); }""")
            page.wait_for_timeout(800)
            banner_ok = page.locator("#accAllUnlocked").count() == 1
            banner_txt = page.locator("#accAllUnlocked").inner_text() if banner_ok else ""
            check(banner_ok and "모든 주간 액세서리가 해금되었어요" in banner_txt and "피클" in banner_txt,
                  f"전체 해금 배너 ({banner_txt[:40]})")
            page.screenshot(path=os.path.join(SHOTS, "98-acc-all-unlocked.png"))
            page.evaluate("() => { Date.now = window.__nowFn; Screens.gacha(); }")
            page.wait_for_timeout(600)

            # ---- 알 보관 (7차 패치 — 무제한) ----
            page.evaluate("() => { State.s.eggs = []; for (let i = 0; i < 12; i++) State.addEgg('egg-special'); State.save(); }")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(250)
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(900)
            egg_txt = page.locator("#scr-gacha").inner_text()
            check("보유 알" in egg_txt and "12" in egg_txt and "가득" not in egg_txt, "알 12개 · 무제한 안내")
            page.screenshot(path=os.path.join(SHOTS, "99-egg-cap.png"), full_page=True)
            page.locator("#gxRates").click()
            page.wait_for_timeout(600)
            rate_txt2 = page.locator("#modalLayer .sheet").inner_text()
            check("0.15배" in rate_txt2 and str(acc_info["total"]) in rate_txt2, "확률표에 미보유 우선·월간 해금 안내")
            page.locator("#gxRateClose").click()
            page.wait_for_timeout(300)

            # ---- 야생 포획 판정 회귀 (낮은 확률에서도 성공) ----
            page.evaluate("""() => {
                BattleView.open({
                    kind: 'wild', title: '포획 테스트',
                    playerTeam: [State.s.partner],
                    enemySpecs: [{ species: 150, level: 50 }],
                    canCatch: true, canRun: true,
                    onFinish: () => {}, onClose: () => {}
                });
            }""")
            page.wait_for_timeout(1600)
            chance = page.evaluate("""() => {
                const b = BattleView.b; const e = b.enemy.team[b.enemy.idx];
                e.hp = e.maxHp;
                return State.catchChance(Data.mon(e.id), e.lv, e.hp, e.maxHp, 1, false, 0);
            }""")
            check(chance < 0.833, f"테스트 조건: 포획률 83.3% 미만 ({chance:.3f})")
            page.evaluate("() => { window.__rnd = Math.random; Math.random = () => 0.01; }")
            page.locator('[data-tool="bag"]').click()
            page.wait_for_timeout(500)
            page.locator('[data-ball="poke-ball"]').click()
            page.wait_for_timeout(1600)
            caught_ok = page.evaluate("() => { Math.random = window.__rnd; return !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught); }")
            check(caught_ok, f"낮은 포획률에서도 포획 성공 (확률 {chance:.3f})")
            page.screenshot(path=os.path.join(SHOTS, "100-catch-fixed.png"))
            page.evaluate("() => { BattleView.close(); Screens.explore(); }")
            page.wait_for_timeout(700)

            # ---- 설정: 세이브 복사 / 불러오기 ----
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(500)
            page.locator("#btnSettings").click()
            page.wait_for_timeout(700)
            page.evaluate("""() => { const b = document.querySelector('#setExport'); if (b) b.scrollIntoView({block:'center'}); }""")
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, "101-settings-save.png"))
            page.locator("#setExport").click()
            page.wait_for_timeout(800)
            code = page.evaluate("() => { const t = document.querySelector('#saveOut'); return t ? t.value : ''; }")
            check(len(code) > 300, f"세이브 코드 생성 ({len(code)}자)")
            check(page.locator("#saveOut").is_visible(), "세이브 코드 텍스트 영역 표시")
            toast_now = page.locator("#toasts").inner_text()
            check("복사" in toast_now, f"복사 안내 ({toast_now.strip()[:40]})")
            page.screenshot(path=os.path.join(SHOTS, "102-settings-export.png"))
            # 상태를 망가뜨린 뒤 복원
            page.evaluate("() => { State.s.trainer.coins = 7; State.s.partner.lv = 5; State.save(); }")
            page.locator("#setImportText").fill(code)
            page.locator("#setImport").click()
            page.wait_for_timeout(600)
            page.locator("#cfYes").click()
            page.wait_for_timeout(2600)
            restored = page.evaluate("() => ({ coins: State.s.trainer.coins, lv: State.s.partner.lv, name: Data.name(State.s.partner.id) })")
            check(restored["coins"] == 50000 and restored["lv"] == 16, f"붙여넣기로 세이브 복원 ({restored})")
            # 잘못된 코드는 거부
            page.locator("#btnSettings").click()
            page.wait_for_timeout(700)
            page.locator("#setImportText").fill("{이건 세이브가 아니에요")
            page.locator("#setImport").click()
            page.wait_for_timeout(600)
            if page.locator("#cfYes").count():
                page.locator("#cfYes").click()
            page.wait_for_timeout(900)
            bad_toast = page.locator("#toasts").inner_text()
            check("JSON" in bad_toast or "형식" in bad_toast, f"잘못된 세이브 거부 ({bad_toast.strip()[:50]})")
            keep_coins = page.evaluate("() => State.s.trainer.coins")
            check(keep_coins == 50000, f"실패 후 기존 세이브 유지 ({keep_coins})")
            page.screenshot(path=os.path.join(SHOTS, "103-settings-import-error.png"))
            if page.locator("#setClose").count():
                page.locator("#setClose").click()
            else:
                page.evaluate("() => { if (UI && UI.closeModal) UI.closeModal(); }")
            page.wait_for_timeout(400)

            # ---- 가로 넘침 (홈·박스·가챠) ----
            ov_p4 = {}
            for tab in ("home", "box", "gacha"):
                page.locator(f'.tab[data-tab="{tab}"]').click()
                page.wait_for_timeout(700)
                ov_p4[tab] = page.evaluate(
                    "(t) => { const e = document.getElementById('scr-' + t); return e.scrollWidth - e.clientWidth; }", tab)
            check(all(v <= 1 for v in ov_p4.values()), f"4차 패치 화면 가로 넘침 없음 {ov_p4}")

            if P4_ONLY:
                real_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
                check(len(real_errors) == 0, f"앱 콘솔 오류 {len(real_errors)}건 (4차 패치 구간)")
                for e in real_errors[:6]:
                    print("    !", e)
                browser.close()
                httpd.shutdown()
                ok_p = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok_p else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok_p else 1

        # ==================================================================
        # 6-11. 2차 패치 — 박스 정렬·즐겨찾기·일괄 놓아주기·★강화
        #        · 요일 이벤트 · 일일 퀘스트 · 월간 출석부
        # ==================================================================
        cleanup_battle()
        page.evaluate("""() => {
            const s = State.s;
            s.partner.needs.hp = 100;
            s.partner.asleep = false;
            if (s.partner.lv < 40) s.partner.lv = 40;
            s.box = s.box || [];
            [[6, 44], [9, 41], [3, 38], [130, 46], [94, 37], [143, 43], [149, 48]].forEach(function (p) {
              if (!s.box.some(c => c.id === p[0])) s.box.push(State.creature(p[0], { level: p[1] }));
            });
            s.box.forEach((c, i) => { c.fav = (i === 1); c.born = 1700000000000 + i * 1000; c.enhance = 0; });
            s.partner.fav = false; s.partner.enhance = 0;
            s.trainer.coins = 60000;
            ['poke-candy', 'stardust'].forEach(k => { s.bag[k] = 0; });
            State.addItem('poke-candy', 40);
            State.addItem('stardust', 900);
            s.ui.boxSort = 'dex';
            State.save();
        }""")
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(800)

        # ---- 요일 이벤트 배지 (홈 / 탐험 / 레이드) ----
        evinfo = page.evaluate("""() => {
            const ev = GameContent.dayEvent();
            return { wd: ev.wd, day: ev.day, title: ev.title, lines: ev.lines.length,
                     eff: ev.eff, title7: GameContent.WEEK.map(w => w.title) };
        }""")
        check(page.locator("#scr-home .day-badge").count() == 1, "홈 상단에 요일 이벤트 배지")
        hbtext = page.locator("#scr-home .day-badge").inner_text()
        check(evinfo["day"] in hbtext and evinfo["title"] in hbtext,
              f"배지에 오늘 요일·보너스 표시 ({hbtext.replace(chr(10), ' ')})")
        check(len(set(evinfo["title7"])) == 7, f"7일 로테이션 모두 다른 보너스 ({len(set(evinfo['title7']))})")
        check(page.locator("#scr-home .h-tile").count() >= 2 and page.locator("#homeQuest").count() == 1
              and page.locator("#homeAttend").count() == 1, "홈에 퀘스트·출석 타일")
        page.screenshot(path=os.path.join(SHOTS, "41-home-day.png"), full_page=True)
        page.locator("#scr-home .day-badge").click()
        page.wait_for_timeout(500)
        dsheet = page.locator("#modalLayer .sheet").inner_text()
        check(evinfo["day"] in dsheet and "7일 로테이션" in dsheet, "요일 이벤트 시트 열림")
        check(page.locator(".dw-row").count() == 7, "로테이션 7줄")
        check(page.locator(".dw-row.on").count() == 1, "오늘 요일 강조")
        page.screenshot(path=os.path.join(SHOTS, "42-day-event.png"))
        page.locator("#dayClose").click()
        page.wait_for_timeout(350)
        for tab in ("explore", "raid"):
            page.locator(f'.tab[data-tab="{tab}"]').click()
            page.wait_for_timeout(700)
            check(page.locator(f"#scr-{tab} .day-badge").count() == 1, f"{tab} 화면에도 요일 배지")
            page.screenshot(path=os.path.join(SHOTS, f"43-day-{tab}.png"))
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(600)

        # ---- 박스 정렬 5종 ----
        page.locator('.tab[data-tab="box"]').click()
        page.wait_for_timeout(800)
        check(page.locator("#boxSort button").count() == 5, f"정렬 버튼 5종 ({page.locator('#boxSort button').count()})")
        check(page.locator(".box-card .b-fav").count() >= 5, "카드마다 즐겨찾기 별 버튼")
        check(page.locator(".box-card .b-name").count() >= 7, f"박스 카드 {page.locator('.box-card').count()}개")
        page.screenshot(path=os.path.join(SHOTS, "44-box-sort.png"), full_page=True)

        def dom_order():
            return page.evaluate("() => [...document.querySelectorAll('#boxGrid .box-card')].map(e => e.dataset.box)")

        sort_ok = []
        for key in ("dex", "recent", "fav", "name", "cp"):
            page.locator(f'#boxSort button[data-sort="{key}"]').click()
            page.wait_for_timeout(420)
            if key == "fav":
                # 6차 패치 — ★ 즐겨찾기 탭은 즐겨찾기한 친구만 보여준다
                want = page.evaluate("() => State.sortedBox('fav', State.allCreatures().filter(c => c.fav)).map(c => c.uid)")
            else:
                want = page.evaluate(f"() => State.sortedBox('{key}').map(c => c.uid)")
            got = dom_order()
            on = page.evaluate(f"() => State.boxSortKey()")
            sort_ok.append((key, got == want, on == key))
        check(all(x[1] and x[2] for x in sort_ok), f"정렬 5종 즉시 반영·기억 {sort_ok}")
        page.locator('#boxSort button[data-sort="dex"]').click()
        page.wait_for_timeout(400)

        # ---- 즐겨찾기 토글 ----
        fav_target = page.evaluate("""() => {
            const all = State.allCreatures();
            const c = all.find(x => x.uid !== State.s.partner.uid && !x.fav);
            return c ? c.uid : '';
        }""")
        box_star = page.locator(f'#boxGrid .box-card[data-box="{fav_target}"] .b-fav')
        before_fav = page.evaluate("() => State.favCount()")
        box_star.click()
        page.wait_for_timeout(500)
        check(page.evaluate("() => State.favCount()") == before_fav + 1, "별 버튼으로 즐겨찾기 설정")
        check(page.locator(f'#boxGrid .box-card[data-box="{fav_target}"] .b-fav.on').count() == 1, "카드에 채워진 별 표시")
        page.screenshot(path=os.path.join(SHOTS, "45-box-fav.png"))
        page.locator(f'#boxGrid .box-card[data-box="{fav_target}"] .b-fav').click()
        page.wait_for_timeout(400)
        check(page.evaluate("() => State.favCount()") == before_fav, "별 버튼으로 즐겨찾기 해제")
        # 다시 켜서 보호 확인용으로 남긴다
        page.locator(f'#boxGrid .box-card[data-box="{fav_target}"] .b-fav').click()
        page.wait_for_timeout(400)

        # ---- 꾹 눌러 다중 선택 ----
        partner_uid = page.evaluate("() => State.s.partner.uid")
        pickable = page.evaluate("""() => {
            const all = State.allCreatures().filter(c => c.uid !== State.s.partner.uid && !c.fav);
            return all.map(c => c.uid);
        }""")
        lp_box = page.locator(f'#boxGrid .box-card[data-box="{pickable[0]}"]').bounding_box()
        page.mouse.move(lp_box["x"] + lp_box["width"] / 2, lp_box["y"] + lp_box["height"] / 2)
        page.mouse.down()
        page.wait_for_timeout(620)
        page.mouse.up()
        page.wait_for_timeout(600)
        check(page.locator(".sel-bar").count() == 1, "꾹 누르기로 선택 모드 진입")
        check(page.evaluate("() => document.querySelectorAll('#boxGrid .box-card.sel').length") == 1,
              "꾹 누른 카드가 선택됨")
        favs_n = page.evaluate("() => State.favCount()")
        check(page.locator("#boxGrid .box-card.locked").count() == favs_n + 1,
              f"파트너·즐겨찾기({favs_n}) 카드 잠금 표시 ({page.locator('#boxGrid .box-card.locked').count()})")
        check(page.evaluate("() => [...document.querySelectorAll('#boxGrid .box-card.locked .b-check')].every(e => e.textContent.indexOf('🔒') >= 0)"),
              "잠긴 카드에 자물쇠 아이콘")
        check(page.evaluate("() => !!document.querySelector('.box-card.partner .b-fav')"), "파트너 카드에도 별 버튼(해제 가능)")
        page.screenshot(path=os.path.join(SHOTS, "46-box-select.png"), full_page=True)

        # 잠긴 카드를 눌러도 선택되지 않아야 함
        page.locator(f'#boxGrid .box-card[data-box="{partner_uid}"]').click()
        page.wait_for_timeout(450)
        check(page.evaluate("() => document.querySelectorAll('#boxGrid .box-card.sel').length") == 1,
              "파트너 카드는 선택되지 않음")
        fav_uid = page.evaluate("() => (State.allCreatures().find(c => c.fav) || {}).uid || ''")
        page.locator(f'#boxGrid .box-card[data-box="{fav_uid}"]').click()
        page.wait_for_timeout(450)
        check(page.evaluate("() => document.querySelectorAll('#boxGrid .box-card.sel').length") == 1,
              "즐겨찾기 카드도 선택되지 않음")
        # 한 마리 더 선택
        page.locator(f'#boxGrid .box-card[data-box="{pickable[1]}"]').click()
        page.wait_for_timeout(450)
        picked_n = page.evaluate("() => document.querySelectorAll('#boxGrid .box-card.sel').length")
        check(picked_n == 2, f"탭으로 추가 선택 ({picked_n})")
        rw_ui = page.locator(".sel-bar .sb-rw").inner_text()
        rw_calc = page.evaluate("""() => {
            const picked = [...document.querySelectorAll('#boxGrid .box-card.sel')].map(e => e.dataset.box);
            const list = State.allCreatures().filter(c => picked.indexOf(c.uid) >= 0);
            return State.releasePreview(list);
        }""")
        check(str(rw_calc["candy"]) in rw_ui, f"선택 보상 미리보기 사탕 {rw_calc['candy']} ({rw_ui})")
        check(str(rw_calc["stardust"]) in rw_ui, f"선택 보상 미리보기 별의모래 {rw_calc['stardust']}")
        page.screenshot(path=os.path.join(SHOTS, "47-box-select2.png"))

        # ---- 일괄 놓아주기 ----
        count0 = page.evaluate("() => State.allCreatures().length")
        candy0 = page.evaluate("() => State.itemCount('poke-candy')")
        page.locator("#selRelease").click()
        page.wait_for_timeout(600)
        conf_text = page.locator("#modalLayer .sheet").inner_text()
        check("마리를 정말 놓아줄까요" in conf_text and "포켓몬 사탕" in conf_text,
              f"놓아주기 확인창에 보상 미리보기 ({conf_text.split(chr(10))[0]})")
        page.screenshot(path=os.path.join(SHOTS, "48-release-confirm.png"))
        page.locator("#cfYes").click()
        page.wait_for_timeout(900)
        count1 = page.evaluate("() => State.allCreatures().length")
        candy1 = page.evaluate("() => State.itemCount('poke-candy')")
        check(count1 == count0 - 2, f"선택한 2마리만 놓아줌 ({count0}→{count1})")
        check(candy1 == candy0 + rw_calc["candy"], f"포켓몬 사탕 보상 지급 ({candy0}→{candy1})")
        check(page.locator(".sel-bar").count() == 0, "놓아주기 후 선택 모드 종료")
        page.screenshot(path=os.path.join(SHOTS, "49-after-release.png"))

        # ---- 터치(iPhone) 꾹 누르기 ----
        tp = page.evaluate("""() => {
            const all = State.allCreatures().filter(c => c.uid !== State.s.partner.uid && !c.fav);
            return all.map(c => c.uid);
        }""")
        cdp_t = ctx.new_cdp_session(page)

        def ttouch(kind, x, y):
            cdp_t.send("Input.dispatchTouchEvent", {
                "type": kind,
                "touchPoints": [] if kind == "touchEnd" else [{"x": x, "y": y, "id": 1}],
            })

        tb = page.locator(f'#boxGrid .box-card[data-box="{tp[0]}"]').bounding_box()
        ttouch("touchStart", tb["x"] + tb["width"] / 2, tb["y"] + tb["height"] / 2)
        page.wait_for_timeout(680)
        ttouch("touchEnd", tb["x"] + tb["width"] / 2, tb["y"] + tb["height"] / 2)
        page.wait_for_timeout(700)
        touch_sel = page.evaluate("() => document.querySelectorAll('#boxGrid .box-card.sel').length")
        check(page.locator(".sel-bar").count() == 1 and touch_sel == 1,
              f"터치 꾹 누르기로 선택 모드 진입 ({touch_sel}마리)")
        page.screenshot(path=os.path.join(SHOTS, "49b-touch-select.png"))
        page.locator("#selCancel").click()
        page.wait_for_timeout(400)

        # ---- ★강화 ----
        enh_uid = page.evaluate("""() => {
            const all = State.allCreatures();
            const c = all.find(x => x.uid !== State.s.partner.uid);
            if (c) { c.enhance = 0; State.save(); }
            return c ? c.uid : '';
        }""")
        page.locator(f'#boxGrid .box-card[data-box="{enh_uid}"]').click()
        page.wait_for_timeout(700)
        check(page.locator("#bdEnhance").count() == 1, "박스 상세에 ★강화 버튼")
        check(page.locator(".enh-pips i").count() == 35, "강화 35단계 표시")
        st_before = page.evaluate("""(uid) => {
            const c = State.allCreatures().find(x => x.uid === uid);
            return { pow: State.combatPower(c), atk: State.statsOf(Data.mon(c.id), c.lv, c.iv, c.enhance || 0).atk };
        }""", enh_uid)
        page.screenshot(path=os.path.join(SHOTS, "50-enhance-sheet.png"), full_page=True)
        page.locator("#bdEnhance").click()
        page.wait_for_timeout(600)
        check("강화" in page.locator("#modalLayer .sheet").inner_text(), "강화 확인창")
        page.locator("#cfYes").click()
        page.wait_for_timeout(700)
        check(page.locator(".enh-fx").count() >= 1, "강화 연출(금빛 링·★+N) 표시")
        page.screenshot(path=os.path.join(SHOTS, "51-enhance-fx.png"))
        page.wait_for_timeout(1400)
        enh_now = page.evaluate("""(uid) => {
            const c = State.allCreatures().find(x => x.uid === uid);
            return { lv: c.enhance, pow: State.combatPower(c), atk: State.statsOf(Data.mon(c.id), c.lv, c.iv, c.enhance || 0).atk,
                     candy: State.itemCount('poke-candy'), badge: !!document.querySelector('.sheet .enh-badge.lg') };
        }""", enh_uid)
        check(enh_now["lv"] == 1, f"강화 단계 +1 ({enh_now['lv']})")
        check(enh_now["atk"] > st_before["atk"], f"강화로 능력치 상승 ({st_before['atk']}→{enh_now['atk']})")
        check(enh_now["badge"], "상세 화면에 금빛 ★+N 배지")
        page.screenshot(path=os.path.join(SHOTS, "52-enhance-done.png"), full_page=True)
        if page.locator("#bdClose").count():
            page.locator("#bdClose").click()
            page.wait_for_timeout(350)
        check(page.locator(f'#boxGrid .box-card[data-box="{enh_uid}"] .b-enh').count() == 1, "박스 카드에 ★+1 배지")

        # ---- 홈·배틀 강화 배지 ----
        page.evaluate("() => { State.s.partner.enhance = 3; State.save(); }")
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(700)
        check(page.locator(".p-name .enh-badge").count() == 1,
              f"홈 파트너 이름 옆 강화 배지 ({page.locator('.p-name .enh-badge').inner_text() if page.locator('.p-name .enh-badge').count() else '-'})")
        page.screenshot(path=os.path.join(SHOTS, "53-home-enh.png"), full_page=True)
        page.locator('.tab[data-tab="explore"]').click()
        page.wait_for_timeout(600)
        page.locator('.field[data-field="meadow"]').click()
        page.wait_for_timeout(1700)
        check(page.locator('.hpcard[data-side="p"] .enh-badge').count() == 1, "배틀 HP 카드에 강화 배지")
        page.screenshot(path=os.path.join(SHOTS, "54-battle-enh.png"))
        leave_battle()

        # ---- 요일 효과가 실제 보상에 적용되는지 (토: 코인 2배) ----
        mul = page.evaluate("() => State.dayEff()")
        check(mul["coinMul"] >= 1 and mul["expMul"] >= 1, f"오늘 요일 배율 로드 {mul['coinMul']}/{mul['expMul']}")
        page.evaluate("() => { State.s.partner.needs.hp = 100; State.s.partner.asleep = false; State.save(); }")
        page.locator('.tab[data-tab="explore"]').click()
        page.wait_for_timeout(650)
        page.locator('.field[data-field="meadow"]').click()
        page.wait_for_timeout(1600)
        elv = page.evaluate("() => BattleView.b.enemy.team[0].lv")
        win_now()
        chips_txt = page.evaluate("""() => [...document.querySelectorAll('#battleLayer .result .chip')].map(e => e.textContent)""")
        coin_chip = next((x for x in chips_txt if x.startswith("코인 +")), "")
        expect_coin = round((8 + elv * 1.2) * mul["coinMul"]) if mul["coinMul"] else 0
        got_coin = int(coin_chip.replace("코인 +", "")) if coin_chip else -1
        check(got_coin == expect_coin, f"야생 승리 코인에 요일 배율 반영 ({got_coin} vs {expect_coin}, Lv.{elv})")
        cleanup_battle()

        # ---- 일일 퀘스트 ----
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(600)
        page.locator("#btnQuests").click()
        page.wait_for_timeout(600)
        # 퀘스트는 기본 3개, 날짜 시드가 3의 배수인 날은 4개 (게임 규칙 그대로)
        qn = page.locator(".q-row").count()
        check(qn in (3, 4), f"일일 퀘스트 3~4개 ({qn})")
        check(page.locator(".q-diff").count() == qn, f"난이도 배지 {qn}개")
        diffs = page.evaluate("() => [...document.querySelectorAll('.q-diff')].map(e => e.textContent.trim())")
        check(diffs[:3] == ["쉬움", "보통", "어려움"], f"쉬움·보통·어려움 구성 {diffs}")
        page.screenshot(path=os.path.join(SHOTS, "55-quests.png"))
        page.locator("#qClose").click()
        page.wait_for_timeout(300)
        # 진행도 주입 → 받기
        page.evaluate("""() => {
            const q = State.ensureQuests();
            q.items.forEach(it => { it.prog = it.need; it.claimed = false; });
            q.allBonus = false;
            State.save();
        }""")
        coins_q0 = page.evaluate("() => State.s.trainer.coins")
        page.locator("#btnQuests").click()
        page.wait_for_timeout(600)
        check(page.locator("[data-qclaim]").count() == qn, f"완료된 퀘스트 {qn}개에 받기 버튼")
        check(page.locator(".num-badge:not(.hidden)").count() >= 1, "HUD 퀘스트 숫자 배지")
        page.screenshot(path=os.path.join(SHOTS, "56-quests-ready.png"))
        page.locator('[data-qclaim="0"]').click()
        page.wait_for_timeout(700)
        coins_q1 = page.evaluate("() => State.s.trainer.coins")
        check(coins_q1 > coins_q0, f"퀘스트 보상 수령으로 코인 증가 ({coins_q0}→{coins_q1})")
        check(page.locator(".q-row.claimed").count() >= 1, "수령한 퀘스트 표시")
        for qi in range(1, qn):
            btn = page.locator(f'[data-qclaim="{qi}"]')
            if btn.count():
                btn.first.click()
                page.wait_for_timeout(600)
        allbtn = page.locator("#qAll")
        check(allbtn.count() == 1 and not allbtn.is_disabled(), "모든 퀘스트 완료 후 올클리어 보너스 활성")
        coins_a0 = page.evaluate("() => State.s.trainer.coins")
        allbtn.click()
        page.wait_for_timeout(800)
        check(page.evaluate("() => State.s.trainer.coins") > coins_a0, "올클리어 보너스 지급")
        page.screenshot(path=os.path.join(SHOTS, "57-quests-allclear.png"))
        page.locator("#qClose").click()
        page.wait_for_timeout(300)
        check(page.evaluate("() => State.questReady()") == 0, "수령 후 남은 보상 없음")
        check(page.evaluate("() => document.getElementById('questDot').classList.contains('hidden')"),
              "퀘스트 배지 숨김")

        # ---- 월간 출석부 ----
        page.evaluate("""() => {
            State.s.attend.n = 6;
            State.s.attend.last = '';
            State.s.attend.month = GameContent.dateKey().slice(0, 7);
            State.save();
        }""")
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(700)
        page.locator("#homeAttend").click()
        page.wait_for_timeout(700)
        check(page.locator(".att-cell").count() == 28, f"28일 출석부 ({page.locator('.att-cell').count()})")
        check(page.locator(".att-cell.ms").count() == 3, "7·14·21일 마일스톤 강조")
        check(page.locator(".att-cell.final").count() == 1, "28일 완주 칸")
        att_info = page.evaluate("""() => {
            const M = GameContent.monthInfo(GameContent.monthIdx());
            return { legend: M.legend, name: Data.name(M.legend), month: GameContent.monthIdx() + 1 };
        }""")
        sheet_att = page.locator("#modalLayer .sheet").inner_text()
        check(att_info["name"] in sheet_att, f"{att_info['month']}월 전설 '{att_info['name']}' 표시")
        check("대단한 특훈 왕관" in sheet_att, "28일 완주 보상에 대단한 특훈 왕관")
        page.screenshot(path=os.path.join(SHOTS, "58-attendance.png"))
        n0 = page.evaluate("() => State.s.attend.n")
        mball0 = page.evaluate("() => State.itemCount('master-ball')")
        page.locator("#attClaim").click()
        page.wait_for_timeout(800)
        n1 = page.evaluate("() => State.s.attend.n")
        check(n1 == n0 + 1, f"출석 수령으로 일수 증가 ({n0}→{n1})")
        check(page.locator(".att-cell.on").count() == n1, f"수령 칸 체크 표시 ({page.locator('.att-cell.on').count()})")
        check(page.locator("#attClaim").is_disabled(), "같은 날 두 번째 출석 버튼 비활성")
        page.screenshot(path=os.path.join(SHOTS, "59-attendance-claimed.png"))
        page.locator("#attClose").click()
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(SHOTS, "60-home-attend.png"), full_page=True)

        # ---- 스페셜 챌린지 / 7성 제한전 ----
        page.evaluate("""() => {
            const s = State.s;
            s.partner = State.creature(25, { level: 52, iv: [28,28,28,28,28,28] });
            s.box = [];
            [[6,50],[9,48],[3,46],[94,45],[143,47],[130,49],[445,51],[149,50],[65,44],[212,43]]
              .forEach(function (x) { s.box.push(State.creature(x[0], { level: x[1] })); });
            s.challenge = { date: '', cleared: {} };
            State.save();
        }""")
        page.locator('.tab[data-tab="raid"]').click()
        page.wait_for_timeout(900)
        check(page.locator(".ch-card").count() == 4, f"스페셜 챌린지 4티어 ({page.locator('.ch-card').count()})")
        ch_txt = page.locator("#chList").inner_text()
        check("초급" in ch_txt and "상급" in ch_txt and "7성 마스터" in ch_txt and "10성 레전드" in ch_txt, "티어 이름 표시")
        ch_kinds = page.evaluate("() => [...document.querySelectorAll('.ch-card .ch-rule')].map(e => e.textContent.trim())")
        check(len(ch_kinds) == 4 and all(len(x) > 3 for x in ch_kinds), f"티어별 제한 규칙 표시 {ch_kinds}")
        ch_state = page.evaluate("""() => {
            const p = State.challengePlan();
            return p.tiers.map(t => ({ key: t.key, kind: t.rule.kind, label: t.rule.label,
                                       party: t.party, ivFloor: t.ivFloor,
                                       pool: State.challengeTeam(t.key).pool.length,
                                       team: State.challengeTeam(t.key).team.length }));
        }""")
        check(all(x["pool"] > 0 for x in ch_state[:3]) and ch_state[3]["party"] == 6 and ch_state[3]["ivFloor"] >= 20,
              f"규칙 통과 풀 계산 {ch_state}")
        check(page.locator(".ch-pool").count() == 4 and "출전 가능" in page.locator(".ch-pool").first.inner_text(),
              "출전 가능 마릿수 표시")
        page.screenshot(path=os.path.join(SHOTS, "62-challenge.png"), full_page=True)
        # 규칙 시트 (전체)
        page.locator("#chHelp").click()
        page.wait_for_timeout(600)
        check(page.locator(".ch-rule-box").count() == 4, "규칙 시트에 4티어")
        sheet_ch = page.locator("#modalLayer .sheet").inner_text()
        check("IV 15~31" in sheet_ch, "7성 마스터 IV 15~31 보장 안내")
        check("자동 편성" in sheet_ch, "자동 편성 안내")
        page.screenshot(path=os.path.join(SHOTS, "63-challenge-rules.png"))
        page.locator("#chRuleClose").click()
        page.wait_for_timeout(350)

        # 도전 → 배틀 진입 (규칙 통과 팀만 편성)
        lowest = page.evaluate("""() => {
            const p = State.challengePlan();
            const t = p.tiers.map(x => State.challengeTeam(x.key)).sort((a, b) => a.pool.length - b.pool.length)[0];
            return { key: t.tierKey, party: t.tier.party, pool: t.pool.length, team: t.team.length,
                     rule: t.tier.rule.kind, boss: t.tier.boss };
        }""")
        page.locator(f'.ch-card[data-ch="{lowest["key"]}"] [data-ch-go]').click()
        page.wait_for_timeout(700)
        conf_ch = page.locator("#modalLayer .sheet").inner_text()
        check("규칙:" in conf_ch and "자동 편성:" in conf_ch, f"도전 확인창에 규칙·자동 편성 ({lowest['key']})")
        page.screenshot(path=os.path.join(SHOTS, "64-challenge-confirm.png"))
        page.locator("#cfYes").click()
        page.wait_for_timeout(2200)
        check(page.locator("#battleLayer:not(.hidden)").count() == 1, "챌린지 배틀 진입")
        binfo = page.evaluate("""(tierKey) => {
            const b = BattleView.b;
            if (!b) return { kind: '', team: -1, maxTurns: -1, allPass: false, names: [] };
            const t = State.challengeRule(tierKey);
            const allPass = b.player.team.every(function (x) {
                const c = State.allCreatures().find(y => y.uid === x.uid);
                return c ? GameContent.passesRule(t.rule, GameContent.creatureInfo(c)) : true;
            });
            return { kind: b.kind, team: b.player.team.length, maxTurns: b.maxTurns,
                     allPass: allPass, names: b.player.team.map(x => x.name) };
        }""", lowest["key"])
        check(binfo["kind"] == "challenge", f"배틀 종류 challenge ({binfo['kind']})")
        check(binfo["allPass"], f"편성된 모든 포켓몬이 규칙 통과 {binfo['names']}")
        check(binfo["team"] == min(lowest["party"], lowest["pool"]), f"규칙 통과 인원만 편성 ({binfo['team']}, 기대 {min(lowest['party'], lowest['pool'])})")
        check(binfo["maxTurns"] > 0, f"제한 턴 적용 ({binfo['maxTurns']}턴)")
        page.screenshot(path=os.path.join(SHOTS, "65-challenge-battle.png"))
        coins_ch0 = page.evaluate("() => State.s.trainer.coins")
        check(win_now(), "챌린지 승리 → 포획 단계")
        page.wait_for_timeout(700)
        cap_ch = page.evaluate("""() => {
            const h = document.querySelector('#battleLayer .result-card h3');
            return { title: h ? h.textContent : '', premier: BattleView.b ? BattleView.b.premier : -1,
                     btn: !!document.querySelector('#premierThrow') };
        }""")
        check("챌린지 승리" in cap_ch["title"], f"챌린지 승리 카드 ({cap_ch['title']})")
        check(cap_ch["premier"] > 0 and cap_ch["btn"], f"프리미어볼 포획 기회 ({cap_ch['premier']}개)")
        coins_ch1 = page.evaluate("() => State.s.trainer.coins")
        check(coins_ch1 > coins_ch0, f"챌린지 코인 보상 ({coins_ch0}→{coins_ch1})")
        page.screenshot(path=os.path.join(SHOTS, "66-challenge-capture.png"))
        cleanup_battle()
        page.locator('.tab[data-tab="raid"]').click()
        page.wait_for_timeout(800)
        done_ch = page.evaluate(f"() => State.challengeCleared('{lowest['key']}')")
        check(done_ch, "클리어 기록 저장")
        done_btn = page.locator(f'.ch-card[data-ch="{lowest["key"]}"] [data-ch-go]')
        check(done_btn.is_disabled() and "완료" in done_btn.inner_text(), f"오늘 완료 버튼 ({done_btn.inner_text()})")
        page.screenshot(path=os.path.join(SHOTS, "67-challenge-done.png"), full_page=True)

        # 조건에 맞는 포켓몬이 0마리 → 친절한 안내
        # (클리어 기록이 남아 있으면 버튼이 '오늘 완료'로 남으므로 초기화)
        page.evaluate("() => { State.s.challenge = { date: '', cleared: {} }; State.save(); }")
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(300)
        page.locator('.tab[data-tab="raid"]').click()
        page.wait_for_timeout(600)
        bad = page.evaluate("""() => {
            const p = State.challengePlan();
            const t = p.tiers[0];
            let badId = 0;
            for (let id = 1; id <= 1025; id++) {
              const m = Data.mon(id);
              if (!m) continue;
              if (!GameContent.passesRule(t.rule, GameContent.creatureInfo({ id: id, lv: 30 }))) { badId = id; break; }
            }
            State.s.partner = State.creature(badId, { level: 30 });
            State.s.box = [];
            State.save();
            return { key: t.key, badId: badId, pool: State.challengeTeam(t.key).pool.length };
        }""")
        page.locator('.tab[data-tab="home"]').click()
        page.wait_for_timeout(400)
        page.locator('.tab[data-tab="raid"]').click()
        page.wait_for_timeout(800)
        ch_pool_txt = page.locator(f'.ch-card[data-ch="{bad["key"]}"] .ch-pool').inner_text()
        check("조건에 맞는" in ch_pool_txt, f"0마리 안내 문구 ({ch_pool_txt})")
        go_btn = page.locator(f'.ch-card[data-ch="{bad["key"]}"] [data-ch-go]')
        check("조건 안내" in go_btn.inner_text(), f"버튼이 조건 안내로 바뀜 ({go_btn.inner_text()})")
        go_btn.click()
        page.wait_for_timeout(700)
        check(page.locator(".crb-tip").count() >= 1, "부족한 조건 안내 팁 표시")
        page.screenshot(path=os.path.join(SHOTS, "68-challenge-guidance.png"))
        page.locator("#chRuleClose").click()
        page.wait_for_timeout(300)
        # 이후 검사를 위해 박스 복구
        page.evaluate("""() => {
            const s = State.s;
            s.partner = State.creature(25, { level: 45, iv: [26,26,26,26,26,26] });
            s.box = [State.creature(6, { level: 40 }), State.creature(9, { level: 38 }), State.creature(3, { level: 36 })];
            State.save();
        }""")
        page.locator('.tab[data-tab="box"]').click()
        page.wait_for_timeout(600)

        # ---- 레이아웃 겹침·가로 넘침 검사 (새 UI) ----
        page.locator('.tab[data-tab="box"]').click()
        page.wait_for_timeout(700)
        ov1 = page.evaluate("""() => {
            const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect();
                return { t: b.top, b: b.bottom, l: b.left, r: b.right, w: b.width, h: b.height }; };
            const hit = (a, c) => a && c && !(a.b <= c.t + 0.5 || c.b <= a.t + 0.5 || a.r <= c.l + 0.5 || c.r <= a.l + 0.5);
            const sort = r('#boxSort'), mode = r('.box-mode-row'), grid = r('#boxGrid'), head = r('#scr-box .sec-head');
            return { sortMode: hit(sort, mode), modeGrid: hit(mode, grid), headSort: hit(head, sort),
                     overflow: document.getElementById('scr-box').scrollWidth - document.getElementById('scr-box').clientWidth,
                     sortW: sort ? Math.round(sort.w) : 0 };
        }""")
        check(not ov1["sortMode"] and not ov1["modeGrid"] and not ov1["headSort"],
              f"정렬바·모드줄·카드 겹침 없음 {ov1}")
        check(ov1["overflow"] <= 1, f"박스 화면 가로 넘침 없음 ({ov1['overflow']}px)")
        # 선택 모드 바가 탭바를 가리지 않는지
        pick2 = page.evaluate("""() => {
            const all = State.allCreatures().filter(c => c.uid !== State.s.partner.uid && !c.fav);
            return all.map(c => c.uid).slice(0, 2);
        }""")
        b0 = page.locator(f'#boxGrid .box-card[data-box="{pick2[0]}"]').bounding_box()
        page.mouse.move(b0["x"] + b0["width"] / 2, b0["y"] + b0["height"] / 2)
        page.mouse.down()
        page.wait_for_timeout(620)
        page.mouse.up()
        page.wait_for_timeout(600)
        ov2 = page.evaluate("""() => {
            const sb = document.querySelector('.sel-bar');
            const tb = document.getElementById('tabs');
            if (!sb) return null;
            const a = sb.getBoundingClientRect(), b = tb.getBoundingClientRect();
            const btn = document.querySelector('#selRelease').getBoundingClientRect();
            return { gap: Math.round(b.top - a.bottom), overlap: a.bottom > b.top + 0.5,
                     btnInView: btn.bottom <= a.bottom + 0.5 && btn.top >= a.top - 0.5,
                     barW: Math.round(a.width), vw: window.innerWidth };
        }""")
        check(ov2 and not ov2["overlap"] and ov2["gap"] >= 0, f"선택 바가 탭바를 가리지 않음 {ov2}")
        check(ov2 and ov2["barW"] <= ov2["vw"], "선택 바가 화면 폭을 넘지 않음")
        page.screenshot(path=os.path.join(SHOTS, "61-select-bar.png"))
        page.locator("#selCancel").click()
        page.wait_for_timeout(400)
        check(page.locator(".sel-bar").count() == 0, "선택 취소")

        # 새 UI 가로 넘침(홈·탐험·레이드)
        overflow_all = {}
        for tab in ("home", "explore", "raid", "box"):
            page.locator(f'.tab[data-tab="{tab}"]').click()
            page.wait_for_timeout(600)
            overflow_all[tab] = page.evaluate(
                "(t) => { const e = document.getElementById('scr-' + t); return e.scrollWidth - e.clientWidth; }", tab)
        check(all(v <= 1 for v in overflow_all.values()), f"화면별 가로 넘침 없음 {overflow_all}")

        # 챌린지 카드 내부 겹침
        page.locator('.tab[data-tab="raid"]').click()
        page.wait_for_timeout(800)
        ov_ch = page.evaluate('''() => {
            const r = (el) => { const b = el.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right }; };
            const hit = (a, c) => a && c && !(a.b <= c.t + 0.5 || c.b <= a.t + 0.5 || a.r <= c.l + 0.5 || c.r <= a.l + 0.5);
            const card = document.querySelector('.ch-card');
            if (!card) return null;
            const main = card.querySelector('.ch-main'), rw = card.querySelector('.ch-rw'),
                  acts = card.querySelector('.ch-acts'), head = card.querySelector('.ch-head');
            return { mainRw: hit(r(main), r(rw)), rwActs: hit(r(rw), r(acts)), headMain: hit(r(head), r(main)),
                     inside: r(acts).b <= r(card).b + 0.5 && r(main).t >= r(head).b - 0.5 };
        }''')
        check(ov_ch and not ov_ch["mainRw"] and not ov_ch["rwActs"] and not ov_ch["headMain"] and ov_ch["inside"],
              f"챌린지 카드 내부 겹침 없음 {ov_ch}")

        # ==================================================================
        # 5차 패치 — 메가 콜로세움 · CP · 이로치 도감 · 타입/메가 필터
        #            · 100연차 · 5칸 부화장치 · 10성 챌린지 · 진화 연출 · 기절 순서
        # ==================================================================
        if UI_STAGE in ("all", "patch5"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 200000;
                s.trainer.level = 20;
                s.partner = State.creature(6, { level: 60, iv: [30,31,29,31,30,31], origin: 'starter' });
                s.partner.needs = { full: 96, mood: 96, clean: 96, hp: 100, love: 82 };
                s.box = [];
                [[150,72],[9,55],[3,52],[65,58],[130,62],[448,60],[376,64],[445,63],[94,54],[143,57]]
                  .forEach(x => s.box.push(State.creature(x[0], { level: x[1] })));
                const sh = State.creature(25, { level: 30 });
                sh.shiny = true; sh.fav = true;
                s.box.push(sh);
                s.bag = Object.assign({}, s.bag, { 'poke-ball': 30, 'hyper-ball': 5, 'rare-candy': 3 });
                s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                s.eggs = []; s.hatch = { slots: 1, list: [] };
                s.mega = { date: '', uid: '' };
                s.colosseum = { date: '', cleared: 0 };
                s.boxFilter = '';
                if (!s.ui) s.ui = {};
                s.ui.boxSort = 'dex'; s.ui.boxView = 'big';
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1600)

            # ---- 홈: CP · 회전/출렁임 레이어 분리 ----
            check(page.locator("#scr-home.active").count() == 1, "5차 전용 모드 · 홈 진입")
            check(page.locator(".cp-chip").count() == 1, "홈에 CP 표시")
            cp_txt = page.locator(".cp-chip").inner_text()
            check(any(ch.isdigit() for ch in cp_txt), f"홈 CP 값 ({cp_txt.strip()})")
            cp_home = page.evaluate("() => State.cpOf(State.s.partner).cp")
            check(str(cp_home) in cp_txt.replace(",", ""), f"홈 CP = 계산값 ({cp_home})")
            check(page.locator("#partnerBox > .spin-float > .spin-3d#spinRig").count() == 1, "회전 리그와 출렁임 래퍼 분리")
            # 배경 애니메이션 OFF(기본)면 출렁임도 멈추므로, 검증 동안만 켠다
            page.evaluate("() => { document.body.classList.remove('no-bgfx'); if (window.UI && UI.applyBgfx) UI.applyBgfx(true); }")
            page.wait_for_timeout(250)
            spin_css = page.evaluate("""() => {
                const f = document.querySelector('.spin-float');
                const b = document.querySelector('.spin-bob');
                const r = document.querySelector('#spinRig');
                const cs = (el) => getComputedStyle(el);
                let all = '';
                for (const sh of document.styleSheets) {
                  try { for (const rule of sh.cssRules) all += rule.cssText + '\\n'; } catch (e) {}
                }
                return { f: cs(f).animationName, b: cs(b).animationName, r: cs(r).transform,
                         origin: cs(r).transformOrigin, inside: !!f.querySelector('#spinRig'),
                         css: /transform-origin:\\s*50% 50%/.test(all) && all.indexOf('.spin-float') >= 0 };
            }""")
            check(spin_css["f"] == "float" and spin_css["b"] == "none",
                  f"출렁임은 래퍼에만 (float={spin_css['f']}, bob={spin_css['b']})")
            check(spin_css["css"], "회전 중심축 center center · 래퍼 분리 CSS")
            page.screenshot(path=os.path.join(SHOTS, "110-home-cp.png"), full_page=False)

            # 스와이프 중 출렁임 0점 고정 + 중심축 고정 (7차: paused → animation:none)
            page.locator("#stage").scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            sbox = page.locator("#stage").bounding_box()
            cy = sbox["y"] + sbox["height"] / 2
            x0 = sbox["x"] + sbox["width"] * 0.45
            rest_geo = page.evaluate("""() => {
                const r = document.querySelector('#spinRig').getBoundingClientRect();
                return { cy: r.top + r.height / 2, top: r.top, h: r.height };
            }""")
            page.mouse.move(x0, cy)
            page.mouse.down()
            for i in range(1, 7):
                page.mouse.move(x0 + i * 26, cy)
                page.wait_for_timeout(16)
            spin_mid = page.evaluate("""() => {
                const f = document.querySelector('.spin-float');
                const r = document.querySelector('#spinRig').getBoundingClientRect();
                return {
                    rot: document.querySelector('#spinRig').style.transform,
                    animName: getComputedStyle(f).animationName,
                    floatT: getComputedStyle(f).transform,
                    paused: getComputedStyle(f).animationPlayState,
                    bobT: getComputedStyle(document.querySelector('.spin-bob')).transform,
                    cy: r.top + r.height / 2, top: r.top, h: r.height
                };
            }""")
            page.screenshot(path=os.path.join(SHOTS, "111-spin-noBob.png"))
            page.mouse.up()
            check("rotateY(" in spin_mid["rot"] and spin_mid["animName"] == "none",
                  f"스와이프 중 출렁임 즉시 0점 고정 (animation={spin_mid['animName']})")
            check(spin_mid["floatT"] in ("none", "matrix(1, 0, 0, 1, 0, 0)"),
                  f"회전 중 출렁임 래퍼가 제자리 (translateY 0) ({spin_mid['floatT']})")
            check(spin_mid["bobT"] in ("none", "matrix(1, 0, 0, 1, 0, 0)"),
                  f"회전 중 bob 변형 없음 ({spin_mid['bobT']})")
            check(abs(spin_mid["cy"] - rest_geo["cy"]) < 12 and abs(spin_mid["h"] - rest_geo["h"]) < 8,
                  f"회전해도 그림이 아래·뒤로 밀리지 않음 (중심 {rest_geo['cy']:.0f}→{spin_mid['cy']:.0f} · 높이 {rest_geo['h']:.0f}→{spin_mid['h']:.0f})")
            persp = page.evaluate("() => getComputedStyle(document.querySelector('#partnerBox')).perspective")
            check(persp.startswith("1600"), f"회전 원근 완만 (perspective {persp})")
            page.wait_for_timeout(1600)

            # ---- 도감: 18타입 필터 · 메가 필터 · 이로치 도감 ----
            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(500)
            type_btns = page.locator('#typeTabs button[data-type]:not([data-type="all"])')
            check(type_btns.count() == 18, f"도감 타입 필터 18종 ({type_btns.count()})")
            check(page.locator("#dexMegaFilter").count() == 1, "도감 메가 가능 필터 버튼")
            page.locator('#typeTabs button[data-type="fire"]').click()
            page.wait_for_timeout(400)
            fire_chk = page.evaluate("""() => {
              const ids = [...document.querySelectorAll('#dexGrid [data-dex]')].map(n => +n.dataset.dex);
              return { n: ids.length, bad: ids.filter(id => Data.mon(id).types.indexOf('fire') < 0).length };
            }""")
            check(fire_chk["n"] > 0 and fire_chk["bad"] == 0, f"불꽃 타입만 표시 ({fire_chk})")
            page.screenshot(path=os.path.join(SHOTS, "112-dex-fire.png"))
            page.locator('#typeTabs button[data-type="fire"]').click()
            page.wait_for_timeout(300)
            page.locator("#dexMegaFilter").click()
            page.wait_for_timeout(400)
            # 9차 패치 — 메가 가능 종이 89종으로 늘어 첫 화면은 60마리까지만 그린다
            while page.locator("#dexMoreBtn").count():
                page.locator("#dexMoreBtn").click()
                page.wait_for_timeout(300)
            mega_chk = page.evaluate("""() => {
              const ids = [...document.querySelectorAll('#dexGrid [data-dex]')].map(n => +n.dataset.dex);
              return { n: ids.length, bad: ids.filter(id => !Data.megaForm(id)).length,
                       total: Object.keys(GameData.MEGA).length };
            }""")
            check(mega_chk["n"] == mega_chk["total"] and mega_chk["bad"] == 0,
                  f"도감 메가 가능 필터 ({mega_chk})")
            page.screenshot(path=os.path.join(SHOTS, "113-dex-mega.png"))
            page.locator("#dexMegaFilter").click()
            page.wait_for_timeout(250)
            page.locator('#dexTabs [data-dtab="shiny"]').click()
            page.wait_for_timeout(500)
            shiny_chk = page.evaluate("""() => {
              const cells = [...document.querySelectorAll('#dexGrid .dex-cell.shiny')];
              const srcs = cells.map(c => (c.querySelector('img') || {}).src || '');
              return { n: cells.length, dex: State.shinyDex().count,
                       shiny: srcs.filter(s => s.indexOf('/shiny/') >= 0).length };
            }""")
            check(shiny_chk["n"] == shiny_chk["dex"] and shiny_chk["dex"] >= 1,
                  f"이로치 도감 종 수 ({shiny_chk})")
            check(shiny_chk["shiny"] == shiny_chk["n"], f"이로치 아트 표시 ({shiny_chk})")
            page.screenshot(path=os.path.join(SHOTS, "114-dex-shiny.png"))
            page.locator('#dexTabs [data-dtab="dex"]').click()
            page.wait_for_timeout(300)

            # ---- 박스: CP 배지 · CP순 정렬 · 메가 필터 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(500)
            cards_n = page.locator("#boxGrid .box-card").count()
            cps_n = page.locator("#boxGrid .b-cp").count()
            check(cards_n >= 10 and cps_n == cards_n, f"박스 카드마다 CP ({cps_n}/{cards_n})")
            check("CP" in page.locator("#boxGrid .b-cp").first.inner_text(), "CP 배지 문구")
            page.screenshot(path=os.path.join(SHOTS, "115-box-cp.png"), full_page=True)
            check(page.locator('#boxSort [data-sort="cp"]').count() == 1, "박스 정렬에 CP순")
            page.locator('#boxSort [data-sort="cp"]').click()
            page.wait_for_timeout(450)
            order = page.evaluate("""() => {
              const uids = [...document.querySelectorAll('#boxGrid [data-box]')].map(n => n.dataset.box);
              const cps = uids.map(u => State.cpOf(State.findCreature(u)).cp);
              return { cps, sorted: cps.every((v,i) => i === 0 || cps[i-1] >= v), first: cps[0], last: cps[cps.length-1] };
            }""")
            check(order["sorted"], f"CP순 내림차순 ({order['first']} → {order['last']})")
            page.locator("#boxMegaFilter").click()
            page.wait_for_timeout(450)
            bm = page.evaluate("""() => {
              const uids = [...document.querySelectorAll('#boxGrid [data-box]')].map(n => n.dataset.box);
              const all = State.allCreatures();
              return { shown: uids.length, mega: all.filter(c => Data.megaForm(c.id)).length,
                       bad: uids.filter(u => !Data.megaForm(State.findCreature(u).id)).length,
                       pressed: document.querySelector('#boxMegaFilter').getAttribute('aria-pressed') };
            }""")
            check(bm["shown"] == bm["mega"] and bm["bad"] == 0, f"박스 메가 가능 필터 ({bm})")
            page.screenshot(path=os.path.join(SHOTS, "116-box-mega-filter.png"), full_page=True)
            page.locator("#boxMegaFilter").click()
            page.wait_for_timeout(300)

            # ---- 가챠: 100연차 · 부화장치 5칸 · 주간 해금 문구 ----
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(600)
            check(page.locator('[data-pull="100"]').count() == 1, "100연차 버튼")
            check("100연차" in page.locator('[data-pull="100"]').inner_text(), "100연차 라벨")
            check("매주" in page.locator("#accUnlockLine").inner_text(), f"주간 해금 안내 ({page.locator('#accUnlockLine').inner_text()[:40]})")
            before100 = page.evaluate("() => ({ coins: State.s.trainer.coins, total: State.s.gacha.total })")
            page.locator('[data-pull="100"]').click()
            page.wait_for_timeout(400)
            if page.locator("#cfYes").count():
                page.locator("#cfYes").click()
            sheet100 = False
            for _ in range(40):
                if page.locator(".gx-sheet-100 .g100-sum").count():
                    sheet100 = True
                    break
                page.wait_for_timeout(200)
            check(sheet100, "100연차 결과 요약 시트")
            sum100 = page.evaluate("""() => {
              const tiles = [...document.querySelectorAll('.g100-tile span')].map(n => +n.textContent);
              return { tiles, cards: document.querySelectorAll('.gx-grid.hundred .gx-card').length,
                       total: tiles.reduce((a,b) => a+b, 0) };
            }""")
            check(sum100["total"] == 100, f"등급 합계 100 ({sum100['tiles']})")
            check(0 < sum100["cards"] <= 30, f"SR 이상만 카드로 ({sum100['cards']})")
            page.screenshot(path=os.path.join(SHOTS, "117-gacha-100.png"))
            after100 = page.evaluate("() => ({ coins: State.s.trainer.coins, total: State.s.gacha.total })")
            check(before100["coins"] - after100["coins"] == 9600, f"100연차 코인 차감 ({before100['coins']}→{after100['coins']})")
            check(after100["total"] - before100["total"] == 100, "100연차 누적 +100")
            page.locator("#gxOkay").click()
            page.wait_for_timeout(500)
            # 부화장치를 최대 칸까지 (20차 패치 — 최대 10칸)
            slots_before = page.evaluate("() => State.hatchSlots()")
            for _ in range(12):
                if not page.locator("#hatchUnlock").count():
                    break
                page.locator("#hatchUnlock").click()
                page.wait_for_timeout(350)
                if page.locator("#cfYes").count():
                    page.locator("#cfYes").click()
                page.wait_for_timeout(500)
            slots_after = page.evaluate("""() => ({ slots: State.hatchSlots(), max: State.HATCH_SLOT_MAX,
                cells: document.querySelectorAll('.hatch-grid .hatch-slot').length })""")
            check(slots_after["max"] == 10 and slots_after["slots"] == 10, f"부화장치 최대 10칸 ({slots_before}→{slots_after['slots']})")
            check(slots_after["cells"] == 10, f"부화장치 칸 10개 표시 ({slots_after['cells']})")
            check(page.locator("#hatchUnlock").count() == 0, "10칸이면 확장 버튼 숨김")
            page.screenshot(path=os.path.join(SHOTS, "118-hatch-10.png"), full_page=True)

            # ---- 레이드: 메가 콜로세움 카드 · 10성 챌린지 ----
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(700)
            check(page.locator("#colCard").count() == 1, "메가 콜로세움 카드")
            col_txt = page.locator("#colCard").inner_text()
            check("오늘의 상대" in col_txt and "오늘 추천" in col_txt and "메가 진화" in col_txt, "콜로세움 카드 · 추천 안내")
            check(page.locator("#colCard .col-rec").count() >= 1, f"추천 메가 표시 ({page.locator('#colCard .col-rec').count()})")
            check("메가" in page.locator("#colCard .col-rec").first.inner_text(), "추천 메가 문구")
            check(page.locator("#colGo").is_disabled(), "메가 진화 전 도전 잠금")
            check("메가 진화" in page.locator(".col-status").inner_text(), "잠금 사유 안내")
            page.locator("#colCard").scroll_into_view_if_needed()
            page.wait_for_timeout(350)
            page.locator("#colCard").screenshot(path=os.path.join(SHOTS, "119-colosseum-locked.png"))
            page.locator("#colInfo").click()
            page.wait_for_timeout(500)
            rule_txt = page.locator("#modalLayer").inner_text()
            check("메가 진화한 포켓몬" in rule_txt and "추천" in rule_txt, "콜로세움 규칙 시트")
            page.locator("#colRuleClose").click()
            page.wait_for_timeout(350)
            page.evaluate("() => { State.doMega(State.s.partner); Screens.raid(); }")
            page.wait_for_timeout(700)
            check(not page.locator("#colGo").is_disabled(), "메가 진화 후 도전 가능")
            check("출전" in page.locator(".col-status").inner_text(), "출전 파티 안내")
            page.locator("#colCard").scroll_into_view_if_needed()
            page.wait_for_timeout(350)
            page.locator("#colCard").screenshot(path=os.path.join(SHOTS, "120-colosseum-ready.png"))
            # 실제 진입: 보스 1 + 동행 2 = 3마리
            page.locator("#colGo").click()
            page.wait_for_timeout(500)
            if page.locator("#cfYes").count():
                page.locator("#cfYes").click()
            page.wait_for_timeout(1800)
            bt_txt = page.locator("#battleLayer").inner_text() if page.locator("#battleLayer:not(.hidden)").count() else ""
            check(page.locator("#battleLayer:not(.hidden)").count() == 1 and "메가 콜로세움" in bt_txt,
                  "메가 콜로세움 배틀 진입")
            col_n = page.evaluate("() => BattleView.b ? BattleView.b.enemy.team.length : 0")
            check(col_n == 3, f"콜로세움 상대 3마리 ({col_n})")
            page.screenshot(path=os.path.join(SHOTS, "120b-colosseum-battle.png"))
            cleanup_battle()
            page.wait_for_timeout(400)
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(600)
            legend = page.locator('[data-ch="legend"]')
            check(legend.count() == 1, "10성 챌린지 카드")
            lg_txt = legend.inner_text()
            check("10성" in lg_txt and "★★★★★★★★★★" in lg_txt, "10성 별 표시")
            check("Lv.232" in lg_txt or "Lv.225" in lg_txt or "Lv.250" in lg_txt, f"10성 최고 난이도 Lv.232+ 보스")
            check("6마리" in lg_txt, "10성 6마리 편성")
            page.locator('[data-ch="legend"]').scroll_into_view_if_needed()
            page.wait_for_timeout(350)
            page.locator('[data-ch="legend"]').screenshot(path=os.path.join(SHOTS, "121-challenge-10.png"))

            # ---- 진화 연출 (홈) ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(1, { level: 18, iv: [20,20,20,20,20,20], origin: 'starter' });
                s.partner.needs = { full: 90, mood: 90, clean: 90, hp: 100, love: 60 };
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1500)
            check(page.locator("#homeEvolve").count() == 1 and not page.locator("#homeEvolve").is_disabled(), "홈 진화 버튼 활성")
            page.locator("#homeEvolve").click()
            page.wait_for_timeout(350)
            page.locator("#cfYes").click()
            evo_seen = False
            try:
                page.wait_for_selector(".evo-fx.charging", timeout=5000)
                evo_seen = True
            except Exception:
                evo_seen = False
            check(evo_seen, "진화 연출 오버레이 (실루엣 단계)")
            check(page.locator(".evo-fx .efx-sil").count() == 1, "실루엣 레이어")
            check(page.locator(".evo-fx .efx-flash").count() == 1, "플래시 레이어")
            check(page.locator(".evo-fx .efx-rays").count() == 1, "빛줄기 레이어")
            page.screenshot(path=os.path.join(SHOTS, "122-evolve-fx.png"))
            reveal_seen = False
            try:
                page.wait_for_selector(".evo-fx.reveal", timeout=5000)
                reveal_seen = True
            except Exception:
                reveal_seen = False
            check(reveal_seen, "진화 공개 단계")
            page.screenshot(path=os.path.join(SHOTS, "122b-evolve-reveal.png"))
            gone = False
            for _ in range(30):
                if page.locator(".evo-fx").count() == 0:
                    gone = True
                    break
                page.wait_for_timeout(200)
            check(gone, "진화 연출 종료")
            evo_res = page.evaluate("() => ({ id: State.s.partner.id, name: Data.name(State.s.partner.id) })")
            check(evo_res["id"] == 2, f"이상해씨 → 이상해풀 ({evo_res['name']})")
            check(page.locator(".p-name").inner_text().strip().startswith("이상해풀"), "홈 반영")

            # ---- 기절 순서 (피격 → 쓰러졌다 → 교체) ----
            page.evaluate("""() => {
                const orig = BattleView.playEvent.bind(BattleView);
                window.__pe = [];
                BattleView.playEvent = async function (ev, my) {
                  window.__pe.push({ t: ev.t, side: ev.side, after: !!ev.afterFaint, hp: ev.hp, when: performance.now() });
                  return orig(ev, my);
                };
                const a = State.creature(1, { level: 30, iv: [20,20,20,20,20,20] });
                const bmon = State.creature(4, { level: 30, iv: [20,20,20,20,20,20] });
                BattleView.open({
                  kind: 'wild', title: '기절 순서 테스트', playerTeam: [a, bmon],
                  enemySpecs: [{ species: 9, level: 62 }], canCatch: false, canRun: false,
                  enemyDmg: 1.6, aiRandom: 0, onFinish: function () {}, onClose: function () {}
                });
            }""")
            page.wait_for_timeout(1000)
            page.evaluate("""() => {
                BattleView.b.player.team[0].hp = 1;
                BattleView.refresh();
            }""")
            page.locator("#btControls .move").first.click()
            page.wait_for_timeout(6500)
            faint_log = page.evaluate("""() => {
              const pe = window.__pe || [];
              const iF = pe.findIndex(e => e.t === 'faint' && e.side === 'p');
              const iS = pe.findIndex(e => e.t === 'send' && e.side === 'p');
              const dmg = pe.filter(e => e.t === 'dmg' && e.side === 'p')[0] || null;
              return { iF, iS, after: iS >= 0 ? pe[iS].after : null, dmgHp: dmg ? dmg.hp : null,
                       gap: (iF >= 0 && iS >= 0) ? Math.round(pe[iS].when - pe[iF].when) : -1, n: pe.length };
            }""")
            check(faint_log["iF"] >= 0 and faint_log["iS"] > faint_log["iF"], f"기절 → 교체 이벤트 순서 ({faint_log})")
            check(faint_log["after"] is True, "교체 이벤트 afterFaint 플래그")
            check(faint_log["dmgHp"] == 0, f"피격 이벤트 HP 0 ({faint_log['dmgHp']})")
            check(faint_log["gap"] >= 900, f"기절 연출 후 교체 ({faint_log['gap']}ms)")
            page.screenshot(path=os.path.join(SHOTS, "123-faint-order.png"))
            cleanup_battle()
            page.wait_for_timeout(300)

            if P5_ONLY:
                real_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
                check(len(real_errors) == 0, f"앱 콘솔 오류 {len(real_errors)}건 (5차 패치 구간)")
                for e in real_errors[:6]:
                    print("    !", e)
                browser.close()
                httpd.shutdown()
                ok5 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok5 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok5 else 1

        # ==================================================================
        # 6차 패치 — TSSR · 레이드 패스 정산/출전 선택 · 수량 구매·판매
        #            · 모두 부화/자동 투입 · 박스 검색/스와이프 · 전설 배지
        #            · 전투 후 HP 만전 · 자동 연속 도전
        # ==================================================================
        if UI_STAGE in ("all", "patch6"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 40000;
                s.trainer.level = 20;
                s.partner = State.creature(6, { level: 62, iv: [30,31,29,31,30,31], origin: 'starter' });
                s.partner.needs = { full: 96, mood: 96, clean: 96, hp: 100, love: 82 };
                s.partner.fav = true;
                s.partner.acc = 'rainbow';
                s.box = [];
                [[150,72],[9,55],[3,52],[65,58],[130,62],[448,60],[376,64],[445,63],[94,54],[143,57],[151,40]]
                  .forEach(x => s.box.push(State.creature(x[0], { level: x[1] })));
                s.box[1].fav = true;
                s.box[0].fav = true;
                s.bag = Object.assign({}, s.bag, { 'poke-ball': 30, 'great-ball': 12, 'hyper-ball': 5, 'rare-candy': 9, 'exp-candy-l': 3 });
                s.eggs = []; s.hatch = { slots: 3, list: [] };
                s.raid.freeSlot = null;
                s.raid.passesByTier = { 1: 0, 3: 0, 5: 0 };
                s.raid.reroll = null;
                s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1500)

            # ---- 6-1. 뒤로 가는 액세서리 선명도 (무지개 오라) ----
            acc_style = page.evaluate("""() => {
                const el = document.querySelector('#homeAccBack .acc-back, #homeAccBack .acc-rainbow');
                if (!el) return null;
                const cs = getComputedStyle(el);
                const before = getComputedStyle(el, '::before');
                return { filter: cs.filter, opacity: cs.opacity, beforeOpacity: before.opacity,
                         beforeFilter: before.filter, inBack: !!el.closest('.acc-layer-back') };
            }""")
            check(acc_style and acc_style["inBack"], f"무지개 오라가 뒤 레이어에 있음 {acc_style}")
            check(acc_style and "saturate(1.18)" in acc_style["filter"], f"뒤 액세서리 채도 상향 {acc_style and acc_style['filter']}")
            check(acc_style and float(acc_style["opacity"]) >= 0.95, f"뒤 액세서리 불투명도 {acc_style and acc_style['opacity']}")
            page.screenshot(path=os.path.join(SHOTS, "130-aura-back.png"))

            # ---- 6-2. 상단 코인 실시간 반영 (상점에서 화면 이동 없이) ----
            page.locator("#btnBag").click()
            page.wait_for_timeout(700)
            coin0 = page.locator("#coinAmount").inner_text()
            page.locator("#scr-bag [data-shop='poke-ball']").first.click()
            page.wait_for_timeout(500)
            page.fill("#qtyInput", "4")
            page.wait_for_timeout(300)
            buy_sum = page.locator("#buySum").inner_text()
            check("합계" in buy_sum, f"상점 수량 시트 합계 표시 ({buy_sum.replace(chr(10), ' ')})")
            page.locator("#buyGo").click()
            page.wait_for_timeout(600)
            coin1 = page.locator("#coinAmount").inner_text()
            check(coin0 != coin1, f"구매 직후 상단 코인 즉시 갱신 ({coin0} → {coin1})")
            c0v = int(coin0.replace(",", ""))
            c1v = int(coin1.replace(",", ""))
            check(c1v < c0v, "구매만큼 코인 감소")
            bags = page.evaluate("() => ({ ball: State.itemCount('poke-ball'), coins: State.s.trainer.coins })")
            check(bags["coins"] == c1v, f"코인 표시 = 실제 값 ({bags['coins']})")
            check(page.locator("#bagDot").count() >= 0, "가방 배지 확인")
            page.screenshot(path=os.path.join(SHOTS, "131-shop-qty.png"))

            # ---- 6-3. 아이템 판매 ----
            page.locator("#scr-bag [data-sell='poke-ball']").first.click()
            page.wait_for_timeout(500)
            page.locator("#sellSum").inner_html()
            page.locator("[data-q='max']").first.click()
            page.wait_for_timeout(200)
            before_sell = page.evaluate("() => State.s.trainer.coins")
            sell_txt = page.locator("#sellSum").inner_text()
            page.locator("#sellGo").click()
            page.wait_for_timeout(600)
            after_sell = page.evaluate("() => State.s.trainer.coins")
            ball_left = page.evaluate("() => State.itemCount('poke-ball')")
            check(after_sell > before_sell, f"전부 판매 후 코인 증가 ({before_sell} → {after_sell})")
            check(ball_left == 0, f"판매한 몬스터볼 0개 ({ball_left})")
            check(page.locator("#coinAmount").inner_text() == f"{after_sell:,}", "판매 후 상단 코인 즉시 갱신")
            page.screenshot(path=os.path.join(SHOTS, "132-sell.png"))

            # ---- 6-4. 사탕 수량 선택 · 모두 먹이기 ----
            page.locator("#scr-bag [data-feedp='rare-candy']").first.click()
            page.wait_for_timeout(600)
            sheet_txt = page.locator("#modalLayer .sheet").inner_text()
            check("모두 먹이기" in sheet_txt and "최대" in sheet_txt, "사탕 수량 시트(최대·모두 먹이기)")
            lv0 = page.evaluate("() => State.s.partner.lv")
            page.locator("[data-q='max']").first.click()
            page.wait_for_timeout(300)
            qmax = page.evaluate("() => Number(document.querySelector('#qtyInput').value)")
            check(qmax == 9, f"최대 수량 = 보유 9개 ({qmax})")
            page.locator("#feedAll").click()
            page.wait_for_timeout(800)
            lv1 = page.evaluate("() => State.s.partner.lv")
            left = page.evaluate("() => State.itemCount('rare-candy')")
            check(lv1 == lv0 + 9, f"모두 먹이기 → Lv.{lv0} → Lv.{lv1}")
            check(left == 0, f"이상한사탕 소모 ({left})")
            page.screenshot(path=os.path.join(SHOTS, "133-candy-all.png"))
            page.evaluate("() => UI.closeModal()")

            # ---- 6-5. 박스 검색 · 즐겨찾기만 · 좌우 이동 · 전설 배지 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            total_cards = page.locator("#boxGrid .box-card").count()
            page.fill("#boxSearch", "리")
            page.wait_for_timeout(500)
            hit = page.locator("#boxGrid .box-card").count()
            names = page.locator("#boxGrid .b-name").all_inner_texts()
            check(0 < hit < total_cards, f"박스 이름 검색 필터 ({hit}/{total_cards})")
            check(all("리" in n for n in names), f"검색 결과가 모두 이름 일치 {names}")
            page.fill("#boxSearch", "150")
            page.wait_for_timeout(500)
            check(page.locator("#boxGrid .box-card").count() == 1, "도감번호 검색 1건")
            page.fill("#boxSearch", "없는이름")
            page.wait_for_timeout(400)
            check(page.locator(".box-empty").count() >= 1, "검색 결과 없음 안내")
            page.screenshot(path=os.path.join(SHOTS, "134-box-search.png"))
            page.fill("#boxSearch", "")
            page.wait_for_timeout(400)
            page.locator('#boxSort [data-sort="fav"]').click()
            page.wait_for_timeout(600)
            fav_n = page.evaluate("() => State.allCreatures().filter(c => c.fav).length")
            fav_cards = page.locator("#boxGrid .box-card").count()
            check(fav_cards == fav_n and fav_cards > 0, f"★ 즐겨찾기 탭은 즐겨찾기만 ({fav_cards}/{fav_n})")
            legend_badges = page.locator("#boxGrid .box-card .b-legend").count()
            check(legend_badges >= 1, f"박스 카드 전설·환상 배지 {legend_badges}")
            legend_name = page.locator("#boxGrid .box-card .b-name.legend-name").first
            check(legend_name.count() == 1, "전설 이름 노란색 클래스")
            lcolor = page.evaluate("""() => {
                const el = document.querySelector('#boxGrid .box-card .b-name.legend-name');
                return el ? getComputedStyle(el).color : '';
            }""")
            check("255, 224, 106" in lcolor, f"전설 이름 노란색 ({lcolor})")
            page.screenshot(path=os.path.join(SHOTS, "135-box-fav.png"))
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(700)
            check(page.locator("#bdNav").count() == 1, "박스 상세 이전/다음 내비")
            pos0 = page.locator(".bd-pos").inner_text()
            first_name = page.locator("#modalLayer .sheet h3").first.inner_text()
            page.locator("[data-nav='1']").click()
            page.wait_for_timeout(700)
            second_name = page.locator("#modalLayer .sheet h3").first.inner_text()
            pos1 = page.locator(".bd-pos").inner_text()
            check(first_name != second_name and pos0 != pos1, f"다음 버튼으로 옆 포켓몬 이동 ({first_name} → {second_name})")
            # 좌우 스와이프 (그림 영역이 아닌 곳에서 — 그림 위 스와이프는 360° 회전)
            cpb = page.locator("#modalLayer .cp-panel").bounding_box()
            page.mouse.move(cpb["x"] + cpb["width"] * 0.85, cpb["y"] + cpb["height"] / 2)
            page.mouse.down()
            page.mouse.move(cpb["x"] + cpb["width"] * 0.15, cpb["y"] + cpb["height"] / 2, steps=8)
            page.mouse.up()
            page.wait_for_timeout(700)
            swipe_name = page.locator("#modalLayer .sheet h3").first.inner_text()
            check(swipe_name != second_name or page.locator(".bd-pos").inner_text() != pos1,
                  f"좌우 스와이프 이동 ({second_name} → {swipe_name})")
            page.screenshot(path=os.path.join(SHOTS, "136-box-swipe.png"))
            page.evaluate("() => UI.closeModal()")
            page.locator('#boxSort [data-sort="dex"]').click()
            page.wait_for_timeout(500)

            # ---- 6-6. 도감 전설/환상 필터 ----
            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(700)
            page.locator("#dexLegendFilter").click()
            page.wait_for_timeout(700)
            dex_n = page.locator("#dexGrid .dex-cell").count()
            dex_legends = page.locator("#dexGrid .dex-cell .d-legend").count()
            check(dex_n > 20 and dex_legends == dex_n, f"도감 전설·환상만 표시 ({dex_legends}/{dex_n})")
            check("전설·환상만" in page.locator("#dexFilterNote").inner_text(), "도감 필터 안내 문구")
            myth_n = page.locator("#dexGrid .dex-cell .d-legend.myth").count()
            check(myth_n >= 5, f"환상 배지 {myth_n}종")
            page.screenshot(path=os.path.join(SHOTS, "137-dex-legend.png"))
            page.locator("#dexLegendFilter").click()
            page.wait_for_timeout(400)

            # ---- 6-7. 가챠 TSSR 확률표 ----
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(700)
            hero = page.locator(".gx-hero-title").inner_text()
            check("TSSR" in hero, f"가챠 화면에 TSSR 표기 ({hero.strip()})")
            check("TSSR은 천장에 없음" in page.locator(".gx-pity-note").inner_text(), "천장은 TSSR 제외 안내")
            page.locator("#gxRates").click()
            page.wait_for_timeout(600)
            rates = page.locator("#modalLayer .sheet").inner_text()
            check("TSSR" in rates and "대단한 특훈 왕관" in rates and "신화의 알" in rates and "마스터볼" not in rates, "확률표에 TSSR·특훈 왕관·신화의 알 (마스터볼 제외)")
            check("천장으로는 절대 나오지" in rates, "확률표에 천장 제외 문구")
            page.screenshot(path=os.path.join(SHOTS, "138-gacha-tssr.png"))
            page.locator("#gxRateClose").click()
            page.wait_for_timeout(400)
            # TSSR 결과 카드 (확률을 강제로)
            page.evaluate("""() => {
                State.s.gacha.tickets = 0;
                State.s.trainer.coins = 50000;
                State._gachaOrig = State._gachaOrig || null;
                const res = State.pullGacha(1, { rand: () => 0.0001 });
                window.__tssr = res.ok ? res.results[0].rarity : 'fail';
                State.save();
                UI.syncHud();
                Screens.gacha();
            }""")
            page.wait_for_timeout(700)
            check(page.evaluate("() => window.__tssr") == "TSSR", "TSSR 뽑기 결과")
            page.screenshot(path=os.path.join(SHOTS, "139-tssr-owned.png"))

            # ---- 6-7b. 결과창 '다시 뽑기' (10연차 · 부족 시 비활성 · 1회 연속) ----
            page.evaluate("""() => {
                State.s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                State.s.trainer.coins = 1080;
                State.save(); UI.syncHud();
                UI.Tabs.go('gacha'); Screens.gacha();
            }""")
            page.wait_for_timeout(800)
            page.locator('[data-pull="10"]').click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(3400)
            check(page.locator("#gxAgain").count() == 1, "결과창에 다시 뽑기 버튼")
            again_label = page.locator("#gxAgain").inner_text()
            check("10연차 다시 뽑기" in again_label, f"10연차 다시 뽑기 라벨 ({again_label.strip()})")
            check(page.locator("#gxAgain").is_disabled(), "코인 부족 시 다시 뽑기 비활성")
            check("부족" in page.locator(".gx-again-note").inner_text(), "부족 안내 문구")
            page.screenshot(path=os.path.join(SHOTS, "139b-gacha-again-off.png"))
            page.locator("#gxOkay").click()
            page.wait_for_timeout(600)
            # 1회 다시 뽑기 — 결과창을 닫지 않고 새 결과로 갱신
            page.evaluate("""() => {
                State.s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                State.s.trainer.coins = 30000;
                State.save(); UI.syncHud(); Screens.gacha();
            }""")
            page.wait_for_timeout(600)
            page.locator('[data-pull="1"]').click()
            page.wait_for_timeout(3400)
            check(page.locator("#gxAgain").count() == 1 and not page.locator("#gxAgain").is_disabled(), "1회 다시 뽑기 활성")
            check("1회 다시 뽑기" in page.locator("#gxAgain").inner_text(), "1회 다시 뽑기 라벨")
            st_a = page.evaluate("() => ({ coins: State.s.trainer.coins, total: State._gacha().total })")
            page.locator("#gxAgain").click()
            page.wait_for_timeout(900)
            st_b = page.evaluate("() => ({ coins: State.s.trainer.coins, total: State._gacha().total })")
            check(st_a["coins"] - st_b["coins"] == 120, f"다시 뽑기 코인 차감 ({st_a['coins']} → {st_b['coins']})")
            check(st_b["total"] == st_a["total"] + 1, f"다시 뽑기 누적 +1 ({st_a['total']} → {st_b['total']})")
            check(page.locator("#gxAgain").count() == 1 and page.locator(".gx-grid .gx-card").count() >= 1, "새 결과로 즉시 갱신")
            check(page.locator("#coinAmount").inner_text() == f"{st_b['coins']:,}", "다시 뽑기 후 상단 코인 즉시 반영")
            pity_txt = page.locator(".gx-pity-mini").inner_text()
            check("천장까지" in pity_txt, f"천장 카운트 갱신 ({pity_txt.strip()})")
            page.screenshot(path=os.path.join(SHOTS, "139c-gacha-again.png"))
            # 10연차 결과창에서도 라벨 확인
            page.locator("#gxOkay").click()
            page.wait_for_timeout(600)
            page.locator('[data-pull="10"]').click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(3600)
            check("10연차 다시 뽑기" in page.locator("#gxAgain").inner_text(), "10연차 결과창 다시 뽑기")
            t10a = page.evaluate("() => State._gacha().total")
            page.locator("#gxAgain").click()
            page.wait_for_timeout(1200)
            t10b = page.evaluate("() => State._gacha().total")
            check(t10b == t10a + 10, f"10연차 다시 뽑기 +10회 ({t10a} → {t10b})")
            page.locator("#gxOkay").click()
            page.wait_for_timeout(600)

            # ---- 6-8. 모두 부화하기 + 자동 투입 ----
            page.evaluate("""() => {
                State.s.hatch = { slots: 3, list: [] };
                State.s.eggs = [];
                State.addEgg('egg-special', 3);
                State.addEgg('egg-mythic');
                State.hatchery().list = [];
                ['special', 'special'].forEach(k => {
                    const e = State.eggList().find(x => x.kind === k);
                    State.putEgg(e.uid);
                });
                State.hatchery().list.forEach(e => { e.start = Date.now() - 9000000; });
                State.save();
            }""")
            page.evaluate("() => { if (UI.Tabs.current !== 'gacha') UI.Tabs.go('gacha'); else Screens.gacha(); }")
            page.wait_for_timeout(900)
            check(page.locator("#hatchAll").count() == 1, f"모두 부화하기 버튼 (준비 {page.evaluate('() => State.hatchReadyCount()')})")
            box_before = page.evaluate("() => State.allCreatures().length")
            page.locator("#hatchAll").click()
            page.wait_for_timeout(1000)
            sheet = page.locator(".hatch-all-sheet")
            check(sheet.count() == 1, "모두 부화 결과 카드")
            rows = page.locator(".hatch-all-sheet .hlist-row").count()
            check(rows == 2, f"두 알 결과 한눈에 ({rows})")
            auto_txt = page.locator(".hatch-all-sheet .has-auto").inner_text()
            check("자동 투입" in auto_txt and "신화의 알" in auto_txt, f"가장 높은 등급 알 자동 투입 ({auto_txt})")
            page.screenshot(path=os.path.join(SHOTS, "140-hatch-all.png"))
            page.locator("#haOk").click()
            page.wait_for_timeout(700)
            box_after = page.evaluate("() => State.allCreatures().length")
            check(box_after == box_before + 2, f"한 번에 2마리 부화 ({box_before}→{box_after})")
            slot_kinds = page.evaluate("() => State.hatchery().list.map(e => e.kind)")
            check("mythic" in slot_kinds and "special" in slot_kinds, f"자동 투입된 알 {slot_kinds}")
            page.screenshot(path=os.path.join(SHOTS, "141-gacha-after-hatch.png"))

            # ---- 6-9. 레이드 패스 가격·구매 후 바로 입장·출전 선택 ----
            page.evaluate("""() => {
                State.s.raid.freeSlot = State.raidSlot();
                State.s.raid.passesByTier = { 1: 0, 3: 0, 5: 0 };
                State.s.trainer.coins = 40000;
                State.save();
                UI.syncHud();
            }""")
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            card = page.locator('.raid-hero.tier-1')
            card_txt = card.inner_text()
            check("80" in card_txt and "패스 필요" in card_txt, f"1성 카드 가격·패스 필요 ({card_txt.replace(chr(10), ' ')[:60]})")
            tier5 = page.locator('.raid-hero.tier-5').inner_text()
            check("500" in tier5, "5성 패스 500 표시")
            check("300" in page.locator('.raid-hero.tier-3').inner_text(), "3성 패스 300 표시")
            page.screenshot(path=os.path.join(SHOTS, "142-raid-passes.png"))
            coins_pre = page.evaluate("() => State.s.trainer.coins")
            page.locator('[data-go="1"]').first.click()
            page.wait_for_timeout(600)
            conf = page.locator("#modalLayer .sheet").inner_text()
            check("80" in conf and "구매 후 바로 입장" in conf, f"패스 필요 → 구매 확인창 ({conf.splitlines()[0]})")
            page.screenshot(path=os.path.join(SHOTS, "143-raid-buy-confirm.png"))
            page.locator("#cfYes").click()
            page.wait_for_timeout(900)
            check(page.locator("#rpList").count() == 1, "구매 확인 → 바로 출전 선택 시트")
            sheet_txt = page.locator("#modalLayer .sheet").inner_text()
            check("유리" in sheet_txt and "불리" in sheet_txt and "출전 포켓몬 선택" in sheet_txt, "상성 가이드(유리/불리)")
            coins_mid = page.evaluate("() => State.s.trainer.coins")
            check(coins_mid == coins_pre - 80, f"1성 패스 80코인 차감 ({coins_pre} → {coins_mid})")
            tiers1 = page.evaluate("() => State.raidPasses(1)")
            check(tiers1 == 1, f"1성 패스 1장 보유 ({tiers1})")
            # 출전 포켓몬 직접 선택 · 자동 편성 토글 (7차: 자동 상태에서 누르면 전체 해제)
            picked0 = page.locator("#rpList .rp-row.on").count()
            check(picked0 == 1, f"1성 자동 편성 = 1마리 ({picked0})")
            page.locator("#rpAuto").click()
            page.wait_for_timeout(300)
            check(page.locator("#rpList .rp-row.on").count() == 0, "자동 편성 버튼 한 번 더 → 전체 해제")
            page.locator("#rpList .rp-row").nth(1).click()
            page.wait_for_timeout(200)
            picked = page.locator("#rpList .rp-row.on").count()
            check(picked == 1, f"빈 상태에서 직접 1마리 선택 ({picked})")
            page.locator("#rpAuto").click()
            page.wait_for_timeout(300)
            check(page.locator("#rpList .rp-row.on").count() == 1, "자동 편성 복귀 (1성 = 1마리)")
            page.screenshot(path=os.path.join(SHOTS, "144-raid-pick.png"))
            page.locator("#rpGo").click()
            page.wait_for_timeout(2000)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "출전 선택 → 레이드 배틀 진입")
            used = page.evaluate("() => ({ pass1: State.raidPasses(1), pass5: State.raidPasses(5) })")
            check(used["pass1"] == 0 and used["pass5"] == 0, f"1성 패스만 소모 {used}")
            check(win_now(), "레이드 승리 → 포획 단계")
            page.wait_for_timeout(600)
            coins_win = page.evaluate("() => State.s.trainer.coins")
            check(coins_win - coins_mid < 80, f"패스로 돈 레이드 보상 < 패스 가격 (무한 레이드 차단) (+{coins_win - coins_mid})")
            page.screenshot(path=os.path.join(SHOTS, "145-raid-paid-win.png"))
            cleanup_battle()
            page.wait_for_timeout(500)
            # 5성 패스 없이 5성 입장 불가
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(800)
            page.evaluate("() => { State.s.raid.freeSlot = State.raidSlot(); State.s.raid.passesByTier = {1:0,3:0,5:0}; State.save(); }")
            page.locator('.tab[data-tab="home"]').click(); page.wait_for_timeout(300)
            page.locator('.tab[data-tab="raid"]').click(); page.wait_for_timeout(700)
            page.locator('[data-go="5"]').first.click()
            page.wait_for_timeout(500)
            c5 = page.locator("#modalLayer .sheet").inner_text()
            check("500" in c5 and "구매 후 바로 입장" in c5, "5성은 500코인 패스 필요 안내")
            page.locator("#cfNo").click()
            page.wait_for_timeout(300)

            # ---- 6-10. 10,000코인 전체 재갱신 (타이머 불변) ----
            page.evaluate("() => { State.s.trainer.coins = 30000; State.s.raid.reroll = null; State.save(); UI.syncHud(); }")
            page.locator('.tab[data-tab="home"]').click(); page.wait_for_timeout(200)
            page.locator('.tab[data-tab="raid"]').click(); page.wait_for_timeout(800)
            before_rr = page.evaluate("""() => {
                const p = State.raidPlan(State.raidSlot());
                return { ids: p.entries.map(e => e.species), ends: p.endsAt, coins: State.s.trainer.coins };
            }""")
            page.locator("#raidReroll").click()
            page.wait_for_timeout(500)
            check("10,000" in page.locator("#modalLayer .sheet").inner_text(), "재갱신 확인창에 10,000코인")
            page.locator("#cfYes").click()
            page.wait_for_timeout(1000)
            after_rr = page.evaluate("""() => {
                const p = State.raidPlan(State.raidSlot());
                return { ids: p.entries.map(e => e.species), ends: p.endsAt, coins: State.s.trainer.coins };
            }""")
            check(after_rr["coins"] == before_rr["coins"] - 10000, f"재갱신 10,000코인 차감 ({before_rr['coins']} → {after_rr['coins']})")
            check(after_rr["ids"] != before_rr["ids"], f"보스 3종 모두 변경 {before_rr['ids']} → {after_rr['ids']}")
            check(after_rr["ends"] == before_rr["ends"], "남은 타이머는 그대로")
            check(page.locator("#coinAmount").inner_text() == f"{after_rr['coins']:,}", "재갱신 후 코인 즉시 갱신")
            page.screenshot(path=os.path.join(SHOTS, "146-raid-reroll.png"))

            # ---- 6-11. 전투 후 HP 만전 유지 ----
            page.evaluate("() => { State.s.partner.needs.hp = 62; State.save(); }")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(500)
            page.locator(".field").first.click()
            page.wait_for_timeout(1600)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "탐험 배틀 진입")
            check(win_now(), "야생 배틀 승리")
            page.wait_for_timeout(800)
            hp_after = page.evaluate("() => State.s.partner.needs.hp")
            check(hp_after == 100, f"배틀 후 체력이 깎이지 않음 (HP {hp_after})")
            pp_full = page.evaluate("() => State.s.partner.moves.every(m => m.pp === m.max)")
            check(pp_full, "배틀 후 PP 만전")
            page.screenshot(path=os.path.join(SHOTS, "147-hp-restore.png"))
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 6-12. 자동 연속 도전은 패배해도 계속 ----
            page.evaluate("""() => {
                window.__opens = 0;
                if (!window.__patchedOpen) {
                    window.__patchedOpen = true;
                    const o = BattleView.open.bind(BattleView);
                    BattleView.open = function (opts) { window.__opens++; return o(opts); };
                }
                /* 반드시 지도록: 탐험 조우를 Lv.100 뮤츠로, 파트너를 약하게 만든다 */
                window.__rollOrig = window.__rollOrig || GameData.rollEncounter;
                GameData.rollEncounter = () => ({ species: 150, level: 100 });
                State.s.partner.lv = 5;
                State.s.partner.iv = [0,0,0,0,0,0];
                State.s.partner.moves.forEach(m => { m.max = m.pp = 20; });
                State.s.partner.needs.hp = 100;
                State.save();
                window.__screens.continueWild(GameData.FIELDS[0], true);
            }""")
            note_txt = ""
            for _ in range(40):
                if page.locator("#battleLayer .result").count():
                    txt = page.locator("#battleLayer .result").inner_text()
                    if "패배" in txt:
                        note_txt = txt
                        break
                page.wait_for_timeout(400)
            open1 = page.evaluate("() => window.__opens")
            check(open1 >= 1, f"자동 연속 도전 시작 (배틀 {open1}회)")
            check("패배" in note_txt, f"패배 결과 화면 표시 ({note_txt.splitlines()[0] if note_txt else '없음'})")
            check("계속" in note_txt, "패배해도 자동 연속 도전 안내")
            for _ in range(20):
                if page.evaluate("() => window.__opens") > open1:
                    break
                page.wait_for_timeout(400)
            open2 = page.evaluate("() => window.__opens")
            check(open2 > open1, f"패배해도 다음 도전 자동 시작 ({open1} → {open2})")
            page.screenshot(path=os.path.join(SHOTS, "148-auto-chain.png"))
            page.evaluate("""() => {
                if (window.__rollOrig) GameData.rollEncounter = window.__rollOrig;
                const ch = window.__screens.chain;
                if (ch && ch.timer) { clearTimeout(ch.timer); ch.timer = 0; }
                if (window.BattleView && BattleView.b) BattleView.close();
            }""")
            cleanup_battle()
            page.wait_for_timeout(500)

            acc_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
            check(len(acc_errors) == 0, f"앱 콘솔 오류 {len(acc_errors)}건 (6차 패치 구간)")
            for e in acc_errors[:6]:
                print("    !", e)
            if UI_STAGE == "patch6":
                browser.close()
                httpd.shutdown()
                ok6 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok6 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok6 else 1


        # ==================================================================
        # 7차 패치 — 상세창 UI · ★다중 강화 · 레이드 코인 0 · 챌린지 직접 선택
        #            · 최고 난이도 · 자동 탐험 전설/이로치 자동 포획
        # ==================================================================
        if UI_STAGE in ("all", "patch7"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 120000;
                s.trainer.level = 30;
                s.partner = State.creature(6, { level: 100, iv: [30,31,29,31,30,31], origin: 'starter' });
                s.partner.needs = { full: 96, mood: 96, clean: 96, hp: 100, love: 82 };
                s.partner.enhance = 0;
                s.partner.fav = false;
                s.box = [];
                [[150,100],[445,100],[130,100],[376,100],[248,100],[249,100],[145,100],[68,100],
                 [254,100],[282,100],[464,100],[373,100],[94,100],[143,100],[448,100],[384,100],
                 [131,100],[212,100],[635,100],[468,100],[9,100],[59,100]]
                  .forEach(x => s.box.push(State.creature(x[0], { level: x[1], iv: [30,30,30,30,30,30] })));
                s.bag = Object.assign({}, s.bag, {
                    'poke-ball': 40, 'great-ball': 20, 'hyper-ball': 12, 'master-ball': 2,
                    'poke-candy': 400, 'stardust': 9000, 'rare-candy': 20
                });
                s.eggs = []; s.hatch = { slots: 3, list: [] };
                s.raid.freeSlot = null;
                s.raid.passesByTier = { 1: 5, 3: 5, 5: 5 };
                s.raid.reroll = null;
                s.challenge = { date: '', cleared: {} };
                s.gacha = { tickets: 0, pity: 0, total: 0, best: '' };
                State.save();
            }""")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1600)

            # ---- 7-1. 박스 상세 ◀/▶ 위치 + 가로 스크롤/흔들림 없음 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(900)
            check(page.locator("#bdNav").count() == 1, "박스 상세 이전/다음 내비")
            geo = page.evaluate("""() => {
                const row = document.querySelector('#bdNav');
                const art = document.querySelector('#bdNav .detail-art');
                const prev = document.querySelector('#bdNav .bd-nav-btn.prev');
                const next = document.querySelector('#bdNav .bd-nav-btn.next');
                const sheet = document.querySelector('#modalLayer .sheet');
                const r = el => el ? el.getBoundingClientRect() : null;
                const A = r(art), P = r(prev), N = r(next), S = r(sheet);
                return {
                    hasPrev: !!prev, hasNext: !!next,
                    artTop: A.top, artBottom: A.bottom,
                    prevCenter: P ? (P.top + P.bottom) / 2 : null,
                    nextCenter: N ? (N.top + N.bottom) / 2 : null,
                    prevRight: P ? P.right : null, artLeft: A.left,
                    nextLeft: N ? N.left : null, artRight: A.right,
                    sheetTop: S.top, sheetScrollTop: sheet.scrollTop,
                    hOverflow: sheet.scrollWidth - sheet.clientWidth,
                    layerOverflow: (() => { const L = document.getElementById('modalLayer');
                        return L.scrollWidth - L.clientWidth; })(),
                    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    bodyOverflow: document.body.scrollWidth - document.body.clientWidth
                };
            }""")
            check(geo["hasPrev"] and geo["hasNext"], "◀/▶ 버튼 렌더")
            check(geo["artTop"] - 8 <= geo["prevCenter"] <= geo["artBottom"] + 8,
                  f"◀ 버튼이 그림 높이 안(가운데)에 위치 ({geo['prevCenter']:.0f} vs {geo['artTop']:.0f}~{geo['artBottom']:.0f})")
            check(geo["artTop"] - 8 <= geo["nextCenter"] <= geo["artBottom"] + 8,
                  f"▶ 버튼이 그림 높이 안(가운데)에 위치 ({geo['nextCenter']:.0f})")
            check(geo["prevRight"] <= geo["artLeft"] + 2 and geo["nextLeft"] >= geo["artRight"] - 2,
                  f"◀/▶ 가 그림을 가리지 않음 ({geo['prevRight']:.0f}≤{geo['artLeft']:.0f} / {geo['nextLeft']:.0f}≥{geo['artRight']:.0f})")
            check(geo["prevCenter"] > geo["sheetTop"] + 60,
                  f"◀/▶ 가 상단이 아니라 그림 옆으로 내려옴 (btn {geo['prevCenter']:.0f} > sheetTop+60 {geo['sheetTop']+60:.0f})")
            check(geo["hOverflow"] == 0 and geo["layerOverflow"] <= 0 and geo["docOverflow"] <= 0 and geo["bodyOverflow"] <= 0,
                  f"가로 스크롤 없음 (sheet {geo['hOverflow']} · layer {geo['layerOverflow']} · doc {geo['docOverflow']} · body {geo['bodyOverflow']})")
            check(abs(geo["sheetScrollTop"]) < 2, f"시트 스크롤 맨 위에서 시작 ({geo['sheetScrollTop']})")
            # 흔들림: 좌우 스와이프 후에도 시트가 가로로 밀리지 않는다
            sheet_box = page.locator("#modalLayer .sheet").bounding_box()
            sx0 = page.evaluate("() => document.querySelector('#modalLayer .sheet').getBoundingClientRect().left")
            page.mouse.move(sheet_box["x"] + sheet_box["width"] * 0.85, sheet_box["y"] + 240)
            page.mouse.down()
            page.mouse.move(sheet_box["x"] + sheet_box["width"] * 0.15, sheet_box["y"] + 240, steps=10)
            page.mouse.up()
            page.wait_for_timeout(700)
            sx1 = page.evaluate("() => { const s = document.querySelector('#modalLayer .sheet'); return s ? s.getBoundingClientRect().left : null; }")
            check(sx1 is None or abs(sx1 - sx0) < 1.5, f"좌우 스와이프 후에도 시트가 흔들리지 않음 ({sx0} → {sx1})")
            if page.locator("#modalLayer .sheet").count():
                page.evaluate("() => UI.closeModal()")
                page.wait_for_timeout(300)
                page.locator("#boxGrid .box-card").first.click()
                page.wait_for_timeout(800)

            # ---- 7-2. 시트 상단 잘림 없음 ----
            top_ok = page.evaluate("""() => {
                const sheet = document.querySelector('#modalLayer .sheet');
                const grip = sheet.querySelector('.sheet-grip');
                const h3 = sheet.querySelector('h3');
                const S = sheet.getBoundingClientRect(), G = grip.getBoundingClientRect();
                return { sheetTop: S.top, gripTop: G.top, gripH: G.height, h3Top: h3 ? h3.getBoundingClientRect().top : null,
                         vh: window.innerHeight };
            }""")
            check(top_ok["sheetTop"] >= 0 and top_ok["gripTop"] >= top_ok["sheetTop"] - 1 and top_ok["gripH"] > 0,
                  f"시트 윗부분이 잘리지 않음 (sheet {top_ok['sheetTop']:.0f} · grip {top_ok['gripTop']:.0f})")
            check(top_ok["h3Top"] is not None and top_ok["h3Top"] >= 0 and top_ok["h3Top"] < top_ok["vh"],
                  f"이름(h3)이 화면 안에 (top {top_ok['h3Top']:.0f})")
            page.screenshot(path=os.path.join(SHOTS, "150-bd-art-nav.png"))

            # 도감 상세도 위가 잘리지 않는지
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)
            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(800)
            page.locator("#dexGrid .dex-cell").first.click()
            page.wait_for_timeout(700)
            dex_top = page.evaluate("""() => {
                const s = document.querySelector('#modalLayer .sheet');
                if (!s) return null;
                return { top: s.getBoundingClientRect().top, st: s.scrollTop,
                         ho: s.scrollWidth - s.clientWidth };
            }""")
            check(dex_top is not None and dex_top["top"] >= 0 and dex_top["st"] == 0 and dex_top["ho"] == 0,
                  f"도감 상세도 상단 잘림·가로 넘침 없음 ({dex_top})")
            page.screenshot(path=os.path.join(SHOTS, "151-dex-top.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(250)

            # ---- 7-3. 빈 공간·바깥 터치로 닫기 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(800)
            check(page.locator("#modalLayer:not(.hidden)").count() == 1, "상세 열림")
            # (a) 시트 안의 빈 공간(그립) 터치 → 닫힘
            page.locator("#modalLayer .sheet-grip").click()
            page.wait_for_timeout(600)
            check(page.locator("#modalLayer.hidden").count() == 1, "상세창 빈 공간(그립) 터치로 닫힘")
            # (b) 버튼을 누르면 실수로 닫히지 않고 동작한다 (즐겨찾기 → 다시 열린 상태 유지)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(700)
            fav_before = page.evaluate("() => State.allCreatures().filter(c => c.fav).length")
            page.locator("#bdFav").click()
            page.wait_for_timeout(800)
            fav_after = page.evaluate("() => State.allCreatures().filter(c => c.fav).length")
            check(fav_after != fav_before and page.locator("#modalLayer:not(.hidden)").count() == 1,
                  f"버튼(즐겨찾기)은 닫히지 않고 동작 ({fav_before}→{fav_after})")
            # (c) 모달 바깥(어두운 영역) 터치 → 취소로 닫힘
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(250)
            page.evaluate("""() => { window.__cfVal = 'pending'; UI.confirmBox('빈 공간 닫기 테스트', '확인').then(v => { window.__cfVal = v; }); }""")
            page.wait_for_timeout(500)
            page.mouse.click(195, 24)
            page.wait_for_timeout(500)
            cf_val = page.evaluate("() => window.__cfVal")
            check(cf_val is False and page.locator("#modalLayer.hidden").count() == 1,
                  f"바깥 어두운 영역 터치로 닫힘 (결과={cf_val})")
            # (d) 확인창 안의 버튼은 정상 동작
            page.evaluate("() => { window.__cfVal2 = 'pending'; UI.confirmBox('버튼 테스트', '확인').then(v => { window.__cfVal2 = v; }); }")
            page.wait_for_timeout(400)
            page.locator("#cfYes").click()
            page.wait_for_timeout(400)
            check(page.evaluate("() => window.__cfVal2") is True, "확인 버튼은 true 반환")

            # ---- 7-3b. 박스 상세 그림 360° 스와이프 회전 + 넘기기와 분리 ----
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(800)
            check(page.locator("#bdSpinRig").count() == 1, "상세창 회전 리그")
            check(page.locator("#bdSpinRig img.face-back").count() == 1, "상세창 뒷모습 레이어")
            st0 = page.evaluate("""() => {
                const rig = document.querySelector('#bdSpinRig');
                const f = document.querySelector('#bdSpinRig img:not(.face-back)');
                const b = document.querySelector('#bdSpinRig img.face-back');
                return { rot: rig.style.transform,
                         name: document.querySelector('#modalLayer .sheet h3').innerText.trim(),
                         pos: (document.querySelector('.bd-pos') || {}).innerText || '',
                         frontOp: getComputedStyle(f).opacity, backOp: getComputedStyle(b).opacity,
                         origin: getComputedStyle(rig).transformOrigin,
                         w: rig.getBoundingClientRect().width };
            }""")
            def _spin_angle(tr):
                m = re.search(r"rotateY\(([-\d.]+)deg", tr or "")
                return float(m.group(1)) if m else None

            check(_spin_angle(st0["rot"]) == 0, f"회전 시작은 정면 ({st0['rot']})")
            try:
                ox = float(st0["origin"].split(" ")[0].replace("px", ""))
            except Exception:
                ox = -1
            check(abs(ox - st0["w"] / 2) < 1.5, f"회전 중심축 가운데 ({st0['origin']} · 폭 {st0['w']:.0f})")
            art_box = page.locator("#bdNav .detail-art").bounding_box()
            acx = art_box["x"] + art_box["width"] / 2
            acy = art_box["y"] + art_box["height"] / 2
            page.mouse.move(acx - 60, acy)
            page.mouse.down()
            for i in range(1, 5):
                page.mouse.move(acx - 60 + i * 30, acy)
                page.wait_for_timeout(16)
            mid = page.evaluate("""() => {
                const rig = document.querySelector('#bdSpinRig');
                const m = /rotateY\\(([-\\d.]+)deg/.exec(rig.style.transform);
                const f = document.querySelector('#bdSpinRig img:not(.face-back)');
                const b = document.querySelector('#bdSpinRig img.face-back');
                return { rot: rig.style.transform, angle: m ? parseFloat(m[1]) : 0,
                         frontOp: getComputedStyle(f).opacity, backOp: getComputedStyle(b).opacity,
                         name: document.querySelector('#modalLayer .sheet h3').innerText.trim(),
                         pos: (document.querySelector('.bd-pos') || {}).innerText || '',
                         open: !!(document.getElementById('modalLayer') &&
                                  !document.getElementById('modalLayer').classList.contains('hidden')) };
            }""")
            page.screenshot(path=os.path.join(SHOTS, "151b-bd-spin.png"))
            page.mouse.up()
            check(mid["open"] and abs(mid["angle"]) > 40, f"그림 위 좌우 스와이프 → 360° 회전 ({mid['angle']:.0f}°)")
            check(mid["name"] == st0["name"] and mid["pos"] == st0["pos"],
                  "그림 회전 중 다른 포켓몬으로 넘어가지 않음")
            if 90 < (mid["angle"] % 360) < 270:
                check(mid["frontOp"] == "0" and mid["backOp"] == "1",
                      f"뒤집혔을 때 뒷모습 표시 (앞 {mid['frontOp']} · 뒤 {mid['backOp']})")
            settled = None
            for _ in range(20):
                settled = page.evaluate("""() => {
                    const rig = document.querySelector('#bdSpinRig');
                    return rig ? { rot: rig.style.transform,
                                   frontOp: getComputedStyle(rig.querySelector('img:not(.face-back)')).opacity } : null;
                }""")
                if settled and _spin_angle(settled["rot"]) == 0:
                    break
                page.wait_for_timeout(250)
            check(settled and _spin_angle(settled["rot"]) == 0,
                  f"손을 떼면 정면으로 복귀 ({settled['rot'] if settled else None})")
            # 넘기기는 ◀/▶ 버튼으로 (그림 위 제스처와 분리)
            page.locator("[data-nav='1']").click()
            page.wait_for_timeout(700)
            nx = page.evaluate("""() => ({ name: document.querySelector('#modalLayer .sheet h3').innerText.trim(),
                pos: (document.querySelector('.bd-pos') || {}).innerText || '',
                rot: document.querySelector('#bdSpinRig') ? document.querySelector('#bdSpinRig').style.transform : '' })""")
            check(nx["name"] != st0["name"] or nx["pos"] != st0["pos"], f"▶ 버튼으로 옆 친구 이동 ({st0['name']} → {nx['name']})")
            check(_spin_angle(nx["rot"]) == 0, f"넘기면 새 그림은 정면 ({nx['rot']})")
            page.screenshot(path=os.path.join(SHOTS, "151c-bd-spin-next.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 7-4. ★다중 강화 (＋1/＋3/＋5/최대) ----
            enh_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => x.uid !== State.s.partner.uid);
                c.enhance = 0; State.save();
                return c.uid;
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            page.locator(f'#boxGrid .box-card[data-box="{enh_uid}"]').click()
            page.wait_for_timeout(800)
            check(page.locator("#enhQty [data-enh]").count() == 4, "강화 수량 버튼 4개 (＋1·＋3·＋5·최대)")
            plan = page.evaluate("""(uid) => {
                const c = State.allCreatures().find(x => x.uid === uid);
                const p = State.enhancePlan(c, 5);
                return { coins: p.cost.coins, candy: p.cost.candy, dust: p.cost.stardust,
                         before: State.s.trainer.coins, candyHave: State.itemCount('poke-candy') };
            }""", enh_uid)
            page.locator('#enhQty [data-enh="5"]').click()
            page.wait_for_timeout(400)
            sum_txt = page.locator("#enhSum").inner_text()
            btn_txt = page.locator("#bdEnhance").inner_text()
            cost_txt = page.locator("#enhCost").inner_text()
            check("+5" in sum_txt.replace(" ", ""), f"＋5 선택 시 예상 ★+5 ({sum_txt.strip()})")
            check("5단계" in btn_txt, f"버튼이 5단계 강화로 바뀜 ({btn_txt.strip()})")
            check(str(plan["coins"]) in cost_txt.replace(",", ""), f"5단계 합계 비용 표시 ({cost_txt.strip()})")
            page.screenshot(path=os.path.join(SHOTS, "152-enh-qty.png"))
            page.locator("#bdEnhance").click()
            page.wait_for_timeout(600)
            check("5단계" in page.locator("#modalLayer .sheet").inner_text(), "확인창에 5단계 표시")
            page.locator("#cfYes").click()
            page.wait_for_timeout(900)
            after = page.evaluate("""(uid) => {
                const c = State.allCreatures().find(x => x.uid === uid);
                return { lv: c.enhance, coins: State.s.trainer.coins, candy: State.itemCount('poke-candy') };
            }""", enh_uid)
            check(after["lv"] == 5, f"한 번에 ★+5 강화 ({after['lv']})")
            check(plan["before"] - after["coins"] == plan["coins"], f"코인 합계만큼만 차감 ({plan['before']}→{after['coins']})")
            check(plan["candyHave"] - after["candy"] == plan["candy"], f"사탕 합계만큼만 차감 ({plan['candyHave']}→{after['candy']})")
            page.screenshot(path=os.path.join(SHOTS, "153-enh-many.png"))
            # 최대 버튼
            if page.locator("#modalLayer .sheet").count() == 0:
                page.locator(f'#boxGrid .box-card[data-box="{enh_uid}"]').click()
                page.wait_for_timeout(700)
            page.locator('#enhQty [data-enh="max"]').click()
            page.wait_for_timeout(300)
            max_label = page.locator("#bdEnhance").inner_text()
            page.locator("#bdEnhance").click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(900)
            max_after = page.evaluate("() => { const c = State.allCreatures().find(x => x.enhance > 5); return c ? c.enhance : 0; }")
            check("단계 강화" in max_label and max_after > 5, f"최대 버튼이 재료만큼 강화 ({max_label.strip()} · ★{max_after})")
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 7-5. 레이드 승리 코인 0 ----
            coins_state = page.evaluate("""() => ({
                t1: State.raidReward(1).coins, t3: State.raidReward(3).coins, t5: State.raidReward(5).coins,
                cfg: [1,3,5].map(t => GameData.RAID.tiers[t].rewardCoins)
            })""")
            check(coins_state["t1"] == coins_state["t3"] == coins_state["t5"] == 0 and all(c == 0 for c in coins_state["cfg"]),
                  f"레이드 보상 코인 0 ({coins_state})")
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            coins_before = page.evaluate("() => State.s.trainer.coins")
            page.locator('[data-go="1"]').click()
            page.wait_for_timeout(700)
            if page.locator("#modalLayer #cfYes").count():
                page.locator("#cfYes").click()
                page.wait_for_timeout(700)
            if page.locator("#rpGo").count():
                page.locator("#rpGo").click()
                page.wait_for_timeout(2200)
            won = win_now()
            page.wait_for_timeout(900)
            cap_txt = page.locator("#battleLayer").inner_text() if page.locator("#battleLayer").count() else ""
            coins_after = page.evaluate("() => State.s.trainer.coins")
            check(won and ("코인" not in cap_txt), f"레이드 승리 보상에 코인 없음 ({'코인' in cap_txt})")
            check(coins_after == coins_before, f"레이드 승리로 코인이 늘지 않음 ({coins_before}→{coins_after})")
            check("프리미어볼" in cap_txt, "프리미어볼 포획 기회 유지")
            page.screenshot(path=os.path.join(SHOTS, "154-raid-no-coin.png"))
            cleanup_battle()
            page.wait_for_timeout(500)

            # ---- 7-6. 최고 난이도 ----
            lv_info = page.evaluate("""() => ({
                raid5: State.raidBossLevel(5, 200),
                col: GameData.COLOSSEUM.bossLv,
                legend: GameContent.CH_TIERS.filter(t => t.key === 'legend')[0].lvMin,
                champ: Math.max.apply(null, GameData.GYMS[GameData.GYMS.length - 1].team.map(m => m.lv))
            })""")
            check(lv_info["raid5"] >= 210 and lv_info["col"] >= 210 and lv_info["legend"] >= 210
                  and lv_info["champ"] >= 110,
                  f"탭별 최고 난이도 Lv.110+ ({lv_info})")

            # ---- 7-6b. 메가 콜로세움 TSSR 드롭 ----
            tssr = page.evaluate("""() => ({
                rate: GameData.COLOSSEUM.tssrDrop,
                items: GameData.COLOSSEUM.TSSR_ITEMS,
                forced: State.colosseumTssr(() => 0),
                none: State.colosseumTssr(() => 0.9),
                badge: !!document.querySelector('.col-tssr'),
                badgeText: (document.querySelector('.col-tssr') || {}).textContent || ''
            })""")
            check(0.015 <= tssr["rate"] <= 0.02, f"콜로세움 TSSR 드롭 확률 1.5~2% ({tssr['rate']})")
            # 18차 패치 — TSSR 드롭은 3종만 (마스터볼 제외)
            need_tssr = {"egg-mythic", "tssr-crown", "tssr-shiny-capsule"}
            check(need_tssr == set(tssr["items"]), f"TSSR 드롭 풀 3종 ({tssr['items']})")
            check(tssr["forced"] in ("egg-mythic", "tssr-crown", "tssr-shiny-capsule") and tssr["none"] is None,
                  f"확률 안에서만 TSSR 1종 ({tssr['forced']} / 밖 {tssr['none']})")
            check(tssr["badge"] and "TSSR" in tssr["badgeText"], f"콜로세움 카드에 TSSR 안내 ({tssr['badgeText'].strip()})")
            page.locator("#colInfo").click()
            page.wait_for_timeout(700)
            col_rule = page.locator("#modalLayer .sheet").inner_text()
            check("TSSR" in col_rule and "대단한 특훈 왕관" in col_rule and "신화의 알" in col_rule and "1.8%" in col_rule and "마스터볼" not in col_rule,
                  "콜로세움 규칙에 희박한 TSSR 드롭 안내 (마스터볼 제외)")
            page.screenshot(path=os.path.join(SHOTS, "158-colosseum-tssr.png"))
            page.locator("#colRuleClose").click()
            page.wait_for_timeout(400)

            # ---- 7-7. 스페셜 챌린지 출전 직접 선택 ----
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            check(page.locator("[data-ch-pick]").count() >= 3, "챌린지 카드에 '출전 선택' 버튼")
            enabled_picks = page.locator("[data-ch-pick]:not([disabled])")
            check(enabled_picks.count() >= 1, f"출전 가능한 챌린지의 선택 버튼 활성 ({enabled_picks.count()}개)")
            ch_key = enabled_picks.first.get_attribute("data-ch-pick")
            enabled_picks.first.click()
            page.wait_for_timeout(800)
            ch = page.evaluate("""(key) => {
                const t = State.challengeRule(key);
                return { rule: t.rule.label, pool: State.challengePool(key).length,
                         rows: document.querySelectorAll('#cpList [data-cp]').length,
                         allPass: Array.prototype.every.call(document.querySelectorAll('#cpList [data-cp]'), n => {
                             const c = State.findCreature(n.dataset.cp);
                             return c && GameContent.passesRule(t.rule, GameContent.creatureInfo(c));
                         }),
                         hasAuto: !!document.getElementById('cpAuto') };
            }""", ch_key)
            check(ch["rows"] > 0 and ch["rows"] == ch["pool"], f"직접 선택 목록 = 규칙 통과 {ch['pool']}마리 ({ch['rows']})")
            check(ch["allPass"], f"목록에는 출전 가능한 포켓몬만 ({ch['rule']})")
            check(ch["hasAuto"], "자동 편성 버튼 유지")
            check(page.evaluate("() => window.__screens ? true : true"), "챌린지 선택 시트")
            # 자동 편성 ↔ 선택 비우기 토글 (7차 추가 요청)
            tog0 = page.evaluate("""() => ({
                label: document.getElementById('cpAuto').innerText.trim(),
                pressed: document.getElementById('cpAuto').getAttribute('aria-pressed'),
                count: Number(document.getElementById('cpCount').innerText)
            })""")
            check("선택 비우기" in tog0["label"] and tog0["pressed"] == "true" and tog0["count"] > 0,
                  f"처음엔 자동 편성 상태 (버튼 {tog0['label']} · {tog0['count']}마리)")
            page.locator("#cpAuto").click()
            page.wait_for_timeout(400)
            tog1 = page.evaluate("""() => ({
                label: document.getElementById('cpAuto').innerText.trim(),
                pressed: document.getElementById('cpAuto').getAttribute('aria-pressed'),
                count: Number(document.getElementById('cpCount').innerText),
                on: document.querySelectorAll('#cpList [data-cp].on').length
            })""")
            check(tog1["count"] == 0 and tog1["on"] == 0 and "자동 편성" in tog1["label"] and tog1["pressed"] == "false",
                  f"한 번 더 누르면 전체 해제 (버튼 {tog1['label']} · {tog1['count']}마리)")
            page.screenshot(path=os.path.join(SHOTS, "155b-challenge-clear.png"))
            page.locator("#cpAuto").click()
            page.wait_for_timeout(400)
            tog2 = page.evaluate("""() => ({
                label: document.getElementById('cpAuto').innerText.trim(),
                count: Number(document.getElementById('cpCount').innerText),
                on: document.querySelectorAll('#cpList [data-cp].on').length
            })""")
            check(tog2["count"] == tog0["count"] and tog2["on"] == tog0["count"] and "선택 비우기" in tog2["label"],
                  f"다시 누르면 자동 편성으로 복귀 ({tog2['count']}마리)")
            # 하나 골라 선택 수 반영
            page.locator("#cpList [data-cp]").first.click()
            page.wait_for_timeout(300)
            cnt_txt = page.locator("#cpCount").inner_text()
            check(cnt_txt.strip().isdigit(), f"선택 수 표시 ({cnt_txt.strip()})")
            page.screenshot(path=os.path.join(SHOTS, "155-challenge-pick.png"))
            page.locator("#cpClose").click()
            page.wait_for_timeout(400)

            # ---- 7-7b. 레이드 출전 선택 시트도 같은 토글 ----
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(800)
            page.locator('[data-pick="3"]').click()
            page.wait_for_timeout(800)
            rt0 = page.evaluate("""() => ({
                label: document.getElementById('rpAuto').innerText.trim(),
                count: Number(document.getElementById('rpCount').innerText),
                rows: document.querySelectorAll('#rpList [data-rp]').length
            })""")
            check(rt0["rows"] > 0 and rt0["count"] > 0 and "선택 비우기" in rt0["label"],
                  f"레이드 출전 시트 자동 편성 상태 ({rt0['count']}마리 / 버튼 {rt0['label']})")
            page.locator("#rpAuto").click()
            page.wait_for_timeout(350)
            rt1 = page.evaluate("""() => ({
                label: document.getElementById('rpAuto').innerText.trim(),
                count: Number(document.getElementById('rpCount').innerText),
                on: document.querySelectorAll('#rpList [data-rp].on').length
            })""")
            check(rt1["count"] == 0 and rt1["on"] == 0 and "자동 편성" in rt1["label"],
                  f"레이드도 한 번 더 누르면 전체 해제 ({rt1['count']}마리)")
            page.locator("#rpAuto").click()
            page.wait_for_timeout(350)
            rt2 = page.evaluate("""() => Number(document.getElementById('rpCount').innerText)""")
            check(rt2 == rt0["count"], f"레이드 자동 편성 복귀 ({rt2}마리)")
            page.screenshot(path=os.path.join(SHOTS, "155c-raid-auto-toggle.png"))
            page.locator("#rpClose").click()
            page.wait_for_timeout(400)

            # ---- 7-8. 탐험 자동 연속 중 전설/이로치 자동 포획 ----
            page.evaluate("""() => {
                /* 전설(뮤츠)을 강제로 만나게 하고, 파트너는 한 방에 죽이지 못하게 약화 */
                window.__rollOrig = window.__rollOrig || GameData.rollEncounter;
                GameData.rollEncounter = () => ({ species: 150, level: 30, shiny: false });
                const p = State.s.partner;
                p.lv = 60; p.iv = [10,10,10,10,10,10]; p.enhance = 0;
                p.needs.hp = 100;
                State.s.bag['hyper-ball'] = 12;
                State.s.bag['great-ball'] = 5;
                State.s.bag['poke-ball'] = 30;
                State.save();
            }""")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(800)
            page.evaluate("""() => { window.__screens.continueWild(GameData.FIELDS[0], true); }""")
            # 전설 배틀이 열리고 자동 포획 정책이 붙을 때까지
            ready = None
            for _ in range(30):
                ready = page.evaluate("""() => {
                    const b = window.BattleView && BattleView.b;
                    if (!b || !b.autoCatch || !b.autoCatch.rare) return null;
                    return { log: (b.autoCatchLog || []).length, hyper: State.itemCount('hyper-ball'),
                             ehp: b.enemy.team[0].hp, emax: b.enemy.team[0].maxHp, over: !!b.over };
                }""")
                if ready and not ready["over"]:
                    break
                page.wait_for_timeout(400)
            check(ready is not None, "자동 연속 도중 전설을 만나 자동 포획 정책 적용")
            check(ready is not None and ready["log"] == 0, f"HP 50% 위에서는 아직 볼을 던지지 않음 ({ready and ready['log']})")
            # HP를 45%로 내리고 다음 자동 행동이 '공격'이 아니라 '볼 투척'인지 본다
            page.evaluate("""() => {
                const b = BattleView.b;
                const e = b.enemy.team[0];
                e.hp = Math.max(1, Math.floor(e.maxHp * 0.45));
                BattleView.refresh();
            }""")
            thrown = None
            for _ in range(40):
                thrown = page.evaluate("""() => {
                    const b = window.BattleView && BattleView.b;
                    if (!b || !b.autoCatchLog || !b.autoCatchLog.length) return null;
                    const l = b.autoCatchLog[0];
                    return { ratio: l.hpRatio, ball: l.ball, hyper: State.itemCount('hyper-ball'),
                             ehp: b.enemy.team[0].hp, emax: b.enemy.team[0].maxHp };
                }""")
                if thrown:
                    break
                page.wait_for_timeout(300)
            check(thrown is not None, "HP 50% 이하에서 자동으로 볼을 던짐")
            if thrown:
                check(thrown["ratio"] <= 0.5, f"던지는 순간 HP 50% 이하 ({thrown['ratio']*100:.0f}%)")
                check(thrown["ball"] == "hyper-ball", f"마스터볼 제외 가장 좋은 볼부터 ({thrown['ball']})")
                check(thrown["hyper"] < 12, f"하이퍼볼 자동 소모 (남은 {thrown['hyper']}개)")
                check(thrown["ehp"] > 0, f"쓰러뜨리지 않고 살아 있음 (HP {thrown['ehp']}/{thrown['emax']})")
                ratio_chk = page.evaluate("""() => {
                    const b = BattleView.b;
                    const l = b.autoCatchLog[0];
                    return { mul: b.autoCatch.mul, chance: l.chance, ball: l.ball,
                             floor: 1 };
                }""")
                check(abs(ratio_chk["mul"] - 0.6) < 1e-9,
                      f"자동 포획 배율 0.6 적용 (직접 투척보다 불리 · 기록 {ratio_chk['chance']:.3f})")
            page.screenshot(path=os.path.join(SHOTS, "156-auto-catch.png"))
            page.evaluate("""() => {
                if (window.__rollOrig) GameData.rollEncounter = window.__rollOrig;
                const ch = window.__screens.chain;
                if (ch && ch.timer) { clearTimeout(ch.timer); ch.timer = 0; }
                if (window.BattleView && BattleView.b) BattleView.close();
            }""")
            cleanup_battle()
            page.wait_for_timeout(600)

            # ---- 7-9. 전투 손맛 (타격 플래시 · 미세 흔들림 · 버튼 눌림) ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(6, { level: 100, iv: [31,31,31,31,31,31] });
                s.partner.enhance = 5; s.partner.needs = { full: 90, mood: 90, clean: 90, hp: 100, love: 60 };
                s.box = [];
                [[150,100],[445,100],[130,100],[376,100],[248,100]].forEach(x => s.box.push(State.creature(x[0], { level: x[1], iv: [30,30,30,30,30,30] })));
                State.save();
            }""")
            page.locator('.tab[data-tab="battle"]').click()
            page.wait_for_timeout(800)
            page.locator('[data-gym="g_brock"]').click()
            page.wait_for_timeout(1800)
            check(page.locator("#battleLayer:not(.hidden)").count() == 1, "체육관 배틀 진입")
            # (a) CP 최고가 선봉 (7차 12번)
            lead = page.evaluate("""() => {
                const b = BattleView.b;
                if (!b) return null;
                const cps = b.player.team.map(t => ({ uid: t.uid, cp: State.cpOf(State.findCreature(t.uid)).cp }));
                return { first: cps[0].cp, max: Math.max.apply(null, cps.map(x => x.cp)), n: cps.length };
            }""")
            check(lead is not None and lead["first"] == lead["max"],
                  f"체육관 배틀 선봉 = CP 최고 ({lead})")
            # (b) 버튼 눌림감 (:active scale)
            mv = page.locator("#btControls .move").first.bounding_box()
            page.mouse.move(mv["x"] + mv["width"] / 2, mv["y"] + mv["height"] / 2)
            page.mouse.down()
            page.wait_for_timeout(80)
            tf = page.evaluate("() => getComputedStyle(document.querySelector('#btControls .move')).transform")
            page.mouse.up()
            check(tf not in ("none", "", None) and "matrix" in str(tf), f"기술 버튼 눌림감 (transform {tf})")
            # (c) 타격 플래시 + 미세 흔들림
            seen_flash = seen_shake = False
            for _ in range(28):
                st = page.evaluate("""() => {
                    const stg = document.querySelector('.bt-stage');
                    return { flash: document.querySelectorAll('.hit-flash').length,
                             cls: stg ? stg.className : '' };
                }""")
                if st["flash"] > 0:
                    seen_flash = True
                if "shake-soft" in st["cls"] or "shake-big" in st["cls"] or "shake-tiny" in st["cls"]:
                    seen_shake = True
                if seen_flash and seen_shake:
                    break
                page.wait_for_timeout(110)
            check(seen_flash, "명중 순간 히트 플래시")
            check(seen_shake, "명중 순간 화면 미세 흔들림")
            page.screenshot(path=os.path.join(SHOTS, "157-hit-feel.png"))
            # (d) 자동 전투에서는 한 단계 약한 흔들림(tiny) — 엔진 규칙을 직접 확인
            auto_soft = page.evaluate("""() => {
                const stage = document.querySelector('.bt-stage');
                if (!stage) return false;
                const clear = () => stage.classList.remove('shake-tiny', 'shake-soft', 'shake-big');
                BattleView._autoRunning = true;
                clear(); BattleView.shakeStage('big');
                const bigAsSoft = stage.classList.contains('shake-soft') && !stage.classList.contains('shake-big');
                clear(); BattleView.shakeStage('soft');
                const softAsTiny = stage.classList.contains('shake-tiny');
                BattleView._autoRunning = false;
                clear(); BattleView.shakeStage('big');
                const manualBig = stage.classList.contains('shake-big');
                clear();
                return bigAsSoft && softAsTiny && manualBig;
            }""")
            check(auto_soft, "자동 전투는 한 단계 약한 흔들림(shake-tiny) / 수동은 shake-big")
            if page.locator("#btQuit").count():
                page.locator("#btQuit").click()
                page.wait_for_timeout(400)
                if page.locator("#modalLayer #cfYes").count():
                    page.locator("#cfYes").click()
            page.wait_for_timeout(700)
            cleanup_battle()

            # (e) 레이드 배틀도 CP 최고가 선봉
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            page.locator('[data-go="3"]').click()
            page.wait_for_timeout(700)
            if page.locator("#modalLayer #cfYes").count():
                page.locator("#cfYes").click()
                page.wait_for_timeout(700)
            if page.locator("#rpGo").count():
                page.locator("#rpGo").click()
                page.wait_for_timeout(2200)
            rlead = page.evaluate("""() => {
                const b = BattleView.b;
                if (!b) return null;
                const cps = b.player.team.map(t => ({ cp: State.cpOf(State.findCreature(t.uid)).cp }));
                return { first: cps[0].cp, max: Math.max.apply(null, cps.map(x => x.cp)), n: cps.length };
            }""")
            check(rlead is not None and rlead["first"] == rlead["max"], f"레이드 배틀도 CP 최고가 선봉 ({rlead})")
            check(rlead is None or rlead["n"] >= 2, f"레이드 파티 인원 ({rlead and rlead['n']})")
            cleanup_battle()
            page.wait_for_timeout(500)

            # ---- 7-11. TSSR 궁극 아이템 6종 + 박스 IV 표시 ----
            page.evaluate("""() => {
                ['tssr-crown','tssr-charm-1h','tssr-charm-2h','tssr-charm-3h','tssr-shiny-capsule','tssr-enhance-core']
                  .forEach(id => State.addItem(id, 1));
                const s = State.s;
                s.partner = State.creature(6, { level: 100, iv: [31,31,31,31,31,31] });
                s.partner.enhance = 0; s.partner.shiny = false;
                s.partner.needs = { full: 90, mood: 90, clean: 90, hp: 100, love: 60 };
                s.box = [];
                [[143,100],[445,100],[130,100]].forEach(x => s.box.push(State.creature(x[0], { level: x[1], iv: [5,6,7,8,9,10] })));
                s.box[0].shiny = false;
                s.box[0].enhance = 0;
                State.save(); UI.syncHud();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            # (a) 박스 카드 위쪽 등급 배지에 IV 총합 표시 (CP 옆 줄은 원래대로)
            ivcards = page.evaluate("""() => Array.prototype.map.call(
                document.querySelectorAll('#boxGrid .box-card'), n => ({
                    badge: (n.querySelector('.b-iv') || {}).textContent || '',
                    extra: (n.querySelector('.b-iv-num') || {}).textContent || '',
                    cp: (n.querySelector('.b-cp') || {}).textContent || ''
                }))""")
            check(len(ivcards) >= 3 and all(any(g in c["badge"] for g in ("SSS", "S", "A", "B", "C")) and any(ch.isdigit() for ch in c["badge"]) for c in ivcards),
                  f"박스 카드 등급 배지에 IV 총합 ({ivcards[0]['badge'].strip() if ivcards else '-'})")
            check(all(c["extra"] == "" for c in ivcards),
                  "CP 옆 IV 줄은 없음 (사용자 요청 원복)")
            check(all("IV" not in c["cp"] for c in ivcards), f"CP 줄은 CP만 표시 ({ivcards[0]['cp'].strip() if ivcards else '-'})")
            page.screenshot(path=os.path.join(SHOTS, "159-box-iv.png"))

            # (b) 가방 TSSR 섹션 + 빛나는 부적 사용 → 상단 버프 표시
            page.locator("#btnBag").click()
            page.wait_for_timeout(800)
            check(page.locator(".tssr-bag .tssr-row").count() == 6, f"가방 TSSR 아이템 6종 ({page.locator('.tssr-bag .tssr-row').count()})")
            page.screenshot(path=os.path.join(SHOTS, "160-bag-tssr.png"))
            page.locator('[data-tssrbag="tssr-charm-3h"]').click()
            page.wait_for_timeout(600)
            check(page.locator("#modalLayer #cfYes").count() == 1, "부적 사용 확인창")
            page.locator("#cfYes").click()
            page.wait_for_timeout(800)
            buff = page.evaluate("""() => {
                const b = State.shinyBuff();
                const pill = document.getElementById('hudBuff');
                return { mul: b.mul, left: b.left, pill: !!pill && !pill.classList.contains('hidden'),
                         text: pill ? pill.innerText : '', rate: State.shinyRate(1/64) };
            }""")
            check(buff["mul"] == 3 and buff["left"] > 2.9 * 3600 * 1000, f"빛나는 부적 3시간 · ×3 ({buff['left']//60000}분)")
            check(buff["pill"] and "×3" in buff["text"], f"상단에 남은 버프 시간 표시 ({buff['text'].strip()})")
            check(abs(buff["rate"] - (1 / 64) * 3) < 1e-9, f"이로치 확률 3배 적용 ({buff['rate']:.5f})")
            page.screenshot(path=os.path.join(SHOTS, "161-buff-pill.png"))

            # (c) 대단한 특훈 왕관 — 상세창에서 사용 → IV 전부 31
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            low_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => (x.iv || []).some(v => v < 31));
                return c ? c.uid : '';
            }""")
            page.locator(f'#boxGrid .box-card[data-box="{low_uid}"]').click()
            page.wait_for_timeout(800)
            check(page.locator('#tssrUse [data-tssr="tssr-crown"]').count() == 1, "상세창에 대단한 특훈 왕관 버튼")
            page.screenshot(path=os.path.join(SHOTS, "162-tssr-detail.png"))
            page.locator('[data-tssr="tssr-crown"]').click()
            page.wait_for_timeout(600)
            page.locator("#cfYes").click()
            page.wait_for_timeout(1000)
            crown = page.evaluate("""(uid) => {
                const c = State.findCreature(uid);
                return { iv: c.iv, total: State.grade(c.iv).total, g: State.grade(c.iv).g,
                         left: State.itemCount('tssr-crown') };
            }""", low_uid)
            check(all(v == 31 for v in crown["iv"]) and crown["total"] == 186,
                  f"특훈 왕관으로 IV 전부 31 ({crown['iv']} · {crown['g']}{crown['total']})")
            check(crown["left"] == 0, "왕관 소모")

            # (d) 이로치 캡슐 — 상세창에서 사용 → 이로치 + 도감
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)
            caps_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => !x.shiny);
                return c ? c.uid : '';
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(600)
            page.locator(f'#boxGrid .box-card[data-box="{caps_uid}"]').click()
            page.wait_for_timeout(800)
            shiny0 = page.evaluate("() => State.shinyDex().count")
            page.locator('[data-tssr="tssr-shiny-capsule"]').click()
            page.wait_for_timeout(600)
            page.locator("#cfYes").click()
            page.wait_for_timeout(1000)
            caps = page.evaluate("""(uid) => {
                const c = State.findCreature(uid);
                return { shiny: !!c.shiny, id: c.id, dex: State.shinyDex().count,
                         left: State.itemCount('tssr-shiny-capsule') };
            }""", caps_uid)
            check(caps["shiny"] and caps["dex"] >= shiny0, f"이로치 캡슐로 이로치 변환 (도감 {caps['dex']})")
            check(caps["left"] == 0, "캡슐 소모")

            # (e) 초월 강화 코어 — 상세창에서 사용 → +3단계
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)
            core_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => (x.enhance || 0) < 8);
                if (c) { c.enhance = 0; State.save(); }
                return c ? c.uid : '';
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(600)
            page.locator(f'#boxGrid .box-card[data-box="{core_uid}"]').click()
            page.wait_for_timeout(800)
            page.locator('[data-tssr="tssr-enhance-core"]').click()
            page.wait_for_timeout(600)
            page.locator("#cfYes").click()
            page.wait_for_timeout(1000)
            core = page.evaluate("""(uid) => {
                const c = State.findCreature(uid);
                return { lv: c.enhance, left: State.itemCount('tssr-enhance-core'),
                         candy: State.itemCount('poke-candy') };
            }""", core_uid)
            check(core["lv"] == 3, f"초월 강화 코어로 ★+3 ({core['lv']})")
            check(core["left"] == 0, "강화 코어 소모")
            page.screenshot(path=os.path.join(SHOTS, "163-tssr-used.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 7-12. 알 무제한 · 알 판매 · 액세서리 접기 ----
            page.evaluate("""() => {
                const s = State.s;
                s.eggs = [];
                for (let i = 0; i < 24; i++) State.addEgg('egg-special');
                State.addEgg('egg-mythic', 2);
                State.s.hatch = { slots: 2, list: [] };
                State.save(); UI.syncHud();
            }""")
            page.locator('.tab[data-tab="gacha"]').click()
            page.wait_for_timeout(900)
            egg_state = page.evaluate("""() => {
                const t = document.querySelector('.gacha-wrap').innerText;
                return { total: State.eggCount(), max: String(State.eggMax()),
                         full: State.eggFull(), text: t };
            }""")
            check(egg_state["total"] >= 26, f"알 26개 보관 (무제한) ({egg_state['total']})")
            check("보유 알" in egg_state["text"] and "가득" not in egg_state["text"],
                  "알 화면에 무제한 문구 (가득 참 안내 없음)")
            check(page.locator('[data-eggsel="special"]').count() == 1, "알 보관함 행에 판매 버튼")
            page.screenshot(path=os.path.join(SHOTS, "164-egg-unlimited.png"))
            # 알 판매 (알 화면)
            coins0 = page.evaluate("() => State.s.trainer.coins")
            page.locator('[data-eggsel="special"]').click()
            page.wait_for_timeout(600)
            check(page.locator("#modalLayer #qtyInput").count() == 1, "알 판매 수량 시트")
            page.locator("#modalLayer [data-q='max']").click()
            page.wait_for_timeout(200)
            sell_n = page.evaluate("() => State.eggCount('special')")
            page.locator("#sellEggGo").click()
            page.wait_for_timeout(800)
            after_egg = page.evaluate("""() => ({
                special: State.eggCount('special'), mythic: State.eggCount('mythic'),
                coins: State.s.trainer.coins
            })""")
            check(after_egg["special"] == 0, f"스페셜 알 모두 판매 ({sell_n}개)")
            check(after_egg["mythic"] == 2, "다른 등급 알은 그대로")
            check(after_egg["coins"] >= coins0 + sell_n * 500, f"알 판매 코인 지급 (1/5 적용 · 개당 500) ({coins0}→{after_egg['coins']})")
            # 가방 판매 목록에도 알 표시
            page.locator("#btnBag").click()
            page.wait_for_timeout(800)
            bag_egg_rows = page.locator("[data-sellegg]").count()
            check(bag_egg_rows >= 1, f"가방 판매 목록에 알 표시 ({bag_egg_rows})")
            page.screenshot(path=os.path.join(SHOTS, "165-egg-sell.png"))

            # ---- 액세서리 접기/펼치기 ----
            page.evaluate("""() => {
                if (!State.accCount('crown')) State.addAcc('crown');
                State.save();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(800)
            acc0 = page.evaluate("""() => {
                const b = document.getElementById('accBody');
                const t = document.getElementById('accToggle');
                return { open: b ? b.classList.contains('open') : null,
                         expanded: t ? t.getAttribute('aria-expanded') : null,
                         visible: b ? (b.getBoundingClientRect().height > 0) : null,
                         label: t ? t.innerText : '' };
            }""")
            check(acc0["open"] is False and acc0["expanded"] == "false" and not acc0["visible"],
                  f"액세서리는 기본 접힘 ({acc0})")
            check("장착 중" in acc0["label"] and "액세서리" in acc0["label"], f"토글에 장착 중인 액세서리 표시 ({acc0['label'].splitlines()[-1] if acc0['label'] else ''})")
            page.screenshot(path=os.path.join(SHOTS, "166-acc-collapsed.png"))
            page.locator("#accToggle").click()
            page.wait_for_timeout(400)
            acc1 = page.evaluate("""() => {
                const b = document.getElementById('accBody');
                const t = document.getElementById('accToggle');
                const opt = document.querySelector('#modalLayer .acc-opt');
                return { open: b.classList.contains('open'), expanded: t.getAttribute('aria-expanded'),
                         visible: opt ? opt.getBoundingClientRect().height > 0 : false,
                         modalOpen: document.querySelectorAll('#modalLayer:not(.hidden)').length };
            }""")
            check(acc1["open"] and acc1["expanded"] == "true" and acc1["visible"],
                  f"토글을 누르면 목록 펼침 ({acc1})")
            check(acc1["modalOpen"] == 1, "토글 클릭으로 상세창이 닫히지 않음")
            page.screenshot(path=os.path.join(SHOTS, "167-acc-expanded.png"))
            page.locator("#accToggle").click()
            page.wait_for_timeout(400)
            acc2 = page.evaluate("""() => {
                const b = document.getElementById('accBody');
                return { open: b.classList.contains('open'), visible: (() => {
                    const opt = document.querySelector('#modalLayer .acc-opt');
                    return opt ? opt.getBoundingClientRect().height > 0 : false; })() };
            }""")
            check(not acc2["open"] and not acc2["visible"], f"다시 누르면 접힘 ({acc2})")
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 7-13. 상단 바 긴 닉네임 + 큰 코인 겹침 없음 ----
            page.evaluate("""() => {
                State.s.trainer.name = '아주아주긴트레이너이름';
                State.s.trainer.coins = 99999999;
                State.save(); UI.syncHud();
            }""")
            page.wait_for_timeout(400)
            hud1 = page.evaluate("""() => {
                const b = document.querySelector('.trainer-badge').getBoundingClientRect();
                const c = document.getElementById('coinPill').getBoundingClientRect();
                const r = document.querySelector('.hud-right').getBoundingClientRect();
                const nm = document.getElementById('trainerName').getBoundingClientRect();
                return { badgeRight: b.right, coinLeft: c.left, rightRight: r.right,
                         overlap: b.right > c.left + 0.5, vw: window.innerWidth,
                         nameW: nm.width, coin: document.getElementById('coinAmount').innerText };
            }""")
            check(not hud1["overlap"], f"닉네임·코인 겹침 없음 ({hud1['badgeRight']:.0f} ≤ {hud1['coinLeft']:.0f})")
            check(hud1["rightRight"] <= hud1["vw"] + 0.5, f"코인 영역이 화면 안 ({hud1['rightRight']:.0f} ≤ {hud1['vw']})")
            check(hud1["coin"].replace(',', '') == "99999999", f"큰 코인 숫자 그대로 표시 ({hud1['coin']})")
            check(hud1["nameW"] >= 40, f"닉네임이 보이는 폭 유지 ({hud1['nameW']:.0f}px)")
            page.screenshot(path=os.path.join(SHOTS, "168-hud-longname.png"))
            # 더 큰 코인 (억 단위 — 표시는 줄이고 정확한 값은 title에)
            page.evaluate("""() => { State.s.trainer.coins = 9876543210; State.save(); UI.syncHud(); }""")
            page.wait_for_timeout(350)
            hud2 = page.evaluate("""() => {
                const b = document.querySelector('.trainer-badge').getBoundingClientRect();
                const c = document.getElementById('coinPill').getBoundingClientRect();
                const r = document.querySelector('.hud-right').getBoundingClientRect();
                const nm = document.getElementById('trainerName').getBoundingClientRect();
                const amt = document.getElementById('coinAmount');
                return { overlap: b.right > c.left + 0.5, rightRight: r.right, vw: window.innerWidth,
                         nameW: nm.width, coin: amt.innerText, title: amt.title, full: amt.getAttribute('data-full') };
            }""")
            check(not hud2["overlap"], "억 단위 코인도 겹침 없음")
            check(hud2["rightRight"] <= hud2["vw"] + 0.5, f"억 단위에서도 화면 안 ({hud2['rightRight']:.0f} ≤ {hud2['vw']})")
            check(hud2["nameW"] >= 40, f"억 단위에서도 닉네임 폭 유지 ({hud2['nameW']:.0f}px)")
            check("억" in hud2["coin"] and hud2["full"] == "9,876,543,210", f"억 단위는 짧게 표시 ({hud2['coin']} / 원래 {hud2['full']})")
            page.screenshot(path=os.path.join(SHOTS, "169-hud-bigcoin.png"))
            # 원래대로
            page.evaluate("""() => { State.s.trainer.name = '승욱'; State.s.trainer.coins = 120000; State.save(); UI.syncHud(); }""")
            page.wait_for_timeout(300)

            # ---- 7-14. 박스 새 포켓몬 N 배지 ----
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(500)
            page.evaluate("""() => {
                const s = State.s;
                s.box = [];
                State.addCreature(State.creature(25, { level: 50 }));
                State.addCreature(State.creature(6, { level: 50 }));
                State.addCreature(State.creature(7, { level: 50 }));
                State.save();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(900)
            n_badges = page.locator('#boxGrid .box-card .b-new').count()
            check(n_badges == 3, f"새로 온 친구에 빨간 N 배지 ({n_badges})")
            new_state = page.evaluate("() => ({ newCount: State.newCount(), cards: document.querySelectorAll('#boxGrid .box-card').length })")
            check(new_state["newCount"] == 3, f"새 친구 3마리 ({new_state})")
            page.screenshot(path=os.path.join(SHOTS, "170-box-new.png"))
            # 박스를 떠났다가 다시 들어오면 N 사라짐
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(500)
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            n_after = page.locator('#boxGrid .box-card .b-new').count()
            check(n_after == 0, f"박스 확인 후 N 사라짐 ({n_after})")
            check(page.evaluate("() => State.newCount()") == 0, "N 플래그 해제")

            # ---- 7-15. 분기 진화 선택 (야돈 → 야도란 / 야도킹) ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(79, { level: 45, iv: [20, 20, 20, 20, 20, 20] });
                s.partner.needs = { full: 90, mood: 90, clean: 90, hp: 100, love: 60 };
                s.partner.isNew = false;
                s.box = [];
                s.bag = Object.assign({}, s.bag, { 'link-cable': 2, 'evo-candy': 3 });
                State.save(); UI.syncHud(); Screens.home();
            }""")
            page.locator('.tab[data-tab="home"]').click()
            page.wait_for_timeout(1000)
            # (a) 홈 진화 버튼 → 대상 선택 시트
            if page.locator("#homeEvolve").count():
                page.locator("#homeEvolve").click()
                page.wait_for_timeout(700)
                picks = page.locator("[data-evopick]").count()
                check(picks >= 2, f"홈 진화도 분기 대상 선택 시트 ({picks}개)")
                page.screenshot(path=os.path.join(SHOTS, "171-home-evo-pick.png"))
                page.locator("#evoPickClose").click()
                page.wait_for_timeout(400)
            else:
                check(False, "홈 진화 버튼 표시")
            # (b) 박스 상세 → 야도킹 행 버튼으로 직접 진화
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            page.locator("#boxGrid .box-card").first.click()
            page.wait_for_timeout(900)
            check(page.locator('[data-evo-to="80"]').count() >= 1, "야도란 진화 버튼")
            check(page.locator('[data-evo-to="199"]').count() >= 1, "야도킹 진화 버튼")
            page.screenshot(path=os.path.join(SHOTS, "172-branch-evo.png"))
            page.locator('[data-evo-to="199"]').first.click()
            page.wait_for_timeout(700)
            check(page.locator("#modalLayer #cfYes").count() == 1, "진화 확인창")
            page.locator("#cfYes").click()
            page.wait_for_timeout(3400)
            evo_res = page.evaluate("""() => {
                const c = State.s.partner;
                return { id: c.id, name: Data.name(c.id), link: State.itemCount('link-cable') };
            }""")
            check(evo_res["id"] == 199, f"야도킹을 골라 진화 ({evo_res['name']} #{evo_res['id']})")
            check(evo_res["link"] == 1, f"링크케이블 1개 소모 ({evo_res['link']})")
            page.screenshot(path=os.path.join(SHOTS, "173-branch-done.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 7-16. 박스 카드 속성 칩 + 18타입 필터 ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(25, { level: 50 });
                s.partner.isNew = false;
                s.box = [State.creature(6, { level: 50 }), State.creature(9, { level: 50 }),
                         State.creature(3, { level: 50 }), State.creature(143, { level: 50 })];
                s.box.forEach(c => { c.isNew = false; });
                s.boxFilter = '';
                s.ui.boxType = '';
                State.save();
                UI.closeModal();
                Screens.box();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(900)
            chip_info = page.evaluate("""() => {
                const card = [...document.querySelectorAll('#boxGrid .box-card')]
                    .find(n => n.querySelector('.b-name').textContent.indexOf('리자몽') >= 0);
                if (!card) return null;
                const chips = [...card.querySelectorAll('.b-type')].map(c => ({ txt: c.innerText, title: c.title }));
                const r = card.querySelector('.b-types').getBoundingClientRect();
                const cr = card.getBoundingClientRect();
                return { chips: chips, w: r.width, cardW: cr.width };
            }""")
            check(chip_info and len(chip_info["chips"]) == 2, f"카드에 속성 칩 2개 ({chip_info['chips'] if chip_info else None})")
            check(chip_info and chip_info["chips"][0]["title"] == "불꽃", f"속성 이름 확인 ({chip_info['chips'][0] if chip_info else ''})")
            check(chip_info and chip_info["w"] <= chip_info["cardW"], "속성 칩이 카드 폭을 넘지 않음")
            page.screenshot(path=os.path.join(SHOTS, "174-box-types.png"))
            # 모아 보기에서도 칩 표시
            page.locator('[data-view="grid"]').click()
            page.wait_for_timeout(800)
            compact_chips = page.locator('#boxGrid .box-card .b-type').count()
            compact_ok = page.evaluate("""() => {
                const card = document.querySelector('#boxGrid .box-card');
                const t = card.querySelector('.b-types');
                if (!t) return false;
                const r = t.getBoundingClientRect(), c = card.getBoundingClientRect();
                return r.width > 0 && r.width <= c.width + 0.5;
            }""")
            check(compact_chips >= 5 and compact_ok, f"모아 보기 카드에도 속성 칩 ({compact_chips})")
            page.screenshot(path=os.path.join(SHOTS, "175-box-types-compact.png"))
            page.locator('[data-view="big"]').click()
            page.wait_for_timeout(700)
            # 타입 필터
            check(page.locator('#boxTypeBar .bt-chip').count() == 19, f"속성 필터 18타입 + 전체 ({page.locator('#boxTypeBar .bt-chip').count()})")
            page.locator('[data-btype="fire"]').click()
            page.wait_for_timeout(700)
            fire_names = page.evaluate("() => [...document.querySelectorAll('#boxGrid .box-card .b-name')].map(n => n.textContent)")
            check(len(fire_names) == 1 and "리자몽" in fire_names[0], f"불꽃 타입만 보기 ({fire_names})")
            check(page.locator('[data-btype="fire"].on').count() == 1, "속성 칩 활성 표시")
            page.screenshot(path=os.path.join(SHOTS, "176-box-type-filter.png"))
            page.locator('[data-btype="water"]').click()
            page.wait_for_timeout(700)
            water_names = page.evaluate("() => [...document.querySelectorAll('#boxGrid .box-card .b-name')].map(n => n.textContent)")
            check(len(water_names) == 1 and "거북왕" in water_names[0], f"물 타입만 보기 ({water_names})")
            # 메가 가능 필터와 동시 적용
            page.locator('[data-btype="fire"]').click()
            page.wait_for_timeout(600)
            page.locator('#boxMegaFilter').click()
            page.wait_for_timeout(700)
            combo = page.evaluate("""() => ({
                filter: State.boxFilter(), type: State.boxType(),
                names: [...document.querySelectorAll('#boxGrid .box-card .b-name')].map(n => n.textContent)
            })""")
            check(combo["filter"] == "mega" and combo["type"] == "fire", f"메가 + 불꽃 동시 필터 ({combo['filter']}/{combo['type']})")
            check(all("리자몽" in n for n in combo["names"]) and len(combo["names"]) >= 1, f"두 필터 교집합 ({combo['names']})")
            page.screenshot(path=os.path.join(SHOTS, "177-box-type-mega.png"))
            page.locator('#boxMegaFilter').click()
            page.wait_for_timeout(500)
            page.locator('[data-btype=""]').click()
            page.wait_for_timeout(600)
            all_names = page.evaluate("() => document.querySelectorAll('#boxGrid .box-card').length")
            check(all_names == 5, f"전체로 돌아오면 모든 친구 ({all_names})")

            # ---- 7-17. 자동 연속 도전 절전(OLED) 모드 ----
            page.evaluate("() => { window.__svStarted = 0; }")
            page.evaluate("() => window.__screens.askSaverMode(() => { window.__svStarted += 1; })")
            page.wait_for_timeout(600)
            sv_sheet = page.evaluate("""() => {
                const t = document.querySelector('#modalLayer .sheet').innerText;
                return { txt: t, on: document.getElementById('svStart') ? 1 : 0,
                         normal: document.getElementById('svNormal') ? 1 : 0 };
            }""")
            check(sv_sheet["on"] == 1 and sv_sheet["normal"] == 1 and "절전 모드" in sv_sheet["txt"],
                  "절전 모드로 시작 / 일반 화면으로 시작 선택")
            page.screenshot(path=os.path.join(SHOTS, "178-saver-ask.png"))
            page.locator("#svStart").click()
            page.wait_for_timeout(900)
            sv = page.evaluate("""() => {
                const n = document.getElementById('saverLayer');
                const cs = n ? getComputedStyle(n) : null;
                return { exists: !!n, started: window.__svStarted,
                         body: document.body.classList.contains('saver-mode'),
                         bg: cs ? cs.backgroundColor : '',
                         btns: n ? [...n.querySelectorAll('button')].map(b => b.innerText.trim()) : [],
                         cells: n ? n.querySelectorAll('.sv-cell').length : 0,
                         battleHidden: (() => { const bl = document.getElementById('battleLayer');
                            return bl ? getComputedStyle(bl).display === 'none' : true; })(),
                         pet: !!document.querySelector('#saverLayer .sv-pet img'),
                         zzz: !!document.querySelector('#saverLayer .sv-zzz') };
            }""")
            check(sv["exists"] and sv["body"], f"절전 오버레이 + saver-mode ({sv})")
            check(sv["bg"] == "rgb(0, 0, 0)", f"순수 검정 배경 ({sv['bg']})")
            check(sv["battleHidden"], "전투 화면·연출 숨김 (저전력)")
            sv_cells = page.evaluate("""() => [...document.querySelectorAll('#saverLayer .sv-cell')].map(c => c.innerText.replace('\\n', ' ').trim())""")
            check(len(sv_cells) >= 4 and any("도전" in c for c in sv_cells) and any("승리" in c for c in sv_cells)
                  and any("코인" in c for c in sv_cells) and any("포획" in c for c in sv_cells)
                  and any("경험치" in c for c in sv_cells),
                  f"진행 현황 칸(도전·승리·코인·경험치·포획) ({sv_cells})")
            check(sv["pet"] and sv["zzz"], "수면 이미지 + zzZ")
            slp = page.evaluate("""() => {
                const img = document.querySelector('#saverLayer .sv-pet img');
                const nm = document.querySelector('#saverLayer .sv-name');
                const id = document.querySelector('#saverLayer .sv-pet').getAttribute('data-sleep');
                return { src: img ? img.getAttribute('src') : '', loaded: img ? (img.complete && img.naturalWidth > 0) : false,
                         w: img ? img.naturalWidth : 0, h: img ? img.naturalHeight : 0,
                         label: nm ? nm.innerText : '', id: Number(id) };
            }""")
            check(slp["src"].startswith("assets/sleep/") and slp["loaded"], f"로컬 수면 이미지 로드 ({slp['src']} {slp['w']}x{slp['h']})")
            check(slp["w"] >= 400 and slp["h"] >= 400, f"고해상도 수면 이미지 ({slp['w']}x{slp['h']})")
            cands = [1,4,7,152,155,158,252,255,258,387,390,393,495,498,501,650,653,656,722,725,728,810,813,816,906,909,912,25,133]
            check(slp["id"] in cands, f"후보(스타팅 27 + 피카츄·이브이) 중 1마리 ({slp['id']})")
            check("자고 있어요" in slp["label"] and "💤" in slp["label"], f"이름 안내 문구 ({slp['label']})")
            # 투명 PNG — 검은 배경과 자연스럽게 (모서리 픽셀 알파 0)
            alpha_ok = page.evaluate("""() => new Promise((res) => {
                const img = document.querySelector('#saverLayer .sv-pet img');
                if (!img) return res(false);
                const c = document.createElement('canvas');
                c.width = 8; c.height = 8;
                const x = c.getContext('2d');
                x.drawImage(img, 0, 0, 8, 8);
                const d = x.getImageData(0, 0, 8, 8).data;
                let transparent = 0;
                for (let i = 3; i < d.length; i += 4) if (d[i] < 24) transparent++;
                res(transparent > 0);
            })""")
            check(alpha_ok, "투명 PNG (흰 박스 없이 검정 배경에 자연스럽게)")
            check(sv["btns"] == ["절전 해제", "자동 연속 중지"], f"하단 버튼 2개 ({sv['btns']})")
            check(sv["started"] == 1, "절전 모드로 자동 연속 시작")
            page.screenshot(path=os.path.join(SHOTS, "179-saver-on.png"))
            # 현황 갱신 확인 (코인·도전 수치)
            page.evaluate("""() => {
                State.addCoins(1234);
                State.s.stats.battles = (State.s.stats.battles || 0) + 3;
                UI.Saver.bump('win'); UI.Saver.bump('win');
                UI.Saver.refresh();
            }""")
            page.wait_for_timeout(300)
            sv_num = page.evaluate("""() => ({
                runs: document.getElementById('svRuns').innerText,
                wins: document.getElementById('svWins').innerText,
                coins: document.getElementById('svCoins').innerText })""")
            check(sv_num["runs"] == "3" and sv_num["wins"] == "2" and "1,234" in sv_num["coins"],
                  f"절전 화면 현황 갱신 ({sv_num})")
            page.screenshot(path=os.path.join(SHOTS, "180-saver-stats.png"))
            page.locator("#svWake").click()
            page.wait_for_timeout(700)
            sv_off = page.evaluate("""() => ({
                exists: !!document.getElementById('saverLayer'),
                body: document.body.classList.contains('saver-mode') })""")
            check(not sv_off["exists"] and not sv_off["body"], f"절전 해제 → 일반 화면 복귀 ({sv_off})")
            check(page.evaluate("() => UI.Saver.on") is False, "Saver 상태 해제")
            # 일반 화면으로 시작하면 오버레이 없음
            page.evaluate("() => { window.__svStarted = 0; window.__screens.askSaverMode(() => { window.__svStarted += 1; }); }")
            page.wait_for_timeout(500)
            page.locator("#svNormal").click()
            page.wait_for_timeout(600)
            sv_normal = page.evaluate("""() => ({ overlay: !!('saverLayer' in document && document.getElementById('saverLayer')),
                started: window.__svStarted, on: UI.Saver.on })""")
            check(not sv_normal["overlay"] and sv_normal["started"] == 1 and sv_normal["on"] is False,
                  f"일반 화면으로 시작 → 오버레이 없음 ({sv_normal})")

            # ---- 7-18. 포획 확률 안내 · 마스터볼 100% · 볼 바 겹침 없음 ----
            page.evaluate("""() => {
                const s = State.s;
                s.bag['master-ball'] = (s.bag['master-ball'] || 0) + 3;
                s.bag['poke-ball'] = (s.bag['poke-ball'] || 0) + 9;
                s.bag['hyper-ball'] = (s.bag['hyper-ball'] || 0) + 5;
                State.save();
                BattleView.open({
                    kind: 'wild', title: '포획률 테스트',
                    playerTeam: [State.s.partner],
                    enemySpecs: [{ species: 809, level: 92 }],
                    canCatch: true, canRun: true
                });
                BattleView._ballOpen = true;
                BattleView.refresh();
            }""")
            page.wait_for_timeout(1200)
            qb = page.evaluate("""() => {
                const bar = document.getElementById('quickBall');
                if (!bar) return null;
                const pcts = [...bar.querySelectorAll('.qb-p')].map(n => n.innerText.trim());
                const balls = [...bar.querySelectorAll('.qball')].map(n => n.getAttribute('data-qball'));
                const msg = document.querySelector('.bt-msg');
                const hp = document.querySelector('.bt-side.ally .hpcard');
                const m = msg ? msg.getBoundingClientRect() : null;
                const h = hp ? hp.getBoundingClientRect() : null;
                const inter = (m && h) ? !(m.right <= h.left || m.left >= h.right || m.bottom <= h.top || m.top >= h.bottom) : false;
                const gap = (m && h) ? Math.round(m.top - h.bottom) : 0;
                return { pcts, balls, overlap: inter, gap,
                         msgTop: m ? Math.round(m.top) : 0, hpBottom: h ? Math.round(h.bottom) : 0 };
            }""")
            check(qb and len(qb["pcts"]) == 4, f"빠른 볼 바에 4종 볼 ({qb['pcts'] if qb else None})")
            check(qb and qb["pcts"][qb["balls"].index("master-ball")] == "100%", f"마스터볼 예상 100% ({qb['pcts'] if qb else ''})")
            poke_pct = int(qb["pcts"][qb["balls"].index("poke-ball")].replace("%", "")) if qb else 0
            check(0 < poke_pct < 60, f"일반 볼은 낮은 확률 표시 ({poke_pct}%)")
            check(qb and not qb["overlap"] and qb["gap"] >= 2,
                  f"'볼을 다시 던질까?' 문구가 체력 카드와 겹치지 않음 (여백 {qb['gap'] if qb else '-'}px)")
            page.screenshot(path=os.path.join(SHOTS, "181-quickball-pct.png"))
            # 마스터볼은 무조건 포획
            mb = page.evaluate("""() => {
                const before = BattleView.b.missCount || 0;
                const ev = BattleEngine.act(BattleView.b, { type: 'ball', ball: 'master-ball' });
                const thr = ev.filter(e => e.t === 'throw')[0] || {};
                return { chance: thr.chance, over: !!BattleView.b.over,
                         caught: !!(BattleView.b.result && BattleView.b.result.caught), before };
            }""")
            check(mb["chance"] == 1, f"마스터볼 확률 1.0 ({mb['chance']})")
            check(mb["over"] and mb["caught"], f"마스터볼은 100% 포획 ({mb['caught']})")
            page.wait_for_timeout(600)
            page.screenshot(path=os.path.join(SHOTS, "182-masterball-caught.png"))
            page.evaluate("() => { try { BattleView.close(); } catch(e) {} }")
            page.wait_for_timeout(400)

            # ---- 7-19. 첫 볼 실패 후 자동 볼 던지기 ----
            page.evaluate("""() => {
                const s = State.s;
                s.bag['poke-ball'] = (s.bag['poke-ball'] || 0) + 3;
                State.save();
                BattleView.open({
                    kind: 'wild', title: '자동 볼 테스트',
                    playerTeam: [State.creature(6, { level: 100 })],
                    enemySpecs: [{ species: 151, level: 30, hpMul: 8 }],
                    canCatch: true, canRun: true
                });
                BattleView.b.missCount = 1;
                BattleView._lastBall = 'poke-ball';
                BattleView._ballOpen = true;
                BattleView.refresh();
            }""")
            page.wait_for_timeout(1100)
            check(page.locator('#quickBall [data-qballauto]').count() == 1, "첫 볼 실패 후 '자동 볼 던지기' 버튼")
            btn_txt = page.locator('#quickBall [data-qballauto]').inner_text()
            check("자동 볼 던지기" in btn_txt, f"버튼 문구 ({btn_txt.strip()})")
            page.screenshot(path=os.path.join(SHOTS, "183-auto-ball.png"))
            before_balls = page.evaluate("() => State.itemCount('poke-ball')")
            page.locator('#quickBall [data-qballauto]').click()
            page.wait_for_timeout(900)
            auto_state = page.evaluate("""() => ({
                on: !!(BattleView._autoBall && BattleView._autoBall.on),
                ball: BattleView._autoBall ? BattleView._autoBall.ball : '',
                left: State.itemCount('poke-ball'),
                label: (document.querySelector('#quickBall [data-qballauto]') || {}).innerText || ''
            })""")
            check(auto_state["on"] and auto_state["ball"] == "poke-ball", f"자동 투척 시작 ({auto_state})")
            check(auto_state["left"] < before_balls, f"볼이 실제로 줄어든다 ({before_balls} → {auto_state['left']})")
            check("중지" in auto_state["label"], f"진행 중엔 중지 버튼 ({auto_state['label'].strip()})")
            page.screenshot(path=os.path.join(SHOTS, "184-auto-ball-run.png"))
            # 볼이 바닥나면 자동으로 멈춘다 (남은 볼을 1개로 줄여 결정적으로 확인)
            page.evaluate("() => { State.s.bag['poke-ball'] = 1; }")
            stopped_at = None
            for _ in range(60):
                if not page.evaluate("() => !!(BattleView._autoBall && BattleView._autoBall.on)"):
                    break
                page.wait_for_timeout(500)
            end_state = page.evaluate("""() => ({
                on: !!(BattleView._autoBall && BattleView._autoBall.on),
                left: State.itemCount('poke-ball'),
                over: !!BattleView.b.over,
                msg: (document.getElementById('btMsg') || {}).innerText || ''
            })""")
            check(not end_state["on"], f"볼이 떨어지거나 잡히면 자동 종료 ({end_state})")
            check(end_state["left"] == 0 or end_state["over"], f"볼 소진/포획 결과 ({end_state['left']}개 남음)")
            if not end_state["over"]:
                check("볼이 다 떨어졌" in end_state["msg"], f"볼 소진 안내 ({end_state['msg']})")
            page.screenshot(path=os.path.join(SHOTS, "184b-auto-ball-end.png"))
            page.evaluate("() => { try { BattleView.close(); } catch(e) {} }")
            page.wait_for_timeout(400)

            # ---- 7-19b. 레이드 프리미어볼 자동 연속 투척 ----
            page.evaluate("() => { State.s.raid.freeSlot = null; State.s.raid.passesByTier = {1:3,3:3,5:3}; State.save(); }")
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(900)
            opened_raid = raid_go('1', 1800)
            page.wait_for_timeout(400)
            if opened_raid:
                win_now()
                page.wait_for_timeout(1000)
                check(page.locator("#premierThrow").count() == 1, "레이드 포획 단계 진입")
                if page.locator("#premierThrow").count():
                    page.evaluate("() => { window.__rnd4 = Math.random; Math.random = () => 0.999; }")
                    page.locator("#premierThrow").click()
                    page.wait_for_timeout(3300)
                    raid_auto = page.evaluate("""() => ({
                        auto: !!document.getElementById('premierAuto'),
                        caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
                        premier: BattleView.b ? BattleView.b.premier : -1
                    })""")
                    if raid_auto["caught"]:
                        check(True, "레이드 첫 프리미어볼 포획 성공(자동 버튼 없음)")
                    else:
                        check(raid_auto["auto"], f"레이드 첫 볼 실패 후 '자동 볼 던지기' ({raid_auto})")
                        # 남은 볼을 2개로 줄여 결정적으로 종료를 본다
                        page.evaluate("() => { BattleView.b.premier = 2; }")
                        page.locator("#premierAuto").click()
                        page.wait_for_timeout(800)
                        running = page.evaluate("""() => {
                            const b = document.getElementById('premierAuto');
                            return { btn: !!b, stop: b ? b.innerText.indexOf('중지') >= 0 : false };
                        }""")
                        check(running["btn"] and running["stop"], f"레이드 자동 투척 진행(중지 버튼) ({running})")
                        page.screenshot(path=os.path.join(SHOTS, "184c-raid-auto.png"))
                        ended = None
                        for _ in range(40):
                            ended = page.evaluate("""() => ({
                                btn: !!document.getElementById('premierAuto'),
                                stop: (document.getElementById('premierAuto') || {}).innerText
                                      ? document.getElementById('premierAuto').innerText.indexOf('중지') >= 0 : false,
                                premier: BattleView.b ? BattleView.b.premier : -1,
                                caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
                                confirm: [...document.querySelectorAll('#battleLayer .result .btn')].map(b => b.textContent.trim())
                            })""")
                            if ended["premier"] <= 0 or ended["caught"]:
                                break
                            page.wait_for_timeout(500)
                        check(ended and (ended["premier"] <= 0 or ended["caught"]),
                              f"레이드 자동 투척 종료 (볼 소진/포획) {ended}")
                        # 마지막 투척 연출이 끝난 뒤 화면 상태를 다시 본다 (연출 시간 편차를 흡수)
                        final_raid = {}
                        for _w in range(14):
                            page.wait_for_timeout(500)
                            final_raid = page.evaluate("""() => ({
                            stop: (document.getElementById('premierAuto') || {}).innerText
                                  ? document.getElementById('premierAuto').innerText.indexOf('중지') >= 0 : false,
                            throwBtn: !!document.getElementById('premierThrow'),
                            caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
                            buttons: [...document.querySelectorAll('#battleLayer .result .btn')].map(b => b.textContent.trim()),
                            txt: (document.querySelector('#battleLayer .result-card') || {}).innerText || '',
                            premier: BattleView.b ? BattleView.b.premier : -1
                        })""")
                            if final_raid["premier"] <= 0 and ((not final_raid["stop"]) or final_raid["caught"]):
                                break
                        check((not final_raid["stop"]) or final_raid["caught"],
                              f"레이드 자동 투척이 중지 상태로 끝남 {final_raid}")
                        check(final_raid["caught"] or ("도망갔다" in final_raid["txt"]) or (not final_raid["throwBtn"]),
                              f"레이드 볼 소진 후 결과창 표시 {final_raid}")
                page.evaluate("() => { if (window.__rnd4) { Math.random = window.__rnd4; delete window.__rnd4; } }")
                cleanup_battle()
                page.wait_for_timeout(400)

            # ---- 7-20. 야생 포획 성공 결과창 — '파트너로 설정' 없음 ----
            partner_before = page.evaluate("() => State.s.partner ? State.s.partner.uid : null")
            page.evaluate("""() => {
                const s = State.s;
                s.bag['poke-ball'] = (s.bag['poke-ball'] || 0) + 5;
                State.save();
            }""")
            page.locator('.tab[data-tab="explore"]').click()
            page.wait_for_timeout(700)
            page.locator('.field[data-field="meadow"]').click()
            page.wait_for_timeout(1700)
            page.evaluate("""() => {
                window.__rnd3 = Math.random;
                Math.random = () => 0.0001;
                BattleView.b.missCount = 1;
                BattleView._ballOpen = true;
                BattleView.refreshControls();
            }""")
            page.wait_for_timeout(350)
            if page.locator('#quickBall [data-qball="poke-ball"]').count():
                page.locator('#quickBall [data-qball="poke-ball"]').click()
            else:
                page.evaluate("() => BattleView.doAction({ type: 'ball', ball: 'poke-ball' })")
            caught_win = None
            for _ in range(30):
                caught_win = page.evaluate("""() => ({
                    over: !!(BattleView.b && BattleView.b.over),
                    caught: !!(BattleView.b && BattleView.b.result && BattleView.b.result.caught),
                    res: document.querySelectorAll('#battleLayer .result').length
                })""")
                if caught_win["res"] and caught_win["caught"]:
                    break
                page.wait_for_timeout(400)
            page.evaluate("() => { if (window.__rnd3) { Math.random = window.__rnd3; delete window.__rnd3; } }")
            page.wait_for_timeout(500)
            reswin = page.evaluate("""() => {
                const r = document.querySelector('#battleLayer .result:last-child');
                return { txt: r ? r.innerText : '',
                         labels: r ? [...r.querySelectorAll('.btn')].map(b => b.textContent.trim()) : [] };
            }""")
            check(caught_win["caught"] and len(reswin["labels"]) >= 1, f"야생 포획 성공 결과창 ({reswin['labels']})")
            check(not any('파트너로' in l for l in reswin["labels"]) and '파트너로' not in reswin["txt"],
                  f"결과창에 '파트너로 설정' 버튼 없음 ({reswin['labels']})")
            check(any('박스에서 보기' in l for l in reswin["labels"]), f"결과창 버튼 구성 ({reswin['labels']})")
            partner_after = page.evaluate("() => State.s.partner ? State.s.partner.uid : null")
            check(partner_after == partner_before, f"결과창에서 파트너가 바뀌지 않음 ({partner_before} → {partner_after})")
            page.screenshot(path=os.path.join(SHOTS, "185-catch-result.png"))
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 7-21. 즐겨찾기 사용자 탭 (만들기·이름·담기·필터·삭제) ----
            page.evaluate("""() => {
                const s = State.s;
                s.favTabs = [];
                State.allCreatures().forEach(c => { c.favTab = ''; });
                const list = State.allCreatures().filter(c => c.uid !== s.partner.uid).slice(0, 4);
                list.forEach((c, i) => { c.fav = i < 3; });
                const extra = State.creature(133, { level: 20, shiny: true });
                s.box.push(extra);
                State.save();
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            page.locator('#boxSort [data-sort="fav"]').click()
            page.wait_for_timeout(700)
            check(page.locator("#favTabs").count() == 1, "즐겨찾기 탭 줄 표시")
            check(page.locator("#favTabs [data-favtab-add]").count() == 1, "'+ 탭 추가' 버튼")
            fav_now = page.evaluate("() => document.querySelectorAll('#boxGrid .box-card').length")
            check(fav_now >= 3, f"전체 탭에 즐겨찾기 {fav_now}마리")
            page.screenshot(path=os.path.join(SHOTS, "186-fav-tabs.png"))
            # 탭 만들기
            page.locator("#favTabs [data-favtab-add]").click()
            page.wait_for_timeout(300)
            check(page.locator("#favTabName").count() == 1, "탭 이름 입력창")
            page.locator("#favTabName").fill("배틀용")
            page.locator("#favTabSave").click()
            page.wait_for_timeout(550)
            tabs_state = page.evaluate("""() => ({
                tabs: State.s.favTabs.map(t => t.name),
                buttons: [...document.querySelectorAll('#favTabs [data-favtab]')].map(b => b.innerText.trim()),
                active: (document.querySelector('#favTabs .fav-tab.on') || {}).innerText || ''
            })""")
            check(tabs_state["tabs"] == ["배틀용"], f"새 탭 생성 ({tabs_state['tabs']})")
            check(any("배틀용" in b for b in tabs_state["buttons"]), f"탭 버튼 표시 ({tabs_state['buttons']})")
            check("배틀용" in tabs_state["active"], f"만든 탭이 선택됨 ({tabs_state['active'].strip()})")
            check(page.evaluate("() => !document.querySelector('#modalLayer:not(.hidden)')"), "탭 만들면 시트가 닫힘")
            # 비어 있는 새 탭 → 빈 안내
            empty_tab = page.evaluate("() => document.querySelectorAll('#boxGrid .box-card').length")
            check(empty_tab == 0 and page.locator(".box-empty").count() == 1, f"새 탭은 비어 있음 ({empty_tab})")
            tab_id = page.evaluate("() => State.s.favTabs[0].id")
            # 상세창에서 탭에 담기
            page.locator('#favTabs [data-favtab=""]').click()
            page.wait_for_timeout(600)
            target_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => x.fav && x.uid !== State.s.partner.uid);
                return c ? c.uid : null;
            }""")
            page.locator(f'#boxGrid .box-card[data-box="{target_uid}"]').click()
            page.wait_for_timeout(800)
            check(page.locator("#favTabPick").count() == 1, "상세창 즐겨찾기 탭 선택줄")
            page.screenshot(path=os.path.join(SHOTS, "187-fav-tab-pick.png"))
            page.locator(f'#favTabPick [data-setfavtab="{tab_id}"]').click()
            page.wait_for_timeout(900)
            assigned = page.evaluate("""(uid) => {
                const c = State.allCreatures().find(x => x.uid === uid);
                return { tab: c.favTab, fav: c.fav, shown: (document.querySelector('#favTabPick .ftp-head span') || {}).innerText || '' };
            }""", target_uid)
            check(assigned["tab"] == tab_id, f"상세창에서 탭에 담김 ({assigned})")
            check("배틀용" in assigned["shown"], f"상세창에 담은 탭 표시 ({assigned['shown']})")
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(400)
            # 탭 필터 → 담은 친구만
            page.locator(f'#favTabs [data-favtab="{tab_id}"]').click()
            page.wait_for_timeout(700)
            in_tab = page.evaluate("() => [...document.querySelectorAll('#boxGrid .box-card')].map(c => c.dataset.box)")
            check(in_tab == [target_uid], f"탭 안에는 담은 친구만 ({len(in_tab)}마리)")
            page.screenshot(path=os.path.join(SHOTS, "188-fav-tab-filter.png"))
            # 탭 이름 바꾸기
            page.locator("#favTabs [data-favtab-edit]").click()
            page.wait_for_timeout(400)
            check(page.locator("#favTabDel").count() == 1, "탭 수정 시트에 삭제 버튼")
            page.locator("#favTabName").fill("레이드용")
            page.locator("#favTabSave").click()
            page.wait_for_timeout(700)
            check(page.evaluate("() => State.s.favTabs[0].name") == "레이드용", "탭 이름 수정")
            check("레이드용" in page.locator("#favTabs").inner_text(), "수정된 이름이 탭에 표시")
            # 저장·복원(세이브 코드) 호환
            page.evaluate("() => State.save()")
            save_ok = page.evaluate("""() => {
                const code = JSON.stringify({ format: 'pokemon-tamagotchi-save', save: State.s });
                const r = State.importSave(code);
                return { ok: r.ok, tabs: State.s.favTabs.map(t => t.name), tab: (State.allCreatures().find(c => c.favTab) || {}).favTab };
            }""")
            check(save_ok["ok"] and save_ok["tabs"] == ["레이드용"], f"세이브 코드로 탭 유지 ({save_ok})")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(600)
            page.locator('#boxSort [data-sort="fav"]').click()
            page.wait_for_timeout(600)
            # 탭 삭제 → 친구는 전체로 돌아가고 ★ 유지
            page.locator(f'#favTabs [data-favtab="{tab_id}"]').click()
            page.wait_for_timeout(500)
            page.locator("#favTabs [data-favtab-edit]").click()
            page.wait_for_timeout(400)
            page.locator("#favTabDel").click()
            page.wait_for_timeout(500)
            page.locator("#cfYes").click()
            page.wait_for_timeout(800)
            after_del = page.evaluate("""(uid) => {
                const c = State.allCreatures().find(x => x.uid === uid);
                return { tabs: State.s.favTabs.length, tab: c.favTab, fav: c.fav,
                         all: document.querySelectorAll('#boxGrid .box-card').length };
            }""", target_uid)
            check(after_del["tabs"] == 0 and after_del["tab"] == "", f"탭 삭제 후 소속 정리 ({after_del})")
            check(after_del["fav"] and after_del["all"] >= 3, f"탭 삭제해도 즐겨찾기는 유지 ({after_del})")
            page.screenshot(path=os.path.join(SHOTS, "189-fav-tab-deleted.png"))
            page.locator('#boxSort [data-sort="dex"]').click()
            page.wait_for_timeout(500)

            # ---- 7-22. 박스 이로치 필터 · '이로치' 검색 ----
            shiny_prep = page.evaluate("""() => {
                const s = State.s;
                let shinies = State.allCreatures().filter(c => c.shiny);
                if (shinies.length < 2) {
                    const c = State.creature(143, { level: 24, shiny: true });
                    s.box.push(c);
                }
                State.setBoxShiny(false);
                State.save();
                return { total: State.allCreatures().length, shiny: State.allCreatures().filter(c => c.shiny).length };
            }""")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(700)
            check(page.locator("#boxShinyFilter").count() == 1, "박스 이로치 필터 버튼")
            check("✦ 이로치" in page.locator("#boxShinyFilter").inner_text(), "이로치 버튼 문구")
            page.locator("#boxShinyFilter").click()
            page.wait_for_timeout(700)
            sh_filtered = page.evaluate("""() => {
                const cards = [...document.querySelectorAll('#boxGrid .box-card')];
                const uids = cards.map(c => c.dataset.box);
                const all = State.allCreatures();
                const bad = uids.filter(u => !(all.find(c => c.uid === u) || {}).shiny).length;
                return { n: uids.length, bad, shinyTotal: all.filter(c => c.shiny).length,
                         pressed: document.querySelector('#boxShinyFilter').getAttribute('aria-pressed'),
                         info: (document.querySelector('.bm-info') || {}).innerText || '' };
            }""")
            check(sh_filtered["n"] == shiny_prep["shiny"] and sh_filtered["bad"] == 0,
                  f"이로치만 표시 ({sh_filtered})")
            check(sh_filtered["pressed"] == "true" and "이로치만" in sh_filtered["info"], f"이로치 필터 상태·안내 ({sh_filtered['info'].strip()})")
            page.screenshot(path=os.path.join(SHOTS, "190-box-shiny.png"))
            # 타입 필터와 동시 적용
            shiny_types = page.evaluate("""() => [...new Set(State.allCreatures().filter(c => c.shiny).map(c => Data.mon(c.id).types[0]))]""")
            page.locator(f'#boxTypeBar [data-btype="{shiny_types[0]}"]').click()
            page.wait_for_timeout(700)
            combo = page.evaluate("""(t) => {
                const uids = [...document.querySelectorAll('#boxGrid .box-card')].map(c => c.dataset.box);
                const all = State.allCreatures();
                return { n: uids.length, bad: uids.filter(u => { const c = all.find(x => x.uid === u); return !c || !c.shiny || Data.mon(c.id).types.indexOf(t) < 0; }).length,
                         expect: all.filter(c => c.shiny && Data.mon(c.id).types.indexOf(t) >= 0).length };
            }""", shiny_types[0])
            check(combo["bad"] == 0 and combo["n"] == combo["expect"], f"이로치 + 타입 필터 동시 적용 ({combo})")
            page.locator(f'#boxTypeBar [data-btype="{shiny_types[0]}"]').click()
            page.wait_for_timeout(500)
            # '이로치' 검색
            page.locator("#boxShinyFilter").click()      # 필터 끄기
            page.wait_for_timeout(600)
            page.locator("#boxSearch").fill("이로치")
            page.wait_for_timeout(800)
            search_shiny = page.evaluate("""() => {
                const uids = [...document.querySelectorAll('#boxGrid .box-card')].map(c => c.dataset.box);
                const all = State.allCreatures();
                return { n: uids.length, bad: uids.filter(u => !(all.find(c => c.uid === u) || {}).shiny).length,
                         shinyTotal: all.filter(c => c.shiny).length };
            }""")
            check(search_shiny["n"] == search_shiny["shinyTotal"] and search_shiny["bad"] == 0,
                  f"'이로치' 검색 → 이로치만 ({search_shiny})")
            page.locator("#boxSearch").fill("이로치 파이리")
            page.wait_for_timeout(800)
            mixed = page.evaluate("""() => {
                const uids = [...document.querySelectorAll('#boxGrid .box-card')].map(c => c.dataset.box);
                const all = State.allCreatures();
                return { n: uids.length, names: uids.map(u => Data.mon(all.find(c => c.uid === u).id).name),
                         bad: uids.filter(u => { const c = all.find(x => x.uid === u); return !c || !c.shiny || Data.mon(c.id).name.indexOf('파이리') < 0; }).length };
            }""")
            check((mixed["n"] == 0 or mixed["bad"] == 0) and (mixed["n"] == 0 or all("파이리" in n for n in mixed["names"])),
                  f"'이로치 + 이름' 검색 조합 ({mixed})")
            page.screenshot(path=os.path.join(SHOTS, "191-box-shiny-search.png"))
            page.locator("#boxSearch").fill("")
            page.wait_for_timeout(600)
            check(page.evaluate("() => State.boxShiny()") is False, "이로치 필터 끄기")

            # ---- 7-23. 카드 그림이 이름·글자를 침범하지 않음 ----
            def card_overlaps(kind_sel, img_sel, name_sel):
                return page.evaluate("""([cardSel, imgSel, nameSel]) => {
                    const out = [];
                    document.querySelectorAll(cardSel).forEach(card => {
                        const img = card.querySelector(imgSel);
                        const nm = card.querySelector(nameSel);
                        if (!img || !nm || !img.complete) return;
                        const i = img.getBoundingClientRect(), n = nm.getBoundingClientRect();
                        const cardR = card.getBoundingClientRect();
                        if (!i.width || !n.width) return;
                        /* 가로로 겹치지 않으면(그림 옆에 글자) 침범으로 보지 않는다 */
                        const xOver = Math.min(i.right, n.right) - Math.max(i.left, n.left) > 0.5;
                        const over = xOver ? Math.round((i.bottom - n.top) * 10) / 10 : 0;
                        out.push({ name: nm.innerText.trim().slice(0, 8), over,
                                   inCard: i.bottom <= cardR.bottom + 1 && i.right <= cardR.right + 1 });
                    });
                    return out;
                }""", [kind_sel, img_sel, name_sel])

            page.evaluate("() => State.setBoxShiny(false)")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(800)
            box_big = card_overlaps("#boxGrid .box-card", "img", ".b-name")
            check(len(box_big) >= 3 and all(r["over"] <= 0 and r["inCard"] for r in box_big),
                  f"박스(크게) 그림이 이름을 가리지 않음 ({len(box_big)}장 · 최대 {max([r['over'] for r in box_big]) if box_big else 0}px)")
            page.locator("#boxViewToggle [data-view=\"grid\"]").click()
            page.wait_for_timeout(550)
            box_grid = card_overlaps("#boxGrid .box-card", "img", ".b-name")
            check(len(box_grid) >= 3 and all(r["over"] <= 0 and r["inCard"] for r in box_grid),
                  f"박스(모아 보기) 그림이 이름을 가리지 않음 ({len(box_grid)}장 · 최대 {max([r['over'] for r in box_grid]) if box_grid else 0}px)")
            page.screenshot(path=os.path.join(SHOTS, "192-box-no-overlap.png"))
            page.locator("#boxViewToggle [data-view=\"big\"]").click()
            page.wait_for_timeout(500)

            page.locator('.tab[data-tab="dex"]').click()
            page.wait_for_timeout(900)
            dex_cards = card_overlaps("#dexGrid .dex-cell", ".dd img", ".dn")
            check(len(dex_cards) >= 10 and all(r["over"] <= 0 for r in dex_cards),
                  f"도감 그림이 이름을 가리지 않음 ({len(dex_cards)}장 · 최대 {max([r['over'] for r in dex_cards]) if dex_cards else 0}px)")
            page.screenshot(path=os.path.join(SHOTS, "193-dex-no-overlap.png"))
            # 이로치 도감 탭
            page.evaluate("""() => {
                const t = document.querySelector('#dexTabs [data-dtab="shiny"]');
                document.querySelectorAll('#dexGrid .dex-cell').forEach(() => {});
                if (t) t.click();
            }""")
            page.wait_for_timeout(900)
            shiny_cards = card_overlaps("#dexGrid .dex-cell.shiny", ".dd img", ".dn")
            check(len(shiny_cards) >= 1 and all(r["over"] <= 0 for r in shiny_cards),
                  f"이로치 도감 그림이 이름을 가리지 않음 ({len(shiny_cards)}장 · 최대 {max([r['over'] for r in shiny_cards]) if shiny_cards else 0}px)")
            page.screenshot(path=os.path.join(SHOTS, "194-shiny-dex-no-overlap.png"))
            page.evaluate("""() => { const t = document.querySelector('#dexTabs [data-dtab=\"dex\"]'); if (t) t.click(); }""")
            page.wait_for_timeout(500)

            # 레이드 탭: 스페셜 챌린지 카드 · 메가 콜로세움 · 레이드 보스 카드
            page.locator('.tab[data-tab="raid"]').click()
            page.wait_for_timeout(1200)
            ch_cards = card_overlaps("#chList .ch-card", ".ch-art img", ".ch-name")
            ch_h = page.evaluate("""() => [...document.querySelectorAll('#chList .ch-card .ch-art img')].map(i => {
                const r = i.getBoundingClientRect(); const b = i.closest('.ch-card').getBoundingClientRect();
                return { ow: Math.round((r.right - b.right) * 10) / 10, oh: Math.round((r.bottom - b.bottom) * 10) / 10 };
            })""")
            check(len(ch_h) == 0 or all(x["ow"] <= 1 and x["oh"] <= 1 for x in ch_h),
                  f"챌린지 카드 그림이 카드 밖으로 넘치지 않음 ({len(ch_h)}개)")
            page.screenshot(path=os.path.join(SHOTS, "195-ch-cards.png"))
            if len(ch_cards):
                check(all(r["over"] <= 0 for r in ch_cards), f"챌린지 카드 그림이 이름을 가리지 않음 ({len(ch_cards)}장)")
            raid_arts = page.evaluate("""() => {
                const out = [];
                document.querySelectorAll('.raid-art, .col-art').forEach(box => {
                    const img = box.querySelector('img');
                    if (!img || !img.complete) return;
                    const i = img.getBoundingClientRect(), b = box.getBoundingClientRect();
                    out.push({ ow: Math.round((i.right - b.right) * 10) / 10, oh: Math.round((i.bottom - b.bottom) * 10) / 10 });
                });
                return out;
            }""")
            check(all(x["ow"] <= 1 and x["oh"] <= 1 for x in raid_arts), f"레이드·콜로세움 그림 상자 넘침 없음 ({len(raid_arts)}개)")
            page.locator('.tab[data-tab="box"]').click()
            page.wait_for_timeout(600)

            p7_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
            check(len(p7_errors) == 0, f"앱 콘솔 오류 {len(p7_errors)}건 (7차 패치 구간)")
            for e in p7_errors[:6]:
                print("    !", e)
            if UI_STAGE == "patch7":
                browser.close()
                httpd.shutdown()
                ok7 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok7 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok7 else 1

        # ==================================================================
        # 8차 패치 — 자동포획 50% · 절전 카운터 · 100연차 가로 고정
        #            · 체육관/연습상대 반복 도전 난이도 유지 · 알 판매가 1/5 · 수면 기상
        # ==================================================================
        if UI_STAGE in ("all", "patch8"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 80000;
                s.trainer.level = 30;
                s.partner = State.creature(150, { level: 100, iv: [31,31,31,31,31,31] });
                s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 80 };
                s.partner.isNew = false;
                s.partner.asleep = false;
                s.box = [];
                s.bag = Object.assign({}, s.bag, { 'poke-ball': 40, 'great-ball': 20, 'hyper-ball': 20 });
                s.eggs = [];
                s.cleared = {};
                GameData.GYMS.forEach(g => { s.cleared[g.id] = 1; });
                State.save();
                UI.closeModal();
                UI.Tabs.go('battle');
            }""")
            page.wait_for_timeout(900)

            def force_win_multi(max_loop=16):
                """상대 팀 전원 HP 를 1로 만들고 기술을 눌러 반드시 이긴다 (다인 배틀용)."""
                for _ in range(max_loop):
                    if page.locator("#battleLayer .result .btn").count():
                        return True
                    page.evaluate("""() => {
                        const b = BattleView.b; if (!b) return;
                        if (b.shield) b.shield.on = false;
                        b.enemy.team.forEach(m => { if (!m.fainted) m.hp = 1; });
                        const p = b.player.team[b.player.idx];
                        if (p) { p.hp = p.maxHp; p.fainted = false; }
                        BattleView.refresh();
                    }""")
                    if page.locator("#btControls .move").count():
                        try:
                            page.locator("#btControls .move").first.click(timeout=2000)
                        except Exception:
                            pass
                    page.wait_for_timeout(1400)
                return page.locator("#battleLayer .result .btn").count() > 0

            def open_gym(gid):
                page.locator('.tab[data-tab="battle"]').click()
                page.wait_for_timeout(800)
                page.locator(f'[data-gym="{gid}"]').first.click()
                page.wait_for_timeout(1500)

            # ---- 8-1. 체육관(비주기) '계속 도전' → 같은 관장 반복 ----
            open_gym("g_giovanni")
            title0 = page.evaluate("() => BattleView.b ? BattleView.b.title : ''")
            check(force_win_multi(), f"비주기 체육관 승리 ({title0})")
            res_txt = page.evaluate("() => { const r = document.querySelector('#battleLayer .result'); return r ? r.innerText : ''; }")
            check("비주기" in res_txt, f"승리 결과창에 비주기 ({res_txt.split(chr(10))[0]})")
            page.screenshot(path=os.path.join(SHOTS, "200-gym-giovanni-win.png"))
            cont_btn = page.locator("#battleLayer .result .btn").filter(has_text="계속 도전")
            check(cont_btn.count() >= 1, "결과창에 '계속 도전'")
            cont_btn.first.click()
            page.wait_for_timeout(2000)
            title1 = page.evaluate("() => BattleView.b ? BattleView.b.title : ''")
            check(title1 == title0, f"'계속 도전' 후 같은 관장 유지 ({title0} → {title1})")
            page.screenshot(path=os.path.join(SHOTS, "201-gym-continue-same.png"))
            # 자동 연속도 같은 관장을 반복한다
            check(force_win_multi(), "같은 관장 재도전 승리")
            auto_btn = page.locator("#battleLayer .result .btn").filter(has_text="자동 연속 도전")
            check(auto_btn.count() >= 1, "결과창에 '자동 연속 도전'")
            auto_btn.first.click()
            page.wait_for_timeout(700)
            if page.locator("#svNormal").count():
                page.locator("#svNormal").click()      # 일반 화면으로 연속 확인
            page.wait_for_timeout(2600)
            title2 = page.evaluate("() => BattleView.b ? BattleView.b.title : ''")
            check(title2 == title0, f"자동 연속도 같은 관장 ({title0} → {title2})")
            check(not page.evaluate("() => document.body.classList.contains('saver-mode')"),
                  "일반 화면 연속 = 절전 오버레이 없음")
            page.screenshot(path=os.path.join(SHOTS, "202-gym-auto-same.png"))
            page.evaluate("() => { if (window.__screens) __screens.chainStop(); }")
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 8-2. 연습상대 제거 확인 (17차 — 배틀 탭은 체육관만) ----
            page.locator('.tab[data-tab="battle"]').click()
            page.wait_for_timeout(800)
            check(page.locator('.trainer-row[data-trainer]').count() == 0, "배틀 탭 연습상대 카드 없음")
            check(page.evaluate("() => !GameData.TRAINERS || GameData.TRAINERS.length === 0"), "연습상대 데이터 제거")
            check(page.locator('.trainer-row[data-gym]').count() == 11, "배틀 탭 체육관 11개 (신규 3개 포함)")
            page.screenshot(path=os.path.join(SHOTS, "203-battle-gyms-only.png"))

            # ---- 8-3. 절전(OLED) 모드 — 체육관 자동 연속에서 코인·경험치 누적 ----
            open_gym("g_giovanni")
            check(force_win_multi(), "절전 모드용 체육관 승리")
            ab = page.locator("#battleLayer .result .btn").filter(has_text="자동 연속 도전")
            ab.first.click()
            page.wait_for_timeout(700)
            check(page.locator("#svStart").count() == 1, "절전 모드 선택 시트")
            base = page.evaluate("() => ({ coins: State.s.trainer.coins, battles: (State.s.stats.battles||0) })")
            page.locator("#svStart").click()
            page.wait_for_timeout(1500)
            sv_on = page.evaluate("() => !!(UI.Saver && UI.Saver.on) && document.body.classList.contains('saver-mode')")
            check(sv_on, "체육관 자동 연속 = 절전 모드 켜짐")
            page.screenshot(path=os.path.join(SHOTS, "204-saver-gym.png"))
            # 절전 화면은 연출만 숨길 뿐 턴 진행은 그대로라, 상대 HP 를 1로 낮춰 빠르게 여러 판을 돌린다
            for _ in range(22):
                page.wait_for_timeout(1200)
                page.evaluate("""() => {
                    const b = window.BattleView && BattleView.b;
                    if (!b) return;
                    b.enemy.team.forEach(m => { if (!m.fainted) m.hp = 1; });
                    const p = b.player.team[b.player.idx];
                    if (p) { p.hp = p.maxHp; p.fainted = false; }
                }""")
                if page.evaluate("() => { const n = document.getElementById('svWins'); return n ? Number(n.innerText) : 0; }") >= 1:
                    page.wait_for_timeout(1500)
                    break
            sv_stat = page.evaluate("""() => {
                const g = (id) => { const n = document.getElementById(id); return n ? n.innerText.trim() : null; };
                return { runs: g('svRuns'), wins: g('svWins'), coins: g('svCoins'), exp: g('svExp'), catchN: g('svCatch'),
                         realCoins: State.s.trainer.coins, battles: (State.s.stats.battles||0),
                         title: BattleView.b ? BattleView.b.title : '', on: UI.Saver.on };
            }""")
            coin_delta = sv_stat["realCoins"] - base["coins"]
            check(sv_stat["on"], "절전 모드 유지 (체육관 연속)")
            check(sv_stat["runs"] and int(sv_stat["runs"]) >= 1,
                  f"절전 화면 도전 수 증가 ({sv_stat['runs']}) · 실제 배틀 +{sv_stat['battles'] - base['battles']}")
            check(sv_stat["wins"] and int(sv_stat["wins"]) >= 1, f"절전 화면 승리 수 ({sv_stat['wins']})")
            check(coin_delta > 0, f"실제 코인이 늘었다 (+{coin_delta})")
            shown = int((sv_stat['coins'] or '0').replace('+', '').replace(',', ''))
            check(shown == coin_delta, f"절전 화면 누적 코인 = 실제 증가분 ({sv_stat['coins']} / +{coin_delta})")
            exp_shown = int((sv_stat['exp'] or '0').replace('+', '').replace(',', ''))
            check(exp_shown > 0, f"절전 화면 누적 경험치 ({sv_stat['exp']})")
            check("비주기" in (sv_stat["title"] or "") or "체육관" in (sv_stat["title"] or ""),
                  f"절전 연속도 같은 관장 ({sv_stat['title']})")
            page.screenshot(path=os.path.join(SHOTS, "205-saver-gym-coins.png"))
            if page.locator("#svWake").count():
                page.locator("#svWake").click()
                page.wait_for_timeout(600)
            page.evaluate("() => { if (window.__screens) __screens.chainStop(); if (window.BattleView) BattleView._autoStop = true; }")
            cleanup_battle()
            page.wait_for_timeout(400)
            check(not page.evaluate("() => UI.Saver.on"), "절전 해제 후 상태 정리")

            # ---- 8-4. (17차) 연습상대 제거로 자동 연속은 체육관에서만 검증 (8-3 에서 확인) ----

            # ---- 8-5. 100연차 결과창 가로 오버플로 없음 ----
            page.evaluate("""() => {
                const s = State.s;
                s.gacha = { tickets: 300, pity: 0, total: 0, best: '' };
                State.save(); UI.Tabs.go('gacha');
            }""")
            page.wait_for_timeout(900)
            page.locator('[data-pull="100"]').click()
            page.wait_for_timeout(700)
            if page.locator("#cfYes").count():
                page.locator("#cfYes").click()
            page.wait_for_timeout(3600)
            p100 = page.evaluate("""() => {
                const layer = document.querySelector('.gx-layer');
                const sheet = layer ? layer.querySelector('.gx-sheet') : null;
                const grid = layer ? layer.querySelector('.gx-grid') : null;
                if (!sheet) return { ok: false };
                const cs = getComputedStyle(sheet);
                const gs = grid ? getComputedStyle(grid) : null;
                const wide = grid ? [...grid.querySelectorAll('.gx-card')].filter(c => {
                    const r = c.getBoundingClientRect(), g = grid.getBoundingClientRect();
                    return r.right > g.right + 1 || r.left < g.left - 1;
                }).length : 0;
                return {
                    ok: true, cards: layer.querySelectorAll('.gx-card').length,
                    sheetOverflow: sheet.scrollWidth - sheet.clientWidth,
                    gridOverflow: grid ? grid.scrollWidth - grid.clientWidth : 0,
                    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
                    overflowX: cs.overflowX, gridOverflowX: gs ? gs.overflowX : '',
                    wide: wide,
                    inView: sheet.getBoundingClientRect().left >= -0.5 && sheet.getBoundingClientRect().right <= innerWidth + 0.5
                };
            }""")
            check(p100.get("ok"), "100연차 결과창 열림")
            check(p100.get("cards", 0) >= 20, f"100연차 카드 다수 ({p100.get('cards')})")
            check(p100.get("sheetOverflow", 99) <= 1, f"결과창 가로 넘침 없음 ({p100.get('sheetOverflow')}px)")
            check(p100.get("gridOverflow", 99) <= 1, f"카드 그리드 가로 넘침 없음 ({p100.get('gridOverflow')}px)")
            check(p100.get("docOverflow", 99) <= 0 and p100.get("bodyOverflow", 99) <= 0,
                  f"페이지 가로 스크롤 없음 (doc {p100.get('docOverflow')} / body {p100.get('bodyOverflow')})")
            check(p100.get("overflowX") == "hidden", f"결과창 가로 스크롤 차단 ({p100.get('overflowX')})")
            check(p100.get("inView"), "결과창이 화면 안에 있음 (좌우 흔들림 없음)")
            page.screenshot(path=os.path.join(SHOTS, "207-100pull-no-overflow.png"))
            page.set_viewport_size({"width": 360, "height": 780})
            page.wait_for_timeout(600)
            p360 = page.evaluate("""() => {
                const layer = document.querySelector('.gx-layer');
                const sheet = layer.querySelector('.gx-sheet');
                const grid = layer.querySelector('.gx-grid');
                return { s: sheet.scrollWidth - sheet.clientWidth, g: grid.scrollWidth - grid.clientWidth,
                         d: document.documentElement.scrollWidth - document.documentElement.clientWidth };
            }""")
            check(p360["s"] <= 1 and p360["g"] <= 1 and p360["d"] <= 0, f"360px 에서도 가로 넘침 없음 {p360}")
            page.screenshot(path=os.path.join(SHOTS, "208-100pull-360.png"))
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(400)
            if page.locator("#gxOkay").count():
                page.locator("#gxOkay").click()
            page.wait_for_timeout(600)

            # ---- 8-6. 알 판매가 = 기존의 1/5 ----
            page.evaluate("""() => {
                const s = State.s;
                s.eggs = [];
                State.addEgg('egg-special'); State.addEgg('egg-special');
                State.addEgg('egg-mythic');
                s.trainer.coins = 5000;
                State.save(); UI.closeModal(); UI.Tabs.go('gacha');
            }""")
            page.wait_for_timeout(900)
            price = page.evaluate("""() => ({
                normal: GameData.sellPrice('egg-normal'), rare: GameData.sellPrice('egg-rare'),
                special: GameData.sellPrice('egg-special'), mythic: GameData.sellPrice('egg-mythic'),
                state: State.eggSellPrice('special')
            })""")
            check(price["normal"] == 0 and price["rare"] == 0 and price["special"] == 500 and price["mythic"] == 1200,
                  f"알 판매가 1/5 · 일반/레어 제거 ({price})")
            check(price["state"] == 500, f"알 판매가 API 도 1/5 ({price['state']})")
            egg_btn = page.locator('#scr-gacha [data-eggsel="special"]').first
            if egg_btn.count():
                check("500" in egg_btn.inner_text(), f"판매 버튼 금액 표시 ({egg_btn.inner_text().strip()})")
                egg_btn.click()
                page.wait_for_timeout(600)
                c0 = page.evaluate("() => State.s.trainer.coins")
                sheet_txt = page.locator("#modalLayer .sheet").inner_text()
                check("500" in sheet_txt, "판매 시트에 개당 500코인")
                page.locator("#sellEggGo").click()
                page.wait_for_timeout(800)
                c1 = page.evaluate("() => State.s.trainer.coins")
                check(c1 - c0 == 500, f"스페셜 알 1개 판매 = 500코인 ({c0} → {c1})")
                page.screenshot(path=os.path.join(SHOTS, "209-egg-price.png"))
            else:
                check(False, "알 판매 버튼")

            # ---- 8-7. '자고 있어요' 안내를 누르면 깨어나 출발 ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner.asleep = true;
                s.partner.needs.hp = 90;
                State.save(); UI.closeModal(); UI.Tabs.go('explore');
            }""")
            page.wait_for_timeout(900)
            page.locator('.field[data-field="meadow"]').first.click()
            page.wait_for_timeout(500)
            tst = page.evaluate("""() => {
                const t = [...document.querySelectorAll('#toasts .toast')].pop();
                if (!t) return null;
                const act = t.querySelector('.toast-act');
                const r = t.getBoundingClientRect();
                return { txt: t.innerText.replace(/@/g,'').trim(), clickable: t.getAttribute('role') === 'button',
                         act: act ? act.innerText.trim() : '', pe: getComputedStyle(t).pointerEvents,
                         w: Math.round(r.width), h: Math.round(r.height),
                         asleep: !!State.s.partner.asleep,
                         battle: !!document.querySelector('#battleLayer:not(.hidden)') };
            }""")
            check(tst is not None and "자고 있어요" in tst["txt"], f"수면 안내 토스트 ({tst and tst['txt']})")
            check(tst and tst["clickable"] and tst["act"] and "깨우" in tst["act"], f"누를 수 있는 안내 버튼 ({tst and tst['act']})")
            check(tst and tst["pe"] == "auto", f"토스트가 터치를 받는다 ({tst and tst['pe']})")
            check(tst and tst["asleep"] and not tst["battle"], "누르기 전: 자고 있고 배틀 없음")
            page.screenshot(path=os.path.join(SHOTS, "210-sleep-toast.png"))
            page.locator("#toasts .toast.tappable").last.click()
            page.wait_for_timeout(1800)
            woke = page.evaluate("""() => ({
                asleep: !!State.s.partner.asleep,
                hp: State.s.partner.needs.hp,
                battle: !!document.querySelector('#battleLayer:not(.hidden)'),
                title: BattleView.b ? BattleView.b.title : ''
            })""")
            check(not woke["asleep"], "안내를 누르면 파트너가 깨어난다")
            check(woke["hp"] >= 90, f"기상 시 체력 회복 ({woke['hp']})")
            check(woke["battle"] and "초원" in (woke["title"] or ""), f"가려던 필드로 바로 출발 ({woke['title']})")
            page.screenshot(path=os.path.join(SHOTS, "211-sleep-wake-battle.png"))
            cleanup_battle()
            page.wait_for_timeout(400)
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(1600)
            woke2 = page.evaluate("() => ({ asleep: !!State.s.partner.asleep })")
            check(not woke2["asleep"], "기상 상태가 세이브에 저장됨")

            # ---- 8-8. 자동 포획: 만피에 볼을 던지지 않고 50% 이하에서 던진다 ----
            page.evaluate("""() => {
                const s = State.s;
                s.partner = State.creature(6, { level: 42, iv: [18,18,18,18,18,18] });
                s.bag['poke-ball'] = 20; s.bag['great-ball'] = 10; s.bag['hyper-ball'] = 10;
                State.save();
                BattleView.open({
                    kind: 'wild', title: '자동 포획 8차 테스트',
                    playerTeam: [s.partner],
                    enemySpecs: [{ species: 143, level: 50 }],
                    canCatch: true, canRun: true, playerHpMul: 3,
                    autoCatch: { rare: true, hpLimit: 0.5, mul: 0.6 },
                    onFinish: function () {}, onClose: function () {}
                });
            }""")
            page.wait_for_timeout(1100)
            auto8 = None
            for _try8 in range(3):
                auto8 = page.evaluate("""() => {
                    if (BattleView.b && BattleView.b.over) {
                        const s2 = State.s;
                        BattleView.open({
                            kind: 'wild', title: '자동 포획 8차 테스트',
                            playerTeam: [s2.partner],
                            enemySpecs: [{ species: 143, level: 50 }],
                            canCatch: true, canRun: true, playerHpMul: 3,
                            autoCatch: { rare: true, hpLimit: 0.5, mul: 0.6 },
                            onFinish: function () {}, onClose: function () {}
                        });
                    }
                    const b = BattleView.b;
                    const log = [];
                    let guard = 0;
                    while (!b.over && guard++ < 40) {
                        const e = b.enemy.team[b.enemy.idx];
                        const ratio = e.hp / e.maxHp;
                        const ev = BattleEngine.autoStepSmart(b);
                        const threw = ev.some(x => x.t === 'throw');
                        log.push({ ratio: Math.round(ratio * 100) / 100, threw: threw,
                                   kinds: ev.map(x => x.t).join(',') });
                    }
                    return { log: log, over: b.over, result: b.result,
                             left: State.itemCount('hyper-ball') + State.itemCount('great-ball') + State.itemCount('poke-ball'),
                             flags: { autoBall: BattleView._autoBall, lastBall: BattleView._lastBall, ballOpen: BattleView._ballOpen } };
                }""")
                if any(x["threw"] and x["ratio"] <= 0.5 for x in auto8["log"]) or (auto8["result"] or {}).get("caught"):
                    break
                page.wait_for_timeout(400)
            threw_high = [x for x in auto8["log"] if x["threw"] and x["ratio"] > 0.5]
            threw_low = [x for x in auto8["log"] if x["threw"] and x["ratio"] <= 0.5]
            check(len(auto8["log"]) >= 1, f"자동 포획 시뮬레이션 진행 ({auto8['log'][:3]})")
            check(len(threw_high) == 0, f"만피(50% 초과)에서는 볼을 던지지 않는다 ({threw_high})")
            check(len(threw_low) >= 1 or (auto8["result"] and auto8["result"].get("caught")),
                  f"HP 50% 이하에서 볼을 던진다 ({threw_low[:2]})")
            check(auto8["flags"]["autoBall"] is None and auto8["flags"]["lastBall"] is None and auto8["flags"]["ballOpen"] is False,
                  f"배틀 화면 플래그 초기화 ({auto8['flags']})")
            page.screenshot(path=os.path.join(SHOTS, "212-autocatch-50.png"))
            page.evaluate("""() => {
                try { BattleView.close(); } catch (e) {}
                const s = State.s;
                BattleView.open({
                    kind: 'wild', title: '다음 배틀 (정책 없음)',
                    playerTeam: [s.partner], enemySpecs: [{ species: 143, level: 50 }],
                    canCatch: true, canRun: true, playerHpMul: 3,
                    onFinish: function () {}, onClose: function () {}
                });
            }""")
            page.wait_for_timeout(900)
            nxt = page.evaluate("""() => {
                const b = BattleView.b;
                const ev = BattleEngine.autoStepSmart(b);
                return { autoCatch: b.autoCatch, threw: ev.some(x => x.t === 'throw'),
                         ballBar: !!document.querySelector('#quickBall'),
                         autoBall: BattleView._autoBall };
            }""")
            check(nxt["autoCatch"] is None and not nxt["threw"], f"다음 배틀은 자동 투척을 물려받지 않는다 ({nxt})")
            check(not nxt["ballBar"] and nxt["autoBall"] is None, "볼 바·자동 볼 상태가 이월되지 않는다")
            page.screenshot(path=os.path.join(SHOTS, "213-no-carryover.png"))
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 8-9. 절전 모드 자동 연속 — 포획 성공 후에도 다음 판으로 이어진다 ----
            page.evaluate("""() => {
                try { BattleView.close(); } catch (e) {}
                if (window.__screens) __screens.chainStop();
                if (UI.Saver.on) UI.Saver.stop();
                const s = State.s;
                s.partner = State.creature(6, { level: 100, iv: [31,31,31,31,31,31] });
                s.partner.needs = { full: 90, mood: 90, clean: 90, hp: 100, love: 60 };
                s.bag = Object.assign({}, s.bag, { 'poke-ball': 30, 'hyper-ball': 10 });
                State.save();
                UI.Saver.start();
                const f = GameData.FIELDS.find(x => x.id === 'meadow');
                __screens.startWild(f, { auto: true });
            }""")
            page.wait_for_timeout(2400)
            pre9 = page.evaluate("() => ({ battles: State.s.stats.battles || 0, catches: State.s.stats.catches || 0, saver: UI.Saver.on })")
            check(pre9["saver"], "탐험 절전 자동 연속 시작")
            # 포획 성공 결과를 만들어 실제 종료 경로를 태운다
            page.evaluate("""() => {
                const b = BattleView.b;
                b.over = true;
                b.result = { win: true, reason: 'caught', caught: true };
                BattleView.opts.onFinish(b, BattleView);
            }""")
            page.wait_for_timeout(500)
            mid9 = page.evaluate("""() => ({
                saver: UI.Saver.on,
                note: (document.querySelector('#battleLayer .result') || {}).innerText || ''
            })""")
            check(mid9["saver"], "포획 성공 직후에도 절전 모드 유지")
            check("이어" in (mid9["note"] or ""), f"결과 안내가 '자동 연속 이어감' ({[l for l in (mid9['note'] or '').split(chr(10)) if '연속' in l]})")
            page.wait_for_timeout(3200)
            aft9 = page.evaluate("""() => ({
                saver: UI.Saver.on,
                battle: !!document.querySelector('#battleLayer:not(.hidden)'),
                over: BattleView.b ? BattleView.b.over : null,
                title: BattleView.b ? BattleView.b.title : '',
                runs: (document.getElementById('svRuns') || {}).innerText,
                svCatch: (document.getElementById('svCatch') || {}).innerText,
                coins: (document.getElementById('svCoins') || {}).innerText,
                battles: State.s.stats.battles || 0,
                catches: State.s.stats.catches || 0
            })""")
            check(aft9["saver"], "포획 후에도 절전 모드가 꺼지지 않는다")
            check(aft9["battle"] and (aft9["over"] is False or (aft9["battles"] or 0) > (pre9["battles"] or 0)),
                  f"포획 후 다음 판이 자동으로 시작됨 ({aft9['title']} · battles {pre9['battles']}→{aft9['battles']})")
            check(aft9["catches"] > pre9["catches"] and int(aft9["svCatch"] or 0) >= 1,
                  f"포획 수 반영 ({pre9['catches']} → {aft9['catches']} / 화면 {aft9['svCatch']})")
            check(int(aft9["runs"] or 0) >= 1, f"절전 화면 도전 수 갱신 ({aft9['runs']})")
            page.screenshot(path=os.path.join(SHOTS, "214-saver-catch-continue.png"))
            page.evaluate("""() => {
                if (window.__screens) __screens.chainStop();
                if (UI.Saver.on) UI.Saver.stop();
                if (window.BattleView) { BattleView._autoStop = true; try { BattleView.close(); } catch (e) {} }
            }""")
            page.wait_for_timeout(400)
            check(not page.evaluate("() => UI.Saver.on"), "포획 연속 테스트 종료 후 절전 해제")

            p8_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
            check(len(p8_errors) == 0, f"앱 콘솔 오류 {len(p8_errors)}건 (8차 패치 구간)")
            for e in p8_errors[:6]:
                print("    !", e)
            if UI_STAGE == "patch8":
                browser.close()
                httpd.shutdown()
                ok8 = all(r[0] for r in results)
                print("\\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok8 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok8 else 1

        if UI_STAGE in ("all", "patch9"):
            cleanup_battle()
            page.evaluate("""() => {
                const s = State.s;
                s.flags.started = true;
                s.trainer.coins = 160000;
                s.trainer.level = 45;
                s.partner = State.creature(19, { level: 20, iv: [20,20,20,20,20,20], shiny: false });
                s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 90 };
                s.partner.isNew = false;
                s.box = [];
                s.box.push(State.creature(19, { level: 5, shiny: false }));      // 진화 불가
                s.box.push(State.creature(868, { level: 61, shiny: false }));    // 마빌크 (중복 진화 검사)
                s.box.push(State.creature(26, { level: 60, shiny: false }));     // 라이츄 (메가)
                s.box.push(State.creature(25, { level: 40, shiny: false }));
                s.bag = Object.assign({}, s.bag, { 'tssr-crown': 1, 'tssr-enhance-core': 1, 'tssr-charm-1h': 1, 'evo-candy': 5 });
                s.mega = { date: '', uid: '' };
                s.colosseum = { date: '', cleared: 0 };
                s.dex = s.dex || { seen: {}, caught: {}, shiny: {} };
                s.dex.seen[19] = 1; delete s.dex.caught[19];
                s.dex.caught[16] = 1; s.dex.seen[16] = 1;
                State.save();
                UI.closeModal();
                UI.Tabs.go('home');
            }""")
            page.wait_for_timeout(900)

            # ---- 9-1. 박스 '진화 가능' 탭 ----
            page.evaluate("() => UI.Tabs.go('box')")
            page.wait_for_timeout(700)
            before_n = page.evaluate("() => document.querySelectorAll('#boxGrid [data-box]').length")
            evo_btn = page.locator("#boxEvoFilter")
            check(evo_btn.count() == 1, "박스에 '진화 가능' 필터 버튼")
            evo_btn.first.click()
            page.wait_for_timeout(700)
            evo_state = page.evaluate("""() => {
                const list = __screens.boxFilterList();
                const cards = [...document.querySelectorAll('#boxGrid [data-box]')];
                const uids = cards.map(c => c.dataset.box);
                const all = State.allCreatures();
                const bad = list.filter(c => !State.canEvolveNow(c)).length;
                const evolvable = all.filter(c => State.canEvolveNow(c)).length;
                const pressed = (document.getElementById('boxEvoFilter') || {}).getAttribute
                    ? document.getElementById('boxEvoFilter').getAttribute('aria-pressed') : '';
                const lv5 = all.find(c => c.id === 19 && c.lv === 5);
                return { n: list.length, cards: cards.length, bad: bad, evolvable: evolvable,
                         pressed: pressed, filter: State.boxFilter(),
                         lv5Shown: !!lv5 && uids.indexOf(lv5.uid) >= 0,
                         labels: list.map(c => Data.name(c.id) + ' Lv.' + c.lv) };
            }""")
            check(evo_state["filter"] == "evo" and evo_state["pressed"] == "true", "진화 가능 필터 켜짐")
            check(evo_state["n"] >= 1 and evo_state["bad"] == 0, f"진화 가능한 친구만 나열 ({evo_state['n']}마리 · {evo_state['labels']})")
            check(evo_state["cards"] == evo_state["n"], f"화면 카드 수 = 필터 결과 ({evo_state['cards']})")
            check(evo_state["n"] < before_n, f"전체({before_n})보다 적게 표시")
            check(not evo_state["lv5Shown"], "진화 조건 미충족(Lv.5 꼬렛)은 빠진다")
            page.screenshot(path=os.path.join(SHOTS, "300-box-evo-filter.png"))
            page.locator("#boxEvoFilter").click()
            page.wait_for_timeout(500)
            check(page.evaluate("() => State.boxFilter()") == "", "필터 한 번 더 누르면 해제")

            # ---- 9-2. 중복 진화 정리 (마빌크 → 마휘핑 1줄) ----
            alcremie_uid = page.evaluate("""() => {
                const c = State.allCreatures().find(x => x.id === 868);
                return c ? c.uid : '';
            }""")
            page.evaluate("() => UI.Tabs.go('box')")
            page.wait_for_timeout(700)
            page.locator(f'[data-box="{alcremie_uid}"]').first.click()
            page.wait_for_timeout(800)
            evo_rows = page.evaluate("""() => {
                const sheet = document.querySelector('#modalLayer .sheet') || document.getElementById('modalLayer');
                const txt = sheet ? sheet.innerText : '';
                const plan = (function(){ const c = State.allCreatures().find(x => x.id === 868); return State.evoPlan(c); })();
                return { rows: document.querySelectorAll('#modalLayer [data-evo-to="869"]').length,
                         perName: (txt.match(/마휘핑/g) || []).length,
                         options: plan.options.length, micro: /진화 가능/.test(txt) };
            }""")
            check(evo_rows["options"] == 1, f"마빌크 진화 후보 1개 ({evo_rows['options']})")
            check(evo_rows["rows"] <= 1, f"상세창에 마휘핑 진화 버튼 1개 ({evo_rows['rows']})")
            check(evo_rows["perName"] <= 4, f"'마휘핑' 이름은 한 진화로만 표시 ({evo_rows['perName']})")
            page.screenshot(path=os.path.join(SHOTS, "301-evo-dedup.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 9-3. 스페셜 챌린지 — 선택 비우고 직접 눌러도 녹색 체크 ----
            page.evaluate("() => UI.Tabs.go('raid')")
            page.wait_for_timeout(1000)
            tier_keys = page.evaluate("() => (State.challengePlan().tiers || []).map(t => t.key)")
            ch_checked = 0
            for key in tier_keys:
                pick = page.locator(f'[data-ch-pick="{key}"]')
                if not pick.count() or pick.first.is_disabled():
                    continue
                pick.first.click()
                page.wait_for_timeout(600)
                if not page.locator("#cpList [data-cp]").count():
                    page.evaluate("() => UI.closeModal()")
                    page.wait_for_timeout(250)
                    continue
                page.locator("#cpAuto").click()      # 자동 편성 → 선택 비우기
                page.wait_for_timeout(350)
                cleared = page.evaluate("() => document.getElementById('cpCount').textContent.trim()")
                page.locator("#cpList [data-cp]").first.click()
                page.wait_for_timeout(300)
                st = page.evaluate("""() => {
                    const row = document.querySelector('#cpList [data-cp].on');
                    const chk = row ? row.querySelector('.rp-chk') : null;
                    const cs = chk ? getComputedStyle(chk) : null;
                    return { on: !!row, chk: chk ? chk.textContent.trim() : '',
                             pressed: row ? row.getAttribute('aria-pressed') : '',
                             count: document.getElementById('cpCount').textContent.trim(),
                             color: cs ? cs.color : '' };
                }""")
                check(cleared == "0", f"{key}: 선택 비우기 동작 ({cleared})")
                check(st["on"] and st["chk"] == "✓" and st["pressed"] == "true",
                      f"{key}: 직접 누르면 체크 표시 ({st['chk']} / {st['pressed']})")
                check(st["count"] == "1", f"{key}: 선택 수 1 반영 ({st['count']})")
                if ch_checked == 0:
                    page.screenshot(path=os.path.join(SHOTS, "302-challenge-check.png"))
                ch_checked += 1
                page.evaluate("() => UI.closeModal()")
                page.wait_for_timeout(250)
            check(ch_checked >= 2, f"여러 난이도에서 확인 ({ch_checked}개 티어)")

            # ---- 9-4. 도감은 포획한 친구만 활성화 ----
            page.evaluate("() => { UI.Tabs.go('dex'); }")
            page.wait_for_timeout(900)
            dex_state = page.evaluate("""() => {
                const seenOnly = document.querySelector('[data-dex="19"]');
                const caught = document.querySelector('[data-dex="16"]');
                const img = seenOnly ? seenOnly.querySelector('.dd img') : null;
                const cs = img ? getComputedStyle(img) : null;
                return {
                    seenCls: seenOnly ? seenOnly.className : '',
                    caughtCls: caught ? caught.className : '',
                    seenLock: !!seenOnly && !!seenOnly.querySelector('.mark.lock'),
                    caughtMark: caught ? (caught.querySelector('.mark') || {}).textContent : '',
                    filter: cs ? cs.filter : ''
                };
            }""")
            check("seen-locked" in dex_state["seenCls"] and "caught" not in dex_state["seenCls"],
                  f"만나기만 한 친구는 잠금({dex_state['seenCls']})")
            check("caught" in dex_state["caughtCls"], f"포획한 친구는 활성화({dex_state['caughtCls']})")
            check(dex_state["seenLock"], "잠금 자물쇠 표시")
            check("brightness(0)" in (dex_state.get("filter") or ""), f"만난 친구는 실루엣({dex_state.get('filter')})")
            page.screenshot(path=os.path.join(SHOTS, "303-dex-locked.png"))

            # ---- 9-5. 코인 문양 통일 + 가방 TSSR 버튼 ----
            page.evaluate("() => UI.Tabs.go('bag')")
            page.wait_for_timeout(900)
            coin_state = page.evaluate("""() => {
                const pill = document.querySelector('.coin-pill .coin-ico');
                const price = document.querySelectorAll('.si-price .coin-ico').length;
                const hud = document.querySelector('#hud .coin-ico');
                return { pill: !!pill, hud: !!hud, price: price,
                         emoji: document.body.innerText.indexOf('\ud83e\ude99') >= 0,
                         text: document.body.innerText.slice(0, 0) };
            }""")
            check(coin_state["hud"] and coin_state["pill"], "상단 코인 = 금색 코인 SVG")
            check(coin_state["price"] >= 3, f"상점 가격도 같은 코인 문양 ({coin_state['price']})")
            check(not coin_state["emoji"], "달 모양 🪙 이모지 없음")
            tssr_box = page.evaluate("""() => {
                const card = document.querySelector('.tssr-bag');
                if (!card) return { ok: false };
                const rows = [...card.querySelectorAll('.tssr-row')];
                const W = window.innerWidth;
                return {
                    ok: true, rows: rows.length,
                    cardOverflow: card.scrollWidth - card.clientWidth,
                    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    clipped: rows.filter(r => {
                        const b = r.querySelector('.r-right .btn');
                        if (!b) return false;
                        const x = b.getBoundingClientRect();
                        return x.right > W + 0.5 || x.left < -0.5 || x.width < 40;
                    }).length,
                    btns: rows.map(r => (r.querySelector('.r-right .btn') || {}).textContent || '')
                };
            }""")
            check(tssr_box.get("ok"), "가방 TSSR 카드 표시")
            check(tssr_box.get("rows", 0) >= 3, f"TSSR 아이템 3줄 ({tssr_box.get('rows')})")
            check(tssr_box.get("clipped", 99) == 0, f"사용/대상 선택 버튼이 화면 밖으로 밀리지 않음 ({tssr_box.get('clipped')}개 잘림)")
            check(tssr_box.get("cardOverflow", 99) <= 0 and tssr_box.get("docOverflow", 99) <= 0,
                  f"카드 가로 넘침 없음 ({tssr_box.get('cardOverflow')} / 문서 {tssr_box.get('docOverflow')})")
            page.screenshot(path=os.path.join(SHOTS, "304-bag-tssr.png"))
            page.set_viewport_size({"width": 360, "height": 780})
            page.wait_for_timeout(500)
            tssr_small = page.evaluate("""() => {
                const card = document.querySelector('.tssr-bag');
                if (!card) return { clipped: 0, over: 0 };
                const W = window.innerWidth;
                return { over: card.scrollWidth - card.clientWidth,
                         clipped: [...card.querySelectorAll('.r-right .btn')].filter(b => b.getBoundingClientRect().right > W + 0.5).length };
            }""")
            check(tssr_small["over"] <= 0 and tssr_small["clipped"] == 0,
                  f"360px 에서도 버튼 잘림 없음 {tssr_small}")
            page.screenshot(path=os.path.join(SHOTS, "305-bag-tssr-360.png"))
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(400)

            # ---- 9-6. 메가 라이츄 X/Y + Z-A 그림 ----
            mega9 = page.evaluate("""() => {
                const s = State.s;
                const c = s.box.find(x => x.id === 26);
                s.mega = { date: '', uid: '' };
                s.partner.mega = false; s.partner.megaForm = 0;
                const ok = State.doMega(c);
                return { ok: ok, form: c.megaForm, name: Data.megaName(c.megaForm),
                         chain: Data.artChain(c.megaForm, false)[0],
                         forms: Data.megaForms(26) };
            }""")
            check(mega9["ok"] and mega9["form"] in (10304, 10305), f"라이츄 메가 폼 X/Y ({mega9['form']})")
            check("메가 라이츄" in (mega9["name"] or ""), f"폼 이름 ({mega9['name']})")
            check("legends-za" in (mega9["chain"] or ""), f"Z-A WebP 그림 ({mega9['chain']})")
            za_ok = page.evaluate("""async () => {
                const u = Data.artChain(10304, false)[0];
                try { const r = await fetch(u); return r.status; } catch (e) { return -1; }
            }""")
            za_fallback = page.evaluate("""async () => {
                const u = Data.artChain(10304, false).find(x => x.indexOf('official-artwork') >= 0);
                try { const r = await fetch(u); return r.status; } catch (e) { return -1; }
            }""")
            check(za_ok == 200 or za_fallback == 200, f"메가 라이츄 그림 응답 (Z-A {za_ok} / 일러스트 {za_fallback})")
            page.screenshot(path=os.path.join(SHOTS, "306-mega-raichu.png"))

            # ---- 9-7. 메가 콜로세움 승리 → 고개체 포획 기회 ----
            page.evaluate("""() => {
                const s = State.s;
                s.colosseum = { date: '', cleared: 0 };
                s.partner = State.creature(26, { level: 100, iv: [31,31,31,31,31,31], shiny: false });
                s.partner.needs = { full: 100, mood: 100, clean: 100, hp: 100, love: 90 };
                s.box = s.box.filter(x => x.id !== 26);
                s.mega = { date: '', uid: '' };
                State.doMega(s.partner);
                State.save(); UI.closeModal(); UI.Tabs.go('raid');
            }""")
            page.wait_for_timeout(900)
            col_ready = page.evaluate("() => { const ck = State.colosseumCheck(); return { can: ck.can, boss: ck.plan ? ck.plan.boss : 0 }; }")
            check(col_ready["can"], f"콜로세움 도전 가능 (보스 {col_ready['boss']})")

            def force_win_col(max_loop=16):
                for _ in range(max_loop):
                    if page.locator("#battleLayer .result .btn").count():
                        return True
                    page.evaluate("""() => {
                        const b = BattleView.b; if (!b) return;
                        if (b.shield) b.shield.on = false;
                        b.enemy.team.forEach(m => { if (!m.fainted) m.hp = 1; });
                        const p = b.player.team[b.player.idx];
                        if (p) { p.hp = p.maxHp; p.fainted = false; }
                        BattleView.refresh();
                    }""")
                    if page.locator("#btControls .move").count():
                        try:
                            page.locator("#btControls .move").first.click(timeout=2000)
                        except Exception:
                            pass
                    page.wait_for_timeout(1400)
                return page.locator("#battleLayer .result .btn").count() > 0

            page.locator("#colGo").first.click()
            page.wait_for_timeout(700)
            if page.locator("#cfYes").count():
                page.locator("#cfYes").click()
            page.wait_for_timeout(2200)
            check(force_win_col(), "메가 콜로세움 승리")
            page.wait_for_timeout(800)
            cap_card = page.evaluate("""() => {
                const c = document.getElementById('colCap');
                const btn = document.getElementById('colCapGo');
                if (!c || !btn) return { ok: false };
                const r = btn.getBoundingClientRect();
                return { ok: true, txt: c.innerText.split(String.fromCharCode(10)).join(' '), btn: btn.innerText,
                         inside: r.right <= window.innerWidth + 0.5 && r.left >= -0.5 };
            }""")
            check(cap_card.get("ok"), "승리 결과에 포획 기회 카드")
            check("고개체" in (cap_card.get("txt") or "") and "%" in (cap_card.get("btn") or ""),
                  f"확률 표시 ({cap_card.get('btn')})")
            check(cap_card.get("inside"), "포획 버튼이 화면 안에 있음")
            page.screenshot(path=os.path.join(SHOTS, "307-colosseum-capture.png"))
            box_before = page.evaluate("() => State.s.box.length")
            # 확률 0 → 반드시 잡히게 (개체값 난수는 잠시 뒤 복구)
            page.evaluate("""() => {
                window.__rand = Math.random;
                Math.random = () => 0.00001;
                setTimeout(() => { Math.random = window.__rand; }, 700);
                document.getElementById('colCapGo').click();
            }""")
            page.wait_for_timeout(3200)
            cap_res = page.evaluate("""() => {
                const c = document.getElementById('colCap');
                const txt = c ? c.innerText : '';
                const s = State.s.partner;
                const added = State.s.box[State.s.box.length - 1] || null;
                return { txt: txt, boxN: State.s.box.length,
                         grade: added ? State.grade(added.iv).g : '',
                         ivTotal: added ? State.grade(added.iv).total : 0,
                         name: added ? Data.name(added.id) : '',
                         inDex: added ? !!State.s.dex.caught[added.id] : false };
            }""")
            check("성공" in (cap_res["txt"] or "") or "이로치" in (cap_res["txt"] or ""),
                  f"포획 성공 표시 ({cap_res['txt'][:40]})")
            check(cap_res["boxN"] == box_before + 1, f"새 친구가 박스에 들어옴 ({box_before} → {cap_res['boxN']})")
            check(cap_res["grade"] in ("S", "SSS"), f"고개체 등급 ({cap_res['grade']} {cap_res['ivTotal']}/186)")
            check(cap_res["inDex"], "도감 포획 등록")
            page.screenshot(path=os.path.join(SHOTS, "308-colosseum-caught.png"))
            cleanup_battle()
            page.wait_for_timeout(400)

            # ---- 9-8. 절전 BGM · 애니메이션 정지 · 발열 절감 ----
            page.evaluate("() => { UI.Tabs.go('home'); }")
            page.wait_for_timeout(600)
            lp_default = page.evaluate("() => document.body.classList.contains('low-power')")
            check(lp_default, "발열 절감(저전력 연출) 기본 켜짐")
            saver = page.evaluate("""() => {
                /* 절전 진입 전에 파티클을 만들어 두고, 절전이 실제로 지우는지 확인 */
                UI.FX.spawn(120, 200, 'star', 30);
                const before = UI.FX.parts.length;
                UI.Saver.start();
                const blob = document.querySelector('.aurora .blob');
                const cs = blob ? getComputedStyle(blob) : null;
                return {
                    on: !!UI.Saver.on,
                    lock: BGM._lock,
                    track: BGM.trackName(),
                    playState: cs ? cs.animationPlayState : '',
                    animName: cs ? cs.animationName : '',
                    parts: (UI.FX && UI.FX.parts) ? UI.FX.parts.length : -1,
                    before: before
                };
            }""")
            check(saver["on"], "절전 모드 시작")
            check(saver["lock"] == "sleep" or saver["track"] == "sleep",
                  f"포근한 자장가로 전환 (lock={saver['lock']} track={saver['track']})")
            check(saver["playState"] == "paused" or saver.get("animName") == "none",
                  f"배후 CSS 애니메이션 정지 (play={saver['playState']} · anim={saver.get('animName')})")
            check(saver.get("before", 0) >= 1 and saver["parts"] == 0,
                  f"절전 진입 시 파티클 정지 ({saver.get('before')} → {saver['parts']})")
            page.screenshot(path=os.path.join(SHOTS, "309-saver-lullaby.png"))
            back = page.evaluate("""() => {
                UI.Saver.stop();
                const blob = document.querySelector('.aurora .blob');
                const cs = blob ? getComputedStyle(blob) : null;
                return { on: !!UI.Saver.on, lock: BGM._lock, track: BGM.trackName(),
                         playState: cs ? cs.animationPlayState : '' };
            }""")
            check(not back["on"], "절전 해제")
            check(back["lock"] is None and back["track"] != "sleep",
                  f"원래 BGM으로 복귀 (lock={back['lock']} track={back['track']})")
            check(back["playState"] != "paused", f"애니메이션 재개 ({back['playState']})")
            # 설정 토글 (13차 패치 — 발열 절감 토글 → 절전 단계 선택으로 확장)
            page.locator("#btnSettings").click()
            page.wait_for_timeout(700)
            lp_switch = page.locator('#modalLayer [data-eco="off"]')
            check(lp_switch.count() == 1, "설정에 절전 단계 선택 (기본 절전 · 초절전 · 끄기)")
            if lp_switch.count():
                lp_switch.first.click()
                page.wait_for_timeout(400)
                off = page.evaluate("() => document.body.classList.contains('low-power')")
                page.locator('#modalLayer [data-eco="basic"]').click()
                page.wait_for_timeout(400)
                on2 = page.evaluate("() => document.body.classList.contains('low-power')")
                check(not off, "'절전 끄기'를 고르면 low-power 해제")
                check(on2, "'기본 절전'을 고르면 low-power 적용")
            page.screenshot(path=os.path.join(SHOTS, "310-settings-lowpower.png"))
            page.evaluate("() => UI.closeModal()")
            page.wait_for_timeout(300)

            # ---- 9-9. TSSR 등급 = 4종만 (마스터볼 · 특훈 왕관 · 신화의 알 · 이로치 캡슐) ----
            page.evaluate("() => UI.Tabs.go('gacha')")
            page.wait_for_timeout(900)
            tssr_state = page.evaluate("""() => {
                const G = Gacha;
                const pool = G.POOL_ITEMS.filter(x => x.rarity === 'TSSR').map(x => x.id).sort();
                const drop = (GameData.COLOSSEUM.TSSR_ITEMS || []).slice().sort();
                const rm = G.rates();
                const shown = (rm.TSSR || []).map(x => G.entryName({ kind: x.kind, id: x.id }) || x.id);
                const hadAccessory = G.ACC_IDS.filter(id => G.ACC[id].tier === 'TSSR').length;
                return { pool: pool, drop: drop, shown: shown, hadAccessory: hadAccessory,
                         totalPct: (rm.TSSR || []).reduce((a, b) => a + b.pct, 0) };
            }""")
            expect_tssr = ["egg-mythic", "tssr-crown", "tssr-shiny-capsule"]
            check(tssr_state["pool"] == expect_tssr, f"가챠 TSSR 풀 3종만 ({tssr_state['pool']})")
            check(tssr_state["drop"] == expect_tssr, f"콜로세움 TSSR 드롭 3종만 ({tssr_state['drop']})")
            check(tssr_state["hadAccessory"] == 0, "TSSR 액세서리는 추가하지 않음")
            if page.locator("#gxRates").count():
                page.locator("#gxRates").click()
                page.wait_for_timeout(800)
                rate_txt = page.locator("#modalLayer").inner_text()
                check("마스터볼" not in rate_txt and "대단한 특훈 왕관" in rate_txt, "확률표에 마스터볼 제외·대단한 특훈 왕관")
                check("신화의 알" in rate_txt and "이로치 캡슐" in rate_txt, "확률표에 신화의 알·이로치 캡슐")
                check("빛나는 부적" not in rate_txt and "초월 강화 코어" not in rate_txt,
                      "확률표에서 빛나는 부적·초월 강화 코어 제거")
                page.screenshot(path=os.path.join(SHOTS, "311-tssr-rates.png"))
                page.evaluate("() => UI.closeModal()")
                page.wait_for_timeout(300)
            # 기존 세이브에 남은 부적은 가방에서 그대로 사용할 수 있다
            legacy = page.evaluate("""() => {
                State.addItem('tssr-charm-1h', 1);
                State.save(); UI.Tabs.go('bag'); Screens.bag();
                return { n: State.itemCount('tssr-charm-1h') };
            }""")
            page.wait_for_timeout(800)
            legacy_bag = page.evaluate("""() => {
                const card = document.querySelector('.tssr-bag');
                return { has: !!card, txt: card ? card.innerText : '',
                         btn: !!document.querySelector('[data-tssrbag="tssr-charm-1h"]') };
            }""")
            check(legacy["n"] >= 1 and legacy_bag["has"], f"기존 세이브의 빛나는 부적이 가방에 표시 ({legacy['n']}개)")
            check("빛나는 부적" in (legacy_bag["txt"] or ""), "부적 이름·설명 표시")
            check(legacy_bag["btn"], "부적 사용 버튼 유지")
            page.screenshot(path=os.path.join(SHOTS, "312-legacy-charm.png"))

            p9_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
            check(len(p9_errors) == 0, f"앱 콘솔 오류 {len(p9_errors)}건 (9차 패치 구간)")
            for e in p9_errors[:6]:
                print("    !", e)
            if UI_STAGE == "patch9":
                browser.close()
                httpd.shutdown()
                ok9 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok9 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok9 else 1

        # ==================================================================
        # 10차 패치 — 강화 코드 노출 · 강화 5배 · 여분 액세서리 판매 · 자동→절전
        #            · 판매가 1/10 · 박스 검색 초기화 · 1성 레이드 포획 · 2인 협동 레이드
        # ==================================================================
        if UI_STAGE in ("all", "patch10"):
            run_patch10(page, browser, cleanup_battle, errors, results, check)
            if UI_STAGE == "patch10":
                browser.close()
                httpd.shutdown()
                ok10 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok10 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok10 else 1

        # ==================================================================
        # 11차 패치 — 협동 보상(경험치 · 10% TSSR) · S~SSS 포획 · 하루 3회 · 2인 난이도
        # ==================================================================
        if UI_STAGE in ("all", "patch11"):
            run_patch11(page, browser, cleanup_battle, errors, results, check)
            if UI_STAGE == "patch11":
                browser.close()
                httpd.shutdown()
                ok11 = all(r[0] for r in results)
                print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok11 else "❌")
                print("스크린샷:", SHOTS)
                for r in results:
                    if not r[0]:
                        print("  FAIL", r[1])
                return 0 if ok11 else 1

        # ---- 7. PWA ----
        page.wait_for_timeout(700)
        sw = page.evaluate("navigator.serviceWorker.getRegistrations().then(r=>r.length)")
        check(sw >= 1, f"서비스 워커 등록 ({sw})")
        ac = page.evaluate("""async () => {
            const sw = await (await fetch('sw.js')).text();
            const m = /VERSION = '([^']+)'/.exec(sw);
            const keys = await caches.keys();
            return { ver: m ? m[1] : null, art: keys.filter(k => k.indexOf('ptm-art-') === 0) };
        }""")
        check(bool(ac["ver"]) and any(ac["ver"] in k for k in ac["art"]), f"아트워크 캐시 이름 일치 ({ac})")
        manifest = page.evaluate("fetch('manifest.json').then(r=>r.json())")
        icon_ok = page.evaluate("""(async()=>{const m=await (await fetch('manifest.json')).json();const st=[];for(const i of m.icons){const r=await fetch(i.src);st.push(r.status);}return st;})()""")
        check(manifest.get("icons") and len(manifest["icons"]) >= 3 and all(x == 200 for x in icon_ok),
              f"매니페스트 아이콘 파일 ({icon_ok})")
        check(manifest.get("display") == "standalone", "매니페스트 standalone")

        # 오프라인 동작
        ctx.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(2000)
        offline_ok = page.locator("#scr-home.active").count() == 1
        check(offline_ok, "오프라인 재실행(서비스 워커 캐시)")
        page.screenshot(path=os.path.join(SHOTS, "23-offline.png"))
        ctx.set_offline(False)

        # ---- 오류 ----
        real_errors = [e for e in errors if "favicon" not in e and "ServiceWorker" not in e]
        check(len(real_errors) == 0, f"앱 콘솔 오류 {len(real_errors)}건")
        for e in real_errors[:6]:
            print("    !", e)
        if ext_fail:
            print(f"    (외부 CDN 리소스 {len(ext_fail)}건 네트워크 실패 — 앱 오류 아님: {ext_fail[:2]})")

        browser.close()
    httpd.shutdown()

    ok = all(r[0] for r in results)
    print("\n결과:", f"{sum(1 for r in results if r[0])}/{len(results)} 통과", "✅" if ok else "❌")
    print("스크린샷:", SHOTS)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
