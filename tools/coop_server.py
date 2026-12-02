#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
coop_server.py — 포켓몬 다마고치 로컬 서버 (정적 파일 + 2인 협동 레이드 + 2인 실시간 대전)

실행하기.command 가 이 파일을 실행합니다.
  · 정적 파일: 프로젝트 폴더 그대로 (Cache-Control: no-store)
  · 협동 레이드: 같은 Wi-Fi 안의 두 폰이 4자리 코드로 방을 만들고 함께 보스를 때립니다.
      POST /api/coop/create   방 만들기 (호스트)
      POST /api/coop/join     4자리 코드로 참가 (게스트)
      GET  /api/coop/state    방 상태 폴링 (보스 HP · 두 플레이어 · 합동 로그)
      POST /api/coop/action   공격 1회 (서버에서 보스 HP 차감 + 보스 반격)
      POST /api/coop/leave    방 나가기
      GET  /api/coop/ping     서버가 협동 레이드를 지원하는지 확인

  · 2인 실시간 6vs6 대전 (12차 패치): 같은 Wi-Fi 두 폰이 4자리 코드로 방을 만들고
    각자 최대 6마리로 싸웁니다. 서버가 턴·HP·기절·승패의 유일한 기준입니다.
      POST /api/pvp/create    방 만들기 (+출전 팀 스냅샷)
      POST /api/pvp/join      4자리 코드로 참가 (+출전 팀 스냅샷)
      GET  /api/pvp/state     방 상태 폴링 (양쪽 팀 HP · 현재 포켓몬 · 로그 · 턴 진행)
      POST /api/pvp/move      기술 선택 (양쪽이 모두 고르면 서버가 턴을 진행)
      POST /api/pvp/switch    포켓몬 교체
      POST /api/pvp/rematch   다시 붙기 (같은 팀으로 새 승부)
      POST /api/pvp/leave     나가기 (대전 중이면 기권 — 보상 없음)
      GET  /api/pvp/ping      서버가 대전을 지원하는지 확인

모든 상태는 메모리에만 있고(서버를 끄면 사라집니다), 잠금(Lock)으로 한 번에 한 요청만
방 상태를 건드립니다. 개인정보는 방 코드·닉네임·출전 포켓몬 정보만 씁니다.
"""
import http.server
import json
import math
import os
import random
import socketserver
import sys
import threading
import time
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOM_TTL = 3 * 3600          # 3시간 지난 방은 자동 정리
MAX_ROOMS = 200
MAX_LOG = 40

# ---- 11차 패치 — 2인 합동 난이도 ----
#  data.js 의 GameData.COOP.duo 와 같은 값 (두 파일을 함께 고칠 것)
DUO = {
    1: {'hpMul': 2.45, 'lvBonus': 4, 'hitFrac': 0.50},
    3: {'hpMul': 2.55, 'lvBonus': 8, 'hitFrac': 0.65},
    5: {'hpMul': 2.75, 'lvBonus': 16, 'hitFrac': 0.80},
}
DUO_HP_MIN = 2.3
DUO_HP_MAX = 2.8
#  레이드 보스 레벨 상한 (data.js RAID.tiers 와 같은 값 — 17차 패치 Lv.200 시대)
TIER_LV = {1: (5, 120), 3: (18, 210), 5: (40, 230)}
MAX_LV = 200

LOCK = threading.Lock()
ROOMS = {}
_seq = [0]


def _next_seq():
    _seq[0] += 1
    return _seq[0]


def _clean_old(now):
    dead = [c for c, r in ROOMS.items() if now - r.get('touchedAt', r.get('createdAt', now)) > ROOM_TTL]
    for c in dead:
        ROOMS.pop(c, None)


def _log(room, slot, text, kind='hit'):
    room['log'].append({'seq': _next_seq(), 'at': round(time.time(), 3), 'slot': slot,
                        'text': str(text)[:120], 'kind': kind})
    if len(room['log']) > MAX_LOG:
        room['log'] = room['log'][-MAX_LOG:]


def _new_code():
    for _ in range(400):
        code = '%04d' % random.randint(0, 9999)
        if code not in ROOMS:
            return code
    # 방이 너무 많으면 가장 오래된 방을 밀어낸다
    oldest = min(ROOMS.items(), key=lambda kv: kv[1].get('createdAt', 0))[0]
    ROOMS.pop(oldest, None)
    return '%04d' % random.randint(0, 9999)


def _player(raw, slot):
    raw = raw or {}
    lead = raw.get('lead') or {}
    team = raw.get('team') or []
    if not isinstance(team, list):
        team = []
    lvl = int(lead.get('lv') or 1)
    max_hp = max(1, int(lead.get('maxHp') or (lead.get('hp') or 120)))
    # 11차 패치 — 2인 난이도 계산용 정보 (선두 레벨 · 파티 최고 레벨 · 합산 전투력)
    try:
        party_max_lv = int(raw.get('partyMaxLv') or lvl)
    except (TypeError, ValueError):
        party_max_lv = lvl
    try:
        power = int(raw.get('power') or 0)
    except (TypeError, ValueError):
        power = 0
    party_max_lv = max(1, min(MAX_LV, party_max_lv))
    power = max(0, min(1000000, power))
    return {
        'slot': slot,
        'nick': str(raw.get('nick') or ('1P' if slot == 1 else '2P'))[:14],
        'lead': {
            'id': int(lead.get('id') or 25),
            'name': str(lead.get('name') or lead.get('id') or '포켓몬')[:20],
            'lv': max(1, min(MAX_LV, lvl)),
            'maxHp': max_hp,
            'hp': max_hp,
            'shiny': bool(lead.get('shiny')),
        },
        'team': [int(x) for x in team[:6] if str(x).isdigit()],
        'partyMaxLv': party_max_lv,
        'power': power,
        'dmg': max(1, int(round(lvl * 1.05 + 14))),      # 공격 1회 평균 피해 추정 (Coop.myAttack 과 같은 식)
        'actions': 0,
        'joinedAt': round(time.time(), 3),
        'lastAt': round(time.time(), 3),
        'left': False,
    }


def _duo_difficulty(room):
    """11차 패치 — 2P 참가 순간 두 사람의 레벨·전투력으로 보스 Lv·체력·반격을 다시 계산한다.

    · 체력 = '1P 기준 체력(솔로 레이드와 같은 hpMul)' × 2.3~2.8
             (두 사람 전력비 ratio · 2P 파티 레벨비 lvDev 로 보정 · DUO['hpMul'] 기본값)
    · 보스 Lv = 두 사람 파티 최고 레벨의 평균 + 티어 보정 (레이드 상한 안에서)
    · 반격은 '예상 타격 횟수'로 나누어 티어별 자기 최대 HP의 50/65/80%를 잃게 맞춘다
      (한 방 상한은 최대 HP의 12% — 저티어 보스가 순식간에 끝날 때도 끔찍하게 아프지 않게)
      (타격 수가 1인 때보다 2.3~2.8배 늘어나므로 총 피해는 확실히 무겁다)
    """
    p1 = room['players'].get(1)
    p2 = room['players'].get(2)
    if not p1 or not p2:
        return None
    tier = room['tier']
    cfg = DUO.get(tier, DUO[3])
    pw1 = max(1, p1.get('power') or 1)
    pw2 = max(1, p2.get('power') or 1)
    ratio = (pw1 + pw2) / (2.0 * pw1)
    ratio = max(0.5, min(1.6, ratio))
    lv_dev = (p2.get('partyMaxLv') or 1) / float(p1.get('partyMaxLv') or 1)
    lv_dev = max(0.6, min(1.6, lv_dev))
    mul = cfg['hpMul'] + (ratio - 1.0) * 0.45 + (lv_dev - 1.0) * 0.35
    mul = round(max(DUO_HP_MIN, min(DUO_HP_MAX, mul)), 2)

    lo, hi = TIER_LV.get(tier, TIER_LV[3])
    avg_lv = ((p1.get('partyMaxLv') or 1) + (p2.get('partyMaxLv') or 1)) / 2.0
    boss_lv = int(round(avg_lv + cfg['lvBonus']))
    boss_lv = max(lo, min(hi, boss_lv))

    base = room.get('soloMaxHp') or room['maxHp']
    new_max = max(90, min(200000, int(round(base * mul))))
    total_dmg = max(1, (p1.get('dmg') or 1) + (p2.get('dmg') or 1))
    hits = new_max / float(total_dmg)          # 한 사람이 때리는 대략적인 횟수
    counter = {}
    for slot, p in ((1, p1), (2, p2)):
        pool = max(1, p['lead']['maxHp'])
        dmg = pool * cfg['hitFrac'] / max(1.0, hits)
        #  한 방에 너무 많이 맞지 않도록(최소 8번은 버티게) 상한을 둔다 — 저티어 보스가 순식간에 녹을 때 대비
        counter[slot] = max(1, min(int(round(pool * 0.12)), int(round(dmg))))
    room['maxHp'] = new_max
    room['hp'] = new_max
    room['bossLv'] = boss_lv
    room['counter'] = counter
    room['duo'] = {'mul': mul, 'bossLv': boss_lv, 'hits': round(hits, 1),
                   'power': [pw1, pw2], 'partyMaxLv': [p1.get('partyMaxLv'), p2.get('partyMaxLv')]}
    return room['duo']


def _public(room):
    """폰으로 내려보내는 방 상태 (내부 필드 제외)"""
    players = {}
    for slot, p in room['players'].items():
        players[str(slot)] = {
            'slot': p['slot'], 'nick': p['nick'], 'lead': p['lead'],
            'actions': p['actions'], 'joinedAt': p['joinedAt'], 'left': p.get('left', False),
        }
    return {
        'ok': True,
        'code': room['code'],
        'tier': room['tier'],
        'boss': room['boss'],
        'bossLv': room['bossLv'],
        'maxHp': room['maxHp'],
        'hp': max(0, room['hp']),
        'status': room['status'],
        'players': players,
        'log': room['log'][-24:],
        'round': room['round'],
        'soloMaxHp': room.get('soloMaxHp') or room['maxHp'],
        'duo': room.get('duo'),
        'counter': room.get('counter'),
        'createdAt': room['createdAt'],
        'startedAt': room.get('startedAt'),
        'updatedAt': round(time.time(), 3),
    }


def _err(msg, code=400):
    return code, {'ok': False, 'error': msg}


def coop_create(body):
    now = time.time()
    with LOCK:
        _clean_old(now)
        if len(ROOMS) >= MAX_ROOMS:
            return _err('방이 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 503)
        tier = int(body.get('tier') or 3)
        if tier not in (1, 3, 5):
            return _err('지원하지 않는 티어예요.')
        boss = int(body.get('boss') or 1)
        boss_lv = max(1, min(240, int(body.get('bossLv') or 30)))
        max_hp = max(50, min(200000, int(body.get('maxHp') or (boss_lv * 60))))
        code = _new_code()
        room = {
            'code': code, 'tier': tier, 'boss': boss, 'bossLv': boss_lv,
            'maxHp': max_hp, 'hp': max_hp, 'status': 'waiting', 'round': 0,
            'players': {1: _player(body, 1)},
            'log': [], 'createdAt': round(now, 3), 'touchedAt': now,
            'soloMaxHp': max_hp,          # 11차 패치 — 2P 합류 시 이 값에 2인 배율을 곱한다
        }
        _log(room, 1, '%s님이 방을 만들었어요. 친구를 기다리는 중…' % room['players'][1]['nick'], 'sys')
        ROOMS[code] = room
        return 200, _public(room)


def coop_join(body):
    now = time.time()
    code = str(body.get('code') or '').strip()
    with LOCK:
        _clean_old(now)
        room = ROOMS.get(code)
        if not room:
            return _err('그 코드의 방이 없어요. 4자리 코드를 다시 확인해 주세요.', 404)
        if room['status'] in ('win', 'lose'):
            return _err('이미 끝난 방이에요. 새 방을 만들어 주세요.', 409)
        p2 = room['players'].get(2)
        if p2 and room['status'] == 'battle' and not p2.get('left'):
            return _err('이미 두 명이 참가 중인 방이에요.', 409)
        guest = _player(body, 2)
        if p2:   # 재접속(새로고침) — 진행 상황은 그대로 두고 정보만 갱신
            guest['lead']['hp'] = max(1, min(guest['lead']['maxHp'], p2['lead'].get('hp') or guest['lead']['maxHp']))
            guest['actions'] = p2.get('actions', 0)
            room['players'][2] = guest
            _log(room, 2, '%s님이 다시 접속했어요.' % guest['nick'], 'sys')
        else:
            room['players'][2] = guest
            room['status'] = 'battle'
            room['startedAt'] = round(now, 3)
            _log(room, 2, '%s님이 참가했어요! 협동 레이드 시작!' % guest['nick'], 'sys')
            # 11차 패치 — 두 사람의 전력으로 보스 Lv·체력·반격을 다시 계산
            duo = _duo_difficulty(room)
            if duo:
                _log(room, 2, '두 사람의 전력으로 난이도 조정 — 보스 Lv.%d · HP %s (1인 대비 ×%.2f)'
                     % (room['bossLv'], format(room['maxHp'], ','), duo['mul']), 'sys')
        room['touchedAt'] = now
        return 200, _public(room)


def coop_state(query):
    code = (query.get('code') or [''])[0].strip()
    with LOCK:
        room = ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요. 코드를 확인해 주세요.', 404)
        room['touchedAt'] = time.time()
        # 오래 응답 없는 플레이어는 '나감' 표시
        for p in room['players'].values():
            if room['status'] == 'battle' and time.time() - p.get('lastAt', time.time()) > 25:
                p['left'] = True
        return 200, _public(room)


def coop_action(body):
    now = time.time()
    code = str(body.get('code') or '').strip()
    try:
        slot = int(body.get('slot') or 0)
    except (TypeError, ValueError):
        slot = 0
    with LOCK:
        room = ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요.', 404)
        if room['status'] == 'waiting':
            return _err('아직 친구가 참가하지 않았어요.', 409)
        if room['status'] in ('win', 'lose'):
            return 200, _public(room)
        me = room['players'].get(slot)
        if not me:
            return _err('이 방의 플레이어가 아니에요.', 403)
        if me['left']:
            me['left'] = False
        me['lastAt'] = now
        if me['lead']['hp'] <= 0:
            return _err('기절해서 공격할 수 없어요. 잠시 숨을 고르는 중…', 409)
        # 데미지는 폰이 계산해 보내지만, 서버가 범위를 좁혀 이상한 값을 막는다
        cap = int(room['maxHp'] * 0.25) + 10
        try:
            dmg = int(round(float(body.get('damage') or 0)))
        except (TypeError, ValueError):
            dmg = 0
        dmg = max(1, min(cap, dmg))
        move = str(body.get('move') or '공격')[:18]
        room['hp'] = max(0, room['hp'] - dmg)
        room['round'] += 1
        me['actions'] += 1
        _log(room, slot, '%s · %s → %s 피해' % (me['nick'], move, format(dmg, ',')), 'hit')
        if room['hp'] <= 0:
            room['status'] = 'win'
            _log(room, slot, '보스를 쓰러뜨렸다! 두 사람 모두 보상을 받아요 🎉', 'win')
        else:
            # 보스 반격 — 이번에 공격한 사람에게
            #  11차 패치 — 2인 방은 합류 때 계산한 반격 피해(자기 최대 HP 기준)를 쓴다
            counter = (room.get('counter') or {}).get(slot)
            if counter:
                raw = max(1, int(round(counter * random.uniform(0.85, 1.15))))
            else:
                base = 6 + room['bossLv'] * 0.42
                raw = int(round(base * random.uniform(0.85, 1.2)))
            me['lead']['hp'] = max(0, me['lead']['hp'] - raw)
            _log(room, slot, '보스 반격 → %s %s 피해' % (me['nick'], format(raw, ',')), 'boss')
            alive = [p for p in room['players'].values() if p['lead']['hp'] > 0 and not p.get('left')]
            if not alive:
                room['status'] = 'lose'
                _log(room, slot, '두 사람 모두 쓰러졌다… 다시 도전해 보자', 'lose')
        room['touchedAt'] = now
        return 200, _public(room)


def coop_leave(body):
    code = str(body.get('code') or '').strip()
    try:
        slot = int(body.get('slot') or 0)
    except (TypeError, ValueError):
        slot = 0
    with LOCK:
        room = ROOMS.get(code)
        if not room:
            return 200, {'ok': True, 'closed': True}
        p = room['players'].get(slot)
        if p:
            p['left'] = True
            _log(room, slot, '%s님이 방을 나갔어요.' % p['nick'], 'sys')
        left = [x for x in room['players'].values() if not x.get('left')]
        if len(room['players']) < 2 or not left:
            ROOMS.pop(code, None)
            return 200, {'ok': True, 'closed': True}
        room['status'] = 'waiting' if room['status'] == 'battle' else room['status']
        room['touchedAt'] = time.time()
        return 200, _public(room)


# =============================================================================
#  12차 패치 — ⚔️ 2인 실시간 6vs6 대전 (PvP)
#  js/data.js 의 GameData.PVP 와 같은 값 (두 파일을 함께 고칠 것)
# =============================================================================
PVP_MAX_TEAM = 6
PVP_MIN_TEAM = 1
PVP_LEVEL = 100
PVP_ENHANCE = 10
PVP_ENHANCE_STEP = 0.04          # content.js ENHANCE.STEP
PVP_BAL_COMPRESS = 0.90          # 0 = 종족값 그대로, 1 = 모두 같은 CP로 완전 평준화
PVP_SCALE_MIN = 0.60             # 평준화 배율(능력치 전체에 곱하는 값) 하한
PVP_SCALE_MAX = 2.00             #  … 상한
PVP_MAX_LOG = 40
PVP_TTL = 3 * 3600                # 3시간 지난 방은 자동 정리
PVP_STALE = 75                    # 75초 넘게 응답 없는 플레이어는 '나감'(기권) 처리
PVP_ROOMS = {}

# 타입 상성 — js/types.js 의 CHART 와 같은 값
TYPE_CHART = {
    'normal': {'rock': 0.5, 'ghost': 0, 'steel': 0.5},
    'fire': {'fire': 0.5, 'water': 0.5, 'grass': 2, 'ice': 2, 'bug': 2, 'rock': 0.5, 'dragon': 0.5, 'steel': 2},
    'water': {'fire': 2, 'water': 0.5, 'grass': 0.5, 'ground': 2, 'rock': 2, 'dragon': 0.5},
    'electric': {'water': 2, 'electric': 0.5, 'grass': 0.5, 'ground': 0, 'flying': 2, 'dragon': 0.5},
    'grass': {'fire': 0.5, 'water': 2, 'grass': 0.5, 'poison': 0.5, 'ground': 2, 'flying': 0.5, 'bug': 0.5, 'rock': 2, 'dragon': 0.5, 'steel': 0.5},
    'ice': {'fire': 0.5, 'water': 0.5, 'grass': 2, 'ice': 0.5, 'ground': 2, 'flying': 2, 'dragon': 2, 'steel': 0.5},
    'fighting': {'normal': 2, 'ice': 2, 'poison': 0.5, 'flying': 0.5, 'psychic': 0.5, 'bug': 0.5, 'rock': 2, 'ghost': 0, 'dark': 2, 'steel': 2, 'fairy': 0.5},
    'poison': {'grass': 2, 'poison': 0.5, 'ground': 0.5, 'rock': 0.5, 'ghost': 0.5, 'steel': 0, 'fairy': 2},
    'ground': {'fire': 2, 'electric': 2, 'grass': 0.5, 'poison': 2, 'flying': 0, 'bug': 0.5, 'rock': 2, 'steel': 2},
    'flying': {'electric': 0.5, 'grass': 2, 'fighting': 2, 'bug': 2, 'rock': 0.5, 'steel': 0.5},
    'psychic': {'fighting': 2, 'poison': 2, 'psychic': 0.5, 'dark': 0, 'steel': 0.5},
    'bug': {'fire': 0.5, 'grass': 2, 'fighting': 0.5, 'poison': 0.5, 'flying': 0.5, 'psychic': 2, 'ghost': 0.5, 'dark': 2, 'steel': 0.5, 'fairy': 0.5},
    'rock': {'fire': 2, 'ice': 2, 'fighting': 0.5, 'ground': 0.5, 'flying': 2, 'bug': 2, 'steel': 0.5},
    'ghost': {'normal': 0, 'psychic': 2, 'ghost': 2, 'dark': 0.5},
    'dragon': {'dragon': 2, 'steel': 0.5, 'fairy': 0},
    'dark': {'fighting': 0.5, 'psychic': 2, 'ghost': 2, 'dark': 0.5, 'fairy': 0.5},
    'steel': {'fire': 0.5, 'water': 0.5, 'electric': 0.5, 'ice': 2, 'rock': 2, 'steel': 0.5, 'fairy': 2},
    'fairy': {'fire': 0.5, 'fighting': 2, 'poison': 0.5, 'dragon': 2, 'dark': 2, 'steel': 0.5},
}

_PVP_DB = {}


def _pvp_db():
    """data/pokemon_db.json 을 한 번만 읽어 둔다 (종족값 · 기술 · 타입)."""
    if not _PVP_DB:
        with open(os.path.join(ROOT, 'data', 'pokemon_db.json'), encoding='utf-8') as f:
            db = json.load(f)
        _PVP_DB['pokemon'] = db.get('pokemon') or {}
        _PVP_DB['moves'] = db.get('moves') or {}
    return _PVP_DB


def _pvp_mon_raw(sid):
    try:
        sid = int(sid or 1)
    except (TypeError, ValueError):
        sid = 1
    return _pvp_db()['pokemon'].get(str(sid))


def _pvp_bst_of(raw):
    mon = _pvp_mon_raw((raw or {}).get('id'))
    if not mon:
        return 0
    return mon.get('bst') or sum(mon.get('stats') or [0])


def _pvp_effectiveness(atk_type, def_types):
    row = TYPE_CHART.get(atk_type) or {}
    m = 1.0
    for t in (def_types or []):
        m *= row.get(t, 1)
    return m


def _jround(x):
    """JS Math.round — .5 는 올림"""
    return int(math.floor(x + 0.5))


def _pvp_raw_stats(mon, iv):
    """js/state.js statsOf 와 같은 식 — Lv.100 · ★10강화 고정 (평준화 전 원래 능력치)"""
    b = mon['stats']
    lv = PVP_LEVEL
    st = {
        'hp': math.floor((2 * b[0] + iv[0]) * lv / 100.0) + lv + 10,
        'atk': math.floor((2 * b[1] + iv[1]) * lv / 100.0) + 5,
        'def': math.floor((2 * b[2] + iv[2]) * lv / 100.0) + 5,
        'spa': math.floor((2 * b[3] + iv[3]) * lv / 100.0) + 5,
        'spd': math.floor((2 * b[4] + iv[4]) * lv / 100.0) + 5,
        'spe': math.floor((2 * b[5] + iv[5]) * lv / 100.0) + 5,
    }
    k = 1 + PVP_ENHANCE_STEP * PVP_ENHANCE
    return {key: max(1, _jround(v * k)) for key, v in st.items()}


def _pvp_cp(st):
    """Lv.100 이므로 lvMul = 1 — atk·√def·√hp·0.22 (state.js cpOf 와 같은 계수)"""
    cp = st['atk'] * math.sqrt(max(1, st['def'])) * math.sqrt(max(1, st['hp'])) * 0.22
    return max(10, _jround(cp))


def _pvp_scale(raw_cp, target_cp):
    """종족값 평준화 — 두 팀 평균 CP(target_cp) 쪽으로 CP를 당긴다.

    CP 는 능력치 전체에 같은 배율 k 를 곱하면 k² 로 커지므로,
    목표 CP 까지 PVP_BAL_COMPRESS(0.90) 만큼만 당기는 배율 k = (target/raw)^(compress/2).
    너무 약한 종이 체력만 비대해지지 않도록 배율은 0.60~2.00 으로 자른다.
    """
    if not target_cp or not raw_cp:
        return 1.0
    s = (float(target_cp) / float(raw_cp)) ** (PVP_BAL_COMPRESS / 2.0)
    return round(max(PVP_SCALE_MIN, min(PVP_SCALE_MAX, s)), 4)


def _pvp_mon(raw, target_cp):
    """세이브 원본은 건드리지 않는다 — 종족·개체값·기술만 받아 배틀용으로 새로 만든다."""
    raw = raw if isinstance(raw, dict) else {}
    mon = _pvp_mon_raw(raw.get('id'))
    if not mon:
        mon = _pvp_mon_raw(1)
    iv = []
    src = raw.get('iv') or []
    for i in range(6):
        try:
            v = int(src[i])
        except (IndexError, TypeError, ValueError):
            v = 0
        iv.append(max(0, min(31, v)))
    bst = mon.get('bst') or sum(mon.get('stats') or [0])
    raw_st = _pvp_raw_stats(mon, iv)
    scale = _pvp_scale(_pvp_cp(raw_st), target_cp)
    st = {key: max(1, _jround(v * scale)) for key, v in raw_st.items()}
    moves_db = _pvp_db()['moves']
    ids = []
    for mid in (raw.get('moves') or [])[:8]:
        try:
            mid = int(mid)
        except (TypeError, ValueError):
            continue
        mv = moves_db.get(str(mid))
        if mv and mv.get('p') and mid not in ids:
            ids.append(mid)
    if not ids:
        for mid in (mon.get('moves') or []):
            mv = moves_db.get(str(mid))
            if mv and mv.get('p'):
                ids.append(int(mid))
    if not ids:
        ids = [33]                                   # 몸통박치기
    ids = ids[:4]
    moves = []
    for mid in ids:
        mv = moves_db.get(str(mid)) or {}
        moves.append({'id': mid, 'name': mv.get('n') or '기술', 'type': mv.get('t') or 'normal',
                      'power': mv.get('p') or 0, 'acc': mv.get('a') or 100, 'cat': mv.get('c') or 'p'})
    return {
        'uid': str(raw.get('uid') or ('pvm%d' % mon['id']))[:24],
        'id': mon['id'], 'name': mon.get('name') or str(mon['id']),
        'shiny': bool(raw.get('shiny')), 'types': mon.get('types') or ['normal'],
        'iv': iv, 'bst': bst, 'bal': scale,
        'lv': PVP_LEVEL, 'enhance': PVP_ENHANCE, 'stats': st,
        'maxHp': st['hp'], 'hp': st['hp'], 'fainted': False,
        'cp': _pvp_cp(st), 'moves': moves,
    }


def _pvp_ref(teams):
    """두 팀 전체의 평균 CP — 평준화가 향하는 기준점 (Lv.100 · ★10 기준)"""
    vals = []
    for team in teams:
        for raw in (team or []):
            raw = raw if isinstance(raw, dict) else {}
            mon = _pvp_mon_raw(raw.get('id'))
            if not mon:
                continue
            iv = []
            for i in range(6):
                try:
                    iv.append(max(0, min(31, int((raw.get('iv') or [])[i]))))
                except (IndexError, TypeError, ValueError):
                    iv.append(0)
            vals.append(_pvp_cp(_pvp_raw_stats(mon, iv)))
    return (sum(vals) / float(len(vals))) if vals else 0.0


def _pvp_team(raw_team):
    team = [x for x in (raw_team or []) if isinstance(x, dict)][:PVP_MAX_TEAM]
    return team


def _pvp_player(raw, slot, target_cp):
    raw = raw if isinstance(raw, dict) else {}
    team_raw = _pvp_team(raw.get('team'))
    if not team_raw:
        raise ValueError('출전 포켓몬이 없어요.')
    team = []
    seen = set()
    for x in team_raw:
        m = _pvp_mon(x, target_cp)
        if m['uid'] in seen:
            m['uid'] = '%s-%d' % (m['uid'], len(team))
        seen.add(m['uid'])
        team.append(m)
    nick = str(raw.get('nick') or ('1P' if slot == 1 else '2P'))[:14]
    return {
        'slot': slot, 'nick': nick, 'team': team, 'teamRaw': team_raw,
        'active': 0, 'needSwitch': False, 'choice': None, 'rematch': False,
        'left': False, 'joinedAt': round(time.time(), 3), 'lastAt': time.time(),
        'power': sum(m['cp'] for m in team),
    }


def _pvp_clean(now):
    dead = [c for c, r in PVP_ROOMS.items() if now - r.get('touchedAt', now) > PVP_TTL]
    for c in dead:
        PVP_ROOMS.pop(c, None)


def _pvp_new_code():
    for _ in range(500):
        code = '%04d' % random.randint(0, 9999)
        if code not in PVP_ROOMS:
            return code
    oldest = min(PVP_ROOMS.items(), key=lambda kv: kv[1].get('createdAt', 0))[0]
    PVP_ROOMS.pop(oldest, None)
    return '%04d' % random.randint(0, 9999)


def _pvp_log(room, slot, text, kind='hit'):
    room['log'].append({'seq': _next_seq(), 'at': round(time.time(), 3), 'slot': slot,
                        'text': str(text)[:120], 'kind': kind})
    if len(room['log']) > PVP_MAX_LOG:
        room['log'] = room['log'][-PVP_MAX_LOG:]


def _pvp_active(p):
    if not p or not p['team']:
        return None
    return p['team'][p['active']] if 0 <= p['active'] < len(p['team']) else None


def _pvp_alive(p):
    return [m for m in p['team'] if not m.get('fainted')]


def _pvp_public(room):
    players = {}
    for slot, p in room['players'].items():
        players[str(slot)] = {
            'slot': slot, 'nick': p['nick'], 'active': p['active'],
            'needSwitch': p['needSwitch'], 'left': p['left'], 'rematch': p['rematch'],
            'power': p['power'], 'joinedAt': p['joinedAt'],
            'team': [{k: m[k] for k in ('uid', 'id', 'name', 'shiny', 'types', 'lv', 'enhance',
                                         'hp', 'maxHp', 'fainted', 'cp', 'bst', 'bal', 'moves')}
                     for m in p['team']],
        }
    turn = {}
    for slot in (1, 2):
        p = room['players'].get(slot)
        turn[str(slot)] = bool(p and p.get('choice'))
    return {
        'ok': True, 'mode': 'pvp', 'code': room['code'], 'status': room['status'],
        'round': room['round'], 'turn': turn, 'players': players,
        'log': room['log'][-24:], 'winner': room.get('winner'), 'endedBy': room.get('endedBy'),
        'battleId': room['battleId'], 'createdAt': room['createdAt'],
        'startedAt': room.get('startedAt'), 'updatedAt': round(time.time(), 3),
    }


def _pvp_damage(att, dfn, move):
    """js/battle.js damageOf 와 같은 식 (Lv.100 · 4배수 없음)"""
    if not move or not move.get('power'):
        return {'dmg': 0, 'eff': 1, 'crit': False, 'miss': False}
    phys = move.get('cat') != 's'
    A = att['stats']['atk'] if phys else att['stats']['spa']
    D = dfn['stats']['def'] if phys else dfn['stats']['spd']
    eff = _pvp_effectiveness(move.get('type'), dfn.get('types'))
    if eff == 0:
        return {'dmg': 0, 'eff': 0, 'crit': False, 'miss': False}
    if random.random() * 100 > (move.get('acc') or 100):
        return {'dmg': 0, 'eff': eff, 'crit': False, 'miss': True}
    stab = 1.5 if move.get('type') in (att.get('types') or []) else 1.0
    crit = 1.5 if random.random() < 0.0625 else 1.0
    rnd = 0.86 + random.random() * 0.14
    base = ((2 * PVP_LEVEL / 5.0 + 2) * move['power'] * A / float(max(1, D))) / 50.0 + 2
    dmg = max(1, int(math.floor(base * eff * stab * crit * rnd)))
    return {'dmg': dmg, 'eff': eff, 'crit': crit > 1, 'miss': False}


def _pvp_faint(room, slot):
    """기절 처리 — 다음 포켓몬을 고르게 하거나, 모두 쓰러지면 승패 확정"""
    p = room['players'][slot]
    mon = _pvp_active(p)
    if not mon or mon['fainted']:
        return
    mon['hp'] = 0
    mon['fainted'] = True
    _pvp_log(room, slot, '%s의 %s가 쓰러졌다!' % (p['nick'], mon['name']), 'faint')
    alive = _pvp_alive(p)
    if not alive:
        room['status'] = 'done'
        room['winner'] = 3 - slot
        room['endedBy'] = 'battle'
        win = room['players'][3 - slot]
        _pvp_log(room, 3 - slot, '🏆 %s 승리! 6vs6 대전이 끝났어요.' % win['nick'], 'win')
        for q in room['players'].values():
            q['choice'] = None
            q['needSwitch'] = False
        return
    p['needSwitch'] = True


def _pvp_switch_in(room, slot, to):
    p = room['players'][slot]
    mon = p['team'][to] if 0 <= to < len(p['team']) else None
    if not mon:
        return False, '그 자리에는 포켓몬이 없어요.'
    if mon['fainted']:
        return False, '기절한 포켓몬으로는 나올 수 없어요.'
    if to == p['active']:
        return False, '이미 나와 있는 포켓몬이에요.'
    p['active'] = to
    p['needSwitch'] = False
    _pvp_log(room, slot, '%s → %s 투입!' % (p['nick'], mon['name']), 'switch')
    return True, None


def _pvp_speed(p):
    mon = _pvp_active(p)
    return mon['stats']['spe'] if mon else 0


def _pvp_resolve(room):
    """양쪽이 모두 골랐으면 턴을 진행한다 — 교체(스피드 순) → 기술(스피드 순)."""
    p1 = room['players'].get(1)
    p2 = room['players'].get(2)
    if not p1 or not p2:
        return
    if room['status'] != 'battle':
        return
    if p1['needSwitch'] or p2['needSwitch']:
        return
    if not p1['choice'] or not p2['choice']:
        return
    acts = {1: p1['choice'], 2: p2['choice']}
    p1['choice'] = None
    p2['choice'] = None
    order = sorted((1, 2), key=lambda s: (-_pvp_speed(room['players'][s]), random.random()))

    # 1) 교체는 기술보다 먼저 (빠른 쪽부터)
    for slot in order:
        if acts[slot]['kind'] != 'switch':
            continue
        ok, why = _pvp_switch_in(room, slot, acts[slot]['to'])
        if not ok:
            _pvp_log(room, slot, why or '교체하지 못했어요.', 'sys')
    if room['status'] != 'battle':
        return

    # 2) 기술 — 스피드(동률이면 무작위) 순서
    for slot in order:
        act = acts[slot]
        if act['kind'] != 'move':
            continue
        p = room['players'][slot]
        foe = room['players'][3 - slot]
        att = _pvp_active(p)
        dfn = _pvp_active(foe)
        if not att or not dfn or att['fainted'] or dfn['fainted']:
            continue                       # 먼저 쓰러진 쪽은 이번 턴에 움직이지 못한다
        idx = act['move']
        if idx < 0 or idx >= len(att['moves']):
            continue
        move = att['moves'][idx]
        _pvp_log(room, slot, '%s의 %s!' % (att['name'], move['name']), 'move')
        r = _pvp_damage(att, dfn, move)
        if r['miss']:
            _pvp_log(room, slot, '하지만 빗나갔다!', 'miss')
            continue
        if r['eff'] == 0:
            _pvp_log(room, slot, '%s에게 효과가 없다…' % dfn['name'], 'miss')
            continue
        dfn['hp'] = max(0, dfn['hp'] - r['dmg'])
        tag = ''
        if r['eff'] > 1:
            tag = ' 효과가 굉장했다!'
        elif 0 < r['eff'] < 1:
            tag = ' 효과가 별로다…'
        if r['crit']:
            tag += ' 급소에 맞았다!'
        _pvp_log(room, slot, '%s에게 %d의 피해!%s' % (dfn['name'], r['dmg'], tag),
                 'super' if r['eff'] > 1 else 'hit')
        if dfn['hp'] <= 0:
            _pvp_faint(room, 3 - slot)
            if room['status'] != 'battle':
                return

    room['round'] = int(room.get('round') or 1) + 1
    room['touchedAt'] = time.time()


def _pvp_rebuild(room, target_cp):
    """양쪽 팀을 처음 스냅샷(teamRaw)에서 다시 만든다 — HP 가득, 교체·선택 초기화"""
    for slot in (1, 2):
        p = room['players'].get(slot)
        if not p:
            continue
        fresh = _pvp_player({'nick': p['nick'], 'team': p['teamRaw']}, slot, target_cp)
        fresh['rematch'] = False
        room['players'][slot] = fresh


def pvp_create(body):
    now = time.time()
    with LOCK:
        _pvp_clean(now)
        if len(PVP_ROOMS) >= MAX_ROOMS:
            return _err('방이 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 503)
        raw = body if isinstance(body, dict) else {}
        team_raw = _pvp_team(raw.get('team'))
        if len(team_raw) < PVP_MIN_TEAM:
            return _err('출전할 포켓몬을 1마리 이상 골라 주세요.')
        ref = _pvp_ref([team_raw])
        try:
            p1 = _pvp_player(raw, 1, ref)
        except ValueError as exc:
            return _err(str(exc))
        code = _pvp_new_code()
        room = {
            'code': code, 'status': 'waiting', 'round': 1,
            'players': {1: p1}, 'log': [],
            'winner': None, 'endedBy': None, 'battleNo': 1,
            'battleId': '%s-1' % code,
            'createdAt': round(now, 3), 'touchedAt': now,
        }
        _pvp_log(room, 1, '%s님이 방을 만들었어요. 코드 %s — 친구를 기다리는 중…' % (p1['nick'], code), 'sys')
        PVP_ROOMS[code] = room
        return 200, _pvp_public(room)


def pvp_join(body):
    now = time.time()
    code = str((body or {}).get('code') or '').strip()
    with LOCK:
        _pvp_clean(now)
        room = PVP_ROOMS.get(code)
        if not room:
            return _err('그 코드의 방이 없어요. 4자리 코드를 다시 확인해 주세요.', 404)
        p2 = room['players'].get(2)
        raw = body if isinstance(body, dict) else {}
        team_raw = _pvp_team(raw.get('team'))
        if p2 and not p2.get('left'):
            # 재접속 — 진행 중인 배틀은 그대로 두고 접속 정보만 갱신
            p2['lastAt'] = now
            p2['left'] = False
            if isinstance(raw.get('nick'), str) and raw['nick'].strip():
                p2['nick'] = raw['nick'].strip()[:14]
            _pvp_log(room, 2, '%s님이 다시 접속했어요.' % p2['nick'], 'sys')
            room['touchedAt'] = now
            return 200, _pvp_public(room)
        if room['status'] in ('battle', 'rematch'):
            return _err('이미 두 명이 대전 중인 방이에요.', 409)
        if len(team_raw) < PVP_MIN_TEAM:
            return _err('출전할 포켓몬을 1마리 이상 골라 주세요.')
        ref = _pvp_ref([room['players'][1]['teamRaw'], team_raw])
        try:
            guest = _pvp_player(raw, 2, ref)
        except ValueError as exc:
            return _err(str(exc))
        # 1P 팀도 같은 기준으로 다시 계산 — 두 팀 평균 종족값이 평준화의 기준점
        host_nick = room['players'][1]['nick']
        room['players'][1] = _pvp_player({'nick': host_nick,
                                          'team': room['players'][1]['teamRaw']}, 1, ref)
        room['players'][2] = guest
        room['status'] = 'battle'
        room['round'] = 1
        room['winner'] = None
        room['endedBy'] = None
        room['battleNo'] = 1
        room['battleId'] = '%s-1' % code
        room['startedAt'] = round(now, 3)
        room['touchedAt'] = now
        _pvp_log(room, 2, '%s님이 참가했어요! %dvs%d 대전 시작!' % (
            guest['nick'], len(room['players'][1]['team']), len(guest['team'])), 'sys')
        _pvp_log(room, 1, '모두 Lv.%d · ★+%d 로 맞춰졌어요. 양쪽이 기술을 고르면 턴이 진행됩니다.' % (
            PVP_LEVEL, PVP_ENHANCE), 'sys')
        return 200, _pvp_public(room)


def pvp_state(query):
    code = (query.get('code') or [''])[0].strip()
    now = time.time()
    with LOCK:
        _pvp_clean(now)
        room = PVP_ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요. 코드를 확인해 주세요.', 404)
        room['touchedAt'] = now
        if room['status'] == 'battle':
            quiet = [s for s, p in room['players'].items() if now - p.get('lastAt', now) > PVP_STALE]
            if quiet:
                slot = quiet[0]
                p = room['players'][slot]
                p['left'] = True
                room['status'] = 'done'
                room['endedBy'] = 'leave'
                other = room['players'].get(3 - slot)
                room['winner'] = (3 - slot) if other else None
                _pvp_log(room, slot, '%s님의 응답이 없어 대전이 끝났어요.' % p['nick'], 'sys')
                for q in room['players'].values():
                    q['choice'] = None
                    q['needSwitch'] = False
        return 200, _pvp_public(room)


def _pvp_side(body):
    code = str((body or {}).get('code') or '').strip()
    try:
        slot = int((body or {}).get('slot') or 0)
    except (TypeError, ValueError):
        slot = 0
    return code, slot


def pvp_move(body):
    now = time.time()
    code, slot = _pvp_side(body)
    with LOCK:
        room = PVP_ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요.', 404)
        p = room['players'].get(slot)
        if not p:
            return _err('이 방의 플레이어가 아니에요.', 403)
        if room['status'] == 'waiting':
            return _err('아직 친구가 참가하지 않았어요.', 409)
        if room['status'] != 'battle':
            return _err('지금은 기술을 쓸 수 없어요.', 409)
        if p['needSwitch']:
            return _err('먼저 다음 포켓몬을 골라 주세요.', 409)
        mon = _pvp_active(p)
        if not mon or mon['fainted']:
            return _err('지금은 기술을 쓸 수 없어요.', 409)
        try:
            idx = int((body or {}).get('move'))
        except (TypeError, ValueError):
            return _err('기술을 고르지 않았어요.')
        if idx < 0 or idx >= len(mon['moves']):
            return _err('그 기술은 쓸 수 없어요.')
        p['choice'] = {'kind': 'move', 'move': idx}
        p['lastAt'] = now
        room['touchedAt'] = now
        _pvp_resolve(room)
        return 200, _pvp_public(room)


def pvp_switch(body):
    now = time.time()
    code, slot = _pvp_side(body)
    with LOCK:
        room = PVP_ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요.', 404)
        p = room['players'].get(slot)
        if not p:
            return _err('이 방의 플레이어가 아니에요.', 403)
        if room['status'] not in ('battle', 'waiting'):
            return _err('지금은 교체할 수 없어요.', 409)
        try:
            to = int((body or {}).get('to'))
        except (TypeError, ValueError):
            return _err('교체할 포켓몬을 고르지 않았어요.')
        if not (0 <= to < len(p['team'])):
            return _err('그 자리에는 포켓몬이 없어요.')
        if p['team'][to]['fainted']:
            return _err('기절한 포켓몬으로는 나올 수 없어요.')
        if to == p['active']:
            return _err('이미 나와 있는 포켓몬이에요.')
        p['lastAt'] = now
        room['touchedAt'] = now
        if p['needSwitch'] or room['status'] == 'waiting':
            # 기절 뒤 후보 선택은 턴을 쓰지 않는다
            ok, why = _pvp_switch_in(room, slot, to)
            if not ok:
                return _err(why)
            _pvp_resolve(room)
            return 200, _pvp_public(room)
        p['choice'] = {'kind': 'switch', 'to': to}
        _pvp_resolve(room)
        return 200, _pvp_public(room)


def pvp_rematch(body):
    now = time.time()
    code, slot = _pvp_side(body)
    with LOCK:
        room = PVP_ROOMS.get(code)
        if not room:
            return _err('방을 찾을 수 없어요.', 404)
        p = room['players'].get(slot)
        if not p:
            return _err('이 방의 플레이어가 아니에요.', 403)
        if room['status'] not in ('done', 'rematch'):
            return _err('아직 대전이 끝나지 않았어요.', 409)
        p['rematch'] = True
        p['lastAt'] = now
        room['touchedAt'] = now
        both = all(room['players'].get(s) and room['players'][s]['rematch'] for s in (1, 2))
        if both and len(room['players']) == 2:
            ref = _pvp_ref([room['players'][1]['teamRaw'], room['players'][2]['teamRaw']])
            _pvp_rebuild(room, ref)
            room['status'] = 'battle'
            room['round'] = 1
            room['winner'] = None
            room['endedBy'] = None
            room['battleNo'] = int(room.get('battleNo') or 1) + 1
            room['battleId'] = '%s-%d' % (code, room['battleNo'])
            room['startedAt'] = round(now, 3)
            _pvp_log(room, 1, '다시 붙기! 새 승부를 시작해요.', 'sys')
        else:
            room['status'] = 'rematch'
            _pvp_log(room, slot, '%s님이 다시 붙기를 기다려요.' % p['nick'], 'sys')
        return 200, _pvp_public(room)


def pvp_leave(body):
    now = time.time()
    code, slot = _pvp_side(body)
    with LOCK:
        room = PVP_ROOMS.get(code)
        if not room:
            return 200, {'ok': True, 'closed': True}
        p = room['players'].get(slot)
        if p:
            p['left'] = True
            p['choice'] = None
            if room['status'] in ('battle',):
                room['status'] = 'done'
                room['endedBy'] = 'leave'
                other = room['players'].get(3 - slot)
                room['winner'] = (3 - slot) if other else None
                _pvp_log(room, slot, '%s님이 대전을 떠났어요. (정상 승패가 아니어서 보상 없음)' % p['nick'], 'sys')
            elif room['status'] == 'rematch':
                room['status'] = 'done'
        left = [x for x in room['players'].values() if not x.get('left')]
        if len(room['players']) < 2 or not left:
            PVP_ROOMS.pop(code, None)
            return 200, {'ok': True, 'closed': True}
        room['touchedAt'] = now
        return 200, _pvp_public(room)


API_ROUTES = {
    '/api/coop/create': ('POST', coop_create),
    '/api/coop/join': ('POST', coop_join),
    '/api/coop/action': ('POST', coop_action),
    '/api/coop/leave': ('POST', coop_leave),
    '/api/pvp/create': ('POST', pvp_create),
    '/api/pvp/join': ('POST', pvp_join),
    '/api/pvp/move': ('POST', pvp_move),
    '/api/pvp/switch': ('POST', pvp_switch),
    '/api/pvp/rematch': ('POST', pvp_rematch),
    '/api/pvp/leave': ('POST', pvp_leave),
}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    # ---- 공통 ----
    def end_headers(self):
        # 아이폰 사파리가 옛날 JS/CSS 를 캐시하지 못하도록
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        http.server.SimpleHTTPRequestHandler.end_headers(self)

    def log_message(self, fmt, *args):
        line = "%s - %s" % (self.address_string(), fmt % args)
        sys.stderr.write(line + "\n")

    def _json(self, code, payload):
        data = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _body(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except (TypeError, ValueError):
            n = 0
        if n <= 0 or n > 200000:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode('utf-8') or '{}')
        except (ValueError, UnicodeDecodeError):
            return {}

    # ---- GET ----
    def do_GET(self):
        u = urlparse(self.path)
        if u.path == '/api/coop/ping':
            return self._json(200, {'ok': True, 'coop': True, 'rooms': len(ROOMS)})
        if u.path == '/api/coop/state':
            code, payload = coop_state(parse_qs(u.query))
            return self._json(code, payload)
        if u.path == '/api/pvp/ping':
            return self._json(200, {'ok': True, 'pvp': True, 'rooms': len(PVP_ROOMS)})
        if u.path == '/api/pvp/state':
            code, payload = pvp_state(parse_qs(u.query))
            return self._json(code, payload)
        if u.path.startswith('/api/'):
            return self._json(404, {'ok': False, 'error': '없는 API 예요.'})
        return super().do_GET()

    # ---- POST ----
    def do_POST(self):
        u = urlparse(self.path)
        route = API_ROUTES.get(u.path)
        if not route:
            if u.path.startswith('/api/'):
                return self._json(404, {'ok': False, 'error': '없는 API 예요.'})
            return self._json(405, {'ok': False, 'error': 'POST 는 API 에서만 써요.'})
        _, fn = route
        try:
            code, payload = fn(self._body())
        except Exception as exc:                      # 방 API 는 절대 서버를 죽이지 않는다
            code, payload = 500, {'ok': False, 'error': '서버 오류: %s' % exc}
        return self._json(code, payload)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    port = 8000
    for arg in sys.argv[1:]:
        if arg.isdigit():
            port = int(arg)
    with Server(("0.0.0.0", port), Handler) as httpd:
        sys.stderr.write("[coop] http://0.0.0.0:%d/ · 협동 레이드 API 준비 완료\n" % port)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
