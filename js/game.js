// Emberfall Isle — a free-roam three.js brawler.
// Every character and creature is a model from threejs.org/examples, and every enemy,
// villager, horse and bird is an instance made with SkeletonUtils.clone().
import * as THREE from 'three';
import { smoothNormals, lump } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeSky } from './sky.js';
import { Water } from 'three/addons/objects/Water.js';
import {
	buildWorld, getHeight, resolveCollision, updateWorld, inZone, slopeY, rng, smoothstep, HOUSES,
	VILLAGES, CAMPS, FORTRESS, SHRINES, CHESTS, TOWERS, CAVES, fires, MATS, WORLD_SIZE, HALF, BIOMES, biomeWeights, biomeAt, setNightGlow,
	PLATEAU, PLATEAU_BITS, inPlateau, cragTop, WARDEN, TERRAIN,
} from './world.js';
import { Particles, FloatText } from './fx.js';
import { Sfx } from './audio.js';
import { Ultrahand } from './ultrahand.js';
import { Cues } from './cues.js';
import { CREATURES, startCrumble, updateCrumble, rotlingHold, goblinClub, goblinBowMesh } from './creatures.js';
import { PAINT, HAZE, HAZE_FAR, rim, makeGrass, textureAverage, HERO_VIEW } from './look.js';

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const lerpAngle = (a, b, t) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return a + d * t; };
const rand = (a, b) => a + Math.random() * (b - a);
const SAVE_KEY = 'emberfall-isle-save-v1';
const DAY_LENGTH = 48 * 60; // seconds for a full cycle: 24 minutes of day, then 24 of night

// ============================================================== renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
// phones and tablets: touch controls, and fewer pixels (their screens are dense and their GPUs small)
const TOUCH = new URLSearchParams(location.search).has('touch') || matchMedia('(pointer: coarse)').matches;
const MAX_DPR = TOUCH ? 1.25 : 1.5;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6;
$('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbcd3e6, 140, 720);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 3000);
camera.position.set(0, 60, 120);

const sky = makeSky(scene.fog.color); // painterly dome: deep blue overhead, hazy horizon, big soft cumulus
scene.add(sky);
const skyU = sky.material.uniforms;

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5b4a33, 1.0);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 400 });
const ROOF_HIDDEN_LAYER = 6;
sun.shadow.camera.layers.enable(ROOF_HIDDEN_LAYER); // a hidden roof (hero indoors) still shades the room
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const fireLights = [];
for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xff8a3a, 0, 32, 1.4); scene.add(l); fireLights.push(l); }

// stars
{
	const n = 2500, p = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const u = Math.random() * 2 - 1, a = Math.random() * TAU, r = Math.sqrt(1 - u * u);
		p[i * 3] = r * Math.cos(a) * 1500; p[i * 3 + 1] = Math.abs(u) * 1500; p[i * 3 + 2] = r * Math.sin(a) * 1500;
	}
	const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
	var stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
	stars.frustumCulled = false;
	scene.add(stars);
}

const particles = new Particles(scene, 3500, true);
const dust = new Particles(scene, 1500, false);
const sfx = new Sfx();
const ftext = new FloatText($('hud'), camera);
let cues = null; // wordless cues (js/cues.js), made once the world is loaded

// ============================================================== loading
const manager = new THREE.LoadingManager();
manager.onProgress = (url, loaded, total) => {
	$('loadbar').firstElementChild.style.width = (loaded / total * 100) + '%';
	$('loadtxt').textContent = `Loading ${url.split('/').pop()} (${loaded}/${total})`;
};
const gltfLoader = new GLTFLoader(manager);
const texLoader = new THREE.TextureLoader(manager);

// People are Quaternius' Ultimate Modular Men & Women (CC0, quaternius.com): one shared rig, 24 clips each.
const PEOPLE = 'assets/models/people/';
const MODEL_DEFS = {
	hero: { url: PEOPLE + 'Man_Adventurer.glb', height: 1.62, yaw: 0, human: true },
	man_farmer: { url: PEOPLE + 'Man_Farmer.glb', height: 1.72, yaw: 0, human: true },
	man_worker: { url: PEOPLE + 'Man_Worker.glb', height: 1.75, yaw: 0, human: true },
	man_king: { url: PEOPLE + 'Man_King.glb', height: 1.78, yaw: 0, human: true },
	woman_adventurer: { url: PEOPLE + 'Woman_Adventurer.glb', height: 1.64, yaw: 0, human: true },
	woman_medieval: { url: PEOPLE + 'Woman_Medieval.glb', height: 1.62, yaw: 0, human: true },
	woman_witch: { url: PEOPLE + 'Woman_Witch.glb', height: 1.62, yaw: 0, human: true },
	woman_worker: { url: PEOPLE + 'Woman_Worker.glb', height: 1.64, yaw: 0, human: true },
	horse: { url: 'assets/models/Horse.glb', height: 2.3, yaw: 0 },
	flamingo: { url: 'assets/models/Flamingo.glb', size: 2.6, yaw: 0 },
	parrot: { url: 'assets/models/Parrot.glb', size: 1.4, yaw: 0 },
	stork: { url: 'assets/models/Stork.glb', size: 2.4, yaw: 0 },
};
// ---- performance: an object's local matrix is only recomposed when its position, rotation or scale changed,
// and its world matrix (and its children's) only when that happened or its parent moved. Most of the isle stands still.
{
	const P0 = THREE.Object3D.prototype;
	P0.updateMatrix = function () {
		const p = this.position, q = this.quaternion, s = this.scale;
		let c = this._mc;
		if (c !== undefined && c[0] === p.x && c[1] === p.y && c[2] === p.z && c[3] === q.x && c[4] === q.y && c[5] === q.z && c[6] === q.w && c[7] === s.x && c[8] === s.y && c[9] === s.z) return;
		if (c === undefined) c = this._mc = new Float64Array(10);
		c[0] = p.x; c[1] = p.y; c[2] = p.z; c[3] = q.x; c[4] = q.y; c[5] = q.z; c[6] = q.w; c[7] = s.x; c[8] = s.y; c[9] = s.z;
		this.matrix.compose(p, q, s);
		this.matrixWorldNeedsUpdate = true;
	};
}
const REFLECT_LAYER = 2; // only big scenery (terrain, sky, buildings, trees) shows in the water

const ASSETS = {};

// the game asks for robot-style clip names; people answer with their own clips
const ANIM_ALIAS = { walking: 'walk', running: 'run', punch: 'sword_slash', yes: 'interact' };
class Anim {
	constructor(root, clips) {
		this.mixer = new THREE.AnimationMixer(root);
		this.actions = {}; this.cur = null; this.name = '';
		for (const c of clips) this.actions[c.name.toLowerCase()] = this.mixer.clipAction(c);
	}
	get(name) { return this.actions[name] || this.actions[ANIM_ALIAS[name]]; }
	dur(name) { return this.get(name)?.getClip().duration ?? 1; }
	play(name, { fade = 0.2, once = false, ts = 1, force = false } = {}) {
		const a = this.get(name); if (!a) return null;
		if (this.cur === a) {
			a.setEffectiveTimeScale(ts);
			if (force) { a.reset(); a.setEffectiveTimeScale(ts); a.play(); }
			return a;
		}
		a.reset(); a.setEffectiveTimeScale(ts); a.setEffectiveWeight(1);
		a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once;
		if (this.cur) a.crossFadeFrom(this.cur, fade, false); else a.fadeIn(fade);
		a.play(); this.cur = a; this.name = name;
		return a;
	}
	update(dt) { this.mixer.update(dt); }
}

// One factory for every animated thing in the game: a SkeletonUtils.clone() of the loaded glTF.
function makeCharacter(key, { scale = 1, uniqueMats = false } = {}) {
	const A = ASSETS[key];
	const model = SkeletonUtils.clone(A.scene);
	model.scale.setScalar(A.scale * scale);
	model.rotation.y = A.yaw;
	const pivot = new THREE.Group(); pivot.add(model);
	const root = new THREE.Group(); root.add(pivot);
	const mats = [], meshes = [];
	model.traverse((o) => {
		if (!o.isMesh) return;
		o.castShadow = true; o.receiveShadow = false; meshes.push(o);
		if (uniqueMats) {
			if (Array.isArray(o.material)) { o.material = o.material.map(m => m.clone()); mats.push(...o.material); }
			else { o.material = o.material.clone(); mats.push(o.material); }
		}
	});
	const anim = A.clips.length ? new Anim(model, A.clips) : null;
	if (A.human) { anim.play('idle', { fade: 0 }); anim.update(0); } // the pose ASSETS[key].fit was measured in, so gear pins true
	scene.add(root);
	return { key, root, pivot, model, anim, mats, meshes, shadow: true, animAcc: 0 };
}
// Attach a prop (hat, horns, crown) to a skeleton bone so it follows the animation.
function attachToBone(c, boneName, obj, k = 1) {
	let bone = null; c.model.traverse((o) => { if (o.isBone && o.name === boneName) bone = o; });
	if (!bone) return;
	c.root.updateMatrixWorld(true);
	const s = new THREE.Vector3(); bone.getWorldScale(s);
	const holder = new THREE.Group(); holder.scale.setScalar(k / s.x); holder.add(obj);
	obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; c.meshes.push(o); } });
	bone.add(holder);
}
const propMat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, flatShading: true, ...o });
function hat(kind, color) {
	const g = new THREE.Group();
	if (kind === 'wizard') {
		const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.025, 14), propMat(color)); brim.position.y = 0.17;
		const cone = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.46, 12), propMat(color)); cone.position.y = 0.4; cone.rotation.x = -0.12;
		g.add(brim, cone);
	} else if (kind === 'straw') {
		const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.02, 16), propMat(color)); brim.position.y = 0.17;
		const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.13, 12), propMat(color)); crown.position.y = 0.24;
		const band = new THREE.Mesh(new THREE.CylinderGeometry(0.142, 0.142, 0.035, 12), propMat(0x8a2a1a)); band.position.y = 0.2;
		g.add(brim, crown, band);
	} else if (kind === 'cap') {
		const top = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 6, 0, TAU, 0, Math.PI / 2), propMat(color)); top.position.y = 0.11;
		const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.015, 10, 1, false, -Math.PI / 2, Math.PI), propMat(color)); peak.position.set(0, 0.115, 0.08);
		g.add(top, peak);
	} else if (kind === 'horns') {
		for (const sx of [-1, 1]) {
			const h = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.28, 8), propMat(0xe8dcc0, { emissive: 0x3a1000 }));
			h.position.set(sx * 0.1, 0.2, 0.02); h.rotation.z = -sx * 0.7; h.rotation.x = 0.25; g.add(h);
		}
	} else if (kind === 'crown') {
		const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.14, 0.07, 10, 1, true), propMat(0xd9a520, { metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide, emissive: 0x442200 }));
		ring.position.y = 0.2; g.add(ring);
		for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; const sp = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 5), ring.material); sp.position.set(Math.sin(a) * 0.145, 0.28, Math.cos(a) * 0.145); g.add(sp); }
	}
	return g;
}
// ============================================================== people: fitting and extra clips
// Quaternius' rig has idle/walk/run/sword_slash/death/wave… but no jump, sit or dance, so those are
// posed here: each key turns bones about the character's own axes (x = its left, y = up, z = forward),
// starting from the first frame of Idle. Every bone gets a track so nothing is left over from the last clip.
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
function poseClip(base, name, keys, loop = false) {
	const { bones, local, parentQ, hips, hipsPos, hipsScale } = base;
	const times = keys.map(k => k.t), qv = bones.map(() => []), pv = [];
	for (const k of keys) {
		bones.forEach((b, i) => {
			const turns = k.pose[b.name];
			_q1.copy(local[i]);
			if (turns) {
				_q2.identity();
				for (const [ax, deg] of turns) _q2.premultiply(new THREE.Quaternion().setFromAxisAngle(AX[ax], deg * Math.PI / 180));
				// local' = P^-1 · R · P · local, with P the parent's world rotation in the Idle pose
				const P = parentQ[i]; _q1.premultiply(P).premultiply(_q2).premultiply(_q2.copy(P).invert());
			}
			qv[i].push(_q1.x, _q1.y, _q1.z, _q1.w);
		});
		const d = new THREE.Vector3(0, (k.dy || 0) / hipsScale, (k.dz || 0) / hipsScale).applyQuaternion(_q2.copy(parentQ[bones.indexOf(hips)]).invert());
		pv.push(hipsPos.x + d.x, hipsPos.y + d.y, hipsPos.z + d.z);
	}
	const tracks = bones.map((b, i) => new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, qv[i]));
	tracks.push(new THREE.VectorKeyframeTrack(hips.name + '.position', times, pv));
	const clip = new THREE.AnimationClip(name, times[times.length - 1], tracks);
	clip.userData = { loop };
	return clip;
}
function prepHuman(A) {
	const m = SkeletonUtils.clone(A.scene); m.scale.setScalar(A.scale);
	const mixer = new THREE.AnimationMixer(m), idle = A.clips.find(c => c.name === 'Idle');
	mixer.clipAction(idle).play(); mixer.update(0); m.updateMatrixWorld(true);
	const bones = []; m.traverse(o => { if (o.isBone) bones.push(o); });
	const hips = bones.find(b => b.name === 'Hips');
	const base = {
		bones, hips, local: bones.map(b => b.quaternion.clone()), parentQ: bones.map(b => b.parent.getWorldQuaternion(new THREE.Quaternion())),
		hipsPos: hips.position.clone(), hipsScale: hips.parent.getWorldScale(new THREE.Vector3()).y,
	};
	// fit: where the joints are (character space, metres, Idle pose) and the head's box
	const at = {}; for (const b of bones) at[b.name] = b.getWorldPosition(new THREE.Vector3());
	const neckY = at.Neck.y, head = new THREE.Box3();
	m.traverse(o => { if (o.isMesh) { const bb = new THREE.Box3().setFromObject(o, true); if (bb.min.y > neckY - 0.06 && bb.max.y > at.Head.y + 0.1) head.union(bb); } }); // only meshes that reach the crown: not straps or collars
	head.min.y = Math.max(head.min.y, at.Head.y - 0.03); // the box starts at the neck: keep just the head
	A.fit = { at, head: { c: head.getCenter(new THREE.Vector3()), r: head.getSize(new THREE.Vector3()).multiplyScalar(0.5), top: head.max.y }, hipsY: at.Hips.y };
	const L = (deg) => [['x', deg]], arms = (l, r) => ({ UpperArmL: l, UpperArmR: r });
	const jump = poseClip(base, 'jump', [
		{ t: 0, pose: { UpperLegL: L(-30), UpperLegR: L(-30), LowerLegL: L(50), LowerLegR: L(50), Torso: L(12), ...arms([['x', 25]], [['x', 25]]) }, dy: -0.12 },
		{ t: 0.3, pose: { UpperLegL: L(-70), UpperLegR: L(-35), LowerLegL: L(95), LowerLegR: L(60), Torso: L(4), ...arms([['x', -70], ['z', 35]], [['x', -70], ['z', -35]]), LowerArmL: L(-30), LowerArmR: L(-30) } },
		{ t: 0.9, pose: { UpperLegL: L(-25), UpperLegR: L(-5), LowerLegL: L(45), LowerLegR: L(20), ...arms([['z', 150]], [['z', -150]]), LowerArmL: [['z', 15]], LowerArmR: [['z', -15]] } },
	]);
	const sitting = poseClip(base, 'sitting', [
		{ t: 0, pose: {} },
		{ t: 0.35, pose: { UpperLegL: [['x', -75], ['z', 22]], UpperLegR: [['x', -75], ['z', -22]], LowerLegL: L(80), LowerLegR: L(80), Torso: L(8),
			...arms([['x', -40], ['z', -8]], [['x', -40], ['z', 8]]), LowerArmL: L(-45), LowerArmR: L(-45) }, dy: -0.04 },
	]);
	const up = (s) => [['z', s * 155]], low = (s) => [['z', s * 25]];
	const dance = poseClip(base, 'dance', [
		{ t: 0, pose: { ...arms(up(1), low(-1)), Torso: [['z', -6]], UpperLegR: L(-10), LowerLegR: L(20) } },
		{ t: 0.3, pose: { ...arms(L(-40), L(-40)), LowerArmL: L(-70), LowerArmR: L(-70), Torso: L(4) }, dy: -0.06 },
		{ t: 0.6, pose: { ...arms(low(1), up(-1)), Torso: [['z', 6]], UpperLegL: L(-10), LowerLegL: L(20) } },
		{ t: 0.9, pose: { ...arms(L(-40), L(-40)), LowerArmL: L(-70), LowerArmR: L(-70), Torso: L(4) }, dy: -0.06 },
		{ t: 1.2, pose: { ...arms(up(1), low(-1)), Torso: [['z', -6]], UpperLegR: L(-10), LowerLegR: L(20) } },
	], true);
	const glide = poseClip(base, 'glide', [
		{ t: 0, pose: {} },
		{ t: 0.3, pose: { ...arms([['z', 168], ['x', -8]], [['z', -168], ['x', -8]]), LowerArmL: [['z', -12]], LowerArmR: [['z', 12]], UpperLegL: L(-12), UpperLegR: L(6), LowerLegL: L(25), LowerLegR: L(12) } },
	]);
	// climb: hand over hand. One arm reaches high while the other pulls down to the chest, and the opposite knee steps up
	const reachL = { UpperArmL: [['z', 150], ['x', -15]], LowerArmL: [['z', -20]], UpperArmR: [['x', -35], ['z', -20]], LowerArmR: L(-75),
		UpperLegR: L(-55), LowerLegR: L(75), UpperLegL: L(8), LowerLegL: L(12), Torso: [['y', 8], ['x', 6]], Head: L(-14) };
	const reachR = { UpperArmR: [['z', -150], ['x', -15]], LowerArmR: [['z', 20]], UpperArmL: [['x', -35], ['z', 20]], LowerArmL: L(-75),
		UpperLegL: L(-55), LowerLegL: L(75), UpperLegR: L(8), LowerLegR: L(12), Torso: [['y', -8], ['x', 6]], Head: L(-14) };
	const climb = poseClip(base, 'climb', [
		{ t: 0, pose: reachL, dy: -0.03 }, { t: 0.5, pose: reachR, dy: -0.03 }, { t: 1, pose: reachL, dy: -0.03 },
	], true);
	A.clips.push(jump, sitting, dance, glide, climb);
}
// a group modelled in character space (metres above the feet, facing +Z) is pinned to a bone with pinToBone();
// heads and hats use the measured head box so they fit any of the people
function fitOf(c) { return ASSETS[c.key].fit; }
function headTop(c) { // the top of the visible head (hats or crowns may have been hidden since the fit was measured)
	const F = fitOf(c), bb = new THREE.Box3(); let top = -Infinity;
	c.root.updateMatrixWorld(true);
	for (const o of c.meshes) {
		if (!o.isSkinnedMesh || !o.visible) continue;
		bb.setFromObject(o, true); bb.applyMatrix4(c.root.matrixWorld.clone().invert());
		if (bb.min.y > F.at.Neck.y - 0.06 && bb.max.y > F.at.Head.y + 0.1) top = Math.max(top, bb.max.y);
	}
	return top > 0 ? top : F.head.top;
}
function headGear(c, obj, { lift = 0, scale = 1 } = {}) {
	const F = fitOf(c), g = new THREE.Group();
	obj.scale.multiplyScalar(scale); obj.position.add(new THREE.Vector3(F.head.c.x, headTop(c) + lift, F.head.c.z));
	g.add(obj); pinToBone(c, 'Head', g); return g;
}
// re-dye or hide parts of a person by material name (meshes are split one material each)
function dress(c, fn) { c.root.updateMatrixWorld(true); for (const o of c.meshes.slice()) { const m = o.material; const r = fn(m.name, o, m); if (r === false) o.visible = false; else if (typeof r === 'number') m.color.setHex(r); } }

function setShadow(c, on) { if (c.shadow === on) return; c.shadow = on; for (const m of c.meshes) m.castShadow = on; }
function removeCharacter(c) { scene.remove(c.root); for (const m of c.mats) m.dispose(); }

// ============================================================== world
let world, water, grass = null;
// ---- performance: scenery too small or too far to matter is skipped, checked a few times a second
const CULL = { small: [], tiles: [], t: 0 };
function meshRadius(m) { if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere(); return m.geometry.boundingSphere.radius * m.matrixWorld.getMaxScaleOnAxis(); }
function setupCulling() {
	world.root.updateMatrixWorld(true);
	const roofs = new Set(HOUSES.flatMap(h => h.roof));
	world.root.traverse(m => {
		if (m.userData.cardTile) CULL.tiles.push(m);
		else if (m.isMesh && !m.isInstancedMesh && !roofs.has(m) && m.layers.mask === 1) { const r = meshRadius(m); if (r < 4) CULL.small.push({ m, far: 15 + r * 110 }); }
	});
}
function updateCulling(dt) {
	if ((CULL.t -= dt) > 0) return; CULL.t = 0.25;
	const c = camera.position, q = new THREE.Vector3();
	for (const t of CULL.tiles) { const b = t.boundingSphere; t.visible = Math.hypot(b.center.x - c.x, b.center.z - c.z) - b.radius < 136; }
	for (const s of CULL.small) { q.copy(s.m.geometry.boundingSphere.center).applyMatrix4(s.m.matrixWorld); s.m.layers.mask = q.distanceTo(c) < s.far ? 1 : 0; }
}

// ============================================================== game state
const keys = {};
let running = false, paused = false, dialogOpen = false, mapOpen = false, locked = false;
let clock = 0, dayTime = 0.3, dayCount = 1, isNight = false, dayF = 1;
let hitStop = 0, shake = 0, patrolTimer = 8, lightTimer = 0, saveTimer = 30;
let bossDefeated = false, boss = null;
const sunDir = new THREE.Vector3(), lightDir = new THREE.Vector3();
const save = loadSave();

const P = {
	root: null, anim: null, mats: [], yaw: 0, vx: 0, vz: 0, vy: 0, kx: 0, kz: 0, onGround: true,
	hp: 100, stamina: 100, lvl: 1, xp: 0, gold: 25, potions: 2, fist: 0, armor: 0,
	shrines: new Set(), rewarded: new Set(), chests: new Set(), respawn: 'oakvale',
	attack: { active: false, t: 0, dur: 0.42, hitDone: false, combo: 0, queued: false, lastEnd: -9, target: null, dir: 0 },
	dashT: 0, hurtT: 0, dashCd: 0, dashDir: { x: 0, z: 1 }, iframes: 0,
	towers: new Set(), caves: new Set(), colossi: new Set(), maxHpBonus: 0, cave: null,
	weapons: [], wi: -1, bows: [], bi: -1, shields: [], si: -1, arrows: 0, aim: null, guard: false, guardK: 0, items: {}, meals: [], buffs: { warm: 0, cool: 0, endure: 0, mighty: 0 }, lock: null, perfectT: 0, flurryT: 0, rush: null,
	gear: { owned: { wayfarer_head: 0, wayfarer_body: 0, wayfarer_legs: 0 }, eq: { head: 'wayfarer_head', body: 'wayfarer_body', legs: 'wayfarer_legs' } },
	hasGlider: true, tutCooked: false,
	lmbDown: false, lmbT: 0, charge: null, spin: null, hop: null,
	staminaDelay: 0, lastHurt: -99, dead: false, deathT: 0, mounted: null, emote: null, zone: null, kills: 0,
	get maxHp() { return 100 + (this.lvl - 1) * 15 + this.armor * 25 + (this.maxHpBonus || 0); },
	get damage() { return (12 + (this.lvl - 1) * 3 + this.fist * 5) * (1 + 0.15 * this.shrines.size) * (this.buffs.mighty > 0 ? 1.3 : 1) * (1 + 0.1 * effectCount('attack')) * (setBonus() === 'relic' ? 1.2 : 1); },
	get xpNext() { return Math.floor(80 * Math.pow(this.lvl, 1.45)); },
	get pos() { return this.root.position; },
};

function loadSave() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; } }
function saveGame(quiet) {
	if (!running) return;
	const data = {
		lvl: P.lvl, xp: P.xp, gold: P.gold, potions: P.potions, fist: P.fist, armor: P.armor,
		shrines: [...P.shrines], rewarded: [...P.rewarded], chests: [...P.chests], respawn: P.respawn,
		camps: CAMPS.filter(c => c.cleared).map(c => c.id), boss: bossDefeated, dayTime, dayCount, kills: P.kills, weapons: P.weapons, wi: P.wi, bows: P.bows, bi: P.bi, shields: P.shields, si: P.si, arrows: P.arrows, gotBow: P.gotBow, items: P.items, meals: P.meals, buffs: P.buffs, towers: [...P.towers], caves: [...P.caves], colossi: [...P.colossi], maxHpBonus: P.maxHpBonus, fog: fogToString(), gear: P.gear,
		tut: TUT.on ? TUT.i : 'done', hasGlider: P.hasGlider, tutCooked: P.tutCooked, warden: !!P.warden,
	};
	localStorage.setItem(SAVE_KEY, JSON.stringify(data));
	if (!quiet) log('💾 Game saved.');
}

// ============================================================== UI helpers
function log(msg, color) {
	const el = document.createElement('div'); el.innerHTML = msg; if (color) el.style.color = color;
	$('log').appendChild(el);
	setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 1000); }, 5000);
	while ($('log').children.length > 6) $('log').firstChild.remove();
}
let bannerTimer = 0;
function banner(title, sub = '', time = 3) {
	const b = $('banner'); b.querySelector('h1').textContent = title; b.querySelector('p').textContent = sub;
	b.classList.add('show'); bannerTimer = time;
}
function vignette() { $('vignette').style.opacity = 1; setTimeout(() => $('vignette').style.opacity = 0, 140); }

function openDialog(title, text, options) {
	dialogOpen = true;
	if (document.pointerLockElement) document.exitPointerLock();
	const d = $('dialog'); d.classList.remove('hidden');
	d.querySelector('h3').textContent = title; d.querySelector('p').innerHTML = text;
	const o = d.querySelector('.opts'); o.innerHTML = '';
	if (title !== 'Cooking Pot' && title !== 'Bag') sfx.babble(title.split(' · ')[0], 5 + Math.min(9, Math.round(text.length / 45))); // golemfolk chime as they talk
	options.forEach((opt, i) => {
		const b = document.createElement('button'); b.className = opt.alt ? 'alt' : '';
		b.innerHTML = `<span class="kbd">${i + 1}</span>${opt.label}`; b.disabled = !!opt.disabled;
		b.onclick = () => { sfx.init(); sfx.ui('select'); opt.action(); };
		o.appendChild(b);
	});
	dialogOptions = options;
}
let dialogOptions = [];
function closeDialog() { dialogOpen = false; $('dialog').classList.add('hidden'); requestLock(); }
function requestLock() {
	const c = renderer.domElement;
	try { const r = c.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch { /* headless */ }
}

// ============================================================== player
function createPlayer() {
	const c = makeCharacter('hero', { uniqueMats: true });
	Object.assign(P, { root: c.root, anim: c.anim, mats: c.mats, meshes: c.meshes, pivot: c.pivot, char: c });
	const v = VILLAGES.find(v => v.id === P.respawn) || VILLAGES[0];
	c.root.position.set(v.x + 2, getHeight(v.x + 2, v.z + 6), v.z + 6);
	P.yaw = 0;
	c.anim.play('idle'); c.anim.update(0);
	makeTunic(c);
	findPalm(c);
	makeGlider(c);
	makeWeaponMount(c);
	makeAutomaton(c);
	makeGearMounts(c);
	refreshArmorLook();
}

// ---- the hero is an automaton: a stocky golem of carved basalt blocks with copper trim. Its limbs are
// separate blocks held apart by floating amber energy orbs, and the glyphs cut into the stone glow.
// Every part is modelled in character space between two measured joints and pinned to the bone it
// rides on, so all the person clips (walk, swing, glide, dance) still drive it.
function roundedBox(w, h, d, r, seg = 3) {
	const g = new THREE.BoxGeometry(w, h, d, seg * 2, seg * 2, seg * 2), p = g.attributes.position;
	const inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r), lo = inner.clone().negate(), v = new THREE.Vector3(), c = new THREE.Vector3();
	for (let i = 0; i < p.count; i++) {
		v.fromBufferAttribute(p, i); c.copy(v).clamp(lo, inner);
		const off = v.sub(c); if (off.lengthSq() > 1e-12) off.setLength(r);
		p.setXYZ(i, c.x + off.x, c.y + off.y, c.z + off.z);
	}
	g.computeVertexNormals(); return g;
}
// style switch for comparing looks: ?golem=light, box, eyes, bouncy (several joined with commas)
const GOLEM_STYLE = new Set((new URLSearchParams(location.search).get('golem') || '').split(','));
function glyphTextures(kind, tone) { // a carved stone face: speckled basalt, an inset border groove and zigzag glyph bands
	const N = 256, cv = document.createElement('canvas'), em = document.createElement('canvas'); cv.width = cv.height = em.width = em.height = N;
	const g = cv.getContext('2d'), e = em.getContext('2d');
	const light = GOLEM_STYLE.has('light'); g.fillStyle = tone ? tone[0] : light ? '#b8a68a' : '#5b5f6b'; g.fillRect(0, 0, N, N); e.fillStyle = '#000'; e.fillRect(0, 0, N, N);
	for (let i = 0; i < 2600; i++) { const s = Math.random(); g.fillStyle = `rgba(${s > 0.5 ? '255,255,255' : '0,0,0'},${0.04 + Math.random() * 0.06})`; g.fillRect(Math.random() * N, Math.random() * N, 1 + Math.random() * 3, 1 + Math.random() * 3); }
	const both = (fn) => { for (const [ctx, col, w] of [[g, tone ? tone[1] : light ? '#5c4a36' : '#2a2c33', 9], [e, '#fff', 4]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath(); fn(ctx); ctx.stroke(); } };
	both(c => c.rect(20, 20, N - 40, N - 40));
	if (kind === 'glyph') {
		for (const y of [92, 164]) both(c => { c.moveTo(40, y); for (let x = 40, k = 0; x <= N - 40; x += 22, k++) c.lineTo(x, y + (k % 2 ? -14 : 14)); });
		both(c => { c.moveTo(N / 2, 52); c.lineTo(N / 2 - 16, 70); c.lineTo(N / 2, 88); c.lineTo(N / 2 + 16, 70); c.closePath(); });
		both(c => { c.moveTo(N / 2, 168 + 20); c.lineTo(N / 2 - 16, 186 + 20); c.lineTo(N / 2, 204 + 20); c.lineTo(N / 2 + 16, 186 + 20); c.closePath(); });
	} else if (kind === 'lines') {
		both(c => { c.moveTo(56, N / 2); c.lineTo(N - 56, N / 2); c.moveTo(N / 2, 56); c.lineTo(N / 2, 100); c.moveTo(N / 2, N - 56); c.lineTo(N / 2, N - 100); });
	}
	const t = new THREE.CanvasTexture(cv), te = new THREE.CanvasTexture(em); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = te.anisotropy = 4;
	return { map: t, emissiveMap: te };
}
// green light that flows up through the carved grooves: every glowing material shares one clock
const FLOW = { value: 0 };
function flowing(mat, speed = 3.2, bands = 14) {
	mat.onBeforeCompile = (sh) => {
		sh.uniforms.uFlow = FLOW;
		sh.fragmentShader = 'uniform float uFlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
			`#include <emissivemap_fragment>
			#ifdef USE_MAP
			float fl = 0.5 + 0.5 * sin(vMapUv.y * ${bands.toFixed(1)} - uFlow * ${speed.toFixed(2)});
			totalEmissiveRadiance *= 0.25 + 1.5 * fl * fl;
			#endif`);
	};
	mat.customProgramCacheKey = () => 'flow' + speed + bands;
	return mat;
}
// a soft green pulse for the orbs and lenses, which have no grooves
function pulsing(mat) { mat.userData.pulse = mat.emissiveIntensity; return mat; }
// the golem's body measurements, in character space, from the hero's measured joints (also used for armour icons)
const GOLEM_PROFILE = [[0.0, 0], [0.09, 0.03], [0.19, 0.13], [0.25, 0.3], [0.27, 0.48], [0.262, 0.64], [0.225, 0.82], [0.16, 0.95], [0.14, 1]];
function golemDims(F) {
	const J = F.at, H = F.head, bx = J.Abdomen.x, bz = J.Abdomen.z, b0 = J.Hips.y - 0.1, b1 = J.Neck.y - 0.1, bh = b1 - b0;
	const potR = (f) => { for (let i = 1; i < GOLEM_PROFILE.length; i++) { const [r1, y1] = GOLEM_PROFILE[i], [r0, y0] = GOLEM_PROFILE[i - 1]; if (f <= y1) return r0 + (r1 - r0) * (f - y0) / (y1 - y0); } return 0.14; };
	return { bx, bz, b0, b1, bh, potR, hc: new THREE.Vector3(H.c.x, b1 + 0.075, H.c.z - 0.01), hr: 0.22 };
}

// ---- golem armour: three slots. The Head piece sits on the dome, the Shell wraps the pot, and the Keel
// fits round the hover tip (the golem has no legs). Every set has its own look, and the Shell you wear
// tunes the colour of the golem's inner light; a full set makes it burn brighter.
function golemArmorPiece(set, slot, D) {
	const S0 = SETS[set], S = set === 'iron' ? { ...S0, color: 0xc4ccd8 } : S0, g = new THREE.Group(), V = (x, y, z) => new THREE.Vector3(x, y, z); // bright steel reads better on a dark golem
	const add = (geo, m, pos, rot) => { const o = new THREE.Mesh(geo, m); if (pos) o.position.copy(pos); if (rot) o.rotation.set(...rot); g.add(o); return o; };
	const metal = (hex) => amat(hex, { metalness: 0.35, roughness: 0.38 }); // no environment map to reflect, so keep metals mostly diffuse
	const cloth = (hex) => amat(hex, { roughness: 0.95, flat: true });
	const glowM = (hex, k = 1.4) => amat(hex, { emissive: hex, emissiveIntensity: k, roughness: 0.4 });
	const fur = (r, n = 2) => { const f = new THREE.IcosahedronGeometry(r, n), pa = f.attributes.position; for (let i = 0; i < pa.count; i++) { const k = lump(pa.getX(i) / r * 2, pa.getY(i) / r * 2, pa.getZ(i) / r * 2, 3, 0.06); pa.setXYZ(i, pa.getX(i) * k, pa.getY(i) * k, pa.getZ(i) * k); } return smoothNormals(f); };
	const ring = (r, t, m, y, sz = 0.9) => { const o = add(new THREE.TorusGeometry(r, t, 8, 28), m, V(D.bx, y, D.bz), [Math.PI / 2, 0, 0]); o.scale.y = sz; return o; };
	const around = (n, r, y, fn) => { for (let i = 0; i < n; i++) { const a = i / n * TAU; fn(V(D.bx + Math.sin(a) * r, y, D.bz + Math.cos(a) * r * 0.9), a, i); } };
	const yAt = (f) => D.b0 + f * D.bh, rAt = (f) => D.potR(f);
	const hc = D.hc, hr = D.hr, top = hc.y + hr * 0.8;
	if (slot === 'head') {
		if (set === 'wayfarer') { // a cap of moss with three sprouts
			const cap = add(new THREE.SphereGeometry(hr * 1.07, 14, 7, 0, TAU, 0, Math.PI * 0.42), cloth(S.color), hc.clone()); cap.scale.set(1, 0.82, 0.96);
			for (let i = 0; i < 3; i++) { const l = add(new THREE.ConeGeometry(0.03, 0.12, 5), cloth(0x7cc46a), V(hc.x + (i - 1) * 0.06, top + 0.05, hc.z - 0.04 + Math.abs(i - 1) * 0.03), [0.2 * (i - 1), 0, (i - 1) * 0.4]); }
		} else if (set === 'climber') { // a strap with brass goggles pushed up and a climbing hook
			const band = add(new THREE.TorusGeometry(hr * 1.02, 0.025, 8, 28), cloth(S.color), V(hc.x, hc.y + 0.1, hc.z), [Math.PI / 2 - 0.15, 0, 0]); band.scale.y = 0.94;
			for (const sx of [-1, 1]) { const gl = add(new THREE.CylinderGeometry(0.045, 0.05, 0.05, 14), metal(S.trim), V(hc.x + sx * 0.06, hc.y + 0.15, hc.z + hr * 0.82), [Math.PI / 2 - 0.5, 0, 0]); add(new THREE.CircleGeometry(0.038, 14), amat(0x9fd8ff, { metalness: 0.2, roughness: 0.05, emissive: 0x2a6a9a, emissiveIntensity: 0.6 }), gl.position.clone().add(V(0, 0.012, 0.022)), [-0.5 + 0.0, 0, 0]); }
			add(new THREE.TorusGeometry(0.04, 0.01, 6, 12, Math.PI * 1.3), metal(0x8a8f99), V(hc.x, top + 0.06, hc.z));
		} else if (set === 'frost') { // a shaggy fur hood with a pompom
			const h = add(fur(hr * 1.12), cloth(S.color), hc.clone()); h.scale.set(1, 0.62, 0.96); h.position.y += 0.03;
			add(fur(0.05, 1), cloth(0xffffff), V(hc.x, top + 0.07, hc.z));
			ring(hr * 1.05, 0.03, cloth(S.trim), hc.y - 0.01, 0.96).position.set(hc.x, hc.y - 0.01, hc.z);
		} else if (set === 'ember') { // swept horns and a crest that glows like a coal
			for (const sx of [-1, 1]) { const hn = add(new THREE.ConeGeometry(0.035, 0.26, 7), metal(0x2a1a14), V(hc.x + sx * hr * 0.75, hc.y + 0.12, hc.z - 0.02), [-0.5, 0, -sx * 1.0]); }
			add(new THREE.BoxGeometry(0.035, 0.09, hr * 1.5), glowM(S.trim, 1.8), V(hc.x, top + 0.02, hc.z - 0.02));
			ring(hr * 1.02, 0.02, metal(S.color), hc.y + 0.02, 0.94).position.set(hc.x, hc.y + 0.02, hc.z);
		} else if (set === 'iron') { // a riveted helm with a nose guard over the visor's centre and a red plume
			const helm = add(new THREE.SphereGeometry(hr * 1.09, 16, 8, 0, TAU, 0, Math.PI * 0.5), metal(S.color), hc.clone()); helm.scale.set(1, 0.86, 0.98);
			add(new THREE.BoxGeometry(0.03, 0.12, 0.03), metal(S.color), V(hc.x, hc.y + 0.08, hc.z + hr * 1.06));
			around(10, hr * 1.08, hc.y + 0.01, (p) => add(new THREE.SphereGeometry(0.012, 6, 4), metal(S.trim), V(p.x, p.y, hc.z + (p.z - D.bz) / 0.9 * 1.0)));
			add(new THREE.ConeGeometry(0.04, 0.22, 7), cloth(0xb02020), V(hc.x, top + 0.12, hc.z - 0.06), [-0.6, 0, 0]);
		} else if (set === 'relic') { // a golden circlet with a gem that floats above the dome
			ring(hr * 1.03, 0.016, metal(0xd9a520), hc.y + 0.07, 0.94).position.set(hc.x, hc.y + 0.07, hc.z);
			add(new THREE.OctahedronGeometry(0.05, 0), glowM(S.trim, 2), V(hc.x, top + 0.12, hc.z));
			for (const sx of [-1, 1]) add(new THREE.ConeGeometry(0.02, 0.12, 4), metal(0xd9a520), V(hc.x + sx * hr * 0.95, hc.y + 0.12, hc.z), [0, 0, -sx * 0.4]);
		}
	} else if (slot === 'body') {
		if (set === 'wayfarer') { // a mossy wrap round the belly and a rope sash
			ring(rAt(0.5) + 0.02, 0.05, cloth(S.color), yAt(0.5));
			const sash = add(new THREE.TorusGeometry(rAt(0.62) + 0.015, 0.018, 6, 28), cloth(0x8a6a3a), V(D.bx, yAt(0.62), D.bz), [Math.PI / 2, 0.55, 0]); sash.scale.y = 0.9;
		} else if (set === 'climber') { // a crossed harness with a coil of rope on the back
			for (const tilt of [0.6, -0.6]) { const st = add(new THREE.TorusGeometry(rAt(0.6) + 0.02, 0.02, 6, 28), cloth(S.color), V(D.bx, yAt(0.6), D.bz), [Math.PI / 2, tilt, 0]); st.scale.y = 0.9; }
			ring(rAt(0.35) + 0.02, 0.025, cloth(S.trim), yAt(0.35));
			add(new THREE.TorusGeometry(0.08, 0.025, 6, 16), cloth(0xc8a56a), V(D.bx, yAt(0.55), D.bz - rAt(0.55) * 0.9 - 0.03));
		} else if (set === 'frost') { // a thick fur collar and a fur band
			const col = add(new THREE.TorusGeometry(rAt(0.9) + 0.04, 0.075, 7, 20), cloth(S.color), V(D.bx, yAt(0.88), D.bz), [Math.PI / 2, 0, 0]); col.scale.y = 0.9;
			ring(rAt(0.45) + 0.02, 0.04, cloth(S.color), yAt(0.45));
			ring(rAt(0.45) + 0.025, 0.012, cloth(S.trim), yAt(0.45) - 0.04);
		} else if (set === 'ember') { // two rows of red-hot scales with glowing seams
			for (const [f, off] of [[0.42, 0], [0.62, 0.5]]) around(12, rAt(f) + 0.015, yAt(f), (p, a, i) => { const sc = add(new THREE.BoxGeometry(0.1, 0.11, 0.02), metal(S.color), p, [0, a + off / 12 * TAU, 0]); sc.rotation.y = a; sc.rotation.x = -0.15; });
			ring(rAt(0.52) + 0.02, 0.01, glowM(S.trim, 2), yAt(0.52)); ring(rAt(0.72) + 0.012, 0.01, glowM(S.trim, 2), yAt(0.72));
		} else if (set === 'iron') { // a riveted plate barrel with a heavy collar
			const plate = add(new THREE.CylinderGeometry(rAt(0.72) + 0.025, rAt(0.32) + 0.025, 0.4 * D.bh, 12, 1, true), amat(S.color, { metalness: 0.35, roughness: 0.38, side: THREE.DoubleSide }), V(D.bx, yAt(0.52), D.bz)); plate.scale.z = 0.9;
			ring(rAt(0.72) + 0.03, 0.022, metal(S.trim), yAt(0.72)); ring(rAt(0.32) + 0.03, 0.022, metal(S.trim), yAt(0.32));
			around(12, rAt(0.52) + 0.035, yAt(0.52), (p) => add(new THREE.SphereGeometry(0.014, 6, 4), metal(S.trim), p));
		} else if (set === 'relic') { // gold ribs and three shards of light that hang round the pot
			ring(rAt(0.4) + 0.02, 0.014, metal(0xd9a520), yAt(0.4)); ring(rAt(0.7) + 0.02, 0.014, metal(0xd9a520), yAt(0.7));
			around(6, rAt(0.55) + 0.012, yAt(0.55), (p, a) => add(new THREE.BoxGeometry(0.018, 0.3 * D.bh, 0.018), metal(0xd9a520), p, [0, a, 0]));
			around(3, rAt(0.55) + 0.13, yAt(0.58), (p, a) => add(new THREE.OctahedronGeometry(0.045, 0), glowM(S.trim, 2.2), p, [0, a, 0.4]).scale.set(0.6, 1.4, 0.6));
		}
	} else { // keel: round the hover tip
		const ky = yAt(0.1), kr = rAt(0.1) + 0.03;
		if (set === 'wayfarer') around(8, kr + 0.01, ky, (p, a) => add(new THREE.BoxGeometry(0.035, 0.13, 0.02), amat(0x7a5a36, { roughness: 0.9 }), p, [0.35, a, 0]));
		else if (set === 'climber') around(3, kr, ky - 0.02, (p, a) => { const cl = add(new THREE.ConeGeometry(0.025, 0.16, 6), metal(0x8a8f99), p); cl.rotation.set(Math.PI - 0.5, a, 0); });
		else if (set === 'frost') around(7, kr - 0.01, ky - 0.03, (p, a, i) => add(new THREE.ConeGeometry(0.018, 0.1 + (i % 3) * 0.04, 5), amat(0xcfefff, { roughness: 0.1, metalness: 0.1, emissive: 0x3a7aa0, emissiveIntensity: 0.5 }), p, [Math.PI, 0, 0]));
		else if (set === 'ember') around(8, kr - 0.02, ky - 0.03, (p, a, i) => add(new THREE.ConeGeometry(0.03, 0.12 + (i % 2) * 0.06, 6), glowM(i % 2 ? S.trim : 0xff3a00, 2.2), p, [Math.PI, 0, 0]));
		else if (set === 'iron') { add(new THREE.CylinderGeometry(kr + 0.05, kr - 0.02, 0.05, 12), metal(S.color), V(D.bx, ky, D.bz)).scale.z = 0.9; around(8, kr + 0.04, ky + 0.028, (p) => add(new THREE.SphereGeometry(0.01, 6, 4), metal(S.trim), p)); }
		else if (set === 'relic') { ring(kr + 0.06, 0.012, metal(0xd9a520), ky - 0.04); around(5, kr + 0.06, ky - 0.04, (p, a) => add(new THREE.BoxGeometry(0.04, 0.05, 0.012), glowM(S.trim, 2), p, [0, a, 0])); }
	}
	g.traverse(o => { if (o.isMesh) o.castShadow = true; });
	return g;
}
// recolour every glowing part of the golem: its glyphs, orbs, visor, arm strands, hover haze and glider sail
function setGolemGlow(hex, boost = 1) {
	const G = P.golem; if (!G || !G.M) return;
	const c = new THREE.Color(hex), M = G.M;
	for (const k of ['body', 'head', 'arm', 'plain', 'lines']) { M[k].emissive.copy(c); M[k].emissiveIntensity = 1.5 * boost; M[k].userData.baseE = c.getHex(); M[k].userData.baseI = 1.5 * boost; }
	for (const k of ['orb', 'lens']) { M[k].emissive.copy(c); M[k].color.copy(c).lerp(new THREE.Color(0xffffff), 0.75); M[k].userData.baseE = c.getHex(); M[k].userData.pulse = (k === 'orb' ? 2.6 : 3.4) * boost; }
	M.haze.color.copy(c); M.mote.color.copy(c).lerp(new THREE.Color(0xffffff), 0.6);
	M.strand.uniforms.uC.value.copy(c);
	if (G.sail) G.sail.uniforms.uC.value.copy(c);
}
function refreshGolemArmor(c) {
	const D = P.golem.D, wob = P.golem.wob;
	// pieces are modelled in the golem's full-size rest frame, so undo the wobble group's shrink, lean and bob while pinning
	const keep = { s: wob.scale.x, p: wob.position.clone(), r: wob.rotation.clone() };
	wob.scale.setScalar(1); wob.position.set(0, 0, 0); wob.rotation.set(0, 0, 0);
	if (c.anim) { // and pin in the Idle pose the golem's own parts were pinned in
		c.anim.mixer.stopAllAction(); c.anim.play('idle', { fade: 0, force: true }); c.anim.update(0); }
	const pin = (bone, g) => { pinToBone(c, bone, g); if (g.parent) P.armorHolders.push(g.parent); };
	for (const slot of SLOTS) { const id = P.gear.eq[slot]; if (!id) continue; pin(slot === 'head' ? 'Head' : 'Abdomen', golemArmorPiece(ARMOR[id].set, slot, D)); }
	wob.scale.setScalar(keep.s); wob.position.copy(keep.p); wob.rotation.copy(keep.r);
	const shell = P.gear.eq.body ? ARMOR[P.gear.eq.body].set : null, full = setBonus();
	setGolemGlow(shell ? SETS[shell].glow : 0x37ff8c, full ? 1.4 : 1);
}

// the golem's arms float out from the hidden human arms by this much, so they clear the pot (sg: +1 left, -1 right)
const golemArmOut = (sg) => new THREE.Vector3(sg * 0.16, -0.06, 0);
function makeAutomaton(c) {
	const F = fitOf(c), J = F.at, H = F.head;
	for (const o of c.meshes) if (o.isSkinnedMesh) o.visible = false;
	if (P.hood) P.hood.visible = false;
	P.automaton = true;
	const GREEN = 0x37ff8c;
	const stone = (kind, rx = 1) => { const t = glyphTextures(kind); t.map.repeat.set(rx, 1); t.emissiveMap.repeat.set(rx, 1); t.map.wrapS = t.emissiveMap.wrapS = THREE.RepeatWrapping;
		return flowing(new THREE.MeshStandardMaterial({ ...t, color: 0xffffff, emissive: GREEN, emissiveIntensity: 1.5, roughness: 0.85, metalness: 0.05 })); };
	const M = {
		body: stone('glyph', 3), head: stone('lines', 4), arm: stone('glyph'), plain: stone('plain'), lines: stone('lines'),
		copper: new THREE.MeshStandardMaterial({ color: 0xb8663a, roughness: 0.35, metalness: 0.9 }),
		dark: new THREE.MeshStandardMaterial({ color: 0x2b2d34, roughness: 0.8, metalness: 0.2 }),
		orb: pulsing(new THREE.MeshStandardMaterial({ color: 0xc8ffdc, emissive: GREEN, emissiveIntensity: 2.6, roughness: 0.2 })),
		lens: pulsing(new THREE.MeshStandardMaterial({ color: 0xe8fff0, emissive: GREEN, emissiveIntensity: 3.4, roughness: 0.1 })),
		haze: new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
	};
	{
		// loose strands: thin tubes bent in the vertex shader, so each one sways and twists on its own
		M.strand = new THREE.ShaderMaterial({
			uniforms: { uT: FLOW, uC: { value: new THREE.Color(GREEN) } },
			vertexShader: `attribute float aPh; attribute float aAmp; uniform float uT; varying float vY; varying float vPh;
				void main() {
					vY = uv.y; vPh = aPh;
					float env = sin(3.14159 * uv.y);
					vec3 p = position;
					p.x += aAmp * env * (sin(uT * 2.3 + aPh + uv.y * 7.0) + 0.4 * sin(uT * 5.1 + aPh * 2.0 + uv.y * 13.0));
					p.z += aAmp * env * (cos(uT * 1.9 + aPh * 1.7 + uv.y * 6.0) + 0.4 * cos(uT * 4.3 + aPh + uv.y * 11.0));
					gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
				}`,
			fragmentShader: `uniform float uT; uniform vec3 uC; varying float vY; varying float vPh;
				void main() {
					float pulse = pow(0.5 + 0.5 * sin(vY * 9.0 - uT * 5.0 + vPh), 3.0);
					float ends = smoothstep(0.0, 0.18, vY) * smoothstep(1.0, 0.82, vY);
					vec3 col = mix(uC, vec3(0.85, 1.0, 0.9), pulse * 0.7);
					gl_FragColor = vec4(col * (0.9 + 1.6 * pulse), ends * (0.35 + 0.65 * pulse) * 0.8);
				}`,
			transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
		});
		M.mote = new THREE.PointsMaterial({ color: 0xb8ffd0, size: 0.028, map: dotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
	}
	P.mats.push(...Object.values(M).filter(m => m.emissive));
	P.golem = { mats: [M.orb, M.lens], tx: 0, tz: 0, vx: 0, vz: 0, t: 0, haze: M.haze, motes: [] };
	const Y = new THREE.Vector3(0, 1, 0), v = (n) => J[n].clone(), V = (x, y, z) => new THREE.Vector3(x, y, z);
	const groups = {}, grp = (bone) => groups[bone] || (groups[bone] = new THREE.Group());
	const mesh = (bone, geo, mat, pos) => { const o = new THREE.Mesh(geo, mat); if (pos) o.position.copy(pos); grp(bone).add(o); return o; };
	const orb = (bone, pos, r = 0.032) => mesh(bone, new THREE.SphereGeometry(r, 12, 8), M.orb, pos);
	// a bundle of thin, loose strands of green light from a to b that sway on their own, with a few sparks drifting along
	const beam = (bone, a, b, r = 0.042) => {
		const d = b.clone().sub(a), len = d.length(), q = new THREE.Quaternion().setFromUnitVectors(Y, d.clone().normalize()), mid = a.clone().lerp(b, 0.5);
		for (let k = 0; k < 3; k++) {
			const geo = new THREE.CylinderGeometry(0.0045, 0.0045, len, 4, 16, true), cnt = geo.attributes.position.count;
			const ph = Math.random() * 6.283, amp = r * (0.35 + Math.random() * 0.35);
			geo.setAttribute('aPh', new THREE.BufferAttribute(new Float32Array(cnt).fill(ph), 1));
			geo.setAttribute('aAmp', new THREE.BufferAttribute(new Float32Array(cnt).fill(amp), 1));
			const o = mesh(bone, geo, M.strand, mid); o.quaternion.copy(q); o.castShadow = false; o.renderOrder = 2; o.frustumCulled = false;
		}
		const n = Math.max(2, Math.round(len * 18)), pos = new Float32Array(n * 3), geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		const pts = new THREE.Points(geo, M.mote); pts.frustumCulled = false; grp(bone).add(pts);
		P.golem.motes.push({ a: a.clone(), b: b.clone(), r, n, pos, geo, ph: Math.random() * 10, seed: Array.from({ length: n }, () => Math.random() * 6.283) });
	};

	// body: a squat carved pot, widest at the belly, with no legs. It tapers to a rounded tip that hovers over a green haze.
	const D = golemDims(F), { bx, bz, b0, b1, bh } = D; P.golem.D = D; P.golem.M = M;
	const prof = GOLEM_PROFILE.map(([r, y]) => new THREE.Vector2(r, y * bh));
	if (GOLEM_STYLE.has('box')) { // a squat rounded block instead of the pot, tapering to a block foot
		M.body.map.repeat.set(1, 1); M.body.emissiveMap.repeat.set(1, 1);
		mesh('Abdomen', roundedBox(0.5, bh * 0.78, 0.44, 0.08), M.body, V(bx, b0 + bh * 0.57, bz));
		mesh('Abdomen', roundedBox(0.3, bh * 0.2, 0.28, 0.05), M.plain, V(bx, b0 + bh * 0.1, bz));
	} else { const pot = mesh('Abdomen', new THREE.LatheGeometry(prof, 10), M.body, V(bx, b0, bz)); pot.scale.z = 0.9; }
	if (!GOLEM_STYLE.has('box')) for (const [y, r] of [[0.48, 0.275], [0.9, 0.2]]) { const t = mesh('Abdomen', new THREE.TorusGeometry(r, 0.016, 6, 20), M.copper, V(bx, b0 + y * bh, bz)); t.rotation.x = Math.PI / 2; t.scale.y = 0.9; }
	const cy = b0 + 0.6 * bh, cz = GOLEM_STYLE.has('box') ? bz + 0.225 : bz + 0.262 * 0.9 - 0.012;
	mesh('Abdomen', new THREE.TorusGeometry(0.052, 0.016, 8, 24), M.copper, V(bx, cy, cz));
	mesh('Abdomen', new THREE.CircleGeometry(0.042, 24), M.lens, V(bx, cy, cz + 0.004));
	// the hover: a glowing ring under the tip and a soft cone of light down to the ground
	const ring = mesh('Abdomen', new THREE.TorusGeometry(0.09, 0.014, 8, 24), M.orb, V(bx, b0 - 0.05, bz)); ring.rotation.x = Math.PI / 2;
	const cone = mesh('Abdomen', new THREE.ConeGeometry(0.13, 0.26, 18, 1, true), M.haze, V(bx, b0 - 0.17, bz)); cone.castShadow = false; P.golem.cone = cone;

	// head: a wide dome lantern resting on the pot, with a curved glowing visor slit and a copper knob
	const hc = D.hc.clone(), hr = D.hr;
	orb('Neck', V(J.Neck.x, b1 + 0.03, J.Neck.z - 0.01), 0.05);
	const dome = mesh('Head', new THREE.SphereGeometry(hr, 12, 8, 0, TAU, 0, Math.PI / 2), M.head, hc); dome.scale.set(1, 0.8, 0.94);
	mesh('Head', new THREE.CylinderGeometry(hr, hr * 0.8, 0.08, 12), M.plain, hc.clone().add(V(0, -0.04, 0))).scale.z = 0.94;
	const brim = mesh('Head', new THREE.TorusGeometry(hr, 0.018, 6, 24), M.copper, hc.clone()); brim.rotation.x = Math.PI / 2; brim.scale.y = 0.94;
	const visor = mesh('Head', new THREE.TorusGeometry(hr * 0.99, 0.016, 6, 16, 1.3), M.lens, hc.clone().add(V(0, 0.06, 0)));
	visor.rotation.set(Math.PI / 2, 0, Math.PI / 2 - 0.65); visor.scale.y = 0.94;
	if (GOLEM_STYLE.has('eyes')) { // two round eyes in copper rims instead of the visor slit
		visor.visible = false;
		for (const sg of [-1, 1]) {
			const ang = sg * 0.38, ep = hc.clone().add(V(Math.sin(ang) * hr * 0.93, 0.05, Math.cos(ang) * hr * 0.88));
			const rimE = mesh('Head', new THREE.TorusGeometry(0.038, 0.011, 8, 18), M.copper, ep); rimE.rotation.y = ang;
			const eye = mesh('Head', new THREE.CircleGeometry(0.03, 18), M.lens, ep.clone().add(V(Math.sin(ang) * 0.004, 0, Math.cos(ang) * 0.004))); eye.rotation.y = ang;
		}
	}
	mesh('Head', new THREE.CylinderGeometry(0.018, 0.026, 0.05, 8), M.copper, hc.clone().add(V(0, hr * 0.8, 0)));
	orb('Head', hc.clone().add(V(0, hr * 0.8 + 0.04, 0)), 0.026);

	// arms: no upper arm at all, just a floating shoulder stone, an elbow orb, a heavy gauntlet and a cube fist.
	// The whole arm sits out by `ao` so it clears the pot.
	for (const s of ['L', 'R']) {
		const sg = s === 'L' ? 1 : -1, ao = golemArmOut(sg), va = (n) => v(n).add(ao);
		const sh = mesh('UpperArm' + s, roundedBox(0.13, 0.11, 0.13, 0.04), M.arm, va('UpperArm' + s).add(V(sg * 0.01, -0.02, 0))); sh.rotation.z = -sg * 0.3;
		orb('UpperArm' + s, va('UpperArm' + s).add(V(-sg * 0.06, -0.02, 0)), 0.026);
		orb('LowerArm' + s, va('LowerArm' + s), 0.03);
		const A = va('LowerArm' + s), B = va('Wrist' + s), d = B.clone().sub(A);
		const g = mesh('LowerArm' + s, roundedBox(0.13, d.length() * 0.6, 0.13, 0.035), M.arm, A.clone().lerp(B, 0.55)); g.quaternion.setFromUnitVectors(Y, d.clone().normalize());
		const r = mesh('LowerArm' + s, roundedBox(0.145, 0.025, 0.145, 0.01), M.copper, A.clone().lerp(B, 0.82)); r.quaternion.copy(g.quaternion);
		const w = va('Wrist' + s), f = va('Middle3' + s), fist = mesh('Wrist' + s, roundedBox(0.11, 0.1, 0.11, 0.035), M.plain, w.clone().lerp(f, 0.7)); fist.name = 'fist' + s;
		fist.quaternion.setFromUnitVectors(Y, f.sub(w).normalize());
		// glow running through the arm: shoulder -> elbow -> gauntlet -> fist (each leg rides the bone it starts on)
		const shoulder = va('UpperArm' + s).add(V(-sg * 0.06, -0.02, 0)), elbow = va('LowerArm' + s), gTop = A.clone().lerp(B, 0.25);
		beam('UpperArm' + s, va('UpperArm' + s).add(V(sg * 0.01, -0.02, 0)), shoulder, 0.026);
		beam('UpperArm' + s, shoulder, elbow);
		beam('LowerArm' + s, elbow, gTop);
		beam('Wrist' + s, w.clone(), fist.position.clone(), 0.034);
	}
	for (const [bone, g] of Object.entries(groups)) pinToBone(c, bone, g);
	// short: the whole figure (bones, gear and all) rides in a wobble group at 75% size
	const wob = new THREE.Group(); c.pivot.remove(c.model); wob.add(c.model); c.pivot.add(wob);
	wob.scale.setScalar(0.75); P.golem.wob = wob;
	makeGolemGlider(c, M);
}
// the golem's glider: a sail of see-through green light on a copper frame, with carved stone wingtips and
// loose strands of light running down to its fists. It replaces the cloth glider in P.glider.
function makeGolemGlider(c, M) {
	if (P.glider) c.root.remove(P.glider);
	const g = new THREE.Group(); g.visible = false;
	const inner = new THREE.Group(); inner.scale.setScalar(0.78); g.add(inner);
	const k = MODEL_DEFS.hero.height / 1.35, R = 1.5 * k, cy = 1.15 * k, A0 = Math.PI - 1.0, AS = 2.0, depth = 0.95 * k;
	const sail = P.golem.sail = new THREE.ShaderMaterial({
		uniforms: { uT: FLOW, uC: { value: new THREE.Color(0x37ff8c) } },
		vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
		fragmentShader: `uniform float uT; uniform vec3 uC; varying vec2 vUv;
			void main() {
				float zig = abs(fract(vUv.x * 9.0) - 0.5) * 2.0;
				float glyph = 0.0;
				for (int i = 0; i < 2; i++) { float y0 = i == 0 ? 0.3 : 0.68; glyph = max(glyph, 1.0 - smoothstep(0.006, 0.016, abs(vUv.y - (y0 + 0.09 * zig)))); }
				float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
				float edge = 1.0 - smoothstep(0.0, 0.05, e);
				float flow = 0.5 + 0.5 * sin(vUv.y * 10.0 - uT * 3.0 + sin(vUv.x * 6.0 + uT) * 0.8);
				float shimmer = 0.85 + 0.15 * sin(vUv.x * 40.0 + uT * 7.0);
				float a = (0.24 + 0.16 * flow) * shimmer + glyph * (0.7 + 0.3 * flow) + edge * 0.7;
				vec3 col = mix(uC, vec3(0.85, 1.0, 0.9), glyph * 0.6 + edge * 0.3);
				gl_FragColor = vec4(col * (0.8 + 0.8 * flow), a);
			}`,
		transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
	});
	const arc = (r, len, mat, z = -0.05, seg = 32) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg, 1, true, A0, AS).rotateX(Math.PI / 2).translate(0, cy, z), mat);
	const membrane = arc(R, depth, sail); membrane.castShadow = false; membrane.renderOrder = 3; inner.add(membrane);
	// copper ribs: the leading and trailing edges and three ribs from front to back
	const rib = (ang) => { const x = Math.sin(ang) * R, y = cy - Math.cos(ang) * R; return segment([x, y, -0.05 - depth / 2], [x, y, -0.05 + depth / 2], 0.018 * k, 0.018 * k, M.copper, 6); };
	for (const z of [-0.05 + depth / 2, -0.05 - depth / 2]) { const t = new THREE.Mesh(new THREE.TorusGeometry(R, 0.018 * k, 6, 40, AS), M.copper); t.rotation.set(0, 0, Math.PI / 2 - 1.0); t.position.set(0, cy, z); inner.add(t); }
	for (const f of [0.5, 0.25, 0.75]) inner.add(rib(A0 + AS * f));
	// carved stone wingtips with a glowing pip, and a lantern stone at the crown
	const tips = [];
	for (const sd of [-1, 1]) {
		const ang = 1.0, x = sd * Math.sin(ang) * R, y = cy + Math.cos(ang) * R;
		const st = new THREE.Mesh(roundedBox(0.12 * k, 0.16 * k, depth * 0.55, 0.035), M.arm); st.position.set(x, y - 0.03, -0.05); st.rotation.z = sd * 1.0; inner.add(st);
		const pip = new THREE.Mesh(new THREE.SphereGeometry(0.03 * k, 10, 8), M.orb); pip.position.set(x + sd * 0.06, y - 0.02, -0.05); inner.add(pip);
		tips.push(new THREE.Vector3(x, y - 0.06, -0.05 + 0.18 * k));
	}
	const crown = new THREE.Mesh(roundedBox(0.16 * k, 0.08 * k, 0.16 * k, 0.03), M.arm); crown.position.set(0, cy + R + 0.02, -0.05); inner.add(crown);
	// loose strands from each wingtip and from the crown down to the raised fists
	const strand = (a, b, amp) => {
		const d = b.clone().sub(a), len = d.length(), geo = new THREE.CylinderGeometry(0.006, 0.006, len, 4, 20, true), n = geo.attributes.position.count;
		geo.setAttribute('aPh', new THREE.BufferAttribute(new Float32Array(n).fill(Math.random() * 6.283), 1));
		geo.setAttribute('aAmp', new THREE.BufferAttribute(new Float32Array(n).fill(amp), 1));
		const o = new THREE.Mesh(geo, M.strand); o.position.copy(a).lerp(b, 0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
		o.frustumCulled = false; o.castShadow = false; o.renderOrder = 3; inner.add(o);
	};
	// where the raised fists sit while gliding (measured on the hero, with the body leaning 0.3 rad and the glider
	// counter-tilted by 0.18 rad), in the inner group's units
	for (const sd of [-1, 1]) {
		const fist = new THREE.Vector3(sd * 0.27, 1.26, 0.41).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.18).divideScalar(0.78);
		for (let i = 0; i < 3; i++) strand(tips[sd < 0 ? 0 : 1], fist, 0.05 + i * 0.03);
		for (let i = 0; i < 2; i++) strand(new THREE.Vector3(sd * 0.25, cy + R - 0.05, -0.05), fist, 0.04 + i * 0.03);
	}
	inner.traverse(o => { if (o.isMesh && o.material !== sail && o.material !== M.strand) o.castShadow = true; });
	c.root.add(g); P.glider = g; P.gliderOpen = 0;
}
// hover, bob and wobble: the body leans into its motion on an underdamped spring, so it sways back past upright when it stops
function updateGolem(dt) {
	const G = P.golem; if (!G) return;
	G.t += dt; FLOW.value = G.t;
	const y = P.yaw, s = Math.sin(y), co = Math.cos(y), fwd = (P.vx || 0) * s + (P.vz || 0) * co, side = (P.vx || 0) * co - (P.vz || 0) * s;
	const lean = GOLEM_STYLE.has('bouncy') ? 0.045 : 0.028, tx = THREE.MathUtils.clamp(fwd * lean, -0.4, 0.4), tz = THREE.MathUtils.clamp(-side * lean, -0.4, 0.4);
	const bouncy = GOLEM_STYLE.has('bouncy'), k = bouncy ? 45 : 70, damp = bouncy ? 2.8 : 5.5, h = Math.min(dt, 1 / 30);
	G.vx += ((tx - G.tx) * k - G.vx * damp) * h; G.tx += G.vx * h;
	G.vz += ((tz - G.tz) * k - G.vz * damp) * h; G.tz += G.vz * h;
	const air = P.onGround === false;
	G.wob.position.y = (air ? 0 : -0.07 + (GOLEM_STYLE.has('bouncy') ? Math.abs(Math.sin(G.t * 3.2)) * 0.07 : Math.sin(G.t * 2.4) * 0.03));
	G.wob.rotation.x = G.tx + Math.sin(G.t * 1.7) * 0.03;
	G.wob.rotation.z = G.tz + Math.sin(G.t * 2.1 + 1) * 0.035;
	const pulse = 0.75 + 0.25 * Math.sin(G.t * 3.1);
	for (const m of G.mats) if (m.emissive.getHex() !== 0xff2200) m.emissiveIntensity = m.userData.pulse * pulse;
	G.haze.opacity = (air ? 0.08 : 0.17) * (0.8 + 0.2 * Math.sin(G.t * 6));
	if (G.cone) G.cone.scale.y = 1 + Math.sin(G.t * 2.4) * 0.12;
	for (const m of G.motes) { // sparks slide from a to b, spiralling a little round the stream
		for (let i = 0; i < m.n; i++) {
			const f = (G.t * 1.4 + m.ph + i / m.n) % 1, sd = m.seed[i] + G.t * 4, w = m.r * 0.7 * Math.sin(f * Math.PI);
			m.pos[i * 3] = m.a.x + (m.b.x - m.a.x) * f + Math.cos(sd) * w;
			m.pos[i * 3 + 1] = m.a.y + (m.b.y - m.a.y) * f + Math.sin(sd * 1.3) * w * 0.6;
			m.pos[i * 3 + 2] = m.a.z + (m.b.z - m.a.z) * f + Math.sin(sd) * w;
		}
		m.geo.attributes.position.needsUpdate = true;
	}
}

// ---- the isle's people are golemfolk, the hero's own kind: carved stone with light inside. Each one is
// put together from a random body, head, face, arms, stone, glow, trim, size and keepsake, so no two
// match. Like the hero, the parts ride the hidden bones of a person, so idle, walk and wave still drive
// them. Each figure's parts are merged per bone and material to keep a village to a few draw calls.
const FOLK = {
	stone: [['#5b5f6b', '#2a2c33'], ['#b8a68a', '#5c4a36'], ['#6f7a5a', '#353d28'], ['#8a5a48', '#43271c'], ['#c9c4b8', '#6a645a'], ['#3e4250', '#1c1e26'], ['#7a6f8a', '#3a3346'], ['#9a8a6a', '#4a3e2a']],
	glow: [0x37ff8c, 0xffb347, 0x4fd8ff, 0xb48cff, 0xff6fa8, 0xfff0a0, 0x9dff4f, 0x5affe0],
	metal: [0xb8663a, 0xc9a04a, 0xaeb6c0, 0x8a6a3a, 0x5a8a7a, 0x7a4a6a],
	cloth: [0x8a5a3a, 0x6b7a3a, 0x9a3a2a, 0x3a5a7a, 0x7a6a4a, 0x5a3a5a, 0xa8854a, 0x4a6a5a, 0xb0a080, 0x2f4a6a],
	body: ['pot', 'column', 'round', 'block', 'stack', 'bell', 'barrel'],
	head: ['dome', 'box', 'drum', 'orb', 'spire', 'wedge'],
	face: ['visor', 'eyes', 'cyclops', 'grille', 'mask', 'lantern', 'triple'],
	arms: ['stone', 'slim', 'mitt', 'claw'],
	extra: ['moss', 'mantle', 'antenna', 'fins', 'scarf', 'none', 'crest', 'flowers'],
};
const folkCache = {};
const once = (k, fn) => folkCache[k] ??= fn();
function folkStone(kind, ti, glow, rx = 1) {
	return once(`s${kind}${ti}${glow}${rx}`, () => {
		const t = once(`t${kind}${ti}`, () => glyphTextures(kind, FOLK.stone[ti]));
		const map = t.map.clone(), em = t.emissiveMap.clone(); map.repeat.set(rx, 1); em.repeat.set(rx, 1); map.wrapS = em.wrapS = THREE.RepeatWrapping; map.needsUpdate = em.needsUpdate = true;
		return flowing(new THREE.MeshStandardMaterial({ map, emissiveMap: em, color: 0xffffff, emissive: glow, emissiveIntensity: 1.3, roughness: 0.85, metalness: 0.05 }), 2.4 + (ti % 3) * 0.6);
	});
}
const folkGlow = (glow, k = 2.4) => once(`g${glow}${k}`, () => new THREE.MeshStandardMaterial({ color: new THREE.Color(glow).lerp(new THREE.Color(0xffffff), 0.6), emissive: glow, emissiveIntensity: k, roughness: 0.2 }));
const folkHaze = (glow) => once(`h${glow}`, () => new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
const folkMetal = (hex) => once(`m${hex}`, () => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.38, metalness: 0.85 }));
const folkMatte = (hex, flat = false) => once(`c${hex}${flat}`, () => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.95, flatShading: flat }));
const folkDark = () => once('dark', () => new THREE.MeshStandardMaterial({ color: 0x15161b, roughness: 0.9 }));

function makeFolk(c, role) {
	const F = fitOf(c), J = F.at, D = golemDims(F), R = Math.random, rnd = (a, b) => a + R() * (b - a);
	for (const o of c.meshes) if (o.isSkinnedMesh) o.visible = false;
	c.meshes = c.meshes.filter(o => !o.isSkinnedMesh);
	// the recipe
	const L = {
		ti: Math.floor(R() * FOLK.stone.length), glow: pick(FOLK.glow), metal: pick(FOLK.metal), cloth: pick(FOLK.cloth),
		body: pick(FOLK.body), head: pick(FOLK.head), face: pick(FOLK.face), arms: pick(FOLK.arms), extra: pick(FOLK.extra),
		w: rnd(0.82, 1.18), hs: rnd(0.78, 1.12), size: rnd(0.62, 0.86),
	};
	if (role === 'elder') Object.assign(L, { body: pick(['bell', 'column', 'pot']), extra: 'mantle', glow: 0xfff0a0, metal: 0xc9a04a, size: 0.86, halo: true, hs: rnd(0.95, 1.1) });
	if (role === 'merchant') Object.assign(L, { extra: 'pack', size: 0.8 });
	const M = {
		body: folkStone('glyph', L.ti, L.glow, L.body === 'block' ? 1 : 3), head: folkStone('lines', L.ti, L.glow, 2), plain: folkStone('plain', L.ti, L.glow),
		metal: folkMetal(L.metal), orb: folkGlow(L.glow), lens: folkGlow(L.glow, 3.2), haze: folkHaze(L.glow), cloth: folkMatte(L.cloth, true), dark: folkDark(),
	};
	const parts = []; // [bone, geometry already moved into place, material]
	const V = (x, y, z) => new THREE.Vector3(x, y, z), Y = V(0, 1, 0), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
	const add = (bone, geo, mat, pos, { rot, quat, scale } = {}) => {
		if (rot) _q.setFromEuler(new THREE.Euler(...rot)); else if (quat) _q.copy(quat); else _q.identity();
		_s.set(1, 1, 1); if (scale) typeof scale === 'number' ? _s.setScalar(scale) : _s.set(...scale);
		_m.compose(pos || V(0, 0, 0), _q, _s); geo.applyMatrix4(_m); parts.push([bone, geo, mat]);
	};
	const orb = (bone, pos, r) => add(bone, new THREE.SphereGeometry(r, 10, 7), M.orb, pos);
	const { bx, bz, b0, bh } = D, w = L.w, cx = bx, cz = bz;
	// ---- body: every shape spans the pot's height, so heads and arms land in the same places
	let top = b0 + bh, front = 0.27 * w; // where the head sits, and how far forward the chest is
	const lathe = (prof, mat = M.body) => add('Abdomen', new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r * w, y * bh)), 12), mat, V(cx, b0, cz), { scale: [1, 1, 0.9] });
	if (L.body === 'pot') lathe(GOLEM_PROFILE);
	else if (L.body === 'bell') { lathe([[0, 0], [0.3, 0.01], [0.32, 0.07], [0.27, 0.3], [0.2, 0.62], [0.16, 0.88], [0.13, 1]]); front = 0.25 * w; }
	else if (L.body === 'barrel') { lathe([[0, 0], [0.2, 0.02], [0.24, 0.12], [0.26, 0.5], [0.24, 0.88], [0.2, 0.98], [0.16, 1]]); front = 0.25 * w; }
	else if (L.body === 'column') { add('Abdomen', new THREE.CylinderGeometry(0.16 * w, 0.19 * w, bh * 1.08, 10, 1), M.body, V(cx, b0 + bh * 0.54, cz)); top = b0 + bh * 1.08; front = 0.18 * w; }
	else if (L.body === 'round') { add('Abdomen', new THREE.SphereGeometry(0.28 * w, 14, 10), M.body, V(cx, b0 + bh * 0.48, cz), { scale: [1, bh / (0.56 * w), 0.92] }); top = b0 + bh * 0.95; }
	else if (L.body === 'block') { add('Abdomen', roundedBox(0.48 * w, bh * 0.88, 0.4 * w, 0.07), M.body, V(cx, b0 + bh * 0.5, cz)); top = b0 + bh * 0.94; front = 0.2 * w; }
	else if (L.body === 'stack') {
		add('Abdomen', new THREE.SphereGeometry(0.25 * w, 12, 9), M.body, V(cx, b0 + bh * 0.28, cz), { scale: [1, 0.8, 0.92] });
		add('Abdomen', roundedBox(0.36 * w, bh * 0.42, 0.32 * w, 0.06), M.plain, V(cx, b0 + bh * 0.74, cz));
		add('Abdomen', new THREE.TorusGeometry(0.15 * w, 0.02, 6, 18), M.orb, V(cx, b0 + bh * 0.5, cz), { rot: [Math.PI / 2, 0, 0] });
		front = 0.18 * w;
	}
	if (/pot|bell|barrel/.test(L.body)) for (const y of [0.45, 0.88]) add('Abdomen', new THREE.TorusGeometry(D.potR(y) * w * (L.body === 'pot' ? 1 : 0.95), 0.014, 6, 20), M.metal, V(cx, b0 + y * bh, cz), { rot: [Math.PI / 2, 0, 0], scale: [1, 0.9, 1] });
	// a glowing core on the chest: a lens, a slot or a diamond
	const coreY = b0 + bh * 0.6, coreZ = cz + front * 0.9;
	const core = Math.floor(R() * 3);
	if (core === 0) { add('Abdomen', new THREE.TorusGeometry(0.045, 0.014, 8, 20), M.metal, V(cx, coreY, coreZ)); add('Abdomen', new THREE.CircleGeometry(0.036, 18), M.lens, V(cx, coreY, coreZ + 0.004)); }
	else if (core === 1) add('Abdomen', roundedBox(0.02, 0.11, 0.02, 0.008), M.lens, V(cx, coreY, coreZ));
	else add('Abdomen', new THREE.CircleGeometry(0.04, 4), M.lens, V(cx, coreY, coreZ + 0.004));
	// hover: a ring under the body and a soft cone of light
	add('Abdomen', new THREE.TorusGeometry(0.08 * w, 0.013, 6, 18), M.orb, V(cx, b0 - 0.04, cz), { rot: [Math.PI / 2, 0, 0] });
	add('Abdomen', new THREE.ConeGeometry(0.12 * w, 0.24, 14, 1, true), M.haze, V(cx, b0 - 0.16, cz));

	// ---- head
	const hr = 0.2 * L.hs, hc = V(D.hc.x, top + 0.03, D.hc.z);
	orb('Neck', V(J.Neck.x, top + 0.01, J.Neck.z - 0.01), 0.04);
	let fy = hc.y + hr * 0.45, fz = hc.z + hr * 0.92, crown = hc.y + hr; // face centre, face front, top of head
	if (L.head === 'dome') {
		add('Head', new THREE.SphereGeometry(hr, 12, 8, 0, TAU, 0, Math.PI / 2), M.head, hc.clone().add(V(0, 0.04, 0)), { scale: [1, 0.85, 0.94] });
		add('Head', new THREE.CylinderGeometry(hr, hr * 0.85, 0.08, 12), M.plain, hc.clone().add(V(0, 0.0, 0)), { scale: [1, 1, 0.94] });
		fy = hc.y + 0.08; fz = hc.z + hr * 0.9; crown = hc.y + 0.04 + hr * 0.85;
	} else if (L.head === 'box') {
		add('Head', roundedBox(hr * 1.8, hr * 1.25, hr * 1.6, 0.04), M.head, hc.clone().add(V(0, hr * 0.6, 0)));
		fy = hc.y + hr * 0.62; fz = hc.z + hr * 0.8; crown = hc.y + hr * 1.22;
	} else if (L.head === 'drum') {
		add('Head', new THREE.CylinderGeometry(hr * 0.85, hr * 0.95, hr * 1.3, 12), M.head, hc.clone().add(V(0, hr * 0.62, 0)));
		add('Head', new THREE.TorusGeometry(hr * 0.86, 0.014, 6, 20), M.metal, hc.clone().add(V(0, hr * 1.25, 0)), { rot: [Math.PI / 2, 0, 0] });
		fy = hc.y + hr * 0.6; fz = hc.z + hr * 0.9; crown = hc.y + hr * 1.27;
	} else if (L.head === 'orb') {
		add('Head', new THREE.SphereGeometry(hr * 0.9, 14, 10), M.head, hc.clone().add(V(0, hr * 0.75, 0)));
		fy = hc.y + hr * 0.78; fz = hc.z + hr * 0.88; crown = hc.y + hr * 1.65;
	} else if (L.head === 'spire') {
		add('Head', new THREE.CylinderGeometry(hr * 0.9, hr * 0.9, hr * 0.8, 12), M.head, hc.clone().add(V(0, hr * 0.4, 0)));
		add('Head', new THREE.ConeGeometry(hr * 0.95, hr * 1.5, 12), M.plain, hc.clone().add(V(0, hr * 1.55, 0)));
		fy = hc.y + hr * 0.42; fz = hc.z + hr * 0.9; crown = hc.y + hr * 2.3;
	} else { // wedge: a block that leans forward like a brow
		add('Head', roundedBox(hr * 1.7, hr * 1.1, hr * 1.5, 0.04), M.head, hc.clone().add(V(0, hr * 0.55, 0)));
		add('Head', roundedBox(hr * 1.85, hr * 0.32, hr * 0.7, 0.03), M.plain, hc.clone().add(V(0, hr * 1.05, hr * 0.55)), { rot: [0.25, 0, 0] });
		fy = hc.y + hr * 0.5; fz = hc.z + hr * 0.75; crown = hc.y + hr * 1.2;
	}
	// ---- face
	const F0 = (dx, dy, dz = 0) => V(hc.x + dx, fy + dy, fz + dz);
	if (L.face === 'visor') add('Head', roundedBox(hr * 1.15, 0.03, 0.03, 0.012), M.lens, F0(0, 0, 0.004));
	else if (L.face === 'eyes' || L.face === 'triple') {
		const xs = L.face === 'eyes' ? [-1, 1].map(s => s * hr * 0.34) : [-hr * 0.42, 0, hr * 0.42], r = L.face === 'eyes' ? 0.03 : 0.022;
		for (const x of xs) { add('Head', new THREE.TorusGeometry(r + 0.008, 0.008, 6, 14), M.metal, F0(x, 0.01)); add('Head', new THREE.CircleGeometry(r, 14), M.lens, F0(x, 0.01, 0.003)); }
	} else if (L.face === 'cyclops') {
		add('Head', new THREE.TorusGeometry(0.058, 0.014, 8, 20), M.metal, F0(0, 0.01)); add('Head', new THREE.CircleGeometry(0.05, 20), M.dark, F0(0, 0.01, 0.002));
		add('Head', new THREE.CircleGeometry(0.026, 16), M.lens, F0(0, 0.01, 0.005));
	} else if (L.face === 'grille') for (let i = 0; i < 3; i++) add('Head', roundedBox(hr * (0.9 - i * 0.18), 0.016, 0.02, 0.006), M.lens, F0(0, 0.025 - i * 0.03, 0.004));
	else if (L.face === 'mask') {
		add('Head', roundedBox(hr * 1.2, hr * 0.95, 0.03, 0.012), M.metal, F0(0, -0.005, 0.008));
		for (const s of [-1, 1]) add('Head', roundedBox(0.05, 0.014, 0.012, 0.005), M.lens, F0(s * hr * 0.28, 0.025, 0.026), { rot: [0, 0, s * 0.25] });
		add('Head', new THREE.CircleGeometry(0.02, 3), M.lens, F0(0, -0.04, 0.025), { rot: [0, 0, -Math.PI / 2] });
	} else { // lantern: a dark window with a light hanging inside
		add('Head', new THREE.CircleGeometry(hr * 0.42, 6), M.dark, F0(0, 0, 0.003));
		add('Head', new THREE.TorusGeometry(hr * 0.42, 0.012, 6, 6), M.metal, F0(0, 0, 0.004));
		add('Head', new THREE.SphereGeometry(0.032, 10, 7), M.lens, F0(0, 0, -0.01));
	}
	// ---- arms: a shoulder stone, a glowing elbow, a forearm and a hand
	for (const s of ['L', 'R']) {
		const sg = s === 'L' ? 1 : -1, ao = V(sg * (0.1 + 0.06 * w), -0.06, 0), va = (n) => J[n].clone().add(ao);
		const A = va('LowerArm' + s), B = va('Wrist' + s), d = B.clone().sub(A), q = new THREE.Quaternion().setFromUnitVectors(Y, d.clone().normalize());
		const hand = va('Wrist' + s).lerp(va('Middle3' + s), 0.6), hq = new THREE.Quaternion().setFromUnitVectors(Y, va('Middle3' + s).sub(va('Wrist' + s)).normalize());
		if (L.arms === 'slim') {
			orb('UpperArm' + s, va('UpperArm' + s), 0.05);
			add('UpperArm' + s, new THREE.CylinderGeometry(0.03, 0.035, va('UpperArm' + s).distanceTo(A) * 0.8, 8), M.plain, va('UpperArm' + s).lerp(A, 0.5), { quat: new THREE.Quaternion().setFromUnitVectors(Y, A.clone().sub(va('UpperArm' + s)).normalize()) });
			orb('LowerArm' + s, A, 0.03);
			add('LowerArm' + s, new THREE.CylinderGeometry(0.035, 0.028, d.length() * 0.85, 8), M.plain, A.clone().lerp(B, 0.5), { quat: q });
			add('Wrist' + s, new THREE.SphereGeometry(0.045, 10, 8), M.plain, hand);
		} else {
			const big = L.arms === 'mitt' ? 1.35 : 1;
			add('UpperArm' + s, roundedBox(0.12 * w, 0.1, 0.12, 0.035), M.plain, va('UpperArm' + s).add(V(0, -0.02, 0)), { rot: [0, 0, -sg * 0.3] });
			orb('LowerArm' + s, A, 0.03);
			add('LowerArm' + s, roundedBox(0.11, d.length() * 0.6, 0.11, 0.03), M.plain, A.clone().lerp(B, 0.55), { quat: q });
			add('LowerArm' + s, roundedBox(0.125, 0.022, 0.125, 0.008), M.metal, A.clone().lerp(B, 0.82), { quat: q });
			if (L.arms === 'claw') { // three stone fingers round a glowing palm
				add('Wrist' + s, new THREE.SphereGeometry(0.03, 8, 6), M.orb, hand.clone().sub(V(0, -0.02, 0)));
				for (let k = 0; k < 3; k++) { const a = (k - 1) * 0.6; add('Wrist' + s, new THREE.ConeGeometry(0.02, 0.09, 6), M.plain, hand.clone().add(V(Math.sin(a) * 0.03, -0.04, Math.cos(a) * 0.03)), { quat: hq.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, a * 0.4))) }); }
			} else add('Wrist' + s, roundedBox(0.1 * big, 0.09 * big, 0.1 * big, 0.03), M.plain, hand, { quat: hq });
		}
	}
	// ---- keepsakes
	const leafy = folkMatte(0x4f7a2a, true);
	const tuft = (bone, pos, r) => add(bone, new THREE.IcosahedronGeometry(r, 0), leafy, pos, { scale: [1, 0.55, 1], rot: [0, R() * 3, 0] });
	if (L.extra === 'moss') { tuft('Head', V(hc.x + 0.05, crown - 0.01, hc.z), 0.07); tuft('UpperArmL', J.UpperArmL.clone().add(V(0.2, -0.0, 0)), 0.06); tuft('Abdomen', V(cx - 0.12 * w, b0 + bh * 0.85, cz + 0.08), 0.06); }
	else if (L.extra === 'flowers') { for (let k = 0; k < 4; k++) { const a = k * 1.7, p = V(hc.x + Math.sin(a) * hr * 0.5, crown - 0.01, hc.z + Math.cos(a) * hr * 0.4); add('Head', new THREE.IcosahedronGeometry(0.025, 0), folkMatte(pick([0xff8ab0, 0xfff07a, 0xffffff, 0xb08aff])), p); } tuft('Head', V(hc.x, crown - 0.02, hc.z), 0.06); }
	else if (L.extra === 'antenna') { add('Head', new THREE.CylinderGeometry(0.008, 0.012, 0.16, 6), M.metal, V(hc.x + hr * 0.3, crown + 0.07, hc.z)); orb('Head', V(hc.x + hr * 0.3, crown + 0.16, hc.z), 0.024); }
	else if (L.extra === 'fins') for (const s of [-1, 1]) add('Head', roundedBox(0.025, hr * 0.9, hr * 0.8, 0.01), M.plain, V(hc.x + s * hr * 0.98, fy + 0.02, hc.z - 0.02), { rot: [0.3, 0, s * -0.2] });
	else if (L.extra === 'crest') add('Head', roundedBox(0.03, hr * 0.5, hr * 1.4, 0.012), M.metal, V(hc.x, crown + hr * 0.15, hc.z));
	else if (L.extra === 'mantle') { add('Abdomen', new THREE.CylinderGeometry(0.15 * w, 0.31 * w, 0.2, 12, 1, true), M.cloth, V(cx, top - 0.1, cz), { scale: [1, 1, 0.92] }); add('Abdomen', new THREE.TorusGeometry(0.16 * w, 0.025, 6, 16), M.cloth, V(cx, top - 0.01, cz), { rot: [Math.PI / 2, 0, 0] }); }
	else if (L.extra === 'scarf') { add('Abdomen', new THREE.TorusGeometry(0.15 * w, 0.035, 6, 16), M.cloth, V(cx, top - 0.03, cz), { rot: [Math.PI / 2, 0, 0] }); add('Abdomen', roundedBox(0.07, 0.22, 0.025, 0.01), M.cloth, V(cx + 0.08, top - 0.15, cz + front * 0.95 + 0.02), { rot: [0.1, 0, 0.15] }); }
	else if (L.extra === 'pack') { add('Abdomen', roundedBox(0.3 * w, bh * 0.5, 0.2, 0.03), folkMatte(0x8a5a2a), V(cx, b0 + bh * 0.62, cz - 0.27 * w)); add('Abdomen', roundedBox(0.32 * w, 0.03, 0.22, 0.01), M.metal, V(cx, b0 + bh * 0.87, cz - 0.27 * w)); add('Abdomen', new THREE.CylinderGeometry(0.06, 0.06, 0.3 * w, 10), M.cloth, V(cx, b0 + bh * 0.92, cz - 0.27 * w), { rot: [0, 0, Math.PI / 2] }); }
	if (L.halo) { add('Head', new THREE.TorusGeometry(hr * 0.75, 0.014, 6, 24), M.metal, V(hc.x, crown + 0.09, hc.z), { rot: [Math.PI / 2, 0, 0] }); for (let k = 0; k < 4; k++) orb('Head', V(hc.x + Math.sin(k * 1.571) * hr * 0.75, crown + 0.09, hc.z + Math.cos(k * 1.571) * hr * 0.75), 0.02); }

	// ---- merge per bone and material, then pin
	const byBone = {};
	for (const [bone, geo, mat] of parts) {
		const g = geo.index ? geo.toNonIndexed() : geo; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
		((byBone[bone] ??= new Map()).get(mat) || byBone[bone].set(mat, []).get(mat)).push(g);
	}
	for (const [bone, mats] of Object.entries(byBone)) {
		const g = new THREE.Group();
		for (const [mat, geos] of mats) { const m = new THREE.Mesh(mergeGeometries(geos), mat); if (mat === M.haze) { m.castShadow = false; m.renderOrder = 2; } g.add(m); }
		pinToBone(c, bone, g);
		if (mats.has(M.haze)) g.traverse(o => { if (o.isMesh && o.material === M.haze) o.castShadow = false; });
	}
	const wob = new THREE.Group(); c.pivot.remove(c.model); wob.add(c.model); c.pivot.add(wob); wob.scale.setScalar(L.size);
	c.wob = wob; c.look = L; c.bobPh = R() * TAU;
	c.mats = []; // the stone and glow materials are shared between folk
	return c;
}

function inputDir() {
	let ix = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), iz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
	if (STICK.on && Math.hypot(STICK.x, STICK.y) > 0.2) { ix = STICK.x; iz = -STICK.y; } // the on-screen stick
	const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
	let mx = -sy * iz + cy * ix, mz = -cy * iz - sy * ix;
	const l = Math.hypot(mx, mz);
	if (l > 0) { mx /= l; mz /= l; }
	return { x: mx, z: mz, moving: l > 0 };
}

function moveWithCollision(pos, dx, dz, r, isPlayer = false) {
	const t = { x: pos.x + dx, z: pos.z + dz };
	resolveCollision(t, r);
	if (isPlayer && UH) { // a prop just ahead of the hero's body is in the way: push it (updatePlayer) and slide along it
		const ml = Math.hypot(dx, dz), F = 0.42, ax = ml > 1e-6 ? dx / ml * F : 0, az = ml > 1e-6 ? dz / ml * F : 0;
		if (ml > 1e-6 && UH.blockedAt(t.x + ax, t.z + az, pos.y) && (P.pushProp = UH.lastHit, !UH.blockedAt(pos.x, pos.z, pos.y))) {
			if (!UH.blockedAt(t.x + Math.sign(dx) * F, pos.z, pos.y)) t.z = pos.z; else if (!UH.blockedAt(pos.x, t.z + Math.sign(dz) * F, pos.y)) t.x = pos.x; else { t.x = pos.x; t.z = pos.z; }
		}
	}
	if (Math.abs(pos.x) > HALF || Math.abs(pos.z) > HALF) { // inside a cave chamber
		const c = caveAt(pos.x, pos.z);
		if (c) { const ox = t.x - c.cx, oz = t.z - c.cz, d = Math.hypot(ox, oz), lim = c.r - 1.5 - r; if (d > lim) { t.x = c.cx + ox / d * lim; t.z = c.cz + oz / d * lim; } return t; }
	}
	const lim = HALF - 30; t.x = Math.max(-lim, Math.min(lim, t.x)); t.z = Math.max(-lim, Math.min(lim, t.z));
	if (getHeight(t.x, t.z) < -1.3 && !(isPlayer && UH && UH.supportAt(t.x, t.z, pos.y))) { // deep water, unless a floating prop holds you up
		if (getHeight(t.x, pos.z) >= -1.3) t.z = pos.z;
		else if (getHeight(pos.x, t.z) >= -1.3) t.x = pos.x;
		else { t.x = pos.x; t.z = pos.z; }
		return { x: t.x, z: t.z, blocked: true };
	}
	return t;
}

let waterWarnT = 0;
function updatePlayer(dt) {
	const p = P.pos, A = P.attack;
	P.dashCd -= dt; P.iframes -= dt; P.staminaDelay -= dt; waterWarnT -= dt;
	if (P.dead) {
		P.deathT -= dt; P.anim.update(dt);
		if (P.deathT <= 0) respawn();
		return;
	}
	if (P.staminaDelay <= 0) P.stamina = Math.min(100, P.stamina + 28 * dt);
	if (clock - P.lastHurt > 6) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.015 * dt);
	P.perfectT -= dt;
	if (P.flurryT > 0 && (P.flurryT -= dt) <= 0) $('flurry').classList.remove('on');
	if (P.mounted) { updateMounted(dt); return; }
	if (updateRush(dt)) { P.root.rotation.y = P.yaw; P.anim.update(dt); return; }

	const inp = inputDir();
	let speed = 7.2;
	// ---- climbing: moving up a steep slope drains stamina; run dry and you slide back down
	const gx = (getHeight(p.x + 1, p.z) - getHeight(p.x - 1, p.z)) / 2, gz = (getHeight(p.x, p.z + 1) - getHeight(p.x, p.z - 1)) / 2;
	const steep = !P.onProp && Math.hypot(gx, gz) > CLIMB_GRADE;
	P.climbing = false;
	if (P.stamina >= 35) P.exhausted = false;
	if (P.onGround && steep && inp.moving && (inp.x * gx + inp.z * gz) > 0.35 * Math.hypot(gx, gz)) {
		if (!P.exhausted) {
			const cl = effectCount('climb');
			P.climbing = true; speed = 3.6 * (1 + 0.2 * cl); P.stamina -= 13 * dt * (P.buffs.endure > 0 ? 0.5 : 1) * (1 - 0.18 * cl); P.staminaDelay = 0.8;
			if (P.stamina <= 0) { P.stamina = 0; P.exhausted = true; cues.bubble('😮‍💨', true); sfx.voice('huff'); }
			hint('climb', '🧗 Steep slopes are climbable, but climbing drains <b>stamina</b>. Press <span class="kbd">Space</span> to leap upward.');
		}
	}
	P.sliding = P.onGround && steep && P.exhausted;
	const sprint = keys.ShiftLeft || keys.ShiftRight;
	if (sprint && inp.moving && P.stamina > 1 && !A.active && !P.climbing && !P.exhausted && !P.charge) { speed = 11; P.stamina -= 16 * dt * (P.buffs.endure > 0 ? 0.5 : 1) * (setBonus() === 'wayfarer' ? 0.75 : 1); P.staminaDelay = 0.7; }
	if (setBonus() === 'frost' && P.biome && P.biome.id === 'snow' && !P.climbing) speed *= 1.25;
	if (P.charge) speed *= 0.35;
	if (P.gliding) speed = 10;
	if (UH && UH.held) speed *= THREE.MathUtils.clamp(0.88 - UH.held.K.mass / 300, 0.45, 0.85); // carrying something heavy slows you down
	// ---- pushing: walking into a prop shoves it; how fast depends on how heavy it is, and heavy things cost stamina
	P.pushing = null;
	if (UH && P.pushProp && inp.moving && P.onGround && !P.gliding && !A.active && !UH.held) {
		const pr = P.pushProp, bp = pr.body.position, ox = bp.x - p.x, oz = bp.z - p.z, ol = Math.hypot(ox, oz) || 1;
		if ((inp.x * ox + inp.z * oz) / ol > 0.35) {
			const info = UH.pushInfo(pr);
			if (info.k > 0 && !P.exhausted) {
				speed *= info.k; UH.push(pr, inp.x, inp.z, speed, dt); P.pushing = pr;
				if (info.drain) {
					P.stamina -= info.drain * dt * (P.buffs.endure > 0 ? 0.5 : 1); P.staminaDelay = 0.8;
					if (P.stamina <= 0) { P.stamina = 0; P.exhausted = true; cues.bubble('😮‍💨', true); }
				}
				hint('push', `💪 Walk into a prop to push it. Crates and planks slide easily; a <b>boulder</b> or <b>stone slab</b> is heavy: slow going, and it costs <b>stamina</b>.`);
			} else if (info.k === 0) hint('pushheavy', '🪨 That is far too heavy to push. Try <b>Ultrahand</b>, or take it apart.');
		}
	}
	P.pushProp = null; // set again by moveWithCollision when you bump into a prop
	if (A.active) speed *= 0.22;
	// bow and shield: drawing a bow or holding up a shield slows you to a careful walk
	if (P.aim && (!curBow() || P.mounted || P.gliding || P.climbing || UHS.aiming || (UH && UH.held) || dialogOpen)) P.aim = null;
	if (P.aim) { P.aim.t += dt; speed *= 0.42; const d = P.aim.t / (curBow().draw || 0.65); if (d >= 1 && !P.aim.full) { P.aim.full = true; sfx.tone(660, 0.08, 'triangle', 0.08); } }
	const wasGuard = P.guard;
	P.guard = !!(keys.KeyG && curShield() && P.onGround && !A.active && !P.aim && !(P.dashT > 0) && !P.gliding && !P.climbing && !P.spin && !P.charge && !P.exhausted);
	if (P.guard && !wasGuard) P.guardT0 = clock;
	if (P.guard) speed *= 0.5;
	let tvx = inp.x * speed, tvz = inp.z * speed;
	if (P.gliding && !inp.moving) { tvx = Math.sin(P.yaw) * 4; tvz = Math.cos(P.yaw) * 4; }
	if (P.sliding) { const g = Math.hypot(gx, gz); tvx = -gx / g * 7 + inp.x * 1.5; tvz = -gz / g * 7 + inp.z * 1.5; if (Math.random() < dt * 20) dust.emit({ x: p.x, y: p.y + 0.2, z: p.z }, { count: 1, color: 0x9a8a70, speed: 1.5, life: 0.5, size: 0.6, alpha: 0.5 }); }
	if (P.hop) { P.hop.t += dt; tvx = P.hop.dir.x * (P.hop.kind === 'back' ? 9 : 11); tvz = P.hop.dir.z * (P.hop.kind === 'back' ? 9 : 11); if (P.hop.t > P.hop.dur && P.onGround) P.hop = null; }
	if (P.dashT > 0) {
		P.dashT -= dt; tvx = P.dashDir.x * 26; tvz = P.dashDir.z * 26;
		particles.emit({ x: p.x, y: p.y + 1, z: p.z }, { count: 2, color: 0x88ddff, speed: 1, life: 0.35, size: 0.6, spread: 0.6 });
	}
	const k = 1 - Math.exp(-(P.onGround ? 14 : P.gliding ? 2.2 : 5) * dt);
	P.vx += (tvx - P.vx) * k; P.vz += (tvz - P.vz) * k;
	const kd = Math.exp(-7 * dt); P.kx *= kd; P.kz *= kd;
	const np = moveWithCollision(p, (P.vx + P.kx) * dt, (P.vz + P.kz) * dt, 0.45, true);
	if (np.blocked && waterWarnT <= 0) { cues.bubble('<span class="no">🌊</span>', true); waterWarnT = 6; }
	p.x = np.x; p.z = np.z;

	P.vy -= 28 * dt;
	if (P.gliding) {
		P.vy = Math.max(P.vy, -2.3);
		// rising hot air above fires and lava vents lifts the glider
		for (const f of fires) {
			const dx = f.pos.x - p.x, dz = f.pos.z - p.z, rr = 3 + f.s * 2.5;
			if (dx * dx + dz * dz < rr * rr && p.y - f.pos.y < 55) { P.vy = Math.min(P.vy + 38 * dt, 11); if (Math.random() < dt * 30) particles.emit({ x: p.x + (Math.random() - 0.5) * 2, y: p.y - 1, z: p.z + (Math.random() - 0.5) * 2 }, { count: 1, color: 0xffd9a0, speed: 0.5, up: 9, life: 0.5, size: 0.25 }); hint('updraft', '🔥 Hot air rises! Glide over fires and lava vents to ride the updraft.'); }
		}
		P.stamina -= 4 * dt * (P.buffs.endure > 0 ? 0.5 : 1); P.staminaDelay = 0.8;
		if (P.stamina <= 0) { P.stamina = 0; closeGlider(); cues.bubble('😮‍💨', true); }
	}
	p.y += P.vy * dt;
	let gh = getHeight(p.x, p.z);
	const sup = UH && UH.supportAt(p.x, p.z, p.y, 0.55 + Math.max(0, -P.vy * dt));
	P.onProp = null;
	if (sup && sup.y > gh) { gh = sup.y; if (p.y - gh < 0.6) P.onProp = sup.prop; }
	if (!P.onGround && !P.gliding && P.vy < -12 && p.y - gh > 6) hint('glide', '🪂 Press <span class="kbd">Space</span> in mid-air to open your paraglider!');
	if (p.y <= gh) { const wasAir = !P.onGround, impact = -P.vy; p.y = gh; P.vy = 0; P.onGround = true; if (wasAir) onLand(impact); }
	else if (P.onGround && p.y - gh < 0.6 && P.vy <= 0) { p.y = gh; P.vy = 0; }
	else P.onGround = false;
	if (p.y < -0.6) { particles.emit({ x: p.x, y: 0.05, z: p.z }, { count: inp.moving ? 2 : 0, color: 0xcfefff, speed: 2, life: 0.4, size: 0.3, up: 2, gravity: 8 }); }

	// facing
	let face = null;
	const camFace = Math.atan2(-Math.sin(cam.yaw), -Math.cos(cam.yaw));
	if (P.aim) face = camFace;
	else if (P.guard) face = P.lock && !P.lock.dead ? Math.atan2(P.lock.root.position.x - p.x, P.lock.root.position.z - p.z) : camFace;
	else if (A.active) face = (A.target && !A.target.dead) ? Math.atan2(A.target.root.position.x - p.x, A.target.root.position.z - p.z) : A.dir;
	else if (P.dashT > 0) face = Math.atan2(P.dashDir.x, P.dashDir.z);
	else if (P.hop && P.lock) face = Math.atan2(P.lock.root.position.x - p.x, P.lock.root.position.z - p.z);
	else if (P.charge && !P.lock) face = Math.atan2(-Math.sin(cam.yaw), -Math.cos(cam.yaw));
	else if (UH && UH.held && !P.gliding) face = Math.atan2(UH.held.body.position.x - p.x, UH.held.body.position.z - p.z);
	else if (P.lock && !P.gliding && !P.climbing) face = Math.atan2(P.lock.root.position.x - p.x, P.lock.root.position.z - p.z);
	else if (inp.moving) face = Math.atan2(inp.x, inp.z);
	if (P.spin) face = null, P.yaw += dt * TAU / P.spin.dur;
	if (face !== null) P.yaw = lerpAngle(P.yaw, face, 1 - Math.exp(-(P.gliding ? 4 : 16) * dt));
	P.root.rotation.y = P.yaw;

	// attack timeline
	if (A.active) {
		A.t += dt;
		if (!A.hitDone && A.t >= A.dur * 0.45) { A.hitDone = true; punchHit(); }
		if (P.weaponTip && A.t > A.dur * 0.2 && A.t < A.dur * 0.7) { P.weaponTip.getWorldPosition(_v1); const w = curWeapon(); particles.emit(_v1, { count: 1, color: w && w.element === 'fire' ? 0xff8a3a : w && w.element === 'ice' ? 0x9fe8ff : 0xffffff, speed: 0.2, life: 0.18, size: 0.22, alpha: 0.8 }); }
		if (A.t >= A.dur) { A.active = false; A.lastEnd = clock; if (A.queued) startAttack(); }
	}

	// animation
	if (inp.moving || A.active) P.emote = null;
	const sp = Math.hypot(P.vx, P.vz);
	if (A.active || P.spin) { /* swing already playing */ }
	else if (P.hop) { /* hop already playing */ }
	else if (P.charge) P.anim.play('idle', { fade: 0.1 });
	else if (P.aim || P.guard) P.anim.play('idle_gun_pointing', { fade: 0.12 });
	else if (P.gliding) P.anim.play('glide', { once: true, fade: 0.15 });
	else if (P.climbing) P.anim.play(P.anim.get('climb') ? 'climb' : 'walking', { ts: 1.4 * (1 + 0.2 * effectCount('climb')), fade: 0.15 });
	else if (P.sliding) P.anim.play('idle', { fade: 0.2 });
	else if (!P.onGround) { if (P.anim.name !== 'jump' && P.vy < -6) P.anim.play('jump', { once: true, ts: 0.6 }); }
	else if (P.dashT > 0) P.anim.play('running', { ts: 2, fade: 0.08 });
	else if (sp > 3) P.anim.play('running', { ts: sp / 7.5, fade: 0.15 });
	else if (sp > 0.4) P.anim.play('walking', { ts: 1.2 });
	else if (P.emote) P.anim.play(P.emote, { fade: 0.3 });
	else P.anim.play('idle', { fade: 0.25 });
	P.anim.update(dt);
	reachArm(dt);
	// lean into climbs, tilt forward under the glider
	P.pivot.rotation.x = THREE.MathUtils.lerp(P.pivot.rotation.x, P.climbing ? 0.5 : P.gliding ? 0.3 : P.sliding ? -0.25 : P.charge ? -0.15 : 0, 1 - Math.exp(-8 * dt));
	P.pivot.rotation.z = 0;
	if (P.hop) { // the flip itself
		const f = Math.min(1, P.hop.t / P.hop.dur), e = f * f * (3 - 2 * f);
		if (P.hop.kind === 'back') P.pivot.rotation.x = -TAU * e; else P.pivot.rotation.z = -P.hop.side * Math.sin(f * Math.PI) * 0.5;
	}
	if (P.stamina <= 0 && !P.exhausted) { P.stamina = 0; P.exhausted = true; }
	updateGlider(dt);
	P.hurtT -= dt;
	flashMats(P.mats, P.hurtT > 0 ? 0xff2200 : null);
}

function onLand(impact = 0) {
	if (P.gliding) closeGlider();
	if (impact > 24) { hurtPlayer((impact - 22) * 3.5, P.pos.x, P.pos.z, 0, { pure: true }); cues.bubble(P.hasGlider ? '🪂' : '🦴', true); }
	dust.emit({ x: P.pos.x, y: P.pos.y + 0.1, z: P.pos.z }, { count: 8, color: 0x9a8a70, speed: 3, life: 0.6, size: 0.7, flat: true, alpha: 0.6 });
	if (impact > 6) { sfx.thud(Math.min(1, impact / 20)); if (impact > 12 && impact <= 24) sfx.voice('land'); }
}

function jump() {
	if (P.dead || dialogOpen) return;
	if (P.mounted) { const h = P.mounted; if (h.onGround) { h.vy = 10; h.onGround = false; sfx.jump(); } return; }
	if (!P.onGround) {
		if (P.gliding) { closeGlider(); return; }
		if (P.stamina > 3 && P.pos.y - getHeight(P.pos.x, P.pos.z) > 1.2) { if (P.hasGlider) openGlider(); else hint('noglider', '🪂 You have no glider yet. Keeper Orla on the plateau\'s south rim can give you one.'); }
		return;
	}
	if (P.attack.active) return;
	if (P.climbing) { // leap up the cliff
		const cost = setBonus() === 'climber' ? 7.5 : 15;
		if (P.stamina < cost) return;
		P.stamina -= cost; P.staminaDelay = 0.8;
		const inp = inputDir(); P.vx += inp.x * 4; P.vz += inp.z * 4;
		P.vy = 11; P.onGround = false; sfx.jump();
		P.anim.play('jump', { once: true, ts: 1.5, fade: 0.08, force: true });
		return;
	}
	if (P.sliding) return;
	if (P.lock && !P.lock.dead && !P.charge && lockHop()) return;
	P.vy = 10; P.onGround = false; P.emote = null;
	P.anim.play('jump', { once: true, ts: 1.5, fade: 0.08 });
	sfx.jump();
}

function softTarget(range, cone, fromCamera = true) {
	const p = P.pos;
	if (P.lock && !P.lock.dead && Math.hypot(P.lock.root.position.x - p.x, P.lock.root.position.z - p.z) < range + P.lock.T.radius + 4) return P.lock;
	let fx, fz;
	if (fromCamera) { fx = -Math.sin(cam.yaw); fz = -Math.cos(cam.yaw); } else { fx = Math.sin(P.yaw); fz = Math.cos(P.yaw); }
	const inp = inputDir(); if (inp.moving) { fx = inp.x; fz = inp.z; }
	let best = null, bestScore = 1e9;
	for (const e of enemies) {
		if (e.dead || e.hidden) continue;
		const dx = e.root.position.x - p.x, dz = e.root.position.z - p.z, d = Math.hypot(dx, dz);
		if (d > range + e.T.radius) continue;
		const ang = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / (d || 1))));
		if (ang > cone && d > 2) continue;
		const score = d + ang * 3;
		if (score < bestScore) { bestScore = score; best = e; }
	}
	return best;
}

function startAttack() {
	const A = P.attack;
	A.combo = (A.active || clock - A.lastEnd < 0.4) ? (A.combo + 1) % 3 : 0;
	A.active = true; A.t = 0; A.hitDone = false; A.queued = false;
	const w = curWeapon();
	A.dur = (A.combo === 2 ? 0.55 : 0.4) / (w ? w.speed : 1);
	A.target = softTarget(6 + (w ? w.reach : 0), 1.2);
	const inp = inputDir();
	A.dir = inp.moving ? Math.atan2(inp.x, inp.z) : P.yaw;
	if (A.target) {
		const dx = A.target.root.position.x - P.pos.x, dz = A.target.root.position.z - P.pos.z, d = Math.hypot(dx, dz);
		if (d > 1.9 + (w ? w.reach * 0.6 : 0) + A.target.T.radius) { const l = Math.min(9, (d - 1.5) * 5); P.vx += dx / d * l; P.vz += dz / d * l; }
	}
	P.anim.play('punch', { once: true, fade: 0.05, ts: P.anim.dur('punch') / A.dur * 0.9, force: true });
	sfx.swing(w && w.kind, A.combo);
}
function attackPressed() {
	if (P.dead || dialogOpen) return;
	if (P.rush || P.spin || P.charge || P.aim) return;
	if (!curWeapon()) {
		if (clock - (P.noWeaponMsg || -9) > 4) { P.noWeaponMsg = clock; log('✋ You have no weapon! Pick one up (<span class="kbd">E</span>) — try the tree branch just outside Oakvale.', '#ffcf9a'); }
		return;
	}
	if (P.mounted) { mountedSwing(); return; }
	if (P.flurryT > 0) { flurryRush(); return; }
	const A = P.attack;
	if (A.active) { if (A.t > A.dur * 0.35) A.queued = true; return; }
	startAttack();
}

function mountedSwing() {
	if (clock - (P.mountSwingT || -9) < 0.5) return;
	P.mountSwingT = clock; sfx.whoosh();
	const w = curWeapon(), hp = P.mounted.root.position; let hits = 0;
	for (const e of enemies) {
		if (e.dead || e.hidden) continue;
		const dx = e.root.position.x - hp.x, dz = e.root.position.z - hp.z, d = Math.hypot(dx, dz);
		if (d > 3.2 + w.reach + e.T.radius || Math.abs(e.y - hp.y) > 3) continue;
		damageEnemy(e, P.damage * w.mult * 1.2, dx / (d || 1), dz / (d || 1), 10, 3);
		if (w.element) applyElement(e, w.element);
		hits++;
	}
	if (hits) { wearWeapon(); hitStop = 0.06; shake = Math.max(shake, 0.2); sfx.hit(1.1, w.kind); }
}
function punchHit() {
	const A = P.attack, p = P.pos;
	const w = curWeapon(), reach = w ? w.reach : 0;
	const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw), cx = p.x + fx * (1.1 + reach * 0.6), cz = p.z + fz * (1.1 + reach * 0.6);
	const mult = [1, 1.15, 1.9][A.combo] * (w ? w.mult : 1), knock = [5, 6, 15][A.combo] * (w && w.kind === 'axe' ? 1.6 : 1);
	let hits = 0;
	for (const e of enemies) {
		if (e.dead || e.hidden) continue;
		const ep = e.root.position, d = Math.hypot(ep.x - cx, ep.z - cz);
		const dx = ep.x - p.x, dz = ep.z - p.z, l = Math.hypot(dx, dz) || 1;
		// wide weapons (axes, greatswords) sweep everything in a half-circle in front
		const swept = w && w.wide && l < 2.6 + reach + e.T.radius && (dx * fx + dz * fz) / l > -0.1;
		if ((d > 1.7 + reach * 0.6 + e.T.radius && !swept) || Math.abs(e.y - p.y) > 2.5) continue;
		damageEnemy(e, P.damage * mult, dx / l, dz / l, knock, A.combo === 2 ? 6 : 0);
		if (w && w.element) applyElement(e, w.element);
		hits++;
	}
	// strike shrine runes
	if (PZ.s && PZ.phase === 'input') {
		let bk = -1, bd = 1.6 + reach * 0.6;
		PZ.s.pillars.forEach((pl, k) => { const d = Math.hypot(pl.x - cx, pl.z - cz); if (d < bd) { bd = d; bk = k; } });
		if (bk >= 0) strikePillar(bk);
	}
	// swat incoming bullets back at the shooter
	for (const pr of projectiles) {
		if (pr.owner !== 'enemy') continue;
		const q = pr.mesh.position;
		if ((q.x - cx) ** 2 + (q.z - cz) ** 2 < (1.9 + reach * 0.6) ** 2 && Math.abs(q.y - (p.y + 1)) < 2) {
			pr.owner = 'player'; pr.dmg *= 3; pr.vel.multiplyScalar(-1.4); pr.life = 3; pr.color = 0x9fe8ff; pr.deflected = true;
			if (pr.grav) { pr.grav = 0; pr.vel.y = Math.abs(pr.vel.y) * 0.15; } // a swatted boulder flies straight back
			particles.ring(q, 0.3, { count: 24, color: 0x9fe8ff, size: 0.4, life: 0.4, out: 6 }); sfx.crit(); hitStop = 0.08;
			hint('deflect', '🛡️ Attack an incoming shot at the right moment to knock it back at the shooter!');
		}
	}
	if (hits) {
		wearWeapon();
		hitStop = A.combo === 2 ? 0.11 : 0.055; shake = Math.max(shake, A.combo === 2 ? 0.35 : 0.15);
		sfx.hit(A.combo === 2 ? 1.3 : 1, w ? w.kind : null);
	}
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
function dash() {
	if (P.dead || dialogOpen || P.mounted || P.dashCd > 0 || P.stamina < 20) return;
	const inp = inputDir();
	P.dashDir = inp.moving ? { x: inp.x, z: inp.z } : { x: Math.sin(P.yaw), z: Math.cos(P.yaw) };
	P.dashT = 0.22; P.iframes = 0.38; P.dashCd = 0.7; P.stamina -= 20; P.staminaDelay = 0.6; P.perfectT = 0.3;
	P.attack.active = false; P.emote = null;
	sfx.dash();
}
function drinkPotion() {
	if (invOpen) { /* allowed from the inventory */ }
	if (P.dead || P.potions <= 0) return;
	if (P.hp >= P.maxHp) { cues.bubble('❤️'); return; }
	P.potions--; const heal = Math.round(P.maxHp * 0.5);
	P.hp = Math.min(P.maxHp, P.hp + heal);
	ftext.add({ x: P.pos.x, y: P.pos.y + 2.4, z: P.pos.z }, '+' + heal, 'heal');
	particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 30, color: 0x66ff88, speed: 2, up: 3, life: 1, size: 0.4, spread: 1 });
	sfx.potion();
}

function hurtPlayer(dmg, fromX, fromZ, knock = 6, opts = {}) {
	if (P.dead) return;
	if (P.iframes > 0) { if (P.perfectT > 0 && knock > 0) triggerFlurry(); return; }
	// a raised shield stops blows from the front; raised just in time it's a perfect guard that staggers the attacker
	const sh = curShield();
	if (P.guard && sh && !opts.pure) {
		const fx = fromX - P.pos.x, fz = fromZ - P.pos.z, fl = Math.hypot(fx, fz) || 1;
		if ((fx * Math.sin(P.yaw) + fz * Math.cos(P.yaw)) / fl > 0.25) {
			const at = { x: P.pos.x + Math.sin(P.yaw) * 0.6, y: P.pos.y + 0.9, z: P.pos.z + Math.cos(P.yaw) * 0.6 };
			if (clock - P.guardT0 < 0.28) {
				particles.ring(at, 0.4, { count: 36, color: 0xfff0b0, size: 0.45, life: 0.45, out: 7 }); sfx.block(true); hitStop = 0.1; shake = Math.max(shake, 0.25);
				particles.emit(at, { count: 22, color: 0xffe9a0, speed: 6, life: 0.4, size: 0.35 });
				for (const e of enemies) { if (e.dead || e.T.heavy) continue; const dx = e.root.position.x - P.pos.x, dz = e.root.position.z - P.pos.z, d = Math.hypot(dx, dz); if (d < 4 + e.T.radius) { e.stagger = 1.1; e.action = null; e.kx += dx / (d || 1) * 9; e.kz += dz / (d || 1) * 9; } }
				P.iframes = 0.3; return;
			}
			const pre = Math.round(dmg);
			dmg = Math.max(0, dmg - sh.guard) * 0.25; // the shield takes the blow; only a little gets through if it's too weak
			particles.emit(at, { count: 12, color: 0xfff4d0, speed: 4, life: 0.3, size: 0.25 }); sfx.block(false);
			if (!P.mounted) { P.kx -= fx / fl * knock * 0.35; P.kz -= fz / fl * knock * 0.35; }
			P.iframes = 0.25; wearGear('shield', Math.max(1, Math.round(pre / 8)));
			if (dmg < 1) { particles.ring(at, 0.25, { count: 16, color: 0xcfe0ff, size: 0.25, life: 0.3, out: 3 }); return; }
			knock = 0;
		}
	}
	if (!opts.pure) { // armour: each point of defence soaks a little more
		dmg *= 100 / (100 + totalDefense() * 5);
		if (opts.fire && setBonus() === 'ember') dmg *= 0.5;
		if (setBonus() === 'iron') knock = 0;
	}
	P.charge = null;
	dmg = Math.max(1, Math.round(dmg * (0.9 + Math.random() * 0.2)));
	P.hp -= dmg; P.lastHurt = clock; P.iframes = 0.3; P.hurtT = 0.15; P.emote = null;
	ftext.add({ x: P.pos.x, y: P.pos.y + 2.2, z: P.pos.z }, '-' + dmg, 'pdmg');
	const dx = P.pos.x - fromX, dz = P.pos.z - fromZ, l = Math.hypot(dx, dz) || 1;
	if (!P.mounted) { P.kx += dx / l * knock; P.kz += dz / l * knock; }
	vignette(); shake = Math.max(shake, 0.3); sfx.hurt(); if (!opts.pure) cues.hurt(fromX, fromZ);
	particles.emit({ x: P.pos.x, y: P.pos.y + 1.2, z: P.pos.z }, { count: 12, color: 0xff6633, speed: 5, life: 0.4, size: 0.3 });
	if (P.hp <= 0) playerDie();
	else if (!opts.pure && Math.random() < 0.35) { // a Rotling that lands a blow snickers about it
		const g = enemies.find(e => e.T.proc === 'rotling' && !e.dead && Math.hypot(e.root.position.x - fromX, e.root.position.z - fromZ) < 4);
		if (g) setTimeout(() => sfx.goblin('laugh', g.root.position.x, g.root.position.z, g.T.scale || 1), 350);
	}
}
function playerDie() {
	P.hp = 0; P.dead = true; P.deathT = 4.5; P.attack.active = false; P.lock = null; P.rush = null; P.flurryT = 0; $('flurry').classList.remove('on');
	if (P.mounted) dismount();
	P.anim.play('death', { once: true, fade: 0.1 });
	sfx.die(); $('dead').classList.remove('hidden'); $('bossbar').classList.add('hidden');
	for (const e of enemies) if (e.aggro) { e.aggro = false; e.state = 'return'; e.action = null; }
}
function respawn() {
	if (TUT.on) return respawnPlateau();
	const v = VILLAGES.find(v => v.id === P.respawn) || VILLAGES[0];
	const lost = Math.floor(P.gold * 0.1); P.gold -= lost;
	P.pos.set(v.x + 2, getHeight(v.x + 2, v.z + 5), v.z + 5);
	P.cave = null; caveF = 0; P.dead = false; P.gliding = false; P.exhausted = false; P.hp = P.maxHp; P.stamina = 100; P.vx = P.vz = P.kx = P.kz = P.vy = 0; P.iframes = 2;
	P.anim.play('idle', { fade: 0.01 });
	$('dead').classList.add('hidden');
	projectiles.forEach(pr => scene.remove(pr.mesh)); projectiles.length = 0;
	banner(v.name, lost ? `You lost ${lost} gold` : 'You wake by the well', 3);
}

function flashMats(mats, color) {
	for (const m of mats) {
		if (!m.emissive) continue;
		if (m.userData.baseE === undefined) { m.userData.baseE = m.emissive.getHex(); m.userData.baseI = m.emissiveIntensity; }
		if (color) { m.emissive.setHex(color); m.emissiveIntensity = 1.2; }
		else if (m.emissive.getHex() !== m.userData.baseE) { m.emissive.setHex(m.userData.baseE); m.emissiveIntensity = m.userData.baseI; }
	}
}

// ---- the hero's outfit: the Adventurer's own tunic (re-dyed by body armour) and a velvet hood
// sewn from SheenChair.glb (threejs.org/examples, Wayfair, CC BY 4.0), fitted to the measured head
function makeTunic(c) {
	const F = ASSETS.fabric, fit = fitOf(c);
	// the tunic is the Adventurer's own cloth: green body, light green trim
	P.tunicMats = []; P.trimMats = [];
	dress(c, (name, o, m) => {
		if (/^Backpack/.test(o.name)) return false; // no pack: the glider folds away instead
		if (/^Adventurer_Body/.test(o.name) && name === 'Green') P.tunicMats.push(m);
		if (/^Adventurer_Body/.test(o.name) && name === 'LightGreen') P.trimMats.push(m);
	});
	P.tunic = null;
	if (!F) return;
	const fabric = F.fabric.clone();
	for (const key of ['map', 'normalMap', 'roughnessMap', 'sheenColorMap', 'sheenRoughnessMap']) {
		const t = fabric[key]; if (!t) continue;
		const t2 = t.clone(); t2.repeat.set(4, 2); t2.offset.set(0, 0); t2.wrapS = t2.wrapT = THREE.RepeatWrapping; t2.needsUpdate = true; fabric[key] = t2;
	}
	fabric.aoMap = null; fabric.lightMap = null;
	fabric.color.setRGB(0.10, 0.36, 0.14); // forest green
	if (fabric.sheenColor) fabric.sheenColor.setRGB(0.55, 0.9, 0.5);
	fabric.side = THREE.DoubleSide;
	P.tunicMat = fabric;
	const gold = new THREE.MeshStandardMaterial({ color: 0xe0b040, metalness: 0.9, roughness: 0.3 });

	// ---- hood: an ellipsoid shell with a face opening, open underneath, plus a pointed tail
	const H = fit.head, sx = H.r.x * 1.32, sy = H.r.y * 1.18, sz = H.r.z * 1.3, cy = H.c.y + H.r.y * 0.08, cz = H.c.z - H.r.z * 0.08, hk = sy / 0.47;
	const hg = new THREE.SphereGeometry(1, 32, 20, 0, TAU, 0.85, Math.PI - 0.85).rotateX(Math.PI / 2); // pole -> +Z (face hole)
	hg.scale(sx, sy, sz);
	{ // drop triangles under the chin line so the hood is open at the bottom
		const pos = hg.attributes.position, idx = hg.index.array, keep = [];
		for (let i = 0; i < idx.length; i += 3) {
			const a = idx[i], b = idx[i + 1], c2 = idx[i + 2];
			const minY = Math.min(pos.getY(a), pos.getY(b), pos.getY(c2)), maxZ = Math.max(pos.getZ(a), pos.getZ(b), pos.getZ(c2));
			if (minY < -0.42 * sy && maxZ > -0.2 * sz) continue;   // open below the face/sides
			if (minY < -0.62 * sy) continue;                        // shorter drape at the back
			keep.push(a, b, c2);
		}
		hg.setIndex(keep); hg.computeVertexNormals();
	}
	const hood = new THREE.Group();
	const shell = new THREE.Mesh(hg, fabric); shell.position.set(H.c.x, cy, cz); hood.add(shell);
	const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 6, 32), gold);
	rim.scale.set(sx * Math.sin(0.85), sy * Math.sin(0.85), 1); rim.position.set(H.c.x, cy, cz + sz * Math.cos(0.85)); hood.add(rim);
	const tailDir = new THREE.Vector3(0, -0.45, -1).normalize();
	const tail = new THREE.Mesh(new THREE.ConeGeometry(0.15 * hk, 0.55 * hk, 12), fabric);
	tail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tailDir);
	tail.position.set(H.c.x, cy + sy * 0.62, cz - sz * 0.7).addScaledVector(tailDir, 0.24 * hk); hood.add(tail);
	const tassel = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05 * hk, 0), gold);
	tassel.position.copy(tail.position).addScaledVector(tailDir, 0.29 * hk); hood.add(tassel);
	pinToBone(c, 'Head', hood);
	P.hood = hood;
}
// ---- material and limb helpers built from SheenChair's materials
function prepMat(src, color) {
	const m = src.clone();
	for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'sheenColorMap', 'sheenRoughnessMap']) {
		const t = m[key]; if (!t) continue;
		const t2 = t.clone(); t2.repeat.set(3, 2); t2.offset.set(0, 0); t2.rotation = 0; t2.wrapS = t2.wrapT = THREE.RepeatWrapping; t2.needsUpdate = true; m[key] = t2;
	}
	m.aoMap = null; m.lightMap = null;
	if (color !== undefined) m.color.setHex(color);
	return m;
}
function segment(a, b, r0, r1, mat, radial = 14) {
	const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
	const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, radial), mat);
	mesh.position.copy(A).addScaledVector(d, 0.5);
	mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
	return mesh;
}
// the bone Ultrahand's beam starts from
function findPalm(c) {
	c.model.traverse(o => { if (o.isBone && o.name === 'WristR') P.palm = o; });
}

// Ultrahand: the right arm reaches out toward the prop it is aiming at or holding (applied on top of the animation)
const _rq = new THREE.Quaternion(), _rq2 = new THREE.Quaternion(), _ra = new THREE.Vector3(), _rb = new THREE.Vector3(), _rt = new THREE.Vector3();
function reachArm(dt) {
	if (!P.arm) { const b = {}; P.char.model.traverse(o => { if (o.isBone) b[o.name] = o; }); P.arm = { up: b.UpperArmR, lo: b.LowerArmR, wr: b.WristR }; P.reachK = 0; }
	const A = P.arm; if (!A.up || !A.lo || !A.wr) return;
	const on = UH && UHS.aiming && !P.gliding && !P.climbing && !P.dead && !P.mounted;
	P.reachK = THREE.MathUtils.lerp(P.reachK, on ? 1 : 0, 1 - Math.exp(-10 * dt));
	if (P.wHolder) P.wHolder.visible = !on; // the hand is busy, so the weapon is put away
	if (P.reachK < 0.01) return;
	if (UH.held) _rt.copy(UH.held.mesh.position);
	else if (UH.target) _rt.copy(UH.target.mesh.position);
	else { camera.getWorldDirection(_rt); _rt.multiplyScalar(6).add(camera.position); }
	P.root.updateMatrixWorld(true);
	// swing a bone so its segment (bone -> child) points at the target
	const aim = (bone, child, k) => {
		bone.getWorldPosition(_ra); child.getWorldPosition(_rb);
		const cur = _rb.sub(_ra).normalize(), want = _rt.clone().sub(_ra).normalize();
		_rq.setFromUnitVectors(cur, want); _rq.slerp(_rq2.identity(), 1 - k); // partial swing
		bone.getWorldQuaternion(_rq2); _rq2.premultiply(_rq);
		bone.parent.getWorldQuaternion(_rq).invert(); bone.quaternion.copy(_rq.multiply(_rq2));
		bone.updateMatrixWorld(true);
	};
	aim(A.up, A.lo, P.reachK); aim(A.lo, A.wr, P.reachK);
}

// Pin a group (modelled in metres relative to the character's feet, facing +Z) to a bone.
function pinToBone(c, boneName, g) {
	g.traverse(o => { if (o.isMesh) { o.castShadow = true; c.meshes.push(o); } });
	let bone = null; c.model.traverse(o => { if (o.isBone && o.name === boneName) bone = o; });
	if (!bone) return;
	c.root.updateMatrixWorld(true);
	const ws = new THREE.Vector3(), wq = new THREE.Quaternion(), rq = new THREE.Quaternion();
	bone.getWorldScale(ws); bone.getWorldQuaternion(wq); c.root.getWorldQuaternion(rq);
	const holder = new THREE.Group();
	holder.scale.setScalar(1 / ws.x);
	holder.quaternion.copy(wq.invert().multiply(rq));
	const local = c.root.worldToLocal(bone.getWorldPosition(new THREE.Vector3()));
	g.position.set(-local.x, -local.y, -local.z);
	holder.add(g); bone.add(holder);
}

// ---- traversal: paraglider (canopy from SheenChair's Mango velvet, frame from its wood)
const CLIMB_GRADE = 1.0; // slopes steeper than 45° must be climbed
const hintsShown = new Set();
function hint(id, msg) { if (hintsShown.has(id)) return; hintsShown.add(id); log(msg, '#bfe8ff'); }
function makeGlider(c) {
	const g = new THREE.Group(); g.visible = false;
	const k = MODEL_DEFS.hero.height / 1.35, J = fitOf(c).at;
	const cloth = ASSETS.fabric ? prepMat(ASSETS.fabric.fabric) : new THREE.MeshStandardMaterial({ color: 0xd08030 });
	cloth.side = THREE.DoubleSide; cloth.color.setRGB(0.95, 0.55, 0.2); cloth.emissive = new THREE.Color(0x3a1a06);
	const stripe = (ASSETS.chairMats && ASSETS.chairMats['fabric Mystere Peacock Velvet']) ? prepMat(ASSETS.chairMats['fabric Mystere Peacock Velvet']) : new THREE.MeshStandardMaterial({ color: 0x106070 });
	stripe.side = THREE.DoubleSide; stripe.metalness = 0;
	const wood = ASSETS.chairMats && ASSETS.chairMats['wood Brown'] ? prepMat(ASSETS.chairMats['wood Brown']) : new THREE.MeshStandardMaterial({ color: 0x6b4a2f });
	const R = 1.5 * k, cy = 1.15 * k;
	const canopy = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.95 * k, 24, 1, true, Math.PI - 1.0, 2.0).rotateX(Math.PI / 2).translate(0, cy, -0.05), cloth);
	g.add(canopy);
	for (const s of [-1, 1]) {
		const band = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.004, R + 0.004, 0.16 * k, 24, 1, true, Math.PI - 1.0, 2.0).rotateX(Math.PI / 2).translate(0, cy, -0.05 + s * 0.3 * k), stripe);
		g.add(band);
	}
	// frame: a spar along the leading edge and two struts down to the shoulders
	const spar = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.02, R + 0.02, 0.04 * k, 24, 1, true, Math.PI - 1.0, 2.0).rotateX(Math.PI / 2).translate(0, cy, 0.42 * k), wood);
	g.add(spar);
	for (const s of [-1, 1]) {
		const top = [s * Math.sin(1.0) * R, cy + Math.cos(1.0) * R, 0.1 * k], bot = [s * 0.3, J.UpperArmL.y + 0.62, J.UpperArmL.z]; // to the raised hands
		g.add(segment(top, bot, 0.016 * k, 0.016 * k, wood, 6));
	}
	g.traverse(o => { if (o.isMesh) o.castShadow = true; });
	c.root.add(g); P.glider = g; P.gliderOpen = 0;
}
function openGlider() {
	P.gliding = true; P.vy = Math.max(P.vy, -3);
	sfx.glider(); hintsShown.add('glide');
}
function closeGlider() { P.gliding = false; }
function updateGlider(dt) {
	if (!P.glider) return;
	P.gliderOpen += ((P.gliding ? 1 : 0) - P.gliderOpen) * (1 - Math.exp(-14 * dt));
	P.glider.visible = P.gliderOpen > 0.02;
	P.glider.scale.set(P.gliderOpen, 0.3 + 0.7 * P.gliderOpen, P.gliderOpen);
	P.glider.rotation.x = -P.pivot.rotation.x * 0.6; // keep the wing level while the body leans
	if (P.gliding && Math.random() < dt * 8) {
		_v1.set((Math.random() - 0.5) * 3, 2 + Math.random(), (Math.random() - 0.5) * 3).add(P.pos);
		particles.emit(_v1, P.automaton ? { count: 1, color: 0x7dffb0, speed: 0.4, life: 0.6, size: 0.12, alpha: 0.8 } : { count: 1, color: 0xffffff, speed: 0.3, life: 0.4, size: 0.18, alpha: 0.5 });
	}
}

// ============================================================== weapons
const WEAPONS = {
	branch: { name: 'Tree Branch', kind: 'club', mult: 1.2, reach: 0.4, speed: 1.05, dur: 10, tier: 0 },
	rusty: { name: 'Rusty Sword', kind: 'sword', mult: 1.45, reach: 0.7, speed: 1.0, dur: 16, tier: 0 },
	spear: { name: 'Bandit Spear', kind: 'spear', mult: 1.4, reach: 1.6, speed: 1.15, dur: 22, tier: 1 },
	soldier: { name: "Soldier's Sword", kind: 'sword', mult: 1.9, reach: 0.8, speed: 1.0, dur: 28, tier: 1 },
	cleaver: { name: 'Brute Cleaver', kind: 'axe', mult: 2.7, reach: 0.9, speed: 0.7, dur: 22, tier: 1, wide: true },
	ember: { name: 'Ember Blade', kind: 'sword', mult: 2.2, reach: 0.85, speed: 1.0, dur: 30, tier: 2, element: 'fire' },
	frost: { name: 'Frostfang Spear', kind: 'spear', mult: 2.0, reach: 1.7, speed: 1.1, dur: 30, tier: 2, element: 'ice' },
	warblade: { name: "Vex's Warblade", kind: 'great', mult: 3.6, reach: 1.3, speed: 0.8, dur: 70, tier: 3, element: 'fire', wide: true },
	mossmaul: { name: 'Mossheart Maul', kind: 'club', mult: 3.3, reach: 1.1, speed: 0.75, dur: 80, tier: 3, wide: true },
	// the Rotlings' own weapons, dropped when they fall (you can't shoot the bow, but it makes a light club)
	spikedclub: { name: 'Spiked Rotling Club', kind: 'club', mult: 2.3, reach: 1.0, speed: 0.75, dur: 24, tier: 1, wide: true, goblin: true },
	// bows (hold right mouse to draw and aim, let go to shoot; mult is the arrow's damage) and shields (hold G to guard)
	rotbow: { name: 'Rotling Bow', kind: 'bow', mult: 1.0, dur: 16, tier: 0, draw: 0.7, goblin: true },
	travbow: { name: "Traveler's Bow", kind: 'bow', mult: 1.3, dur: 22, tier: 0, draw: 0.65 },
	soldbow: { name: "Soldier's Bow", kind: 'bow', mult: 1.9, dur: 32, tier: 1, draw: 0.6 },
	potlid: { name: 'Pot Lid', kind: 'shield', guard: 4, dur: 10, tier: 0 },
	woodshield: { name: 'Wooden Shield', kind: 'shield', guard: 10, dur: 20, tier: 0 },
	soldshield: { name: "Soldier's Shield", kind: 'shield', guard: 20, dur: 34, tier: 1 },
};
const MAX_BOWS = 3, MAX_SHIELDS = 3;
const isGear = (id) => WEAPONS[id].kind === 'bow' || WEAPONS[id].kind === 'shield';
const MAX_WEAPONS = 5;
// little pictures of each weapon, rendered once from its 3D model
const WICON = {};
function renderIcons(entries, out) { // entries: [[id, () => Object3D]]
	const N = 128, r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
	r.setSize(N, N); r.setClearColor(0x000000, 0); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1;
	const sc = new THREE.Scene(), cam2 = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
	sc.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2)); const dl = new THREE.DirectionalLight(0xffffff, 2.5); dl.position.set(2, 3, 4); sc.add(dl);
	for (const [id, make, tilt = true] of entries) {
		const m = make(), box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
		const g = new THREE.Group(); m.position.sub(c); g.add(m); if (tilt) { g.rotation.z = -Math.PI / 4; g.rotation.y = 0.35; } else g.rotation.x = 0.5; sc.add(g);
		cam2.position.set(0, 0, size * 1.45); cam2.lookAt(0, 0, 0);
		r.render(sc, cam2); out[id] = r.domElement.toDataURL('image/png'); sc.remove(g);
	}
	r.dispose(); r.forceContextLoss();
}
function buildWeaponIcons() { renderIcons(Object.keys(WEAPONS).map(id => [id, () => weaponMesh(id)]), WICON); }
const wimg = (id, cls = 'wimg') => `<img class="${cls}" src="${WICON[id] || ''}" alt="">`;
const wmat = {};
function weaponMats() {
	if (wmat.steel) return wmat;
	const metal = ASSETS.chairMats && ASSETS.chairMats.metal;
	const mk = (hex, o = {}) => { const m = metal ? prepMat(metal, hex) : new THREE.MeshStandardMaterial({ color: hex }); m.metalness = 0.45; m.roughness = 0.3; Object.assign(m, o); return m; };
	wmat.steel = mk(0xd4dbe4); wmat.rust = mk(0x9a6040, { roughness: 0.8, metalness: 0.2 }); wmat.dark = mk(0x3a3438);
	wmat.gold = mk(0xffc548); wmat.gold.emissive = new THREE.Color(0x2a1800);
	wmat.ember = mk(0xff7a30); wmat.ember.emissive = new THREE.Color(0xff3a00); wmat.ember.emissiveIntensity = 1.2;
	wmat.ice = mk(0xbff0ff, { roughness: 0.15 }); wmat.ice.emissive = new THREE.Color(0x2a9cff); wmat.ice.emissiveIntensity = 0.8;
	wmat.red = mk(0x5a0c0c); wmat.red.emissive = new THREE.Color(0xff1a00); wmat.red.emissiveIntensity = 0.9;
	const wood = ASSETS.chairMats && ASSETS.chairMats['wood Brown'];
	wmat.wood = wood ? prepMat(wood) : new THREE.MeshStandardMaterial({ color: 0x6b4a2f });
	wmat.grip = ASSETS.chairMats && ASSETS.chairMats['wood Black'] ? prepMat(ASSETS.chairMats['wood Black']) : new THREE.MeshStandardMaterial({ color: 0x222 });
	wmat.bark = new THREE.MeshStandardMaterial({ color: 0x6a4a30, roughness: 1 });
	return wmat;
}
// ---- smooth weapon shapes
// a blade swept along +Y: a lens-shaped cross-section (sharp edges, thick spine) whose width follows `prof(t)` (t 0..1)
function bladeGeo(len, wid, thick, prof = (t) => 1 - Math.pow(Math.max(0, (t - 0.72) / 0.28), 1.6), rings = 24, around = 12) {
	const pos = [], idx = [];
	for (let j = 0; j <= rings; j++) {
		const t = j / rings, w = Math.max(0.0005, wid * 0.5 * prof(t)), th = thick * 0.5 * Math.max(0.15, Math.min(1, prof(t) * 1.4));
		for (let i = 0; i < around; i++) { const a = i / around * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a); pos.push(c * w, t * len, Math.sign(sn) * Math.pow(Math.abs(sn), 1.6) * th); }
	}
	for (let j = 0; j < rings; j++) for (let i = 0; i < around; i++) { const a = j * around + i, b = j * around + (i + 1) % around, c = a + around, d = b + around; idx.push(a, b, d, a, d, c); }
	const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
	g.computeVertexNormals(); return g;
}
// a round profile spun around +Y (a haft, a club, a pommel): pts are [radius, y]
function spun(pts, seg = 16) { return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg); }
// a weapon model with the grip at the origin and the business end along +Y
function weaponMesh(id) {
	const M = weaponMats(), W = WEAPONS[id], g = new THREE.Group();
	const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
	const sword = (len, wid, bladeM, guardM, curve = 0) => {
		// wrapped grip, a round pommel, a swept crossguard with ball ends, then the tapered blade
		add(spun([[0.001, -0.15], [0.03, -0.14], [0.026, -0.1], [0.03, -0.05], [0.026, 0.0], [0.03, 0.05], [0.001, 0.06]]), M.grip, 0, 0, 0);
		add(new THREE.SphereGeometry(0.042, 16, 10).scale(1, 0.8, 1), guardM, 0, -0.165, 0);
		const gw = wid * 3.2;
		add(new THREE.CapsuleGeometry(0.024, gw, 6, 12).rotateZ(Math.PI / 2), guardM, 0, 0.08, 0);
		add(new THREE.SphereGeometry(0.03, 12, 8), guardM, 0, 0.08, 0).scale.set(1.6, 1.3, 1.2);
		for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.032, 12, 8), guardM, s * (gw / 2 + 0.02), 0.095, 0);
		const bl = add(bladeGeo(len + wid * 1.2, wid, 0.026), bladeM, 0, 0.09, 0);
		if (curve) bl.rotation.z = curve;
	};
	if (W.kind === 'bow' && id !== 'rotbow') { // a recurve stave swept back from the grip, tips curling forward, with a taut string
		const S = id === 'soldbow' ? { R: 0.72, A: 0.8, wood: 0x3e2a1c, tip: 0xc0c6cf, grip: 0xd9a520 } : { R: 0.62, A: 0.78, wood: 0x8a5a32, tip: 0xd9c9a0, grip: 0x4a2e1c };
		const wood = new THREE.MeshStandardMaterial({ color: S.wood, roughness: 0.7 }), tipM = new THREE.MeshStandardMaterial({ color: S.tip, roughness: 0.4, metalness: id === 'soldbow' ? 0.6 : 0 });
		const pts = [];
		for (let i = 0; i <= 24; i++) { const a = -S.A + 2 * S.A * i / 24, f = Math.abs(a) / S.A; pts.push(new THREE.Vector3(0, S.R * Math.sin(a), -S.R * (1 - Math.cos(a)) * 0.9 + 0.09 * Math.max(0, (f - 0.72) / 0.28) ** 2)); }
		// a tube round the curve, its rings scaled so the limb is thick at the grip and slender at the tips
		const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.02, 12), tp = tube.attributes.position, curve = new THREE.CatmullRomCurve3(pts);
		for (let i = 0; i < tp.count; i++) { const ring = Math.floor(i / 13), u = ring / 64, c = curve.getPointAt(u), f = Math.abs(u - 0.5) * 2, k = 1.25 - 0.6 * f;
			tp.setXYZ(i, c.x + (tp.getX(i) - c.x) * k, c.y + (tp.getY(i) - c.y) * k, c.z + (tp.getZ(i) - c.z) * k); }
		smoothNormals(tube);
		add(tube, wood, 0, 0, 0);
		add(spun([[0.001, -0.08], [0.03, -0.075], [0.033, 0], [0.03, 0.075], [0.001, 0.08]]), new THREE.MeshStandardMaterial({ color: S.grip, roughness: id === 'soldbow' ? 0.35 : 0.9, metalness: id === 'soldbow' ? 0.7 : 0 }), 0, 0, 0.005);
		const ends = [pts[0], pts[24]];
		for (const e of ends) add(new THREE.SphereGeometry(0.022, 12, 8), tipM, e.x, e.y, e.z);
		add(new THREE.CylinderGeometry(0.0035, 0.0035, ends[1].y - ends[0].y, 6), new THREE.MeshStandardMaterial({ color: 0xeee6d0, roughness: 1 }), 0, 0, ends[0].z);
	} else if (W.kind === 'shield') { // faces +Z, strap side to -Z
		if (id === 'soldshield') { // a steel heater shield, blue field and a gold rim and crest
			const shape = (k) => { const sh = new THREE.Shape(); sh.moveTo(-0.27 * k, 0.3 * k); sh.quadraticCurveTo(0, 0.36 * k, 0.27 * k, 0.3 * k); sh.quadraticCurveTo(0.3 * k, -0.08 * k, 0, -0.42 * k); sh.quadraticCurveTo(-0.3 * k, -0.08 * k, -0.27 * k, 0.3 * k); return sh; };
			const ex = (k, d, b) => new THREE.ExtrudeGeometry(shape(k), { depth: d, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 4, curveSegments: 24 }).translate(0, 0, -d / 2);
			add(ex(1.06, 0.02, 0.012), M.gold, 0, 0, -0.012);
			add(ex(1, 0.028, 0.014), new THREE.MeshStandardMaterial({ color: 0x2f5d9a, roughness: 0.45, metalness: 0.35 }), 0, 0, 0.004);
			add(new THREE.SphereGeometry(0.07, 20, 12).scale(1, 1.25, 0.35), M.gold, 0, 0.02, 0.03);
			add(new THREE.CapsuleGeometry(0.012, 0.42, 4, 10), M.gold, 0, -0.03, 0.026);
		} else if (id === 'woodshield') { // round planks with an iron rim, two iron bands and a boss
			add(spun([[0.001, 0.035], [0.15, 0.03], [0.29, 0.012], [0.31, -0.005], [0.29, -0.02], [0.001, -0.015]], 32).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.85 }), 0, 0, 0);
			add(new THREE.TorusGeometry(0.305, 0.018, 10, 48), M.dark, 0, 0, 0.0);
			for (const y of [-0.12, 0.12]) add(new THREE.CapsuleGeometry(0.012, 0.5 * Math.sqrt(1 - (y / 0.31) ** 2) * 1.1, 4, 8).rotateZ(Math.PI / 2), M.dark, 0, y, 0.03);
			add(new THREE.SphereGeometry(0.06, 18, 12).scale(1, 1, 0.6), M.dark, 0, 0, 0.035);
		} else { // a dented pot lid with a knob
			add(spun([[0.001, 0.045], [0.1, 0.04], [0.2, 0.018], [0.23, 0.0], [0.225, -0.008], [0.001, -0.004]], 28).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.35, metalness: 0.7 }), 0, 0, 0);
			add(new THREE.SphereGeometry(0.035, 14, 10).scale(1.3, 1.3, 0.8), M.dark, 0, 0, 0.055);
		}
		add(new THREE.CapsuleGeometry(0.014, 0.14, 4, 8), M.grip, 0, 0, -0.04); // the strap behind
	} else if (id === 'spikedclub') g.add(goblinClub());
	else if (id === 'rotbow') g.add(goblinBowMesh());
	else if (id === 'mossmaul') { // a root-bound haft with a chunk of the warden's heart-stone for a head
		add(spun([[0.001, -0.15], [0.04, -0.14], [0.034, 0.2], [0.042, 0.5], [0.036, 0.8], [0.001, 0.82]]), M.bark, 0, 0, 0);
		add(new THREE.DodecahedronGeometry(0.17, 0).scale(1.3, 1, 1), new THREE.MeshStandardMaterial({ color: 0x6f6a5f, roughness: 0.95 }), 0, 0.82, 0);
		add(new THREE.SphereGeometry(0.15, 16, 10).scale(1.35, 0.45, 1.1), new THREE.MeshStandardMaterial({ color: 0x4d6a26, roughness: 1 }), 0, 0.93, 0);
		add(new THREE.SphereGeometry(0.07, 14, 10), new THREE.MeshStandardMaterial({ color: 0xffb347, emissive: 0xff8a1a, emissiveIntensity: 2 }), 0, 0.8, 0.15);
		add(new THREE.TorusGeometry(0.045, 0.014, 8, 20).rotateX(Math.PI / 2), M.bark, 0, 0.62, 0);
	} else if (W.kind === 'club') { // a branch that swells toward the end, with a stub and a few leaves
		add(spun([[0.001, -0.14], [0.034, -0.13], [0.03, 0.1], [0.04, 0.4], [0.058, 0.62], [0.05, 0.72], [0.001, 0.75]]), M.bark, 0, 0, 0);
		add(new THREE.CylinderGeometry(0.012, 0.025, 0.25, 10).rotateZ(0.7), M.bark, 0.07, 0.45, 0);
		add(new THREE.SphereGeometry(0.07, 14, 10).scale(1, 0.6, 1.2), new THREE.MeshStandardMaterial({ color: 0x4f8a35 }), 0.15, 0.55, 0);
	} else if (id === 'rusty') sword(0.62, 0.075, M.rust, M.rust);
	else if (id === 'soldier') sword(0.72, 0.08, M.steel, M.gold);
	else if (id === 'ember') { sword(0.75, 0.085, M.ember, M.dark); }
	else if (id === 'warblade') { sword(1.05, 0.13, M.red, M.gold); add(new THREE.SphereGeometry(0.045, 14, 10), M.ember, 0, 0.08, 0.035); }
	else if (W.kind === 'spear') {
		add(spun([[0.001, -0.5], [0.022, -0.49], [0.02, 0.4], [0.022, 1.18], [0.001, 1.2]], 12), id === 'frost' ? M.steel : M.wood, 0, 0, 0);
		add(bladeGeo(0.32, 0.11, 0.035, (t) => Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5 + 0.3) * (1 - Math.pow(t, 3))), id === 'frost' ? M.ice : M.steel, 0, 1.18, 0);
		add(new THREE.TorusGeometry(0.03, 0.012, 8, 20).rotateX(Math.PI / 2), M.gold, 0, 1.19, 0);
		if (id === 'frost') for (const s of [-1, 1]) add(new THREE.ConeGeometry(0.03, 0.16, 12).rotateZ(s * 2.2), M.ice, s * 0.07, 1.2, 0);
	} else if (W.kind === 'axe') {
		add(spun([[0.001, -0.18], [0.035, -0.17], [0.03, 0.3], [0.034, 0.75], [0.03, 0.82], [0.001, 0.83]], 12), M.wood, 0, 0, 0);
		// a crescent bit, bevelled so its faces round over toward the edge
		const sh = new THREE.Shape();
		sh.moveTo(-0.04, -0.07); sh.quadraticCurveTo(0.12, -0.08, 0.2, -0.17); sh.quadraticCurveTo(0.36, 0, 0.2, 0.17); sh.quadraticCurveTo(0.12, 0.08, -0.04, 0.07); sh.closePath();
		const bit = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 16 }).translate(0, 0, -0.006);
		add(bit, M.steel, 0.02, 0.68, 0);
		add(new THREE.CapsuleGeometry(0.04, 0.1, 6, 12), M.dark, 0, 0.68, 0);
		add(new THREE.ConeGeometry(0.035, 0.12, 12).rotateZ(Math.PI / 2), M.dark, -0.08, 0.68, 0);
	}
	const tip = new THREE.Object3D(); tip.position.y = isGear(id) ? 0.3 : W.kind === 'spear' ? 1.4 : id === 'spikedclub' ? 1.2 : id === 'rotbow' ? 0.4 : id === 'mossmaul' ? 0.95 : W.kind === 'club' ? 0.7 : W.kind === 'axe' ? 0.75 : id === 'warblade' ? 1.2 : 0.85; g.add(tip); g.userData.tip = tip;
	return g;
}
function curWeapon() { const w = P.weapons[P.wi]; return w ? { ...WEAPONS[w.id], id: w.id, inst: w } : null; }
function makeWeaponMount(c) {
	// grip sits in the golem's floating right fist, blade pointing forward and up from the forearm
	const J = fitOf(c).at, ao = golemArmOut(-1);
	const mount = new THREE.Group(), holder = new THREE.Group();
	const elbow = J.LowerArmR, wrist = J.WristR;
	const d = wrist.clone().sub(elbow).normalize(), fwd = new THREE.Vector3(0, 0, 1);
	const axis = fwd.clone().addScaledVector(d, -fwd.dot(d)).normalize();
	holder.position.copy(wrist).lerp(J.Middle3R, 0.7).add(ao); // the centre of the cube fist
	holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
	holder.scale.setScalar(MODEL_DEFS.hero.height / 1.45);
	mount.add(holder); pinToBone(c, 'WristR', mount);
	P.wHolder = holder;
}
function refreshWeaponModel() {
	if (!P.wHolder) return;
	P.wHolder.clear(); P.weaponTip = null;
	const w = curWeapon(); if (!w) return;
	const m = weaponMesh(w.id); P.wHolder.add(m); P.weaponTip = m.userData.tip;
}
function equip(i) {
	P.wi = (i >= 0 && i < P.weapons.length) ? i : -1;
	refreshWeaponModel(); updateWeaponUI();
	const w = curWeapon(); if (w) sfx.whoosh();
}
function cycleWeapon() {
	if (P.dead || P.mounted) return;
	if (!P.weapons.length) { log('✊ You have no weapons — defeat bandits or search the wilds to find some.'); return; }
	equip(P.wi + 1 >= P.weapons.length ? -1 : P.wi + 1);
	const w = curWeapon(); log(w ? `${wimg(w.id)} Equipped <b>${w.name}</b> (${w.inst.dur}/${w.dur})` : 'You put your weapon away.');
}
function addWeapon(id, dur) {
	const W = WEAPONS[id];
	P.weapons.push({ id, dur: dur ?? W.dur });
	equip(P.weapons.length - 1);
	log(`${wimg(id)} You got the <b>${W.name}</b>!${W.element ? ` <i>(${W.element === 'fire' ? 'burns' : 'freezes'} enemies)</i>` : ''}`, '#ffe39a');
	hint('weapons', 'Hold <span class="kbd">C</span> to quick-select weapons (tap it to cycle), <span class="kbd">X</span> to drop one. Weapons wear out and break!');
}
function dropCurrentWeapon() {
	const w = curWeapon(); if (!w || P.mounted || P.dead) return;
	P.weapons.splice(P.wi, 1);
	spawnGroundWeapon(w.id, P.pos.x + Math.sin(P.yaw) * 1.2, P.pos.z + Math.cos(P.yaw) * 1.2, w.inst.dur);
	equip(-1); log(`You drop the ${w.name}.`);
}
function wearWeapon() {
	const w = curWeapon(); if (!w) return;
	if (--w.inst.dur > 0) { if (w.inst.dur === 3) cues.bubble(wimg(w.id) + '💥', true); updateWeaponUI(); return; }
	P.weapons.splice(P.wi, 1);
	const tip = new THREE.Vector3(); (P.weaponTip || P.root).getWorldPosition(tip);
	particles.emit(tip, { count: 30, color: 0xdde6f0, speed: 6, life: 0.5, size: 0.3, gravity: 12 });
	sfx.crit(); cues.bubble(wimg(w.id) + '💔', true, 0);
	equip(P.weapons.length ? Math.min(P.wi, P.weapons.length - 1) : -1);
}
function updateWeaponUI() {
	const w = curWeapon(), el = $('eq-w'); el.classList.toggle('worn', !!w && w.inst.dur <= 3);
	if (!w) el.innerHTML = '<span class="none">✊</span>';
	else { const f = w.inst.dur / w.dur; el.innerHTML = `${wimg(w.id, 'wbig')}<div class="dur"><i style="width:${f * 100}%;background:${durColor(f)}"></i></div>`; }
	if (invOpen) renderInv();
}

// ---- bows and shields: their own pouches, each with one equipped
const curBow = () => { const b = P.bows[P.bi]; return b ? { ...WEAPONS[b.id], id: b.id, inst: b } : null; };
const curShield = () => { const b = P.shields[P.si]; return b ? { ...WEAPONS[b.id], id: b.id, inst: b } : null; };
function addGear(id, dur) {
	const W = WEAPONS[id], bow = W.kind === 'bow';
	(bow ? P.bows : P.shields).push({ id, dur: dur ?? W.dur });
	if (bow) { P.bi = P.bows.length - 1; if (P.arrows < 10 && !P.gotBow) { P.arrows += 10; P.gotBow = true; } }
	else P.si = P.shields.length - 1;
	refreshGearModels(); updateGearUI();
	log(`${wimg(id)} You got the <b>${W.name}</b>!`, '#ffe39a');
	if (bow) hint('bow', '🏹 Hold <span class="kbd">RMB</span> to draw your bow and aim, let go to shoot. Arrows you see stuck in the ground can be picked up by walking over them.');
	else hint('shield', '🛡️ Hold <span class="kbd">G</span> to raise your shield. It blocks blows from the front; raise it just before a hit for a <b>perfect guard</b> that knocks the attacker off balance.');
}
function equipGear(kind, i) { if (kind === 'bow') P.bi = P.bi === i ? -1 : i; else P.si = P.si === i ? -1 : i; refreshGearModels(); updateGearUI(); sfx.whoosh(); }
function dropGearAt(kind, i) {
	const list = kind === 'bow' ? P.bows : P.shields, g = list[i]; if (!g) return;
	list.splice(i, 1);
	spawnGroundWeapon(g.id, P.pos.x + Math.sin(P.yaw) * 1.2, P.pos.z + Math.cos(P.yaw) * 1.2, g.dur);
	if (kind === 'bow') P.bi = P.bi === i ? -1 : P.bi > i ? P.bi - 1 : P.bi; else P.si = P.si === i ? -1 : P.si > i ? P.si - 1 : P.si;
	refreshGearModels(); updateGearUI(); log(`You drop the ${WEAPONS[g.id].name}.`);
}
function wearGear(kind, n = 1) {
	const g = kind === 'bow' ? curBow() : curShield(); if (!g) return;
	if ((g.inst.dur -= n) > 0) { updateGearUI(); return; }
	const list = kind === 'bow' ? P.bows : P.shields, i = list.indexOf(g.inst);
	list.splice(i, 1); if (kind === 'bow') P.bi = P.bows.length ? 0 : -1; else P.si = P.shields.length ? 0 : -1;
	particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 24, color: 0xdde6f0, speed: 5, life: 0.5, size: 0.3, gravity: 12 });
	sfx.crit(); cues.bubble(wimg(g.id) + '💔', true, 0);
	refreshGearModels(); updateGearUI();
}
function updateGearUI() {
	const b = curBow(), sh = curShield(), eb = $('eq-b'), es = $('eq-s');
	if (eb) { eb.classList.toggle('hidden', !P.bows.length); eb.innerHTML = b ? `${wimg(b.id, 'wbig')}<em>${P.arrows}</em><div class="dur"><i style="width:${b.inst.dur / b.dur * 100}%;background:${durColor(b.inst.dur / b.dur)}"></i></div>` : `<span class="none">🏹</span><em>${P.arrows}</em>`; }
	if (es) { es.classList.toggle('hidden', !P.shields.length); es.innerHTML = sh ? `${wimg(sh.id, 'wbig')}<div class="dur"><i style="width:${sh.inst.dur / sh.dur * 100}%;background:${durColor(sh.inst.dur / sh.dur)}"></i></div>` : '<span class="none">🛡️</span>'; }
	if (invOpen) renderInv();
}
// the hero's bow and shield: in the left fist while in use (the bow while aiming, the shield always, held up
// in front while guarding), otherwise slung on the back
function makeGearMounts(c) {
	const k = MODEL_DEFS.hero.height / 1.45, mk = (parent, sc) => { const g = new THREE.Group(); g.scale.setScalar(sc); parent.add(g); return g; };
	const wob = P.golem && P.golem.wob, D = P.golem && P.golem.D;
	// sized for the stocky golem: the hand holders sit outside its 0.75 wobble group, the back ones inside it
	P.gearHand = { bow: mk(c.root, k * 0.75 * 0.85), shield: mk(c.root, k * 0.75 * 0.62) };
	P.gearBack = { bow: mk(wob || c.root, k * 0.85), shield: mk(wob || c.root, k * 0.62) };
	if (D) {
		P.gearBack.bow.position.set(D.bx + 0.05, D.b0 + D.bh * 0.62, D.bz - 0.29); P.gearBack.bow.rotation.set(0, Math.PI, 0.75);
		P.gearBack.shield.position.set(D.bx - 0.02, D.b0 + D.bh * 0.5, D.bz - 0.3); P.gearBack.shield.rotation.set(0.12, Math.PI, 0);
	}
	P.nocked = new THREE.Group(); // the arrow on the string while drawing
	const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.7, 6).rotateX(Math.PI / 2).translate(0, 0, 0.2), new THREE.MeshStandardMaterial({ color: 0x8a6a44 }));
	const head = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.07, 10).rotateX(Math.PI / 2).translate(0, 0, 0.58), new THREE.MeshStandardMaterial({ color: 0xc0c6cf, metalness: 0.6, roughness: 0.4 }));
	P.nocked.add(shaft, head); P.gearHand.bow.add(P.nocked);
	P.fistL = c.root.getObjectByName('fistL');
	P.palm = c.root.getObjectByName('fistR') || P.palm; // Ultrahand's beam comes out of the right fist
	refreshGearModels();
}
function refreshGearModels() {
	if (!P.gearHand) return;
	for (const kind of ['bow', 'shield']) {
		const g = kind === 'bow' ? curBow() : curShield();
		for (const h of [P.gearHand[kind], P.gearBack[kind]]) { for (const ch of [...h.children]) if (ch !== P.nocked) h.remove(ch); if (g) { const m = weaponMesh(g.id); m.traverse(o => { if (o.isMesh) o.castShadow = true; }); h.add(m); } }
	}
}
const _gq = new THREE.Quaternion(), _ge = new THREE.Euler();
function updateGear(dt) {
	if (!P.gearHand) return;
	P.guardK = THREE.MathUtils.lerp(P.guardK, P.guard ? 1 : 0, 1 - Math.exp(-18 * dt));
	const aiming = !!P.aim, b = curBow(), sh = curShield();
	P.gearHand.bow.visible = aiming && !!b; P.gearBack.bow.visible = !aiming && !!b;
	P.gearHand.shield.visible = !aiming && !!sh; P.gearBack.shield.visible = aiming && !!sh;
	P.root.updateMatrixWorld(true);
	const fist = P.fistL ? P.root.worldToLocal(P.fistL.getWorldPosition(_v1)) : _v1.set(0.25, 0.7, 0.3);
	if (aiming && b) { // held out upright in front of the chest, pointing where you aim
		const H = P.gearHand.bow, pitch = -Math.atan2(cam.target.y - camera.position.y, Math.hypot(cam.target.x - camera.position.x, cam.target.z - camera.position.z));
		H.position.set(0.1, 0.8 - pitch * 0.25, 0.4); H.rotation.set(-pitch * 0.9 - 0.05, 0, -0.12);
		const d = Math.min(1, P.aim.t / (b.draw || 0.65));
		P.nocked.visible = P.arrows > 0; P.nocked.position.set(0, 0, -0.32 * d - 0.05);
	}
	if (sh && !aiming) { // on the forearm, facing out to the side; raised in front of the body when guarding
		const H = P.gearHand.shield, g = P.guardK;
		H.position.set(THREE.MathUtils.lerp(fist.x + 0.07, 0.04, g), THREE.MathUtils.lerp(fist.y, 0.78, g), THREE.MathUtils.lerp(fist.z, 0.42, g));
		H.rotation.set(0, THREE.MathUtils.lerp(Math.PI / 2, -0.15, g), 0);
	}
	// arrows stuck in the ground can be picked up again
	for (let i = stuckArrows.length - 1; i >= 0; i--) {
		const m = stuckArrows[i].mesh.position;
		if ((m.x - P.pos.x) ** 2 + (m.z - P.pos.z) ** 2 < 1.2 && Math.abs(m.y - P.pos.y) < 1.5) {
			scene.remove(stuckArrows[i].mesh); stuckArrows.splice(i, 1); P.arrows++; sfx.coin();
			ftext.add({ x: P.pos.x, y: P.pos.y + 2, z: P.pos.z }, '+1 arrow', 'heal', 0.6); updateGearUI();
		}
	}
}
// ---- the bow: hold RMB to draw (the camera moves over the shoulder), let go to loose an arrow at the crosshair
function bowDown() {
	if (P.dead || P.mounted || P.gliding || dialogOpen || invOpen || UHS.aiming || (UH && UH.held)) return;
	if (!curBow()) { if (P.bows.length) log('🏹 Equip a bow from the inventory (<span class="kbd">Tab</span>).'); return; }
	if (P.arrows <= 0) { cues.bubble('<span class="no">🏹</span>', true); return; }
	P.aim = { t: 0 }; P.attack.active = false; P.charge = null; P.emote = null; sfx.bowDraw();
}
function bowUp() {
	const A = P.aim; if (!A) return; P.aim = null;
	const b = curBow(); if (!b || P.arrows <= 0) return;
	const draw = Math.min(1, A.t / (b.draw || 0.65)); if (draw < 0.25) return;
	// what's under the crosshair: march along the camera ray to the first monster or the ground
	const dir = camera.getWorldDirection(new THREE.Vector3()), o = camera.position, tgt = new THREE.Vector3();
	let found = false;
	for (let t = 2; t < 140 && !found; t += 0.5) {
		tgt.copy(o).addScaledVector(dir, t);
		if (tgt.y < getHeight(tgt.x, tgt.z)) { found = true; break; }
		for (const e of enemies) { if (e.dead || e.hidden) continue; const ep = e.root.position, dy = tgt.y - (e.y + e.T.height * 0.5); if ((tgt.x - ep.x) ** 2 + (tgt.z - ep.z) ** 2 < (e.T.radius + 0.3) ** 2 && Math.abs(dy) < e.T.height * 0.6) { found = true; break; } }
	}
	const from = P.gearHand.bow.getWorldPosition(new THREE.Vector3()); from.y += 0.05;
	const v = 30 + 22 * draw, g = 7, hx = tgt.x - from.x, hz = tgt.z - from.z, D = Math.hypot(hx, hz) || 1, dy = tgt.y - from.y;
	const disc = v ** 4 - g * (g * D * D + 2 * dy * v * v);
	const th = disc >= 0 ? Math.atan((v * v - Math.sqrt(disc)) / (g * D)) : Math.atan2(dy, D);
	const aimDir = new THREE.Vector3(hx / D * Math.cos(th), Math.sin(th), hz / D * Math.cos(th));
	fireProjectile(from, aimDir, v, 'player', P.damage * b.mult * (0.35 + 0.65 * draw), { r: 0.12, grav: g, arrow: true });
	P.arrows--; wearGear('bow'); sfx.shoot(0); updateGearUI();
}

// ---- weapons lying in the world
const groundWeapons = [];
function spawnGroundWeapon(id, x, z, dur, ttl = Infinity) {
	// lie the weapon flat on the ground (blade horizontal, flat side down), tilted to match the slope
	const m = weaponMesh(id);
	m.rotation.x = -Math.PI / 2; m.updateMatrixWorld(true);
	const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3());
	m.position.set(-c.x, -box.min.y - 0.01, -c.z);
	const y = getHeight(x, z);
	const nrm = new THREE.Vector3(getHeight(x - 0.5, z) - getHeight(x + 0.5, z), 1, getHeight(x, z - 0.5) - getHeight(x, z + 0.5)).normalize();
	const g = new THREE.Group(); g.add(m);
	g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nrm).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * TAU));
	g.position.set(x, y, z); scene.add(g);
	const gw = { id, dur: dur ?? WEAPONS[id].dur, x, z, y, mesh: g, ttl, t: Math.random() * 10 };
	groundWeapons.push(gw); return gw;
}
function pickUpWeapon(gw) {
	const i = groundWeapons.indexOf(gw); if (i < 0) return;
	if (isGear(gw.id)) { // bows and shields have their own pouches
		const kind = WEAPONS[gw.id].kind, list = kind === 'bow' ? P.bows : P.shields, max = kind === 'bow' ? MAX_BOWS : MAX_SHIELDS;
		if (list.length >= max) { log(`🎒 You can't carry more ${kind}s (${max}). Drop one from the inventory (<span class="kbd">Tab</span>).`); return; }
		groundWeapons.splice(i, 1); scene.remove(gw.mesh);
		addGear(gw.id, gw.dur); sfx.pickup(); return;
	}
	if (P.weapons.length >= MAX_WEAPONS) {
		const cur = curWeapon();
		if (!cur) { log(`🎒 Your weapon pouch is full (${MAX_WEAPONS}). Equip one (hold <span class="kbd">C</span>) to swap it, or drop one with <span class="kbd">X</span>.`); return; }
		P.weapons.splice(P.wi, 1); spawnGroundWeapon(cur.id, P.pos.x, P.pos.z, cur.inst.dur);
		log(`You swap your ${cur.name} for the ${WEAPONS[gw.id].name}.`);
	}
	groundWeapons.splice(i, 1); scene.remove(gw.mesh);
	addWeapon(gw.id, gw.dur); sfx.pickup();
}
function updateGroundWeapons(dt) {
	for (let i = groundWeapons.length - 1; i >= 0; i--) {
		const gw = groundWeapons[i]; gw.t += dt;
		if ((gw.ttl -= dt) <= 0) { scene.remove(gw.mesh); groundWeapons.splice(i, 1); continue; }
		const d2 = (gw.x - P.pos.x) ** 2 + (gw.z - P.pos.z) ** 2;
		gw.mesh.visible = d2 < 150 * 150;
		if (!gw.mesh.visible) continue;
		// an occasional glint so you can spot it in the grass
		if (d2 < 40 * 40 && Math.random() < dt * 0.7) particles.emit({ x: gw.x + (Math.random() - 0.5) * 0.8, y: gw.y + 0.4, z: gw.z + (Math.random() - 0.5) * 0.8 }, { count: 1, color: WEAPONS[gw.id].tier >= 2 ? 0xffd23f : 0xffffff, speed: 0.1, up: 0.4, life: 0.4, size: 0.2 });
	}
}
function randomGearFor(tier) { // a bow or a shield for chests and scattered finds
	const pool = Object.keys(WEAPONS).filter(k => isGear(k) && !WEAPONS[k].goblin && WEAPONS[k].tier <= tier);
	return pool[Math.floor(Math.random() * pool.length)];
}
function randomWeaponFor(tier, biome) {
	if (biome === 'snow' && Math.random() < 0.4) return 'frost';
	if (biome === 'ash' && Math.random() < 0.4) return 'ember';
	const pool = Object.keys(WEAPONS).filter(k => WEAPONS[k].tier <= tier && k !== 'warblade' && k !== 'mossmaul' && !WEAPONS[k].goblin && !isGear(k));
	const weighted = pool.flatMap(k => Array(WEAPONS[k].tier === tier ? 3 : 1).fill(k));
	return weighted[Math.floor(Math.random() * weighted.length)];
}
function scatterWeapons() {
	// abandoned weapons across the isle (better ones farther from Oakvale), plus a rack find in every camp
	let n = 0, tries = 0;
	while (n < 34 && tries++ < 4000) {
		const x = (Math.random() - 0.5) * 1100, z = (Math.random() - 0.5) * 1100, h = getHeight(x, z);
		if (h < 2 || slopeY(x, z) < 0.8 || inZone(x, z, 6) || inPlateau(x, z, 10)) continue;
		const far = Math.hypot(x, z), tier = far < 200 ? 0 : far < 380 ? 1 : 2;
		spawnGroundWeapon(n < 10 ? 'branch' : randomWeaponFor(tier, biomeAt(x, z).biome.id), x, z); n++;
	}
	for (const c of CAMPS) spawnGroundWeapon(randomWeaponFor(Math.min(2, c.tier + 1), biomeAt(c.x, c.z).biome.id), c.x + 3, c.z - 3);
	// a starter branch, bow and pot lid just outside Oakvale
	spawnGroundWeapon('branch', VILLAGES[0].x + 7, VILLAGES[0].z + 12);
	spawnGroundWeapon('travbow', VILLAGES[0].x + 9, VILLAGES[0].z + 13);
	spawnGroundWeapon('potlid', VILLAGES[0].x + 5, VILLAGES[0].z + 14);
	// and a few bows and shields out in the wilds
	for (let n = 0, tries = 0; n < 8 && tries < 2000; tries++) {
		const x = (Math.random() - 0.5) * 1100, z = (Math.random() - 0.5) * 1100;
		if (getHeight(x, z) < 2 || slopeY(x, z) < 0.8 || inZone(x, z, 6) || inPlateau(x, z, 10)) continue;
		spawnGroundWeapon(randomGearFor(Math.hypot(x, z) < 250 ? 0 : 1), x, z); n++;
	}
}

// ============================================================== armor (head / body / legs, sets, upgrades)
const SETS = {
	wayfarer: { name: "Wayfarer's", color: 0x4f8f4a, sheen: 0x8ce680, trim: 0x8a6a3a, glow: 0x37ff8c, def: 2, price: 0, bonus: 'Wanderer', bdesc: 'Sprinting costs 25% less stamina.', pieces: ['Moss Cap', 'Moss Wrap', 'Driftwood Keel'], desc: 'Moss and driftwood bound on with old rope. Light, and easy to move in.' },
	climber: { name: "Climber's", color: 0x3f86c8, sheen: 0x9fd0ff, trim: 0xe8dcc0, def: 2, price: 90, effect: 'climb', bonus: 'Cliffleaper', bdesc: 'Climbing leaps cost half the stamina.', glow: 0x4ab8ff, pieces: ['Goggle Band', 'Climbing Harness', 'Claw Keel'], shop: 'oakvale', desc: 'Straps, hooks and claws made by the cliff-foragers of Oakvale.' },
	frost: { name: 'Frostfur', color: 0xe4ecf4, sheen: 0xffffff, trim: 0x8a6a48, def: 2, price: 110, effect: 'cold', bonus: 'Snowstride', bdesc: 'Move 25% faster through snow.', glow: 0xa8e8ff, pieces: ['Fur Hood', 'Fur Collar', 'Icicle Keel'], shop: 'seawatch', desc: 'Thick fur that keeps the frost out of a golem’s seams.' },
	ember: { name: 'Emberguard', color: 0xa8341a, sheen: 0xff9a5a, trim: 0xff9a2a, def: 3, price: 130, effect: 'heat', bonus: 'Fireproof', bdesc: 'Bandit shots and shockwaves deal half damage.', glow: 0xff7a2a, pieces: ['Horned Crest', 'Scale Shell', 'Flame Keel'], shop: 'stonehollow', desc: 'Scales quenched in lava. They shrug off the Cinderwaste heat.' },
	iron: { name: 'Ironclad', color: 0x8a96a6, sheen: 0xdde6f0, trim: 0xd9a520, def: 5, price: 220, bonus: 'Steadfast', bdesc: "You can't be knocked back.", glow: 0xeef4ff, pieces: ['Helm', 'Plate Shell', 'Anchor Keel'], shop: 'riverbend', desc: 'Heavy riveted plate forged in Riverbend. Costly, but it will save your life.' },
	relic: { name: 'Relic', color: 0x1f4a46, sheen: 0x5dffb4, trim: 0x5dffb4, def: 4, price: 0, effect: 'attack', bonus: 'Ancient Fury', bdesc: 'A further +20% attack.', glow: 0xffc83a, pieces: ['Circlet', 'Shard Shell', 'Rune Keel'], desc: 'Ancient gold and floating shards, carried in the heart-stones of the colossi.' },
};
const SLOTS = ['head', 'body', 'legs'], SLOT_NAMES = { head: 'Head', body: 'Shell', legs: 'Keel' }, MAX_STARS = 4;
const ARMOR_EFFECTS = {
	climb: { name: 'Climb Up', desc: 'Climb faster and use less stamina.', color: '#8fd0ff' },
	cold: { name: 'Cold Resistance', desc: 'No damage from freezing cold.', color: '#ff9a5a' },
	heat: { name: 'Heat Resistance', desc: 'No damage from scorching heat.', color: '#6fd0ff' },
	attack: { name: 'Attack Up', desc: '+10% attack for each piece worn.', color: '#ff6a7a' },
};
const ARMOR = {};
for (const [set, S] of Object.entries(SETS)) SLOTS.forEach((slot, i) => { ARMOR[`${set}_${slot}`] = { id: `${set}_${slot}`, set, slot, name: `${S.name} ${S.pieces[i]}`, def: S.def, price: S.price, effect: S.effect }; });
function armorDef(id, lv = P.gear.owned[id] || 0) { return Math.round(ARMOR[id].def * (1 + lv * 0.75)); }
function worn() { return SLOTS.map(s => P.gear.eq[s]).filter(Boolean); }
function totalDefense() { return worn().reduce((a, id) => a + armorDef(id), 0); }
function effectCount(e) { return worn().filter(id => ARMOR[id].effect === e).length; }
function setBonus() { const w = worn(); if (w.length < 3) return null; const s = ARMOR[w[0]].set; return w.every(id => ARMOR[id].set === s) ? s : null; }
const starStr = (n) => '★'.repeat(n) + '<span style="opacity:.3">' + '★'.repeat(MAX_STARS - n) + '</span>';
function giveArmor(id, quiet) {
	if (id in P.gear.owned) return false;
	P.gear.owned[id] = 0;
	if (!quiet) { log(`${aimg(id)} You got the <b>${ARMOR[id].name}</b>! Equip it from your inventory (<span class="kbd">Tab</span>).`, '#ffe39a'); sfx.chest(); }
	return true;
}
function equipArmor(id) {
	const A = ARMOR[id], slot = A.slot;
	P.gear.eq[slot] = P.gear.eq[slot] === id ? null : id;
	refreshArmorLook(); sfx.uhTurn();
	const b = setBonus(); if (b && P.lastSet !== b) { log(`✨ Set bonus: <b>${SETS[b].bonus}</b> (${SETS[b].bdesc})`, '#9dff8a'); }
	P.lastSet = b;
}

// ---- how armour looks: head pieces are built around a unit sphere (a head) and scaled to the hero's measured head
const amats = {};
function amat(hex, o = {}) { const key = hex + JSON.stringify(o); if (amats[key]) return amats[key]; const { flat, ...rest } = o; return (amats[key] = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55, metalness: 0.15, flatShading: !!flat, ...rest })); }
function headPiece(set) { // unit sphere = the head; y = 0.45 is about the brow
	const S = SETS[set], g = new THREE.Group(), add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };
	const Y = 0.45, dome = (r, m) => add(new THREE.SphereGeometry(r, 24, 12, 0, TAU, 0, Math.PI * 0.5), m, 0, Y, 0);
	const metal = (hex) => amat(hex, { metalness: 0.4, roughness: 0.35 });
	if (set === 'climber') {
		add(new THREE.TorusGeometry(1.08, 0.14, 8, 32).rotateX(Math.PI / 2), amat(S.color, { roughness: 0.9 }), 0, Y + 0.12, 0);
		for (const sd of [-1, 1]) { const t = add(new THREE.ConeGeometry(0.12, 0.6, 6), amat(S.color, { roughness: 0.9 }), sd * 0.15, Y - 0.1, -1.15); t.rotation.x = -2.3; t.rotation.z = sd * 0.3; }
	} else if (set === 'frost') {
		const fur = new THREE.IcosahedronGeometry(1.12, 2), pa = fur.attributes.position;
		for (let i = 0; i < pa.count; i++) { const sc = lump(pa.getX(i) * 2, pa.getY(i) * 2, pa.getZ(i) * 2, 5, 0.05); pa.setXYZ(i, pa.getX(i) * sc, Math.max(pa.getY(i), 0) * sc * 0.85, pa.getZ(i) * sc); }
		smoothNormals(fur); add(fur, amat(S.color, { roughness: 1, flat: true }), 0, Y, 0);
		add(new THREE.TorusGeometry(1.1, 0.13, 8, 32).rotateX(Math.PI / 2), amat(S.trim, { roughness: 1 }), 0, Y + 0.02, 0);
		add(new THREE.SphereGeometry(0.24, 10, 8), amat(S.color, { roughness: 1, flat: true }), 0, Y + 1.0, 0);
	} else if (set === 'ember') {
		dome(1.1, metal(S.color));
		add(new THREE.BoxGeometry(0.12, 0.45, 1.5), amat(S.trim, { emissive: 0xff4a00, emissiveIntensity: 0.6 }), 0, Y + 1.0, -0.1);
		for (const sd of [-1, 1]) { const h = add(new THREE.ConeGeometry(0.14, 0.75, 8), amat(0x3a2418, { roughness: 0.5 }), sd * 0.85, Y + 0.45, 0.1); h.rotation.z = -sd * 0.9; }
		add(new THREE.TorusGeometry(1.1, 0.07, 6, 32).rotateX(Math.PI / 2), amat(S.trim, { emissive: 0xff4a00, emissiveIntensity: 0.6, metalness: 0.4 }), 0, Y, 0);
	} else if (set === 'iron') {
		dome(1.12, metal(S.color));
		add(new THREE.TorusGeometry(1.12, 0.08, 6, 32).rotateX(Math.PI / 2), metal(S.trim), 0, Y, 0);
		add(new THREE.BoxGeometry(0.16, 0.55, 0.12), metal(S.color), 0, Y - 0.15, 1.1);
		const pl = add(new THREE.ConeGeometry(0.2, 0.9, 8), amat(0xb02020, { roughness: 0.9 }), 0, Y + 1.25, -0.35); pl.rotation.x = -0.6;
	} else if (set === 'relic') {
		add(new THREE.TorusGeometry(1.08, 0.07, 6, 36).rotateX(Math.PI / 2), metal(0xd9a520), 0, Y + 0.15, 0);
		add(new THREE.OctahedronGeometry(0.2, 0), amat(S.trim, { emissive: S.trim, emissiveIntensity: 1.6 }), 0, Y + 0.3, 1.1);
		for (const sd of [-1, 1]) { const w = add(new THREE.ConeGeometry(0.08, 0.6, 4), metal(0xd9a520), sd * 1.0, Y + 0.45, 0.2); w.rotation.z = -sd * 0.5; }
	}
	g.traverse(o => { if (o.isMesh) o.castShadow = true; });
	return g;
}
function bootPiece(set, len) { // a cuff round the shin, plus a toe cap
	const S = SETS[set], g = new THREE.Group(), metal = set === 'iron' || set === 'ember' || set === 'relic';
	const m = amat(set === 'wayfarer' ? 0x5a3a1e : S.color, { metalness: metal ? 0.4 : 0.05, roughness: metal ? 0.4 : 0.9, flat: set === 'frost' });
	const cuff = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1, 1, 12, 1, true), m); cuff.material.side = THREE.DoubleSide; g.add(cuff);
	const rim = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.12, 6, 16).rotateX(Math.PI / 2), amat(S.trim || 0x3a2614, { metalness: 0.4, roughness: 0.4 })); rim.position.y = 0.5; g.add(rim);
	g.scale.set(1, len, 1);
	return g;
}
function bodyExtras(set, k, J) { // pauldrons for the armoured sets; J = the hero's joints (else the icon's layout)
	const S = SETS[set], g = new THREE.Group();
	const place = (p, s) => J ? p.position.copy(J[s < 0 ? 'UpperArmR' : 'UpperArmL']).add(new THREE.Vector3(s * 0.025, 0.04, 0)) : p.position.set(s * 0.27 * k, 0.76 * k, 0);
	if (!['iron', 'ember', 'relic', 'frost'].includes(set)) return g;
	const m = set === 'frost' ? amat(S.color, { roughness: 1, flat: true }) : amat(S.color, { metalness: 0.4, roughness: 0.4 });
	for (const s of [-1, 1]) {
		const p = new THREE.Mesh(new THREE.SphereGeometry(0.13 * k, 14, 8, 0, TAU, 0, Math.PI * 0.5), m);
		p.scale.set(1.15, 0.8, 1); place(p, s); p.rotation.z = -s * 0.5; p.castShadow = true; g.add(p);
		const t = new THREE.Mesh(new THREE.TorusGeometry(0.13 * k, 0.012 * k, 5, 16).rotateX(Math.PI / 2), amat(S.trim, { metalness: 0.8, roughness: 0.3, emissive: set === 'relic' ? S.trim : 0x000000, emissiveIntensity: 1 }));
		t.scale.set(1.15, 1, 1); t.position.copy(p.position); t.rotation.z = p.rotation.z; g.add(t);
	}
	return g;
}
function boneLocal(c, name) { let b = null; c.model.traverse(o => { if (o.isBone && o.name === name) b = o; }); c.root.updateMatrixWorld(true); return b ? c.root.worldToLocal(b.getWorldPosition(new THREE.Vector3())) : null; }
function refreshArmorLook() {
	const c = P.char; if (!c) return;
	for (const h of P.armorHolders || []) if (h.parent) h.parent.remove(h);
	P.armorHolders = [];
	if (P.automaton && P.golem && P.golem.D) { refreshGolemArmor(c); if (invOpen) renderInv(); return; }
	const k = 0.58, F = fitOf(c), H = F.head; // pauldrons and boots are sized for a 1.35m robot: k shrinks them to a person
	const pin = (bone, g) => { pinToBone(c, bone, g); if (g.parent) P.armorHolders.push(g.parent); };
	const eq = (slot) => P.gear.eq[slot] ? ARMOR[P.gear.eq[slot]].set : null;
	// head
	const hs = eq('head');
	if (P.hood) P.hood.visible = hs === 'wayfarer' && !P.automaton;
	if (hs && hs !== 'wayfarer' && !P.automaton) { const g = new THREE.Group(), m = headPiece(hs); const f = ['iron', 'ember', 'frost'].includes(hs) ? 1.06 : 1; m.scale.set(H.r.x * 1.22 * f, H.r.y * 1.05 * f, H.r.z * 1.12 * f); m.position.set(H.c.x, H.c.y - H.r.y * 0.12, H.c.z - H.r.z * 0.04); g.add(m); pin('Head', g); }
	// body: re-dye the tunic (bare linen without body armour) and the hood's velvet, add pauldrons
	const bs = eq('body');
	const tc = new THREE.Color(bs ? SETS[bs].color : 0xcdbb94);
	for (const m of P.tunicMats || []) m.color.copy(tc);
	for (const m of P.trimMats || []) m.color.copy(tc).lerp(new THREE.Color(0xffffff), 0.3);
	if (P.tunicMat) { P.tunicMat.color.setHex(bs ? SETS[bs].color : SETS.wayfarer.color); if (P.tunicMat.sheenColor) P.tunicMat.sheenColor.setHex(bs ? SETS[bs].sheen : SETS.wayfarer.sheen); }
	if (bs && !P.automaton) { const ex = bodyExtras(bs, k, F.at); if (ex.children.length) pin('Chest', ex); }
	// legs: boots on both shins
	const ls = eq('legs');
	if (ls && !P.automaton) for (const side of ['L', 'R']) {
		const knee = boneLocal(c, 'LowerLeg' + side), ankle = boneLocal(c, 'Foot' + side); if (!knee || !ankle) continue;
		const len = knee.distanceTo(ankle) * 0.75, g = new THREE.Group(), b = bootPiece(ls, len);
		const r = 0.062; b.scale.x = b.scale.z = r;
		b.position.copy(ankle).lerp(knee, 0.4); b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), knee.clone().sub(ankle).normalize());
		g.add(b); pin('LowerLeg' + side, g);
	}
	if (invOpen) renderInv();
}
// little pictures of each armour piece
const AICON = {};
const aimg = (id, cls = 'aimg') => `<img class="${cls}" src="${AICON[id] || ''}" alt="">`;
function buildArmorIcons() {
	const k = 1;
	if (ASSETS.hero && ASSETS.hero.fit) { // the golem's own pieces, each shown on its own
		const D = golemDims(ASSETS.hero.fit);
		renderIcons(Object.values(ARMOR).map(A => [A.id, () => { const g = golemArmorPiece(A.set, A.slot, D); g.rotation.y = 0.6; return g; }, false]), AICON);
		return;
	}
	renderIcons(Object.values(ARMOR).map(A => [A.id, () => {
		const S = SETS[A.set];
		if (A.slot === 'head') {
			const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.SphereGeometry(0.98, 20, 14), amat(0xd9a03a, { roughness: 0.6 })));
			if (A.set === 'wayfarer') { const h = new THREE.Mesh(new THREE.SphereGeometry(1.12, 20, 12, 0, TAU, 0, Math.PI * 0.62), amat(S.color, { roughness: 0.9 })); g.add(h); const t = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.0, 10), amat(S.color, { roughness: 0.9 })); t.position.set(0, 0.6, -1.1); t.rotation.x = -2.0; g.add(t); }
			else g.add(headPiece(A.set));
			g.rotation.y = 0.5; return g;
		}
		if (A.slot === 'body') {
			const prof = [[0.345, 0.17], [0.305, 0.27], [0.268, 0.37], [0.252, 0.44], [0.257, 0.55], [0.258, 0.67], [0.24, 0.75], [0.2, 0.785]].map(([r, y]) => new THREE.Vector2(r * 3, y * 3));
			const g = new THREE.Group(); const t = new THREE.Mesh(new THREE.LatheGeometry(prof, 24), amat(S.color, { roughness: 0.8, side: THREE.DoubleSide })); g.add(t);
			const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.79, 0.79, 0.15, 24), amat(0x5a3a1e)); belt.position.y = 1.32; g.add(belt);
			const ex = bodyExtras(A.set, 3); g.add(ex);
			return g;
		}
		const g = new THREE.Group();
		for (const s of [-1, 1]) { const b = bootPiece(A.set, 1.4); b.scale.x = b.scale.z = 0.32; b.position.set(s * 0.42, 0, 0); g.add(b); const toe = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 8, 0, TAU, 0, Math.PI / 2), amat(A.set === 'wayfarer' ? 0x5a3a1e : S.color, { roughness: 0.6 })); toe.scale.set(1, 0.7, 1.5); toe.position.set(s * 0.42, -0.7, 0.18); g.add(toe); }
		g.rotation.y = 0.4; return g;
	}, false]), AICON);
}

// ============================================================== lock-on & flurry rush
function toggleLock() {
	if (P.dead) return;
	if (P.lock) { P.lock = null; return; }
	let best = null, bs = 1e9;
	const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
	for (const e of enemies) {
		if (e.dead || e.hidden || !e.root.visible) continue;
		const dx = e.root.position.x - P.pos.x, dz = e.root.position.z - P.pos.z, d = Math.hypot(dx, dz);
		if (d > 35) continue;
		const score = d * (1.6 - (dx * fx + dz * fz) / (d || 1));
		if (score < bs) { bs = score; best = e; }
	}
	P.lock = best;
	if (best) { sfx.whoosh(); hint('lock', '🎯 Locked on! You strafe around the target and every attack aims at it. Press <span class="kbd">T</span> or middle-click to release.'); }
	else cues.bubble('<span class="no">🎯</span>');
}
function updateLock(dt) {
	const el = $('lockon');
	if (P.lock && (P.lock.dead || P.lock.hidden || P.dead || Math.hypot(P.lock.root.position.x - P.pos.x, P.lock.root.position.z - P.pos.z) > 45)) P.lock = null;
	if (!P.lock) { el.style.display = 'none'; return; }
	const e = P.lock, ex = e.root.position.x, ez = e.root.position.z;
	cam.yaw = lerpAngle(cam.yaw, Math.atan2(-(ex - P.pos.x), -(ez - P.pos.z)), 1 - Math.exp(-6 * dt));
	_proj.set(ex, e.y + e.T.height * (e.T.scale || 1) * 0.6, ez).project(camera);
	if (_proj.z > 1) { el.style.display = 'none'; return; }
	el.style.display = 'block';
	el.style.left = ((_proj.x + 1) / 2 * innerWidth) + 'px'; el.style.top = ((1 - _proj.y) / 2 * innerHeight) + 'px';
}
function triggerFlurry() {
	if (P.flurryT > 0 || P.dead) return;
	P.flurryT = 2.6; P.perfectT = 0; P.iframes = Math.max(P.iframes, 0.5);
	particles.ring({ x: P.pos.x, y: P.pos.y + 0.8, z: P.pos.z }, 0.6, { count: 48, color: 0x8fd8ff, size: 0.5, life: 0.7, out: 9 });
	$('flurry').classList.add('on'); sfx.dash(); sfx.crit();
	hint('flurry', '⚡ Perfect dodge! Time slows — <b>attack now</b> for a Flurry Rush.');
}
function flurryRush() {
	const t = P.lock && !P.lock.dead ? P.lock : softTarget(14, Math.PI, false);
	P.flurryT = 0; $('flurry').classList.remove('on');
	if (!t) return;
	const dx = P.pos.x - t.root.position.x, dz = P.pos.z - t.root.position.z, d = Math.hypot(dx, dz) || 1, off = t.T.radius * (t.T.scale || 1) + 1.1;
	P.pos.x = t.root.position.x + dx / d * off; P.pos.z = t.root.position.z + dz / d * off; P.pos.y = getHeight(P.pos.x, P.pos.z);
	P.yaw = Math.atan2(-dx, -dz);
	P.rush = { t: 0, n: 0, target: t }; P.iframes = 1.2;
	particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 30, color: 0x9fe8ff, speed: 6, life: 0.4, size: 0.35 });
}
function updateRush(dt) {
	const R = P.rush; if (!R) return false;
	R.t += dt;
	if (R.t > R.n * 0.075 && R.n < 9) {
		R.n++;
		const e = R.target, w = curWeapon();
		if (!e.dead) {
			const dx = e.root.position.x - P.pos.x, dz = e.root.position.z - P.pos.z, l = Math.hypot(dx, dz) || 1;
			damageEnemy(e, P.damage * (w ? w.mult : 1) * (R.n === 9 ? 2.2 : 0.55), dx / l, dz / l, R.n === 9 ? 18 : 1, R.n === 9 ? 6 : 0);
			if (w && w.element) applyElement(e, w.element);
		}
		P.anim.play('punch', { once: true, fade: 0.02, ts: 4, force: true }); sfx.hit(R.n === 9 ? 1.4 : 0.8);
		shake = Math.max(shake, R.n === 9 ? 0.5 : 0.12); if (R.n === 9) hitStop = 0.12;
	}
	if (R.t > 0.8) P.rush = null;
	return true;
}
function applyElement(e, el) {
	if (e.dead) return;
	if (el === 'fire') { if (!(e.burnT > 0)) ftext.add({ x: e.root.position.x, y: e.y + e.T.height + 0.6, z: e.root.position.z }, '🔥', 'dmg'); e.burnT = 3.5; }
	else if (el === 'ice' && e.type !== 'boss' && !e.T.boss) {
		if (!(e.frozenT > 0)) ftext.add({ x: e.root.position.x, y: e.y + e.T.height + 0.6, z: e.root.position.z }, '❄️', 'dmg');
		e.frozenT = 2.2; e.action = null;
	}
}
function updateElements(e, dt) {
	if (e.burnT > 0) {
		e.burnT -= dt; e.burnTick = (e.burnTick || 0) - dt;
		if (Math.random() < dt * 25) particles.emit({ x: e.root.position.x + (Math.random() - 0.5) * 0.6, y: e.y + Math.random() * e.T.height, z: e.root.position.z + (Math.random() - 0.5) * 0.6 }, { count: 1, color: Math.random() < 0.5 ? 0xff7a1a : 0xffd23f, speed: 0.5, up: 3, life: 0.5, size: 0.35 });
		if (e.burnTick <= 0) { e.burnTick = 0.5; const dmg = Math.max(2, Math.round(P.damage * 0.3)); e.hp -= dmg; e.flash = 0.06; ftext.add({ x: e.root.position.x, y: e.y + e.T.height, z: e.root.position.z }, dmg, 'dmg', 0.7); if (e.hp <= 0) killEnemy(e); }
	}
	if (e.frozenT > 0) { e.frozenT -= dt; e.stagger = Math.max(e.stagger, 0.05); }
}

// ============================================================== survival: temperature, ingredients, cooking
const INGREDIENTS = {
	apple: { name: 'Wild Apple', heal: 8, where: ['meadow', 'autumn'], n: 80, kind: 'fruit' },
	pepper: { name: 'Ember Pepper', heal: 3, effect: 'warm', where: ['snow', 'autumn', 'meadow'], n: 70, kind: 'veg' },
	mint: { name: 'Frost Mint', heal: 3, effect: 'cool', where: ['desert', 'swamp', 'meadow'], n: 70, kind: 'veg' },
	glowcap: { name: 'Glowcap', heal: 4, effect: 'endure', where: ['swamp'], n: 45, kind: 'shroom' },
	truffle: { name: 'Hearty Truffle', heal: 28, where: ['autumn', 'meadow', 'swamp'], n: 30, kind: 'shroom' },
	sunfruit: { name: 'Sunfruit', heal: 6, effect: 'mighty', where: ['desert', 'ash'], n: 45, kind: 'fruit' },
	meat: { name: 'Raw Meat', heal: 16, where: [], n: 0, kind: 'meat' },
};
const EFFECTS = {
	warm: { name: 'Spicy', desc: 'cold resistance', color: '#ff7a3a' },
	cool: { name: 'Chilly', desc: 'heat resistance', color: '#6fd0ff' },
	endure: { name: 'Enduring', desc: 'stamina lasts twice as long', color: '#8cff6a' },
	mighty: { name: 'Mighty', desc: '+30% attack', color: '#ff4a6a' },
};
function ingredientMesh(id) {
	const g = new THREE.Group(), M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, flatShading: true, ...o });
	const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
	if (id === 'apple') { add(new THREE.SphereGeometry(0.11, 10, 8).scale(1, 0.9, 1), M(0xd0242a), 0, 0.1, 0); add(new THREE.CylinderGeometry(0.008, 0.008, 0.06), M(0x5a3d26), 0, 0.22, 0); add(new THREE.SphereGeometry(0.035, 6, 4).scale(1.6, 0.3, 0.8), M(0x4f8a35), 0.04, 0.23, 0); }
	else if (id === 'pepper') { add(new THREE.ConeGeometry(0.05, 0.22, 8).rotateZ(Math.PI * 0.55), M(0xe8301a, { emissive: 0x4a0800 }), 0, 0.06, 0); add(new THREE.CylinderGeometry(0.04, 0.03, 0.04, 8).rotateZ(Math.PI * 0.55), M(0x3f7a2a), 0.11, 0.075, 0); add(new THREE.ConeGeometry(0.045, 0.2, 8).rotateZ(Math.PI * 0.45).rotateY(1.2), M(0xff5a1a, { emissive: 0x4a0800 }), 0.02, 0.06, 0.06); }
	else if (id === 'mint') { add(new THREE.CylinderGeometry(0.01, 0.01, 0.22), M(0x4a7a5a), 0, 0.11, 0); for (let i = 0; i < 6; i++) { const a = i * 2.1, y = 0.06 + i * 0.03; const l = add(new THREE.SphereGeometry(0.05, 6, 4).scale(1.4, 0.3, 0.7), M(0x9ff3e0, { emissive: 0x1a6a6a }), Math.cos(a) * 0.05, y, Math.sin(a) * 0.05); l.rotation.y = -a; } }
	else if (id === 'glowcap') { add(new THREE.CylinderGeometry(0.03, 0.04, 0.14, 6), M(0xe6e0c8), 0, 0.07, 0); add(new THREE.SphereGeometry(0.1, 10, 6, 0, TAU, 0, Math.PI / 2), M(0x40ffd0, { emissive: 0x20a080, emissiveIntensity: 1.2 }), 0, 0.13, 0); }
	else if (id === 'truffle') { add(new THREE.DodecahedronGeometry(0.1, 0).scale(1, 0.75, 1), M(0x6a4a34), 0, 0.07, 0); add(new THREE.DodecahedronGeometry(0.06, 0), M(0x7a5a40), 0.08, 0.05, 0.03); }
	else if (id === 'sunfruit') { add(new THREE.SphereGeometry(0.09, 10, 8).scale(1, 1.25, 1), M(0xffb020, { emissive: 0x5a2a00 }), 0, 0.11, 0); for (let i = 0; i < 5; i++) add(new THREE.ConeGeometry(0.015, 0.05, 4).translate(0, 0.025, 0).rotateZ(1.2).rotateY(i * 1.26), M(0xfff0a0), 0, 0.12, 0); add(new THREE.ConeGeometry(0.04, 0.05, 5), M(0x4f8a35), 0, 0.23, 0); }
	else if (id === 'meat') { add(new THREE.SphereGeometry(0.11, 10, 8).scale(1.3, 0.7, 1), M(0xc8505a), 0, 0.08, 0); add(new THREE.CylinderGeometry(0.02, 0.02, 0.2).rotateZ(Math.PI / 2), M(0xf0ead8), 0.16, 0.08, 0); add(new THREE.SphereGeometry(0.03, 6, 4), M(0xf0ead8), 0.27, 0.1, 0); add(new THREE.SphereGeometry(0.03, 6, 4), M(0xf0ead8), 0.27, 0.06, 0); }
	return g;
}
function mealMesh(effect) {
	const g = new THREE.Group(), M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, flatShading: true, ...o });
	const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.04, 16), M(0xf2ece0)); g.add(plate);
	const col = { warm: 0xd8502a, cool: 0x6ac8d8, endure: 0x7ad04a, mighty: 0xd03a4a, none: 0xc89050 }[effect || 'none'];
	for (let i = 0; i < 5; i++) { const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.07, 0), M(col)); b.position.set(Math.cos(i * 1.3) * 0.08, 0.06 + (i === 4 ? 0.06 : 0), Math.sin(i * 1.3) * 0.08); g.add(b); }
	const garnish = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4).scale(1.6, 0.3, 0.8), M(0x4f8a35)); garnish.position.set(0, 0.16, 0); g.add(garnish);
	return g;
}
const IICON = {};
const iimg = (id, cls = 'wimg') => `<img class="${cls}" src="${IICON[id] || ''}" alt="">`;
function buildFoodIcons() {
	renderIcons([...Object.keys(INGREDIENTS).map(id => [id, () => ingredientMesh(id), false]),
		...['none', 'warm', 'cool', 'endure', 'mighty'].map(e => ['meal_' + e, () => mealMesh(e), false])], IICON);
}

// ---- foraging
const forage = [];
function scatterIngredients() {
	for (const [id, I] of Object.entries(INGREDIENTS)) {
		let n = 0, tries = 0;
		while (n < I.n && tries++ < I.n * 80) {
			const x = (Math.random() - 0.5) * 1150, z = (Math.random() - 0.5) * 1150, h = getHeight(x, z);
			if (h < 1.5 || slopeY(x, z) < 0.75 || inZone(x, z, 3) || inPlateau(x, z, 6)) continue;
			const b = biomeAt(x, z).biome.id;
			if (!I.where.includes(b)) continue;
			if (b === 'meadow' && I.where[0] !== 'meadow' && Math.random() < 0.75) continue; // meadows only get a few of the special ones
			const m = ingredientMesh(id); m.scale.setScalar(1.6); m.position.set(x, h, z); m.rotation.y = Math.random() * TAU; scene.add(m);
			forage.push({ id, x, z, y: h, mesh: m, regrow: 0 }); n++;
		}
	}
}
function updateForage(dt) {
	for (const f of forage) {
		if (f.regrow > 0) { if ((f.regrow -= dt) <= 0) f.mesh.visible = true; continue; }
		const d2 = (f.x - P.pos.x) ** 2 + (f.z - P.pos.z) ** 2;
		f.mesh.visible = d2 < 120 * 120;
		if (d2 < 30 * 30 && Math.random() < dt * 0.8) particles.emit({ x: f.x, y: f.y + 0.4, z: f.z }, { count: 1, color: 0xfff2b0, speed: 0.2, up: 1, life: 0.6, size: 0.14 });
	}
}
function gather(f) {
	if (f.regrow > 0) return;
	f.regrow = 300; f.mesh.visible = false;
	addItem(f.id, 1); sfx.gather();
	ftext.add({ x: f.x, y: f.y + 1.2, z: f.z }, '+1 ' + INGREDIENTS[f.id].name, 'heal', 0.8);
	hint('forage', '🧺 You gathered an ingredient! Cook ingredients at any fire (<span class="kbd">E</span>) or open your bag with <span class="kbd">B</span> to eat them raw.');
}
function addItem(id, n) { P.items[id] = (P.items[id] || 0) + n; }

// ---- temperature
let tempState = 'ok', tempExpo = 0, tempTick = 0;
function nearFire(r = 7) { for (const f of fires) if ((f.pos.x - P.pos.x) ** 2 + (f.pos.z - P.pos.z) ** 2 < r * r) return true; return false; }
function updateTemperature(dt) {
	if (P.dead) return;
	if (P.cave) { tempExpo = 0; tempState = 'ok'; $('temp').className = ''; $('temp').innerHTML = ''; $('coldfx').style.opacity = 0; $('heatfx').style.opacity = 0; return; }
	const w = biomeWeights(P.pos.x, P.pos.z), b = (id) => w[BIOMES.findIndex(x => x.id === id)];
	const alt = smoothstep(55, 75, P.pos.y);
	let cold = Math.max(b('snow'), alt, b('desert') * (1 - dayF) * 0.9), hot = Math.max(b('ash'), b('desert') * dayF);
	if (nearFire()) cold = 0;
	if (P.pos.y < -0.3) hot *= 0.3; // wading cools you down
	let st = cold > 0.55 ? 'cold' : hot > 0.55 ? 'hot' : 'ok';
	const prot = st === 'cold' ? P.buffs.warm > 0 || effectCount('cold') > 0 : st === 'hot' ? P.buffs.cool > 0 || effectCount('heat') > 0 : false;
	const harm = st !== 'ok' && !prot;
	tempExpo = harm ? tempExpo + dt : 0;
	if (harm && tempExpo > 3) {
		if ((tempTick -= dt) <= 0) {
			tempTick = 1.5; P.hp -= 3; P.lastHurt = clock; ftext.add({ x: P.pos.x, y: P.pos.y + 2.2, z: P.pos.z }, '-3', 'pdmg', 0.7);
			if (P.hp <= 0) playerDie();
		}
		if (st === 'hot' && Math.random() < dt * 4) particles.emit({ x: P.pos.x, y: P.pos.y + 1.4, z: P.pos.z }, { count: 1, color: 0xffb070, speed: 0.4, up: 1.5, life: 0.5, size: 0.2 });
	}
	if (st !== tempState) {
		tempState = st;
		if (st === 'cold' && !prot) cues.bubble('🥶', true);
		if (st === 'hot' && !prot) cues.bubble('🥵', true);
	}
	const el = $('temp');
	el.className = st === 'ok' ? '' : st + (prot ? ' prot' : '');
	el.innerHTML = st === 'ok' ? '' : `<i></i>${st === 'cold' ? (prot ? 'Cold · protected' : 'Freezing!') : (prot ? 'Hot · protected' : 'Scorching!')}`;
	$('coldfx').style.opacity = harm && st === 'cold' ? Math.min(1, tempExpo / 3) : 0;
	$('heatfx').style.opacity = harm && st === 'hot' ? Math.min(1, tempExpo / 3) : 0;
}
function updateBuffs(dt) {
	let html = '';
	for (const k in P.buffs) {
		if (P.buffs[k] <= 0) continue;
		P.buffs[k] -= dt;
		const t = Math.max(0, P.buffs[k]), m = Math.floor(t / 60), sec = String(Math.floor(t % 60)).padStart(2, '0');
		html += `<div class="buff" style="--c:${EFFECTS[k].color}" title="${EFFECTS[k].desc}"><i></i>${EFFECTS[k].name} ${m}:${sec}</div>`;
		if (P.buffs[k] <= 0) log(`Your ${EFFECTS[k].name} effect wore off.`, '#ccc');
	}
	if ($('buffs').innerHTML !== html) $('buffs').innerHTML = html;
}

// ---- eating & cooking
function eat(food) { // food: { heal, effect, dur, name }
	const heal = Math.min(P.maxHp - P.hp, food.heal);
	P.hp = Math.min(P.maxHp, P.hp + food.heal);
	if (heal > 0) ftext.add({ x: P.pos.x, y: P.pos.y + 2.4, z: P.pos.z }, '+' + Math.round(heal), 'heal');
	if (food.effect) { P.buffs[food.effect] = Math.max(P.buffs[food.effect] || 0, 0) + food.dur; log(`${food.name}: <b style="color:${EFFECTS[food.effect].color}">${EFFECTS[food.effect].name}</b> — ${EFFECTS[food.effect].desc} for ${Math.round(P.buffs[food.effect] / 60 * 10) / 10} min.`); }
	sfx.potion();
	particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 20, color: food.effect ? parseInt(EFFECTS[food.effect].color.slice(1), 16) : 0x66ff88, speed: 2, up: 3, life: 0.8, size: 0.35, spread: 0.8 });
}
function cookMeal(ids) {
	const ings = ids.map(id => INGREDIENTS[id]);
	const tally = {};
	for (const I of ings) if (I.effect) tally[I.effect] = (tally[I.effect] || 0) + 1;
	const effect = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0] || null;
	const heal = Math.round(ings.reduce((a, I) => a + I.heal, 0) * 1.8 + 6);
	const dur = effect ? 120 * tally[effect] + 30 * (ings.length - tally[effect]) : 0;
	const kinds = new Set(ings.map(I => I.kind));
	const base = kinds.size > 2 ? 'Hearty Stew' : kinds.has('meat') ? (kinds.size > 1 ? 'Meat Skewer' : 'Seared Steak') : kinds.has('shroom') ? (kinds.size > 1 ? 'Mushroom Risotto' : 'Mushroom Skewer') : kinds.has('fruit') ? (kinds.size > 1 ? 'Fruit Pie' : 'Baked Fruit') : 'Sautéed Greens';
	const name = (effect ? EFFECTS[effect].name + ' ' : ings.some(I => I.heal >= 16) ? 'Hearty ' : '') + base;
	return { name, heal, effect, dur, icon: 'meal_' + (effect || 'none') };
}
let pot = [];
function cookDialog() {
	const have = Object.entries(P.items).filter(([id, n]) => n > 0 && INGREDIENTS[id]);
	const preview = pot.length ? cookMeal(pot) : null;
	const potHtml = pot.length ? pot.map(id => iimg(id)).join(' ') : '<i style="color:#999">empty</i>';
	const opts = [];
	if (pot.length) opts.push({ label: `🔥 Cook! → ${preview.name} (+${preview.heal} HP${preview.effect ? `, ${EFFECTS[preview.effect].desc} ${Math.round(preview.dur / 6) / 10} min` : ''})`, action: () => {
		for (const id of pot) P.items[id]--;
		P.meals.push(preview); pot = []; P.tutCooked = true;
		sfx.chest(); particles.emit({ x: P.pos.x, y: P.pos.y + 1.2, z: P.pos.z }, { count: 30, color: 0xffd23f, speed: 3, up: 4, life: 1, size: 0.3 });
		banner(preview.name, 'Cooked! Open your bag (B) to eat it', 2.5);
		closeDialog();
	} });
	if (pot.length < 4) for (const [id, n] of have) {
		const left = n - pot.filter(x => x === id).length;
		if (left > 0) opts.push({ label: `${iimg(id)} Add ${INGREDIENTS[id].name} (${left})`, action: () => { pot.push(id); cookDialog(); } });
	}
	if (pot.length) opts.push({ label: 'Empty the pot', action: () => { pot = []; cookDialog(); }, alt: true });
	opts.push({ label: 'Leave', action: () => { pot = []; closeDialog(); }, alt: true });
	openDialog('Cooking Pot', `Add up to 4 ingredients. Matching effect ingredients make the effect last longer.<br>Pot: ${potHtml}${have.length ? '' : '<br><br>You have no ingredients — gather apples, peppers, mint, mushrooms and more in the wilds.'}`, opts.slice(0, 9));
}
function bagDialog() {
	if (P.dead || P.mounted && false) return;
	const opts = [];
	const meals = {};
	P.meals.forEach((m, i) => { (meals[m.name] = meals[m.name] || { m, idx: [] }).idx.push(i); });
	for (const { m, idx } of Object.values(meals)) opts.push({ label: `${iimg(m.icon)} Eat ${m.name} ×${idx.length} (+${m.heal} HP${m.effect ? `, ${EFFECTS[m.effect].name} ${Math.round(m.dur / 6) / 10} min` : ''})`, action: () => { P.meals.splice(idx[0], 1); eat(m); bagDialog(); } });
	for (const [id, n] of Object.entries(P.items)) if (n > 0) {
		const I = INGREDIENTS[id];
		opts.push({ label: `${iimg(id)} Eat raw ${I.name} ×${n} (+${I.heal} HP${I.effect ? `, ${EFFECTS[I.effect].name} 0.5 min` : ''})`, action: () => { P.items[id]--; eat({ name: I.name, heal: I.heal, effect: I.effect, dur: 30 }); bagDialog(); } });
	}
	opts.push({ label: 'Close', action: closeDialog, alt: true });
	openDialog('Bag', opts.length > 1 ? 'Meals heal more and their effects last far longer than raw food. Cook at any fire.' : 'Your bag is empty. Forage for ingredients in the wilds and cook them at a fire.', opts.slice(0, 9));
}

// ============================================================== step 4: map fog, towers, caves, shrine trials, colossi
// ---- fog of war on the map
const FOG_N = 96, FOG_CELL = WORLD_SIZE / FOG_N;
let fogGrid = new Uint8Array(FOG_N * FOG_N), fogDirty = true, revealT = 0;
const fogCanvas = document.createElement('canvas'); fogCanvas.width = fogCanvas.height = FOG_N;
function reveal(x, z, r) {
	const i0 = Math.max(0, Math.floor((x - r + HALF) / FOG_CELL)), i1 = Math.min(FOG_N - 1, Math.floor((x + r + HALF) / FOG_CELL));
	const j0 = Math.max(0, Math.floor((z - r + HALF) / FOG_CELL)), j1 = Math.min(FOG_N - 1, Math.floor((z + r + HALF) / FOG_CELL));
	for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
		const cx = (i + 0.5) * FOG_CELL - HALF, cz = (j + 0.5) * FOG_CELL - HALF;
		if ((cx - x) ** 2 + (cz - z) ** 2 < r * r && !fogGrid[j * FOG_N + i]) { fogGrid[j * FOG_N + i] = 1; fogDirty = true; }
	}
}
function revealed(x, z) {
	const i = Math.floor((x + HALF) / FOG_CELL), j = Math.floor((z + HALF) / FOG_CELL);
	return i >= 0 && j >= 0 && i < FOG_N && j < FOG_N && fogGrid[j * FOG_N + i] === 1;
}
function fogImage() {
	if (fogDirty) {
		const ctx = fogCanvas.getContext('2d'), img = ctx.createImageData(FOG_N, FOG_N);
		for (let k = 0; k < fogGrid.length; k++) { img.data[k * 4] = 26; img.data[k * 4 + 1] = 30; img.data[k * 4 + 2] = 38; img.data[k * 4 + 3] = fogGrid[k] ? 0 : 238; }
		ctx.putImageData(img, 0, 0); fogDirty = false;
	}
	return fogCanvas;
}
const fogToString = () => btoa(String.fromCharCode(...fogGrid));
const fogFromString = (str) => { try { const b = atob(str); for (let k = 0; k < b.length && k < fogGrid.length; k++) fogGrid[k] = b.charCodeAt(k); fogDirty = true; } catch { } };

// ---- skyview towers
function activateTower(t) {
	if (!t.active) {
		t.active = true; P.towers.add(t.id);
		t.crystalMat.emissive.setHex(0x3dffa8); t.crystalMat.color.setHex(0xb8ffd8); t.padMat.color.setHex(0x3dffa8); t.beam.material.color.setHex(0x3dffa8);
		reveal(t.x, t.z, 300);
		banner(t.name.toUpperCase(), 'Map updated — the surrounding region is revealed', 3.5);
		sfx.shrine(); gainXP(80);
	}
	// launch skyward
	P.pos.set(t.x + 3.4, getHeight(t.x + 3.4, t.z), t.z);
	P.vy = 62; P.onGround = false; P.gliding = false; P.iframes = 1;
	sfx.dash(); shake = 0.4;
	particles.ring({ x: P.pos.x, y: P.pos.y + 0.4, z: P.pos.z }, 1, { count: 50, color: 0x9fe8ff, size: 0.6, life: 0.8, out: 12 });
	for (let i = 0; i < 40; i++) particles.emit({ x: P.pos.x + (Math.random() - 0.5) * 2, y: P.pos.y + Math.random() * 6, z: P.pos.z + (Math.random() - 0.5) * 2 }, { count: 1, color: 0xd0f4ff, speed: 0.5, up: 30, life: 0.8, size: 0.35 });
	log('🪂 Launched! Press <span class="kbd">Space</span> to open your paraglider.', '#bfe8ff');
	saveGame(true);
}
function updateTowers(dt) {
	caveLamp.intensity = P.cave ? 45 : 0; if (P.cave) caveLamp.position.set(P.pos.x, P.pos.y + 3, P.pos.z); for (const t of TOWERS) { t.crystal.rotation.y += dt * 0.8; t.crystal.position.y = 33.2 + Math.sin(clock * 1.5) * 0.4; } }

// ---- caves
let caveF = 0;
const caveLamp = new THREE.PointLight(0xffd9a0, 0, 28, 1.4); scene.add(caveLamp); // the hero's lantern glow underground
function enterCave(c) {
	if (P.mounted) { log('🐎 You can\'t ride into a cave. Dismount first (<span class="kbd">E</span>).'); return; }
	P.cave = c; P.gliding = false;
	P.pos.set(c.entry.x, c.floor, c.entry.z); P.vy = 0; P.vx = P.vz = P.kx = P.kz = 0; P.onGround = true; P.yaw = Math.PI / 2;
	cam.yaw = -Math.PI / 2; cam.target.set(P.pos.x, P.pos.y + 1.25, P.pos.z);
	caveF = 1;
	if (!P.caves.has(c.id)) { P.caves.add(c.id); gainXP(60); }
	banner(c.name, 'Cave · watch your step', 2.5); sfx.whoosh();
}
function leaveCave() {
	const c = P.cave; if (!c) return;
	P.cave = null;
	P.pos.set(c.ex + c.fx * 1.5, getHeight(c.ex + c.fx * 1.5, c.ez + c.fz * 1.5), c.ez + c.fz * 1.5); P.vy = 0; P.onGround = true;
	P.yaw = Math.atan2(c.fx, c.fz); cam.yaw = Math.atan2(-c.fx, -c.fz); cam.target.set(P.pos.x, P.pos.y + 1.25, P.pos.z);
	caveF = 0; sfx.whoosh();
}
function caveAt(x, z) { for (const c of CAVES) if ((x - c.cx) ** 2 + (z - c.cz) ** 2 < (c.r + 8) ** 2) return c; return null; }
function populateCaves() {
	CAVES.forEach((c, i) => {
		const tier = Math.min(3, 1 + (i % 3));
		for (let k = 0; k < 3 + (i % 2); k++) { const a = 0.6 + k * 1.3, rr = 10 + (k % 2) * 8; spawnEnemy(k % 2 ? 'bruiser' : 'archer', c.cx + Math.cos(a) * rr, c.cz + Math.sin(a) * rr, { tier }); }
		spawnGroundWeapon(i % 2 ? 'frost' : 'ember', c.cx + 6, c.cz - c.r + 8);
		for (let k = 0; k < 6; k++) { const a = Math.random() * TAU, rr = 8 + Math.random() * (c.r - 12), id = k % 3 ? 'glowcap' : 'truffle', x = c.cx + Math.cos(a) * rr, z = c.cz + Math.sin(a) * rr; const m = ingredientMesh(id); m.scale.setScalar(1.6); m.position.set(x, c.floor, z); scene.add(m); forage.push({ id, x, z, y: c.floor, mesh: m, regrow: 0 }); }
	});
}

// ---- shrine trials
const PZ = { s: null };
const RUNE_TONES = [392, 494, 587, 698];
function beginShrine(s) {
	if (PZ.s) return;
	if (s.kind === 'sequence') {
		const seq = []; for (let i = 0; i < s.len; i++) { let k; do k = Math.floor(Math.random() * 4); while (k === seq[i - 1]); seq.push(k); }
		Object.assign(PZ, { s, phase: 'show', seq, i: 0, t: 1.0, step: 0 });
		banner(s.name, 'Trial of Memory — watch the runes…', 2.5);
	} else {
		Object.assign(PZ, { s, phase: 'trial', wave: 0, foes: [] });
		banner(s.name, 'Trial of Strength — defeat the guardians!', 2.5);
		spawnTrialWave();
	}
	sfx.shrine();
}
function lightPillar(s, k, color, intensity = 2.5) { const m = s.pillars[k].mat; m.emissive.setHex(color); m.emissiveIntensity = intensity; }
function strikePillar(k) {
	if (!PZ.s || PZ.phase !== 'input') return;
	const s = PZ.s;
	if (PZ.seq[PZ.step] === k) {
		lightPillar(s, k, 0x7dff8a); sfx.tone(RUNE_TONES[k], 0.35, 'triangle', 0.25);
		if (++PZ.step >= PZ.seq.length) { const sh = s; PZ.s = null; setTimeout(() => activateShrine(sh), 400); }
	} else {
		for (let j = 0; j < 4; j++) lightPillar(s, j, 0xff3a2a, 3);
		sfx.tone(110, 0.5, 'sawtooth', 0.2); log('✖ Wrong rune! Watch the sequence again.', '#ff9a7a');
		Object.assign(PZ, { phase: 'show', i: 0, t: 1.6, step: 0 });
	}
}
function spawnTrialWave() {
	const s = PZ.s, waves = [['archer', 'archer', 'archer'], ['bruiser', 'bruiser', 'archer', 'archer']];
	const list = waves[PZ.wave];
	PZ.foes = list.map((type, i) => { const a = i / list.length * TAU, e = spawnEnemy(type, s.x + Math.cos(a) * 12, s.z + Math.sin(a) * 12, { tier: 2 }); e.trial = true; aggro(e); return e; });
	particles.ring({ x: s.x, y: s.y + 1, z: s.z }, 1, { count: 60, color: 0xff7a2a, size: 0.8, life: 0.8, out: 18 });
}
function failTrial(msg) {
	if (PZ.foes) for (const e of PZ.foes) if (!e.dead) { e.dead = true; e.removed = true; removeCharacter(e); if (e.bar) { e.bar.remove(); e.bar = null; } }
	if (PZ.s) for (let j = 0; j < 4; j++) PZ.s.pillars[j].mat.emissiveIntensity = 0;
	PZ.s = null; log(msg, '#ff9a7a');
}
function updatePuzzle(dt) {
	for (const sh of SHRINES) for (const pl of sh.pillars) if (pl.mat.emissiveIntensity > 0) pl.mat.emissiveIntensity = Math.max(0, pl.mat.emissiveIntensity - dt * 4);
	const s = PZ.s; if (!s) return;
	const d = Math.hypot(P.pos.x - s.x, P.pos.z - s.z);
	if (P.dead || d > (PZ.phase === 'trial' ? 70 : 30)) { failTrial('The shrine\'s trial fades… return to try again.'); return; }
	if (PZ.phase === 'show') {
		if ((PZ.t -= dt) <= 0) {
			if (PZ.i < PZ.seq.length) { const k = PZ.seq[PZ.i++]; lightPillar(s, k, 0x66d9ff, 3); sfx.tone(RUNE_TONES[k], 0.4, 'sine', 0.25); PZ.t = 0.75; }
			else { PZ.phase = 'input'; PZ.step = 0; log('🔷 Now strike the runes in the same order! (attack them, or press <span class="kbd">E</span> beside one)', '#9fe8ff'); }
		}
	} else if (PZ.phase === 'trial') {
		if (PZ.foes.every(e => e.dead)) {
			if (++PZ.wave < 2) { banner('', 'The next guardians arrive!', 2); spawnTrialWave(); }
			else { const sh = s; PZ.s = null; activateShrine(sh); }
		}
	}
}

// ---- colossi (mini-bosses)
const COLOSSI = {
	snow: { name: 'Frostback Colossus', color: 0x9fb8cc, rock: 0xdfeaf2, glow: 0x6fd0ff, weapon: 'frost' },
	desert: { name: 'Dune Colossus', color: 0xc8a070, rock: 0xd9a066, glow: 0xffd23f, weapon: 'soldier' },
	swamp: { name: 'Mire Colossus', color: 0x5a6a3a, rock: 0x4a4a32, glow: 0x8cff6a, weapon: 'cleaver' },
	ash: { name: 'Magma Colossus', color: 0x3a2a28, rock: 0x2a2022, glow: 0xff5a1a, weapon: 'ember' },
};
const colossi = [];
function spawnColossi() {
	for (const variant of Object.keys(COLOSSI)) {
		if (P.colossi.has(variant)) continue;
		const b = BIOMES.find(x => x.id === variant);
		for (let k = 0; k < 4000; k++) {
			const a = Math.random() * TAU, rr = Math.random() * b.r * 0.7, x = b.x + Math.cos(a) * rr, z = b.z + Math.sin(a) * rr, h = getHeight(x, z);
			if (h < 3 || h > 45 || slopeY(x, z) < 0.9 || inZone(x, z, 45) || biomeAt(x, z).biome.id !== variant) continue;
			if (TOWERS.some(t => Math.hypot(t.x - x, t.z - z) < 40) || CAVES.some(c => Math.hypot(c.ex - x, c.ez - z) < 40)) continue;
			const e = spawnEnemy('colossus', x, z, { variant, tier: 2 }); e.level = 12; colossi.push(e);
			break;
		}
	}
}
function onColossusDefeated(e) {
	P.colossi.add(e.variant);
	const V = COLOSSI[e.variant];
	banner('COLOSSUS DEFEATED', V.name, 3.5);
	spawnGroundWeapon(V.weapon, e.root.position.x + 2, e.root.position.z);
	for (let i = 0; i < 3; i++) dropPickup('potion', e.root.position, 1);
	addItem('meat', 3);
	P.maxHpBonus = (P.maxHpBonus || 0) + 10; P.hp = P.maxHp;
	log(`❤️ The ${V.name}'s heart-stone grants you <b>+10 max health</b>!`, '#ff9aa8');
	const relic = SLOTS.map(sl => 'relic_' + sl).find(id => !(id in P.gear.owned));
	if (relic) { giveArmor(relic); banner(ARMOR[relic].name, 'Relic armour, sealed in the heart-stone', 3); }
	saveGame(true);
}

// ============================================================== monsters (models and poses in js/creatures.js)
const easeIO = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const turnTo = (e, ang, rate, dt) => { e.yaw = lerpAngle(e.yaw, ang, 1 - Math.exp(-rate * dt)); };
let warden = null;
function spawnMonsters() {
	// Grovemaw sleeps as a mossy hill in a clearing of the Emberwood (world.js picks the spot and keeps the trees back)
	if (!P.warden && WARDEN.ok) { warden = spawnEnemy('warden', WARDEN.x, WARDEN.z); warden.level = 18; warden.yaw = rng(4243)() * TAU; }
	// Gravemaws lurk in the shallows, close enough to a shore that you can reach them
	{
		const R = rng(9191), spots = [];
		for (let k = 0; k < 20000 && spots.length < 9; k++) {
			const x = (R() - 0.5) * (WORLD_SIZE - 80), z = (R() - 0.5) * (WORLD_SIZE - 80), h = getHeight(x, z);
			if (h < -1.2 || h > -0.6 || inZone(x, z, 25) || inPlateau(x, z, 30) || VILLAGES.some(v => Math.hypot(v.x - x, v.z - z) < 70)) continue;
			if (![0, 1, 2, 3, 4, 5, 6, 7].some(i => getHeight(x + Math.cos(i * 0.785) * 7, z + Math.sin(i * 0.785) * 7) > 0.4)) continue;
			if (spots.some(s => Math.hypot(s.x - x, s.z - z) < 90)) continue;
			spots.push({ x, z });
		}
		for (const sp of spots) spawnEnemy('octo', sp.x, sp.z, { tier: Math.min(3, Math.floor(Math.hypot(sp.x - VILLAGES[0].x, sp.z - VILLAGES[0].z) / 160)) });
	}
	// packs of Rotlings haunt the Blackmarsh Fen
	{
		const b = BIOMES.find(x => x.id === 'swamp'), R = rng(5150);
		let packs = 0;
		for (let k = 0; k < 4000 && packs < 6; k++) {
			const a = R() * TAU, rr = R() * b.r * 0.75, x = b.x + Math.cos(a) * rr, z = b.z + Math.sin(a) * rr;
			if (getHeight(x, z) < 0.4 || slopeY(x, z) < 0.85 || inZone(x, z, 35) || biomeAt(x, z).biome.id !== 'swamp') continue;
			const n = 3 + (packs % 2);
			for (let i = 0; i < n; i++) spawnEnemy('ghoul', x + rand(-4, 4), z + rand(-4, 4), { tier: 1 + (packs % 2) });
			packs++;
		}
	}
}

// ---- root spikes: a line of telegraphed spikes that bursts out of the ground toward the hero
const hazards = [];
const spikeGeo = new THREE.ConeGeometry(0.3, 2.2, 5).translate(0, 1.1, 0);
const spikeMat = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.9, flatShading: true });
const spikeTipMat = new THREE.MeshStandardMaterial({ color: 0x6f8b33, roughness: 1, flatShading: true });
function rootLine(x0, z0, ang, len, dmg, delay = 0) {
	const n = Math.ceil(len / 1.7);
	for (let i = 0; i < n; i++) hazards.push({ x: x0 + Math.sin(ang) * i * 1.7 + rand(-0.3, 0.3), z: z0 + Math.cos(ang) * i * 1.7 + rand(-0.3, 0.3), t: -(0.5 + delay + i * 0.065), dmg, mesh: null, hit: false });
}
function updateHazards(dt) {
	for (let i = hazards.length - 1; i >= 0; i--) {
		const h = hazards[i]; h.t += dt;
		const gy = getHeight(h.x, h.z);
		if (h.t < 0) { if (h.t > -0.5 && Math.random() < dt * 30) dust.emit({ x: h.x + rand(-0.5, 0.5), y: gy + 0.1, z: h.z + rand(-0.5, 0.5) }, { count: 1, color: 0x6a5a40, size: 0.6, life: 0.4, alpha: 0.6 }); continue; }
		if (!h.mesh) {
			h.mesh = new THREE.Group();
			for (let k = 0; k < 3; k++) { const m = new THREE.Mesh(spikeGeo, k ? spikeMat : spikeTipMat); m.castShadow = true; m.position.set(rand(-0.35, 0.35), 0, rand(-0.35, 0.35)); m.rotation.set(rand(-0.35, 0.35), 0, rand(-0.35, 0.35)); m.scale.setScalar(k ? rand(0.7, 1) : 1.1); h.mesh.add(m); }
			h.mesh.position.set(h.x, gy - 0.1, h.z); h.mesh.rotation.y = Math.random() * TAU; scene.add(h.mesh);
			dust.emit({ x: h.x, y: gy + 0.3, z: h.z }, { count: 4, color: 0x7a6a50, size: 1.0, life: 0.6, alpha: 0.6, speed: 3 });
		}
		const k = h.t < 0.1 ? h.t / 0.1 : h.t < 0.85 ? 1 : 1 - (h.t - 0.85) / 0.4;
		h.mesh.scale.y = Math.max(0.01, k);
		if (!h.hit && h.t < 0.3 && !P.dead && Math.hypot(P.pos.x - h.x, P.pos.z - h.z) < 1.4 && P.pos.y - gy < 1.3) { h.hit = true; hurtPlayer(h.dmg, h.x, h.z, 9); P.vy = 9; P.onGround = false; }
		if (h.t > 1.25) { scene.remove(h.mesh); hazards.splice(i, 1); }
	}
}

// ---- Grovemaw, the Mossbound Warden
function wardenAI(e, dt, dx, dz, dist, mvx, mvz) {
	const pos = e.root.position, nx = dx / (dist || 1), nz = dz / (dist || 1), toP = Math.atan2(dx, dz);
	let anim = 'idle', ts = 1;
	const out = () => ({ mvx, mvz, face: null, anim, ts });
	mvx = 0; mvz = 0; // far too heavy to be knocked about
	if (e.dormant) {
		if (!e.aggro) { if (dist < 60 && Math.random() < dt * 0.6) dust.emit({ x: pos.x + rand(-4, 4), y: e.y + 0.5, z: pos.z + rand(-4, 4) }, { count: 1, color: 0x8a9a5a, size: 0.5, life: 1.2, alpha: 0.4, up: 0.6 }); return out(); }
		e.dormant = false; e.action = 'emerge'; e.t = 3.6; e.sfxT = 0;
		hint('warden', '⛰️ The hill is moving!');
	}
	if (e.action === 'emerge') {
		e.t -= dt; e.emergeK = 1 - Math.max(0, e.t) / 3.6; e.hidden = e.emergeK < 0.35;
		turnTo(e, toP, 0.8, dt);
		shake = Math.max(shake, 0.45 * Math.max(0, 1 - dist / 60));
		if ((e.sfxT -= dt) <= 0) { e.sfxT = 0.9; sfx.rumble(dist); }
		if (Math.random() < dt * 30) { const a = Math.random() * TAU, r = rand(3, 5.5); dust.emit({ x: pos.x + Math.sin(a) * r, y: e.y + 0.3, z: pos.z + Math.cos(a) * r }, { count: 2, color: 0x7a6a50, size: 1.6, life: 1.2, alpha: 0.6, up: 2, speed: 2 }); }
		if (Math.random() < dt * 14) particles.emit({ x: pos.x + rand(-3, 3), y: e.y + rand(1, 5) * e.emergeK, z: pos.z + rand(-3, 3) }, { count: 1, color: 0x5d4a33, speed: 4, up: 3, life: 0.9, size: 0.5, gravity: 14 });
		if (e.t <= 0) {
			e.emergeK = 1; e.hidden = false; e.action = 'roar'; e.t = 1.8;
			sfx.roar(dist); shake = Math.max(shake, 0.8);
			if (e.type === 'warden') banner('GROVEMAW', 'The Mossbound Warden', 3.5);
			else if (e.type === 'boss') banner('WARLORD VEX', 'The Ember Colossus of the Iron Fortress', 3.5);
			else banner(e.name.toUpperCase(), 'It was sleeping as a hill', 3);
			addShockwave(pos.x, e.y + 0.2, pos.z, { max: 11, speed: 12, owner: 'enemy', dmg: e.dmg * 0.3, color: 0xb8d070 });
		}
		return out();
	}
	if (e.action === 'sink') { // gave up the chase: settle back into the earth
		e.t -= dt; e.emergeK = Math.max(0, e.t / 3); e.hidden = e.emergeK < 0.35;
		if (Math.random() < dt * 20) dust.emit({ x: pos.x + rand(-4, 4), y: e.y + 0.3, z: pos.z + rand(-4, 4) }, { count: 1, color: 0x7a6a50, size: 1.4, life: 1, alpha: 0.5, up: 1 });
		if (e.t <= 0) { e.action = null; e.dormant = true; e.emergeK = 0; e.hidden = true; e.hp = e.maxHp; e.rage = false; }
		return out();
	}
	if (!e.aggro) { // walk home, heal, then sink back into the hillside
		e.weak = false;
		if (e.action && e.action !== 'sink') e.action = null;
		const hx = e.home.x - pos.x, hz = e.home.z - pos.z, hd = Math.hypot(hx, hz);
		e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.05 * dt);
		if (hd > 3) { mvx = hx / hd * e.T.walk; mvz = hz / hd * e.T.walk; anim = 'walk'; ts = 0.8; turnTo(e, Math.atan2(hx, hz), 1.5, dt); }
		else { e.action = 'sink'; e.t = 3; sfx.rumble(dist); }
		return out();
	}
	const rage = e.rage, sp = rage ? 1.35 : 1;
	e.t -= dt;
	switch (e.action) {
		case 'roar': turnTo(e, toP, 1.5, dt); if (e.t <= 0) { e.action = null; e.cd = 1.0; } break;
		case 'rage':
			if (e.t > 1.2 && e.t - dt <= 1.2) {
				sfx.roar(dist); shake = Math.max(shake, 0.7);
				for (let i = 0; i < 4; i++) {
					const a = toP + (i - 1.5) * 0.7, sx = pos.x + Math.sin(a) * 8, sz = pos.z + Math.cos(a) * 8;
					const m = spawnEnemy('ghoul', sx, sz, { tier: 2, burrow: true }); m.aggro = true; m.state = 'fight';
				}
				banner('', 'Rotlings claw their way out of the earth!', 2.5);
			}
			if (e.t <= 0) { e.action = null; e.cd = 0.8; }
			break;
		case 'slam': // arms up, then both fists down; the shockwave can be jumped
			turnTo(e, toP, e.t > 0.3 ? 2 : 0, dt);
			if (e.t <= 0) {
				const fx = pos.x + Math.sin(e.yaw) * 5.2, fz = pos.z + Math.cos(e.yaw) * 5.2, fy = getHeight(fx, fz);
				addShockwave(fx, fy + 0.2, fz, { max: rage ? 20 : 15, speed: 14, owner: 'enemy', dmg: e.dmg, color: 0xffb347 });
				if (Math.hypot(P.pos.x - fx, P.pos.z - fz) < 4 && P.pos.y - fy < 2) hurtPlayer(e.dmg * 1.4, fx, fz, 18);
				dust.ring({ x: fx, y: fy + 0.4, z: fz }, 2, { count: 70, color: 0x7a6a50, size: 1.8, life: 1.1, out: 14, alpha: 0.7 });
				particles.emit({ x: fx, y: fy + 0.5, z: fz }, { count: 30, color: 0x5d4a33, speed: 9, up: 6, life: 1, size: 0.6, gravity: 18 });
				sfx.boom(dist); shake = Math.max(shake, 0.9 * Math.max(0.2, 1 - dist / 40));
				e.action = 'stuck'; e.t = rage ? 2.2 : 2.9; e.weak = true;
				hint('warden-weak', '✨ Its fists are stuck and the <b>heart-stone</b> is blazing — hit it now!');
			}
			break;
		case 'stuck':
			e.weak = true;
			if (Math.random() < dt * 10) { const s = Math.random() < 0.5 ? -1 : 1, fx = pos.x + Math.sin(e.yaw) * 5 + Math.cos(e.yaw) * s * 2, fz = pos.z + Math.cos(e.yaw) * 5 - Math.sin(e.yaw) * s * 2; dust.emit({ x: fx, y: getHeight(fx, fz) + 0.4, z: fz }, { count: 1, color: 0x7a6a50, size: 1, life: 0.6, alpha: 0.5 }); }
			if (Math.random() < dt * 8) particles.emit({ x: pos.x - Math.sin(e.yaw) * 2.4, y: e.y + 5.4, z: pos.z - Math.cos(e.yaw) * 2.4 }, { count: 2, color: 0xffb347, speed: 2, up: 2, life: 0.5, size: 0.5 });
			if (e.t <= 0) { e.weak = false; e.action = 'recover'; e.t = 0.9; dust.ring({ x: pos.x + Math.sin(e.yaw) * 5, y: e.y + 0.4, z: pos.z + Math.cos(e.yaw) * 5 }, 2, { count: 30, color: 0x7a6a50, size: 1.4, life: 0.8, out: 6, alpha: 0.6 }); sfx.thud(1.5, dist); }
			break;
		case 'sweep': // a low backhand: jump it or get out of reach
			if (e.t > 0.45) turnTo(e, toP, 2.5, dt);
			if (!e.hitDone && e.t <= 0.25) {
				e.hitDone = true;
				const ang = Math.abs(((toP - e.yaw + Math.PI * 3) % TAU) - Math.PI);
				if (dist < 9.5 && ang < 1.9 && P.pos.y - getHeight(P.pos.x, P.pos.z) < 1.2) { hurtPlayer(e.dmg * 0.9, pos.x, pos.z, 24); P.vy = 6; P.onGround = false; }
				dust.ring({ x: pos.x + Math.sin(e.yaw) * 4, y: e.y + 0.3, z: pos.z + Math.cos(e.yaw) * 4 }, 3, { count: 24, color: 0x7a6a50, size: 1.2, life: 0.6, out: 6, alpha: 0.5 });
				sfx.whoosh(); sfx.thud(1, dist);
			}
			if (e.t <= 0) { e.action = 'recover'; e.t = 0.7; }
			break;
		case 'hurl': { // tears a boulder off its back and lobs it
			const R = e.parts.arms[1];
			turnTo(e, toP, 2.5, dt);
			R.held.visible = e.t > 0.35;
			if (!e.hitDone && e.t <= 0.35) {
				e.hitDone = true;
				R.held.getWorldPosition(_v1);
				const lead = Math.min(0.8, dist / 30), tx = P.pos.x + P.vx * lead, tz = P.pos.z + P.vz * lead, ty = getHeight(tx, tz) + 0.6;
				const hd = Math.hypot(tx - _v1.x, tz - _v1.z), T = Math.max(0.6, hd / 19), g = 20;
				const vel = new THREE.Vector3((tx - _v1.x) / T, (ty - _v1.y + 0.5 * g * T * T) / T, (tz - _v1.z) / T), spd = vel.length();
				fireProjectile(_v1.clone(), vel.divideScalar(spd), spd, 'enemy', e.dmg * 0.9, { r: 0.9, color: 0x6a645a, grav: g, splash: 3.2, rock: true });
				sfx.whoosh(); sfx.thud(1.2, dist);
			}
			if (e.t <= 0) { e.action = 'recover'; e.t = 0.6; }
			break;
		}
		case 'roots': // fists into the ground; lines of root spikes race toward the hero
			if (e.t > 0.5) turnTo(e, toP, 2, dt);
			if (!e.hitDone && e.t <= 0) {
				e.hitDone = true;
				const x0 = pos.x + Math.sin(e.yaw) * 4.5, z0 = pos.z + Math.cos(e.yaw) * 4.5, a = Math.atan2(P.pos.x - x0, P.pos.z - z0), len = Math.min(34, Math.hypot(P.pos.x - x0, P.pos.z - z0) + 8);
				rootLine(x0, z0, a, len, e.dmg * 0.8);
				if (rage) { rootLine(x0, z0, a - 0.35, len, e.dmg * 0.8, 0.1); rootLine(x0, z0, a + 0.35, len, e.dmg * 0.8, 0.1); }
				dust.ring({ x: x0, y: e.y + 0.3, z: z0 }, 2, { count: 30, color: 0x7a6a50, size: 1.4, life: 0.8, out: 6, alpha: 0.6 });
				sfx.rumble(dist); shake = Math.max(shake, 0.4);
				hint('warden-roots', '🌱 Roots burst from the ground in a line — dodge sideways!');
				e.action = 'recover'; e.t = 1.0;
			}
			break;
		case 'recover': if (e.t <= 0) { e.action = null; } break;
		default: {
			if (!e.rage && e.hp < e.maxHp * 0.5) {
				e.rage = true; e.action = 'rage'; e.t = 2.2;
				e.parts.glow.color.setHex(0xff7a3a); e.parts.glow.emissive.setHex(0xff3a0a);
				break;
			}
			turnTo(e, toP, 1.6 * sp, dt);
			const ang = Math.abs(((toP - e.yaw + Math.PI * 3) % TAU) - Math.PI);
			if (dist > 6.5) { mvx = nx * e.T.walk * sp; mvz = nz * e.T.walk * sp; anim = 'walk'; ts = 0.8 * sp; }
			if (e.cd <= 0 && ang < 0.9) {
				const r = Math.random();
				e.hitDone = false;
				if (dist < 9) { if (r < 0.55) { e.action = 'slam'; e.t = 1.5; } else { e.action = 'sweep'; e.t = 1.1; } }
				else if (dist < 32) { if (r < 0.5) { e.action = 'hurl'; e.t = 1.25; } else { e.action = 'roots'; e.t = 1.3; } }
				if (e.action) e.cd = rand(1.4, 2.6) / sp;
			}
		}
	}
	return out();
}
function onWardenDefeated(e) {
	P.warden = true;
	$('bossbar').classList.add('hidden'); $('bossbar').dataset.on = '';
	banner('WARDEN FELLED', 'Grovemaw crumbles back into the forest floor', 5);
	sfx.victory();
	const x = e.root.position.x, z = e.root.position.z;
	spawnGroundWeapon('mossmaul', x + 3, z);
	for (let i = 0; i < 3; i++) dropPickup('potion', e.root.position, 1);
	P.maxHpBonus = (P.maxHpBonus || 0) + 15; P.hp = P.maxHp;
	log("❤️ Grovemaw's heart-stone grants you <b>+15 max health</b>. Its <b>Mossheart Maul</b> lies in the rubble.", '#ff9aa8');
	saveGame(true);
}

// ---- Rotlings: they burrow up, skitter at you and pounce
// ---- Rotling archers: keep their distance, then a slow, obvious draw; the arrowhead glints just before release.
// The arrow is aimed at where you are at that moment (no leading) and flies a real arc, so stepping aside dodges it.
function archerAI(e, dt, dx, dz, dist, mvx, mvz) {
	if (!e.aggro) { e.action = null; return null; }
	const pos = e.root.position, nx = dx / (dist || 1), nz = dz / (dist || 1);
	let face = Math.atan2(dx, dz), anim = 'idle';
	if (e.action === 'draw') {
		e.t -= dt;
		if (e.t < 0.4 && !e.glinted) { e.glinted = true; const h = archerHand(e); particles.emit(h, { count: 10, color: 0xffffff, speed: 1.2, life: 0.35, size: 0.5 }); particles.emit(h, { count: 4, color: 0xfff0a0, speed: 0.2, life: 0.5, size: 1.1 }); }
		if (e.t <= 0) { shootArrow(e, dist); e.action = 'recover'; e.t = 0.55; e.cd = rand(2.0, 3.2) - e.tier * 0.2; e.glinted = false; }
		return { mvx: mvx * 0.2, mvz: mvz * 0.2, face, anim, ts: 1 };
	}
	if (e.action === 'recover') { e.t -= dt; if (e.t <= 0) e.action = null; return { mvx, mvz, face, anim, ts: 1 }; }
	if (dist > 26) { mvx += nx * e.T.run; mvz += nz * e.T.run; anim = 'run'; }
	else if (dist < 9) { mvx -= nx * e.T.walk * 1.3; mvz -= nz * e.T.walk * 1.3; anim = 'walk'; }
	else { if (Math.random() < dt * 0.4) e.strafe *= -1; mvx += -nz * e.strafe * e.T.walk; mvz += nx * e.strafe * e.T.walk; anim = 'walk'; }
	if (e.cd <= 0 && dist < 40 && dist > 3) { e.action = 'draw'; e.drawT = e.t = Math.max(0.8, 1.2 - e.tier * 0.08); }
	return { mvx, mvz, face, anim, ts: 1 };
}
function archerHand(e) {
	const p = e.root.position, s = e.T.scale || 1;
	return new THREE.Vector3(p.x + Math.sin(e.yaw) * 0.55 * s, e.y + 1.05 * s, p.z + Math.cos(e.yaw) * 0.55 * s);
}
function shootArrow(e, dist) {
	const o = archerHand(e), v = 25 + e.tier * 1.5, g = 9;
	const tx = P.pos.x, ty = P.pos.y + 0.9, tz = P.pos.z, hx = tx - o.x, hz = tz - o.z, D = Math.hypot(hx, hz) || 1, dy = ty - o.y;
	// the low ballistic angle that lands on the target; if it's out of reach, the 45° throw
	const disc = v ** 4 - g * (g * D * D + 2 * dy * v * v);
	const th = disc >= 0 ? Math.atan((v * v - Math.sqrt(disc)) / (g * D)) : Math.PI / 4;
	const dir = new THREE.Vector3(hx / D * Math.cos(th), Math.sin(th), hz / D * Math.cos(th));
	fireProjectile(o, dir, v, 'enemy', e.dmg, { r: 0.12, color: 0xe8e0c8, grav: g, arrow: true });
	sfx.twang(o.x, o.z);
}
// ---- Rotling bruisers: heave the spiked club overhead (a long, readable wind-up), then smash the ground in front
function bruiserAI(e, dt, dx, dz, dist, mvx, mvz) {
	if (!e.aggro) { e.action = null; return null; }
	const pos = e.root.position, nx = dx / (dist || 1), nz = dz / (dist || 1), s = e.T.scale || 1;
	let face = Math.atan2(dx, dz), anim = 'idle';
	e.t -= dt;
	if (e.action === 'windup') {
		mvx *= 0.2; mvz *= 0.2;
		if (P.perfectT > 0 && dist < 3.6) triggerFlurry();
		if (e.t < 0.3 && !e.glinted) { // a flash on the raised club: the swing is coming
			e.glinted = true; const top = { x: pos.x - Math.sin(e.yaw) * 0.3 * s, y: e.y + 2.3 * s, z: pos.z - Math.cos(e.yaw) * 0.3 * s };
			particles.emit(top, { count: 12, color: 0xffffff, speed: 1.5, life: 0.35, size: 0.6 }); particles.emit(top, { count: 4, color: 0xffd0a0, speed: 0.2, life: 0.5, size: 1.4 });
		}
		if (e.t <= 0) { e.action = 'slam'; e.t = 0.42; e.hitDone = false; e.glinted = false; }
	} else if (e.action === 'slam') {
		face = null;
		const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
		if (e.t > 0.3) { mvx += fx * 5; mvz += fz * 5; }
		if (!e.hitDone && e.t < 0.3) {
			e.hitDone = true;
			const ix = pos.x + fx * 1.7 * s, iz = pos.z + fz * 1.7 * s, iy = getHeight(ix, iz);
			dust.ring({ x: ix, y: iy + 0.2, z: iz }, 0.6, { count: 26, color: 0x8a7a60, size: 1.1, life: 0.7, out: 7, alpha: 0.6 });
			sfx.thud(1.4, dist); shake = Math.max(shake, Math.max(0, 0.35 - dist / 40));
			if (Math.hypot(P.pos.x - ix, P.pos.z - iz) < 1.9 && Math.abs(P.pos.y - iy) < 1.6) hurtPlayer(e.dmg, ix, iz, 12);
		}
		if (e.t <= 0) { e.action = 'recover'; e.t = 0.85; }
	} else if (e.action === 'recover') {
		face = null; if (e.t <= 0) e.action = null;
	} else {
		if (dist > 2.6) { mvx += nx * e.T.run * (1 + e.tier * 0.05); mvz += nz * e.T.run * (1 + e.tier * 0.05); anim = 'run'; }
		if (dist < 3.6 && e.cd <= 0) { e.action = 'windup'; e.t = Math.max(0.55, 0.85 - e.tier * 0.06); e.cd = rand(1.6, 2.6); sfx.goblin('attack', e.root.position.x, e.root.position.z, e.T.scale || 1); }
	}
	return { mvx, mvz, face, anim, ts: 1 };
}

function ghoulAI(e, dt, dx, dz, dist, mvx, mvz) {
	const pos = e.root.position, nx = dx / (dist || 1), nz = dz / (dist || 1);
	if (e.action === 'burrow' && e.aggro) { e.action = 'emerge'; e.t = 1.4 * (1 - e.emergeK); } // hit or spotted while digging in: climb back out and fight
	if (e.action === 'emerge' || e.action === 'burrow') {
		e.t -= dt;
		e.emergeK = e.action === 'emerge' ? 1 - Math.max(0, e.t) / 1.4 : Math.max(0, e.t / 1.2);
		e.hidden = e.emergeK < 0.45;
		if (Math.random() < dt * 25) dust.emit({ x: pos.x + rand(-0.6, 0.6), y: e.y + 0.1, z: pos.z + rand(-0.6, 0.6) }, { count: 1, color: 0x5a4a32, size: 0.6, life: 0.6, alpha: 0.6, up: 1.5 });
		if (e.t <= 0) {
			if (e.action === 'emerge') { e.emergeK = 1; e.hidden = false; e.action = null; e.cd = rand(0.4, 1.4); sfx.hiss(dist); }
			else { e.dead = true; e.removed = true; removeCharacter(e); if (e.bar) e.bar.remove(); }
		}
		return { mvx: 0, mvz: 0, face: null, anim: 'idle', ts: 1 };
	}
	if (!e.aggro) return null; // the shared wander/return code
	let face = Math.atan2(dx, dz), anim = 'idle', ts = 1;
	e.t -= dt;
	if (e.action === 'windup') {
		mvx *= 0.3; mvz *= 0.3;
		if (e.t <= 0) { e.action = 'leap'; e.t = 0.6; e.lunge = { x: nx, z: nz }; e.vy = 6.5; e.hitDone = false; sfx.hiss(dist); }
	} else if (e.action === 'leap') {
		face = Math.atan2(e.lunge.x, e.lunge.z);
		mvx += e.lunge.x * 10.5; mvz += e.lunge.z * 10.5;
		if (P.perfectT > 0 && dist < 3) triggerFlurry();
		if (!e.hitDone && dist < 1.25 + e.T.radius && Math.abs(P.pos.y - e.y) < 1.6) { e.hitDone = true; hurtPlayer(e.dmg, pos.x, pos.z, 7); }
		if (e.t <= 0 && e.vy === 0) { e.action = 'recover'; e.t = 0.5; }
	} else if (e.action === 'recover') {
		face = null;
		if (e.t <= 0) e.action = null;
	} else {
		if (Math.random() < dt * 0.7) e.strafe *= -1;
		if (dist > 2.4) {
			const weave = dist > 6 ? 0.45 : 0.2;
			mvx += (nx - nz * e.strafe * weave) * e.T.run; mvz += (nz + nx * e.strafe * weave) * e.T.run; anim = 'run';
		} else { mvx += -nz * e.strafe * e.T.walk; mvz += nx * e.strafe * e.T.walk; anim = 'walk'; }
		if (dist < 5.5 && e.cd <= 0 && Math.abs(P.pos.y - e.y) < 2) { e.action = 'windup'; e.t = 0.42; e.cd = rand(1.4, 2.6); if (Math.random() < 0.6) sfx.goblin('attack', e.root.position.x, e.root.position.z, e.T.scale || 1); }
	}
	return { mvx, mvz, face, anim, ts };
}

// ---- Duskwings: circle overhead, screech, then dive
function batAI(e, dt, dx, dz, dist, mvx, mvz) {
	const pos = e.root.position;
	let face = null;
	const steer = (tx, tz, sp) => { const ox = tx - pos.x, oz = tz - pos.z, d = Math.hypot(ox, oz); if (d > 0.3) { mvx += ox / d * Math.min(sp, d * 3); mvz += oz / d * Math.min(sp, d * 3); face = Math.atan2(ox, oz); } };
	e.t -= dt;
	if (!e.aggro) {
		e.ang = (e.ang ?? Math.random() * TAU) + dt * 0.7;
		steer(e.home.x + Math.sin(e.ang) * 7, e.home.z + Math.cos(e.ang) * 7, e.T.walk);
		e.alt = 4.5 + Math.sin(clock * 1.3 + e.parts.seed) * 0.6;
		e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.2 * dt); e.action = null;
	} else if (e.action === 'windup') {
		e.alt = 2.4; face = Math.atan2(dx, dz);
		if (e.t <= 0) { e.action = 'dive'; e.t = 0.85; e.dv = { x: dx / (dist || 1), z: dz / (dist || 1) }; e.hitDone = false; }
	} else if (e.action === 'dive') {
		mvx += e.dv.x * 13; mvz += e.dv.z * 13; face = Math.atan2(e.dv.x, e.dv.z);
		e.alt = Math.max(0.6, P.pos.y + 0.9 - Math.max(0, getHeight(pos.x, pos.z)));
		if (P.perfectT > 0 && dist < 2.5) triggerFlurry();
		if (!e.hitDone && dist < 1.3 && Math.abs(e.y - (P.pos.y + 0.9)) < 1.2) { e.hitDone = true; hurtPlayer(e.dmg, pos.x, pos.z, 4); e.action = 'climb'; e.t = 0.8; }
		if (e.t <= 0) { e.action = 'climb'; e.t = 0.8; }
	} else if (e.action === 'climb') {
		mvx -= dx / (dist || 1) * 5; mvz -= dz / (dist || 1) * 5; e.alt = 4;
		if (e.t <= 0) { e.action = null; e.cd = rand(1.6, 3.2); }
	} else {
		const ang = Math.atan2(-dx, -dz) + e.strafe * 0.6;
		steer(P.pos.x + Math.sin(ang) * 6, P.pos.z + Math.cos(ang) * 6, e.T.run * 0.8);
		face = Math.atan2(dx, dz);
		e.alt = 3.3 + Math.sin(clock * 2.1 + e.parts.seed) * 0.6;
		if (e.cd <= 0 && dist < 11) { e.action = 'windup'; e.t = 0.5; sfx.screech(dist); }
	}
	return { mvx, mvz, face, anim: 'fly', ts: 1 };
}

// ---- Gravemaws: lurk, surface, spit boulders, lash, dive and come up somewhere else
function octoAI(e, dt, dx, dz, dist, mvx, mvz) {
	const pos = e.root.position;
	const out = (face = null) => ({ mvx: 0, mvz: 0, face, anim: 'idle', ts: 1 });
	const splash = (n = 40) => { particles.emit({ x: pos.x, y: 0.3, z: pos.z }, { count: n, color: 0xcfe8ff, speed: 6, up: 6, life: 0.8, size: 0.5, gravity: 14 }); sfx.splash(dist); };
	if (!e.aggro) {
		if (!e.lurk) { e.lurk = true; e.action = null; e.weak = false; if (e.sub < 0.5) splash(20); }
		e.sub = THREE.MathUtils.lerp(e.sub, 1, 1 - Math.exp(-1.5 * dt)); e.hidden = e.sub > 0.6;
		e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.1 * dt);
		if (dist < 80 && Math.random() < dt * 1.2) particles.emit({ x: pos.x + rand(-1, 1), y: 0.05, z: pos.z + rand(-1, 1) }, { count: 1, color: 0xdff4ff, speed: 0.3, up: 0.5, life: 0.6, size: 0.25 });
		return out();
	}
	if (e.lurk) { e.lurk = false; e.action = 'surface'; e.t = 0.9; e.volleys = 0; splash(); }
	const toP = Math.atan2(dx, dz);
	e.t -= dt;
	switch (e.action) {
		case 'surface':
			e.sub = 1 - easeIO(1 - e.t / 0.9); e.hidden = e.sub > 0.6;
			if (e.t <= 0) { e.sub = 0; e.hidden = false; e.action = null; e.cd = 0.5; sfx.hiss(dist); hint('octo', '🐙 A <b>Gravemaw</b>! Swing just as its boulders arrive to knock them back — a direct hit stuns it.'); }
			return out(toP);
		case 'spit':
			if (e.t <= 0) {
				e.parts.snout.getWorldPosition(_v1); _v1.addScaledVector(_v2.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)), 0.8);
				const lead = Math.min(0.5, dist / 40), tx = P.pos.x + P.vx * lead, tz = P.pos.z + P.vz * lead;
				const dir = new THREE.Vector3(tx - _v1.x, P.pos.y + 0.9 - _v1.y, tz - _v1.z).normalize();
				fireProjectile(_v1.clone(), dir, 18 + e.tier * 2, 'enemy', e.dmg, { r: 0.32, color: 0x6a645a, rock: true });
				sfx.spit(dist); e.recoil = 1;
				particles.emit(_v1, { count: 10, color: 0xcfe8ff, speed: 4, life: 0.4, size: 0.4 });
				if (--e.shots > 0) e.t = 0.42; else { e.action = null; e.cd = rand(1.2, 2.0); e.volleys++; }
			}
			return out(toP);
		case 'lash':
			if (e.t <= 0) {
				const fx = pos.x + Math.sin(e.yaw) * 1.7, fz = pos.z + Math.cos(e.yaw) * 1.7;
				addShockwave(fx, Math.max(0, getHeight(fx, fz)) + 0.15, fz, { max: 5.5, speed: 10, owner: 'enemy', dmg: e.dmg * 0.6, color: 0x9fd8ff });
				if (dist < 3.6) hurtPlayer(e.dmg, pos.x, pos.z, 12);
				particles.emit({ x: fx, y: 0.3, z: fz }, { count: 40, color: 0xcfe8ff, speed: 7, up: 7, life: 0.8, size: 0.5, gravity: 14 });
				sfx.splash(dist); sfx.thud(1.3, dist); shake = Math.max(shake, 0.35);
				e.action = 'recover'; e.t = 0.7; e.volleys++;
			}
			return out(e.t > 0.3 ? toP : null);
		case 'recover': if (e.t <= 0) e.action = null; return out();
		case 'stunned':
			e.weak = true;
			if (Math.random() < dt * 6) particles.emit({ x: pos.x, y: e.y + e.model.position.y + 2.1, z: pos.z }, { count: 1, color: 0xffe070, speed: 1.5, life: 0.5, size: 0.4 });
			if (e.t <= 0) { e.weak = false; e.action = 'dive'; e.t = 0.9; splash(20); }
			return out();
		case 'dive':
			e.sub = easeIO(1 - e.t / 0.9); e.hidden = e.sub > 0.6;
			if (e.t <= 0) {
				for (let k = 0; k < 30; k++) { // come up somewhere else nearby in the shallows
					const a = Math.random() * TAU, r = rand(5, 14), x = e.home.x + Math.sin(a) * r, z = e.home.z + Math.cos(a) * r, h = getHeight(x, z);
					if (h > -1.25 && h < -0.5) { pos.x = x; pos.z = z; e.y = h; break; }
				}
				e.action = 'under'; e.t = rand(1.2, 2.2); e.volleys = 0;
			}
			return out();
		case 'under':
			e.sub = 1; e.hidden = true;
			if (Math.random() < dt * 8) particles.emit({ x: pos.x + rand(-0.8, 0.8), y: 0.05, z: pos.z + rand(-0.8, 0.8) }, { count: 1, color: 0xdff4ff, speed: 0.4, up: 0.8, life: 0.5, size: 0.3 });
			if (e.t <= 0) { e.action = 'surface'; e.t = 0.9; splash(); }
			return out();
		default:
			if (e.volleys >= 3) { e.action = 'dive'; e.t = 0.9; return out(); }
			if (e.cd <= 0) {
				if (dist < 4.5) { e.action = 'lash'; e.t = 1.0; sfx.hiss(dist); }
				else if (dist < 36) { e.action = 'spit'; e.t = 0.75; e.shots = e.tier >= 2 ? 3 : 2; }
			}
			return out(toP);
	}
}
function octoDie(e, dt) {
	e.sinkT = (e.sinkT || 0) + dt * 0.9;
	e.parts.eyeMat.emissiveIntensity = Math.max(0, 2.4 - e.deathT * 1.2);
	e.root.rotation.z = Math.min(0.5, e.deathT * 0.3);
	if (Math.random() < dt * 10) particles.emit({ x: e.root.position.x + rand(-1, 1), y: 0.05, z: e.root.position.z + rand(-1, 1) }, { count: 1, color: 0xdff4ff, speed: 0.4, up: 1, life: 0.5, size: 0.35 });
	e.anim.update(dt * 0.4);
	return e.deathT > 3.5;
}

// ---- horses
const horses = [];
const SEAT = { y: 1.38, z: -0.3 };
function spawnHorse(x, z) {
	const c = makeCharacter('horse');
	const h = { ...c, yaw: Math.random() * TAU, speed: 0, home: { x, z }, target: { x, z }, t: 0, vy: 0, onGround: true, rider: false };
	c.root.position.set(x, getHeight(x, z), z);
	const clip = Object.keys(c.anim.actions)[0]; c.anim.play(clip, { ts: 0.3 }); h.clip = clip;
	c.anim.cur.time = Math.random() * 2;
	horses.push(h);
	return h;
}
function mount(h) {
	P.gliding = false; if (P.glider) { P.glider.visible = false; P.gliderOpen = 0; }
	P.mounted = h; h.rider = true; h.speed = 0;
	P.attack.active = false; P.emote = null;
	P.anim.play('sitting', { once: true, fade: 0.2 });
	sfx.neigh(); log('🐎 You mount the horse. <span class="kbd">E</span> to dismount, <span class="kbd">LMB</span> to swing your weapon from the saddle, ride into bandits to trample them!');
}
function dismount() {
	const h = P.mounted; if (!h) return;
	h.rider = false; h.speed = 0; P.mounted = null;
	const sx = Math.cos(h.yaw) * 1.6, sz = -Math.sin(h.yaw) * 1.6;
	const t = { x: h.root.position.x + sx, z: h.root.position.z + sz }; resolveCollision(t, 0.5);
	P.pos.set(t.x, getHeight(t.x, t.z), t.z); P.vy = 0; P.vx = P.vz = 0; P.pivot.rotation.x = 0;
	P.anim.play('idle', { fade: 0.2 });
}
function updateMounted(dt) {
	const h = P.mounted, hp = h.root.position;
	const inp = inputDir();
	const sprint = (keys.ShiftLeft || keys.ShiftRight) && P.stamina > 1;
	let target = 0;
	if (inp.moving) {
		h.yaw = lerpAngle(h.yaw, Math.atan2(inp.x, inp.z), 1 - Math.exp(-4 * dt));
		target = sprint ? 24 : 15;
		if (sprint) { P.stamina -= 8 * dt; P.staminaDelay = 0.6; }
	}
	h.speed += (target - h.speed) * (1 - Math.exp(-(target > h.speed ? 1.8 : 3) * dt));
	const np = moveWithCollision(hp, Math.sin(h.yaw) * h.speed * dt, Math.cos(h.yaw) * h.speed * dt, 0.9);
	if (np.blocked) { h.speed *= 0.5; if (waterWarnT <= 0) { log('🌊 Your horse refuses to swim.'); waterWarnT = 6; } }
	hp.x = np.x; hp.z = np.z;
	h.vy -= 28 * dt; hp.y += h.vy * dt;
	const gh = getHeight(hp.x, hp.z);
	if (hp.y <= gh) { hp.y = gh; h.vy = 0; h.onGround = true; }
	else if (h.onGround && hp.y - gh < 0.8 && h.vy <= 0) hp.y = gh; else h.onGround = false;
	h.root.rotation.y = h.yaw;
	// pitch with terrain
	const ahead = getHeight(hp.x + Math.sin(h.yaw) * 1.5, hp.z + Math.cos(h.yaw) * 1.5), behind = getHeight(hp.x - Math.sin(h.yaw) * 1.5, hp.z - Math.cos(h.yaw) * 1.5);
	h.pivot.rotation.x = THREE.MathUtils.lerp(h.pivot.rotation.x, h.onGround ? -Math.atan2(ahead - behind, 3) : -0.15, 1 - Math.exp(-8 * dt));
	h.anim.cur.setEffectiveTimeScale(Math.max(0.0, h.speed / 13));
	if (h.speed > 1 && Math.random() < h.speed * dt * 0.3) dust.emit({ x: hp.x, y: hp.y + 0.2, z: hp.z }, { count: 2, color: 0x9a8a70, speed: 1.5, life: 0.8, size: 0.9, alpha: 0.5 });
	// rider
	P.yaw = h.yaw; P.root.rotation.y = h.yaw;
	_v1.set(0, SEAT.y, SEAT.z).applyEuler(h.pivot.rotation).applyAxisAngle(THREE.Object3D.DEFAULT_UP, h.yaw);
	P.pos.set(hp.x + _v1.x, hp.y + _v1.y, hp.z + _v1.z);
	P.pivot.rotation.x = h.pivot.rotation.x;
	if (P.anim.name !== 'sitting') P.anim.play('sitting', { once: true });
	P.anim.update(dt);
	// trample
	if (h.speed > 9) for (const e of enemies) {
		if (e.dead || e.hidden || e.ramCd > clock) continue;
		const dx = e.root.position.x - hp.x, dz = e.root.position.z - hp.z, d = Math.hypot(dx, dz);
		if (d < 2.0 + e.T.radius && Math.abs(e.y - hp.y) < 2.5) {
			e.ramCd = clock + 0.8;
			damageEnemy(e, P.damage * 1.2 + h.speed * 1.5, dx / (d || 1), dz / (d || 1), 20, 7);
			shake = 0.35; hitStop = 0.05; sfx.hit(1.2);
			if (e.type === 'boss') h.speed *= 0.2;
		}
	}
	P.hurtT -= dt;
	flashMats(P.mats, P.hurtT > 0 ? 0xff2200 : null);
}
function updateHorses(dt) {
	for (const h of horses) {
		if (h.rider) { h.anim.update(dt); continue; }
		const p = h.root.position, dp = Math.hypot(p.x - P.pos.x, p.z - P.pos.z);
		h.root.visible = dp < 220;
		if (dp > 220) continue;
		h.t -= dt;
		const dx = h.target.x - p.x, dz = h.target.z - p.z, d = Math.hypot(dx, dz);
		if (d < 2 || h.t <= 0) {
			for (let i = 0; i < 6; i++) {
				const tx = h.home.x + rand(-35, 35), tz = h.home.z + rand(-35, 35);
				if (getHeight(tx, tz) > 1.5 && !inZone(tx, tz, 4)) { h.target = { x: tx, z: tz }; break; }
			}
			h.t = rand(8, 20);
		}
		const want = d > 2 ? 1.6 : 0;
		h.speed += (want - h.speed) * (1 - Math.exp(-2 * dt));
		if (d > 0.5) h.yaw = lerpAngle(h.yaw, Math.atan2(dx, dz), 1 - Math.exp(-2 * dt));
		const np = moveWithCollision(p, Math.sin(h.yaw) * h.speed * dt, Math.cos(h.yaw) * h.speed * dt, 0.9);
		p.x = np.x; p.z = np.z; p.y = getHeight(p.x, p.z);
		h.root.rotation.y = h.yaw; h.pivot.rotation.x = 0;
		h.anim.cur.setEffectiveTimeScale(h.speed / 6);
		if (dp < 90) h.anim.update(dt);
	}
}

// ---- birds
const birds = [];
function spawnBirds() {
	const R = rng(99);
	const kinds = ['flamingo', 'parrot', 'stork'];
	for (let i = 0; i < 28; i++) {
		const kind = kinds[i % 3];
		const c = makeCharacter(kind);
		setShadow(c, false);
		let cx = 0, cz = 0;
		for (let k = 0; k < 30; k++) { cx = (R() - 0.5) * 900; cz = (R() - 0.5) * 900; if (kind === 'flamingo' ? getHeight(cx, cz) < 3 : getHeight(cx, cz) > 3) break; }
		const r = 25 + R() * 70;
		let maxH = 0; for (let a = 0; a < TAU; a += 0.5) maxH = Math.max(maxH, getHeight(cx + Math.sin(a) * r, cz + Math.cos(a) * r));
		const b = { ...c, cx, cz, r, alt: Math.max(0, maxH) + 18 + R() * 30, a: R() * TAU, sp: (R() < 0.5 ? -1 : 1) * (8 + R() * 6) };
		c.anim.play(Object.keys(c.anim.actions)[0], { ts: 0.8 + R() * 0.4 });
		c.anim.cur.time = R();
		birds.push(b);
	}
}
function updateBirds(dt) {
	for (const b of birds) {
		b.a += b.sp / b.r * dt;
		const s = Math.sign(b.sp), x = b.cx + Math.sin(b.a) * b.r, z = b.cz + Math.cos(b.a) * b.r;
		b.root.position.set(x, b.alt + Math.sin(clock * 0.4 + b.r) * 4, z);
		b.root.rotation.y = Math.atan2(Math.cos(b.a) * s, -Math.sin(b.a) * s);
		b.pivot.rotation.z = -s * 0.3;
		const d = Math.hypot(x - P.pos.x, z - P.pos.z);
		b.root.visible = d < 400;
		if (d < 250) b.anim.update(dt);
	}
}

// ---- villagers
const npcs = [];
const NAMES = ['Ada', 'Bram', 'Cora', 'Dell', 'Edda', 'Finn', 'Greta', 'Hale', 'Ivo', 'Juna', 'Kael', 'Lio', 'Mira', 'Nils', 'Orla', 'Pim', 'Quin', 'Rhea', 'Sten', 'Tova'];
const ELDERS = { oakvale: 'Elder Maren', riverbend: 'Elder Tobias', stonehollow: 'Elder Ysolde', seawatch: 'Elder Corwin', plateau: 'Keeper Orla' };
const CHATTER = [
	'Rotlings crawled out of the earth and took the old camps… and something huge sleeps in the fortress.',
	'They say the old shrines on the peaks still hold power. Look for the blue beams of light!',
	'Wild horses roam the meadows. Hop on one — you will cross the isle in no time.',
	'Night is dangerous. More bandit patrols roam once the sun goes down.',
	'Drink from our well, friend. It will mend your wounds.',
	'I hid a chest of coins somewhere in the hills years ago… never found it again.',
	'Rotling archers draw slowly. When the arrowhead glints, step sideways: the arrow flies to where you stood.',
	'When a bruiser heaves its club over its head, get out from in front of it!',
	'A long spear keeps a bruiser at arm\'s length.',
	'The Warlord stomps the ground so hard it sends out a ring of fire. Jump over it!',
];
// villagers stand on Quaternius people (hidden): makeFolk() builds a golem on each one's bones
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const ELDER_MODEL = { oakvale: 'woman_witch', riverbend: 'man_king', stonehollow: 'woman_witch', seawatch: 'man_king', plateau: 'woman_adventurer' };
const VILLAGER_MODELS = ['man_farmer', 'man_worker', 'woman_medieval', 'woman_worker', 'woman_adventurer', 'man_farmer', 'woman_medieval'];
const SKIN = new Set(['Skin', 'Eye', 'Eyebrows', 'Moustache']);
function spawnNPC(v, role, x, z) {
	const key = role === 'elder' ? ELDER_MODEL[v.id] || 'man_king' : role === 'merchant' ? 'man_farmer' : pick(VILLAGER_MODELS);
	const c = makeCharacter(key, { uniqueMats: true, scale: role === 'villager' ? 0.94 + Math.random() * 0.1 : 1 });
	makeFolk(c, role); // golemfolk like the hero, each one different
	const n = { ...c, role, village: v, yaw: Math.random() * TAU, target: { x, z }, t: Math.random() * 5, speed: 0,
		name: role === 'elder' ? ELDERS[v.id] : role === 'merchant' ? 'Merchant ' + NAMES[Math.floor(Math.random() * NAMES.length)] : NAMES[Math.floor(Math.random() * NAMES.length)] };
	c.root.position.set(x, getHeight(x, z), z);
	if (role !== 'villager') n.yaw = Math.atan2(v.x - x, v.z - z) + Math.PI;
	c.anim.play('idle'); c.anim.cur.time = Math.random() * 3;
	npcs.push(n);
	return n;
}
function updateNPCs(dt) {
	for (const n of npcs) {
		const p = n.root.position, dp = Math.hypot(p.x - P.pos.x, p.z - P.pos.z);
		n.root.visible = dp < 170;
		if (dp > 170) continue;
		let moving = false;
		if (n.role === 'villager') {
			n.t -= dt;
			const dx = n.target.x - p.x, dz = n.target.z - p.z, d = Math.hypot(dx, dz);
			if (dp < 3.5 && !P.dead) { n.yaw = lerpAngle(n.yaw, Math.atan2(P.pos.x - p.x, P.pos.z - p.z), 1 - Math.exp(-5 * dt)); }
			else if (d > 0.6) {
				moving = true; n.yaw = lerpAngle(n.yaw, Math.atan2(dx, dz), 1 - Math.exp(-5 * dt));
				const np = moveWithCollision(p, Math.sin(n.yaw) * 1.3 * dt, Math.cos(n.yaw) * 1.3 * dt, 0.4);
				p.x = np.x; p.z = np.z;
				if (n.t < -12) n.target = { x: p.x, z: p.z };
			} else if (n.t <= 0) {
				const v = n.village, a = Math.random() * TAU, r = 4 + Math.random() * v.r * 0.45;
				n.target = { x: v.x + Math.sin(a) * r, z: v.z + Math.cos(a) * r }; n.t = rand(3, 9);
			}
		} else if (dp < 9 && !P.dead) n.yaw = lerpAngle(n.yaw, Math.atan2(P.pos.x - p.x, P.pos.z - p.z), 1 - Math.exp(-4 * dt));
		p.y = getHeight(p.x, p.z);
		n.root.rotation.y = n.yaw;
		if (n.wob && dp < 55) { n.bobPh += dt * (moving ? 4.2 : 2.2); n.wob.position.y = -0.06 + Math.sin(n.bobPh) * 0.03; n.wob.rotation.z = Math.sin(n.bobPh * 0.7) * 0.03; }
		n.anim.play(moving ? 'walk' : 'idle', { fade: 0.3 });
		tickAnim(n, dt, dp);
	}
}
function tickAnim(c, dt, d) {
	if (c.root.visible && !c.root.matrixWorldAutoUpdate) c.root.matrixWorldNeedsUpdate = true; // its world matrix went stale while hidden: refresh it even if it hasn't moved
	c.root.matrixWorldAutoUpdate = c.root.visible;
	if (!c.root.visible) { c.animAcc = Math.min(c.animAcc + dt, 1); return; }
	if (d < 55) { c.anim.update(dt + c.animAcc); c.animAcc = 0; }
	else { c.animAcc += dt; if (c.animAcc > (d < 120 ? 0.1 : 0.25)) { c.anim.update(c.animAcc); c.animAcc = 0; } }
	setShadow(c, d < 32);
}

// ============================================================== enemies
const enemies = [];
const ETYPES = {
	// camp Rotlings: archers with a slow, readable draw, and bruisers with a huge spiked club
	archer: { proc: 'rotling', weapon: 'bow', hp: 44, dmg: 10, walk: 2.3, run: 5.8, aggro: 32, xp: 22, gold: [4, 10], name: 'Rotling Archer', radius: 0.45, height: 1.3, wdrop: 0.22, ai: archerAI },
	bruiser: { proc: 'rotling', weapon: 'club', scale: 1.55, hp: 95, dmg: 15, walk: 2.1, run: 5.4, aggro: 24, xp: 30, gold: [6, 14], name: 'Rotling Bruiser', radius: 0.65, height: 1.9, wdrop: 0.35, ai: bruiserAI },
	// colossi are biome-coloured Grovemaws that sleep as hills; Warlord Vex is an ember-scorched one in the fortress
	colossus: { proc: 'warden', hp: 900, dmg: 16, walk: 1.9, run: 3.2, aggro: 24, xp: 450, gold: [140, 200], name: 'Colossus', radius: 2.7, height: 7.5, heavy: true, armor: 0.55, weakMul: 2.5, wdrop: 0, ai: wardenAI, aiIdle: true, crumble: true,
		init: (e) => { e.dormant = true; e.emergeK = 0; e.hidden = true; } },
	boss: { proc: 'warden', pal: 'ember', hp: 3800, dmg: 30, walk: 2.1, run: 3.6, aggro: 30, xp: 900, gold: [400, 400], name: 'Warlord Vex', radius: 2.7, height: 7.5, heavy: true, boss: true, armor: 0.5, weakMul: 2.6, ai: wardenAI, aiIdle: true, crumble: true,
		init: (e) => { e.dormant = true; e.emergeK = 0; e.hidden = true; } },
	// original procedural monsters (js/creatures.js); ai() runs their behaviour, init() sets their starting state
	ghoul: { proc: 'rotling', hp: 34, dmg: 7, walk: 2.4, run: 6.6, aggro: 22, xp: 14, gold: [1, 5], name: 'Rotling', radius: 0.4, height: 1.2, wdrop: 0.06, ai: ghoulAI,
		init: (e, o) => { if (o.burrow) { e.action = 'emerge'; e.t = 1.4; e.emergeK = 0; e.hidden = true; } } },
	bat: { proc: 'duskwing', hp: 16, dmg: 6, walk: 4, run: 8, aggro: 20, xp: 10, gold: [0, 3], name: 'Duskwing', radius: 0.4, height: 0.7, wdrop: 0, fly: true, ai: batAI, aiIdle: true,
		init: (e) => { e.alt = 4; e.y += 4; } },
	octo: { proc: 'gravemaw', hp: 170, dmg: 11, walk: 0, run: 0, aggro: 26, xp: 100, gold: [18, 40], name: 'Gravemaw', radius: 1.05, height: 2.0, heavy: true, armor: 1, weakMul: 2, wdrop: 0.4, ai: octoAI, aiIdle: true, die: octoDie,
		init: (e) => { e.sub = 1; e.lurk = true; e.hidden = true; } },
	warden: { proc: 'warden', hp: 3200, dmg: 26, walk: 1.9, run: 3.2, aggro: 24, xp: 1200, gold: [300, 400], name: 'Grovemaw', radius: 2.7, height: 7.5, heavy: true, boss: true, armor: 0.55, weakMul: 2.5, wdrop: 0, ai: wardenAI, aiIdle: true, crumble: true,
		init: (e) => { e.dormant = true; e.emergeK = 0; e.hidden = true; } },
};
function spawnEnemy(type, x, z, opts = {}) {
	const T = ETYPES[type], tier = opts.tier || 0;
	const c = CREATURES[T.proc](scene, { tier, scale: T.scale, pal: type === 'colossus' ? opts.variant : T.pal, ...opts, weapon: undefined });
	const hpMul = type === 'boss' || T.boss ? 1 : 1 + tier * 0.45, dmgMul = type === 'boss' || T.boss ? 1 : 1 + tier * 0.3;
	const e = {
		...c, type, T, tier, hp: Math.round(T.hp * hpMul), maxHp: Math.round(T.hp * hpMul), dmg: T.dmg * dmgMul,
		level: type === 'boss' ? 15 : 1 + tier * 2 + Math.floor(Math.random() * 2),
		home: { x, z }, camp: opts.camp || null, patrol: !!opts.patrol, aggro: false, state: 'idle',
		kx: 0, kz: 0, vy: 0, y: getHeight(x, z), yaw: Math.random() * TAU, t: 0, cd: rand(1, 3), action: null,
		wander: { x, z }, wanderT: rand(1, 6), flash: 0, stagger: 0, dead: false, deathT: 0, ramCd: 0, strafe: Math.random() < 0.5 ? 1 : -1,
		bar: null, summoned: 0, variant: opts.variant,
	};
	if (type === 'colossus') { e.name = COLOSSI[opts.variant].name; }
	c.root.position.set(x, e.y, z);
	if (c.proc) { c.anim.e = e; if (T.init) T.init(e, opts); }
	else for (const m of c.mats) rim(m, 0.8);
	c.anim.play('idle'); c.anim.cur.time = Math.random() * 2;
	if (T.proc === 'rotling') { // archers carry bows and bruisers spiked clubs; plain Rotlings may carry anything, or nothing
		const held = opts.held !== undefined ? opts.held : T.weapon === 'bow' ? 'rotbow' : T.weapon === 'club' ? 'spikedclub'
			: Math.random() < 0.2 ? 'spikedclub' : Math.random() < 0.3 ? randomWeaponFor(Math.min(2, tier), biomeAt(x, z).biome.id) : null;
		if (held) armRotling(e, held);
	}
	if (opts.camp) opts.camp.enemies.push(e);
	enemies.push(e);
	return e;
}

// ---- what a Rotling holds. Any weapon in the game can be held: it shows in the goblin's fist, sets how it fights
// (a bow makes it an archer; clubs, axes and greatswords are heaved overhead, swords swept, spears thrust), wears
// out as it lands hits, and falls to the ground when the goblin dies. Unarmed goblins go and pick weapons up.
function heldStyle(id) { const k = WEAPONS[id].kind; return k === 'bow' ? 'bow' : k === 'sword' ? 'swing' : k === 'spear' ? 'thrust' : 'slam'; }
function armRotling(e, id, dur) {
	if (!id) { rotlingHold(e, null); e.held = null; e.ai = null; return; }
	const style = heldStyle(id);
	rotlingHold(e, style, style === 'bow' ? null : weaponMesh(id));
	e.held = { id, dur: dur ?? WEAPONS[id].dur, style };
	e.ai = style === 'bow' ? archerAI : meleeAI;
}
function dropHeld(e) {
	if (!e.held) return;
	const p = e.root.position;
	spawnGroundWeapon(e.held.id, p.x + Math.sin(e.yaw + 1.2) * 0.8, p.z + Math.cos(e.yaw + 1.2) * 0.8, e.held.dur, 180);
	armRotling(e, null);
}
function wearHeld(e) { // a landed hit wears the weapon; when it breaks the goblin is left bare-handed
	if (!e.held || e.type === 'bruiser' || e.held.style === 'bow') return;
	if (--e.held.dur > 0) return;
	const p = e.root.position;
	particles.emit({ x: p.x, y: e.y + 1, z: p.z }, { count: 16, color: 0xcfc6b0, speed: 4, life: 0.5, size: 0.3, gravity: 10 });
	sfx.thud(0.6, Math.hypot(p.x - P.pos.x, p.z - P.pos.z));
	armRotling(e, null);
}
// an unarmed Rotling that spots a weapon on the ground runs over, crouches and grabs it
function seekWeapon(e, dt) {
	if (e.held || e.dead || e.hidden || e.T.proc !== 'rotling' || e.frozenT > 0 || e.stagger > 0) return null;
	if (e.action && e.action !== 'pickup') return null;
	const pos = e.root.position;
	if (e.seek && (!groundWeapons.includes(e.seek) || e.seek.claim !== e)) { e.seek = null; if (e.action === 'pickup') e.action = null; }
	if (!e.seek && (e.seekCd = (e.seekCd ?? Math.random()) - dt) <= 0) {
		e.seekCd = 0.6;
		let best = null, bd = 14;
		for (const gw of groundWeapons) {
			if (WEAPONS[gw.id].kind === 'shield') continue; // goblins don't bother with shields
			if (gw.claim && gw.claim !== e && !gw.claim.dead && gw.claim.seek === gw) continue;
			const d = Math.hypot(gw.x - pos.x, gw.z - pos.z); if (d < bd) { bd = d; best = gw; }
		}
		if (best) { e.seek = best; best.claim = e; }
	}
	const gw = e.seek; if (!gw) return null;
	const wx = gw.x - pos.x, wz = gw.z - pos.z, wd = Math.hypot(wx, wz);
	if (e.action === 'pickup') {
		if ((e.t -= dt) <= 0) {
			e.action = null; e.seek = null;
			const i = groundWeapons.indexOf(gw);
			if (i >= 0) { groundWeapons.splice(i, 1); scene.remove(gw.mesh); armRotling(e, gw.id, gw.dur); e.cd = Math.max(e.cd, 0.6); sfx.hiss(Math.hypot(pos.x - P.pos.x, pos.z - P.pos.z)); }
		}
		return { mvx: e.kx, mvz: e.kz, face: Math.atan2(wx, wz), anim: 'idle', ts: 1 };
	}
	if (wd < 0.8) { e.action = 'pickup'; e.t = 0.55; return { mvx: e.kx, mvz: e.kz, face: Math.atan2(wx, wz), anim: 'idle', ts: 1 }; }
	const sp = e.aggro ? e.T.run : e.T.walk * 1.4;
	return { mvx: e.kx + wx / wd * sp, mvz: e.kz + wz / wd * sp, face: Math.atan2(wx, wz), anim: e.aggro ? 'run' : 'walk', ts: 1 };
}
// a Rotling with a picked-up melee weapon: close in, wind up, strike; reach, timing and the shape of the blow
// come from the weapon (overhead slams hit the ground in front, sword sweeps an arc, spears a long narrow line)
const STRIKE = {
	slam: { range: 3.4, wind: 0.8, swing: 0.42, hitAt: 0.3, rec: 0.85, lunge: 5, reach: 1.6, r: 1.8, knock: 12 },
	swing: { range: 2.8, wind: 0.5, swing: 0.32, hitAt: 0.2, rec: 0.6, lunge: 4, reach: 0.9, r: 1.5, knock: 8 },
	thrust: { range: 3.8, wind: 0.5, swing: 0.3, hitAt: 0.18, rec: 0.6, lunge: 9, reach: 1.9, r: 1.0, knock: 9 },
};
function meleeAI(e, dt, dx, dz, dist, mvx, mvz) {
	if (!e.held || e.held.style === 'bow' || e.action === 'emerge' || e.action === 'burrow') return ghoulAI(e, dt, dx, dz, dist, mvx, mvz); // digging in or out is the same with or without a weapon
	if (e.held.style === 'slam' && e.type === 'bruiser') return bruiserAI(e, dt, dx, dz, dist, mvx, mvz);
	if (!e.aggro) { if (e.action !== 'pickup') e.action = null; return null; }
	const pos = e.root.position, nx = dx / (dist || 1), nz = dz / (dist || 1), s = e.T.scale || 1, S = STRIKE[e.held.style], W = WEAPONS[e.held.id];
	let face = Math.atan2(dx, dz), anim = 'idle';
	e.t -= dt;
	if (e.action === 'windup') {
		mvx *= 0.25; mvz *= 0.25;
		if (P.perfectT > 0 && dist < S.range) triggerFlurry();
		if (e.t < 0.25 && !e.glinted) { e.glinted = true; const h = { x: pos.x + Math.sin(e.yaw) * 0.6 * s, y: e.y + 1.2 * s, z: pos.z + Math.cos(e.yaw) * 0.6 * s }; particles.emit(h, { count: 10, color: 0xffffff, speed: 1.3, life: 0.3, size: 0.5 }); }
		if (e.t <= 0) { e.action = 'slam'; e.t = S.swing; e.hitDone = false; e.glinted = false; }
	} else if (e.action === 'slam') {
		face = null;
		const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
		if (e.t > S.hitAt) { mvx += fx * S.lunge; mvz += fz * S.lunge; }
		if (!e.hitDone && e.t < S.hitAt) {
			e.hitDone = true;
			const ix = pos.x + fx * S.reach * s, iz = pos.z + fz * S.reach * s, iy = getHeight(ix, iz);
			if (e.held.style === 'slam') { dust.ring({ x: ix, y: iy + 0.2, z: iz }, 0.5, { count: 18, color: 0x8a7a60, size: 0.9, life: 0.6, out: 6, alpha: 0.6 }); sfx.thud(1.1, dist); }
			else sfx.whoosh();
			// slams and thrusts hit a spot in front; a sweep hits anything in a wide arc ahead
			const px = P.pos.x - pos.x, pz = P.pos.z - pos.z, pd = Math.hypot(px, pz) || 1, ahead = (px * fx + pz * fz) / pd;
			const hit = e.held.style === 'swing' ? pd < (S.reach + S.r) * s && ahead > -0.1 : Math.hypot(P.pos.x - ix, P.pos.z - iz) < S.r * s;
			if (hit && Math.abs(P.pos.y - iy) < 1.6) { hurtPlayer(Math.round(e.dmg * THREE.MathUtils.clamp(W.mult / 1.5, 0.8, 2.2)), pos.x, pos.z, S.knock); wearHeld(e); }
		}
		if (e.t <= 0) { e.action = 'recover'; e.t = S.rec; }
	} else if (e.action === 'recover') {
		face = null; if (e.t <= 0) e.action = null;
	} else {
		if (Math.random() < dt * 0.6) e.strafe *= -1;
		if (dist > S.range * 0.8 * s) { const weave = dist > 6 ? 0.35 : 0.1; mvx += (nx - nz * e.strafe * weave) * e.T.run; mvz += (nz + nx * e.strafe * weave) * e.T.run; anim = 'run'; }
		else { mvx += -nz * e.strafe * e.T.walk * 0.6; mvz += nx * e.strafe * e.T.walk * 0.6; anim = 'walk'; }
		if (dist < S.range * s && e.cd <= 0 && Math.abs(P.pos.y - e.y) < 2) { e.action = 'windup'; e.t = Math.max(0.35, S.wind / W.speed - e.tier * 0.04); e.cd = rand(1.5, 2.6) / W.speed; if (Math.random() < 0.6) sfx.goblin('attack', e.root.position.x, e.root.position.z, e.T.scale || 1); }
	}
	return { mvx, mvz, face, anim, ts: 1 };
}

function aggro(e) {
	if (e.aggro || e.dead || P.dead) return;
	e.aggro = true; e.state = 'fight';
	if (e.T.proc === 'rotling' && !e.hidden) setTimeout(() => sfx.goblin('spot', e.root.position.x, e.root.position.z, e.T.scale || 1), Math.random() * 250);
	if (e.type === 'boss') $('bossbar').classList.remove('hidden');
	if (e.camp) for (const o of e.camp.enemies) if (!o.aggro && !o.dead && Math.hypot(o.root.position.x - e.root.position.x, o.root.position.z - e.root.position.z) < 35) { o.aggro = true; o.state = 'fight'; o.cd = rand(0.5, 2); }
}

function damageEnemy(e, dmg, dx, dz, knock, up = 0) {
	if (e.dead) return;
	if (e.hidden) return;
	if (e.T.armor !== undefined) {
		if (e.weak) { dmg *= e.T.weakMul; particles.emit({ x: e.root.position.x, y: e.y + e.T.height * 0.8, z: e.root.position.z }, { count: 26, color: 0xffd050, speed: 8, life: 0.5, size: 0.6 }); }
		else {
			dmg *= e.T.armor;
			if (e.T.proc === 'warden') hint('warden-armor', '🪨 This giant\'s stone hide turns your blows. Bait a <b>slam</b>: while its fists are stuck in the ground its heart-stone blazes — strike then!');
		}
	}
	const crit = Math.random() < 0.12;
	dmg = Math.round(dmg * (crit ? 1.8 : 1) * (0.9 + Math.random() * 0.2));
	e.hp -= dmg; e.flash = 0.12;
	const isBoss = e.type === 'boss' || e.T.heavy;
	e.kx += dx * knock * (isBoss ? 0.12 : 1); e.kz += dz * knock * (isBoss ? 0.12 : 1);
	if (up && !isBoss) e.vy = up;
	if (!isBoss && (knock >= 10 || dmg > e.maxHp * 0.2)) { e.stagger = 0.4; if (e.action === 'windup' || e.action === 'aim') e.action = null; }
	const hp = { x: e.root.position.x, y: e.y + e.T.height * 0.6, z: e.root.position.z };
	ftext.add({ x: hp.x, y: hp.y + e.T.height * 0.5, z: hp.z }, dmg + (crit ? '!' : ''), crit ? 'crit' : 'dmg');
	particles.emit(hp, { count: crit ? 26 : 14, color: crit ? 0xffd23f : 0xffaa44, speed: 7, life: 0.35, size: 0.35, gravity: 10 });
	if (crit) sfx.crit();
	if (e.T.proc === 'rotling' && e.hp > 0 && clock - (e.yelpT || -9) > 0.35) { e.yelpT = clock; sfx.goblin('hurt', e.root.position.x, e.root.position.z, e.T.scale || 1); }
	aggro(e);
	if (e.hp <= 0) killEnemy(e);
}

function killEnemy(e) {
	e.dead = true; e.deathT = 0; e.hp = 0; e.action = null;
	P.kills++;
	const d = Math.hypot(e.root.position.x - P.pos.x, e.root.position.z - P.pos.z);
	sfx.enemyDie(d); sfx.lastKill = sfx.ctx ? sfx.ctx.currentTime : 0;
	if (e.T.proc === 'rotling') sfx.goblin('die', e.root.position.x, e.root.position.z, e.T.scale || 1);
	gainXP(Math.round(e.T.xp * (1 + e.tier * 0.4)));
	const g = Math.round(rand(e.T.gold[0], e.T.gold[1]) * (1 + e.tier * 0.3));
	const coins = Math.min(12, Math.ceil(g / 4));
	for (let i = 0; i < coins; i++) dropPickup('gold', e.root.position, Math.ceil(g / coins));
	if (Math.random() < 0.1 || e.type === 'boss') dropPickup('potion', e.root.position, 1);
	if (e.held && e.held.style === 'bow') { const n = 3 + Math.floor(Math.random() * 4); P.arrows += n; updateGearUI(); ftext.add({ x: e.root.position.x, y: e.y + 2.1, z: e.root.position.z }, `+${n} arrows`, 'heal', 0.8); }
	if (Math.random() < (e.type === 'bruiser' ? 0.6 : 0.3)) { addItem('meat', 1); ftext.add({ x: e.root.position.x, y: e.y + 2.5, z: e.root.position.z }, '+1 Raw Meat', 'heal', 0.8); }
	// a Rotling drops whatever it was holding; anything else may drop a weapon by chance
	const wasHolding = !!e.held; dropHeld(e);
	const wChance = e.type === 'boss' ? 1 : wasHolding ? 0 : e.T.wdrop ?? 0.22;
	if (Math.random() < wChance) {
		const id = e.type === 'boss' ? 'warblade' : e.type === 'bruiser' && Math.random() < 0.5 ? 'cleaver' : e.type === 'archer' && Math.random() < 0.4 ? 'spear' : randomWeaponFor(Math.min(2, e.tier), biomeAt(e.root.position.x, e.root.position.z).biome.id);
		spawnGroundWeapon(id, e.root.position.x + rand(-1, 1), e.root.position.z + rand(-1, 1), undefined, 180);
	}
	particles.emit({ x: e.root.position.x, y: e.y + 1, z: e.root.position.z }, { count: 30, color: e.type === 'bruiser' ? 0xff5a00 : 0xff3322, speed: 5, life: 0.8, size: 0.5, up: 2 });
	if (e.bar) { e.bar.remove(); e.bar = null; }
	if (e.camp) checkCamp(e.camp);
	if (e.type === 'boss') onBossDefeated();
	if (e.type === 'colossus') onColossusDefeated(e);
	if (e.type === 'warden') onWardenDefeated(e);
}

function updateEnemy(e, dt) {
	const pos = e.root.position;
	const dx = P.pos.x - pos.x, dz = P.pos.z - pos.z, dist = Math.hypot(dx, dz);
	if (e.T.proc === 'rotling' && !e.dead && !e.aggro && !e.hidden && dist < 32 && (e.chatT = (e.chatT ?? rand(2, 9)) - dt) <= 0) { e.chatT = rand(4, 12); sfx.goblin('chatter', pos.x, pos.z, e.T.scale || 1); } // unaware Rotlings jabber among themselves
	if (e.dead) {
		e.deathT += dt;
		if (e.T.crumble) {
			if (!e.debris) { e.debris = startCrumble(e, scene); sfx.rumble(dist); shake = Math.max(shake, 0.6); dust.ring({ x: pos.x, y: e.y + 0.5, z: pos.z }, 4, { count: 80, color: 0x7a6a50, size: 2.2, life: 1.6, out: 10, alpha: 0.7 }); }
			updateCrumble(e.debris, dt, e.deathT, getHeight);
			if (e.deathT > 6.5) { for (const d of e.debris) scene.remove(d.m); removeCharacter(e); e.removed = true; }
			return;
		}
		if (e.T.die) { if (e.T.die(e, dt)) { removeCharacter(e); e.removed = true; } return; }
		if (e.T.fly) { e.y = Math.max(getHeight(pos.x, pos.z), e.y - dt * 9); pos.y = e.y; }
		const k = Math.min(1, e.deathT / 0.55);
		e.pivot.rotation.x = -k * k * Math.PI / 2 * 0.95;
		if (e.deathT > 2.2) pos.y -= dt * 0.7;
		if (e.deathT < 0.3) e.anim.update(dt);
		if (e.deathT > 4) { removeCharacter(e); e.removed = true; }
		return;
	}
	e.root.visible = dist < (e.T.proc === 'warden' ? 170 : 110);
	e.cd -= dt; e.stagger -= dt; e.flash -= dt;
	updateElements(e, dt); if (e.dead) return;
	flashMats(e.mats, e.flash > 0 ? 0xffffff : e.frozenT > 0 ? 0x55bbff : e.action === 'windup' && !e.held ? 0xff2200 : null); // armed Rotlings warn with a glint instead

	// physics
	const kd = Math.exp(-6 * dt); e.kx *= kd; e.kz *= kd;
	let mvx = e.kx, mvz = e.kz, face = null, anim = 'idle', ts = 1;
	if (!e.aggro && !P.dead && !P.mounted && dist < e.T.aggro * (isNight ? 0.85 : 1)) aggro(e);
	else if (!e.aggro && !P.dead && P.mounted && dist < e.T.aggro * 0.7) aggro(e);
	const leash = e.patrol ? 110 : e.type === 'boss' ? 60 : 65;
	if (e.aggro && (P.dead || dist > 75 || Math.hypot(pos.x - e.home.x, pos.z - e.home.z) > leash || inSafeVillage(P.pos))) {
		e.aggro = false; e.state = 'return'; if (e.action !== 'emerge' && e.action !== 'burrow') e.action = null;
		if (e.type === 'boss') $('bossbar').classList.add('hidden');
	}

	if (e.type === 'ghoul' && e.action !== 'emerge' && e.action !== 'burrow' && (e.emergeK ?? 1) < 1) { e.action = 'emerge'; e.t = 1.4 * (1 - e.emergeK); } // never stuck half-buried, invisible and unhittable
	let custom = seekWeapon(e, dt);
	const ai = e.ai || e.T.ai;
	if (!custom && ai && (e.aggro || e.T.aiIdle || e.action === 'emerge' || e.action === 'burrow')) {
		if (e.frozenT > 0 || (e.stagger > 0 && !e.T.heavy && !e.T.fly)) custom = { mvx, mvz, face: null, anim: 'idle', ts: 1 };
		else custom = ai(e, dt, dx, dz, dist, mvx, mvz);
	}
	if (custom) ({ mvx, mvz, face, anim, ts } = custom);
	else if (e.aggro && e.stagger > 0) { anim = 'idle'; }
	else if (e.aggro) {
		const nx = dx / (dist || 1), nz = dz / (dist || 1);
		face = Math.atan2(dx, dz);
		if (dist > 2.4) { mvx += nx * e.T.run; mvz += nz * e.T.run; anim = 'run'; }
	} else {
		// idle / wandering / returning
		e.pivot.rotation.x = THREE.MathUtils.lerp(e.pivot.rotation.x, 0, 1 - Math.exp(-8 * dt));
		const tgt = e.state === 'return' ? e.home : e.wander;
		const wx = tgt.x - pos.x, wz = tgt.z - pos.z, wd = Math.hypot(wx, wz);
		if (e.state === 'return') { e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.2 * dt); if (wd < 3) e.state = 'idle'; }
		if (wd > 1.2) { const sp = e.state === 'return' ? e.T.run * 0.8 : e.T.walk; mvx += wx / wd * sp; mvz += wz / wd * sp; face = Math.atan2(wx, wz); anim = e.state === 'return' ? 'run' : 'walk'; }
		else if ((e.wanderT -= dt) <= 0) {
			const r = e.patrol ? 50 : e.type === 'boss' ? 6 : 11, a = Math.random() * TAU;
			e.wander = { x: e.home.x + Math.sin(a) * r * Math.random(), z: e.home.z + Math.cos(a) * r * Math.random() };
			e.wanderT = rand(3, 9);
		}
	}

	// apply movement
	const ox = pos.x, oz = pos.z, oyaw = e.yaw;
	if (mvx || mvz) {
		const np = moveWithCollision(pos, mvx * dt, mvz * dt, e.T.radius);
		if (!np.blocked) { pos.x = np.x; pos.z = np.z; }
	}
	const gh = getHeight(pos.x, pos.z);
	if (e.T.fly) { e.vy = 0; e.y = THREE.MathUtils.lerp(e.y, Math.max(gh, 0) + (e.alt ?? 3), 1 - Math.exp(-(e.action === 'dive' ? 7 : 2.5) * dt)); }
	else { e.vy -= 28 * dt; e.y += e.vy * dt; if (e.y <= gh) { e.y = gh; e.vy = 0; } }
	pos.y = e.y;
	if (face !== null) e.yaw = lerpAngle(e.yaw, face, 1 - Math.exp(-10 * dt));
	e.root.rotation.y = e.yaw;
	if (e.proc && dt > 0) { // how it really moved this frame, in its own frame, so its body can match it
		const vx = (pos.x - ox) / dt, vz = (pos.z - oz) / dt, sy = Math.sin(e.yaw), cy = Math.cos(e.yaw);
		e.mv = { f: vx * sy + vz * cy, s: vx * cy - vz * sy, sp: Math.hypot(vx, vz) };
		let dy = e.yaw - oyaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.turn = dy / dt;
	}
	e.anim.play(anim, { ts, fade: 0.2 });
	tickAnim(e, dt, dist);
}

function inSafeVillage(p) { for (const v of VILLAGES) if (Math.hypot(p.x - v.x, p.z - v.z) < v.r * 0.7) return true; return false; }

// ---- boss
function onBossDefeated() {
	bossDefeated = true;
	$('bossbar').classList.add('hidden');
	banner('VICTORY', 'Warlord Vex has fallen — Emberfall Isle is free!', 7);
	sfx.victory();
	FORTRESS.bannerMat.color.setHex(0x3d7ac9); FORTRESS.bannerMat.emissive.setHex(0x000000);
	for (const e of enemies) if (!e.dead && e.camp === fortressCamp) killEnemy(e);
	setTimeout(() => P.dead || P.anim.play('dance'), 600);
	P.emote = 'dance';
	saveGame(true);
}

// ---- camps
const fortressCamp = { id: 'fort', name: FORTRESS.name, enemies: [], cleared: false, isFort: true };
function populateCamps(clearedIds) {
	for (const c of CAMPS) {
		c.enemies = [];
		if (clearedIds.includes(c.id)) { c.cleared = true; c.bannerMat.color.setHex(0x3d7ac9); continue; }
		c.cleared = false;
		const ng = 2 + Math.floor(c.tier / 2) + (c.tier >= 2 ? 1 : 0), nb = 2 + Math.floor((c.tier + 1) / 2);
		for (let i = 0; i < ng + nb; i++) {
			const a = Math.random() * TAU, r = 4 + Math.random() * 12;
			spawnEnemy(i < ng ? 'archer' : 'bruiser', c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, { tier: c.tier, camp: c });
		}
	}
	if (!bossDefeated) {
		const f = FORTRESS, ga = Math.atan2(-f.x, -f.z), ta = ga + Math.PI;
		boss = spawnEnemy('boss', f.x + Math.sin(ta) * 22, f.z + Math.cos(ta) * 22, { tier: 3, camp: fortressCamp });
		boss.yaw = ga;
		for (let i = 0; i < 6; i++) {
			const a = ga + (i - 2.5) * 0.35, r = 14 + (i % 2) * 8;
			spawnEnemy(i % 2 ? 'bruiser' : 'archer', f.x + Math.sin(a) * r, f.z + Math.cos(a) * r, { tier: 3, camp: fortressCamp });
		}
	} else { FORTRESS.bannerMat.color.setHex(0x3d7ac9); FORTRESS.bannerMat.emissive.setHex(0); }
}
function checkCamp(c) {
	if (c.cleared || c.isFort) return;
	if (c.enemies.every(e => e.dead)) {
		c.cleared = true;
		c.bannerMat.color.setHex(0x3d7ac9);
		banner('CAMP LIBERATED', c.name, 3.5);
		gainXP(120 + c.tier * 60);
		P.gold += 50 + c.tier * 25; sfx.chest();
		log(`🏳️ <b>${c.name}</b> is free! +${50 + c.tier * 25} gold. Report to any village elder for a reward.`, '#9fe39f');
		saveGame(true);
	}
}

// ---- patrols
function updatePatrols(dt) {
	if (TUT.on) return;
	patrolTimer -= dt;
	for (const e of enemies) {
		if (!e.patrol || e.dead || e.aggro) continue;
		const d = Math.hypot(e.root.position.x - P.pos.x, e.root.position.z - P.pos.z);
		if (d > 280 || (!isNight && e.type === 'bat' && d > 40)) { e.dead = true; e.removed = true; removeCharacter(e); if (e.bar) e.bar.remove(); }
		else if (!isNight && e.type === 'ghoul' && !e.action) { e.action = 'burrow'; e.t = 1.2; } // daylight: back into the ground
	}
	if (patrolTimer > 0) return;
	patrolTimer = 22;
	const roaming = enemies.filter(e => e.patrol && !e.dead).length;
	if (roaming >= (isNight ? 9 : 4)) return;
	const roll = Math.random(), kind = isNight && roll < 0.45 ? 'ghoul' : isNight && roll < 0.7 ? 'bat' : 'bandit';
	for (let tries = 0; tries < 20; tries++) {
		const a = Math.random() * TAU, r = kind === 'ghoul' ? rand(30, 55) : rand(90, 150), x = P.pos.x + Math.sin(a) * r, z = P.pos.z + Math.cos(a) * r;
		if (getHeight(x, z) < 2 || inZone(x, z, 40) || inPlateau(x, z, 30) || Math.abs(x) > HALF - 60 || Math.abs(z) > HALF - 60) continue;
		const tier = Math.min(3, Math.floor(Math.hypot(x - VILLAGES[0].x, z - VILLAGES[0].z) / 140));
		if (kind === 'ghoul') { for (let i = 0; i < 4; i++) spawnEnemy('ghoul', x + rand(-5, 5), z + rand(-5, 5), { tier, patrol: true, burrow: true }); }
		else if (kind === 'bat') { for (let i = 0; i < 4; i++) spawnEnemy('bat', x + rand(-3, 3), z + rand(-3, 3), { tier, patrol: true }); }
		else { const n = isNight ? 3 : 2; for (let i = 0; i < n; i++) spawnEnemy(i === 0 ? 'bruiser' : Math.random() < 0.6 ? 'archer' : 'bruiser', x + rand(-4, 4), z + rand(-4, 4), { tier, patrol: true }); }
		break;
	}
}

// ============================================================== projectiles, shockwaves, pickups
const projectiles = [];
const projGeo = new THREE.SphereGeometry(1, 12, 8);
const rockProjGeo = new THREE.DodecahedronGeometry(1, 0), rockProjMat = new THREE.MeshStandardMaterial({ color: 0x6a645a, roughness: 0.95, flatShading: true });
const projMats = {};
// an arrow: a shaft, a bone head and pale fletching, pointing down +z
const arrowGeo = (() => {
	const shaft = new THREE.CylinderGeometry(0.018, 0.018, 0.85, 5).rotateX(Math.PI / 2);
	const head = new THREE.ConeGeometry(0.045, 0.14, 4).rotateX(Math.PI / 2).translate(0, 0, 0.48);
	const f1 = new THREE.BoxGeometry(0.005, 0.09, 0.18).translate(0, 0, -0.36), f2 = new THREE.BoxGeometry(0.09, 0.005, 0.18).translate(0, 0, -0.36);
	return mergeGeometries([shaft, head, f1, f2].map(g => g.index ? g.toNonIndexed() : g));
})();
const arrowMat = new THREE.MeshStandardMaterial({ color: 0xd8ccae, roughness: 0.8, flatShading: true });
const stuckArrows = [];
const _zAxis = new THREE.Vector3(0, 0, 1), _arrowDir = new THREE.Vector3();
function fireProjectile(origin, dir, speed, owner, dmg, { r = 0.3, color = 0xff5522, aoe = 0, grav = 0, splash = 0, rock = false, arrow = false } = {}) {
	const mat = projMats[color] || (projMats[color] = new THREE.MeshBasicMaterial({ color, toneMapped: false }));
	const mesh = new THREE.Mesh(projGeo, mat); mesh.scale.setScalar(r); mesh.position.copy(origin);
	scene.add(mesh);
	if (rock) { mesh.geometry = rockProjGeo; mesh.material = rockProjMat; mesh.castShadow = true; mesh.userData.spin = new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6)); }
	if (arrow) { mesh.geometry = arrowGeo; mesh.material = arrowMat; mesh.scale.setScalar(1); mesh.castShadow = true; }
	projectiles.push({ mesh, vel: dir.clone().multiplyScalar(speed), owner, dmg, life: 3.5, r, color, aoe, grav, splash, rock, arrow });
}
function explode(pr) {
	const p = pr.mesh.position;
	if (pr.owner === 'player' && !pr.aoe && pr.direct) { // a deflected shot: a direct hit hurts, and stuns monsters with a weak point
		const e = pr.direct, dx = e.root.position.x - p.x, dz = e.root.position.z - p.z, d = Math.hypot(dx, dz) || 1;
		damageEnemy(e, pr.dmg, dx / d, dz / d, 8, 2);
		if (pr.deflected && !e.dead && (e.type === 'octo' || e.T.proc === 'warden') && e.action !== 'stuck') {
			e.action = e.type === 'octo' ? 'stunned' : 'stuck'; e.t = e.type === 'octo' ? 3.2 : 2.6; e.weak = true;
			ftext.add({ x: e.root.position.x, y: e.y + e.T.height, z: e.root.position.z }, '💫', 'crit', 1.2);
		}
	}
	if (pr.owner === 'enemy' && pr.splash) {
		dust.ring({ x: p.x, y: p.y + 0.2, z: p.z }, 1, { count: 24, color: 0x7a6a50, size: 1.2, life: 0.8, out: 8, alpha: 0.6 });
		sfx.thud(1.2, Math.hypot(p.x - P.pos.x, p.z - P.pos.z));
		if (!pr.hitPlayer && Math.hypot(P.pos.x - p.x, P.pos.z - p.z) < pr.splash && Math.abs(P.pos.y - p.y) < 2.5) hurtPlayer(pr.dmg * 0.6, p.x, p.z, 10);
	}
	particles.emit(p, { count: pr.aoe ? 40 : 14, color: pr.color, speed: pr.aoe ? 10 : 5, life: 0.5, size: pr.aoe ? 0.9 : 0.45 });
	if (pr.aoe) {
		sfx.boom(Math.hypot(p.x - P.pos.x, p.z - P.pos.z)); shake = Math.max(shake, 0.2);
		for (const e of enemies) {
			if (e.dead || e.hidden) continue;
			const dx = e.root.position.x - p.x, dz = e.root.position.z - p.z, d = Math.hypot(dx, dz);
			if (d < pr.aoe + e.T.radius && Math.abs(e.y + 1 - p.y) < 3) damageEnemy(e, pr.dmg * (pr.direct === e ? 1 : 0.6), dx / (d || 1), dz / (d || 1), 9, 4);
		}
	}
}
function updateProjectiles(dt) {
	for (let i = projectiles.length - 1; i >= 0; i--) {
		const pr = projectiles[i], p = pr.mesh.position;
		if (pr.grav) pr.vel.y -= pr.grav * dt;
		p.addScaledVector(pr.vel, dt); pr.life -= dt;
		if (pr.rock) { const w = pr.mesh.userData.spin; pr.mesh.rotation.x += w.x * dt; pr.mesh.rotation.y += w.y * dt; pr.mesh.rotation.z += w.z * dt; if (Math.random() < 0.4) dust.emit(p, { count: 1, color: 0x8a7a60, size: pr.r * 1.2, life: 0.4, alpha: 0.4 }); }
		else if (pr.arrow) pr.mesh.quaternion.setFromUnitVectors(_zAxis, _arrowDir.copy(pr.vel).normalize()); // arrows point along their flight
		else particles.emit(p, { count: 1, color: pr.color, speed: 0.3, life: 0.25, size: pr.r * 1.7 });
		let hit = false;
		if (pr.owner === 'enemy') {
			const dx = P.pos.x - p.x, dz = P.pos.z - p.z, dy = (P.pos.y + 0.75) - p.y;
			if (P.perfectT > 0 && dx * dx + dz * dz < 2.2 * 2.2 && Math.abs(dy) < 2) triggerFlurry();
			if (!P.dead && dx * dx + dz * dz + dy * dy * 0.5 < (0.75 + pr.r) ** 2) {
				hit = true;
				if (P.iframes > 0 && (P.dashT > 0 || P.hop)) { hit = false; if (P.perfectT > 0) triggerFlurry(); } else { pr.hitPlayer = true; hurtPlayer(pr.dmg, p.x - pr.vel.x, p.z - pr.vel.z, pr.rock ? 10 : 5, { fire: !pr.rock && !pr.arrow }); }
			}
		} else {
			for (const e of enemies) {
				if (e.dead || e.hidden) continue;
				const dx = e.root.position.x - p.x, dz = e.root.position.z - p.z, dy = (e.y + e.T.height * 0.5) - p.y;
				const rr = e.T.radius + 0.5 + pr.r;
				if (dx * dx + dz * dz < rr * rr && Math.abs(dy) < e.T.height * 0.6) { pr.direct = e; hit = true; break; }
			}
		}
		if (!hit && p.y < getHeight(p.x, p.z)) hit = true;
		if (hit || pr.life <= 0) {
			if (pr.arrow) { // arrows don't burst: they stick in the ground for a while, or vanish on a hit
				if (hit && !pr.hitPlayer && !pr.direct) { stuckArrows.push({ mesh: pr.mesh, t: 8 }); sfx.arrowHit(p.x, p.z); dust.emit(p, { count: 3, color: 0x8a7a60, size: 0.3, life: 0.4, alpha: 0.5 }); }
				else { if (hit && pr.direct) explode(pr); scene.remove(pr.mesh); }
				projectiles.splice(i, 1); continue;
			}
			if (hit) explode(pr);
			scene.remove(pr.mesh); projectiles.splice(i, 1);
		}
	}
	for (let i = stuckArrows.length - 1; i >= 0; i--) if ((stuckArrows[i].t -= dt) <= 0) { scene.remove(stuckArrows[i].mesh); stuckArrows.splice(i, 1); }
}

const shockwaves = [];
const ringGeo = new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2);
function addShockwave(x, y, z, { max, speed, owner, dmg = 0, color }) {
	const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
	mesh.position.set(x, y, z); mesh.scale.setScalar(0.5);
	scene.add(mesh);
	shockwaves.push({ mesh, x, z, r: 0.5, max, speed, owner, dmg, hit: false, color });
}
function updateShockwaves(dt) {
	for (let i = shockwaves.length - 1; i >= 0; i--) {
		const s = shockwaves[i];
		s.r += s.speed * dt; s.mesh.scale.set(s.r, 1, s.r);
		s.mesh.material.opacity = 0.9 * (1 - s.r / s.max);
		if (s.owner === 'enemy') {
			if (Math.random() < 0.8) { const a = Math.random() * TAU; particles.emit({ x: s.x + Math.sin(a) * s.r, y: s.mesh.position.y + 0.3, z: s.z + Math.cos(a) * s.r }, { count: 1, color: s.color, speed: 1, up: 3, life: 0.5, size: 0.8 }); }
			const d = Math.hypot(P.pos.x - s.x, P.pos.z - s.z);
			if (!s.hit && Math.abs(d - s.r) < 1.0 && P.pos.y - getHeight(P.pos.x, P.pos.z) < 0.7 && !P.dead) { s.hit = true; hurtPlayer(s.dmg, s.x, s.z, 14, { fire: true }); }
		}
		if (s.r >= s.max) { scene.remove(s.mesh); s.mesh.material.dispose(); shockwaves.splice(i, 1); }
	}
}

const pickups = [];
const coinGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.06, 12).rotateX(Math.PI / 2);
const coinMat = new THREE.MeshStandardMaterial({ color: 0xffcc33, emissive: 0xaa6600, emissiveIntensity: 0.6, metalness: 0.9, roughness: 0.25 });
const potGeo = new THREE.IcosahedronGeometry(0.28, 0);
const potMat = new THREE.MeshStandardMaterial({ color: 0x55ff77, emissive: 0x22aa44, emissiveIntensity: 1.0 });
function dropPickup(type, at, value) {
	const mesh = new THREE.Mesh(type === 'gold' ? coinGeo : potGeo, type === 'gold' ? coinMat : potMat);
	mesh.position.set(at.x, at.y + 1.2, at.z);
	scene.add(mesh);
	pickups.push({ mesh, type, value, vx: rand(-4, 4), vy: rand(5, 9), vz: rand(-4, 4), t: 0 });
}
function updatePickups(dt) {
	for (let i = pickups.length - 1; i >= 0; i--) {
		const k = pickups[i], p = k.mesh.position;
		k.t += dt;
		const dx = P.pos.x - p.x, dz = P.pos.z - p.z, dy = P.pos.y + 1 - p.y, d = Math.hypot(dx, dy, dz);
		if (k.t > 0.6 && d < 7 && !P.dead) {
			const s = 14 + (7 - d) * 3; p.x += dx / d * s * dt; p.y += dy / d * s * dt; p.z += dz / d * s * dt;
		} else {
			k.vy -= 20 * dt; p.x += k.vx * dt; p.y += k.vy * dt; p.z += k.vz * dt; k.vx *= 0.97; k.vz *= 0.97;
			const gh = getHeight(p.x, p.z) + 0.3; if (p.y < gh) { p.y = gh; k.vy = Math.abs(k.vy) * 0.3; k.vx *= 0.6; k.vz *= 0.6; }
		}
		k.mesh.rotation.y += dt * 4;
		if (d < 1.1 && k.t > 0.4) {
			if (k.type === 'gold') { P.gold += k.value; sfx.coin(); ftext.add({ x: p.x, y: p.y + 0.8, z: p.z }, '+' + k.value + 'g', 'gold', 0.8); }
			else { P.potions++; sfx.potion(); ftext.add({ x: p.x, y: p.y + 0.8, z: p.z }, '+1 potion', 'heal'); }
			scene.remove(k.mesh); pickups.splice(i, 1);
		} else if (k.t > 60) { scene.remove(k.mesh); pickups.splice(i, 1); }
	}
}

function gainXP(n) {
	P.xp += n;
	ftext.add({ x: P.pos.x, y: P.pos.y + 2.8, z: P.pos.z }, `+${n} XP`, 'xp', 1.2);
	while (P.xp >= P.xpNext) {
		P.xp -= P.xpNext; P.lvl++;
		P.hp = P.maxHp;
		banner('LEVEL UP!', `Level ${P.lvl} — stronger punches, more health`, 3);
		sfx.levelUp();
		particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 80, color: 0xffd23f, speed: 8, up: 4, life: 1.4, size: 0.5, gravity: 4 });
		particles.ring({ x: P.pos.x, y: P.pos.y + 0.2, z: P.pos.z }, 1, { count: 40, color: 0xd39cff, out: 10, size: 0.6, life: 0.8 });
	}
}

// ============================================================== interactions
function interactables() {
	const list = [];
	if (P.mounted) { list.push({ x: P.pos.x, z: P.pos.z, r: 99, label: 'Dismount', act: dismount }); return list; }
	for (const n of npcs) {
		if (n.role === 'keeper') list.push({ x: n.root.position.x, z: n.root.position.z, r: 3.5, label: `Talk to ${n.name}`, act: () => keeperDialog(n) });
		else if (n.role === 'elder') list.push({ x: n.root.position.x, z: n.root.position.z, r: 3.5, label: `Talk to ${n.name}`, act: () => elderDialog(n) });
		else if (n.role === 'merchant') list.push({ x: n.root.position.x, z: n.root.position.z, r: 3.5, label: `Trade with ${n.name}`, act: () => merchantDialog(n) });
		else list.push({ x: n.root.position.x, z: n.root.position.z, r: 2.2, label: `Talk to ${n.name}`, act: () => { ftext.add({ x: n.root.position.x, y: n.root.position.y + 2.3, z: n.root.position.z }, '💬', 'dmg', 0.8); log(`<b>${n.name}:</b> “${CHATTER[Math.floor(Math.random() * CHATTER.length)]}”`, '#e8dcc0'); } });
	}
	for (const v of VILLAGES) list.push({ x: v.x, z: v.z, r: 3.0, label: 'Drink from the well (heal & save)', act: () => drinkWell(v) });
	for (const c of CHESTS) if (!c.opened) list.push({ x: c.x, z: c.z, r: 2.4, label: 'Open chest', act: () => openChest(c) });
	if (TUT.chest && TUT.chest.ready && !TUT.chest.opened) list.push({ x: TUT.chest.x, z: TUT.chest.z, r: 2.8, label: 'Open the vault chest', act: openVaultChest });
	for (const s of SHRINES) if (!s.active && !PZ.s) list.push({ x: s.x, z: s.z, r: 5.5, label: `Begin the trial of the ${s.name}`, act: () => beginShrine(s) });
	if (PZ.s && PZ.phase === 'input') PZ.s.pillars.forEach((pl, k) => list.push({ x: pl.x, z: pl.z, r: 1.9, label: 'Strike the rune', act: () => strikePillar(k) }));
	for (const t of TOWERS) list.push({ x: t.x, z: t.z, r: 5.2, label: t.active ? `Launch from ${t.name}` : `Activate ${t.name}`, act: () => activateTower(t) });
	for (const c of CAVES) { list.push({ x: c.ex, z: c.ez, r: 3.2, label: `Enter ${c.name}`, act: () => enterCave(c) }); list.push({ x: c.entry.x, z: c.entry.z, r: 3, label: 'Leave the cave', act: leaveCave }); }
	for (const f of fires) list.push({ x: f.pos.x, z: f.pos.z, r: 3.2, label: 'Cook at the fire', act: () => { pot = []; cookDialog(); } });
	for (const f of forage) if (f.regrow <= 0 && Math.abs(f.x - P.pos.x) < 4 && Math.abs(f.z - P.pos.z) < 4) list.push({ x: f.x, z: f.z, r: 1.8, label: `Gather ${iimg(f.id)} ${INGREDIENTS[f.id].name}`, act: () => gather(f) });
	for (const gw of groundWeapons) if (gw.mesh.visible) list.push({ x: gw.x, z: gw.z, r: 2.2, label: `Pick up ${wimg(gw.id)} ${WEAPONS[gw.id].name}${gw.dur < WEAPONS[gw.id].dur ? ` (${gw.dur}/${WEAPONS[gw.id].dur})` : ''}`, act: () => pickUpWeapon(gw) });
	for (const h of horses) if (!h.rider) list.push({ x: h.root.position.x, z: h.root.position.z, r: 3.2, label: 'Ride horse', act: () => mount(h) });
	return list;
}
let currentInteract = null;
function updateInteract() {
	currentInteract = null;
	if (P.dead || dialogOpen || invOpen || (UH && UH.held)) { $('prompt').classList.add('hidden'); return; }
	let best = 1e9;
	for (const it of interactables()) {
		const d = Math.hypot(it.x - P.pos.x, it.z - P.pos.z);
		if (d < it.r && d < best) { best = d; currentInteract = it; }
	}
	const el = $('prompt');
	if (currentInteract) { el.classList.remove('hidden'); el.innerHTML = `<kbd>E</kbd>${currentInteract.label}`; }
	else el.classList.add('hidden');
}
function interact() { if (currentInteract && !dialogOpen && !P.dead) currentInteract.act(); }

function compass(x, z) {
	const a = Math.atan2(x - P.pos.x, -(z - P.pos.z)) * 180 / Math.PI;
	const dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
	return dirs[Math.round(((a + 360) % 360) / 45) % 8];
}
function elderDialog(n) {
	const fresh = CAMPS.filter(c => c.cleared && !P.rewarded.has(c.id));
	let text;
	if (fresh.length) {
		const gold = fresh.reduce((s, c) => s + 80 + c.tier * 40, 0), pots = fresh.length;
		fresh.forEach(c => P.rewarded.add(c.id));
		P.gold += gold; P.potions += pots; gainXP(40 * fresh.length); sfx.chest();
		text = `You freed <b>${fresh.map(c => c.name).join(', ')}</b>! The isle breathes easier. Take this: <b style="color:#f4c95d">${gold} gold</b> and <b style="color:#7dff8a">${pots} potion${pots > 1 ? 's' : ''}</b>.`;
	} else {
		const next = nextObjective();
		text = next ? `Bandits still hold <b>${next.name}</b>, to the <b>${compass(next.x, next.z)}</b> of here (${Math.round(Math.hypot(next.x - P.pos.x, next.z - P.pos.z))}m). Free it and return to me for a reward.` : 'You have done it, hero. Emberfall Isle is free! Roam as you please.';
	}
	openDialog(n.name, text, [
		{ label: 'Tell me about Emberfall Isle.', action: () => openDialog(n.name, 'Warlord Vex came from across the sea with his Ember Brutes, built the <b>Iron Fortress</b> in the far west and set bandit camps across the isle. Three ancient <b>shrines</b> sit on the highest peaks — awaken them and your blows will land harder. Wild horses roam the meadows; ride one to cross the isle swiftly.', [{ label: 'Thank you.', action: closeDialog }]) },
		{ label: 'Where is the nearest treasure?', action: () => { const c = CHESTS.filter(c => !c.opened).sort((a, b) => Math.hypot(a.x - P.pos.x, a.z - P.pos.z) - Math.hypot(b.x - P.pos.x, b.z - P.pos.z))[0]; openDialog(n.name, c ? `The old folk say a chest lies to the <b>${compass(c.x, c.z)}</b>, about ${Math.round(Math.hypot(c.x - P.pos.x, c.z - P.pos.z))}m away. Watch the minimap for a golden square.` : 'You have found every chest on the isle!', [{ label: 'Farewell.', action: closeDialog }]); } },
		{ label: 'Farewell.', action: closeDialog, alt: true },
	]);
}
function merchantDialog(n) {
	const fc = 60 * (P.fist + 1);
	openDialog(n.name, `Welcome, traveller! You have <b style="color:#f4c95d">${P.gold} gold</b>.<br>Weapon training: level ${P.fist} · Defence: 🛡️ ${totalDefense()} · Potions: ${P.potions}`, [
		{ label: `Buy 2 Ember Peppers (cold resistance) — 20g`, disabled: P.gold < 20, action: () => { P.gold -= 20; addItem('pepper', 2); sfx.coin(); merchantDialog(n); } },
		{ label: `Buy 2 Frost Mint (heat resistance) — 20g`, disabled: P.gold < 20, action: () => { P.gold -= 20; addItem('mint', 2); sfx.coin(); merchantDialog(n); } },
		{ label: `Buy a healing potion — 25g`, disabled: P.gold < 25, action: () => { P.gold -= 25; P.potions++; sfx.coin(); merchantDialog(n); } },
		{ label: `Buy 10 arrows — 20g`, disabled: P.gold < 20, action: () => { P.gold -= 20; P.arrows += 10; P.gotBow = true; updateGearUI(); sfx.coin(); merchantDialog(n); } },
		{ label: `Buy a Traveler's Bow — 60g`, disabled: P.gold < 60 || P.bows.length >= MAX_BOWS, action: () => { P.gold -= 60; addGear('travbow'); sfx.coin(); merchantDialog(n); } },
		{ label: `Buy a Wooden Shield — 50g`, disabled: P.gold < 50 || P.shields.length >= MAX_SHIELDS, action: () => { P.gold -= 50; addGear('woodshield'); sfx.coin(); merchantDialog(n); } },
		{ label: `Weapon training (+5 damage) — ${fc}g`, disabled: P.gold < fc || P.fist >= 10, action: () => { P.gold -= fc; P.fist++; sfx.levelUp(); merchantDialog(n); } },
		{ label: `🛡️ Armour shop…`, action: () => armorShop(n) },
		{ label: `⭐ Upgrade the armour you're wearing…`, action: () => upgradeShop(n) },
		{ label: 'Leave', action: closeDialog, alt: true },
	]);
}
function armorShop(n) {
	const v = n.village || VILLAGES[0];
	const set = Object.keys(SETS).find(k => SETS[k].shop === v.id), S = SETS[set];
	const opts = SLOTS.map(slot => {
		const id = `${set}_${slot}`, A = ARMOR[id], own = id in P.gear.owned;
		return { label: `${aimg(id)} ${A.name} (🛡️ ${A.def}${A.effect ? ', ' + ARMOR_EFFECTS[A.effect].name : ''}) — ${own ? 'owned' : A.price + 'g'}`, disabled: own || P.gold < A.price, action: () => { P.gold -= A.price; giveArmor(id, true); sfx.coin(); log(`${aimg(id)} You bought the <b>${A.name}</b>. Wear it from your inventory (<span class="kbd">Tab</span>).`, '#ffe39a'); armorShop(n); } };
	});
	opts.push({ label: 'Back', action: () => merchantDialog(n), alt: true });
	openDialog(`${n.name} · ${S.name} armour`, `${S.desc}<br><b style="color:#7dff8a">Set bonus · ${S.bonus}:</b> ${S.bdesc}<br>You have <b style="color:#f4c95d">${P.gold} gold</b>.`, opts);
}
function upgradeShop(n) {
	const opts = worn().map(id => {
		const lv = P.gear.owned[id], cost = 70 * (lv + 1), max = lv >= MAX_STARS;
		return { label: `${aimg(id)} ${ARMOR[id].name} ${'★'.repeat(lv)} → ${max ? 'max' : '★'.repeat(lv + 1) + ` (🛡️ ${armorDef(id)} → ${armorDef(id, lv + 1)}) — ${cost}g`}`, disabled: max || P.gold < cost, action: () => { P.gold -= cost; P.gear.owned[id]++; sfx.levelUp(); particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 40, color: 0xffd56a, speed: 4, up: 3, life: 1, size: 0.35 }); upgradeShop(n); } };
	});
	opts.push({ label: 'Back', action: () => merchantDialog(n), alt: true });
	openDialog(`${n.name} · Upgrades`, worn().length ? `Reinforce the armour you're wearing. You have <b style="color:#f4c95d">${P.gold} gold</b>.` : "You aren't wearing any armour.", opts);
}
function drinkWell(v) {
	P.hp = P.maxHp; P.stamina = 100; P.respawn = v.id;
	particles.emit({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { count: 30, color: 0x66ccff, speed: 2, up: 3, life: 1, size: 0.4, spread: 1 });
	sfx.potion(); log(`💧 Refreshed at the ${v.name} well. You will return here if you fall.`); saveGame();
}
function openChest(c) {
	c.opened = true; P.chests.add(c.id); c.openT = 0;
	const g = Math.round(rand(40, 90) * (1 + Math.hypot(c.x, c.z) / 500));
	for (let i = 0; i < 8; i++) dropPickup('gold', { x: c.x, y: c.y + 0.5, z: c.z }, Math.ceil(g / 8));
	if (Math.random() < 0.6) dropPickup('potion', { x: c.x, y: c.y + 0.5, z: c.z }, 1);
	const apool = Object.keys(ARMOR).filter(id => ['climber', 'frost', 'ember'].includes(ARMOR[id].set) && !(id in P.gear.owned));
	if (apool.length && Math.random() < 0.3) { const id = apool[Math.floor(Math.random() * apool.length)]; giveArmor(id); banner(ARMOR[id].name, 'Armour found!', 2.5); }
	else if (Math.random() < 0.45) { const far = Math.hypot(c.x, c.z), gear = Math.random() < 0.3; spawnGroundWeapon(gear ? randomGearFor(far < 200 ? 0 : 1) : randomWeaponFor(far < 200 ? 1 : 2, biomeAt(c.x, c.z).biome.id), c.x + 1.5, c.z + 1.5); log(gear ? '🏹 There is something useful in the chest!' : '🗡️ There is a weapon in the chest!'); }
	particles.emit({ x: c.x, y: c.y + 1, z: c.z }, { count: 50, color: 0xffd23f, speed: 6, up: 5, life: 1.2, size: 0.4, gravity: 6 });
	sfx.chest(); log(`🎁 Treasure! (${P.chests.size}/${CHESTS.length} chests found)`);
	gainXP(30);
}
function activateShrine(s) {
	s.active = true; P.shrines.add(s.id);
	s.beam.material.color.setHex(0xffcc55); s.crystal.material.color.setHex(0xffd36a); s.crystal.material.emissive.setHex(0xffa500);
	P.hp = P.maxHp;
	banner(s.name.toUpperCase(), `Trial complete — awakened! +15% damage (${P.shrines.size}/3)`, 4);
	particles.emit({ x: s.x, y: s.y + 3, z: s.z }, { count: 120, color: 0xffd36a, speed: 12, life: 1.5, size: 0.6 });
	sfx.shrine(); gainXP(200); saveGame(true);
}

function nextObjective() {
	const open = CAMPS.filter(c => !c.cleared).sort((a, b) => Math.hypot(a.x - P.pos.x, a.z - P.pos.z) - Math.hypot(b.x - P.pos.x, b.z - P.pos.z));
	if (open.length && CAMPS.filter(c => c.cleared).length < 3) return open[0];
	if (!bossDefeated) return FORTRESS;
	return open[0] || null;
}

// quest beacon
const beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 260, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
scene.add(beacon);

function updateQuestUI() {
	if (TUT.on) return tutQuestUI();
	const cleared = CAMPS.filter(c => c.cleared).length, obj = nextObjective();
	const q = [];
	q.push(`<h4>Objectives</h4>`);
	q.push(`<div class="${cleared === CAMPS.length ? 'done' : ''}">Liberate bandit camps ${cleared}/${CAMPS.length}</div>`);
	q.push(`<div class="${bossDefeated ? 'done' : ''}">${cleared < 3 && !bossDefeated ? '🔒 ' : ''}Defeat Warlord Vex</div>`);
	q.push(`<div class="${P.shrines.size === 3 ? 'done' : ''}">Awaken shrines ${P.shrines.size}/3</div>`);
	q.push(`<div class="${P.chests.size === CHESTS.length ? 'done' : ''}">Treasure chests ${P.chests.size}/${CHESTS.length}</div>`);
	q.push(`<div class="${P.towers.size === TOWERS.length ? 'done' : ''}">Skyview towers ${P.towers.size}/${TOWERS.length}</div>`);
	q.push(`<div class="${P.caves.size === CAVES.length ? 'done' : ''}">Caves explored ${P.caves.size}/${CAVES.length}</div>`);
	q.push(`<div class="${P.colossi.size === Object.keys(COLOSSI).length ? 'done' : ''}">Colossi felled ${P.colossi.size}/${Object.keys(COLOSSI).length}</div>`);
	q.push(`<div class="${P.warden ? 'done' : ''}">Fell the Mossbound Warden</div>`);
	if (obj) q.push(`<div style="color:#ffb37a">➜ ${obj.name} · ${Math.round(Math.hypot(obj.x - P.pos.x, obj.z - P.pos.z))}m ${compass(obj.x, obj.z)}</div>`);
	const html = q.join('');
	if ($('quest').innerHTML !== html) $('quest').innerHTML = html;
	if (obj && Math.hypot(obj.x - P.pos.x, obj.z - P.pos.z) > 30) { beacon.visible = true; beacon.position.set(obj.x, (obj.h || 0) + 130, obj.z); }
	else beacon.visible = false;
}

// ============================================================== Kindlecrest Plateau: the training grounds
// A new hero wakes in the Waking Ring on a cliff-ringed plateau and learns the basics one trial at a time.
// A strong updraft keeps them on top until Keeper Orla gives them a glider; then they glide down to the isle.
const TUT = { on: false, i: 0, foes: [], boulder: null, chest: null, keeper: null, pushT: 0, vaultT: -1 };
const SPOT = PLATEAU.spots;
const nearSpot = (k, r) => Math.hypot(P.pos.x - SPOT[k].x, P.pos.z - SPOT[k].z) < r;
const TSTEPS = [
	{ title: 'Walk to the old arch', spot: 'lookout', hint: 'Use <span class="kbd">WASD</span> to move and the mouse to look. Hold <span class="kbd">Shift</span> to sprint. Head for the glowing waystone by the broken arch.', done: () => nearSpot('lookout', 6) },
	{ title: 'Climb the crag', spot: 'crag', hint: 'Walk into steep rock to climb it. Climbing drains the <b>stamina wheel</b> beside you; press <span class="kbd">Space</span> to leap upward.', done: () => nearSpot('crag', 6) && P.pos.y > cragTop() - 1.5 },
	{ title: 'Pick up the branch', spot: 'branch', hint: 'Weapons lie all over the isle, and they wear out. Walk to the branch and press <span class="kbd">E</span>.', done: () => P.weapons.length > 0 },
	{ title: 'Defeat the two training husks', spot: 'spar', hint: '<span class="kbd">Left click</span> to swing, hold it for a spin attack. <span class="kbd">T</span> locks on; <span class="kbd">Q</span> dashes clear (dash just as a blow lands for a perfect dodge).', start: spawnHusks, done: () => TUT.foes.length > 0 && TUT.foes.every(e => e.dead) },
	{ title: 'Lift the boulder off the vault', spot: 'vault', hint: 'Press <span class="kbd">F</span> for Ultrahand. Aim at the boulder and <span class="kbd">Left click</span> to lift it, move it aside, then click again to let go.', start: placeBoulder, done: () => TUT.boulder && Math.hypot(TUT.boulder.body.position.x - SPOT.vault.x, TUT.boulder.body.position.z - SPOT.vault.z) > 2.6 },
	{ title: 'Open the vault chest', spot: 'vault', hint: 'The vault is open! Press <span class="kbd">E</span> at the chest.', start: openVault, done: () => TUT.chest && TUT.chest.opened },
	{ title: 'Wear all three armour pieces', spot: null, hint: 'Press <span class="kbd">Tab</span> and open the armour page. A golem wears a <b>Head</b> piece, a <b>Shell</b> and a <b>Keel</b>. The Shell tunes the colour of your inner light, and a full set makes it burn brighter.', done: () => worn().length >= 3 },
	{ title: 'Gather food and cook a meal', spot: 'fire', hint: 'Gather the apples and truffles by the fire with <span class="kbd">E</span>, then press <span class="kbd">E</span> at the fire to cook them into a meal.', done: () => P.tutCooked },
	{ title: 'Speak with Keeper Orla', spot: 'keeper', hint: 'Keeper Orla keeps watch from the hut on the south rim.', done: () => P.hasGlider },
	{ title: 'Glide down from the plateau', spot: 'leap', hint: 'Run off the south rim and press <span class="kbd">Space</span> in mid-air to open your glider. Oakvale lies beyond, to the south.', done: () => !inPlateau(P.pos.x, P.pos.z, 12) && P.onGround && !P.gliding },
];
function spawnKeeper() {
	const v = { id: 'plateau', name: PLATEAU.name, x: SPOT.leap.x, z: SPOT.leap.z, r: 8 };
	const n = spawnNPC(v, 'elder', SPOT.keeper.x, SPOT.keeper.z);
	n.role = 'keeper'; n.name = ELDERS.plateau; TUT.keeper = n;
}
function keeperDialog(n) {
	const k = TSTEPS.findIndex(t => t.spot === 'keeper');
	if (TUT.on && TUT.i < k) {
		openDialog(n.name, `So the Ember Hearth has finally woken you. I have kept this plateau for a long time, waiting.<br><br>You are not ready for the isle below. Finish your training first: <b>${TSTEPS[TUT.i].title.toLowerCase()}</b>. Then come back to me.`, [{ label: 'I will.', action: closeDialog }]);
		return;
	}
	if (!P.hasGlider) {
		openDialog(n.name, `You climb, you fight, you lift stone with your mind, you cook, and you wear your plating well. You are ready.<br><br>Below us lies <b>Emberfall Isle</b>. Warlord Vex has taken it with his Ember Brutes and bandit camps. Take this <b>glider</b>: it was made for one like you. Run from the south rim and spread it in mid-air.`, [
			{ label: 'Take the glider', action: () => { P.hasGlider = true; closeDialog(); sfx.levelUp(); banner('Glider', 'Press Space in mid-air to glide', 3); particles.emit({ x: P.pos.x, y: P.pos.y + 1.5, z: P.pos.z }, { count: 40, color: 0x7dffb0, speed: 4, up: 3, life: 1, size: 0.3 }); saveGame(true); } },
		]);
		return;
	}
	openDialog(n.name, TUT.on ? 'The wind is with you. Run from the rim and spread your glider; Oakvale is to the south.' : 'Oakvale lies to the south. Elder Maren there will know where you are needed. Come back whenever the plateau calls you.', [{ label: 'Farewell.', action: closeDialog }]);
}
function spawnHusks() {
	if (TUT.foes.some(e => !e.dead)) return;
	TUT.foes = [[-3, 2], [4, -2]].map(([dx, dz]) => {
		const e = spawnEnemy('bruiser', SPOT.spar.x + dx, SPOT.spar.z + dz, { tier: 0 });
		e.name = 'Training Husk'; e.hp = e.maxHp = 34; e.dmg *= 0.45; e.level = 1;
		for (const m of e.mats) if (m.color && !/joint/i.test(m.name)) m.color.setHex(0x6a6258);
		return e;
	});
}
function placeBoulder() {
	if (TUT.boulder || !UH) return;
	const V = PLATEAU_BITS.vault;
	TUT.boulder = UH.add('boulder', SPOT.vault.x, SPOT.vault.z, { y: V.y + 1.4 });
}
function openVault() {
	if (TUT.chest) return;
	const V = PLATEAU_BITS.vault, g = new THREE.Group();
	const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.7, 0.8), MATS.wood); base.position.y = 0.35; g.add(base);
	const trim = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.12, 0.85), MATS.gold); trim.position.y = 0.6; g.add(trim);
	const lid = new THREE.Group(); lid.position.set(0, 0.7, -0.4); g.add(lid);
	const lm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.8), MATS.wood); lm.position.set(0, 0.15, 0.4); lid.add(lm);
	const glow = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), new THREE.MeshStandardMaterial({ color: 0xd8ffe8, emissive: 0x37ff8c, emissiveIntensity: 2 })); glow.position.set(0, 0.15, 0.82); lid.add(glow);
	g.traverse(o => { if (o.isMesh) o.castShadow = true; });
	g.position.set(SPOT.vault.x, V.y - 0.8, SPOT.vault.z); g.rotation.y = Math.atan2(SPOT.spar.x - SPOT.vault.x, SPOT.spar.z - SPOT.vault.z);
	scene.add(g);
	TUT.chest = { x: SPOT.vault.x, z: SPOT.vault.z, g, lid, opened: false, ready: false, y: V.y };
	TUT.vaultT = 0; sfx.shrine();
	particles.emit({ x: SPOT.vault.x, y: V.y + 0.5, z: SPOT.vault.z }, { count: 50, color: 0x7dffb0, speed: 4, up: 4, life: 1.2, size: 0.35 });
}
function openVaultChest() {
	const c = TUT.chest; if (!c || c.opened) return;
	c.opened = true;
	for (const sl of SLOTS) giveArmor('wayfarer_' + sl, true);
	banner("Wayfarer's armour", 'Press Tab to wear it', 3);
	log(`${aimg('wayfarer_head')}${aimg('wayfarer_body')}${aimg('wayfarer_legs')} You found the <b>Wayfarer's</b> set: a Moss Cap, a Moss Wrap and a Driftwood Keel.`, '#ffe39a');
	sfx.chest(); particles.emit({ x: c.x, y: c.y + 1, z: c.z }, { count: 50, color: 0xffd23f, speed: 6, up: 5, life: 1.2, size: 0.4, gravity: 6 });
	gainXP(30); saveGame(true);
}
function spawnPlateauFood() {
	const f = SPOT.fire;
	[['apple', 3, 0], ['apple', 3.6, 1.2], ['apple', -3.4, 2.2], ['truffle', 2.4, 3.6], ['truffle', -2.8, -1.6]].forEach(([id, dx, dz]) => {
		const x = f.x + dx, z = f.z + dz, h = getHeight(x, z), m = ingredientMesh(id);
		m.scale.setScalar(1.6); m.position.set(x, h, z); scene.add(m);
		forage.push({ id, x, z, y: h, mesh: m, regrow: 0 });
	});
}
function respawnPlateau() {
	const s = SPOT.spawn;
	P.pos.set(s.x, getHeight(s.x, s.z) + 0.5, s.z);
	P.cave = null; caveF = 0; P.dead = false; P.gliding = false; P.exhausted = false; P.hp = P.maxHp; P.stamina = 100; P.vx = P.vz = P.kx = P.kz = P.vy = 0; P.iframes = 2;
	P.anim.play('idle', { fade: 0.01 });
	$('dead').classList.add('hidden');
	projectiles.forEach(pr => scene.remove(pr.mesh)); projectiles.length = 0;
	banner(PLATEAU.name, 'You wake again in the Waking Ring', 3);
}
function startTutorial(resumed) {
	const s = SPOT.spawn;
	P.pos.set(s.x, getHeight(s.x, s.z) + 0.3, s.z);
	P.yaw = Math.atan2(SPOT.lookout.x - s.x, SPOT.lookout.z - s.z); P.root.rotation.y = P.yaw;
	cam.yaw = P.yaw + Math.PI; cam.target.copy(P.pos);
	reveal(PLATEAU.x, PLATEAU.z, 110);
	spawnPlateauFood();
	const at = (id) => TSTEPS.findIndex(t => t.start === id);
	if (TUT.i <= TSTEPS.findIndex(t => t.spot === 'branch') && !P.weapons.length) spawnGroundWeapon('branch', SPOT.branch.x, SPOT.branch.z);
	if (TUT.i <= at(spawnHusks)) spawnHusks();
	if (TUT.i <= at(placeBoulder)) placeBoulder();
	if (TUT.i >= at(openVault)) { openVault(); if (TUT.i > at(openVault)) TUT.chest.opened = true; }
	banner(PLATEAU.name, resumed ? 'Your training continues' : 'You wake in the Waking Ring', 4);
	log(`<b>Trial ${TUT.i + 1}/${TSTEPS.length}: ${TSTEPS[TUT.i].title}.</b> ${TSTEPS[TUT.i].hint}`, '#bfe8ff');
}
function finishTutorial() {
	TUT.on = false; P.respawn = 'oakvale';
	banner('Training complete', 'Free Emberfall Isle from Warlord Vex', 4);
	log('You have left the plateau. Find <b>Elder Maren</b> by the well in <b>Oakvale</b>, to the south, for guidance.', '#ffe39a');
	log('Wild horses graze around the villages: press <span class="kbd">E</span> near one to ride.');
	sfx.levelUp(); gainXP(60); saveGame(true);
}
function updateTutorial(dt) {
	// the vault opens: the hatch slides aside and the chest rises
	if (TUT.chest && TUT.vaultT >= 0) {
		const V = PLATEAU_BITS.vault, c = TUT.chest; TUT.vaultT = Math.min(1, TUT.vaultT + dt * 0.7);
		const k = smoothstep(0, 1, TUT.vaultT);
		V.hatch.position.x = k * 3.6; V.hatch.rotation.z = -k * 0.15;
		c.g.position.y = c.y - 0.8 + smoothstep(0.35, 1, TUT.vaultT) * 1.05;
		if (TUT.vaultT >= 1) { c.ready = true; TUT.vaultT = -2; }
	}
	if (TUT.chest && TUT.chest.opened && TUT.chest.lid.rotation.x > -1.9) TUT.chest.lid.rotation.x -= dt * 4;
	// waystones: the one for the current trial glows and bobs
	const cur = TUT.on ? TSTEPS[TUT.i] : null;
	for (const [k, w] of Object.entries(PLATEAU_BITS.posts)) {
		const on = cur && (cur.spot === k || (k === 'keeper' && cur.spot === 'leap'));
		w.cap.position.y = 2.5 + (on ? 0.25 + Math.sin(clock * 3) * 0.15 : 0); w.cap.rotation.y += dt * (on ? 2.5 : 0.4); w.cap.scale.setScalar(on ? 1.5 : 1);
	}
	if (!TUT.on || P.dead) return;
	// the updraft: no leaving the plateau without a glider
	if (!P.hasGlider) {
		const dx = P.pos.x - PLATEAU.x, dz = P.pos.z - PLATEAU.z, d = Math.hypot(dx, dz), lim = PLATEAU.r - 8;
		if (d > lim) {
			P.pos.x = PLATEAU.x + dx / d * lim; P.pos.z = PLATEAU.z + dz / d * lim; P.vx *= -0.3; P.vz *= -0.3;
			if (clock - TUT.pushT > 4) { TUT.pushT = clock; cues.bubble('<span class="no">🪂</span>', true); }
		}
	}
	if (cur.done()) {
		sfx.coin(); log(`✔ <b>${cur.title}</b>`, '#9dff8a');
		TUT.i++;
		if (TUT.i >= TSTEPS.length) { finishTutorial(); return; }
		const nx = TSTEPS[TUT.i]; if (nx.start) nx.start();
		log(`<b>Trial ${TUT.i + 1}/${TSTEPS.length}: ${nx.title}.</b> ${nx.hint}`, '#bfe8ff');
		saveGame(true);
	}
}
// where the goal marker and the wisps of light lead
function currentGoal() {
	let o = null;
	if (TUT.on) { const t = TSTEPS[TUT.i]; o = t && t.spot && SPOT[t.spot]; } else o = nextObjective();
	return o ? { x: o.x, y: getHeight(o.x, o.z), z: o.z } : null;
}
function tutQuestUI() {
	const q = [`<h4>${PLATEAU.name}</h4>`];
	TSTEPS.forEach((t, k) => { if (k < TUT.i) q.push(`<div class="done">${t.title}</div>`); else if (k === TUT.i) q.push(`<div style="color:#ffe39a">➜ ${t.title}</div>`); else if (k === TUT.i + 1) q.push(`<div style="opacity:.55">${t.title}</div>`); });
	const cur = TSTEPS[TUT.i], sp = cur && cur.spot && SPOT[cur.spot];
	if (sp) q.push(`<div style="color:#ffb37a">${Math.round(Math.hypot(sp.x - P.pos.x, sp.z - P.pos.z))}m ${compass(sp.x, sp.z)}</div>`);
	const html = q.join('');
	if ($('quest').innerHTML !== html) $('quest').innerHTML = html;
	if (sp && Math.hypot(sp.x - P.pos.x, sp.z - P.pos.z) > 8) { beacon.visible = true; beacon.position.set(sp.x, getHeight(sp.x, sp.z) + 130, sp.z); }
	else beacon.visible = false;
}

// ============================================================== minimap & big map
const mini = $('minimap').getContext('2d');
function mapIcon(ctx, kind, x, y, s = 1) {
	ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
	ctx.lineWidth = 1.5; ctx.strokeStyle = '#000a';
	if (kind === 'village') { ctx.fillStyle = '#f4c95d'; ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(0, -6); ctx.lineTo(6, 0); ctx.lineTo(6, 6); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill(); ctx.stroke(); }
	else if (kind === 'camp') { ctx.strokeStyle = '#ff4433'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(5, 5); ctx.moveTo(5, -5); ctx.lineTo(-5, 5); ctx.stroke(); }
	else if (kind === 'campfree') { ctx.fillStyle = '#5aa0ff'; ctx.fillRect(-1, -7, 2, 13); ctx.fillRect(1, -7, 7, 5); }
	else if (kind === 'fort') { ctx.fillStyle = '#b01010'; ctx.fillRect(-7, -5, 14, 11); ctx.fillRect(-7, -8, 3, 3); ctx.fillRect(-1.5, -8, 3, 3); ctx.fillRect(4, -8, 3, 3); ctx.strokeRect(-7, -5, 14, 11); }
	else if (kind === 'shrine' || kind === 'shrineOn') { ctx.fillStyle = kind === 'shrine' ? '#66e0ff' : '#ffcc55'; ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 0); ctx.lineTo(0, 7); ctx.lineTo(-5, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); }
	else if (kind === 'chest') { ctx.fillStyle = '#ffd23f'; ctx.fillRect(-3, -3, 6, 6); ctx.strokeRect(-3, -3, 6, 6); }
	ctx.restore();
}
function drawMap(ctx, size, cx, cz, range, full) {
	const N = world.mapCanvas.width, k = N / WORLD_SIZE;
	ctx.clearRect(0, 0, size, size);
	ctx.save();
	if (!full) { ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2, 0, TAU); ctx.clip(); }
	ctx.fillStyle = '#163a4e'; ctx.fillRect(0, 0, size, size);
	ctx.drawImage(world.mapCanvas, (cx - range / 2 + HALF) * k, (cz - range / 2 + HALF) * k, range * k, range * k, 0, 0, size, size);
	const fk = FOG_N / WORLD_SIZE; ctx.imageSmoothingEnabled = true;
	ctx.drawImage(fogImage(), (cx - range / 2 + HALF) * fk, (cz - range / 2 + HALF) * fk, range * fk, range * fk, 0, 0, size, size);
	const to = (x, z) => [((x - cx) / range + 0.5) * size, ((z - cz) / range + 0.5) * size];
	const sc = full ? 1.6 : 1;
	const label = (txt, x, y) => { if (!full) return; ctx.font = 'bold 14px Trebuchet MS'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000c'; ctx.strokeText(txt, x, y + 22); ctx.fillStyle = '#fff'; ctx.fillText(txt, x, y + 22); };
	for (const c of CHESTS) if (!c.opened && revealed(c.x, c.z)) { const [x, y] = to(c.x, c.z); mapIcon(ctx, 'chest', x, y, sc * 0.9); }
	const dot = (x, y, r, fill, stroke) => { ctx.fillStyle = fill; ctx.strokeStyle = stroke || '#000'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke(); };
	for (const t of TOWERS) if (revealed(t.x, t.z) || t.active) { const [x, y] = to(t.x, t.z); ctx.fillStyle = t.active ? '#3dffa8' : '#4aa8ff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, y - 9 * sc); ctx.lineTo(x + 4 * sc, y + 5 * sc); ctx.lineTo(x - 4 * sc, y + 5 * sc); ctx.closePath(); ctx.fill(); ctx.stroke(); label(t.name, x, y); }
	for (const c of CAVES) if (revealed(c.ex, c.ez)) { const [x, y] = to(c.ex, c.ez); ctx.fillStyle = '#111'; ctx.strokeStyle = P.caves.has(c.id) ? '#9fe8ff' : '#ccc'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y + 2 * sc, 5 * sc, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); label(c.name, x, y); }
	for (const e of colossi) if (revealed(e.home.x, e.home.z)) { const [x, y] = to(e.home.x, e.home.z); dot(x, y, 5 * sc, e.dead ? '#555' : '#c03a8a', '#000'); if (!e.dead) { ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(8 * sc)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('!', x, y + 3 * sc); } label(e.name, x, y); }
	if (warden && revealed(warden.home.x, warden.home.z)) { const [x, y] = to(warden.home.x, warden.home.z); dot(x, y, 6 * sc, warden.dead ? '#555' : '#4f8a2a', '#000'); if (!warden.dead) { ctx.fillStyle = '#ffd27a'; ctx.font = `bold ${Math.round(9 * sc)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('!', x, y + 3 * sc); } label('Mossbound Warden', x, y); }
	for (const h of horses) { const [x, y] = to(h.root.position.x, h.root.position.z); ctx.fillStyle = '#a0632a'; ctx.beginPath(); ctx.arc(x, y, full ? 4 : 2.5, 0, TAU); ctx.fill(); }
	if (!full) for (const e of enemies) { if (e.dead || e.hidden) continue; const [x, y] = to(e.root.position.x, e.root.position.z); ctx.fillStyle = e.aggro ? '#ff3b2b' : '#c0503a'; ctx.beginPath(); ctx.arc(x, y, e.type === 'boss' ? 5 : 2.5, 0, TAU); ctx.fill(); }
	for (const v of VILLAGES) { const [x, y] = to(v.x, v.z); mapIcon(ctx, 'village', x, y, sc); label(v.name, x, y); }
	for (const c of CAMPS) { const [x, y] = to(c.x, c.z); mapIcon(ctx, c.cleared ? 'campfree' : 'camp', x, y, sc); label(c.name, x, y); }
	{ const [x, y] = to(FORTRESS.x, FORTRESS.z); mapIcon(ctx, 'fort', x, y, sc * 1.2); label(FORTRESS.name, x, y); }
	for (const s of SHRINES) { if (!revealed(s.x, s.z) && !s.active) continue; const [x, y] = to(s.x, s.z); mapIcon(ctx, s.active ? 'shrineOn' : 'shrine', x, y, sc); label(s.name, x, y); }
	// objective arrow at edge
	const obj = nextObjective();
	if (obj && !full) {
		let [x, y] = to(obj.x, obj.z); const dx = x - size / 2, dy = y - size / 2, d = Math.hypot(dx, dy);
		if (d > size / 2 - 10) { x = size / 2 + dx / d * (size / 2 - 10); y = size / 2 + dy / d * (size / 2 - 10); ctx.fillStyle = '#ff7a2a'; ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.fill(); }
	}
	// player
	const [px, py] = P.cave ? to(P.cave.ex, P.cave.ez) : to(P.pos.x, P.pos.z);
	ctx.translate(px, py);
	ctx.fillStyle = '#ffffff22'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, full ? 40 : 30, -cam.yaw - Math.PI / 2 - 0.5 + Math.PI, -cam.yaw - Math.PI / 2 + 0.5 + Math.PI); ctx.fill();
	ctx.rotate(Math.PI - P.yaw); ctx.scale(sc, sc);
	ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
	ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
	ctx.restore();
	if (!full) { ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('N', size / 2, 13); }
}

// ============================================================== HUD
function setBar(id, v, max, text) {
	const el = $(id); el.firstElementChild.style.width = Math.max(0, Math.min(100, v / max * 100)) + '%';
	if (text !== undefined) el.children[1].textContent = text;
}
function setCd(id, frac, off) { const el = $(id); el.querySelector('.cd').style.height = (Math.max(0, Math.min(1, frac)) * 100) + '%'; el.classList.toggle('off', !!off); }
const _proj = new THREE.Vector3();
function updateHUD() {
	setBar('hpbar', P.hp, P.maxHp, `${Math.ceil(P.hp)} / ${P.maxHp}`);
	setBar('xpbar', P.xp, P.xpNext);
	$('lvl').textContent = P.lvl; $('gold').textContent = P.gold; $('potions').textContent = P.potions; $('shrinecount').textContent = P.shrines.size;
	$('lowhp').style.opacity = P.hp < P.maxHp * 0.3 ? (0.6 + Math.sin(clock * 6) * 0.4) : 0;
	const hrs = (dayTime * 24 + 0) % 24, h = Math.floor(hrs), m = Math.floor((hrs - h) * 60);
	$('clock').textContent = `Day ${dayCount} · ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${isNight ? '🌙' : '☀️'}`;
	const zn = P.cave ? P.cave.name : P.zone ? P.zone.name : (P.biome ? P.biome.name : ''); if ($('zonename').textContent !== zn) $('zonename').textContent = zn;
	const bbar = $('bossbar'), bb = boss && !boss.dead && boss.aggro ? boss : warden && !warden.dead && warden.aggro && !warden.hidden && warden.action !== 'emerge' ? warden : null;
	if (bb) {
		const nm = bb === warden ? 'GROVEMAW · THE MOSSBOUND WARDEN' : 'WARLORD VEX', b = bbar.querySelector('b');
		if (b.textContent !== nm) b.textContent = nm;
		if (bb === warden) { bbar.classList.remove('hidden'); bbar.dataset.on = 'w'; }
		bbar.querySelector('i').style.width = (bb.hp / bb.maxHp * 100) + '%';
	} else if (bbar.dataset.on === 'w') { bbar.classList.add('hidden'); bbar.dataset.on = ''; }
	// enemy bars
	const w = window.innerWidth, hh = window.innerHeight;
	for (const e of enemies) {
		if (e.dead || e.hidden || e.type === 'boss' || e.T.boss) { if (e.bar) e.bar.style.display = 'none'; continue; }
		const d = Math.hypot(e.root.position.x - P.pos.x, e.root.position.z - P.pos.z);
		const show = d < 45 && (e.aggro || e.hp < e.maxHp || d < 20);
		if (!show) { if (e.bar) e.bar.style.display = 'none'; continue; }
		_proj.set(e.root.position.x, e.y + e.T.height * (e.T.scale || 1) + 0.5, e.root.position.z).project(camera);
		if (_proj.z > 1 || Math.abs(_proj.x) > 1.1 || Math.abs(_proj.y) > 1.1) { if (e.bar) e.bar.style.display = 'none'; continue; }
		if (!e.bar) {
			e.bar = document.createElement('div'); e.bar.className = 'ebar';
			e.bar.innerHTML = `<span>${e.name || e.T.name} <small>Lv${e.level}</small></span><div class="f"><i></i></div>`;
			$('bars').appendChild(e.bar);
		}
		e.bar.style.display = ''; e.bar.classList.toggle('aggro', e.aggro);
		e.bar.style.left = ((_proj.x * 0.5 + 0.5) * w) + 'px'; e.bar.style.top = ((-_proj.y * 0.5 + 0.5) * hh) + 'px';
		e.bar.querySelector('i').style.width = (e.hp / e.maxHp * 100) + '%';
	}
}

function updateZone() {
	if (P.cave) return;
	let z = null;
	for (const v of VILLAGES) if (Math.hypot(P.pos.x - v.x, P.pos.z - v.z) < v.r) z = { ...v, kind: 'village' };
	for (const c of CAMPS) if (Math.hypot(P.pos.x - c.x, P.pos.z - c.z) < c.r + 6) z = { ...c, kind: 'camp' };
	if (Math.hypot(P.pos.x - FORTRESS.x, P.pos.z - FORTRESS.z) < FORTRESS.r + 6) z = { ...FORTRESS, kind: 'fort' };
	for (const s of SHRINES) if (Math.hypot(P.pos.x - s.x, P.pos.z - s.z) < 14) z = { ...s, kind: 'shrine' };
	if ((z && z.id) !== (P.zone && P.zone.id)) {
		if (z) {
			const sub = z.kind === 'village' ? 'Village · safe haven' : z.kind === 'camp' ? (CAMPS.find(c => c.id === z.id).cleared ? 'Liberated' : 'Bandit camp') : z.kind === 'fort' ? (bossDefeated ? 'Conquered' : 'Stronghold of Warlord Vex') : 'Ancient shrine';
			banner(z.name, sub, 2.5);
			if (z.kind !== 'camp' && z.kind !== 'fort') sfx.discover();
		}
		P.zone = z;
	}
	const { biome, weight } = biomeAt(P.pos.x, P.pos.z);
	if (weight > 0.6 && biome !== P.biome) {
		const first = !P.biome; P.biome = biome;
		if (!first && !P.zone) { banner(biome.name, biome.sub, 2.5); log(`🧭 You enter ${biome.name}.`, '#cfe6ff'); sfx.discover(); }
	}
}

// ============================================================== day / night, fires
const C = (h) => new THREE.Color(h);
const FOG_DAY = C(0xbcd3e6), FOG_NIGHT = C(0x0b1424), FOG_DUSK = C(0xd99a6c), HEMI_DAY = C(0xcfe3ff), HEMI_NIGHT = C(0x2c3c66);
const SUN_DAY = C(0xfff1d6), SUN_LOW = C(0xffa060), MOON = C(0x8fa8ff);
// ---- biome environment: fog blends between biomes, each biome has its own weather
BIOMES.forEach(b => b.fogC = C(b.fog));
const envW = new Float32Array(BIOMES.length); envW[0] = 1;
const _fc = new THREE.Color();
function updateBiomeEnv(dt) {
	const src = (running && P.pos) ? P.pos : camera.position;
	const w = biomeWeights(src.x, src.z), k = Math.min(1, dt * 0.8);
	for (let i = 0; i < w.length; i++) envW[i] += (w[i] - envW[i]) * k;
}
function dotTexture() {
	const cv = document.createElement('canvas'); cv.width = cv.height = 32;
	const g = cv.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
	gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
	g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
	return new THREE.CanvasTexture(cv);
}
const WEATHER_DEFS = {
	snow: { n: 1400, color: 0xffffff, size: 0.32, vel: [0.4, -2.4, 0.2], jitter: 0.8 },
	desert: { n: 700, color: 0xe2c48e, size: 0.22, vel: [9, 0.2, 3], jitter: 2, alpha: 0.7 },
	swamp: { n: 260, color: 0xd8ff6a, size: 0.32, vel: [0, 0.1, 0], jitter: 1.2, add: true, night: true },
	autumn: { n: 420, color: 0xe2772e, size: 0.42, vel: [1.4, -1.3, 0.6], jitter: 1.6 },
	ash: { n: 700, color: 0xff7a30, size: 0.2, vel: [0.6, 1.6, 0.2], jitter: 1.2, add: true },
};
const weather = [];
const WB = 45, WH = 30;
function buildWeather() {
	const tex = dotTexture();
	for (const [id, d] of Object.entries(WEATHER_DEFS)) {
		const pos = new Float32Array(d.n * 3), ph = new Float32Array(d.n);
		for (let i = 0; i < d.n; i++) { pos[i * 3] = (Math.random() - 0.5) * 2 * WB; pos[i * 3 + 1] = (Math.random() - 0.3) * WH; pos[i * 3 + 2] = (Math.random() - 0.5) * 2 * WB; ph[i] = Math.random() * 100; }
		const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		const mat = new THREE.PointsMaterial({ color: d.color, size: d.size, map: tex, transparent: true, opacity: 0, depthWrite: false, blending: d.add ? THREE.AdditiveBlending : THREE.NormalBlending });
		const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.visible = false; scene.add(pts);
		weather.push({ id, d, pts, pos, ph, bi: BIOMES.findIndex(b => b.id === id) });
	}
}
function updateWeather(dt) {
	const c = camera.position;
	for (const W of weather) {
		let a = envW[W.bi] * (W.d.alpha || 1);
		if (W.d.night) a *= 0.25 + 0.75 * (1 - dayF);
		W.pts.visible = a > 0.02; if (!W.pts.visible) continue;
		W.pts.material.opacity = Math.min(1, a * 1.2);
		const p = W.pos, v = W.d.vel, j = W.d.jitter;
		for (let i = 0; i < p.length; i += 3) {
			const t = clock * 1.3 + W.ph[i / 3];
			p[i] += (v[0] + Math.sin(t) * j) * dt; p[i + 1] += (v[1] + Math.cos(t * 0.7) * j * 0.3) * dt; p[i + 2] += (v[2] + Math.cos(t * 0.9) * j) * dt;
			// wrap around the camera so the field is endless
			let dx = p[i] - c.x; if (dx > WB) p[i] -= 2 * WB; else if (dx < -WB) p[i] += 2 * WB;
			let dz = p[i + 2] - c.z; if (dz > WB) p[i + 2] -= 2 * WB; else if (dz < -WB) p[i + 2] += 2 * WB;
			let dy = p[i + 1] - c.y; if (dy > WH * 0.7) p[i + 1] -= WH; else if (dy < -WH * 0.3) p[i + 1] += WH;
		}
		W.pts.geometry.attributes.position.needsUpdate = true;
	}
}
function updateDay(dt) {
	const prev = dayTime;
	dayTime = (dayTime + dt / DAY_LENGTH) % 1;
	if (dayTime < prev) dayCount++;
	const ang = (dayTime - 0.25) * TAU;
	sunDir.set(Math.cos(ang) * 0.85, Math.sin(ang), 0.45).normalize();
	skyU.sunPosition.value.copy(sunDir);
	if (skyU.time) skyU.time.value = clock;
	dayF = smoothstep(-0.1, 0.22, sunDir.y);
	const wasNight = isNight; isNight = sunDir.y < 0; // the sun is below the horizon: exactly half of each cycle
	if (isNight !== wasNight && running) log(isNight ? '🌙 Night falls. Bandit patrols grow bolder…' : '☀️ The sun rises over Emberfall.', isNight ? '#9fb4ff' : '#ffe39a');
	if (sunDir.y > -0.03) { lightDir.copy(sunDir); sun.intensity = 3.2 * smoothstep(-0.03, 0.25, sunDir.y); sun.color.copy(SUN_LOW).lerp(SUN_DAY, smoothstep(0.05, 0.4, sunDir.y)); }
	else { lightDir.set(-sunDir.x, -sunDir.y, -sunDir.z); lightDir.y = Math.max(0.35, lightDir.y); lightDir.normalize(); sun.intensity = 0.55 * smoothstep(0.0, 0.15, -sunDir.y); sun.color.copy(MOON); }
	hemi.intensity = 0.35 + 0.85 * dayF;
	indoorK += ((indoor ? 1 : 0) - indoorK) * Math.min(1, dt * 15); hemi.intensity *= 1 + 0.7 * indoorK; // indoors: softer, brighter fill
	hemi.color.copy(HEMI_NIGHT).lerp(HEMI_DAY, dayF);
	const dusk = Math.max(0, 1 - Math.abs(sunDir.y) * 5) * (sunDir.y > -0.15 ? 1 : 0);
	updateBiomeEnv(dt * 5);
	scene.fog.color.setRGB(0, 0, 0); let near = 0, far = 0;
	BIOMES.forEach((b, i) => {
		const w = envW[i]; if (w < 0.001) return;
		_fc.copy(FOG_NIGHT).lerp(b.fogC, dayF).lerp(FOG_DUSK, dusk * 0.45);
		scene.fog.color.r += _fc.r * w; scene.fog.color.g += _fc.g * w; scene.fog.color.b += _fc.b * w;
		near += b.near * w; far += b.far * w;
	});
	if (HAZE) { const k = THREE.MathUtils.lerp(1.15, HAZE_FAR, smoothstep(320, 680, far)); near *= k; far *= k; } // open biomes lean on the haze in look.js; the misty fen and tundra keep most of their fog
	scene.fog.near = near; scene.fog.far = far;
	setNightGlow(1 - dayF);
	if (caveF > 0) { // underground: no sun, dim ambient, close dark fog
		sun.intensity *= 1 - caveF; hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, 0.9, caveF); hemi.color.lerp(_fc.setHex(0x8a98c8), caveF);
		scene.fog.color.lerp(_fc.setHex(0x0c0e16), caveF); scene.fog.near = THREE.MathUtils.lerp(scene.fog.near, 12, caveF); scene.fog.far = THREE.MathUtils.lerp(scene.fog.far, 90, caveF);
		stars.material.opacity *= 1 - caveF;
	}
	renderer.toneMappingExposure = 0.5 + 0.12 * dayF;
	stars.material.opacity = (1 - smoothstep(-0.05, 0.12, sunDir.y)) * (1 - caveF);
	MATS.window.emissiveIntensity = 0.1 + 2.4 * (1 - dayF);
	if (water) water.material.uniforms.sunDirection.value.copy(lightDir);
}
function updateFires(dt) {
	lightTimer -= dt;
	if (lightTimer <= 0) {
		lightTimer = 0.5;
		const sorted = fires.map(f => ({ f, d: f.pos.distanceToSquared(P.pos) })).sort((a, b) => a.d - b.d);
		fireLights.forEach((l, i) => { const s = sorted[i]; l.userData.fire = s && s.d < 90 * 90 ? s.f : null; if (l.userData.fire) l.position.copy(s.f.pos).y += 0.6; });
	}
	for (const l of fireLights) {
		const f = l.userData.fire;
		l.intensity = f ? (8 + 60 * (1 - dayF)) * f.s * (0.85 + Math.random() * 0.3) : 0;
	}
	for (const f of fires) {
		const d = f.pos.distanceTo(P.pos);
		if (d > 160) continue;
		const t = clock * 9 + f.pos.x;
		f.flames[0].scale.set(1 + Math.sin(t) * 0.1, 1 + Math.sin(t * 1.3) * 0.25, 1 + Math.cos(t) * 0.1);
		f.flames[1].scale.set(1, 1 + Math.sin(t * 1.7 + 1) * 0.3, 1);
		f.flames[0].rotation.y += dt * 2; f.flames[1].rotation.y -= dt * 3;
		if (d < 70 && Math.random() < 0.35) particles.emit({ x: f.pos.x, y: f.pos.y + 0.6 * f.s, z: f.pos.z }, { count: 1, color: Math.random() < 0.5 ? 0xff7a1a : 0xffc040, speed: 0.6, up: 2.5 * f.s, life: 1.4, size: 0.18 * f.s + 0.1, spread: 0.5 * f.s, drag: 0.4 });
	}
}
function updateProps(dt) {
	for (const c of CHESTS) if (c.opened && c.lid.rotation.x > -1.9) c.lid.rotation.x -= dt * 4;
	for (const s of SHRINES) { s.crystal.rotation.y += dt * (s.active ? 2.5 : 1); s.crystal.position.y = 3.2 + Math.sin(clock * 2) * 0.3; s.beam.material.opacity = 0.16 + Math.sin(clock * 3) * 0.05; }
	beacon.material.opacity = 0.14 + Math.sin(clock * 4) * 0.05;
	for (const flag of [...VILLAGES, ...CAMPS, FORTRESS].map(z => z.flag)) {
		const pa = flag.geometry.attributes.position;
		if (!flag.userData.x0) flag.userData.x0 = Float32Array.from({ length: pa.count }, (_, i) => pa.getX(i));
		for (let i = 0; i < pa.count; i++) { const x = flag.userData.x0[i]; pa.setZ(i, Math.sin(clock * 5 + x * 2.2) * 0.18 * x); }
		pa.needsUpdate = true;
	}
}

// ============================================================== inventory (TotK-style): tabs, item grid, details, live hero view
let invOpen = false, invTab = 'weapons', invSel = 0, invItems = [];
const INV_TABS = [['weapons', '⚔️ Weapons'], ['bows', '🏹 Bows'], ['shields', '🔰 Shields'], ['armor', '🛡️ Armor'], ['materials', '🍎 Materials'], ['food', '🍲 Food'], ['key', '🔑 Key Items']];
const durColor = (f) => f > 0.5 ? '#7dff8a' : f > 0.2 ? '#ffd23f' : '#ff5a4a';
function openInv(tab) {
	if (!running || P.dead || dialogOpen || invOpen) return;
	if (UH && UH.held) uhDrop();
	if (UHS.aiming) toggleUltrahand();
	quickCancel(); P.charge = null; P.emote = null; P.aim = null; P.guard = false; P.guardK = 0; updateGear(0);
	invOpen = true; if (tab) invTab = tab; invSel = 0;
	if (document.pointerLockElement) document.exitPointerLock();
	$('inv').classList.remove('hidden'); $('hud').classList.add('hidden');
	renderInv(); sfx.ui('open');
}
function closeInv() {
	if (!invOpen) return;
	invOpen = false; $('inv').classList.add('hidden'); $('hud').classList.remove('hidden');
	sfx.ui('close'); requestLock();
}
function invList() {
	const L = [];
	if (invTab === 'weapons') {
		P.weapons.forEach((w, i) => L.push({ type: 'weapon', i, w }));
		for (let i = P.weapons.length; i < MAX_WEAPONS; i++) L.push({ type: 'empty' });
	} else if (invTab === 'bows' || invTab === 'shields') {
		const bow = invTab === 'bows', list = bow ? P.bows : P.shields;
		list.forEach((w, i) => L.push({ type: bow ? 'bow' : 'shield', i, w }));
		for (let i = list.length; i < (bow ? MAX_BOWS : MAX_SHIELDS); i++) L.push({ type: 'empty' });
		if (bow) L.push({ type: 'arrows', n: P.arrows });
	} else if (invTab === 'armor') {
		for (const slot of SLOTS) {
			L.push({ type: 'label', text: SLOT_NAMES[slot] });
			for (const id of Object.keys(ARMOR)) if (ARMOR[id].slot === slot && id in P.gear.owned) L.push({ type: 'armor', id });
		}
	} else if (invTab === 'materials') {
		for (const [id, n] of Object.entries(P.items)) if (n > 0 && INGREDIENTS[id]) L.push({ type: 'raw', id, n });
	} else if (invTab === 'food') {
		if (P.potions > 0) L.push({ type: 'potion', n: P.potions });
		const meals = {}; P.meals.forEach((m, i) => { (meals[m.name] = meals[m.name] || { m, idx: [] }).idx.push(i); });
		for (const { m, idx } of Object.values(meals)) L.push({ type: 'meal', m, n: idx.length });
	} else {
		L.push({ type: 'key', icon: '🪂', name: 'Paraglider', text: 'Press <span class="kbd">Space</span> in mid-air to glide. Hot air from fires and lava vents lifts you up.' });
		L.push({ type: 'key', icon: '✋', name: 'Ultrahand', text: 'Press <span class="kbd">F</span> to lift props. Hold one against another and press <span class="kbd">E</span> to glue them; <span class="kbd">X</span> pulls them apart.' });
		L.push({ type: 'key', icon: '🗼', name: 'Skyview Towers', text: `${P.towers.size} / ${TOWERS.length} activated. Each one reveals part of the map.` });
		L.push({ type: 'key', icon: '✨', name: 'Shrine Blessings', text: `${P.shrines.size} / ${SHRINES.length} shrines awakened: +${P.shrines.size * 15}% attack.` });
		L.push({ type: 'key', icon: '❤️', name: 'Heart-stones', text: `${P.colossi.size} / ${Object.keys(COLOSSI).length} colossi defeated: +${P.maxHpBonus || 0} max health.` });
		L.push({ type: 'key', icon: '🪙', name: 'Gold', text: `You have ${P.gold} gold. Spend it at village merchants on food, potions and armour.` });
	}
	return L;
}
function invSlotHtml(it, i) {
	if (it.type === 'label') return `<div class="slotlabel">${it.text}</div>`;
	const sel = i === invSel ? ' sel' : '';
	if (it.type === 'empty') return `<div class="slot empty${sel}" data-i="${i}"></div>`;
	if (it.type === 'weapon') { const W = WEAPONS[it.w.id], f = it.w.dur / W.dur; return `<div class="slot${sel}${it.i === P.wi ? ' eq' : ''}" data-i="${i}">${wimg(it.w.id)}<i class="dur" style="width:${f * 54}px;background:${durColor(f)}"></i></div>`; }
	if (it.type === 'bow' || it.type === 'shield') { const W = WEAPONS[it.w.id], f = it.w.dur / W.dur, on = it.i === (it.type === 'bow' ? P.bi : P.si); return `<div class="slot${sel}${on ? ' eq' : ''}" data-i="${i}">${wimg(it.w.id)}<i class="dur" style="width:${f * 54}px;background:${durColor(f)}"></i></div>`; }
	if (it.type === 'arrows') return `<div class="slot${sel}" data-i="${i}">➶<em>${it.n}</em></div>`;
	if (it.type === 'armor') { const lv = P.gear.owned[it.id]; return `<div class="slot${sel}${P.gear.eq[ARMOR[it.id].slot] === it.id ? ' eq' : ''}" data-i="${i}">${aimg(it.id)}${lv ? `<span class="stars">${'★'.repeat(lv)}</span>` : ''}</div>`; }
	if (it.type === 'raw') return `<div class="slot${sel}" data-i="${i}">${iimg(it.id)}<em>${it.n}</em></div>`;
	if (it.type === 'potion') return `<div class="slot${sel}" data-i="${i}">🧪<em>${it.n}</em></div>`;
	if (it.type === 'meal') return `<div class="slot${sel}" data-i="${i}">${iimg(it.m.icon)}<em>${it.n}</em></div>`;
	if (it.type === 'key') return `<div class="slot${sel}" data-i="${i}">${it.icon}</div>`;
	return '';
}
function invDetail(it) {
	if (!it || it.type === 'empty' || it.type === 'label') return `<h2>${['weapons', 'bows', 'shields'].includes(invTab) ? 'Empty slot' : 'Nothing here'}</h2><p>${invTab === 'weapons' ? `You can carry ${MAX_WEAPONS} weapons. Defeat bandits and open chests to find more.` : invTab === 'bows' ? `You can carry ${MAX_BOWS} bows. Archers drop theirs; merchants sell them too.` : invTab === 'shields' ? `You can carry ${MAX_SHIELDS} shields. Look in chests, or buy one from a merchant.` : invTab === 'materials' ? 'Gather apples, peppers, mint and mushrooms in the wilds.' : invTab === 'food' ? 'Cook ingredients at any fire to make meals.' : ''}</p>`;
	const btn = (label, act, alt) => `<button class="${alt ? 'alt' : ''}" data-act="${act}">${label}</button>`;
	if (it.type === 'weapon') {
		const W = WEAPONS[it.w.id], f = it.w.dur / W.dur, on = it.i === P.wi;
		return `<h2>${W.name}</h2><div class="sub">${W.kind}${W.element ? ' · ' + (W.element === 'fire' ? '🔥 fire' : '❄️ ice') : ''}</div>
			<div class="big">⚔️ ${Math.round(P.damage * W.mult)}</div>
			<p>Durability ${it.w.dur} / ${W.dur} <span style="display:inline-block;width:90px;height:6px;background:#0008;border-radius:3px;vertical-align:middle"><i style="display:block;height:100%;width:${f * 100}%;background:${durColor(f)};border-radius:3px"></i></span></p>
			<p>${W.wide ? 'Sweeps everything in front of you. ' : ''}${W.reach > 1.2 ? 'Long reach. ' : ''}${W.speed < 0.9 ? 'Slow, heavy swings.' : W.speed > 1.05 ? 'Quick strikes.' : ''}</p>
			<div class="acts">${btn(on ? 'Unequip' : 'Equip', 'primary')}${btn('Drop', 'drop', true)}</div>`;
	}
	if (it.type === 'bow' || it.type === 'shield') {
		const W = WEAPONS[it.w.id], f = it.w.dur / W.dur, bow = it.type === 'bow', on = it.i === (bow ? P.bi : P.si);
		return `<h2>${W.name}</h2><div class="sub">${bow ? 'bow' : 'shield'}</div>
			<div class="big">${bow ? `➶ ${Math.round(P.damage * W.mult)}` : `🔰 ${W.guard}`}</div>
			<p>Durability ${it.w.dur} / ${W.dur} <span style="display:inline-block;width:90px;height:6px;background:#0008;border-radius:3px;vertical-align:middle"><i style="display:block;height:100%;width:${f * 100}%;background:${durColor(f)};border-radius:3px"></i></span></p>
			<p>${bow ? 'Hold <span class="kbd">RMB</span> to draw and aim, let go to shoot. A full draw flies farther and hits harder.' : 'Hold <span class="kbd">G</span> to raise it. Blocks blows from the front; raise it just before a hit for a perfect guard.'}</p>
			<div class="acts">${btn(on ? 'Unequip' : 'Equip', 'primary')}${btn('Drop', 'drop', true)}</div>`;
	}
	if (it.type === 'arrows') return `<h2>Arrows</h2><div class="sub">×${it.n}</div><p>Shot from any bow. Buy them from merchants, take them from fallen archers, or pick up arrows stuck in the ground.</p>`;
	if (it.type === 'armor') {
		const A = ARMOR[it.id], S = SETS[A.set], lv = P.gear.owned[it.id], on = P.gear.eq[A.slot] === it.id, sb = setBonus() === A.set;
		const E = A.effect && ARMOR_EFFECTS[A.effect];
		return `<h2>${A.name}</h2><div class="sub">${SLOT_NAMES[A.slot]} · ${S.name} set · ${starStr(lv)}</div>
			<div class="big">🛡️ ${armorDef(it.id)}</div>
			${E ? `<span class="fx" style="color:${E.color}">${E.name}</span> <span style="color:#ccc;font-size:12px">${E.desc}</span>` : ''}
			<p>${S.desc}</p>
			<div class="bonus${sb ? ' on' : ''}"><b>Set bonus · ${S.bonus}</b>${sb ? ' ✔' : ''}<br>${S.bdesc}<br><small style="opacity:.7">Wear all three ${S.name} pieces.</small></div>
			${lv < MAX_STARS ? `<p style="font-size:12px;opacity:.75">Village merchants can upgrade it to ${starStr(lv + 1)} (🛡️ ${armorDef(it.id, lv + 1)}).</p>` : ''}
			<div class="acts">${btn(on ? 'Take off' : 'Wear', 'primary')}</div>`;
	}
	if (it.type === 'raw') {
		const I = INGREDIENTS[it.id];
		return `<h2>${I.name}</h2><div class="sub">Material ×${it.n}</div><div class="big">❤️ +${I.heal}</div>
			${I.effect ? `<span class="fx" style="color:${EFFECTS[I.effect].color}">${EFFECTS[I.effect].name}</span> <span style="font-size:12px;color:#ccc">${EFFECTS[I.effect].desc}</span>` : ''}
			<p>Eat it raw for a little health, or cook it at a fire for much more.</p><div class="acts">${btn('Eat', 'primary')}</div>`;
	}
	if (it.type === 'potion') return `<h2>Healing Potion</h2><div class="sub">×${it.n}</div><div class="big">❤️ +50%</div><p>Restores half your health. Tap <span class="kbd">R</span> to drink one any time.</p><div class="acts">${btn('Drink', 'primary')}</div>`;
	if (it.type === 'meal') {
		const m = it.m;
		return `<h2>${m.name}</h2><div class="sub">Meal ×${it.n}</div><div class="big">❤️ +${m.heal}</div>
			${m.effect ? `<span class="fx" style="color:${EFFECTS[m.effect].color}">${EFFECTS[m.effect].name}</span> <span style="font-size:12px;color:#ccc">${EFFECTS[m.effect].desc} · ${Math.round(m.dur / 6) / 10} min</span>` : ''}
			<p>A hot meal from the cooking pot.</p><div class="acts">${btn('Eat', 'primary')}</div>`;
	}
	if (it.type === 'key') return `<h2>${it.icon} ${it.name}</h2><div class="sub">Key item</div><p>${it.text}</p>`;
	return '';
}
function renderInv() {
	if (!invOpen) return;
	invItems = invList();
	const pickable = invItems.map((it, i) => it.type === 'label' ? -1 : i).filter(i => i >= 0);
	if (!pickable.includes(invSel)) invSel = pickable[0] ?? 0;
	const el = $('inv');
	el.querySelector('.tabs').innerHTML = INV_TABS.map(([id, name]) => `<div class="tab${id === invTab ? ' on' : ''}" data-tab="${id}">${name}</div>`).join('');
	el.querySelector('.grid').innerHTML = invItems.length ? invItems.map(invSlotHtml).join('') : '<div style="grid-column:1/-1;color:#999;padding:20px 0">Empty</div>';
	el.querySelector('.detail').innerHTML = invDetail(invItems[invSel]);
	const sb = setBonus(), effs = Object.keys(ARMOR_EFFECTS).filter(e => effectCount(e) > 0);
	el.querySelector('.inv-stats').innerHTML = `<span>❤️ <b>${Math.ceil(P.hp)}</b> / ${P.maxHp}</span><span>🛡️ <b>${totalDefense()}</b></span><span>⚔️ <b>${Math.round(P.damage * (curWeapon() ? curWeapon().mult : 1))}</b></span>`
		+ effs.map(e => `<span style="color:${ARMOR_EFFECTS[e].color}">${ARMOR_EFFECTS[e].name}</span>`).join('')
		+ (sb ? `<span class="setb">✨ ${SETS[sb].bonus}</span>` : '');
}
function invAction(act) {
	const it = invItems[invSel]; if (!it) return;
	if (act === 'drop') { if (it.type === 'weapon') dropWeaponAt(it.i); else if (it.type === 'bow' || it.type === 'shield') dropGearAt(it.type, it.i); renderInv(); return; }
	if (it.type === 'weapon') { equip(it.i === P.wi ? -1 : it.i); }
	else if (it.type === 'bow' || it.type === 'shield') equipGear(it.type, it.i);
	else if (it.type === 'armor') equipArmor(it.id);
	else if (it.type === 'raw') { const I = INGREDIENTS[it.id]; P.items[it.id]--; eat({ name: I.name, heal: I.heal, effect: I.effect, dur: 30 }); }
	else if (it.type === 'potion') drinkPotion(true);
	else if (it.type === 'meal') { const i = P.meals.findIndex(m => m.name === it.m.name); if (i >= 0) { const m = P.meals.splice(i, 1)[0]; eat(m); } }
	renderInv();
}
function invMove(d) {
	const pick = invItems.map((it, i) => it.type === 'label' ? -1 : i).filter(i => i >= 0); if (!pick.length) return;
	let k = pick.indexOf(invSel); k = Math.max(0, Math.min(pick.length - 1, k + d)); invSel = pick[k]; renderInv(); sfx.ui('move');
}
function invTabStep(d) { const i = INV_TABS.findIndex(t => t[0] === invTab); invTab = INV_TABS[(i + d + INV_TABS.length) % INV_TABS.length][0]; invSel = 0; renderInv(); sfx.uhTurn(); }
$('inv').addEventListener('click', (e) => {
	const t = e.target.closest('[data-tab]'); if (t) { invTab = t.dataset.tab; invSel = 0; renderInv(); return; }
	const s = e.target.closest('[data-i]'); if (s) { invSel = +s.dataset.i; renderInv(); return; }
	const b = e.target.closest('[data-act]'); if (b) invAction(b.dataset.act);
});
$('inv').addEventListener('dblclick', (e) => { const s = e.target.closest('[data-i]'); if (s) { invSel = +s.dataset.i; invAction('primary'); } });
function dropWeaponAt(i) {
	const w = P.weapons[i]; if (!w) return;
	const wasEq = i === P.wi;
	P.weapons.splice(i, 1);
	spawnGroundWeapon(w.id, P.pos.x + Math.sin(P.yaw) * 1.2, P.pos.z + Math.cos(P.yaw) * 1.2, w.dur);
	equip(wasEq ? -1 : P.wi > i ? P.wi - 1 : P.wi);
	log(`You drop the ${WEAPONS[w.id].name}.`);
}

// ============================================================== quick-select (hold C for weapons, Z for food): the game pauses while you choose
const QS = { kind: null, t0: 0, open: false, sel: 0, items: [], acc: 0 };
function quickItems(kind) {
	if (kind === 'weapons') return [{ type: 'none' }, ...P.weapons.map((w, i) => ({ type: 'weapon', i, w }))];
	const L = [];
	if (P.potions > 0) L.push({ type: 'potion', n: P.potions });
	const meals = {}; P.meals.forEach(m => { (meals[m.name] = meals[m.name] || { m, n: 0 }).n++; });
	for (const { m, n } of Object.values(meals)) L.push({ type: 'meal', m, n });
	for (const [id, n] of Object.entries(P.items)) if (n > 0 && INGREDIENTS[id]) L.push({ type: 'raw', id, n });
	return L;
}
function quickDown(kind) {
	if (!running || P.dead || dialogOpen || invOpen || QS.kind) return;
	QS.kind = kind; QS.t0 = performance.now(); QS.open = false; QS.acc = 0;
	QS.items = quickItems(kind); QS.sel = kind === 'weapons' ? P.wi + 1 : 0;
}
function quickShow() {
	if (!QS.items.length) { log(QS.kind === 'food' ? '🍎 You have nothing to eat. Gather ingredients or buy food from a merchant.' : '✊ You have no weapons.'); QS.kind = null; return; }
	QS.open = true; $('quick').classList.remove('hidden'); renderQuick(); sfx.uhTurn();
	if (document.pointerLockElement === null) requestLock();
}
function renderQuick() {
	const it = QS.items[QS.sel], name = (x) => x.type === 'none' ? 'Unarmed' : x.type === 'weapon' ? WEAPONS[x.w.id].name : x.type === 'potion' ? 'Healing Potion' : x.type === 'meal' ? x.m.name : INGREDIENTS[x.id].name;
	$('quick').querySelector('.qtitle').textContent = QS.kind === 'weapons' ? 'Weapons' : 'Food';
	$('quick').querySelector('.qrow').innerHTML = QS.items.map((x, i) => {
		const cls = `qi${i === QS.sel ? ' sel' : ''}${(x.type === 'weapon' && x.i === P.wi) || (x.type === 'none' && P.wi < 0) ? ' eq' : ''}`;
		if (x.type === 'none') return `<div class="${cls}" style="font-size:26px">✊</div>`;
		if (x.type === 'weapon') { const f = x.w.dur / WEAPONS[x.w.id].dur; return `<div class="${cls}">${wimg(x.w.id)}<i style="width:${f * 44}px;background:${durColor(f)}"></i></div>`; }
		if (x.type === 'potion') return `<div class="${cls}" style="font-size:26px">🧪<em>${x.n}</em></div>`;
		return `<div class="${cls}">${iimg(x.type === 'meal' ? x.m.icon : x.id)}<em>${x.n}</em></div>`;
	}).join('');
	$('quick').querySelector('.qname').textContent = it ? name(it) : '';
	$('quick').querySelector('.qhelp').innerHTML = `Mouse / wheel / <span class="kbd">A</span><span class="kbd">D</span> to choose · release <span class="kbd">${QS.kind === 'weapons' ? 'C' : 'Z'}</span> to ${QS.kind === 'weapons' ? 'equip' : 'eat'}`;
}
function quickMove(d) {
	if (!QS.kind) return; if (!QS.open) quickShow(); if (!QS.open) return;
	const n = Math.max(0, Math.min(QS.items.length - 1, QS.sel + d)); if (n !== QS.sel) { QS.sel = n; renderQuick(); sfx.uhTurn(); }
}
function quickUp(kind) {
	if (QS.kind !== kind) return;
	const wasOpen = QS.open, it = QS.items[QS.sel];
	quickCancel();
	if (kind === 'weapons') {
		if (!wasOpen) { cycleWeapon(); return; }
		const i = it.type === 'none' ? -1 : it.i;
		if (i !== P.wi) { equip(i); const w = curWeapon(); log(w ? `${wimg(w.id)} Equipped <b>${w.name}</b>` : 'You put your weapon away.'); }
	} else if (wasOpen && it) {
		if (it.type === 'potion') drinkPotion(true);
		else if (it.type === 'meal') { const i = P.meals.findIndex(m => m.name === it.m.name); if (i >= 0) eat(P.meals.splice(i, 1)[0]); }
		else { const I = INGREDIENTS[it.id]; P.items[it.id]--; eat({ name: I.name, heal: I.heal, effect: I.effect, dur: 30 }); }
	}
}
function quickCancel() { QS.kind = null; QS.open = false; $('quick').classList.add('hidden'); }

// ============================================================== stamina wheel beside the hero (TotK-style)
let stWheelT = 0;
function updateStaminaWheel(dt) {
	const el = $('stwheel');
	const using = P.stamina < 99.5 || P.exhausted;
	stWheelT = using ? 1.1 : stWheelT - dt;
	const vis = stWheelT > 0 && !P.dead && !invOpen;
	el.style.opacity = vis ? 1 : 0;
	if (stWheelT < -0.6) return;
	_proj.set(P.pos.x, P.pos.y + (P.mounted ? 2.7 : 1.55), P.pos.z).project(camera);
	const sx = (_proj.x * 0.5 + 0.5) * innerWidth, sy = (-_proj.y * 0.5 + 0.5) * innerHeight;
	const off = THREE.MathUtils.clamp(260 / Math.max(2, camera.position.distanceTo(P.pos)), 30, 90);
	el.style.left = (sx + off) + 'px'; el.style.top = (sy - off * 0.3) + 'px';
	el.querySelector('.fg').style.strokeDashoffset = 106.8 * (1 - Math.max(0, P.stamina) / 100);
	el.classList.toggle('ex', !!P.exhausted); el.classList.toggle('low', !P.exhausted && P.stamina < 30); el.classList.toggle('endure', P.buffs.endure > 0);
}

// ============================================================== combat extras: charged spin attack, side hop & backflip, attack glints
function updateCharge(dt) {
	const w = curWeapon();
	if (P.charge && (!P.lmbDown || !w || P.mounted || P.dead || UHS.aiming || !P.onGround)) { if (!P.lmbDown && P.charge.t >= 0.6 && w && !P.dead) spinAttack(); P.charge = null; }
	if (!P.charge && P.lmbDown && w && !P.attack.active && !P.spin && P.onGround && !P.mounted && !UHS.aiming && clock - P.lmbT > 0.32 && P.stamina > 10) {
		P.charge = { t: 0 }; hint('charge', '🌀 Keep holding the mouse button to charge a <b>spin attack</b>, then let go!');
	}
	if (P.charge) {
		const before = P.charge.t; P.charge.t += dt;
		P.stamina -= 14 * dt * (P.buffs.endure > 0 ? 0.5 : 1); P.staminaDelay = 0.6;
		if (P.stamina <= 0) { P.stamina = 0; P.exhausted = true; P.charge = null; return; }
		if (before < 0.6 && P.charge.t >= 0.6) { sfx.tone(880, 0.15, 'triangle', 0.12); sfx.tone(1320, 0.25, 'triangle', 0.1, null, 0.08); }
		if (P.weaponTip && Math.random() < dt * (P.charge.t >= 0.6 ? 40 : 15)) { P.weaponTip.getWorldPosition(_v1); particles.emit(_v1, { count: 1, color: P.charge.t >= 0.6 ? 0xffe070 : 0xffffff, speed: 0.6, life: 0.3, size: P.charge.t >= 0.6 ? 0.4 : 0.22 }); }
	}
	if (P.spin) {
		P.spin.t += dt;
		if (!P.spin.hit && P.spin.t > 0.08) {
			P.spin.hit = true;
			const reach = w ? w.reach : 0, R = 2.9 + reach; let hits = 0;
			for (const e of enemies) {
				if (e.dead || e.hidden) continue;
				const dx = e.root.position.x - P.pos.x, dz = e.root.position.z - P.pos.z, d = Math.hypot(dx, dz);
				if (d > R + e.T.radius || Math.abs(e.y - P.pos.y) > 2.5) continue;
				damageEnemy(e, P.damage * (w ? w.mult : 1) * 2.2, dx / (d || 1), dz / (d || 1), 14, 5);
				if (w && w.element) applyElement(e, w.element);
				hits++;
			}
			particles.ring({ x: P.pos.x, y: P.pos.y + 0.9, z: P.pos.z }, 1, { count: 40, color: 0xffe9a8, out: 12, size: 0.5, life: 0.35 });
			if (hits) { wearWeapon(); hitStop = 0.12; shake = Math.max(shake, 0.45); sfx.crit(); }
		}
		if (P.spin.t >= P.spin.dur) P.spin = null;
	}
}
function spinAttack() {
	P.spin = { t: 0, dur: 0.42, hit: false }; P.attack.active = false; sfx.whoosh(); sfx.dash();
	P.anim.play('punch', { once: true, fade: 0.05, ts: 1.6, force: true });
}
// with lock-on, Space + A/D side-hops and Space + S (or no direction) backflips; both dodge attacks
function lockHop() {
	const left = !!keys.KeyA, right = !!keys.KeyD, fwd = !!keys.KeyW;
	if (fwd && !left && !right) return false;
	const e = P.lock, dx = e.root.position.x - P.pos.x, dz = e.root.position.z - P.pos.z, l = Math.hypot(dx, dz) || 1, fx = dx / l, fz = dz / l;
	let dir, kind;
	if (left !== right) { const s = right ? 1 : -1; dir = { x: -fz * s, z: fx * s }; kind = 'side'; }
	else { dir = { x: -fx, z: -fz }; kind = 'back'; }
	P.hop = { t: 0, dur: kind === 'back' ? 0.5 : 0.36, dir, kind, side: right ? 1 : -1 };
	P.vy = kind === 'back' ? 8.5 : 6; P.onGround = false; P.iframes = 0.32; P.perfectT = 0.3; P.emote = null; P.attack.active = false;
	P.anim.play('jump', { once: true, ts: 1.6, fade: 0.05, force: true }); sfx.jump(); sfx.dash();
	hint('hop', '🤸 Side hop or backflip right as an enemy strikes for a <b>Perfect Dodge</b> and a Flurry Rush!');
	return true;
}
function enemyGlints() {
	for (const e of enemies) {
		if (e.dead) { e._act = null; continue; }
		if (e.action !== e._act) {
			if ((e.action === 'windup' || e.action === 'aim' || e.action === 'charge') && Math.hypot(e.root.position.x - P.pos.x, e.root.position.z - P.pos.z) < 40) {
				const big = e.action === 'charge' || e.type === 'boss' || e.T.heavy;
				const hp = { x: e.root.position.x, y: e.y + e.T.height * (e.T.scale || 1) * 0.95, z: e.root.position.z };
				particles.emit(hp, { count: 1, color: big ? 0xff4a3a : 0xffe070, speed: 0, life: 0.35, size: big ? 1.6 : 1.0 });
				particles.emit(hp, { count: 6, color: big ? 0xff6a4a : 0xfff2b0, speed: 4, life: 0.25, size: 0.25 });
				if (e.aggro) sfx.glint();
			}
			e._act = e.action;
		}
	}
}

// ============================================================== step 5: Ultrahand
// F toggles the power. Aim at a crate, plank, log, slab or boulder and left-click to lift it; it
// follows the crosshair. Wheel pushes or pulls it, right-click turns it, left-click lets go.
// Swing it around and let go to throw it. Anything moving fast hurts the enemies it hits.
let UH = null;
const UHS = { aiming: false, nearT: 0 };
function setUltrahandUI() {
	$('crosshair').classList.toggle('uh', UHS.aiming);
	$('crosshair').classList.toggle('tgt', !!(UH && (UH.target || UH.held)));
	$('eq-uh').classList.toggle('on', UHS.aiming);
	const h = $('uhhelp');
	h.classList.toggle('hidden', !UHS.aiming);
	h.innerHTML = UH && UH.held
		? (UH.glueTarget ? '<span class="kbd">E</span> <b style="color:#c8ff4a">GLUE</b> · ' : '') + '<span class="kbd">LMB</span> let go · <span class="kbd">Wheel</span> push / pull · <span class="kbd">RMB</span> turn · <span class="kbd">Shift</span>+<span class="kbd">RMB</span> tip' + (UH.held.parts.length > 1 ? ' · <span class="kbd">X</span> separate' : '')
		: UH && UH.target ? `<span class="kbd">LMB</span> lift the ${UH.target.parts.length > 1 ? 'contraption' : UH.target.kind} <span style="opacity:.75">(${UH.weightWord(UH.target)})</span> · <span class="kbd">F</span> put away` : 'Aim at a crate, plank, log or boulder · <span class="kbd">F</span> put away';
}
function toggleUltrahand() {
	if (!UH || P.dead) return;
	if (!UHS.aiming && P.mounted) { log('✋ Dismount to use <b>Ultrahand</b>.'); return; }
	if (UH.held) uhDrop();
	UHS.aiming = !UHS.aiming;
	if (UHS.aiming) { sfx.uhOn(); P.emote = null; hint('uh-on', '✋ <b>Ultrahand</b>: aim at a prop and <span class="kbd">LMB</span> to lift it. Stack crates, lay planks over water, throw boulders at bandits!'); }
	else { sfx.uhOff(); UH.target = null; }
	setUltrahandUI();
}
function uhClick() {
	if (!UH) return;
	if (UH.held) { uhDrop(); setUltrahandUI(); return; }
	const t = UH.target;
	if (!t) return;
	if (t === P.onProp) { log("✋ You can't lift what you're standing on."); return; }
	UH.grab(t, camera, P.pos); sfx.uhGrab();
	t.mesh.getWorldPosition(_v1); particles.emit(_v1, { count: 18, color: 0x5dffb4, speed: 3, life: 0.5, size: 0.3, spread: 0.8 });
	setUltrahandUI();
}
function uhDrop() { const p = UH.release(); UH.glueTarget = null; if (p) { sfx.uhDrop(); p.hitCd = 0.15; } }
function uhGlue() {
	const g = UH.glueTarget;
	if (!g) { log('✋ Hold it right up against another prop (watch for the glowing green blob) to glue them together.'); return; }
	if (!UH.glue(g)) return;
	UH.glueTarget = null;
	sfx.uhGlue(); particles.emit(g.point, { count: 26, color: 0xc8ff4a, speed: 3, life: 0.6, size: 0.35, spread: 0.3 });
	log(`🟩 Glued! This contraption has ${UH.held.parts.length} parts.`, '#c8ff4a');
	hint('glue-tip', '🛶 Glued props move as one. Glue logs into a raft, planks into a long bridge, or crates into a tower. Press <span class="kbd">X</span> while holding to pull it apart.');
	setUltrahandUI();
}
function uhUnglue() {
	const h = UH.held; if (!h || h.parts.length < 2) return;
	const pos = h.body.position;
	particles.emit({ x: pos.x, y: pos.y, z: pos.z }, { count: 30, color: 0x5dffb4, speed: 6, life: 0.5, size: 0.3 });
	UH.unglue(h); UH.glueTarget = null; sfx.uhOff(); log('✋ You pulled the contraption apart.'); setUltrahandUI();
}
const _uhAxis = new THREE.Vector3();
function uhTurn(tip) {
	if (tip) { camera.getWorldDirection(_uhAxis); _uhAxis.set(-_uhAxis.z, 0, _uhAxis.x).normalize(); } // camera right
	else _uhAxis.set(0, 1, 0);
	UH.turn(_uhAxis, Math.PI / 4); sfx.uhTurn();
}
function updateUltrahand(dt) {
	if (!UH || !running) return;
	if (UHS.aiming && (P.dead || P.mounted)) { if (UH.held) uhDrop(); UHS.aiming = false; UH.target = null; setUltrahandUI(); }
	const hadTarget = UH.target;
	if (UHS.aiming && !UH.held) { const h = UH.pick(camera); UH.target = h && h.prop !== P.onProp ? h.prop : null; }
	else UH.target = null;
	if (UH.held) {
		const b = UH.held.body.position;
		if (Math.hypot(b.x - P.pos.x, b.y - P.pos.y, b.z - P.pos.z) > 24) { uhDrop(); cues.bubble('<span class="no">✋</span>'); }
		else UH.setHoldPoint(camera, P.pos);
	}
	const hadGlue = !!UH.glueTarget;
	UH.glueTarget = UH.held ? UH.findGlue() : null;
	if (!!UH.glueTarget !== hadGlue) setUltrahandUI();
	if (UH.glueTarget && !hadGlue) hint('glue', '🟩 They\'re touching! Press <span class="kbd">E</span> to <b>glue</b> them together.');
	if (UH.target !== hadTarget) setUltrahandUI();
	UH.update(dt, P.pos, { x: P.vx + P.kx, y: P.vy, z: P.vz + P.kz });
	// fast props hurt whoever they hit, and thud when they land
	for (const p of UH.props) {
		if (!p.inWorld) continue;
		const v = p.body.velocity, sp = v.length();
		if (p.lastSp > 6 && sp < p.lastSp * 0.5) { const d = P.pos.distanceTo(p.mesh.position); sfx.thud(p.lastSp / 16 * Math.min(1, p.K.mass / 30), d); if (p.lastSp > 9) dust.emit(p.mesh.position, { count: 6, color: 0x9a8a70, speed: 2.5, life: 0.5, size: 0.7, alpha: 0.5 }); }
		p.lastSp = sp;
		if (sp < 7 || p.hitCd > 0) continue;
		const pp = p.body.position;
		for (const e of enemies) {
			if (e.dead || e.hidden) continue;
			const ep = e.root.position, dx = ep.x - pp.x, dz = ep.z - pp.z, dy = pp.y - ep.y, rr = e.T.radius + p.K.h + 0.5;
			if (dx * dx + dz * dz > rr * rr || dy < -0.6 || dy > e.T.height + p.K.h) continue;
			const dmg = p.K.dmg * sp * (p === UH.held ? 0.6 : 1) * (1 + 0.15 * P.shrines.size);
			damageEnemy(e, dmg, v.x / sp, v.z / sp, Math.min(18, sp * 0.9), Math.min(8, sp * 0.4));
			sfx.hit(1.2); shake = Math.max(shake, 0.25); hitStop = Math.max(hitStop, 0.04);
			p.hitCd = 0.6;
			p.body.velocity.scale(0.6, p.body.velocity);
			hint('uh-hit', '💥 Props hit hard! Drop boulders from above or fling crates to crush bandits.');
			break;
		}
	}
	let palm = null;
	if (UH.held && P.palm) { P.palm.getWorldPosition(_v1); palm = _v1; if (Math.random() < dt * 25) particles.emit(UH.held.mesh.position, { count: 1, color: 0x5dffb4, speed: 1.2, life: 0.5, size: 0.22, spread: 1 }); }
	UH.updateFx(camera, palm, clock);
	// first time near the builder's yard
	if (UH.yard && (UHS.nearT -= dt) <= 0) { UHS.nearT = 1; if (Math.hypot(P.pos.x - UH.yard.x, P.pos.z - UH.yard.z) < 14) hint('uh-yard', "🪵 The builder's yard! Press <span class=\"kbd\">F</span> for <b>Ultrahand</b>, then lift and stack the crates and planks."); }
}

// ============================================================== camera
const CAM_DIST = 3.5; // the camera stays at its closest zoom; the wheel no longer zooms
const cam = { yaw: Math.PI, pitch: 0.3, dist: CAM_DIST, target: new THREE.Vector3() };
// ---- indoors: while the hero is inside a house, its roof is hidden from the camera (it still casts shade) and the
// camera is kept inside the walls, so you can see the room.
let indoor = null, indoorK = 0;
function houseAt(x, z, m = 0) {
	for (const h of HOUSES) {
		const dx = x - h.x, dz = z - h.z; if (dx * dx + dz * dz > (h.hw + h.hd) ** 2) continue;
		const c = Math.cos(h.rot), s = Math.sin(h.rot), lx = dx * c - dz * s, lz = dx * s + dz * c;
		if (Math.abs(lx) < h.hw - m && Math.abs(lz) < h.hd - m) return h;
	}
	return null;
}
function indoorCamera(pos) {
	const h = running && !P.cave ? houseAt(P.pos.x, P.pos.z, 0.15) : null;
	if (h !== indoor) {
		if (indoor) indoor.roof.forEach(m => m.layers.set(0));
		if (h) h.roof.forEach(m => m.layers.set(ROOF_HIDDEN_LAYER));
		indoor = h;
	}
	if (!h) return;
	const c = Math.cos(h.rot), s = Math.sin(h.rot), dx = pos.x - h.x, dz = pos.z - h.z;
	const lx = THREE.MathUtils.clamp(dx * c - dz * s, -(h.hw - 0.45), h.hw - 0.45), lz = THREE.MathUtils.clamp(dx * s + dz * c, -(h.hd - 0.45), h.hd - 0.45);
	pos.x = h.x + lx * c + lz * s; pos.z = h.z - lx * s + lz * c;
}
function updateCamera(dt) {
	if (!running) {
		const t = performance.now() * 0.00004;
		const v = VILLAGES[0];
		camera.position.set(v.x + Math.sin(t) * 75, v.h + 32, v.z + Math.cos(t) * 75);
		camera.lookAt(v.x, v.h + 4, v.z);
		return;
	}
	if (invOpen) { // face the hero, like the inventory screen in TotK
		const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw);
		_v2.set(P.pos.x + fx * 3.3, P.pos.y + 1.15, P.pos.z + fz * 3.3);
		camera.position.lerp(_v2, 1 - Math.exp(-10 * dt)); camera.lookAt(P.pos.x, P.pos.y + 0.85, P.pos.z);
		return;
	}
	const tgt = _v1.set(P.pos.x, P.pos.y + (P.mounted ? 2.5 : 1.25), P.pos.z);
	// Ultrahand: over-the-shoulder view so the crosshair isn't on the hero
	cam.shoulder = THREE.MathUtils.lerp(cam.shoulder || 0, UHS.aiming || P.aim ? 1 : 0, 1 - Math.exp(-8 * dt));
	cam.aimK = THREE.MathUtils.lerp(cam.aimK || 0, P.aim ? 1 : 0, 1 - Math.exp(-8 * dt));
	if (cam.shoulder > 0.001) { tgt.x += Math.cos(cam.yaw) * 1.3 * cam.shoulder; tgt.z -= Math.sin(cam.yaw) * 1.3 * cam.shoulder; tgt.y += 0.45 * cam.shoulder; }
	cam.target.lerp(tgt, 1 - Math.exp(-18 * dt));
	if (cam.target.distanceTo(tgt) > 5) cam.target.copy(tgt);
	const d = cam.dist * (P.mounted ? 1.35 : 1) * (1 - 0.3 * (cam.shoulder || 0)) * (1 - 0.3 * (cam.aimK || 0));
	const cp = Math.cos(cam.pitch);
	const pos = _v2.set(Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp).multiplyScalar(d).add(cam.target);
	const gh = Math.max(getHeight(pos.x, pos.z), 0) + 0.6;
	if (pos.y < gh) pos.y = gh;
	indoorCamera(pos);
	if (P.cave) {
		const c = P.cave;
		for (let k = 0; k < 12; k++) {
			const hd = Math.hypot(pos.x - c.cx, pos.z - c.cz), ceil = c.floor + (c.r + 1) * 0.5 * Math.sqrt(Math.max(0, 1 - (hd / (c.r + 1)) ** 2)) - 1.2;
			if (hd < c.r - 1.5 && pos.y < ceil) break;
			pos.lerp(cam.target, 0.2);
		}
	}
	camera.position.copy(pos);
	if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake; camera.position.z += (Math.random() - 0.5) * shake; shake = Math.max(0, shake - dt * 2.2); }
	camera.lookAt(cam.target);
}

// ============================================================== input
addEventListener('keydown', (e) => {
	if (e.repeat) return;
	keys[e.code] = true;
	if (!running) return;
	if (invOpen) {
		e.preventDefault();
		switch (e.code) {
			case 'Tab': case 'KeyI': case 'KeyB': case 'Escape': closeInv(); break;
			case 'KeyQ': invTabStep(-1); break; case 'KeyE': invTabStep(1); break;
			case 'KeyA': case 'ArrowLeft': invMove(-1); break; case 'KeyD': case 'ArrowRight': invMove(1); break;
			case 'KeyW': case 'ArrowUp': invMove(-6); break; case 'KeyS': case 'ArrowDown': invMove(6); break;
			case 'Enter': case 'Space': invAction('primary'); break;
			case 'KeyX': invAction('drop'); break;
		}
		return;
	}
	if (QS.kind) {
		if (e.code === 'KeyA' || e.code === 'ArrowLeft') { quickMove(-1); return; }
		if (e.code === 'KeyD' || e.code === 'ArrowRight') { quickMove(1); return; }
		if (e.code === 'Escape') { quickCancel(); return; }
		if (QS.open) return;
	}
	if (dialogOpen) {
		const n = parseInt(e.key); if (n >= 1 && n <= dialogOptions.length && !dialogOptions[n - 1].disabled) dialogOptions[n - 1].action();
		if (e.code === 'Escape' || e.code === 'KeyE') closeDialog();
		return;
	}
	switch (e.code) {
		case 'Space': jump(); e.preventDefault(); break;
		case 'KeyE': if (UH && UH.held) uhGlue(); else interact(); break;
		case 'KeyQ': dash(); break;
		case 'KeyR': drinkPotion(); break;
		case 'KeyH': if (!P.mounted && !P.dead) { P.emote = P.emote ? null : 'dance'; if (P.emote) sfx.voice('yay'); } break;
		case 'KeyM': mapOpen = !mapOpen; $('bigmap').classList.toggle('hidden', !mapOpen); sfx.ui('map'); break;
		case 'KeyV': if (!P.mounted && !P.dead) { P.emote = 'wave'; sfx.voice('hello'); } break;
		case 'KeyC': quickDown('weapons'); break;
		case 'KeyZ': quickDown('food'); break;
		case 'KeyX': if (UH && UH.held) uhUnglue(); else dropCurrentWeapon(); break;
		case 'Tab': e.preventDefault(); openInv(); break;
		case 'KeyT': toggleLock(); break;
		case 'KeyB': case 'KeyI': openInv(e.code === 'KeyB' ? 'food' : null); break;
		case 'KeyF': toggleUltrahand(); break;
	}
});
addEventListener('keyup', (e) => {
	keys[e.code] = false;
	if (e.code === 'KeyC') quickUp('weapons');
	if (e.code === 'KeyZ') quickUp('food');
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
renderer.domElement.addEventListener('mousedown', (e) => {
	if (!running || dialogOpen) return;
	if (!locked) { requestLock(); }
	sfx.init();
	if (QS.open) return;
	if (e.button === 0) { P.lmbDown = true; P.lmbT = clock; if (UHS.aiming) uhClick(); else attackPressed(); }
	else if (e.button === 1) { toggleLock(); e.preventDefault(); }
	else if (e.button === 2 && UH && UH.held) uhTurn(e.shiftKey);
	else if (e.button === 2 && !UHS.aiming) bowDown();
});
addEventListener('mouseup', (e) => { if (e.button === 0) P.lmbDown = false; if (e.button === 2) bowUp(); });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('mousemove', (e) => {
	if (!running || !locked || dialogOpen || invOpen) return;
	if (QS.open) { QS.acc += e.movementX; if (Math.abs(QS.acc) > 70) { quickMove(Math.sign(QS.acc)); QS.acc = 0; } return; }
	cam.yaw -= e.movementX * 0.0024;
	cam.pitch = Math.max(-0.35, Math.min(1.25, cam.pitch + e.movementY * 0.002));
});
addEventListener('wheel', (e) => { if (QS.open) { quickMove(Math.sign(e.deltaY)); return; } if (invOpen) return; if (running && UH && UH.held) { UH.nudge(-Math.sign(e.deltaY) * 0.8); return; } }, { passive: true });
document.addEventListener('pointerlockchange', () => {
	locked = document.pointerLockElement === renderer.domElement;
	if (!locked && running && !dialogOpen && !invOpen && !QS.open && !P.dead) { paused = true; $('pause').classList.remove('hidden'); }
});
for (const k of ['music', 'sfx']) { const el = $('vol-' + k); el.value = sfx.vol[k]; el.oninput = () => { sfx.init(); sfx.setVolume(k, +el.value); if (k === 'sfx') sfx.ui('move'); }; }
$('btn-resume').onclick = () => { paused = false; $('pause').classList.add('hidden'); requestLock(); };
$('btn-save').onclick = () => saveGame();
addEventListener('resize', () => {
	camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
	renderer.setSize(window.innerWidth, window.innerHeight);
	particles.mat.uniforms.uScale.value = dust.mat.uniforms.uScale.value = window.innerHeight / 2;
});

// ============================================================== touch controls (phones and tablets)
// Left thumb: a floating stick wherever it lands. Right thumb: drag anywhere to look, buttons for actions.
// Buttons mostly press the same keys as the keyboard, so every mode (inventory, quick-select, dialogs, Ultrahand) just works.
const STICK = { on: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
const press = (code) => dispatchEvent(new KeyboardEvent('keydown', { code, key: code }));
const release = (code) => dispatchEvent(new KeyboardEvent('keyup', { code, key: code }));
function setupTouch() {
	document.body.classList.add('touch');
	const T = document.createElement('div'); T.id = 'touch'; T.className = 'hidden';
	T.innerHTML = `<div id="tstick"><i></i></div>
		<div class="tbig">
			<button data-t="atk" class="t-atk">⚔️</button><button data-t="jump" class="t-jump">⤒</button>
			<button data-t="dash" class="t-dash">💨</button><button data-t="act" class="t-act">✋</button>
			<button data-t="sprint" class="t-sprint">🏃</button>
		</div>
		<div class="ttop"><button data-t="uh" title="Ultrahand">🟩</button><button data-t="wpn" title="Weapons (hold &amp; slide)">🗡️</button><button data-t="food" title="Food (hold &amp; slide)">🍎</button><button data-t="pot" title="Potion">🧪</button><button data-t="lock" title="Lock on">🎯</button><button data-t="unglue" class="t-ctx" title="Unglue / drop">✂️</button><i></i><button data-t="inv">🎒</button><button data-t="map">🗺️</button><button data-t="menu">⏸</button></div>`;
	$('hud').appendChild(T);
	const knob = T.querySelector('#tstick'), dot = knob.querySelector('i'), R = 56;
	const look = { id: null, x: 0, y: 0 }, held = new Map(); // pointerId -> button name
	const KEY = { jump: 'Space', dash: 'KeyQ', act: 'KeyE', pot: 'KeyR', lock: 'KeyT', uh: 'KeyF', inv: 'Tab', map: 'KeyM', unglue: 'KeyX', wpn: 'KeyC', food: 'KeyZ', sprint: 'ShiftLeft' };
	const down = (name, e) => {
		sfx.init();
		if (name === 'atk') { if (!running || dialogOpen || QS.open) return; P.lmbDown = true; P.lmbT = clock; if (UHS.aiming) uhClick(); else attackPressed(); return; }
		if (name === 'menu') { if (running && !P.dead) { paused = !paused; $('pause').classList.toggle('hidden', !paused); } return; }
		if (name === 'sprint') { keys.ShiftLeft = true; return; }
		if (name === 'wpn' || name === 'food') { held.set(e.pointerId, { name, x: e.clientX, acc: 0 }); }
		press(KEY[name]);
	};
	const up = (name) => {
		if (name === 'atk') P.lmbDown = false;
		else if (name === 'sprint') keys.ShiftLeft = false;
		else if (KEY[name]) release(KEY[name]);
	};
	for (const b of T.querySelectorAll('button')) {
		const name = b.dataset.t;
		b.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // no follow-up click landing on whatever the button opened
		b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch { /* already lifted */ } b.classList.add('on'); down(name, e); });
		const end = (e) => { b.classList.remove('on'); held.delete(e.pointerId); up(name); };
		b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
		b.addEventListener('pointermove', (e) => { // hold a quick-select button and slide sideways to pick
			const h = held.get(e.pointerId); if (!h) return;
			h.acc += e.clientX - h.x; h.x = e.clientX;
			if (Math.abs(h.acc) > 34) { quickMove(Math.sign(h.acc)); h.acc = 0; }
		});
	}
	// the screen itself: left 40% is the stick, the rest is look
	const canvas = renderer.domElement;
	canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // no fake mouse clicks (they would attack)
	canvas.addEventListener('pointerdown', (e) => {
		if (e.pointerType === 'mouse' || !running) return;
		sfx.init(); try { canvas.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
		if (e.clientX < innerWidth * 0.4 && STICK.id === null) {
			Object.assign(STICK, { id: e.pointerId, on: true, ox: e.clientX, oy: e.clientY, x: 0, y: 0 });
			knob.style.left = e.clientX + 'px'; knob.style.top = e.clientY + 'px'; knob.classList.add('on'); dot.style.transform = '';
		} else if (look.id === null) Object.assign(look, { id: e.pointerId, x: e.clientX, y: e.clientY });
	});
	canvas.addEventListener('pointermove', (e) => {
		if (e.pointerId === STICK.id) {
			let dx = e.clientX - STICK.ox, dy = e.clientY - STICK.oy; const d = Math.hypot(dx, dy);
			if (d > R) { dx *= R / d; dy *= R / d; }
			STICK.x = dx / R; STICK.y = dy / R; dot.style.transform = `translate(${dx}px, ${dy}px)`;
		} else if (e.pointerId === look.id) {
			const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY;
			if (!running || dialogOpen || invOpen) return;
			if (QS.open) { QS.acc += dx; if (Math.abs(QS.acc) > 34) { quickMove(Math.sign(QS.acc)); QS.acc = 0; } return; }
			cam.yaw -= dx * 0.0065;
			cam.pitch = Math.max(-0.35, Math.min(1.25, cam.pitch + dy * 0.005));
		}
	});
	const lift = (e) => {
		if (e.pointerId === STICK.id) { Object.assign(STICK, { id: null, on: false, x: 0, y: 0 }); knob.classList.remove('on'); }
		if (e.pointerId === look.id) look.id = null;
	};
	canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
	// big map and inventory close with a tap; the pause menu resumes without a pointer lock
	$('bigmap').addEventListener('click', () => { if (mapOpen) press('KeyM'); });
	const x = document.createElement('button'); x.className = 'inv-close'; x.textContent = '✕'; x.onclick = () => closeInv(); $('inv').appendChild(x);
	// a tap on the start button goes full screen and holds landscape where the browser allows it
	for (const id of ['btn-new', 'btn-continue']) $(id).addEventListener('click', () => {
		const de = document.documentElement;
		try { const r = (de.requestFullscreen || de.webkitRequestFullscreen)?.call(de, { navigationUI: 'hide' }); r?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {}); } catch { /* not allowed */ }
	});
	return T;
}
const TOUCH_UI = TOUCH ? setupTouch() : null;
function updateTouchUI() { // show the pad only while playing; the unglue button only while holding something
	if (!TOUCH_UI) return;
	TOUCH_UI.classList.toggle('hidden', !running || P.dead || invOpen);
	TOUCH_UI.classList.toggle('uh-held', !!(UH && UH.held));
	TOUCH_UI.classList.toggle('dialog', dialogOpen);
	TOUCH_UI.classList.toggle('mounted', !!P.mounted);
}

// ============================================================== start
function startGame(fromSave) {
	const s = fromSave ? save : null;
	if (!fromSave) localStorage.removeItem(SAVE_KEY);
	if (s) {
		Object.assign(P, { lvl: s.lvl, xp: s.xp, gold: s.gold, potions: s.potions, fist: s.fist, armor: s.armor, respawn: s.respawn || 'oakvale', kills: s.kills || 0 });
		P.shrines = new Set(s.shrines); P.rewarded = new Set(s.rewarded); P.chests = new Set(s.chests);
		bossDefeated = !!s.boss; dayTime = s.dayTime ?? 0.3; dayCount = s.dayCount || 1;
		for (const sh of SHRINES) if (P.shrines.has(sh.id)) { sh.active = true; sh.beam.material.color.setHex(0xffcc55); sh.crystal.material.color.setHex(0xffd36a); sh.crystal.material.emissive.setHex(0xffa500); }
		for (const c of CHESTS) if (P.chests.has(c.id)) { c.opened = true; c.lid.rotation.x = -1.9; }
	}
	if (s && s.gear && s.gear.owned) {
		P.gear.owned = Object.fromEntries(Object.entries(s.gear.owned).filter(([id]) => ARMOR[id]));
		for (const sl of SLOTS) P.gear.eq[sl] = s.gear.eq && ARMOR[s.gear.eq[sl]] && s.gear.eq[sl] in P.gear.owned ? s.gear.eq[sl] : null;
	}
	if (!s) { P.gear = { owned: {}, eq: { head: null, body: null, legs: null } }; P.hasGlider = false; P.tutCooked = false; TUT.on = true; TUT.i = 0; }
	else if (s.tut === undefined || s.tut === 'done') { TUT.on = false; P.hasGlider = s.hasGlider ?? true; }
	else { TUT.on = true; TUT.i = Math.min(s.tut, TSTEPS.length - 1); P.hasGlider = !!s.hasGlider; P.tutCooked = !!s.tutCooked; }
	populateCamps(s ? s.camps : []);
	createPlayer();
	if (s && Array.isArray(s.weapons)) { P.weapons = s.weapons.filter(w => WEAPONS[w.id] && !isGear(w.id)).slice(0, MAX_WEAPONS); equip(s.wi ?? -1); } else updateWeaponUI();
	if (s) { P.bows = (s.bows || []).filter(w => WEAPONS[w.id]); P.bi = Math.min(s.bi ?? -1, P.bows.length - 1); P.shields = (s.shields || []).filter(w => WEAPONS[w.id]); P.si = Math.min(s.si ?? -1, P.shields.length - 1); P.arrows = s.arrows || 0; P.gotBow = !!s.gotBow; }
	refreshGearModels(); updateGearUI();
	if (s) { if (s.items) P.items = s.items; if (Array.isArray(s.meals)) P.meals = s.meals; if (s.buffs) Object.assign(P.buffs, s.buffs); }
	if (s) { P.towers = new Set(s.towers || []); P.caves = new Set(s.caves || []); P.colossi = new Set(s.colossi || []); P.maxHpBonus = s.maxHpBonus || 0; if (s.fog) fogFromString(s.fog); }
	for (const t of TOWERS) if (P.towers.has(t.id)) { t.active = true; t.crystalMat.emissive.setHex(0x3dffa8); t.crystalMat.color.setHex(0xb8ffd8); t.padMat.color.setHex(0x3dffa8); t.beam.material.color.setHex(0x3dffa8); }
	reveal(VILLAGES[0].x, VILLAGES[0].z, 140);
	scatterWeapons();
	scatterIngredients();
	populateCaves();
	spawnColossi();
	P.warden = !!(s && s.warden);
	spawnMonsters();
	P.hp = P.maxHp;
	cam.yaw = Math.PI; cam.target.copy(P.pos);
	running = true; paused = false;
	$('title').classList.add('hidden'); $('hud').classList.remove('hidden');
	sfx.init(); requestLock();
	if (TUT.on) { startTutorial(!!s); return; }
	const v = VILLAGES.find(v => v.id === P.respawn) || VILLAGES[0];
	banner(v.name, s ? 'Welcome back' : 'Free Emberfall Isle from Warlord Vex', 4);
	log('Use <span class="kbd">WASD</span> to move and the mouse to look. Talk to the <b>Elder</b> by the well for guidance.');
	log('Wild horses graze around the villages — press <span class="kbd">E</span> near one to ride.');
}

async function init() {
	const grassTex = texLoader.load('assets/textures/grass.jpg');
	const waterNormals = texLoader.load('assets/textures/waternormals.jpg', (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });
	await Promise.all(Object.entries(MODEL_DEFS).map(async ([k, d]) => {
		const g = await gltfLoader.loadAsync(d.url);
		g.scene.updateMatrixWorld(true);
		const size = new THREE.Box3().setFromObject(g.scene, true).getSize(new THREE.Vector3());
		const scale = d.height ? d.height / size.y : d.size / Math.max(size.x, size.y, size.z);
		for (const c of g.animations) c.name = c.name.replace(/^.*\|/, ''); // 'CharacterArmature|Idle' -> 'Idle'
		ASSETS[k] = { scene: g.scene, clips: g.animations, scale, yaw: d.yaw, human: !!d.human };
		if (d.human) prepHuman(ASSETS[k]);
	}));
	// fabric for the hero's tunic, from SheenChair.glb
	const chair = await gltfLoader.loadAsync('assets/models/SheenChair.glb');
	const cm = []; chair.scene.traverse(o => { if (o.isMesh && !cm.includes(o.material)) cm.push(o.material); });
	const fabric = cm.find(m => m.sheen > 0), leather = cm.find(m => m !== fabric && m.map && !/label/i.test(m.name)) || cm.find(m => m !== fabric);
	if (fabric) ASSETS.fabric = { fabric, leather: leather || new THREE.MeshStandardMaterial({ color: 0x5a3a1e }) };
	// every material in the chair, including inactive KHR_materials_variants such as the Peacock velvet
	ASSETS.chairMats = {};
	for (const m of cm) ASSETS.chairMats[m.name] = m;
	if (chair.parser && chair.parser.json.materials) {
		const all = await Promise.all(chair.parser.json.materials.map((_, i) => chair.parser.getDependency('material', i)));
		for (const m of all) ASSETS.chairMats[m.name] = m;
	}
	$('loadtxt').textContent = 'Generating Emberfall Isle…';
	await new Promise(r => setTimeout(r, 30));
	world = buildWorld(scene, grassTex);
	if (PAINT) grass = makeGrass(scene, TERRAIN, textureAverage(grassTex));
	buildWeather();
	UH = new Ultrahand(scene); UH.populate(); UH.rebuildPatch(VILLAGES[0].x, VILLAGES[0].z);
	buildWeaponIcons();
	buildFoodIcons();
	buildArmorIcons();
	water = new Water(new THREE.PlaneGeometry(6000, 6000), {
		textureWidth: 512, textureHeight: 512, waterNormals, sunDirection: new THREE.Vector3(0.7, 0.7, 0), sunColor: 0xffffff,
		waterColor: 0x0d4a5c, distortionScale: 2.5, fog: true, alpha: 0.96, reflectLayer: REFLECT_LAYER, reflectEvery: 3,
	});
	setupCulling();
	for (const o of [world.terrain, sky, stars]) o.traverse(x => x.layers.enable(REFLECT_LAYER));
	world.root.traverse(x => { if (!x.isMesh || (!x.userData.cardTile && (x.isInstancedMesh || meshRadius(x) > 4))) x.layers.enable(REFLECT_LAYER); }); // only big things show in the water
	water.rotation.x = -Math.PI / 2; water.position.y = 0;
	scene.add(water);
	// villagers, elders & merchants
	for (const v of VILLAGES) {
		spawnNPC(v, 'elder', v.elderPos.x, v.elderPos.z);
		const mx = v.stall.x + Math.sin(v.stall.rot) * 1.6, mz = v.stall.z + Math.cos(v.stall.rot) * 1.6;
		spawnNPC(v, 'merchant', mx, mz);
		const n = v.id === 'oakvale' ? 6 : 4;
		for (let i = 0; i < n; i++) { const a = Math.random() * TAU, r = 5 + Math.random() * v.r * 0.4; spawnNPC(v, 'villager', v.x + Math.sin(a) * r, v.z + Math.cos(a) * r); }
		// horses in the meadows around each village
		for (let i = 0; i < 3; i++) {
			for (let t = 0; t < 30; t++) {
				const a = Math.random() * TAU, r = v.r + 12 + Math.random() * 40, x = v.x + Math.sin(a) * r, z = v.z + Math.cos(a) * r;
				if (getHeight(x, z) > 2 && slopeY(x, z) > 0.85 && !inZone(x, z, 5)) { spawnHorse(x, z); break; }
			}
		}
	}
	cues = new Cues({ scene, camera, particles, getHeight, hud: $('hud'), strike: STRIKE });
	spawnKeeper();
	spawnBirds();
	updateDay(0);
	renderer.compile(scene, camera);
	$('loadtxt').textContent = 'Ready!';
	$('btn-new').disabled = false;
	if (save) { $('btn-continue').classList.remove('hidden'); $('loadtxt').textContent = `Saved game found: level ${save.lvl}, ${save.camps.length}/6 camps freed.`; }
	$('btn-new').onclick = () => startGame(false);
	$('btn-continue').onclick = () => startGame(true);
	window.DONE = true;
}

// ============================================================== main loop
let last = performance.now(), mapTick = 0;
function frame(now) {
	requestAnimationFrame(frame);
	const dt = Math.min(0.05, (now - last) / 1000); last = now;
	if (!world) { scene.updateMatrixWorld(); renderer.render(scene, camera); return; }
	if (QS.kind && !QS.open && performance.now() - QS.t0 > 180) quickShow();
	updateTouchUI();
	const active = running && !paused && !dialogOpen && !invOpen && !QS.open;
	if (active) {
		hitStop -= dt;
		const wdt = hitStop > 0 ? dt * 0.08 : dt;
		clock += wdt;
		updatePlayer(wdt);
		updateCharge(wdt);
		updateUltrahand(wdt);
		const edt = P.flurryT > 0 ? wdt * 0.12 : wdt; // flurry rush: the world crawls while you don't
		for (const e of enemies) updateEnemy(e, edt);
		for (let i = enemies.length - 1; i >= 0; i--) if (enemies[i].removed) enemies.splice(i, 1);
		enemyGlints();
		// keep enemies from stacking
		for (let i = 0; i < enemies.length; i++) {
			const a = enemies[i]; if (a.dead) continue;
			for (let j = i + 1; j < enemies.length; j++) {
				const b = enemies[j]; if (b.dead) continue;
				const dx = b.root.position.x - a.root.position.x, dz = b.root.position.z - a.root.position.z, rr = a.T.radius + b.T.radius, d2 = dx * dx + dz * dz;
				if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2), push = (rr - d) * 0.5 / d; a.root.position.x -= dx * push; a.root.position.z -= dz * push; b.root.position.x += dx * push; b.root.position.z += dz * push; }
			}
		}
		updateNPCs(wdt); updateHorses(wdt); updateBirds(wdt);
		updateProjectiles(edt); updateShockwaves(edt); updateHazards(edt); updatePickups(wdt); updateGroundWeapons(wdt); updateLock(dt); updateForage(wdt); updateTemperature(wdt); updateBuffs(wdt); updatePuzzle(wdt); updateTowers(wdt);
		if ((revealT -= dt) <= 0 && !P.cave) { revealT = 0.5; reveal(P.pos.x, P.pos.z, 75); }
		updatePatrols(wdt); updateTutorial(wdt); updateDay(wdt); updateFires(wdt); updateProps(wdt);
		particles.update(wdt); dust.update(wdt); updateWorld(clock);
		if (grass) { grass.mesh.visible = !P.cave; grass.update(clock, P.pos.x, P.pos.z, P.pos); } updateWeather(dt); updateGolem(dt); updateGear(dt); $('crosshair').classList.toggle('bow', !!P.aim);
		updateInteract(); updateZone(); updateQuestUI();
		saveTimer -= dt; if (saveTimer <= 0) { saveTimer = 45; saveGame(true); }
	} else if (invOpen) { // the hero poses for the inventory screen
		P.anim.play('idle', { fade: 0.25 }); P.anim.update(dt); P.pivot.rotation.set(0, 0, 0); particles.update(dt);
	} else if (!running) {
		clock += dt; updateDay(dt * 0.2); updateBirds(dt); if (grass) grass.update(clock, camera.position.x, camera.position.z, P.pos); updateNPCs(dt); updateHorses(dt); updateFires(dt); updateProps(dt); particles.update(dt); updateWorld(clock); updateWeather(dt);
	}
	if (running) {
		const lp = P.pos;
		sun.position.copy(lp).addScaledVector(lightDir, 150); sun.target.position.copy(lp);
		updateHUD(); updateStaminaWheel(dt); ftext.update(dt);
		if ((mapTick++ & 1) === 0) drawMap(mini, 190, P.cave ? P.cave.ex : P.pos.x, P.cave ? P.cave.ez : P.pos.z, 300, false);
		if (mapOpen) { const c = $('bigmap').firstElementChild; drawMap(c.getContext('2d'), c.width, 0, 0, WORLD_SIZE, true); }
		if (bannerTimer > 0 && (bannerTimer -= dt) <= 0) $('banner').classList.remove('show');
	} else {
		const v = VILLAGES[0];
		sun.position.set(v.x, v.h, v.z).addScaledVector(lightDir, 150); sun.target.position.set(v.x, v.h, v.z);
		// placeholder player position for systems that reference it before start
	}
	stars.position.copy(camera.position);
	water.material.uniforms.time.value += dt * 0.6;
	updateCamera(dt);
	if (running) { camera.updateMatrixWorld(); HERO_VIEW.value.set(P.pos.x, P.pos.y + 0.8, P.pos.z).applyMatrix4(camera.matrixWorldInverse); }
	if (active) cues.update(dt, clock, P, enemies, currentGoal()); else if (cues && !paused) cues.hide();
	updateCulling(dt);
	updateAudio(dt);
	scene.updateMatrixWorld();
	renderer.shadowMap.needsUpdate = (shadowTick++ & 1) === 0;
	renderer.render(scene, camera);
	adaptResolution(now);
}
// ---- sound: pick the music for the moment and feed the ambience what the hero is doing (js/audio.js)
let fightUntil = 0, fightMood = 'combat', audioShoreT = 0, audioShore = 0;
function updateAudio(dt) {
	if (!sfx.ctx) return;
	let mood = 'title';
	const pp = running && P.pos ? P.pos : camera.position;
	if (running) {
		let fight = null;
		for (const e of enemies) {
			if (e.dead || !e.aggro || e.hidden) continue;
			const big = e.T.boss || e.type === 'colossus', d = Math.hypot(e.root.position.x - pp.x, e.root.position.z - pp.z);
			if (d < (big ? 75 : 42)) { if (big) fight = 'boss'; else if (!fight) fight = 'combat'; }
		}
		if (fight) { fightUntil = sfx.now + 4; fightMood = fight; } // real seconds, so slow frames don't stretch it
		const biome = P.biome ? P.biome.id : 'meadow';
		if (P.dead) mood = null;
		else if (sfx.now < fightUntil) mood = fightMood;
		else if (P.cave) mood = 'cave';
		else if (PZ.s || (P.zone && P.zone.kind === 'shrine')) mood = 'shrine';
		else if (P.zone && P.zone.kind === 'village') mood = isNight ? 'village-night' : 'village';
		else if (isNight) mood = 'night';
		else mood = 'explore:' + (inPlateau(pp.x, pp.z, 30) ? 'plateau' : biome);
	}
	sfx.music.set(mood);
	sfx.listen(camera.position.x, camera.position.z, cam.yaw);
	if ((audioShoreT -= dt) <= 0) { // how much open water is around: sample the ground in a ring
		audioShoreT = 0.5; let wet = 0;
		for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, r = i % 2 ? 14 : 28; if (getHeight(pp.x + Math.sin(a) * r, pp.z + Math.cos(a) * r) < 0) wet++; }
		audioShore = P.cave ? 0 : Math.min(1, wet / 5);
	}
	let fire = 0; for (const f of fires) { const d = Math.hypot(f.pos.x - pp.x, f.pos.z - pp.z); if (d < 14) fire = Math.max(fire, 1 - d / 14); }
	const sp = running ? Math.hypot(P.vx || 0, P.vz || 0) : 0;
	sfx.amb.update(dt, {
		running, dead: P.dead, paused: paused || invOpen || dialogOpen, muffle: running && (paused || invOpen || mapOpen),
		biome: (running && P.biome ? P.biome.id : biomeAt(pp.x, pp.z).biome.id), dayF, y: pp.y, cave: !!(running && P.cave), indoor: !!indoor,
		gliding: running && P.gliding, climbing: running && P.climbing, onGround: running && (P.onGround || P.climbing) && !P.mounted, speed: sp,
		uh: !!(running && UH && UH.held), shore: audioShore, fire,
	});
}
// the first click or key anywhere wakes the sound (browsers keep it silent until then), so the title plays its theme
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => sfx.init(), { passive: true });

// hidden top-level objects (far creatures, people, plants) skip their matrix update; they catch up when shown again
scene.updateMatrixWorld = function () { for (const o of this.children) if (o.visible) o.updateMatrixWorld(false); };
// shadows refresh every second frame
renderer.shadowMap.autoUpdate = false; let shadowTick = 0;
scene.matrixWorldAutoUpdate = false; // frame() updates it once; the water's reflection render reuses it

// ---- adaptive resolution: when frames run slow for a while, draw fewer pixels; when there is headroom, draw more.
// It never goes above the normal pixel ratio or below 55% of it.
const RES = { base: Math.min(window.devicePixelRatio, MAX_DPR), scale: 1, avg: 16.7, last: 0, t: 0 };
const FIXED_RES = new URLSearchParams(location.search).has('fixres'); // for measuring: keep the resolution still
function adaptResolution(now) {
	if (FIXED_RES) return;
	const ft = now - RES.last; RES.last = now;
	if (ft <= 0 || ft > 250) return; // tab switches and loading hitches don't count
	RES.avg += (ft - RES.avg) * 0.05;
	if (now - RES.t < 1500) return;
	let s = RES.scale;
	if (RES.avg > 21) s = Math.max(0.55, s - 0.1); // under ~48 fps
	else if (RES.avg < 15.5) s = Math.min(1, s + 0.05); // comfortably at 60+
	if (s !== RES.scale) { RES.scale = s; RES.t = now; renderer.setPixelRatio(RES.base * s); if (grass) grass.density(Math.min(1, 0.35 + (s - 0.55) * 1.6)); }
}

// Systems reference P.pos before a game starts (title-screen backdrop): give it a stand-in.
P.root = new THREE.Group(); P.root.position.set(VILLAGES[0].x, 0, VILLAGES[0].z);

init().catch((err) => { console.error(err); $('loadtxt').textContent = 'Failed to load: ' + err.message; });
requestAnimationFrame(frame);

// handy for debugging from the console
window.GAME = { sfx, get cues() { return cues; }, THREE_M4: THREE.Matrix4, HOUSES, weaponMesh, makeFolk, TUT, TSTEPS, PLATEAU, equipArmor, giveArmor, SETS, ARMOR, interact, get currentInteract() { return currentInteract; }, ASSETS, makeCharacter, giveArmor, equipArmor, totalDefense, setBonus, openInv, closeInv, get invOpen() { return invOpen; }, QS, spinAttack, get UH() { return UH; }, UHS, toggleUltrahand, uhClick,  Box3: THREE.Box3, damageEnemy, setTime: (t) => { dayTime = t; updateDay(0); }, P, enemies, horses, npcs, VILLAGES, CAMPS, FORTRESS, SHRINES, CHESTS, keys, cam, startGame, getHeight, camera, scene, renderer, get boss() { return boss; }, get warden() { return warden; }, get grass() { return grass; }, hazards, forage, fires, addItem, addWeapon, TOWERS, CAVES, colossi, PZ, activateTower, enterCave, leaveCave, beginShrine, strikePillar, groundWeapons, dropW: spawnGroundWeapon, armRotling, addGear, bowDown, bowUp, curBow, curShield, hurtPlayer, cam: cam, openInvTab: (t) => openInv(t), pickUpWeapon, toggleLock, triggerFlurry, curWeapon, projectiles, spawnEnemy };
