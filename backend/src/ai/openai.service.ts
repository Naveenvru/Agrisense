import { Injectable, Logger, ServiceUnavailableException, GatewayTimeoutException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface OpenAiMessage { role: 'developer' | 'user' | 'assistant'; content: string; }
export interface OpenAiFunctionTool { type: 'function'; name: string; description: string; parameters: Record<string, unknown>; }

@Injectable()
export class OpenAiService {
  private readonly logger = new Logger(OpenAiService.name);
  private readonly model: string;
  private readonly apiKey?: string;
  private readonly fallbackProviders: Array<{ name: string; url: string; key?: string; model: string }>;

  constructor(config: ConfigService) {
    this.model = config.get<string>('OPENAI_MODEL') || 'gpt-4.1-mini';
    this.apiKey = config.get<string>('OPENAI_API_KEY');
    this.fallbackProviders = [
      {
        name: 'groq',
        url: config.get<string>('GROQ_BASE_URL') || 'https://api.groq.com/openai/v1/chat/completions',
        key: config.get<string>('GROQ_API_KEY'),
        model: config.get<string>('GROQ_MODEL') || 'llama-3.3-70b-versatile',
      },
      {
        name: 'openrouter',
        url: config.get<string>('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1/chat/completions',
        key: config.get<string>('OPENROUTER_API_KEY'),
        model: config.get<string>('OPENROUTER_MODEL') || 'openrouter/free',
      },
    ];
  }

  async create(input: string | unknown[], instructions: string, tools: OpenAiFunctionTool[] = [], previousResponseId?: string): Promise<any> {
    if (!this.apiKey && tools.length) {
      throw new ServiceUnavailableException('A configured tool-capable AI provider is required for this request.');
    }
    if (!this.apiKey) {
      return this.createWithFallback(input, instructions);
    }
    const payload: Record<string, unknown> = { model: this.model, instructions, input, store: true };
    if (tools.length) {
      payload.tools = tools;
      payload.tool_choice = 'auto';
      payload.parallel_tool_calls = false;
    }
    if (previousResponseId) payload.previous_response_id = previousResponseId;

    let response: Response;
    try {
      response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error: any) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new GatewayTimeoutException('OpenAI took too long to respond. Please try again.');
      this.logger.warn(`OpenAI transport failed (${error?.name || 'network error'}).`);
      throw new ServiceUnavailableException('Could not connect to the AgriSense AI provider.');
    }
    if (response.status === 429) throw new ServiceUnavailableException('AgriSense AI is busy. Please wait a moment and try again.');
    if (!response.ok) {
      const status = response.status;
      this.logger.warn(`OpenAI Responses API returned HTTP ${status}.`);
      if (status === 401 || status === 403) throw new ServiceUnavailableException('OpenAI authentication failed. Check OPENAI_API_KEY on the backend.');
      throw new ServiceUnavailableException('AgriSense AI could not complete the request. Please try again.');
    }
    return response.json();
  }

  private async createWithFallback(input: string | unknown[], instructions: string): Promise<any> {
    const messages = [
      { role: 'system', content: instructions },
      ...(Array.isArray(input) ? input : [{ role: 'user', content: input }]),
    ];
    for (const provider of this.fallbackProviders) {
      if (!provider.key) continue;
      try {
        const response = await fetch(provider.url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${provider.key}`,
            'Content-Type': 'application/json',
            ...(provider.name === 'openrouter' ? { 'HTTP-Referer': 'https://agrisense.local', 'X-Title': 'AgriSense' } : {}),
          },
          body: JSON.stringify({ model: provider.model, messages, temperature: 0.2 }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) {
          this.logger.warn(`${provider.name} fallback returned HTTP ${response.status}.`);
          continue;
        }
        const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const text = body.choices?.[0]?.message?.content;
        if (typeof text === 'string' && text.trim()) {
          return { output_text: text, model: `${provider.name}:${provider.model}` };
        }
      } catch (error: any) {
        this.logger.warn(`${provider.name} fallback failed: ${error?.message || error}`);
      }
    }
    throw new ServiceUnavailableException('No configured non-grounded AI provider returned a response.');
  }
}
