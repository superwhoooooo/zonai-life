// Emberfall Isle — original monsters, built from three.js primitives and posed in code (no skeletons, no glTF).
//   warden   : Grovemaw, the Mossbound Warden: a stone-and-root giant that sleeps as a mossy hill and rises out of the ground.
//   rotling  : a hunched, big-jawed ghoul that claws its way out of the earth at night and hunts in packs.
//   gravemaw : a stone-armoured octopus that lurks in the shallows and spits boulders from a lamprey funnel of teeth.
//   duskwing : a bat with ember eyes that circles overhead and dives at you.
// Each maker returns the same shape as makeCharacter() in game.js ({ root, pivot, model, anim, mats, meshes, ... }),
// and anim is a ProcAnim: play(name) picks the gait, update(dt) runs the creature's pose function, which also reads
// the enemy's current action (rig.e.action / rig.e.t) so attacks are posed by the same code that times them.
import * as THREE from 'three';
import { rim } from './look.js';

const TAU = Math.PI * 2;
const lerp = THREE.MathUtils.lerp;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };

class ProcAnim {
	constructor(pose) { this.pose = pose; this.name = 'idle'; this.ts = 1; this.cur = { time: 0 }; this.e = null; this.w = {}; }
	play(name, { ts = 1 } = {}) { this.name = name; this.ts = ts; return this.cur; }
	get(name) { return name; }
	dur() { return 1; }
	// smoothed 0..1 weight for a state, so poses blend instead of snapping
	weight(key, on, k, dt) { const v = this.w[key] = damp(this.w[key] ?? 0, on ? 1 : 0, k, dt); return v; }
	update(dt) { this.cur.time += dt * Math.abs(this.ts); this.pose(this, Math.min(dt, 0.1)); }
}

// ---- shared helpers
function hash3(x, y, z, s) { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453; return v - Math.floor(v); }
const geoCache = new Map();
function cached(key, make) { let g = geoCache.get(key); if (!g) geoCache.set(key, g = make()); return g; }
// a lumpy boulder: an icosahedron whose corners are pushed in or out (shared corners move together, so no cracks)
export function rockGeo(r = 1, detail = 1, jag = 0.22, seed = 0) {
	return cached(`rock${r}|${detail}|${jag}|${seed}`, () => {
		const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position;
		for (let i = 0; i < p.count; i++) {
			const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
			const k = r * (1 + (hash3(Math.round(x * 997), Math.round(y * 997), Math.round(z * 997), seed) - 0.5) * 2 * jag);
			p.setXYZ(i, x * k, y * k, z * k);
		}
		g.computeVertexNormals();
		return g;
	});
}
function kit() {
	const mats = [], meshes = [];
	const M = (color, o = {}) => { const m = rim(new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, flatShading: true, ...o })); mats.push(m); return m; };
	const add = (parent, geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => {
		const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz);
		o.castShadow = true; parent.add(o); meshes.push(o); return o;
	};
	const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
	return { mats, meshes, M, add, grp };
}
function finish(scene, key, model, pose, mats, meshes, parts) {
	const pivot = new THREE.Group(); pivot.add(model);
	const root = new THREE.Group(); root.add(pivot);
	scene.add(root);
	const anim = new ProcAnim(pose);
	return { key, root, pivot, model, anim, mats, meshes, shadow: true, animAcc: 0, parts, proc: true };
}
// a tapered limb from the origin along +Z (len long), for chains of segments
function limbGeo(r0, r1, len, radial = 8) {
	return cached(`limb${r0}|${r1}|${len}|${radial}`, () => new THREE.CylinderGeometry(r1, r0, len, radial, 1).rotateX(Math.PI / 2).translate(0, 0, len / 2));
}
// a root or vine along a list of points
function tube(points, r, radial = 6) {
	const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
	return new THREE.TubeGeometry(curve, Math.max(8, points.length * 6), r, radial, false);
}

// ============================================================== Grovemaw, the Mossbound Warden
// About 8 m tall. A boulder body under a cap of moss and autumn saplings, roots knotted round it, a low brow with
// two deep amber eyes, and arms that are chains of boulders bound by roots. Its heart-stone glows through a crack
// in its back and chest; when its fists are stuck in the ground after a slam, the heart-stone flares and is open to blows.
// palettes: Grovemaw's own, the four biome colossi, and Warlord Vex (an ember-scorched giant)
const WARDEN_PAL = {
	grove: { stone: 0x6f6a5f, dark: 0x4d4943, moss: 0x4d6a26, mossL: 0x6f8b33, root: 0x4a3322, glow: 0xffb347, glowE: 0xff8a1a, leaves: [0xd9792b, 0xb5452a, 0x7f9a35], drape: 0x3c5320 },
	snow: { stone: 0x9aa6b2, dark: 0x6c7682, moss: 0xe6eef5, mossL: 0xffffff, root: 0x4a4a52, glow: 0x9fe6ff, glowE: 0x4fc8ff, leaves: [0xdfe8f0, 0xb8c8d8, 0x7f9aa5], drape: 0xc8d6e0 },
	desert: { stone: 0xc8956a, dark: 0x9a6a48, moss: 0xd9b27a, mossL: 0xe8c88e, root: 0x6a4a2a, glow: 0xffd23f, glowE: 0xffb000, leaves: [0x6a9a4a, 0x5a8a3a, 0xff5f8a], drape: 0x8a6a3a },
	swamp: { stone: 0x5a5a48, dark: 0x3e3e30, moss: 0x3e5a22, mossL: 0x587a2e, root: 0x3a2e20, glow: 0x8cff6a, glowE: 0x5aff3a, leaves: [0x4a6a2a, 0x6a7a2a, 0x2e4a1a], drape: 0x2e4018 },
	ash: { stone: 0x3a3230, dark: 0x241e1e, moss: 0x5a3a2a, mossL: 0x7a4a2a, root: 0x1e1614, glow: 0xff5a1a, glowE: 0xff3a00, leaves: [0x2a2020, 0x5a2a1a, 0xff6a2a], drape: 0x2a1a14 },
	ember: { stone: 0x2e2828, dark: 0x1a1616, moss: 0x4a2418, mossL: 0x6a2e1a, root: 0x1a1210, glow: 0xff4a1a, glowE: 0xff2a00, leaves: [0x8a1a10, 0xd9441a, 0x3a1410], drape: 0x2a1410 },
};
export function makeWarden(scene, opts = {}) {
	const { mats, meshes, M, add, grp } = kit(), P = WARDEN_PAL[opts.pal] || WARDEN_PAL.grove;
	const stone = M(P.stone), stoneDark = M(P.dark), moss = M(P.moss, { roughness: 1 }), mossLight = M(P.mossL, { roughness: 1 });
	const root = M(P.root), glow = M(P.glow, { emissive: P.glowE, emissiveIntensity: 2.2, roughness: 0.4 });
	const leafA = M(P.leaves[0]), leafB = M(P.leaves[1]), leafC = M(P.leaves[2]), drape = M(P.drape, { roughness: 1, flatShading: false });
	const model = new THREE.Group();
	const hips = grp(model, 0, 2.3, 0);
	add(hips, rockGeo(1.3, 1, 0.2, 1), stoneDark, 0, 0, 0, 1.4, 0.8, 1.0);
	const legs = [];
	for (const s of [-1, 1]) {
		const leg = grp(hips, s * 1.25, -0.15, 0);
		add(leg, rockGeo(0.78, 1, 0.22, 2 + s), stone, 0, -0.6, 0, 1, 1.1, 1);
		const foot = grp(leg, 0, -1.55, 0.15);
		add(foot, rockGeo(0.85, 1, 0.25, 4 + s), stoneDark, 0, 0, 0.15, 1.05, 0.62, 1.35);
		add(foot, rockGeo(0.32, 0, 0.3, 6 + s), stone, 0.35 * s, -0.12, 1.05, 1, 0.7, 1);
		add(foot, rockGeo(0.3, 0, 0.3, 7 + s), stone, -0.25 * s, -0.12, 1.1, 1, 0.7, 1);
		legs.push(leg);
	}
	const torso = grp(hips, 0, 0.6, 0);
	add(torso, rockGeo(2.3, 1, 0.17, 10), stone, 0, 2.2, -0.2, 1.25, 1.05, 1.0);
	add(torso, rockGeo(1.4, 1, 0.2, 11), stoneDark, 0, 0.95, 0.55, 1.2, 0.85, 1);
	add(torso, rockGeo(2.36, 1, 0.14, 12), moss, 0, 3.25, -0.4, 1.3, 0.55, 1.08);
	add(torso, rockGeo(1.5, 1, 0.2, 13), mossLight, 0.4, 3.75, -0.7, 1.2, 0.45, 1.0);
	// boulders slung on its back: the ones it tears off and throws
	const backRocks = [];
	for (let i = 0; i < 5; i++) { const a = -0.9 + i * 0.45; backRocks.push(add(torso, rockGeo(0.7 + (i % 2) * 0.2, 0, 0.3, 20 + i), i % 2 ? stoneDark : stone, Math.sin(a) * 2.2, 1.6 + (i % 3) * 0.75, -2.15 + Math.abs(a) * 0.3)); }
	// the heart-stone, in a crack between the back boulders, and its glow seeping through cracks in the chest
	const heart = grp(torso, 0, 2.5, -2.45);
	add(heart, rockGeo(0.75, 0, 0.1, 30), stoneDark, 0, 0, 0.25, 1.2, 1.2, 0.6);
	for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; const c = add(heart, cached('oct1', () => new THREE.OctahedronGeometry(0.32, 0)), glow, Math.cos(a) * 0.3, Math.sin(a) * 0.3, -0.25, 0.8, 1.6, 0.8); c.rotation.set(Math.sin(a) * 0.6, a, Math.cos(a) * 0.6); }
	add(heart, cached('oct2', () => new THREE.OctahedronGeometry(0.42, 0)), glow, 0, 0, -0.35, 1, 1.4, 1);
	for (const [x, y, rz, l] of [[-0.5, 2.0, 0.7, 1.4], [0.35, 1.6, -0.5, 1.2], [0.1, 2.5, 0.2, 0.9], [0.8, 1.2, 1.1, 0.8]]) {
		const c = add(torso, cached('crack', () => new THREE.BoxGeometry(0.11, 1, 0.12)), glow, x, y, 2.12, 1, l, 1); c.rotation.z = rz; c.rotation.x = -0.25;
	}
	// roots knotted round the body
	for (let k = 0; k < 5; k++) {
		const pts = [], a0 = -2.4 + k * 1.1, a1 = a0 + 1.9 + (k % 2) * 0.6, y0 = 3.4 - (k % 3) * 0.2, y1 = 0.6 + (k % 2) * 0.5;
		for (let i = 0; i <= 6; i++) {
			const t = i / 6, a = lerp(a0, a1, t), y = lerp(y0, y1, t), c = Math.sqrt(Math.max(0.05, 1 - ((y - 2.2) / 2.5) ** 2));
			pts.push([Math.sin(a) * 2.95 * c, y, -0.2 + Math.cos(a) * 2.4 * c]);
		}
		add(torso, tube(pts, 0.12 + (k % 2) * 0.05), root);
	}
	// saplings and ferns growing from its moss
	for (const [x, z, h, m1, m2] of [[-1.1, -0.6, 1.9, leafA, leafB], [0.9, -1.2, 2.4, leafB, leafA], [0.1, 0.4, 1.4, leafC, leafA], [1.7, 0.1, 1.1, leafA, leafC]]) {
		const y = 4.15 - Math.hypot(x, z) * 0.25, tr = grp(torso, x, y, z);
		add(tr, cached('trunk', () => new THREE.CylinderGeometry(0.06, 0.11, 1, 5).translate(0, 0.5, 0)), root, 0, 0, 0, 1, h * 0.6, 1);
		add(tr, cached('crownA', () => new THREE.IcosahedronGeometry(0.55, 0)), m1, 0, h * 0.62, 0, 1, 0.9, 1);
		add(tr, cached('crownB', () => new THREE.IcosahedronGeometry(0.42, 0)), m2, 0.15, h * 0.88, -0.1, 1, 0.9, 1);
		tr.rotation.set((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4);
	}
	for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; add(torso, cached('fern', () => new THREE.ConeGeometry(0.16, 0.6, 4)), i % 2 ? mossLight : leafC, Math.cos(a) * 1.9, 3.75 + Math.sin(i * 3.1) * 0.2, -0.4 + Math.sin(a) * 1.4).rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5); }
	// moss hanging from the rim of the cap; the pose sways them
	const drapes = [];
	for (let i = 0; i < 12; i++) {
		const a = -1.25 + i / 11 * 2.5 + (i % 2) * 0.08, g = grp(torso, Math.sin(a) * 2.75, 2.95, -0.4 + Math.cos(a) * 2.35);
		add(g, cached('drape', () => new THREE.CylinderGeometry(0.07, 0.015, 1, 5).translate(0, -0.5, 0)), drape, 0, 0, 0, 1, 0.8 + (i * 7 % 5) * 0.25, 1);
		drapes.push(g);
	}
	// the head: low and forward, a brow like an overhanging ledge, two deep glowing eyes, a jaw of stone teeth
	const head = grp(torso, 0, 2.85, 1.95);
	add(head, rockGeo(0.85, 1, 0.18, 40), stone, 0, 0, 0, 1.25, 0.9, 1.1);
	add(head, rockGeo(0.7, 0, 0.25, 41), stoneDark, 0, 0.42, 0.42, 1.55, 0.45, 0.85);
	add(head, rockGeo(0.55, 0, 0.2, 42), moss, 0, 0.68, 0.1, 1.5, 0.4, 1.2);
	for (const s of [-1, 1]) {
		add(head, cached('socket', () => new THREE.SphereGeometry(0.22, 10, 8)), stoneDark, s * 0.4, 0.14, 0.72, 1, 0.75, 0.6);
		add(head, cached('weye', () => new THREE.SphereGeometry(0.14, 10, 8)), glow, s * 0.4, 0.14, 0.82, 1, 0.7, 0.7);
	}
	const jaw = grp(head, 0, -0.35, 0.15);
	add(jaw, rockGeo(0.75, 0, 0.2, 43), stoneDark, 0, -0.18, 0.35, 1.25, 0.45, 1.05);
	for (let i = 0; i < 7; i++) {
		const x = (i - 3) * 0.2, z = 1.02 - Math.abs(i - 3) * 0.06;
		add(jaw, cached('wtooth', () => new THREE.ConeGeometry(0.07, 0.3, 4)), stone, x, 0.12, z);
		add(head, cached('wtooth', () => new THREE.ConeGeometry(0.07, 0.3, 4)), stone, x + 0.1, -0.28, z + 0.05).rotation.x = Math.PI;
	}
	// arms: shoulder boulder, upper arm, elbow, forearm, a huge fist; roots bind each joint
	const arms = [];
	for (const s of [-1, 1]) {
		add(torso, rockGeo(1.15, 1, 0.22, 50 + s), stone, s * 2.65, 3.05, -0.15, 1, 0.9, 1);
		add(torso, rockGeo(1.0, 0, 0.2, 52 + s), moss, s * 2.7, 3.6, -0.25, 1.05, 0.4, 1.05);
		const arm = grp(torso, s * 3.0, 2.8, 0.05);
		add(arm, rockGeo(0.82, 1, 0.22, 54 + s), stoneDark, s * 0.1, -1.1, 0, 0.95, 1.3, 0.95);
		add(arm, tube([[s * -0.3, 0.4, 0.3], [s * 0.6, -0.4, 0.4], [s * 0.4, -1.4, 0.55], [s * -0.1, -2.3, 0.3]], 0.11), root);
		add(arm, tube([[s * 0.3, 0.3, -0.4], [s * -0.5, -0.8, -0.5], [s * -0.2, -2.0, -0.4]], 0.09), root);
		const elbow = grp(arm, s * 0.1, -2.2, 0);
		add(elbow, rockGeo(0.88, 1, 0.22, 56 + s), stone, 0, -1.0, 0.1, 1.0, 1.3, 1.0);
		add(elbow, tube([[0, 0.3, 0.45], [s * 0.55, -0.9, 0.5], [s * 0.2, -2.0, 0.6]], 0.1), root);
		const fist = grp(elbow, 0, -2.1, 0.15);
		add(fist, rockGeo(1.15, 1, 0.26, 58 + s), stoneDark, 0, -0.35, 0.1, 1.05, 0.95, 1.1);
		for (let i = 0; i < 3; i++) add(fist, rockGeo(0.36, 0, 0.3, 60 + i + s * 3), stone, (i - 1) * 0.55, -0.55, 1.0, 1, 0.9, 0.8);
		add(fist, rockGeo(0.7, 0, 0.2, 64 + s), moss, 0, 0.35, -0.1, 1.2, 0.4, 1.2);
		const held = add(fist, rockGeo(0.95, 0, 0.3, 66 + s), stone, 0, -0.4, 1.4); held.visible = false;
		arms.push({ arm, elbow, fist, held, s });
	}
	const parts = { hips, legs, torso, head, jaw, arms, drapes, heart, backRocks, glow };
	return finish(scene, 'warden', model, poseWarden, mats, meshes, parts);
}
function poseWarden(rig, dt) {
	const { hips, legs, torso, head, jaw, arms, drapes, glow } = rig.e ? rig.e.parts : {};
	if (!hips) return;
	const e = rig.e, t = rig.cur.time, a = e.action, at = e.t || 0;
	const walk = rig.weight('walk', rig.name === 'walk' || rig.name === 'run', 4, dt);
	const ph = t * 3.0 * (rig.name === 'run' ? 1.5 : 1);
	// targets, then damped (fast while striking)
	let tLean = Math.sin(t * 0.9) * 0.03, tTwist = 0, tHead = Math.sin(t * 0.7) * 0.05, tJaw = 0.05, k = 5;
	const A = [{ x: -0.1, z: 0.12 }, { x: -0.1, z: 0.12 }];
	A[0].x += Math.sin(ph) * 0.3 * walk; A[1].x -= Math.sin(ph) * 0.3 * walk;
	let heartK = 0.6 + Math.sin(t * 2.4) * 0.15;
	if (a === 'emerge') { tLean = 0.5 * (1 - e.emergeK); tHead = -0.3 * e.emergeK; tJaw = 0.4 * e.emergeK; A[0].x = A[1].x = -0.7; A[0].z = A[1].z = 0.9; k = 3; }
	else if (a === 'roar' || a === 'rage') { tLean = -0.18; tHead = -0.55; tJaw = 0.75 + Math.sin(t * 40) * 0.05; A[0].x = A[1].x = -1.1; A[0].z = A[1].z = 1.0; heartK = 1.4; }
	else if (a === 'slam') { if (at > 0.3) { A[0].x = A[1].x = -2.9; A[0].z = A[1].z = 0.25; tLean = -0.2; tHead = -0.3; tJaw = 0.4; k = 4; } else { A[0].x = A[1].x = -1.15; A[0].z = A[1].z = 0.2; tLean = 0.5; k = 26; } }
	else if (a === 'stuck') { A[0].x = A[1].x = -1.05 + Math.sin(t * 9) * 0.04; A[0].z = A[1].z = 0.22; tLean = 0.55 + Math.sin(t * 7) * 0.02; tHead = 0.2; tJaw = 0.3; heartK = 2.4 + Math.sin(t * 12) * 0.5; k = 10; }
	else if (a === 'sweep') { const R = A[1]; if (at > 0.45) { tTwist = 0.9; R.x = -0.6; R.z = 1.3; k = 5; } else { tTwist = -1.0; R.x = -0.9; R.z = 1.2; k = 16; } }
	else if (a === 'hurl') { const R = A[1]; if (at > 0.35) { R.x = -3.1; R.z = 0.4; tTwist = 0.35; tLean = -0.12; k = 6; } else { R.x = -1.1; R.z = 0.3; tTwist = -0.3; tLean = 0.2; k = 22; } }
	else if (a === 'roots') { if (at > 0.5) { A[0].x = A[1].x = -2.4; A[0].z = A[1].z = 0.5; tLean = -0.1; k = 5; } else { A[0].x = A[1].x = -0.95; A[0].z = A[1].z = 0.35; tLean = 0.45; k = 20; } }
	else if (a === 'recover') { k = 3; }
	torso.rotation.x = damp(torso.rotation.x, tLean, k, dt);
	torso.rotation.y = damp(torso.rotation.y, tTwist, k, dt);
	torso.rotation.z = Math.sin(ph) * 0.05 * walk;
	head.rotation.x = damp(head.rotation.x, tHead, 6, dt);
	jaw.rotation.x = damp(jaw.rotation.x, tJaw, 10, dt);
	for (let i = 0; i < 2; i++) {
		const { arm, elbow, s } = arms[i];
		arm.rotation.x = damp(arm.rotation.x, A[i].x, k, dt);
		arm.rotation.z = damp(arm.rotation.z, A[i].z * s, k, dt);
		elbow.rotation.x = damp(elbow.rotation.x, a === 'slam' && at > 0.3 ? -0.5 : -0.25 - walk * 0.1, k, dt);
	}
	legs[0].rotation.x = Math.sin(ph) * 0.35 * walk; legs[1].rotation.x = -Math.sin(ph) * 0.35 * walk;
	hips.position.y = 2.3 - Math.abs(Math.cos(ph)) * 0.12 * walk + Math.sin(t * 0.9) * 0.03;
	for (let i = 0; i < drapes.length; i++) { const d = drapes[i]; d.rotation.x = Math.sin(t * 1.3 + i) * 0.12 - torso.rotation.x * 0.8; d.rotation.z = Math.sin(t * 1.1 + i * 1.7) * 0.1; }
	glow.emissiveIntensity = damp(glow.emissiveIntensity, (e.rage ? 1.5 : 1) * 2.2 * heartK, 6, dt);
	// rising out of the ground: the whole body starts buried, only the mossy back and saplings showing like a hill
	rig.e.model.position.y = -5.5 * (1 - ease(e.emergeK ?? 1));
}

// ============================================================== Rotlings
// About 1.2 m tall: a starved, hunched body with ribs showing, a swollen head that is mostly mouth, pale sunken eyes,
// long arms that drag claws on the ground, digitigrade legs. They scrabble up out of the soil.
export function makeRotling(scene, opts = {}) {
	// a stump-ghoul in the warden's style: faceted bark body, a bone skull with glowing sockets, twig horns, bone claws
	const { mats, meshes, M, add, grp } = kit();
	const bark = M(opts.tier >= 2 ? 0x45404a : 0x4f3d2c), barkDark = M(opts.tier >= 2 ? 0x2c2a33 : 0x30251b), moss = M(0x5d6b2e, { roughness: 1 });
	const bone = M(0xdccfa6, { roughness: 0.75 }), claw = M(0xcfc29a, { roughness: 0.6 });
	const eye = M(0xd8ff5a, { emissive: 0xb8ff2a, emissiveIntensity: 2.6 }), hole = M(0x120a06, { roughness: 1 });
	const R = (seed) => rockGeo(1, 0, 0.22, 100 + seed);
	const seg = (parent, len, r, mat, seed) => add(parent, R(seed), mat, 0, -len / 2, 0, r, len / 2 + r * 0.3, r);
	const cone = (r, h, n = 4) => cached(`rc${r}|${h}|${n}`, () => new THREE.ConeGeometry(r, h, n));
	const model = new THREE.Group();
	const hips = grp(model, 0, 0.6, 0);
	add(hips, R(1), barkDark, 0, 0, 0, 0.2, 0.15, 0.17);
	add(hips, R(2), moss, 0, -0.07, 0.07, 0.2, 0.11, 0.16);
	const legs = [];
	for (const s of [-1, 1]) {
		const leg = grp(hips, s * 0.13, 0, 0);
		const thigh = grp(leg); thigh.rotation.x = -0.75;
		seg(thigh, 0.34, 0.085, bark, 3 + s);
		const knee = grp(thigh, 0, -0.33, 0); knee.rotation.x = 1.45;
		seg(knee, 0.33, 0.065, barkDark, 5 + s);
		const ankle = grp(knee, 0, -0.32, 0); ankle.rotation.x = -0.7;
		add(ankle, R(7 + s), bark, 0, -0.02, 0.05, 0.075, 0.045, 0.12);
		for (let i = 0; i < 3; i++) { const c = add(ankle, cone(0.022, 0.1), claw, (i - 1) * 0.045, -0.04, 0.17); c.rotation.x = Math.PI / 2; }
		legs.push({ leg, thigh, knee, ankle });
	}
	const torso = grp(hips, 0, 0.04, 0); torso.rotation.x = 0.85;
	add(torso, R(10), bark, 0, 0.27, 0, 0.25, 0.3, 0.2);
	add(torso, R(11), barkDark, 0, 0.08, 0.05, 0.19, 0.16, 0.17);
	add(torso, R(12), moss, 0, 0.33, -0.13, 0.22, 0.1, 0.16).rotation.x = -0.4;
	for (let i = 0; i < 4; i++) { const c = add(torso, cone(0.04, 0.18), bone, (i % 2 ? 0.05 : -0.05), 0.14 + i * 0.1, -0.17); c.rotation.x = -Math.PI / 2 - 0.5; }
	for (let i = 0; i < 3; i++) add(torso, cached('rrib2', () => new THREE.BoxGeometry(0.3, 0.025, 0.03)), bone, 0, 0.18 + i * 0.08, 0.17 - i * 0.01, 1 - i * 0.12, 1, 1);
	const neck = grp(torso, 0, 0.52, 0.04); neck.rotation.x = -0.45;
	const head = grp(neck, 0, 0.05, 0.06);
	add(head, R(20), bone, 0, 0.11, 0.1, 0.21, 0.18, 0.22);
	add(head, R(21), bone, 0, 0.18, 0.25, 0.21, 0.06, 0.1);
	for (const s of [-1, 1]) {
		add(head, R(22 + s), hole, s * 0.085, 0.12, 0.27, 0.065, 0.055, 0.04);
		add(head, cached('reye4', () => new THREE.IcosahedronGeometry(0.032, 0)), eye, s * 0.085, 0.12, 0.3);
		const horn = grp(head, s * 0.12, 0.24, 0.02); horn.rotation.set(-0.5, 0, -s * 0.45);
		add(horn, cone(0.03, 0.3), barkDark, 0, 0.15, 0);
		const prong = add(horn, cone(0.018, 0.14), barkDark, s * 0.04, 0.17, 0); prong.rotation.z = -s * 0.9;
	}
	add(head, R(25), hole, 0, 0.0, 0.17, 0.15, 0.05, 0.12);
	for (let i = 0; i < 6; i++) { const x = (i - 2.5) * 0.045; add(head, cone(0.017, 0.07), bone, x, -0.01, 0.29 - Math.abs(i - 2.5) * 0.02).rotation.x = Math.PI; }
	const jaw = grp(head, 0, -0.04, 0.04);
	add(jaw, R(26), bone, 0, -0.03, 0.14, 0.17, 0.06, 0.17);
	for (let i = 0; i < 6; i++) { const x = (i - 2.5) * 0.045; add(jaw, cone(0.017, 0.07), bone, x, 0.03, 0.27 - Math.abs(i - 2.5) * 0.02); }
	const arms = [];
	for (const s of [-1, 1]) {
		const arm = grp(torso, s * 0.23, 0.42, 0); arm.rotation.x = -0.85;
		add(arm, R(30 + s), moss, 0, 0.02, 0, 0.1, 0.07, 0.1);
		seg(arm, 0.34, 0.075, bark, 32 + s);
		const el = grp(arm, 0, -0.37, 0); el.rotation.x = -0.3;
		seg(el, 0.35, 0.062, barkDark, 34 + s);
		const hand = grp(el, 0, -0.38, 0);
		add(hand, R(36 + s), bark, 0, 0, 0.01, 0.07, 0.05, 0.08);
		for (let i = 0; i < 3; i++) add(hand, cached('rclaw2', () => new THREE.ConeGeometry(0.022, 0.2, 4).translate(0, -0.1, 0)), claw, (i - 1) * 0.04, -0.02, 0.04).rotation.x = 0.45;
		arms.push({ arm, el, s, hand });
	}
	// weapons: a bow in the left hand (archers), or a huge spiked bone-and-stone club in the right (bruisers)
	let weapon = null;
	if (opts.weapon === 'bow') {
		const wood = M(0x6b4a2a), string = M(0xe8e0c8, { roughness: 1 }), tip = M(0xdccfa6);
		const bow = grp(arms[0].hand, 0, -0.02, 0.06); bow.rotation.set(0, Math.PI / 2, 0);
		const limb = add(bow, cached('rbow', () => new THREE.TorusGeometry(0.46, 0.028, 4, 12, Math.PI * 0.82).rotateZ(Math.PI / 2 - Math.PI * 0.41)), wood, -0.16, 0, 0);
		for (const k of [-1, 1]) add(bow, cone(0.035, 0.12), tip, -0.16 + Math.cos(k * Math.PI * 0.41) * 0.46, Math.sin(k * Math.PI * 0.41) * 0.46, 0).rotation.z = k * -0.6;
		const str = add(bow, cached('rstr', () => new THREE.BoxGeometry(0.008, 1, 0.008)), string, 0.07, 0, 0, 1, 0.84, 1);
		const arrow = grp(arms[1].hand, 0, -0.04, 0.02); // the nocked arrow, shown while drawing
		add(arrow, cached('rarr', () => new THREE.CylinderGeometry(0.012, 0.012, 0.7, 4).rotateX(Math.PI / 2).translate(0, 0, 0.35)), wood);
		add(arrow, cached('rarh', () => new THREE.ConeGeometry(0.03, 0.09, 4).rotateX(Math.PI / 2).translate(0, 0, 0.74)), tip);
		arrow.visible = false;
		weapon = { kind: 'bow', bow, str, arrow, limb };
	} else if (opts.weapon === 'club') {
		const wood = M(0x4a3322), stoneC = M(0x6f6a5f), band = M(0x2c2622, { metalness: 0.3, roughness: 0.6 });
		const club = grp(arms[1].hand, 0, -0.04, 0.05); club.rotation.x = Math.PI - 0.35;
		add(club, cached('rch', () => new THREE.CylinderGeometry(0.045, 0.06, 0.62, 6).translate(0, 0.25, 0)), wood);
		add(club, rockGeo(1, 1, 0.25, 140), stoneC, 0, 0.78, 0, 0.2, 0.36, 0.2);
		add(club, cached('rcb', () => new THREE.CylinderGeometry(0.2, 0.2, 0.08, 7)), band, 0, 0.55, 0);
		add(club, cached('rcb2', () => new THREE.CylinderGeometry(0.17, 0.17, 0.07, 7)), band, 0, 1.0, 0);
		for (let i = 0; i < 9; i++) { const a = i * 2.39, y = 0.62 + (i % 3) * 0.14; const sp = add(club, cone(0.035, 0.2), bone, Math.cos(a) * 0.18, y, Math.sin(a) * 0.18); sp.rotation.set(Math.sin(a) * 1.4, 0, -Math.cos(a) * 1.4); }
		add(club, cone(0.05, 0.24), bone, 0, 1.18, 0);
		weapon = { kind: 'club', club };
	}
	const parts = { hips, legs, torso, neck, head, jaw, arms, eye, weapon, seed: Math.random() * 100 };
	const c = finish(scene, 'rotling', model, poseRotling, mats, meshes, parts);
	model.scale.setScalar(opts.scale || 1);
	return c;
}
function poseRotling(rig, dt) {
	const e = rig.e; if (!e) return;
	const { hips, legs, torso, neck, head, jaw, arms, seed } = e.parts;
	const t = rig.cur.time, a = e.action;
	const run = rig.name === 'run', moving = rig.name === 'walk' || run;
	const mw = rig.weight('move', moving, 8, dt), crouch = rig.weight('crouch', a === 'windup', 14, dt), leap = rig.weight('leap', a === 'leap', 16, dt);
	const f = (run ? 15 : 9) * Math.sign(rig.ts || 1), ph = t * f;
	const stride = run ? 0.85 : 0.55;
	for (let i = 0; i < 2; i++) {
		const L = legs[i], sg = i ? -1 : 1, sw = Math.sin(ph) * sg;
		L.leg.rotation.x = sw * stride * mw - leap * 0.7;
		L.knee.rotation.x = 1.45 + Math.max(0, -Math.cos(ph) * sg) * 0.6 * mw + crouch * 0.5 + leap * 0.4;
	}
	hips.position.y = 0.6 - crouch * 0.16 + Math.abs(Math.sin(ph)) * 0.04 * mw + Math.sin(t * 2.2) * 0.01;
	torso.rotation.x = 0.85 + crouch * 0.25 + mw * (run ? 0.2 : 0.05) - leap * 0.2 + Math.sin(t * 2.2) * 0.03;
	torso.rotation.z = Math.sin(ph) * 0.08 * mw;
	// twitchy head: a jerk every so often
	const tw = Math.sin(t * 1.7 + seed) > 0.93 ? Math.sin(t * 40) * 0.25 : 0;
	head.rotation.z = Math.sin(t * 0.8 + seed) * 0.15 + tw;
	neck.rotation.x = -0.45 - crouch * 0.25 - leap * 0.2;
	jaw.rotation.x = 0.12 + Math.max(0, Math.sin(t * 3.1 + seed)) * 0.15 + crouch * 0.75 + leap * 0.9;
	const W = e.parts.weapon;
	// archers: stand up, push the bow out, draw the string back to the cheek; the draw is slow and obvious
	const draw = rig.weight('draw', W && W.kind === 'bow' && a === 'draw', 10, dt), pull = W && W.kind === 'bow' && a === 'draw' ? ease(1 - e.t / (e.drawT || 1)) : 0;
	// bruisers: heave the club up over the head, then bring it down
	const lift = rig.weight('lift', W && W.kind === 'club' && a === 'windup', 9, dt), smash = rig.weight('smash', W && W.kind === 'club' && a === 'slam', 22, dt);
	for (let i = 0; i < 2; i++) {
		const A = arms[i], sg = i ? 1 : -1;
		let ax = -0.85 - Math.sin(ph) * sg * 0.7 * mw - crouch * 0.4 * (W ? 0 : 1) - leap * 1.7 + Math.sin(t * 1.9 + i) * 0.05;
		let az = A.s * (0.15 + crouch * 0.35 + leap * 0.3), ex = -0.3 - leap * 0.4 - mw * 0.25;
		if (W && W.kind === 'bow') { // left arm out straight, right arm pulled back
			ax = lerp(ax, i ? -1.75 + pull * 0.35 : -1.95, draw); az = lerp(az, i ? 0.25 : -0.05, draw); ex = lerp(ex, i ? -1.9 * pull - 0.2 : 0, draw);
		}
		if (W && W.kind === 'club' && i === 1) { ax = lerp(lerp(lerp(ax, -0.5, 1 - mw * 0.5), -2.9, lift), -1.25, smash); ex = lerp(lerp(lerp(ex, -1.1, 1 - mw * 0.5), -0.9, lift), -0.15, smash); }
		if (W && W.kind === 'club' && i === 0) { ax = lerp(ax, -1.2, lift * (1 - smash)); }
		A.arm.rotation.x = ax; A.arm.rotation.z = az; A.el.rotation.x = ex;
	}
	if (W && W.kind === 'bow') { W.arrow.visible = a === 'draw'; W.str.position.x = 0.07 + pull * 0.28 * draw; torso.rotation.x = lerp(torso.rotation.x, 0.3, draw); neck.rotation.x = lerp(neck.rotation.x, -0.05, draw); }
	if (W && W.kind === 'club') {
		torso.rotation.x = lerp(lerp(torso.rotation.x, 0.25, lift), 1.0, smash);
		// resting on the shoulder, cocked behind the head in the wind-up, then swung out past the fist into the ground
		W.club.rotation.x = lerp(lerp(Math.PI - 0.35, Math.PI - 0.15, lift), 0.35, smash);
	}
	e.model.position.y = -1.35 * (1 - ease(e.emergeK ?? 1));
	e.model.rotation.x = (1 - (e.emergeK ?? 1)) * 0.6;
}

// ============================================================== Gravemaw
// A sea-thing the size of a cart: a slick, bruise-dark mantle crusted with rock plates and barnacles, a ridge of spines,
// six slit-pupilled ember eyes, a lamprey funnel ringed with three rows of teeth, and eight hooked tentacles.
// It lurks under the shallows with only its spines breaking the water, surfaces to spit boulders, and lashes anything close.
const GRAVEMAW_SCALE = 0.6;
export function makeGravemaw(scene) {
	// a rock-shelled octopus in the warden's style: a mossy boulder shell, a soft faceted face with two big amber eyes,
	// a short spitting funnel and six thick tentacles
	const { mats, meshes, M, add, grp } = kit();
	const shell = M(0x646a70), shellDark = M(0x484c54), moss = M(0x5a7a2e, { roughness: 1 }), mossLight = M(0x7a9a3a, { roughness: 1 });
	const flesh = M(0x7d5c8a), fleshDark = M(0x563f66), sucker = M(0xd8a9b8), pupil = M(0x140c10), boneM = M(0xe6dcc2, { roughness: 0.6 });
	const eye = M(0xffd27a, { emissive: 0xffa833, emissiveIntensity: 1.4, roughness: 0.3 }), throat = M(0x502018, { emissive: 0xff7a33, emissiveIntensity: 0.3, side: THREE.DoubleSide });
	const model = new THREE.Group();
	const body = grp(model);
	add(body, rockGeo(1, 1, 0.1, 85), fleshDark, 0, 0.55, 0, 1.35, 0.45, 1.35);
	const face = grp(body, 0, 1.2, 0.5);
	add(face, rockGeo(1, 1, 0.08, 84), flesh, 0, 0, 0, 1.05, 0.78, 0.85);
	const mantle = grp(body, 0, 1.8, -0.3); // the shell
	add(mantle, rockGeo(1, 1, 0.16, 80), shell, 0, 0, 0, 1.35, 1.2, 1.4);
	add(mantle, rockGeo(1, 1, 0.14, 81), moss, 0, 0.55, -0.1, 1.28, 0.55, 1.32);
	add(mantle, rockGeo(0.7, 0, 0.2, 82), mossLight, 0.35, 0.95, -0.3, 1.1, 0.5, 1);
	for (let i = 0; i < 6; i++) { const a = -2.4 + i * 0.95; add(mantle, rockGeo(0.38 + (i % 2) * 0.1, 0, 0.3, 86 + i), i % 2 ? shellDark : shell, Math.sin(a) * 1.25, -0.35 + (i % 3) * 0.25, Math.cos(a) * 1.25); }
	for (let i = 0; i < 4; i++) { const a = i * 1.6; add(mantle, cached('ofern', () => new THREE.ConeGeometry(0.12, 0.45, 4)), i % 2 ? moss : mossLight, Math.sin(a) * 0.7, 1.05, Math.cos(a) * 0.6 - 0.2).rotation.set(Math.cos(a) * 0.4, 0, -Math.sin(a) * 0.4); }
	add(body, rockGeo(1, 0, 0.2, 83), shellDark, 0, 1.68, 0.95, 0.95, 0.22, 0.45); // a rocky brow over the eyes
	const eyes = [];
	for (const s of [-1, 1]) {
		add(body, cached('osock2', () => new THREE.IcosahedronGeometry(1, 1)), fleshDark, s * 0.45, 1.42, 1.08, 0.3, 0.3, 0.2);
		eyes.push(add(body, cached('oeye2', () => new THREE.IcosahedronGeometry(1, 1)), eye, s * 0.45, 1.42, 1.17, 0.24, 0.26, 0.2));
		add(body, cached('opup2', () => new THREE.IcosahedronGeometry(1, 1)), pupil, s * 0.45, 1.4, 1.34, 0.11, 0.13, 0.06);
	}
	const snout = grp(body, 0, 1.0, 1.2);
	add(snout, cached('ofun2', () => new THREE.CylinderGeometry(0.4, 0.34, 0.6, 7, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.3)), M(0x6e5080, { side: THREE.DoubleSide }));
	add(snout, cached('olip2', () => new THREE.TorusGeometry(0.4, 0.09, 5, 7)), fleshDark, 0, 0, 0.6);
	for (let i = 0; i < 7; i++) { const a = i / 7 * TAU; const tth = add(snout, cached('otooth2', () => new THREE.ConeGeometry(0.04, 0.12, 4)), boneM, Math.cos(a) * 0.33, Math.sin(a) * 0.33, 0.56); tth.rotation.set(-0.3, 0, a + Math.PI / 2, 'ZXY'); }
	const throatDisc = add(snout, cached('othroat2', () => new THREE.CircleGeometry(0.36, 7)), throat, 0, 0, 0.1);
	const tentacles = [];
	for (let k = 0; k < 6; k++) {
		const a = (k + 0.5) / 6 * TAU, big = k === 0 || k === 5, sc = big ? 1.25 : 1;
		const base = grp(body, Math.sin(a) * 1.0, 0.5, Math.cos(a) * 1.0); base.rotation.y = a;
		const segs = []; let parent = base;
		const N = 6, len = 0.5 * sc;
		for (let i = 0; i < N; i++) {
			const r0 = (0.34 - i * 0.045) * sc, r1 = (0.34 - (i + 1) * 0.045) * sc;
			const g = grp(parent, 0, 0, i ? len : 0);
			add(g, limbGeo(r0, Math.max(0.05, r1), len, 6), i % 2 ? flesh : fleshDark);
			add(g, cached('osuck2', () => new THREE.IcosahedronGeometry(1, 0)), sucker, 0, -r0 * 0.8, len * 0.5, r0 * 0.45, r0 * 0.2, r0 * 0.45);
			segs.push(g); parent = g;
		}
		tentacles.push({ segs, phase: k * 1.3, big, a });
	}
	const parts = { body, mantle, face, snout, throat, eyes, eyeMat: eye, tentacles };
	model.scale.setScalar(GRAVEMAW_SCALE);
	return finish(scene, 'gravemaw', model, poseGravemaw, mats, meshes, parts);
}
function poseGravemaw(rig, dt) {
	const e = rig.e; if (!e) return;
	const { body, mantle, face, snout, throat, eyeMat, tentacles } = e.parts;
	const t = rig.cur.time, a = e.action, at = e.t || 0;
	const charge = rig.weight('charge', a === 'spit' && at > 0.12, 10, dt), stun = rig.weight('stun', a === 'stunned', 6, dt);
	const lashUp = rig.weight('lashUp', a === 'lash' && at > 0.3, 9, dt), lashDown = rig.weight('lashDown', a === 'lash' && at <= 0.3, 22, dt);
	const breathe = Math.sin(t * 1.4);
	face.scale.set(1 + breathe * 0.04 + charge * 0.08, 1 - breathe * 0.03 + charge * 0.05, 1 + breathe * 0.04);
	mantle.rotation.x = -0.08 + stun * 0.3 + Math.sin(t * 0.7) * 0.03;
	body.rotation.z = Math.sin(t * 0.9) * 0.05 + stun * 0.25;
	body.rotation.x = -charge * 0.12 + lashUp * -0.15 + lashDown * 0.15;
	snout.scale.z = (1 + charge * 0.25 - (e.recoil || 0) * 0.3);
	snout.scale.x = snout.scale.y = (1 + charge * 0.12 + (e.recoil || 0) * 0.25);
	e.recoil = Math.max(0, (e.recoil || 0) - dt * 4);
	throat.emissiveIntensity = 0.3 + charge * 4 + Math.sin(t * 30) * charge * 0.6;
	eyeMat.emissiveIntensity = (1.6 + charge * 1.2) * (1 - stun * 0.85);
	for (const T of tentacles) {
		const front = T.big;
		for (let i = 0; i < T.segs.length; i++) {
			const g = T.segs[i], w = Math.sin(t * 1.8 + T.phase - i * 0.55);
			let rx = (i === 0 ? 0.55 : -0.16) + w * 0.2 * (0.4 + i * 0.12), ry = Math.sin(t * 1.3 + T.phase * 1.7 - i * 0.4) * 0.12;
			if (front) {
				const up = i === 0 ? -1.25 : -0.12, down = i === 0 ? 0.8 : 0.04;
				rx = lerp(lerp(rx, up, lashUp), down, lashDown);
			}
			rx += stun * 0.15;
			g.rotation.x = rx; g.rotation.y = ry;
		}
	}
	// waterline: the root sits on the sea floor; surfaced, the skirt sits just under the surface; lurking, only the spines show
	const sub = e.sub ?? 1;
	e.model.position.y = (0 - e.y) - GRAVEMAW_SCALE * (0.55 + sub * 3.35) - (e.sinkT || 0);
}

// ============================================================== Duskwings
// A fox-sized bat: a ragged dark body, tall ears, ember eyes, needle fangs and wide leathery wings with scalloped edges.
export function makeDuskwing(scene) {
	// a faceted bat: chunky fur body, big ears, ember eyes, wide rust-red wings with dark finger bones
	const { mats, meshes, M, add, grp } = kit();
	const fur = M(0x3e2c30, { roughness: 1 }), furLight = M(0x6a4a46, { roughness: 1 }), membrane = M(0x8e3c2e, { side: THREE.DoubleSide, roughness: 0.85 });
	const boneM = M(0x2a1c1e), eye = M(0xffa040, { emissive: 0xff6a10, emissiveIntensity: 2.4 }), fang = M(0xeee6d0, { roughness: 0.5 });
	const model = new THREE.Group();
	const body = grp(model, 0, 0, 0);
	add(body, rockGeo(1, 0, 0.15, 90), fur, 0, 0, 0, 0.13, 0.12, 0.21);
	add(body, rockGeo(1, 0, 0.15, 91), furLight, 0, -0.04, 0.03, 0.1, 0.08, 0.15);
	const head = grp(body, 0, 0.05, 0.22);
	add(head, rockGeo(1, 0, 0.12, 92), fur, 0, 0, 0, 0.115, 0.1, 0.11);
	add(head, rockGeo(1, 0, 0.12, 93), furLight, 0, -0.025, 0.09, 0.055, 0.045, 0.06);
	for (const s of [-1, 1]) {
		const ear = grp(head, s * 0.065, 0.07, -0.01); ear.rotation.set(-0.15, 0, -s * 0.4);
		add(ear, cached('bear2', () => new THREE.ConeGeometry(0.06, 0.24, 3).translate(0, 0.12, 0)), fur);
		add(ear, cached('bear3', () => new THREE.ConeGeometry(0.035, 0.17, 3).translate(0, 0.1, 0.02)), membrane);
		add(head, cached('beye2', () => new THREE.IcosahedronGeometry(0.026, 0)), eye, s * 0.05, 0.03, 0.095);
		add(head, cached('bfang2', () => new THREE.ConeGeometry(0.011, 0.055, 4)), fang, s * 0.022, -0.06, 0.12).rotation.x = Math.PI;
		const foot = add(body, cached('bfoot', () => new THREE.ConeGeometry(0.015, 0.1, 4)), boneM, s * 0.05, -0.1, -0.16); foot.rotation.x = 2.6;
	}
	const wingGeo = cached('bwing2', () => {
		const pts = [[0, 0.12], [0.36, 0.18], [0.95, 0.06], [0.8, -0.1], [0.72, -0.3], [0.56, -0.2], [0.46, -0.42], [0.3, -0.26], [0.16, -0.36], [0, -0.18]];
		return new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)))).rotateX(-Math.PI / 2);
	});
	const wings = [];
	for (const s of [-1, 1]) {
		const w = grp(body, s * 0.08, 0.04, 0.02); w.scale.x = s;
		add(w, wingGeo, membrane);
		for (const [x, z] of [[0.95, 0.06], [0.72, -0.3], [0.46, -0.42], [0.16, -0.36]]) { const l = Math.hypot(x - 0.36, z - 0.18); const b = add(w, cached('bfinger2', () => new THREE.CylinderGeometry(0.009, 0.014, 1, 4).rotateZ(Math.PI / 2).translate(0.5, 0, 0)), boneM, 0.36, 0.006, 0.18, l, 1, 1); b.rotation.y = -Math.atan2(z - 0.18, x - 0.36); }
		add(w, cached('barm2', () => new THREE.CylinderGeometry(0.016, 0.022, 0.38, 4).rotateZ(Math.PI / 2).translate(0.19, 0, 0)), boneM, 0, 0.006, 0.12).rotation.y = -0.15;
		wings.push({ w, s });
	}
	const parts = { body, head, wings, seed: Math.random() * 10 };
	const c = finish(scene, 'duskwing', model, poseDuskwing, mats, meshes, parts);
	model.scale.setScalar(1.3);
	return c;
}
function poseDuskwing(rig, dt) {
	const e = rig.e; if (!e) return;
	const { body, head, wings, seed } = e.parts;
	const t = rig.cur.time + seed, a = e.action;
	const dive = rig.weight('dive', a === 'dive', 10, dt), hover = rig.weight('hover', a === 'windup', 10, dt);
	const flap = Math.sin(t * (14 + hover * 6)) * (1 - dive * 0.8);
	for (const { w, s } of wings) { w.rotation.z = s * (flap * 0.95 + 0.15 - dive * 0.5); w.rotation.y = s * dive * 0.5; }
	body.position.y = -flap * 0.04;
	body.rotation.x = dive * 0.5 - hover * 0.5 + Math.sin(t * 2) * 0.05;
	head.rotation.x = -dive * 0.3 + hover * 0.4;
	if (e.dead) for (const { w, s } of wings) w.rotation.z = s * -0.9;
}

export const CREATURES = { warden: makeWarden, rotling: makeRotling, gravemaw: makeGravemaw, duskwing: makeDuskwing };

// ---- the warden crumbles when it dies: every rock comes loose, tumbles and settles, then sinks away
export function startCrumble(c, scene) {
	c.root.updateMatrixWorld(true);
	const center = new THREE.Vector3(); c.root.getWorldPosition(center); center.y += 3;
	const debris = [];
	for (const m of c.meshes) {
		if (!m.parent || !m.visible) continue;
		scene.attach(m);
		const d = m.position.clone().sub(center); d.y = Math.max(0.2, d.y * 0.3);
		d.normalize().multiplyScalar(2 + Math.random() * 5);
		debris.push({ m, v: d.setY(d.y + Math.random() * 4), w: new THREE.Vector3((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4), rest: false });
	}
	c.root.visible = false;
	return debris;
}
export function updateCrumble(debris, dt, t, getHeight) {
	for (const d of debris) {
		const p = d.m.position;
		if (t > 3.5) { p.y -= dt * 0.9; continue; }
		if (d.rest) continue;
		d.v.y -= 22 * dt; p.addScaledVector(d.v, dt);
		d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
		const g = getHeight(p.x, p.z) + 0.25 * d.m.scale.y;
		if (p.y < g) { p.y = g; d.v.y *= -0.25; d.v.x *= 0.5; d.v.z *= 0.5; d.w.multiplyScalar(0.5); if (Math.abs(d.v.y) < 1) d.rest = true; }
	}
}
