/* ==========================================================================
   sfx.js — 효과음 엔진 (Web Audio API 합성 · iOS Safari 대응)

   · 외부 오디오 파일(.ogg/.mp3)을 쓰지 않고 AudioContext로 직접 합성합니다.
     (iPhone Safari는 .ogg를 재생하지 못하므로 파일 의존을 없앴습니다)
   · iOS는 사용자 제스처 전에는 소리가 잠겨 있어서, 첫 터치/클릭에서
     AudioContext를 만들고 resume()하는 잠금 해제 장치를 둡니다.
   · 설정의 '효과음'(settings.sound) 토글과 실제 출력을 연결합니다.
   ========================================================================== */
(function (global) {
  'use strict';

  const S = () => global.State;

  /* ---------- 결정적 난수 (포켓몬별 고유 울음소리) ---------- */
  function rng(seed) {
    let a = (seed | 0) || 1;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const semis = (n, base) => base * Math.pow(2, n / 12);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const PENTA = [0, 2, 4, 7, 9];        // 장조 펜타토닉
  const MAJOR = [0, 4, 7, 12, 16, 19, 24];
  const C5 = 523.25;

  const SFX = {
    ctx: null,
    master: null,
    verb: null,
    noiseBuf: null,
    enabled: true,
    unlocked: false,
    VOLUME: 0.85,

    _inited: false,
    _tapAt: 0,
    _tapTimer: 0,
    _swishAt: 0,
    _cryAt: 0,
    _fxAt: 0,

    /* ---------------- 초기화 · iOS 오디오 잠금 해제 ---------------- */
    init() {
      if (this._inited) return;
      this._inited = true;
      const unlock = () => this.unlock();
      ['pointerdown', 'touchstart', 'mousedown', 'keydown'].forEach((ev) => {
        document.addEventListener(ev, unlock, { passive: true, capture: true });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.unlock();
      });

      // 공용 버튼 탭음 — 개별 효과음이 곧바로 나면 자동으로 생략됩니다.
      document.addEventListener('click', (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        const hit = t.closest('button, .tab, .act, .field, .trainer-row, .dex-cell, .box-card, .switch, [data-tool], [data-move], .tab-line');
        if (!hit || hit.hasAttribute('data-sfx-off')) return;
        this.tap();
      }, true);
    },

    supported() { return !!(global.AudioContext || global.webkitAudioContext); },

    wantsSound() {
      const st = S() && S().s && S().s.settings;
      return !st || st.sound !== false;
    },

    /** 사용자 제스처 안에서 호출 → 컨텍스트 생성 + resume (iOS 잠금 해제) */
    unlock() {
      if (!this.wantsSound()) return null;
      const ctx = this.ensure();
      if (!ctx) return null;
      const kick = () => {
        try {
          if (ctx.state === 'suspended' && ctx.resume) {
            const p = ctx.resume();
            if (p && p.then) p.then(() => { this.unlocked = ctx.state === 'running'; }).catch(() => {});
          }
          this.unlocked = ctx.state === 'running';
        } catch (e) { /* 무시 */ }
      };
      kick();
      // 무음 버퍼를 한 번 재생하면 iOS에서 확실히 열립니다.
      if (!this._primed) {
        try {
          const b = ctx.createBuffer(1, 1, 22050);
          const src = ctx.createBufferSource();
          src.buffer = b;
          src.connect(ctx.destination);
          src.start(0);
          this._primed = true;
        } catch (e) { /* 무시 */ }
      }
      return ctx;
    },

    setEnabled(on) {
      this.enabled = !!on;
      if (on) { this.unlock(); this.chime(); }
    },

    /* ---------------- 14차 패치 — 절전 모드 전투 효과음 ---------------- */
    /**
     * 전투음을 지금 내도 되는가 — 설정 › '절전 모드 전투 효과음'(기본 OFF) 기준.
     *   · OFF: 절전(OLED) 화면이 떠 있거나 ❄️ 초절전이면 공격·피격·포획·레벨업 같은
     *          전투음을 내지 않는다. 배경음악(BGM)은 그대로 흐른다.
     *   · ON : 절전 모드에서도 예전처럼 전투음이 난다.
     *   · 일반 화면(절전 화면이 아니고 기본 절전·절전 끄기)에서는 설정과 상관없이 예전과 똑같다.
     */
    battleSfxMuted() {
      const st = S() && S().s && S().s.settings;
      if (!st || st.ecoBattleSfx === true) return false;
      const saver = !!(global.UI && global.UI.Saver && global.UI.Saver.on);
      const s = S();
      const ultra = !!(s && s.ecoMode && s.ecoMode() === 'ultra');
      return saver || ultra;
    },
    _battleOk() { return !this.battleSfxMuted(); },

    /* ---------------- 오디오 그래프 ---------------- */
    ensure() {
      if (this.ctx) return this.ctx;
      if (!this.supported()) return null;
      if (!this.wantsSound()) return null;
      const AC = global.AudioContext || global.webkitAudioContext;
      let ctx = null;
      try { ctx = new AC(); } catch (e) { return null; }
      this.ctx = ctx;
      try {
        const master = ctx.createGain();
        master.gain.value = this.VOLUME;
        const comp = ctx.createDynamicsCompressor();
        try {
          comp.threshold.value = -20;
          comp.knee.value = 22;
          comp.ratio.value = 3.2;
          comp.attack.value = 0.003;
          comp.release.value = 0.24;
        } catch (e) { /* 일부 구형 브라우저 */ }
        master.connect(comp);
        comp.connect(ctx.destination);
        this.master = master;

        // 짧은 잔향(공간감) — 임펄스를 직접 합성
        const conv = ctx.createConvolver();
        conv.buffer = this._impulse(ctx, 1.7, 2.4);
        const wet = ctx.createGain();
        wet.gain.value = 0.3;
        conv.connect(wet);
        wet.connect(master);
        this.verb = conv;

        this.noiseBuf = this._noiseBuffer(ctx, 2);
      } catch (e) {
        this.master = null;
        this.verb = null;
      }
      return ctx;
    },

    _impulse(ctx, seconds, decay) {
      try {
        const rate = ctx.sampleRate;
        const len = Math.max(1, Math.floor(rate * seconds));
        const buf = ctx.createBuffer(2, len, rate);
        for (let ch = 0; ch < 2; ch++) {
          const d = buf.getChannelData(ch);
          for (let i = 0; i < len; i++) {
            const n = i / len;
            d[i] = (Math.random() * 2 - 1) * Math.pow(1 - n, decay);
          }
        }
        return buf;
      } catch (e) { return null; }
    },

    _noiseBuffer(ctx, seconds) {
      try {
        const rate = ctx.sampleRate;
        const len = Math.max(1, Math.floor(rate * seconds));
        const buf = ctx.createBuffer(1, len, rate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        return buf;
      } catch (e) { return null; }
    },

    /* ---------------- 출력 게이트 ---------------- */
    _ok() {
      if (!this.wantsSound()) return false;
      const ctx = this.ensure();
      if (!ctx) return false;
      if (ctx.state === 'suspended' && ctx.resume) {
        try { ctx.resume(); } catch (e) { /* 무시 */ }
      }
      return ctx.state !== 'closed';
    },

    _mark() { this._fxAt = Date.now(); },
    _out() { return this.master || (this.ctx && this.ctx.destination); },

    /* ---------------- 기본 음원 ---------------- */
    /** 사인/삼각/사각 톤 + 글라이드 + 비브라토 */
    tone(o) {
      const ctx = this.ctx;
      if (!ctx) return;
      const t0 = ctx.currentTime + (o.delay || 0);
      const dur = Math.max(0.035, o.dur || 0.15);
      const vol = o.vol === undefined ? 0.1 : o.vol;
      const osc = ctx.createOscillator();
      osc.type = o.type || 'sine';
      const f0 = Math.max(20, o.freq || 440);
      try {
        osc.frequency.setValueAtTime(f0, t0);
        if (o.to) {
          const f1 = Math.max(20, o.to);
          if (o.linear) osc.frequency.linearRampToValueAtTime(f1, t0 + dur);
          else osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
        }
      } catch (e) { /* 무시 */ }

      const g = ctx.createGain();
      try {
        const att = Math.min(dur * 0.5, o.attack === undefined ? 0.007 : o.attack);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0003, vol), t0 + att);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      } catch (e) { /* 무시 */ }

      let node = osc;
      try {
        if (o.lp) {
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = o.lp;
          f.Q.value = o.q || 0.7;
          osc.connect(f); node = f;
        } else if (o.bp) {
          const f = ctx.createBiquadFilter();
          f.type = 'bandpass';
          f.frequency.setValueAtTime(o.bp, t0);
          if (o.bpTo) f.frequency.exponentialRampToValueAtTime(Math.max(60, o.bpTo), t0 + dur);
          f.Q.value = o.q || 1.1;
          osc.connect(f); node = f;
        }
      } catch (e) { node = osc; }

      node.connect(g);
      const out = this._out();
      if (out) g.connect(out);
      if (o.verb && this.verb) {
        try {
          const send = ctx.createGain();
          send.gain.value = o.verb;
          g.connect(send); send.connect(this.verb);
        } catch (e) { /* 무시 */ }
      }
      if (o.vib) {
        try {
          const lfo = ctx.createOscillator();
          lfo.frequency.value = o.vib.rate || 6;
          const lg = ctx.createGain();
          lg.gain.value = o.vib.depth || 14;
          lfo.connect(lg); lg.connect(osc.frequency);
          lfo.start(t0); lfo.stop(t0 + dur + 0.03);
        } catch (e) { /* 무시 */ }
      }
      try { osc.start(t0); osc.stop(t0 + dur + 0.03); } catch (e) { /* 무시 */ }
    },

    /** 노이즈 버스트 + 필터 스윕 (슈웅·타격·물소리) */
    noise(o) {
      const ctx = this.ctx;
      if (!ctx || !this.noiseBuf) return;
      const t0 = ctx.currentTime + (o.delay || 0);
      const dur = Math.max(0.04, o.dur || 0.2);
      const vol = o.vol === undefined ? 0.1 : o.vol;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      try { src.playbackRate.value = o.rate || 1; } catch (e) { /* 무시 */ }
      const f = ctx.createBiquadFilter();
      f.type = o.type || 'bandpass';
      try {
        f.frequency.setValueAtTime(Math.max(40, o.freq || 1200), t0);
        if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.to), t0 + dur);
        f.Q.value = o.q || 1.2;
      } catch (e) { /* 무시 */ }
      const g = ctx.createGain();
      try {
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0003, vol), t0 + (o.attack === undefined ? 0.012 : o.attack));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      } catch (e) { /* 무시 */ }
      src.connect(f); f.connect(g);
      const out = this._out();
      if (out) g.connect(out);
      if (o.verb && this.verb) {
        try {
          const send = ctx.createGain();
          send.gain.value = o.verb;
          g.connect(send); send.connect(this.verb);
        } catch (e) { /* 무시 */ }
      }
      try { src.start(t0); src.stop(t0 + dur + 0.02); } catch (e) { /* 무시 */ }
    },

    /* ==================================================================
       UI · 상호작용
       ================================================================== */
    tap() {
      if (!this._ok()) return;
      const now = Date.now();
      if (now - this._tapAt < 40) return;
      this._tapAt = now;
      const stamp = now;
      clearTimeout(this._tapTimer);
      this._tapTimer = setTimeout(() => {
        if (this._fxAt && this._fxAt > stamp) return;   // 곧바로 다른 효과음이 났으면 생략
        if (!this._ok()) return;
        this.tone({ freq: 1046.5, to: 1318.5, dur: 0.075, vol: 0.045, type: 'sine', verb: 0.06 });
        this.tone({ freq: 2093, dur: 0.04, vol: 0.015, type: 'sine', delay: 0.005 });
      }, 45);
    },

    /** 스와이프 '슈웅~' (power 0~1) */
    swish(power) {
      if (!this._ok()) return;
      const now = Date.now();
      if (now - this._swishAt < 85) return;
      this._swishAt = now;
      this._mark();
      const p = clamp(power === undefined ? 0.6 : power, 0.2, 1);
      this.noise({
        dur: 0.15 + 0.16 * p, freq: 620 + 520 * p, to: 2300 + 1900 * p,
        q: 1.05, vol: 0.04 + 0.08 * p, attack: 0.03, verb: 0.14
      });
      this.tone({
        freq: 540 + 180 * p, to: 230 + 50 * p, dur: 0.17 + 0.06 * p,
        vol: 0.025 + 0.03 * p, type: 'triangle', lp: 2400, verb: 0.08
      });
    },

    /** 회전 마무리 — 살짝 반짝 */
    spinJoy() {
      if (!this._ok()) return;
      this._mark();
      [0, 4, 7, 12].forEach((n, i) => {
        this.tone({ freq: semis(n, C5 * 2), dur: 0.11, vol: 0.05, type: 'triangle', delay: i * 0.055, verb: 0.2 });
      });
      this.noise({ dur: 0.3, freq: 3000, to: 5200, q: 1.6, vol: 0.03, attack: 0.08, verb: 0.3 });
    },

    /* ==================================================================
       돌보기 (쓰다듬기 · 밥 · 열매 · 씻기 · 청소 · 재우기)
       ================================================================== */
    care(kind) {
      if (!this._ok()) return;
      this._mark();
      if (kind === 'meal') {
        for (let i = 0; i < 3; i++) {
          this.noise({ delay: i * 0.115, dur: 0.075, freq: 520 + i * 150, type: 'lowpass', q: 1.1, vol: 0.085, attack: 0.004 });
          this.tone({ delay: i * 0.115, freq: 240 - i * 30, to: 170, dur: 0.09, vol: 0.045, type: 'triangle' });
        }
        this.tone({ freq: 380, to: 300, dur: 0.14, vol: 0.03, type: 'sine', delay: 0.34 });
      } else if (kind === 'berry') {
        [0, 4, 7].forEach((n, i) => {
          this.tone({ delay: i * 0.085, freq: semis(n, C5 * 1.5), to: semis(n, C5 * 1.6), dur: 0.12, vol: 0.07, type: 'triangle', verb: 0.16 });
        });
        this.noise({ dur: 0.16, freq: 2400, to: 4200, q: 1.8, vol: 0.03, attack: 0.03, verb: 0.25 });
      } else if (kind === 'pet') {
        this.tone({ freq: 660, to: 830, dur: 0.13, vol: 0.075, type: 'triangle', vib: { rate: 9, depth: 16 }, verb: 0.16 });
        this.tone({ freq: 880, to: 1170, dur: 0.12, vol: 0.05, type: 'sine', delay: 0.1, verb: 0.18 });
      } else if (kind === 'play') {
        [0, 4, 9, 12].forEach((n, i) => {
          this.tone({ delay: i * 0.075, freq: semis(n, C5), to: semis(n + 2, C5), dur: 0.11, vol: 0.06, type: i % 2 ? 'square' : 'triangle', lp: 3400, verb: 0.14 });
        });
        this.noise({ dur: 0.22, freq: 1800, to: 3600, q: 1.4, vol: 0.03, attack: 0.05, verb: 0.2 });
      } else if (kind === 'wash') {
        for (let i = 0; i < 6; i++) {
          const f = 700 + Math.random() * 1000;
          this.tone({ delay: i * 0.07, freq: f, to: f * 1.55, dur: 0.085, vol: 0.045, type: 'sine', verb: 0.22 });
        }
        this.noise({ dur: 0.4, freq: 2600, to: 1200, q: 0.8, vol: 0.05, attack: 0.09, verb: 0.2 });
      } else if (kind === 'clean') {
        this.noise({ dur: 0.2, freq: 2200, to: 800, q: 1.0, vol: 0.06, attack: 0.04, verb: 0.1 });
        this.noise({ delay: 0.2, dur: 0.2, freq: 900, to: 2400, q: 1.0, vol: 0.05, attack: 0.04, verb: 0.1 });
        this.tone({ delay: 0.38, freq: semis(19, C5), dur: 0.22, vol: 0.04, type: 'sine', verb: 0.28 });
      } else if (kind === 'sleep') {
        this.tone({ freq: 440, to: 233, dur: 0.85, vol: 0.055, type: 'sine', lp: 900, attack: 0.06, verb: 0.3 });
        this.tone({ freq: 660, to: 330, dur: 0.9, vol: 0.028, type: 'triangle', delay: 0.16, lp: 1100, attack: 0.08, verb: 0.3 });
        this.tone({ freq: 1318, dur: 0.3, vol: 0.018, type: 'sine', delay: 0.75, verb: 0.4 });
      } else if (kind === 'wake') {
        this.tone({ freq: 523, to: 784, dur: 0.14, vol: 0.06, type: 'triangle', verb: 0.12 });
        this.tone({ freq: 784, to: 1046, dur: 0.16, vol: 0.045, type: 'sine', delay: 0.11, verb: 0.16 });
      } else {
        this.tone({ freq: 880, dur: 0.1, vol: 0.05, type: 'sine' });
      }
    },

    /* ==================================================================
       성장 — 레벨업 · 진화
       ================================================================== */
    levelUp(times) {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      const n = clamp(times || 1, 1, 3);
      for (let k = 0; k < n; k++) {
        MAJOR.forEach((semi, i) => {
          this.tone({
            delay: k * 0.12 + i * 0.055,
            freq: semis(semi, C5), dur: 0.16, vol: 0.06,
            type: i > 3 ? 'sine' : 'triangle', verb: 0.22
          });
        });
      }
      this.noise({ dur: 0.5, freq: 3200, to: 5400, q: 1.8, vol: 0.028, attack: 0.12, verb: 0.35 });
      this.tone({ freq: semis(24, C5), dur: 0.5, vol: 0.045, type: 'sine', delay: 0.3, verb: 0.4 });
    },

    evolve() {
      if (!this._ok()) return;
      this._mark();
      // 상승 스윕
      this.tone({ freq: 220, to: 1760, dur: 0.85, vol: 0.06, type: 'triangle', attack: 0.12, verb: 0.3 });
      this.noise({ dur: 0.9, freq: 500, to: 4200, q: 0.9, vol: 0.05, attack: 0.2, verb: 0.35 });
      // 화음
      [0, 7, 12, 16, 19].forEach((n, i) => {
        this.tone({ delay: 0.5 + i * 0.05, freq: semis(n, C5), dur: 1.1, vol: 0.035, type: 'sine', attack: 0.05, verb: 0.4 });
      });
      // 반짝 종소리
      [24, 28, 31, 36].forEach((n, i) => {
        this.tone({ delay: 0.85 + i * 0.075, freq: semis(n, C5), dur: 0.4, vol: 0.035, type: 'sine', verb: 0.5 });
      });
    },

    /* ==================================================================
       배틀 — 타격 · 볼 · 승패
       ================================================================== */
    hit(eff, crit) {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      const e = eff === undefined ? 1 : eff;
      if (e >= 2) {
        this.noise({ dur: 0.17, freq: 2600, to: 900, q: 0.7, vol: 0.13, attack: 0.002, verb: 0.12 });
        this.tone({ freq: 210, to: 70, dur: 0.19, vol: 0.15, type: 'square', lp: 1500 });
        this.tone({ freq: 1568, to: 2349, dur: 0.13, vol: 0.055, type: 'triangle', delay: 0.012, verb: 0.2 });
      } else if (e === 0) {
        this.noise({ dur: 0.13, freq: 380, type: 'lowpass', q: 0.6, vol: 0.06, attack: 0.004 });
        this.tone({ freq: 140, to: 92, dur: 0.13, vol: 0.05, type: 'sine' });
      } else if (e < 1) {
        this.noise({ dur: 0.11, freq: 1000, to: 520, q: 0.9, vol: 0.075, attack: 0.003 });
        this.tone({ freq: 240, to: 160, dur: 0.11, vol: 0.055, type: 'triangle' });
      } else {
        this.noise({ dur: 0.13, freq: 1700, to: 700, q: 0.8, vol: 0.1, attack: 0.002, verb: 0.1 });
        this.tone({ freq: 170, to: 82, dur: 0.15, vol: 0.1, type: 'square', lp: 1300 });
      }
      if (crit) {
        this.noise({ dur: 0.1, freq: 4600, to: 2600, q: 2, vol: 0.05, attack: 0.002, verb: 0.2 });
        this.tone({ freq: 2637, to: 3136, dur: 0.1, vol: 0.04, type: 'square', delay: 0.02, verb: 0.25 });
      }
      /* 7차 패치 — 낮게 깔리는 '퍽' 한 겹: 아이폰 스피커에서도 타격감이 남는다 */
      this.tone({ freq: e >= 2 ? 104 : 82, to: 40, dur: e >= 2 ? 0.12 : 0.085,
        vol: e >= 2 ? 0.14 : 0.095, type: 'sine', delay: 0.004, verb: 0.04 });
      if (crit) this.tone({ freq: 3150, to: 1750, dur: 0.05, vol: 0.028, type: 'square', delay: 0.012 });
    },

    /** 대표 기술 시그니처 — 물줄기/솔라빔/불기둥의 "슈우욱" */
    beam(kind) {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      const water = kind && kind.indexOf('water') === 0;
      const solar = kind === 'solar-beam';
      const flame = kind && kind.indexOf('flame') === 0;
      if (water) {
        this.noise({ dur: 0.42, freq: 900, to: 2600, q: 0.9, vol: 0.09, attack: 0.02, verb: 0.18 });
        this.tone({ freq: 320, to: 620, dur: 0.4, vol: 0.05, type: 'sine', lp: 2200 });
      } else if (solar) {
        this.tone({ freq: 440, to: 1760, dur: 0.42, vol: 0.055, type: 'triangle', attack: 0.16, verb: 0.3 });
        this.noise({ dur: 0.5, freq: 1800, to: 4200, q: 1.6, vol: 0.085, attack: 0.18, verb: 0.24 });
        this.tone({ freq: 2637, dur: 0.22, vol: 0.03, type: 'sine', delay: 0.34, verb: 0.3 });
      } else if (flame) {
        this.noise({ dur: 0.46, freq: 1500, to: 480, q: 0.7, vol: 0.1, attack: 0.02, verb: 0.14 });
        this.tone({ freq: 180, to: 90, dur: 0.4, vol: 0.05, type: 'sawtooth', lp: 900 });
      } else {
        this.noise({ dur: 0.3, freq: 1200, to: 3000, q: 1.1, vol: 0.07, attack: 0.02 });
      }
    },

    /** 하늘에서 내리치는 번개 */
    thunder() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      this.noise({ dur: 0.5, freq: 5200, to: 600, q: 0.6, vol: 0.12, attack: 0.002, verb: 0.22 });
      this.tone({ freq: 90, to: 42, dur: 0.45, vol: 0.12, type: 'square', lp: 700, delay: 0.02 });
      this.tone({ freq: 2093, to: 1046, dur: 0.16, vol: 0.04, type: 'square', verb: 0.2 });
    },

    faint() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      [0, -3, -7].forEach((n, i) => {
        this.tone({ delay: i * 0.11, freq: semis(n, 392), to: semis(n - 2, 392), dur: 0.22, vol: 0.06, type: 'triangle', lp: 2200, verb: 0.2 });
      });
      this.noise({ dur: 0.4, freq: 700, to: 200, q: 0.8, vol: 0.035, attack: 0.06, verb: 0.2 });
    },

    heal() {
      if (!this._ok()) return;
      this._mark();
      [0, 4, 7, 12].forEach((n, i) => {
        this.tone({ delay: i * 0.06, freq: semis(n, C5), dur: 0.2, vol: 0.05, type: 'sine', verb: 0.3 });
      });
      this.noise({ dur: 0.3, freq: 3600, to: 5600, q: 2, vol: 0.025, attack: 0.08, verb: 0.3 });
    },

    ballThrow() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      this.noise({ dur: 0.26, freq: 480, to: 2300, q: 0.95, vol: 0.06, attack: 0.03, verb: 0.12 });
      this.tone({ freq: 660, to: 1180, dur: 0.1, vol: 0.05, type: 'sine', delay: 0.19, verb: 0.1 });
    },

    shake(n) {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      const count = clamp(n === undefined ? 1 : n, 1, 3);
      for (let i = 0; i < count; i++) {
        this.tone({ delay: i * 0.34, freq: 420 + i * 26, to: 250, dur: 0.075, vol: 0.06, type: 'triangle', verb: 0.08 });
        this.noise({ delay: i * 0.34, dur: 0.06, freq: 1300 + i * 200, q: 1.4, vol: 0.03, attack: 0.003 });
      }
    },

    catchSuccess() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      // 딸깍 → 상승 멜로디 → 반짝
      this.tone({ freq: 320, to: 260, dur: 0.07, vol: 0.08, type: 'square', lp: 1800 });
      this.noise({ dur: 0.1, freq: 1800, to: 900, q: 1.2, vol: 0.05, attack: 0.002 });
      [0, 4, 7, 12, 16].forEach((n, i) => {
        this.tone({ delay: 0.38 + i * 0.085, freq: semis(n, C5 * 1.25), dur: 0.24, vol: 0.06, type: 'triangle', verb: 0.3 });
      });
      this.tone({ delay: 0.82, freq: semis(24, C5 * 1.25), dur: 0.6, vol: 0.04, type: 'sine', verb: 0.45 });
      this.noise({ delay: 0.6, dur: 0.5, freq: 4200, to: 6200, q: 2.2, vol: 0.025, attack: 0.1, verb: 0.4 });
    },

    catchBreak() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      this.noise({ dur: 0.16, freq: 900, to: 320, q: 0.7, vol: 0.08, attack: 0.002 });
      this.tone({ freq: 220, to: 120, dur: 0.16, vol: 0.08, type: 'square', lp: 1200 });
    },

    encounter() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      this.tone({ freq: 392, to: 392, dur: 0.1, vol: 0.06, type: 'square', lp: 2600, verb: 0.15 });
      this.tone({ freq: 587, to: 784, dur: 0.16, vol: 0.06, type: 'square', lp: 3000, delay: 0.1, verb: 0.18 });
      this.noise({ dur: 0.25, freq: 2400, to: 1400, q: 1.1, vol: 0.035, attack: 0.02 });
    },

    raidAppear() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      // 낮은 울림 + 공명 + 상승 공기
      this.tone({ freq: 55, to: 41, dur: 1.5, vol: 0.16, type: 'sine', attack: 0.03, verb: 0.35 });
      this.tone({ freq: 110, to: 82, dur: 1.3, vol: 0.09, type: 'triangle', attack: 0.05, verb: 0.4 });
      this.noise({ dur: 1.4, freq: 160, to: 1800, q: 0.7, vol: 0.05, attack: 0.35, verb: 0.35 });
      [0, 7, 12].forEach((n, i) => {
        this.tone({ delay: 0.5 + i * 0.12, freq: semis(n, 392), dur: 0.7, vol: 0.045, type: 'triangle', attack: 0.02, verb: 0.45 });
      });
    },

    raidWin() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      // 팡파르
      const seq = [0, 7, 12, 12, 16, 19, 24];
      seq.forEach((n, i) => {
        this.tone({ delay: i * 0.12, freq: semis(n, C5 * 0.75), dur: i === seq.length - 1 ? 0.8 : 0.2, vol: 0.075, type: (i % 2 ? 'square' : 'triangle'), lp: 3600, verb: 0.3 });
      });
      [0, 7, 12, 16].forEach((n) => {
        this.tone({ delay: 0.86, freq: semis(n, C5 * 0.75), dur: 1.1, vol: 0.045, type: 'sine', attack: 0.02, verb: 0.45 });
      });
      this.noise({ delay: 0.2, dur: 1.1, freq: 2400, to: 5200, q: 1.6, vol: 0.03, attack: 0.2, verb: 0.4 });
    },

    win() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      [0, 4, 7, 12].forEach((n, i) => {
        this.tone({ delay: i * 0.1, freq: semis(n, C5), dur: i === 3 ? 0.5 : 0.18, vol: 0.07, type: 'triangle', verb: 0.25 });
      });
    },

    lose() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      [0, -2, -5, -9].forEach((n, i) => {
        this.tone({ delay: i * 0.13, freq: semis(n, 392), dur: 0.26, vol: 0.055, type: 'triangle', lp: 1800, verb: 0.2 });
      });
    },

    mega() {
      if (!this._ok() || !this._battleOk()) return;
      this._mark();
      // 무지개 상승 아르페지오 + 낮은 공명 + 반짝임
      const seq = [0, 4, 7, 12, 16, 19, 24, 28];
      seq.forEach((n, i) => {
        this.tone({ delay: i * 0.075, freq: semis(n, C5 * 0.6), dur: 0.34, vol: 0.058,
          type: (i % 2 ? 'triangle' : 'sine'), verb: 0.36, attack: 0.008 });
      });
      this.tone({ freq: 66, to: 132, dur: 1.5, vol: 0.1, type: 'sine', attack: 0.1, verb: 0.3 });
      this.noise({ dur: 1.2, freq: 420, to: 5800, q: 0.8, vol: 0.034, attack: 0.45, verb: 0.42 });
      [24, 26, 31, 36].forEach((n, i) => {
        this.tone({ delay: 0.62 + i * 0.09, freq: semis(n, C5), dur: 0.75, vol: 0.034, type: 'sine', verb: 0.5 });
      });
      this.tone({ delay: 1.15, freq: semis(0, C5 * 1.6), dur: 1.1, vol: 0.03, type: 'triangle', attack: 0.05, verb: 0.55 });
    },

    chime() {
      if (!this._ok()) return;
      this._mark();
      [0, 7, 12].forEach((n, i) => {
        this.tone({ delay: i * 0.07, freq: semis(n, C5 * 1.5), dur: 0.22, vol: 0.05, type: 'sine', verb: 0.3 });
      });
    },

    /* ---------------- 2차 패치: 강화 · 놓아주기 · 퀘스트 · 출석 ---------------- */
    enhance() {
      if (!this._ok()) return;
      this._mark();
      // 금빛 상승 아르페지오 + 반짝임
      [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => {
        this.tone({ delay: i * 0.06, freq: semis(n, C5 * 0.8), dur: 0.3, vol: 0.055,
          type: (i % 2 ? 'triangle' : 'sine'), verb: 0.3, attack: 0.006 });
      });
      this.noise({ delay: 0.12, dur: 0.7, freq: 3600, to: 7200, q: 1.4, vol: 0.026, attack: 0.2, verb: 0.35 });
      this.tone({ delay: 0.5, freq: semis(0, C5 * 1.7), dur: 0.85, vol: 0.03, type: 'triangle', attack: 0.03, verb: 0.5 });
    },

    release() {
      if (!this._ok()) return;
      this._mark();
      // 숲으로 돌아가는 바람 소리 (하강)
      [12, 7, 4, 0].forEach((n, i) => {
        this.tone({ delay: i * 0.1, freq: semis(n, C5 * 0.7), dur: 0.34, vol: 0.045, type: 'sine', verb: 0.35 });
      });
      this.noise({ delay: 0.05, dur: 0.6, freq: 2600, to: 500, q: 1.2, vol: 0.02, attack: 0.12, verb: 0.3 });
    },

    questDone() {
      if (!this._ok()) return;
      this._mark();
      [0, 7, 12, 19].forEach((n, i) => {
        this.tone({ delay: i * 0.08, freq: semis(n, C5 * 1.1), dur: i === 3 ? 0.5 : 0.15, vol: 0.06, type: 'triangle', verb: 0.28 });
      });
    },

    attend() {
      if (!this._ok()) return;
      this._mark();
      [0, 5, 9, 12, 17].forEach((n, i) => {
        this.tone({ delay: i * 0.07, freq: semis(n, C5), dur: 0.28, vol: 0.05, type: 'sine', verb: 0.3 });
      });
    },

    /* ---------------- 3차 패치: 가챠 · 부화 · 액세서리 ---------------- */
    /** 캡슐이 돌아가며 열리는 소리 (뽑기 시작) */
    capsule() {
      if (!this._ok()) return;
      this._mark();
      // 기계가 돌아가는 짧은 모터음
      this.tone({ freq: 180, to: 320, dur: 0.5, vol: 0.045, type: 'sawtooth', attack: 0.02, lp: 1400, verb: 0.12 });
      this.noise({ dur: 0.55, freq: 900, to: 2600, q: 1.1, vol: 0.02, attack: 0.1, verb: 0.15 });
      // 톡, 캡슐이 열리는 순간
      this.tone({ delay: 0.5, freq: semis(12, C5), dur: 0.12, vol: 0.06, type: 'triangle', verb: 0.2 });
    },

    /** 등급별 섬광 — R: 맑은 종소리 / SR: 보랏빛 아르페지오 / SSR: 황금 팡파레 */
    reveal(rarity) {
      if (!this._ok()) return;
      this._mark();
      if (rarity === 'SSR') {
        [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => {
          this.tone({ delay: i * 0.055, freq: semis(n, C5 * 0.75), dur: 0.5, vol: 0.06,
            type: i % 2 ? 'triangle' : 'sine', verb: 0.4, attack: 0.005 });
        });
        this.noise({ delay: 0.1, dur: 0.9, freq: 3000, to: 9000, q: 1.2, vol: 0.03, attack: 0.2, verb: 0.45 });
        this.tone({ delay: 0.42, freq: 62, to: 124, dur: 1.2, vol: 0.08, type: 'sine', attack: 0.06, verb: 0.3 });
      } else if (rarity === 'SR') {
        [0, 4, 7, 12].forEach((n, i) => {
          this.tone({ delay: i * 0.06, freq: semis(n, C5 * 0.9), dur: 0.34, vol: 0.05, type: 'triangle', verb: 0.34 });
        });
        this.noise({ delay: 0.05, dur: 0.5, freq: 2400, to: 6200, q: 1.4, vol: 0.022, attack: 0.14, verb: 0.35 });
      } else {
        [0, 7].forEach((n, i) => {
          this.tone({ delay: i * 0.07, freq: semis(n, C5 * 1.2), dur: 0.22, vol: 0.045, type: 'sine', verb: 0.25 });
        });
      }
    },

    /** 알이 흔들리는 소리 */
    eggWiggle() {
      if (!this._ok()) return;
      this._mark();
      this.tone({ freq: 320, to: 210, dur: 0.16, vol: 0.05, type: 'triangle', verb: 0.16 });
      this.noise({ dur: 0.14, freq: 1200, to: 600, q: 1.6, vol: 0.018, verb: 0.12 });
    },

    /** 알이 쩍 갈라지며 빛이 터지는 순간 */
    hatch() {
      if (!this._ok()) return;
      this._mark();
      this.noise({ dur: 0.5, freq: 520, to: 5200, q: 0.9, vol: 0.05, attack: 0.02, verb: 0.4 });
      [0, 5, 9, 12, 17, 21, 24].forEach((n, i) => {
        this.tone({ delay: 0.06 + i * 0.06, freq: semis(n, C5 * 0.85), dur: 0.55, vol: 0.05,
          type: i % 2 ? 'sine' : 'triangle', verb: 0.45, attack: 0.006 });
      });
      this.tone({ delay: 0.5, freq: semis(0, C5 * 1.5), dur: 0.9, vol: 0.032, type: 'triangle', attack: 0.02, verb: 0.55 });
    },

    /** 액세서리 장착 */
    equip() {
      if (!this._ok()) return;
      this._mark();
      this.tone({ freq: semis(7, C5), dur: 0.1, vol: 0.05, type: 'triangle', verb: 0.2 });
      this.tone({ delay: 0.08, freq: semis(14, C5), dur: 0.22, vol: 0.045, type: 'sine', verb: 0.3 });
    },

    /** 울음소리 — battle=true 면 전투 중 울음이라 '절전 모드 전투 효과음' 설정을 따른다 */
    cry(id, shiny, battle) {
      if (!this._ok()) return;
      if (battle && !this._battleOk()) return;
      const now = Date.now();
      if (now - this._cryAt < 240) return;   // 연타 방지
      this._cryAt = now;
      this._mark();

      const r = rng((id || 1) * 2654435761 + (shiny ? 7919 : 0));
      const base = C5 * (0.8 + r() * 0.45);            // 415~655Hz 근처
      const deg = Math.floor(r() * PENTA.length);
      const f1 = semis(PENTA[deg], base);
      const waves = ['triangle', 'sine', 'sine', 'triangle', 'square'];
      const wave = waves[Math.floor(r() * waves.length)];
      const up = r() < 0.7;
      const bend = up ? 1.12 + r() * 0.26 : 0.84 - r() * 0.1;
      const dur = 0.14 + r() * 0.1;
      const vib = r() < 0.6 ? { rate: 5 + r() * 9, depth: 10 + r() * 26 } : null;
      const notes = 1 + Math.floor(r() * 3);

      this.tone({
        freq: f1, to: f1 * bend, dur, vol: 0.1, type: wave,
        attack: 0.012, vib, verb: 0.18, lp: 5200
      });
      // 옥타브 위 반짝 배음
      this.tone({ freq: f1 * 2, to: f1 * 2 * bend, dur: dur * 0.8, vol: 0.028, type: 'sine', delay: 0.008, verb: 0.24 });

      for (let i = 1; i < notes; i++) {
        const n2 = semis(PENTA[(deg + i) % PENTA.length], base * (up ? 1.06 : 0.94));
        this.tone({
          delay: dur * 0.72 * i, freq: n2, to: n2 * (1.02 + r() * 0.12),
          dur: dur * (0.75 + r() * 0.4), vol: 0.075 - i * 0.012, type: wave,
          attack: 0.01, verb: 0.16, lp: 4800
        });
      }
      // 숨소리 느낌의 짧은 노이즈
      if (r() < 0.55) {
        this.noise({ dur: dur * 0.9, freq: 1800 + r() * 1600, to: 900, q: 1.6, vol: 0.018, attack: 0.02, verb: 0.1 });
      }
      if (shiny) {
        [24, 31].forEach((n, i) => {
          this.tone({ delay: dur + 0.02 + i * 0.06, freq: semis(n, C5), dur: 0.28, vol: 0.03, type: 'sine', verb: 0.4 });
        });
      }
    }
  };

  global.SFX = SFX;
})(window);
