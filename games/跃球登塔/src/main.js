'use strict';

const {
  getLevelById,
} = require('./config');
const {
  RaceModel,
} = require('./race-model');
const Renderer = require('./renderer');

function readWindowInfo() {
  if (typeof wx.getWindowInfo === 'function') {
    return wx.getWindowInfo();
  }
  return wx.getSystemInfoSync();
}

function getAnimationFrame() {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame;
  }
  return (callback) => setTimeout(() => callback(Date.now()), 16);
}

class GameApp {
  constructor() {
    this.canvas = wx.createCanvas();
    this.ctx = this.canvas.getContext('2d');
    this.renderer = new Renderer(this.ctx);
    this.requestFrame = getAnimationFrame();
    this.screen = 'menu';
    this.level = null;
    this.race = null;
    this.paused = false;
    this.lastLogicMs = Date.now();

    this.handleTouchStart = this.handleTouchStart.bind(this);
    this.handleWindowResize = this.handleWindowResize.bind(this);
    this.handleHide = this.handleHide.bind(this);
    this.handleShow = this.handleShow.bind(this);
    this.frame = this.frame.bind(this);

    this.resizeCanvas();
    this.registerEvents();
    this.renderer.render({ screen: this.screen, race: this.race });
    this.requestFrame(this.frame);
  }

  registerEvents() {
    wx.onTouchStart(this.handleTouchStart);

    if (typeof wx.onWindowResize === 'function') {
      wx.onWindowResize(this.handleWindowResize);
    }
    if (typeof wx.onHide === 'function') {
      wx.onHide(this.handleHide);
    }
    if (typeof wx.onShow === 'function') {
      wx.onShow(this.handleShow);
    }
  }

  resizeCanvas() {
    const info = readWindowInfo();
    const width = info.windowWidth;
    const height = info.windowHeight;
    const pixelRatio = Math.min(info.pixelRatio || 1, 3);

    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);

    if (typeof this.ctx.setTransform === 'function') {
      this.ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    } else {
      this.ctx.scale(pixelRatio, pixelRatio);
    }

    this.ctx.imageSmoothingEnabled = true;
    const safeTop = info.safeArea ? info.safeArea.top : 0;
    this.renderer.resize(width, height, safeTop);
  }

  handleWindowResize() {
    this.resizeCanvas();
  }

  handleHide() {
    this.paused = true;
  }

  handleShow() {
    this.paused = false;
    this.lastLogicMs = Date.now();
  }

  handleTouchStart(event) {
    const touches = event.changedTouches && event.changedTouches.length
      ? event.changedTouches
      : event.touches;
    const touch = touches && touches[0];
    if (!touch) {
      return;
    }

    this.advanceTo(Date.now());

    const x = touch.clientX !== undefined ? touch.clientX : touch.x;
    const y = touch.clientY !== undefined ? touch.clientY : touch.y;
    const action = this.renderer.hitTest(x, y);

    if (action) {
      this.handleAction(action);
      return;
    }

    if (this.screen === 'play' && this.race) {
      this.race.tapPlayer();
    }
  }

  handleAction(action) {
    if (action.type === 'start') {
      this.startLevel(action.levelId);
      return;
    }
    if (action.type === 'retry') {
      this.restartLevel();
      return;
    }
    if (action.type === 'menu') {
      this.screen = 'menu';
      this.race = null;
      this.level = null;
    }
  }

  startLevel(levelId) {
    this.level = getLevelById(levelId);
    this.race = new RaceModel(this.level);
    this.screen = 'play';
    this.lastLogicMs = Date.now();
  }

  restartLevel() {
    if (!this.level) {
      return;
    }
    this.race = new RaceModel(this.level);
    this.screen = 'play';
    this.lastLogicMs = Date.now();
  }

  advanceTo(nowMs) {
    if (this.paused) {
      this.lastLogicMs = nowMs;
      return;
    }

    let deltaSeconds = Math.max(0, (nowMs - this.lastLogicMs) / 1000);
    this.lastLogicMs = nowMs;
    deltaSeconds = Math.min(deltaSeconds, 0.25);

    while (deltaSeconds > 0) {
      const step = Math.min(deltaSeconds, 1 / 120);
      if (this.screen === 'play' && this.race) {
        this.race.update(step);
        if (this.race.state === 'finished') {
          this.screen = 'result';
        }
      }
      deltaSeconds -= step;
    }
  }

  frame() {
    this.advanceTo(Date.now());
    this.renderer.render({ screen: this.screen, race: this.race });
    this.requestFrame(this.frame);
  }
}

const gameApp = new GameApp();

module.exports = {
  GameApp,
  gameApp,
};
