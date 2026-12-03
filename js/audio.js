// Emberfall's sound, all made in the browser with Web Audio (no sound files):
//  - Sfx: the effects. The old method names still work (hit, jump, chest…), plus voices with personality:
//    the golem hero chirps like a little stone creature, Rotlings yelp and jabber, golemfolk babble when they talk.
//  - Music: an adaptive score. Sparse piano/flute phrases with long rests while exploring (a tune per biome),
//    a lilting 3/4 village waltz, gentle night bells, drums and strings in a fight, a heavier boss theme,
//    caves and shrines. Every tune is composed on the fly from short motifs and the Emberfall theme below.
//  - Ambience: wind, birds, crickets, frogs, water on the shore, fire crackle, cave drips, the golem's hover hum.
// Volumes (music / sound) live in localStorage and are set from the pause menu.

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
function rngOf(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; };
const SC = {
	major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
	mixo: [0, 2, 4, 5, 7, 9, 10], phrygd: [0, 1, 4, 5, 7, 8, 10], phryg: [0, 1, 3, 5, 7, 8, 10],
};
const deg = (sc, root, d) => { const o = Math.floor(d / 7); return root + 12 * o + sc[d - o * 7]; };
const STORE = 'emberfall-audio';

// ---- the Emberfall theme (scale degrees from the tonic, lengths in beats), one row per bar of 4/4
const THEME = {
	bars: [[[0, 1], [1, .5], [2, .5], [4, 2]], [[5, 1], [4, .5], [2, .5], [1, 2]], [[0, 1], [1, .5], [2, .5], [4, 1], [7, 1]], [[6, 1.5], [5, .5], [4, 2]],
		[[5, 1], [7, 1], [6, .5], [5, .5], [4, 1]], [[2, 1], [4, .5], [2, .5], [1, 2]], [[0, 1], [2, .5], [1, .5], [-2, 1], [1, 1]], [[0, 4]]],
	chords: [0, 5, 0, 4, 3, 2, 1, 0],
};
// the village waltz (3/4)
const WALTZ = {
	bars: [[[4, 1], [7, 1], [6, .5], [5, .5]], [[4, 2], [2, 1]], [[3, 1], [5, 1], [4, .5], [3, .5]], [[2, 3]],
		[[1, 1], [2, 1], [3, 1]], [[4, 1.5], [5, .5], [4, 1]], [[1, 1], [2, .5], [1, .5], [-1, 1]], [[0, 3]]],
	chords: [0, 0, 3, 0, 1, 0, 4, 0],
};
// rhythm cells for one bar of 4/4 (negative = rest) and melodic steps for the phrase maker
const CELLS = [[1, 1, 2], [1.5, .5, 2], [.5, .5, 1, 2], [2, 1, 1], [1, .5, .5, 2], [3, 1], [1, 1, 1, 1], [.5, .5, .5, .5, 2], [1, -1, 2], [-1, 1, 1, 1], [2, 2], [1.5, .5, 1, 1]];
const STEPS = [-2, -1, -1, -1, 0, 1, 1, 1, 2, 2, 3, -3, 4, -4];
function snap(d, tones) { let best = d, bd = 99; for (const t of tones) for (let o = -21; o <= 21; o += 7) { const c = t + o, e = Math.abs(c - d); if (e < bd) { bd = e; best = c; } } return best; }
// a two-bar phrase: [bar, beat, degree, beats]; strong beats land on chord tones
function phrase(r, chords, center, lo, hi, penta) {
	const out = []; let d = center;
	for (let h = 0; h < 2; h++) {
		const cell = CELLS[Math.floor(r() * CELLS.length)], tones = [0, 2, 4].map(k => chords[h] + k); let b = 0;
		cell.forEach((len, i) => {
			const L = Math.abs(len);
			if (len > 0) {
				d += STEPS[Math.floor(r() * STEPS.length)];
				if (d > hi) d -= 2 + Math.floor(r() * 3); if (d < lo) d += 2 + Math.floor(r() * 2);
				if (b % 2 === 0 || (h === 1 && i === cell.length - 1)) d = clamp(snap(d, tones), lo - 1, hi + 1);
				else if (penta) { const m = ((d % 7) + 7) % 7; if (m === 3 || m === 6) d += r() < 0.5 ? 1 : -1; }
				out.push([h, b, d, L]);
			}
			b += L;
		});
	}
	return out;
}
function vary(ph, r, chords) {
	const out = ph.map(n => n.slice()), last = out.length - 1;
	out.forEach((n, i) => { if (n[0] === 1 && i !== last && r() < 0.6) n[2] += r() < 0.5 ? 1 : -1; });
	if (last >= 0) out[last][2] = snap(out[last][2] + (r() < 0.5 ? 1 : -1), [chords[1], chords[1] + 2, chords[1] + 4]);
	return out;
}
const fromTheme = (T, i, n) => T.bars.slice(i, i + n).flatMap((bar, h) => { let b = 0; return bar.map(([d, L]) => { const x = [h, b, d, L]; b += L; return x; }); });

// ============================================================== engine + sound effects
export class Sfx {
	constructor() {
		this.ctx = null;
		let s = {}; try { s = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { /* first run */ }
		this.vol = { music: s.music ?? 0.7, sfx: s.sfx ?? 0.9 };
		this.L = { x: 0, z: 0, yaw: 0 };
		this.ks = new Map();
		this.lastKill = -99;
	}
	init(ctx) {
		if (this.ctx) { if (this.ctx.state === 'suspended' && !this.hiddenPause) this.ctx.resume(); return; }
		const AC = window.AudioContext || window.webkitAudioContext; if (!AC && !ctx) return;
		const c = this.ctx = ctx || new AC({ latencyHint: 'interactive' });
		const G = (v = 1) => { const g = c.createGain(); g.gain.value = v; return g; };
		this.comp = c.createDynamicsCompressor(); this.comp.threshold.value = -16; this.comp.knee.value = 10; this.comp.ratio.value = 4; this.comp.attack.value = 0.004; this.comp.release.value = 0.25;
		this.out = G(0.95); this.out.connect(this.comp); this.comp.connect(c.destination);
		// effects and ambience pass a lowpass that closes while a menu is open (the world sounds muffled)
		this.muffleF = c.createBiquadFilter(); this.muffleF.type = 'lowpass'; this.muffleF.frequency.value = 20000; this.muffleF.connect(this.out);
		this.sfxBus = G(this.vol.sfx); this.sfxBus.connect(this.muffleF);
		this.ambBus = G(this.vol.sfx); this.ambBus.connect(this.muffleF);
		this.musicBus = G(this.vol.music * 0.8); this.musicBus.connect(this.out);
		this.duckG = G(1); this.duckG.connect(this.musicBus);
		this.master = this.sfxBus;
		// one shared room: a generated stereo tail; caves turn it up
		this.verbIn = G(1); this.verb = c.createConvolver(); this.verb.buffer = this.impulse(matchMedia('(pointer: coarse)').matches ? 1.4 : 2.2, 2.4); this.verbOut = G(0.45);
		this.verbIn.connect(this.verb); this.verb.connect(this.verbOut); this.verbOut.connect(this.out);
		const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
		this.noiseBuf = buf;
		this.amb = new Ambience(this);
		this.music = new Music(this);
		if (!ctx) document.addEventListener('visibilitychange', () => {
			if (document.hidden) { if (c.state === 'running') { this.hiddenPause = true; c.suspend(); } }
			else if (this.hiddenPause) { this.hiddenPause = false; c.resume(); }
		});
	}
	impulse(sec, decay) {
		const c = this.ctx, sr = c.sampleRate, n = Math.floor(sr * sec), b = c.createBuffer(2, n, sr), pre = Math.floor(sr * 0.012);
		for (let ch = 0; ch < 2; ch++) {
			const d = b.getChannelData(ch); let lp = 0;
			for (let i = pre; i < n; i++) { const k = i / n, w = (Math.random() * 2 - 1) * Math.pow(1 - k, decay); lp += (w - lp) * (0.1 + 0.75 * (1 - k)); d[i] = lp; }
		}
		return b;
	}
	setVolume(kind, v) {
		this.vol[kind] = v; try { localStorage.setItem(STORE, JSON.stringify(this.vol)); } catch { /* private mode */ }
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		if (kind === 'music') this.musicBus.gain.setTargetAtTime(v * 0.8, t, 0.05);
		else { this.sfxBus.gain.setTargetAtTime(v, t, 0.05); this.ambBus.gain.setTargetAtTime(v, t, 0.05); }
	}
	muffle(on) { if (!this.ctx || this.muffled === on) return; this.muffled = on; this.muffleF.frequency.setTargetAtTime(on ? 650 : 20000, this.ctx.currentTime, 0.08); }
	duck(k = 0.6, dur = 1.5) {
		if (!this.ctx) return; const g = this.duckG.gain, t = this.ctx.currentTime;
		g.cancelScheduledValues(t); g.setTargetAtTime(1 - k, t, 0.04); g.setTargetAtTime(1, t + dur, 0.5);
	}
	get now() { return this.ctx.currentTime; }
	// a destination: optional stereo pan and a reverb send
	dest({ bus = this.sfxBus, pan = 0, rev = 0.12 } = {}) {
		const c = this.ctx; let n = bus;
		if (pan) { const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); p.connect(bus); n = p; }
		if (rev > 0) { const s = c.createGain(), split = c.createGain(); s.gain.value = rev; s.connect(this.verbIn); split.connect(n); split.connect(s); return split; }
		return n;
	}
	// where a sound at (x, z) sits for the listener: loudness, pan and how much room it gets
	listen(x, z, yaw) { this.L.x = x; this.L.z = z; this.L.yaw = yaw; }
	where(x, z, range = 70) {
		if (x === undefined) return { a: 1, pan: 0, rev: 0.12 };
		const dx = x - this.L.x, dz = z - this.L.z, d = Math.hypot(dx, dz); if (d > range) return null;
		const pan = d < 1.5 ? 0 : (dx * Math.cos(this.L.yaw) - dz * Math.sin(this.L.yaw)) / d * 0.75;
		return { a: Math.pow(1 - d / range, 1.5), pan, rev: 0.1 + 0.4 * d / range };
	}
	att(d) { return Math.max(0, 1 - d / 60); }
	osc(type, f, t) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); return o; }
	src(t, rate = 1) { const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; s.playbackRate.value = rate; s.start(t, Math.random() * 1.5); return s; }

	// ---- the old building blocks (o: { pan, rev, bus })
	tone(freq, dur, type = 'sine', vol = 0.3, slide = null, delay = 0, o = {}) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime + delay, os = this.osc(type, freq, t), g = this.ctx.createGain();
		if (slide) os.frequency.exponentialRampToValueAtTime(slide, t + dur);
		g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		os.connect(g); g.connect(this.dest({ rev: 0.1, ...o })); os.start(t); os.stop(t + dur + 0.05);
	}
	noise(dur, vol = 0.3, freq = 1000, type = 'lowpass', q = 1, delay = 0, sweep = null, o = {}) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime + delay, s = this.src(t, o.rate || 1), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
		f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
		if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
		if (o.attack) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + o.attack); }
		else g.gain.setValueAtTime(Math.max(0.0002, vol), t);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		s.connect(f); f.connect(g); g.connect(this.dest({ rev: 0.08, ...o })); s.stop(t + dur + 0.05);
	}

	// ============================================================== instruments (t: start, f: Hz, dur: s, v: level, out: node)
	piano(t, f, dur, v, out) {
		const c = this.ctx, g = c.createGain(), lp = c.createBiquadFilter(), end = t + Math.max(0.12, dur);
		lp.type = 'lowpass'; lp.frequency.setValueAtTime(Math.min(9000, f * 9), t); lp.frequency.setTargetAtTime(Math.max(500, f * 2.4), t, 0.45);
		const tau = Math.max(0.35, 1.25 - f / 1500); // low notes ring longer
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.005); g.gain.setTargetAtTime(0, t + 0.006, tau); g.gain.setTargetAtTime(0, end, 0.2);
		for (const [m, a, det] of [[1, 0.55, 0], [1, 0.45, 4], [2, 0.2, 0], [3, 0.08, 0]]) {
			const o = this.osc('sine', f * m, t), og = c.createGain(); o.detune.value = det; og.gain.value = a;
			o.connect(og); og.connect(lp); o.start(t); o.stop(end + 0.9);
		}
		lp.connect(g); g.connect(out);
	}
	ksBuf(f, bright) { // Karplus-Strong plucked string, cached per pitch
		const key = Math.round(f * 2) + ':' + bright; if (this.ks.has(key)) return this.ks.get(key);
		const c = this.ctx, sr = c.sampleRate, N = Math.max(2, Math.round(sr / f)), len = 1.8, n = Math.floor(sr * len), b = c.createBuffer(1, n, sr), d = b.getChannelData(0);
		const ring = new Float32Array(N); let lp = 0; for (let i = 0; i < N; i++) { lp += ((Math.random() * 2 - 1) - lp) * (0.25 + 0.7 * bright); ring[i] = lp; }
		const damp = Math.pow(0.0015, 1 / (f * len)); let idx = 0;
		for (let i = 0; i < n; i++) { const a = ring[idx], nb = ring[(idx + 1) % N]; ring[idx] = (a + nb) * 0.5 * damp; d[i] = a; idx = (idx + 1) % N; }
		const ent = { b, rate: f / (sr / N) }; this.ks.set(key, ent); return ent;
	}
	pluck(t, f, dur, v, out, bright = 0.5) {
		const c = this.ctx, k = this.ksBuf(f, bright), s = c.createBufferSource(), g = c.createGain(), end = t + Math.max(0.1, dur);
		s.buffer = k.b; s.playbackRate.value = k.rate;
		g.gain.setValueAtTime(v * 1.6, t); g.gain.setTargetAtTime(0, end, 0.1);
		s.connect(g); g.connect(out); s.start(t); s.stop(Math.min(t + 1.8, end + 0.6));
	}
	bell(t, f, dur, v, out) {
		const c = this.ctx;
		for (const [m, a, tau] of [[1, 1, 0.9], [2.76, 0.32, 0.35], [5.4, 0.12, 0.18], [8.93, 0.05, 0.09]]) {
			const o = this.osc('sine', f * m, t), g = c.createGain(), T = tau * Math.min(1.6, 0.4 + dur);
			g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * a, t + 0.003); g.gain.setTargetAtTime(0, t + 0.004, T);
			o.connect(g); g.connect(out); o.start(t); o.stop(t + T * 6 + 0.1);
		}
	}
	flute(t, f, dur, v, out) {
		const c = this.ctx, g = c.createGain(), end = t + Math.max(0.12, dur);
		const o = this.osc('sine', f, t), o2 = this.osc('triangle', f * 2, t), g2 = c.createGain(); g2.gain.value = 0.1;
		const vib = this.osc('sine', 5.2, t), vg = c.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.007, t + Math.min(0.6, dur));
		vib.connect(vg); vg.connect(o.frequency); vg.connect(o2.frequency);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.06); g.gain.linearRampToValueAtTime(v * 0.82, t + 0.2); g.gain.setTargetAtTime(0, end, 0.07);
		const n = this.src(t), bp = c.createBiquadFilter(), ng = c.createGain(); bp.type = 'bandpass'; bp.frequency.value = f * 1.5; bp.Q.value = 1.2;
		ng.gain.setValueAtTime(v * 0.5, t); ng.gain.setTargetAtTime(v * 0.08, t + 0.03, 0.06); ng.gain.setTargetAtTime(0, end, 0.05);
		o.connect(g); o2.connect(g2); g2.connect(g); n.connect(bp); bp.connect(ng); ng.connect(out); g.connect(out);
		for (const x of [o, o2, vib]) { x.start(t); x.stop(end + 0.5); } n.stop(end + 0.5);
	}
	reed(t, f, dur, v, out) { // a soft clarinet for the fen
		const c = this.ctx, o = this.osc('square', f, t), lp = c.createBiquadFilter(), g = c.createGain(), end = t + Math.max(0.12, dur);
		lp.type = 'lowpass'; lp.frequency.value = f * 2.6; lp.Q.value = 1.5;
		const vib = this.osc('sine', 4.6, t), vg = c.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + 0.5); vib.connect(vg); vg.connect(o.frequency);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.05); g.gain.setTargetAtTime(0, end, 0.08);
		o.connect(lp); lp.connect(g); g.connect(out); o.start(t); o.stop(end + 0.6); vib.start(t); vib.stop(end + 0.6);
	}
	pad(t, fs, dur, v, out, cut = 900) {
		const c = this.ctx, lp = c.createBiquadFilter(), g = c.createGain(), end = t + dur;
		lp.type = 'lowpass'; lp.frequency.value = cut; lp.Q.value = 0.5;
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + Math.min(1.2, dur * 0.4)); g.gain.setTargetAtTime(0, end, 0.5);
		for (const f of fs) for (const det of [-8, 7]) { const o = this.osc('sawtooth', f, t); o.detune.value = det; o.connect(lp); o.start(t); o.stop(end + 2.2); }
		lp.connect(g); g.connect(out);
	}
	choir(t, fs, dur, v, out) {
		const c = this.ctx, g = c.createGain(), end = t + dur, mix = c.createGain();
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + Math.min(0.8, dur * 0.4)); g.gain.setTargetAtTime(0, end, 0.4);
		for (const [ff, q, a] of [[700, 5, 1], [1150, 6, 0.6], [2600, 8, 0.25]]) { const bp = c.createBiquadFilter(), ga = c.createGain(); bp.type = 'bandpass'; bp.frequency.value = ff; bp.Q.value = q; ga.gain.value = a * 3; mix.connect(bp); bp.connect(ga); ga.connect(g); }
		for (const f of fs) {
			const o = this.osc('sawtooth', f, t), vib = this.osc('sine', 4.5 + Math.random(), t), vg = c.createGain(); vg.gain.value = f * 0.008;
			vib.connect(vg); vg.connect(o.frequency); o.connect(mix); o.start(t); o.stop(end + 1.8); vib.start(t); vib.stop(end + 1.8);
		}
		g.connect(out);
	}
	bass(t, f, dur, v, out) {
		const c = this.ctx, lp = c.createBiquadFilter(), g = c.createGain(), end = t + Math.max(0.1, dur);
		lp.type = 'lowpass'; lp.frequency.value = 650;
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.012); g.gain.setTargetAtTime(v * 0.6, t + 0.02, 0.25); g.gain.setTargetAtTime(0, end, 0.08);
		for (const [type, m, a] of [['triangle', 1, 1], ['sine', 0.5, 0.7]]) { const o = this.osc(type, f * m, t), og = c.createGain(); og.gain.value = a; o.connect(og); og.connect(lp); o.start(t); o.stop(end + 0.6); }
		lp.connect(g); g.connect(out);
	}
	stac(t, f, dur, v, out) { // short bowed strings
		const c = this.ctx, lp = c.createBiquadFilter(), g = c.createGain();
		lp.type = 'lowpass'; lp.Q.value = 1; lp.frequency.setValueAtTime(3200, t); lp.frequency.setTargetAtTime(700, t, 0.06);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.008); g.gain.setTargetAtTime(0, t + 0.03, Math.max(0.04, dur * 0.35));
		const stop = t + 0.03 + Math.max(0.04, dur * 0.35) * 5; for (const det of [-6, 6]) { const o = this.osc('sawtooth', f, t); o.detune.value = det; o.connect(lp); o.start(t); o.stop(stop); }
		lp.connect(g); g.connect(out);
	}
	brass(t, f, dur, v, out) {
		const c = this.ctx, lp = c.createBiquadFilter(), g = c.createGain(), end = t + Math.max(0.12, dur);
		lp.type = 'lowpass'; lp.Q.value = 1.2; lp.frequency.setValueAtTime(260, t); lp.frequency.linearRampToValueAtTime(Math.min(3200, f * 7), t + 0.07); lp.frequency.setTargetAtTime(Math.min(1800, f * 4), t + 0.08, 0.2);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.045); g.gain.setTargetAtTime(v * 0.75, t + 0.06, 0.2); g.gain.setTargetAtTime(0, end, 0.09);
		for (const det of [-5, 5]) { const o = this.osc('sawtooth', f, t); o.detune.value = det; o.connect(lp); o.start(t); o.stop(end + 0.5); }
		lp.connect(g); g.connect(out);
	}
	taiko(t, v, out, p = 1) {
		const c = this.ctx, o = this.osc('sine', 125 * p, t), g = c.createGain();
		o.frequency.exponentialRampToValueAtTime(46 * p, t + 0.28);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004); g.gain.setTargetAtTime(0, t + 0.01, 0.17);
		o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.9);
		const n = this.src(t), lp = c.createBiquadFilter(), ng = c.createGain(); lp.type = 'lowpass'; lp.frequency.value = 1300;
		ng.gain.setValueAtTime(v * 0.7, t); ng.gain.setTargetAtTime(0, t + 0.004, 0.035); n.connect(lp); lp.connect(ng); ng.connect(out); n.stop(t + 0.2);
	}
	hand(t, v, out, hi = false) { // a frame drum for the dunes
		const c = this.ctx, o = this.osc('sine', hi ? 430 : 185, t), g = c.createGain();
		o.frequency.exponentialRampToValueAtTime(hi ? 330 : 130, t + 0.08);
		g.gain.setValueAtTime(v, t); g.gain.setTargetAtTime(0, t + 0.003, hi ? 0.05 : 0.09);
		o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.6);
		const n = this.src(t), bp = c.createBiquadFilter(), ng = c.createGain(); bp.type = 'bandpass'; bp.frequency.value = hi ? 3200 : 1000; bp.Q.value = 1.2;
		ng.gain.setValueAtTime(v * 0.5, t); ng.gain.setTargetAtTime(0, t + 0.002, 0.018); n.connect(bp); bp.connect(ng); ng.connect(out); n.stop(t + 0.2);
	}
	shaker(t, v, out) {
		const c = this.ctx, n = this.src(t), hp = c.createBiquadFilter(), g = c.createGain(); hp.type = 'highpass'; hp.frequency.value = 6500;
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.012); g.gain.setTargetAtTime(0, t + 0.014, 0.025);
		n.connect(hp); hp.connect(g); g.connect(out); n.stop(t + 0.25);
	}

	// ============================================================== voices
	// the golem hero: a glassy stone 'bwip' through a little mouth filter
	blip(t, f0, f1, dur, v, o = {}) {
		const c = this.ctx, g = c.createGain(), bp = c.createBiquadFilter(), a = this.osc('triangle', f0, t), b = this.osc('sine', f0 * 1.5, t), bg = c.createGain();
		a.frequency.exponentialRampToValueAtTime(f1, t + dur); b.frequency.exponentialRampToValueAtTime(f1 * 1.5, t + dur); bg.gain.value = 0.25;
		bp.type = 'bandpass'; bp.Q.value = 2.5; bp.frequency.setValueAtTime(f0 * 2.2, t); bp.frequency.exponentialRampToValueAtTime(f1 * 2.2, t + dur);
		if (o.wob) { const l = this.osc('sine', o.wob, t), lg = c.createGain(); lg.gain.value = f0 * 0.06; l.connect(lg); lg.connect(a.frequency); l.start(t); l.stop(t + dur + 0.1); }
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.012); g.gain.setValueAtTime(v, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		a.connect(bp); bp.connect(g); b.connect(bg); bg.connect(g); g.connect(this.dest({ rev: 0.16, pan: o.pan || 0 }));
		a.start(t); b.start(t); a.stop(t + dur + 0.05); b.stop(t + dur + 0.05);
	}
	voice(kind) {
		if (!this.ctx) return;
		const t = this.now + 0.01, V = 0.13, r = Math.random;
		switch (kind) {
			case 'hup': this.blip(t, 320 + r() * 50, 470 + r() * 40, 0.09, V * 0.6); break;
			case 'effort': this.blip(t, 230, 300, 0.13, V * 0.6); break;
			case 'hurt': this.blip(t, 580, 240, 0.26, V, { wob: 27 }); break;
			case 'happy': this.blip(t, 440, 640, 0.08, V); this.blip(t + 0.1, 620, 900, 0.11, V); break;
			case 'curious': this.blip(t, 420, 560, 0.09, V * 0.8); this.blip(t + 0.11, 560, 470, 0.12, V * 0.8); break;
			case 'yay': [523, 659, 784].forEach((f, i) => this.blip(t + i * 0.08, f * 0.9, f * 1.08, 0.09, V)); this.blip(t + 0.26, 1047, 1320, 0.22, V, { wob: 16 }); break;
			case 'sad': this.blip(t, 430, 320, 0.22, V * 0.9); this.blip(t + 0.27, 330, 190, 0.45, V * 0.9, { wob: 6 }); break;
			case 'hello': this.blip(t, 480, 720, 0.1, V); this.blip(t + 0.12, 700, 540, 0.16, V); break;
			case 'huff': this.noise(0.18, 0.06, 1400, 'bandpass', 1, 0); this.noise(0.18, 0.05, 1200, 'bandpass', 1, 0.28); this.blip(t + 0.5, 300, 220, 0.2, V * 0.6); break;
			case 'land': this.blip(t, 300, 230, 0.07, V * 0.45); break;
		}
	}
	// a Rotling: a sawtooth throat through two vowel formants plus a rasp
	gob(t, f0, f1, dur, v0, v1, v, size, o) {
		const VOW = { a: [800, 1250], e: [480, 1900], i: [320, 2300], o: [480, 850], u: [350, 700] };
		const c = this.ctx, s = 1 / size, fs = 1 / Math.sqrt(size), g = c.createGain(), src = this.osc('sawtooth', f0 * s, t);
		src.frequency.exponentialRampToValueAtTime(f1 * s, t + dur);
		const vib = this.osc('sine', o.vib || 9, t), vg = c.createGain(); vg.gain.value = (o.vib ? 25 : 8) * s; vib.connect(vg); vg.connect(src.frequency);
		for (let k = 0; k < 2; k++) {
			const bp = c.createBiquadFilter(), ga = c.createGain(); bp.type = 'bandpass'; bp.Q.value = k ? 9 : 5;
			bp.frequency.setValueAtTime(VOW[v0][k] * fs, t); bp.frequency.linearRampToValueAtTime(VOW[v1][k] * fs, t + dur); ga.gain.value = k ? 1.4 : 2.2;
			src.connect(bp); bp.connect(ga); ga.connect(g);
		}
		const n = this.src(t), nb = c.createBiquadFilter(), ng = c.createGain(); nb.type = 'bandpass'; nb.frequency.value = 1600 * fs; nb.Q.value = 1; ng.gain.value = 0.35;
		n.connect(nb); nb.connect(ng); ng.connect(g);
		g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.015); g.gain.setValueAtTime(v, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		g.connect(this.dest({ pan: o.pan, rev: o.rev }));
		src.start(t); vib.start(t); src.stop(t + dur + 0.05); vib.stop(t + dur + 0.05); n.stop(t + dur + 0.05);
	}
	goblin(kind, x, z, size = 1) {
		if (!this.ctx) return; const w = this.where(x, z, 55); if (!w) return;
		const t = this.now + 0.01, v = 0.3 * w.a, o = { pan: w.pan, rev: w.rev }, r = Math.random, VS = 'aeiou';
		switch (kind) {
			case 'spot': this.gob(t, 300, 560, 0.12, 'e', 'a', v, size, o); this.gob(t + 0.14, 580, 360, 0.24, 'a', 'a', v, size, o); break; // "hey-YAH!"
			case 'attack': this.gob(t, 200, 290, 0.1, 'u', 'a', v * 0.9, size, o); this.gob(t + 0.1, 300, 180, 0.2, 'a', 'o', v, size, o); break; // "hu-RAAH"
			case 'hurt': this.gob(t, 640 + r() * 160, 920, 0.08, 'i', 'i', v * 0.8, size, o); this.gob(t + 0.08, 900, 520, 0.12, 'i', 'e', v * 0.7, size, o); break; // "eek!"
			case 'die': this.gob(t, 520, 420, 0.18, 'a', 'o', v, size, o); this.gob(t + 0.18, 420, 140, 0.6, 'o', 'u', v * 0.9, size, { ...o, vib: 11 }); break;
			case 'laugh': for (let i = 0; i < 3; i++) this.gob(t + i * 0.13, 430 - i * 30, 380 - i * 30, 0.09, 'e', 'e', v * 0.8, size, o); break;
			case 'chatter': { let tt = t; const n = 2 + Math.floor(r() * 4); for (let i = 0; i < n; i++) { const d = 0.06 + r() * 0.07, f = 260 + r() * 220; this.gob(tt, f, f * (0.8 + r() * 0.4), d, VS[Math.floor(r() * 5)], VS[Math.floor(r() * 5)], v * 0.55, size, o); tt += d + 0.02 + r() * 0.05; } break; }
		}
	}
	// golemfolk talk: chiming stone syllables in a voice of their own, seeded by name
	babble(name, n = 8) {
		if (!this.ctx) return;
		const r = rngOf(hash(name)), base = 260 + r() * 300, up = r() < 0.5, rr = Math.random; let t = this.now + 0.03;
		for (let i = 0; i < n; i++) {
			const f = base * (1 + (rr() - 0.5) * 0.4) * (i === n - 1 ? (up ? 1.25 : 0.8) : 1), d = 0.05 + rr() * 0.04;
			this.blip(t, f, f * (0.9 + rr() * 0.25), d, 0.07);
			if (rr() < 0.3) this.bell(t, f * 2, 0.15, 0.012, this.dest({ rev: 0.2 }));
			t += d + 0.025 + rr() * 0.05;
		}
	}

	// ============================================================== effects
	whoosh(k = 1) { this.noise(0.18 * k, 0.16, 1100, 'bandpass', 1.4, 0, 3600, { attack: 0.04 }); }
	swing(kind, combo = 0) {
		if (!this.ctx) return;
		const heavy = kind === 'axe' || kind === 'great' || kind === 'club', big = combo === 2 ? 1.25 : 1;
		if (heavy) this.noise(0.3 * big, 0.22, 380, 'bandpass', 1.6, 0, 1500, { attack: 0.1 });
		else if (kind === 'spear') this.noise(0.14, 0.18, 900, 'bandpass', 2, 0, 3000, { attack: 0.03 });
		else this.noise(0.17 * big, 0.17, 1300, 'bandpass', 1.6, 0, 4800, { attack: 0.05 });
		if (combo === 2) this.voice('hup');
	}
	hit(k = 1, kind) {
		if (!this.ctx) return;
		this.noise(0.12, 0.42 * k, 1300, 'lowpass'); this.tone(150, 0.16, 'sine', 0.5 * k, 48);
		const out = this.dest({ rev: 0.2 }), t = this.now;
		switch (kind) {
			case 'sword': case 'great': { const m = kind === 'great' ? 0.62 : 1; [1870, 2730, 4110].forEach((f, i) => this.bell(t, f * m, 0.25, 0.05 * k / (i + 1), out)); this.noise(0.08, 0.12 * k, 4200, 'highpass', 0.7); break; }
			case 'club': this.noise(0.08, 0.32 * k, 700, 'bandpass', 4); this.tone(250, 0.1, 'triangle', 0.22 * k, 165); break;
			case 'axe': this.noise(0.1, 0.35 * k, 1700, 'bandpass', 2); this.tone(90, 0.28, 'sine', 0.4 * k, 38); break;
			case 'spear': this.noise(0.06, 0.3 * k, 2600, 'highpass', 1); break;
			default: this.noise(0.08, 0.25 * k, 500, 'lowpass');
		}
	}
	crit() { this.hit(1.3); if (!this.ctx) return; const o = this.dest({ rev: 0.3 }), t = this.now; this.bell(t, 1568, 0.4, 0.06, o); this.bell(t + 0.05, 2349, 0.4, 0.04, o); }
	block(perfect) {
		if (!this.ctx) return; const t = this.now, o = this.dest({ rev: 0.25 });
		this.thud(0.8); this.bell(t, 420, 0.3, 0.12, o); this.bell(t, 1130, 0.2, 0.05, o);
		if (perfect) { this.bell(t + 0.02, 1568, 0.8, 0.09, o); this.bell(t + 0.07, 2093, 0.9, 0.07, o); this.bell(t + 0.12, 3136, 0.6, 0.04, o); this.noise(0.4, 0.1, 6000, 'highpass', 0.5, 0.02); }
	}
	bowDraw() { if (!this.ctx) return; this.noise(0.55, 0.07, 300, 'bandpass', 5, 0, 900, { attack: 0.3 }); this.tone(70, 0.5, 'sawtooth', 0.025, 95); }
	twang(x, z) {
		if (!this.ctx) return; const w = this.where(x, z, 60); if (!w) return;
		this.pluck(this.now, 98, 0.45, 0.25 * w.a, this.dest({ pan: w.pan, rev: w.rev }), 0.95);
		this.noise(0.2, 0.12 * w.a, 3000, 'highpass', 0.6, 0.01, 1500, { pan: w.pan });
	}
	shoot(d = 0) { if (d <= 0) this.twang(); else { const a = this.att(d); if (a > 0) this.noise(0.2, 0.1 * a, 2500, 'highpass', 0.6, 0, 1500); } }
	arrowHit(x, z) { const w = this.where(x, z, 50); if (!w) return; this.noise(0.06, 0.3 * w.a, 1200, 'bandpass', 2, 0, null, { pan: w.pan }); this.tone(300, 0.1, 'triangle', 0.15 * w.a, 120, 0, { pan: w.pan }); }
	blast() { this.tone(300, 0.35, 'sawtooth', 0.15, 1400); this.noise(0.3, 0.2, 3000, 'bandpass', 2); }
	boom(d = 0) { const a = Math.max(0.15, this.att(d)); this.noise(0.9, 0.6 * a, 600, 'lowpass', 1, 0, 70, { rev: 0.4 }); this.tone(70, 0.6, 'sine', 0.6 * a, 26); }
	hurt() { this.tone(200, 0.2, 'sine', 0.3, 70); this.noise(0.15, 0.3, 800); this.voice('hurt'); }
	coin() { if (!this.ctx) return; const o = this.dest({ rev: 0.2 }), t = this.now; this.bell(t, 1976, 0.15, 0.06, o); this.bell(t + 0.07, 2637, 0.5, 0.06, o); }
	jump() { this.noise(0.14, 0.06, 900, 'bandpass', 1, 0, 2000); if (Math.random() < 0.5) this.voice('hup'); }
	dash() { this.noise(0.25, 0.22, 600, 'bandpass', 1, 0, 4000, { attack: 0.03 }); this.tone(180, 0.2, 'sine', 0.06, 420); }
	potion() {
		if (!this.ctx) return; const t = this.now, o = this.dest({ rev: 0.2 });
		for (let i = 0; i < 5; i++) this.tone(300 + Math.random() * 500, 0.06, 'sine', 0.08, 700 + Math.random() * 600, i * 0.07); // glug
		this.bell(t + 0.38, 1047, 0.5, 0.05, o); this.bell(t + 0.46, 1568, 0.7, 0.05, o); this.voice('happy');
	}
	pickup() { if (!this.ctx) return; const o = this.dest({ rev: 0.2 }), t = this.now; this.pluck(t, 784, 0.2, 0.18, o, 0.7); this.pluck(t + 0.08, 1175, 0.3, 0.16, o, 0.7); this.voice('curious'); }
	gather() { if (!this.ctx) return; const o = this.dest({ rev: 0.2 }), t = this.now; this.noise(0.1, 0.08, 2000, 'bandpass', 1.5); this.pluck(t + 0.04, 1047, 0.25, 0.12, o, 0.6); this.pluck(t + 0.1, 1319, 0.3, 0.1, o, 0.6); }
	ui(kind) {
		if (!this.ctx) return; const t = this.now, o = this.dest({ rev: 0.1 });
		if (kind === 'open') [523, 659, 784].forEach((f, i) => this.pluck(t + i * 0.035, f, 0.25, 0.1, o, 0.6));
		else if (kind === 'close') [784, 659, 523].forEach((f, i) => this.pluck(t + i * 0.035, f, 0.2, 0.08, o, 0.6));
		else if (kind === 'move') this.tone(1500, 0.035, 'sine', 0.04);
		else if (kind === 'equip') { this.pluck(t, 659, 0.15, 0.12, o, 0.8); this.pluck(t + 0.06, 988, 0.25, 0.12, o, 0.8); this.noise(0.05, 0.1, 3000, 'bandpass', 2); }
		else if (kind === 'map') { this.noise(0.18, 0.1, 2400, 'bandpass', 0.8, 0, 1200, { attack: 0.04 }); this.noise(0.12, 0.06, 3200, 'bandpass', 0.8, 0.12); }
		else if (kind === 'select') this.pluck(t, 880, 0.2, 0.1, o, 0.7);
	}
	glider() { if (!this.ctx) return; for (let i = 0; i < 3; i++) this.noise(0.07, 0.18 - i * 0.04, 700 + i * 300, 'bandpass', 1.2, i * 0.06); this.whoosh(1.4); }
	splashDrop() { this.noise(0.3, 0.2, 1200, 'lowpass', 0.7, 0, 300); }
	enemyDie(d) { const a = Math.max(0.15, this.att(d)); this.noise(0.5, 0.25 * a, 2400, 'lowpass', 1, 0, 200, { rev: 0.3 }); this.tone(220, 0.35, 'sine', 0.12 * a, 70); }
	neigh() { this.tone(700, 0.5, 'sawtooth', 0.06, 400); this.tone(900, 0.4, 'sawtooth', 0.04, 600, 0.1); }
	uhOn() { this.tone(440, 0.25, 'sine', 0.08, 880, 0, { rev: 0.3 }); this.tone(660, 0.3, 'triangle', 0.05, 1320, 0.05, { rev: 0.3 }); }
	uhOff() { this.tone(700, 0.2, 'sine', 0.06, 300, 0, { rev: 0.3 }); }
	uhGrab() { this.tone(330, 0.35, 'sawtooth', 0.05, 660); this.tone(990, 0.25, 'sine', 0.06, 1480, 0.04, { rev: 0.3 }); this.noise(0.25, 0.08, 2400, 'bandpass', 3, 0, 900); }
	uhDrop() { this.tone(660, 0.25, 'sine', 0.06, 260, 0, { rev: 0.3 }); }
	uhGlue() { this.noise(0.2, 0.15, 900, 'bandpass', 4); this.tone(520, 0.2, 'sine', 0.08, 1040); this.tone(1040, 0.3, 'triangle', 0.06, null, 0.08, { rev: 0.3 }); }
	roar(d = 0) { const a = Math.max(0.2, 1 - d / 90); this.tone(95, 1.6, 'sawtooth', 0.22 * a, 55, 0, { rev: 0.4 }); this.tone(142, 1.4, 'sawtooth', 0.12 * a, 70, 0.05, { rev: 0.4 }); this.noise(1.5, 0.45 * a, 420, 'lowpass', 2, 0, 160, { rev: 0.4 }); }
	rumble(d = 0) { const a = Math.max(0.2, 1 - d / 80); this.noise(1.2, 0.5 * a, 180, 'lowpass', 1, 0, 60, { rev: 0.3 }); this.tone(42, 1.1, 'sine', 0.5 * a, 30); }
	screech(d = 0) { const a = this.att(d); if (a <= 0) return; this.tone(2400, 0.22, 'sawtooth', 0.05 * a, 1500); this.tone(3100, 0.18, 'square', 0.025 * a, 2000, 0.03); }
	hiss(d = 0) { const a = this.att(d); if (a <= 0) return; this.noise(0.45, 0.22 * a, 3200, 'highpass', 0.7); this.tone(180, 0.3, 'sawtooth', 0.06 * a, 120); }
	splash(d = 0) { const a = this.att(d); if (a <= 0) return; this.noise(0.6, 0.4 * a, 900, 'lowpass', 0.7, 0, 300, { rev: 0.25 }); this.noise(0.35, 0.15 * a, 4000, 'highpass', 0.5); }
	spit(d = 0) { const a = Math.max(0.1, this.att(d)); this.noise(0.18, 0.4 * a, 500, 'lowpass', 2); this.tone(120, 0.2, 'square', 0.12 * a, 60); }
	glint() { if (!this.ctx) return; const o = this.dest({ rev: 0.3 }); this.bell(this.now, 2637, 0.3, 0.05, o); this.bell(this.now + 0.06, 3520, 0.3, 0.03, o); }
	uhTurn() { this.tone(880, 0.08, 'triangle', 0.05, 1100); }
	thud(k = 1, d = 0) { const a = Math.max(0, 1 - d / 50) * Math.min(1, k); if (a <= 0.02) return; this.noise(0.18, 0.35 * a, 380, 'lowpass'); this.tone(90, 0.16, 'sine', 0.35 * a, 45); }
	bird() { /* birds now sing from the ambience */ }

	// ---- little pieces of music for moments (they sit on the effects volume and dip the score)
	jingle(notes, inst = 'pluck', v = 0.2, rev = 0.3) { const o = this.dest({ rev }), t = this.now + 0.02; for (const [b, m, d = 0.3] of notes) this[inst](t + b, mtof(m), d, v, o, 0.7); }
	chest() {
		if (!this.ctx) return; this.duck(0.7, 2); const t = this.now + 0.02, o = this.dest({ rev: 0.35 });
		this.jingle([[0, 67], [0.09, 69], [0.18, 71], [0.27, 72, 0.5]], 'pluck', 0.22);
		[76, 79, 84].forEach(m => this.bell(t + 0.42, mtof(m), 1.6, 0.09, o)); this.pad(t + 0.4, [60, 64, 67].map(mtof), 1.2, 0.04, o, 1800);
		[96, 100, 103, 108, 103, 108].forEach((m, i) => this.bell(t + 0.55 + i * 0.05, mtof(m), 0.3, 0.02, o));
		setTimeout(() => this.voice('yay'), 900);
	}
	levelUp() {
		if (!this.ctx) return; this.duck(0.75, 2.2); const t = this.now + 0.02, o = this.dest({ rev: 0.35 });
		[[0, 60], [0.12, 64], [0.24, 67]].forEach(([b, m]) => this.brass(t + b, mtof(m), 0.14, 0.1, o));
		[60, 64, 67, 72].forEach(m => this.brass(t + 0.38, mtof(m), 1.0, 0.07, o)); this.taiko(t + 0.38, 0.5, o);
		[84, 88, 91, 96].forEach((m, i) => this.bell(t + 0.42 + i * 0.07, mtof(m), 0.8, 0.04, o));
		setTimeout(() => this.voice('yay'), 1200);
	}
	shrine() {
		if (!this.ctx) return; this.duck(0.8, 3.2); const t = this.now + 0.02, o = this.dest({ rev: 0.6 });
		this.choir(t, [64, 71, 76, 78].map(mtof), 2.6, 0.05, o);
		[64, 66, 68, 71, 75, 76, 78, 83].forEach((m, i) => this.bell(t + 0.2 + i * 0.11, mtof(m + 12), 1.2, 0.05, o));
	}
	discover() { // the first notes of the Emberfall theme, for a new place
		if (!this.ctx) return; this.duck(0.5, 2.5); const t = this.now + 0.05, o = this.dest({ rev: 0.5 });
		[[0, 72], [0.22, 74], [0.36, 76], [0.52, 79, 1.4]].forEach(([b, m, d = 0.25]) => { this.bell(t + b, mtof(m), d, 0.06, o); this.pluck(t + b, mtof(m - 12), d, 0.12, o, 0.6); });
		this.pad(t + 0.5, [60, 67, 76].map(mtof), 2, 0.03, o, 1500);
	}
	victory() {
		if (!this.ctx) return; this.duck(0.9, 4); const t = this.now + 0.02, o = this.dest({ rev: 0.4 });
		const notes = [[0, 60, .25], [.25, 62, .12], [.37, 64, .12], [.5, 67, .5], [1, 69, .25], [1.25, 67, .12], [1.37, 64, .12], [1.5, 62, .5], [2, 60, 1.6]];
		for (const [b, m, d] of notes) this.brass(t + b, mtof(m + 12), d, 0.1, o);
		[48, 55, 60, 64, 67].forEach(m => this.brass(t + 2, mtof(m), 1.8, 0.05, o));
		[0, .5, 1, 1.5, 1.75, 2].forEach((b, i) => this.taiko(t + b, i === 5 ? 0.7 : 0.4, o));
		[84, 88, 91, 96].forEach((m, i) => this.bell(t + 2.05 + i * 0.07, mtof(m), 1.2, 0.04, o));
	}
	die() {
		if (!this.ctx) return; const t = this.now + 0.05, o = this.dest({ rev: 0.5 });
		this.tone(260, 0.8, 'sine', 0.2, 70); this.voice('sad');
		[[0.6, 69], [1.1, 65], [1.6, 64], [2.2, 62, 2.4]].forEach(([b, m, d = 0.6]) => this.piano(t + b, mtof(m), d, 0.16, o));
		this.pad(t + 2.2, [50, 57, 62].map(mtof), 2.5, 0.04, o, 600);
	}
	alert() { // a Rotling has spotted you
		if (!this.ctx) return; const t = this.now + 0.01, o = this.dest({ rev: 0.25 });
		this.stac(t, mtof(62), 0.12, 0.12, o); this.stac(t + 0.14, mtof(63), 0.25, 0.14, o); this.stac(t + 0.14, mtof(51), 0.25, 0.1, o); this.taiko(t + 0.14, 0.4, o);
	}
	fightWon() {
		if (!this.ctx) return; const t = this.now + 0.02, o = this.dest({ rev: 0.4 });
		[[0, 67], [0.12, 72], [0.24, 76, 1.2]].forEach(([b, m, d = 0.14]) => this.brass(t + b, mtof(m), d, 0.08, o));
		[60, 64, 67].forEach(m => this.pluck(t + 0.24, mtof(m), 1, 0.12, o, 0.6)); this.bell(t + 0.3, mtof(88), 1, 0.04, o);
	}
}

// ============================================================== ambience
class Ambience {
	constructor(A) {
		this.A = A; const c = A.ctx, bus = A.ambBus;
		const G = (v = 0) => { const g = c.createGain(); g.gain.value = v; return g; };
		const lfo = (hz, depth, param, type = 'sine') => { const o = c.createOscillator(), g = G(depth); o.type = type; o.frequency.value = hz; o.connect(g); g.connect(param); o.start(); return o; };
		const loop = (f, type, q, am = 0, amHz = 0.15, rate = 1, pan = 0) => {
			const s = c.createBufferSource(); s.buffer = A.noiseBuf; s.loop = true; s.playbackRate.value = rate;
			const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
			const a = G(1 - am), g = G(0); if (am) lfo(amHz, am, a.gain);
			s.connect(fl); fl.connect(a); a.connect(g);
			if (pan) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(bus); } else g.connect(bus);
			s.start(0, Math.random() * 1.5); return { f: fl, g };
		};
		this.wind = loop(380, 'lowpass', 0.7, 0.35, 0.09); lfo(0.08, 160, this.wind.f.frequency);
		this.gust = loop(900, 'bandpass', 5, 0.6, 0.13); lfo(0.11, 380, this.gust.f.frequency);
		this.water = loop(520, 'lowpass', 0.6, 0.55, 0.17);
		this.fire = loop(300, 'lowpass', 0.8, 0.3, 2.3);
		this.cave = loop(110, 'lowpass', 0.7, 0.2, 0.05);
		this.flutter = loop(800, 'bandpass', 1.4, 0.7, 11);
		this.sand = loop(5200, 'highpass', 0.5, 0.5, 0.2);
		// crickets: a tone chopped twice by square waves (wing pulses, then chirp groups)
		this.crick = [[4300, 31, 0.9, -0.5], [3850, 26, 1.35, 0.55]].map(([f, p, g, pan]) => {
			const o = c.createOscillator(); o.frequency.value = f; const a1 = G(0.5), a2 = G(0.5), lv = G(0), pn = c.createStereoPanner(); pn.pan.value = pan;
			lfo(p, 0.5, a1.gain, 'square'); lfo(g, 0.5, a2.gain, 'square');
			o.connect(a1); a1.connect(a2); a2.connect(lv); lv.connect(pn); pn.connect(bus); o.start(); return { g: lv };
		});
		// the golem's hover hum, and Ultrahand's held-object drone
		const hlp = c.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 380; this.hum = { g: G(0), o: [] };
		for (const [type, f, a] of [['sine', 78, 1], ['triangle', 117, 0.35]]) { const o = c.createOscillator(), og = G(a); o.type = type; o.frequency.value = f; o.connect(og); og.connect(hlp); o.start(); this.hum.o.push([o, f]); }
		lfo(3.1, 3, this.hum.o[0][0].frequency); hlp.connect(this.hum.g); this.hum.g.connect(bus);
		this.uh = { g: G(0) }; const ua = G(0.7); lfo(5.5, 0.3, ua.gain);
		for (const f of [220, 221.6, 330.5]) { const o = c.createOscillator(); o.frequency.value = f; o.connect(ua); o.start(); }
		ua.connect(this.uh.g); this.uh.g.connect(A.dest({ bus, rev: 0.3 }));
		this.T = { bird: 1.5, frog: 2, owl: 18, hawk: 12, drip: 1, crackle: 0, rumble: 8, step: 0, upd: 0 };
	}
	set(n, v, tau = 0.35) { n.g.gain.setTargetAtTime(v, this.A.now, tau); }
	update(dt, s) {
		const A = this.A, T = this.T, r = Math.random, b = s.biome || 'meadow', out = s.cave || s.indoor ? 0.35 : 1, day = s.dayF ?? 1;
		if ((T.upd -= dt) <= 0) {
			T.upd = 0.1;
			const alt = clamp((s.y - 25) / 110, 0, 1), windy = { snow: 0.16, desert: 0.12, ash: 0.08 }[b] || 0.06;
			this.set(this.wind, s.cave ? 0.02 : (windy + alt * 0.22 + (s.gliding ? 0.22 : 0)) * out);
			this.set(this.gust, s.cave ? 0 : ((b === 'snow' ? 0.07 : b === 'desert' ? 0.04 : 0) + alt * 0.05 + (s.gliding ? 0.05 : 0)) * out);
			this.wind.f.Q.value = s.gliding ? 1.6 : 0.7;
			this.set(this.water, (s.shore || 0) * 0.3 * out);
			this.set(this.fire, (s.fire || 0) * 0.2);
			this.set(this.cave, s.cave ? 0.22 : 0, 0.8);
			this.set(this.flutter, s.gliding ? 0.09 : 0, 0.15);
			this.set(this.sand, b === 'desert' && !s.cave ? 0.035 * out : 0, 1);
			const crick = s.cave || b === 'snow' || b === 'ash' ? 0 : (1 - day) * 0.011 * out;
			for (const k of this.crick) this.set(k, crick, 1);
			const sp = clamp(s.speed / 9, 0, 1);
			this.set(this.hum, s.running && !s.dead ? 0.03 + sp * 0.05 + (s.gliding ? 0.02 : 0) : 0, 0.2);
			for (const [o, f] of this.hum.o) o.frequency.setTargetAtTime(f * (1 + sp * 0.35), A.now, 0.3);
			this.set(this.uh, s.uh ? 0.035 : 0, 0.1);
			A.verbOut.gain.setTargetAtTime(s.cave ? 1.1 : s.indoor ? 0.6 : 0.45, A.now, 0.5);
			A.muffle(!!s.muffle);
		}
		if (s.paused) return;
		const birdy = s.cave ? 0 : ({ meadow: 1, plateau: 1, autumn: 0.9, swamp: 0.25, snow: 0.1 }[b] || 0) * clamp(day * 1.5 - 0.3, 0, 1);
		if (birdy > 0 && (T.bird -= dt) <= 0) { T.bird = (1 + r() * 4) / birdy; this.birdSong(); }
		const froggy = b === 'swamp' && !s.cave ? 0.5 + 0.5 * (1 - day) : 0;
		if (froggy > 0 && (T.frog -= dt) <= 0) { T.frog = (0.6 + r() * 2.5) / froggy; this.croak(); }
		if (!s.cave && day < 0.3 && (b === 'meadow' || b === 'autumn') && (T.owl -= dt) <= 0) { T.owl = 15 + r() * 30; this.owl(); }
		if (!s.cave && day > 0.5 && b === 'desert' && (T.hawk -= dt) <= 0) { T.hawk = 18 + r() * 30; this.hawk(); }
		if (s.cave && (T.drip -= dt) <= 0) { T.drip = 0.4 + r() * 2.2; this.drip(); }
		if (s.fire > 0.05 && (T.crackle -= dt) <= 0) { T.crackle = 0.04 + r() * 0.25 / s.fire; A.noise(0.02 + r() * 0.03, 0.05 + r() * 0.12 * s.fire, 2500 + r() * 3000, 'bandpass', 2, 0, null, { pan: (r() - 0.5) * 0.6, bus: A.ambBus }); }
		if (b === 'ash' && !s.cave && (T.rumble -= dt) <= 0) { T.rumble = 7 + r() * 12; A.noise(2.5, 0.12, 140, 'lowpass', 1, 0, 50, { bus: A.ambBus, attack: 0.8, rev: 0.3 }); }
		// the golem brushing over the ground: grass swish, snow crunch, sand hiss, marsh squelch
		if (s.onGround && s.speed > 1.2 && s.running && !s.dead) {
			if ((T.step -= dt * s.speed) <= 0) {
				T.step = s.climbing ? 1.2 : 1.6;
				const v = 0.045 + Math.min(0.04, s.speed * 0.003), o = { bus: A.ambBus, rev: 0.04, pan: (r() - 0.5) * 0.2 };
				if (s.climbing) A.noise(0.16, v * 1.4, 900 + r() * 400, 'bandpass', 1.5, 0, 500, o);
				else if (s.cave || s.indoor) { A.noise(0.05, v, 1600, 'bandpass', 1.5, 0, null, o); }
				else if (b === 'snow') { A.noise(0.05, v * 1.3, 2600, 'bandpass', 0.8, 0, null, o); A.noise(0.04, v, 3400, 'bandpass', 0.8, 0.05, null, o); }
				else if (b === 'desert') A.noise(0.12, v * 0.9, 3800, 'highpass', 0.5, 0, null, { ...o, attack: 0.03 });
				else if (b === 'swamp') A.noise(0.12, v * 1.2, 500, 'bandpass', 3, 0, 1100, o);
				else if (b === 'ash') { A.noise(0.04, v, 1900, 'bandpass', 1.5, 0, null, o); A.noise(0.03, v * 0.7, 2600, 'bandpass', 1.5, 0.03, null, o); }
				else if (b === 'autumn') { for (let i = 0; i < 3; i++) A.noise(0.03, v * 0.8, 3000 + r() * 2000, 'bandpass', 2, i * 0.025, null, o); }
				else A.noise(0.13, v, 1300, 'bandpass', 0.9, 0, 2600, { ...o, attack: 0.04 });
			}
		}
	}
	birdSong() {
		const A = this.A, r = Math.random, t = A.now + 0.02, pan = (r() - 0.5) * 1.6, v = 0.012 + r() * 0.012, o = { bus: A.ambBus, pan, rev: 0.25 }, kind = Math.floor(r() * 4);
		const chirp = (dt, f0, f1, d, vv = v) => A.tone(f0, d, 'sine', vv, f1, dt, o);
		if (kind === 0) { let dt = 0; const n = 4 + Math.floor(r() * 6), base = 2600 + r() * 1500; for (let i = 0; i < n; i++) { const f = base * (0.85 + r() * 0.35); chirp(dt, f, f * (0.8 + r() * 0.5), 0.05 + r() * 0.04); dt += 0.06 + r() * 0.04; } }
		else if (kind === 1) { const f = 3300 + r() * 800; chirp(0, f, f * 1.05, 0.22); chirp(0.3, f * 0.84, f * 0.8, 0.28); } // fee-bee
		else if (kind === 2) { const f = 2900 + r() * 900; for (let i = 0; i < 10; i++) chirp(i * 0.045, f, f * 1.08, 0.035, v * 0.8); } // trill
		else { const f = 2200 + r() * 1500; chirp(0, f, f * 1.3, 0.08); chirp(0.12, f * 1.1, f * 0.9, 0.08); }
		void t;
	}
	croak() { const A = this.A, r = Math.random, pan = (r() - 0.5) * 1.6, f = 110 + r() * 60, n = 1 + Math.floor(r() * 3); for (let i = 0; i < n; i++) { A.tone(f, 0.16, 'sawtooth', 0.035, f * 0.75, i * 0.2, { bus: A.ambBus, pan, rev: 0.2 }); A.noise(0.14, 0.02, 450, 'bandpass', 4, i * 0.2, null, { bus: A.ambBus, pan }); } }
	owl() { const A = this.A, pan = (Math.random() - 0.5) * 1.4, o = { bus: A.ambBus, pan, rev: 0.45 }; A.tone(392, 0.35, 'sine', 0.03, 370, 0, o); A.tone(392, 0.2, 'sine', 0.022, 380, 0.5, o); A.tone(370, 0.55, 'sine', 0.028, 340, 0.75, o); }
	hawk() { const A = this.A, pan = (Math.random() - 0.5) * 1.4, o = { bus: A.ambBus, pan, rev: 0.5 }; A.tone(2400, 0.9, 'sine', 0.02, 1500, 0, o); A.tone(2600, 0.7, 'triangle', 0.008, 1700, 0.02, o); }
	drip() { const A = this.A, r = Math.random, f = 900 + r() * 1300; A.tone(f, 0.08, 'sine', 0.05, f * 1.8, 0, { bus: A.ambBus, pan: (r() - 0.5) * 1.6, rev: 0.8 }); }
}

// ============================================================== music
const LEAD_V = { piano: 0.2, flute: 0.12, bell: 0.09, reed: 0.07, brass: 0.07, pluck: 0.2 };
const EXPLORE = {
	meadow: { root: 60, sc: SC.major, bpm: 72, lead: 'piano', oct: 0, penta: true, prog: [0, 3, 5, 4], acc: ['lh'], rest: [4, 9] },
	plateau: { root: 62, sc: SC.lydian, bpm: 68, lead: 'piano', oct: 0, penta: true, prog: [0, 1, 0, 4], acc: ['lh', 'pad'], rest: [3, 7] },
	autumn: { root: 62, sc: SC.mixo, bpm: 86, lead: 'flute', oct: 0, prog: [0, 6, 3, 0], acc: ['arp'], rest: [4, 8] },
	desert: { root: 62, sc: SC.phrygd, bpm: 94, lead: 'pluck', oct: 0, prog: [0, 1, 0, 6], acc: ['drone', 'hand'], rest: [3, 6], bright: 0.85 },
	snow: { root: 66, sc: SC.lydian, bpm: 58, lead: 'bell', oct: 1, penta: true, prog: [0, 1, 5, 4], acc: ['pad'], rest: [5, 10] },
	swamp: { root: 57, sc: SC.dorian, bpm: 70, lead: 'reed', oct: 0, prog: [0, 3, 0, 6], acc: ['pizz', 'pad'], rest: [4, 8] },
	ash: { root: 52, sc: SC.minor, bpm: 62, lead: 'brass', oct: 0, prog: [0, 5, 6, 0], acc: ['distant', 'drone'], rest: [3, 6] },
	night: { root: 62, sc: SC.lydian, bpm: 56, lead: 'bell', oct: 1, penta: true, prog: [0, 1, 0, 4], acc: ['pad'], rest: [4, 8], playBars: 4 },
};

class Track {
	constructor(A, id) {
		this.A = A; this.id = id; this.r = rngOf(hash(id) ^ Math.floor(Math.random() * 1e9));
		const def = trackDef(id); Object.assign(this, def);
		this.spb = 60 / this.bpm; this.barDur = this.spb * (this.beats || 4); this.bar = 0;
		this.gain = A.ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(A.dest({ bus: A.duckG, rev: this.rev ?? 0.35 }));
		if (this.init) this.init();
	}
	n(b, m, d, v, inst, x) { this.A[inst](this.t0 + b * this.spb, mtof(m), Math.max(0.05, d * this.spb), v, this.gain, x); }
	tones(ch, root = this.root) { return [0, 2, 4].map(k => deg(this.sc, root, ch + k)); }
	play(bar, t0) { this.t0 = t0; this.playBar(bar); }
}

// the accompaniment and phrase engine shared by the exploring tunes and the night
function wander(cfg) {
	return {
		...cfg, beats: 4, rev: cfg.rev ?? 0.42,
		init() { this.sec = 'rest'; this.left = 1 + Math.floor(this.r() * 2); this.ci = 0; },
		playBar() {
			const r = this.r;
			if (this.left <= 0) {
				if (this.sec === 'rest') { this.sec = 'play'; this.left = cfg.playBars || 8; this.k = 0; this.A_ = null; this.ci = 0; }
				else { this.sec = 'rest'; this.left = cfg.rest[0] + Math.floor(r() * (cfg.rest[1] - cfg.rest[0] + 1)); }
			}
			this.left--;
			const ch = cfg.prog[this.ci++ % cfg.prog.length], lead = (d, b, L, v = 1) => this.n(b, deg(cfg.sc, cfg.root + 12 * cfg.oct, d), L * 0.95, LEAD_V[cfg.lead] * v, cfg.lead, cfg.bright);
			if (this.sec === 'rest') { // the quiet between phrases: now and then a lone note or a soft chord
				const x = r();
				if (x < 0.22) lead(snap(2 + Math.floor(r() * 5), [ch, ch + 2, ch + 4]), 0, 3, 0.6);
				else if (x < 0.36) this.A.pad(this.t0, this.tones(ch, cfg.root - 12).map(mtof), this.barDur * 1.5, 0.03, this.gain, 700);
				return;
			}
			const k = this.k++;
			for (const a of cfg.acc) this.acc(a, ch, k);
			if ((k & 1) === 0) {
				const p = k >> 1, chords = [cfg.prog[(this.ci - 1) % cfg.prog.length], cfg.prog[this.ci % cfg.prog.length]], form = ['A', 'B', 'A2', 'C'][p % 4];
				if (form === 'A' || !this.A_) this.A_ = this.cur = phrase(r, chords, 4, 0, 10, cfg.penta);
				else if (form === 'A2') this.cur = vary(this.A_, r, chords);
				else if (form === 'B' && r() < 0.4) this.cur = fromTheme(THEME, 0, 2); // a quote of the Emberfall theme
				else this.cur = phrase(r, chords, form === 'B' ? 6 : 3, 1, 11, cfg.penta);
			}
			const h = k & 1; for (const [hh, b, d, L] of this.cur) if (hh === h) lead(d, b, L);
		},
		acc(kind, ch, k) {
			const T = this.tones(ch, cfg.root - 12), R = deg(cfg.sc, cfg.root - 24, ch);
			switch (kind) {
				case 'lh': this.n(0, R + 12, 3.8, 0.12, 'piano'); this.n(1, T[1], 1, 0.05, 'piano'); this.n(2, T[2], 1, 0.05, 'piano'); if (k % 2) this.n(3, T[1] + 12, 1, 0.04, 'piano'); break;
				case 'arp': { const ns = [T[0], T[1], T[2], T[0] + 12]; [0, 1, 2, 3, 2, 1, 2, 1].forEach((i, j) => this.n(j * 0.5, ns[i], 0.5, 0.07, 'pluck', 0.5)); this.n(0, R, 2, 0.14, 'pluck', 0.4); break; }
				case 'pad': this.A.pad(this.t0, T.map(mtof), this.barDur, 0.028, this.gain, 800); break;
				case 'drone': if (k % 2 === 0) this.A.pad(this.t0, [R, R + 7].map(mtof), this.barDur * 2, 0.035, this.gain, 420); break;
				case 'hand': [[0, 0.22, false], [1.5, 0.12, true], [2, 0.18, false], [3, 0.1, true], [3.5, 0.08, true]].forEach(([b, v, hi]) => this.A.hand(this.t0 + b * this.spb, v, this.gain, hi)); break;
				case 'pizz': this.n(0, R + 12, 1, 0.16, 'pluck', 0.3); this.n(2.5, T[2] - 12, 1, 0.1, 'pluck', 0.3); break;
				case 'distant': this.A.taiko(this.t0, 0.16, this.gain, 0.8); if (k % 2) this.A.taiko(this.t0 + 2.5 * this.spb, 0.09, this.gain, 0.8); break;
			}
		},
	};
}

function trackDef(id) {
	if (id.startsWith('explore:')) return wander(EXPLORE[id.slice(8)] || EXPLORE.meadow);
	switch (id) {
		case 'night': return wander(EXPLORE.night);
		case 'title': return { // the Emberfall theme: piano first, then the flute over a harp
			bpm: 74, beats: 4, root: 62, sc: SC.major, rev: 0.45,
			playBar(bar) {
				const s = bar % 16, i = s % 8, ch = THEME.chords[i], T = this.tones(ch, this.root - 12), R = deg(this.sc, this.root - 24, ch);
				const lead = s < 8 ? ['piano', 0, 0.2] : ['flute', 12, 0.12];
				let b = 0; for (const [d, L] of THEME.bars[i]) { this.n(b, deg(this.sc, this.root + lead[1], d), L * 0.95, lead[2], lead[0]); b += L; }
				if (s < 8) { this.n(0, R + 12, 3.8, 0.11, 'piano'); [1, 2, 3].forEach((b2, j) => this.n(b2, T[[1, 2, 1][j]], 1, 0.045, 'piano')); }
				else { const ns = [T[0], T[1], T[2], T[0] + 12]; [0, 1, 2, 3, 2, 1, 2, 1].forEach((k, j) => this.n(j * 0.5, ns[k], 0.5, 0.06, 'pluck', 0.5)); this.n(0, R, 4, 0.12, 'bass'); }
				this.A.pad(this.t0, T.map(mtof), this.barDur, 0.022, this.gain, 900);
			},
		};
		case 'village': case 'village-night': { // a lilting waltz; at night the piano plays it slower
			const night = id === 'village-night';
			return {
				bpm: night ? 84 : 104, beats: 3, root: 65, sc: SC.major, rev: 0.3,
				playBar(bar) {
					const s = bar % 24, i = s % 8, ch = WALTZ.chords[i], T = this.tones(ch, this.root - 12), R = deg(this.sc, this.root - 24, ch);
					this.n(0, R + 12, 1, night ? 0.12 : 0.17, 'pluck', 0.35);
					this.n(1, T[1], 0.8, 0.07, 'pluck', 0.5); this.n(1, T[2], 0.8, 0.06, 'pluck', 0.5);
					this.n(2, T[1], 0.8, 0.06, 'pluck', 0.5); this.n(2, T[2], 0.8, 0.05, 'pluck', 0.5);
					if (s < 16) {
						const [inst, up, v] = night ? ['piano', s < 8 ? 0 : 12, s < 8 ? 0.17 : 0.1] : s < 8 ? ['flute', 0, 0.12] : ['bell', 12, 0.07];
						let b = 0; for (const [d, L] of WALTZ.bars[i]) { this.n(b, deg(this.sc, this.root + up, d), L * 0.95, v, inst); b += L; }
						if (!night && s >= 8) { b = 0; for (const [d, L] of WALTZ.bars[i]) { this.n(b, deg(this.sc, this.root - 12, d + 2), L, 0.05, 'piano'); b += L; } } // a third below, softly
					} else if (s % 2 === 0 && this.r() < 0.6) this.n(0, deg(this.sc, this.root, snap(4 + Math.floor(this.r() * 4), [ch, ch + 2, ch + 4])), 2.8, 0.1, night ? 'bell' : 'flute');
				},
			};
		}
		case 'combat': return { // drums, low strings and brass stabs; a motif comes in once the fight has gone on a while
			bpm: 138, beats: 4, root: 50, sc: SC.minor, rev: 0.2, level: 0.8,
			init() { this.mel = phrase(this.r, [0, 0], 4, 2, 9, false).concat(phrase(this.r, [5, 6], 5, 2, 10, false).map(n => [n[0] + 2, ...n.slice(1)])); },
			playBar(bar) {
				const s = bar % 16, ch = [0, 0, 5, 6][bar % 4], R = deg(this.sc, this.root - 12, ch);
				[[0, 0.5], [1.5, 0.3], [2, 0.42], [3, 0.28], [3.5, 0.32]].forEach(([b, v]) => this.A.taiko(this.t0 + b * this.spb, v, this.gain));
				if (bar % 4 === 3) [3, 3.25, 3.5, 3.75].forEach((b, i) => this.A.taiko(this.t0 + b * this.spb, 0.2 + i * 0.05, this.gain, 1.35));
				for (let i = 0; i < 8; i++) this.A.shaker(this.t0 + i * 0.5 * this.spb, i % 2 ? 0.03 : 0.05, this.gain);
				[0, 0, 7, 0, 12, 0, 7, 10].forEach((x, i) => this.n(i * 0.5, R + x, 0.45, 0.11, 'stac'));
				if (bar % 2 === 0) for (const m of this.tones(ch, this.root)) this.n(0, m, 0.9, 0.05, 'brass');
				if (s >= 4 && s < 8 || s >= 12) { const h = (s % 4), inst = s >= 12 ? 'brass' : 'stac', up = s >= 12 ? 0 : 12; for (const [hh, b, d, L] of this.mel) if (hh === h) this.n(b, deg(this.sc, this.root + up, d), L * 0.9, inst === 'brass' ? 0.08 : 0.09, inst); }
			},
		};
		case 'boss': return { // heavier: a phrygian ostinato, doubled drums, a choir and a brass line
			bpm: 148, beats: 4, root: 48, sc: SC.phryg, rev: 0.28, level: 0.8,
			init() { this.mel = [[0, 0, 4, 2], [0, 2, 3, 2], [1, 0, 1, 3], [1, 3, 0, 1], [2, 0, 4, 1.5], [2, 1.5, 5, .5], [2, 2, 4, 2], [3, 0, 7, 2], [3, 2, 6, 1], [3, 3, 5, 1]]; },
			playBar(bar) {
				const s = bar % 16, ch = [0, 0, 1, 0, 5, 5, 6, 4][bar % 8], R = deg(this.sc, this.root - 12, ch);
				[[0, 0.55], [1, 0.3], [1.5, 0.2], [2, 0.45], [3, 0.3], [3.5, 0.25]].forEach(([b, v], i) => this.A.taiko(this.t0 + b * this.spb, v, this.gain, i % 2 ? 1.2 : 0.9));
				[0, 1, 0, 7, 0, 1, 0, 8].forEach((x, i) => this.n(i * 0.5, R + x, 0.4, 0.11, 'stac'));
				this.n(0, R - 12, 2, 0.18, 'bass');
				if (bar % 2 === 0) this.A.choir(this.t0, this.tones(ch, this.root).map(mtof), this.barDur * 2, 0.05, this.gain);
				if (s >= 4) { const h = s % 4; for (const [hh, b, d, L] of this.mel) if (hh === h) { this.n(b, deg(this.sc, this.root + 12, d), L * 0.92, 0.08, 'brass'); if (s >= 8) this.n(b, deg(this.sc, this.root, d), L * 0.92, 0.06, 'brass'); } }
			},
		};
		case 'cave': return { // a low hum, and a far bell now and then
			bpm: 50, beats: 4, root: 45, sc: SC.dorian, rev: 0.8,
			playBar(bar) {
				if (bar % 2 === 0) this.A.pad(this.t0, [this.root - 12, this.root - 5].map(mtof), this.barDur * 2.2, 0.04, this.gain, 260);
				const n = Math.floor(this.r() * 2.4); for (let i = 0; i < n; i++) this.n(this.r() * 3, deg(this.sc, this.root + 24, Math.floor(this.r() * 7)), 2, 0.05, 'bell');
			},
		};
		case 'shrine': return { // wonder: suspended chords, a choir and rising bells
			bpm: 66, beats: 4, root: 64, sc: SC.lydian, rev: 0.6,
			playBar(bar) {
				const ch = [0, 1][(bar >> 1) % 2], T = this.tones(ch, this.root);
				if (bar % 2 === 0) { this.A.choir(this.t0, [T[0] - 12, T[2] - 12, T[1]].map(mtof), this.barDur * 2, 0.035, this.gain); this.n(0, T[0] - 24, 8, 0.1, 'bass'); }
				const arp = [T[0], T[1], T[2], deg(this.sc, this.root, ch + 6), T[0] + 12, T[2] + 12];
				arp.forEach((m, i) => this.n(i * 0.5 + (bar % 2) * 0.25, m + 12, 1.5, 0.035, 'bell'));
			},
		};
	}
	return wander(EXPLORE.meadow);
}

class Music {
	constructor(A) {
		this.A = A; this.want = null; this.track = null; this.old = [];
		this.timer = setInterval(() => this.tick(), 100);
	}
	set(mood) { if (mood !== this.want) { this.want = mood; this.tick(); } }
	tick() {
		const c = this.A.ctx; if (!c || c.state !== 'running') return;
		if ((this.track ? this.track.id : null) !== this.want) this.switchTo(this.want);
		const T = this.track; if (!T) return;
		if (T.nextBar < c.currentTime) T.nextBar = c.currentTime + 0.05; // the tab slept; don't pile up missed bars
		while (T.nextBar < c.currentTime + 0.5) { T.play(T.bar++, T.nextBar); T.nextBar += T.barDur; }
	}
	switchTo(id) {
		const A = this.A, now = A.now, prev = this.track ? this.track.id : null, fight = (x) => x === 'combat' || x === 'boss';
		if (this.track) {
			const g = this.track.gain, out = fight(id) ? 0.5 : fight(prev) ? 2.5 : 3;
			g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(0, now + out);
			setTimeout(() => g.disconnect(), out * 1000 + 6000);
		}
		if (fight(id) && !fight(prev) && prev !== null) A.alert();
		if (fight(prev) && !fight(id) && now - A.lastKill < 6) A.fightWon();
		this.track = null; if (!id) return;
		const T = new Track(A, id), inT = fight(id) ? 0.3 : 2.5;
		T.gain.gain.setValueAtTime(0, now); T.gain.gain.linearRampToValueAtTime(T.level ?? 1, now + inT);
		T.nextBar = now + (fight(id) ? 0.25 : fight(prev) ? 2.5 : 1);
		this.track = T;
	}
	// render a few seconds of a mood offline (for checking levels in tests): returns peak and RMS
	static async measure(id, secs = 16) {
		const sr = 44100, ctx = new OfflineAudioContext(2, sr * secs, sr), A = new Sfx(); A.init(ctx); clearInterval(A.music.timer);
		const T = new Track(A, id); T.gain.gain.value = T.level ?? 1;
		for (let t = 0.05; t < secs; t += T.barDur) T.play(T.bar++, t);
		const buf = await ctx.startRendering(); let peak = 0, sum = 0; const d = buf.getChannelData(0);
		for (let i = 0; i < d.length; i++) { const x = Math.abs(d[i]); if (x > peak) peak = x; sum += x * x; }
		return { id, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), nan: d.some(Number.isNaN) };
	}
}
export { Music };
