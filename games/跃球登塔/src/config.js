'use strict';

const Grade = Object.freeze({
  SAFE: 'safe',
  GOOD: 'good',
  PERFECT: 'perfect',
  MISS: 'miss',
});

const GRADE_LABELS = Object.freeze({
  [Grade.SAFE]: '稳妥',
  [Grade.GOOD]: '良好',
  [Grade.PERFECT]: '完美',
  [Grade.MISS]: '失误',
});

const PROTOTYPE_RULES = Object.freeze({
  countdownSeconds: 3,
  maxRaceSeconds: 60,
  recoverySeconds: 0.7,
  insuranceLookback: 2,
  checkpointFractions: Object.freeze([0, 0.25, 0.5, 0.75]),
  ballWorldRadius: 1,
  jumpPeakHeight: 5.5,
  knifeFlightSeconds: 0.08,
  slotSpacing: 2,
  maxKnivesPerJump: 2,
  slotMinimumClearance: 0.3,
  slotGoodClearance: 1.1,
  slotPerfectClearance: 1.42,
  settleRatioByGrade: Object.freeze({
    [Grade.SAFE]: 1,
    [Grade.GOOD]: 0.5,
    [Grade.PERFECT]: 0,
  }),
});

function tapRatioForClearance(riseSeconds, clearance, slotSteps = 2) {
  const targetOffset = (PROTOTYPE_RULES.slotSpacing * slotSteps) + clearance;
  const peakError = Math.max(
    0,
    PROTOTYPE_RULES.jumpPeakHeight - targetOffset,
  );
  const arrivalRiseRatio = 1 - Math.sqrt(
    peakError / PROTOTYPE_RULES.jumpPeakHeight,
  );
  const tapTime = (riseSeconds * arrivalRiseRatio)
    - PROTOTYPE_RULES.knifeFlightSeconds;
  return Math.max(0, Math.min(1, tapTime / riseSeconds));
}

const AI_TARGET_CLEARANCE = Object.freeze({
  [Grade.SAFE]: 0.7,
  [Grade.GOOD]: 1.26,
  [Grade.PERFECT]: 1.48,
});

const AI_SETUP_CLEARANCE = 0.7;
const AI_MISS_EARLY_SECONDS = 0.05;

function createAiTapRatio(riseSeconds) {
  return Object.freeze({
    [Grade.SAFE]: tapRatioForClearance(
      riseSeconds,
      AI_TARGET_CLEARANCE[Grade.SAFE],
    ),
    [Grade.GOOD]: tapRatioForClearance(
      riseSeconds,
      AI_TARGET_CLEARANCE[Grade.GOOD],
    ),
    [Grade.PERFECT]: tapRatioForClearance(
      riseSeconds,
      AI_TARGET_CLEARANCE[Grade.PERFECT],
    ),
  });
}

function createAiSetupTapRatio(riseSeconds) {
  return tapRatioForClearance(riseSeconds, AI_SETUP_CLEARANCE, 1);
}

function createAiMissTapRatio(riseSeconds) {
  const firstSlotBoundaryRatio = tapRatioForClearance(
    riseSeconds,
    PROTOTYPE_RULES.slotMinimumClearance,
    1,
  );
  return Math.max(
    0,
    firstSlotBoundaryRatio - (AI_MISS_EARLY_SECONDS / riseSeconds),
  );
}

const LEVELS = Object.freeze([
  Object.freeze({
    id: 'tutorial',
    name: '教学关',
    subtitle: '先插保底刀，再冲高位点',
    towerHeight: 60,
    knifeLimit: 36,
    bounceSeconds: 1.4,
    riseSeconds: 1.2,
    aiSetupTapRatio: createAiSetupTapRatio(1.2),
    aiMissTapRatio: createAiMissTapRatio(1.2),
    aiTapRatio: createAiTapRatio(1.2),
    aiSequence: Object.freeze([
      Grade.SAFE, Grade.GOOD, Grade.GOOD, Grade.MISS,
      Grade.SAFE, Grade.GOOD, Grade.GOOD, Grade.SAFE,
      Grade.GOOD, Grade.GOOD, Grade.SAFE, Grade.GOOD,
      Grade.GOOD, Grade.GOOD, Grade.SAFE, Grade.GOOD,
      Grade.GOOD, Grade.GOOD, Grade.SAFE, Grade.GOOD,
    ]),
  }),
  Object.freeze({
    id: 'standard',
    name: '标准竞速关',
    subtitle: '双刀节奏 · 越准回弹越快',
    towerHeight: 84,
    knifeLimit: 50,
    bounceSeconds: 1.25,
    riseSeconds: 1,
    aiSetupTapRatio: createAiSetupTapRatio(1),
    aiMissTapRatio: createAiMissTapRatio(1),
    aiTapRatio: createAiTapRatio(1),
    aiSequence: Object.freeze([
      Grade.GOOD, Grade.SAFE, Grade.GOOD, Grade.SAFE, Grade.PERFECT,
      Grade.SAFE, Grade.GOOD, Grade.SAFE, Grade.GOOD, Grade.SAFE,
      Grade.GOOD, Grade.PERFECT, Grade.SAFE, Grade.GOOD, Grade.SAFE,
      Grade.GOOD, Grade.SAFE, Grade.GOOD, Grade.SAFE, Grade.SAFE,
      Grade.GOOD,
    ]),
  }),
]);

function getLevelById(id) {
  return LEVELS.find((level) => level.id === id) || LEVELS[0];
}

module.exports = {
  Grade,
  GRADE_LABELS,
  PROTOTYPE_RULES,
  AI_TARGET_CLEARANCE,
  AI_SETUP_CLEARANCE,
  AI_MISS_EARLY_SECONDS,
  LEVELS,
  getLevelById,
  tapRatioForClearance,
};
