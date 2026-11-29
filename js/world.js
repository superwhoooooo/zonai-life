// World generation: terrain (ImprovedNoise, as in threejs.org webgl_geometry_terrain),
// villages, bandit camps, the Iron Fortress, shrines, chests, forests and collisions.
import * as THREE from 'three';
import { SOFT_TREES as PAINT, puff, foliageLook, rockLook, terrainLook, leafCards, leafCardMaterial, seeThrough, surfaceLook, leafCore, CARDS } from './look.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const WORLD_SIZE = 1400, HALF = WORLD_SIZE / 2, SEG = 320, CELL = WORLD_SIZE / SEG, S1 = SEG + 1;

export function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul(a ^ a >>> 15, 1 | a);
		t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}
export const smoothstep = (e0, e1, x) => { let t = (x - e0) / (e1 - e0); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

const TAU = Math.PI * 2;
const perlin = new ImprovedNoise();
function fbm(x, z, oct, seed) {
	let s = 0, a = 1, f = 1, n = 0;
	for (let i = 0; i < oct; i++) { s += perlin.noise(x * f, z * f, seed + i * 17.3) * a; n += a; a *= 0.5; f *= 2.03; }
	return s / n;
}

// ---------------------------------------------------------------- locations
export const VILLAGES = [
	{ id: 'oakvale', name: 'Oakvale', x: 0, z: 30, r: 40 },
	{ id: 'riverbend', name: 'Riverbend', x: -250, z: 190, r: 36 },
	{ id: 'stonehollow', name: 'Stonehollow', x: 245, z: -185, r: 36 },
	{ id: 'seawatch', name: 'Seawatch', x: 265, z: 250, r: 34 },
];
export const CAMPS = [
	{ id: 'c1', name: 'Ashfang Camp', x: 125, z: 105, tier: 0 },
	{ id: 'c2', name: 'Rotwood Camp', x: -135, z: -75, tier: 1 },
	{ id: 'c3', name: 'Cinder Hollow', x: -70, z: 295, tier: 1 },
	{ id: 'c4', name: 'Gallows Ridge', x: 380, z: 35, tier: 2 },
	{ id: 'c5', name: 'Blackmarsh', x: 55, z: -320, tier: 2 },
	{ id: 'c6', name: 'Skullrock', x: -310, z: -225, tier: 3 },
];
export const FORTRESS = { id: 'fort', name: 'The Iron Fortress', x: -385, z: 55, r: 44 };
CAMPS.forEach(c => c.r = 24);
// Kindlecrest Plateau: a high table of land ringed by cliffs, where a new hero wakes and learns the basics.
// Spots are offsets from its centre (+z is south, towards Oakvale).
export const PLATEAU = {
	id: 'plateau', name: 'Kindlecrest Plateau', x: -40, z: -180, r: 66, h: 58,
	spots: {
		spawn: [-4, -44], lookout: [-30, -26], crag: [-34, 8], branch: [6, -22], spar: [14, -10],
		vault: [34, 4], fire: [12, 26], keeper: [10, 54], leap: [11, 60],
	},
};
for (const [k, [dx, dz]] of Object.entries(PLATEAU.spots)) PLATEAU.spots[k] = { x: PLATEAU.x + dx, z: PLATEAU.z + dz };
export function inPlateau(x, z, pad = 0) { return Math.hypot(x - PLATEAU.x, z - PLATEAU.z) < PLATEAU.r + pad; }
const CRAG_R = 9, CRAG_H = 11;

const ZONES = [...VILLAGES, ...CAMPS, FORTRESS];

// ---------------------------------------------------------------- biomes
// Each biome is a noisy blob; everything outside them is the green meadows.
export const BIOMES = [
	{ id: 'meadow', name: 'Greenvale Meadows', sub: 'Rolling hills and quiet woods', fog: 0xbcd3e6, near: 140, far: 720 },
	{ id: 'desert', name: 'Sunscar Dunes', sub: 'Scorching sands — cacti and sandstone', x: 410, z: -70, r: 240, fog: 0xe9cfa0, near: 90, far: 560 },
	{ id: 'swamp', name: 'Blackmarsh Fen', sub: 'Murky bogs lit by glowcaps', x: 40, z: -370, r: 175, fog: 0x7d8c68, near: 30, far: 300 },
	{ id: 'snow', name: 'Frostfang Tundra', sub: 'Biting cold and endless snow', x: -285, z: -300, r: 215, fog: 0xdbe5f0, near: 50, far: 420 },
	{ id: 'autumn', name: 'Emberwood', sub: 'A forest of falling leaves', x: -185, z: 335, r: 200, fog: 0xe6c39a, near: 110, far: 640 },
	{ id: 'ash', name: 'Cinderwaste', sub: 'Scorched earth and smouldering vents', x: -440, z: 60, r: 155, fog: 0x7a6058, near: 50, far: 380 },
];
BIOMES.forEach((b, i) => b.index = i);
const _bw = new Float32Array(BIOMES.length);
// weights per biome (index 0 = meadow), summing to 1. Returns a shared array: copy if you need to keep it.
export function biomeWeights(x, z) {
	const warp = fbm(x / 150, z / 150, 2, 11.1) * 70;
	let sum = 0;
	for (let i = 1; i < BIOMES.length; i++) {
		const b = BIOMES[i], d = Math.hypot(x - b.x, z - b.z) + warp;
		_bw[i] = smoothstep(b.r, b.r * 0.6, d); sum += _bw[i];
	}
	if (sum > 1) { for (let i = 1; i < BIOMES.length; i++) _bw[i] /= sum; sum = 1; }
	_bw[0] = 1 - sum;
	return _bw;
}
export function biomeAt(x, z) {
	const w = biomeWeights(x, z); let best = 0;
	for (let i = 1; i < w.length; i++) if (w[i] > w[best]) best = i;
	return { biome: BIOMES[best], weight: w[best] };
}
const BI = Object.fromEntries(BIOMES.map((b, i) => [b.id, i]));
const ROADS = [
	[VILLAGES[0], VILLAGES[1]], [VILLAGES[0], VILLAGES[2]], [VILLAGES[0], VILLAGES[3]],
	[VILLAGES[1], FORTRESS], [VILLAGES[2], VILLAGES[3]],
];

function rawHeight(x, z) {
	let h = 9 + fbm(x / 260, z / 260, 5, 1.7) * 38;
	// mountain ranges, kept away from villages / camps so those sit in valleys
	let m = smoothstep(0.02, 0.42, perlin.noise(x / 360, z / 360, 9.13));
	for (const zn of ZONES) { const d = Math.hypot(x - zn.x, z - zn.z); if (d < zn.r + 110) m *= smoothstep(zn.r + 25, zn.r + 110, d); }
	const ridge = 1 - Math.abs(fbm(x / 110, z / 110, 4, 4.2)) * 1.4;
	h += m * (Math.max(0.15, ridge) * 105 + fbm(x / 40, z / 40, 3, 5.5) * 14);
	// biome shaping
	const w = biomeWeights(x, z);
	if (w[BI.desert] > 0) { // wind-swept dunes, mountains worn down into mesas
		const dune = Math.abs(Math.sin((x * 0.8 + z * 0.45) / 16 + fbm(x / 60, z / 60, 2, 8.8) * 5));
		h = THREE.MathUtils.lerp(h, Math.min(h, 46) * 0.85 + dune * 5, w[BI.desert]);
	}
	if (w[BI.swamp] > 0) h = THREE.MathUtils.lerp(h, 1.4 + fbm(x / 38, z / 38, 3, 6.6) * 5.5, w[BI.swamp] * 0.92); // flat bog with pools
	if (w[BI.snow] > 0) h += w[BI.snow] * (h * 0.2 + 4);
	if (w[BI.ash] > 0) h += w[BI.ash] * fbm(x / 30, z / 30, 3, 12.5) * 9; // jagged ash fields
	const d = Math.hypot(x, z) / 600 + fbm(x / 170, z / 170, 2, 2.2) * 0.22;
	const mask = 1 - smoothstep(0.7, 1.0, d);
	return h * mask - (1 - mask) * 28;
}
for (const zn of ZONES) zn.h = Math.min(30, Math.max(4, rawHeight(zn.x, zn.z)));

function computeHeight(x, z) {
	let h = rawHeight(x, z);
	for (const zn of ZONES) {
		const d = Math.hypot(x - zn.x, z - zn.z);
		if (d < zn.r + 34) h += (zn.h - h) * smoothstep(zn.r + 34, zn.r, d);
	}
	// the plateau: a gently rolling top with a steep crag, dropping over sheer cliffs with a ragged rim
	const P = PLATEAU, pd = Math.hypot(x - P.x, z - P.z) + fbm(x / 40, z / 40, 2, 21.7) * 9;
	if (pd < P.r + 22) {
		let top = P.h + fbm(x / 55, z / 55, 3, 23.1) * 3.5;
		const c = P.spots.crag, cd = Math.hypot(x - c.x, z - c.z) + fbm(x / 9, z / 9, 2, 31.3) * 2;
		top += smoothstep(CRAG_R, CRAG_R - 5, cd) * CRAG_H;
		const t = smoothstep(P.r + 22, P.r + 1, pd);
		h = Math.max(h, h + (top - h) * t * t * (1.6 - 0.6 * t)); // stays up to the rim, then plunges
	}
	return h;
}
export function cragTop() { const c = PLATEAU.spots.crag; return getHeight(c.x, c.z); }

function segDist(px, pz, a, b) {
	const vx = b.x - a.x, vz = b.z - a.z, wx = px - a.x, wz = pz - a.z;
	const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz)));
	return Math.hypot(wx - vx * t, wz - vz * t);
}
export function roadDist(x, z) { let d = 1e9; for (const [a, b] of ROADS) d = Math.min(d, segDist(x, z, a, b)); return d; }

// ---------------------------------------------------------------- terrain
const HEIGHTS = new Float32Array(S1 * S1);
export function getHeight(x, z) {
	const fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
	if (fx < 0 || fz < 0 || fx >= SEG || fz >= SEG) { for (const c of CAVES) if ((x - c.cx) ** 2 + (z - c.cz) ** 2 < (c.r + 8) ** 2) return c.floor; return -30; }
	const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz;
	const a = HEIGHTS[iz * S1 + ix], b = HEIGHTS[(iz + 1) * S1 + ix], c = HEIGHTS[(iz + 1) * S1 + ix + 1], d = HEIGHTS[iz * S1 + ix + 1];
	return u + v <= 1 ? a + (d - a) * u + (b - a) * v : c + (b - c) * (1 - u) + (d - c) * (1 - v);
}
export function slopeY(x, z) {
	const gx = (getHeight(x + 1, z) - getHeight(x - 1, z)) / 2, gz = (getHeight(x, z + 1) - getHeight(x, z - 1)) / 2;
	return 1 / Math.sqrt(1 + gx * gx + gz * gz);
}
export function inZone(x, z, pad = 0) {
	for (const zn of ZONES) if (Math.hypot(x - zn.x, z - zn.z) < zn.r + pad) return zn;
	return null;
}

export const TERRAIN = {};
function buildTerrain(grassTex) {
	const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, SEG, SEG);
	geo.rotateX(-Math.PI / 2);
	const pos = geo.attributes.position;
	for (let i = 0; i < pos.count; i++) {
		const h = computeHeight(pos.getX(i), pos.getZ(i));
		pos.setY(i, h); HEIGHTS[i] = h;
	}
	geo.computeVertexNormals();
	const nrm = geo.attributes.normal;
	const col = new Float32Array(pos.count * 4), gk = new Uint8Array(pos.count * 4); // gk: GPU grass map (density, autumn, frost, fen)
	const tint1 = new THREE.Color(1, 1, 1), tint2 = new THREE.Color(0.72, 0.8, 0.62);
	const sand = new THREE.Color(0xdcc993), wet = new THREE.Color(0x8c8160), rock = new THREE.Color(0x8a8076),
		snow = new THREE.Color(0xf4f7fb), dirt = new THREE.Color(0xa88759), scorch = new THREE.Color(0x4a3b2e),
		autumnG = new THREE.Color(0xc8743a), swampG = new THREE.Color(0x4d5530), mud = new THREE.Color(0x4a4230), desertS = new THREE.Color(0xe6c88e),
		ashG = new THREE.Color(0x3d3632), ember = new THREE.Color(0x5a2e1e);
	const c = new THREE.Color();
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i), z = pos.getZ(i), h = HEIGHTS[i], ny = nrm.getY(i);
		c.copy(tint1).lerp(tint2, smoothstep(-0.25, 0.35, fbm(x / 90, z / 90, 3, 7.7)));
		let mask = 1, open = 1; // open: ground free of sand, rock, snow, roads and settlements
		const bw = biomeWeights(x, z), nz = fbm(x / 25, z / 25, 2, 9.9);
		// biome ground: autumn/swamp tint the grass, desert/snow/ash replace it
		c.lerp(autumnG, bw[BI.autumn] * Math.min(1, 0.8 + nz)); mask *= 1 - bw[BI.autumn] * 0.6;
		c.lerp(swampG, bw[BI.swamp]); mask *= 1 - bw[BI.swamp] * 0.45;
		c.lerp(desertS.clone().offsetHSL(0, 0, nz * 0.08), bw[BI.desert]); mask *= 1 - bw[BI.desert];
		c.lerp(snow, bw[BI.snow] * smoothstep(0.55, 0.75, ny)); mask *= 1 - bw[BI.snow] * smoothstep(0.55, 0.75, ny);
		c.lerp(nz > 0.18 ? ember : ashG, bw[BI.ash]); mask *= 1 - bw[BI.ash];
		const s = smoothstep(2.6, 1.2, h) * (1 - bw[BI.swamp]); c.lerp(sand, s); mask *= 1 - s; open *= 1 - s;
		c.lerp(mud, smoothstep(2.4, 0.6, h) * bw[BI.swamp]);
		c.lerp(wet, smoothstep(0, -2, h));
		const onTop = smoothstep(PLATEAU.r + 2, PLATEAU.r - 8, Math.hypot(x - PLATEAU.x, z - PLATEAU.z)); // the plateau top stays green
		const rk = Math.max(smoothstep(0.86, 0.7, ny), smoothstep(46, 62, h) * (1 - onTop));
		c.lerp(rock, rk); mask *= 1 - rk; open *= 1 - rk;
		const sn = smoothstep(70, 82, h) * smoothstep(0.62, 0.8, ny);
		c.lerp(snow, sn); mask *= 1 - sn; open *= 1 - sn;
		const rd = smoothstep(4.2, 2.0, roadDist(x, z)) * smoothstep(0.5, 2.5, h);
		c.lerp(dirt, rd * 0.9); mask *= 1 - rd * 0.85; open *= 1 - rd * 0.85;
		for (const v of VILLAGES) { const d = Math.hypot(x - v.x, z - v.z); if (d < v.r) { const t = smoothstep(v.r * 0.35, v.r * 0.2, d); c.lerp(dirt, t * 0.8); mask *= 1 - t * 0.8; open *= 1 - t * 0.8; } }
		for (const k of CAMPS) { const d = Math.hypot(x - k.x, z - k.z); if (d < k.r + 4) { const t = smoothstep(k.r + 4, k.r * 0.5, d); c.lerp(scorch, t * 0.75); mask *= 1 - t * 0.85; open *= 1 - t * 0.85; } }
		{ const d = Math.hypot(x - FORTRESS.x, z - FORTRESS.z); if (d < FORTRESS.r + 6) { const t = smoothstep(FORTRESS.r + 6, FORTRESS.r - 4, d); c.lerp(rock, t * 0.6); mask *= 1 - t * 0.9; open *= 1 - t * 0.9; } }
		col[i * 4] = c.r; col[i * 4 + 1] = c.g; col[i * 4 + 2] = c.b; col[i * 4 + 3] = mask;
		// grass of every biome: lush meadow, golden Emberwood, sparse frosted tufts on tundra snow, tall fen grass and reeds
		const frostG = bw[BI.snow] * smoothstep(0.55, 0.75, ny);
		const dens = open * Math.min(1, bw[BI.meadow] + bw[BI.autumn] * (0.85 + nz * 0.3) + bw[BI.swamp] * 0.9 + frostG * 0.4 + bw[BI.desert] * 0.03);
		gk[i * 4] = Math.round(255 * Math.max(0, Math.min(1, dens))); gk[i * 4 + 1] = Math.round(255 * bw[BI.autumn]); gk[i * 4 + 2] = Math.round(255 * bw[BI.snow]); gk[i * 4 + 3] = Math.round(255 * bw[BI.swamp]);
	}
	geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
	Object.assign(TERRAIN, { heights: HEIGHTS, colors: col, grass: gk, S1, SEG, CELL, HALF });
	grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
	grassTex.repeat.set(260, 260);
	grassTex.colorSpace = THREE.SRGBColorSpace;
	grassTex.anisotropy = 8;
	const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: grassTex, roughness: 0.95, metalness: 0 });
	mat.onBeforeCompile = (sh) => {
		sh.fragmentShader = sh.fragmentShader
			.replace('#include <map_fragment>', '#ifdef USE_MAP\n vec4 sampledDiffuseColor = texture2D( map, vMapUv );\n#endif')
			.replace('#include <color_fragment>', '#if defined( USE_COLOR_ALPHA )\n diffuseColor.rgb *= mix( vColor.rgb, vColor.rgb * sampledDiffuseColor.rgb * 2.3, vColor.a );\n#endif');
	};
	terrainLook(mat);
	const mesh = new THREE.Mesh(geo, mat);
	mesh.receiveShadow = true;
	return mesh;
}

// ---------------------------------------------------------------- collisions
const GRID = 8;
export const colliders = { grid: new Map(), boxes: [] };
const gkey = (ix, iz) => ix * 100003 + iz;
export function addCircle(x, z, r) {
	const k = gkey(Math.floor(x / GRID), Math.floor(z / GRID));
	let l = colliders.grid.get(k); if (!l) colliders.grid.set(k, l = []);
	l.push(x, z, r);
}
export function addBox(x, z, hw, hd, rot) { colliders.boxes.push({ x, z, hw, hd, rot, c: Math.cos(rot), s: Math.sin(rot), br: Math.hypot(hw, hd) }); }
export function resolveCollision(p, r) {
	const gx = Math.floor(p.x / GRID), gz = Math.floor(p.z / GRID);
	for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
		const l = colliders.grid.get(gkey(gx + i, gz + j)); if (!l) continue;
		for (let k = 0; k < l.length; k += 3) {
			const dx = p.x - l[k], dz = p.z - l[k + 1], rr = r + l[k + 2], d2 = dx * dx + dz * dz;
			if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2), push = (rr - d) / d; p.x += dx * push; p.z += dz * push; }
		}
	}
	for (const b of colliders.boxes) {
		const wx = p.x - b.x, wz = p.z - b.z;
		if (wx * wx + wz * wz > (b.br + r) * (b.br + r)) continue;
		const lx = wx * b.c - wz * b.s, lz = wx * b.s + wz * b.c;
		const ox = b.hw + r - Math.abs(lx), oz = b.hd + r - Math.abs(lz);
		if (ox > 0 && oz > 0) {
			let nlx = lx, nlz = lz;
			if (ox < oz) nlx += Math.sign(lx || 1) * ox; else nlz += Math.sign(lz || 1) * oz;
			p.x = b.x + nlx * b.c + nlz * b.s; p.z = b.z - nlx * b.s + nlz * b.c;
		}
	}
}

// ---------------------------------------------------------------- materials & helpers
const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, flatShading: true, ...o });
export const MATS = {
	walls: [0xeadfc4, 0xdcc9a4, 0xd2d8da, 0xe8d0b0, 0xc9b79a].map(c => std(c)),
	roofs: [0x8b3a2b, 0x5b4636, 0x3f5a6b, 0x7a5230, 0x6e2f3a].map(c => std(c)),
	wood: std(0x6b4a2f), darkWood: std(0x3d2b1c), stone: std(0x8d8984), darkStone: std(0x4a4643),
	window: new THREE.MeshStandardMaterial({ color: 0x2a1d10, emissive: 0xffb04a, emissiveIntensity: 0.1 }),
	tents: [0x8c2f24, 0x6d5a3a, 0x5a3b2a, 0x7a4a2a].map(c => std(c)),
	flame: new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
	flame2: new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
	gold: std(0xd9a520, { metalness: 0.8, roughness: 0.3, flatShading: false }),
	crystal: new THREE.MeshStandardMaterial({ color: 0x66e0ff, emissive: 0x33c8ff, emissiveIntensity: 2.2, roughness: 0.1, flatShading: true }),
	cloth: [0xc94f3d, 0x3d7ac9, 0xe8c547, 0x5fae5a].map(c => std(c, { side: THREE.DoubleSide })),
	metal: std(0x55595e, { metalness: 0.6, roughness: 0.5 }),
	hay: std(0xd6b55a),
};
rockLook(MATS.stone); rockLook(MATS.darkStone);
MATS.walls.forEach(m => surfaceLook(m, 'plaster')); MATS.roofs.forEach(m => surfaceLook(m, 'tile')); surfaceLook(MATS.wood, 'wood'); surfaceLook(MATS.darkWood, 'wood');
function box(w, h, d, m) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.castShadow = o.receiveShadow = true; return o; }
function cyl(rt, rb, h, m, seg = 8) { const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.castShadow = o.receiveShadow = true; return o; }

export const fires = [];   // {pos, flames:[mesh], s}
function makeFire(parent, x, y, z, s = 1, logs = true) {
	const g = new THREE.Group(); g.position.set(x, y, z);
	if (logs) for (let i = 0; i < 4; i++) {
		const l = cyl(0.12 * s, 0.12 * s, 1.3 * s, MATS.darkWood, 6);
		l.rotation.z = Math.PI / 2; l.rotation.y = i * Math.PI / 4; l.position.y = 0.12 * s; g.add(l);
	}
	const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.45 * s, 1.5 * s, 7), MATS.flame); f1.position.y = 0.8 * s;
	const f2 = new THREE.Mesh(new THREE.ConeGeometry(0.25 * s, 1.0 * s, 6), MATS.flame2); f2.position.y = 0.6 * s;
	g.add(f1, f2); parent.add(g);
	const p = new THREE.Vector3(x, y + 0.8 * s, z);
	fires.push({ pos: p, flames: [f1, f2], s, base: [0.8 * s, 0.6 * s] });
	return g;
}

function gableRoof(w, d, rh, m) {
	const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, rh); sh.closePath();
	const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2);
	const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o;
}

// Houses are hollow and enterable: a stone base course with plaster above, a timber frame, a thick overhanging tiled
// roof, an open doorway at +z, and a furnished room (bed, table, stools, shelf, rug, a hearth under the chimney).
// The roof meshes are listed in userData.roof so the game can hide them from the camera while the hero is inside.
// userData.addColliders(x, z, rot) adds one collision box per wall piece (and the bigger furniture), leaving the door open.
export const HOUSES = [];
// merge a static group's meshes into one mesh per material (meshes in `apart` merge separately), so a house is a
// dozen draw calls instead of ~75. Returns the merged meshes made from `apart`.
function mergeByMaterial(g, apart) {
	g.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(g.matrixWorld).invert(), groups = new Map(), apartSet = new Set(apart), m4 = new THREE.Matrix4();
	g.traverse(o => {
		if (!o.isMesh) return;
		const key = o.material.uuid + (apartSet.has(o) ? ':roof' : '');
		let geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
		for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
		if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
		geo.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld));
		(groups.get(key) || groups.set(key, { mat: o.material, roof: apartSet.has(o), geos: [] }).get(key)).geos.push(geo);
	});
	while (g.children.length) g.remove(g.children[0]);
	const roof = [];
	for (const { mat, roof: isRoof, geos } of groups.values()) {
		const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = m.receiveShadow = true; g.add(m);
		if (isRoof) roof.push(m);
	}
	return { roof };
}
const HOUSE_MATS = { pillow: std(0xf0e8d6), blanket: [0x9a3b30, 0x3c6a8c, 0x6f7a3a, 0x8a6a2e].map(c => std(c)), rug: [0x8f3e2f, 0x4a5f7a, 0x7a5a30].map(c => std(c)), pot: [0xb86a3c, 0x8a5a3a, 0x6f7f8a].map(c => std(c)) };
function makeHouse(R, w, d, h) {
	const g = new THREE.Group(), T = 0.26, DW = 1.5, DH = 2.35, SC = 0.95; // wall thickness, door width/height, stone course height
	const wall = MATS.walls[Math.floor(R() * MATS.walls.length)], roofM = MATS.roofs[Math.floor(R() * MATS.roofs.length)];
	const add = (o, x, y, z) => { o.position.set(x, y, z); g.add(o); return o; };
	// a wall run from (x0,z0) to (x1,z1), from y0 to y1: stone below SC, plaster above
	const run = (x0, z0, x1, z1, y0, y1) => {
		const len = Math.hypot(x1 - x0, z1 - z0), alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
		const piece = (ya, yb, m) => { if (yb - ya < 0.01) return; add(alongX ? box(len, yb - ya, T, m) : box(T, yb - ya, len, m), cx, (ya + yb) / 2, cz); };
		piece(y0, Math.min(y1, SC), MATS.stone); piece(Math.max(y0, SC), y1, wall);
	};
	const hx = w / 2 - T / 2, hz = d / 2 - T / 2;
	add(box(w - 0.1, 0.1, d - 0.1, MATS.wood), 0, -0.01, 0);                     // plank floor
	run(-w / 2, -hz, w / 2, -hz, 0, h);                                           // back
	run(-hx, -d / 2 + T, -hx, d / 2 - T, 0, h); run(hx, -d / 2 + T, hx, d / 2 - T, 0, h); // sides
	run(-w / 2, hz, -DW / 2, hz, 0, h); run(DW / 2, hz, w / 2, hz, 0, h);         // front, either side of the door
	add(box(DW, h - DH, T, wall), 0, (DH + h) / 2, hz);                           // over the door
	// timber: corner posts, a belt at the top of the stone course, a top plate, braces on the sides, a door frame
	for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(box(0.32, h + 0.1, 0.32, MATS.darkWood), sx * (w / 2 - 0.02), h / 2, sz * (d / 2 - 0.02));
	for (const sz of [-1, 1]) add(box(w + 0.1, 0.22, 0.32, MATS.darkWood), 0, h, sz * (d / 2 - 0.02));
	for (const sx of [-1, 1]) {
		add(box(0.32, 0.22, d + 0.1, MATS.darkWood), sx * (w / 2 - 0.02), h, 0);
		add(box(0.3, 0.16, d - 0.2, MATS.darkWood), sx * (w / 2 + 0.03), SC, 0);
		for (const k of [-1, 1]) { const br = add(box(0.16, Math.hypot(h - SC, d / 2 - 0.4) , 0.16, MATS.darkWood), sx * (w / 2 + 0.06), (SC + h) / 2, k * d / 4); br.rotation.x = k * Math.atan2(d / 2 - 0.4, h - SC); }
	}
	add(box(w + 0.1, 0.16, 0.3, MATS.darkWood), 0, SC, -(d / 2 + 0.03));
	for (const sx of [-1, 1]) add(box(0.2, DH, T + 0.12, MATS.darkWood), sx * (DW / 2 + 0.1), DH / 2, hz);
	add(box(DW + 0.6, 0.24, T + 0.14, MATS.darkWood), 0, DH + 0.1, hz);
	const door = new THREE.Group(); door.position.set(-DW / 2, 0, hz - 0.1); door.rotation.y = 1.75; g.add(door); // swung open, inward
	const leaf = box(DW - 0.05, DH - 0.05, 0.1, MATS.wood); leaf.position.set(DW / 2, DH / 2, 0); door.add(leaf);
	// windows: shutters and a glowing pane on each side wall, seen from inside and out
	for (const sx of [-1, 1]) {
		add(box(T + 0.1, 0.85, 1.0, MATS.window), sx * hx, SC + (h - SC) * 0.55, 0);
		add(box(T + 0.16, 0.12, 1.25, MATS.darkWood), sx * hx, SC + (h - SC) * 0.55 - 0.5, 0);
		for (const k of [-1, 1]) add(box(0.08, 0.95, 0.42, MATS.darkWood), sx * (w / 2 + 0.06), SC + (h - SC) * 0.55, k * 0.75);
	}
	// roof: two thick tiled slabs with overhangs, gable ends in plaster, a ridge beam, a chimney
	const roof = [], rise = w * 0.42, o = 0.6, a = Math.atan2(rise, w / 2), L = (w / 2 + o) / Math.cos(a) + 0.15, RT = 0.2;
	for (const sx of [-1, 1]) {
		const slab = box(L, RT, d + 1.1, roofM);
		slab.position.set(sx * ((w / 2 + o) / 2 - 0.05), h + rise - (w / 2 + o) / 2 * Math.tan(a) + RT * 0.6, 0); slab.rotation.z = -sx * a; g.add(slab); roof.push(slab);
	}
	roof.push(add(box(0.3, 0.3, d + 1.2, MATS.darkWood), 0, h + rise + 0.18, 0));
	for (const sz of [-1, 1]) {
		const gab = gableRoof(w, d, rise, wall); gab.geometry.dispose(); // a thin plaster triangle in each gable end
		const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, rise); sh.closePath();
		gab.geometry = new THREE.ExtrudeGeometry(sh, { depth: T, bevelEnabled: false }).translate(0, 0, -T / 2);
		add(gab, 0, h + 0.1, sz * hz); roof.push(gab);
		roof.push(add(box(0.18, rise * 0.9, 0.2, MATS.darkWood), 0, h + rise * 0.45, sz * (d / 2 + 0.02)));
	}
	const chx = w * 0.25, chz = -d / 2 + T + 0.45;
	roof.push(add(box(0.8, rise + 1.6, 0.8, MATS.stone), chx, h + (rise + 1.6) / 2 - 0.2, chz));
	// furniture
	const bed = new THREE.Group(); bed.position.set(-w / 2 + T + 0.7, 0, -d / 2 + T + 1.15); g.add(bed);
	const bx = (o3, x, y, z) => { o3.position.set(x, y, z); bed.add(o3); };
	bx(box(1.2, 0.35, 2.1, MATS.wood), 0, 0.2, 0); bx(box(1.25, 0.8, 0.12, MATS.darkWood), 0, 0.4, -1.05);
	bx(box(1.08, 0.16, 1.55, HOUSE_MATS.blanket[Math.floor(R() * 4)]), 0, 0.44, 0.22); bx(box(0.8, 0.14, 0.42, HOUSE_MATS.pillow), 0, 0.44, -0.75);
	const tb = new THREE.Group(); tb.position.set(w * 0.12, 0, d * 0.08); g.add(tb);
	const tab = box(1.3, 0.08, 0.85, MATS.wood); tab.position.y = 0.8; tb.add(tab);
	for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const l = box(0.08, 0.78, 0.08, MATS.darkWood); l.position.set(sx * 0.55, 0.39, sz * 0.33); tb.add(l); }
	for (const sx of [-1, 1]) { const st = cyl(0.22, 0.2, 0.48, MATS.wood, 8); st.position.set(sx * 0.95, 0.24, 0); tb.add(st); }
	const jug = cyl(0.09, 0.12, 0.26, HOUSE_MATS.pot[0], 8); jug.position.set(0.25, 0.97, 0.1); tb.add(jug);
	const rug = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(2.6, w - 2), Math.min(1.8, d - 2.4)).rotateX(-Math.PI / 2), HOUSE_MATS.rug[Math.floor(R() * 3)]);
	rug.receiveShadow = true; add(rug, w * 0.05, 0.05, d * 0.12);
	const shelf = add(box(0.3, 0.06, 1.4, MATS.darkWood), w / 2 - T - 0.16, 1.55, -d * 0.12);
	for (let k = 0; k < 3; k++) { const p = cyl(0.1 + R() * 0.04, 0.12, 0.26 + R() * 0.12, HOUSE_MATS.pot[k], 8); p.position.set(shelf.position.x, 1.72, shelf.position.z - 0.45 + k * 0.45); g.add(p); }
	// hearth under the chimney: a stone base and a hood up to the roof; the village builder lights a fire in it
	add(box(1.3, 0.35, 0.9, MATS.stone), chx, 0.17, chz + 0.1);
	add(box(1.3, 0.9, 0.25, MATS.stone), chx, 0.8, chz - 0.2);
	add(box(0.95, h - 1.25 + 0.2, 0.8, MATS.stone), chx, (1.25 + h) / 2 + 0.1, chz);
	for (const sx of [-1, 1]) add(box(0.2, 0.9, 0.8, MATS.stone), chx + sx * 0.55, 0.8, chz + 0.1);
	const merged = mergeByMaterial(g, roof);
	g.userData = {
		roof: merged.roof, w, d, h, rise, hearth: new THREE.Vector3(chx, 0.38, chz + 0.15),
		addColliders(x, z, rot) {
			const c = Math.cos(rot), s = Math.sin(rot);
			const lb = (lx, lz, bw, bd) => addBox(x + lx * c + lz * s, z - lx * s + lz * c, bw, bd, rot);
			lb(0, -hz, w / 2, T / 2 + 0.05); lb(-hx, 0, T / 2 + 0.05, d / 2); lb(hx, 0, T / 2 + 0.05, d / 2);
			const fw = (w / 2 - DW / 2) / 2; lb(-(DW / 2 + fw), hz, fw, T / 2 + 0.05); lb(DW / 2 + fw, hz, fw, T / 2 + 0.05);
			lb(bed.position.x, bed.position.z, 0.6, 1.05); lb(tb.position.x, tb.position.z, 0.65, 0.42); lb(chx, chz + 0.05, 0.65, 0.45);
			const rec = { x, z, rot, hw: w / 2, hd: d / 2, roof, h: h + rise };
			HOUSES.push(rec); return rec;
		},
	};
	return g;
}

function makeWell(parent, x, y, z) {
	const g = new THREE.Group(); g.position.set(x, y, z);
	const ring = cyl(1.4, 1.5, 1.0, MATS.stone, 12); ring.position.y = 0.5; g.add(ring);
	const water = new THREE.Mesh(new THREE.CircleGeometry(1.15, 12), new THREE.MeshStandardMaterial({ color: 0x2a6f8f, roughness: 0.1, metalness: 0.3 }));
	water.rotation.x = -Math.PI / 2; water.position.y = 0.85; g.add(water);
	for (const s of [-1, 1]) { const p = box(0.2, 2.6, 0.2, MATS.wood); p.position.set(s * 1.3, 1.3, 0); g.add(p); }
	const r = gableRoof(3.4, 2.2, 1.0, MATS.roofs[0]); r.rotation.y = Math.PI / 2; r.position.y = 2.55; g.add(r);
	parent.add(g); addCircle(x, z, 1.6);
	return g;
}

function makeLantern(parent, x, y, z) {
	const g = new THREE.Group(); g.position.set(x, y, z);
	const p = cyl(0.08, 0.1, 3, MATS.darkWood, 6); p.position.y = 1.5; g.add(p);
	const l = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.45, 0.35), MATS.window); l.position.y = 3.1; g.add(l);
	parent.add(g); addCircle(x, z, 0.25);
}

function makeStall(parent, x, y, z, rot, R) {
	const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot;
	const t = box(3.2, 0.9, 1.4, MATS.wood); t.position.y = 0.45; g.add(t);
	for (const sx of [-1.5, 1.5]) for (const sz of [-0.6, 0.6]) { const p = box(0.12, 2.6, 0.12, MATS.darkWood); p.position.set(sx, 1.3, sz); g.add(p); }
	const can = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.0), MATS.cloth[Math.floor(R() * 4)]);
	can.rotation.x = -Math.PI / 2 + 0.25; can.position.y = 2.6; can.castShadow = true; g.add(can);
	for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 0), std([0xd23b2b, 0xf0c030, 0x6cc04a][i % 3])); c.position.set(-1.2 + i * 0.6, 1.0, 0); g.add(c); }
	parent.add(g); addBox(x, z, 1.7, 0.8, rot);
}

function makeBarrel(parent, x, y, z) { const b = cyl(0.45, 0.4, 1.1, MATS.wood, 10); b.position.set(x, y + 0.55, z); parent.add(b); addCircle(x, z, 0.5); }
function makeCrate(parent, x, y, z, r) { const b = box(1, 1, 1, MATS.wood); b.position.set(x, y + 0.5, z); b.rotation.y = r; parent.add(b); addCircle(x, z, 0.65); }
function makeHay(parent, x, y, z) { const b = cyl(0.7, 0.7, 1.2, MATS.hay, 10); b.rotation.z = Math.PI / 2; b.position.set(x, y + 0.7, z); parent.add(b); addCircle(x, z, 0.8); }

function makeBanner(parent, x, y, z, mat) {
	const g = new THREE.Group(); g.position.set(x, y, z);
	const pole = cyl(0.08, 0.1, 7, MATS.darkWood, 6); pole.position.y = 3.5; g.add(pole);
	const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.4, 8, 1), mat);
	flag.geometry.translate(1.1, 0, 0); flag.position.y = 6.2; g.add(flag);
	parent.add(g); addCircle(x, z, 0.2);
	return flag;
}

// ---------------------------------------------------------------- builders
function buildVillage(v, root) {
	const R = rng(v.x * 13 + v.z * 7 + 99);
	const g = new THREE.Group(); root.add(g);
	const y = v.h;
	v.well = new THREE.Vector3(v.x, y, v.z);
	makeWell(g, v.x, y, v.z);
	const n = v.id === 'oakvale' ? 10 : 8;
	v.houses = [];
	for (let i = 0; i < n; i++) {
		const ang = (i + 0.5) / n * Math.PI * 2 + (R() - 0.5) * 0.25;
		const rad = v.r * 0.55 + R() * v.r * 0.22;
		const hx = v.x + Math.sin(ang) * rad, hz = v.z + Math.cos(ang) * rad;
		if (roadDist(hx, hz) < 6) continue;
		const w = 6.2 + R() * 2.4, d = 6 + R() * 2, h = 3.3 + R() * 0.8;
		const house = makeHouse(R, w, d, h);
		const rot = Math.atan2(v.x - hx, v.z - hz);
		house.position.set(hx, getHeight(hx, hz), hz); house.rotation.y = rot;
		g.add(house); house.userData.addColliders(hx, hz, rot);
		house.updateMatrixWorld(true); const hp = house.localToWorld(house.userData.hearth.clone()); makeFire(root, hp.x, hp.y, hp.z, 0.55, true);
		v.houses.push({ x: hx, z: hz, rot });
		// decor next to the house
		const sx = hx + Math.cos(rot) * (w / 2 + 1.3), sz = hz - Math.sin(rot) * (w / 2 + 1.3);
		const r3 = R();
		if (r3 < 0.35) makeBarrel(g, sx, getHeight(sx, sz), sz);
		else if (r3 < 0.6) makeCrate(g, sx, getHeight(sx, sz), sz, R() * 3);
		else if (r3 < 0.8) makeHay(g, sx, getHeight(sx, sz), sz);
	}
	for (let i = 0; i < 4; i++) {
		const a = i / 4 * Math.PI * 2 + Math.PI / 4, lx = v.x + Math.sin(a) * 9, lz = v.z + Math.cos(a) * 9;
		makeLantern(g, lx, getHeight(lx, lz), lz);
	}
	const sa = R() * Math.PI * 2;
	v.stall = { x: v.x + Math.sin(sa) * 6.5, z: v.z + Math.cos(sa) * 6.5, rot: sa };
	makeStall(g, v.stall.x, y, v.stall.z, sa + Math.PI, R);
	const fa = sa + Math.PI * 0.9, fx = v.x + Math.sin(fa) * 6, fz = v.z + Math.cos(fa) * 6;
	const brazier = cyl(0.6, 0.4, 0.9, MATS.metal, 8); brazier.position.set(fx, y + 0.45, fz); g.add(brazier); addCircle(fx, fz, 0.7);
	makeFire(g, fx, y + 0.9, fz, 0.8, false);
	v.elderPos = { x: v.x + Math.sin(sa + Math.PI) * 3.5, z: v.z + Math.cos(sa + Math.PI) * 3.5 };
	v.flag = makeBanner(g, v.x + Math.sin(sa + 2) * 4, y, v.z + Math.cos(sa + 2) * 4, MATS.cloth[1]);
}

function buildCamp(c, root) {
	const R = rng(c.x * 31 + c.z * 3 + 7);
	const g = new THREE.Group(); root.add(g);
	const y = c.h;
	makeFire(g, c.x, y, c.z, 1.3);
	addCircle(c.x, c.z, 1.0);
	const nt = 4 + Math.floor(R() * 2);
	for (let i = 0; i < nt; i++) {
		const a = i / nt * Math.PI * 2 + R() * 0.4, rr = 9 + R() * 5;
		const tx = c.x + Math.sin(a) * rr, tz = c.z + Math.cos(a) * rr;
		const t = new THREE.Mesh(new THREE.ConeGeometry(2.6, 3.4, 4), MATS.tents[Math.floor(R() * MATS.tents.length)]);
		t.castShadow = t.receiveShadow = true;
		t.position.set(tx, getHeight(tx, tz) + 1.6, tz); t.rotation.y = a + Math.PI / 4; g.add(t);
		addCircle(tx, tz, 2.0);
		if (R() < 0.6) makeCrate(g, tx + 2.5, getHeight(tx + 2.5, tz + 1), tz + 1, R() * 3);
	}
	// palisade with two openings
	const stakes = [];
	const N = 46;
	for (let i = 0; i < N; i++) {
		const a = i / N * Math.PI * 2;
		if (Math.abs(Math.sin(a)) > 0.93) continue;
		const px = c.x + Math.sin(a) * c.r, pz = c.z + Math.cos(a) * c.r, hh = 3.2 + R() * 1.2;
		const s = new THREE.CylinderGeometry(0.01, 0.28, 0.9, 5); s.translate(0, hh + 0.45, 0);
		const p = new THREE.CylinderGeometry(0.28, 0.3, hh, 5); p.translate(0, hh / 2, 0);
		const m = mergeGeometries([p, s]); m.translate(px, getHeight(px, pz) - 0.4, pz);
		stakes.push(m); addCircle(px, pz, 0.6);
	}
	const pal = new THREE.Mesh(mergeGeometries(stakes), MATS.wood); pal.castShadow = pal.receiveShadow = true; g.add(pal);
	c.bannerMat = new THREE.MeshStandardMaterial({ color: 0xa01818, side: THREE.DoubleSide, roughness: 0.8 });
	c.flag = makeBanner(g, c.x + 3, y, c.z - 3, c.bannerMat);
	// skull-ish totems
	for (let i = 0; i < 2; i++) {
		const tx = c.x + (i ? 5 : -5), tz = c.z + c.r - 1;
		const p = cyl(0.12, 0.15, 3, MATS.darkWood, 6); p.position.set(tx, getHeight(tx, tz) + 1.5, tz); g.add(p);
		const sk = new THREE.Mesh(new THREE.IcosahedronGeometry(0.35, 0), std(0xe8e0cc)); sk.position.set(tx, getHeight(tx, tz) + 3.1, tz); g.add(sk);
	}
}

function buildFortress(f, root) {
	const g = new THREE.Group(); root.add(g);
	const y = f.h, N = 12, R = f.r, wallH = 9;
	const gateAng = Math.atan2(-f.x, -f.z); // gate faces the island centre
	f.gate = { x: f.x + Math.sin(gateAng) * R, z: f.z + Math.cos(gateAng) * R };
	for (let i = 0; i < N; i++) {
		const a0 = gateAng + (i + 0.5) / N * Math.PI * 2, a1 = gateAng + (i + 1.5) / N * Math.PI * 2;
		const x0 = f.x + Math.sin(a0) * R, z0 = f.z + Math.cos(a0) * R, x1 = f.x + Math.sin(a1) * R, z1 = f.z + Math.cos(a1) * R;
		// tower at each vertex
		const tw = cyl(3, 3.4, wallH + 5, MATS.darkStone, 10); tw.position.set(x0, y + (wallH + 5) / 2 - 1, z0); g.add(tw);
		const tr = new THREE.Mesh(new THREE.ConeGeometry(3.8, 4, 10), MATS.roofs[4]); tr.position.set(x0, y + wallH + 6, z0); tr.castShadow = true; g.add(tr);
		addCircle(x0, z0, 3.3);
		if (i === N - 1) continue; // gap = gate
		const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, len = Math.hypot(x1 - x0, z1 - z0), rot = Math.atan2(x1 - x0, z1 - z0);
		const w = box(2.6, wallH, len, MATS.darkStone); w.position.set(mx, y + wallH / 2 - 1, mz); w.rotation.y = rot; g.add(w);
		for (let k = -2; k <= 2; k++) { const m = box(2.8, 1.2, 1.4, MATS.darkStone); m.position.set(mx + Math.sin(rot) * k * len / 5.5, y + wallH, mz + Math.cos(rot) * k * len / 5.5); m.rotation.y = rot; g.add(m); }
		addBox(mx, mz, 1.5, len / 2, rot);
	}
	// braziers in the courtyard
	for (let i = 0; i < 4; i++) {
		const a = i / 4 * Math.PI * 2 + Math.PI / 4, bx = f.x + Math.sin(a) * 20, bz = f.z + Math.cos(a) * 20;
		const b = cyl(0.8, 0.5, 1.6, MATS.metal, 8); b.position.set(bx, y + 0.8, bz); g.add(b); addCircle(bx, bz, 0.9);
		makeFire(g, bx, y + 1.6, bz, 1.0, false);
	}
	const throne = box(3, 4, 2, MATS.darkStone); const ta = gateAng + Math.PI;
	throne.position.set(f.x + Math.sin(ta) * 32, y + 2, f.z + Math.cos(ta) * 32); throne.rotation.y = ta; g.add(throne);
	f.bannerMat = new THREE.MeshStandardMaterial({ color: 0x220808, emissive: 0x440000, side: THREE.DoubleSide });
	f.flag = makeBanner(g, f.x, y, f.z, f.bannerMat);
}

export const SHRINES = [];
function buildShrines(root) {
	const sectors = [[], [], []];
	for (let iz = 4; iz < SEG - 4; iz += 3) for (let ix = 4; ix < SEG - 4; ix += 3) {
		const h = HEIGHTS[iz * S1 + ix]; if (h < 30) continue;
		const x = ix * CELL - HALF, z = iz * CELL - HALF;
		if (inZone(x, z, 60) || inPlateau(x, z, 40)) continue;
		const s = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 3) % 3;
		sectors[s].push({ x, z, h });
	}
	const names = ['Shrine of Storms', 'Shrine of Embers', 'Shrine of Tides'];
	sectors.forEach((list, i) => {
		if (!list.length) return;
		list.sort((a, b) => b.h - a.h);
		const far = list.filter(c => SHRINES.every(o => Math.hypot(o.x - c.x, o.z - c.z) > 220));
		const pool = far.length ? far : list, p = pool[Math.min(pool.length - 1, 2)];
		const g = new THREE.Group(); const y = getHeight(p.x, p.z);
		g.position.set(p.x, y, p.z); root.add(g);
		const base = cyl(4, 4.6, 4, MATS.stone, 8); base.position.y = -1.2; g.add(base);
		const pillars = [];
		for (let k = 0; k < 4; k++) {
			const a = k / 4 * Math.PI * 2, mat = MATS.stone.clone(); mat.emissive = new THREE.Color(0x000000);
			const c = box(0.6, 4.5, 0.6, mat); c.position.set(Math.sin(a) * 3, 3, Math.cos(a) * 3); g.add(c);
			const rune = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.05, 6, 16), mat); rune.position.set(Math.sin(a) * 2.68, 3.4, Math.cos(a) * 2.68); rune.rotation.y = a; g.add(rune);
			pillars.push({ x: p.x + Math.sin(a) * 3, z: p.z + Math.cos(a) * 3, mat });
		}
		const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.0, 0), MATS.crystal.clone()); crystal.position.y = 3.2; g.add(crystal);
		const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 300, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		beam.position.y = 150; g.add(beam);
		SHRINES.push({ id: 's' + i, name: names[i], x: p.x, z: p.z, y, crystal, beam, active: false, pillars, kind: ['sequence', 'trial', 'sequence'][i], len: [4, 0, 6][i] });
	});
}

export const CHESTS = [];
function makeChest(root, x, z, id) {
	const g = new THREE.Group(); const y = getHeight(x, z); g.position.set(x, y, z); g.rotation.y = Math.random() * 6;
	const base = box(1.2, 0.7, 0.8, MATS.wood); base.position.y = 0.35; g.add(base);
	const trim = box(1.25, 0.12, 0.85, MATS.gold); trim.position.y = 0.6; g.add(trim);
	const lid = new THREE.Group(); lid.position.set(0, 0.7, -0.4); g.add(lid);
	const lm = box(1.2, 0.3, 0.8, MATS.wood); lm.position.set(0, 0.15, 0.4); lid.add(lm);
	const lock = box(0.2, 0.25, 0.1, MATS.gold); lock.position.set(0, 0.0, 0.85); lid.add(lock);
	root.add(g); addCircle(x, z, 0.7);
	CHESTS.push({ id, x, z, y, lid, opened: false, group: g });
}

// ---------------------------------------------------------------- skyview towers
export const TOWERS = [];
function buildTowers(root) {
	const spots = [['Greenvale Tower', 150, -120], ['Sunscar Tower', 360, -170], ['Frostfang Tower', -240, -250], ['Emberwood Tower', -260, 230], ['Blackmarsh Tower', 90, -300]];
	const R = rng(5150);
	spots.forEach(([name, tx, tz], i) => {
		let best = null;
		for (let k = 0; k < 3000 && !best; k++) {
			const rr = 10 + k * 0.08, a = R() * Math.PI * 2, x = tx + Math.cos(a) * rr, z = tz + Math.sin(a) * rr, h = getHeight(x, z);
			if (h < 4 || h > 45 || slopeY(x, z) < 0.93 || inZone(x, z, 30) || roadDist(x, z) < 8 || CHESTS.some(c => Math.hypot(c.x - x, c.z - z) < 8)) continue;
			best = { x, z, h };
		}
		if (!best) return;
		const { x, z, h } = best, g = new THREE.Group(); g.position.set(x, h, z); root.add(g);
		const base = cyl(5.5, 6.2, 1.2, MATS.stone, 10); base.position.y = -0.45; g.add(base);
		const col = cyl(1.4, 2.2, 30, MATS.darkStone, 8); col.position.y = 15; g.add(col);
		for (const y of [6, 14, 22]) { const band = cyl(1.75 - y * 0.012, 1.75 - y * 0.012, 0.5, MATS.gold, 8); band.position.y = y; g.add(band); }
		const top = cyl(3.6, 2.6, 1.2, MATS.stone, 10); top.position.y = 30.4; g.add(top);
		for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + Math.PI / 4, fin = box(0.4, 6, 1.4, MATS.darkStone); fin.position.set(Math.sin(a) * 1.9, 4, Math.cos(a) * 1.9); fin.rotation.y = a; g.add(fin); }
		const crystalMat = new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x2a8cff, emissiveIntensity: 1.2, flatShading: true });
		const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), crystalMat); crystal.position.y = 33.2; g.add(crystal);
		const padMat = new THREE.MeshBasicMaterial({ color: 0x2a8cff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
		const pad = new THREE.Mesh(new THREE.RingGeometry(2.6, 4.6, 40).rotateX(-Math.PI / 2), padMat); pad.position.y = 0.2; g.add(pad);
		const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 260, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0x4aa8ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		beam.position.y = 160; g.add(beam);
		addCircle(x, z, 2.4);
		TOWERS.push({ id: 't' + i, name, x, z, y: h, crystal, crystalMat, padMat, beam, active: false });
	});
}

// ---------------------------------------------------------------- caves (chambers built far off the island; getHeight knows their floors)
export const CAVES = [];
function buildCaves(root) {
	const names = ['Glimmer Grotto', 'Hollowroot Cavern', 'Frostvein Cave', 'Ember Deep', 'Sunken Hollow'];
	const R = rng(8080); let i = 0, tries = 0;
	const rockMat = new THREE.MeshStandardMaterial({ color: 0x4a4550, roughness: 0.95, flatShading: true, side: THREE.BackSide });
	const floorMat = new THREE.MeshStandardMaterial({ color: 0x3e3a3a, roughness: 1, flatShading: true });
	const mouthMat = new THREE.MeshBasicMaterial({ color: 0x050506 });
	while (i < 5 && tries++ < 20000) {
		const x = (R() - 0.5) * 1000, z = (R() - 0.5) * 1000, h = getHeight(x, z), ny = slopeY(x, z);
		if (h < 8 || h > 55 || ny < 0.6 || ny > 0.82 || inZone(x, z, 40) || inPlateau(x, z, 40)) continue;
		if (CAVES.some(c => Math.hypot(c.ex - x, c.ez - z) < 230) || TOWERS.some(t => Math.hypot(t.x - x, t.z - z) < 40)) continue;
		const gx = (getHeight(x + 1, z) - getHeight(x - 1, z)) / 2, gz = (getHeight(x, z + 1) - getHeight(x, z - 1)) / 2, gl = Math.hypot(gx, gz);
		const fx = -gx / gl, fz = -gz / gl; // facing downhill
		const ex = x + fx * 3.5, ez = z + fz * 3.5, ey = getHeight(ex, ez);
		if (ey < 4) continue;
		// entrance: a ring of boulders around a dark mouth, set into the hillside
		const g = new THREE.Group(); g.position.set(x, h - 0.5, z); g.rotation.y = Math.atan2(fx, fz); root.add(g);
		const mouth = new THREE.Mesh(new THREE.CircleGeometry(3.2, 20, 0, Math.PI), mouthMat); mouth.position.set(0, 0.3, 0.6); g.add(mouth);
		for (let k = 0; k <= 8; k++) {
			const a = k / 8 * Math.PI, rk = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + R() * 0.6, 0), MATS.darkStone);
			rk.position.set(Math.cos(a) * 3.6, Math.sin(a) * 3.6 + 0.2, 0.8 + R() * 0.4); rk.rotation.set(R() * 3, R() * 3, R() * 3); rk.castShadow = true; g.add(rk);
		}
		// the chamber
		const cx = 2300 + i * 220, cz = 2300, floor = 200, r = 30, c = { id: 'cave' + i, name: names[i], ex, ez, ey, fx, fz, cx, cz, floor, r };
		CAVES.push(c);
		const cg = new THREE.Group(); cg.position.set(cx, floor, cz); root.add(cg);
		const dome = new THREE.SphereGeometry(r + 2, 44, 18, 0, Math.PI * 2, 0, Math.PI / 2); dome.scale(1, 0.5, 1);
		const dp = dome.attributes.position, v = new THREE.Vector3();
		for (let k = 0; k < dp.count; k++) { v.fromBufferAttribute(dp, k); const n = perlin.noise(v.x / 6 + i * 10, v.y / 6, v.z / 6) * 3.2; const l = Math.hypot(v.x, v.z) || 1; dp.setXYZ(k, v.x + v.x / l * n, Math.max(-0.5, v.y + n * 0.6), v.z + v.z / l * n); }
		dome.computeVertexNormals();
		const domeM = new THREE.Mesh(dome, rockMat); domeM.position.y = -0.6; domeM.receiveShadow = true; cg.add(domeM);
		const fl = new THREE.Mesh(new THREE.CircleGeometry(r + 4, 40).rotateX(-Math.PI / 2), floorMat); fl.position.y = -0.02; fl.receiveShadow = true; cg.add(fl);
		const entry = { x: cx - r + 5, z: cz }; c.entry = entry;
		const clear = (px, pz) => Math.hypot(px - entry.x, pz - entry.z) > 7 && Math.hypot(px - cx, pz - cz) > 5;
		// stalagmites, stalactites, glowing crystals
		for (let k = 0; k < 16; k++) {
			const a = R() * Math.PI * 2, rr = 6 + R() * (r - 9), px = cx + Math.cos(a) * rr, pz = cz + Math.sin(a) * rr;
			if (!clear(px, pz)) continue;
			const hgt = 2 + R() * 4, st = cyl(0.05, 0.6 + R() * 0.6, hgt, MATS.darkStone, 6); st.position.set(px - cx, hgt / 2, pz - cz); cg.add(st); addCircle(px, pz, 0.8);
		}
		for (let k = 0; k < 22; k++) {
			const a = R() * Math.PI * 2, rr = R() * (r - 4), hgt = 1.5 + R() * 3.5, ceil = (r + 1) * 0.5 * Math.sqrt(Math.max(0, 1 - (rr / (r + 2)) ** 2));
			const st = cyl(0.5 + R() * 0.4, 0.04, hgt, MATS.darkStone, 6); st.position.set(Math.cos(a) * rr, ceil - hgt / 2 - 0.3, Math.sin(a) * rr); cg.add(st);
		}
		const glow = [0x40e8ff, 0xb07aff, 0x7dff8a][i % 3];
		const cmat = new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 1.4, roughness: 0.2, flatShading: true });
		for (let k = 0; k < 9; k++) {
			const a = R() * Math.PI * 2, rr = r - 3 - R() * 6, px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
			for (let j = 0; j < 3; j++) { const cr = new THREE.Mesh(new THREE.OctahedronGeometry(0.4 + R() * 0.5, 0), cmat); cr.scale.y = 2.2; cr.position.set(px + (R() - 0.5) * 1.2, 0.6, pz + (R() - 0.5) * 1.2); cr.rotation.set((R() - 0.5) * 0.8, R() * 3, (R() - 0.5) * 0.8); cg.add(cr); }
		}
		// a daylight shaft over the way out, and a campfire in the middle
		const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 16, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
		shaft.position.set(entry.x - cx, 8, 0); cg.add(shaft);
		makeFire(root, cx + 3, floor, cz + 2, 1.2);
		makeChest(root, cx + r - 7, cz + (R() - 0.5) * 10, 'cave_' + i);
		i++;
	}
}

// ---------------------------------------------------------------- vegetation
let swayUniform = { value: 0 };
export function updateWorld(t) { swayUniform.value = t; }
function swayMaterial(m) {
	m.onBeforeCompile = (sh) => {
		sh.uniforms.uTime = swayUniform;
		sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>',
			`#include <begin_vertex>
#ifdef USE_INSTANCING
			float sw = sin(uTime*1.3 + instanceMatrix[3].x*0.21 + instanceMatrix[3].z*0.17) * 0.05 * max(0.0, position.y - 1.2);
			transformed.x += sw; transformed.z += sw*0.6;
#endif`);
	};
	return m;
}
function colored(geo, hex) {
	const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
	geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
	if (geo.index) geo = geo.toNonIndexed();
	geo.deleteAttribute('uv');
	return geo;
}
// Grovemaw (the Mossbound Warden) sleeps as a mossy hill in a clearing of the Emberwood; the trees keep their distance
export const WARDEN = { x: 0, z: 0, r: 24, ok: false };
function pickWardenSite() {
	const b = BIOMES.find(x => x.id === 'autumn'), R = rng(4242);
	for (let k = 0; k < 6000; k++) {
		const a = R() * Math.PI * 2, rr = R() * b.r * 0.6, x = b.x + Math.cos(a) * rr, z = b.z + Math.sin(a) * rr, h = getHeight(x, z);
		if (h < 4 || h > 40 || inZone(x, z, 50) || inPlateau(x, z, 40) || biomeAt(x, z).biome.id !== 'autumn') continue;
		if ([0, 1, 2, 3].some(i => slopeY(x + Math.cos(i * 1.57) * 7, z + Math.sin(i * 1.57) * 7) < 0.9)) continue;
		if (TOWERS.some(t => Math.hypot(t.x - x, t.z - z) < 45) || CAVES.some(c => Math.hypot(c.ex - x, c.ez - z) < 45)) continue;
		Object.assign(WARDEN, { x, z, ok: true });
		return;
	}
}
function buildVegetation(root) {
	const R = rng(4242);
	const RS = PAINT ? 9 : 7; // round, softly lit tiers in the painterly look
	const tier = (r, h, y, c) => puff(colored(new THREE.ConeGeometry(r, h, RS).translate(0, y, 0), c), 0, y - h * 0.55, 0, h * 0.9, { bend: 0.55, dark: 0.55, light: 1.15 });
	const pineParts = (c1, c2, c3) => [
		colored(new THREE.CylinderGeometry(0.22, 0.32, 2, 6).translate(0, 1, 0), 0x5a3d26),
		tier(2.1, 3.2, 3.0, c1), tier(1.65, 2.7, 4.4, c2), tier(1.1, 2.1, 5.7, c3),
	];
	const pine = mergeGeometries(pineParts(0x2f5d34, 0x356b3a, 0x3d7a42));
	const snowPine = mergeGeometries([...pineParts(0x2a4d3a, 0x2f5640, 0x355f46),
		colored(new THREE.ConeGeometry(1.75, 0.9, 7).translate(0, 4.1, 0), 0xf2f6fb),
		colored(new THREE.ConeGeometry(1.3, 0.8, 7).translate(0, 5.3, 0), 0xf2f6fb),
		colored(new THREE.ConeGeometry(0.75, 1.0, 7).translate(0, 6.45, 0), 0xf8fbff)]);
	// broadleaf crowns: in the painterly look, a clump of round puffs lit as one soft ball, darker underneath
	const blob = (r, x, y, z, c, seed, detail = PAINT ? 1 : 0) => {
		const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position;
		if (PAINT) for (let i = 0; i < p.count; i++) { const k = 1 + (Math.sin(p.getX(i) * 3.1 + seed) * Math.sin(p.getY(i) * 2.7 + seed * 1.7) * Math.sin(p.getZ(i) * 2.9)) * 0.12; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
		return colored(g.translate(x, y, z), c);
	};
	const oakOf = (c1, c2, c3) => mergeGeometries([
		colored(new THREE.CylinderGeometry(0.25, 0.4, 3, 6).translate(0, 1.5, 0), 0x5e4128),
		...(PAINT ? [[0.9, 0.5], [-0.8, 2.6], [0.2, 4.3]].map(([tilt, yaw]) => colored(new THREE.CylinderGeometry(0.07, 0.16, 2.2, 5).translate(0, 1.1, 0).rotateZ(tilt).rotateY(yaw).translate(0, 2.8, 0), 0x5e4128)) : []),
		...(PAINT ? [blob(2.2, 0, 4.5, 0, c1, 1), blob(1.6, 1.3, 3.9, 0.6, c2, 2), blob(1.55, -1.2, 4.0, -0.6, c3, 3), blob(1.4, 0.1, 5.4, -0.2, c2, 4), blob(1.3, -0.4, 3.7, 1.2, c1, 5, 0)]
			.map(g => puff(g, 0, 4.4, 0, 2.6))
			: [blob(2.2, 0, 4.2, 0, c1), blob(1.6, 1.1, 3.6, 0.6, c2), blob(1.5, -1.0, 3.8, -0.5, c3)]),
	]);
	const oak = oakOf(0x4f8a35, 0x5c9a3c, 0x467d30);
	const bushOf = (c) => PAINT ? puff(mergeGeometries([blob(0.75, 0, 0.5, 0, c, 7, 0), blob(0.55, 0.5, 0.4, 0.2, c, 8, 0), blob(0.5, -0.45, 0.38, -0.2, c, 9, 0)]), 0, 0.3, 0, 0.8, { bend: 0.95 })
		: colored(new THREE.IcosahedronGeometry(0.9, 0).scale(1, 0.75, 1).translate(0, 0.45, 0), c);
	const bush = bushOf(0x4c8a34);
	const autumnBush = bushOf(0xc8642a);
	const rockG = colored(new THREE.DodecahedronGeometry(1, 0), 0x8f8a84);
	const flower = mergeGeometries([
		colored(new THREE.ConeGeometry(0.05, 0.6, 3).translate(0, 0.3, 0), 0x3f7a2a),
		colored(new THREE.IcosahedronGeometry(0.14, 0).translate(0, 0.62, 0), 0xffffff),
	]);
	// desert
	const arm = (side, y, len) => [
		colored(new THREE.CylinderGeometry(0.22, 0.22, len, 7).rotateZ(Math.PI / 2).translate(side * (0.35 + len / 2), y, 0), 0x5f9c4a),
		colored(new THREE.CylinderGeometry(0.2, 0.22, 1.5, 7).translate(side * (0.35 + len), y + 0.75, 0), 0x5f9c4a),
		colored(new THREE.SphereGeometry(0.2, 6, 2, 0, TAU, 0, Math.PI / 2).translate(side * (0.35 + len), y + 1.5, 0), 0x6aa856)];
	const cactus = mergeGeometries([
		colored(new THREE.CylinderGeometry(0.38, 0.42, 4.2, 8).translate(0, 2.1, 0), 0x5a9a48),
		colored(new THREE.SphereGeometry(0.38, 8, 2, 0, TAU, 0, Math.PI / 2).translate(0, 4.2, 0), 0x6aa856),
		...arm(1, 1.8, 0.5), ...arm(-1, 2.5, 0.4),
		colored(new THREE.IcosahedronGeometry(0.16, 0).translate(0, 4.6, 0), 0xff5f8a)]);
	const mesa = mergeGeometries([
		colored(new THREE.CylinderGeometry(1.6, 2.1, 2.2, 7).translate(0, 1.1, 0), 0xc77d4a),
		colored(new THREE.CylinderGeometry(1.3, 1.6, 2.0, 7).translate(0.2, 3.2, 0), 0xd99a62),
		colored(new THREE.CylinderGeometry(1.7, 1.35, 0.6, 7).translate(0.2, 4.5, 0), 0xb86a3c)]);
	const deadBush = mergeGeometries([0, 1.2, 2.4, 3.6, 4.8].map((a, i) => colored(new THREE.CylinderGeometry(0.03, 0.06, 1.1 - i * 0.08, 4)
		.translate(0, 0.5, 0).rotateZ(0.5 + (i % 2) * 0.2).rotateY(a), 0x8a6a44)));
	// swamp
	const willow = mergeGeometries([
		colored(new THREE.CylinderGeometry(0.3, 0.55, 3.6, 6).translate(0, 1.8, 0), 0x3d3324),
		puff(colored(new THREE.IcosahedronGeometry(2.4, PAINT ? 1 : 0).scale(1.2, 0.6, 1.2).translate(0, 4.4, 0), 0x4a5e2c), 0, 4.0, 0, 2.2),
		...[0, 1, 2, 3, 4, 5].map(i => colored(new THREE.ConeGeometry(0.75, 3.2, 5).rotateX(Math.PI).translate(Math.cos(i * 1.05) * 2.1, 2.9, Math.sin(i * 1.05) * 2.1), 0x56702f))]);
	const reeds = mergeGeometries([0, 1, 2, 3, 4, 5, 6].map(i => colored(new THREE.ConeGeometry(0.05, 1.6 + (i % 3) * 0.4, 3)
		.translate(Math.cos(i * 2.4) * 0.35, 0.8, Math.sin(i * 2.4) * 0.35), i % 3 ? 0x6f8a3a : 0x8a7a40)));
	const shroom = mergeGeometries([
		colored(new THREE.CylinderGeometry(0.08, 0.11, 0.55, 6).translate(0, 0.27, 0), 0xe6e0c8),
		colored(new THREE.SphereGeometry(0.32, 8, 5, 0, TAU, 0, Math.PI / 2).translate(0, 0.5, 0), 0x40ffd0),
		colored(new THREE.CylinderGeometry(0.05, 0.07, 0.3, 5).translate(0.35, 0.15, 0.1), 0xe6e0c8),
		colored(new THREE.SphereGeometry(0.18, 7, 4, 0, TAU, 0, Math.PI / 2).translate(0.35, 0.28, 0.1), 0x8cff6a)]);
	const deadTree = mergeGeometries([
		colored(new THREE.CylinderGeometry(0.18, 0.4, 4.5, 6).translate(0, 2.25, 0), 0x3a302a),
		colored(new THREE.CylinderGeometry(0.06, 0.14, 2.0, 5).translate(0, 1, 0).rotateZ(0.8).translate(0, 2.6, 0), 0x3a302a),
		colored(new THREE.CylinderGeometry(0.05, 0.12, 1.7, 5).translate(0, 0.85, 0).rotateZ(-0.9).translate(0, 3.3, 0), 0x3a302a),
		colored(new THREE.CylinderGeometry(0.04, 0.1, 1.4, 5).translate(0, 0.7, 0).rotateX(0.8).translate(0, 3.8, 0), 0x3a302a)]);
	// snow
	const ice = mergeGeometries([0, 1, 2, 3].map(i => colored(new THREE.ConeGeometry(0.35 - i * 0.05, 2.4 - i * 0.4, 5)
		.translate(0, 1.1 - i * 0.2, 0).rotateZ((i - 1.5) * 0.3).rotateY(i * 1.6), 0xa8e4ff)));
	const snowRock = mergeGeometries([colored(new THREE.DodecahedronGeometry(1, 0), 0x8e939c), colored(new THREE.DodecahedronGeometry(0.85, 0).scale(1, 0.4, 1).translate(0, 0.62, 0), 0xf4f8fc)]);
	// ash
	const obsidian = mergeGeometries([0, 1, 2].map(i => colored(new THREE.OctahedronGeometry(0.7 - i * 0.15, 0).scale(0.7, 2.2, 0.7)
		.translate(Math.cos(i * 2.1) * 0.5, 1.2 - i * 0.2, Math.sin(i * 2.1) * 0.5), 0x2a2030)));
	const charStump = colored(new THREE.CylinderGeometry(0.3, 0.45, 1.4, 6).translate(0, 0.7, 0), 0x231c18);

	// where: list of biome ids this plant grows in (picked per spot by sampling the biome weights)
	const G = ['meadow'];
	const specs = [
		{ geo: pine, n: 2300, where: G, ok: (x, z, h, ny, f) => h > 6 && h < 66 && ny > 0.78 && (f > 0.0 || h > 28), s: [0.8, 1.6], r: 0.45, shadow: true },
		{ geo: oak, n: 1100, where: G, ok: (x, z, h, ny, f) => h > 2.5 && h < 32 && ny > 0.85 && f > -0.15, s: [0.8, 1.4], r: 0.5, shadow: true },
		{ geo: bush, n: 1800, where: G, ok: (x, z, h, ny) => h > 2 && h < 45 && ny > 0.8, s: [0.6, 1.5], r: 0 },
		{ geo: rockG, n: 800, where: [...G, 'autumn', 'swamp'], ok: (x, z, h, ny) => h > -1 && ny > 0.55, s: [0.5, 2.6], r: 0.8, rock: true, shadow: true },
		{ geo: flower, n: 3000, where: G, ok: (x, z, h, ny) => h > 2.5 && h < 30 && ny > 0.9, s: [0.8, 1.4], r: 0, flower: true, cols: [0xff5a7a, 0xffd23f, 0xffffff, 0xb07aff, 0xff8c2a] },
		// autumn
		{ geo: oakOf(0xd9622b, 0xe8842e, 0xc4452a), n: 650, where: ['autumn'], ok: (x, z, h, ny) => h > 2.5 && h < 50 && ny > 0.8, s: [0.9, 1.5], r: 0.5, shadow: true },
		{ geo: oakOf(0xf0b030, 0xe89a28, 0xd8c040), n: 500, where: ['autumn'], ok: (x, z, h, ny) => h > 2.5 && h < 50 && ny > 0.8, s: [0.9, 1.5], r: 0.5, shadow: true },
		{ geo: oakOf(0xb8302a, 0xd0482c, 0x9a2a28), n: 350, where: ['autumn'], ok: (x, z, h, ny) => h > 2.5 && h < 50 && ny > 0.8, s: [0.9, 1.5], r: 0.5, shadow: true },
		{ geo: autumnBush, n: 900, where: ['autumn'], ok: (x, z, h, ny) => h > 2 && ny > 0.8, s: [0.6, 1.4], r: 0 },
		// desert
		{ geo: cactus, n: 700, where: ['desert'], ok: (x, z, h, ny) => h > 2.5 && ny > 0.85, s: [0.7, 1.4], r: 0.5, shadow: true },
		{ geo: mesa, n: 160, where: ['desert'], ok: (x, z, h, ny) => h > 2 && ny > 0.7, s: [1, 3.2], r: 1.8, shadow: true },
		{ geo: deadBush, n: 900, where: ['desert', 'ash'], ok: (x, z, h) => h > 2, s: [0.7, 1.4], r: 0 },
		// swamp
		{ geo: willow, n: 420, where: ['swamp'], ok: (x, z, h, ny) => h > 1.2 && ny > 0.8, s: [0.9, 1.5], r: 0.6, shadow: true },
		{ geo: deadTree, n: 450, where: ['swamp', 'ash'], ok: (x, z, h) => h > 0.6, s: [0.8, 1.5], r: 0.4, shadow: true },
		{ geo: reeds, n: 1800, where: ['swamp'], ok: (x, z, h) => h > -0.6 && h < 2.6, s: [0.8, 1.5], r: 0 },
		{ geo: shroom, n: 700, where: ['swamp'], ok: (x, z, h) => h > 1, s: [0.8, 2.2], r: 0, glow: true },
		// snow
		{ geo: snowPine, n: 1500, where: ['snow'], ok: (x, z, h, ny) => h > 2 && h < 80 && ny > 0.75, s: [0.8, 1.7], r: 0.45, shadow: true },
		{ geo: snowRock, n: 500, where: ['snow'], ok: (x, z, h, ny) => h > 0 && ny > 0.6, s: [0.6, 2.4], r: 0.8, rock: true, shadow: true },
		{ geo: ice, n: 380, where: ['snow'], ok: (x, z, h, ny) => h > 2 && ny > 0.8, s: [0.8, 2.0], r: 0.4, glowSoft: true },
		// ash
		{ geo: obsidian, n: 420, where: ['ash'], ok: (x, z, h) => h > 1, s: [0.8, 2.2], r: 0.6, shadow: true },
		{ geo: charStump, n: 300, where: ['ash'], ok: (x, z, h) => h > 1, s: [0.7, 1.3], r: 0.35 },
	];
	const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
	const pickBiome = (x, z) => { const w = biomeWeights(x, z); let r = R(); for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return BIOMES[i].id; } return 'meadow'; };
	for (const s of specs) {
		const soft = PAINT && [pine, snowPine, oak, bush, autumnBush, willow].includes(s.geo) || (PAINT && s.where[0] === 'autumn' && s.shadow);
		const opts = { vertexColors: true, flatShading: !soft, roughness: 0.9 };
		if (s.glow) Object.assign(opts, { emissive: 0xffffff, emissiveIntensity: 0.0 });
		if (s.glowSoft) Object.assign(opts, { emissive: 0x3a7090, roughness: 0.25, metalness: 0.1 });
		const mat = swayMaterial(new THREE.MeshStandardMaterial(opts));
		if (soft) { mat.defines = { MATTE: 1 }; foliageLook(mat, s.geo === pine || s.geo === snowPine ? 1.5 : 0.95); } // foliage is matte: no bright rims of specular on the soft crown edges
		if (s.rock || s.geo === mesa) rockLook(mat, s.geo === rockG);
		if (s.glow) { mat.emissiveMap = null; glowMats.push(mat); mat.onBeforeCompile = ((ob) => (sh) => { ob(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= vColor.rgb;'); })(mat.onBeforeCompile); }
		// leaf cards over the crown (sampled from the plant before its vertices are merged)
		const isPine = s.geo === pine || s.geo === snowPine, isBush = s.geo === bush || s.geo === autumnBush;
		const cards = soft ? leafCards(s.geo, isPine ? { n: 150, size: 1.3, kind: 'needle', seed: 3, depth: 0.6 } : isBush ? { n: 46, size: 0.85, seed: 5, depth: 0.55 } : s.geo === willow ? { n: 180, size: 1.5, seed: 9, depth: 0.9 } : { n: 260, size: 1.5, seed: 7, depth: 1.0 }) : null;
		if (cards) { const inset = isPine ? 0.6 : isBush ? 0.42 : 1.1; leafCore(s.geo, inset, 0.45); /* the solid crown sinks deep and dark; the leaves make the shape */ mat.defines.LEAF_CORE = 1; mat.defines.CORE_INSET = inset.toFixed(2); }
		if (soft && !s.geo.index) s.geo = mergeVertices(s.geo, 1e-3); // smooth crowns share their vertices: index them (far fewer vertices to shade)
		seeThrough(mat);
		const im = new THREE.InstancedMesh(s.geo, mat, s.n);
		let count = 0, tries = 0;
		while (count < s.n && tries < s.n * 14) {
			tries++;
			const x = (R() - 0.5) * (WORLD_SIZE - 80), z = (R() - 0.5) * (WORLD_SIZE - 80);
			const h = getHeight(x, z); if (h < -1) continue;
			if (!s.where.includes(pickBiome(x, z))) continue;
			const f = fbm(x / 120, z / 120, 2, 3.3);
			const ny = slopeY(x, z);
			if (!s.ok(x, z, h, ny, f)) continue;
			if (inZone(x, z, s.rock ? 4 : 8) || roadDist(x, z) < 4.5) continue;
			if (WARDEN.ok && !s.flower && Math.hypot(x - WARDEN.x, z - WARDEN.z) < WARDEN.r * (0.85 + R() * 0.3)) continue;
			if (inPlateau(x, z, 4) && (Object.values(PLATEAU.spots).some(p => Math.hypot(p.x - x, p.z - z) < 13) || R() < 0.55)) continue;
			if (TOWERS.some(t => Math.abs(t.x - x) < 8 && Math.abs(t.z - z) < 8) || CAVES.some(c => Math.abs(c.ex - x) < 7 && Math.abs(c.ez - z) < 7)) continue;
			if (s.flower && R() < 0.6 && f > 0.1) continue;
			const k = s.s[0] + R() * (s.s[1] - s.s[0]);
			if (s.rock) { e.set(R() * 3, R() * 3, R() * 3); sc.set(k * (0.8 + R() * 0.6), k * (0.5 + R() * 0.5), k * (0.8 + R() * 0.6)); p.set(x, h + sc.y * 0.3 - 0.2, z); if (s.geo === snowRock) e.set((R() - 0.5) * 0.3, R() * 6, (R() - 0.5) * 0.3); }
			else { e.set((R() - 0.5) * 0.12, R() * 6.28, (R() - 0.5) * 0.12); sc.set(k, k * (0.85 + R() * 0.3), k); p.set(x, h - 0.15, z); }
			q.setFromEuler(e); m4.compose(p, q, sc); im.setMatrixAt(count, m4);
			if (s.cols) col.setHex(s.cols[Math.floor(R() * s.cols.length)]);
			else col.setHSL(0, 0, 0.75 + R() * 0.35);
			im.setColorAt(count, col);
			if (s.r && (!s.rock || k > 1.1)) addCircle(x, z, s.r * k);
			count++;
		}
		im.count = count; im.castShadow = !!s.shadow; im.receiveShadow = true;
		if (cards && count) {
			const cm = new THREE.InstancedMesh(cards, leafCardMaterial(cards.userData.cardKind, swayMaterial), count);
			for (let i = 0; i < count; i++) { im.getMatrixAt(i, m4); cm.setMatrixAt(i, m4); im.getColorAt(i, col); cm.setColorAt(i, col); }
			cm.receiveShadow = true; cm.castShadow = false;
			for (const t of splitByTile(cm, 80)) { t.userData.cardTile = true; root.add(t); } // small tiles: cards fold away by 135 m, so far tiles are skipped whole
		}
		for (const t of splitByTile(im, 350)) root.add(t);
	}
}
// One InstancedMesh per species spans the whole isle, so it can never be culled: every tree is drawn every
// frame, and again into the shadow map. Splitting each species into 350 m tiles lets off-screen tiles be skipped
// (and the shadow pass, which covers ~120 m round the hero, draws only the tiles near it).
function splitByTile(im, size) {
	const tiles = new Map(), m4 = new THREE.Matrix4(), c = new THREE.Color(), n = Math.ceil(WORLD_SIZE / size);
	for (let i = 0; i < im.count; i++) {
		im.getMatrixAt(i, m4);
		const x = m4.elements[12], z = m4.elements[14];
		const key = Math.min(n - 1, Math.max(0, Math.floor((x + HALF) / size))) * n + Math.min(n - 1, Math.max(0, Math.floor((z + HALF) / size)));
		(tiles.get(key) || tiles.set(key, []).get(key)).push(i);
	}
	const out = [];
	for (const idx of tiles.values()) {
		const t = new THREE.InstancedMesh(im.geometry, im.material, idx.length);
		idx.forEach((i, j) => { im.getMatrixAt(i, m4); t.setMatrixAt(j, m4); if (im.instanceColor) { im.getColorAt(i, c); t.setColorAt(j, c); } });
		t.castShadow = im.castShadow; t.receiveShadow = im.receiveShadow;
		t.instanceMatrix.needsUpdate = true; if (t.instanceColor) t.instanceColor.needsUpdate = true;
		t.computeBoundingSphere(); t.computeBoundingBox?.();
		out.push(t);
	}
	im.dispose();
	return out;
}
// glowcap mushrooms brighten at night (set from the game's day/night cycle)
const glowMats = [];
export function setNightGlow(n) { for (const m of glowMats) m.emissiveIntensity = 0.15 + n * 1.6; }

// smouldering vents in the Cinderwaste (reuse the campfire flames, so they also light up at night)
function buildVents(root) {
	const R = rng(999), b = BIOMES[BI.ash];
	const lava = new THREE.MeshStandardMaterial({ color: 0xff5a1a, emissive: 0xff3a00, emissiveIntensity: 1.6, roughness: 0.6 });
	let n = 0, tries = 0;
	while (n < 14 && tries++ < 3000) {
		const a = R() * TAU, rr = Math.sqrt(R()) * b.r * 0.8, x = b.x + Math.cos(a) * rr, z = b.z + Math.sin(a) * rr;
		const h = getHeight(x, z);
		if (h < 2 || slopeY(x, z) < 0.85 || inZone(x, z, 10) || biomeWeights(x, z)[BI.ash] < 0.6) continue;
		const g = new THREE.Group(); g.position.set(x, h, z); root.add(g);
		const pool = new THREE.Mesh(new THREE.CircleGeometry(1.6, 10).rotateX(-Math.PI / 2), lava); pool.position.y = 0.06; g.add(pool);
		for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), MATS.darkStone); const aa = i / 6 * TAU; r.position.set(Math.cos(aa) * 1.8, 0.1, Math.sin(aa) * 1.8); r.scale.y = 0.6; r.castShadow = true; g.add(r); }
		makeFire(root, x, h, z, 0.8, false);
		addCircle(x, z, 1.9); n++;
	}
}
// ---------------------------------------------------------------- Kindlecrest Plateau
// The landmarks of the training grounds. The game (game.js) adds the people, the props and the lessons.
export const PLATEAU_BITS = {};
function buildPlateau(root) {
	const P = PLATEAU, S = P.spots, R = rng(6061);
	const glyph = new THREE.MeshStandardMaterial({ color: 0xd8ffe8, emissive: 0x37ff8c, emissiveIntensity: 1.4, roughness: 0.4 });
	glowMats.push(glyph);
	const at = (p, dy = 0) => new THREE.Vector3(p.x, getHeight(p.x, p.z) + dy, p.z);
	// the Waking Ring: seven leaning standing stones round a glowing dais, where the golem wakes
	{
		const c = at(S.spawn), g = new THREE.Group(); g.position.copy(c); root.add(g);
		const dais = cyl(4.2, 4.6, 0.5, MATS.stone, 14); dais.position.y = 0.1; g.add(dais);
		const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.08, 6, 40).rotateX(Math.PI / 2), glyph); ring.position.y = 0.37; g.add(ring);
		for (let i = 0; i < 7; i++) {
			const a = i / 7 * TAU + 0.2, r = 7.5, h = 3.5 + R() * 2.2;
			const st = box(1.1, h, 0.7, MATS.darkStone); st.position.set(Math.cos(a) * r, h / 2 - 0.3, Math.sin(a) * r); st.rotation.y = -a; st.rotation.z = (R() - 0.5) * 0.25; g.add(st);
			const rune = box(0.12, h * 0.55, 0.05, glyph); rune.position.set(Math.cos(a) * (r - 0.37), h * 0.45, Math.sin(a) * (r - 0.37)); rune.rotation.y = -a + Math.PI / 2; g.add(rune);
			addCircle(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r, 0.7);
		}
	}
	// a waystone at each training spot: a short carved post with a glowing cap (the game lights the current one)
	PLATEAU_BITS.posts = {};
	for (const k of ['lookout', 'spar', 'vault', 'fire', 'keeper']) {
		const p = S[k], g = new THREE.Group(), off = k === 'keeper' ? [-3, -2] : k === 'fire' ? [3.2, -2] : k === 'vault' ? [-5.5, -3.5] : [2.5, 2.5];
		g.position.copy(at({ x: p.x + off[0], z: p.z + off[1] })); root.add(g);
		const post = cyl(0.35, 0.45, 2.2, MATS.darkStone, 6); post.position.y = 1.1; g.add(post);
		const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), glyph); cap.position.y = 2.5; g.add(cap);
		addCircle(g.position.x, g.position.z, 0.5);
		PLATEAU_BITS.posts[k] = { g, cap };
	}
	// the lookout: a broken arch on the north-west rim
	{
		const c = at(S.lookout), g = new THREE.Group(); g.position.copy(c); g.rotation.y = 0.8; root.add(g);
		for (const sx of [-2.2, 2.2]) { const pl = box(1, 5, 1, MATS.stone); pl.position.set(sx, 2.3, 0); g.add(pl); addCircle(c.x + sx * Math.cos(0.8), c.z - sx * Math.sin(0.8), 0.7); }
		const lintel = box(5.6, 0.8, 1.1, MATS.stone); lintel.position.set(-0.4, 5.1, 0); lintel.rotation.z = 0.12; g.add(lintel);
	}
	// sparring ground: a circle of flat stones and two wooden practice posts
	{
		const c = at(S.spar);
		for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, r = 11; const st = box(1.4, 0.35, 0.9, MATS.stone); st.position.set(c.x + Math.cos(a) * r, getHeight(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r) + 0.1, c.z + Math.sin(a) * r); st.rotation.y = -a; root.add(st); }
		for (const [dx, dz] of [[-6, -6], [7, -5]]) { const x = c.x + dx, z = c.z + dz, y = getHeight(x, z); const post = cyl(0.25, 0.3, 2.2, MATS.wood, 8); post.position.set(x, y + 1.1, z); root.add(post); const arm = cyl(0.12, 0.12, 1.6, MATS.wood, 6); arm.rotation.z = Math.PI / 2; arm.position.set(x, y + 1.6, z); root.add(arm); addCircle(x, z, 0.4); }
	}
	// the vault: a round stone hatch set in a paved apron; the game puts a boulder on it and a chest inside
	{
		const c = at(S.vault), g = new THREE.Group(); g.position.copy(c); root.add(g);
		const apron = cyl(4.5, 4.8, 0.4, MATS.stone, 16); apron.position.y = -0.05; g.add(apron);
		const pit = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.1, 20), new THREE.MeshBasicMaterial({ color: 0x07090a })); pit.position.y = 0.17; g.add(pit);
		const hatch = new THREE.Group(); hatch.position.y = 0.22; g.add(hatch);
		const lidM = cyl(1.75, 1.75, 0.18, MATS.darkStone, 20); hatch.add(lidM);
		const lidRune = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.06, 6, 30).rotateX(Math.PI / 2), glyph); lidRune.position.y = 0.1; hatch.add(lidRune);
		for (let i = 0; i < 4; i++) { const a = i / 4 * TAU; const bar = box(0.12, 0.05, 0.9, glyph); bar.position.set(Math.cos(a) * 0.55, 0.1, Math.sin(a) * 0.55); bar.rotation.y = -a; hatch.add(bar); }
		PLATEAU_BITS.vault = { g, hatch, y: c.y };
	}
	// a cookfire in a ring of stones, with a log bench
	{
		const c = at(S.fire);
		makeFire(root, c.x, c.y, c.z, 1, true);
		for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), MATS.stone); r.position.set(c.x + Math.cos(a) * 1.25, c.y + 0.1, c.z + Math.sin(a) * 1.25); r.castShadow = true; root.add(r); }
		const bench = cyl(0.3, 0.3, 2.6, MATS.darkWood, 8); bench.rotation.z = Math.PI / 2; bench.position.set(c.x, getHeight(c.x, c.z - 3) + 0.3, c.z - 3); root.add(bench);
		addCircle(c.x, c.z, 1.1);
	}
	// the keeper's overlook on the south rim: a small hut of stone and timber with a flag towards Oakvale
	{
		const c = at(S.keeper), g = new THREE.Group(); g.position.copy(c); g.rotation.y = Math.atan2(40, 210) + Math.PI; root.add(g);
		const hut = makeHouse(R, 5.6, 5.2, 3.1); hut.position.set(-5.5, 0, -4); g.add(hut);
		const bannerMat = new THREE.MeshStandardMaterial({ color: 0x2e8a5a, roughness: 0.8, side: THREE.DoubleSide });
		const pole = cyl(0.08, 0.1, 7, MATS.darkWood, 6); pole.position.set(3.5, 3.5, -2); g.add(pole);
		const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.4, 8, 1).translate(1.1, 0, 0), bannerMat); flag.position.set(3.5, 6.2, -2); g.add(flag);
		const wp = new THREE.Vector3(-5.5, 0, -4).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y).add(c); hut.userData.addColliders(wp.x, wp.z, g.rotation.y);
	}
}

// ---------------------------------------------------------------- minimap base image
function buildMapCanvas() {
	const N = 384, cv = document.createElement('canvas'); cv.width = cv.height = N;
	const ctx = cv.getContext('2d'), img = ctx.createImageData(N, N);
	for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
		const x = (i + 0.5) / N * WORLD_SIZE - HALF, z = (j + 0.5) / N * WORLD_SIZE - HALF;
		const h = getHeight(x, z), shade = Math.max(0.55, Math.min(1.3, 1 + (getHeight(x - 3, z - 3) - h) * 0.12));
		let r, g, b;
		if (h < 0) { const d = Math.min(1, -h / 25); r = 40 - d * 20; g = 110 - d * 50; b = 150 - d * 40; }
		else if (h < 2.2) { r = 220; g = 200; b = 150; }
		else if (h > 72) { r = 240; g = 244; b = 250; }
		else if (h > 48) { r = 130; g = 122; b = 112; }
		else { const t = h / 48; r = 95 + t * 20; g = 140 - t * 25; b = 60 + t * 10; }
		if (h >= 2.2 && h <= 48) {
			const w = biomeWeights(x, z), mix = (cr, cg, cb, t) => { r += (cr - r) * t; g += (cg - g) * t; b += (cb - b) * t; };
			mix(205, 175, 115, w[BI.desert]); mix(80, 95, 55, w[BI.swamp]); mix(232, 238, 245, w[BI.snow]); mix(190, 120, 55, w[BI.autumn]); mix(70, 58, 52, w[BI.ash]);
		} else if (h > 0 && h < 2.2) { const w = biomeWeights(x, z); r += (75 - r) * w[BI.swamp]; g += (68 - g) * w[BI.swamp]; b += (48 - b) * w[BI.swamp]; }
		if (h > 0 && roadDist(x, z) < 3) { r = 170; g = 135; b = 90; }
		const k = (j * N + i) * 4;
		img.data[k] = r * shade; img.data[k + 1] = g * shade; img.data[k + 2] = b * shade; img.data[k + 3] = 255;
	}
	ctx.putImageData(img, 0, 0);
	return cv;
}

// ---------------------------------------------------------------- entry
export function buildWorld(scene, grassTex) {
	const terrain = buildTerrain(grassTex);
	scene.add(terrain);
	const root = new THREE.Group(); scene.add(root);
	VILLAGES.forEach(v => buildVillage(v, root));
	TERRAIN.houses = HOUSES; // the grass field keeps out of house footprints
	CAMPS.forEach(c => buildCamp(c, root));
	buildFortress(FORTRESS, root);
	buildShrines(root);
	// chests in the wilds + a few guarded ones
	const R = rng(777); let id = 0, tries = 0;
	while (CHESTS.length < 18 && tries++ < 5000) {
		const x = (R() - 0.5) * 1000, z = (R() - 0.5) * 1000, h = getHeight(x, z);
		if (h < 2 || h > 55 || slopeY(x, z) < 0.85 || inZone(x, z, 15) || inPlateau(x, z, 20)) continue;
		if (CHESTS.some(c => Math.hypot(c.x - x, c.z - z) < 70)) continue;
		makeChest(root, x, z, 'k' + id++);
	}
	CAMPS.forEach(c => makeChest(root, c.x - 4, c.z + 4, 'camp_' + c.id));
	buildTowers(root);
	buildCaves(root);
	buildPlateau(root);
	pickWardenSite();
	buildVegetation(root);
	buildVents(root);
	const mc = buildMapCanvas();
	return { terrain, root, mapCanvas: mc };
}
