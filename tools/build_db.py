#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
pokemon_db.json 빌더 — PokeAPI 공식 CSV 덤프(data/v2/csv)로부터
1세대~9세대 전국도감 #1~#1025 의 한국어 이름, 타입, 종족값, 진화 정보, 기술을
컴팩트 JSON 한 개로 묶습니다.

사용법:  python3 tools/build_db.py
결과:    data/pokemon_db.json
"""
import csv
import io
import json
import os
import sys
import urllib.request

BASE = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/"
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "pokemon_db.json")
KO = 3  # local_language_id for Korean
MAX_ID = 1025
CANON = ["normal", "fire", "water", "electric", "grass", "ice", "fighting", "poison",
         "ground", "flying", "psychic", "bug", "rock", "ghost", "dragon", "dark", "steel", "fairy"]

FILES = [
    "pokemon.csv", "pokemon_species.csv", "pokemon_species_names.csv",
    "pokemon_stats.csv", "pokemon_types.csv", "type_names.csv",
    "pokemon_evolution.csv", "evolution_triggers.csv", "item_names.csv",
    "items.csv", "moves.csv", "move_names.csv", "pokemon_moves.csv",
]


def load(name):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        print(f"  ↓ {name}")
        req = urllib.request.Request(BASE + name, headers={"User-Agent": "pokemon-db-builder/1.0"})
        with urllib.request.urlopen(req, timeout=120) as r, open(path, "wb") as f:
            f.write(r.read())
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def i(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def main():
    print("PokeAPI CSV 로드 중...")
    rows = {n: load(n) for n in FILES}

    # ---------- 타입 ----------
    type_ko = {}
    type_ident = {}
    for r in rows["type_names.csv"]:
        if i(r["local_language_id"]) == KO:
            type_ident[i(r["type_id"])] = None
            type_ko[i(r["type_id"])] = r["name"]
    # identifier 는 type_names 에 없으므로(영문=language 9) 영문명을 식별자로 사용
    for r in rows["type_names.csv"]:
        if i(r["local_language_id"]) == 9:
            type_ident[i(r["type_id"])] = r["name"].lower()
    type_by_ko = {type_ko[t]: type_ident[t] for t in type_ko}

    # ---------- 종족 ----------
    species = {}
    for r in rows["pokemon_species.csv"]:
        sid = i(r["id"])
        if 1 <= sid <= MAX_ID:
            species[sid] = r

    ko_names = {}
    for r in rows["pokemon_species_names.csv"]:
        if i(r["local_language_id"]) == KO:
            ko_names[i(r["pokemon_species_id"])] = r["name"]

    # default 폼 포켓몬 id (아트워크/기술은 폼 id 기준)
    form_of = {}
    for r in rows["pokemon.csv"]:
        if r["is_default"] == "1":
            sid = i(r["species_id"])
            if sid in species and sid not in form_of:
                form_of[sid] = i(r["id"])
    species_form_ids = set(form_of.values())

    base_exp = {}
    for r in rows["pokemon.csv"]:
        base_exp[i(r["id"])] = i(r["base_experience"])

    # ---------- 종족값 ----------
    STAT_ORDER = {1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5}  # hp, atk, def, spa, spd, spe
    stats = {}
    for r in rows["pokemon_stats.csv"]:
        pid = i(r["pokemon_id"])
        if pid in species_form_ids:
            stats.setdefault(pid, [0] * 6)[STAT_ORDER[i(r["stat_id"])]] = i(r["base_stat"])

    # ---------- 타입 ----------
    types = {}
    for r in rows["pokemon_types.csv"]:
        pid = i(r["pokemon_id"])
        if pid in species_form_ids:
            types.setdefault(pid, {})[i(r["slot"])] = type_ident[i(r["type_id"])]

    # ---------- 기술 ----------
    move_info = {}
    for r in rows["moves.csv"]:
        mid = i(r["id"])
        move_info[mid] = {
            "t": type_ident.get(i(r["type_id"])),
            "p": i(r["power"]),
            "a": i(r["accuracy"]) or 100,
            "pp": i(r["pp"]) or 10,
            "c": {1: "s", 2: "p", 3: "s"}.get(i(r["damage_class_id"]), "p"),
        }
    for r in rows["move_names.csv"]:
        if i(r["local_language_id"]) == KO:
            mid = i(r["move_id"])
            if mid in move_info:
                move_info[mid]["n"] = r["name"]

    # pokemon_moves: (pokemon_id, move_id) → 최소 습득 레벨, 레벨업/머신 여부
    learned = {}
    for r in rows["pokemon_moves.csv"]:
        pid = i(r["pokemon_id"])
        if pid not in species_form_ids:
            continue
        mid = i(r["move_id"])
        if mid not in move_info:
            continue
        method = i(r["pokemon_move_method_id"])
        if method not in (1, 4):  # 1=레벨업, 4=머신
            continue
        lvl = i(r["level"])
        cur = learned.setdefault(pid, {})
        prev = cur.get(mid)
        cand = (0 if method == 1 else 1, lvl)  # 레벨업 기술 우선
        if prev is None or cand < prev:
            cur[mid] = cand

    used_moves = {}

    # 기술이 하나도 없는 예외 포켓몬(메타몽·마자용 등)용 대체 기술
    FALLBACK = {
        "normal": (33, "몸통박치기", 40),
        "fire": (52, "불꽃세례", 40),
        "water": (55, "물대포", 40),
        "grass": (71, "덩굴채찍", 45),
        "electric": (84, "전기쇼크", 40),
        "ice": (58, "얼음숨결", 60),
        "fighting": (2, "태권당수", 50),
        "poison": (40, "독찌르기", 80),
        "ground": (28, "진흙뿌리기", 20),
        "flying": (16, "날개치기", 60),
        "psychic": (93, "염동력", 50),
        "bug": (81, "실뿜기", 20),
        "rock": (88, "돌떨구기", 50),
        "ghost": (101, "나이트헤드", 1),
        "dragon": (82, "용의분노", 1),
        "dark": (44, "물기", 60),
        "steel": (232, "강철날개", 70),
        "fairy": (204, "애교부리기", 1),
    }

    def fallback_moves(mon_types):
        out = []
        for t in list(mon_types) + ["normal"]:
            mid, name, power = FALLBACK.get(t, FALLBACK["normal"])
            if mid in out:
                continue
            used_moves[mid] = {"n": name, "t": t, "p": power, "a": 100, "pp": 20,
                               "c": "p" if t not in ("psychic", "fairy", "ghost", "dragon") else "s"}
            out.append(mid)
            if len(out) >= 2:
                break
        if 33 not in out:
            used_moves[33] = {"n": "몸통박치기", "t": "normal", "p": 40, "a": 100, "pp": 35, "c": "p"}
            out.append(33)
        return out

    def pick_moves(pid, mon_types):
        cand = learned.get(pid, {})
        pool = []
        for mid, (kind, lvl) in cand.items():
            info = move_info[mid]
            if info["p"] <= 0 or "n" not in info:
                continue
            pool.append((mid, kind, lvl, info))
        if not pool:
            return []
        # 점수: 위력 + 자속 보정 + 레벨업 우선, 지나치게 약한 기술(위력 30 미만)은 후순위
        def score(item):
            mid, kind, lvl, info = item
            s = info["p"] * (1.5 if info["t"] in mon_types else 1.0)
            s += 12 if kind == 0 else 0
            s += 10 if lvl and lvl <= 60 else 0
            if info["p"] < 30:
                s -= 40
            return s

        pool.sort(key=score, reverse=True)
        chosen, used_types = [], set()
        # 1차: 타입을 다양하게
        for want_new in (True, False):
            for item in pool:
                if len(chosen) >= 4:
                    break
                if item[0] in [c[0] for c in chosen]:
                    continue
                if want_new and item[3]["t"] in used_types:
                    continue
                chosen.append(item)
                used_types.add(item[3]["t"])
        res = []
        for mid, kind, lvl, info in chosen:
            used_moves[mid] = {"n": info["n"], "t": info["t"], "p": info["p"],
                               "a": info["a"], "pp": info["pp"], "c": info["c"]}
            res.append(mid)
        return res

    # ---------- 진화 ----------
    item_ident = {i(r["id"]): r["identifier"] for r in rows["items.csv"]}
    item_ko = {}
    for r in rows["item_names.csv"]:
        if i(r["local_language_id"]) == KO:
            item_ko[i(r["item_id"])] = r["name"]

    triggers = {i(r["id"]): r["identifier"] for r in rows["evolution_triggers.csv"]}

    evo_rows = {}
    for r in rows["pokemon_evolution.csv"]:
        if r.get("is_default") not in ("1", ""):
            continue
        to = i(r["evolved_species_id"])
        if to not in species:
            continue
        evo_rows.setdefault(to, []).append(r)

    evolutions = {}   # from_id -> [detail]
    for to, rlist in evo_rows.items():
        frm = i(species[to]["evolves_from_species_id"])
        if not frm:
            continue
        for r in rlist:
            trig = triggers.get(i(r["evolution_trigger_id"]), "other")
            det = {"to": to, "tr": trig}
            if i(r["trigger_item_id"]):
                item = item_ident.get(i(r["trigger_item_id"]), "unknown")
                det["item"] = item
                det["itemKo"] = item_ko.get(i(r["trigger_item_id"]),
                                            det.get("item", "진화의돌"))
            if i(r["minimum_level"]):
                det["lv"] = i(r["minimum_level"])
            if i(r["minimum_happiness"]):
                det["fr"] = i(r["minimum_happiness"])
            if r["time_of_day"] in ("day", "night"):
                det["time"] = r["time_of_day"]
            if i(r["trade_species_id"]):
                det["with"] = i(r["trade_species_id"])
            if i(r["held_item_id"]):
                det["hold"] = item_ident.get(i(r["held_item_id"]), "")
            if i(r["minimum_affection"]):
                det["aff"] = i(r["minimum_affection"])
            if r["needs_overworld_rain"] == "1":
                det["rain"] = 1
            if r["turn_upside_down"] == "1":
                det["flip"] = 1
            if i(r["known_move_id"]):
                det["move"] = i(r["known_move_id"])
            if i(r["known_move_type_id"]):
                det["moveType"] = type_ident.get(i(r["known_move_type_id"]))
            if i(r["location_id"]):
                det["loc"] = 1
            if i(r["relative_physical_stats"]):
                det["phys"] = i(r["relative_physical_stats"])
            if i(r["party_species_id"]):
                det["party"] = i(r["party_species_id"])
            if i(r["party_type_id"]):
                det["partyType"] = type_ident.get(i(r["party_type_id"]))
            evolutions.setdefault(frm, []).append(det)

    # ---------- 조립 ----------
    mons = {}
    missing = []
    for sid in range(1, MAX_ID + 1):
        if sid not in species:
            missing.append(sid)
            continue
        sp = species[sid]
        fid = form_of.get(sid, sid)
        st = stats.get(fid) or stats.get(sid) or [0] * 6
        ty = types.get(fid) or types.get(sid) or {}
        mon_types = [ty[k] for k in sorted(ty)] or ["normal"]
        entry = {
            "id": sid,
            "name": ko_names.get(sid) or sp["identifier"],
            "en": sp["identifier"],
            "gen": i(sp["generation_id"]),
            "types": mon_types,
            "stats": st,
            "bst": sum(st),
            "exp": base_exp.get(fid) or 64,
            "rate": i(sp["capture_rate"]) or 100,
            "legend": 1 if sp["is_legendary"] == "1" or sp["is_mythical"] == "1" else 0,
            "moves": pick_moves(fid, set(mon_types)) or fallback_moves(mon_types),
        }
        ev = evolutions.get(sid)
        if ev:
            # 같은 목적지·조건 중복 제거
            seen, uniq = set(), []
            for d in ev:
                key = json.dumps(d, sort_keys=True, ensure_ascii=False)
                if key not in seen:
                    seen.add(key)
                    uniq.append(d)
            entry["evo"] = uniq
        mons[str(sid)] = entry

    db = {
        "meta": {
            "source": "PokeAPI data/v2/csv (github.com/PokeAPI/pokeapi)",
            "count": len(mons),
            "range": [1, MAX_ID],
            "schema": {
                "stats": ["hp", "atk", "def", "spa", "spd", "spe"],
                "move": {"n": "이름", "t": "타입", "p": "위력", "a": "명중", "pp": "PP", "c": "분류(p:물리 s:특수)"},
                "evo": {"to": "진화 후 도감번호", "tr": "level-up|use-item|trade|기타",
                        "time": "day|night", "fr": "친밀도",
                        "lv": "레벨", "item": "아이템 식별자", "itemKo": "아이템 한글명"},
            },
        },
        "types": {k: v for k, v in type_by_ko.items() if v in CANON},
        "typeOrder": [t for t in CANON],
        "items": {name: item_ko.get(i, name) for i, name in item_ident.items()},
        "moves": {str(k): v for k, v in sorted(used_moves.items())},
        "pokemon": mons,
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, separators=(",", ":"))
    size = os.path.getsize(OUT)
    print(f"저장: {OUT} ({size/1024:.0f} KB)")
    print(f"포켓몬 {len(mons)}종 / 기술 {len(used_moves)}개 / 진화 정보 {sum(1 for m in mons.values() if 'evo' in m)}종")
    if missing:
        print("누락:", missing)
    # 요약 검증
    for chk in ("이상해씨", "피카츄", "이브이", "리자몽", "뮤츠", "후파"):
        hit = [m for m in mons.values() if m["name"] == chk]
        print("  ", chk, "OK" if hit else "없음", hit[0]["id"] if hit else "")


if __name__ == "__main__":
    sys.exit(main())
