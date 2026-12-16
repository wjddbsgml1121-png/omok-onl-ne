/*
 * 오목당 v2 — 3D 오목판 (Three.js)
 *
 * original_v2/Omok_v2.blend · build.py 의 구도와 색을 그대로 옮겼다.
 *   · 단풍나무(Maple) #944413–#ffa84f 결 · 놋쇠 테두리 · 호두나무 받침 · 자정 들기름 탁자
 *   · 흑돌 Obsidian · 백돌 Porcelain · 마지막 수 빨간 점 #d90b03
 *   · 15×15 격자(칸 23), 5개 화점, 돌 반지름 10.9(대국)·10(로비)
 *
 * 두 가지 모드를 내보낸다.
 *   createBoard3D(host, opts)        대국 판 — 기본 'top'(정투영 위에서 보기), 'iso' 입체 시점
 *   createLobbyBoard3D(host, opts)   로비 판 — 47° 로 눕힌 판 + 탁자 (원근 카메라, 화면은 투명)
 */

const SIZE = 15;
const HALF = 7;
const CELL = 23;
const WOOD = 364;          // 윗판 364×364
const BRASS = 363;
const WALNUT = 362;
const WOOD_T = 9;
const BRASS_T = 2;
const WALNUT_T = 29;
const REST_LOBBY = 5.55;   // 돌 중심 높이(로비, r=10 · z 납작 0.55)
const REST_MATCH = 6.0;    // 돌 중심 높이(대국, r=10.9)
const R_LOBBY = 10;
const R_MATCH = 10.9;

let threePromise = null;
function loadThree() {
  if (!threePromise) threePromise = import('three');
  return threePromise;
}

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const keyOf = (x, y) => x + ',' + y;
const gridToWorld = (x, y) => ({ x: (x - HALF) * CELL, y: (HALF - y) * CELL });

/* ── 공용: 나무 결 텍스처 ───────────────────────────────────────── */
function makeWoodTexture(THREE) {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');

  // 바탕 — 단풍나무의 따뜻한 주황빛 베이지 (build.py color ramp #944413–#ffa84f)
  g.fillStyle = '#cc8349';
  g.fillRect(0, 0, size, size);

  let seed = 43;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  // 넓은 결의 흐름 (가로로 길게 물결치는 밝고 어두운 띠)
  for (let i = 0; i < 26; i++) {
    const y0 = rand() * size;
    const h = 14 + rand() * 70;
    const light = rand() > 0.5;
    const grad = g.createLinearGradient(0, y0 - h / 2, 0, y0 + h / 2);
    const col = light ? '255, 200, 126' : '112, 58, 20';
    const a = 0.07 + rand() * 0.12;
    grad.addColorStop(0, `rgba(${col}, 0)`);
    grad.addColorStop(0.5, `rgba(${col}, ${a.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, y0 - h / 2);
    for (let x = 0; x <= size; x += 64) {
      g.lineTo(x, y0 - h / 2 + Math.sin(x * 0.006 + i * 1.7) * 7);
    }
    for (let x = size; x >= 0; x -= 64) {
      g.lineTo(x, y0 + h / 2 + Math.sin(x * 0.006 + i * 1.7 + 0.6) * 7);
    }
    g.closePath();
    g.fill();
  }

  // 가는 가로 결 수백 줄 — 원본의 촘촘한 노이즈 결
  for (let i = 0; i < 820; i++) {
    const y = rand() * size;
    const width = 0.6 + rand() * 1.9;
    const dark = rand() > 0.42;
    const alpha = 0.05 + rand() * 0.17;
    g.strokeStyle = dark
      ? `rgba(${104 + Math.floor(rand() * 30)}, ${54 + Math.floor(rand() * 20)}, ${18 + Math.floor(rand() * 14)}, ${alpha.toFixed(3)})`
      : `rgba(${253 + Math.floor(rand() * 2)}, ${198 + Math.floor(rand() * 22)}, ${128 + Math.floor(rand() * 22)}, ${(alpha * 0.9).toFixed(3)})`;
    g.lineWidth = width;
    g.beginPath();
    const wobble = 0.6 + rand() * 2.2;
    const freq = 0.004 + rand() * 0.006;
    const phase = rand() * 6.28;
    for (let x = 0; x <= size; x += 32) {
      const yy = y + Math.sin(x * freq + phase) * wobble;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }

  // 아주 고운 입자 노이즈
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 9;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.8));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.6));
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(1 / WOOD, 1 / WOOD);
  tex.offset.set(0.5, 0.5);
  return tex;
}

/* ── 공용: 모서리가 둥근 판 조각 ─────────────────────────────────── */
function roundedRectShape(THREE, w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function slab(THREE, w, h, thick, zBottom, radius, material) {
  const shape = roundedRectShape(THREE, w, h, radius);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 10 });
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.z = zBottom;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* ── 공용: 판(바탕·격자·화점·돌 관리) ───────────────────────────── */
function buildBoardCore(THREE, renderer, opts) {
  const stoneRadius = opts.stoneRadius;
  const restZ = opts.restZ;
  const woodTexture = makeWoodTexture(THREE);

  const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture, roughness: 0.52, metalness: 0 });
  const woodSideMat = new THREE.MeshStandardMaterial({ color: 0xd39a60, roughness: 0.56, metalness: 0 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xf29a2e, roughness: 0.34, metalness: 0.85 });
  const walnutMat = new THREE.MeshStandardMaterial({ color: 0x4d2411, roughness: 0.5, metalness: 0.05 });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x513526, transparent: true, opacity: 0.8 });
  const starMat = new THREE.MeshBasicMaterial({ color: 0x3a2214 });
  const blackMat = new THREE.MeshPhysicalMaterial({
    color: 0x0c1017, roughness: 0.2, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08
  });
  const whiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xd9d5cb, roughness: 0.3, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.2
  });

  const group = new THREE.Group();

  // 받침(호두) → 놋쇠 띠 → 단풍나무 윗판
  group.add(slab(THREE, WALNUT, WALNUT, WALNUT_T, -17 - WALNUT_T / 2, 4.5, walnutMat));
  group.add(slab(THREE, BRASS, BRASS, BRASS_T, -10 - BRASS_T / 2, 4.2, brassMat));
  const topMat = [woodMat, woodSideMat];
  group.add(slab(THREE, WOOD, WOOD, WOOD_T, -WOOD_T, 4.0, topMat));

  // 격자 15×15 — 바깥줄은 조금 더 굵게
  const gridGroup = new THREE.Group();
  const span = (SIZE - 1) * CELL + 1; // 323
  const lineZ = 0.07;
  for (let i = -HALF; i <= HALF; i++) {
    const thick = Math.abs(i) === HALF ? 1.25 : 0.8;
    const v = new THREE.Mesh(new THREE.PlaneGeometry(thick, span), lineMat);
    v.position.set(i * CELL, 0, lineZ);
    gridGroup.add(v);
    const h = new THREE.Mesh(new THREE.PlaneGeometry(span, thick), lineMat);
    h.position.set(0, i * CELL, lineZ);
    gridGroup.add(h);
  }
  group.add(gridGroup);

  // 화점 5개
  const starGeo = new THREE.SphereGeometry(3.1, 20, 12);
  for (const [gx, gy] of [[0, 0], [-4, -4], [4, -4], [-4, 4], [4, 4]]) {
    const star = new THREE.Mesh(starGeo, starMat);
    star.scale.set(1, 1, 0.34);
    star.position.set(gx * CELL, gy * CELL, 0.35);
    group.add(star);
  }

  // 돌
  const stoneGeo = new THREE.SphereGeometry(1, 48, 28);
  const stones = new Map();
  const dropAnimations = [];

  function makeStone(color) {
    const mesh = new THREE.Mesh(stoneGeo, color === 'white' ? whiteMat : blackMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.scale.set(stoneRadius, stoneRadius, stoneRadius * 0.55);
    return mesh;
  }

  function addStone(x, y, color, animate) {
    const mesh = makeStone(color);
    const p = gridToWorld(x, y);
    mesh.position.set(p.x, p.y, restZ);
    mesh.userData = { color };
    group.add(mesh);
    stones.set(keyOf(x, y), mesh);
    if (animate) {
      dropAnimations.push({ mesh, start: performance.now(), from: restZ + 70, dur: 260 });
    }
    return mesh;
  }

  // 마지막 수 표시 (빨간 점 #d90b03)
  const lastMarker = new THREE.Mesh(
    new THREE.SphereGeometry(3.4, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xd90b03 })
  );
  lastMarker.scale.set(1, 1, 0.45);
  lastMarker.position.z = restZ + stoneRadius * 0.55 + 0.25;
  lastMarker.visible = false;
  group.add(lastMarker);

  // 승리 줄 강조 고리
  const winGroup = new THREE.Group();
  group.add(winGroup);
  const winRingGeo = new THREE.RingGeometry(12.5, 14.6, 44);
  const winRingMat = new THREE.MeshBasicMaterial({
    color: 0xffcb90, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false
  });
  let winPulseStart = 0;

  // 착수 미리보기 고스트 (대국 판에서만 사용)
  const ghost = new THREE.Mesh(
    stoneGeo,
    new THREE.MeshBasicMaterial({ color: 0xfff3dc, transparent: true, opacity: 0.4, depthWrite: false })
  );
  ghost.scale.set(stoneRadius, stoneRadius, stoneRadius * 0.55);
  ghost.position.z = restZ;
  ghost.visible = false;
  group.add(ghost);

  let knownWinSignature = '';
  const bounds = { minX: -WOOD / 2, maxX: WOOD / 2, minY: -WOOD / 2, maxY: WOOD / 2, minZ: -17 - WALNUT_T / 2, maxZ: restZ + stoneRadius * 0.55 + 4 };

  /* state.stones 를 판에 반영한다. 반환: 새로 놓인 돌이 있었는지 */
  function applyStones(list, lastMove, winLine) {
    const wanted = new Map();
    (list || []).forEach((s) => wanted.set(keyOf(s.x, s.y), s));

    stones.forEach((mesh, key) => {
      if (!wanted.has(key)) {
        group.remove(mesh);
        stones.delete(key);
      }
    });

    let added = false;
    wanted.forEach((stone, key) => {
      if (stones.has(key)) return;
      addStone(stone.x, stone.y, stone.c, true);
      added = true;
    });

    if (lastMove && stones.has(keyOf(lastMove.x, lastMove.y))) {
      const p = gridToWorld(lastMove.x, lastMove.y);
      lastMarker.position.x = p.x;
      lastMarker.position.y = p.y;
      lastMarker.visible = true;
    } else {
      lastMarker.visible = false;
    }

    const signature = (winLine || []).map((c) => c.x + ':' + c.y).join('|');
    if (signature !== knownWinSignature) {
      knownWinSignature = signature;
      winGroup.clear();
      (winLine || []).forEach((cell) => {
        const ring = new THREE.Mesh(winRingGeo, winRingMat);
        const p = gridToWorld(cell.x, cell.y);
        ring.position.set(p.x, p.y, restZ + stoneRadius * 0.55 + 0.4);
        winGroup.add(ring);
      });
      winPulseStart = performance.now();
    }
    return added;
  }

  /* 프레임마다 애니메이션 진행. 애니메이션 중이면 true */
  function tick(now) {
    let animating = false;
    for (let i = dropAnimations.length - 1; i >= 0; i--) {
      const a = dropAnimations[i];
      const t = Math.min(1, (now - a.start) / a.dur);
      const e = easeOutCubic(t);
      a.mesh.position.z = a.from + (restZ - a.from) * e;
      a.mesh.scale.z = stoneRadius * 0.55;
      animating = true;
      if (t >= 1) {
        a.mesh.position.z = restZ;
        dropAnimations.splice(i, 1);
      }
    }
    if (winGroup.children.length) {
      const pulse = 1 + Math.sin(now / 260) * 0.06;
      winGroup.children.forEach((ring) => ring.scale.setScalar(pulse));
      winRingMat.opacity = 0.7 + Math.sin(now / 260) * 0.22;
      animating = true;
    }
    return animating;
  }

  function destroy() {
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      }
    });
  }

  return {
    group, stones, ghost, lastMarker, winGroup, bounds,
    applyStones, tick, destroy,
    materials: { woodMat, woodSideMat, brassMat, walnutMat, lineMat, starMat, blackMat, whiteMat, winRingMat },
    stoneGeometry: stoneGeo
  };
}

/* ── 공용: 환경 조명 ─────────────────────────────────────────────── */
async function setupEnvironment(THREE, scene, renderer) {
  try {
    const mod = await import('three/addons/environments/RoomEnvironment.js');
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new mod.RoomEnvironment();
    const envTexture = pmrem.fromScene(envScene, 0.04).texture;
    scene.environment = envTexture;
    if ('environmentIntensity' in scene) scene.environmentIntensity = 0.5;
    pmrem.dispose();
    if (envScene.dispose) envScene.dispose();
  } catch (err) {
    // 환경맵이 없어도 조명만으로 보인다.
  }
}

function setupLights(THREE, scene, keyIntensity) {
  const hemi = new THREE.HemisphereLight(0xcdd9ef, 0x0a1322, 0.28);
  scene.add(hemi);

  // build.py 의 area light 위치 (-290,380,530) 을 따라가는 스포트라이트 —
  // 판의 위쪽이 밝고 아래쪽이 살짝 어두워지는 빛의 기울기가 그대로 생긴다.
  const key = new THREE.SpotLight(0xfff1d8, keyIntensity, 0, 0.62, 0.95, 2);
  key.position.set(-290, 380, 530);
  key.target.position.set(0, 70, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 80;
  key.shadow.camera.far = 1800;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.8;
  key.shadow.radius = 4;
  scene.add(key);
  scene.add(key.target);

  const fill = new THREE.DirectionalLight(0xffe4c2, 0.62);
  fill.position.set(320, 210, 250);
  fill.target.position.set(0, 0, 0);
  scene.add(fill);
  scene.add(fill.target);

  return { hemi, key, fill };
}

function makeRenderer(THREE, host) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true // 화면 캡처에서도 판이 그대로 남도록
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);
  return { renderer, canvas };
}

/* ── 대국 판 (Match.png) — 위에서 보기 기본, 입체 시점 전환 ───────── */
export async function createBoard3D(host, options = {}) {
  const THREE = await loadThree();
  const onPlace = options.onPlace || function () {};
  const onViewChange = options.onViewChange || function () {};
  const onHover = options.onHover || function () {};

  const { renderer, canvas } = makeRenderer(THREE, host);
  const scene = new THREE.Scene();
  await setupEnvironment(THREE, scene, renderer);
  setupLights(THREE, scene, 1750000);

  const core = buildBoardCore(THREE, renderer, { stoneRadius: R_MATCH, restZ: REST_MATCH });
  scene.add(core.group);

  // 정투영 카메라 — 기본 'top'(위에서 보기), 'iso' 는 판을 39° 눕힌 입체 시점
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  camera.position.set(0, 0, 800);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);

  const ISO_TILT = -39 * Math.PI / 180;
  let viewName = 'top';
  let needsRender = true;

  function fitCamera() {
    const aspect = Math.max(0.2, host.clientWidth / Math.max(1, host.clientHeight));
    const b = core.bounds;
    let minX, maxX, minY, maxY;
    if (viewName === 'top') {
      minX = b.minX; maxX = b.maxX; minY = b.minY; maxY = b.maxY;
    } else {
      const c = Math.cos(ISO_TILT);
      const s = Math.sin(ISO_TILT);
      minX = b.minX; maxX = b.maxX;
      minY = Infinity; maxY = -Infinity;
      for (let i = 0; i < 4; i++) {
        const y = i & 1 ? b.maxY : b.minY;
        const z = i & 2 ? b.maxZ : b.minZ;
        const y1 = y * c - z * s;
        minY = Math.min(minY, y1);
        maxY = Math.max(maxY, y1);
      }
    }
    const margin = viewName === 'top' ? 1.0 : 1.05;
    let halfW = ((maxX - minX) / 2) * margin;
    let halfH = ((maxY - minY) / 2) * margin;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    if (halfW / halfH < aspect) halfW = halfH * aspect;
    else halfH = halfW / aspect;
    camera.left = cx - halfW;
    camera.right = cx + halfW;
    camera.top = cy + halfH;
    camera.bottom = cy - halfH;
    camera.updateProjectionMatrix();
    needsRender = true;
  }

  function applyCamera() {
    core.group.rotation.x = viewName === 'iso' ? ISO_TILT : 0;
    core.group.updateMatrixWorld(true);
    fitCamera();
  }

  function setView(name) {
    if (name !== 'top' && name !== 'iso') return;
    if (name === viewName) return;
    viewName = name;
    applyCamera();
    onViewChange(name);
  }

  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    applyCamera();
  }

  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(host);
  resize();

  /* ── 포인터 ──────────────────────────────────────────────────── */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const planeZ = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const localRay = new THREE.Ray();
  const invGroup = new THREE.Matrix4();
  let pointerState = null;
  let hoverCell = null;
  let lastState = { status: 'waiting', turn: 'black', you: null };

  function cellFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    // 판이 눕어 있어도(입체 시점) 정확히 짚으려면 그룹의 로컬 좌표로 광선을 옮긴다.
    core.group.updateMatrixWorld(true);
    invGroup.copy(core.group.matrixWorld).invert();
    localRay.copy(raycaster.ray).applyMatrix4(invGroup);
    if (!localRay.intersectPlane(planeZ, hit)) return null;
    const gx = Math.round(hit.x / CELL + HALF);
    const gy = Math.round(HALF - hit.y / CELL);
    if (gx < 0 || gx >= SIZE || gy < 0 || gy >= SIZE) return null;
    // 판 바깥 여백을 누른 경우는 무시
    if (Math.abs(hit.x) > (HALF + 0.45) * CELL || Math.abs(hit.y) > (HALF + 0.45) * CELL) return null;
    return { x: gx, y: gy };
  }

  function updateGhost(cell) {
    const playable = lastState.status === 'playing' && lastState.you && lastState.you !== 'spectator' && lastState.turn === lastState.you;
    if (!cell || !playable || core.stones.has(keyOf(cell.x, cell.y))) {
      if (core.ghost.visible) { core.ghost.visible = false; needsRender = true; }
      hoverCell = null;
      return;
    }
    hoverCell = cell;
    const p = gridToWorld(cell.x, cell.y);
    core.ghost.position.x = p.x;
    core.ghost.position.y = p.y;
    core.ghost.material.color.set(lastState.you === 'white' ? 0xfff3dc : 0x8f9aa6);
    core.ghost.visible = true;
    needsRender = true;
  }

  function handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    pointerState = { x: event.clientX, y: event.clientY };
    updateGhost(cellFromEvent(event));
  }

  function handlePointerMove(event) {
    if (pointerState) {
      const moved = Math.hypot(event.clientX - pointerState.x, event.clientY - pointerState.y);
      if (moved > 12) pointerState.moved = true;
      if (pointerState.moved) return;
    }
    const cell = cellFromEvent(event);
    onHover(cell);
    updateGhost(cell);
  }

  function handlePointerUp(event) {
    if (!pointerState) return;
    const start = pointerState;
    pointerState = null;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > 14) return;
    const cell = cellFromEvent(event);
    if (!cell) return;
    onPlace(cell.x, cell.y);
  }

  function handlePointerLeave() {
    pointerState = null;
    updateGhost(null);
  }

  /* WebGL 컨텍스트 손실 복구 */
  let contextLost = false;
  function handleContextLost(event) { event.preventDefault(); contextLost = true; }
  function handleContextRestored() {
    contextLost = false;
    scene.traverse((obj) => {
      if (!obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => { if (m.map) m.map.needsUpdate = true; m.needsUpdate = true; });
    });
    needsRender = true;
    setupEnvironment(THREE, scene, renderer).then(() => { needsRender = true; });
  }
  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('pointercancel', handlePointerLeave);
  canvas.addEventListener('pointerleave', handlePointerLeave);

  /* ── 상태 ───────────────────────────────────────────────────── */
  function setState(state, you) {
    const my = you || state.you || null;
    lastState = { status: state.status, turn: state.turn, you: my };
    core.applyStones(state.stones || [], state.lastMove, state.winLine || []);
    updateGhost(hoverCell);
    needsRender = true;
  }

  let rafId = 0;
  let running = true;
  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const animating = core.tick(now);
    if (!contextLost && (needsRender || animating)) {
      renderer.render(scene, camera);
      needsRender = false;
    }
  }
  rafId = requestAnimationFrame(frame);
  requestAnimationFrame(() => { resize(); });

  return {
    kind: '3d',
    setState,
    setView,
    getView: () => viewName,
    resize,
    projectCell(x, y) {
      const p = gridToWorld(x, y);
      core.group.updateMatrixWorld(true);
      const v = core.group.localToWorld(new THREE.Vector3(p.x, p.y, REST_MATCH)).project(camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + ((v.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - v.y) / 2) * rect.height
      };
    },
    debug() {
      return {
        view: viewName,
        stones: core.stones.size,
        winRings: core.winGroup.children.length,
        lastMarker: core.lastMarker.visible,
        drawCalls: renderer.info.render.calls
      };
    },
    destroy() {
      running = false;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerLeave);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      core.destroy();
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
  };
}

/* ── 로비 판 (Lobby_v2.png) — 47° 눕힌 판 + 자정 탁자 ─────────────── */
export async function createLobbyBoard3D(host, options = {}) {
  const THREE = await loadThree();
  const onStonesChanged = options.onStonesChanged || function () {};

  const { renderer, canvas } = makeRenderer(THREE, host);
  canvas.style.pointerEvents = 'none';
  const scene = new THREE.Scene();
  await setupEnvironment(THREE, scene, renderer);
  setupLights(THREE, scene, 1050000);

  // build.py 의 'Omok 15x15' 빈 객체 — y=143, 눕힌 각도 39°, 배율 0.715
  // (참조 그림 Lobby_v2.png 의 판 테두리·윗변 좌표를 실측해 맞춘 값)
  const TILT = 39;
  const TABLE_TILT = 47;
  const TABLE_Y = 12;
  const TABLE_H = 517;
  const TABLE_SCALE = 0.715;
  const P = new THREE.Group();
  P.position.set(0, 143, 0);
  P.rotation.x = -TILT * Math.PI / 180;
  P.scale.setScalar(0.715);
  scene.add(P);

  // 탁자(자정 들기름칠)
  const tableMat = new THREE.MeshStandardMaterial({ color: 0x16233a, roughness: 0.5, metalness: 0.02 });
  const tableFrontMat = new THREE.MeshStandardMaterial({ color: 0x4a5a72, roughness: 0.52, metalness: 0.02 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xd9902a, roughness: 0.4, metalness: 0.7 });
  const tableGroup = new THREE.Group();
  tableGroup.position.set(0, 151, 0);
  tableGroup.rotation.x = -TABLE_TILT * Math.PI / 180;
  tableGroup.scale.setScalar(TABLE_SCALE);
  scene.add(tableGroup);

  function cube(w, h, t, x, y, z, mat) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, t), mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    tableGroup.add(mesh);
    return mesh;
  }
  // 상판: 윗면(+Z)은 들기름 탁자, 아래쪽 앞단면(-Y)은 밝은 남빛 판
  cube(860, TABLE_H, 25, 0, TABLE_Y, -44, [tableMat, tableMat, tableMat, tableFrontMat, tableMat, tableMat]);
  cube(861, TABLE_H + 1, 1.8, 0, TABLE_Y, -46, trimMat);   // 놋쇠 띠
  cube(856, TABLE_H - 5, 12, 0, TABLE_Y, -60, tableMat);   // 앞면 베벨

  const core = buildBoardCore(THREE, renderer, { stoneRadius: R_LOBBY, restZ: REST_LOBBY });
  P.add(core.group);

  // 원근 카메라: build.py — fov 2·atan(422/1000), z=1000, 화면 높이가 844 단위
  const camera = new THREE.PerspectiveCamera(2 * Math.atan(422 / 1000) * 180 / Math.PI, 1, 10, 4000);
  camera.position.set(0, 0, 1000);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);

  let needsRender = true;
  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    needsRender = true;
  }
  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(host);
  resize();

  let contextLost = false;
  function handleContextLost(event) { event.preventDefault(); contextLost = true; }
  function handleContextRestored() {
    contextLost = false;
    needsRender = true;
    setupEnvironment(THREE, scene, renderer).then(() => { needsRender = true; });
  }
  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

  let lastSignature = '';
  function setStones(stones, lastMove) {
    const sig = (stones || []).map((s) => `${s.x},${s.y},${s.c[0]}`).join('|');
    if (sig === lastSignature) return;
    lastSignature = sig;
    const had = core.stones.size;
    core.applyStones(stones || [], lastMove || null, []);
    // 처음 채워질 때는 떨어지는 애니메이션 없이 조용히 — 로비가 어수선하지 않게
    if (had === 0 && (stones || []).length) {
      core.stones.forEach((mesh) => { mesh.position.z = REST_LOBBY; });
    }
    needsRender = true;
    onStonesChanged(stones || []);
  }

  let rafId = 0;
  let running = true;
  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const animating = core.tick(now);
    if (!contextLost && (needsRender || animating)) {
      renderer.render(scene, camera);
      needsRender = false;
    }
  }
  rafId = requestAnimationFrame(frame);

  return {
    kind: 'lobby3d',
    setStones,
    resize,
    debug() {
      return { stones: core.stones.size, drawCalls: renderer.info.render.calls };
    },
    destroy() {
      running = false;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      core.destroy();
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
  };
}
