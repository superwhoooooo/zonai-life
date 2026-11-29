// Ultrahand: physics props you can grab, carry, turn, stack and throw.
// Physics is cannon-es (MIT, vendored in lib/). Only props near the player are simulated, on a
// heightfield patch of the terrain that follows the player around the island.
import * as THREE from 'three';
import { smoothNormals, lump } from 'three';
import * as CANNON from '../lib/cannon-es.js';
import { getHeight, colliders, HALF, CELL, rng, inZone, slopeY, VILLAGES, CAMPS, biomeAt } from './world.js';

const G_TERRAIN = 1, G_PROP = 2, G_PLAYER = 4;
const PATCH_N = 49, PATCH_ES = CELL / 2, PATCH_SPAN = (PATCH_N - 1) * PATCH_ES; // ~105 m
const PUSH_MAX = 160; // effort above this won't budge (big glued contraptions)
const ACTIVE_R = PATCH_SPAN / 2 - 6, RECENTER = 22, GRAB_RANGE = 30, HOLD_MIN = 2.5, HOLD_MAX = 16;

// ---------------------------------------------------------------- textures & materials
function crateTexture() {
	const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
	g.fillStyle = '#a2713f'; g.fillRect(0, 0, 128, 128);
	for (let i = 0; i < 5; i++) { g.fillStyle = i % 2 ? '#94663a' : '#a87843'; g.fillRect(0, i * 25.6, 128, 25.6); g.fillStyle = '#5e3d1d'; g.fillRect(0, i * 25.6, 128, 1.5); }
	for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(70,40,15,${Math.random() * 0.25})`; g.fillRect(Math.random() * 128, Math.random() * 128, 10 + Math.random() * 30, 1); }
	g.strokeStyle = '#6b4520'; g.lineWidth = 14; g.strokeRect(7, 7, 114, 114);
	g.beginPath(); g.moveTo(10, 10); g.lineTo(118, 118); g.stroke();
	g.fillStyle = '#3a3a3a'; for (const [x, y] of [[8, 8], [120, 8], [8, 120], [120, 120]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function plankTexture() {
	const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
	g.fillStyle = '#b48650'; g.fillRect(0, 0, 256, 64);
	for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(90,55,25,${0.15 + Math.random() * 0.25})`; g.lineWidth = 1 + Math.random(); const y = Math.random() * 64; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(80, y + rand(-4, 4), 170, y + rand(-4, 4), 256, y + rand(-3, 3)); g.stroke(); }
	g.fillStyle = '#4a4a4a'; for (const x of [12, 244]) for (const y of [16, 48]) { g.beginPath(); g.arc(x, y, 2.5, 0, 7); g.fill(); }
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function barkTexture() {
	const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d');
	g.fillStyle = '#5a3f28'; g.fillRect(0, 0, 128, 128);
	for (let i = 0; i < 26; i++) { g.strokeStyle = `rgba(${30 + Math.random() * 30},${20 + Math.random() * 15},10,0.7)`; g.lineWidth = 2 + Math.random() * 3; const x = Math.random() * 128; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + rand(-6, 6), 128); g.stroke(); }
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function ringTexture() {
	const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
	g.fillStyle = '#c99a62'; g.fillRect(0, 0, 64, 64);
	for (let r = 4; r < 32; r += 4) { g.strokeStyle = 'rgba(110,70,35,0.6)'; g.lineWidth = 1.2; g.beginPath(); g.arc(32, 32, r, 0, 7); g.stroke(); }
	g.strokeStyle = '#4a3220'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 30, 0, 7); g.stroke();
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- prop kinds
// float: density relative to water (<1 floats). dmg: damage per (m/s) of impact speed.
const KINDS = {
// ext: half extents in the part's own frame (a log's length runs along its local Y).
	crate:   { mass: 18, float: 0.45, dmg: 1.6, h: 0.6, ext: [0.6, 0.6, 0.6] },
	plank:   { mass: 14, float: 0.4, dmg: 1.2, h: 0.11, ext: [2.2, 0.11, 0.55] },
	log:     { mass: 34, float: 0.55, dmg: 2.4, h: 0.45, ext: [0.45, 1.8, 0.45] },
	boulder: { mass: 110, float: 2.6, dmg: 4.2, h: 0.95, ext: [0.92, 0.92, 0.92], round: true },
	slab:    { mass: 70, float: 2.4, dmg: 3, h: 0.22, ext: [1.3, 0.22, 1.3] },
};

export class Ultrahand {
	constructor(scene) {
		this.scene = scene;
		this.props = [];
		this.held = null; this.target = null; this.aiming = false;
		this.holdDist = 6; this.holdQ = new CANNON.Quaternion();
		this.holdPoint = new CANNON.Vec3();
		this.time = 0; this.activeT = 0;

		const w = this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -24, 0) });
		w.broadphase = new CANNON.SAPBroadphase(w);
		w.allowSleep = true;
		w.solver.iterations = 8;
		const ground = new CANNON.Material('ground'), wood = new CANNON.Material('wood'), stone = new CANNON.Material('stone');
		this.pm = { wood, stone };
		w.defaultContactMaterial.friction = 0.5; w.defaultContactMaterial.restitution = 0.05;
		w.addContactMaterial(new CANNON.ContactMaterial(ground, wood, { friction: 0.6, restitution: 0.05 }));
		w.addContactMaterial(new CANNON.ContactMaterial(ground, stone, { friction: 0.7, restitution: 0.08 }));
		w.addContactMaterial(new CANNON.ContactMaterial(wood, wood, { friction: 0.7, restitution: 0.02 }));
		w.addContactMaterial(new CANNON.ContactMaterial(stone, wood, { friction: 0.6, restitution: 0.05 }));
		this.groundMat = ground;

		this.patch = null; this.statics = []; this.pcx = 1e9; this.pcz = 1e9;

		// the player is a kinematic sphere so props bump off you instead of passing through
		this.playerBody = new CANNON.Body({ type: CANNON.Body.KINEMATIC, shape: new CANNON.Sphere(0.42), collisionFilterGroup: G_PLAYER, collisionFilterMask: G_PROP });
		this.playerBody.collisionResponse = false; // walking into props doesn't shove them at full speed: the controller pushes them by weight (pushInfo)
		w.addBody(this.playerBody);

		w.addEventListener('preStep', () => this.preStep());

		// meshes
		const tex = { crate: crateTexture(), plank: plankTexture(), bark: barkTexture(), ring: ringTexture() };
		tex.bark.repeat.set(3, 1);
		this.mats = {
			crate: new THREE.MeshStandardMaterial({ map: tex.crate, roughness: 0.9 }),
			plank: new THREE.MeshStandardMaterial({ map: tex.plank, roughness: 0.85 }),
			bark: new THREE.MeshStandardMaterial({ map: tex.bark, roughness: 1 }),
			ring: new THREE.MeshStandardMaterial({ map: tex.ring, roughness: 0.9 }),
			stone: new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.95, flatShading: true }),
			slab: new THREE.MeshStandardMaterial({ color: 0x9a948a, roughness: 0.9, flatShading: true }),
		};
		this.geos = {
			crate: new THREE.BoxGeometry(1.2, 1.2, 1.2),
			plank: new THREE.BoxGeometry(4.4, 0.22, 1.1),
			log: new THREE.CylinderGeometry(0.45, 0.45, 3.6, 12),
			slab: new THREE.BoxGeometry(2.6, 0.44, 2.6),
		};
		// plank texture runs along its length on top/bottom; ends get a plain colour
		// a rounded boulder: smooth, low lumps, a little flattened, so it still rolls like a ball
		const bg = new THREE.IcosahedronGeometry(0.95, 3), pa = bg.attributes.position;
		for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), k = lump(x / 0.95, y / 0.95, z / 0.95, 4, 0.09); pa.setXYZ(i, x * k, y * k * 0.94, z * k); }
		smoothNormals(bg); this.geos.boulder = bg;

		// green energy beam between the gauntlet and the held prop
		const beamMat = new THREE.MeshBasicMaterial({ color: 0x5dffb4, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
		this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.07, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), beamMat);
		this.beam.visible = false; this.beam.frustumCulled = false; scene.add(this.beam);
		// glowing silhouette shown around the targeted / held prop
		this.glowMat = new THREE.MeshBasicMaterial({ color: 0x5dffb4, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide, fog: false });
		this.glows = [];
		// pulsing blob where a held prop would be glued
		this.glueMark = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), new THREE.MeshBasicMaterial({ color: 0xc8ff4a, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		this.glueMark.visible = false; scene.add(this.glueMark);
		this.glueTarget = null;
		// ghost marker showing where a held prop would land
		this.shadowMark = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5dffb4, transparent: true, opacity: 0.5, depthWrite: false, fog: false }));
		this.shadowMark.visible = false; scene.add(this.shadowMark);

		this._ray = new CANNON.RaycastResult();
		this._a = new CANNON.Vec3(); this._b = new CANNON.Vec3();
	}

	// ---------------------------------------------------------------- props
	add(kind, x, z, { y, yaw = Math.random() * Math.PI * 2, tip = 0 } = {}) {
		const K = KINDS[kind];
		let shape, mesh;
		if (kind === 'crate') { shape = new CANNON.Box(new CANNON.Vec3(0.6, 0.6, 0.6)); mesh = new THREE.Mesh(this.geos.crate, this.mats.crate); }
		else if (kind === 'plank') { shape = new CANNON.Box(new CANNON.Vec3(2.2, 0.11, 0.55)); mesh = new THREE.Mesh(this.geos.plank, this.mats.plank); }
		else if (kind === 'slab') { shape = new CANNON.Box(new CANNON.Vec3(1.3, 0.22, 1.3)); mesh = new THREE.Mesh(this.geos.slab, this.mats.slab); }
		else if (kind === 'boulder') { shape = new CANNON.Sphere(0.92); mesh = new THREE.Mesh(this.geos.boulder, this.mats.stone); }
		else if (kind === 'log') { // lies on its side by default
			shape = new CANNON.Cylinder(0.45, 0.45, 3.6, 10);
			mesh = new THREE.Mesh(this.geos.log, [this.mats.bark, this.mats.ring, this.mats.ring]);
		}
		mesh.castShadow = mesh.receiveShadow = true;
		const body = new CANNON.Body({
			mass: K.mass, shape, material: K.float < 1 ? this.pm.wood : this.pm.stone,
			collisionFilterGroup: G_PROP, collisionFilterMask: G_TERRAIN | G_PROP | G_PLAYER,
			linearDamping: 0.05, angularDamping: kind === 'boulder' ? 0.25 : 0.1, sleepSpeedLimit: 0.45, sleepTimeLimit: 0.4,
		});
		const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(kind === 'log' ? Math.PI / 2 : tip, yaw, 0, 'YXZ'));
		body.quaternion.set(q.x, q.y, q.z, q.w);
		const gy = getHeight(x, z);
		body.position.set(x, y ?? Math.max(gy, kind === 'boulder' ? gy : -0.2) + K.h + 0.05, z);
		const part = { kind, K, mesh, shape, off: new CANNON.Vec3(), q: new CANNON.Quaternion() };
		const p = { kind, K, body, mesh, parts: [part], R: Math.hypot(...K.ext), inWorld: false, hitCd: 0, home: { x, z } };
		body.userData = p;
		this.scene.add(mesh);
		this.sync(p);
		this.props.push(p);
		return p;
	}
	sync(p) {
		const b = p.body;
		if (p.parts.length === 1 && p.parts[0].off.isZero()) { p.mesh.position.copy(b.position); p.mesh.quaternion.copy(b.quaternion); return; }
		for (const part of p.parts) {
			const w = b.quaternion.vmult(part.off); w.vadd(b.position, w);
			part.mesh.position.set(w.x, w.y, w.z);
			const q = b.quaternion.mult(part.q); part.mesh.quaternion.set(q.x, q.y, q.z, q.w);
		}
	}
	// world position / orientation of one part
	partPose(p, part) {
		const b = p.body, w = b.quaternion.vmult(part.off); w.vadd(b.position, w);
		return { pos: w, q: b.quaternion.mult(part.q) };
	}

	// ---------------------------------------------------------------- glue
	// How far does a part reach along a world direction from its centre?
	extentAlong(part, q, dx, dy, dz) {
		const e = part.K.ext; if (part.K.round) return e[0];
		const ax = q.vmult(new CANNON.Vec3(1, 0, 0)), ay = q.vmult(new CANNON.Vec3(0, 1, 0)), az = q.vmult(new CANNON.Vec3(0, 0, 1));
		return Math.abs(ax.x * dx + ax.y * dy + ax.z * dz) * e[0] + Math.abs(ay.x * dx + ay.y * dy + ay.z * dz) * e[1] + Math.abs(az.x * dx + az.y * dy + az.z * dz) * e[2];
	}
	// The closest other prop touching (or nearly touching) the held one, and where they'd join.
	findGlue() {
		const H = this.held; if (!H || H.parts.length >= 16) return null;
		let best = null;
		const hp = H.body.position;
		for (const G of this.props) {
			if (G === H || !G.inWorld) continue;
			const gp = G.body.position;
			if (Math.hypot(gp.x - hp.x, gp.y - hp.y, gp.z - hp.z) > H.R + G.R + 0.6) continue;
			for (const a of H.parts) {
				const A = this.partPose(H, a);
				for (const g of G.parts) {
					const B = this.partPose(G, g);
					let dx = B.pos.x - A.pos.x, dy = B.pos.y - A.pos.y, dz = B.pos.z - A.pos.z; const d = Math.hypot(dx, dy, dz) || 1e-6;
					dx /= d; dy /= d; dz /= d;
					const ea = this.extentAlong(a, A.q, dx, dy, dz), eb = this.extentAlong(g, B.q, dx, dy, dz), gap = d - ea - eb;
					if (gap < 0.45 && (!best || gap < best.gap)) {
						const m = ea + Math.max(0, gap) / 2;
						best = { other: G, gap, point: new THREE.Vector3(A.pos.x + dx * m, A.pos.y + dy * m, A.pos.z + dz * m) };
					}
				}
			}
		}
		return best;
	}
	// Rebuild a group's rigid body from a list of parts at the given world poses.
	makeBody(p, parts, poses, vel, angVel) {
		let M = 0; const c = new CANNON.Vec3();
		parts.forEach((part, i) => { M += part.K.mass; c.x += poses[i].pos.x * part.K.mass; c.y += poses[i].pos.y * part.K.mass; c.z += poses[i].pos.z * part.K.mass; });
		c.scale(1 / M, c);
		const q = poses[0].q, qi = q.conjugate();
		const body = new CANNON.Body({ mass: M, material: parts.some(x => x.K.float < 1) ? this.pm.wood : this.pm.stone,
			collisionFilterGroup: G_PROP, collisionFilterMask: G_TERRAIN | G_PROP | G_PLAYER, linearDamping: 0.05, angularDamping: 0.15, sleepSpeedLimit: 0.45, sleepTimeLimit: 0.4 });
		let R = 0, dmg = 0, vol = 0, fl = 0;
		parts.forEach((part, i) => {
			const rel = poses[i].pos.vsub(c); part.off = qi.vmult(rel); part.q = qi.mult(poses[i].q); part.q.normalize();
			body.addShape(part.shape, part.off, part.q);
			R = Math.max(R, part.off.length() + Math.hypot(...part.K.ext)); dmg = Math.max(dmg, part.K.dmg);
			vol += part.K.mass / part.K.float; fl += part.K.mass;
		});
		body.position.copy(c); body.quaternion.copy(q);
		if (vel) body.velocity.copy(vel); if (angVel) body.angularVelocity.copy(angVel);
		body.userData = p;
		p.body = body; p.parts = parts; p.R = R;
		p.kind = parts.length > 1 ? 'contraption' : parts[0].kind; p.mesh = parts[0].mesh;
		body.updateAABB();
		const h = parts.length > 1 ? (body.aabb.upperBound.y - body.aabb.lowerBound.y) / 2 : parts[0].K.h;
		p.K = parts.length > 1 ? { mass: M, float: M / vol, dmg: dmg * (1 + 0.12 * (parts.length - 1)), h, ext: [R, R, R] } : parts[0].K;
		return body;
	}
	glue(target) {
		const H = this.held, G = target.other; if (!H || !G) return false;
		const parts = [...H.parts, ...G.parts], poses = parts.map(part => this.partPose(part.ownerTmp = H.parts.includes(part) ? H : G, part));
		const v = H.body.velocity.clone();
		this.world.removeBody(H.body); if (G.inWorld) this.world.removeBody(G.body);
		G.inWorld = false; this.props.splice(this.props.indexOf(G), 1);
		this.makeBody(H, parts, poses, v);
		this.world.addBody(H.body); H.inWorld = true;
		H.body.collisionFilterMask = G_TERRAIN | G_PROP; H.body.linearDamping = 0.6; H.body.angularDamping = 0.9;
		this.holdQ.copy(H.body.quaternion);
		return true;
	}
	// Break a contraption back into its pieces.
	unglue(p) {
		if (p.parts.length < 2) return [];
		const poses = p.parts.map(part => this.partPose(p, part)), v = p.body.velocity.clone(), parts = p.parts;
		if (this.held === p) this.release();
		this.world.removeBody(p.body); p.inWorld = false;
		this.props.splice(this.props.indexOf(p), 1);
		const out = [];
		parts.forEach((part, i) => {
			const np = { kind: part.kind, K: part.K, mesh: part.mesh, parts: [], inWorld: false, hitCd: 0.3, home: p.home };
			part.off = new CANNON.Vec3(); part.q = new CANNON.Quaternion();
			const body = new CANNON.Body({ mass: part.K.mass, shape: part.shape, material: part.K.float < 1 ? this.pm.wood : this.pm.stone,
				collisionFilterGroup: G_PROP, collisionFilterMask: G_TERRAIN | G_PROP | G_PLAYER, linearDamping: 0.05, angularDamping: part.kind === 'boulder' ? 0.25 : 0.1, sleepSpeedLimit: 0.45, sleepTimeLimit: 0.4 });
			body.position.copy(poses[i].pos); body.quaternion.copy(poses[i].q);
			const away = poses[i].pos.vsub(p.body.position); away.normalize();
			body.velocity.set(v.x + away.x * 2, v.y + 2 + away.y, v.z + away.z * 2);
			body.userData = np; np.body = body; np.parts = [part]; np.R = Math.hypot(...part.K.ext);
			this.props.push(np); this.world.addBody(body); np.inWorld = true; out.push(np);
		});
		return out;
	}

	// Scatter props around the isle. Deterministic, so the same island gets the same props.
	populate() {
		const r = rng(5151), ok = (x, z, pad = 2) => getHeight(x, z) > 0.8 && slopeY(x, z) > 0.88 && !inZone(x, z, -8) && Math.abs(x) < HALF - 40 && Math.abs(z) < HALF - 40 && this.clearOf(x, z, 2);
		const pile = (cx, cz, list, spread = 6) => {
			for (const kind of list) for (let t = 0; t < 30; t++) {
				const x = cx + (r() - 0.5) * spread * 2, z = cz + (r() - 0.5) * spread * 2;
				if (getHeight(x, z) > 0.6 && slopeY(x, z) > 0.85 && this.clearOf(x, z, 1.6)) { this.add(kind, x, z); break; }
			}
		};
		// Builder's yard just outside Oakvale: everything you need to try stacking and bridging
		const ov = VILLAGES[0];
		this.yard = null;
		for (let t = 0; t < 240 && !this.yard; t++) {
			const a = -0.6 + t * 0.37, d = ov.r + 8 + (t % 7) * 4, x = ov.x + Math.sin(a) * d, z = ov.z + Math.cos(a) * d;
			let flat = this.clearOf(x, z, 11); for (let i = -2; i <= 2 && flat; i++) for (let j = -2; j <= 2 && flat; j++) if (!(getHeight(x + i * 3, z + j * 3) > 1 && slopeY(x + i * 3, z + j * 3) > 0.9)) flat = false;
			if (flat) this.yard = { x, z };
		}
		if (this.yard) {
			const { x, z } = this.yard;
			for (let i = 0; i < 3; i++) this.add('crate', x - 3 + i * 1.5, z - 3, { yaw: 0 });
			this.add('crate', x - 2.25, z - 3, { y: getHeight(x - 2.25, z - 3) + 1.85, yaw: 0.3 });
			for (let i = 0; i < 4; i++) this.add('plank', x + 3, z - 2 + i * 0.1, { y: getHeight(x + 3, z - 2) + 0.15 + i * 0.25, yaw: 0 });
			for (let i = 0; i < 3; i++) this.add('log', x - 3 + i * 1.0, z + 3, { yaw: 0 });
			this.add('boulder', x + 4, z + 3.5);
			this.add('slab', x + 0.5, z + 1);
		}
		for (const v of VILLAGES.slice(1)) pile(v.x + v.r * 0.9, v.z, ['crate', 'crate', 'crate', 'plank', 'plank', 'log']);
		// bandit camps: crates of loot and boulders to roll down on them
		for (const c of CAMPS) {
			pile(c.x, c.z, ['crate', 'crate', 'crate'], 14);
			for (let k = 0; k < 2; k++) { const a = r() * Math.PI * 2; pile(c.x + Math.sin(a) * 30, c.z + Math.cos(a) * 30, ['boulder'], 8); }
		}
		// the wilds: boulders on hillsides, fallen logs in the woods, driftwood on the shore
		let n = 0;
		for (let t = 0; t < 4000 && n < 34; t++) {
			const x = (r() - 0.5) * (HALF * 2 - 120), z = (r() - 0.5) * (HALF * 2 - 120);
			if (!ok(x, z)) continue;
			const b = biomeAt(x, z).biome.id, h = getHeight(x, z);
			if (h > 22 && r() < 0.6) { this.add('boulder', x, z); n++; }
			else if ((b === 'autumn' || b === 'meadow' || b === 'swamp' || b === 'snow') && r() < 0.35) { this.add('log', x, z); n++; }
		}
		n = 0;
		for (let t = 0; t < 6000 && n < 14; t++) {
			const x = (r() - 0.5) * (HALF * 2 - 120), z = (r() - 0.5) * (HALF * 2 - 120), h = getHeight(x, z);
			if (h < 0.7 || h > 2.2 || slopeY(x, z) < 0.85 || inZone(x, z, -4) || !this.clearOf(x, z, 2)) continue;
			if (getHeight(x + 8, z) > 0 && getHeight(x - 8, z) > 0 && getHeight(x, z + 8) > 0 && getHeight(x, z - 8) > 0) continue; // not near water
			this.add(r() < 0.5 ? 'plank' : 'log', x, z); n++;
		}
	}

	clearOf(x, z, r) { // no trees, rocks or buildings within r
		for (const l of colliders.grid.values()) for (let k = 0; k < l.length; k += 3) if ((l[k] - x) ** 2 + (l[k + 1] - z) ** 2 < (r + l[k + 2]) ** 2) return false;
		for (const b of colliders.boxes) if (Math.hypot(b.x - x, b.z - z) < r + b.br) return false;
		return true;
	}

	// ---------------------------------------------------------------- terrain patch
	rebuildPatch(cx, cz) {
		const w = this.world;
		if (this.patch) w.removeBody(this.patch);
		for (const s of this.statics) w.removeBody(s);
		this.statics.length = 0;
		// align the patch with the terrain mesh grid so the two surfaces match
		const x0 = -HALF + Math.round((cx - PATCH_SPAN / 2 + HALF) / CELL) * CELL, z1 = -HALF + Math.round((cz + PATCH_SPAN / 2 + HALF) / CELL) * CELL;
		const data = [];
		for (let i = 0; i < PATCH_N; i++) { const row = []; for (let j = 0; j < PATCH_N; j++) row.push(Math.max(-30, getHeight(x0 + i * PATCH_ES, z1 - j * PATCH_ES))); data.push(row); }
		const hf = new CANNON.Heightfield(data, { elementSize: PATCH_ES });
		const body = new CANNON.Body({ mass: 0, material: this.groundMat, collisionFilterGroup: G_TERRAIN, collisionFilterMask: G_PROP });
		body.addShape(hf);
		body.position.set(x0, 0, z1);
		body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
		w.addBody(body);
		this.patch = body;
		this.pcx = x0 + PATCH_SPAN / 2; this.pcz = z1 - PATCH_SPAN / 2;
		// trees, rocks and buildings become static colliders so props stack against them
		const R = PATCH_SPAN / 2 + 2;
		const addStatic = (shape, x, y, z, rot = 0) => {
			const b = new CANNON.Body({ mass: 0, shape, material: this.groundMat, collisionFilterGroup: G_TERRAIN, collisionFilterMask: G_PROP });
			b.position.set(x, y, z); if (rot) b.quaternion.setFromEuler(0, rot, 0);
			w.addBody(b); this.statics.push(b);
		};
		for (const l of colliders.grid.values()) for (let k = 0; k < l.length; k += 3) {
			const x = l[k], z = l[k + 1], rr = l[k + 2];
			if (Math.abs(x - this.pcx) > R || Math.abs(z - this.pcz) > R) continue;
			addStatic(new CANNON.Cylinder(rr, rr, 7, 8), x, getHeight(x, z) + 2.5, z);
		}
		for (const b of colliders.boxes) {
			if (Math.abs(b.x - this.pcx) > R + b.br || Math.abs(b.z - this.pcz) > R + b.br) continue;
			addStatic(new CANNON.Box(new CANNON.Vec3(b.hw, 4, b.hd)), b.x, getHeight(b.x, b.z) + 3, b.z, b.rot);
		}
	}

	// ---------------------------------------------------------------- queries for the player controller
	// Top of the prop under (x, z), if it is no more than `step` above the feet.
	supportAt(x, z, footY, step = 0.55) {
		this._a.set(x, footY + step, z); this._b.set(x, footY - 4, z);
		this._ray.reset();
		this.world.raycastClosest(this._a, this._b, { collisionFilterMask: G_PROP, skipBackfaces: true }, this._ray);
		if (!this._ray.hasHit || this._ray.hitNormalWorld.y < 0.45) return null;
		return { y: this._ray.hitPointWorld.y, prop: this._ray.body.userData };
	}
	// Is there a prop in the way at body height?
	blockedAt(x, z, footY) {
		this._a.set(x, footY + 1.7, z); this._b.set(x, footY + 0.56, z);
		this._ray.reset();
		this.world.raycastClosest(this._a, this._b, { collisionFilterMask: G_PROP }, this._ray);
		const hit = this._ray.hasHit && this._ray.body.userData !== this.held;
		this.lastHit = hit ? this._ray.body.userData : null;
		return hit;
	}

	// ---------------------------------------------------------------- weight
	// How hard a prop is to move. Round things (boulders, logs on their side) roll, so they push as if lighter.
	effort(p) {
		const round = p.parts.length === 1 && (p.kind === 'boulder' || p.kind === 'log');
		return p.K.mass * (round ? (p.kind === 'boulder' ? 0.7 : 0.5) : 1);
	}
	// Walking into a prop pushes it: the speed you can keep up (0 = won't budge) and the stamina it costs per second.
	pushInfo(p) {
		const e = this.effort(p);
		if (e > PUSH_MAX) return { k: 0, drain: 0, e };
		return { k: 0.9 / (1 + (e / 50) ** 2), drain: Math.max(0, e - 30) * 0.35, e };
	}
	// Shove a prop along (dx, dz) at `speed` m/s, keeping whatever it is doing vertically.
	push(p, dx, dz, speed, dt) {
		const b = p.body; b.wakeUp();
		const l = Math.hypot(dx, dz) || 1, a = 1 - Math.exp(-25 * dt); // fast enough to beat ground friction
		b.velocity.x += (dx / l * speed - b.velocity.x) * a;
		b.velocity.z += (dz / l * speed - b.velocity.z) * a;
	}
	// a word for how heavy something feels
	weightWord(p) { const e = this.effort(p); return e > PUSH_MAX ? 'too heavy to push' : e > 60 ? 'very heavy' : e > 30 ? 'heavy' : e > 15 ? 'light' : 'very light'; }

	// ---------------------------------------------------------------- grabbing
	// Ray from the camera through the crosshair; returns the prop it hits.
	pick(camera) {
		const o = camera.position, d = new THREE.Vector3(); camera.getWorldDirection(d);
		this._a.set(o.x, o.y, o.z); this._b.set(o.x + d.x * GRAB_RANGE, o.y + d.y * GRAB_RANGE, o.z + d.z * GRAB_RANGE);
		this._ray.reset();
		this.world.raycastClosest(this._a, this._b, { collisionFilterMask: G_PROP | G_TERRAIN }, this._ray);
		if (this._ray.hasHit && this._ray.body.userData) return { prop: this._ray.body.userData, dist: this._ray.distance };
		// near miss: take the prop closest to the crosshair, if it's within a few degrees
		const limit = this._ray.hasHit ? this._ray.distance + 2 : GRAB_RANGE;
		let best = null, bestA = Infinity;
		for (const p of this.props) {
			if (!p.inWorld) continue;
			const b = p.body.position, vx = b.x - o.x, vy = b.y - o.y, vz = b.z - o.z, dist = Math.hypot(vx, vy, vz);
			if (dist > limit || dist < 1) continue;
			const cos = (vx * d.x + vy * d.y + vz * d.z) / dist; if (cos <= 0) continue;
			const ang = Math.acos(Math.min(1, cos)) - Math.atan((p.K.h + 0.5) / dist);
			if (ang < 0.05 && ang < bestA) { bestA = ang; best = { prop: p, dist }; }
		}
		return best;
	}
	grab(p, camera, playerPos) {
		this.held = p; this.target = null;
		const b = p.body; b.wakeUp();
		b.collisionFilterMask = G_TERRAIN | G_PROP; // never shove the player with what they hold
		b.linearDamping = 0.6; b.angularDamping = 0.9;
		this.holdQ.copy(b.quaternion);
		// keep it at the distance you grabbed it from, measured from the player
		this.holdDist = THREE.MathUtils.clamp(Math.hypot(b.position.x - playerPos.x, b.position.y - playerPos.y - 1.2, b.position.z - playerPos.z), HOLD_MIN, HOLD_MAX);
		this.holdLift = 0;
	}
	release() {
		const p = this.held; if (!p) return null;
		const b = p.body;
		b.collisionFilterMask = G_TERRAIN | G_PROP | G_PLAYER;
		b.linearDamping = 0.05; b.angularDamping = p.kind === 'boulder' ? 0.25 : 0.1;
		this.held = null;
		return p;
	}
	nudge(delta) { this.holdDist = THREE.MathUtils.clamp(this.holdDist + delta, HOLD_MIN, HOLD_MAX); }
	turn(axis, angle) { // rotate the held prop about a world axis
		const q = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(axis.x, axis.y, axis.z), angle);
		this.holdQ = q.mult(this.holdQ); this.holdQ.normalize();
	}
	setHoldPoint(camera, playerPos) {
		const d = new THREE.Vector3(); camera.getWorldDirection(d);
		// aim along the camera ray, but measure the distance from the player's chest
		const cx = playerPos.x, cy = playerPos.y + 1.2, cz = playerPos.z;
		const ox = camera.position.x - cx, oy = camera.position.y - cy, oz = camera.position.z - cz;
		const bq = ox * d.x + oy * d.y + oz * d.z, cq = ox * ox + oy * oy + oz * oz - this.holdDist * this.holdDist;
		const t = -bq + Math.sqrt(Math.max(0, bq * bq - cq));
		let x = camera.position.x + d.x * t, y = camera.position.y + d.y * t, z = camera.position.z + d.z * t;
		const floor = getHeight(x, z) + this.held.K.h + 0.1;
		if (y < floor) y = floor;
		this.holdPoint.set(x, y, z);
	}
	preStep() {
		const p = this.held; if (!p) return;
		const b = p.body, dt = this.world.dt > 0 ? this.world.dt : 1 / 60;
		b.wakeUp();
		// steer the body towards the hold point (velocity servo, which also cancels gravity)
		const wk = THREE.MathUtils.clamp(40 / p.K.mass, 0.3, 1), k = 12 * wk, max = 26 * wk; // heavy props lag behind and swing slower
		let vx = (this.holdPoint.x - b.position.x) * k, vy = (this.holdPoint.y - b.position.y) * k, vz = (this.holdPoint.z - b.position.z) * k;
		const l = Math.hypot(vx, vy, vz); if (l > max) { vx *= max / l; vy *= max / l; vz *= max / l; }
		b.velocity.set(vx, vy + 24 * dt, vz);
		// and its orientation towards holdQ
		const qe = this.holdQ.mult(b.quaternion.conjugate());
		if (qe.w < 0) { qe.x = -qe.x; qe.y = -qe.y; qe.z = -qe.z; qe.w = -qe.w; }
		const s = Math.sqrt(1 - Math.min(1, qe.w * qe.w));
		const ang = 2 * Math.acos(Math.min(1, qe.w));
		if (s > 1e-4) b.angularVelocity.set(qe.x / s * ang * 10, qe.y / s * ang * 10, qe.z / s * ang * 10);
		else b.angularVelocity.set(0, 0, 0);
	}

	// ---------------------------------------------------------------- simulation
	update(dt, playerPos, playerVel) {
		this.time += dt;
		if (Math.hypot(playerPos.x - this.pcx, playerPos.z - this.pcz) > RECENTER) this.rebuildPatch(playerPos.x, playerPos.z);
		// only props near the player live in the physics world
		if ((this.activeT -= dt) <= 0) {
			this.activeT = 0.4;
			for (const p of this.props) {
				const b = p.body, near = Math.abs(b.position.x - this.pcx) < ACTIVE_R && Math.abs(b.position.z - this.pcz) < ACTIVE_R;
				if (near && !p.inWorld) {
					const gy = getHeight(b.position.x, b.position.z) + p.K.h * 0.5;
					if (b.position.y < gy) b.position.y = gy + p.K.h;
					this.world.addBody(b); p.inWorld = true;
				} else if (!near && p.inWorld && p !== this.held) { this.world.removeBody(b); p.inWorld = false; }
			}
		}
		const pb = this.playerBody;
		pb.position.set(playerPos.x, playerPos.y + 1.0, playerPos.z);
		pb.velocity.set(playerVel.x, playerVel.y, playerVel.z);
		// water: wood floats, stone sinks slowly
		for (const p of this.props) {
			if (!p.inWorld) continue;
			const b = p.body;
			let sub = 0;
			if (p !== this.held && b.position.y - p.R < 0.1) for (const part of p.parts) { // buoyancy, part by part so rafts sit level
				const wy = p.parts.length === 1 ? b.position.y : this.partPose(p, part).pos.y, h = part.K.h;
				const s = THREE.MathUtils.clamp((0.05 - (wy - h)) / (2 * h), 0, 1); if (s <= 0) continue;
				const imp = part.K.mass * 24 * s / part.K.float * dt;
				if (p.parts.length === 1) b.velocity.y += imp / part.K.mass;
				else { const rel = this.partPose(p, part).pos.vsub(b.position); b.applyImpulse(new CANNON.Vec3(0, imp, 0), rel); }
				sub = Math.max(sub, s);
			}
			if (sub > 0) {
				b.wakeUp();
				const drag = Math.exp(-2.5 * sub * dt); b.velocity.scale(drag, b.velocity); b.angularVelocity.scale(Math.exp(-2 * sub * dt), b.angularVelocity);
				if (p.K.float < 1 && this.time % 2 < dt) { b.velocity.x += (Math.random() - 0.5) * 0.3; b.velocity.z += (Math.random() - 0.5) * 0.3; } // a gentle drift
			}
			p.hitCd -= dt;
		}
		this.world.step(1 / 60, dt, 2); // at most two steps a frame, so a slow frame can't make the next one slower
		for (const p of this.props) {
			if (!p.inWorld) continue;
			const b = p.body;
			// safety net: anything that tunnels through the ground pops back up
			const gy = getHeight(b.position.x, b.position.z);
			if (b.position.y < gy - 1.5 && gy > -25) { b.position.y = gy + p.K.h + 0.1; b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0); }
			if (b.sleepState !== CANNON.Body.SLEEPING || p === this.held) this.sync(p);
		}
	}

	// visuals for the aiming / holding state; `palm` is the gauntlet's world position
	updateFx(camera, palm, clock) {
		const show = this.held || this.target, gt = this.glueTarget;
		const meshes = show ? show.parts.map(x => x.mesh) : [];
		if (gt) for (const x of gt.other.parts) meshes.push(x.mesh);
		while (this.glows.length < meshes.length) { const g = new THREE.Mesh(this.geos.crate, this.glowMat); this.scene.add(g); this.glows.push(g); }
		this.glows.forEach((g, i) => {
			const m = meshes[i]; g.visible = !!m; if (!m) return;
			g.geometry = m.geometry; g.position.copy(m.position); g.quaternion.copy(m.quaternion);
			g.scale.setScalar(m.geometry === this.geos.plank ? 1.08 : 1.12);
		});
		this.glowMat.opacity = (this.held ? 0.38 : 0.22) + Math.sin(clock * 8) * 0.06;
		this.glueMark.visible = !!gt;
		if (gt) { this.glueMark.position.copy(gt.point); this.glueMark.scale.setScalar(1 + Math.sin(clock * 12) * 0.25); }
		this.beam.visible = !!this.held && !!palm;
		this.shadowMark.visible = !!this.held;
		if (this.held) {
			const bp = (this._bp || (this._bp = new THREE.Vector3())).copy(this.held.body.position);
			if (palm) {
				this.beam.position.copy(palm);
				const len = palm.distanceTo(bp);
				this.beam.lookAt(bp); this.beam.scale.set(1, 1, len);
				this.beam.material.opacity = 0.45 + Math.sin(clock * 20) * 0.12;
			}
			const s = this.supportBelow(bp);
			this.shadowMark.position.set(bp.x, s + 0.05, bp.z);
			const sc = 1 + Math.sin(clock * 6) * 0.1; this.shadowMark.scale.set(sc * (this.held.K.h + 0.7), 1, sc * (this.held.K.h + 0.7));
		}
	}
	supportBelow(pos) {
		this._a.set(pos.x, pos.y - this.held.K.h - 0.05, pos.z); this._b.set(pos.x, pos.y - 60, pos.z);
		this._ray.reset();
		this.world.raycastClosest(this._a, this._b, { collisionFilterMask: G_PROP | G_TERRAIN }, this._ray);
		return this._ray.hasHit ? this._ray.hitPointWorld.y : Math.max(0, getHeight(pos.x, pos.z));
	}
	speed(p) { return p.body.velocity.length(); }
}
