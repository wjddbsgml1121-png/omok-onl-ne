/*
 * 오목당 — 3D 오목판 (Three.js)
 *  Board.png / build.py 의 배치를 그대로 옮겼다.
 *   · 나무판(Maple) · 금색 테두리(Honey) · 짙은 받침(Ink)
 *   · 15×15 격자, 5개의 화점, 좌우 탁자 위의 검은 돌 3개 · 흰 돌 3개
 *   · 기본은 살짝 기울인 입체 시점, 버튼으로 위에서 보기 전환
 *   · 마지막 돌 표시(빨강), 승리 5목 강조, 미리보기 고스트, 떨어지는 애니메이션
 */

const SIZE = 15;
const HALF = 7;
const CELL_Y = 0.218;          // 돌 중심 높이
const STONE_R = 0.465;         // 돌 반지름
const STONE_FLAT = 0.48;       // 눌린 정도 (build.py .224/.465)

let threePromise = null;
function loadThree() {
  if (!threePromise) threePromise = import('three');
  return threePromise;
}

const VIEWS = {
  iso: { position: [6.2, 31, 18], up: [0, 1, 0] },
  top: { position: [0, 42, 0.001], up: [0, 0, -1] }
};

const FRAME_BOX = {
  // 입체 시점: 판 + 좌우 탁자 돌까지 (Board.png 구도)
  iso: { min: [-12.9, -1.15, -8.2], max: [12.9, 0.64, 8.2] },
  // 입체 시점(세로 화면): 탁자 돌은 잘리고 판이 화면 폭을 꽉 채운다
  isoNarrow: { min: [-8.15, -1.15, -8.15], max: [8.15, 0.64, 8.15] },
  // 위에서 보기: 판만 꽉 차게
  top: { min: [-8.05, -1.15, -8.05], max: [8.05, 0.64, 8.05] }
};

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export async function createBoard3D(host, options = {}) {
  const THREE = await loadThree();

  const onPlace = options.onPlace || function () {};
  const onViewChange = options.onViewChange || function () {};
  const onHover = options.onHover || function () {};

  /* ── 렌더러 ──────────────────────────────────────────────────── */
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true // 화면 캡처·스크린샷에서도 판이 그대로 남도록
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 400);
  camera.position.set(...VIEWS.iso.position);
  camera.up.set(...VIEWS.iso.up);

  /* ── 환경 · 조명 ─────────────────────────────────────────────── */
  let RoomEnvironmentClass = null;
  let envTexture = null;

  /* 스튜디오 환경맵 — 컨텍스트를 잃었다 돌아오면 다시 만들어야 색이 유지된다. */
  async function setupEnvironment() {
    try {
      if (!RoomEnvironmentClass) {
        const mod = await import('three/addons/environments/RoomEnvironment.js');
        RoomEnvironmentClass = mod.RoomEnvironment;
      }
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironmentClass();
      const next = pmrem.fromScene(envScene, 0.04).texture;
      if (envTexture && envTexture !== next) envTexture.dispose();
      envTexture = next;
      scene.environment = envTexture;
      if ('environmentIntensity' in scene) scene.environmentIntensity = 0.55;
      pmrem.dispose();
      if (envScene.dispose) envScene.dispose();
    } catch (err) {
      // 환경맵이 없어도 조명만으로 볼 수 있게 둔다.
    }
  }
  await setupEnvironment();

  const hemi = new THREE.HemisphereLight(0xd6efe6, 0x08231f, 0.7);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff2da, 1.85);
  key.position.set(-8.5, 17, 11.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -17;
  key.shadow.camera.right = 17;
  key.shadow.camera.top = 17;
  key.shadow.camera.bottom = -17;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 60;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3;
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xc4e7dd, 0.85);
  fill.position.set(11, 9, -9);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xffffff, 0.35);
  rim.position.set(0, 4, -16);
  scene.add(rim);

  /* ── 탁자(그림자만 받는 판) ──────────────────────────────────── */
  const TABLE_Y = -1.02;
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.ShadowMaterial({ color: 0x02110f, opacity: 0.34 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = TABLE_Y;
  shadowPlane.receiveShadow = true;
  scene.add(shadowPlane);

  /* ── 나무 결 텍스처 (캔버스로 절차 생성) ─────────────────────── */
  function makeWoodTexture() {
    const size = 1024;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');

    const base = g.createLinearGradient(0, 0, size, size);
    base.addColorStop(0, '#cbab7f');
    base.addColorStop(0.42, '#c1a176');
    base.addColorStop(0.72, '#b6956a');
    base.addColorStop(1, '#a98a5f');
    g.fillStyle = base;
    g.fillRect(0, 0, size, size);

    // 넓은 결 띠
    let seed = 20260101;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 9; i++) {
      const y = rand() * size;
      const h = 30 + rand() * 120;
      const grad = g.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      grad.addColorStop(0, 'rgba(196, 148, 96, 0)');
      grad.addColorStop(0.5, `rgba(150, 116, 76, ${0.05 + rand() * 0.06})`);
      grad.addColorStop(1, 'rgba(196, 148, 96, 0)');
      g.fillStyle = grad;
      g.fillRect(0, y - h / 2, size, h);
    }

    // 가는 세로 결
    for (let i = 0; i < 320; i++) {
      const x = rand() * size;
      const width = 0.5 + rand() * 2.6;
      const alpha = 0.012 + rand() * 0.05;
      g.strokeStyle = `rgba(${132 + Math.floor(rand() * 34)}, ${100 + Math.floor(rand() * 26)}, ${66 + Math.floor(rand() * 20)}, ${alpha})`;
      g.lineWidth = width;
      g.beginPath();
      let y = 0;
      let xx = x;
      g.moveTo(xx, 0);
      while (y < size) {
        y += 26 + rand() * 54;
        xx += (rand() - 0.5) * 3.2;
        g.lineTo(xx, y);
      }
      g.stroke();
    }

    // 미세 노이즈
    const noise = g.getImageData(0, 0, size, size);
    const data = noise.data;
    for (let i = 0; i < data.length; i += 4) {
      const n = (rand() - 0.5) * 10;
      data[i] = Math.max(0, Math.min(255, data[i] + n));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n));
    }
    g.putImageData(noise, 0, 0);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  const woodTexture = makeWoodTexture();

  /* ── 재질 ────────────────────────────────────────────────────── */
  const woodMat = new THREE.MeshPhysicalMaterial({
    map: woodTexture,
    color: 0xffffff,
    roughness: 0.46,
    metalness: 0,
    clearcoat: 0.22,
    clearcoatRoughness: 0.45
  });
  const woodSideMat = new THREE.MeshStandardMaterial({ color: 0xb89b76, roughness: 0.62, metalness: 0 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xcf9848, roughness: 0.38, metalness: 0.45 });
  const inkMat = new THREE.MeshStandardMaterial({ color: 0x241208, roughness: 0.7, metalness: 0.05 });
  const gridMat = new THREE.MeshBasicMaterial({ color: 0x4b2e1a, transparent: true, opacity: 0.86 });
  const starMat = new THREE.MeshBasicMaterial({ color: 0x3d2413 });
  const blackMat = new THREE.MeshPhysicalMaterial({
    color: 0x0d1217, roughness: 0.14, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05
  });
  const whiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xfbf6e9, roughness: 0.24, metalness: 0, clearcoat: 0.75, clearcoatRoughness: 0.14
  });

  /* ── 판 ──────────────────────────────────────────────────────── */
  const board = new THREE.Group();
  scene.add(board);

  function slab(w, h, d, material, y, castShadow = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.y = y;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    board.add(mesh);
    return mesh;
  }

  // 받침(Ink) → 금색 테두리(Honey) → 나무판(Maple) 순으로 쌓는다.
  slab(15.8, 0.48, 15.8, inkMat, -0.78);
  slab(15.9, 0.09, 15.9, goldMat, -0.495);
  const woodBase = slab(15.8, 0.45, 15.8, woodSideMat, -0.225);
  woodBase.castShadow = true;

  // 윗면은 결이 한 번만 깔리도록 얇은 판을 덮는다.
  const topFace = new THREE.Mesh(new THREE.PlaneGeometry(15.8, 15.8), woodMat);
  topFace.rotation.x = -Math.PI / 2;
  topFace.position.y = 0.0006;
  topFace.receiveShadow = true;
  board.add(topFace);

  // 모서리 하이라이트 (베벨 느낌)
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xfff0d4, transparent: true, opacity: 0.14 });
  for (const [w, d, x, z] of [[15.8, 0.08, 0, -7.86], [15.8, 0.08, 0, 7.86], [0.08, 15.8, -7.86, 0], [0.08, 15.8, 7.86, 0]]) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), edgeMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.002, z);
    board.add(mesh);
  }

  /* 격자 */
  const gridGroup = new THREE.Group();
  board.add(gridGroup);
  for (let i = -HALF; i <= HALF; i++) {
    const border = Math.abs(i) === HALF;
    const thickness = border ? 0.062 : 0.032;
    const v = new THREE.Mesh(new THREE.PlaneGeometry(thickness, 14.2), gridMat);
    v.rotation.x = -Math.PI / 2;
    v.position.set(i, 0.004, 0);
    gridGroup.add(v);
    const h = new THREE.Mesh(new THREE.PlaneGeometry(14.2, thickness), gridMat);
    h.rotation.x = -Math.PI / 2;
    h.position.set(0, 0.004, i);
    gridGroup.add(h);
  }

  /* 화점 5개 */
  const starGeo = new THREE.SphereGeometry(0.105, 16, 10);
  for (const [x, y] of [[0, 0], [-4, -4], [4, -4], [-4, 4], [4, 4]]) {
    const star = new THREE.Mesh(starGeo, starMat);
    star.scale.set(1, 0.18, 1);
    star.position.set(x, 0.008, y);
    board.add(star);
  }

  /* ── 돌 ──────────────────────────────────────────────────────── */
  const stoneGeo = new THREE.SphereGeometry(STONE_R, 40, 24);
  const stones = new Map();

  function cellPosition(gx, gy) {
    return { x: gx - HALF, z: gy - HALF };
  }
  const keyOf = (x, y) => x + ',' + y;

  function makeStoneMesh(color) {
    const mesh = new THREE.Mesh(stoneGeo, color === 'white' ? whiteMat : blackMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.scale.set(1, STONE_FLAT, 1);
    return mesh;
  }

  function addStone(x, y, color, animate) {
    const mesh = makeStoneMesh(color);
    const pos = cellPosition(x, y);
    mesh.position.set(pos.x, CELL_Y, pos.z);
    board.add(mesh);
    stones.set(keyOf(x, y), mesh);
    if (animate) {
      dropAnimations.push({ mesh, start: performance.now(), from: CELL_Y + 6.5, dur: 300 });
    }
    return mesh;
  }

  const dropAnimations = [];

  /* 탁자 위 장식용 돌 3 + 3 */
  for (const [dx, dz, color] of [[-10, 3, 'black'], [-11, 3.4, 'black'], [-10.7, 2.3, 'black'],
    [10, 3, 'white'], [11, 3.4, 'white'], [10.7, 2.3, 'white']]) {
    const mesh = makeStoneMesh(color);
    mesh.position.set(dx, -0.79, dz);
    board.add(mesh);
  }

  /* ── 마지막 돌 표시 · 승리 강조 · 고스트 ────────────────────── */
  const lastMarker = new THREE.Mesh(
    new THREE.SphereGeometry(0.075, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xff5533 })
  );
  lastMarker.position.y = 0.455;
  lastMarker.visible = false;
  board.add(lastMarker);

  const winGroup = new THREE.Group();
  board.add(winGroup);
  const winRingGeo = new THREE.RingGeometry(0.3, 0.44, 44);
  const winRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false
  });
  let winPulseStart = 0;

  const ghost = new THREE.Mesh(stoneGeo, new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false
  }));
  ghost.scale.set(1, STONE_FLAT, 1);
  ghost.position.y = CELL_Y;
  ghost.visible = false;
  board.add(ghost);

  /* ── 카메라 ──────────────────────────────────────────────────── */
  let viewName = 'iso';
  let camTween = null;
  let needsRender = true;

  function frameBox() {
    const aspect = host.clientWidth / Math.max(1, host.clientHeight);
    if (viewName === 'iso' && aspect < 0.95) return FRAME_BOX.isoNarrow;
    return FRAME_BOX[viewName];
  }

  function applyCamera() {
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const inv = camera.matrixWorldInverse;
    const box = frameBox();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]);
      v.applyMatrix4(inv);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const margin = viewName === 'iso' ? 1.0 : 1.04;
    let halfW = ((maxX - minX) / 2) * margin;
    let halfH = ((maxY - minY) / 2) * margin;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const aspect = Math.max(0.25, host.clientWidth / Math.max(1, host.clientHeight));
    if (halfW / halfH < aspect) halfW = halfH * aspect;
    else halfH = halfW / aspect;
    camera.left = cx - halfW;
    camera.right = cx + halfW;
    camera.top = cy + halfH;
    camera.bottom = cy - halfH;
    camera.updateProjectionMatrix();
    needsRender = true;
  }

  function setView(name) {
    if (!VIEWS[name] || name === viewName) {
      if (name === viewName) return;
      return;
    }
    const from = { pos: camera.position.clone(), up: camera.up.clone() };
    viewName = name;
    camTween = {
      from,
      to: { pos: new THREE.Vector3(...VIEWS[name].position), up: new THREE.Vector3(...VIEWS[name].up) },
      start: performance.now(),
      dur: 520
    };
    onViewChange(name);
    needsRender = true;
  }

  /* ── 크기 ────────────────────────────────────────────────────── */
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
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.0);
  let pointerState = null;
  let hoverCell = null;
  let lastState = { status: 'waiting', turn: 'black', you: null, winLine: [] };

  function cellFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    const gx = Math.round(hit.x + HALF);
    const gy = Math.round(hit.z + HALF);
    if (gx < 0 || gx >= SIZE || gy < 0 || gy >= SIZE) return null;
    return { x: gx, y: gy };
  }

  function isCellOpen(cell) {
    return cell && !stones.has(keyOf(cell.x, cell.y));
  }

  function updateGhost(cell) {
    const playable = lastState.status === 'playing' && lastState.turn === lastState.you && lastState.you;
    if (!cell || !playable || !isCellOpen(cell)) {
      ghost.visible = false;
      hoverCell = null;
      needsRender = true;
      return;
    }
    hoverCell = cell;
    const pos = cellPosition(cell.x, cell.y);
    ghost.position.set(pos.x, CELL_Y, pos.z);
    ghost.material.color.set(lastState.you === 'white' ? 0xfff6e6 : 0x8f9aa6);
    ghost.visible = true;
    needsRender = true;
  }

  function handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    pointerState = { x: event.clientX, y: event.clientY, time: performance.now(), cell: cellFromEvent(event) };
    updateGhost(pointerState.cell);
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

  /* WebGL 컨텍스트를 잃었을 때(백그라운드·메모리 부족) 복구 처리 */
  let contextLost = false;
  function handleContextLost(event) {
    event.preventDefault();
    contextLost = true;
  }
  function handleContextRestored() {
    contextLost = false;
    refreshMaterials();
    // 컨텍스트가 완전히 돌아오기 전에는 PMREM 생성이 실패할 수 있어 몇 번 더 시도한다.
    [0, 250, 900, 1800].forEach((delay) => {
      setTimeout(() => {
        setupEnvironment().then(() => {
          refreshMaterials();
          needsRender = true;
        });
      }, delay);
    });
    needsRender = true;
    onContextRestore();
  }

  /* 컨텍스트를 잃었다 돌아오면 텍스처·재질을 다시 올린다 */
  function refreshMaterials() {
    scene.traverse((obj) => {
      if (!obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m.map) m.map.needsUpdate = true;
        m.needsUpdate = true;
      });
    });
    needsRender = true;
  }
  const onContextRestore = options.onContextRestore || function () {};
  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('pointercancel', handlePointerLeave);
  canvas.addEventListener('pointerleave', handlePointerLeave);

  /* ── 상태 반영 ───────────────────────────────────────────────── */
  let knownWinSignature = '';

  function setState(state, you) {
    lastState = {
      status: state.status,
      turn: state.turn,
      you: you || state.you || null,
      winLine: state.winLine || []
    };

    const wanted = new Map();
    (state.stones || []).forEach((s) => wanted.set(keyOf(s.x, s.y), s));

    // 사라진 돌 제거(새 대국/초기화)
    stones.forEach((mesh, key) => {
      if (!wanted.has(key)) {
        board.remove(mesh);
        stones.delete(key);
      }
    });

    // 새 돌 추가 — 내 돌/상대 돌 모두 떨어지는 애니메이션
    wanted.forEach((stone, key) => {
      if (stones.has(key)) return;
      addStone(stone.x, stone.y, stone.c, true);
    });

    // 마지막 돌 표시
    if (state.lastMove) {
      const pos = cellPosition(state.lastMove.x, state.lastMove.y);
      lastMarker.position.set(pos.x, 0.452, pos.z);
      lastMarker.visible = true;
    } else {
      lastMarker.visible = false;
    }

    // 승리 줄 강조
    const signature = (state.winLine || []).map((c) => c.x + ':' + c.y).join('|');
    if (signature !== knownWinSignature) {
      knownWinSignature = signature;
      winGroup.clear();
      (state.winLine || []).forEach((cell) => {
        const ring = new THREE.Mesh(winRingGeo, winRingMat);
        const pos = cellPosition(cell.x, cell.y);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.452, pos.z);
        winGroup.add(ring);
      });
      winPulseStart = performance.now();
    }

    updateGhost(hoverCell);
    needsRender = true;
  }

  /* ── 렌더 루프 ───────────────────────────────────────────────── */
  let rafId = 0;
  let running = true;

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    let animating = false;

    if (camTween) {
      const t = Math.min(1, (now - camTween.start) / camTween.dur);
      const e = easeInOutCubic(t);
      camera.position.lerpVectors(camTween.from.pos, camTween.to.pos, e);
      camera.up.lerpVectors(camTween.from.up, camTween.to.up, e).normalize();
      applyCamera();
      animating = true;
      if (t >= 1) camTween = null;
    }

    for (let i = dropAnimations.length - 1; i >= 0; i--) {
      const a = dropAnimations[i];
      const t = Math.min(1, (now - a.start) / a.dur);
      const e = easeOutCubic(t);
      a.mesh.position.y = a.from + (CELL_Y - a.from) * e;
      const squash = t > 0.78 ? 1 - Math.sin(((t - 0.78) / 0.22) * Math.PI) * 0.16 : 1;
      a.mesh.scale.y = STONE_FLAT * squash;
      animating = true;
      if (t >= 1) {
        a.mesh.position.y = CELL_Y;
        a.mesh.scale.y = STONE_FLAT;
        dropAnimations.splice(i, 1);
      }
    }

    if (winGroup.children.length) {
      const age = (now - winPulseStart) / 1000;
      if (age < 8) {
        const pulse = 1 + Math.sin(now / 260) * 0.06;
        winGroup.children.forEach((ring) => {
          ring.scale.setScalar(pulse);
          ring.material.opacity = 0.62 + Math.sin(now / 260) * 0.22;
        });
        animating = true;
      }
    }

    if (!contextLost && (needsRender || animating)) {
      renderer.render(scene, camera);
      needsRender = false;
    }
  }
  rafId = requestAnimationFrame(frame);

  // 첫 레이아웃 이후 한 번 더 맞춘다.
  requestAnimationFrame(() => {
    resize();
    applyCamera();
  });

  /* ── 공개 API ────────────────────────────────────────────────── */
  return {
    kind: '3d',
    setState,
    setView,
    getView: () => viewName,
    resize,
    /* 개발·검증용: 격자 좌표 → 화면 좌표 */
    projectCell(x, y) {
      const pos = cellPosition(x, y);
      const v = new THREE.Vector3(pos.x, CELL_Y, pos.z).project(camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + ((v.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - v.y) / 2) * rect.height
      };
    },
    refresh: refreshMaterials,
    /* 개발·검증용: 현재 렌더 상태 요약 */
    debug() {
      return {
        view: viewName,
        stones: stones.size,
        winRings: winGroup.children.length,
        camPos: camera.position.toArray().map((n) => Math.round(n * 100) / 100),
        camUp: camera.up.toArray().map((n) => Math.round(n * 100) / 100),
        frustum: [camera.left, camera.right, camera.bottom, camera.top].map((n) => Math.round(n * 10) / 10),
        boardChildren: board.children.length,
        topFaceVisible: topFace.visible,
        mapImage: !!(topFace.material.map && topFace.material.map.image),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        lastMarker: lastMarker.visible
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
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
        }
      });
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
  };
}
