// Emberfall Isle — original monsters, built from three.js primitives and posed in code (no skeletons, no glTF).
//   warden   : Grovemaw, the Mossbound Warden: a stone-and-root giant that sleeps as a mossy hill and rises out of the ground.
//   rotling  : a red, pig-snouted goblin with floppy ears and one horn that claws its way out of the earth and hunts in packs.
//   gravemaw : a stone-armoured octopus that lurks in the shallows and spits boulders from a lamprey funnel of teeth.
//   duskwing : a bat with ember eyes that circles overhead and dives at you.
// Each maker returns the same shape as makeCharacter() in game.js ({ root, pivot, model, anim, mats, meshes, ... }),
// and anim is a ProcAnim: play(name) picks the gait, update(dt) runs the creature's pose function, which also reads
// the enemy's current action (rig.e.action / rig.e.t) so attacks are posed by the same code that times them.
import * as THREE from 'three';
import { rim } from './look.js';
import { smoothNormals, lump } from 'three';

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
// a lumpy boulder: a sphere pushed in and out by smooth, low-frequency noise (rounded, no facets).
// jag sets how lumpy it is; detail is kept for old callers (the sphere is always fine enough to look smooth)
export function rockGeo(r = 1, detail = 1, jag = 0.22, seed = 0) {
	return cached(`rock${r}|${detail}|${jag}|${seed}`, () => {
		const g = new THREE.IcosahedronGeometry(1, detail >= 1 ? 3 : 2), p = g.attributes.position;
		for (let i = 0; i < p.count; i++) {
			const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = r * lump(x, y, z, seed + 1, jag * 0.55);
			p.setXYZ(i, x * k, y * k, z * k);
		}
		return smoothNormals(g);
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
// About 1.2 m tall: a pot-bellied red goblin with a flat pig snout, huge floppy pointed ears, one stubby horn on the
// brow, an underbite with two tusks and a ragged loincloth. Built in the warden's faceted style; they scrabble up out of the soil.
function ragGeo(w, h, seed) {
	// a flat, slightly thick cloth flap hanging down from its top edge, with a torn zigzag hem
	return cached(`rag${w}|${h}|${seed}`, () => {
		const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0);
		const n = 5;
		for (let i = 0; i <= n; i++) { const x = w / 2 - (i / n) * w, d = h * (i % 2 ? 0.78 : 1) * (0.85 + hash3(i, seed, 3, 7) * 0.3); sh.lineTo(x * (1 - 0.12 * (d / h)), -d); }
		const g = new THREE.ExtrudeGeometry(sh, { depth: 0.018, bevelEnabled: false }); g.translate(0, 0, -0.009); g.computeVertexNormals(); return g;
	});
}
// ---- one-piece goblin parts: a body is sculpted from a single sphere and limbs are tapered capsules whose
// joint radii match, so a goblin reads as one smooth creature instead of a pile of balls
function taper(len, r0, r1, sz = 1) { // a capsule hanging from its top (radius r0) down to -len (radius r1)
	return cached(`tp${len}|${r0}|${r1}|${sz}`, () => {
		const phi = Math.asin(Math.max(-0.9, Math.min(0.9, (r1 - r0) / len))), pts = [];
		for (let i = 0; i <= 10; i++) { const t = -Math.PI / 2 + (phi + Math.PI / 2) * i / 10; pts.push(new THREE.Vector2(Math.cos(t) * r1, -len + Math.sin(t) * r1)); }
		for (let i = 1; i <= 10; i++) { const t = phi + (Math.PI / 2 - phi) * i / 10; pts.push(new THREE.Vector2(Math.cos(t) * r0, Math.sin(t) * r0)); }
		const g = new THREE.LatheGeometry(pts, 24); g.scale(1, 1, sz); return g;
	});
}
// a sphere reshaped by fn(dir) -> [x, y, z, colourMix]; colours blend smoothly between a and b
function sculpt(key, a, b, fn) {
	return cached(key, () => {
		const g = new THREE.SphereGeometry(1, 48, 32), p = g.attributes.position, col = new Float32Array(p.count * 3), ca = new THREE.Color(a), cb = new THREE.Color(b), c = new THREE.Color();
		for (let i = 0; i < p.count; i++) {
			const [x, y, z, w] = fn(p.getX(i), p.getY(i), p.getZ(i)); p.setXYZ(i, x, y, z);
			c.copy(ca).lerp(cb, Math.max(0, Math.min(1, w))); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
		}
		g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return smoothNormals(g);
	});
}
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x, c, w) => { const d = (x - c) / w; return Math.exp(-d * d); };
// the goblin's trunk, hips to neck: pear-shaped, round belly in front, broad sloping shoulders, a thick neck
function goblinTrunk(skin, belly) {
	return sculpt(`gtrunk${skin}|${belly}`, skin, belly, (x, y, z) => {
		const t = (y + 1) / 2, Y = -0.14 + t * 0.74;
		const rx = 0.16 + 0.1 * sstep(0, 0.3, t) + 0.03 * bump(t, 0.72, 0.12) - 0.15 * sstep(0.8, 1, t);
		const front = sstep(-0.2, 0.6, z), bel = bump(t, 0.36, 0.2);
		const rz = 0.15 + 0.06 * sstep(0, 0.3, t) - 0.09 * sstep(0.82, 1, t) + front * 0.09 * bel;
		return [x * rx * (1 + 0.08 * bel), Y, z * rz - 0.01, sstep(0.25, 0.8, z) * sstep(0.08, 0.3, bel)];
	});
}
// the head: one round skull with the heavy brow and fat cheeks grown out of it (the snout is its own piece)
function goblinHead(skin, snout) {
	return sculpt(`ghead${skin}|${snout}`, skin, snout, (x, y, z) => {
		let X = x * 0.23, Y = y * 0.2, Z = z * 0.22, w = 0;
		const br = bump(y, 0.45, 0.18) * sstep(0.2, 0.7, z); Z += 0.05 * br; Y += 0.012 * br; // the brow ridge
		const ch = bump(y, -0.35, 0.3) * bump(Math.abs(x), 0.65, 0.3) * sstep(0, 0.5, z); X *= 1 + 0.12 * ch; // fat cheeks
		return [X, Y, Z, w];
	});
}
// a huge floppy goblin ear: a soft, thick leaf that tapers to a point, pale pink inside
function goblinEar(skin, inner) {
	return sculpt(`gear${skin}|${inner}`, skin, inner, (x, y, z) => {
		const t = (y + 1) / 2, sn = Math.pow(Math.sin(Math.PI * Math.min(t, 0.999)), 0.55), w = 0.11 * sn * (1 - 0.6 * t) + 0.004;
		return [x * w, t * 0.5, z * (0.012 + 0.028 * sn * (1 - 0.5 * t)), sstep(0.1, 0.7, z) * sstep(0.85, 0.3, Math.abs(x)) * bump(t, 0.42, 0.3)];
	});
}
// ---- the goblins' own weapons, shared with the game so they can be dropped, picked up and wielded by anyone
const wm = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });
// a huge spiked bone-and-stone club, handle at the origin, head up +Y
export function goblinClub() {
	const g = new THREE.Group(), wood = wm(0x4a3322), stoneC = wm(0x6f6a5f), band = wm(0x2c2622, { metalness: 0.3, roughness: 0.6 }), bone = wm(0xe6dcb8, { roughness: 0.75 });
	const add = (geo, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true; g.add(o); return o; };
	const cone = (r, h) => cached(`rc${r}|${h}|4`, () => new THREE.ConeGeometry(r, h, 4));
	add(cached('rch', () => new THREE.CylinderGeometry(0.045, 0.06, 0.62, 6).translate(0, 0.25, 0)), wood);
	add(rockGeo(1, 1, 0.25, 140), stoneC, 0, 0.78, 0, 0.2, 0.36, 0.2);
	add(cached('rcb', () => new THREE.CylinderGeometry(0.2, 0.2, 0.08, 7)), band, 0, 0.55, 0);
	add(cached('rcb2', () => new THREE.CylinderGeometry(0.17, 0.17, 0.07, 7)), band, 0, 1.0, 0);
	for (let i = 0; i < 9; i++) { const a = i * 2.39, y = 0.62 + (i % 3) * 0.14; const sp = add(cone(0.035, 0.2), bone, Math.cos(a) * 0.18, y, Math.sin(a) * 0.18); sp.rotation.set(Math.sin(a) * 1.4, 0, -Math.cos(a) * 1.4); }
	add(cone(0.05, 0.24), bone, 0, 1.18, 0);
	return g;
}
// the goblin bow: a bent stave with bone tips and a string; held at its middle (the origin), limbs along ±Y
function goblinBowParts() {
	const wood = wm(0x6b4a2a), string = wm(0xe8e0c8, { roughness: 1 }), tip = wm(0xdccfa6), bow = new THREE.Group();
	const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; bow.add(o); return o; };
	const limb = add(cached('rbow', () => new THREE.TorusGeometry(0.46, 0.028, 4, 12, Math.PI * 0.82).rotateZ(Math.PI / 2 - Math.PI * 0.41)), wood, -0.16, 0, 0);
	for (const k of [-1, 1]) add(cached('rc0.035|0.12|4', () => new THREE.ConeGeometry(0.035, 0.12, 4)), tip, -0.16 + Math.cos(k * Math.PI * 0.41) * 0.46, Math.sin(k * Math.PI * 0.41) * 0.46, 0).rotation.z = k * -0.6;
	const str = add(cached('rstr', () => new THREE.BoxGeometry(0.008, 1, 0.008)), string, 0.07, 0, 0); str.scale.y = 0.84;
	const arrow = new THREE.Group();
	arrow.add(new THREE.Mesh(cached('rarr', () => new THREE.CylinderGeometry(0.012, 0.012, 0.7, 4).rotateX(Math.PI / 2).translate(0, 0, 0.35)), wood));
	arrow.add(new THREE.Mesh(cached('rarh', () => new THREE.ConeGeometry(0.03, 0.09, 4).rotateX(Math.PI / 2).translate(0, 0, 0.74)), tip));
	arrow.visible = false;
	return { bow, str, arrow, limb };
}
export function goblinBowMesh() { const b = goblinBowParts().bow; const g = new THREE.Group(); b.position.x = 0.16; g.add(b); return g; }
// put a weapon in a goblin's hands (or take it away): style is 'bow', 'slam' (clubs, axes, greatswords),
// 'swing' (swords) or 'thrust' (spears); mesh is the weapon, handle at its origin and pointing up +Y
export function rotlingHold(c, style, mesh) {
	const P = c.parts; P.grip.clear(); P.bowGrip.clear(); P.nock.clear(); P.weapon = null;
	if (style === 'bow') {
		const b = goblinBowParts(); P.bowGrip.add(b.bow); P.nock.add(b.arrow);
		P.weapon = { kind: 'bow', bow: b.bow, str: b.str, arrow: b.arrow, limb: b.limb };
	} else if (style && mesh) {
		P.grip.add(mesh); mesh.traverse(o => { if (o.isMesh) o.castShadow = true; });
		P.weapon = { kind: 'melee', style, club: P.grip };
	}
}
export function makeRotling(scene, opts = {}) {
	const { mats, meshes, M, add, grp } = kit();
	const dark = opts.tier >= 2;
	const skin = M(dark ? 0x9a2e2a : 0xc8492f);
	const nail = M(0x2a1e1a, { roughness: 0.7 });
	const bone = M(0xe6dcb8, { roughness: 0.75 }), claw = bone, hole = M(0x2a0c0a, { roughness: 1 });
	const cloth = M(dark ? 0x5c4a3a : 0x8c6c44, { roughness: 1 }), clothD = M(dark ? 0x3e3028 : 0x6a4e30, { roughness: 1 }), belt = M(0x3e2a1c, { roughness: 0.8 });
	const eye = M(0xffe36a, { emissive: 0xffb020, emissiveIntensity: 0.9 }), pupil = M(0x140808, { roughness: 0.4 });
	const R = (seed) => rockGeo(1, 0, 0.2, 100 + seed);
	const blob = cached('gblob', () => new THREE.SphereGeometry(1, 32, 20)); // a smooth round piece
	const skinHex = dark ? 0x9a2e2a : 0xc8492f, body = M(0xffffff, { vertexColors: true }), face = M(0xffffff, { vertexColors: true });
	const cone = (r, h, n = 4) => cached(`rc${r}|${h}|${n}`, () => new THREE.ConeGeometry(r, h, n));
	const model = new THREE.Group();
	const hips = grp(model, 0, 0.47, 0);
	add(hips, blob, skin, 0, 0.01, -0.01, 0.2, 0.16, 0.17);
	// the ragged loincloth: a rope belt and torn flaps front, back and sides that swing as it moves
	add(hips, cached('gbelt', () => new THREE.TorusGeometry(0.205, 0.03, 4, 9).rotateX(Math.PI / 2)), belt, 0, 0.07, 0.0, 1, 1, 0.92);
	const flaps = [];
	for (const [x, z, ry, w, h, m, sd] of [[0, 0.19, 0, 0.2, 0.3, cloth, 1], [0, -0.18, Math.PI, 0.24, 0.27, cloth, 2], [0.17, 0.06, Math.PI / 2 - 0.3, 0.1, 0.18, clothD, 3], [-0.17, 0.06, -Math.PI / 2 + 0.3, 0.1, 0.2, clothD, 4], [0.07, 0.2, 0.1, 0.09, 0.2, clothD, 5]]) {
		const f = grp(hips, x, 0.07, z); f.rotation.y = ry;
		add(f, ragGeo(w, h, sd), m);
		flaps.push(f);
	}
	const legs = [];
	for (const s of [-1, 1]) {
		const leg = grp(hips, s * 0.13, 0, 0);
		const thigh = grp(leg); thigh.rotation.x = -0.75;
		add(thigh, taper(0.33, 0.11, 0.074), skin);
		const knee = grp(thigh, 0, -0.33, 0); knee.rotation.x = 1.45;
		add(knee, taper(0.32, 0.074, 0.058), skin);
		const ankle = grp(knee, 0, -0.32, 0); ankle.rotation.x = -0.7;
		const foot = add(ankle, taper(0.15, 0.062, 0.05, 1), skin, 0, -0.01, 0.0); foot.rotation.x = -Math.PI / 2 + 0.12; foot.scale.set(1.2, 1, 0.62); // a broad flat foot running forward
		for (let i = 0; i < 3; i++) { add(ankle, taper(0.05, 0.026, 0.022), skin, (i - 1) * 0.045, -0.035, 0.15).rotation.x = -Math.PI / 2; add(ankle, blob, nail, (i - 1) * 0.045, -0.035, 0.205, 0.017, 0.014, 0.016); }
		legs.push({ leg, thigh, knee, ankle });
	}
	const torso = grp(hips, 0, 0.04, 0); torso.rotation.x = 0.45;
	add(torso, goblinTrunk(skinHex, dark ? 0xc0584a : 0xe07f56), body); // hips to neck in one piece, the pale belly blended in
	if (dark) { // tougher ones wear a bone pauldron
		const pad = add(torso, R(55), bone, -0.24, 0.46, 0, 0.11, 0.07, 0.12); pad.rotation.z = 0.5;
		add(torso, cone(0.025, 0.12), bone, -0.29, 0.53, 0).rotation.z = 0.6;
	}
	const neck = grp(torso, 0, 0.5, 0.03); neck.rotation.x = -0.78;
	const head = grp(neck, 0, 0.04, 0.04);
	add(head, goblinHead(skinHex, skinHex), face, 0, 0.14, 0.05); // skull and brow in one piece
	// flat pig snout with two nostrils
	add(head, cached('gsnout', () => new THREE.CylinderGeometry(0.085, 0.1, 0.09, 7).rotateX(Math.PI / 2)), M(dark ? 0xc8645a : 0xe89070), 0, 0.1, 0.26, 1, 0.85, 1);
	for (const s of [-1, 1]) add(head, cached('gnos', () => new THREE.IcosahedronGeometry(0.022, 0)), hole, s * 0.035, 0.1, 0.305, 1, 1.3, 0.5);
	for (const s of [-1, 1]) {
		add(head, blob, eye, s * 0.09, 0.19, 0.245, 0.042, 0.04, 0.03); // set under the brow
		add(head, blob, pupil, s * 0.088, 0.19, 0.272, 0.019, 0.021, 0.008);
	}
	// one stubby bone horn in the middle of the forehead
	const horn = grp(head, 0, 0.29, 0.14); horn.rotation.x = 0.45;
	add(horn, cone(0.045, 0.11, 5), bone, 0, 0.05, 0);
	add(horn, cone(0.028, 0.08, 5), bone, 0, 0.13, 0.015).rotation.x = 0.35;
	// huge floppy pointed ears, flat to the front, drooping
	const ears = [];
	for (const s of [-1, 1]) {
		const ear = grp(head, s * 0.2, 0.19, 0.01);
		const flop = grp(ear); // the floppy part, swung by the pose
		add(flop, goblinEar(skinHex, 0xe8958a), face, 0, -0.02, 0);
		ear.rotation.set(-0.25, s * 0.45, -s * (Math.PI / 2 + 0.6));
		ears.push({ ear, flop, s });
	}
	add(head, blob, hole, 0, 0.02, 0.19, 0.13, 0.035, 0.09);
	for (let i = 0; i < 4; i++) add(head, cone(0.014, 0.045), bone, (i - 1.5) * 0.04, 0.03, 0.23 - Math.abs(i - 1.5) * 0.015).rotation.x = Math.PI;
	const jaw = grp(head, 0, -0.01, 0.04);
	add(jaw, blob, skin, 0, -0.03, 0.14, 0.16, 0.065, 0.15); // jutting underbite
	for (const s of [-1, 1]) add(jaw, cone(0.025, 0.1, 5), bone, s * 0.1, 0.05, 0.24).rotation.z = -s * 0.15; // tusks
	for (let i = 0; i < 3; i++) add(jaw, cone(0.013, 0.04), bone, (i - 1) * 0.04, 0.03, 0.26);
	const arms = [];
	for (const s of [-1, 1]) {
		const arm = grp(torso, s * 0.25, 0.42, 0); arm.rotation.x = -0.85;
		add(arm, taper(0.35, 0.1, 0.068), skin); // the shoulder sinks into the trunk, so the arm grows out of it
		const el = grp(arm, 0, -0.35, 0); el.rotation.x = -0.3;
		add(el, taper(0.36, 0.068, 0.08), skin); // a thick goblin forearm
		const hand = grp(el, 0, -0.38, 0);
		add(hand, taper(0.07, 0.078, 0.062, 0.85), skin, 0, 0.02, 0.01); // the palm, one piece with the wrist
		for (let i = 0; i < 3; i++) { const fg = add(hand, taper(0.06, 0.026, 0.02), skin, (i - 1) * 0.038, -0.05, 0.035); fg.rotation.x = 0.4; add(hand, cone(0.016, 0.04), nail, (i - 1) * 0.038, -0.11, 0.065).rotation.x = Math.PI - 0.4; }
		arms.push({ arm, el, s, hand });
	}
	// what it holds: a melee weapon rides the grip in the right fist; a bow sits in the left with the arrow nocked from the right
	const grip = grp(arms[1].hand, 0, -0.04, 0.05), bowGrip = grp(arms[0].hand, 0, -0.02, 0.06), nock = grp(arms[1].hand, 0, -0.04, 0.02);
	bowGrip.rotation.set(0, Math.PI / 2, 0);
	const parts = { hips, legs, torso, neck, head, jaw, arms, ears, flaps, eye, weapon: null, grip, bowGrip, nock, seed: Math.random() * 100 };
	if (opts.weapon === 'bow') rotlingHold({ parts }, 'bow');
	else if (opts.weapon === 'club') rotlingHold({ parts }, 'slam', goblinClub());
	const c = finish(scene, 'rotling', model, poseRotling, mats, meshes, parts);
	model.scale.setScalar(opts.scale || 1);
	return c;
}
function poseRotling(rig, dt) {
	const e = rig.e; if (!e) return;
	const { hips, legs, torso, neck, head, jaw, arms, seed } = e.parts;
	const t = rig.cur.time, a = e.action, k = (e.T && e.T.scale) || 1;
	// the body follows how it really moves: e.mv is its measured velocity in its own frame (f forward, s to its
	// left, sp speed) and e.turn its turning rate. Steps come exactly as fast as the ground goes by, so feet don't slide.
	const mv = e.mv || { f: 0, s: 0, sp: 0 };
	const fw = rig.fw = damp(rig.fw ?? 0, mv.f, 10, dt), sd = rig.sd = damp(rig.sd ?? 0, mv.s, 10, dt), sp = Math.hypot(fw, sd);
	const acc = rig.acc = damp(rig.acc ?? 0, (fw - (rig.pf ?? fw)) / Math.max(dt, 1e-3), 6, dt); rig.pf = fw;
	const turn = rig.tn = damp(rig.tn ?? 0, e.turn || 0, 8, dt);
	const run = sp > 3.6 * k, mw = clamp01(sp / (1.2 * k));
	const step = (0.42 + Math.min(0.5, sp * 0.07 / k)) * k; // longer strides at speed
	rig.ph = (rig.ph ?? 0) + dt * (sp / step) * Math.PI;
	const ph = rig.ph, dF = sp > 0.2 ? fw / sp : 1, dS = sp > 0.2 ? sd / sp : 0;
	const stride = Math.min(0.85, step / k / 1.05); // the swing that carries the foot one step
	const crouch = rig.weight('crouch', a === 'windup', 14, dt), leap = rig.weight('leap', a === 'leap', 16, dt), pick = rig.weight('pick', a === 'pickup', 10, dt);
	for (let i = 0; i < 2; i++) {
		const L = legs[i], sg = i ? -1 : 1, sw = Math.sin(ph) * sg, side = i ? 1 : -1, lift = Math.max(0, -Math.cos(ph) * sg) * mw;
		// a bow-legged goblin crouch: feet planted wide and turned out, knees bent and splayed outward, feet flat
		const splay = 0.34 - mw * 0.08 + crouch * 0.08 + pick * 0.1;
		L.leg.rotation.x = -0.15 + sw * stride * dF * mw - leap * 0.7 - pick * 0.45;
		L.leg.rotation.z = side * splay - sw * stride * 0.6 * dS * mw; // side-steps swing the legs sideways
		L.leg.rotation.y = side * 0.3;
		L.knee.rotation.x = 1.7 + lift * (run ? 0.75 : 0.5) + crouch * 0.4 + leap * 0.3 + pick * 0.7;
		L.ankle.rotation.x = -0.8 - lift * 0.3 - crouch * 0.3 - pick * 0.25;
		L.ankle.rotation.z = -side * splay * 0.9;
	}
	// a hunched, pot-bellied stance: it leans into its speed and acceleration, back when it backs off, sideways into
	// side-steps and turns, and waddles from foot to foot
	hips.position.y = 0.5 - crouch * 0.1 - pick * 0.16 + Math.abs(Math.sin(ph)) * (run ? 0.07 : 0.045) * mw + Math.sin(t * 2.2) * 0.012;
	hips.rotation.z = Math.sin(ph) * 0.1 * mw;
	hips.rotation.y = Math.sin(ph) * 0.12 * mw * dF;
	const lean = THREE.MathUtils.clamp(fw * 0.05 / k, -0.2, 0.3) + THREE.MathUtils.clamp(acc * 0.015 / k, -0.12, 0.15);
	torso.rotation.x = 0.5 + lean + crouch * 0.25 - leap * 0.2 + pick * 0.6 + Math.sin(t * 2.2) * 0.03;
	torso.rotation.z = Math.sin(ph) * 0.1 * mw - hips.rotation.z * 0.6 + THREE.MathUtils.clamp(-sd * 0.05 / k - turn * 0.06, -0.3, 0.3);
	torso.rotation.y = -hips.rotation.y * 0.8;
	// twitchy head that keeps looking where it's going: a jerk every so often
	const tw = Math.sin(t * 1.7 + seed) > 0.93 ? Math.sin(t * 40) * 0.25 : 0;
	head.rotation.z = Math.sin(t * 0.8 + seed) * 0.15 + tw;
	head.rotation.y = THREE.MathUtils.clamp(turn * 0.15, -0.5, 0.5);
	neck.rotation.x = -0.4 - crouch * 0.2 - leap * 0.2 - lean * 0.7 - pick * 0.2;
	// floppy ears bounce with each step and twitch; the loincloth swings with the legs and streams back at speed
	for (const E of e.parts.ears) { E.flop.rotation.z = E.s * (Math.abs(Math.sin(ph)) * 0.25 * mw + Math.sin(t * 2.3 + seed + E.s) * 0.06 - leap * 0.3 + crouch * 0.15); E.flop.rotation.x = -tw * 0.6 + Math.sin(ph) * 0.12 * mw + fw * 0.04; }
	const fl = e.parts.flaps, drag = clamp01(fw / (6 * k)) * 0.5;
	fl[0].rotation.x = -Math.max(0, Math.sin(ph)) * 0.5 * mw - leap * 0.6 - drag + Math.sin(t * 1.7 + seed) * 0.05; fl[1].rotation.x = -Math.max(0, -Math.sin(ph)) * 0.45 * mw - leap * 0.4 + drag * 0.6; fl[4].rotation.x = fl[0].rotation.x * 0.8 + Math.sin(t * 2.9) * 0.04;
	jaw.rotation.x = 0.12 + Math.max(0, Math.sin(t * 3.1 + seed)) * 0.15 + crouch * 0.75 + leap * 0.9 + (run ? 0.15 : 0);
	const W = e.parts.weapon, st = W && W.style;
	// archers: stand up, push the bow out, draw the string back to the cheek; the draw is slow and obvious
	const draw = rig.weight('draw', W && W.kind === 'bow' && a === 'draw', 10, dt), pull = W && W.kind === 'bow' && a === 'draw' ? ease(1 - e.t / (e.drawT || 1)) : 0;
	// melee: wind up, then strike (the AI calls these 'windup' and 'slam' for every weapon)
	const lift = rig.weight('lift', st && a === 'windup', 9, dt), smash = rig.weight('smash', st && a === 'slam', 22, dt);
	for (let i = 0; i < 2; i++) {
		const A = arms[i], sg = i ? 1 : -1;
		// long arms hanging loose in front, elbows bowed out, swinging against the legs
		let ax = -0.7 - Math.sin(ph) * sg * (run ? 0.8 : 0.55) * mw * dF - crouch * 0.4 * (W ? 0 : 1) - leap * 1.7 + Math.sin(t * 1.9 + i) * 0.05 - pick * (i ? 0.9 : 0.3);
		let az = A.s * (0.3 + crouch * 0.3 + leap * 0.3 + Math.max(0, sg * dS) * 0.2 * mw), ex = -0.45 - leap * 0.4 - mw * (run ? 0.6 : 0.25) + pick * (i ? 0.3 : 0);
		if (W && W.kind === 'bow') { // left arm out straight, right arm pulled back
			ax = lerp(ax, i ? -1.75 + pull * 0.35 : -1.95, draw); az = lerp(az, i ? 0.25 : -0.05, draw); ex = lerp(ex, i ? -1.9 * pull - 0.2 : 0, draw);
		}
		if (st === 'slam' && i === 1) { ax = lerp(lerp(lerp(ax, -0.5, 1 - mw * 0.5), -2.9, lift), -1.25, smash); ex = lerp(lerp(lerp(ex, -1.1, 1 - mw * 0.5), -0.9, lift), -0.15, smash); }
		if (st === 'slam' && i === 0) ax = lerp(ax, -1.2, lift * (1 - smash));
		if (st === 'swing' && i === 1) { ax = lerp(lerp(ax, -0.9, 0.6), -1.5, Math.max(lift, smash)); az = lerp(lerp(az, A.s * 0.3, 0.5), A.s * 1.3, lift * (1 - smash)); az = lerp(az, -A.s * 0.5, smash); ex = lerp(lerp(ex, -0.8, 0.6), -0.2, smash); }
		if (st === 'thrust' && i === 1) { ax = lerp(lerp(ax, -0.75, 0.7), -2.2, smash); ax = lerp(ax, -0.35, lift * (1 - smash)); ex = lerp(lerp(ex, -1.35, 0.7), -1.9, lift * (1 - smash)); ex = lerp(ex, -0.05, smash); }
		if (st === 'thrust' && i === 0) { ax = lerp(ax, -1.3, 0.6); ex = lerp(ex, -1.2, 0.6); az = lerp(az, -A.s * 0.1, 0.6); } // the off hand steadies the haft
		A.arm.rotation.x = ax; A.arm.rotation.z = az; A.el.rotation.x = ex;
	}
	if (W && W.kind === 'bow') { W.arrow.visible = a === 'draw'; W.str.position.x = 0.07 + pull * 0.28 * draw; torso.rotation.x = lerp(torso.rotation.x, 0.3, draw); neck.rotation.x = lerp(neck.rotation.x, -0.05, draw); }
	if (st === 'slam') {
		torso.rotation.x = lerp(lerp(torso.rotation.x, 0.25, lift), 1.0, smash);
		// resting on the shoulder, cocked behind the head in the wind-up, then swung out past the fist into the ground
		W.club.rotation.set(lerp(lerp(Math.PI - 0.35, Math.PI - 0.15, lift), 0.35, smash), 0, 0);
	} else if (st === 'swing') {
		// blade held out in front, drawn back across the body, then a flat sweep with the whole trunk behind it
		torso.rotation.y = lerp(lerp(torso.rotation.y, 0.55, lift), -0.7, smash);
		W.club.rotation.set(lerp(Math.PI / 2 + 0.35, Math.PI / 2, Math.max(lift, smash)), 0, lerp(0, -0.9, smash));
	} else if (st === 'thrust') {
		// point levelled forward; drawn back, then driven straight out
		torso.rotation.x = lerp(lerp(torso.rotation.x, 0.35, lift), 0.75, smash);
		W.club.rotation.set(Math.PI - 0.2 + lift * 0.1 - smash * 0.1, 0, 0); // along the forearm, so the point leads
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
