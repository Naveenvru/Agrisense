import { apiClient } from '@/lib/axios';

export interface AiChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatCitation {
  id: string;
  title: string;
  publisher: string;
  source_url?: string;
  crop?: string;
  category?: string;
  relevance_score?: number;
  source_type?: string;
  document_id?: string;
  page_number?: number;
  section_heading?: string;
}

export interface AiChatResult {
  text: string;
  model: string;
  intent?: string;
  citations?: AiChatCitation[];
  language?: string;
  abstained?: boolean;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  provider?: string;
  mode?: string;
  matched_documents_count?: number;
}

interface RawAiGatewayPayload {
  text?: string;
  reply?: string;
  model?: string;
  intent?: string;
  citations?: AiChatCitation[];
  language?: string;
  abstained?: boolean;
  fallbackUsed?: boolean;
  fallback_used?: boolean;
  fallbackReason?: string;
  fallback_reason?: string;
  provider?: string;
  provider_status?: string;
  mode?: string;
  matched_documents_count?: number;
}

interface AiChatResponse {
  success: boolean;
  data: RawAiGatewayPayload;
}

function getHttpStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const e = err as { response?: { status?: number } };
    return e.response?.status;
  }
  return undefined;
}

export const aiGatewayService = {
  sendChatMessage: async (
    prompt: string,
    history?: AiChatHistoryMessage[],
    conversationId?: string,
  ): Promise<string> => {
    const response = await apiClient.post<AiChatResponse>('/ai/chat', {
      prompt,
      history,
      conversationId,
    });
    return response.data?.data?.text || '';
  },

  sendRagChat: async (
    message: string,
    history?: AiChatHistoryMessage[],
    language?: string,
    cropFilter?: string,
    conversationId?: string,
  ): Promise<AiChatResult> => {
    try {
      const response = await apiClient.post<AiChatResponse>('/ai/rag/chat', {
        message,
        history,
        language,
        cropFilter,
        conversationId,
      }, { timeout: 175_000 });
      const d = response.data?.data || {};
      return {
        text: d.reply || d.text || '',
        model: d.model || 'AgriSense Offline Local AI',
        intent: d.intent,
        citations: d.citations || [],
        language: d.language || language || 'en',
        abstained: Boolean(d.abstained),
        fallbackUsed: Boolean(d.fallbackUsed ?? d.fallback_used),
        fallbackReason: d.fallbackReason ?? d.fallback_reason,
        provider: d.provider ?? d.provider_status,
        mode: d.mode,
        matched_documents_count: d.matched_documents_count,
      };
    } catch (ragError: unknown) {
      const status = getHttpStatus(ragError);
      // Do not retry auth/consent/validation rejections against /ai/chat
      if (status === 400 || status === 401 || status === 403) {
        throw ragError;
      }

      const response = await apiClient.post<AiChatResponse>('/ai/chat', {
        prompt: message,
        history,
        conversationId,
      }, { timeout: 175_000 });
      const d = response.data?.data || {};
      return {
        text: d.text || d.reply || '',
        model: d.model || 'AgriSense Local AI',
        intent: d.intent,
        citations: d.citations || [],
        language: d.language || language || 'en',
        abstained: Boolean(d.abstained),
        fallbackUsed: true,
        fallbackReason: d.fallbackReason ?? d.fallback_reason ?? 'Primary RAG route unavailable; routed via /ai/chat.',
        provider: d.provider ?? d.provider_status,
        mode: d.mode,
      };
    }
  },

  deleteConversation: async (conversationId: string): Promise<void> => {
    if (!conversationId) return;
    await apiClient.delete(`/ai/rag/conversations/${encodeURIComponent(conversationId)}`);
  },

  getRagHealth: async (): Promise<Record<string, unknown>> => {
    const response = await apiClient.get<Record<string, unknown>>('/ai/rag/health');
    return response.data;
  },

  getRagLanguages: async (): Promise<Record<string, unknown>> => {
    const response = await apiClient.get<Record<string, unknown>>('/ai/rag/languages');
    return response.data;
  },
};
