import { Injectable, Logger } from '@nestjs/common';
import { AiMlServiceClient } from '../../ai/ai-ml-service.client';
import { GeminiService } from '../../gemini/gemini.service';
import {
  AgronomicScoredCandidate,
  ValidatedEvidenceBundle,
} from '../interfaces/crop-recommendation.types';

export interface ExplanationGenerationResult {
  summaryText: string;
  provider: string;
  language: 'en' | 'kn';
  citations: Array<{ title: string; publisher?: string; crop?: string; snippet?: string }>;
  generatedAt: string;
}

/**
 * Layer 4 Read-Only Explanation Service.
 * Receives already-finalized deterministic scores & evidence snapshots and
 * generates grounded farmer guidance without altering eligibility or ranking.
 */
@Injectable()
export class RecommendationExplanationService {
  private readonly logger = new Logger(RecommendationExplanationService.name);

  constructor(
    private readonly aiMlClient: AiMlServiceClient,
    private readonly geminiService: GeminiService,
  ) {}

  async generateExplanation(params: {
    userId: string;
    language: 'en' | 'kn';
    season: string;
    evidence: ValidatedEvidenceBundle;
    candidates: AgronomicScoredCandidate[];
  }): Promise<ExplanationGenerationResult> {
    const topCandidates = params.candidates
      .filter((c) => c.eligibility !== 'ineligible')
      .slice(0, 3);

    const citations: ExplanationGenerationResult['citations'] = [];

    // 1. Retrieve read-only BGE-M3 agronomical knowledge snippets for top candidates
    for (const candidate of topCandidates) {
      try {
        const ragResp = await this.aiMlClient.searchRag(
          `${candidate.cropName} sowing ${params.season} soil climate management`,
          2,
          candidate.cropName,
          undefined,
          params.language,
        );
        const results = Array.isArray(ragResp?.results) ? ragResp.results : [];
        for (const item of results) {
          citations.push({
            title: item?.metadata?.title || item?.title || `${candidate.cropName} Reference`,
            publisher: item?.metadata?.publisher || item?.publisher,
            crop: item?.metadata?.crop || candidate.cropName,
            snippet: String(item?.document || item?.text || '').slice(0, 220),
          });
        }
      } catch (err: any) {
        this.logger.warn(`RAG lookup skipped for ${candidate.cropName}: ${err?.message || err}`);
      }
    }

    const lockedSnapshot = {
      season: params.season,
      region: {
        district: params.evidence.parcel.district,
        state: params.evidence.parcel.state,
        irrigationType: params.evidence.parcel.irrigationType,
      },
      evidenceSummary: {
        soilSource: params.evidence.soil.reliabilityTier,
        soilDepth: params.evidence.soil.depthOrHorizon,
        soilCompletenessPct: params.evidence.soil.completenessPct,
        soilWarnings: params.evidence.soil.warnings,
        climateNormalsFreshness: params.evidence.agroClimate.freshnessStatus,
        climateNormalsWarnings: params.evidence.agroClimate.warnings,
      },
      finalizedTopCrops: topCandidates.map((c) => ({
        agronomicRank: c.agronomicRank,
        cropName: c.cropName,
        eligibility: c.eligibility,
        agronomicSuitabilityScore: c.agronomicSuitabilityScore,
        agronomicCompletenessPct: c.agronomicCompletenessPct,
        factorScores: c.agronomicFactorScores,
        reasons: c.reasons,
        risks: c.risks,
        missingEvidence: c.missingEvidence,
        marketStatus: c.marketAssessment.status,
        spotModalPriceInrPerQuintal: c.marketAssessment.modalPriceInrPerQuintal,
      })),
      citations: citations.slice(0, 6),
    };

    const langDirective =
      params.language === 'kn'
        ? 'Write the farmer explanation in clear, simple Kannada (ಕನ್ನಡ).'
        : 'Write the farmer explanation in clear, simple English.';

    const prompt = `You are explaining a locked, deterministic agronomic recommendation snapshot to a farmer.
STRICT RULES:
1. Do NOT change, invent, or override any eligibility, rank, or score.
2. Market spot prices are separate from agronomic suitability and are NOT harvest-date profit forecasts.
3. Explicitly mention any missing evidence (for example, if long-term district climate normals or soil NPK/moisture lab tests were unavailable).
4. Keep the explanation concise (3-5 bullet points covering top suitable crops, key risks, and next field verification steps).
5. ${langDirective}

LOCKED SNAPSHOT:
${JSON.stringify(lockedSnapshot, null, 2)}
`;

    // 2. Primary explanation attempt via Gemini (online)
    try {
      const geminiRes = await this.geminiService.generateResponse({ prompt }, params.userId);
      if (geminiRes?.text?.trim()) {
        return {
          summaryText: geminiRes.text.trim(),
          provider: geminiRes.model || 'gemini',
          language: params.language,
          citations,
          generatedAt: new Date().toISOString(),
        };
      }
    } catch (err: any) {
      this.logger.warn(`Gemini recommendation explanation unavailable, trying offline Ollama/RAG: ${err?.message || err}`);
    }

    // 3. Secondary offline explanation attempt via BGE-M3 + Ollama chatRag
    try {
      const ragChat = await this.aiMlClient.chatRag({
        message: prompt,
        language: params.language,
      });
      const reply = ragChat?.reply || ragChat?.text;
      if (typeof reply === 'string' && reply.trim().length > 0) {
        return {
          summaryText: reply.trim(),
          provider: ragChat?.model || 'ollama-bge-m3-rag',
          language: params.language,
          citations,
          generatedAt: new Date().toISOString(),
        };
      }
    } catch (err: any) {
      this.logger.warn(`Offline RAG explanation unavailable, building deterministic narrative: ${err?.message || err}`);
    }

    // 4. Deterministic zero-hallucination fallback when both LLMs are unreachable
    return {
      summaryText: this.buildDeterministicFallbackText(params.language, params.season, params.evidence, topCandidates),
      provider: 'deterministic-template-fallback',
      language: params.language,
      citations,
      generatedAt: new Date().toISOString(),
    };
  }

  private buildDeterministicFallbackText(
    language: 'en' | 'kn',
    season: string,
    evidence: ValidatedEvidenceBundle,
    topCandidates: AgronomicScoredCandidate[],
  ): string {
    if (topCandidates.length === 0) {
      return language === 'kn'
        ? `${season} ಹಂಗಾಮಿಗೆ ಪ್ರಸ್ತುತ ಲಭ್ಯವಿರುವ ಮಣ್ಣು ಮತ್ತು ಹವಾಮಾನ ದಾಖಲೆಗಳ ಆಧಾರದ ಮೇಲೆ ಯಾವುದೇ ಬೆಳೆಗೆ ಪೂರ್ಣ ಅರ್ಹತೆ ದೃಢಪಟ್ಟಿಲ್ಲ. ದಯವಿಟ್ಟು ಸ್ಥಳೀಯ ಕೃಷಿ ತಜ್ಞರು ಅಥವಾ KVK ಯನ್ನು ಸಂಪರ್ಕಿಸಿ.`
        : `No candidate crop achieved clear eligibility for ${season} from current evidence. Please verify parcel soil lab test and district seasonal climate normals with your local KVK/agronomist.`;
    }

    const lines = topCandidates.map((c) => {
      const scoreStr = c.agronomicSuitabilityScore !== null ? `${c.agronomicSuitabilityScore}/100` : 'N/A';
      return `- #${c.agronomicRank ?? '-'} ${c.cropName} (${c.eligibility}, agronomic score ${scoreStr}, evidence completeness ${c.agronomicCompletenessPct}%)`;
    });

    const caveats: string[] = [];
    if (evidence.agroClimate.freshnessStatus === 'missing') {
      caveats.push('District seasonal climate normals are not yet loaded, so long-term climate scoring was omitted.');
    }
    if (evidence.soil.reliabilityTier === 'modeled-gridded') {
      caveats.push('Soil values come from 250m gridded SoilGrids estimates; Soil Health Card lab verification is recommended.');
    }

    const summaryHeader =
      language === 'kn'
        ? `${season} ಹಂಗಾಮಿನ ನಿರ್ಧಾರಿತ ಬೆಳೆ ವಿಶ್ಲೇಷಣೆ (AI ವಿವರಣೆ ಆಫ್‌ಲೈನ್ ಮೋಡ್):`
        : `Deterministic agronomic ranking for ${season} (LLM explanation fallback active):`;

    return [summaryHeader, ...lines, caveats.length ? `Note: ${caveats.join(' ')}` : ''].filter(Boolean).join('\n');
  }
}
