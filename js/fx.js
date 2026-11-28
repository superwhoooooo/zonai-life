// Particles, procedural sound effects and floating combat text.
import * as THREE from 'three';

export class Particles {
	constructor(scene, max = 3000, additive = true) {
		this.max = max; this.cursor = 0;
		this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
		this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
		this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
		this.size0 = new Float32Array(max); this.grav = new Float32Array(max); this.drag = new Float32Array(max);
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
		g.setAttribute('col', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
		g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
		this.geo = g;
		this.mat = new THREE.ShaderMaterial({
			uniforms: { uScale: { value: window.innerHeight / 2 } },
			vertexShader: `uniform float uScale; attribute float size; attribute vec4 col; varying vec4 vC;
				void main(){ vC = col; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * uScale / max(0.1,-mv.z); gl_Position = projectionMatrix * mv; }`,
			fragmentShader: additive
				? `varying vec4 vC; void main(){ float d = length(gl_PointCoord-0.5); float a = smoothstep(0.5,0.0,d)*vC.a; if(a<0.01) discard; gl_FragColor = vec4(vC.rgb*a, a); }`
				: `varying vec4 vC; void main(){ float d = length(gl_PointCoord-0.5); float a = smoothstep(0.5,0.2,d)*vC.a; if(a<0.01) discard; gl_FragColor = vec4(vC.rgb, a); }`,
			transparent: true, depthWrite: false,
			blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
		});
		this.points = new THREE.Points(g, this.mat);
		this.points.frustumCulled = false;
		scene.add(this.points);
		this._c = new THREE.Color();
	}
	emit(p, o = {}) {
		const n = o.count ?? 10, sp = o.speed ?? 4, life = o.life ?? 0.8, size = o.size ?? 0.4;
		this._c.set(o.color ?? 0xffaa33);
		for (let k = 0; k < n; k++) {
			const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
			const sx = o.spread ?? 0;
			this.pos[i * 3] = p.x + (Math.random() - 0.5) * sx; this.pos[i * 3 + 1] = p.y + (Math.random() - 0.5) * sx * (o.flat ? 0 : 1); this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * sx;
			let vx = Math.random() - 0.5, vy = Math.random() - 0.5, vz = Math.random() - 0.5;
			if (o.flat) vy = 0;
			const l = Math.hypot(vx, vy, vz) || 1, s = sp * (0.4 + Math.random() * 0.6);
			this.vel[i * 3] = vx / l * s + (o.vx ?? 0); this.vel[i * 3 + 1] = vy / l * s + (o.up ?? 0); this.vel[i * 3 + 2] = vz / l * s + (o.vz ?? 0);
			const v = o.vary ?? 0.15;
			this.col[i * 4] = this._c.r * (1 - v + Math.random() * v * 2); this.col[i * 4 + 1] = this._c.g * (1 - v + Math.random() * v * 2); this.col[i * 4 + 2] = this._c.b; this.col[i * 4 + 3] = o.alpha ?? 1;
			this.life[i] = this.maxLife[i] = life * (0.6 + Math.random() * 0.4);
			this.size0[i] = size * (0.6 + Math.random() * 0.8); this.size[i] = this.size0[i];
			this.grav[i] = o.gravity ?? 0; this.drag[i] = o.drag ?? 1.5;
		}
	}
	ring(p, r, o = {}) {
		const n = o.count ?? 40;
		for (let k = 0; k < n; k++) {
			const a = k / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
			this.emit({ x: p.x + s * r, y: p.y, z: p.z + c * r }, { ...o, count: 1, speed: 0.5, vx: s * (o.out ?? 8), vz: c * (o.out ?? 8) });
		}
	}
	update(dt) {
		for (let i = 0; i < this.max; i++) {
			if (this.life[i] <= 0) { if (this.size[i] !== 0) this.size[i] = 0; continue; }
			this.life[i] -= dt;
			const t = Math.max(0, this.life[i] / this.maxLife[i]), d = Math.exp(-this.drag[i] * dt);
			this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
			this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
			this.size[i] = this.size0[i] * (0.3 + 0.7 * t);
			this.col[i * 4 + 3] = Math.min(1, t * 1.6);
		}
		this.geo.attributes.position.needsUpdate = true; this.geo.attributes.col.needsUpdate = true; this.geo.attributes.size.needsUpdate = true;
	}
}

export class Sfx {
	constructor() { this.ctx = null; this.vol = 0.5; }
	init() {
		if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
		const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
		this.ctx = new AC();
		this.master = this.ctx.createGain(); this.master.gain.value = this.vol; this.master.connect(this.ctx.destination);
		const len = this.ctx.sampleRate * 1.5, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
		this.noiseBuf = buf;
		// ambient wind
		const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
		const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380;
		const g = this.ctx.createGain(); g.gain.value = 0.05;
		const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 0.08; lg.gain.value = 160; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
		src.connect(f); f.connect(g); g.connect(this.master); src.start();
	}
	tone(freq, dur, type = 'sine', vol = 0.3, slide = null, delay = 0) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
		o.type = type; o.frequency.setValueAtTime(freq, t);
		if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
		g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
	}
	noise(dur, vol = 0.3, freq = 1000, type = 'lowpass', q = 1, delay = 0, sweep = null) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
		s.buffer = this.noiseBuf; s.loop = true; f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
		if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
		g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
	}
	att(d) { return Math.max(0, 1 - d / 60); }
	whoosh() { this.noise(0.16, 0.18, 1200, 'bandpass', 1.5, 0, 3500); }
	hit(k = 1) { this.noise(0.12, 0.5 * k, 1400, 'lowpass'); this.tone(140, 0.14, 'sine', 0.5 * k, 50); }
	crit() { this.hit(1.3); this.tone(520, 0.12, 'square', 0.08, 260); }
	shoot(d = 0) { const a = this.att(d); if (a <= 0) return; this.tone(980, 0.2, 'sawtooth', 0.09 * a, 180); }
	blast() { this.tone(300, 0.35, 'sawtooth', 0.15, 1400); this.noise(0.3, 0.2, 3000, 'bandpass', 2); }
	boom(d = 0) { const a = Math.max(0.15, this.att(d)); this.noise(0.7, 0.6 * a, 600, 'lowpass', 1, 0, 80); this.tone(70, 0.5, 'sine', 0.6 * a, 28); }
	hurt() { this.tone(220, 0.22, 'square', 0.12, 90); this.noise(0.15, 0.3, 800); }
	coin() { this.tone(988, 0.07, 'square', 0.07); this.tone(1319, 0.22, 'square', 0.07, null, 0.07); }
	jump() { this.tone(260, 0.18, 'triangle', 0.15, 520); }
	dash() { this.noise(0.25, 0.25, 600, 'bandpass', 1, 0, 4000); }
	potion() { [523, 659, 784].forEach((f, i) => this.tone(f, 0.25, 'sine', 0.15, null, i * 0.07)); }
	levelUp() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.18, null, i * 0.09)); }
	chest() { [392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.3, 'sine', 0.15, null, i * 0.06)); }
	shrine() { [261, 392, 523, 784, 1047, 1568].forEach((f, i) => this.tone(f, 1.2, 'sine', 0.1, null, i * 0.12)); }
	die() { this.tone(300, 0.9, 'sawtooth', 0.15, 40); }
	enemyDie(d) { const a = this.att(d); if (a > 0) this.tone(180, 0.4, 'square', 0.08 * a, 45); }
	neigh() { this.tone(700, 0.5, 'sawtooth', 0.06, 400); this.tone(900, 0.4, 'sawtooth', 0.04, 600, 0.1); }
	victory() { [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.45, 'triangle', 0.18, null, i * 0.15)); }
	uhOn() { this.tone(440, 0.25, 'sine', 0.08, 880); this.tone(660, 0.3, 'triangle', 0.05, 1320, 0.05); }
	uhOff() { this.tone(700, 0.2, 'sine', 0.06, 300); }
	uhGrab() { this.tone(330, 0.35, 'sawtooth', 0.05, 660); this.tone(990, 0.25, 'sine', 0.06, 1480, 0.04); this.noise(0.25, 0.08, 2400, 'bandpass', 3, 0, 900); }
	uhDrop() { this.tone(660, 0.25, 'sine', 0.06, 260); }
	uhGlue() { this.noise(0.2, 0.15, 900, 'bandpass', 4); this.tone(520, 0.2, 'sine', 0.08, 1040); this.tone(1040, 0.3, 'triangle', 0.06, null, 0.08); }
	roar(d = 0) { const a = Math.max(0.2, 1 - d / 90); this.tone(95, 1.6, 'sawtooth', 0.22 * a, 55); this.tone(142, 1.4, 'sawtooth', 0.12 * a, 70, 0.05); this.noise(1.5, 0.45 * a, 420, 'lowpass', 2, 0, 160); }
	rumble(d = 0) { const a = Math.max(0.2, 1 - d / 80); this.noise(1.2, 0.5 * a, 180, 'lowpass', 1, 0, 60); this.tone(42, 1.1, 'sine', 0.5 * a, 30); }
	screech(d = 0) { const a = this.att(d); if (a <= 0) return; this.tone(2400, 0.22, 'sawtooth', 0.05 * a, 1500); this.tone(3100, 0.18, 'square', 0.025 * a, 2000, 0.03); }
	hiss(d = 0) { const a = this.att(d); if (a <= 0) return; this.noise(0.45, 0.22 * a, 3200, 'highpass', 0.7); this.tone(180, 0.3, 'sawtooth', 0.06 * a, 120); }
	splash(d = 0) { const a = this.att(d); if (a <= 0) return; this.noise(0.6, 0.4 * a, 900, 'lowpass', 0.7, 0, 300); this.noise(0.35, 0.15 * a, 4000, 'highpass', 0.5); }
	spit(d = 0) { const a = Math.max(0.1, this.att(d)); this.noise(0.18, 0.4 * a, 500, 'lowpass', 2); this.tone(120, 0.2, 'square', 0.12 * a, 60); }
	glint() { this.tone(2600, 0.12, 'sine', 0.05, 3400); }
	uhTurn() { this.tone(880, 0.08, 'triangle', 0.05, 1100); }
	thud(k = 1, d = 0) { const a = Math.max(0, 1 - d / 50) * Math.min(1, k); if (a <= 0.02) return; this.noise(0.18, 0.35 * a, 380, 'lowpass'); this.tone(90, 0.16, 'sine', 0.35 * a, 45); }
	bird() { if (!this.ctx) return; const f = 2200 + Math.random() * 1500; this.tone(f, 0.08, 'sine', 0.025, f * 1.3); this.tone(f * 1.1, 0.08, 'sine', 0.025, f * 0.9, 0.12); }
}

export class FloatText {
	constructor(container, camera) { this.c = container; this.cam = camera; this.items = []; this.v = new THREE.Vector3(); }
	add(pos, text, cls = 'dmg', life = 1.0) {
		const el = document.createElement('div'); el.className = 'ftext ' + cls; el.textContent = text; this.c.appendChild(el);
		this.items.push({ el, x: pos.x + (Math.random() - 0.5) * 0.6, y: pos.y, z: pos.z + (Math.random() - 0.5) * 0.6, t: 0, life });
	}
	update(dt) {
		const w = window.innerWidth, h = window.innerHeight;
		for (let i = this.items.length - 1; i >= 0; i--) {
			const it = this.items[i]; it.t += dt; it.y += dt * 1.6;
			if (it.t > it.life) { it.el.remove(); this.items.splice(i, 1); continue; }
			this.v.set(it.x, it.y, it.z).project(this.cam);
			if (this.v.z > 1) { it.el.style.display = 'none'; continue; }
			it.el.style.display = '';
			const k = it.t / it.life;
			it.el.style.transform = `translate(${(this.v.x * 0.5 + 0.5) * w}px, ${(-this.v.y * 0.5 + 0.5) * h}px) translate(-50%,-50%) scale(${k < 0.15 ? 0.6 + k * 4 : 1.2 - k * 0.3})`;
			it.el.style.opacity = k > 0.6 ? (1 - k) / 0.4 : 1;
		}
	}
}
