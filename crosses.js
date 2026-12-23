(() => {
'use strict';
try {

/* ===========================================================================
   Three Crosses — black background, WHITE crosses, volumetric god rays.
   Meant to be inverted in post (invert -> white bg, black crosses, dark rays).

   Ray technique: layered volumetrics. A stack of large, camera-facing,
   additively-blended planes sits in the scene; each plane's shader computes
   real spot-light scattering at its world position:

     - Light source off-screen top-right, cone aimed 45 degrees down-left.
     - A procedural two-layer "gobo" (irregular slats) chops the cone into
       organic shafts. Layer B slides slowly -> rays shimmer and alternate,
       and each shaft also flickers on its own clock.
     - Because the slices are ordinary scene objects, normal depth testing
       makes rays pass correctly in front of AND behind the crosses.

   No render targets, no depth-texture reads — nothing browser-fragile.
   =========================================================================== */

// ------------------------------ CONFIG ------------------------------------
const CFG = {
  rotationSpeed : 0.012,  // rad/frame, all three crosses (clockwise from above)
  raySlices     : 8,      // volumetric layers; more = smoother, costlier
  rayIntensity  : 0.22,   // per-slice brightness; raise/lower for ray strength
  coneInnerDeg  : 12.0,   // beam core half-angle — smaller = tighter beam
  coneOuterDeg  : 16.0,   // beam soft-edge half-angle
  slideAmp      : 0.012,  // gobo layer B slide amplitude (shimmer depth)
  slidePeriod   : 6.0,    // seconds per shimmer cycle
};

// ------------------------------ SCENE --------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(
  45, window.innerWidth / window.innerHeight, 0.1, 100
);
camera.position.set(0, 0, 10);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
document.body.appendChild(renderer.domElement);

// Surface lighting: key spot matching the ray direction + gentle fill,
// so the white crosses read as lit from the top-right.
const LIGHT_POS = new THREE.Vector3(11.5, 11.5, 0.0);

const keySpot = new THREE.SpotLight(0xffffff, 1.4);
keySpot.position.copy(LIGHT_POS);
keySpot.angle = 0.35;   // tight, matches the volumetric beam
keySpot.penumbra = 0.5;
scene.add(keySpot);
scene.add(keySpot.target); // target defaults to the origin

scene.add(new THREE.AmbientLight(0xffffff, 0.15));

const fill = new THREE.DirectionalLight(0xffffff, 0.3);
fill.position.set(2, 1, 8);
scene.add(fill);

// ------------------------------ CROSSES ------------------------------------
function createCross(inverted) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,          // WHITE crosses
    roughness: 0.55,
    metalness: 0.0
  });

  const beam = 0.32, verticalH = 2.6, horizontalW = 1.55;

  const vertical = new THREE.Mesh(
    new THREE.BoxGeometry(beam, verticalH, beam), material
  );
  group.add(vertical);

  const horizontal = new THREE.Mesh(
    new THREE.BoxGeometry(horizontalW, beam, beam), material
  );
  const offset = verticalH / 2 - verticalH / 3;
  horizontal.position.y = inverted ? -offset : offset;
  group.add(horizontal);

  return group;
}

const leftCross   = createCross(true);  leftCross.position.x   = -3.2;
const middleCross = createCross(false); middleCross.position.x =  0.0;
const rightCross  = createCross(true);  rightCross.position.x  =  3.2;
scene.add(leftCross, middleCross, rightCross);

// --------------------- VOLUMETRIC GOD RAY SLICES ---------------------------
// One shared shader for all slices. Each fragment computes spot-cone
// scattering at its world position; additive blending sums the slices
// into a volume.
const rayMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uTime       : { value: 0.0 },
    uGain       : { value: CFG.rayIntensity },
    uCosIn      : { value: Math.cos(CFG.coneInnerDeg * Math.PI / 180) },
    uCosOut     : { value: Math.cos(CFG.coneOuterDeg * Math.PI / 180) },
    uSlideAmp   : { value: CFG.slideAmp },
    uSlideSpeed : { value: (2.0 * Math.PI) / CFG.slidePeriod },
  },
  vertexShader: /* glsl */`
    varying vec3 vWorld;
    void main() {
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    varying vec3 vWorld;
    uniform float uTime, uGain, uSlideAmp, uSlideSpeed, uCosIn, uCosOut;

    // Light rig: off-screen top-right, shining down-left at 45 degrees
    const vec3  LIGHT_POS = vec3(11.5, 11.5, 0.0);
    const vec3  LIGHT_DIR = vec3(-0.7071068, -0.7071068, 0.0);
    const vec3  PERP      = vec3( 0.7071068, -0.7071068, 0.0);

    float hash(float n) { return fract(sin(n) * 43758.5453123); }

    // One layer of irregular slats over angular coordinate u.
    // Returns transmitted light (1 = open gap, 0 = blocked by slat).
    float gobo(float u, float freq, float seed) {
      float x = u * freq + seed * 17.13;
      float i = floor(x);
      float f = x - i;
      float w = mix(0.30, 0.72, hash(i + seed)); // random open width per cell
      float t = 1.0 - smoothstep(w - 0.05, w + 0.05, f);
      t *= smoothstep(0.0, 0.05, f);             // soft seam at cell start
      return t;
    }

    void main() {
      vec3  Lv   = vWorld - LIGHT_POS;
      float r    = length(Lv);
      vec3  ldir = Lv / r;

      // Spot cone with soft edge
      float cone = smoothstep(uCosOut, uCosIn, dot(ldir, LIGHT_DIR));
      if (cone <= 0.001) {
        gl_FragColor = vec4(0.0);   // additive: contributes nothing
        return;
      }

      // Distance falloff from the light
      float att = 12.0 / (1.0 + 0.06 * r * r);

      // Angular slat coordinate: shafts fan out from the light source
      float u     = dot(ldir, PERP);
      float slide = uSlideAmp * sin(uTime * uSlideSpeed);
      float gA    = gobo(u, 48.0, 1.0);
      float gB    = gobo(u + slide, 34.0, 5.0);
      float trans = gA * mix(0.30, 1.0, gB);

      // Per-shaft flicker, keyed to layer-A cells
      float cell  = floor(u * 48.0 + 17.13);
      float h1    = hash(cell + 3.7);
      float h2    = hash(cell + 9.1);
      float flick = 0.78 + 0.22 * sin(uTime * mix(0.7, 2.6, h1) + h2 * 6.2831);

      float v = cone * att * trans * flick * uGain;
      gl_FragColor = vec4(vec3(v), 1.0);
    }
  `,
  transparent : true,
  blending    : THREE.AdditiveBlending,
  depthWrite  : false   // rays never hide anything; depth TEST stays on,
                        // so crosses still occlude the slices behind them
});

// Stack of big camera-facing planes spanning z = -4.5 .. +4.5.
// Slices in front of the crosses draw over them; slices behind are
// occluded by them — real depth interaction for free.
const SLICE_Z_MIN = -4.5, SLICE_Z_MAX = 4.5;
for (let i = 0; i < CFG.raySlices; i++) {
  const z = SLICE_Z_MIN + (i / (CFG.raySlices - 1)) * (SLICE_Z_MAX - SLICE_Z_MIN);
  const slice = new THREE.Mesh(new THREE.PlaneGeometry(44, 26), rayMaterial);
  slice.position.z = z;
  scene.add(slice);
}


// Adapted for the Gearashi site: elapsed-time rotation, responsive framing,
// gentle pointer parallax, and no rendering while paused or out of view.
let active = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let frame = 0;
let previous = 0;
let elapsed = 0;
let angle = -.45;
let targetX = 0, targetY = 0;
function draw(now) {
  frame = 0;
  const dt = previous ? Math.min((now - previous) / 1000, .05) : 0;
  previous = now;
  if (active) {
    elapsed += dt;
    angle -= dt * .24;
    camera.position.x += (targetX - camera.position.x) * .03;
    camera.position.y += (targetY - camera.position.y) * .03;
    camera.lookAt(0, 0, 0);
  }
  for (const cross of [leftCross, middleCross, rightCross]) {
    cross.rotation.y = angle + Math.atan2(-cross.position.x, camera.position.z);
  }
  rayMaterial.uniforms.uTime.value = elapsed;
  renderer.render(scene, camera);
  if (active && !document.hidden) frame = requestAnimationFrame(draw);
}
function setActive(value) {
  active = value;
  if (frame) cancelAnimationFrame(frame);
  frame = 0; previous = 0;
  draw(performance.now());
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.position.z = Math.max(10, 5.1 / (Math.tan(Math.PI / 8) * camera.aspect));
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (!active) draw(performance.now());
}
window.addEventListener('resize', resize);
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'gearashi-scene') return;
  setActive(event.data.playing === true);
});
window.addEventListener('pointermove', event => {
  targetX = (event.clientX / window.innerWidth - .5) * .6;
  targetY = (.5 - event.clientY / window.innerHeight) * .3;
});
window.addEventListener('pointerleave', () => { targetX = targetY = 0; });
document.addEventListener('visibilitychange', () => {
  if (frame) cancelAnimationFrame(frame);
  frame = 0; previous = 0;
  if (!document.hidden) draw(performance.now());
});
resize();
document.getElementById('fallback').hidden = true;
draw(performance.now());

} catch (error) {
 document.getElementById('fallback').hidden = false;
 parent.postMessage({type:'gearashi-scene-error'}, '*');
}
})();
