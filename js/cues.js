// Wordless cues: pictures, shapes and light that show what is happening, so no text has to say it.
//  - danger shapes on the ground that fill up until a blow lands
//  - an eye over an enemy that is noticing you, red once it attacks
//  - arcs round the screen centre for where a hit came from, arrows at the edge for unseen enemies
//  - picture bubbles over the hero (tired, cold, no arrows...)
//  - a marker on the current goal, and wisps of light that drift toward it
import * as THREE from 'three';

const TAU = Math.PI * 2, RINGS = 5, SEGS = 28;

const VERT = `attribute vec2 uvr; varying vec2 vU; void main(){ vU = uvr; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
// vU.x: 0 at the attacker's end (or the centre) to 1 at the far edge; vU.y: 0 in the middle to 1 at a side edge
const FRAG = `uniform float k, a; uniform vec3 col; varying vec2 vU;
	void main(){
		float edge = max(smoothstep(0.9, 0.97, vU.x), smoothstep(0.86, 0.96, vU.y));
		float fill = step(vU.x, k) * 0.22, front = smoothstep(0.1, 0.0, abs(vU.x - k)) * 0.3;
		gl_FragColor = vec4(col, clamp(0.08 + fill + front + edge * 0.6, 0.0, 0.85) * a);
	}`;

class Danger {
	constructor(scene) {
		const n = (RINGS + 1) * (SEGS + 1), idx = [];
		for (let r = 0; r < RINGS; r++) for (let s = 0; s < SEGS; s++) { const i = r * (SEGS + 1) + s, j = i + SEGS + 1; idx.push(i, j, i + 1, i + 1, j, j + 1); }
		this.pos = new Float32Array(n * 3); this.uv = new Float32Array(n * 2);
		const g = new THREE.BufferGeometry(); g.setIndex(idx);
		g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('uvr', new THREE.BufferAttribute(this.uv, 2));
		// no depth test, or the grass would hide it; it blends in the opaque pass, after the ground (0) and before characters (2), which then draw over it
		const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { k: { value: 0 }, a: { value: 1 }, col: { value: new THREE.Color() } }, transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
		this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 1; scene.add(this.mesh);
	}
	// s: { x, z, yaw, r, half } for a circle or wedge, or { x, z, yaw, len, w } for a lane
	show(s, k, color, alpha, getHeight, baseY) {
		let v = 0; const sin = Math.sin(s.yaw || 0), cos = Math.cos(s.yaw || 0);
		for (let r = 0; r <= RINGS; r++) for (let q = 0; q <= SEGS; q++, v++) {
			const t = r / RINGS, u = q / SEGS; let x, z, side;
			if (s.len) { const o = (u * 2 - 1) * s.w, d = t * s.len; x = s.x + sin * d + cos * o; z = s.z + cos * d - sin * o; side = Math.abs(u * 2 - 1); }
			else { const half = s.half ?? Math.PI, a = (s.yaw || 0) + (u * 2 - 1) * half; x = s.x + Math.sin(a) * t * s.r; z = s.z + Math.cos(a) * t * s.r; side = half < 3.1 ? Math.abs(u * 2 - 1) : 0; }
			this.pos[v * 3] = x; this.pos[v * 3 + 1] = Math.max(getHeight(x, z), baseY) + 0.08; this.pos[v * 3 + 2] = z;
			this.uv[v * 2] = t; this.uv[v * 2 + 1] = side;
		}
		const g = this.mesh.geometry; g.attributes.position.needsUpdate = g.attributes.uvr.needsUpdate = true;
		const U = this.mesh.material.uniforms; U.k.value = k; U.a.value = alpha; U.col.value.setHex(color); this.mesh.visible = true;
	}
}

// how long each attack warns for, and where it will land. Returns null when nothing is coming.
function dangerOf(e, P, strike) {
	const p = e.root.position, s = e.T.scale || 1, f = { x: Math.sin(e.yaw), z: Math.cos(e.yaw) }, a = e.action;
	const ahead = (d, r) => ({ x: p.x + f.x * d, z: p.z + f.z * d, r });
	const toP = Math.atan2(P.pos.x - p.x, P.pos.z - p.z);
	if (e.T.proc === 'warden') {
		if (a === 'slam') return ahead(5.2, 4);
		if (a === 'sweep') return { x: p.x, z: p.z, yaw: e.yaw, r: 9.5, half: 1.9 };
		if (a === 'roots') return { x: p.x + f.x * 4.5, z: p.z + f.z * 4.5, yaw: toP, len: 20, w: 1.3 };
		return null;
	}
	if (a === 'lash') return { x: p.x, z: p.z, r: 3.6 };
	if (a === 'draw') return { x: p.x, z: p.z, yaw: toP, len: Math.hypot(P.pos.x - p.x, P.pos.z - p.z) + 1, w: 0.22 };
	if (a !== 'windup' && !(a === 'slam' && !e.hitDone)) return null;
	if (e.T.fly) return { x: p.x, z: p.z, yaw: toP, len: 11, w: 0.9 };
	if (e.held && e.held.style !== 'bow') {
		if (e.type === 'bruiser' && e.held.style === 'slam') return ahead(1.7 * s, 1.9);
		const S = strike[e.held.style]; if (!S) return null;
		if (e.held.style === 'swing') return { x: p.x, z: p.z, yaw: e.yaw, r: (S.reach + S.r) * s, half: 1.67 };
		return ahead(S.reach * s, S.r * s);
	}
	return { x: p.x, z: p.z, yaw: toP, len: 6.3, w: 0.8 };
}

const CSS = `
#cues { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
#cues > * { position: absolute; left: 0; top: 0; will-change: transform, opacity; }
#cues .arc { left: 50%; top: 50%; width: 260px; height: 260px; margin: -130px; border-radius: 50%; opacity: 0; border: 9px solid transparent; border-top-color: #ff4a35; filter: drop-shadow(0 0 6px #f20); clip-path: polygon(50% 50%, 22% 0, 78% 0); }
#cues .threat { width: 30px; height: 30px; margin: -15px; opacity: 0; }
#cues .eye { width: 48px; height: 48px; margin: -24px; opacity: 0; filter: drop-shadow(0 1px 3px #000); }
#cues .goal { width: 26px; height: 26px; margin: -13px; opacity: 0; filter: drop-shadow(0 0 5px #000a); }
#cues .bub { display: flex; align-items: center; justify-content: center; gap: 1px; min-width: 30px; height: 30px; margin: -15px; padding: 0 5px; border-radius: 17px; background: #fff8e8ee; border: 2px solid #3a2c1c; font-size: 17px; opacity: 0; box-shadow: 0 2px 8px #0007; transition: opacity .2s; }
#cues .bub.bad { border-color: #d8392b; background: #ffe3dcee; }
#cues .bub .no { position: relative; } #cues .bub .no::after { content: ''; position: absolute; left: -2px; right: -2px; top: 48%; height: 3px; background: #d8392b; transform: rotate(-40deg); border-radius: 2px; }
#eq-w.worn { animation: cueworn .5s infinite alternate; } @keyframes cueworn { to { border-color: #ff4a35; box-shadow: 0 0 14px #ff4a35; } }
`;
const svg = (s) => `<svg viewBox="-16 -16 32 32" width="100%" height="100%">${s}</svg>`;

export class Cues {
	constructor(o) {
		Object.assign(this, o); // scene, camera, particles, getHeight, strike
		const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
		this.el = document.createElement('div'); this.el.id = 'cues'; o.hud.prepend(this.el);
		const mk = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; this.el.appendChild(d); return d; };
		this.dangers = Array.from({ length: 10 }, () => new Danger(o.scene));
		this.arcs = Array.from({ length: 4 }, () => ({ el: mk('arc'), t: 0, x: 0, z: 0 })); this.arcI = 0;
		this.threats = Array.from({ length: 6 }, () => mk('threat', svg('<path d="M14 0L-8-11L-3 0L-8 11Z" fill="#ff5a3c" stroke="#2a0805" stroke-width="2"/>')));
		this.eyes = Array.from({ length: 8 }, () => mk('eye', svg('<path class="l" d="M-14 0Q0-13 14 0Q0 13-14 0Z" fill="#1b1512d0" stroke-width="2.5"/><circle class="p" r="5"/>')));
		this.goal = mk('goal', svg('<path d="M0-12L9 0L0 12L-9 0Z" fill="#ffd76a" stroke="#4a3208" stroke-width="2.5"/>'));
		this.bub = mk('bub'); this.bubT = 0; this.last = {}; this.trail = null; this.trailT = 2;
		this.v = new THREE.Vector3();
	}
	// a hit came from here
	hurt(x, z) { const a = this.arcs[this.arcI++ % this.arcs.length]; a.t = 1; a.x = x; a.z = z; }
	// a picture over the hero's head; the same one waits `gap` seconds before it shows again
	bubble(icon, bad = false, gap = 1.5) {
		const now = performance.now(); if (now - (this.last[icon] || -1e9) < gap * 1000) return; this.last[icon] = now;
		this.bub.innerHTML = icon; this.bub.classList.toggle('bad', bad); this.bubT = 1.8;
	}
	project(x, y, z) {
		const v = this.v.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse), behind = v.z > 0; v.applyMatrix4(this.camera.projectionMatrix);
		return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, behind };
	}
	// screen angle (0 = right, clockwise) from the hero to a point, as the camera sees it from above
	angle(P, x, z) {
		const d = this.camera.getWorldDirection(this.v), dx = x - P.pos.x, dz = z - P.pos.z;
		return Math.atan2(-(dx * d.x + dz * d.z), -dx * d.z + dz * d.x);
	}
	place(el, x, y, op, rot = 0, sc = 1) { el.style.opacity = op; if (op > 0) el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${rot.toFixed(3)}rad) scale(${sc.toFixed(2)})`; }
	hide() { for (const d of this.dangers) d.mesh.visible = false; this.el.style.display = 'none'; }
	// goal: { x, y, z } or null
	update(dt, clock, P, enemies, goal) {
		if (P.dead) return this.hide();
		this.el.style.display = '';
		this.camera.updateMatrixWorld();
		const onTop = (root) => root.traverse(o => { if (o.isMesh) o.renderOrder = Math.max(o.renderOrder, 2); });
		if ((this.orderT = (this.orderT || 0) - dt) <= 0) { this.orderT = 1; onTop(P.root); for (const e of enemies) if (!e.removed && e.root.visible && Math.hypot(e.root.position.x - P.pos.x, e.root.position.z - P.pos.z) < 40) onTop(e.root); }
		const W = innerWidth, H = innerHeight; let di = 0, ti = 0, ei = 0, fight = false;
		for (const e of enemies) {
			if (e.dead || e.hidden || e.removed) { e._cueA = null; continue; }
			const p = e.root.position, dist = Math.hypot(p.x - P.pos.x, p.z - P.pos.z);
			if (dist > 50) { e._cueOn = e.aggro; continue; }
			if (e.aggro) fight = true;
			// danger shapes
			const s = e.aggro && !(e.stagger > 0) && !(e.frozenT > 0) ? dangerOf(e, P, this.strike) : null;
			if (s) {
				const follow = e.action === 'slam' && e._cueA === 'windup'; // the swing after a wind-up stays full
				if (e.action !== e._cueA && !follow) { e._cueA = e.action; e._cueT = Math.max(0.05, e.t); }
				const k = follow ? 1 : THREE.MathUtils.clamp(1 - e.t / e._cueT, 0, 1);
				if (di < this.dangers.length) this.dangers[di++].show(s, k, k > 0.75 ? 0xff2a12 : 0xff8a2a, 0.55 + 0.35 * k, this.getHeight, P.pos.y > -1 ? -0.1 : -50);
			} else e._cueA = null;
			// the eye: amber while it notices you, red for a moment when it attacks
			if (e.aggro && !e._cueOn) e._cueFlash = 1.4;
			e._cueOn = e.aggro; if (e._cueFlash > 0) e._cueFlash -= dt;
			const near = e.aggro || e.dormant || e.lurk ? 0 : THREE.MathUtils.clamp((e.T.aggro * 1.7 - dist) / (e.T.aggro * 0.7), 0, 1);
			const tall = e.T.height * (e.T.scale || 1), q = this.project(p.x, e.y + tall + 0.9, p.z), mid = this.project(p.x, e.y + tall * 0.5, p.z), on = !mid.behind && mid.x > 0 && mid.x < W && mid.y > 0 && mid.y < H;
			if (on && ei < this.eyes.length && (e._cueFlash > 0 || near > 0.05)) {
				const el = this.eyes[ei++], red = e._cueFlash > 0, c = red ? '#ff3a28' : '#ffc23c', open = red ? 1 : 0.35 + near * 0.65;
				el.style.setProperty('--c', c); const l = el.querySelector('.l'), pu = el.querySelector('.p');
				l.setAttribute('stroke', c); l.setAttribute('transform', `scale(1 ${open.toFixed(2)})`); pu.setAttribute('fill', c); pu.setAttribute('r', (5 * open).toFixed(1));
				this.place(el, q.x, Math.max(30, q.y - 26), red ? Math.min(1, e._cueFlash * 2) : 0.7 + near * 0.3, 0, red ? 1 + Math.max(0, e._cueFlash - 1) * 1.5 : 1);
			}
			// arrows at the screen edge for attackers you can't see
			if (e.aggro && !on && dist < 35 && ti < this.threats.length) {
				const a = this.angle(P, p.x, p.z), hot = !!s;
				this.place(this.threats[ti++], W / 2 + Math.cos(a) * W * 0.4, H / 2 + Math.sin(a) * H * 0.38, hot ? 1 : 0.65 - dist / 100, a, hot ? 1.35 + Math.sin(clock * 22) * 0.25 : 0.9);
			}
		}
		for (; di < this.dangers.length; di++) this.dangers[di].mesh.visible = false;
		for (; ti < this.threats.length; ti++) this.threats[ti].style.opacity = 0;
		for (; ei < this.eyes.length; ei++) this.eyes[ei].style.opacity = 0;
		for (const a of this.arcs) { if (a.t <= 0) continue; a.t -= dt * 0.9; a.el.style.opacity = Math.max(0, a.t); a.el.style.transform = `rotate(${(this.angle(P, a.x, a.z) + Math.PI / 2).toFixed(3)}rad)`; }
		// the bubble
		if (this.bubT > 0) {
			this.bubT -= dt; const q = this.project(P.pos.x, P.pos.y + (P.mounted ? 2.9 : 1.75), P.pos.z);
			this.place(this.bub, q.x - 4, q.y - 14, Math.min(1, Math.max(0, this.bubT) * 3), 0, 1 + Math.max(0, this.bubT - 1.6) * 1.5);
		} else this.bub.style.opacity = 0;
		// the goal
		const gd = goal ? Math.hypot(goal.x - P.pos.x, goal.z - P.pos.z) : 0;
		if (goal && gd > 5 && !P.cave) {
			const q = this.project(goal.x, goal.y + 2.6, goal.z), m = 46;
			if (q.behind || q.x < m || q.x > W - 300 || q.y < m || q.y > H - m) { const a = this.angle(P, goal.x, goal.z); q.x = W / 2 + Math.cos(a) * W * 0.34; q.y = H / 2 + Math.sin(a) * H * 0.36; }
			this.place(this.goal, q.x, q.y + Math.sin(clock * 3) * 4, fight ? 0.35 : 0.9, 0, gd > 120 ? 0.75 : 1);
		} else this.goal.style.opacity = 0;
		// wisps that leave the hero and drift toward the goal
		if (this.trail) {
			const t = this.trail; t.d += dt * 9;
			for (let i = 0; i < 2; i++) { const d = t.d - i * 0.15, x = t.x + t.dx * d - t.dz * Math.sin(d * 0.9) * 0.4, z = t.z + t.dz * d + t.dx * Math.sin(d * 0.9) * 0.4; this.particles.emit({ x, y: this.getHeight(x, z) + 0.9 + Math.sin(d) * 0.2, z }, { count: 1, color: 0xffd76a, speed: 0.15, up: 0.15, life: 0.9, size: 0.3 }); }
			if (t.d > t.len) this.trail = null;
		} else if (goal && gd > 9 && !fight && !P.cave && !P.gliding && (this.trailT -= dt) <= 0) {
			this.trailT = 5; this.trail = { x: P.pos.x, z: P.pos.z, dx: (goal.x - P.pos.x) / gd, dz: (goal.z - P.pos.z) / gd, d: 1, len: Math.min(14, gd - 1) };
		}
	}
}
