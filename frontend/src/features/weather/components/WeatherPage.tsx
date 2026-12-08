import { FormEvent, useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/common/EmptyState';
import { CloudOff, RefreshCw, Thermometer, Droplets, Wind, Gauge, FlaskConical, CalendarClock } from 'lucide-react';
import {
  CurrentObservation,
  ForecastResult,
  HistoryResult,
  ParcelSoilProfileResponse,
  RegionalObservation,
  WeatherParcel,
  WeatherService,
} from '../services/WeatherService';
import { useRegion } from '@/context/RegionContext';
import {
  formatPressureHpa,
  formatRainfallMm,
  formatTemperature,
  formatWindSpeedMs,
  getCurrentLocale,
} from '@/features/settings/services/account-preferences';
import { PageTransition } from '@/components/common/PageTransition';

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

function measurementLabel(type?: string): { text: string; tone: string } {
  if (type === 'laboratory_measurement') {
    return { text: 'Laboratory measured', tone: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' };
  }
  if (type === 'modeled_spatial_estimate') {
    return { text: 'Modeled spatial estimate (SoilGrids 250m)', tone: 'bg-sky-500/15 text-sky-400 border-sky-500/30' };
  }
  return { text: 'Soil estimate unavailable', tone: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
}

export function WeatherPage() {
  const [parcels, setParcels] = useState<WeatherParcel[]>([]);
  const [parcelId, setParcelId] = useState('');
  const [current, setCurrent] = useState<CurrentObservation | null>(null);
  const [forecast, setForecast] = useState<ForecastResult | null>(null);
  const [historyResult, setHistoryResult] = useState<HistoryResult | null>(null);
  const [soilProfile, setSoilProfile] = useState<ParcelSoilProfileResponse | null>(null);
  const [soilError, setSoilError] = useState('');
  const [forecastError, setForecastError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [regional, setRegional] = useState<RegionalObservation | null>(null);
  const [regionalError, setRegionalError] = useState('');
  const [showLabForm, setShowLabForm] = useState(false);
  const [labSaving, setLabSaving] = useState(false);
  const [labFeedback, setLabFeedback] = useState('');
  const [labDate, setLabDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [labName, setLabName] = useState('');
  const [labPh, setLabPh] = useState('');
  const [labOc, setLabOc] = useState('');
  const [labN, setLabN] = useState('');
  const [labP, setLabP] = useState('');
  const [labK, setLabK] = useState('');

  const { region, loading: regionLoading, requestDeviceRegion } = useRegion();

  const load = useCallback(async (selectedId?: string, forceReloadParcels = false) => {
    setLoading(true);
    setError('');
    setSoilError('');
    setForecastError('');
    try {
      const knownParcels = forceReloadParcels || parcels.length === 0 ? await WeatherService.getParcels() : parcels;
      setParcels(knownParcels);
      const withCoordinates = knownParcels.filter(
        (parcel) =>
          parcel.latitude != null &&
          parcel.longitude != null &&
          Number.isFinite(Number(parcel.latitude)) &&
          Number.isFinite(Number(parcel.longitude)),
      );
      const target = selectedId || parcelId || withCoordinates[0]?.id;
      if (!target) {
        setCurrent(null);
        setForecast(null);
        setHistoryResult(null);
        setSoilProfile(null);
        setParcelId('');
        return;
      }
      setParcelId(target);

      const [currentRes, historyRes, forecastRes, soilRes] = await Promise.allSettled([
        WeatherService.getCurrentWeather(target),
        WeatherService.getHistory(target),
        WeatherService.getForecast(target),
        WeatherService.getParcelSoilProfile(target),
      ]);

      if (currentRes.status === 'fulfilled') {
        setCurrent(currentRes.value);
      } else {
        setCurrent(null);
        setError(extractApiError(currentRes.reason, 'Current parcel weather is unavailable.'));
      }

      if (historyRes.status === 'fulfilled') {
        setHistoryResult(historyRes.value);
      } else {
        setHistoryResult(null);
      }

      if (forecastRes.status === 'fulfilled') {
        setForecast(forecastRes.value);
      } else {
        setForecast(null);
        setForecastError(extractApiError(forecastRes.reason, '5-day weather forecast is unavailable.'));
      }

      if (soilRes.status === 'fulfilled') {
        setSoilProfile(soilRes.value);
      } else {
        setSoilProfile(null);
        setSoilError(extractApiError(soilRes.reason, 'Parcel soil profile could not be loaded.'));
      }
    } catch (err: unknown) {
      setCurrent(null);
      setForecast(null);
      setHistoryResult(null);
      setSoilProfile(null);
      setError(extractApiError(err, 'Weather service is unavailable. Try again later.'));
    } finally {
      setLoading(false);
    }
  }, [parcelId, parcels]);

  useEffect(() => {
    void load(undefined, true);
    // Initial mount load only; subsequent reloads triggered explicitly by selector or Refresh button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const boundaryRef = region?.administrativeBoundaryReference;
    if (!boundaryRef) {
      setRegional(null);
      return;
    }
    let active = true;
    setRegionalError('');
    void WeatherService.getRegionalCurrent(boundaryRef)
      .then((value) => {
        if (active) setRegional(value);
      })
      .catch((err: unknown) => {
        if (active) {
          setRegional(null);
          setRegionalError(extractApiError(err, 'Regional weather observation is unavailable.'));
        }
      });
    return () => {
      active = false;
    };
  }, [region?.administrativeBoundaryReference]);

  const handleUseDeviceLocation = async () => {
    setRegionalError('');
    try {
      await requestDeviceRegion();
    } catch (err: unknown) {
      setRegionalError(extractApiError(err, 'Unable to read device GPS coordinates.'));
    }
  };

  const handleSaveLabSoilTest = async (event: FormEvent) => {
    event.preventDefault();
    if (!parcelId || !labDate) return;
    setLabSaving(true);
    setLabFeedback('');
    setSoilError('');
    try {
      await WeatherService.submitSoilLabTest(parcelId, {
        sampleDate: labDate,
        labName: labName.trim() || undefined,
        pH: labPh.trim() ? Number(labPh) : undefined,
        organicCarbonPct: labOc.trim() ? Number(labOc) : undefined,
        nitrogenKgHa: labN.trim() ? Number(labN) : undefined,
        phosphorusKgHa: labP.trim() ? Number(labP) : undefined,
        potassiumKgHa: labK.trim() ? Number(labK) : undefined,
      });
      const updatedSoil = await WeatherService.getParcelSoilProfile(parcelId);
      setSoilProfile(updatedSoil);
      setLabFeedback('Laboratory soil test saved and applied ahead of modeled SoilGrids estimates.');
      setShowLabForm(false);
    } catch (err: unknown) {
      setSoilError(extractApiError(err, 'Could not save laboratory soil test.'));
    } finally {
      setLabSaving(false);
    }
  };

  const geolocatedParcels = parcels.filter(
    (parcel) =>
      parcel.latitude != null &&
      parcel.longitude != null &&
      Number.isFinite(Number(parcel.latitude)) &&
      Number.isFinite(Number(parcel.longitude)),
  );
  const selectedParcel = parcels.find((parcel) => parcel.id === parcelId);
  const historyRows = historyResult?.history || [];
  const badge = measurementLabel(soilProfile?.soil.measurementType);

  return (
    <PageTransition className="space-y-6 pb-16">
      <PageHeader
        title="Soil & Weather Intelligence"
        description="Parcel-level current observations, short-term 5-day forecasts, and SoilGrids or verified laboratory soil profiles with source, units, freshness, and uncertainty metadata."
        action={
          <button
            type="button"
            onClick={() => void load(parcelId || undefined, true)}
            className="flex items-center gap-2 text-sm font-bold text-primary"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
        }
      />

      {geolocatedParcels.length > 0 && (
        <label className="block max-w-md text-xs text-text-secondary">
          Farm parcel
          <select
            value={parcelId}
            onChange={(event) => void load(event.target.value)}
            className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary"
          >
            {geolocatedParcels.map((parcel) => (
              <option key={parcel.id} value={parcel.id}>
                {parcel.parcelName}
                {parcel.district ? ` (${parcel.district})` : ''}
              </option>
            ))}
          </select>
        </label>
      )}

      {parcels.length > geolocatedParcels.length && (
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {parcels.length - geolocatedParcels.length} parcel(s) do not have GPS coordinates and cannot retrieve satellite soil or parcel weather until coordinates are set.
        </div>
      )}

      {loading && (
        <div className="glass rounded-xl border border-border p-8 text-center text-sm text-text-secondary">
          Loading parcel weather and soil telemetry…
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/5 p-4 text-sm text-error">
          {error}
        </div>
      )}

      <section className="glass rounded-xl border border-border p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wide text-text-secondary">Regional weather context</p>
            <h2 className="mt-1 text-xl font-bold text-text-primary">
              {[region?.villageName, region?.talukName, region?.districtName, region?.stateName]
                .filter(Boolean)
                .join(', ') ||
                (regional?.district
                  ? `${regional.district}, ${regional.state || ''}`
                  : 'Region not resolved')}
            </h2>
            <p className="mt-1 text-xs text-text-secondary">
              {regionLoading
                ? 'Resolving region…'
                : regional
                  ? `${regional.geographicResolutionLevel} resolution · Source: ${regional.source} · Observed ${new Date(regional.timestamp).toLocaleString(getCurrentLocale())}`
                  : 'Use device location or set your farmer profile district to load regional weather.'}
              {regional?.stale ? ' · Stale cached observation' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleUseDeviceLocation()}
            className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-text-primary hover:bg-surface"
          >
            Use device location
          </button>
          {regional && (
            <div className="text-right">
              <p className="text-2xl font-bold text-text-primary">{formatTemperature(regional.temperature)}</p>
              <p className="text-sm text-text-secondary">{regional.weatherDescription}</p>
            </div>
          )}
        </div>
        {regionalError && (
          <p role="status" className="mt-3 text-xs text-error">
            {regionalError}
          </p>
        )}
        {regional && (
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 text-sm text-text-primary">
            <div className="rounded-lg bg-surface/50 p-3">Humidity<br /><b>{regional.humidity}%</b></div>
            <div className="rounded-lg bg-surface/50 p-3">Rainfall<br /><b>{formatRainfallMm(regional.rainfall)}</b></div>
            <div className="rounded-lg bg-surface/50 p-3">Wind<br /><b>{formatWindSpeedMs(regional.windSpeed)}</b></div>
            <div className="rounded-lg bg-surface/50 p-3">Pressure<br /><b>{formatPressureHpa(regional.pressure)}</b></div>
          </div>
        )}
      </section>

      {!loading && !current && geolocatedParcels.length === 0 && (
        <EmptyState
          icon={<CloudOff className="h-10 w-10" />}
          title="No geolocated farm parcel"
          description="Add a parcel with GPS coordinates to retrieve parcel-level weather and SoilGrids measurements."
        />
      )}

      {!loading && current && (
        <>
          <section className="glass rounded-xl border border-border p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-sm text-text-secondary">
                  {selectedParcel?.parcelName || `Parcel ${current.parcelId}`}
                  {[current.district, current.state].filter(Boolean).length > 0
                    ? ` · ${[current.district, current.state].filter(Boolean).join(', ')}`
                    : ''}
                </p>
                <h2 className="mt-1 text-3xl font-bold text-text-primary">
                  {formatTemperature(current.temperature)} · {current.weatherDescription}
                </h2>
                <p className="mt-2 text-xs text-text-secondary">
                  Classification: {current.dataClassification || 'current_observation'} · Source: {current.source || 'Unavailable'} · Observed{' '}
                  {current.timestampIst || new Date(current.timestamp).toLocaleString(getCurrentLocale())}
                </p>
              </div>
              <span
                className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  current.freshnessStatus === 'stale'
                    ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                    : current.freshnessStatus === 'fresh'
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
                      : 'border-border bg-surface text-text-secondary'
                }`}
              >
                {current.freshnessStatus === 'stale'
                  ? 'Stale observation'
                  : current.freshnessStatus === 'fresh'
                    ? 'Fresh observation'
                    : 'Freshness unavailable'}
              </span>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
              {([
                [Thermometer, 'Feels like', formatTemperature(current.feelsLike)],
                [Droplets, 'Humidity', `${current.humidity}%`],
                [Wind, 'Wind', formatWindSpeedMs(current.windSpeed)],
                [Gauge, 'Pressure', formatPressureHpa(current.pressure)],
              ] as const).map(([Icon, label, value]) => (
                <div key={label} className="rounded-lg bg-surface/50 p-4">
                  <Icon className="mb-2 h-4 w-4 text-primary" />
                  <p className="text-xs text-text-secondary">{label}</p>
                  <p className="font-semibold text-text-primary">{value}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-text-secondary">Rainfall recorded: {formatRainfallMm(current.rainfall)}</p>
          </section>

          {/* 5-Day Short-Term Forecast */}
          <section className="glass rounded-xl border border-border p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-primary" />
                <h2 className="font-bold text-text-primary">Short-Term 5-Day Forecast</h2>
              </div>
              {forecast && (
                <span className="text-xs text-text-secondary">
                  Source: {forecast.source || 'Unavailable'} · Freshness: {forecast.freshnessStatus}
                </span>
              )}
            </div>
            {forecastError && <p role="status" className="text-sm text-error">{forecastError}</p>}
            {forecast && (
              <>
                <p className="text-xs text-text-secondary">{forecast.climatologyDisclaimer}</p>
                <p className="text-[11px] text-text-secondary">
                  Retrieved {forecast.fetchedAt ? new Date(forecast.fetchedAt).toLocaleString(getCurrentLocale()) : 'date unavailable'}
                </p>
                {forecast.forecasts.length === 0 ? (
                  <p className="text-sm text-text-secondary">No forecast intervals available for this parcel.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    {forecast.forecasts.slice(0, 5).map((slot, idx) => (
                      <div key={`${slot.forecastDate}-${idx}`} className="rounded-lg border border-border bg-surface/50 p-3 space-y-1 text-xs">
                        <p className="font-semibold text-text-primary">
                          {slot.forecastDateIst || new Date(slot.forecastDate).toLocaleString(getCurrentLocale())}
                        </p>
                        <p className="text-base font-bold text-primary">{formatTemperature(slot.temperature)}</p>
                        <p className="text-text-secondary capitalize">{slot.weatherDescription}</p>
                        <p className="text-text-secondary">Rain prob: {slot.rainProbability}% ({formatRainfallMm(slot.rainfall)})</p>
                        <p className="text-text-secondary">Humidity: {slot.humidity}% · Wind: {formatWindSpeedMs(slot.windSpeed)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      {/* Parcel Soil Intelligence Profile (Phase 5) */}
      {!loading && parcelId && (
        <section className="glass rounded-xl border border-border p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <FlaskConical className="h-5 w-5 text-primary" />
                <h2 className="font-bold text-text-primary">Parcel Soil Intelligence Profile</h2>
                {soilProfile && (
                  <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.tone}`}>
                    {badge.text}
                  </span>
                )}
              </div>
              {soilProfile && (
                <p className="mt-1 text-xs text-text-secondary">
                  Source: {soilProfile.soil.source} · Cache: {soilProfile.soil.cacheStatus || 'unknown'} · Depths:{' '}
                  {soilProfile.soil.depthsReturned.length > 0 ? soilProfile.soil.depthsReturned.join(', ') : 'Unavailable'} · Resolution:{' '}
                  {soilProfile.soil.spatialResolutionMeters > 0 ? `${soilProfile.soil.spatialResolutionMeters} m grid` : 'Parcel lab sample'} · Retrieved{' '}
                  {new Date(soilProfile.soil.retrievedAt).toLocaleString(getCurrentLocale())}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowLabForm((v) => !v)}
              className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20"
            >
              {showLabForm ? 'Hide Lab Test Form' : 'Record Lab Soil Test'}
            </button>
          </div>

          {soilError && <p role="alert" className="text-sm text-error">{soilError}</p>}
          {labFeedback && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">{labFeedback}</p>}

          {showLabForm && (
            <form onSubmit={handleSaveLabSoilTest} className="rounded-xl border border-border bg-surface/60 p-4 space-y-3">
              <p className="text-xs text-text-secondary">
                Measured Soil Health Card / KVK laboratory values override modeled SoilGrids estimates while preserving original provenance.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                <label className="text-xs text-text-secondary">Sample date *
                  <input type="date" required value={labDate} onChange={(e) => setLabDate(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Laboratory / KVK name
                  <input type="text" value={labName} onChange={(e) => setLabName(e.target.value)} placeholder="e.g. GKVK Lab" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Soil pH (0–14)
                  <input type="number" step="0.1" min="0" max="14" value={labPh} onChange={(e) => setLabPh(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Organic Carbon (%)
                  <input type="number" step="0.01" min="0" max="25" value={labOc} onChange={(e) => setLabOc(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Nitrogen (kg/ha)
                  <input type="number" step="1" min="0" max="2000" value={labN} onChange={(e) => setLabN(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Phosphorus (kg/ha)
                  <input type="number" step="1" min="0" max="1000" value={labP} onChange={(e) => setLabP(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
                <label className="text-xs text-text-secondary">Potassium (kg/ha)
                  <input type="number" step="1" min="0" max="3000" value={labK} onChange={(e) => setLabK(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-text-primary" />
                </label>
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={labSaving} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                  {labSaving ? 'Saving lab sample…' : 'Save Lab Soil Reading'}
                </button>
              </div>
            </form>
          )}

          {soilProfile && (
            <>
              {soilProfile.soil.providerNote && (
                <p className="text-xs text-text-secondary">{soilProfile.soil.providerNote}</p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 text-xs">
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Topsoil pH</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.pH ?? 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Sand (%)</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.sandPercent != null ? `${soilProfile.soil.topsoil.sandPercent}%` : 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Clay (%)</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.clayPercent != null ? `${soilProfile.soil.topsoil.clayPercent}%` : 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Silt (%)</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.siltPercent != null ? `${soilProfile.soil.topsoil.siltPercent}%` : 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Org. Carbon</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.organicCarbonGPerKg != null ? `${soilProfile.soil.topsoil.organicCarbonGPerKg} g/kg` : 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Total N</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.nitrogenGPerKg != null ? `${soilProfile.soil.topsoil.nitrogenGPerKg} g/kg` : 'Unavailable'}</p>
                </div>
                <div className="rounded-lg bg-surface/50 p-3">
                  <span className="text-text-secondary">Bulk Density</span>
                  <p className="mt-1 text-sm font-bold text-text-primary">{soilProfile.soil.topsoil.bulkDensityGPerCm3 != null ? `${soilProfile.soil.topsoil.bulkDensityGPerCm3} g/cm³` : 'Unavailable'}</p>
                </div>
              </div>

              {soilProfile.soil.labNutrients && (
                <div className="text-xs text-text-secondary">
                  Recorded lab NPK (kg/ha): N {soilProfile.soil.labNutrients.nitrogenKgHa ?? '—'} · P {soilProfile.soil.labNutrients.phosphorusKgHa ?? '—'} · K {soilProfile.soil.labNutrients.potassiumKgHa ?? '—'}
                </div>
              )}

              {(soilProfile.soil.uncertainty.pHIqrWidth != null || soilProfile.soil.uncertainty.clayIqrWidth != null) && (
                <p className="text-xs text-text-secondary">
                  Model uncertainty (IQR width): pH ±{soilProfile.soil.uncertainty.pHIqrWidth ?? 'N/A'} · Sand ±{soilProfile.soil.uncertainty.sandIqrWidth ?? 'N/A'}% · Clay ±{soilProfile.soil.uncertainty.clayIqrWidth ?? 'N/A'}%
                </p>
              )}

              {soilProfile.soil.conflictingMeasurements && soilProfile.soil.conflictingMeasurements.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
                  <p className="font-semibold">Precedence & Measurement Conflict Log</p>
                  {soilProfile.soil.conflictingMeasurements.map((c, idx) => (
                    <p key={idx}>
                      {c.property}: selected {c.selectedValue} {c.selectedUnit} ({c.selectedSource}) over {c.alternateValue} {c.alternateUnit} ({c.alternateSource}) — {c.resolutionPolicy}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {!loading && current && (
        <section className="glass overflow-hidden rounded-xl border border-border">
          <div className="border-b border-border p-4">
            <h2 className="font-bold text-text-primary">Stored weather history</h2>
            {historyResult && (
              <p className="mt-1 text-xs text-text-secondary">{historyResult.historicalLimitation}</p>
            )}
          </div>
          {historyRows.length ? (
            <div className="overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-text-secondary">
                  <tr>
                    {['Time (IST)', 'Condition', 'Temp', 'Humidity', 'Rain', 'Wind', 'Pressure'].map((item) => (
                      <th key={item} className="px-4 py-3">
                        {item}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((item, i) => (
                    <tr key={`${item.timestamp}-${i}`} className="border-t border-border">
                      <td className="whitespace-nowrap px-4 py-3 text-text-primary">
                        {new Date(item.timestamp).toLocaleString(getCurrentLocale())}
                      </td>
                      <td className="px-4 py-3 text-text-primary">{item.weatherCondition}</td>
                      <td className="px-4 py-3 text-text-primary">{formatTemperature(item.temperature)}</td>
                      <td className="px-4 py-3 text-text-primary">{item.humidity}%</td>
                      <td className="px-4 py-3 text-text-primary">{formatRainfallMm(item.rainfall)}</td>
                      <td className="px-4 py-3 text-text-primary">{formatWindSpeedMs(item.windSpeed)}</td>
                      <td className="px-4 py-3 text-text-primary">{formatPressureHpa(item.pressure)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-5 text-sm text-text-secondary">No stored history records for the returned period.</p>
          )}
        </section>
      )}
    </PageTransition>
  );
}
