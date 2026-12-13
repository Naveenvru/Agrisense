import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRegion } from '@/context/RegionContext';
import { PageHeader } from '@/components/common/PageHeader';
import {
  MarketArrivalRecord,
  MarketForecastResult,
  MarketPriceRecord,
  MarketPriceStats,
  MarketQuery,
  MarketService,
  MarketTrendRecord,
  PersonalizedMarketResponse,
} from '../services/MarketService';
import { Search, RefreshCw, TrendingUp, ShieldCheck, AlertTriangle } from 'lucide-react';
import { PageTransition } from '@/components/common/PageTransition';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const dateString = (date: Date) => date.toISOString().slice(0, 10);

function extractApiError(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { response?: { data?: { message?: unknown } }; message?: unknown };
    if (typeof e.response?.data?.message === 'string' && e.response.data.message.trim()) {
      return e.response.data.message;
    }
    if (typeof e.message === 'string' && e.message.trim()) return e.message;
  }
  return fallback;
}

export function MarketPage() {
  const today = useMemo(() => new Date(), []);
  const ninetyDaysAgo = useMemo(() => {
    const d = new Date(today);
    d.setDate(today.getDate() - 90);
    return d;
  }, [today]);

  const [form, setForm] = useState<MarketQuery>({
    commodity: '',
    startDate: dateString(ninetyDaysAgo),
    endDate: dateString(today),
    limit: 200,
  });
  const [records, setRecords] = useState<MarketPriceRecord[]>([]);
  const [trends, setTrends] = useState<MarketTrendRecord[]>([]);
  const [arrivals, setArrivals] = useState<MarketArrivalRecord[]>([]);
  const [priceStats, setPriceStats] = useState<MarketPriceStats | null>(null);
  const [forecast, setForecast] = useState<MarketForecastResult | null>(null);
  const [forecastError, setForecastError] = useState('');
  const [trendError, setTrendError] = useState('');
  const [arrivalError, setArrivalError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [personalized, setPersonalized] = useState<PersonalizedMarketResponse | null>(null);
  const [cropOnly, setCropOnly] = useState(false);
  const [includeNearby, setIncludeNearby] = useState(true);
  const { region, loading: regionLoading, error: regionError, setExplicitRegion } = useRegion();
  const initialFetchedRef = useRef(false);

  const fetchPersonalized = useCallback(async (opts?: { commodity?: string; district?: string; state?: string; cropOnly?: boolean; includeNearby?: boolean; refresh?: boolean }) => {
    setLoading(true);
    setError('');
    setSearched(true);
    setTrendError('');
    setArrivalError('');
    setPriceStats(null);
    setForecast(null);
    setForecastError('');
    try {
      const resp = await MarketService.getPersonalized({
        commodity: opts?.commodity?.trim() || undefined,
        district: opts?.district?.trim() || undefined,
        state: opts?.state?.trim() || undefined,
        includeNearby: opts?.includeNearby ?? includeNearby,
        cropOnly: opts?.cropOnly ?? cropOnly,
        refresh: opts?.refresh === true,
        limit: 100,
      });
      setPersonalized(resp);
      setRecords(resp.prices || []);
      setTrends([]);
      setArrivals([]);
      setForm((prev) => ({
        ...prev,
        state: resp.location.state || prev.state || '',
        district: resp.location.district || prev.district || '',
      }));
    } catch (err: unknown) {
      setRecords([]);
      setTrends([]);
      setArrivals([]);
      setError(extractApiError(err, 'Market records could not be loaded. Check the connection and try again.'));
    } finally {
      setLoading(false);
    }
  }, [cropOnly, includeNearby]);

  const fetchPrices = useCallback(async (queryPayload: MarketQuery) => {
    setLoading(true);
    setError('');
    setSearched(true);
    setTrendError('');
    setArrivalError('');
    setPriceStats(null);
    setForecast(null);
    setForecastError('');

    try {
      const result = await MarketService.getPrices(queryPayload);
      setRecords(result);
      setTrends([]);
      setArrivals([]);

      const commodity = queryPayload.commodity?.trim();
      const market = queryPayload.market?.trim();
      if (commodity && market) {
        const selection = {
          commodity,
          market,
          district: queryPayload.district?.trim() || undefined,
          state: queryPayload.state?.trim() || undefined,
          limit: 10,
        };
        const [trendsRes, arrivalsRes, statsRes, forecastRes] = await Promise.allSettled([
          MarketService.getTrends(selection),
          MarketService.getArrivals(selection),
          MarketService.getPriceStats({
            commodity,
            market,
            startDate: queryPayload.startDate,
            endDate: queryPayload.endDate,
          }),
          MarketService.getForecast({
            commodity,
            market,
            state: queryPayload.state?.trim() || undefined,
            horizonDays: 7,
          }),
        ]);

        if (trendsRes.status === 'fulfilled') {
          setTrends(trendsRes.value);
        } else {
          setTrendError(extractApiError(trendsRes.reason, 'Market trend series could not be loaded.'));
        }

        if (arrivalsRes.status === 'fulfilled') {
          setArrivals(arrivalsRes.value);
        } else {
          setArrivalError(extractApiError(arrivalsRes.reason, 'Market arrival quantities could not be loaded.'));
        }

        if (statsRes.status === 'fulfilled') {
          setPriceStats(statsRes.value);
        }

        if (forecastRes.status === 'fulfilled') {
          setForecast(forecastRes.value);
        } else {
          setForecastError(extractApiError(forecastRes.reason, 'Forecast could not be loaded.'));
        }
      }
    } catch (err: unknown) {
      setRecords([]);
      setTrends([]);
      setArrivals([]);
      setError(extractApiError(err, 'Market records could not be loaded. Check the connection and try again.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (regionLoading || initialFetchedRef.current) return;
    initialFetchedRef.current = true;
    const initialQuery: MarketQuery = region
      ? {
          commodity: '',
          startDate: dateString(ninetyDaysAgo),
          endDate: dateString(today),
          limit: 200,
          state: region.stateName || '',
          district: region.districtName || '',
        }
      : {
          commodity: '',
          startDate: dateString(ninetyDaysAgo),
          endDate: dateString(today),
          limit: 200,
        };
    setForm(initialQuery);
    void fetchPersonalized({
      state: region?.stateName || undefined,
      district: region?.districtName || undefined,
      includeNearby: true,
    });
  }, [region, regionLoading, ninetyDaysAgo, today, fetchPersonalized]);

  const runQuery = async (event?: FormEvent) => {
    event?.preventDefault();
    if (form.state || form.district) {
      void setExplicitRegion({ stateName: form.state, districtName: form.district });
    }
    await fetchPrices(form);
  };

  const setField = (key: keyof MarketQuery, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const chartSeries = useMemo(() => {
    if (records.length < 2) return null;
    const validRecords = records.filter((r) => r.isOutlier !== true && Number.isFinite(Number(r.modalPrice)));
    const commodities = new Set(validRecords.map((r) => r.commodity));
    const units = new Set(validRecords.map((r) => r.unit));
    const markets = new Set(validRecords.map((r) => r.market));
    if (commodities.size !== 1 || units.size !== 1 || markets.size !== 1 || validRecords.length < 2) {
      return null;
    }
    const sorted = [...validRecords].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    return {
      commodity: sorted[0].commodity,
      market: sorted[0].market,
      unit: sorted[0].unit,
      points: sorted.map((r) => ({
        date: new Date(r.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
        modalPrice: Number(r.modalPrice),
        minPrice: Number(r.minPrice),
        maxPrice: Number(r.maxPrice),
      })),
    };
  }, [records]);

  return (
    <PageTransition className="space-y-6 pb-16">
      <PageHeader
        title="Market Intelligence"
        description="Browse location-aware APMC market prices, nearby mandis, arrivals, and trends matched to your registered farm and crops. Live, cached, and historical observations are explicitly separated."
      />

      {personalized && (
        <section className="glass rounded-xl border border-border p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
                <span>
                  Farm Location: {[personalized.location.village, personalized.location.district, personalized.location.state].filter(Boolean).join(', ') || 'Unspecified'}
                </span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                  personalized.acquisition.deliveryMode === 'live'
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : personalized.acquisition.deliveryMode === 'cached'
                      ? 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                      : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                }`}>
                  {personalized.acquisition.deliveryMode === 'live'
                    ? 'Live Provider Data'
                    : personalized.acquisition.deliveryMode === 'cached'
                      ? 'Cached Fresh Data'
                      : 'Historical Archive Fallback'}
                </span>
              </div>
              <p className="text-xs text-text-secondary">
                Provider: <span className="font-medium text-text-primary">{personalized.acquisition.provider}</span>
                {' · '}
                {personalized.summary.districtMatches} district, {personalized.summary.nearbyMatches} nearby, {personalized.summary.stateMatches} state matches
                {personalized.acquisition.lastError ? ` · Notice: ${personalized.acquisition.lastError}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchPersonalized({ commodity: form.commodity, district: form.district, state: form.state, refresh: true })}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary hover:bg-surface/80 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh My Region
            </button>
          </div>
          {personalized.registeredCrops.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-text-secondary">Registered Crops:</span>
              <button
                type="button"
                onClick={() => {
                  setCropOnly(false);
                  setField('commodity', '');
                  void fetchPersonalized({ district: form.district, state: form.state, cropOnly: false });
                }}
                className={`rounded-full px-2.5 py-1 text-xs font-medium border ${!cropOnly && !form.commodity ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-text-secondary'}`}
              >
                All Local Mandis
              </button>
              <button
                type="button"
                onClick={() => {
                  setCropOnly(true);
                  setField('commodity', '');
                  void fetchPersonalized({ district: form.district, state: form.state, cropOnly: true });
                }}
                className={`rounded-full px-2.5 py-1 text-xs font-medium border ${cropOnly && !form.commodity ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-text-secondary'}`}
              >
                My Crops Only ({personalized.registeredCrops.join(', ')})
              </button>
              {personalized.registeredCrops.map((crop) => (
                <button
                  key={crop}
                  type="button"
                  onClick={() => {
                    setCropOnly(false);
                    setField('commodity', crop);
                    void fetchPersonalized({ commodity: crop, district: form.district, state: form.state, cropOnly: false });
                  }}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium border ${form.commodity?.toLowerCase() === crop.toLowerCase() ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-text-secondary'}`}
                >
                  {crop}
                </button>
              ))}
              <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeNearby}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setIncludeNearby(next);
                    void fetchPersonalized({ commodity: form.commodity, district: form.district, state: form.state, includeNearby: next });
                  }}
                />
                Include nearby districts
              </label>
            </div>
          )}
        </section>
      )}

      <form
        onSubmit={runQuery}
        className="glass rounded-xl border border-border p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <label className="text-xs text-text-secondary">
          Commodity
          <input
            value={form.commodity || ''}
            onChange={(e) => setField('commodity', e.target.value)}
            placeholder="All commodities or e.g. Tomato"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <label className="text-xs text-text-secondary">
          District
          <input
            value={form.district || ''}
            onChange={(e) => setField('district', e.target.value)}
            placeholder="Select district"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <label className="text-xs text-text-secondary">
          State
          <input
            value={form.state || ''}
            onChange={(e) => setField('state', e.target.value)}
            placeholder="Select state"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <label className="text-xs text-text-secondary">
          Market / APMC (optional)
          <input
            value={form.market || ''}
            onChange={(e) => setField('market', e.target.value)}
            placeholder="Market name"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <label className="text-xs text-text-secondary">
          From
          <input
            type="date"
            value={form.startDate || ''}
            onChange={(e) => setField('startDate', e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <label className="text-xs text-text-secondary">
          To
          <input
            type="date"
            value={form.endDate || ''}
            onChange={(e) => setField('endDate', e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          />
        </label>
        <div className="lg:col-span-2 flex items-end">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            {loading ? 'Loading observations…' : 'Search recorded prices'}
          </button>
        </div>
      </form>

      {(error || regionError) && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/5 p-4 text-sm text-error">
          {error || regionError}
        </div>
      )}
      {regionLoading && (
        <div className="rounded-xl border border-border p-4 text-sm text-text-secondary">
          Resolving analysis region…
        </div>
      )}
      {searched && !loading && !error && records.length === 0 && (
        <div className="glass rounded-xl border border-border p-8 text-center">
          <h2 className="font-bold text-text-primary">No recorded prices found</h2>
          <p className="mt-2 text-sm text-text-secondary">
            Try a wider date range or another market. No substitute or synthetic prices are shown when records are missing.
          </p>
        </div>
      )}

      {/* Historical Modal Price Trajectory Chart (single exact commodity/market/unit only) */}
      {chartSeries && (
        <section className="glass rounded-xl border border-border p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-text-primary">
                Observed Modal Price Trajectory — {chartSeries.commodity} ({chartSeries.market})
              </h2>
              <p className="text-xs text-text-secondary">
                Historical observations only · Unit: INR / {chartSeries.unit}
                {priceStats ? ` · Mean ₹${Number(priceStats.avgPrice).toLocaleString('en-IN')} (${priceStats.recordCount} obs)` : ''}
              </p>
            </div>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartSeries.points}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="modalPrice" name={`Modal (${chartSeries.unit})`} stroke="#10b981" strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Forecast Eligibility Section */}
      {searched && !loading && !error && form.commodity?.trim() && form.market?.trim() && (forecast || forecastError) && (
        <section className="glass rounded-xl border border-border p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" />
              <h2 className="font-bold text-text-primary">7-Day Price Forecast (Separate from Historical Observations)</h2>
            </div>
            {forecast?.available ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                Eligible Model: {forecast.data.modelId}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                Forecast Unavailable
              </span>
            )}
          </div>
          {forecastError ? (
            <p role="status" className="text-xs text-text-secondary">{forecastError}</p>
          ) : forecast?.available ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
              <div className="rounded-lg bg-surface/50 p-3">
                <span className="text-xs text-text-secondary">Projected modal ({forecast.data.forecastTargetDate})</span>
                <p className="mt-1 text-lg font-bold text-text-primary">
                  ₹{Number(forecast.data.projectedPrice).toLocaleString('en-IN')} / {forecast.data.priceUnit}
                </p>
              </div>
              <div className="rounded-lg bg-surface/50 p-3">
                <span className="text-xs text-text-secondary">Projected change</span>
                <p className="mt-1 font-semibold text-text-primary">
                  {forecast.data.priceChangePct >= 0 ? '+' : ''}
                  {forecast.data.priceChangePct.toFixed(2)}% ({forecast.data.trendDirection})
                </p>
              </div>
              <div className="rounded-lg bg-surface/50 p-3">
                <span className="text-xs text-text-secondary">Model validation</span>
                <p className="mt-1 text-xs text-text-primary">
                  R² {forecast.data.validationR2 ?? 'N/A'} · WAPE {forecast.data.validationWape ?? 'N/A'}% · MAE ₹{forecast.data.validationMae ?? 'N/A'}
                </p>
              </div>
              <div className="rounded-lg bg-surface/50 p-3">
                <span className="text-xs text-text-secondary">Baseline comparison</span>
                <p className="mt-1 text-xs text-text-primary">
                  {forecast.data.baselineModelFamily || 'N/A'} · {forecast.data.historyObservationCount ?? 0} verified obs
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-text-secondary">{forecast?.reason || 'Forecast is unavailable.'}</p>
          )}
        </section>
      )}

      {searched && !loading && !error && (
        <section className="glass rounded-xl border border-border p-5">
          <h2 className="font-bold text-text-primary">Historical price trends</h2>
          {trendError ? (
            <p role="status" className="mt-2 text-sm text-text-secondary">
              {trendError}
            </p>
          ) : !form.commodity?.trim() || !form.market?.trim() ? (
            <p className="mt-2 text-sm text-text-secondary">
              Select a commodity and market to view calculated trends.
            </p>
          ) : trends.length === 0 ? (
            <p className="mt-2 text-sm text-text-secondary">
              No trend is available yet. Trends require sufficient verified observations for this exact commodity, market, unit, variety and grade.
            </p>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              {trends.map((trend) => (
                <li key={trend._id} className="rounded-lg border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold capitalize text-text-primary">
                      {trend.period} · {trend.trend.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs text-text-secondary">{trend.observationCount} observations</span>
                  </div>
                  {trend.unavailableReason ? (
                    <p className="mt-2 text-xs text-amber-300">{trend.unavailableReason}</p>
                  ) : (
                    <>
                      <p className="mt-2 text-sm text-text-primary">
                        Average ₹{Number(trend.avgPrice).toLocaleString('en-IN')} / {trend.unit}
                      </p>
                      {(trend.previousAvgPrice != null || trend.priceChangeAbs != null) && (
                        <p className="text-xs text-text-secondary">
                          {trend.previousAvgPrice != null
                            ? `Previous ₹${Number(trend.previousAvgPrice).toLocaleString('en-IN')}`
                            : null}
                          {trend.previousAvgPrice != null && trend.priceChangeAbs != null ? ' · ' : null}
                          {trend.priceChangeAbs != null
                            ? `Change ${Number(trend.priceChangeAbs) >= 0 ? '+' : '-'}₹${Math.abs(Number(trend.priceChangeAbs)).toLocaleString('en-IN')}`
                            : null}
                        </p>
                      )}
                      <p className="text-xs text-text-secondary">
                        {[trend.variety, trend.grade, trend.district, trend.state].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-xs text-text-secondary">
                        {trend.priceChangePct == null
                          ? 'Change unavailable'
                          : `${Number(trend.priceChangePct).toFixed(2)}% vs previous period`}
                        {' · '}
                        {trend.source || 'Source unspecified'}
                      </p>
                      {trend.movingAverage7d != null && (
                        <p className="text-[11px] text-text-secondary">
                          7d MA: ₹{Number(trend.movingAverage7d).toLocaleString('en-IN')}
                          {trend.movingAverage30d != null ? ` · 30d MA: ₹${Number(trend.movingAverage30d).toLocaleString('en-IN')}` : ''}
                        </p>
                      )}
                    </>
                  )}
                  {trend.computedAt && (
                    <p className="mt-1 text-[11px] text-text-secondary">
                      Calculated {new Date(trend.computedAt).toLocaleString()}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {searched && !loading && !error && (
        <section className="glass rounded-xl border border-border p-5">
          <h2 className="font-bold text-text-primary">Market arrivals</h2>
          {arrivalError ? (
            <p role="status" className="mt-2 text-sm text-text-secondary">
              {arrivalError}
            </p>
          ) : !form.commodity?.trim() || !form.market?.trim() ? (
            <p className="mt-2 text-sm text-text-secondary">
              Select a commodity and market to check provider-supplied arrivals.
            </p>
          ) : arrivals.length === 0 ? (
            <p className="mt-2 text-sm text-text-secondary">
              Arrival quantities are unavailable for this selection. Zero arrivals are not inferred from missing records.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {arrivals.map((arrival) => (
                <li
                  key={arrival._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
                >
                  <span className="text-text-primary">{new Date(arrival.date).toLocaleDateString()}</span>
                  <span className="text-text-primary">
                    {arrival.arrivalAvailable
                      ? `${Number(arrival.arrivalQty).toLocaleString('en-IN')} ${arrival.unit}`
                      : 'Unavailable'}
                  </span>
                  <span className="text-xs text-text-secondary">
                    {[arrival.district, arrival.state].filter(Boolean).join(', ')}
                  </span>
                  <span className="text-xs text-text-secondary">
                    {arrival.source} · {arrival.isVerified ? 'Verified Official' : 'Unverified / Dev'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {records.length > 0 && (
        <section className="glass overflow-hidden rounded-xl border border-border">
          <div className="border-b border-border p-4">
            <h2 className="font-bold text-text-primary">Recorded observations</h2>
            <p className="mt-1 text-xs text-text-secondary">
              {records.length} records · values are market observations, not forecasts. Variety, unit, and source provenance are preserved per record.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface/70 text-xs text-text-secondary">
                <tr>
                  {[
                    'Date',
                    'Commodity',
                    'Variety / Grade',
                    'Market',
                    'District / State',
                    'Min',
                    'Modal',
                    'Max',
                    'Source & Tier',
                    'Freshness',
                    'Verification',
                    'Data quality',
                    'Retrieved',
                  ].map((head) => (
                    <th key={head} className="whitespace-nowrap px-4 py-3 font-semibold">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.map((record) => (
                  <tr key={record._id} className="border-t border-border/70 text-text-primary">
                    <td className="whitespace-nowrap px-4 py-3">{new Date(record.date).toLocaleDateString()}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{record.commodity}</span>
                        {record.matchesRegisteredCrop && (
                          <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            My Crop
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-text-secondary">
                      {[record.variety, record.grade].filter(Boolean).join(' · ') || 'Standard'}
                    </td>
                    <td className="px-4 py-3">{record.market}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {[record.district, record.state].filter(Boolean).join(', ')}
                      {record.matchScope === 'nearby' && (
                        <span className="ml-1.5 text-[10px] text-sky-400">
                          (Nearby{record.distanceKm ? ` ~${record.distanceKm} km` : ''})
                        </span>
                      )}
                      {record.matchScope === 'state' && (
                        <span className="ml-1.5 text-[10px] text-amber-400">(State)</span>
                      )}
                    </td>
                    {[record.minPrice, record.modalPrice, record.maxPrice].map((price, i) => (
                      <td key={i} className="whitespace-nowrap px-4 py-3">
                        ₹{Number(price).toLocaleString('en-IN')} / {record.unit}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-xs">
                      {record.source || 'Unspecified'}
                      {record.provenanceTier ? ` (${record.provenanceTier})` : ''}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {record.dataTier && (
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase border ${
                            record.dataTier === 'live'
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                              : record.dataTier === 'cached'
                                ? 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                                : 'bg-slate-500/10 text-text-secondary border-border'
                          }`}>
                            {record.dataTier}
                          </span>
                        )}
                        <span className="text-xs">{record.freshnessStatus || 'Unknown'}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {record.isVerified ? 'Official Verified' : 'Unverified / Dev'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {record.isOutlier
                        ? 'Flagged for review'
                        : record.qualityScore == null
                          ? 'Unscored'
                          : `${record.qualityScore}/100`}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {record.retrievedAt ? new Date(record.retrievedAt).toLocaleString() : 'Not recorded'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </PageTransition>
  );
}
