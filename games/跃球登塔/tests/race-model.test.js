'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  Grade,
  LEVELS,
  PROTOTYPE_RULES,
  tapRatioForClearance,
} = require('../src/config');
const {
  KnifeState,
  RacerMode,
  RacerModel,
  RaceModel,
  classifyClearance,
  jumpOffsetAt,
  landingElapsedForGain,
} = require('../src/race-model');

const tutorial = LEVELS.find((level) => level.id === 'tutorial');
const standard = LEVELS.find((level) => level.id === 'standard');

function approx(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

function advanceToNextAttempt(racer) {
  const startAttempt = racer.attemptIndex;
  let guard = 0;
  while (
    racer.mode !== RacerMode.FINISHED
    && racer.attemptIndex === startAttempt
  ) {
    const untilEvent = racer.timeUntilNextEvent();
    assert.ok(Number.isFinite(untilEvent));
    racer.update(Math.max(untilEvent, 1e-8));
    guard += 1;
    assert.ok(guard < 16, '一次弹跳应在有限事件内完成');
  }
}

function insertFirstKnife(racer) {
  const tapAt = racer.level.riseSeconds * racer.level.aiSetupTapRatio;
  racer.update(Math.max(0, tapAt - racer.jumpElapsed));
  const tapResult = racer.tap();
  racer.update(racer.rules.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.INSERTED);
  return tapResult;
}

function insertSecondKnife(racer, grade) {
  const tapAt = racer.level.riseSeconds * racer.level.aiTapRatio[grade];
  racer.update(Math.max(0, tapAt - racer.jumpElapsed));
  const tapResult = racer.tap();
  racer.update(racer.rules.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.INSERTED);
  return tapResult;
}

function completeDoubleJump(racer, grade) {
  insertFirstKnife(racer);
  insertSecondKnife(racer, grade);
  advanceToNextAttempt(racer);
}

function runRace(level, playerGrade = null, maxSeconds = 65) {
  const race = new RaceModel(level, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });
  const step = 0.001;

  while (race.state !== 'finished' && race.elapsedSeconds < maxSeconds) {
    const player = race.player;
    if (
      playerGrade !== null
      && player.mode === RacerMode.JUMPING
      && !player.settled
      && !player.activeKnife
      && player.jumpKnifeCount < PROTOTYPE_RULES.maxKnivesPerJump
    ) {
      const tapRatio = player.jumpKnifeCount === 0
        ? level.aiSetupTapRatio
        : level.aiTapRatio[playerGrade];
      if (player.jumpElapsed + 1e-9 >= level.riseSeconds * tapRatio) {
        race.tapPlayer();
      }
    }
    race.update(step);
  }

  return race;
}

test('V4 使用 2 单位密集顺序槽、每跳两刀和独立关卡额度', () => {
  assert.equal(PROTOTYPE_RULES.slotSpacing, 2);
  assert.equal(PROTOTYPE_RULES.maxKnivesPerJump, 2);
  assert.equal(PROTOTYPE_RULES.knifeFlightSeconds, 0.08);
  assert.equal(tutorial.towerHeight / PROTOTYPE_RULES.slotSpacing, 30);
  assert.equal(standard.towerHeight / PROTOTYPE_RULES.slotSpacing, 42);
  assert.equal(tutorial.knifeLimit, 36);
  assert.equal(standard.knifeLimit, 50);
});

test('AI 第一刀瞄准低位槽，第二刀沿用 V3 高位品质时机', () => {
  approx(tutorial.aiSetupTapRatio, 0.2198272653206576);
  approx(standard.aiSetupTapRatio, 0.2064939319873243);
  approx(tutorial.aiTapRatio[Grade.GOOD], 0.7244401461864959);
  approx(standard.aiTapRatio[Grade.PERFECT], 0.8596977310844479);
  approx(
    tapRatioForClearance(1, 1.26, 2),
    standard.aiTapRatio[Grade.GOOD],
  );
  assert.ok(tutorial.aiMissTapRatio < tutorial.aiSetupTapRatio);
});

test('球底轨迹不受本跳已插入的刀影响', () => {
  approx(jumpOffsetAt(standard, PROTOTYPE_RULES, 0), 0);
  approx(
    jumpOffsetAt(standard, PROTOTYPE_RULES, standard.riseSeconds),
    PROTOTYPE_RULES.jumpPeakHeight,
  );
  approx(jumpOffsetAt(
    standard,
    PROTOTYPE_RULES,
    standard.bounceSeconds,
  ), 0);

  const untouched = new RacerModel(standard);
  const fired = new RacerModel(standard);
  untouched.update(standard.riseSeconds * standard.aiSetupTapRatio);
  fired.update(standard.riseSeconds * standard.aiSetupTapRatio);
  fired.tap();
  untouched.update(0.1);
  fired.update(0.1);
  approx(fired.getBallBottomProgress(), untouched.getBallBottomProgress());
});

test('第一刀命中高度 2 后立即点亮高度 4，但确认进度保持不变', () => {
  const racer = new RacerModel(standard);
  assert.equal(racer.targetSlotIndex, 1);
  assert.equal(racer.targetSlotProgress, 2);

  const firstTap = insertFirstKnife(racer);
  const snapshot = racer.snapshot();
  assert.equal(firstTap.knifeProgress, 2);
  assert.equal(snapshot.progress, 0);
  assert.equal(snapshot.supportSlotIndex, 0);
  assert.equal(snapshot.securedSlotIndex, 1);
  assert.equal(snapshot.targetSlotIndex, 2);
  assert.equal(snapshot.targetSlotProgress, 4);
  assert.equal(snapshot.jumpKnives.length, 1);
  assert.equal(snapshot.jumpKnives[0].state, KnifeState.INSERTED);
  assert.equal(snapshot.canFireKnife, true);
});

test('一次弹跳可依次插入两把刀，第三次点击被单跳上限阻止', () => {
  const racer = new RacerModel(standard);
  insertFirstKnife(racer);
  const secondTap = insertSecondKnife(racer, Grade.GOOD);
  const snapshot = racer.snapshot();

  assert.equal(secondTap.knifeProgress, 4);
  assert.equal(secondTap.knifeNumber, 2);
  assert.equal(snapshot.progress, 0);
  assert.equal(snapshot.jumpKnives.length, 2);
  assert.deepEqual(
    snapshot.jumpKnives.map((knife) => knife.progress),
    [2, 4],
  );
  assert.equal(snapshot.targetSlotIndex, null);
  assert.equal(snapshot.fireBlockedReason, 'perJumpLimit');
  assert.equal(racer.tap(), null);
  assert.equal(racer.knivesUsed, 2);

  advanceToNextAttempt(racer);
  assert.equal(racer.progress, 4);
  assert.equal(racer.supportSlotIndex, 2);
  assert.equal(racer.stats.successfulInserts, 2);
  assert.equal(racer.stats.successfulLandings, 1);
  assert.equal(racer.feedbackGrade, Grade.GOOD);
});

test('第二刀空间失误时保留第一刀，球真实落到低位保底点', () => {
  const racer = new RacerModel(standard);
  insertFirstKnife(racer);
  const firstLandingAt = racer.bestInsertedKnife.landingAt;

  racer.update(1.04 - racer.jumpElapsed);
  assert.ok(racer.tap());
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.REJECTED);
  assert.equal(racer.feedbackReason, 'tooLate');
  assert.equal(racer.bestInsertedKnife.progress, 2);

  racer.update(firstLandingAt - racer.jumpElapsed);
  assert.equal(racer.progress, 2);
  assert.equal(racer.stats.miss, 1);
  assert.equal(racer.stats.safe, 1);
  assert.equal(racer.stats.successfulLandings, 1);
});

test('第一刀过早失败后可用本跳第二次发射重试同一顺序槽', () => {
  const racer = new RacerModel(standard);
  racer.tap();
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.REJECTED);
  assert.equal(racer.targetSlotIndex, 1);
  assert.equal(racer.canThrowKnife, true);

  racer.update(
    (standard.riseSeconds * standard.aiSetupTapRatio) - racer.jumpElapsed,
  );
  const retry = racer.tap();
  assert.equal(retry.targetSlotIndex, 1);
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.INSERTED);
  assert.equal(racer.jumpKnifeCount, 2);
  advanceToNextAttempt(racer);
  assert.equal(racer.progress, 2);
  assert.equal(racer.stats.miss, 1);
  assert.equal(racer.stats.safe, 1);
});

test('飞刀飞行中的重复点击不消耗单跳次数与局内额度', () => {
  const racer = new RacerModel(standard);
  racer.update(standard.riseSeconds * standard.aiSetupTapRatio);
  assert.ok(racer.tap());
  assert.equal(racer.tap(), null);
  assert.equal(racer.lastTapBlockReason, 'busy');
  assert.equal(racer.jumpKnifeCount, 1);
  assert.equal(racer.knivesUsed, 1);
  assert.equal(racer.stats.taps, 1);
});

test('每次被接受的发射都扣一把，命中与失误采用同一消耗规则', () => {
  const racer = new RacerModel(tutorial);
  assert.equal(racer.knivesRemaining, 36);
  racer.tap();
  assert.equal(racer.knivesRemaining, 35);
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.REJECTED);
  racer.update(
    (tutorial.riseSeconds * tutorial.aiSetupTapRatio) - racer.jumpElapsed,
  );
  racer.tap();
  assert.equal(racer.knivesRemaining, 34);
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.INSERTED);
});

test('第二刀品质由抵达时空间净空生成，落脚前不显示结算品质', () => {
  assert.equal(classifyClearance(PROTOTYPE_RULES, 0.299999), Grade.MISS);
  assert.equal(classifyClearance(PROTOTYPE_RULES, 0.3), Grade.SAFE);
  assert.equal(classifyClearance(PROTOTYPE_RULES, 1.1), Grade.GOOD);
  assert.equal(classifyClearance(PROTOTYPE_RULES, 1.42), Grade.PERFECT);

  [Grade.SAFE, Grade.GOOD, Grade.PERFECT].forEach((intent) => {
    const racer = new RacerModel(standard);
    insertFirstKnife(racer);
    insertSecondKnife(racer, intent);
    assert.equal(racer.latestKnife.grade, intent);
    assert.equal(racer.pendingGrade, null);
    assert.equal(racer.stats.totalJudgements, 0);
    advanceToNextAttempt(racer);
    assert.equal(racer.feedbackGrade, intent);
    assert.equal(racer.progress, 4);
  });
});

test('第二刀必须在低位保底刀落脚前抵达', () => {
  const racer = new RacerModel(standard);
  insertFirstKnife(racer);
  const landingAt = racer.bestInsertedKnife.landingAt;
  racer.update(
    landingAt - PROTOTYPE_RULES.knifeFlightSeconds - racer.jumpElapsed,
  );
  assert.equal(racer.canThrowKnife, false);
  assert.equal(racer.tapBlockedReason, 'landingImminent');
  assert.equal(racer.tap(), null);
  assert.equal(racer.knivesUsed, 1);
});

test('两刀跨过抵达、落脚和回弹的大步更新与细步结果一致', () => {
  function simulate(stepSeconds) {
    const racer = new RacerModel(standard);
    const firstTapAt = standard.riseSeconds * standard.aiSetupTapRatio;
    const secondTapAt = standard.riseSeconds * standard.aiTapRatio[Grade.GOOD];
    let elapsed = 0;
    let firstFired = false;
    let secondFired = false;
    while (elapsed < standard.bounceSeconds - 1e-9) {
      if (!firstFired && elapsed + 1e-9 >= firstTapAt) {
        racer.tap();
        firstFired = true;
      }
      if (
        firstFired
        && !secondFired
        && !racer.activeKnife
        && racer.bestInsertedKnife
        && elapsed + 1e-9 >= secondTapAt
      ) {
        racer.tap();
        secondFired = true;
      }
      const step = Math.min(stepSeconds, standard.bounceSeconds - elapsed);
      racer.update(step);
      elapsed += step;
    }
    return racer;
  }

  const coarse = simulate(0.001);
  const fine = simulate(0.00025);
  approx(coarse.progress, fine.progress);
  assert.deepEqual(coarse.landingHistory, fine.landingHistory);
  assert.deepEqual(coarse.stats, fine.stats);
  assert.equal(coarse.attemptIndex, fine.attemptIndex);
});

test('落到两个密集槽时历史逐槽记录，保险刀只回退两个槽', () => {
  const racer = new RacerModel(standard);
  completeDoubleJump(racer, Grade.SAFE);
  completeDoubleJump(racer, Grade.SAFE);
  completeDoubleJump(racer, Grade.SAFE);

  assert.equal(racer.progress, 12);
  assert.deepEqual(racer.landingHistory, [0, 2, 4, 6, 8, 10, 12]);
  assert.equal(racer.insuranceProgress, 8);

  racer.update(standard.bounceSeconds);
  assert.equal(racer.mode, RacerMode.FALLING);
  assert.equal(racer.fallTargetProgress, 8);
  racer.update(PROTOTYPE_RULES.recoverySeconds);
  assert.equal(racer.progress, 8);
  assert.equal(racer.supportSlotIndex, 4);
});

test('25%、50%、75% 阶段保险线向上映射到密集槽', () => {
  const standardRacer = new RacerModel(standard);
  const tutorialRacer = new RacerModel(tutorial);

  [[22, 22], [42, 42], [64, 64]].forEach(([progress, expected]) => {
    standardRacer.progress = progress;
    standardRacer.supportSlotIndex = progress / 2;
    standardRacer.landingHistory = [0, progress - 2, progress];
    standardRacer._refreshInsuranceProgress();
    assert.equal(standardRacer.insuranceProgress, expected);
  });
  [[16, 16], [30, 30], [46, 46]].forEach(([progress, expected]) => {
    tutorialRacer.progress = progress;
    tutorialRacer.supportSlotIndex = progress / 2;
    tutorialRacer.landingHistory = [0, progress - 2, progress];
    tutorialRacer._refreshInsuranceProgress();
    assert.equal(tutorialRacer.insuranceProgress, expected);
  });
});

test('只剩一个槽时只生成一处目标，命中后正常登顶', () => {
  const racer = new RacerModel(standard);
  racer.progress = 82;
  racer.supportSlotIndex = 41;
  racer.jumpOriginProgress = 82;
  racer.jumpOriginSlotIndex = 41;
  racer.insuranceProgress = 64;
  racer.landingHistory = [64, 80, 82];

  assert.equal(racer.targetSlotProgress, 84);
  insertFirstKnife(racer);
  assert.equal(racer.targetSlotIndex, null);
  assert.equal(racer.tap(), null);
  racer.update(racer.bestInsertedKnife.landingAt - racer.jumpElapsed);
  assert.equal(racer.mode, RacerMode.FINISHED);
  assert.equal(racer.progress, 84);
});

test('刀数不足以完赛时仍可继续，实际用完并稳定落脚后才判负', () => {
  const limitedLevel = {
    ...standard,
    towerHeight: 6,
    knifeLimit: 3,
    aiSequence: [Grade.GOOD, Grade.GOOD],
  };
  const racer = new RacerModel(limitedLevel);
  insertFirstKnife(racer);
  const firstLandingAt = racer.bestInsertedKnife.landingAt;
  racer.update(1.04 - racer.jumpElapsed);
  racer.tap();
  assert.equal(racer.knivesRemaining, 1);
  racer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(racer.latestKnife.state, KnifeState.REJECTED);
  racer.update(firstLandingAt - racer.jumpElapsed);

  assert.equal(racer.progress, 2);
  assert.equal(racer.requiredKnives, 2);
  assert.equal(racer.knivesRemaining, 1);
  assert.equal(racer.canStillFinish, false);
  assert.equal(racer.isMathematicallyOut, true);
  assert.equal(racer.canDeclareOutOfKnives, false);

  advanceToNextAttempt(racer);
  insertFirstKnife(racer);
  assert.equal(racer.knivesRemaining, 0);
  assert.equal(racer.canDeclareOutOfKnives, false, '最后一刀尚未落脚时不能终止');
  racer.update(racer.bestInsertedKnife.landingAt - racer.jumpElapsed);
  assert.equal(racer.progress, 4);
  assert.equal(racer.canDeclareOutOfKnives, true);

  const race = new RaceModel(limitedLevel, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });
  race.player = racer;
  race.update(0.001);
  assert.equal(race.result.reason, 'outOfKnives');
  assert.equal(race.result.winner, 'ai');
  assert.equal(race.result.playerProgress, 4);
  assert.equal(race.result.playerKnivesUsed, 3);
  assert.equal(race.result.playerOutOfKnives, true);
  assert.equal(race.result.aiOutOfKnives, false);
  assert.equal(race.player.mode, RacerMode.OUT_OF_KNIVES);
});

test('双方都已实际用尽时等待在途动作稳定，再按确认进度裁定', () => {
  const exhaustedLevel = {
    ...standard,
    towerHeight: 6,
    knifeLimit: 1,
    aiSequence: [Grade.GOOD],
  };
  const race = new RaceModel(exhaustedLevel, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });

  race.player.progress = 4;
  race.player.supportSlotIndex = 2;
  race.player.jumpOriginProgress = 4;
  race.player.jumpOriginSlotIndex = 2;
  race.player.knivesUsed = 1;
  race.ai.tap();

  race.update(0.01);
  assert.equal(race.state, 'running');
  assert.equal(race.player.mode, RacerMode.OUT_OF_KNIVES);
  assert.equal(race.ai.mode, RacerMode.JUMPING);

  race.update(3);
  assert.equal(race.result.reason, 'outOfKnives');
  assert.equal(race.result.winner, 'player');
  assert.equal(race.result.playerProgress, 4);
  assert.equal(race.result.aiProgress, 0);
  assert.equal(race.result.playerOutOfKnives, true);
  assert.equal(race.result.aiOutOfKnives, true);
});

test('最后一刀失误时等待保底落脚或掉层恢复后才允许终止', () => {
  const fallbackLevel = {
    ...standard,
    towerHeight: 6,
    knifeLimit: 2,
  };
  const fallbackRacer = new RacerModel(fallbackLevel);
  insertFirstKnife(fallbackRacer);
  const fallbackLandingAt = fallbackRacer.bestInsertedKnife.landingAt;
  fallbackRacer.update(1.04 - fallbackRacer.jumpElapsed);
  fallbackRacer.tap();
  fallbackRacer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(fallbackRacer.knivesRemaining, 0);
  assert.equal(fallbackRacer.latestKnife.state, KnifeState.REJECTED);
  assert.equal(fallbackRacer.canDeclareOutOfKnives, false);
  fallbackRacer.update(fallbackLandingAt - fallbackRacer.jumpElapsed);
  assert.equal(fallbackRacer.progress, 2);
  assert.equal(fallbackRacer.canDeclareOutOfKnives, true);

  const fallLevel = {
    ...standard,
    towerHeight: 6,
    knifeLimit: 1,
  };
  const fallRacer = new RacerModel(fallLevel);
  fallRacer.tap();
  fallRacer.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(fallRacer.knivesRemaining, 0);
  assert.equal(fallRacer.latestKnife.state, KnifeState.REJECTED);
  assert.equal(fallRacer.canDeclareOutOfKnives, false);
  fallRacer.update(fallLevel.bounceSeconds - fallRacer.jumpElapsed);
  assert.equal(fallRacer.mode, RacerMode.FALLING);
  assert.equal(fallRacer.canDeclareOutOfKnives, false);
  fallRacer.update(PROTOTYPE_RULES.recoverySeconds);
  assert.equal(fallRacer.mode, RacerMode.JUMPING);
  assert.equal(fallRacer.canDeclareOutOfKnives, true);
});

test('最后一把刀恰好命中塔顶时登顶优先于库存耗尽判负', () => {
  const tinyLevel = {
    ...standard,
    towerHeight: 4,
    knifeLimit: 2,
    aiSequence: [Grade.SAFE],
  };
  const race = new RaceModel(tinyLevel, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });

  race.update(tinyLevel.riseSeconds * tinyLevel.aiSetupTapRatio);
  race.tapPlayer();
  race.update(PROTOTYPE_RULES.knifeFlightSeconds);
  race.update(
    (tinyLevel.riseSeconds * tinyLevel.aiTapRatio[Grade.GOOD])
      - race.player.jumpElapsed,
  );
  race.tapPlayer();
  assert.equal(race.player.knivesRemaining, 0);
  race.update(2);

  assert.equal(race.result.reason, 'finish');
  assert.equal(race.result.winner, 'player');
  assert.equal(race.result.playerProgress, 4);
});

test('AI 与玩家共用刀数规则，教学失误也会实际发刀并扣额度', () => {
  const tutorialAI = new RacerModel(tutorial, { isAI: true });
  tutorialAI.update(60);
  assert.equal(tutorialAI.mode, RacerMode.FINISHED);
  assert.equal(tutorialAI.knivesUsed, 33);
  assert.equal(tutorialAI.stats.successfulInserts, 32);
  assert.equal(tutorialAI.stats.miss, 1);

  const standardAI = new RacerModel(standard, { isAI: true });
  standardAI.update(60);
  assert.equal(standardAI.mode, RacerMode.FINISHED);
  assert.equal(standardAI.knivesUsed, 42);
  assert.equal(standardAI.stats.successfulInserts, 42);
  assert.equal(standardAI.stats.miss, 0);
});

test('双刀节奏保留教学易胜、标准稳妥落后而良好可胜的竞速关系', () => {
  const tutorialSafe = runRace(tutorial, Grade.SAFE);
  const standardSafe = runRace(standard, Grade.SAFE);
  const standardGood = runRace(standard, Grade.GOOD);
  const standardPerfect = runRace(standard, Grade.PERFECT);

  assert.equal(tutorialSafe.result.winner, 'player');
  approx(tutorialSafe.result.elapsedSeconds, 20.9044, 0.01);
  assert.equal(standardSafe.result.winner, 'ai');
  assert.equal(standardSafe.result.playerProgress, 80);
  assert.equal(standardGood.result.winner, 'player');
  approx(standardGood.result.elapsedSeconds, 24.9361, 0.01);
  assert.equal(standardPerfect.result.winner, 'player');
  approx(standardPerfect.result.elapsedSeconds, 23.7417, 0.01);
});

test('固定序列 AI 的校准完赛时间保持稳定', () => {
  const tutorialRace = runRace(tutorial);
  const standardRace = runRace(standard);
  approx(tutorialRace.result.elapsedSeconds, 23.9267, 0.01);
  approx(standardRace.result.elapsedSeconds, 25.4139, 0.01);
});

test('双方同刻落到塔顶时继续采用玩家优先规则', () => {
  const oneJumpLevel = {
    ...standard,
    towerHeight: 4,
    knifeLimit: 4,
    aiSequence: [Grade.GOOD],
  };
  const race = new RaceModel(oneJumpLevel, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });

  race.update(oneJumpLevel.riseSeconds * oneJumpLevel.aiSetupTapRatio);
  race.tapPlayer();
  race.update(PROTOTYPE_RULES.knifeFlightSeconds);
  race.update(
    (oneJumpLevel.riseSeconds * oneJumpLevel.aiTapRatio[Grade.GOOD])
      - race.player.jumpElapsed,
  );
  race.tapPlayer();
  race.update(2);

  assert.equal(race.result.reason, 'finish');
  assert.equal(race.result.winner, 'player');
  approx(
    race.result.elapsedSeconds,
    landingElapsedForGain(oneJumpLevel, PROTOTYPE_RULES, 4),
  );
});

test('reset 清空本跳多刀状态和整局额度', () => {
  const race = new RaceModel(tutorial, {
    rules: { ...PROTOTYPE_RULES, countdownSeconds: 0 },
  });
  race.update(tutorial.riseSeconds * tutorial.aiSetupTapRatio);
  race.tapPlayer();
  race.update(PROTOTYPE_RULES.knifeFlightSeconds);
  assert.equal(race.player.jumpKnives.length, 1);
  assert.equal(race.player.knivesUsed, 1);

  race.reset();
  const snapshot = race.player.snapshot();
  assert.equal(snapshot.progress, 0);
  assert.equal(snapshot.targetSlotProgress, 2);
  assert.equal(snapshot.jumpKnives.length, 0);
  assert.equal(snapshot.jumpKnifeCount, 0);
  assert.equal(snapshot.knivesUsed, 0);
  assert.equal(snapshot.knivesRemaining, tutorial.knifeLimit);
  assert.deepEqual(race.player.landingHistory, [0]);
});

test('超时掉层动画仍按保险槽高度参与竞速', () => {
  const rules = {
    ...PROTOTYPE_RULES,
    countdownSeconds: 0,
    maxRaceSeconds: 0.1,
  };
  const race = new RaceModel(standard, { rules });
  race.player.progress = 12;
  race.player.supportSlotIndex = 6;
  race.player.mode = RacerMode.FALLING;
  race.player.fallFromProgress = 12;
  race.player.fallTargetProgress = 8;
  race.ai.progress = 10;
  race.ai.supportSlotIndex = 5;

  assert.equal(race.player.snapshot().progress, 12);
  assert.equal(race.player.snapshot().competitiveProgress, 8);
  race.update(0.1);

  assert.equal(race.result.winner, 'ai');
  assert.equal(race.result.playerProgress, 8);
  assert.equal(race.result.aiProgress, 10);
});
