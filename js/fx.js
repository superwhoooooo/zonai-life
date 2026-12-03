// Particles and floating combat text. (Sound lives in audio.js.)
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
