// GLSL for physically computed sunlight: eclipses, ring shadows, night lights, rotation blur.
//
// Shadows are not shadow maps. For every fragment we compute how much of the Sun's disc each
// occluder hides, from the true angular radii and separations, in the true (km) geometry, whatever
// display scale is chosen. So the eclipse on Earth's surface is at its real place and size even when
// the Moon is drawn at an exaggerated distance.

import * as THREE from '../../vendor/three.min.js';

// The solar disc is limb darkened, more strongly in blue than in red (see sunMaterial below, whose
// model this shares: a grey Eddington atmosphere, I(μ, λ) ∝ B_λ(T(⅔μ))). It is represented as K
// nested uniform discs whose weights reproduce that profile annulus by annulus, per colour channel,
// so partial phases dim in the right way (a uniform disc overstates the light loss at 2nd and 3rd
// contact), and the light left in a deep penumbra, which comes from the limb, is the limb's warmer colour.
const TEFF = 5772;
const X_RGB = [23587, 26160, 30942];   // hc/(λk) in kelvin for the sRGB channels (610, 550, 465 nm)
const limb = (mu, x) => (Math.exp(x / TEFF) - 1) / (Math.exp(x / (TEFF * Math.pow(0.5 * mu + 0.5, 0.25))) - 1);
const K = 6;
const I = k => { const r = (k - 0.5) / K, mu = Math.sqrt(1 - r * r); return X_RGB.map(x => limb(mu, x)); };
const LD_W = Array.from({ length: K }, (_, k) => I(k + 1).map((v, c) => v - (k + 1 < K ? I(k + 2)[c] : 0)));

// most bodies that can shadow one body (Saturn: its seven moons)
const MAX_OCC = 8;

const COMMON = /* glsl */`
uniform vec3 uSunRel;
uniform float uSunR;
uniform vec4 uOcc[${MAX_OCC}];      // occluder centre (km from this body) and equatorial radius
uniform vec4 uOccPole[${MAX_OCC}];  // occluder pole (unit) and equatorial / polar radius
uniform int uOccN;
uniform int uAtmoIdx;
uniform vec3 uAtmoLight;
uniform float uShadowLift;
uniform float uRingOn;
uniform vec3 uRingN;
uniform float uRingIn;
uniform float uRingOut;
uniform sampler2D uRingTex;

// How dark a partial shadow is drawn. Photometrically the light left is 1 − cov (cov: the fraction
// of the Sun's light hidden), but on a screen, after the sRGB encoding, a surface at half light still
// looks almost fully lit, so the Moon's penumbra on Earth, thousands of km across, is only a faint
// smudge around the umbra (~100 km). On such bodies, a small body's shadow on a large one
// (uShadowLift = 1), the light left is drawn as (1 − cov)^SHADOW_LIFT instead, a displayed brightness
// of about (1 − cov)^0.55 rather than (1 − cov)^0.45: the penumbra reads from a distance, while the
// deep penumbra (cov ≈ 0.9) stays visibly lighter than the umbra, so the track of totality stands out
// as a dark core, as in DSCOVR's images of the 2017 and 2024 eclipses. (Drawing the displayed
// brightness as 1 − cov turned everything past cov ≈ 0.8, some 1,500 km, black and hid the umbra.)
// A large body's shadow on a small one (Earth's on the Moon) needs no help and stays photometric.
// Where a shadow begins (cov = 0) and the umbra (cov = 1) are the same either way, so eclipse
// geometry and timing are not affected.
const float SHADOW_LIFT = 1.2;
const vec3 OM_W[${K}] = vec3[${K}](${LD_W.map(w => `vec3(${w.map(x => x.toFixed(8)).join(', ')})`).join(', ')});

// overlap area of two discs of radii R, r at centre distance d (flat-sky, angles in radians)
float omLens(float R, float r, float d) {
  if (d >= R + r) return 0.0;
  if (d <= abs(R - r)) { float m = min(R, r); return PI * m * m; }
  float R2 = R * R, r2 = r * r, d2 = d * d;
  float a1 = acos(clamp((d2 + R2 - r2) / (2.0 * d * R), -1.0, 1.0));
  float a2 = acos(clamp((d2 + r2 - R2) / (2.0 * d * r), -1.0, 1.0));
  return R2 * (a1 - 0.5 * sin(2.0 * a1)) + r2 * (a2 - 0.5 * sin(2.0 * a2));
}

// Stretch space along an occluder's pole so that the flattened planet becomes a sphere of its
// equatorial radius (Jupiter is 6.5% flatter than a sphere: with a mean radius, Io's eclipses would
// start ~90 s late and end ~90 s early). The Sun's disc is barely distorted, since eclipses happen
// with the Sun close to the occluder's equatorial plane.
vec3 omStretch(vec3 v, vec4 pk) { return v + (pk.w - 1.0) * dot(v, pk.xyz) * pk.xyz; }

// fraction of the limb-darkened Sun's light hidden by a disc of angular radius r at separation d,
// per colour channel
vec3 omCover(float Rs, float r, float d) {
  vec3 hidden = vec3(0.0), total = vec3(0.0);
  for (int k = 0; k < ${K}; k++) {
    float Rk = Rs * float(k + 1) / ${K}.0;
    hidden += OM_W[k] * omLens(Rk, r, d);
    total += OM_W[k] * PI * Rk * Rk;
  }
  return hidden / total;
}

// Direct sunlight reaching point p (km from the body's centre, world axes), as an RGB factor.
vec3 omSunlight(vec3 p) {
  vec3 toSun = uSunRel - p;
  float dS = length(toSun);
  vec3 nS = toSun / dS;
  vec3 light = vec3(1.0);
  for (int i = 0; i < ${MAX_OCC}; i++) {
    if (i >= uOccN) break;
    vec3 toO = omStretch(uOcc[i].xyz - p, uOccPole[i]);
    vec3 toS = omStretch(toSun, uOccPole[i]);
    float dSi = length(toS);
    vec3 nSi = toS / dSi;
    float aS = asin(clamp(uSunR / dSi, 0.0, 1.0));
    float dO = length(toO);
    if (dot(toO, nSi) <= 0.0 || dO >= dSi) continue;
    vec3 nO = toO / dO;
    float rad = uOcc[i].w;
    bool atmo = i == uAtmoIdx;
    // Earth's atmosphere makes the umbra ~2% larger than geometry alone (Danjon's 1/85 rule)
    if (atmo) rad *= 1.0118;
    float aO = asin(clamp(rad / dO, 0.0, 1.0));
    // atan2 of |cross| and dot keeps full precision for nearly aligned vectors, where acos(dot) fails
    float sep = atan(length(cross(nSi, nO)), dot(nSi, nO));
    if (sep >= aS + aO) continue;
    vec3 lit = max(1.0 - omCover(aS, aO, sep), 0.0);
    lit = mix(lit, pow(lit, vec3(SHADOW_LIFT)), uShadowLift);
    // inside Earth's umbra the Moon is lit only by sunlight refracted through Earth's atmosphere,
    // which is reddened by Rayleigh scattering: the copper "blood moon"
    vec3 through = atmo ? uAtmoLight : vec3(0.0);
    light *= through + (1.0 - through) * lit;
  }
  if (uRingOn > 0.5) {
    // shadow of a ring system in the planet's equatorial plane: follow the ray toward the Sun to
    // the ring plane and attenuate by the ring's slant optical depth there
    float dn = dot(nS, uRingN);
    if (abs(dn) > 1e-5) {
      float t = -dot(p, uRingN) / dn;
      if (t > 0.0) {
        float rho = length(p + t * nS);
        if (rho > uRingIn && rho < uRingOut) {
          float a0 = texture2D(uRingTex, vec2((rho - uRingIn) / (uRingOut - uRingIn), 0.5)).a;
          light *= pow(max(1.0 - a0, 1e-4), 1.0 / abs(dn));
        }
      }
    }
  }
  return light;
}
`;

export function makeShadowUniforms() {
  return {
    uSunRel: { value: new THREE.Vector3() },
    uSunR: { value: 695700 },
    uOcc: { value: Array.from({ length: MAX_OCC }, () => new THREE.Vector4()) },
    uOccPole: { value: Array.from({ length: MAX_OCC }, () => new THREE.Vector4(0, 1, 0, 1)) },
    uOccN: { value: 0 },
    uAtmoIdx: { value: -1 },
    uAtmoLight: { value: new THREE.Color(0.11, 0.030, 0.009) },
    uShadowLift: { value: 0 },
    uRingOn: { value: 0 },
    uRingN: { value: new THREE.Vector3(0, 1, 0) },
    uRingIn: { value: 0 },
    uRingOut: { value: 1 },
    uRingTex: { value: null },
    uPhysScale: { value: 1 },
    uBlurU: { value: 0 },
    uBlurN: { value: 1 },
  };
}

// the point's position, passed from the vertex shader of a patched body material
const VARYINGS = 'varying vec3 vOmRel;\nvarying vec3 vOmUnit;\n';

/**
 * Patch a MeshStandardMaterial so its direct sunlight is computed by omSunlight().
 * opts.night: uniform { value: texture } of night-side lights (added where the Sun is below the horizon)
 * opts.blur: enable rotation blur of the colour map (used when the body spins faster than the frame rate can show)
 * opts.lunar: airless regolith photometry (see below) instead of Lambert's law
 * opts.extinction: [τR, τG, τB] zenith optical depth of an atmosphere that the sunlight crosses
 * opts.bright: uniform { value } of the Night sides slider's light (0: off)
 * opts.clearDay: Earth's teaching shading (see below)
 */
export function patchBodyMaterial(mat, u, opts = {}) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.uniforms.uBright = opts.bright || { value: 0 };
    if (opts.night) { sh.uniforms.uNight = opts.night; sh.uniforms.uNightOn = opts.nightOn; }
    if (opts.clearDay) sh.uniforms.uDayEdge = opts.dayEdge;
    if (opts.sunMap) { sh.uniforms.uSunMap = opts.sunMap; sh.uniforms.uYear = opts.sunYear; }
    // The mesh's flat facets lie up to 5 km (Earth, 96 × 64 segments) inside the true surface, and
    // at a low Sun that moves a shadow computed there sideways by 5 km · cot(altitude): 30 km at 10°.
    // So the point is lifted back onto the ellipsoid per fragment. The mesh is a unit sphere
    // stretched and turned by the model matrix M, which is linear, so M·(u/|u|) = (M·u)/|u| with u the
    // interpolated unit-sphere position: only |u| is needed.
    sh.vertexShader = VARYINGS + 'uniform float uPhysScale;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vOmRel = mat3(modelMatrix) * transformed * uPhysScale;\n  vOmUnit = transformed;' + (opts.sunMap ? '\n  vPoleW = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));' : ''));
    if (opts.sunMap) sh.vertexShader = 'varying vec3 vPoleW;\n' + sh.vertexShader;
    let frag = VARYINGS + COMMON + 'uniform float uBlurU;\nuniform int uBlurN;\nuniform float uBright;\n' + (opts.clearDay ? 'uniform float uDayEdge;\n' : '');
    if (opts.night) frag += 'uniform sampler2D uNight;\nuniform float uNightOn;\n';
    if (opts.sunMap) frag += 'uniform float uSunMap;\nuniform float uYear[61];\nvarying vec3 vPoleW;\n';
    let body = sh.fragmentShader;
    if (opts.blur) {
      // average the map over the longitude swept during one frame: what a camera with a
      // frame-long exposure would record, instead of a strobing texture
      body = body.replace('#include <map_fragment>', /* glsl */`
#ifdef USE_MAP
  vec4 sampledDiffuseColor;
  if (uBlurN <= 1) sampledDiffuseColor = texture2D(map, vMapUv);
  else {
    sampledDiffuseColor = vec4(0.0);
    for (int k = 0; k < 16; k++) {
      if (k >= uBlurN) break;
      float f = (float(k) + 0.5) / float(uBlurN) - 0.5;
      sampledDiffuseColor += texture2D(map, vMapUv + vec2(f * uBlurU, 0.0));
    }
    sampledDiffuseColor /= float(uBlurN);
  }
  diffuseColor *= sampledDiffuseColor;
#endif`);
    }
    // Lunar–Lambert law (McEwen 1991): regolith scatters light back toward the Sun, so a full Moon
    // is evenly bright right to its limb instead of darkening like a Lambertian ball.
    //   radiance ∝ μ0 · [2L/(μ0 + μ) + (1 − L)],  L(α) = 1 − 0.019α + 2.42e-4α² − 1.46e-6α³ (α in °)
    // Lambert gives μ0 alone, so the direct light is multiplied by the bracket. μ0, μ: cosines of
    // the incidence and emission angles, α: phase angle.
    const lunar = !opts.lunar ? '' : /* glsl */`
  {
    vec3 sunV = normalize((viewMatrix * vec4(normalize(uSunRel - omP), 0.0)).xyz);
    float mu0 = max(dot(normal, sunV), 0.0), mu = max(dot(normal, geometryViewDir), 0.0);
    float a = degrees(acos(clamp(dot(sunV, geometryViewDir), -1.0, 1.0)));
    float L = clamp(1.0 + a * (-0.019 + a * (2.42e-4 - 1.46e-6 * a)), 0.0, 1.0);
    reflectedLight.directDiffuse *= 2.0 * L / max(mu0 + mu, 1e-3) + (1.0 - L);
    reflectedLight.directSpecular *= 0.0;   // regolith has no glossy reflection
  }`;
    // Atmospheric extinction of the direct sunlight: at a low Sun the light crosses up to 38 air
    // masses (Kasten & Young 1989), so the terminator dims and reddens instead of staying at full
    // strength to a hard edge. Relative to an overhead Sun, because the maps already show the
    // ground as seen through one air mass.
    const ext = !opts.extinction ? '' : /* glsl */`
  {
    float cz = dot(normalize(omP), normalize(uSunRel - omP));
    float z = degrees(acos(clamp(cz, 0.0, 1.0)));
    float X = 1.0 / (max(cz, 0.0) + 0.50572 * pow(96.07995 - z, -1.6364));${opts.clearDay ? '\n    X = min(X, 6.0);   // (clear day: a warm edge, not a dark one)' : ''}
    omLight *= exp(-vec3(${opts.extinction.map(x => x.toFixed(3)).join(', ')}) * (X - 1.0));
  }`;
    // Clear day (Earth, for teaching): the ground and clouds lit almost evenly wherever the Sun is up,
    // ending in a sharp edge where it rises or sets (its top edge on the horizon, refracted: 0.833°
    // below the geometric horizon, as the day/night line and the Sun & Moon times count it), instead
    // of Lambert's fall-off (uDayEdge: 0.833°, or 0 with the settings' Refraction off: the Sun's
    // centre on the geometric horizon), which leaves the last third of the day side too dark to see where day
    // ends. The relief of the normal map is kept in a softened form; the reddening of the low Sun
    // stays as a warm rim along the edge.
    const clear = !opts.clearDay ? '' : /* glsl */`
  {
    vec3 sunW = normalize(uSunRel - omP);
    vec3 sunV = normalize((viewMatrix * vec4(sunW, 0.0)).xyz);
    // the Sun's altitude there, from the local vertical (the ellipsoid's normal, as latitudes and
    // horizons are measured), not the direction from Earth's centre: they differ by up to 0.19°
    float h = degrees(asin(clamp(dot(normalize(nonPerturbedNormal), sunV), -1.0, 1.0)));
    float day = smoothstep(-uDayEdge - 0.35, -uDayEdge + 0.35, h);
    float shade = mix(max(dot(normal, sunV), 0.0), 1.0, 0.6);
    reflectedLight.directDiffuse = vec3(${(() => { const c = new THREE.Color(0xfff6ea).multiplyScalar(SUN_INTENSITY); return [c.r, c.g, c.b].map(x => x.toFixed(4)).join(', '); })()})
      * BRDF_Lambert(material.diffuseColor) * omLight * shade * day;
  }`;
    body = body.replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
  vec3 omP = vOmRel / length(vOmUnit);   // on the true surface (see the vertex shader)
  vec3 omLight = omSunlight(omP);${ext}
  reflectedLight.directDiffuse *= omLight;
  reflectedLight.directSpecular *= omLight;${lunar}${clear}
  // The Night sides slider (off by default; not physical): a dim light from the viewer's direction, so
  // the side facing the camera is lit, night sides and eclipse shadows included, with Lambert
  // shading that keeps the body round. Added after the shadows, so it never changes them.
  reflectedLight.indirectDiffuse += uBright * max(dot(normal, geometryViewDir), 0.0) * BRDF_Lambert(material.diffuseColor);`);
    if (opts.night) {
      // (only once the day map has loaded: it provides the texture coordinates)
      body = body.replace('#include <opaque_fragment>', /* glsl */`
#ifdef USE_MAP
  {
    vec3 up = normalize(omP);
    float sunAlt = dot(up, normalize(uSunRel - omP));
    // lights fade in through civil twilight (sun 0°..-6° below the horizon)
    float night = 1.0 - smoothstep(-0.1, 0.0, sunAlt);
    // the Black Marble map also records moonlit land and sea; keep only the artificial lights
    vec3 lights = texture2D(uNight, vMapUv).rgb;
    lights *= smoothstep(0.02, 0.12, dot(lights, vec3(0.2126, 0.7152, 0.0722)));
    outgoingLight += lights * night * uNightOn * 0.6;
  }
#endif
#include <opaque_fragment>`);
    }
    if (opts.sunMap) {
      // The sunlight map (Earth, for teaching; settings), as a colour scale over the map. uSunMap 1:
      // sunlight arriving at the top of the atmosphere now, W/m², S·cos(zenith angle); 3: hours of
      // daylight; 4: the Sun's height at noon (a shadow's length at noon); 2: sunlight averaged over
      // 24 hours at this latitude on this date (the standard daily-insolation formula:
      // Q = S/π · (h0·sinφ·sinδ + cosφ·cosδ·sin h0), h0 the Sun's hour angle at sunset). S is the solar
      // constant, 1361 W/m², scaled by (1 AU / Earth's distance)², so January's perihelion shows
      // about 7% more than July's aphelion. Same scale for both: 0 to 1400 W/m² (now), 0 to 600 (24 h).
      body = body.replace('#include <opaque_fragment>', /* glsl */`
  if (uSunMap > 0.5) {
    float r = length(uSunRel) / 149597870.7;
    float S = 1361.0 / (r * r);
    vec3 nW = normalize((vec4(normalize(nonPerturbedNormal), 0.0) * viewMatrix).xyz);   // local vertical (ellipsoid), world
    float I, top;
    // sin and cos of the latitude (geodetic: the ellipsoid's normal) and of the Sun's declination
    float sd = dot(normalize(uSunRel), vPoleW), sp = clamp(dot(nW, vPoleW), -1.0, 1.0);
    float cd = sqrt(max(1.0 - sd * sd, 0.0)), cp = sqrt(max(1.0 - sp * sp, 0.0));
    if (uSunMap < 1.5) {
      I = S * max(dot(nW, normalize(uSunRel - omP)), 0.0); top = 1400.0;
    } else if (uSunMap < 2.5) {
      float ch = (cp * cd > 1e-6) ? clamp(-(sp * sd) / (cp * cd), -1.0, 1.0) : (sp * sd > 0.0 ? -1.0 : 1.0);
      float h0 = acos(ch);
      I = S / 3.14159265 * (h0 * sp * sd + cp * cd * sin(h0)); top = 600.0;
    } else if (uSunMap < 3.5) {
      // 3: hours of daylight, sunrise to sunset as on the day/night line: the Sun's centre uDayEdge
      // degrees below the horizon (0.833° with refraction, 0 without), at its hour angle h0
      float ch = (cp * cd > 1e-6) ? clamp((-sin(uDayEdge * 0.0174533) - sp * sd) / (cp * cd), -1.0, 1.0) : (sp * sd > 0.0 ? -1.0 : 1.0);
      I = acos(ch) / 3.14159265 * 24.0; top = 24.0;
    } else if (uSunMap > 4.5) {
      // 5: sunlight this year so far: the mean since 1 January at this latitude (uYear, every 3°, from
      // main.js), read between its two nearest values
      float k = clamp((asin(sp) / 0.0174533 + 90.0) / 3.0, 0.0, 60.0);
      int k0 = int(floor(k)); int k1 = min(k0 + 1, 60);
      float a0 = 0.0, a1 = 0.0;
      for (int j = 0; j < 61; j++) { if (j == k0) a0 = uYear[j]; if (j == k1) a1 = uYear[j]; }
      I = mix(a0, a1, k - float(k0)); top = 450.0;
    } else {
      // 4: the Sun's height at noon (90° less the gap between latitude and declination), which sets
      // the length of a shadow at noon (1/tan of it); none overhead, none at all below the horizon
      float gap = abs(asin(sp) - asin(sd));
      I = max(0.0, 1.5707963 - gap); top = 1.5707963;
    }
    float x = clamp(I / top, 0.0, 1.0);
    // dark purple through red and orange to pale yellow (an "inferno"-like scale: brighter = more)
    vec3 c = x < 0.33 ? mix(vec3(0.05, 0.03, 0.18), vec3(0.55, 0.10, 0.45), x / 0.33)
           : x < 0.66 ? mix(vec3(0.55, 0.10, 0.45), vec3(0.95, 0.42, 0.10), (x - 0.33) / 0.33)
                      : mix(vec3(0.95, 0.42, 0.10), vec3(1.0, 0.95, 0.62), (x - 0.66) / 0.34);
    // keep the land and sea faintly visible under the colours
    float g = dot(material.diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    outgoingLight = pow(c, vec3(2.2)) * min(0.8 + 0.6 * g, 1.1);   // (the key's colours are sRGB; the output gets converted)
  }
#include <opaque_fragment>`);
    }
    sh.fragmentShader = body.replace('#include <common>', '#include <common>\n' + frag);
  };
  mat.customProgramCacheKey = () => 'om' + (opts.night ? 'N' : '') + (opts.blur ? 'B' : '') + (opts.lunar ? 'L' : '') + (opts.extinction ? 'X' + opts.extinction.join() : '') + (opts.clearDay ? 'C' : '') + (opts.sunMap ? 'S' : '');
}

// ---- Sun: the white-light photosphere ----------------------------------------------------------
//
// No surface map: in visible light the real disc is smooth apart from sunspots (not shown). What it
// does show is limb darkening, stronger and so redder toward the edge. Modelled from first
// principles: a grey atmosphere in the Eddington approximation, T⁴(τ) = ¾ Teff⁴ (τ + ⅔), seen at
// optical depth τ = ⅔μ (Eddington–Barbier), so I(μ, λ) ∝ B_λ(T(⅔μ)). At 550 nm this gives an
// edge-to-centre ratio of 0.42 (linear coefficient u ≈ 0.58; measured ≈ 0.6), weaker in red and
// stronger in blue, as observed.
const CENTRE_RGB = [1.0, 0.95, 0.9];   // a 5772 K photosphere is very slightly warm white in sRGB

export function sunMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vN; varying vec3 vV;
      const vec3 X = vec3(${X_RGB.map(x => x.toFixed(1)).join(', ')});
      void main() {
        #include <logdepthbuf_fragment>
        float mu = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        float T = ${TEFF.toFixed(1)} * pow(0.75 * (2.0 / 3.0 * mu + 2.0 / 3.0), 0.25);
        // Planck ratio B_λ(T) / B_λ(Teff)
        vec3 I = (exp(X / ${TEFF.toFixed(1)}) - 1.0) / (exp(X / T) - 1.0);
        gl_FragColor = vec4(vec3(${CENTRE_RGB.map(x => x.toFixed(2)).join(', ')}) * I, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---- rings: slant optical depth, lit and unlit faces, the planet's shadow --------------------

export function ringMaterial(tex, planetShadow) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uTex: { value: tex },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },   // unit vector toward the Sun (world)
      uN: { value: new THREE.Vector3(0, 1, 0) },        // ring-plane normal (world)
      uCenter: { value: new THREE.Vector3() },          // planet centre (world, display units)
      uKmPerUnit: { value: 1 },
      uReq: { value: 60268 }, uRpol: { value: 54364 },  // planet radii, km
      uSunAng: { value: 0.001 },                        // Sun's angular radius at the planet
      uAlbedo: { value: 1 },
      uPlanetShadow: { value: planetShadow ? 1 : 0 },
    },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv; varying vec3 vW;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uTex; uniform vec3 uSunDir; uniform vec3 uN; uniform vec3 uCenter;
      uniform float uKmPerUnit; uniform float uReq; uniform float uRpol; uniform float uSunAng;
      uniform float uAlbedo; uniform float uPlanetShadow;
      varying vec2 vUv; varying vec3 vW;
      void main() {
        #include <logdepthbuf_fragment>
        vec4 t = texture2D(uTex, vec2(vUv.x, 0.5));
        float a0 = t.a;                                   // opacity seen face-on
        if (a0 < 0.002) discard;
        vec3 V = normalize(cameraPosition - vW);
        float muV = max(abs(dot(V, uN)), 0.02), muS = max(abs(dot(uSunDir, uN)), 0.002);
        float tr = max(1.0 - a0, 1e-4);
        float alpha = 1.0 - pow(tr, 1.0 / muV);            // slant path through the ring
        bool litFace = dot(V, uN) * dot(uSunDir, uN) > 0.0;
        // Radiance of a thin slab of particles (single scattering). Lit face: light reflected back,
        // ∝ μ0/(μ0+μ)·(1 − T^(1/μ0 + 1/μ)), normalised to 1 for an opaque ring seen and lit face-on.
        // Far face: light diffusely transmitted through the layer, bright only where the ring is
        // semi-transparent (the C ring and Cassini Division glow, the dense B ring goes dark).
        float R = litFace
          ? 2.0 * muS / (muS + muV) * (1.0 - pow(tr, 1.0 / muS + 1.0 / muV))
          : 1.4 * a0 * (1.0 - a0) * (1.0 - pow(tr, 1.0 / muS));
        // blending multiplies by alpha, so divide it out to display radiance R
        float b = R / max(alpha, 1e-3);
        // shadow of the (oblate) planet on the rings, with a penumbra from the Sun's disc
        if (uPlanetShadow > 0.5) {
          vec3 p = (vW - uCenter) * uKmPerUnit;
          float pn = dot(p, uN), dn = dot(uSunDir, uN);
          vec3 ps = (p - pn * uN) / uReq + uN * (pn / uRpol);
          vec3 ds = (uSunDir - dn * uN) / uReq + uN * (dn / uRpol);
          float tca = -dot(ps, ds) / dot(ds, ds);
          if (tca > 0.0) {
            float miss = length(ps + tca * ds);
            float w = uSunAng * tca * length(ds) + 1e-4;
            b *= smoothstep(1.0 - w, 1.0 + w, miss);
          }
        }
        gl_FragColor = vec4(t.rgb * b * uAlbedo, alpha);
        #include <colorspace_fragment>
      }`,
  });
}

// ---- thin atmosphere limb glow (Earth) --------------------------------------------------------
//
// Single Rayleigh scattering, per pixel, on the same scale as the ground's Lambert shading: radiance
// E·(1 − e^(−τX))·P(θ)/4π, with τ the blue zenith optical depth and P = ¾(1 + cos²θ). X is the air
// along the view ray in air masses: over the disc, the chord through the shell beyond the one air
// mass the day map already shows; above the limb, that of an exponential atmosphere (scale height
// 8 km) at the ray's tangent height, which keeps the limb a thin blue band instead of a white ring.
// The sunlight E has itself crossed the atmosphere to the scattering point (Kasten & Young air mass,
// the same extinction as the ground below), so the glow fades where the ground does, at the
// terminator, instead of spreading into the night side; forward scattering lights a crescent's limb.

export const SUN_INTENSITY = 3.4;   // the scene's sunlight (irradiance at normal incidence)

// Eclipse shadows darken the air as they darken the ground (u: the planet's shadow uniforms, shared):
// without that, the glow, added on top, washes a solar eclipse out wherever the view crosses a
// long path through the air, toward the limb.
export function atmosphereMaterial(atmo, innerRatio, u) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    uniforms: {
      ...u,
      uColor: { value: new THREE.Color(...atmo.color) },
      uTau: { value: new THREE.Vector3(...atmo.tauZenith) },
      uRin: { value: innerRatio },   // planet radius / shell radius
      uHs: { value: 8 / atmo.heightKm },   // scale height / shell thickness
      uXlimb: { value: Math.sqrt(2 * Math.PI * atmo.radiusKm / 8) },   // air masses along a ray grazing the ground
    },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform vec3 uSunRel;
      uniform float uPhysScale;
      varying vec3 vPos; varying vec3 vCam; varying vec3 vSun;
      varying mat3 vToKm;
      void main() {
        // work in the shell's own frame, where it is the unit sphere
        vPos = position;
        vToKm = mat3(modelMatrix) * uPhysScale;   // shell frame → km from the centre, world axes
        mat3 toShell = inverse(mat3(modelMatrix));
        vCam = toShell * (cameraPosition - modelMatrix[3].xyz);
        vSun = normalize(toShell * uSunRel);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${COMMON}
      uniform vec3 uColor; uniform vec3 uTau; uniform float uRin; uniform float uHs; uniform float uXlimb;
      varying vec3 vPos; varying vec3 vCam; varying vec3 vSun;
      varying mat3 vToKm;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 d = normalize(vPos - vCam), sun = normalize(vSun);
        vec3 pc = vCam - dot(vCam, d) * d;              // closest approach of the ray to the centre
        float b2 = dot(pc, pc), r2 = uRin * uRin;
        float hs = sqrt(max(1.0 - b2, 0.0));             // half chord through the shell sphere
        float X, X0;
        vec3 mid;
        if (b2 < r2) {                                   // the ray ends on the ground
          float hp = sqrt(r2 - b2);
          X = (hs - hp) / (1.0 - uRin); X0 = 1.0; mid = pc - d * 0.5 * (hs + hp);
        } else {                                         // it passes above the limb
          float hb = (sqrt(b2) - uRin) / (1.0 - uRin);  // tangent height, in shell thicknesses
          X = uXlimb * exp(-hb / uHs); X0 = 0.0; mid = pc;
        }
        // sunlight at the scattering point, after its own path through the air
        float cz = dot(normalize(mid), sun);
        float z = degrees(acos(clamp(cz, 0.0, 1.0)));
        float Xs = 1.0 / (max(cz, 0.0) + 0.50572 * pow(96.07995 - z, -1.6364));
        float day = smoothstep(-0.05, 0.02, cz);
        vec3 light = day > 0.0 ? exp(-uTau * (Xs - 1.0)) * day * omSunlight(vToKm * mid) : vec3(0.0);
        float mu = dot(d, sun);                          // cosine of the scattering angle
        float phase = 0.75 * (1.0 + mu * mu);
        float scatter = 1.0 - exp(-uTau.b * max(X - X0, 0.0));
        vec3 glow = ${SUN_INTENSITY.toFixed(2)} / (4.0 * PI) * uColor * scatter * light * phase;
        gl_FragColor = vec4(glow, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
