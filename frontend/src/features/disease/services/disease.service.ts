import { apiClient } from '@/lib/axios';

export interface DiseaseTopPrediction {
  raw_class: string;
  crop: string;
  condition: string;
  is_healthy: boolean;
  confidence_score: number;
}

export interface DiseaseInference {
  predicted_crop: string;
  predicted_condition: string;
  is_healthy: boolean;
  confidence_score: number;
  confidence_tier: string;
  uncertainty_advisory: string;
  model_version: string;
  architecture: string;
  model_limitations: string;
  top_predictions: DiseaseTopPrediction[];
  gradcam_heatmap_base64: string | null;
  gradcam_warning: string | null;
  requires_expert_verification: boolean;
  crop_compatibility: string;
}

interface DiseaseInferenceEnvelope {
  success: boolean;
  data: DiseaseInference;
}

export const diseaseService = {
  analyzeImage: async (params: {
    imageBase64: string;
    cropName?: string;
  }, onUploadProgress?: (percent: number) => void): Promise<DiseaseInference> => {
    const response = await apiClient.post<DiseaseInferenceEnvelope>('/ai/disease/detect', {
      imageBase64: params.imageBase64,
      cropName: params.cropName,
    }, {
      onUploadProgress: (event) => {
        if (event.total && onUploadProgress) {
          onUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      },
    });
    return response.data.data;
  },
};
