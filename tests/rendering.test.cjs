const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 単一HTMLの実コードを読み、依存追加なしで描画の数学的な境界条件を検証する。
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const between = (start, end) => html.slice(html.indexOf(start), html.indexOf(end));
function renderer() {
  const fills = [];
  const positions = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, stroke() {},
    moveTo(x, y) { positions.push([x, y]); },
    lineTo(x, y) { positions.push([x, y]); },
    fill() { fills.push(this.fillStyle); },
  };
  const sandbox = { ctx, camera: { pos: { x: 0, y: 0, z: 0 } },
    display: { zNear: 1, zFar: 4000, fov: 1.4 }, canvas: { width: 1280, height: 720 },
    player: { pos: { x: 0, y: 0, z: -40 }, roll: 0 } };
  vm.createContext(sandbox);
  vm.runInContext(
    between('  function withFaces', '  // === ステージ0ハンガーの描画') +
    between('  function createBoxEdges', '  const enemyFighterShapeBase') +
    between('  function buildSpaceBattleship', '  // === 敵の現在位置') +
    between('  function getPlayerEdges', '  // === メインループ') +
    'this.api = { withFaces, getFaces, clipDepth, drawEdges, flushPolygons, queue: polygonQueue,' +
    'createBoxEdges, createGateEdges, createHangarScene, createAsteroidCluster, createAsteroidRingEdges,' +
    'translateEdgeList, rotateEdgeListX, rotateEdgeListY, rotateEdgeListZ, edgesToFloat32,' +
    'buildEnemyFighterShape, buildGroundRobotShape, buildBossTank, buildSpaceBattleship, buildFinalBossFace, getPlayerEdges };',
    sandbox,
  );
  return { ...sandbox, ...sandbox.api, fills, positions };
}

test('面情報を部品結合・全軸回転・平行移動・TypedArray変換で維持する', () => {
  const r = renderer();
  let shape = [...r.createBoxEdges(0, 0, -20, 4, 6, 8), ...r.createBoxEdges(10, 0, -20, 4, 6, 8)];
  shape = r.translateEdgeList(r.rotateEdgeListZ(r.rotateEdgeListY(r.rotateEdgeListX(shape, 0.3), 0.4), 0.5), 2, 3, 4);
  assert.equal(r.getFaces(r.edgesToFloat32(shape)).length, 12);
  for (const face of r.getFaces(shape)) for (const p of face) assert.ok([p.x, p.y, p.z].every(Number.isFinite));
});

test('全ての立体モデルに面があり、ハンガーとゲートの中央は開く', () => {
  const r = renderer();
  for (const shape of [r.buildEnemyFighterShape(), r.buildGroundRobotShape(), r.getPlayerEdges(), r.createAsteroidCluster(0, 0, -30, 1)]) {
    assert.ok(r.getFaces(shape).length >= 6);
  }
  for (const model of [r.buildBossTank(), r.buildSpaceBattleship(), r.buildFinalBossFace()]) {
    for (const shape of Object.values(model.edges)) assert.ok(r.getFaces(shape).length > 0);
  }
  assert.equal(r.getFaces(r.createHangarScene().frame).length, 4);
  for (const face of r.getFaces(r.createGateEdges(0, 0, -100, 40, 32, 8, 4))) {
    // 中央を横断するキャップ面が存在しないこと。
    const xs = face.map(p => p.x), ys = face.map(p => p.y);
    assert.ok(!(Math.min(...xs) < 0 && Math.max(...xs) > 0 && Math.min(...ys) < 0 && Math.max(...ys) > 0));
  }
  assert.equal(r.getFaces(r.createAsteroidRingEdges(0, 0, -100, 50, 5, 32)).length, 32);
});

test('近面をまたぐポリゴンを保持し、範囲外の面を除去する', () => {
  const r = renderer();
  const triangle = [{ x: -1, y: 0, z: 0.5 }, { x: 1, y: 0, z: 5 }, { x: 0, y: 1, z: 5 }];
  const clipped = r.clipDepth(triangle, 1, true);
  assert.equal(clipped.length, 4);
  assert.ok(clipped.every(p => p.z >= 1));
  assert.equal(r.clipDepth(triangle.map(p => ({ ...p, z: -2 })), 1, true).length, 0);
  assert.equal(r.clipDepth(triangle.map(p => ({ ...p, z: 5000 })), 4000, false).length, 0);
  r.drawEdges(r.createBoxEdges(0, 0, -1, 2, 2, 4), 'rgba(0, 123, 255, 1)');
  r.flushPolygons();
  assert.ok(r.fills.length > 0);
  assert.ok(r.positions.flat().every(Number.isFinite));
});

test('登録順と無関係に遠い面から描き、不透明な陰影を使う', () => {
  const r = renderer();
  r.drawEdges(r.createBoxEdges(0, 0, -20, 4, 4, 4), 'rgba(0, 123, 255, 0.78)');
  r.drawEdges(r.createBoxEdges(0, 0, -100, 4, 4, 4), 'rgba(0, 255, 120, 0.3)');
  const expected = [...r.queue].sort((a, b) => b.depth - a.depth).map(item => item.fill);
  r.flushPolygons();
  assert.deepEqual(r.fills, expected);
  assert.ok(r.fills.every(fill => /^rgb\(/.test(fill)));
  assert.ok(new Set(r.fills).size > 2);
  assert.equal(r.queue.length, 0);
});

test('最終ボスが正面を向くヨー角πでも外殻が目鼻の前に出ない', () => {
  const r = renderer();
  const head = r.buildFinalBossFace();
  // 画面上の目鼻口へ視線を飛ばし、外殻が先に交差しないことを検証。
  function closestDepth(items, x, y) {
    let nearest = Infinity;
    for (const { points } of items) for (let i = 1; i < points.length - 1; i++) {
      const [a, b, c] = [points[0], points[i], points[i + 1]];
      const ax = a.x / a.z, ay = a.y / a.z, bx = b.x / b.z, by = b.y / b.z, cx = c.x / c.z, cy = c.y / c.z;
      const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(denominator) < 1e-10) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / denominator;
      const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / denominator;
      const w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-8) nearest = Math.min(nearest, 1 / (u / a.z + v / b.z + w / c.z));
    }
    return nearest;
  }
  for (const yaw of [Math.PI - 0.12, Math.PI, Math.PI + 0.12]) {
    r.queue.length = 0;
    r.drawEdges(head.edges.outline, 'rgba(0, 210, 255, 1)', 1, null, { tz: -600, yaw });
    for (const p of [{ x: -32, y: 18, z: -52 }, { x: 32, y: 18, z: -52 }, { x: 0, y: -12, z: -54 }, { x: 0, y: -30, z: -62 }]) {
      const x = p.x * Math.cos(yaw) + p.z * Math.sin(yaw);
      const z = 600 - (-p.x * Math.sin(yaw) + p.z * Math.cos(yaw));
      assert.ok(closestDepth(r.queue, x / z, p.y / z) > z, `顔の特徴が外殻に隠れる: yaw=${yaw}, x=${p.x}`);
    }
  }
});
