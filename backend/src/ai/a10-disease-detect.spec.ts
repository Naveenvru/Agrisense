import {
  BadRequestException,
  ForbiddenException,
  GatewayTimeoutException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiMlServiceClient } from './ai-ml-service.client';
import { DetectDiseaseDto } from './dto/detect-disease.dto';

describe('A10-10 Disease Detection Integration & Security', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('validates DetectDiseaseDto and rejects malformed or oversized payloads', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    await expect(
      pipe.transform({ imageBase64: '', cropName: 'Tomato' }, { type: 'body', metatype: DetectDiseaseDto }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform({ imageBase64: 'x'.repeat(15_000_005) }, { type: 'body', metatype: DetectDiseaseDto }),
    ).rejects.toThrow(BadRequestException);

    const valid = await pipe.transform(
      { imageBase64: 'YWJj', cropName: 'Tomato', farmerCropId: '42' },
      { type: 'body', metatype: DetectDiseaseDto },
    );
    expect(valid).toMatchObject({ imageBase64: 'YWJj', cropName: 'Tomato', farmerCropId: '42' });
  });

  it('enforces farmerCropId ownership and emits disease.detected event with honest screening result', async () => {
    const aiMlClient: any = {
      predictDisease: jest.fn().mockResolvedValue({
        predicted_crop: 'Tomato',
        predicted_condition: 'Late Blight',
        is_healthy: false,
        confidence_score: 0.72,
        confidence_tier: 'MODERATE_CONFIDENCE',
        uncertainty_advisory: 'Verify with local agronomist',
        model_version: 'liriope/PlantDiseaseDetection@1f17a46',
        top_predictions: [],
        requires_expert_verification: true,
        model_limitations: 'Screening signal only',
      }),
    };
    const settings: any = {
      findOne: jest.fn().mockResolvedValue({ aiAssistanceEnabled: true, personalizedRecommendationsEnabled: true }),
    };
    const farmerCrops: any = {
      findOne: jest.fn(),
    };
    const eventBus: any = { publish: jest.fn().mockResolvedValue(undefined) };

    const controller = new AiController(
      {} as any,
      aiMlClient,
      {} as any,
      settings,
      farmerCrops,
      eventBus,
    );

    // 404 when linked crop cycle does not exist
    farmerCrops.findOne.mockResolvedValueOnce(null);
    await expect(
      controller.detectDisease({ user: { id: 'user-1', role: 'farmer' } }, { imageBase64: 'YWJj', farmerCropId: '999' }),
    ).rejects.toThrow(NotFoundException);

    // 403 when linked crop cycle belongs to another farmer
    farmerCrops.findOne.mockResolvedValueOnce({
      id: '42',
      parcel: { farmerProfile: { userId: 'other-user' } },
      crop: { cropName: 'Tomato' },
    });
    await expect(
      controller.detectDisease({ user: { id: 'user-1', role: 'farmer' } }, { imageBase64: 'YWJj', farmerCropId: '42' }),
    ).rejects.toThrow(ForbiddenException);

    // Owned crop resolves cropName fallback and publishes disease.detected event
    farmerCrops.findOne.mockResolvedValueOnce({
      id: '42',
      parcel: { farmerProfile: { userId: 'user-1' } },
      crop: { cropName: 'Tomato' },
    });
    const response = await controller.detectDisease(
      { user: { id: 'user-1', role: 'farmer' } },
      { imageBase64: 'YWJj', farmerCropId: '42' },
    );

    expect(response.success).toBe(true);
    expect(aiMlClient.predictDisease).toHaveBeenCalledWith('YWJj', 'Tomato', true);
    expect(eventBus.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'disease.detected',
        payload: expect.objectContaining({
          userId: 'user-1',
          farmerCropId: '42',
          cropName: 'Tomato',
        }),
      }),
    );
  });

  it('maps 413, 503, and timeout errors accurately in AiMlServiceClient.predictDisease', async () => {
    process.env.AI_SERVICE_AUTH_TOKEN = 'test-token';
    const client = new AiMlServiceClient();

    jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Uploaded image must be 10 MB or smaller' }), { status: 413 }),
    );
    await expect(client.predictDisease('YWJj')).rejects.toThrow(PayloadTooLargeException);

    jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Disease model unavailable' }), { status: 503 }),
    );
    await expect(client.predictDisease('YWJj')).rejects.toThrow(ServiceUnavailableException);

    const timeoutErr = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    jest.spyOn(global, 'fetch').mockRejectedValueOnce(timeoutErr);
    await expect(client.predictDisease('YWJj')).rejects.toThrow(GatewayTimeoutException);
  });
});
