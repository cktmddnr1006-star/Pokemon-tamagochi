/* ==========================================================================
   bgm.js — 상황별 배경음악(BGM) 엔진 (Web Audio 합성 · 오리지널 칩튠)

   · 외부 오디오 파일 없이 신스로 직접 연주합니다(용량 0 · 저작권 걱정 없음).
   · 트랙: home(힐링) · field(모험) · shop(상점) · battle(전투) · raid(레이드 보스)
   · SFX와 같은 AudioContext / 마스터 게인을 공유하고, BGM 전용 버스를 따로 둡니다.
   · iOS: 첫 터치에서 잠금 해제되면 자동 재생, 백그라운드에서는 자동 일시정지.
   · 설정의 '배경음악'(State.s.settings.bgm) 토글과 연결됩니다.
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;
  const SFX = () => global.SFX;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    penta: [0, 2, 4, 7, 9]
  };

  /* ---------------------------------------------------------------------
     트랙 정의
       prog  : 4마디 코드 진행(토닉 기준 반음 오프셋)
       lead  : 마디별 16분음표 문자열 (0~6 = 스케일 도수, '.' = 쉼표)
       bass  : 베이스 패턴 [스텝, 도수(코드 루트 기준), 길이]
       pad   : 코드 지속음 여부
       drums : { kick, snare, hat } 스텝 배열
     --------------------------------------------------------------------- */
  const TRACKS = {
    /* 마을 — 따뜻한 화음 위로 아르페지오가 흐르는 힐링 테마 */
    home: {
      bpm: 84, root: 60, scale: 'major', prog: [0, 9, 5, 7, 0, 5, 9, 7],
      lead: ['4.2.4.5.4.2.0...', '2.4.5.4.2...0.2.', '5.4.2.4.5.6.5.4.', '4...2.0...2...',
             '4.2.4.5.6.5.4.2.', '5.6.5.4.2...4...', '0.2.4.5.4.2.0...', '2...0.......'],
      arp: ['0.2.4.2.0.2.4.2.', '2.4.5.4.2.4.5.4.', '4.5.6.5.4.5.6.5.', '2.4.5.4.2.4.5.4.',
            '0.2.4.5.4.2.0.2.', '4.5.6.4.5.6.5.4.', '0.2.4.2.0.2.4.5.', '2.4.2.0.2.4.2.0.'],
      counter: ['1.......4.......', '5.......2.......', '4.......2.......', '0.......4.......',
                '1.......4.......', '2.......5.......', '4.......2.......', '0...............'],
      bass: [[0, 0, 6], [6, 2, 2], [8, 0, 6], [14, 4, 2]],
      pad: true, padVol: 0.026, arpVol: 0.016, counterVol: 0.02,
      drums: { kick: [0, 8], snare: [], hat: [4, 12], wood: [6, 14] },
      vol: { lead: 0.052, bass: 0.07, drum: 0.026 }
    },

    /* 필드 — 걸음걸이 리듬의 모험 테마 */
    field: {
      bpm: 118, root: 62, scale: 'major', prog: [0, 9, 5, 7, 0, 7, 9, 5],
      lead: ['0.2.4.2.4.5.4.2.', '4.5.4.2.0...2.4.', '2.4.5.4.6.5.4.2.', '4...2.0...1.2.',
             '4.5.6.5.4.2.4.5.', '6.5.4.2.4...2.0.', '0.2.4.5.6.5.4.2.', '0...2...4...0.'],
      arp: ['0.4.2.4.0.4.2.4.', '2.5.4.5.2.5.4.5.', '4.6.5.6.4.6.5.6.', '2.4.5.4.2.4.5.4.',
            '0.4.2.4.0.4.2.4.', '1.5.4.5.1.5.4.5.', '2.6.5.6.2.6.5.6.', '0.4.5.4.0.2.4.2.'],
      counter: ['4.....2.....4...', '5.....4.....5...', '6.....5.....4...', '4.....2.....0...',
                '4.....5.....6...', '2.....4.....5...', '0.....2.....4...', '0.....4.........2'],
      bass: [[0, 0, 3], [3, 0, 3], [6, 0, 2], [8, 4, 3], [11, 4, 3], [14, 2, 2]],
      pad: true, padVol: 0.018, arpVol: 0.015, counterVol: 0.018,
      drums: { kick: [0, 6, 8], snare: [4, 12], hat: [2, 6, 10, 14] },
      vol: { lead: 0.05, bass: 0.078, drum: 0.028 }
    },

    /* 마트 — 통통 튀는 상점 테마 */
    shop: {
      bpm: 126, root: 65, scale: 'major', prog: [0, 5, 9, 7, 0, 9, 5, 7],
      lead: ['4.4...2.4...5.5.', '2.2...0.2...4.4.', '5.5...4.2...0.2.', '4.2.0...4.5.6...',
             '4.4...5.5...4.2.', '6.5...4.2...4...', '5.4...2.4...5.6.', '4.2.0...2.4.0...'],
      arp: ['0.2.4.2.0.2.4.2.', '2.4.5.4.2.4.5.4.', '4.5.6.5.4.5.6.5.', '2.4.2.0.2.4.2.0.',
            '0.2.4.5.4.2.4.5.', '4.6.5.4.5.6.5.4.', '4.5.6.5.4.2.4.5.', '0.2.4.2.0.4.2.0.'],
      counter: ['4.......2.......', '5.......4.......', '6.......5.......', '4.......2.......',
                '5.......4.......', '4.......2.......', '4.......5.......', '0.......2.......'],
      bass: [[0, 0, 3], [4, 0, 3], [8, 4, 3], [12, 4, 3]],
      pad: false, arpVol: 0.02, counterVol: 0.016,
      drums: { kick: [0, 8], snare: [4, 12], hat: [2, 6, 10, 14], wood: [3, 11] },
      vol: { lead: 0.05, bass: 0.068, drum: 0.03 }
    },

    /* 전투 — 몰아치는 단조 아르페지오 */
    battle: {
      bpm: 146, root: 57, scale: 'minor', prog: [0, -4, 3, -2, 0, -5, 3, -2],
      lead: ['0.0.3.0.0.0.3.0.', '2.2.4.2.2.2.4.2.', '3.3.4.3.3.3.5.3.', '4.4.5.4.2.2.0.0.',
             '0.3.0.4.0.3.0.5.', '2.4.2.5.2.4.2.5.', '3.5.3.6.3.5.3.6.', '4.2.0.2.0...0...'],
      arp: ['0.2.4.2.0.2.4.2.', '2.4.5.4.2.4.5.4.', '3.5.6.5.3.5.6.5.', '1.4.5.4.1.4.5.4.',
            '0.2.4.2.0.2.4.2.', '2.4.5.4.2.4.5.4.', '4.6.5.3.4.6.5.3.', '0.2.4.2.0.4.2.0.'],
      counter: ['4.......3.......', '5.......4.......', '6.......5.......', '4.......2.......',
                '5.......4.......', '4.......2.......', '6.......5.......', '4.......0.......'],
      bass: [[0, 0, 2], [2, 0, 2], [4, 0, 2], [6, 4, 2], [8, 0, 2], [10, 0, 2], [12, 4, 2], [14, 5, 2]],
      pad: true, padVol: 0.014, arpVol: 0.014, counterVol: 0.016,
      drums: { kick: [0, 8, 11], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
      vol: { lead: 0.042, bass: 0.075, drum: 0.034 }
    },

    /* 레이드 보스 — 팀파니와 저음 진행 */
    raid: {
      bpm: 132, root: 50, scale: 'minor', prog: [0, -2, -4, -5, 0, 3, -4, -2],
      lead: ['0...3...0...3.5.', '2...4...2...4.5.', '3...5...3...5.6.', '4...2...0.......',
             '0.3.0.5.0.3.0.6.', '2.4.2.5.2.4.2.6.', '4.5.4.6.4.5.4.6.', '3.2.0...0...0...'],
      arp: ['0.......4.......', '2.......5.......', '3.......6.......', '1.......4.......',
            '0.4.0.4.0.4.0.4.', '2.5.2.5.2.5.2.5.', '4.6.4.6.4.6.4.6.', '0.......0.......'],
      counter: ['4...............', '5...............', '6.......5.......', '4.......2.......',
                '5.......4.......', '6.......5.......', '6.......4.......', '4.......0.......'],
      bass: [[0, 0, 4], [4, 0, 2], [8, 0, 4], [12, 4, 4]],
      pad: true, padVol: 0.028, arpVol: 0.012, counterVol: 0.02, timpani: true,
      drums: { kick: [0, 6, 8, 14], snare: [4, 12], hat: [2, 10], wood: [7] },
      vol: { lead: 0.045, bass: 0.085, drum: 0.038 }
    },

    /* 9차 패치 — 절전(OLED) 모드의 자장가.
       드럼 없이 오르골 같은 사인파 멜로디와 둥근 패드만 쓴다.
       5음 음계(펜타토닉)로 계속 돌아가며, 아주 느린 58 BPM. */
    sleep: {
      bpm: 58, root: 60, scale: 'penta', prog: [0, 7, 5, 9, 0, 5, 7, 9],
      lead: ['4.......2.......', '...0...2.4......', '5.....4...2.....',
             '2...4...0.......', '4...2.......4...', '2...0...4.......',
             '5...4...2.......', '0.......4.......'],
      arp: ['0.......4.......', '2.......5.......', '4.......6.......', '2.......4.......',
            '0.......4.......', '4.......2.......', '4.......2.......', '0.......4.......'],
      counter: ['0...............', '4.......2.......', '4.......2.......', '0...............',
                '0...............', '2.......4.......', '4.......2.......', '0...............'],
      bass: [[0, 0, 8], [8, 2, 8]],
      pad: true, padVol: 0.03, arpVol: 0.012, counterVol: 0.015,
      leadType: 'sine', arpType: 'sine',
      vol: { lead: 0.05, bass: 0.045, drum: 0 }
    }
  };

  const BGM = {
    ctx: null,
    buses: [],
    bus: null,
    cur: 0,
    track: null,
    current: null,
    active: null,
    step: 0,
    next: 0,
    timer: 0,
    waiting: false,
    _inited: false,
    _lock: null,       // 9차 패치 — 절전 모드에서 고정할 트랙 ('sleep')
    FADE_IN: 0.7,
    FADE_OUT: 0.45,
    LOOKAHEAD: 0.2,
    TICK: 50,

    /* ---------------- 설정 ---------------- */
    wantsBgm() {
      const st = S() && S().s && S().s.settings;
      return !st || st.bgm !== false;
    },

    init() {
      if (this._inited) return;
      this._inited = true;
      // 첫 사용자 제스처 → SFX 잠금 해제 후 BGM 시작
      const kick = () => {
        const sfx = SFX();
        if (!sfx) return;
        if (!this.wantsBgm()) return;
        if (sfx.wantsSound && !sfx.wantsSound()) return;   // 효과음 OFF 상태면 잠금 해제도 안 함
        sfx.unlock();
        if (sfx.ctx && sfx.ctx.state === 'running') this.resume();
      };
      ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach((ev) => {
        document.addEventListener(ev, kick, { passive: true, capture: true });
      });
      document.addEventListener('click', kick, { passive: true, capture: true });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.resume();
        else this.pause();
      });
    },

    _ensure() {
      const sfx = SFX();
      if (!sfx) return null;
      if (!this.wantsBgm()) return null;
      const ctx = sfx.ensure ? sfx.ensure() : sfx.ctx;
      if (!ctx) return null;
      this.ctx = ctx;
      if (!this.buses[0]) {
        for (let i = 0; i < 2; i++) {
          const g = ctx.createGain();
          g.gain.value = 0;
          g.connect(sfx.master || ctx.destination);
          this.buses[i] = g;
        }
        this.bus = this.buses[0];
      }
      return ctx;
    },

    /* ---------------- 화면 → 트랙 ---------------- */
    screenTrack(name) {
      if (name === 'home' || !name) return 'home';
      if (name === 'bag') return 'shop';
      if (name === 'explore' || name === 'dex' || name === 'box' || name === 'battle') return 'field';
      if (name === 'raid') return 'field';
      return 'home';
    },

    /* ---------------- 재생 제어 ---------------- */
    play(name) {
      const want = TRACKS[name] ? name : 'home';
      this.current = want;
      /* 9차 패치 — 절전 모드 잠금: 배틀·화면 전환 요청이 와도 자장가를 유지한다 */
      const t = (this._lock && want !== this._lock) ? this._lock : want;
      if (!this.wantsBgm()) return;
      const ctx = this._ensure();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (e) { /* 무시 */ }
      }
      if (this.active === t) return;
      this.track = TRACKS[t];
      this.active = t;
      this._fadeTo(this.track);
      this._start();
    },

    /** 9차 패치 — 절전 화면 켜짐/꺼짐에 따라 자장가 ↔ 원래 BGM 전환 */
    saverMode(on) {
      if (on) {
        this._lock = 'sleep';
        this.play('sleep');
        return;
      }
      this._lock = null;
      const bv = global.BattleView;
      if (bv && bv.b && !bv.b.over) {
        const k = bv.b.kind;
        this.play(k === 'raid' || k === 'challenge' || k === 'colosseum' ? 'raid' : 'battle');
        return;
      }
      const scr = global.UI && global.UI.Tabs ? global.UI.Tabs.current : 'home';
      this.play(this.screenTrack(scr));
    },

    setEnabled(on) {
      if (on) {
        this.play(this.current || 'home');
      } else {
        this._fadeOut();
        this.active = null;
        this.track = null;
        this._stop();
      }
    },

    pause() {
      if (!this.ctx) return;
      this._fadeOut(0.2);
      this._stop();
    },

    resume() {
      if (!this.wantsBgm()) return;
      const sfx = SFX();
      if (!sfx || !sfx.ctx || sfx.ctx.state !== 'running') return;
      if (!this.current) this.current = 'home';
      const want = this._lock || this.current;
      if (this.active === want && this.timer) return;
      const ctx = this._ensure();
      if (!ctx) return;
      this.track = TRACKS[want] || TRACKS.home;
      this.active = want;
      this._fadeTo(this.track);
      this._start();
    },

    isPlaying() { return !!this.timer && !!this.bus && this.bus.gain.value > 0.01; },
    gainValue() { return this.bus ? this.bus.gain.value : 0; },
    trackName() { return this.active; },

    _fadeTo(track) {
      const ctx = this.ctx;
      if (!ctx) return;
      const old = this.bus;
      this.cur = 1 - this.cur;
      const bus = this.buses[this.cur];
      this.bus = bus;
      const now = ctx.currentTime;
      try {
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), now);
        bus.gain.linearRampToValueAtTime(0.55, now + this.FADE_IN);
      } catch (e) { bus.gain.value = 0.55; }
      if (old && old !== bus) {
        try {
          old.gain.cancelScheduledValues(now);
          old.gain.setValueAtTime(old.gain.value, now);
          old.gain.linearRampToValueAtTime(0.0001, now + this.FADE_OUT);
        } catch (e) { old.gain.value = 0; }
      }
    },

    _fadeOut(sec) {
      const ctx = this.ctx;
      if (!ctx || !this.bus) return;
      const now = ctx.currentTime;
      const dur = sec || this.FADE_OUT;
      try {
        this.bus.gain.cancelScheduledValues(now);
        this.bus.gain.setValueAtTime(this.bus.gain.value, now);
        this.bus.gain.linearRampToValueAtTime(0.0001, now + dur);
      } catch (e) { this.bus.gain.value = 0; }
    },

    _start() {
      if (this.timer) return;
      const ctx = this.ctx;
      if (!ctx) return;
      this.next = ctx.currentTime + 0.1;
      this.timer = setInterval(() => this._tick(), this.TICK);
      this._tick();
    },

    _stop() {
      if (this.timer) { clearInterval(this.timer); this.timer = 0; }
    },

    _tick() {
      const ctx = this.ctx;
      if (!ctx || !this.track) return;
      if (ctx.state === 'suspended') return;
      const spb = 60 / this.track.bpm / 4;
      let guard = 0;
      while (this.next < ctx.currentTime + this.LOOKAHEAD && guard++ < 32) {
        this._step(this.step, this.next);
        this.step = (this.step + 1) % 128;      // 8마디 루프
        this.next += spb;
      }
    },

    /* ---------------- 한 스텝 연주 ---------------- */
    _step(step, t) {
      const tr = this.track;
      if (!tr || !this.ctx || !this.bus) return;
      const bar = Math.floor(step / 16);
      const s = step % 16;
      const off = tr.prog[bar % tr.prog.length] || 0;
      const scale = SCALES[tr.scale] || SCALES.major;
      const rootMidi = tr.root + off;
      const spb = 60 / tr.bpm / 4;

      // 리드
      const pat = tr.lead[bar % tr.lead.length] || '';
      const ch = pat.charAt(s);
      if (ch && ch !== '.') {
        const deg = parseInt(ch, 10);
        if (!isNaN(deg)) {
          const midi = rootMidi + 12 + scale[deg % scale.length];
          const len = 2;
          this._note({
            t, freq: mtof(midi), dur: spb * len * 0.92, type: tr.leadType || 'triangle',
            vol: tr.vol.lead, attack: 0.012, lp: 4200, verb: 0.18
          });
          // 옥타브 위 반짝임 (가볍게)
          if (s % 4 === 0) {
            this._note({ t, freq: mtof(midi + 12), dur: spb * 1.6, type: 'sine', vol: tr.vol.lead * 0.32, attack: 0.02, verb: 0.26 });
          }
        }
      }

      // 아르페지오 — 16분음표 화음 톡톡 (GB/GBA 풍 반짝임)
      const apn = tr.arp && tr.arp[bar % tr.arp.length];
      if (apn) {
        const ac = apn.charAt(s);
        if (ac && ac !== '.') {
          const deg = parseInt(ac, 10);
          if (!isNaN(deg)) {
            const midi = rootMidi + 12 + scale[deg % scale.length];
            this._note({
              t, freq: mtof(midi), dur: spb * 0.85, type: tr.arpType || 'square',
              vol: tr.arpVol || 0.016, attack: 0.006, lp: 3200, verb: 0.12
            });
          }
        }
      }

      // 카운터 멜로디 — 낮은 쪽에서 받아주는 화음
      const ctn = tr.counter && tr.counter[bar % tr.counter.length];
      if (ctn) {
        const cc = ctn.charAt(s);
        if (cc && cc !== '.') {
          const deg = parseInt(cc, 10);
          if (!isNaN(deg)) {
            const midi = rootMidi + scale[deg % scale.length];
            this._note({
              t, freq: mtof(midi), dur: spb * 3.4, type: 'sine',
              vol: tr.counterVol || 0.018, attack: 0.05, lp: 2400, verb: 0.3
            });
          }
        }
      }

      // 베이스
      for (const b of tr.bass) {
        if (b[0] !== s) continue;
        const midi = rootMidi - 12 + scale[b[1] % scale.length];
        this._note({
          t, freq: mtof(midi), dur: spb * (b[2] || 3) * 0.9, type: 'triangle',
          vol: tr.vol.bass, attack: 0.008, lp: 900
        });
      }

      // 패드(코드 지속음)
      if (tr.pad && s === 0) {
        const tones = [0, 2, 4];
        tones.forEach((d, i) => {
          const midi = rootMidi + scale[d % scale.length];
          this._note({
            t, freq: mtof(midi), dur: spb * 15, type: 'sine',
            vol: (tr.padVol || 0.02) * (i === 0 ? 1 : 0.8), attack: 0.35, lp: 2200, verb: 0.35
          });
        });
        // 코드 5도 위의 얹은 화음(살짝 더 풍성하게)
        const hi = rootMidi + 12 + scale[4 % scale.length];
        this._note({ t, freq: mtof(hi), dur: spb * 15, type: 'triangle', vol: (tr.padVol || 0.02) * 0.45, attack: 0.5, lp: 2600, verb: 0.4 });
      }

      // 드럼
      const d = tr.drums || {};
      if (d.kick && d.kick.indexOf(s) >= 0) this._kick(t, tr.vol.drum * (tr.timpani ? 1.5 : 1));
      if (d.snare && d.snare.indexOf(s) >= 0) this._snare(t, tr.vol.drum * 0.9);
      if (d.hat && d.hat.indexOf(s) >= 0) this._hat(t, tr.vol.drum * 0.55);
      if (d.wood && d.wood.indexOf(s) >= 0) this._wood(t, tr.vol.drum);
    },

    /* ---------------- 음원 ---------------- */
    _note(o) {
      const ctx = this.ctx;
      if (!ctx || !this.bus) return;
      try {
        const osc = ctx.createOscillator();
        osc.type = o.type || 'triangle';
        osc.frequency.setValueAtTime(Math.max(20, o.freq), o.t);
        const g = ctx.createGain();
        const att = o.attack || 0.01;
        const dur = Math.max(0.05, o.dur || 0.2);
        g.gain.setValueAtTime(0.0001, o.t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0004, o.vol), o.t + att);
        g.gain.exponentialRampToValueAtTime(0.0001, o.t + dur);
        let node = osc;
        if (o.lp) {
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = o.lp;
          f.Q.value = 0.6;
          osc.connect(f);
          node = f;
        }
        node.connect(g);
        g.connect(this.bus);
        const sfx = SFX();
        if (o.verb && sfx && sfx.verb) {
          const send = ctx.createGain();
          send.gain.value = o.verb;
          g.connect(send);
          send.connect(sfx.verb);
        }
        osc.start(o.t);
        osc.stop(o.t + dur + 0.03);
      } catch (e) { /* 무시 */ }
    },

    _noise(t, dur, freq, q, vol, type) {
      const ctx = this.ctx;
      const sfx = SFX();
      if (!ctx || !this.bus || !sfx || !sfx.noiseBuf) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = sfx.noiseBuf;
        src.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = type || 'bandpass';
        f.frequency.value = freq;
        f.Q.value = q || 1;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0004, vol), t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f); f.connect(g); g.connect(this.bus);
        src.start(t); src.stop(t + dur + 0.02);
      } catch (e) { /* 무시 */ }
    },

    _kick(t, vol) {
      const ctx = this.ctx;
      if (!ctx || !this.bus) return;
      try {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(140, t);
        osc.frequency.exponentialRampToValueAtTime(44, t + 0.13);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0005, vol * 1.5), t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
        osc.connect(g); g.connect(this.bus);
        osc.start(t); osc.stop(t + 0.22);
      } catch (e) { /* 무시 */ }
    },

    _snare(t, vol) { this._noise(t, 0.11, 1900, 0.9, vol * 0.9); },
    _hat(t, vol) { this._noise(t, 0.045, 7200, 1.4, vol, 'highpass'); },
    _wood(t, vol) {
      const ctx = this.ctx;
      if (!ctx || !this.bus) return;
      try {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.exponentialRampToValueAtTime(620, t + 0.05);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0004, vol * 0.7), t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
        osc.connect(g); g.connect(this.bus);
        osc.start(t); osc.stop(t + 0.09);
      } catch (e) { /* 무시 */ }
    }
  };

  global.BGM = BGM;
})(window);
