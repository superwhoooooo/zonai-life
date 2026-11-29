// "three" for the whole game (see the importmap in index.html): the real three.js, with the faceted primitives
// swapped for smooth ones, so every model built from them is rounded and smoothly lit instead of a bunch of facets.
//   - no material is flat-shaded
//   - boxes get rounded edges and corners (unless the caller asked for its own segments)
//   - low-detail icosahedra, dodecahedra, octahedra and tetrahedra become smooth spheres
//     (dodecahedra, which are only ever used as rocks here, become gently lumpy, rounded boulders)
//   - cones, cylinders, spheres and tori get enough segments to read round
// ?faceted turns all of this off.
export * from './three.module.js';
import * as T from './three.module.js';

const ON = !(typeof location !== 'undefined' && new URLSearchParams(location.search).has('faceted'));

// ---- materials: never flat-shaded
const smoothMat = (Base) => class extends Base {
	constructor(o) { super(o); if (ON) this.flatShading = false; }
	copy(s) { super.copy(s); if (ON) this.flatShading = false; return this; }
};
export const MeshStandardMaterial = smoothMat(T.MeshStandardMaterial);
export const MeshPhysicalMaterial = smoothMat(T.MeshPhysicalMaterial);
export const MeshLambertMaterial = smoothMat(T.MeshLambertMaterial);
export const MeshPhongMaterial = smoothMat(T.MeshPhongMaterial);
export const MeshToonMaterial = smoothMat(T.MeshToonMaterial);

// ---- smooth normals for any geometry: faces that share a corner position share one normal (area weighted)
export function smoothNormals(g) {
	const P = g.attributes.position, I = g.index, n = P.count, key = new Array(n), acc = new Map();
	for (let i = 0; i < n; i++) key[i] = `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`;
	const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), fn = new T.Vector3();
	const tris = I ? I.count / 3 : n / 3, at = (k) => I ? I.getX(k) : k;
	for (let t = 0; t < tris; t++) {
		const i0 = at(t * 3), i1 = at(t * 3 + 1), i2 = at(t * 3 + 2);
		a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
		fn.subVectors(c, b).cross(a.sub(b)); // length = 2 * area
		for (const i of [i0, i1, i2]) { let v = acc.get(key[i]); if (!v) acc.set(key[i], v = new T.Vector3()); v.add(fn); }
	}
	const N = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) { const v = acc.get(key[i]); const l = v.length() || 1; N[i * 3] = v.x / l; N[i * 3 + 1] = v.y / l; N[i * 3 + 2] = v.z / l; }
	g.setAttribute('normal', new T.BufferAttribute(N, 3));
	return g;
}
// a smooth, gently lumpy displacement of a unit direction: low-frequency, so the outline stays rounded
export function lump(x, y, z, seed = 0, amt = 0.12) {
	const s = seed * 1.731;
	return 1 + amt * (Math.sin(x * 2.1 + s) * Math.sin(y * 1.7 + s * 1.3) + 0.6 * Math.sin(z * 2.6 + x * 1.2 + s * 0.7) * Math.cos(y * 2.3 - s) + 0.35 * Math.sin((x + y + z) * 3.7 + s * 2.1));
}

// ---- polyhedra
const SPHERE_DETAIL = 2;
export class IcosahedronGeometry extends T.IcosahedronGeometry {
	constructor(radius = 1, detail = 0) { super(radius, ON ? Math.max(detail, SPHERE_DETAIL) : detail); }
}
export class OctahedronGeometry extends T.IcosahedronGeometry {
	constructor(radius = 1, detail = 0) { if (!ON) return new T.OctahedronGeometry(radius, detail); super(radius, Math.max(detail, SPHERE_DETAIL)); }
}
export class TetrahedronGeometry extends T.IcosahedronGeometry {
	constructor(radius = 1, detail = 0) { if (!ON) return new T.TetrahedronGeometry(radius, detail); super(radius, Math.max(detail, SPHERE_DETAIL)); }
}
let rockSeed = 0;
export class DodecahedronGeometry extends T.IcosahedronGeometry {
	// a rounded boulder: a sphere pushed in and out by smooth noise, a little flattened
	constructor(radius = 1, detail = 0) {
		if (!ON) return new T.DodecahedronGeometry(radius, detail);
		super(radius, Math.max(detail, SPHERE_DETAIL));
		const p = this.attributes.position, seed = (rockSeed++ % 7) + 1;
		for (let i = 0; i < p.count; i++) {
			const x = p.getX(i) / radius, y = p.getY(i) / radius, z = p.getZ(i) / radius, k = lump(x, y, z, seed, 0.13) * (y < -0.55 ? 0.9 + (y + 1) * 0.2 : 1);
			p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.92, p.getZ(i) * k);
		}
		smoothNormals(this);
	}
}

// ---- rounded boxes: a box with a band of segments at each edge, pulled onto rounded edges and corners
export class BoxGeometry extends T.BoxGeometry {
	constructor(w = 1, h = 1, d = 1, ws = 1, hs = 1, ds = 1) {
		const plain = !ON || ws > 1 || hs > 1 || ds > 1;
		const S = 5; // 0,1,2 | 3,4,5: two segments in each rounded band, one across the flat middle
		super(w, h, d, plain ? ws : S, plain ? hs : S, plain ? ds : S);
		if (plain) return;
		const r = Math.min(w, h, d) * 0.22, ex = [w / 2, h / 2, d / 2];
		if (r <= 1e-5) return;
		const p = this.attributes.position, nrm = this.attributes.normal, v = [0, 0, 0], c = [0, 0, 0];
		for (let i = 0; i < p.count; i++) {
			for (let a = 0; a < 3; a++) {
				const e = ex[a], raw = p.getComponent(i, a), k = Math.round((raw + e) / (2 * e) * S); // grid index 0..5
				v[a] = k <= 2 ? -e + r * (k / 2) : e - r * ((S - k) / 2);
				c[a] = Math.max(-(e - r), Math.min(e - r, v[a]));
			}
			const dx = v[0] - c[0], dy = v[1] - c[1], dz = v[2] - c[2], l = Math.hypot(dx, dy, dz);
			if (l > 1e-6) { p.setXYZ(i, c[0] + dx / l * r, c[1] + dy / l * r, c[2] + dz / l * r); nrm.setXYZ(i, dx / l, dy / l, dz / l); }
		}
		this.computeBoundingBox(); this.computeBoundingSphere();
	}
}

// ---- round things get enough sides to look round
const rs = (n, r) => ON ? Math.max(n, r > 0.12 ? 14 : 10) : n;
export class ConeGeometry extends T.ConeGeometry {
	constructor(radius = 1, height = 1, radial = 32, hs = 1, open = false, ts = 0, tl = Math.PI * 2) { super(radius, height, rs(radial, radius), hs, open, ts, tl); }
}
export class CylinderGeometry extends T.CylinderGeometry {
	constructor(rt = 1, rb = 1, height = 1, radial = 32, hs = 1, open = false, ts = 0, tl = Math.PI * 2) { super(rt, rb, height, rs(radial, Math.max(rt, rb)), hs, open, ts, tl); }
}
export class SphereGeometry extends T.SphereGeometry {
	constructor(radius = 1, ws = 32, hs = 16, ps = 0, pl = Math.PI * 2, ts = 0, tl = Math.PI) { super(radius, ON ? Math.max(ws, 16) : ws, ON ? Math.max(hs, 10) : hs, ps, pl, ts, tl); }
}
export class TorusGeometry extends T.TorusGeometry {
	constructor(radius = 1, tube = 0.4, radial = 12, tubular = 48, arc = Math.PI * 2) { super(radius, tube, ON ? Math.max(radial, 8) : radial, ON ? Math.max(tubular, 20) : tubular, arc); }
}
