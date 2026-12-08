import { ServiceUnavailableException } from '@nestjs/common';
import { CalendarCandidateProviderService } from './calendar-candidate-provider.service';

describe('CalendarCandidateProviderService', () => {
  const prompt = 'Generate a calendar candidate in JSON.';
  let openAi: { create: jest.Mock };
  let config: { get: jest.Mock };
  let service: CalendarCandidateProviderService;
  let geminiCall: jest.SpyInstance;

  function setup(values: Record<string, string | undefined>) {
    config = { get: jest.fn((key: string) => values[key]) };
    openAi = { create: jest.fn() };
    service = new CalendarCandidateProviderService(config as any, openAi as any);
    geminiCall = jest.spyOn(service as any, 'generateWithGemini');
  }

  it('uses Gemini when it returns a candidate and skips OpenAI', async () => {
    setup({ GEMINI_API_KEY: 'test-gemini-key', GEMINI_MODEL: 'gemini-primary', GEMINI_FALLBACK_MODEL: 'gemini-backup' });
    geminiCall.mockResolvedValue('{"tasks":[]}');

    await expect(service.generate(prompt)).resolves.toEqual({
      text: '{"tasks":[]}',
      provider: 'gemini',
      model: 'gemini-primary',
    });
    expect(geminiCall).toHaveBeenCalledTimes(1);
    expect(openAi.create).not.toHaveBeenCalled();
  });

  it('falls back to OpenAI after Gemini model failures', async () => {
    setup({ GEMINI_API_KEY: 'test-gemini-key', GEMINI_MODEL: 'gemini-primary', GEMINI_FALLBACK_MODEL: 'gemini-backup' });
    geminiCall.mockRejectedValue(new Error('provider unavailable'));
    openAi.create.mockResolvedValue({ output_text: '{"tasks":[{"dayOffset":1}]}' });

    await expect(service.generate(prompt)).resolves.toEqual({
      text: '{"tasks":[{"dayOffset":1}]}',
      provider: 'openai-compatible-fallback',
      model: undefined,
    });
    expect(geminiCall).toHaveBeenCalledTimes(2);
    expect(openAi.create).toHaveBeenCalledTimes(1);
  });

  it('falls back to OpenAI when Gemini returns a candidate rejected by validation', async () => {
    setup({ GEMINI_API_KEY: 'test-gemini-key', GEMINI_MODEL: 'gemini-primary', GEMINI_FALLBACK_MODEL: 'gemini-backup' });
    geminiCall.mockResolvedValue('invalid candidate');
    openAi.create.mockResolvedValue({ output_text: 'validated candidate' });

    await expect(service.generate(prompt, (text) => text === 'validated candidate'))
      .resolves.toMatchObject({ text: 'validated candidate', provider: 'openai-compatible-fallback' });
    expect(geminiCall).toHaveBeenCalledTimes(2);
    expect(openAi.create).toHaveBeenCalledTimes(1);
  });

  it('uses OpenAI when Gemini has no configured key', async () => {
    setup({ GEMINI_API_KEY: 'your_gemini_api_key_here' });
    openAi.create.mockResolvedValue({ output_text: '{"tasks":[]}' });

    await expect(service.generate(prompt)).resolves.toMatchObject({ provider: 'openai-compatible-fallback' });
    expect(geminiCall).not.toHaveBeenCalled();
    expect(openAi.create).toHaveBeenCalledTimes(1);
  });

  it('fails safely when neither configured provider returns text', async () => {
    setup({ GEMINI_API_KEY: 'placeholder' });
    openAi.create.mockRejectedValue(new Error('not configured'));

    await expect(service.generate(prompt)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(openAi.create).toHaveBeenCalledTimes(1);
  });
});
