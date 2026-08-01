'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  Grade,
  GRADE_LABELS,
  LEVELS,
  PROTOTYPE_RULES,
} = require('../src/config');
const {
  KnifeState,
  RacerModel,
  RaceModel,
} = require('../src/race-model');
const Renderer = require('../src/renderer');

const {
  DISPLAY,
  createProgressProjection,
} = Renderer;

function createContextStub(record = {}) {
  let currentPath = { hasLine: false, lastArc: null };
  return {
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {
      currentPath = { hasLine: false, lastArc: null };
    },
    moveTo(...args) {
      if (record.moves) {
        record.moves.push(args);
      }
    },
    lineTo(...args) {
      currentPath.hasLine = true;
      if (record.lines) {
        record.lines.push(args);
      }
    },
    rect() {},
    clip() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {
      if (record.fills) {
        record.fills.push({
          fillStyle: this.fillStyle,
          lastArc: currentPath.lastArc,
        });
      }
    },
    stroke() {
      if (record.strokes) {
        record.strokes.push({
          strokeStyle: this.strokeStyle,
          lineWidth: this.lineWidth,
          hasLine: currentPath.hasLine,
          lastArc: currentPath.lastArc,
        });
      }
    },
    arc(...args) {
      currentPath.lastArc = args;
      if (record.arcs) {
        record.arcs.push(args);
      }
    },
    setLineDash() {},
    fillText(...args) {
      if (record.texts) {
        record.texts.push(args);
      }
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
}

function approx(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

test('近景投影固定显示 32 高度单位并把镜头高度放在玩家锚点', () => {
  const towerTop = 124;
  const towerBottom = 636;
  const anchorY = 446;
  const cameraProgress = 20;
  const projection = createProgressProjection(
    cameraProgress,
    anchorY,
    towerTop,
    towerBottom,
  );

  assert.equal(DISPLAY.visibleTowerUnits, 32);
  assert.equal(DISPLAY.playerAnchorRatio, 0.62);
  assert.equal(DISPLAY.playerRadius, 18);
  assert.equal(DISPLAY.knifeLength, 50);
  assert.equal(DISPLAY.slotRadius, 4);
  assert.equal(DISPLAY.slotTargetRadius, 9);
  assert.equal(projection.progressToY(cameraProgress), anchorY);
  approx(
    Math.abs(projection.progressToY(32) - projection.progressToY(0)),
    towerBottom - towerTop,
  );
});

test('镜头忽略逐帧弹跳高度，只在确认落地后用 200ms 平滑跟随', () => {
  const tutorial = LEVELS.find((level) => level.id === 'tutorial');
  const rules = {
    ...PROTOTYPE_RULES,
    countdownSeconds: 0,
  };
  const race = new RaceModel(tutorial, { rules });
  let nowMs = 0;
  const record = { arcs: [] };
  const renderer = new Renderer(createContextStub(record), { now: () => nowMs });
  renderer.resize(360, 720, 24);

  renderer.render({ screen: 'play', race });
  assert.equal(renderer.cameraProgress, 0);
  const playerBall = record.arcs.find((arc) => arc[2] === DISPLAY.playerRadius);
  assert.ok(playerBall, '应绘制半径 18 的玩家球');
  approx(
    playerBall[1],
    (720 * DISPLAY.playerAnchorRatio) - DISPLAY.playerRadius,
  );

  race.player.jumpElapsed = tutorial.riseSeconds * 0.6;
  nowMs = 50;
  renderer.render({ screen: 'play', race });
  assert.ok(race.player.getVisualProgress() > 0);
  assert.equal(renderer.cameraTargetProgress, 0);
  assert.equal(renderer.cameraProgress, 0);

  race.player.progress = 2;
  race.player.supportSlotIndex = 1;
  race.player.jumpElapsed = 0;
  nowMs = 100;
  renderer.render({ screen: 'play', race });
  assert.equal(renderer.cameraTargetProgress, 2);
  assert.equal(renderer.cameraProgress, 0);

  nowMs = 200;
  renderer.render({ screen: 'play', race });
  approx(renderer.cameraProgress, 1);

  nowMs = 300;
  renderer.render({ screen: 'play', race });
  assert.equal(renderer.cameraProgress, 2);

  const retryRace = new RaceModel(tutorial, { rules });
  nowMs = 350;
  renderer.render({ screen: 'play', race: retryRace });
  assert.equal(renderer.cameraProgress, 0, '新开局和重赛必须立即重置镜头');
});

test('塔两侧绘制固定刀槽，玩家当前下一槽使用强高亮且逐槽上移', () => {
  const standard = LEVELS.find((level) => level.id === 'standard');
  const racer = new RacerModel(standard);
  const record = {
    arcs: [], moves: [], lines: [], strokes: [], fills: [],
  };
  const renderer = new Renderer(createContextStub(record));
  const progressToY = (progress) => 500 - (progress * 10);
  const baseOptions = {
    level: standard,
    racer: racer.snapshot(),
    towerX: 150,
    towerWidth: 80,
    progressToY,
    completedColor: '#ff4f9a',
    targetColor: '#ffd34e',
    strongTarget: true,
  };

  renderer._drawLandingSlots({ ...baseOptions, side: 'left' });
  assert.ok(
    record.arcs.some(([x, y, radius]) => (
      x === 150
      && y === progressToY(2)
      && radius === DISPLAY.slotTargetRadius
    )),
    '玩家第 1 个目标槽应在塔左侧以双环高亮',
  );
  assert.equal(
    record.arcs.filter(([, , radius]) => radius === DISPLAY.slotRadius).length,
    41,
    '除当前目标外的未来槽应保持空心刻度',
  );
  assert.ok(
    record.moves.some(([x]) => x === 150 - DISPLAY.slotTargetRadius)
      && record.lines.some(([x]) => (
        x === 150 - DISPLAY.slotTargetRadius - 18
      )),
    '玩家目标槽的外侧引导线应有完整 18px 长度',
  );

  record.arcs.length = 0;
  record.fills.length = 0;
  const completed = new RacerModel(standard);
  completed.progress = 2;
  completed.supportSlotIndex = 1;
  completed.jumpOriginProgress = 2;
  completed.jumpOriginSlotIndex = 1;
  renderer._drawLandingSlots({
    ...baseOptions,
    racer: completed.snapshot(),
    side: 'left',
  });
  assert.ok(
    record.arcs.some(([x, y, radius]) => (
      x === 150
      && y === progressToY(2)
      && radius === DISPLAY.slotRadius - 1
    )),
    '完成的第 1 槽应变为实心小点',
  );
  assert.ok(
    record.fills.some(({ fillStyle, lastArc }) => (
      fillStyle === '#ff4f9a'
      && lastArc
      && lastArc[0] === 150
      && lastArc[1] === progressToY(2)
      && lastArc[2] === DISPLAY.slotRadius - 1
    )),
    '完成槽不仅半径正确，还必须用玩家颜色实心填充',
  );
  assert.ok(
    record.arcs.some(([x, y, radius]) => (
      x === 150
      && y === progressToY(4)
      && radius === DISPLAY.slotTargetRadius
    )),
    '完成后只能高亮紧邻的第 2 槽',
  );

  record.arcs.length = 0;
  renderer._drawLandingSlots({
    ...baseOptions,
    racer: racer.snapshot(),
    side: 'right',
    completedColor: '#43c8ff',
    targetColor: '#43c8ff',
    strongTarget: false,
  });
  assert.ok(
    record.arcs.some(([x, y, radius]) => (
      x === 230
      && y === progressToY(2)
      && radius === DISPLAY.slotTargetRadius
    )),
    'AI 的目标槽应独立绘制在塔右侧',
  );
});

test('同跳两把刀会同时绘制，且只在最高刀真实落脚后显示品质', () => {
  const standard = LEVELS.find((level) => level.id === 'standard');
  const racer = new RacerModel(standard);
  const record = { arcs: [], moves: [], lines: [], texts: [] };
  const renderer = new Renderer(createContextStub(record));
  const progressToY = (progress) => 500 - (progress * 10);
  const options = {
    side: 'left',
    x: 100,
    towerX: 150,
    towerWidth: 80,
    progressToY,
    color: '#fff',
    softColor: '#ccc',
    label: '你',
    radius: DISPLAY.playerRadius,
  };

  racer.update(standard.riseSeconds * standard.aiSetupTapRatio);
  racer.tap();
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  let snapshot = racer.snapshot();
  assert.equal(snapshot.pendingGrade, null);
  assert.equal(snapshot.knifeState, 'inserted');
  assert.equal(snapshot.jumpKnives.length, 1);
  renderer._drawRacer({ ...options, racer: snapshot });
  assert.ok(record.lines.length > 0, '已插入的保底刀应进入绘制路径');
  assert.equal(
    record.texts.some(([text]) => Object.values(GRADE_LABELS).includes(text)),
    false,
    '保底刀尚未落脚时不应绘制任何品质文字',
  );

  racer.update(
    (standard.riseSeconds * standard.aiTapRatio[Grade.GOOD])
      - racer.jumpElapsed,
  );
  racer.tap();
  snapshot = racer.snapshot();
  record.strokes = [];
  record.lines.length = 0;
  renderer._drawRacer({ ...options, racer: snapshot });
  assert.equal(snapshot.jumpKnives.length, 2);
  assert.equal(snapshot.jumpKnives[0].state, KnifeState.INSERTED);
  assert.equal(snapshot.jumpKnives[1].state, KnifeState.FLYING);
  assert.equal(
    record.strokes.filter(({ hasLine }) => hasLine).length,
    2,
    '低位保底刀与高位飞行刀应各绘制一次，兼容字段不能重复绘制',
  );

  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  snapshot = racer.snapshot();
  assert.equal(snapshot.pendingGrade, null);
  assert.equal(snapshot.knifeState, 'inserted');
  record.texts.length = 0;
  renderer._drawRacer({ ...options, racer: snapshot });
  assert.equal(
    record.texts.some(([text]) => Object.values(GRADE_LABELS).includes(text)),
    false,
    '飞刀插入但球未接触时仍不应显示品质',
  );

  racer.update(racer.bestInsertedKnife.landingAt - racer.jumpElapsed);
  snapshot = racer.snapshot();
  record.arcs.length = 0;
  record.moves.length = 0;
  record.lines.length = 0;
  record.texts.length = 0;
  renderer._drawRacer({ ...options, racer: snapshot });

  const ball = record.arcs.find((arc) => arc[2] === DISPLAY.playerRadius);
  assert.ok(ball, '落脚后应绘制玩家球');
  assert.ok(record.moves.length > 0, '落脚后应绘制当前支撑刀');
  approx(ball[1] + DISPLAY.playerRadius, record.moves[0][1]);
  assert.ok(
    record.texts.some(([text]) => text === GRADE_LABELS[Grade.GOOD]),
    '真实落脚后才应绘制本次良好品质',
  );
});

test('被拒绝的目标刀仍留在目标槽并使用红色反馈', () => {
  const standard = LEVELS.find((level) => level.id === 'standard');
  const racer = new RacerModel(standard);
  racer.update(0.1);
  racer.tap();
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);

  const record = {
    arcs: [], moves: [], lines: [], texts: [], strokes: [], fills: [],
  };
  const renderer = new Renderer(createContextStub(record));
  const snapshot = racer.snapshot();
  renderer._drawLandingSlots({
    level: standard,
    racer: snapshot,
    side: 'left',
    towerX: 150,
    towerWidth: 80,
    progressToY: (progress) => 500 - (progress * 10),
    completedColor: '#ff4f9a',
    targetColor: '#ffd34e',
    strongTarget: true,
  });
  assert.ok(
    record.strokes.some(({ strokeStyle, lastArc }) => (
      strokeStyle === '#ff5964'
      && lastArc
      && lastArc[2] === DISPLAY.slotTargetRadius
    )),
    '失败时当前目标双环本身应转为红色',
  );
  record.strokes.length = 0;
  renderer._drawRacer({
    racer: snapshot,
    side: 'left',
    x: 100,
    towerX: 150,
    towerWidth: 80,
    progressToY: (progress) => 500 - (progress * 10),
    color: '#fff',
    softColor: '#ccc',
    label: '你',
    radius: DISPLAY.playerRadius,
  });

  assert.equal(snapshot.pendingKnifeProgress, 2);
  assert.ok(
    record.strokes.some(({ strokeStyle, hasLine }) => (
      strokeStyle === '#ff5964' && hasLine
    )),
    '失败刀应在落点处以红色保留到掉层开始',
  );

  racer.update(
    (standard.riseSeconds * standard.aiSetupTapRatio) - racer.jumpElapsed,
  );
  racer.tap();
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  const retriedSnapshot = racer.snapshot();
  record.strokes.length = 0;
  renderer._drawRacer({
    racer: retriedSnapshot,
    side: 'left',
    x: 100,
    towerX: 150,
    towerWidth: 80,
    progressToY: (progress) => 500 - (progress * 10),
    color: '#fff',
    softColor: '#ccc',
    label: '你',
    radius: DISPLAY.playerRadius,
  });
  assert.equal(retriedSnapshot.jumpKnives.length, 2);
  assert.equal(retriedSnapshot.insertedKnifeCount, 1);
  assert.equal(
    record.strokes.filter(({ hasLine }) => hasLine).length,
    1,
    '同槽重试只显示最新一把刀，不能把失败刀与成功刀重叠绘制',
  );
});

test('头部持续显示双方剩余刀数，归零时结算使用专用文案', () => {
  const standard = LEVELS.find((level) => level.id === 'standard');
  const race = new RaceModel(standard, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });
  const record = { texts: [] };
  const renderer = new Renderer(createContextStub(record));
  renderer.resize(360, 720, 24);

  renderer._drawHeader(race.snapshot(), 36);
  assert.ok(record.texts.some(([text]) => text === '飞刀 50/50'));
  assert.ok(record.texts.some(([text]) => text === 'AI刀 50/50'));

  race.player.knivesUsed = 50;
  race.player.markOutOfKnives();
  race._finish('ai', 'outOfKnives');
  record.texts.length = 0;
  renderer._drawResult(race);
  assert.ok(record.texts.some(([text]) => text === '飞刀已用尽'));
  assert.ok(record.texts.some(([text]) => text === '飞刀 50/50  ·  命中 0 把'));
});

test('双方飞刀均用尽时结算标题明确按进度裁定', () => {
  const standard = LEVELS.find((level) => level.id === 'standard');
  const race = new RaceModel(standard, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });
  race.player.markOutOfKnives();
  race.ai.markOutOfKnives();
  race._finish('player', 'outOfKnives');

  const record = { texts: [] };
  const renderer = new Renderer(createContextStub(record));
  renderer.resize(360, 720, 24);
  renderer._drawResult(race);
  assert.ok(
    record.texts.some(([text]) => text === '双方飞刀用尽 · 按进度判定'),
  );
});
