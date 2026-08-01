'use strict';

const {
  Grade,
  PROTOTYPE_RULES,
} = require('./config');

const RacerMode = Object.freeze({
  JUMPING: 'jumping',
  FALLING: 'falling',
  FINISHED: 'finished',
  OUT_OF_KNIVES: 'outOfKnives',
});

const KnifeState = Object.freeze({
  NONE: 'none',
  FLYING: 'flying',
  INSERTED: 'inserted',
  REJECTED: 'rejected',
});

const EPSILON = 1e-9;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - (2 * t));
}

function jumpOffsetAt(level, rules, elapsedSeconds) {
  const elapsed = clamp(elapsedSeconds, 0, level.bounceSeconds);
  const peak = rules.jumpPeakHeight;

  if (elapsed <= level.riseSeconds) {
    const riseRatio = clamp(elapsed / level.riseSeconds, 0, 1);
    return peak * ((2 * riseRatio) - (riseRatio * riseRatio));
  }

  const descentSeconds = Math.max(EPSILON, level.bounceSeconds - level.riseSeconds);
  const descentRatio = clamp(
    (elapsed - level.riseSeconds) / descentSeconds,
    0,
    1,
  );
  return peak * (1 - (descentRatio * descentRatio));
}

function landingElapsedForGain(level, rules, gain) {
  const normalizedGain = clamp(gain / rules.jumpPeakHeight, 0, 1);
  const descentSeconds = Math.max(EPSILON, level.bounceSeconds - level.riseSeconds);
  return level.riseSeconds
    + (descentSeconds * Math.sqrt(Math.max(0, 1 - normalizedGain)));
}

function classifyClearance(rules, clearance) {
  if (
    !Number.isFinite(clearance)
    || clearance + EPSILON < rules.slotMinimumClearance
  ) {
    return Grade.MISS;
  }
  if (clearance + EPSILON >= rules.slotPerfectClearance) {
    return Grade.PERFECT;
  }
  if (clearance + EPSILON >= rules.slotGoodClearance) {
    return Grade.GOOD;
  }
  return Grade.SAFE;
}

function createStats() {
  return {
    taps: 0,
    totalJudgements: 0,
    safe: 0,
    good: 0,
    perfect: 0,
    miss: 0,
    successfulInserts: 0,
    successfulLandings: 0,
    falls: 0,
  };
}

function createKnife() {
  return {
    state: KnifeState.NONE,
    progress: null,
    actualGain: 0,
    targetSlotIndex: null,
    firedAt: null,
    arrivesAt: null,
    landingAt: null,
    arrivalClearance: null,
    grade: null,
  };
}

function knifeFlightRatio(knife, jumpElapsed, flightSeconds) {
  if (!knife || knife.state === KnifeState.NONE) {
    return 0;
  }
  if (knife.state !== KnifeState.FLYING) {
    return 1;
  }
  return clamp(
    (jumpElapsed - knife.firedAt) / flightSeconds,
    0,
    1,
  );
}

class RacerModel {
  constructor(level, options = {}) {
    this.level = level;
    this.rules = options.rules || PROTOTYPE_RULES;
    this.isAI = Boolean(options.isAI);
    this.reset();
  }

  reset() {
    this.progress = 0;
    this.supportSlotIndex = 0;
    this.mode = RacerMode.JUMPING;
    this.jumpOriginProgress = 0;
    this.jumpOriginSlotIndex = 0;
    this.jumpElapsed = 0;
    this.cycleEndElapsed = this.level.bounceSeconds;
    this.fallElapsed = 0;
    this.fallFromProgress = 0;
    this.fallTargetProgress = 0;
    this.settled = false;
    this.pendingGrade = null;
    this.pendingGain = 0;
    this.commitElapsed = null;
    this.attemptIndex = 0;
    this.insuranceProgress = 0;
    this.landingHistory = [0];
    this.jumpKnives = [];
    this.activeKnife = null;
    this.jumpKnifeCount = 0;
    this.knivesUsed = 0;
    this.lastTapBlockReason = null;
    this.hasKnifeMissThisJump = false;
    this.feedbackGrade = null;
    this.feedbackReason = null;
    this.feedbackSeconds = 0;
    this.lastLandingGain = 0;
    this.lastArrivalClearance = null;
    this.streak = 0;
    this.stats = createStats();
  }

  get plannedAIGrade() {
    if (!this.isAI || !this.level.aiSequence.length) {
      return null;
    }
    return this.level.aiSequence[this.attemptIndex % this.level.aiSequence.length];
  }

  get slotCount() {
    return Math.round(this.level.towerHeight / this.rules.slotSpacing);
  }

  get knifeLimit() {
    return Number.isFinite(this.level.knifeLimit)
      ? this.level.knifeLimit
      : this.slotCount + 6;
  }

  get knivesRemaining() {
    return Math.max(0, this.knifeLimit - this.knivesUsed);
  }

  get hasActed() {
    return this.jumpKnifeCount > 0;
  }

  get latestKnife() {
    return this.jumpKnives.length > 0
      ? this.jumpKnives[this.jumpKnives.length - 1]
      : null;
  }

  get knife() {
    return this.latestKnife || createKnife();
  }

  get bestInsertedKnife() {
    let best = null;
    this.jumpKnives.forEach((knife) => {
      if (
        knife.state === KnifeState.INSERTED
        && (!best || knife.targetSlotIndex > best.targetSlotIndex)
      ) {
        best = knife;
      }
    });
    return best;
  }

  get securedSlotIndex() {
    const best = this.bestInsertedKnife;
    return best ? best.targetSlotIndex : this.supportSlotIndex;
  }

  get securedProgress() {
    return Math.min(
      this.level.towerHeight,
      this.securedSlotIndex * this.rules.slotSpacing,
    );
  }

  get nextSequentialSlotIndex() {
    if (this.securedSlotIndex >= this.slotCount) {
      return null;
    }
    return this.securedSlotIndex + 1;
  }

  get nextSequentialSlotProgress() {
    if (this.nextSequentialSlotIndex === null) {
      return null;
    }
    return Math.min(
      this.level.towerHeight,
      this.nextSequentialSlotIndex * this.rules.slotSpacing,
    );
  }

  get targetSlotIndex() {
    if (
      this.mode === RacerMode.FINISHED
      || this.mode === RacerMode.OUT_OF_KNIVES
    ) {
      return null;
    }
    if (this.activeKnife) {
      return this.activeKnife.targetSlotIndex;
    }
    if (
      this.settled
      || this.jumpKnifeCount >= this.rules.maxKnivesPerJump
      || this.knivesRemaining <= 0
    ) {
      return null;
    }
    const best = this.bestInsertedKnife;
    if (
      best
      && this.jumpElapsed + this.rules.knifeFlightSeconds
        >= best.landingAt - EPSILON
    ) {
      return null;
    }
    return this.nextSequentialSlotIndex;
  }

  get targetSlotProgress() {
    if (this.targetSlotIndex === null) {
      return null;
    }
    return Math.min(
      this.level.towerHeight,
      this.targetSlotIndex * this.rules.slotSpacing,
    );
  }

  get isFinalTarget() {
    return this.targetSlotIndex === this.slotCount
      || (
        this.mode === RacerMode.FALLING
        && this.supportSlotIndex === this.slotCount - 1
      );
  }

  get pendingKnifeProgress() {
    return this.latestKnife ? this.latestKnife.progress : null;
  }

  get riseRatio() {
    return clamp(this.jumpElapsed / this.level.riseSeconds, 0, 1);
  }

  get cycleRatio() {
    return clamp(this.jumpElapsed / this.level.bounceSeconds, 0, 1);
  }

  get isDescending() {
    return this.mode === RacerMode.JUMPING
      && !this.settled
      && this.jumpElapsed > this.level.riseSeconds;
  }

  get supportKnifeVisible() {
    if (
      this.mode === RacerMode.FINISHED
      || this.mode === RacerMode.OUT_OF_KNIVES
      || this.settled
    ) {
      return true;
    }
    return this.mode === RacerMode.JUMPING
      && this.jumpElapsed <= this.rules.knifeFlightSeconds;
  }

  get competitiveProgress() {
    return this.mode === RacerMode.FALLING
      ? this.fallTargetProgress
      : this.progress;
  }

  get requiredKnives() {
    return Math.max(0, this.slotCount - this.securedSlotIndex);
  }

  get canStillFinish() {
    return this.knivesRemaining >= this.requiredKnives;
  }

  get isMathematicallyOut() {
    return this.progress + EPSILON < this.level.towerHeight
      && !this.canStillFinish;
  }

  get isKnifeSupplyExhausted() {
    return this.progress + EPSILON < this.level.towerHeight
      && this.knivesRemaining <= 0;
  }

  get canDeclareOutOfKnives() {
    const atStableBoundary = this.mode === RacerMode.JUMPING
      && (this.settled || this.jumpElapsed <= EPSILON)
      && !this.activeKnife
      && this.jumpKnives.length === 0;
    return atStableBoundary
      && this.isKnifeSupplyExhausted;
  }

  get tapBlockedReason() {
    return this._getTapBlockReason();
  }

  get canThrowKnife() {
    return this.tapBlockedReason === null;
  }

  tap() {
    const blockedReason = this._getTapBlockReason();
    this.lastTapBlockReason = blockedReason;
    if (blockedReason !== null) {
      return null;
    }

    const knife = this._launchKnife(true);
    return {
      accepted: true,
      knifeProgress: knife.progress,
      targetSlotIndex: knife.targetSlotIndex,
      knifeNumber: this.jumpKnifeCount,
      knivesRemaining: this.knivesRemaining,
    };
  }

  markOutOfKnives() {
    this.mode = RacerMode.OUT_OF_KNIVES;
    this.feedbackGrade = Grade.MISS;
    this.feedbackReason = 'outOfKnives';
    this.feedbackSeconds = 0.75;
  }

  timeUntilNextEvent() {
    if (
      this.mode === RacerMode.FINISHED
      || this.mode === RacerMode.OUT_OF_KNIVES
    ) {
      return Number.POSITIVE_INFINITY;
    }
    if (this.mode === RacerMode.FALLING) {
      return Math.max(0, this.rules.recoverySeconds - this.fallElapsed);
    }
    return Math.max(0, this._nextJumpEventTime() - this.jumpElapsed);
  }

  update(deltaSeconds) {
    if (
      !Number.isFinite(deltaSeconds)
      || deltaSeconds <= 0
      || this.mode === RacerMode.FINISHED
      || this.mode === RacerMode.OUT_OF_KNIVES
    ) {
      return;
    }

    let remaining = deltaSeconds;
    let consecutiveZeroTimeEvents = 0;

    while (
      this.mode !== RacerMode.FINISHED
      && this.mode !== RacerMode.OUT_OF_KNIVES
    ) {
      const hasRemainingTime = remaining > EPSILON;
      const hasDueEvent = this.timeUntilNextEvent() <= EPSILON;
      if (!hasRemainingTime && !hasDueEvent) {
        break;
      }

      if (this.mode === RacerMode.FALLING) {
        const untilRecovered = Math.max(0, this.rules.recoverySeconds - this.fallElapsed);
        const step = Math.min(remaining, untilRecovered);
        this.feedbackSeconds = Math.max(0, this.feedbackSeconds - step);
        this.fallElapsed += step;
        remaining -= step;
        consecutiveZeroTimeEvents = step > EPSILON
          ? 0
          : consecutiveZeroTimeEvents + 1;

        if (untilRecovered <= EPSILON || step + EPSILON >= untilRecovered) {
          this._completeFall();
        }
      } else {
        const nextEventTime = this._nextJumpEventTime();
        const untilEvent = Math.max(0, nextEventTime - this.jumpElapsed);
        const step = Math.min(remaining, untilEvent);
        this.feedbackSeconds = Math.max(0, this.feedbackSeconds - step);
        this.jumpElapsed += step;
        remaining -= step;
        consecutiveZeroTimeEvents = step > EPSILON
          ? 0
          : consecutiveZeroTimeEvents + 1;

        if (untilEvent <= EPSILON || step + EPSILON >= untilEvent) {
          this._processJumpEvent();
        }
      }

      if (consecutiveZeroTimeEvents > 24) {
        throw new Error('RacerModel event loop made no time progress');
      }
    }
  }

  getBallBottomProgressAt(elapsedSeconds) {
    return this.progress + jumpOffsetAt(this.level, this.rules, elapsedSeconds);
  }

  getBallBottomProgress() {
    if (this.mode === RacerMode.FALLING) {
      const fallRatio = smoothstep(this.fallElapsed / this.rules.recoverySeconds);
      return this.fallFromProgress
        + ((this.fallTargetProgress - this.fallFromProgress) * fallRatio);
    }

    if (
      this.mode === RacerMode.FINISHED
      || this.mode === RacerMode.OUT_OF_KNIVES
      || this.settled
    ) {
      return this.progress;
    }

    return this.getBallBottomProgressAt(this.jumpElapsed);
  }

  getVisualProgress() {
    return this.getBallBottomProgress() + this.rules.ballWorldRadius;
  }

  snapshot() {
    const latestKnife = this.latestKnife;
    const bestKnife = this.bestInsertedKnife;
    const latestFlightRatio = knifeFlightRatio(
      latestKnife,
      this.jumpElapsed,
      this.rules.knifeFlightSeconds,
    );
    const targetSlotIndex = this.targetSlotIndex;
    const targetSlotProgress = this.targetSlotProgress;

    return {
      progress: this.progress,
      competitiveProgress: this.competitiveProgress,
      visualProgress: this.getVisualProgress(),
      ballBottomProgress: this.getBallBottomProgress(),
      insuranceProgress: this.insuranceProgress,
      slotSpacing: this.rules.slotSpacing,
      slotCount: this.slotCount,
      supportSlotIndex: this.supportSlotIndex,
      targetSlotIndex,
      targetSlotProgress,
      isFinalTarget: this.isFinalTarget,
      mode: this.mode,
      jumpOriginProgress: this.jumpOriginProgress,
      jumpOriginSlotIndex: this.jumpOriginSlotIndex,
      jumpElapsed: this.jumpElapsed,
      riseRatio: this.riseRatio,
      cycleRatio: this.cycleRatio,
      isDescending: this.isDescending,
      isSettled: this.settled,
      supportKnifeVisible: this.supportKnifeVisible,
      hasActed: this.hasActed,
      knifeState: latestKnife ? latestKnife.state : KnifeState.NONE,
      activeKnifeState: this.activeKnife ? this.activeKnife.state : KnifeState.NONE,
      pendingGrade: this.pendingGrade,
      pendingGain: this.pendingGain,
      pendingKnifeProgress: this.pendingKnifeProgress,
      knifeFlightRatio: latestFlightRatio,
      arrivalClearance: latestKnife ? latestKnife.arrivalClearance : null,
      lastArrivalClearance: this.lastArrivalClearance,
      lastLandingGain: this.lastLandingGain,
      actualGain: latestKnife
        ? latestKnife.actualGain
        : (this.feedbackSeconds > 0 && this.feedbackGrade !== Grade.MISS
          ? this.lastLandingGain
          : 0),
      jumpKnives: this.jumpKnives.map((knife) => ({
        state: knife.state,
        progress: knife.progress,
        actualGain: knife.actualGain,
        targetSlotIndex: knife.targetSlotIndex,
        flightRatio: knifeFlightRatio(
          knife,
          this.jumpElapsed,
          this.rules.knifeFlightSeconds,
        ),
        arrivalClearance: knife.arrivalClearance,
        grade: knife.grade,
      })),
      jumpKnifeCount: this.jumpKnifeCount,
      jumpKnivesUsed: this.jumpKnifeCount,
      insertedKnifeCount: this.jumpKnives.filter(
        (knife) => knife.state === KnifeState.INSERTED,
      ).length,
      maxKnivesPerJump: this.rules.maxKnivesPerJump,
      knifeLimit: this.knifeLimit,
      knifeBudget: this.knifeLimit,
      knivesUsed: this.knivesUsed,
      knivesRemaining: this.knivesRemaining,
      canThrowKnife: this.canThrowKnife,
      canFireKnife: this.canThrowKnife,
      tapBlockedReason: this.tapBlockedReason,
      fireBlockedReason: this.tapBlockedReason,
      lastTapBlockReason: this.lastTapBlockReason,
      securedSlotIndex: this.securedSlotIndex,
      securedProgress: this.securedProgress,
      nextSequentialSlotIndex: this.nextSequentialSlotIndex,
      nextSequentialSlotProgress: this.nextSequentialSlotProgress,
      landingSlotIndex: bestKnife ? bestKnife.targetSlotIndex : null,
      landingProgress: bestKnife ? bestKnife.progress : null,
      landingAt: bestKnife ? bestKnife.landingAt : null,
      latestKnifeTargetSlotIndex: latestKnife
        ? latestKnife.targetSlotIndex
        : null,
      requiredKnives: this.requiredKnives,
      canStillFinish: this.canStillFinish,
      isMathematicallyOut: this.isMathematicallyOut,
      isKnifeSupplyExhausted: this.isKnifeSupplyExhausted,
      outOfKnives: this.mode === RacerMode.OUT_OF_KNIVES,
      feedbackGrade: this.feedbackSeconds > 0 ? this.feedbackGrade : null,
      feedbackReason: this.feedbackReason,
      streak: this.streak,
      stats: { ...this.stats },
    };
  }

  _getTapBlockReason() {
    if (this.mode !== RacerMode.JUMPING) {
      return 'notJumping';
    }
    if (this.settled) {
      return 'settled';
    }
    if (this.activeKnife) {
      return 'busy';
    }
    if (this.jumpKnifeCount >= this.rules.maxKnivesPerJump) {
      return 'perJumpLimit';
    }
    if (this.knivesRemaining <= 0) {
      return 'knifeLimit';
    }
    if (this.nextSequentialSlotIndex === null) {
      return 'noTarget';
    }
    const best = this.bestInsertedKnife;
    if (
      best
      && this.jumpElapsed + this.rules.knifeFlightSeconds
        >= best.landingAt - EPSILON
    ) {
      return 'landingImminent';
    }
    return null;
  }

  _nextAITapTime() {
    if (!this.isAI || this._getTapBlockReason() !== null) {
      return Number.POSITIVE_INFINITY;
    }

    const plannedGrade = this.plannedAIGrade;
    let ratio;
    if (this.jumpKnifeCount === 0) {
      ratio = plannedGrade === Grade.MISS
        ? this.level.aiMissTapRatio
        : this.level.aiSetupTapRatio;
    } else if (this.bestInsertedKnife && plannedGrade !== Grade.MISS) {
      ratio = this.level.aiTapRatio[plannedGrade];
    } else {
      return Number.POSITIVE_INFINITY;
    }

    const tapTime = this.level.riseSeconds * ratio;
    const best = this.bestInsertedKnife;
    if (
      best
      && tapTime + this.rules.knifeFlightSeconds
        >= best.landingAt - EPSILON
    ) {
      return Number.POSITIVE_INFINITY;
    }
    return Math.max(this.jumpElapsed, tapTime);
  }

  _nextJumpEventTime() {
    const candidates = [
      this.settled ? this.cycleEndElapsed : this.level.bounceSeconds,
    ];
    const aiTapTime = this._nextAITapTime();

    if (Number.isFinite(aiTapTime)) {
      candidates.push(aiTapTime);
    }
    if (this.activeKnife) {
      candidates.push(this.activeKnife.arrivesAt);
    }
    const best = this.bestInsertedKnife;
    if (best) {
      candidates.push(best.landingAt);
    }

    return Math.min(...candidates);
  }

  _processJumpEvent() {
    if (
      this.activeKnife
      && this.jumpElapsed + EPSILON >= this.activeKnife.arrivesAt
    ) {
      this._processKnifeArrival();
      return;
    }

    const best = this.bestInsertedKnife;
    if (best && this.jumpElapsed + EPSILON >= best.landingAt) {
      this._completeLanding();
      return;
    }

    const aiTapTime = this._nextAITapTime();
    if (
      Number.isFinite(aiTapTime)
      && this.jumpElapsed + EPSILON >= aiTapTime
    ) {
      this._launchKnife(true);
      return;
    }

    const cycleEnd = this.settled
      ? this.cycleEndElapsed
      : this.level.bounceSeconds;
    if (this.jumpElapsed + EPSILON >= cycleEnd) {
      if (this.settled) {
        this._startNextJump();
      } else {
        this._beginFall();
      }
    }
  }

  _launchKnife(countedTap) {
    const targetSlotIndex = this.nextSequentialSlotIndex;
    const knifeProgress = this.nextSequentialSlotProgress;
    if (targetSlotIndex === null || knifeProgress === null) {
      return null;
    }

    const knife = {
      state: KnifeState.FLYING,
      progress: knifeProgress,
      actualGain: knifeProgress - this.jumpOriginProgress,
      targetSlotIndex,
      firedAt: this.jumpElapsed,
      arrivesAt: this.jumpElapsed + this.rules.knifeFlightSeconds,
      landingAt: null,
      arrivalClearance: null,
      grade: null,
    };

    this.jumpKnifeCount += 1;
    this.knivesUsed += 1;
    this.commitElapsed = this.jumpElapsed;
    this.pendingGrade = null;
    this.pendingGain = knife.actualGain;
    this.activeKnife = knife;
    this.jumpKnives.push(knife);
    this.lastTapBlockReason = null;

    if (countedTap) {
      this.stats.taps += 1;
    }
    return knife;
  }

  _processKnifeArrival() {
    const knife = this.activeKnife;
    if (!knife) {
      return;
    }

    const ballBottom = this.getBallBottomProgressAt(this.jumpElapsed);
    const clearance = ballBottom - knife.progress;
    const enoughClearance = clearance + EPSILON
      >= this.rules.slotMinimumClearance;
    const arrivesInTime = this.jumpElapsed <= this.level.bounceSeconds + EPSILON;

    knife.arrivalClearance = clearance;
    this.lastArrivalClearance = clearance;

    if (!enoughClearance || !arrivesInTime) {
      knife.state = KnifeState.REJECTED;
      this.activeKnife = null;
      this.hasKnifeMissThisJump = true;
      const reason = this.jumpElapsed <= this.level.riseSeconds + EPSILON
        ? 'tooEarly'
        : 'tooLate';
      this._recordOutcome(Grade.MISS, reason);
      return;
    }

    knife.state = KnifeState.INSERTED;
    knife.grade = knife.targetSlotIndex === this.jumpOriginSlotIndex + 1
      ? Grade.SAFE
      : classifyClearance(this.rules, clearance);
    knife.landingAt = landingElapsedForGain(
      this.level,
      this.rules,
      knife.actualGain,
    );
    this.activeKnife = null;
    this.stats.successfulInserts += 1;
  }

  _completeLanding() {
    const landedKnife = this.bestInsertedKnife;
    if (!landedKnife) {
      return;
    }

    const startProgress = this.progress;
    const startSlotIndex = this.supportSlotIndex;
    const landingProgress = clamp(
      landedKnife.progress,
      0,
      this.level.towerHeight,
    );
    const actualGain = landingProgress - startProgress;
    const grade = landedKnife.targetSlotIndex === this.jumpOriginSlotIndex + 1
      ? Grade.SAFE
      : landedKnife.grade;
    const remainingCycle = Math.max(
      0,
      this.level.bounceSeconds - this.jumpElapsed,
    );
    const settleRatio = this.rules.settleRatioByGrade[grade];

    this.progress = landingProgress;
    this.supportSlotIndex = landedKnife.targetSlotIndex;
    this.lastLandingGain = actualGain;
    this.lastArrivalClearance = landedKnife.arrivalClearance;
    this.pendingGain = actualGain;
    this.settled = true;
    this.cycleEndElapsed = this.jumpElapsed + (remainingCycle * settleRatio);
    this.stats.successfulLandings += 1;
    for (
      let slotIndex = startSlotIndex + 1;
      slotIndex <= this.supportSlotIndex;
      slotIndex += 1
    ) {
      this.landingHistory.push(Math.min(
        this.level.towerHeight,
        slotIndex * this.rules.slotSpacing,
      ));
    }
    this._refreshInsuranceProgress();
    this._recordOutcome(grade, 'landed');
    this.activeKnife = null;
    this.jumpKnives = [];

    if (this.progress + EPSILON >= this.level.towerHeight) {
      this.mode = RacerMode.FINISHED;
    }
  }

  _beginFall() {
    if (this.activeKnife) {
      this.activeKnife.state = KnifeState.REJECTED;
      this.activeKnife = null;
      this.hasKnifeMissThisJump = true;
      this._recordOutcome(Grade.MISS, 'tooLate');
    } else if (!this.hasKnifeMissThisJump) {
      this._recordOutcome(Grade.MISS, 'noKnife');
    }

    const fallFromProgress = this.getBallBottomProgress();
    this.stats.falls += 1;
    this.mode = RacerMode.FALLING;
    this.fallElapsed = 0;
    this.fallFromProgress = fallFromProgress;
    this.fallTargetProgress = this.supportSlotIndex === this.slotCount - 1
      ? this.progress
      : this.insuranceProgress;
    this.jumpKnives = [];
  }

  _recordOutcome(grade, reason) {
    this.pendingGrade = grade;
    this.feedbackGrade = grade;
    this.feedbackReason = reason;
    this.feedbackSeconds = 0.75;
    this.stats.totalJudgements += 1;
    this.stats[grade] += 1;

    if (grade === Grade.GOOD || grade === Grade.PERFECT) {
      this.streak += 1;
    } else {
      this.streak = 0;
    }
  }

  _completeFall() {
    this.progress = this.fallTargetProgress;
    this.supportSlotIndex = Math.round(
      this.fallTargetProgress / this.rules.slotSpacing,
    );
    this.insuranceProgress = this.fallTargetProgress;
    this.landingHistory = [this.fallTargetProgress];
    this._startNextJump();
  }

  _startNextJump() {
    this.attemptIndex += 1;
    this.mode = RacerMode.JUMPING;
    this.jumpOriginProgress = this.progress;
    this.jumpOriginSlotIndex = this.supportSlotIndex;
    this.jumpElapsed = 0;
    this.cycleEndElapsed = this.level.bounceSeconds;
    this.fallElapsed = 0;
    this.settled = false;
    this.pendingGrade = null;
    this.pendingGain = 0;
    this.commitElapsed = null;
    this.jumpKnives = [];
    this.activeKnife = null;
    this.jumpKnifeCount = 0;
    this.lastTapBlockReason = null;
    this.hasKnifeMissThisJump = false;
    this.feedbackReason = null;
  }

  _refreshInsuranceProgress() {
    const lookbackIndex = Math.max(
      0,
      this.landingHistory.length - 1 - this.rules.insuranceLookback,
    );
    const historyInsurance = this.landingHistory[lookbackIndex];

    let checkpoint = 0;
    this.rules.checkpointFractions.forEach((fraction) => {
      const rawValue = this.level.towerHeight * fraction;
      const mappedValue = Math.min(
        this.level.towerHeight,
        Math.ceil((rawValue - EPSILON) / this.rules.slotSpacing)
          * this.rules.slotSpacing,
      );
      if (mappedValue <= this.progress + EPSILON) {
        checkpoint = Math.max(checkpoint, mappedValue);
      }
    });

    this.insuranceProgress = Math.max(historyInsurance, checkpoint);
  }
}

class RaceModel {
  constructor(level, options = {}) {
    this.level = level;
    this.rules = options.rules || PROTOTYPE_RULES;
    this.reset();
  }

  reset() {
    this.state = this.rules.countdownSeconds > 0 ? 'countdown' : 'running';
    this.countdownRemaining = this.rules.countdownSeconds;
    this.elapsedSeconds = 0;
    this.player = new RacerModel(this.level, { rules: this.rules });
    this.ai = new RacerModel(this.level, { rules: this.rules, isAI: true });
    this.result = null;
  }

  tapPlayer() {
    if (this.state !== 'running') {
      return null;
    }
    return this.player.tap();
  }

  update(deltaSeconds) {
    if (
      !Number.isFinite(deltaSeconds)
      || deltaSeconds <= 0
      || this.state === 'finished'
    ) {
      return;
    }

    let remaining = deltaSeconds;

    if (this.state === 'countdown') {
      const countdownStep = Math.min(remaining, this.countdownRemaining);
      this.countdownRemaining -= countdownStep;
      remaining -= countdownStep;

      if (this.countdownRemaining <= EPSILON) {
        this.countdownRemaining = 0;
        this.state = 'running';
      }
    }

    if (this.state === 'running' && this._resolveResourceExhaustion()) {
      return;
    }

    while (this.state === 'running' && remaining > EPSILON) {
      const untilTimeout = Math.max(0, this.rules.maxRaceSeconds - this.elapsedSeconds);
      if (untilTimeout <= EPSILON) {
        this.elapsedSeconds = this.rules.maxRaceSeconds;
        this._finish(this._timeoutWinner(), 'timeout');
        return;
      }

      const step = Math.min(
        remaining,
        untilTimeout,
        this.player.timeUntilNextEvent(),
        this.ai.timeUntilNextEvent(),
      );

      if (!Number.isFinite(step) || step <= EPSILON) {
        throw new Error('RaceModel could not find a positive next event step');
      }

      this.elapsedSeconds += step;
      remaining -= step;
      this.player.update(step);
      this.ai.update(step);

      const playerFinished = this.player.mode === RacerMode.FINISHED;
      const aiFinished = this.ai.mode === RacerMode.FINISHED;

      if (playerFinished || aiFinished) {
        this._finish(playerFinished ? 'player' : 'ai', 'finish');
        return;
      }

      if (this._resolveResourceExhaustion()) {
        return;
      }

      if (this.elapsedSeconds + EPSILON >= this.rules.maxRaceSeconds) {
        this.elapsedSeconds = this.rules.maxRaceSeconds;
        this._finish(this._timeoutWinner(), 'timeout');
      }
    }
  }

  snapshot() {
    return {
      state: this.state,
      countdownRemaining: this.countdownRemaining,
      elapsedSeconds: this.elapsedSeconds,
      level: this.level,
      player: this.player.snapshot(),
      ai: this.ai.snapshot(),
      result: this.result,
    };
  }

  _resolveResourceExhaustion() {
    if (this.player.canDeclareOutOfKnives) {
      this.player.markOutOfKnives();
    }
    if (this.ai.canDeclareOutOfKnives) {
      this.ai.markOutOfKnives();
    }

    const playerEliminated = this.player.mode === RacerMode.OUT_OF_KNIVES;
    const aiEliminated = this.ai.mode === RacerMode.OUT_OF_KNIVES;

    if (playerEliminated && aiEliminated) {
      this._finish(this._timeoutWinner(), 'outOfKnives');
      return true;
    }
    if (playerEliminated) {
      if (this.ai.isKnifeSupplyExhausted) {
        return false;
      }
      this._finish('ai', 'outOfKnives');
      return true;
    }
    if (aiEliminated) {
      if (this.player.isKnifeSupplyExhausted) {
        return false;
      }
      this._finish('player', 'outOfKnives');
      return true;
    }
    return false;
  }

  _timeoutWinner() {
    if (this.player.competitiveProgress !== this.ai.competitiveProgress) {
      return this.player.competitiveProgress > this.ai.competitiveProgress
        ? 'player'
        : 'ai';
    }
    if (this.player.stats.successfulLandings !== this.ai.stats.successfulLandings) {
      return this.player.stats.successfulLandings > this.ai.stats.successfulLandings
        ? 'player'
        : 'ai';
    }
    return 'player';
  }

  _finish(winner, reason) {
    this.state = 'finished';
    this.result = {
      winner,
      reason,
      elapsedSeconds: this.elapsedSeconds,
      playerProgress: this.player.competitiveProgress,
      aiProgress: this.ai.competitiveProgress,
      playerKnifeLimit: this.player.knifeLimit,
      playerKnivesUsed: this.player.knivesUsed,
      playerKnivesRemaining: this.player.knivesRemaining,
      aiKnifeLimit: this.ai.knifeLimit,
      aiKnivesUsed: this.ai.knivesUsed,
      aiKnivesRemaining: this.ai.knivesRemaining,
      playerOutOfKnives: this.player.mode === RacerMode.OUT_OF_KNIVES,
      aiOutOfKnives: this.ai.mode === RacerMode.OUT_OF_KNIVES,
      playerStats: { ...this.player.stats },
      aiStats: { ...this.ai.stats },
    };
  }
}

module.exports = {
  RacerMode,
  KnifeState,
  RacerModel,
  RaceModel,
  classifyClearance,
  jumpOffsetAt,
  landingElapsedForGain,
};
