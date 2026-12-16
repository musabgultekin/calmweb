import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiDecisionsProvider } from '../src/decision/providers/gemini-decisions';
import { OpenAiCompatibleProvider } from '../src/decision/providers/openai-compatible';
import { SystemOneApiProvider } from '../src/decision/providers/system-one-api';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('SystemOneApiProvider (TypeSafe Jev / OpenRouter / local jevos)', () => {
  it('sends exact /v1/systemone typed questions and calibrates response', async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe('jev-latest');
      expect(body.questions.provokes_negative_emotion.type).toBe('noul');
      expect(body.questions.negativity_intensity.type).toBe('score');
      expect(body.questions.primary_category.type).toBe('choice');
      expect(body.questions.primary_category.criteria.safe).toBeDefined();

      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer ts-test-key');

      return new Response(
        JSON.stringify({
          model: 'jev-1.14.0',
          answers: {
            provokes_negative_emotion: { type: 'noul', noul: 0.94 },
            negativity_intensity: { type: 'score', score: 2.7 },
            primary_category: {
              type: 'choice',
              choice: 'anger',
              confidence: 0.82,
              probabilities: { anger: 0.82, ragebait: 0.14, safe: 0.04 },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const provider = new SystemOneApiProvider();
    const settings = {
      ...DEFAULT_SETTINGS,
      provider: 'system-one-api' as const,
      systemOneApi: {
        ...DEFAULT_SETTINGS.systemOneApi,
        apiKey: 'ts-test-key',
      },
    };

    const result = await provider.classify(
      { id: '1', kind: 'text', text: 'I hate every single one of these people!' },
      settings,
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.flagged).toBe(true);
    expect(result.categoryId).toBe('anger');
    expect(result.model).toBe('jev-1.14.0');
    expect(result.modality).toBe('text');
  });

  it('attaches Jev multimodal image assets and opt-in header when enabled', async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers['TypeSafe-Danger-Zone-Images']).toBe('true');

      const body = JSON.parse(String(init?.body));
      expect(body.state.media).toBe('calmweb_media_asset');
      expect(body.assets.calmweb_media_asset).toEqual({
        type: 'image',
        format: 'png',
        data_base64: 'AAAA',
      });

      return new Response(
        JSON.stringify({
          model: 'jev-1.14.0',
          answers: {
            provokes_negative_emotion: { type: 'noul', noul: 0.89 },
            negativity_intensity: { type: 'score', score: 2.4 },
            primary_category: {
              type: 'choice',
              choice: 'disgust',
              probabilities: { disgust: 0.85, safe: 0.05 },
            },
          },
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const provider = new SystemOneApiProvider();
    const settings = {
      ...DEFAULT_SETTINGS,
      provider: 'system-one-api' as const,
      systemOneApi: {
        ...DEFAULT_SETTINGS.systemOneApi,
        enableMultimodalImages: true,
      },
    };

    const result = await provider.classify(
      {
        id: 'img-1',
        kind: 'image',
        text: 'Disturbing photo caption',
        imageDataUrl: 'data:image/png;base64,AAAA',
      },
      settings,
    );

    expect(result.flagged).toBe(true);
    expect(result.categoryId).toBe('disgust');
    expect(result.modality).toBe('multimodal');
  });
});

describe('OpenAiCompatibleProvider (Ollama / LM Studio / OpenAI)', () => {
  it('parses fenced structured JSON decisions cleanly', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          model: 'qwen2.5:3b',
          choices: [
            {
              message: {
                content:
                  '```json\n{"provokes_negative_emotion":0.87,"intensity":0.82,"primary_category":"hopelessness","probabilities":{"hopelessness":0.78,"sadness":0.15,"safe":0.07}}\n```',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider();
    const result = await provider.classify(
      { id: '2', kind: 'text', text: 'Nothing matters anymore, everything is doomed.' },
      { ...DEFAULT_SETTINGS, provider: 'openai-compatible' },
    );

    expect(result.flagged).toBe(true);
    expect(result.categoryId).toBe('hopelessness');
    expect(result.model).toBe('qwen2.5:3b');
  });
});

describe('GeminiDecisionsProvider (Google Gemini Decision 2 / 1)', () => {
  it('sends /v1beta/decisions payload with x-goog-api-key header and calibrates answers', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
      const headers = init?.headers as Record<string, string>;
      expect(headers['x-goog-api-key']).toBe('AIza-test-key');

      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe('gemini-decision-2');
      expect(typeof body.input).toBe('string');
      expect(body.questions.provokes_negative_emotion.type).toBe('noul');
      expect(body.questions.negativity_intensity.type).toBe('score');
      expect(body.questions.primary_category.type).toBe('choice');
      expect(body.questions.primary_category.criteria.safe).toBeDefined();

      return new Response(
        JSON.stringify({
          answers: {
            provokes_negative_emotion: { type: 'noul', noul: 0.96, confidence: 0.96 },
            negativity_intensity: { type: 'score', score: 2.6, confidence: 0.7 },
            primary_category: {
              type: 'choice',
              choice: 'ragebait',
              confidence: 0.78,
              probabilities: { ragebait: 0.78, anger: 0.19, safe: 0.03 },
            },
          },
          usage: { total_input_tokens: 240, total_output_tokens: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const provider = new GeminiDecisionsProvider();
    const result = await provider.classify(
      { id: 'g1', kind: 'text', text: 'UNBELIEVABLE outrage bait post!' },
      {
        ...DEFAULT_SETTINGS,
        provider: 'gemini-decisions',
        geminiDecisions: {
          ...DEFAULT_SETTINGS.geminiDecisions,
          apiKey: 'AIza-test-key',
        },
      },
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.flagged).toBe(true);
    expect(result.categoryId).toBe('ragebait');
    expect(result.model).toBe('gemini-decision-2');
    expect(result.modality).toBe('text');
  });

  it('sends multimodal image and text blocks when image data is present', async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(Array.isArray(body.input)).toBe(true);
      expect(body.input[0]).toEqual({
        type: 'image',
        mime_type: 'image/jpeg',
        data: 'BBBB',
        resolution: 'low',
      });
      expect(body.input[1].type).toBe('text');

      return new Response(
        JSON.stringify({
          answers: {
            provokes_negative_emotion: { type: 'noul', noul: 0.04, confidence: 0.96 },
            negativity_intensity: { type: 'score', score: 0.05, confidence: 0.95 },
            primary_category: {
              type: 'choice',
              choice: 'safe',
              confidence: 0.96,
              probabilities: { safe: 0.96, ragebait: 0.04 },
            },
          },
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const provider = new GeminiDecisionsProvider();
    const result = await provider.classify(
      {
        id: 'g2',
        kind: 'image',
        text: 'Calm sunset landscape',
        imageDataUrl: 'data:image/jpg;base64,BBBB',
      },
      {
        ...DEFAULT_SETTINGS,
        provider: 'gemini-decisions',
        geminiDecisions: {
          ...DEFAULT_SETTINGS.geminiDecisions,
          apiKey: 'AIza-test-key',
          enableMultimodalImages: true,
          imageResolution: 'low',
        },
      },
    );

    expect(result.flagged).toBe(false);
    expect(result.categoryId).toBe('safe');
    expect(result.modality).toBe('multimodal');
  });

  it('rejects cleanly when API key is missing', async () => {
    const provider = new GeminiDecisionsProvider();
    await expect(
      provider.classify(
        { id: 'g3', kind: 'text', text: 'Sample text' },
        {
          ...DEFAULT_SETTINGS,
          provider: 'gemini-decisions',
          geminiDecisions: { ...DEFAULT_SETTINGS.geminiDecisions, apiKey: '' },
        },
      ),
    ).rejects.toThrow(/API key is required/i);
  });
});
