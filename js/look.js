// Emberfall Isle — the painterly look (soft-toon light, rim light, a living grass field).
// Add ?classic to the URL to see the old look.
import * as THREE from 'three';

export const PAINT = !new URLSearchParams(location.search).has('classic');
export const SOFT_TREES = PAINT && !new URLSearchParams(location.search).has('hardtrees');

// ---- soft-toon light for every lit material: lit faces read as one flat, bright tone, the terminator is a short
// soft band, and the dark side keeps a little wrap-around so nothing goes muddy. Specular is toned down (matte).
if (PAINT) {
	const C = THREE.ShaderChunk;
	const from = 'void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {\n\tfloat dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
	if (!C.lights_physical_pars_fragment.includes(from)) console.warn('look.js: physical light chunk changed; soft-toon ramp not applied');
	C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(from,
		'float paintRamp( float d ) { return smoothstep( -0.12, 0.32, d ) * 0.86 + saturate( d + 0.3 ) * 0.108; }\n' +
		from.replace('float dotNL = saturate( dot( geometryNormal, directLight.direction ) );', 'float dotNL = paintRamp( dot( geometryNormal, directLight.direction ) );'));
	C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(
		'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;',
		'#ifdef MATTE\n\treflectedLight.directSpecular += vec3( 0.0 );\n#else\n\treflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation * 0.45;\n#endif');
	// a warm rim of sunlight round the silhouette, for materials that ask for it (defines.RIM = strength)
	C.opaque_fragment = `#ifdef RIM
	{
		float rimF = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
		#if NUM_DIR_LIGHTS > 0
			vec3 rimC = directionalLights[ 0 ].color;
		#else
			vec3 rimC = vec3( 0.4 );
		#endif
		outgoingLight += rimC * rimF * 0.16 * float( RIM );
	}
#endif
` + C.opaque_fragment;
}
// ---- distance haze (aerial perspective): far land fades into a soft blue-white but stays a readable silhouette
// instead of vanishing into a wall of fog. Haze is thicker low down and thinner up high, so peaks stand out above
// hazy valleys. Each biome's linear fog still applies on top (thick in the fen and tundra), with its far end pushed
// out. ?nohaze turns this off.
export const HAZE = PAINT && !new URLSearchParams(location.search).has('nohaze');
export const HAZE_FAR = 1.9; // biome fog far distances are stretched by this when the haze is on
if (HAZE) {
	const C = THREE.ShaderChunk;
	C.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying float vFogY;\n#endif';
	C.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = - mvPosition.z;\n\tvFogY = ( vec4( mvPosition.xyz - viewMatrix[ 3 ].xyz, 0.0 ) * viewMatrix ).y;\n#endif';
	C.fog_pars_fragment = `#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying float vFogY;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;
	C.fog_fragment = `#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#else
		float fogY = 0.5 * ( vFogY + cameraPosition.y );
		float airK = mix( 0.62, 1.0, exp( - max( fogY - 15.0, 0.0 ) / 140.0 ) );
		float air = ( 1.0 - exp( - pow( vFogDepth / 470.0, 1.35 ) * airK ) ) * 0.9;
		float mist = smoothstep( fogNear, fogFar, vFogDepth );
		vec3 hazeC = min( fogColor * vec3( 0.8, 0.95, 1.12 ) + vec3( 0.0, 0.02, 0.05 ), vec3( 1.0 ) );
		float lum = dot( gl_FragColor.rgb, vec3( 0.3, 0.55, 0.15 ) );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( lum ), air * 0.35 );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, hazeC, air );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, mist );
	#endif
#endif`;
}
// give a material the rim light (characters and monsters)
export function rim(mat, k = 1) {
	if (!PAINT || !mat || !mat.isMeshStandardMaterial) return mat;
	mat.defines = { ...(mat.defines || {}), RIM: k.toFixed(2) };
	mat.needsUpdate = true;
	return mat;
}

// ---- the grass field: ~100k blades in a square that follows the hero. Each blade is anchored to the world
// (the square wraps round, so blades never slide), stands on the terrain, takes its colour from the ground under it
// (so the field melts into the earth), sways, ripples in travelling gusts, and parts round the hero's feet.
// It grows only where the terrain is grassy (the terrain colour's alpha is its grass mask).
export function makeGrass(scene, T, texAvg) {
	const N = 130000, L = 76, R = 36;
	// one blade: three tapering segments and a tip, x across, y = 0..1 up
	const bw = [0.5, 0.42, 0.27, 0], by = [0, 0.38, 0.72, 1];
	const pos = [], idx = [];
	for (let i = 0; i < 4; i++) { if (i < 3) { pos.push(-bw[i], by[i], 0, bw[i], by[i], 0); } else pos.push(0, 1, 0); }
	for (let i = 0; i < 2; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
	idx.push(4, 5, 6);
	const geo = new THREE.InstancedBufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
	geo.setIndex(idx);
	const off = new Float32Array(N * 2), rnd = new Float32Array(N * 4);
	let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
	for (let i = 0; i < N; i++) { off[i * 2] = r() * L; off[i * 2 + 1] = r() * L; rnd[i * 4] = r(); rnd[i * 4 + 1] = r(); rnd[i * 4 + 2] = r(); rnd[i * 4 + 3] = r(); }
	geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 2));
	geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
	geo.instanceCount = N;

	const hTex = new THREE.DataTexture(T.heights, T.S1, T.S1, THREE.RedFormat, THREE.FloatType);
	hTex.minFilter = hTex.magFilter = THREE.NearestFilter; hTex.needsUpdate = true;
	const cData = new Uint8Array(T.S1 * T.S1 * 4);
	for (let i = 0; i < T.S1 * T.S1 * 4; i++) cData[i] = Math.max(0, Math.min(255, Math.round(T.colors[i] * 255)));
	const cTex = new THREE.DataTexture(cData, T.S1, T.S1, THREE.RGBAFormat);
	cTex.minFilter = cTex.magFilter = THREE.LinearFilter; cTex.needsUpdate = true;
	const kTex = new THREE.DataTexture(T.grass, T.S1, T.S1, THREE.RGBAFormat); // density, autumn, frost, fen
	kTex.minFilter = kTex.magFilter = THREE.LinearFilter; kTex.needsUpdate = true;
	// no grass on house floors: a fine mask (~0.7 m texels) of every house footprint
	const NG = 2048, ngData = new Uint8Array(NG * NG), tx = (T.HALF * 2) / NG;
	for (const h of T.houses || []) {
		const c = Math.cos(h.rot), s = Math.sin(h.rot), R = Math.hypot(h.hw, h.hd) + 1;
		for (let j = Math.floor((h.z - R + T.HALF) / tx); j <= (h.z + R + T.HALF) / tx; j++) for (let i = Math.floor((h.x - R + T.HALF) / tx); i <= (h.x + R + T.HALF) / tx; i++) {
			if (i < 0 || j < 0 || i >= NG || j >= NG) continue;
			const dx = (i + 0.5) * tx - T.HALF - h.x, dz = (j + 0.5) * tx - T.HALF - h.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
			if (Math.abs(lx) < h.hw + 0.2 && Math.abs(lz) < h.hd + 0.2) ngData[j * NG + i] = 255;
		}
	}
	const ngTex = new THREE.DataTexture(ngData, NG, NG, THREE.RedFormat); ngTex.minFilter = ngTex.magFilter = THREE.LinearFilter; ngTex.needsUpdate = true;

	const U = {
		uHeight: { value: hTex }, uCol: { value: cTex }, uKind: { value: kTex }, uNoGrass: { value: ngTex }, uCenter: { value: new THREE.Vector2() }, uPlayer: { value: new THREE.Vector3(0, -999, 0) },
		uTime: { value: 0 }, uTexAvg: { value: texAvg }, uWorld: { value: new THREE.Vector3(T.HALF, T.CELL, T.SEG) },
	};
	const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
	mat.defines = { MATTE: 1 };
	mat.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, U);
		sh.vertexShader = `uniform sampler2D uHeight; uniform sampler2D uCol; uniform sampler2D uKind; uniform sampler2D uNoGrass; uniform vec2 uCenter; uniform vec3 uPlayer; uniform float uTime; uniform vec3 uTexAvg; uniform vec3 uWorld;
attribute vec2 aOff; attribute vec4 aRnd; varying vec3 vGrass;
${SURF ? NOISE_GLSL : ''}
float hAt( vec2 p ) {
	vec2 f = ( p + uWorld.x ) / uWorld.y; ivec2 i = ivec2( floor( f ) ); vec2 t = f - vec2( i );
	i = clamp( i, ivec2( 0 ), ivec2( int( uWorld.z ) - 1 ) );
	float a = texelFetch( uHeight, i, 0 ).r, b = texelFetch( uHeight, i + ivec2( 0, 1 ), 0 ).r, c = texelFetch( uHeight, i + ivec2( 1, 1 ), 0 ).r, d = texelFetch( uHeight, i + ivec2( 1, 0 ), 0 ).r;
	return t.x + t.y <= 1.0 ? a + ( d - a ) * t.x + ( b - a ) * t.y : c + ( b - c ) * ( 1.0 - t.x ) + ( d - c ) * ( 1.0 - t.y );
}
` + sh.vertexShader
			.replace('#include <beginnormal_vertex>', `
	const float L = ${L.toFixed(1)}, RAD = ${R.toFixed(1)};
	vec2 w = uCenter + mod( aOff - uCenter + 0.5 * L, L ) - 0.5 * L;
	float dist = distance( w, uCenter );
	vec2 uv = ( w + uWorld.x ) / ( 2.0 * uWorld.x );
	vec4 tc = texture2D( uCol, uv );
	float h = hAt( w );
	float inside = step( 0.0, uv.x ) * step( uv.x, 1.0 ) * step( 0.0, uv.y ) * step( uv.y, 1.0 );
	vec4 gk = texture2D( uKind, uv ); // r density, g autumn, b frost, a fen
	float meadowW = max( 0.0, 1.0 - gk.g - gk.b - gk.a );
	float r5 = fract( aRnd.x * 13.7 + aRnd.y * 7.1 ), r6 = fract( aRnd.z * 9.3 + aRnd.w * 5.7 );
	float dens = gk.r * ( 1.0 - smoothstep( RAD * 0.7, RAD, dist ) ) * smoothstep( 0.4, 1.0, h ) * inside * ( 1.0 - texture2D( uNoGrass, uv ).r );
	float patchN = sin( w.x * 0.11 + sin( w.y * 0.07 ) * 2.0 ) * sin( w.y * 0.13 + sin( w.x * 0.05 ) * 2.0 ); // -1..1, soft blobs ~25 m across
	dens *= mix( 1.0, smoothstep( 0.05, 0.5, patchN ) * 1.6, gk.b ); // tundra tufts grow in clumps
	float grow = smoothstep( 0.0, 0.15, dens - r6 * 0.97 );
	float reed = step( 0.955, aRnd.w ) * step( 0.5, gk.a );           // fen reeds: tall, straight, a brown head
	float flower = step( 0.993 - smoothstep( 0.3, 0.9, patchN ) * 0.06, r5 ) * step( 0.6, meadowW ); // meadow flowers, in drifts: a coloured head on the tip
	float bh = ( 0.26 + aRnd.y * 0.34 ) * grow * ( 1.0 + gk.g * 0.25 - gk.b * 0.35 + gk.a * 0.75 + reed * 2.3 + flower * 0.2 );
	float ang = aRnd.x * 6.2831853, ca = cos( ang ), sa = sin( ang );
	vec2 wind = vec2( 0.83, 0.55 );
	float gust = pow( sin( dot( w, wind ) * 0.09 - uTime * 1.7 ) * 0.5 + 0.5, 3.0 );
	float stiff = 1.0 - reed * 0.6;
	float sway = stiff * sin( uTime * 2.3 + aRnd.z * 6.28 + w.x * 0.35 ) * 0.1 + gust * 0.55 + ( aRnd.w - 0.5 ) * 0.35;
	vec2 bend = wind * sway;
	vec2 away = w - uPlayer.xz; float pd = length( away ) + 1e-4;
	bend += away / pd * smoothstep( 1.4, 0.2, pd ) * 1.3 * step( abs( uPlayer.y - h ), 1.6 );
	float yk = position.y * position.y;
	vec3 objectNormal = normalize( vec3( bend.x * 0.4, 1.0, bend.y * 0.4 ) );
	vec3 ground = tc.rgb * mix( vec3( 1.0 ), uTexAvg * 2.3, tc.a );
	float gy = position.y, gv = 0.85 + aRnd.y * 0.3;
	vec3 meadowC = ground * mix( 0.72, 1.16, gy )${SURF ? ' * mix( vec3( 1.0 ), meadowPatch( w ), tc.a * 0.85 )' : ''};
	vec3 autumnC = mix( vec3( 0.26, 0.12, 0.03 ), mix( vec3( 0.78, 0.47, 0.1 ), vec3( 0.7, 0.2, 0.05 ), r5 * r5 ), gy ) * gv;
	vec3 frostC = mix( vec3( 0.42, 0.52, 0.48 ), vec3( 1.0, 1.02, 1.06 ), smoothstep( 0.0, 0.6, gy ) ) * gv;
	vec3 fenC = mix( vec3( 0.035, 0.05, 0.018 ), vec3( 0.2, 0.26, 0.07 ), gy ) * gv;
	fenC = mix( fenC, mix( vec3( 0.12, 0.16, 0.05 ), vec3( 0.09, 0.045, 0.02 ), step( 0.7, gy ) ), reed );
	vGrass = meadowC * meadowW + autumnC * gk.g + frostC * gk.b + fenC * gk.a;
	vec3 petal = r6 < 0.3 ? vec3( 0.9, 0.88, 0.8 ) : r6 < 0.55 ? vec3( 0.95, 0.7, 0.08 ) : r6 < 0.8 ? vec3( 0.5, 0.35, 0.85 ) : vec3( 0.9, 0.3, 0.42 );
	vGrass = mix( vGrass, petal, flower * step( 0.7, gy ) );
	vGrass += vec3( 0.06, 0.07, 0.02 ) * gust * gy;
`)
			.replace('#include <begin_vertex>', `
	vec3 transformed = vec3( position.x * 0.09 * ( 0.7 + aRnd.w * 0.6 ) * ( 1.0 + flower * step( 0.7, position.y ) * 2.0 - reed * 0.55 ), position.y * bh, 0.0 );
	transformed = vec3( transformed.x * ca, transformed.y, transformed.x * sa );
	transformed.xz += bend * yk * bh;
	transformed.y -= length( bend ) * yk * bh * 0.3;
	transformed += vec3( w.x, h - 0.02, w.y );
`);
		sh.fragmentShader = 'varying vec3 vGrass;\n' + sh.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrass;')
			.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
	};
	const mesh = new THREE.Mesh(geo, mat);
	mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false;
	scene.add(mesh);
	return {
		mesh,
		density(k) { geo.instanceCount = Math.round(N * k); }, // fewer blades when frames run slow
		update(t, cx, cz, player) { U.uTime.value = t; U.uCenter.value.set(cx, cz); U.uPlayer.value.copy(player); },
	};
}

// the average colour of the grass texture (linear), so blades match the textured ground they grow from
export function textureAverage(tex) {
	try {
		const img = tex.image, c = document.createElement('canvas'); c.width = c.height = 16;
		const x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
		const d = x.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0;
		for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
		const n = d.length / 4, col = new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
		return new THREE.Vector3(col.r, col.g, col.b);
	} catch { return new THREE.Vector3(0.45, 0.45, 0.45); }
}

// ---- soft, rounded tree crowns: normals point out from the middle of the whole crown, so light wraps it like one
// big soft shape (instead of every facet catching the sun), and colour darkens toward the underside.
export function puff(geo, cx, cy, cz, R, { bend = 0.8, dark = 0.6, light = 1.12 } = {}) {
	if (!SOFT_TREES) return geo;
	const p = geo.attributes.position, n = geo.attributes.normal, c = geo.attributes.color, v = new THREE.Vector3(), o = new THREE.Vector3();
	for (let i = 0; i < p.count; i++) {
		v.set(p.getX(i) - cx, p.getY(i) - cy, p.getZ(i) - cz).normalize();
		o.set(n.getX(i), n.getY(i), n.getZ(i)).lerp(v, bend).normalize();
		n.setXYZ(i, o.x, o.y, o.z);
		if (c) { const k = THREE.MathUtils.lerp(dark, light, THREE.MathUtils.smoothstep(p.getY(i), cy - R, cy + R)); c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); }
	}
	return geo;
}

// ============================================================== painted surfaces (all procedural, no image files)
// ?plain turns these off (the earlier painterly look without surface detail).
export const SURF = PAINT && !new URLSearchParams(location.search).has('plain');
// shared value noise. pFbm on (xz * 0.025) is also used by the grass blades, so the blades match the ground patches.
export const NOISE_GLSL = `
float pHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
vec3 pHash3( vec3 p ) { return vec3( pHash( p ), pHash( p + 17.31 ), pHash( p + 41.73 ) ); }
float pNoise( vec3 x ) {
	vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( pHash( i ), pHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( pHash( i + vec3( 0, 1, 0 ) ), pHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( pHash( i + vec3( 0, 0, 1 ) ), pHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( pHash( i + vec3( 0, 1, 1 ) ), pHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float pFbm( vec3 p ) { return pNoise( p ) * 0.5 + pNoise( p * 2.03 + 3.1 ) * 0.3 + pNoise( p * 4.1 + 7.7 ) * 0.2; }
// big painted colour patches across grassland: warm yellow-green and cool blue-green
vec3 meadowPatch( vec2 xz ) { float m = pFbm( vec3( xz * 0.025, 1.3 ) ); return mix( vec3( 0.84, 0.97, 1.02 ), vec3( 1.13, 1.07, 0.74 ), smoothstep( 0.32, 0.68, m ) ); }
`;
const chain = (mat, tag, fn) => {
	const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey() + (prev ? prev.toString().length : 0);
	mat.onBeforeCompile = (sh, r) => { if (prev) prev.call(mat, sh, r); fn(sh); };
	mat.customProgramCacheKey = () => prevKey + '|' + tag;
	mat.needsUpdate = true;
	return mat;
};
// world position of each vertex (pre-sway, so patterns stay glued to the plant); instanced or not
const WPOS_VERT = `#include <begin_vertex>
#ifdef USE_INSTANCING
	vSurfP = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
#else
	vSurfP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
#endif`;
const addWPos = (sh) => {
	sh.vertexShader = 'varying vec3 vSurfP;\n' + sh.vertexShader.replace('#include <begin_vertex>', WPOS_VERT);
	sh.fragmentShader = 'varying vec3 vSurfP;\n' + NOISE_GLSL + sh.fragmentShader;
};

// ---- leafy crowns: the crown breaks into clumps of leaves (3D cells ~0.5 m), each bulging toward the light on its
// own, with shaded gaps between clumps; trunks (dark brown vertex colours) get vertical bark streaks instead.
// anything between the camera and the hero dissolves into a fine dither, so a tree never hides the action
export const HERO_VIEW = { value: new THREE.Vector3(0, 0, -1e-3) }; // the hero in view space, set every frame
export function seeThrough(mat) {
	return chain(mat, 'see', (sh) => {
		sh.uniforms.uHeroView = HERO_VIEW;
		sh.fragmentShader = sh.fragmentShader.replace('void main() {', `uniform vec3 uHeroView;
void main() {
	{
		vec3 sp = - vViewPosition; float st = dot( sp, uHeroView ) / max( 1e-6, dot( uHeroView, uHeroView ) );
		float hide = ( 1.0 - smoothstep( 0.9, 1.9, length( sp - uHeroView * clamp( st, 0.0, 1.0 ) ) ) ) * ( 1.0 - smoothstep( 0.8, 0.95, st ) );
		if ( hide * 0.96 > fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;
	}`);
	});
}
export function foliageLook(mat, scale = 0.95) {
	if (!SURF) return mat;
	return chain(mat, 'leafy' + scale, (sh) => {
		addWPos(sh);
		// far off, where the leaf cards fold away, the shrunken core swells back to the full crown
		sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#if defined( CORE_INSET ) && defined( USE_INSTANCING )
	{
		vec3 lc0 = vColor.rgb; float lf = max( step( lc0.r, lc0.g ), step( 0.08, lc0.r ) );
		vec3 cw = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
		transformed += objectNormal * float( CORE_INSET ) * lf * smoothstep( 85.0, 135.0, distance( cw, cameraPosition ) );
	}
#endif`);
		sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	{
		vec3 lc = vColor.rgb;
		float leaf = max( step( lc.r, lc.g ), step( 0.13, lc.r ) ); // green, or bright (autumn, snow): not bark
		vec3 cp = vSurfP * ${scale.toFixed(2)}, ip = floor( cp ), fp = fract( cp ), s0 = step( 0.5, fp ) - 1.0;
		float d1 = 9.0, d2 = 9.0, cid = 0.0; vec3 nr = vec3( 0.0, 1.0, 0.0 );
		for ( int k = 0; k < 2; k ++ ) for ( int j = 0; j < 2; j ++ ) for ( int i = 0; i < 2; i ++ ) {
			vec3 o = s0 + vec3( float( i ), float( j ), float( k ) ), h = pHash3( ip + o ), r = o + 0.15 + h * 0.7 - fp;
			float d = dot( r, r );
			if ( d < d1 ) { d2 = d1; d1 = d; nr = r; cid = h.x; } else if ( d < d2 ) d2 = d;
		}
		vec3 bul = normalize( mat3( viewMatrix ) * normalize( - nr + vec3( 0.0, 0.5, 0.0 ) ) );
		normal = normalize( mix( normal, bul, 0.5 * leaf ) );
		float edge = smoothstep( 0.0, 0.45, sqrt( d2 ) - sqrt( d1 ) );
		float speck = pNoise( vSurfP * ${(scale * 7).toFixed(2)} );
		diffuseColor.rgb *= mix( 1.0, mix( 0.74, 1.0, edge ) * ( 0.9 + cid * 0.2 ) * ( 0.9 + speck * 0.2 ), leaf );
#ifdef LEAF_CORE
		diffuseColor.rgb *= mix( 1.0, 2.1, leaf * smoothstep( 85.0, 135.0, distance( vSurfP, cameraPosition ) ) ); // far off, the core stands in for the folded-away cards
#endif
		float st = pNoise( vec3( vSurfP.x * 7.0, vSurfP.y * 0.7, vSurfP.z * 7.0 ) );
		diffuseColor.rgb *= mix( 1.0, 0.68 + st * 0.5, 1.0 - leaf );
	}`);
	});
}

// ---- stone: brushy mottling and faint layered streaks; with moss, upward faces grow a green cap
export function rockLook(mat, moss = false) {
	if (!SURF) return mat;
	if (moss) mat.defines = { ...(mat.defines || {}), MOSS: 1 };
	return chain(mat, 'rock' + (moss ? 'm' : ''), (sh) => {
		addWPos(sh);
		sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	{
		vec3 rn = normalize( cross( dFdx( vSurfP ), dFdy( vSurfP ) ) ); if ( dot( rn, cameraPosition - vSurfP ) < 0.0 ) rn = - rn;
		float b = pFbm( vSurfP * 1.3 );
		diffuseColor.rgb *= ( 0.8 + b * 0.38 ) * ( 0.92 + 0.1 * sin( vSurfP.y * 8.0 + pNoise( vSurfP * 0.9 ) * 6.0 ) );
#ifdef MOSS
		float moss = smoothstep( 0.4, 0.7, rn.y + ( pNoise( vSurfP * 2.2 ) - 0.5 ) * 0.55 );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.12, 0.24, 0.045 ) * ( 0.75 + b * 0.6 ), moss );
#endif
	}`);
	});
}

// ---- terrain: big painted patches over grassland, brush texture everywhere, and layered cliffs with cracks
export function terrainLook(mat) {
	if (!SURF) return mat;
	return chain(mat, 'terrain', (sh) => {
		addWPos(sh);
		sh.vertexShader = 'varying vec3 vSurfN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvSurfN = normalize( mat3( modelMatrix ) * objectNormal );');
		sh.fragmentShader = 'varying vec3 vSurfN;\n' + sh.fragmentShader.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
	{
		vec2 wp = vSurfP.xz;
		float g = vColor.a; // how grassy the ground is
		diffuseColor.rgb *= mix( vec3( 1.0 ), meadowPatch( wp ), g * 0.85 );
		float b = pNoise( vec3( wp * 0.55, 7.0 ) ) * 0.6 + pNoise( vec3( wp * 2.2, 3.0 ) ) * 0.4;
		diffuseColor.rgb *= 0.9 + b * 0.2;
		// cliffs: horizontal rock layers, warped, each its own tone, a shaded foot and a light lip, plus vertical cracks
		float ny = normalize( vSurfN ).y;
		float cliff = smoothstep( 0.8, 0.66, ny + ( pNoise( vSurfP * 0.35 ) - 0.5 ) * 0.14 ) * smoothstep( -1.0, 1.0, vSurfP.y );
		if ( cliff > 0.0 ) {
			vec3 n3 = normalize( vSurfN );
			vec2 tg = normalize( vec2( - n3.z, n3.x ) + 1e-4 ); // horizontal direction along the face
			float band = vSurfP.y * 0.36 + pFbm( vec3( wp * 0.03, vSurfP.y * 0.015 ) ) * 3.0;
			float layer = fract( band ), lid = floor( band ), tone = pHash( vec3( lid, 3.0, 1.0 ) );
			float col = dot( wp, tg ) * ( 0.22 + tone * 0.12 ) + tone * 5.0 + pNoise( vSurfP * 0.4 ) * 0.6;
			float bid = pHash( vec3( lid, floor( col ), 7.0 ) ), jf = fract( col );
			vec3 rockC = mix( vec3( 0.27, 0.235, 0.2 ), vColor.rgb, 0.3 ) * ( 0.66 + tone * 0.34 + bid * 0.2 );
			rockC *= mix( 0.8, 1.06, layer ) + smoothstep( 0.9, 1.0, layer ) * 0.12; // each layer is lit on top, shaded at its foot
			rockC *= 1.0 - smoothstep( 0.07, 0.0, min( jf, 1.0 - jf ) ) * 0.28;     // vertical joints between blocks
			rockC *= 0.88 + pFbm( vSurfP * 0.8 ) * 0.24;
			diffuseColor.rgb = mix( diffuseColor.rgb, rockC, cliff );
		}
	}`);
	});
}

// ---- leaf cards: small cut-out clusters of leaves scattered over a crown's surface, so tree and bush outlines are
// ragged and leafy instead of smooth balls. Each card takes the crown's colour and normal where it sits, so it is lit
// like the crown under it. kind 'leaf' = broadleaf clusters, 'needle' = pine needle sprays. ?nocards turns them off.
export const CARDS = SURF && !new URLSearchParams(location.search).has('nocards');
const cardTex = {};
function leafTexture(kind) {
	if (cardTex[kind]) return cardTex[kind];
	const S = kind === 'leaf' ? 256 : 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
	const g = cv.getContext('2d'); let sd = kind === 'leaf' ? 7 : 11; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
	if (kind === 'leaf') {
		// a dense round cluster of ~34 small leaves, the outer ones pointing outward (a ragged rim), each its own tone
		g.scale(S / 128, S / 128);
		for (let i = 0; i < 34; i++) {
			const rr = Math.sqrt(r()) * 46, a = r() * Math.PI * 2, L = 15 + r() * 9, W = L * 0.48;
			g.save(); g.translate(64 + Math.cos(a) * rr, 64 + Math.sin(a) * rr);
			g.rotate(a + Math.PI / 2 + (r() - 0.5) * (rr < 20 ? 3 : 0.9));
			const k = 185 + r() * 70, gr = g.createLinearGradient(0, L / 2, 0, -L / 2);
			gr.addColorStop(0, `rgb(${k * 0.8},${k * 0.8},${k * 0.8})`); gr.addColorStop(1, `rgb(${k},${k},${k})`);
			g.fillStyle = gr; g.beginPath(); g.moveTo(0, L / 2); g.quadraticCurveTo(W, 0, 0, -L / 2); g.quadraticCurveTo(-W, 0, 0, L / 2); g.fill();
			g.restore();
		}
	} else {
		// a fan of needles from the bottom centre
		for (let i = 0; i < 46; i++) {
			const a = -Math.PI / 2 + (r() - 0.5) * 2.4, L = 34 + r() * 48, k = 215 + r() * 40;
			g.strokeStyle = `rgb(${k},${k},${k})`; g.lineWidth = 2.2 + r() * 1.6; g.lineCap = 'round';
			const x0 = S / 2 + (r() - 0.5) * 18, y0 = S - 12 - r() * 26;
			g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + Math.cos(a) * L, y0 + Math.sin(a) * L); g.stroke();
		}
	}
	const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
	return (cardTex[kind] = t);
}
// geo: the plant's merged, non-indexed geometry (vertex colours + normals). Cards land on leafy triangles only
// (green, or bright like autumn leaves and snow), area-weighted.
export function leafCards(geo, { n = 40, size = 1.0, kind = 'leaf', seed = 1, depth = 0.8 } = {}) {
	if (!CARDS) return null;
	const P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color, I = geo.index;
	const tri = (k, j) => I ? I.getX(k * 3 + j) : k * 3 + j;
	const T = (I ? I.count : P.count) / 3, areas = [], ids = []; let tot = 0;
	const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), lin = (v) => v; // colours are linear already
	for (let k = 0; k < T; k++) {
		const v = tri(k, 0), cr = C.getX(v), cg = C.getY(v);
		if (!(cg >= cr || cr > 0.13)) continue; // bark: skip
		a.fromBufferAttribute(P, tri(k, 0)); b.fromBufferAttribute(P, tri(k, 1)); c.fromBufferAttribute(P, tri(k, 2));
		const ar = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2; if (ar < 1e-4) continue;
		tot += ar; areas.push(tot); ids.push(k);
	}
	if (!ids.length) return null;
	let sd = seed * 9301 + 49297; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
	const pos = [], nor = [], col = [], uv = [], idx = [];
	const p = new THREE.Vector3(), nn = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), rnd = new THREE.Vector3();
	for (let i = 0; i < n; i++) {
		const x = r() * tot; let lo = 0, hi = areas.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (areas[m] < x) lo = m + 1; else hi = m; }
		const k = ids[lo]; let u = r(), w = r(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
		const i0 = tri(k, 0), i1 = tri(k, 1), i2 = tri(k, 2);
		a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
		p.copy(a).multiplyScalar(1 - u - w).addScaledVector(b, u).addScaledVector(c, w);
		nn.fromBufferAttribute(N, i0).multiplyScalar(1 - u - w).add(t1.fromBufferAttribute(N, i1).multiplyScalar(u)).add(t2.fromBufferAttribute(N, i2).multiplyScalar(w)).normalize();
		const cr = C.getX(i0), cg = C.getY(i0), cb = C.getZ(i0);
		// card plane: faces mostly outward, tilted at random; needles hang their fan outward and down a little
		rnd.set(r() - 0.5, r() - 0.5, r() - 0.5);
		const face = nn.clone().addScaledVector(rnd, 1.1).normalize();
		t1.crossVectors(face, Math.abs(face.y) > 0.9 ? t2.set(1, 0, 0) : up).normalize(); t2.crossVectors(face, t1).normalize();
		if (kind === 'needle') { t2.copy(nn).multiplyScalar(-1).addScaledVector(up, 0.5).normalize().negate(); t1.crossVectors(t2, face).normalize(); }
		const s = size * (0.75 + r() * 0.5), ctr = p.clone().addScaledVector(nn, THREE.MathUtils.lerp(-depth, kind === 'needle' ? 0.2 : 0.3, Math.sqrt(r())) * size);
		const base = pos.length / 3, cardTone = 0.8 + r() * 0.42, cardN = nn.clone().multiplyScalar(0.62).addScaledVector(face, 0.38).normalize();
		for (const [du, dv] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
			const q = ctr.clone().addScaledVector(t1, du * s).addScaledVector(t2, dv * s);
			pos.push(q.x, q.y, q.z);
			// lit like the crown: the crown normal, bent a little toward this corner so a card isn't one flat tone
			const qn = cardN.clone().addScaledVector(t1, du * 0.5).addScaledVector(t2, dv * 0.5).normalize(); nor.push(qn.x, qn.y, qn.z);
			const tone = cardTone * (0.94 + r() * 0.12); col.push(cr * tone, cg * tone, cb * tone); uv.push(du + 0.5, dv + 0.5);
		}
		idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
	g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
	g.userData.cardKind = kind;
	return g;
}
const cardMats = {};
// wrap: the plant's own vertex patch (wind sway), applied first so the cards move with the crown
export function leafCardMaterial(kind, wrap = (m) => m) {
	if (cardMats[kind]) return cardMats[kind];
	const m = wrap(new THREE.MeshStandardMaterial({ map: leafTexture(kind), vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, metalness: 0 }));
	m.defines = { ...(m.defines || {}), MATTE: 1 };
	// both faces lit as the outward side (the card normal comes from the crown), so back-facing cards don't go dark
	chain(m, 'card', (sh) => {
		// beyond ~100 m the cards fold away; the crown core swells back out and brightens to stand in for them
		sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `
#ifdef USE_INSTANCING
	{ vec3 cw = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz; float far = smoothstep( 90.0, 135.0, distance( cw, cameraPosition ) ); transformed = mix( transformed, vec3( 0.0, 3.5, 0.0 ), far ); }
#endif
#include <project_vertex>`);
		sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); });
	seeThrough(m);
	return (cardMats[kind] = m);
}

// ---- building surfaces: 'plaster' walls (soft mottling, damp shading low down), 'tile' roofs (overlapping rows of
// tiles, staggered, each its own tone), 'wood' (grain and darker knots).
export function surfaceLook(mat, kind) {
	if (!SURF) return mat;
	const body = {
		plaster: `
		float m = pFbm( vSurfP * 0.9 ), f = pNoise( vSurfP * 6.0 );
		diffuseColor.rgb *= ( 0.86 + m * 0.22 ) * ( 0.96 + f * 0.08 );`,
		tile: `
		vec3 up = vec3( 0.0, 1.0, 0.0 ), along = cross( sn, up ); along = length( along ) < 0.1 ? vec3( 1.0, 0.0, 0.0 ) : normalize( along );
		float row = vSurfP.y * 3.2, rid = floor( row ), rf = fract( row );
		float col = dot( vSurfP, along ) * 2.4 + rid * 0.5, cid = floor( col ), cf = fract( col );
		float tone = pHash( vec3( rid, cid, 5.0 ) );
		diffuseColor.rgb *= ( 0.8 + tone * 0.28 ) * mix( 0.68, 1.05, smoothstep( 0.0, 0.35, rf ) ) * ( 1.0 - smoothstep( 0.08, 0.0, min( cf, 1.0 - cf ) ) * 0.3 );
		diffuseColor.rgb *= 0.92 + pNoise( vSurfP * 3.0 ) * 0.16;`,
		wood: `
		float gr = pNoise( vec3( vSurfP.x * 9.0, vSurfP.y * 1.2 + vSurfP.x * 0.3, vSurfP.z * 9.0 ) ), gr2 = pNoise( vec3( vSurfP.x * 22.0, vSurfP.y * 2.5, vSurfP.z * 22.0 ) );
		float knot = smoothstep( 0.78, 0.9, pNoise( vSurfP * 2.6 + 4.0 ) );
		diffuseColor.rgb *= ( 0.8 + gr * 0.3 ) * ( 0.94 + gr2 * 0.12 ) * ( 1.0 - knot * 0.35 );`,
	}[kind];
	return chain(mat, 'surf-' + kind, (sh) => {
		addWPos(sh);
		sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	{
		vec3 sn = normalize( cross( dFdx( vSurfP ), dFdy( vSurfP ) ) ); if ( dot( sn, cameraPosition - vSurfP ) < 0.0 ) sn = - sn;
		${body}
	}`);
	});
}

// the solid crown becomes a dark leafy core: leafy vertices pull in along their normals and darken. Cards do the rest.
export function leafCore(geo, inset = 0.75, dark = 0.62) {
	if (!CARDS) return geo;
	const P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color;
	for (let i = 0; i < P.count; i++) {
		const cr = C.getX(i), cg = C.getY(i);
		if (!(cg >= cr || cr > 0.13)) continue; // bark stays
		P.setXYZ(i, P.getX(i) - N.getX(i) * inset, P.getY(i) - N.getY(i) * inset, P.getZ(i) - N.getZ(i) * inset);
		C.setXYZ(i, C.getX(i) * dark, C.getY(i) * dark, C.getZ(i) * dark);
	}
	P.needsUpdate = C.needsUpdate = true; geo.computeBoundingSphere();
	return geo;
}
