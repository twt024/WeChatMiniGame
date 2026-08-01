'use strict';

const {
  Grade,
  GRADE_LABELS,
  LEVELS,
} = require('./config');
const {
  KnifeState,
} = require('./race-model');

const COLORS = Object.freeze({
  backgroundTop: '#12182c',
  backgroundBottom: '#243b55',
  panel: '#202940',
  panelBorder: '#40516f',
  tower: '#d9dce3',
  towerDark: '#adb4c1',
  player: '#ff4f9a',
  playerSoft: '#ffadd1',
  ai: '#43c8ff',
  aiSoft: '#a6e7ff',
  safe: '#b7c0cc',
  good: '#47d7ff',
  perfect: '#ffd34e',
  miss: '#ff5964',
  insurance: '#6ee7a8',
  text: '#f7f8fc',
  muted: '#aab5c8',
  overlay: 'rgba(7, 10, 20, 0.78)',
});

const DISPLAY = Object.freeze({
  visibleTowerUnits: 32,
  playerAnchorRatio: 0.62,
  cameraMoveSeconds: 0.2,
  towerWidthRatio: 0.24,
  towerMaxWidth: 92,
  racerOffset: 30,
  playerRadius: 18,
  aiRadius: 13,
  knifeLength: 50,
  slotRadius: 4,
  slotTargetRadius: 9,
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(start, end, ratio) {
  return start + ((end - start) * ratio);
}

function smoothstep(ratio) {
  const value = clamp(ratio, 0, 1);
  return value * value * (3 - (2 * value));
}

function createProgressProjection(cameraProgress, anchorY, towerTop, towerBottom) {
  const pixelsPerUnit = Math.max(1, towerBottom - towerTop) / DISPLAY.visibleTowerUnits;
  return {
    pixelsPerUnit,
    progressToY(progress) {
      return anchorY - ((progress - cameraProgress) * pixelsPerUnit);
    },
  };
}

function gradeColor(grade) {
  return COLORS[grade] || COLORS.safe;
}

function percent(value, total) {
  if (!total) {
    return 0;
  }
  return Math.round((value / total) * 100);
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

class Renderer {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.width = 0;
    this.height = 0;
    this.safeTop = 0;
    this.hitTargets = [];
    this.cameraRace = null;
    this.cameraProgress = 0;
    this.cameraFromProgress = 0;
    this.cameraTargetProgress = 0;
    this.cameraMoveStartedMs = 0;
  }

  resize(width, height, safeTop = 0) {
    this.width = width;
    this.height = height;
    this.safeTop = safeTop;
  }

  hitTest(x, y) {
    for (let index = this.hitTargets.length - 1; index >= 0; index -= 1) {
      const target = this.hitTargets[index];
      if (
        x >= target.x
        && x <= target.x + target.width
        && y >= target.y
        && y <= target.y + target.height
      ) {
        return target.action;
      }
    }
    return null;
  }

  render(view) {
    this.hitTargets = [];
    this._drawBackground();

    if (view.screen === 'menu') {
      this._resetCamera();
      this._drawMenu();
      return;
    }

    this._drawRace(view.race);

    if (view.screen === 'result') {
      this._drawResult(view.race);
    }
  }

  _drawBackground() {
    const { ctx, width, height } = this;
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, COLORS.backgroundTop);
    gradient.addColorStop(1, COLORS.backgroundBottom);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = '#ffffff';
    for (let y = 0; y < height; y += 48) {
      ctx.fillRect(0, y, width, 1);
    }
    ctx.restore();
  }

  _drawMenu() {
    const { ctx, width, height } = this;
    const top = Math.max(this.safeTop + 34, height * 0.1);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('跃球登塔', width * 0.5, top);

    ctx.fillStyle = COLORS.muted;
    ctx.font = '15px sans-serif';
    ctx.fillText('两关灰盒手感原型', width * 0.5, top + 42);

    this._drawRuleCard(top + 78);

    const buttonWidth = Math.min(width - 48, 340);
    const buttonHeight = 68;
    const buttonX = (width - buttonWidth) * 0.5;
    const firstButtonY = Math.min(top + 250, height - 190);

    LEVELS.forEach((level, index) => {
      const y = firstButtonY + (index * (buttonHeight + 16));
      this._drawButton(
        buttonX,
        y,
        buttonWidth,
        buttonHeight,
        level.name,
        level.subtitle,
        index === 0 ? COLORS.player : COLORS.ai,
      );
      this.hitTargets.push({
        x: buttonX,
        y,
        width: buttonWidth,
        height: buttonHeight,
        action: { type: 'start', levelId: level.id },
      });
    });

    ctx.fillStyle = COLORS.muted;
    ctx.font = '13px sans-serif';
    ctx.fillText('每跳最多两刀 · 每次发射都会消耗额度', width * 0.5, height - 30);
  }

  _drawRuleCard(y) {
    const { ctx, width } = this;
    const cardWidth = Math.min(width - 48, 340);
    const cardX = (width - cardWidth) * 0.5;
    const cardHeight = 138;

    roundedRectPath(ctx, cardX, y, cardWidth, cardHeight, 16);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
    ctx.strokeStyle = COLORS.panelBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('怎么玩', cardX + 18, y + 24);

    ctx.font = '14px sans-serif';
    ctx.fillStyle = COLORS.muted;
    ctx.fillText('① 彩球自动向上弹跳', cardX + 18, y + 55);
    ctx.fillText('② 先插低位保底刀，再点高位目标', cardX + 18, y + 82);
    ctx.fillText('③ 一次弹跳最多两刀，整局刀数有限', cardX + 18, y + 109);
  }

  _drawButton(x, y, width, height, title, subtitle, accent) {
    const { ctx } = this;
    roundedRectPath(ctx, x, y, width, height, 14);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(title, x + 18, y + 25);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '13px sans-serif';
    ctx.fillText(subtitle, x + 18, y + 48);

    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('›', x + width - 18, y + (height * 0.5));
  }

  _drawRace(race) {
    const snapshot = race.snapshot();
    const { ctx, width, height } = this;
    const headerY = this.safeTop + 12;
    const towerTop = Math.max(headerY + 102, 126);
    const towerBottom = height - 86;
    const towerWidth = Math.min(DISPLAY.towerMaxWidth, width * DISPLAY.towerWidthRatio);
    const towerX = (width - towerWidth) * 0.5;
    const anchorMargin = Math.min(48, Math.max(0, towerBottom - towerTop) * 0.25);
    const playerAnchorY = clamp(
      height * DISPLAY.playerAnchorRatio,
      towerTop + anchorMargin,
      towerBottom - anchorMargin,
    );
    const cameraProgress = this._updateCamera(race, snapshot.player.progress);
    const projection = createProgressProjection(
      cameraProgress,
      playerAnchorY,
      towerTop,
      towerBottom,
    );

    this._drawHeader(snapshot, headerY);

    const playerX = towerX - DISPLAY.racerOffset;
    const aiX = towerX + towerWidth + DISPLAY.racerOffset;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, towerTop, width, towerBottom - towerTop);
    ctx.clip();

    this._drawTower(
      snapshot.level,
      towerX,
      towerWidth,
      projection.progressToY,
    );

    this._drawLandingSlots({
      level: snapshot.level,
      racer: snapshot.player,
      side: 'left',
      towerX,
      towerWidth,
      progressToY: projection.progressToY,
      completedColor: COLORS.player,
      targetColor: COLORS.perfect,
      strongTarget: true,
    });

    this._drawLandingSlots({
      level: snapshot.level,
      racer: snapshot.ai,
      side: 'right',
      towerX,
      towerWidth,
      progressToY: projection.progressToY,
      completedColor: COLORS.ai,
      targetColor: COLORS.ai,
      strongTarget: false,
    });

    this._drawRacer({
      racer: snapshot.player,
      side: 'left',
      x: playerX,
      towerX,
      towerWidth,
      progressToY: projection.progressToY,
      color: COLORS.player,
      softColor: COLORS.playerSoft,
      label: '你',
      radius: DISPLAY.playerRadius,
    });

    this._drawRacer({
      racer: snapshot.ai,
      side: 'right',
      x: aiX,
      towerX,
      towerWidth,
      progressToY: projection.progressToY,
      color: COLORS.ai,
      softColor: COLORS.aiSoft,
      label: 'AI',
      radius: DISPLAY.aiRadius,
    });

    ctx.restore();

    if (snapshot.state === 'running') {
      const player = snapshot.player;
      let prompt;
      const currentJumpKnives = Array.isArray(player.jumpKnives)
        ? player.jumpKnives
        : [];
      const latestKnife = currentJumpKnives.length > 0
        ? currentJumpKnives[currentJumpKnives.length - 1]
        : null;
      const insertedKnifeCount = Number.isFinite(player.insertedKnifeCount)
        ? player.insertedKnifeCount
        : currentJumpKnives.filter(
          (knife) => knife.state === KnifeState.INSERTED,
        ).length;
      const hasInsertedKnife = insertedKnifeCount > 0;
      if (player.mode === 'outOfKnives') {
        prompt = '飞刀已用尽 · 等待对手本次动作结算';
      } else if (player.mode === 'falling') {
        if (player.isFinalTarget) {
          prompt = '终点落刀点失误 · 原位重试';
        } else {
          prompt = player.feedbackReason === 'tooEarly'
            ? '球还没有越过落刀点 · 回到保险刀'
            : (player.feedbackReason === 'tooLate'
              ? '飞刀抵达太晚 · 回到保险刀'
              : '没有落脚刀 · 回到保险刀');
        }
      } else if (player.isSettled) {
        prompt = `第 ${player.supportSlotIndex} 个落刀点完成 · 下一目标已点亮`;
      } else if (player.activeKnifeState === KnifeState.FLYING) {
        prompt = player.knivesRemaining === 0
          ? `最后一刀飞向第 ${player.latestKnifeTargetSlotIndex} 点 · 等待判定`
          : `第 ${player.jumpKnifeCount} 刀飞行中 · 目标 ${player.latestKnifeTargetSlotIndex}`;
      } else if (latestKnife && latestKnife.state === KnifeState.REJECTED) {
        if (hasInsertedKnife) {
          prompt = '第二刀失误 · 将落在低位保底刀';
        } else if (player.canFireKnife) {
          prompt = '第一刀失误 · 再点一次重试当前落刀点';
        } else {
          prompt = '两刀均失误 · 将回到保险刀';
        }
      } else if (hasInsertedKnife && player.canFireKnife) {
        prompt = `保底刀已插入 · 再点一次冲击第 ${player.targetSlotIndex} 点`;
      } else if (insertedKnifeCount >= 2) {
        prompt = '双刀已插入 · 等待球落到高位刀';
      } else if (hasInsertedKnife) {
        if (player.nextSequentialSlotIndex === null) {
          prompt = '终点刀已插入 · 等待登顶落脚';
        } else if (player.fireBlockedReason === 'knifeLimit') {
          prompt = '飞刀已用尽 · 等待本次保底落脚';
        } else if (player.fireBlockedReason === 'perJumpLimit') {
          prompt = '重试命中 · 等待低位保底落脚';
        } else {
          prompt = '来不及发第二刀 · 等待保底落脚';
        }
      } else if (player.isDescending) {
        prompt = `球正在下落 · 仍可瞄准第 ${player.targetSlotIndex} 点`;
      } else {
        prompt = `先命中第 ${player.targetSlotIndex} 个保底点 · 本跳可插 2 把`;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = player.mode === 'falling' || player.knifeState === KnifeState.REJECTED
        ? COLORS.miss
        : (player.knifeState === KnifeState.INSERTED || player.isSettled
          ? COLORS.insurance
          : COLORS.text);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(prompt, width * 0.5, height - 54);

      ctx.fillStyle = COLORS.muted;
      ctx.font = '12px sans-serif';
      ctx.fillText('每跳最多 2 刀 · 每次发射都消耗额度', width * 0.5, height - 31);
    }

    if (snapshot.state === 'countdown') {
      this._drawCountdown(snapshot.countdownRemaining);
    }
  }

  _resetCamera() {
    this.cameraRace = null;
    this.cameraProgress = 0;
    this.cameraFromProgress = 0;
    this.cameraTargetProgress = 0;
    this.cameraMoveStartedMs = 0;
  }

  _updateCamera(race, targetProgress) {
    const nowMs = this.now();
    if (this.cameraRace !== race) {
      this.cameraRace = race;
      this.cameraProgress = targetProgress;
      this.cameraFromProgress = targetProgress;
      this.cameraTargetProgress = targetProgress;
      this.cameraMoveStartedMs = nowMs;
      return this.cameraProgress;
    }

    this._sampleCamera(nowMs);

    if (Math.abs(targetProgress - this.cameraTargetProgress) > 0.001) {
      this.cameraFromProgress = this.cameraProgress;
      this.cameraTargetProgress = targetProgress;
      this.cameraMoveStartedMs = nowMs;
    }

    this._sampleCamera(nowMs);
    return this.cameraProgress;
  }

  _sampleCamera(nowMs) {
    const durationMs = DISPLAY.cameraMoveSeconds * 1000;
    const ratio = durationMs > 0
      ? (nowMs - this.cameraMoveStartedMs) / durationMs
      : 1;
    this.cameraProgress = lerp(
      this.cameraFromProgress,
      this.cameraTargetProgress,
      smoothstep(ratio),
    );
  }

  _drawHeader(snapshot, y) {
    const { ctx, width } = this;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(snapshot.level.name, width * 0.5, y + 9);

    ctx.font = '13px sans-serif';
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${snapshot.elapsedSeconds.toFixed(1)}s`, width * 0.5, y + 33);

    const playerKnifeRatio = snapshot.player.knifeLimit > 0
      ? snapshot.player.knivesRemaining / snapshot.player.knifeLimit
      : 0;
    const aiKnifeRatio = snapshot.ai.knifeLimit > 0
      ? snapshot.ai.knivesRemaining / snapshot.ai.knifeLimit
      : 0;
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = playerKnifeRatio <= 0
      ? COLORS.miss
      : (playerKnifeRatio <= 0.2 ? COLORS.perfect : COLORS.playerSoft);
    ctx.fillText(
      `飞刀 ${snapshot.player.knivesRemaining}/${snapshot.player.knifeLimit}`,
      18,
      y + 33,
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = aiKnifeRatio <= 0
      ? COLORS.miss
      : (aiKnifeRatio <= 0.2 ? COLORS.perfect : COLORS.aiSoft);
    ctx.fillText(
      `AI刀 ${snapshot.ai.knivesRemaining}/${snapshot.ai.knifeLimit}`,
      width - 18,
      y + 33,
    );

    const sideMargin = 18;
    const gap = 54;
    const barWidth = (width - (sideMargin * 2) - gap) * 0.5;
    const barY = y + 54;
    this._drawProgressBar(
      sideMargin,
      barY,
      barWidth,
      snapshot.player.progress / snapshot.level.towerHeight,
      COLORS.player,
      `你 ${Math.round((snapshot.player.progress / snapshot.level.towerHeight) * 100)}%`,
    );
    this._drawProgressBar(
      sideMargin + barWidth + gap,
      barY,
      barWidth,
      snapshot.ai.progress / snapshot.level.towerHeight,
      COLORS.ai,
      `AI ${Math.round((snapshot.ai.progress / snapshot.level.towerHeight) * 100)}%`,
    );
  }

  _drawProgressBar(x, y, width, ratio, color, label) {
    const { ctx } = this;
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(label, x + (width * 0.5), y - 8);

    roundedRectPath(ctx, x, y, width, 8, 4);
    ctx.fillStyle = '#111827';
    ctx.fill();

    const fillWidth = Math.max(0, width * clamp(ratio, 0, 1));
    if (fillWidth > 0) {
      roundedRectPath(ctx, x, y, fillWidth, 8, 4);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  _drawTower(level, x, width, progressToY) {
    const { ctx } = this;
    const topY = progressToY(level.towerHeight);
    const bottomY = progressToY(0);
    const height = bottomY - topY;
    ctx.fillStyle = COLORS.tower;
    ctx.fillRect(x, topY, width, height);

    ctx.save();
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = COLORS.towerDark;
    const brickWorldHeight = 3;
    const brickRows = Math.ceil(level.towerHeight / brickWorldHeight);
    for (let row = 0; row < brickRows; row += 1) {
      const lowerProgress = row * brickWorldHeight;
      const upperProgress = Math.min(level.towerHeight, lowerProgress + brickWorldHeight);
      const brickY = progressToY(upperProgress);
      const brickHeight = Math.max(8, progressToY(lowerProgress) - brickY - 2);
      const offset = row % 2 === 0 ? 0 : width * 0.22;
      ctx.fillRect(x + offset, brickY, width * 0.48, brickHeight);
    }
    ctx.restore();

    [0.25, 0.5, 0.75].forEach((fraction) => {
      const markerY = progressToY(level.towerHeight * fraction);
      ctx.strokeStyle = '#7c8595';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, markerY);
      ctx.lineTo(x + width, markerY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#4e596b';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(`${Math.round(fraction * 100)}%`, x + (width * 0.5), markerY - 2);
    });

    ctx.fillStyle = '#f4f5f7';
    const tile = width / 6;
    for (let column = 0; column < 6; column += 1) {
      ctx.fillStyle = column % 2 === 0 ? '#ffffff' : '#303746';
      ctx.fillRect(x + (column * tile), topY - 12, tile, 12);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`塔高 ${level.towerHeight}`, x + (width * 0.5), topY - 17);
  }

  _drawLandingSlots(options) {
    const {
      level,
      racer,
      side,
      towerX,
      towerWidth,
      progressToY,
      completedColor,
      targetColor,
      strongTarget,
    } = options;
    const { ctx } = this;
    const edgeX = side === 'left' ? towerX : towerX + towerWidth;
    const slotCount = Number.isFinite(racer.slotCount)
      ? racer.slotCount
      : Math.round(level.towerHeight / racer.slotSpacing);

    for (let slotIndex = 1; slotIndex <= slotCount; slotIndex += 1) {
      const progress = Math.min(
        level.towerHeight,
        slotIndex * racer.slotSpacing,
      );
      const y = progressToY(progress);
      const isCompleted = slotIndex <= racer.supportSlotIndex;
      const isTarget = slotIndex === racer.targetSlotIndex;
      let slotKnife = null;
      if (Array.isArray(racer.jumpKnives)) {
        racer.jumpKnives.forEach((knife) => {
          if (knife.targetSlotIndex === slotIndex) {
            slotKnife = knife;
          }
        });
      }
      const isRejectedKnife = slotKnife
        && slotKnife.state === KnifeState.REJECTED;
      const isInsertedKnife = slotKnife
        && slotKnife.state === KnifeState.INSERTED;

      if (isTarget || isRejectedKnife) {
        const activeTargetColor = isRejectedKnife
          ? COLORS.miss
          : targetColor;
        ctx.save();
        ctx.globalAlpha = strongTarget ? 1 : 0.68;
        ctx.strokeStyle = activeTargetColor;
        ctx.lineWidth = strongTarget ? 3 : 2;
        ctx.beginPath();
        ctx.arc(edgeX, y, DISPLAY.slotTargetRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = COLORS.backgroundTop;
        ctx.beginPath();
        ctx.arc(edgeX, y, DISPLAY.slotRadius + 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = activeTargetColor;
        ctx.lineWidth = 2;
        ctx.stroke();

        const rayLength = strongTarget ? 18 : 12;
        ctx.beginPath();
        ctx.moveTo(
          edgeX + (side === 'left' ? -DISPLAY.slotTargetRadius : DISPLAY.slotTargetRadius),
          y,
        );
        ctx.lineTo(
          edgeX + (side === 'left'
            ? -(DISPLAY.slotTargetRadius + rayLength)
            : DISPLAY.slotTargetRadius + rayLength),
          y,
        );
        ctx.stroke();
        ctx.restore();
      } else if (isInsertedKnife) {
        ctx.fillStyle = COLORS.insurance;
        ctx.beginPath();
        ctx.arc(edgeX, y, DISPLAY.slotRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = COLORS.text;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (isCompleted) {
        ctx.fillStyle = completedColor;
        ctx.beginPath();
        ctx.arc(edgeX, y, DISPLAY.slotRadius - 1, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = '#7c8595';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(edgeX, y, DISPLAY.slotRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  _drawRacer(options) {
    const {
      racer,
      side,
      x,
      towerX,
      towerWidth,
      progressToY,
      color,
      softColor,
      label,
      radius,
    } = options;
    const { ctx } = this;

    const currentY = progressToY(racer.progress);
    const ballBottomProgress = Number.isFinite(racer.ballBottomProgress)
      ? racer.ballBottomProgress
      : racer.visualProgress;
    const ballBottomY = progressToY(ballBottomProgress);
    const visualY = ballBottomY - radius;
    const insuranceY = progressToY(racer.insuranceProgress);

    if (racer.supportKnifeVisible !== false) {
      this._drawKnife(side, towerX, towerWidth, currentY, color, 1);
    }
    if (Math.abs(racer.insuranceProgress - racer.progress) > 0.01) {
      this._drawKnife(side, towerX, towerWidth, insuranceY, COLORS.insurance, 1);
    }

    const rawJumpKnives = Array.isArray(racer.jumpKnives)
      ? racer.jumpKnives
      : (racer.pendingKnifeProgress !== null
        ? [{
          progress: racer.pendingKnifeProgress,
          state: racer.knifeState,
          flightRatio: racer.knifeFlightRatio,
        }]
        : []);
    const latestKnifeByTarget = new Map();
    rawJumpKnives.forEach((knife) => {
      latestKnifeByTarget.set(knife.targetSlotIndex, knife);
    });
    const jumpKnives = Array.from(latestKnifeByTarget.values());
    jumpKnives.forEach((knife) => {
      const pendingY = progressToY(knife.progress);
      const knifeColor = knife.state === KnifeState.REJECTED
        ? COLORS.miss
        : (knife.state === KnifeState.INSERTED
          ? COLORS.insurance
          : COLORS.good);
      this._drawKnife(
        side,
        towerX,
        towerWidth,
        pendingY,
        knifeColor,
        knife.flightRatio,
      );
    });

    ctx.beginPath();
    ctx.arc(x, visualY, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = softColor;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    const highlightOffset = radius * 0.3;
    const highlightRadius = Math.max(3, radius * 0.22);
    ctx.arc(
      x - highlightOffset,
      visualY - highlightOffset,
      highlightRadius,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fill();

    this._drawTimingRing(x, visualY, racer, color, radius + 6);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = softColor;
    ctx.font = 'bold 12px sans-serif';
    const labelY = Math.min(currentY, visualY) - radius - 11;
    ctx.fillText(label, x, labelY);

    if (racer.feedbackGrade) {
      ctx.fillStyle = gradeColor(racer.feedbackGrade);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(GRADE_LABELS[racer.feedbackGrade], x, labelY - 20);
    }

    if (racer.streak >= 2) {
      ctx.textBaseline = 'top';
      ctx.fillStyle = COLORS.text;
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(`${racer.streak} 连击`, x, visualY + radius + 7);
    }
  }

  _drawKnife(side, towerX, towerWidth, y, color, flightRatio) {
    const { ctx } = this;
    const ratio = clamp(flightRatio, 0, 1);
    const towerEdge = side === 'left' ? towerX : towerX + towerWidth;
    const outerEnd = side === 'left'
      ? towerEdge - DISPLAY.knifeLength
      : towerEdge + DISPLAY.knifeLength;
    const start = side === 'left' ? outerEnd - 24 : outerEnd + 24;
    const tip = lerp(start, towerEdge, ratio);
    const handle = lerp(start, outerEnd, ratio);

    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(handle, y);
    ctx.lineTo(tip, y);
    ctx.stroke();

    ctx.fillStyle = '#2f3542';
    ctx.beginPath();
    ctx.arc(handle, y, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawTimingRing(x, y, racer, fallbackColor, radius) {
    const { ctx } = this;
    let color = fallbackColor;
    if (racer.mode === 'falling' || racer.knifeState === KnifeState.REJECTED) {
      color = COLORS.miss;
    } else if (racer.knifeState === KnifeState.FLYING) {
      color = COLORS.good;
    } else if (racer.knifeState === KnifeState.INSERTED || racer.isSettled) {
      color = COLORS.insurance;
    } else if (racer.feedbackGrade) {
      color = gradeColor(racer.feedbackGrade);
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(
      x,
      y,
      radius,
      -Math.PI * 0.5,
      (-Math.PI * 0.5) + (Math.PI * 2 * clamp(racer.cycleRatio, 0, 1)),
    );
    ctx.stroke();
  }

  _drawCountdown(remaining) {
    const { ctx, width, height } = this;
    ctx.fillStyle = 'rgba(8, 12, 24, 0.54)';
    ctx.fillRect(0, 0, width, height);
    const value = Math.max(1, Math.ceil(remaining));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 72px sans-serif';
    ctx.fillText(String(value), width * 0.5, height * 0.48);
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = COLORS.perfect;
    ctx.fillText('让刀抵达时球已越过发光点 · 点击发刀', width * 0.5, (height * 0.48) + 60);
  }

  _drawResult(race) {
    const snapshot = race.snapshot();
    const result = snapshot.result;
    if (!result) {
      return;
    }

    const { ctx, width, height } = this;
    ctx.fillStyle = COLORS.overlay;
    ctx.fillRect(0, 0, width, height);

    const panelWidth = Math.min(width - 42, 360);
    const panelHeight = Math.min(430, height - this.safeTop - 54);
    const panelX = (width - panelWidth) * 0.5;
    const panelY = this.safeTop + ((height - this.safeTop - panelHeight) * 0.5);

    roundedRectPath(ctx, panelX, panelY, panelWidth, panelHeight, 18);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
    ctx.strokeStyle = result.winner === 'player' ? COLORS.player : COLORS.ai;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = result.winner === 'player' ? COLORS.perfect : COLORS.miss;
    ctx.font = 'bold 32px sans-serif';
    let resultTitle;
    if (result.reason === 'timeout') {
      resultTitle = result.winner === 'player' ? '时间到 · 你领先' : '时间到 · AI 领先';
    } else if (result.reason === 'outOfKnives') {
      if (result.playerOutOfKnives && result.aiOutOfKnives) {
        resultTitle = '双方飞刀用尽 · 按进度判定';
      } else if (result.playerOutOfKnives) {
        resultTitle = '飞刀已用尽';
      } else {
        resultTitle = 'AI 飞刀已用尽！';
      }
    } else {
      resultTitle = result.winner === 'player' ? '登顶成功！' : 'AI 先登顶';
    }
    ctx.fillText(resultTitle, width * 0.5, panelY + 48);

    const stats = result.playerStats;
    const perfectRate = percent(stats.perfect, stats.successfulLandings);
    const missRate = percent(stats.miss, stats.totalJudgements);

    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`用时 ${result.elapsedSeconds.toFixed(2)} 秒`, width * 0.5, panelY + 92);

    ctx.fillStyle = COLORS.muted;
    ctx.font = '14px sans-serif';
    const rows = [
      `飞刀 ${result.playerKnivesUsed}/${result.playerKnifeLimit}  ·  命中 ${stats.successfulInserts} 把`,
      `落脚 ${stats.successfulLandings} 次  ·  失误 ${stats.miss} 次`,
      `稳妥 ${stats.safe}  良好 ${stats.good}  完美 ${stats.perfect}`,
      `完美率 ${perfectRate}%  ·  失误率 ${missRate}%`,
    ];
    rows.forEach((text, index) => {
      ctx.fillText(text, width * 0.5, panelY + 132 + (index * 28));
    });

    const buttonWidth = panelWidth - 44;
    const buttonHeight = 54;
    const buttonX = panelX + 22;
    const retryY = panelY + panelHeight - 132;
    this._drawSolidButton(buttonX, retryY, buttonWidth, buttonHeight, '再来一次', COLORS.player);
    this.hitTargets.push({
      x: buttonX,
      y: retryY,
      width: buttonWidth,
      height: buttonHeight,
      action: { type: 'retry' },
    });

    const menuY = retryY + 66;
    this._drawSolidButton(buttonX, menuY, buttonWidth, 44, '返回关卡选择', COLORS.panelBorder);
    this.hitTargets.push({
      x: buttonX,
      y: menuY,
      width: buttonWidth,
      height: 44,
      action: { type: 'menu' },
    });
  }

  _drawSolidButton(x, y, width, height, text, color) {
    const { ctx } = this;
    roundedRectPath(ctx, x, y, width, height, 12);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(text, x + (width * 0.5), y + (height * 0.5));
  }
}

module.exports = Renderer;
module.exports.DISPLAY = DISPLAY;
module.exports.createProgressProjection = createProgressProjection;
