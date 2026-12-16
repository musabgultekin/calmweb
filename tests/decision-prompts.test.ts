import { describe, expect, it } from 'vitest';
import {
  buildDecisionQuestions,
  buildDecisionState,
  buildVisionPrompts,
  calibrateDecision,
  reapplyThreshold,
} from '../src/decision/prompts';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

describe('decision prompt builder and calibration', () => {
  it('builds typed System One questions including safe option and custom context', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      customContext: 'Keep technical bug discussions visible.',
    };
    const spec = buildDecisionQuestions(settings);

    expect(spec.choiceOptions).toContain('ragebait');
    expect(spec.choiceOptions).toContain('hopelessness');
    expect(spec.choiceOptions).toContain('safe');
    expect(spec.choiceDescriptions.safe).toContain('Neutral');
    expect(spec.noulInstructions).toContain('Keep technical bug discussions visible.');
    expect(spec.scoreLevels).toHaveLength(4);
  });

  it('formats content unit state with site and link metadata', () => {
    const state = buildDecisionState(
      {
        id: 'u1',
        kind: 'link',
        text: '  Shocking headline   with   extra spaces  ',
        sourceUrl: 'https://news.example.com/shocking',
        pageDomain: 'news.example.com',
      },
      DEFAULT_SETTINGS,
    );

    expect(state).toContain('Content type: link');
    expect(state).toContain('Site: news.example.com');
    expect(state).toContain('Link target: https://news.example.com/shocking');
    expect(state).toContain('Shocking headline with extra spaces');
  });

  it('flags clearly provocative ragebait content with calibrated score', () => {
    const result = calibrateDecision(
      {
        noulProbability: 0.91,
        intensityNormalized: 0.88,
        intensityLevel: 'strongly provocative, hateful, or ragebait',
        primaryChoice: 'ragebait',
        choiceProbabilities: {
          ragebait: 0.74,
          anger: 0.19,
          safe: 0.03,
        },
      },
      DEFAULT_SETTINGS,
      { provider: 'local-browser', model: 'kev-0.6b', latencyMs: 42 },
    );

    expect(result.flagged).toBe(true);
    expect(result.categoryId).toBe('ragebait');
    expect(result.categoryLabel).toBe('Ragebait & Provocation');
    expect(result.score).toBeGreaterThan(0.85);
    expect(result.trace.noulProbability).toBe(0.91);
  });

  it('avoids false positives when content is constructive or neutral', () => {
    const result = calibrateDecision(
      {
        noulProbability: 0.22,
        intensityNormalized: 0.15,
        intensityLevel: 'positive or neutral',
        primaryChoice: 'safe',
        choiceProbabilities: {
          safe: 0.86,
          frustration: 0.1,
          ragebait: 0.04,
        },
      },
      DEFAULT_SETTINGS,
      { provider: 'local-browser', model: 'kev-0.6b', latencyMs: 31 },
    );

    expect(result.flagged).toBe(false);
    expect(result.categoryId).toBe('safe');
    expect(result.score).toBeLessThan(0.3);
  });

  it('respects per-category threshold override', () => {
    const categories = DEFAULT_SETTINGS.categories.map((c) =>
      c.id === 'fear' ? { ...c, threshold: 0.85 } : { ...c },
    );
    const settings = { ...DEFAULT_SETTINGS, threshold: 0.55, categories };

    const result = calibrateDecision(
      {
        noulProbability: 0.72,
        intensityNormalized: 0.66,
        intensityLevel: 'clearly negative or distressing',
        primaryChoice: 'fear',
        choiceProbabilities: { fear: 0.7, safe: 0.2 },
      },
      settings,
      { provider: 'local-browser', model: 'kev-0.6b', latencyMs: 35 },
    );

    // Combined score ~0.735 is above global 0.55, but below fear override 0.85
    expect(result.flagged).toBe(false);
  });

  it('builds vision prompts for all enabled categories', () => {
    const { safePrompts, negativePrompts } = buildVisionPrompts(DEFAULT_SETTINGS);
    expect(safePrompts.length).toBeGreaterThanOrEqual(2);
    expect(negativePrompts.length).toBe(DEFAULT_SETTINGS.categories.length);
  });

  it('re-applies updated thresholds locally from cached trace without re-running the model', () => {
    const borderline = calibrateDecision(
      {
        noulProbability: 0.65,
        intensityNormalized: 0.55,
        intensityLevel: 'clearly negative or distressing',
        primaryChoice: 'frustration',
        choiceProbabilities: { frustration: 0.62, safe: 0.3 },
      },
      { ...DEFAULT_SETTINGS, threshold: 0.75 },
      { provider: 'gemini-decisions', model: 'gemini-decision-2', latencyMs: 140 },
    );

    // Combined score ~0.65: unflagged at 75% threshold
    expect(borderline.flagged).toBe(false);

    // Lowering threshold to 50% immediately flags it from cached trace
    const lowered = reapplyThreshold(borderline, { ...DEFAULT_SETTINGS, threshold: 0.5 });
    expect(lowered.flagged).toBe(true);
    expect(lowered.categoryId).toBe('frustration');

    // Raising threshold back to 80% unflags it again
    const raised = reapplyThreshold(lowered, { ...DEFAULT_SETTINGS, threshold: 0.8 });
    expect(raised.flagged).toBe(false);
    expect(raised.categoryId).toBe('safe');
  });
});
