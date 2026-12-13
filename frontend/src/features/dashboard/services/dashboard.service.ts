import { GreetingData, RecommendationData } from '@/types/dashboard/Recommendation';
import { FarmData } from '@/types/dashboard/Farm';
import { WeatherData } from '@/types/dashboard/Weather';
import { MarketData } from '@/types/dashboard/Market';
import { TaskData } from '@/types/dashboard/Task';
import { ActivityData } from '@/types/dashboard/Activity';
import { apiClient } from '@/lib/axios';


class DashboardService {
  async getGreeting(): Promise<GreetingData> {
    const userStr = localStorage.getItem('user');
    let name = 'Farmer';
    if (userStr) {
      try {
        const u = JSON.parse(userStr);
        if (u.name) name = u.name;
        else if (u.email) name = u.email.split('@')[0];
      } catch {
        // Ignore malformed localStorage cache
      }
    }
    let location = 'Location not set';
    let lastAnalysisTime = 'No saved recommendation run';
    let weatherSummary = 'Add GPS coordinates to a parcel for live weather';
    try {
      const [profileRes, recRes, parcelsRes] = await Promise.allSettled([
        apiClient.get('/farmer-profile/me'),
        apiClient.get('/crop-recommendations/history', { params: { limit: 1 } }),
        apiClient.get('/land-parcels'),
      ]);
      if (profileRes.status === 'fulfilled') {
        const profile = profileRes.value.data?.data || {};
        location = [profile.district, profile.state].filter(Boolean).join(', ') || location;
      }
      if (recRes.status === 'fulfilled') {
        const latest = Array.isArray(recRes.value.data?.data) ? recRes.value.data.data[0] : null;
        if (latest?.createdAt) {
          lastAnalysisTime = `Last run: ${new Date(latest.createdAt).toLocaleDateString()}`;
        }
      }
      if (parcelsRes.status === 'fulfilled') {
        const parcels = parcelsRes.value.data?.data || [];
        const geo = parcels.find((item: any) => item.latitude != null && item.longitude != null);
        if (geo) {
          const w = await apiClient.get(`/weather/current/${encodeURIComponent(String(geo.id))}`);
          if (w.data?.temperature != null) {
            weatherSummary = `${Math.round(Number(w.data.temperature))}°C · ${w.data.weatherDescription || w.data.weatherCondition || 'Observed'}`;
          }
        }
      }
    } catch {
      /* keep explicit defaults */
    }
    return {
      userName: name,
      lastAnalysisTime,
      location,
      weatherSummary,
    };
  }

  async getRecommendation(): Promise<RecommendationData | null> {
    try {
      const { data } = await apiClient.get('/crop-recommendations/history', {
        params: { limit: 1 },
      });
      const latest = Array.isArray(data?.data) ? data.data[0] : null;
      if (!latest || !latest.topCrop) return null;

      return {
        title: `Latest Agronomic Pick (${latest.season}): ${latest.topCrop}`,
        description: `Evaluated via deterministic agronomic suitability engine (${latest.engineVersion}) with run status "${latest.status}". Review soil, rotation, and separate APMC market context before sowing.`,
        confidence: latest.topScore != null ? Number(latest.topScore) : 0,
        expectedProfitImpact: 'Market price assessed separately (not harvest profit)',
        primaryActionText: 'Open Recommendation Workbench',
        secondaryActionText: 'View Farm Parcels',
      };
    } catch {
      return null;
    }
  }

  async getFarms(): Promise<FarmData[]> {
      const response = await apiClient.get('/land-parcels');
      let cropResponseData: any[] = [];
      try {
        const cropResponse = await apiClient.get('/farmer-crops');
        cropResponseData = cropResponse.data?.data || [];
      } catch { /* show registered farms even when crop summaries are unavailable */ }
      const parcels = response.data?.data || [];
      const crops = cropResponseData;
      return parcels.map((p: any) => {
        const crop = crops.find((item: any) => String(item.parcelId) === String(p.id) && item.status === 'active');
        const harvestDate = crop?.expectedHarvestDate ? new Date(crop.expectedHarvestDate) : null;
        const harvestCountdownDays = harvestDate && Number.isFinite(harvestDate.getTime())
          ? Math.ceil((harvestDate.getTime() - new Date().setHours(0, 0, 0, 0)) / 86400000)
          : null;
        return ({
        id: String(p.id),
        name: p.parcelName || `Parcel ${p.id}`,
        location:
          [p.village, p.district, p.state].filter(Boolean).join(', ') ||
          [p.additionalMetadata?.district, p.additionalMetadata?.state].filter(Boolean).join(', ') ||
          'Location not recorded',
        area: p.calculatedAreaHectares != null ? Number(p.calculatedAreaHectares) : Number(p.areaAcres || 0) * 0.404685642,
        crop: crop?.crop?.cropName || crop?.cropVariety || 'No crop assigned',
        growthStage: crop?.growthStage || 'Not recorded',
        status: 'Registered' as const,
        healthScore: p.additionalMetadata?.healthScore == null ? null : Number(p.additionalMetadata.healthScore),
        harvestCountdownDays,
      }); });
  }

  async getWeather(): Promise<WeatherData | null> {
    const response = await apiClient.get('/land-parcels');
    const parcel = (response.data?.data || []).find((item: any) => item.latitude != null && item.longitude != null && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)));
    if (!parcel) return null;
    const { data } = await apiClient.get(`/weather/current/${parcel.id}`);
    return {
      temperature: data.temperature,
      condition: data.weatherDescription || data.weatherCondition,
      humidity: data.humidity,
      windSpeed: Math.round(Number(data.windSpeed) * 3.6),
      rainfallMm: data.rainfall,
      pressureHpa: data.pressure,
      impactSummary: `Observation from ${data.source} · ${new Date(data.timestamp).toLocaleString()}`,
      isAlert: false,
    };
  }

  async getMarket(): Promise<MarketData[]> {
    let rows: any[] = [];
    try {
      const { data: personalized } = await apiClient.get('/market/personalized', {
        params: { includeNearby: true, limit: 12 },
      });
      if (Array.isArray(personalized?.prices)) {
        rows = personalized.prices;
      }
    } catch {
      // Fallback to /market/prices if personalized endpoint is unavailable
    }
    if (!rows.length) {
      const { data: profileResponse } = await apiClient.get('/farmer-profile/me');
      const profile = profileResponse?.data || {};
      const { data } = await apiClient.get('/market/prices', { params: {
        district: profile.district && profile.district !== 'Default' ? profile.district : undefined,
        state: profile.state && profile.state !== 'Default' ? profile.state : undefined,
        limit: 12,
      } });
      rows = Array.isArray(data) ? data : [];
    }
    return rows.filter((record: any) => record.isOutlier !== true).map((record: any) => ({
      commodity: record.commodity,
      currentPrice: Number(record.modalPrice),
      market: record.market,
      district: record.district || '',
      state: record.state || '',
      unit: record.unit || 'Unknown',
      date: record.date,
      source: record.source || 'Unspecified',
      retrievedAt: record.retrievedAt,
      freshnessStatus: record.freshnessStatus || 'unknown',
      dataTier: record.dataTier,
      matchScope: record.matchScope,
      matchesRegisteredCrop: record.matchesRegisteredCrop === true,
      isVerified: record.isVerified === true,
    }));
  }

  async getTasks(): Promise<TaskData[]> {
      const response = await apiClient.get('/calendar');
      const events = response.data?.data || [];
      return events.map((e: any) => ({
        id: String(e.id),
        title: e.taskName || 'Untitled registered activity',
        location: e.farmerCrop?.parcel?.parcelName || 'Location not recorded',
        date: e.eventDate,
        priority: e.priority ? (e.priority[0].toUpperCase() + e.priority.slice(1)) : 'Not recorded',
        status: e.isCompleted ? 'Completed' : 'Pending'
      }));
  }

  async getActivity(): Promise<ActivityData[]> {
    const response = await apiClient.get('/calendar');
    const events = response.data?.data || [];
    const completed = events.filter((e: any) => e.isCompleted);
    return completed.map((e: any) => ({
      id: String(e.id),
      time: e.completedAt || e.eventDate ? new Date(e.completedAt || e.eventDate).toLocaleDateString() : 'Recorded',
      description: `${e.taskName || 'Field activity'}${e.farmerCrop?.parcel?.parcelName ? ` · ${e.farmerCrop.parcel.parcelName}` : ''}`,
      type: /harvest/i.test(e.taskName || '') ? 'harvest' : 'system',
    }));
  }
}

export const dashboardService = new DashboardService();
