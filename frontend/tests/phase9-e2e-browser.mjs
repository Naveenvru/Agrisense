import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge executable found for Puppeteer E2E test.');
}

function startStaticDistServer() {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];
    let filePath = path.join(distDir, cleanPath === '/' ? 'index.html' : cleanPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function createMockApiResponse(urlStr, method) {
  const u = new URL(urlStr);
  const p = u.pathname;
  if (p === '/auth/profile') {
    return { status: 200, body: { id: 'farmer-1', email: 'ramesh@agrisense.test', name: 'Ramesh', role: 'farmer', preferredLanguage: 'en' } };
  }
  if (p === '/settings') {
    return { status: 200, body: { userId: 'farmer-1', theme: 'dark', accentTheme: 'farm', units: 'metric', language: 'en', aiAssistanceEnabled: true, personalizedRecommendationsEnabled: true } };
  }
  if (p === '/farmer-profile/me') {
    return { status: 200, body: { data: { id: 1, district: 'Hassan', state: 'Karnataka', village: 'Belur', totalLandArea: 3.5 } } };
  }
  if (p === '/geoboundary/current') {
    return { status: 200, body: { districtName: 'Hassan', stateName: 'Karnataka', administrativeBoundaryReference: 'KA-HAS', resolutionLevel: 'district' } };
  }
  if (p === '/land-parcels') {
    return {
      status: 200,
      body: {
        data: [
          {
            id: 101,
            parcelName: 'Belur North Plot',
            district: 'Hassan',
            state: 'Karnataka',
            soilType: 'Red Loamy',
            irrigationType: 'Drip',
            areaAcres: 3.5,
            calculatedAreaAcres: 3.5,
            calculatedAreaHectares: 1.42,
            latitude: 13.162,
            longitude: 75.864,
            locationAccuracy: 'gps',
          },
        ],
      },
    };
  }
  if (p === '/farmer-crops') {
    return {
      status: 200,
      body: { data: [{ id: 501, parcelId: 101, cropId: 4, cropVariety: 'GPU-28', status: 'active', growthStage: 'Vegetative', sowingDate: '2026-07-20', expectedHarvestDate: '2026-11-20', crop: { id: 4, cropName: 'Ragi' } }] },
    };
  }
  if (p === '/calendar') {
    const today = new Date().toISOString().slice(0, 10);
    return {
      status: 200,
      body: {
        data: [
          { id: 1, taskName: 'Check drip filter & soil moisture', eventDate: today, isCompleted: false, priority: 'High', farmerCrop: { cropVariety: 'GPU-28', crop: { cropName: 'Ragi' }, parcel: { id: 101, parcelName: 'Belur North Plot' } } },
          { id: 2, taskName: 'Baseline sowing completed', eventDate: '2026-07-20', isCompleted: true, completedAt: '2026-07-20T09:00:00Z', priority: 'Medium', farmerCrop: { cropVariety: 'GPU-28', crop: { cropName: 'Ragi' }, parcel: { id: 101, parcelName: 'Belur North Plot' } } },
        ],
      },
    };
  }
  if (p === '/crop-recommendations/history') {
    return {
      status: 200,
      body: { data: [{ runId: 'run-1', parcelId: '101', season: 'Kharif', sowingMonth: 7, status: 'available', engineVersion: 'v4.0-rules', createdAt: '2026-12-07T10:00:00Z', topCrop: 'Ragi', topScore: 86 }] },
    };
  }
  if (p === '/crop-recommendations/analyze' || p === '/crop-recommendations/run-1') {
    return {
      status: 200,
      body: {
        data: {
          runId: 'run-1',
          parcelId: '101',
          parcelName: 'Belur North Plot',
          district: 'Hassan',
          state: 'Karnataka',
          season: 'Kharif',
          sowingMonth: 7,
          status: 'available',
          abstained: false,
          scoringDisclaimer: 'Deterministic rules-first agronomic suitability score (0-100); not a trained ML yield prediction.',
          engineVersion: 'v4.0-rules',
          scoringWeights: { soil: 0.3, agroClimate: 0.25, seasonAndRotation: 0.25, water: 0.2, hypothesisNote: 'Fixed agronomic weights' },
          createdAt: '2026-12-08T08:00:00Z',
          limitations: ['Verify local KVK variety availability before procurement.'],
          evidenceQuality: {
            soil: { domain: 'soil', sourceProvider: 'SoilGrids 250m', reliabilityTier: 'modeled-gridded', spatialResolution: '250m-grid', depthOrHorizon: '0-30cm', units: 'pH, %', observedAt: '2026-12-01', fetchedAt: '2026-12-08', freshnessStatus: 'fresh', completenessPct: 90, uncertaintySummary: null, warnings: [] },
            agroClimate: { domain: 'agroClimate', sourceProvider: 'ICAR Normals', reliabilityTier: 'official-census', spatialResolution: 'district', depthOrHorizon: 'Kharif', units: 'mm, C', observedAt: '2026-01-01', fetchedAt: '2026-12-08', freshnessStatus: 'fresh', completenessPct: 100, uncertaintySummary: null, warnings: [] },
            shortTermWeather: { domain: 'shortTermWeather', sourceProvider: 'OpenWeather', reliabilityTier: 'short-term-forecast', spatialResolution: 'parcel-point', depthOrHorizon: '5-day', units: 'C, mm', observedAt: '2026-12-08', fetchedAt: '2026-12-08', freshnessStatus: 'fresh', completenessPct: 100, uncertaintySummary: null, warnings: [] },
            rotation: { domain: 'rotation', sourceProvider: 'FarmerCrop DB', reliabilityTier: 'farmer-reported', spatialResolution: 'parcel-point', depthOrHorizon: '2 cycles', units: 'crops', observedAt: '2026-12-08', fetchedAt: '2026-12-08', freshnessStatus: 'fresh', completenessPct: 100, uncertaintySummary: null, warnings: [] },
          },
          recommendations: [
            {
              cropId: 'ragi', cropName: 'Ragi', scientificName: 'Eleusine coracana', cropCategory: 'Millet', durationDays: 115, agronomicProfileId: 'p1', varietyGroup: 'GPU-28', agroClimaticZone: 'Southern Dry', profileVersion: '1.0', profileValidationStatus: 'verified', agronomicRank: 1, eligibility: 'eligible', agronomicSuitabilityScore: 86, agronomicCompletenessPct: 92,
              agronomicFactorScores: { soil: 88, agroClimate: 90, seasonAndRotation: 82, water: 84 },
              rotationAssessment: { previousCrop: 'Black Gram', compatibility: 'beneficial-rotation', gapSeasonsObserved: 1, notes: 'Legume rotation improves nitrogen availability.' },
              marketAssessment: { status: 'observed-only', district: 'Hassan', state: 'Karnataka', modalPriceInrPerQuintal: 3400, minPriceInrPerQuintal: 3100, maxPriceInrPerQuintal: 3650, volatilityCv: 0.08, recordCount: 12, latestObservedDate: '2026-12-07', shortTermPriceSignal: { available: false, horizonDays: null, forecastTargetDate: null, projectedModalPrice: null, priceChangePct: null, trendDirection: null, modelId: null, validationR2: null, validationWape: null, disclaimer: 'Spot prices only', unavailableReason: 'No validated ML forecast registered' }, sources: ['AGMARKNET'], disclaimer: 'Spot prices shown separately.' },
              reasons: ['Suitable pH 6.2 and Kharif timing for Hassan district.'], risks: ['Check drainage during heavy rainfall events.'], missingEvidence: [],
            },
          ],
          ineligibleOrInsufficient: [],
          explanation: { summaryText: 'Ragi GPU-28 fits Hassan Kharif rainfall and red loamy soil.', provider: 'deterministic', language: 'en', citations: [{ title: 'UASB Ragi Package of Practices', publisher: 'GKVK Bengaluru' }], generatedAt: '2026-12-08T08:00:00Z' },
        },
      },
    };
  }
  if (p.startsWith('/weather/current')) {
    return { status: 200, body: { parcelId: '101', district: 'Hassan', state: 'Karnataka', timestamp: '2026-12-08T08:00:00Z', timestampIst: '2026-12-08 13:30 IST', temperature: 27.4, feelsLike: 28.0, humidity: 64, rainfall: 0, windSpeed: 3.2, pressure: 1013, weatherCondition: 'Clear', weatherDescription: 'clear sky', source: 'openweather', dataClassification: 'current_observation', freshnessStatus: 'fresh' } };
  }
  if (p.startsWith('/weather/regional/current')) {
    return { status: 200, body: { regionId: 'KA-HAS', geographicResolutionLevel: 'district', district: 'Hassan', state: 'Karnataka', timestamp: '2026-12-08T08:00:00Z', temperature: 27.1, feelsLike: 27.8, humidity: 65, rainfall: 0, windSpeed: 3.0, pressure: 1013, weatherCondition: 'Clear', weatherDescription: 'clear sky', source: 'openweather', stale: false } };
  }
  if (p.startsWith('/weather/forecast')) {
    return { status: 200, body: { parcelId: '101', source: 'openweather', dataClassification: 'short_term_forecast', climatologyDisclaimer: 'Short-term 5-day forecast only.', freshnessStatus: 'fresh', forecasts: [{ forecastDate: '2026-12-09T12:00:00Z', forecastDateIst: '09 Dec 17:30 IST', temperature: 26.8, feelsLike: 27.0, humidity: 68, rainProbability: 20, rainfall: 0, windSpeed: 2.9, weatherCondition: 'Clouds', weatherDescription: 'few clouds', weatherIcon: '02d' }] } };
  }
  if (p.startsWith('/weather/history')) {
    return { status: 200, body: { parcelId: '101', startDate: '2026-12-01', endDate: '2026-12-08', historySourceType: 'application_collected_observations', dataClassification: 'historical_observations', historicalLimitation: 'Collected application observations only.', timezone: 'Asia/Kolkata', history: [{ timestamp: '2026-12-07T08:00:00Z', temperature: 26.5, humidity: 66, rainfall: 0.4, windSpeed: 2.4, pressure: 1012, weatherCondition: 'Clouds' }] } };
  }
  if (p.startsWith('/soil/parcels/')) {
    return {
      status: 200,
      body: {
        parcelId: '101', locationAccuracy: 'gps', reportedSoilType: 'Red Loamy',
        soil: {
          topsoil: { pH: 6.2, sandPercent: 48, clayPercent: 24, siltPercent: 28, organicCarbonGPerKg: 7.2, nitrogenGPerKg: 1.0, bulkDensityGPerCm3: 1.33 },
          subsoil: null, depthsReturned: ['0-5cm', '15-30cm'], hasSubsoilDepth: true,
          uncertainty: { pHIqrWidth: 0.5, sandIqrWidth: 8, clayIqrWidth: 6 },
          spatialResolutionMeters: 250, source: 'ISRIC SoilGrids v2', measurementType: 'modeled_spatial_estimate',
          cacheStatus: 'fresh_persistent_cache', retrievedAt: '2026-12-08T07:00:00Z',
        },
      },
    };
  }
  if (p === '/market/prices') {
    return {
      status: 200,
      body: [
        { _id: 'm1', commodity: 'Tomato', market: 'Bengaluru APMC', district: 'Bengaluru', state: 'Karnataka', date: '2026-12-07T00:00:00Z', minPrice: 1400, modalPrice: 1850, maxPrice: 2200, unit: 'Quintal', variety: 'Hybrid', grade: 'FAQ', source: 'AGMARKNET', provenanceTier: 'official', isVerified: true, freshnessStatus: 'fresh', qualityScore: 95, retrievedAt: '2026-12-07T11:00:00Z' },
        { _id: 'm2', commodity: 'Tomato', market: 'Bengaluru APMC', district: 'Bengaluru', state: 'Karnataka', date: '2026-12-08T00:00:00Z', minPrice: 1500, modalPrice: 1920, maxPrice: 2300, unit: 'Quintal', variety: 'Hybrid', grade: 'FAQ', source: 'AGMARKNET', provenanceTier: 'official', isVerified: true, freshnessStatus: 'fresh', qualityScore: 96, retrievedAt: '2026-12-08T10:00:00Z' },
      ],
    };
  }
  if (p === '/market/personalized') {
    return {
      status: 200,
      body: {
        location: { state: 'Karnataka', district: 'Hassan', taluk: 'Belur', village: 'Belur', source: 'registered-farm', provider: 'profile-authoritative', nearbyDistricts: [] },
        registeredCrops: ['Ragi'],
        acquisition: { provider: 'data.gov.in AGMARKNET', configured: false, deliveryMode: 'historical_fallback', liveRefreshAttempted: false, liveRefreshSucceeded: false, outcome: 'credentials_missing', lastAttemptAt: null, lastSuccessAt: null, lastError: null },
        summary: { totalReturned: 0, districtMatches: 0, nearbyMatches: 0, stateMatches: 0, cropMatches: 0, liveCount: 0, cachedCount: 0, historicalCount: 0 },
        prices: [],
      },
    };
  }
  if (p === '/market/trends') {
    return { status: 200, body: [{ _id: 'tr1', district: 'Bengaluru', state: 'Karnataka', period: 'daily', startDate: '2026-12-07', endDate: '2026-12-08', avgPrice: 1920, priceChangePct: 3.78, unit: 'Quintal', trend: 'rising', observationCount: 2, source: 'AGMARKNET', computedAt: '2026-12-08T10:05:00Z' }] };
  }
  if (p === '/market/arrivals') {
    return { status: 200, body: [] };
  }
  if (p === '/market/forecast') {
    return { status: 503, body: { message: 'Forecast unavailable: registered model lacks validated baseline metrics.' } };
  }
  if (p === '/notifications/preferences/history') {
    return { status: 200, body: [{ id: 'nj-1', category: 'weather_alert', scheduledAt: '2026-12-08T06:00:00Z', status: 'delivered', retryCount: 0 }] };
  }
  if (p === '/ai/rag/chat' && method === 'POST') {
    return {
      status: 200,
      body: {
        success: true,
        data: {
          reply: 'Apply 1% Bordeaux mixture before monsoon onset per ICAR-CPCRI advisory.',
          model: 'AgriSense-Offline-RAG',
          abstained: false,
          fallbackUsed: true,
          fallbackReason: 'Gemini offline; answered via grounded BGE-M3 RAG.',
          citations: [{ id: 'cpcri_koleroga', title: 'Arecanut Koleroga Management', publisher: 'ICAR-CPCRI', crop: 'Arecanut' }],
        },
      },
    };
  }
  if (p === '/ai/disease/detect' && method === 'POST') {
    return {
      status: 200,
      body: {
        success: true,
        data: {
          predicted_crop: 'Tomato',
          predicted_condition: 'Early blight',
          is_healthy: false,
          confidence_score: 0.52,
          confidence_tier: 'UNCERTAIN_LOW_CONFIDENCE',
          uncertainty_advisory: 'Low model score; consult a local agricultural extension officer.',
          requires_expert_verification: true,
          crop_compatibility: 'matched_or_not_provided',
          model_version: 'liriope/PlantDiseaseDetection@1f17a46',
          architecture: 'EfficientNetB4',
          model_limitations: 'PlantVillage screening only; not a field diagnosis.',
          top_predictions: [{ raw_class: 'Tomato___Early_blight', crop: 'Tomato', condition: 'Early blight', is_healthy: false, confidence_score: 0.52 }],
          gradcam_heatmap_base64: null,
          gradcam_warning: null,
        },
      },
    };
  }
  return { status: 200, body: { data: [] } };
}

const executablePath = findBrowserExecutable();
const { server, baseUrl } = await startStaticDistServer();
const diseaseFixturePath = path.join(os.tmpdir(), `agrisense-phase9-leaf-${process.pid}.png`);
fs.writeFileSync(
  diseaseFixturePath,
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7ZkAAAAASUVORK5CYII=', 'base64'),
);
const browser = await puppeteer.launch({
  executablePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
});

const consoleErrors = [];
const pageErrors = [];

try {
  const page = await browser.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    const parsedUrl = new URL(url);
    const apiPrefixes = [
      '/auth', '/settings', '/farmer-profile', '/geoboundary', '/land-parcels',
      '/farmer-crops', '/calendar', '/crop-recommendations', '/weather', '/soil',
      '/market', '/notifications', '/ai',
    ];
    const isSameOriginApiRequest = parsedUrl.origin === baseUrl && apiPrefixes.some(
      (prefix) => parsedUrl.pathname === prefix || parsedUrl.pathname.startsWith(`${prefix}/`),
    );
    const isConfiguredApiOrigin = parsedUrl.origin === 'http://localhost:5000' || parsedUrl.origin === 'http://127.0.0.1:5000';
    const isApiTransportRequest = req.resourceType() === 'xhr' || req.resourceType() === 'fetch';
    if (isApiTransportRequest && (isSameOriginApiRequest || isConfiguredApiOrigin)) {
      const mocked = createMockApiResponse(url, req.method());
      return req.respond({
        status: mocked.status,
        contentType: 'application/json',
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        },
        body: JSON.stringify(mocked.body),
      });
    }
    return req.continue();
  });

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('token', 'e2e-jwt-token');
    localStorage.setItem('user', JSON.stringify({ id: 'farmer-1', email: 'ramesh@agrisense.test', name: 'Ramesh', role: 'farmer' }));
  });

  const routesToVerify = [
    { route: '/dashboard', assertText: 'Belur North Plot' },
    { route: '/recommendations', assertText: 'Crop Recommendation Workbench' },
    { route: '/weather', assertText: 'Parcel Soil Intelligence Profile' },
    { route: '/market', assertText: 'Market Intelligence' },
    { route: '/disease', assertText: 'AI Disease Image Classification' },
    { route: '/calendar', assertText: 'Check drip filter' },
    { route: '/farm', assertText: 'Belur North Plot' },
    { route: '/help', assertText: 'Kisan Call Center' },
  ];

  // 1. Desktop (1440x900) checks + broken image verification
  await page.setViewport({ width: 1440, height: 900 });
  for (const item of routesToVerify) {
    await page.goto(`${baseUrl}${item.route}`, { waitUntil: 'networkidle0' });
    try {
      await page.waitForFunction(
        (needle) => document.body.innerText.includes(needle),
        { timeout: 10000 },
        item.assertText,
      );
    } catch (error) {
      const visibleText = await page.evaluate(() => document.body.innerText.slice(0, 600));
      throw new Error(`Route ${item.route} did not show "${item.assertText}". Current URL: ${page.url()}. Visible text: ${visibleText}. Browser errors: ${consoleErrors.join(' | ')}`, { cause: error });
    }
    await page.evaluate(async () => {
      const localImages = Array.from(document.images).filter((img) => img.src.startsWith(window.location.origin));
      localImages.forEach((img) => { img.loading = 'eager'; });
      await Promise.all(localImages.map((img) => img.decode().catch(() => undefined)));
    });
    const layoutMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      brokenImages: Array.from(document.images)
        .filter((img) => img.src.startsWith(window.location.origin) && img.complete && img.naturalWidth === 0)
        .map((img) => img.src),
    }));
    assert.deepEqual(layoutMetrics.brokenImages, [], `Broken local assets on ${item.route}: ${layoutMetrics.brokenImages.join(', ')}`);
    assert.ok(layoutMetrics.scrollWidth <= layoutMetrics.innerWidth + 4, `Desktop horizontal overflow on ${item.route}: ${layoutMetrics.scrollWidth} > ${layoutMetrics.innerWidth}`);
  }

  // 2. Interactive Crop Recommendation Analysis flow
  await page.goto(`${baseUrl}/recommendations`, { waitUntil: 'networkidle0' });
  const recClicked = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find((b) => b.textContent?.includes('Run Agronomic Analysis'));
    target?.click();
    return Boolean(target);
  });
  assert.ok(recClicked);
  await page.waitForFunction(() => document.body.innerText.includes('Ragi') && document.body.innerText.includes('UASB Ragi Package of Practices'), { timeout: 10000 });

  // 3. Disease image selection, upload, and prediction result using a mocked API.
  await page.goto(`${baseUrl}/disease`, { waitUntil: 'networkidle0' });
  const imageInput = await page.$('#crop-photo-file');
  assert.ok(imageInput, 'Disease image input is present');
  await imageInput.uploadFile(diseaseFixturePath);
  await page.waitForFunction(() => document.body.innerText.includes('Run Disease Detection Scan'), { timeout: 5000 });
  const diseaseClicked = await page.evaluate(() => {
    const target = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes('Run Disease Detection Scan'));
    target?.click();
    return Boolean(target);
  });
  assert.ok(diseaseClicked);
  await page.waitForFunction(() => document.body.innerText.includes('Tomato') && document.body.innerText.includes('not calibrated field accuracy'), { timeout: 10000 });

  // 4. Interactive AI Chat Drawer (sources + fallback notice)
  const openedAi = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find((b) => (b.getAttribute('aria-label') || b.textContent || '').toLowerCase().includes('ai') || b.textContent?.includes('Open AI Assistant'));
    target?.click();
    return Boolean(target);
  });
  if (openedAi) {
    await page.waitForFunction(() => document.body.innerText.includes('Grounded RAG'), { timeout: 5000 });
    const promptClicked = await page.evaluate(() => {
      const promptBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('arecanut koleroga'));
      promptBtn?.click();
      return Boolean(promptBtn);
    });
    assert.ok(promptClicked, 'Suggested arecanut question is present');
    try {
      await page.waitForFunction(
        () => {
          const text = document.body.innerText.toLowerCase();
          return text.includes('sources returned') && text.includes('backup response route');
        },
        { timeout: 8000 },
      );
    } catch (error) {
      const visibleText = await page.evaluate(() => document.body.innerText.slice(-1000));
      throw new Error(`Chat response did not show returned sources and fallback status. Visible text: ${visibleText}`, { cause: error });
    }
  } else {
    throw new Error('AI assistant launcher was not found.');
  }

  // 5. Mobile (390x844) responsive checks across key pages
  await page.setViewport({ width: 390, height: 844 });
  for (const item of ['/dashboard', '/recommendations', '/weather', '/market', '/disease']) {
    await page.goto(`${baseUrl}${item}`, { waitUntil: 'networkidle0' });
    const mobileOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(mobileOverflow.scrollWidth <= mobileOverflow.innerWidth + 4, `Mobile horizontal overflow on ${item}: ${mobileOverflow.scrollWidth} > ${mobileOverflow.innerWidth}`);
  }

  assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join(' | ')}`);
  console.log(JSON.stringify({
    status: 'PASSED',
    desktopRoutesVerified: routesToVerify.length,
    mobileRoutesVerified: 5,
    interactiveRecTested: recClicked,
    diseaseUploadTested: diseaseClicked,
    interactiveAiDrawerTested: openedAi,
    consoleErrorCount: consoleErrors.length,
  }));
} finally {
  await browser.close();
  server.close();
  fs.rmSync(diseaseFixturePath, { force: true });
}
