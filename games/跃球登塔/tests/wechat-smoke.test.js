'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function createContextStub() {
  return {
    setTransform() {},
    scale() {},
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    clip() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    arc() {},
    setLineDash() {},
    fillText() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
}

test('微信运行层只创建一次上屏 Canvas，并能进入关卡和重赛', () => {
  const context = createContextStub();
  let canvasCount = 0;
  let touchHandler = null;
  let scheduledFrame = null;

  global.requestAnimationFrame = (callback) => {
    scheduledFrame = callback;
    return 1;
  };

  global.wx = {
    createCanvas() {
      canvasCount += 1;
      return {
        width: 0,
        height: 0,
        getContext() {
          return context;
        },
      };
    },
    getWindowInfo() {
      return {
        windowWidth: 360,
        windowHeight: 720,
        pixelRatio: 2,
        safeArea: { top: 24 },
      };
    },
    onTouchStart(handler) {
      touchHandler = handler;
    },
    onWindowResize() {},
    onHide() {},
    onShow() {},
  };

  const { gameApp } = require('../src/main');
  assert.equal(canvasCount, 1);
  assert.equal(typeof touchHandler, 'function');
  assert.equal(typeof scheduledFrame, 'function');
  assert.equal(gameApp.screen, 'menu');

  touchHandler({
    changedTouches: [{ clientX: 180, clientY: 350 }],
    touches: [],
  });
  assert.equal(gameApp.screen, 'play');
  assert.equal(gameApp.level.id, 'tutorial');
  scheduledFrame();

  gameApp.race.update(3);
  touchHandler({
    changedTouches: [{ clientX: 120, clientY: 520 }],
    touches: [],
  });
  assert.equal(gameApp.race.player.stats.taps, 1);

  gameApp.race._finish('player', 'finish');
  gameApp.screen = 'result';
  gameApp.renderer.render({ screen: gameApp.screen, race: gameApp.race });

  const previousRace = gameApp.race;
  gameApp.handleAction({ type: 'retry' });
  assert.notEqual(gameApp.race, previousRace);
  assert.equal(gameApp.race.player.progress, 0);
  assert.equal(gameApp.race.player.stats.taps, 0);
  assert.equal(canvasCount, 1, '重赛不能再次创建上屏 Canvas');
});
