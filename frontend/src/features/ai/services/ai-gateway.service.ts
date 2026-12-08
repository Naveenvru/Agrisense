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
}

export interface AiChatResult {
  text: string;
  model: string;
  intent?: string;
  citations?: AiChatCitation[];
  language?: string;
}

interface AiChatResponse {
  success: boolean;
  data: {
    text: string;
    model: string;
    intent: string;
    citations?: AiChatCitation[];
    language?: string;
  };
}

export const aiGatewayService = {
  sendChatMessage: async (prompt: string, history?: AiChatHistoryMessage[]): Promise<string> => {
    const response = await apiClient.post<AiChatResponse>('/ai/chat', { prompt, history });
    return response.data?.data?.text || '';
  },

  sendRagChat: async (
    message: string,
    history?: AiChatHistoryMessage[],
    language?: string,
    cropFilter?: string,
    conversationId?: string
  ): Promise<AiChatResult> => {
    try {
      const response = await apiClient.post<any>('/ai/rag/chat', {
        message,
        history,
        language,
        cropFilter,
        conversationId,
      });
      const d = response.data?.data || {};
      return {
        text: d.reply || d.text || '',
        model: d.model || 'AgriSense Offline Local AI',
        citations: d.citations || [],
        language: d.language || language || 'en',
      };
    } catch {
      // Fallback to /ai/chat
      const response = await apiClient.post<any>('/ai/chat', { prompt: message, history });
      const d = response.data?.data || {};
      return {
        text: d.text || d.reply || '',
        model: d.model || 'AgriSense Local AI',
        citations: d.citations || [],
        language: language || 'en',
      };
    }
  },

  deleteConversation: async (conversationId: string): Promise<void> => {
    if (!conversationId) return;
    await apiClient.delete(`/ai/rag/conversations/${encodeURIComponent(conversationId)}`);
  },

  getRagHealth: async () => {
    const response = await apiClient.get<any>('/ai/rag/health');
    return response.data;
  },

  getRagLanguages: async () => {
    const response = await apiClient.get<any>('/ai/rag/languages');
    return response.data;
  },
};
