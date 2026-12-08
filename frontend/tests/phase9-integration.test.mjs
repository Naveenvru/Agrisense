import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

// Minimal browser globals so Vite SSR module loading of browser-targeted services succeeds
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
  setItem: (key, val) => storageMap.set(key, String(val)),
  removeItem: (key) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  key: (i) => Array.from(storageMap.keys())[i] ?? null,
  get length() {
    return storageMap.size;
  },
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { href: 'http://localhost:5173/', origin: 'http://localhost:5173' },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  dispatchEvent: (event) => {
    if (event.type === 'agrisense:session-expired') globalThis.sessionExpiredEvents += 1;
    return true;
  },
};
globalThis.sessionExpiredEvents = 0;
globalThis.document = {
  documentElement: { style: { setProperty: () => {} }, dataset: {}, lang: 'en', classList: { toggle: () => {} } },
  cookie: '',
};

let vite;
let apiClient;
let API_URL;
let recommendationService;
let WeatherService;
let MarketService;
let diseaseService;
let aiGatewayService;
let CalendarService;
let dashboardService;
let i18n;
let ActivityCard;
let FarmCard;
let MemoryRouter;

function installMockAdapter(handler) {
  const originalAdapter = apiClient.defaults.adapter;
  apiClient.defaults.adapter = async (config) => {
    const result = await handler(config);
    return {
      data: result.data,
      status: result.status ?? 200,
      statusText: result.statusText ?? 'OK',
      headers: result.headers ?? {},
      config,
    };
  };
  return () => {
    apiClient.defaults.adapter = originalAdapter;
  };
}

before(async () => {
  vite = await createServer({
    root: frontendRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  ({ apiClient, API_URL } = await vite.ssrLoadModule('/src/lib/axios.ts'));
  ({ recommendationService } = await vite.ssrLoadModule('/src/features/recommendations/services/recommendation.service.ts'));
  ({ WeatherService } = await vite.ssrLoadModule('/src/features/weather/services/WeatherService.ts'));
  ({ MarketService } = await vite.ssrLoadModule('/src/features/market/services/MarketService.ts'));
  ({ diseaseService } = await vite.ssrLoadModule('/src/features/disease/services/disease.service.ts'));
  ({ aiGatewayService } = await vite.ssrLoadModule('/src/features/ai/services/ai-gateway.service.ts'));
  ({ CalendarService } = await vite.ssrLoadModule('/src/features/calendar/services/CalendarService.ts'));
  ({ dashboardService } = await vite.ssrLoadModule('/src/features/dashboard/services/dashboard.service.ts'));
  i18n = (await vite.ssrLoadModule('/src/i18n.ts')).default;
  ({ ActivityCard } = await vite.ssrLoadModule('/src/components/cards/ActivityCard.tsx'));
  ({ FarmCard } = await vite.ssrLoadModule('/src/components/cards/FarmCard.tsx'));
});

after(async () => {
  await vite?.close();
});

describe('Phase 9 Frontend Service & Component Integration (Mocked Transport)', () => {
  test('Centralized API config, Bearer auth injection, and 401 session cleanup', async () => {
    assert.ok(typeof API_URL === 'string' && API_URL.length > 0);
    globalThis.localStorage.setItem('token', 'jwt-phase9-token');

    const seenAuth = [];
    const restore = installMockAdapter(async (config) => {
      seenAuth.push(config.headers?.Authorization || config.headers?.get?.('Authorization'));
      if (config.url === '/protected-expired') {
        const err = new Error('Unauthorized');
        err.response = { status: 401, data: { message: 'Token expired' } };
        throw err;
      }
      return { data: { ok: true } };
    });

    try {
      await apiClient.get('/ok');
      assert.equal(seenAuth[0], 'Bearer jwt-phase9-token');
      await assert.rejects(() => apiClient.get('/protected-expired'));
      assert.equal(globalThis.localStorage.getItem('token'), null);
      assert.equal(globalThis.sessionExpiredEvents, 1);
    } finally {
      restore();
    }
  });

  test('Phase 4: recommendationService maps parcels, encodes runId, and submits feedback', async () => {
    const calls = [];
    const restore = installMockAdapter(async (config) => {
      calls.push({ method: config.method, url: config.url, data: config.data });
      if (config.url === '/land-parcels') {
        return {
          data: {
            data: [
              { id: 12, parcelName: 'South Field', district: 'Hassan', state: 'Karnataka', areaAcres: 2.5, latitude: 13.0, longitude: 76.1 },
            ],
          },
        };
      }
      if (config.url === '/crop-recommendations/analyze') {
        return {
          data: {
            data: {
              runId: 'run/with spaces',
              parcelId: '12',
              season: 'Kharif',
              status: 'available',
              abstained: false,
              recommendations: [{ cropId: 'ragi', cropName: 'Ragi', agronomicRank: 1, agronomicSuitabilityScore: 84 }],
            },
          },
        };
      }
      if (config.url?.startsWith('/crop-recommendations/')) {
        return { data: { data: { runId: 'run/with spaces', abstained: true, missingInputs: ['season'] } } };
      }
      return { data: { data: [] } };
    });

    try {
      const parcels = await recommendationService.listOwnedParcels();
      assert.equal(parcels.length, 1);
      assert.equal(parcels[0].id, '12');

      const run = await recommendationService.analyzeParcel({ parcelId: '12', season: 'Kharif' });
      assert.equal(run.recommendations[0].cropName, 'Ragi');

      const fetched = await recommendationService.getRun('run/with spaces');
      assert.equal(fetched.abstained, true);
      assert.ok(calls.some((c) => c.url === '/crop-recommendations/run%2Fwith%20spaces'));
    } finally {
      restore();
    }
  });

  test('Phase 5: WeatherService retrieves forecast, history, soil profile, and lab soil test submission', async () => {
    const restore = installMockAdapter(async (config) => {
      if (config.url === '/weather/current/p-1') {
        return { data: { parcelId: 'p-1', temperature: 28.5, feelsLike: 29, humidity: 65, rainfall: 0, windSpeed: 3.1, pressure: 1012, weatherCondition: 'Clouds', weatherDescription: 'scattered clouds', source: 'openweather', freshnessStatus: 'fresh', timestamp: '2026-12-08T08:00:00Z' } };
      }
      if (config.url === '/weather/current/p-unknown-metadata') {
        return { data: { parcelId: 'p-unknown-metadata', temperature: 28, timestamp: '2026-12-08T08:00:00Z' } };
      }
      if (config.url === '/weather/forecast/p-1') {
        return { data: { parcelId: 'p-1', source: 'openweather', freshnessStatus: 'fresh', climatologyDisclaimer: '5-day forecast only.', forecasts: [{ forecastDate: '2026-12-09', temperature: 27, feelsLike: 28, humidity: 70, rainProbability: 30, rainfall: 1.2, windSpeed: 2.5, weatherCondition: 'Rain', weatherDescription: 'light rain', weatherIcon: '10d' }] } };
      }
      if (config.url === '/soil/parcels/p-1/profile') {
        return {
          data: {
            parcelId: 'p-1',
            locationAccuracy: 'gps',
            reportedSoilType: 'Red Loamy',
            soil: {
              topsoil: { pH: 6.2, sandPercent: 45, clayPercent: 25, siltPercent: 30, organicCarbonGPerKg: 7.4, nitrogenGPerKg: 1.1, bulkDensityGPerCm3: 1.32 },
              subsoil: null,
              depthsReturned: ['0-15cm'],
              hasSubsoilDepth: false,
              uncertainty: { pHIqrWidth: null, sandIqrWidth: null, clayIqrWidth: null },
              spatialResolutionMeters: 0,
              source: 'GKVK Soil Lab',
              measurementType: 'laboratory_measurement',
              cacheStatus: 'laboratory_override',
              retrievedAt: '2026-12-08T07:00:00Z',
            },
          },
        };
      }
      if (config.url === '/soil/parcels/p-1/lab-tests') {
        return { data: { id: 'lab-1', sampleDate: '2026-12-01', depthLabel: '0-15cm', socGPerKg: 7.4 } };
      }
      return { data: {} };
    });

    try {
      const current = await WeatherService.getCurrentWeather('p-1');
      assert.equal(current.freshnessStatus, 'fresh');
      const currentWithoutMetadata = await WeatherService.getCurrentWeather('p-unknown-metadata');
      assert.equal(currentWithoutMetadata.source, undefined);
      assert.equal(currentWithoutMetadata.freshnessStatus, undefined);
      const forecast = await WeatherService.getForecast('p-1');
      assert.equal(forecast.forecasts.length, 1);
      assert.match(forecast.climatologyDisclaimer, /5-day forecast/);
      const soil = await WeatherService.getParcelSoilProfile('p-1');
      assert.equal(soil.soil.measurementType, 'laboratory_measurement');
      const lab = await WeatherService.submitSoilLabTest('p-1', { sampleDate: '2026-12-01', pH: 6.2 });
      assert.equal(lab.id, 'lab-1');
    } finally {
      restore();
    }
  });

  test('Phase 6: MarketService preserves verified provenance and handles unavailable forecasts cleanly', async () => {
    let forecastMode = 'unavailable';
    const restore = installMockAdapter(async (config) => {
      if (config.url === '/market/prices') {
        return { data: [{ _id: '1', commodity: 'Tomato', market: 'Bengaluru', district: 'Bengaluru', state: 'Karnataka', date: '2026-12-08', minPrice: 1400, modalPrice: 1800, maxPrice: 2100, unit: 'Quintal', variety: 'Hybrid', source: 'AGMARKNET', isVerified: true, freshnessStatus: 'fresh' }] };
      }
      if (config.url === '/market/trends') {
        return { data: [{ _id: 't1', period: 'weekly', district: 'Bengaluru', state: 'Karnataka', startDate: '2026-12-01', endDate: '2026-12-08', avgPrice: 1750, unit: 'Quintal', trend: 'rising', observationCount: 7, source: 'AGMARKNET' }] };
      }
      if (config.url === '/market/forecast') {
        if (forecastMode === 'unavailable') {
          const err = new Error('Forecast unavailable');
          err.response = { status: 503, data: { message: 'Model registry missing verified baseline metrics.' } };
          throw err;
        }
        if (forecastMode === 'expired') {
          const err = new Error('Unauthorized');
          err.response = { status: 401, data: { message: 'Token expired' } };
          throw err;
        }
        return {
          data: {
            commodity: 'Tomato',
            market: 'Bengaluru',
            priceUnit: 'Quintal',
            currentModalPrice: 1800,
            forecastHorizonDays: 7,
            forecastTargetDate: '2026-12-15',
            projectedPrice: 1910,
            priceChangePct: 6.11,
            trendDirection: 'UPWARD',
            modelName: 'LightGBM',
            modelId: 'stage5-v1',
            predictionSource: 'validated_lightgbm',
            validationR2: 0.78,
          },
        };
      }
      return { data: [] };
    });

    try {
      const prices = await MarketService.getPrices({ commodity: 'Tomato' });
      assert.equal(prices[0].isVerified, true);
      assert.equal(prices[0].variety, 'Hybrid');

      const trends = await MarketService.getTrends({ commodity: 'Tomato', market: 'Bengaluru' });
      assert.equal(trends[0].trend, 'rising');

      const unavailable = await MarketService.getForecast({ commodity: 'Tomato', market: 'Bengaluru' });
      assert.equal(unavailable.available, false);
      assert.match(unavailable.reason, /baseline metrics/);

      forecastMode = 'available';
      const available = await MarketService.getForecast({ commodity: 'Tomato', market: 'Bengaluru' });
      assert.equal(available.available, true);
      if (available.available) {
        assert.equal(available.data.projectedPrice, 1910);
      }

      forecastMode = 'expired';
      const sessionEventsBeforeForecast = globalThis.sessionExpiredEvents;
      await assert.rejects(() => MarketService.getForecast({ commodity: 'Tomato', market: 'Bengaluru' }));
      assert.equal(globalThis.localStorage.getItem('token'), null);
      assert.equal(globalThis.sessionExpiredEvents, sessionEventsBeforeForecast + 1);
    } finally {
      restore();
    }
  });

  test('Phase 7: diseaseService submits imageBase64 and preserves confidence calibration fields', async () => {
    const uploadProgress = [];
    const restore = installMockAdapter(async (config) => {
      assert.equal(config.url, '/ai/disease/detect');
      config.onUploadProgress?.({ loaded: 50, total: 100 });
      return {
        data: {
          success: true,
          data: {
            predicted_crop: 'Tomato',
            predicted_condition: 'Early_blight',
            is_healthy: false,
            confidence_score: 0.52,
            confidence_tier: 'UNCERTAIN_LOW_CONFIDENCE',
            requires_expert_verification: true,
            uncertainty_advisory: 'Low confidence; consult KVK.',
            crop_compatibility: 'matched_or_not_provided',
            model_version: 'liriope/PlantDiseaseDetection@1f17a46',
            architecture: 'EfficientNetB4',
            model_limitations: 'Trained on PlantVillage 38 classes.',
            top_predictions: [
              { raw_class: 'Tomato___Early_blight', crop: 'Tomato', condition: 'Early blight', is_healthy: false, confidence_score: 0.52 },
            ],
            gradcam_heatmap_base64: null,
            gradcam_warning: 'Low confidence heatmap',
          },
        },
      };
    });

    try {
      const pred = await diseaseService.analyzeImage(
        { imageBase64: 'data:image/jpeg;base64,abc', cropName: 'Tomato' },
        (percent) => uploadProgress.push(percent),
      );
      assert.equal(pred.confidence_tier, 'UNCERTAIN_LOW_CONFIDENCE');
      assert.equal(pred.requires_expert_verification, true);
      assert.deepEqual(uploadProgress, [50]);
    } finally {
      restore();
    }
  });

  test('Phase 8: aiGatewayService preserves citations/abstention and refuses retrying 403 errors', async () => {
    let calledUrls = [];
    let mode = 'grounded';
    const restore = installMockAdapter(async (config) => {
      calledUrls.push(config.url);
      if (mode === 'forbidden') {
        const err = new Error('Forbidden');
        err.response = { status: 403, data: { message: 'AI assistance is disabled in settings.' } };
        throw err;
      }
      if (mode === 'rag_down' && config.url === '/ai/rag/chat') {
        const err = new Error('Service Unavailable');
        err.response = { status: 503, data: { message: 'RAG unavailable' } };
        throw err;
      }
      if (config.url === '/ai/chat') {
        return { data: { success: true, data: { text: 'Fallback answer', model: 'gemini', citations: [], abstained: false } } };
      }
      return {
        data: {
          success: true,
          data: {
            reply: 'Use 1% Bordeaux mixture for koleroga.',
            model: 'AgriSense-Offline-RAG',
            abstained: false,
            fallbackUsed: true,
            fallbackReason: 'Gemini quota exceeded',
            citations: [{ id: 'cpcri_koleroga', title: 'Koleroga Control', publisher: 'ICAR-CPCRI' }],
          },
        },
      };
    });

    try {
      const res = await aiGatewayService.sendRagChat('How to control koleroga?', [], 'kn', undefined, 'user:f1:c1');
      assert.equal(res.fallbackUsed, true);
      assert.equal(res.citations?.length, 1);
      assert.equal(res.abstained, false);

      calledUrls = [];
      mode = 'forbidden';
      await assert.rejects(() => aiGatewayService.sendRagChat('Blocked question'));
      assert.deepEqual(calledUrls, ['/ai/rag/chat']);

      calledUrls = [];
      mode = 'rag_down';
      const fb = await aiGatewayService.sendRagChat('Fallback question');
      assert.deepEqual(calledUrls, ['/ai/rag/chat', '/ai/chat']);
      assert.equal(fb.fallbackUsed, true);
    } finally {
      restore();
    }
  });

  test('Dashboard & Calendar: single-request calendar overview & ActivityCard/FarmCard rendering', async () => {
    let calendarCalls = 0;
    const restore = installMockAdapter(async (config) => {
      if (config.url === '/calendar') {
        calendarCalls += 1;
        return {
          data: {
            data: [
              {
                id: 1,
                taskName: 'Spray Copper Oxychloride',
                eventDate: new Date().toISOString().slice(0, 10),
                isCompleted: true,
                completedAt: '2026-12-08T06:00:00Z',
                farmerCrop: { cropVariety: 'Nati', crop: { cropName: 'Tomato' }, parcel: { id: 7, parcelName: 'East Plot' } },
              },
            ],
          },
        };
      }
      return { data: { data: [] } };
    });

    try {
      const overview = await CalendarService.getOverview();
      assert.equal(calendarCalls, 1);
      assert.equal(overview.events[0].crop, 'Tomato');

      const activities = await dashboardService.getActivity();
      assert.equal(activities.length, 1);
      const html = renderToStaticMarkup(React.createElement(ActivityCard, { activity: activities[0] }));
      assert.match(html, /Spray Copper Oxychloride/);
      assert.match(html, /East Plot/);

      const farmHtml = renderToStaticMarkup(
        React.createElement(FarmCard, {
          farm: { id: '7', name: 'East Plot', location: '', area: 1, crop: 'Tomato', growthStage: 'Vegetative', status: 'Registered', healthScore: null, harvestCountdownDays: null },
          onViewDetails: () => {},
        }),
      );
      assert.match(farmHtml, /Location not recorded/);
      assert.doesNotMatch(farmHtml, /Maharashtra, India/);
    } finally {
      restore();
    }
  });

  test('i18n: English and Kannada UI strings resolve cleanly', async () => {
    await i18n.changeLanguage('en');
    assert.equal(i18n.t('Dashboard'), 'Dashboard');
    await i18n.changeLanguage('kn');
    assert.equal(i18n.t('Dashboard'), 'ಡ್ಯಾಶ್‌ಬೋರ್ಡ್');
    assert.equal(i18n.t('Ask AgriSense AI'), 'AgriSense AI ಅನ್ನು ಕೇಳಿ');
    await i18n.changeLanguage('en');
  });
});
