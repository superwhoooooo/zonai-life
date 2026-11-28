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

	const U = {
		uHeight: { value: hTex }, uCol: { value: cTex }, uKind: { value: kTex }, uCenter: { value: new THREE.Vector2() }, uPlayer: { value: new THREE.Vector3(0, -999, 0) },
		uTime: { value: 0 }, uTexAvg: { value: texAvg }, uWorld: { value: new THREE.Vector3(T.HALF, T.CELL, T.SEG) },
	};
	const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
	mat.defines = { MATTE: 1 };
	mat.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, U);
		sh.vertexShader = `uniform sampler2D uHeight; uniform sampler2D uCol; uniform sampler2D uKind; uniform vec2 uCenter; uniform vec3 uPlayer; uniform float uTime; uniform vec3 uTexAvg; uniform vec3 uWorld;
attribute vec2 aOff; attribute vec4 aRnd; varying vec3 vGrass;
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
	float dens = gk.r * ( 1.0 - smoothstep( RAD * 0.7, RAD, dist ) ) * smoothstep( 0.4, 1.0, h ) * inside;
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
	vec3 meadowC = ground * mix( 0.72, 1.16, gy );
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
