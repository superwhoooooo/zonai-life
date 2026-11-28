// A painterly sky dome: a deep blue zenith that fades into soft haze at the horizon, big drifting
// cumulus with bright sunlit tops and cool shadowed bellies, a thin high layer of wisps, a soft sun,
// warm sunsets and a deep navy night. Shading uses the view direction from the camera, so the dome
// can stay put and still look right from the water's reflection camera.
import * as THREE from 'three';

export function makeSky(fogColor) {
	const uniforms = {
		sunPosition: { value: new THREE.Vector3(0, 1, 0) },
		time: { value: 0 },
		uFog: { value: fogColor },
		uCover: { value: 0.66 }, // how much of the sky the cumulus fills (0 clear, 1 overcast)
	};
	const mat = new THREE.ShaderMaterial({
		uniforms,
		side: THREE.BackSide, depthWrite: false, fog: false,
		vertexShader: /* glsl */`
			varying vec3 vWorld;
			void main() {
				vec4 w = modelMatrix * vec4(position, 1.0);
				vWorld = w.xyz;
				gl_Position = projectionMatrix * viewMatrix * w;
				gl_Position.z = gl_Position.w; // always at the far plane
			}`,
		fragmentShader: /* glsl */`
			uniform vec3 sunPosition; uniform float time; uniform vec3 uFog; uniform float uCover;
			varying vec3 vWorld;

			float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
			float noise(vec2 p) {
				vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
				return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
			}
			float fbm(vec2 p) { float s = 0.0, a = 0.5; mat2 r = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 5; i++) { s += a * noise(p); p = r * p; a *= 0.5; } return s; }
			// puffy cumulus: warped fbm with a soft threshold so the edges stay round and bright
			// separate clusters (a slow, large noise decides where they sit) built from billowy detail
			float cumulus(vec2 p) {
				vec2 w = p + vec2(time * 0.006, time * 0.002);
				float base = fbm(w * 0.42 + 3.1);
				float det = fbm(w * 1.7 + vec2(fbm(w * 0.9 + 7.7), 0.0) * 0.9);
				float n = base * 0.72 + det * 0.5;
				float th = 0.86 - uCover * 0.35;
				return smoothstep(th, th + 0.1, n);
			}

			void main() {
				vec3 dir = normalize(vWorld - cameraPosition);
				vec3 sd = normalize(sunPosition);
				float h = dir.y, sy = sd.y;
				float day = smoothstep(-0.12, 0.25, sy);                   // 0 night .. 1 full day
				float dusk = (1.0 - smoothstep(0.0, 0.3, abs(sy + 0.02))); // warm light while the sun is low

				// ---- the gradient: deep zenith, clear mid-sky, hazy horizon
				vec3 zenD = vec3(0.07, 0.36, 1.45), midD = vec3(0.3, 0.78, 1.6), horD = vec3(0.95, 1.2, 1.45); // bright: the scene's exposure is low
				vec3 zenN = vec3(0.006, 0.012, 0.045), midN = vec3(0.012, 0.03, 0.08), horN = vec3(0.03, 0.06, 0.12);
				vec3 zen = mix(zenN, zenD, day), mid = mix(midN, midD, day), hor = mix(horN, horD, day);
				// sunset: the horizon on the sun's side turns peach and rose, the zenith deepens to violet
				float toSun = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(sd.x, 0.0, sd.z))), 0.0), 2.0);
				hor = mix(hor, mix(vec3(0.95, 0.52, 0.38), vec3(1.0, 0.68, 0.36), toSun), dusk * (0.55 + 0.45 * toSun));
				mid = mix(mid, vec3(0.55, 0.42, 0.72), dusk * 0.55);
				zen = mix(zen, vec3(0.12, 0.14, 0.42), dusk * 0.5);
				float e = max(h, 0.0);
				vec3 col = mix(hor, mid, smoothstep(0.0, 0.22, e));
				col = mix(col, zen, smoothstep(0.18, 0.85, e));
				// a pale haze band that melts into the fog on the ground
				col = mix(col, uFog * 1.15, (1.0 - smoothstep(-0.02, 0.1, h)) * 0.85);
				if (h < 0.0) col = mix(col, uFog, smoothstep(0.0, -0.08, h));

				// ---- the sun: a small bright disc in a wide soft glow
				float sdot = max(dot(dir, sd), 0.0);
				vec3 sunCol = mix(vec3(1.0, 0.62, 0.32), vec3(1.0, 0.96, 0.86), smoothstep(0.0, 0.35, sy));
				col += sunCol * (pow(sdot, 12.0) * 0.35 + pow(sdot, 90.0) * 0.6) * smoothstep(-0.1, 0.05, sy);
				col = mix(col, sunCol * 3.0, smoothstep(0.9993, 0.9997, sdot) * smoothstep(-0.05, 0.02, sy));

				// ---- clouds on a curved layer above us
				if (h > -0.02) {
					vec2 uv = dir.xz / (h + 0.12) * 0.95;
					float d = cumulus(uv);
					// light: sample toward the sun; denser there means this side is in shadow
					vec2 sOff = normalize(sd.xz + 1e-4) * 0.12;
					float ds = cumulus(uv + sOff);
					float lit = clamp(1.0 - (ds - d) * 1.6 - ds * 0.35, 0.0, 1.0);
					vec3 cLit = mix(vec3(0.22, 0.25, 0.36), mix(vec3(1.7, 1.05, 0.75), vec3(1.85, 1.85, 1.8), smoothstep(0.02, 0.4, sy)), day);
					vec3 cShade = mix(vec3(0.05, 0.06, 0.11), mix(vec3(0.62, 0.45, 0.68), vec3(0.78, 0.92, 1.18), smoothstep(0.05, 0.4, sy)), day);
					vec3 cloud = mix(cShade, cLit, smoothstep(0.15, 0.85, lit));
					// a bright silver rim where the sun shines through thin edges
					cloud += sunCol * pow(sdot, 6.0) * (1.0 - smoothstep(0.0, 0.5, d)) * 0.8 * day;
					float fade = smoothstep(-0.02, 0.16, h);
					col = mix(col, cloud, d * fade * mix(0.35, 0.97, day));
					// high wisps: stretched, faint streaks
					vec2 wv = dir.xz / (h + 0.05) * vec2(0.12, 0.5) + vec2(time * 0.002, 0.0);
					float w = smoothstep(0.55, 0.85, fbm(wv * 3.0)) * smoothstep(0.08, 0.4, h) * (1.0 - d);
					col = mix(col, mix(cShade, cLit, 0.85), w * 0.35 * mix(0.3, 1.0, day));
				}
				gl_FragColor = vec4(col, 1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	});
	const mesh = new THREE.Mesh(new THREE.SphereGeometry(2000, 32, 16), mat);
	mesh.renderOrder = -10; mesh.frustumCulled = false;
	mesh.material.uniforms = uniforms;
	return mesh;
}
