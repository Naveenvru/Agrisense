import { apiClient } from '@/lib/axios';

export interface ChatHistoryMessage {
  role: 'user' | 'model';
  content: string;
}

export interface GeminiResponse {
  success: boolean;
  data: {
    text: string;
    model: string;
  };
}

export interface GeminiExplainResponse {
  success: boolean;
  data: {
    explanation: string;
    model: string;
  };
}

export interface GeminiDiseaseResponse {
  success: boolean;
  data: {
    predicted_crop?: string;
    predicted_condition?: string;
    confidence_score?: number;
    uncertainty_advisory?: string;
    prediction?: string;
    disease?: string;
    diagnosis?: string;
    confidence?: number;
    top_predictions?: Array<{ label: string; confidence: number }>;
    model_version?: string;
    model?: string;
  };
}

export const geminiService = {
  sendChatMessage: async (prompt: string, history?: ChatHistoryMessage[]): Promise<string> => {
    const response = await apiClient.post<GeminiResponse>('/gemini/chat', {
      prompt,
      history,
    });
    return response.data.data.text;
  },

  explainContext: async (
    title: string,
    contextData: Record<string, any>,
    customQuery?: string,
  ): Promise<string> => {
    const response = await apiClient.post<GeminiExplainResponse>('/gemini/explain', {
      title,
      contextData,
      customQuery,
    });
    return response.data.data.explanation;
  },

  analyzeDisease: async (params: {
    imageBase64: string;
    mimeType?: string;
    cropName?: string;
    notes?: string;
  }): Promise<{ diagnosis: string; model: string }> => {
    const response = await apiClient.post<GeminiDiseaseResponse>('/ai/disease/detect', {
      imageBase64: params.imageBase64,
      cropName: params.cropName,
    });
    const data = response.data.data;
    return {
      diagnosis: [
        `Predicted crop: ${data.predicted_crop || 'Unknown'}`,
        `Predicted condition: ${data.predicted_condition || 'Inconclusive'}`,
        `Confidence: ${typeof data.confidence_score === 'number' ? `${Math.round(data.confidence_score * 100)}%` : 'Unavailable'}`,
        data.uncertainty_advisory || '',
      ].filter(Boolean).join('\n'),
      model: data.model || data.model_version || 'AgriSense MobileNetV3 disease model',
    };
  },
};
